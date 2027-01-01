import React, { useCallback, useEffect, useState } from 'react';
import {
  SlidersHorizontal,
  CalendarOff,
  Megaphone,
  FileBarChart2,
  Download,
  RefreshCw,
  Trash2,
  Plus,
  CheckCircle2,
  AlertCircle,
  ShieldCheck,
  Landmark,
} from 'lucide-react';
import { adminApi } from '../services/api';
import { useAuth } from '../contexts/AuthContext';
import { formatINR } from '../utils/formatters';

function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

export default function TheaterOpsPage() {
  const { user, myTheater, isSuperAdmin } = useAuth();
  const [tab, setTab] = useState('policies');
  const [theaters, setTheaters] = useState([]);
  const [selectedTheaterId, setSelectedTheaterId] = useState(user?.theater_id || myTheater?.id || '');
  const [screens, setScreens] = useState([]);

  const [policy, setPolicy] = useState(null);
  const [blackouts, setBlackouts] = useState([]);
  const [announcements, setAnnouncements] = useState([]);
  const getTodayIST = () =>
    new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());
  const emptyBankForm = {
    account_holder_name: '',
    bank_name: '',
    account_number: '',
    ifsc_code: '',
    upi_vpa: '',
    razorpay_linked_account_id: '',
    platform_commission_percent: 0,
    settlement_enabled: true,
  };
  const [closingDate, setClosingDate] = useState(getTodayIST);
  const [closingReport, setClosingReport] = useState(null);
  const [opsStatus, setOpsStatus] = useState(null);
  const [payoutInfo, setPayoutInfo] = useState(null);
  const [settlements, setSettlements] = useState([]);
  const [bankForm, setBankForm] = useState(emptyBankForm);

  const [boForm, setBoForm] = useState({
    blackout_type: 'holiday',
    title: '',
    reason: '',
    screen_id: '',
    start_date: getTodayIST(),
    end_date: getTodayIST(),
  });
  const [annForm, setAnnForm] = useState({ title: '', message: '', badge: 'Offer' });

  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [errorMsg, setErrorMsg] = useState('');

  useEffect(() => {
    adminApi.getTheaters().then((res) => {
      setTheaters(res || []);
      if (!selectedTheaterId && res?.length) setSelectedTheaterId(res[0].id);
    }).catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const loadAll = useCallback(async () => {
    const tid = selectedTheaterId || undefined;
    setErrorMsg('');
    try {
      const [polRes, boRes, annRes, scRes, closeRes, payRes, setRes] = await Promise.all([
        adminApi.getPolicies(tid),
        adminApi.getBlackouts(tid),
        adminApi.getAnnouncements(tid),
        adminApi.getScreens(),
        adminApi.getDailyClosingReport({ date: closingDate, theater_id: tid }),
        adminApi.getPayoutAccount(tid).catch(() => null),
        adminApi.getSettlements(tid).catch(() => []),
      ]);
      setPolicy(polRes);
      setBlackouts(boRes || []);
      setAnnouncements(annRes || []);
      setScreens((scRes || []).filter((s) => !tid || s.theater?.id === tid));
      setClosingReport(closeRes);
      setPayoutInfo(payRes);
      setSettlements(setRes || []);
      if (payRes?.account) {
        setBankForm({
          account_holder_name: payRes.account.account_holder_name || '',
          bank_name: payRes.account.bank_name || '',
          account_number: '',
          ifsc_code: payRes.account.ifsc_code || '',
          upi_vpa: payRes.account.upi_vpa || '',
          razorpay_linked_account_id: payRes.account.razorpay_linked_account_id || '',
          platform_commission_percent: payRes.account.platform_commission_percent ?? 0,
          settlement_enabled: payRes.account.settlement_enabled !== false,
        });
      } else {
        setBankForm({
          account_holder_name: '',
          bank_name: '',
          account_number: '',
          ifsc_code: '',
          upi_vpa: '',
          razorpay_linked_account_id: '',
          platform_commission_percent: 0,
          settlement_enabled: true,
        });
      }
      if (isSuperAdmin) {
        adminApi.getOpsStatus().then(setOpsStatus).catch(() => {});
      }
    } catch (err) {
      setErrorMsg(err.message || 'Could not load theater operations.');
    }
  }, [selectedTheaterId, closingDate, isSuperAdmin]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const handleSavePolicy = async (e) => {
    e.preventDefault();
    if (!policy) return;
    setBusy(true); setMsg(''); setErrorMsg('');
    try {
      const updated = await adminApi.updatePolicies({
        theater_id: selectedTheaterId || undefined,
        cancellation_enabled: policy.cancellation_enabled,
        cancellation_cutoff_hours: Number(policy.cancellation_cutoff_hours),
        refund_percent_before_cutoff: Number(policy.refund_percent_before_cutoff),
        reschedule_enabled: policy.reschedule_enabled,
        reschedule_cutoff_hours: Number(policy.reschedule_cutoff_hours),
        reschedule_fee: Number(policy.reschedule_fee),
        max_seats_per_booking: Number(policy.max_seats_per_booking),
        convenience_fee: Number(policy.convenience_fee),
        gst_rate: Number(policy.gst_rate),
      });
      setPolicy(updated);
      setMsg('Theater policies saved and enforced on the backend.');
    } catch (err) {
      setErrorMsg(err.message || 'Failed to save policy.');
    } finally {
      setBusy(false);
    }
  };

  const handleCreateBlackout = async (e) => {
    e.preventDefault();
    setBusy(true); setMsg(''); setErrorMsg('');
    try {
      await adminApi.createBlackout({
        ...boForm,
        theater_id: selectedTheaterId || undefined,
        screen_id: boForm.screen_id || undefined,
      });
      setBoForm({ ...boForm, title: '', reason: '' });
      setMsg('Blackout / holiday date added.');
      await loadAll();
    } catch (err) {
      setErrorMsg(err.message || 'Failed to add blackout.');
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteBlackout = async (id) => {
    try {
      await adminApi.deleteBlackout(id);
      setMsg('Blackout removed.');
      await loadAll();
    } catch (err) {
      setErrorMsg(err.message || 'Failed to remove blackout.');
    }
  };

  const handleCreateAnnouncement = async (e) => {
    e.preventDefault();
    setBusy(true); setMsg(''); setErrorMsg('');
    try {
      await adminApi.createAnnouncement({
        ...annForm,
        theater_id: selectedTheaterId || undefined,
      });
      setAnnForm({ title: '', message: '', badge: 'Offer' });
      setMsg('Announcement published to your theater storefront.');
      await loadAll();
    } catch (err) {
      setErrorMsg(err.message || 'Failed to publish announcement.');
    } finally {
      setBusy(false);
    }
  };

  const handleReconcile = async () => {
    setBusy(true); setMsg(''); setErrorMsg('');
    try {
      const res = await adminApi.reconcilePayments(selectedTheaterId || undefined);
      setMsg(
        `Reconciliation complete: ${res.abandoned_payments_marked_failed} abandoned marked failed, ` +
        `${res.missing_refunds_flagged} refund reviews flagged, ${res.expired_seat_locks_freed} locks freed.`,
      );
      await loadAll();
    } catch (err) {
      setErrorMsg(err.message || 'Reconciliation failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleLifecycleSweep = async () => {
    setBusy(true); setMsg(''); setErrorMsg('');
    try {
      const res = await adminApi.triggerLifecycleSweep();
      setMsg(`Show lifecycle sweep complete: ${res.activated} activated, ${res.completed} completed (${res.checked} checked).`);
      await loadAll();
    } catch (err) {
      setErrorMsg(err.message || 'Lifecycle sweep failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleDownloadClosingCsv = async () => {
    try {
      const blob = await adminApi.exportDailyClosingCsv({
        date: closingDate,
        theater_id: selectedTheaterId || undefined,
      });
      downloadBlob(blob, `daily_closing_${closingDate}.csv`);
    } catch (err) {
      setErrorMsg(err.message || 'CSV export failed.');
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '12px' }}>
        <div>
          <h1 style={{ fontSize: '1.5rem', fontWeight: 800, margin: 0 }}>Policies, Blackouts &amp; Closing</h1>
          <p style={{ color: 'var(--text-muted)', fontSize: '0.86rem', margin: '4px 0 0' }}>
            Configure theater rules, holiday/maintenance blackouts, storefront promos, daily closing totals, and payment reconciliation.
          </p>
        </div>
        {isSuperAdmin && theaters.length > 0 && (
          <select
            className="input-field"
            value={selectedTheaterId}
            onChange={(e) => setSelectedTheaterId(e.target.value)}
            style={{ minWidth: '240px' }}
          >
            {theaters.map((t) => (
              <option key={t.id} value={t.id}>{t.name} ({t.city})</option>
            ))}
          </select>
        )}
      </div>

      {msg && (
        <div style={{ padding: '10px 14px', borderRadius: '8px', background: 'rgba(16,185,129,0.12)', border: '1px solid rgba(16,185,129,0.35)', color: '#10b981', display: 'flex', alignItems: 'center', gap: '8px', fontSize: '0.86rem' }}>
          <CheckCircle2 size={16} /> <span>{msg}</span>
        </div>
      )}
      {errorMsg && (
        <div role="alert" style={{ padding: '10px 14px', borderRadius: '8px', background: 'rgba(239,68,68,0.12)', border: '1px solid rgba(239,68,68,0.35)', color: '#ef4444', display: 'flex', alignItems: 'center', gap: '8px', fontSize: '0.86rem' }}>
          <AlertCircle size={16} /> <span>{errorMsg}</span>
        </div>
      )}

      <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
        {[
          { key: 'policies', label: 'Policies', icon: SlidersHorizontal },
          { key: 'blackouts', label: 'Holidays & Blackouts', icon: CalendarOff },
          { key: 'announcements', label: 'Announcements', icon: Megaphone },
          { key: 'closing', label: 'Daily Closing & Reconcile', icon: FileBarChart2 },
          { key: 'payouts', label: 'Bank & Razorpay Route', icon: Landmark },
        ].map((t) => {
          const Icon = t.icon;
          return (
            <button
              key={t.key}
              type="button"
              onClick={() => setTab(t.key)}
              className={tab === t.key ? 'btn-navy' : 'btn-outline'}
              style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', padding: '8px 14px', fontSize: '0.84rem' }}
            >
              <Icon size={14} /> {t.label}
            </button>
          );
        })}
      </div>

      {tab === 'policies' && policy && (
        <form onSubmit={handleSavePolicy} className="card" style={{ padding: '24px', display: 'flex', flexDirection: 'column', gap: '16px' }}>
          <h3 style={{ margin: 0, fontWeight: 800 }}>Booking, Cancellation &amp; Reschedule Policy</h3>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '14px' }}>
            <label style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '0.86rem', fontWeight: 600 }}>
              <input type="checkbox" checked={policy.cancellation_enabled} onChange={(e) => setPolicy({ ...policy, cancellation_enabled: e.target.checked })} />
              Allow Online Cancellations
            </label>
            <label style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '0.86rem', fontWeight: 600 }}>
              <input type="checkbox" checked={policy.reschedule_enabled} onChange={(e) => setPolicy({ ...policy, reschedule_enabled: e.target.checked })} />
              Allow Online Rescheduling
            </label>
            <label style={{ display: 'flex', flexDirection: 'column', gap: '5px', fontSize: '0.82rem', fontWeight: 600 }}>
              Cancel Cutoff (hours before show)
              <input type="number" min={0} max={168} className="input-field" value={policy.cancellation_cutoff_hours} onChange={(e) => setPolicy({ ...policy, cancellation_cutoff_hours: e.target.value })} />
            </label>
            <label style={{ display: 'flex', flexDirection: 'column', gap: '5px', fontSize: '0.82rem', fontWeight: 600 }}>
              Refund % Before Cutoff
              <input type="number" min={0} max={100} className="input-field" value={policy.refund_percent_before_cutoff} onChange={(e) => setPolicy({ ...policy, refund_percent_before_cutoff: e.target.value })} />
            </label>
            <label style={{ display: 'flex', flexDirection: 'column', gap: '5px', fontSize: '0.82rem', fontWeight: 600 }}>
              Reschedule Cutoff (hours before show)
              <input type="number" min={0} max={168} className="input-field" value={policy.reschedule_cutoff_hours} onChange={(e) => setPolicy({ ...policy, reschedule_cutoff_hours: e.target.value })} />
            </label>
            <label style={{ display: 'flex', flexDirection: 'column', gap: '5px', fontSize: '0.82rem', fontWeight: 600 }}>
              Reschedule Fee (INR)
              <input type="number" min={0} className="input-field" value={policy.reschedule_fee} onChange={(e) => setPolicy({ ...policy, reschedule_fee: e.target.value })} />
            </label>
            <label style={{ display: 'flex', flexDirection: 'column', gap: '5px', fontSize: '0.82rem', fontWeight: 600 }}>
              Max Seats Per Booking
              <input type="number" min={1} max={20} className="input-field" value={policy.max_seats_per_booking} onChange={(e) => setPolicy({ ...policy, max_seats_per_booking: e.target.value })} />
            </label>
            <label style={{ display: 'flex', flexDirection: 'column', gap: '5px', fontSize: '0.82rem', fontWeight: 600 }}>
              Default Convenience Fee (INR)
              <input type="number" min={0} className="input-field" value={policy.convenience_fee} onChange={(e) => setPolicy({ ...policy, convenience_fee: e.target.value })} />
            </label>
            <label style={{ display: 'flex', flexDirection: 'column', gap: '5px', fontSize: '0.82rem', fontWeight: 600 }}>
              GST Rate (0.18 = 18%)
              <input type="number" step="0.01" min={0} max={1} className="input-field" value={policy.gst_rate} onChange={(e) => setPolicy({ ...policy, gst_rate: e.target.value })} />
            </label>
          </div>
          <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
            <button type="submit" disabled={busy} className="btn-primary">{busy ? 'Saving…' : 'Save Policy'}</button>
          </div>
        </form>
      )}

      {tab === 'blackouts' && (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))', gap: '18px' }}>
          <form onSubmit={handleCreateBlackout} className="card" style={{ padding: '20px', display: 'flex', flexDirection: 'column', gap: '12px' }}>
            <h3 style={{ margin: 0, fontWeight: 800 }}>Add Holiday / Maintenance Blackout</h3>
            <label style={{ display: 'flex', flexDirection: 'column', gap: '5px', fontSize: '0.82rem', fontWeight: 600 }}>
              Type
              <select className="input-field" value={boForm.blackout_type} onChange={(e) => setBoForm({ ...boForm, blackout_type: e.target.value })}>
                <option value="holiday">Public Holiday</option>
                <option value="maintenance">Screen Maintenance</option>
                <option value="private_event">Private Event</option>
              </select>
            </label>
            <label style={{ display: 'flex', flexDirection: 'column', gap: '5px', fontSize: '0.82rem', fontWeight: 600 }}>
              Scope (Optional Screen)
              <select className="input-field" value={boForm.screen_id} onChange={(e) => setBoForm({ ...boForm, screen_id: e.target.value })}>
                <option value="">Whole Theater</option>
                {screens.map((s) => (
                  <option key={s.id} value={s.id}>Screen {s.screen_number} ({s.screen_format})</option>
                ))}
              </select>
            </label>
            <label style={{ display: 'flex', flexDirection: 'column', gap: '5px', fontSize: '0.82rem', fontWeight: 600 }}>
              Title *
              <input className="input-field" required value={boForm.title} onChange={(e) => setBoForm({ ...boForm, title: e.target.value })} placeholder="e.g., Diwali Closed or Projector Service" />
            </label>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
              <label style={{ display: 'flex', flexDirection: 'column', gap: '5px', fontSize: '0.82rem', fontWeight: 600 }}>
                Start Date
                <input type="date" className="input-field" required value={boForm.start_date} onChange={(e) => setBoForm({ ...boForm, start_date: e.target.value })} />
              </label>
              <label style={{ display: 'flex', flexDirection: 'column', gap: '5px', fontSize: '0.82rem', fontWeight: 600 }}>
                End Date
                <input type="date" className="input-field" required value={boForm.end_date} onChange={(e) => setBoForm({ ...boForm, end_date: e.target.value })} />
              </label>
            </div>
            <button type="submit" disabled={busy} className="btn-primary" style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: '6px' }}>
              <Plus size={14} /> Add Blackout
            </button>
          </form>

          <div className="card" style={{ padding: '20px' }}>
            <h3 style={{ margin: '0 0 12px', fontWeight: 800 }}>Active Blackouts ({blackouts.length})</h3>
            {blackouts.length === 0 ? (
              <div style={{ color: 'var(--text-muted)', fontSize: '0.86rem' }}>No blackout dates scheduled.</div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                {blackouts.map((bo) => (
                  <div key={bo.id} style={{ padding: '12px', borderRadius: '8px', background: 'var(--bg-secondary)', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '10px' }}>
                    <div>
                      <div style={{ fontWeight: 700, fontSize: '0.9rem' }}>{bo.title}</div>
                      <div style={{ fontSize: '0.78rem', color: 'var(--text-muted)' }}>
                        {bo.blackout_type} · {bo.start_date} to {bo.end_date} {bo.screen_id ? '· Specific screen' : '· Whole theater'}
                      </div>
                    </div>
                    <button type="button" className="btn-outline" onClick={() => handleDeleteBlackout(bo.id)} style={{ padding: '6px', color: '#ef4444' }}>
                      <Trash2 size={14} />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {tab === 'announcements' && (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))', gap: '18px' }}>
          <form onSubmit={handleCreateAnnouncement} className="card" style={{ padding: '20px', display: 'flex', flexDirection: 'column', gap: '12px' }}>
            <h3 style={{ margin: 0, fontWeight: 800 }}>Publish Storefront Announcement</h3>
            <label style={{ display: 'flex', flexDirection: 'column', gap: '5px', fontSize: '0.82rem', fontWeight: 600 }}>
              Badge
              <input className="input-field" value={annForm.badge} onChange={(e) => setAnnForm({ ...annForm, badge: e.target.value })} placeholder="Offer / Notice / Premiere" />
            </label>
            <label style={{ display: 'flex', flexDirection: 'column', gap: '5px', fontSize: '0.82rem', fontWeight: 600 }}>
              Title *
              <input className="input-field" required value={annForm.title} onChange={(e) => setAnnForm({ ...annForm, title: e.target.value })} placeholder="e.g., 20% Off Weekday Matinees" />
            </label>
            <label style={{ display: 'flex', flexDirection: 'column', gap: '5px', fontSize: '0.82rem', fontWeight: 600 }}>
              Message *
              <textarea className="input-field" rows={3} required value={annForm.message} onChange={(e) => setAnnForm({ ...annForm, message: e.target.value })} placeholder="Details shown directly on your storefront..." />
            </label>
            <button type="submit" disabled={busy} className="btn-primary">Publish</button>
          </form>

          <div className="card" style={{ padding: '20px' }}>
            <h3 style={{ margin: '0 0 12px', fontWeight: 800 }}>Published Announcements</h3>
            {announcements.filter((a) => a.is_active).length === 0 ? (
              <div style={{ color: 'var(--text-muted)', fontSize: '0.86rem' }}>No active announcements.</div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                {announcements.filter((a) => a.is_active).map((ann) => (
                  <div key={ann.id} style={{ padding: '12px', borderRadius: '8px', background: 'var(--bg-secondary)', display: 'flex', justifyContent: 'space-between', gap: '10px' }}>
                    <div>
                      <div style={{ fontWeight: 700, fontSize: '0.9rem' }}>
                        {ann.badge && <span className="badge-pill badge-teal" style={{ marginRight: '6px', fontSize: '0.68rem' }}>{ann.badge}</span>}
                        {ann.title}
                      </div>
                      <div style={{ fontSize: '0.82rem', color: 'var(--text-muted)', marginTop: '4px' }}>{ann.message}</div>
                    </div>
                    <button
                      type="button"
                      className="btn-outline"
                      disabled={busy}
                      onClick={async () => {
                        setBusy(true); setErrorMsg(''); setMsg('');
                        try {
                          await adminApi.deleteAnnouncement(ann.id);
                          setMsg('Announcement deleted.');
                          await loadAll();
                        } catch (err) {
                          setErrorMsg(err.message || 'Could not delete announcement.');
                        } finally {
                          setBusy(false);
                        }
                      }}
                      style={{ padding: '6px', color: '#ef4444', alignSelf: 'start' }}
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {tab === 'payouts' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '18px' }}>
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              setBusy(true); setMsg(''); setErrorMsg('');
              try {
                await adminApi.updatePayoutAccount({
                  theater_id: selectedTheaterId || undefined,
                  account_holder_name: bankForm.account_holder_name,
                  bank_name: bankForm.bank_name,
                  account_number: bankForm.account_number.trim() || undefined,
                  ifsc_code: bankForm.ifsc_code,
                  upi_vpa: bankForm.upi_vpa || undefined,
                  razorpay_linked_account_id: bankForm.razorpay_linked_account_id || undefined,
                  platform_commission_percent: isSuperAdmin ? Number(bankForm.platform_commission_percent) : undefined,
                  settlement_enabled: bankForm.settlement_enabled,
                });
                setBankForm((prev) => ({ ...prev, account_number: '' }));
                setMsg('Linked bank payout account saved (account number encrypted with Fernet).');
                await loadAll();
              } catch (err) {
                setErrorMsg(err.message || 'Could not save bank account.');
              } finally {
                setBusy(false);
              }
            }}
            className="card"
            style={{ padding: '22px', display: 'flex', flexDirection: 'column', gap: '14px' }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '10px' }}>
              <div>
                <h3 style={{ margin: 0, fontWeight: 800 }}>Linked Bank Account &amp; Razorpay Route</h3>
                <p style={{ margin: '4px 0 0', fontSize: '0.82rem', color: 'var(--text-muted)' }}>
                  Ticket share routes straight into this theater&apos;s linked bank account via Razorpay Route transfers.
                </p>
              </div>
              {payoutInfo?.account && (
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <span className="badge-pill" style={{ background: payoutInfo.account.kyc_status === 'Verified' ? 'rgba(16,185,129,0.15)' : 'rgba(245,158,11,0.15)', color: payoutInfo.account.kyc_status === 'Verified' ? '#10b981' : '#f59e0b' }}>
                    KYC: {payoutInfo.account.kyc_status}
                  </span>
                  {isSuperAdmin && payoutInfo.account.kyc_status !== 'Verified' && (
                    <button
                      type="button"
                      className="btn-outline"
                      style={{ padding: '4px 10px', fontSize: '0.75rem', color: '#10b981' }}
                      disabled={busy}
                      onClick={async () => {
                        setBusy(true); setErrorMsg(''); setMsg('');
                        try {
                          await adminApi.updatePayoutKyc(selectedTheaterId, 'Verified');
                          setMsg('Payout KYC verified.');
                          await loadAll();
                        } catch (err) {
                          setErrorMsg(err.message || 'Could not verify payout KYC.');
                        } finally {
                          setBusy(false);
                        }
                      }}
                    >
                      Verify KYC
                    </button>
                  )}
                </div>
              )}
            </div>

            {payoutInfo?.summary && (
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: '10px' }}>
                <div style={{ padding: '12px', borderRadius: '8px', background: 'var(--bg-secondary)' }}>
                  <div style={{ fontSize: '0.72rem', color: 'var(--teal-primary)', fontWeight: 700 }}>THEATER DIRECT SHARE</div>
                  <div style={{ fontSize: '1.3rem', fontWeight: 800, color: 'var(--teal-primary)' }}>{formatINR(payoutInfo.summary.total_theater_share)}</div>
                </div>
                <div style={{ padding: '12px', borderRadius: '8px', background: 'var(--bg-secondary)' }}>
                  <div style={{ fontSize: '0.72rem', color: 'var(--text-dim)', fontWeight: 700 }}>PLATFORM FEE / GST</div>
                  <div style={{ fontSize: '1.3rem', fontWeight: 800 }}>{formatINR(payoutInfo.summary.total_platform_fee)}</div>
                </div>
                <div style={{ padding: '12px', borderRadius: '8px', background: 'var(--bg-secondary)' }}>
                  <div style={{ fontSize: '0.72rem', color: 'var(--text-dim)', fontWeight: 700 }}>MASKED ACCOUNT</div>
                  <div style={{ fontSize: '1.05rem', fontWeight: 700 }}>{payoutInfo.account?.account_number_masked || 'Not configured'}</div>
                </div>
              </div>
            )}

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '12px' }}>
              <label style={{ display: 'flex', flexDirection: 'column', gap: '5px', fontSize: '0.82rem', fontWeight: 600 }}>
                Account Holder Name *
                <input className="input-field" required value={bankForm.account_holder_name} onChange={(e) => setBankForm({ ...bankForm, account_holder_name: e.target.value })} placeholder="Registered cinema entity name" />
              </label>
              <label style={{ display: 'flex', flexDirection: 'column', gap: '5px', fontSize: '0.82rem', fontWeight: 600 }}>
                Bank Name *
                <input className="input-field" required value={bankForm.bank_name} onChange={(e) => setBankForm({ ...bankForm, bank_name: e.target.value })} placeholder="e.g., HDFC Bank" />
              </label>
              <label style={{ display: 'flex', flexDirection: 'column', gap: '5px', fontSize: '0.82rem', fontWeight: 600 }}>
                Account Number {payoutInfo?.configured ? '(leave blank to keep existing)' : '*'}
                <input className="input-field" type="password" required={!payoutInfo?.configured} value={bankForm.account_number} onChange={(e) => setBankForm({ ...bankForm, account_number: e.target.value })} placeholder={payoutInfo?.account?.account_number_masked || 'Enter bank account number'} />
              </label>
              <label style={{ display: 'flex', flexDirection: 'column', gap: '5px', fontSize: '0.82rem', fontWeight: 600 }}>
                IFSC Code *
                <input className="input-field" required value={bankForm.ifsc_code} onChange={(e) => setBankForm({ ...bankForm, ifsc_code: e.target.value.toUpperCase() })} placeholder="HDFC0001234" />
              </label>
              <label style={{ display: 'flex', flexDirection: 'column', gap: '5px', fontSize: '0.82rem', fontWeight: 600 }}>
                Razorpay Route Linked Account ID
                <input className="input-field" value={bankForm.razorpay_linked_account_id} onChange={(e) => setBankForm({ ...bankForm, razorpay_linked_account_id: e.target.value })} placeholder="acc_XXXXXXXXXXXXXX" />
              </label>
              <label style={{ display: 'flex', flexDirection: 'column', gap: '5px', fontSize: '0.82rem', fontWeight: 600 }}>
                UPI VPA (Optional)
                <input className="input-field" value={bankForm.upi_vpa} onChange={(e) => setBankForm({ ...bankForm, upi_vpa: e.target.value })} placeholder="cinema@hdfcbank" />
              </label>
              {isSuperAdmin && (
                <label style={{ display: 'flex', flexDirection: 'column', gap: '5px', fontSize: '0.82rem', fontWeight: 600 }}>
                  Platform Commission %
                  <input type="number" step="0.1" min={0} max={50} className="input-field" value={bankForm.platform_commission_percent} onChange={(e) => setBankForm({ ...bankForm, platform_commission_percent: e.target.value })} />
                </label>
              )}
              <label style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '0.84rem', fontWeight: 600, marginTop: '18px' }}>
                <input type="checkbox" checked={bankForm.settlement_enabled} onChange={(e) => setBankForm({ ...bankForm, settlement_enabled: e.target.checked })} />
                Enable Split Transfers to Linked Bank
              </label>
            </div>
            <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
              <button type="submit" disabled={busy} className="btn-primary">{busy ? 'Saving…' : 'Save Bank Payout Account'}</button>
            </div>
          </form>

          <div className="card" style={{ padding: '20px' }}>
            <h3 style={{ margin: '0 0 12px', fontWeight: 800 }}>Split-Settlement Ledger ({settlements.length})</h3>
            {settlements.length === 0 ? (
              <div style={{ fontSize: '0.86rem', color: 'var(--text-muted)' }}>No settled payments yet.</div>
            ) : (
              <div style={{ overflowX: 'auto' }}>
                <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.82rem' }}>
                  <thead>
                    <tr style={{ textAlign: 'left', borderBottom: '1px solid var(--border-subtle)', color: 'var(--text-muted)' }}>
                      <th style={{ padding: '8px' }}>Booking</th>
                      <th style={{ padding: '8px' }}>Channel</th>
                      <th style={{ padding: '8px' }}>Gross</th>
                      <th style={{ padding: '8px' }}>Theater Share</th>
                      <th style={{ padding: '8px' }}>Platform Fee</th>
                      <th style={{ padding: '8px' }}>Transfer ID</th>
                      <th style={{ padding: '8px' }}>Settlement</th>
                    </tr>
                  </thead>
                  <tbody>
                    {settlements.map((s) => (
                      <tr key={s.payment_id} style={{ borderBottom: '1px solid var(--border-subtle)' }}>
                        <td style={{ padding: '8px', fontWeight: 700 }}>{s.booking_reference}</td>
                        <td style={{ padding: '8px' }}>{s.booking_source}</td>
                        <td style={{ padding: '8px' }}>{formatINR(s.gross_amount)}</td>
                        <td style={{ padding: '8px', color: 'var(--teal-primary)', fontWeight: 700 }}>{formatINR(s.theater_share_amount)}</td>
                        <td style={{ padding: '8px' }}>{formatINR(s.platform_fee_amount)}</td>
                        <td style={{ padding: '8px' }}><code>{s.transfer_id || '—'}</code></td>
                        <td style={{ padding: '8px' }}>
                          <span className="badge-pill badge-teal" style={{ fontSize: '0.7rem' }}>{s.settlement_status}</span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {tab === 'closing' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
          <div className="card" style={{ padding: '20px', display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: '12px', alignItems: 'center' }}>
            <div style={{ display: 'flex', gap: '10px', alignItems: 'center', flexWrap: 'wrap' }}>
              <input type="date" className="input-field" value={closingDate} onChange={(e) => setClosingDate(e.target.value)} />
              <button type="button" className="btn-outline" onClick={handleDownloadClosingCsv}>
                <Download size={14} /> Download CSV
              </button>
            </div>
            <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
              <button type="button" disabled={busy} className="btn-outline" onClick={handleLifecycleSweep}>
                <RefreshCw size={14} /> Run Show Lifecycle Sweep
              </button>
              <button type="button" disabled={busy} className="btn-primary" onClick={handleReconcile}>
                <ShieldCheck size={14} /> Reconcile Payments
              </button>
            </div>
          </div>

          {closingReport && (
            <div className="card" style={{ padding: '22px' }}>
              <h3 style={{ margin: '0 0 14px', fontWeight: 800 }}>Daily Closing Summary ({closingReport.report_date} · IST)</h3>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(175px, 1fr))', gap: '12px' }}>
                <div style={{ padding: '12px', borderRadius: '8px', background: 'var(--bg-secondary)' }}>
                  <div style={{ fontSize: '0.72rem', color: 'var(--text-dim)', fontWeight: 700 }}>GROSS SALES</div>
                  <div style={{ fontSize: '1.35rem', fontWeight: 800 }}>{formatINR(closingReport.gross_sales)}</div>
                </div>
                <div style={{ padding: '12px', borderRadius: '8px', background: 'var(--bg-secondary)' }}>
                  <div style={{ fontSize: '0.72rem', color: 'var(--text-dim)', fontWeight: 700 }}>REFUNDS APPROVED</div>
                  <div style={{ fontSize: '1.35rem', fontWeight: 800, color: '#ef4444' }}>- {formatINR(closingReport.refunds_approved)}</div>
                </div>
                <div style={{ padding: '12px', borderRadius: '8px', background: 'var(--bg-secondary)' }}>
                  <div style={{ fontSize: '0.72rem', color: 'var(--teal-primary)', fontWeight: 700 }}>NET CLOSING TOTAL</div>
                  <div style={{ fontSize: '1.35rem', fontWeight: 800, color: 'var(--teal-primary)' }}>{formatINR(closingReport.net_closing_total)}</div>
                </div>
                <div style={{ padding: '12px', borderRadius: '8px', background: 'var(--bg-secondary)' }}>
                  <div style={{ fontSize: '0.72rem', color: 'var(--text-dim)', fontWeight: 700 }}>TICKETS / CHECK-INS</div>
                  <div style={{ fontSize: '1.35rem', fontWeight: 800 }}>{closingReport.tickets_sold} / {closingReport.qr_checked_in}</div>
                </div>
                <div style={{ padding: '12px', borderRadius: '8px', background: 'var(--bg-secondary)' }}>
                  <div style={{ fontSize: '0.72rem', color: 'var(--text-dim)', fontWeight: 700 }}>ONLINE</div>
                  <div style={{ fontSize: '1.1rem', fontWeight: 700 }}>{closingReport.online?.bookings || 0} ({formatINR(closingReport.online?.amount || 0)})</div>
                </div>
                <div style={{ padding: '12px', borderRadius: '8px', background: 'var(--bg-secondary)' }}>
                  <div style={{ fontSize: '0.72rem', color: 'var(--text-dim)', fontWeight: 700 }}>COUNTER</div>
                  <div style={{ fontSize: '1.1rem', fontWeight: 700 }}>{closingReport.counter?.bookings || 0} ({formatINR(closingReport.counter?.amount || 0)})</div>
                </div>
              </div>
              <div style={{ marginTop: '14px', fontSize: '0.84rem', color: 'var(--text-muted)' }}>
                Convenience Fees: <strong>{formatINR(closingReport.convenience_fees)}</strong> · GST: <strong>{formatINR(closingReport.gst_collected)}</strong> · Discounts: <strong>{formatINR(closingReport.discounts_given)}</strong> · Cancelled: <strong>{closingReport.cancelled_bookings}</strong> · Expired: <strong>{closingReport.expired_bookings}</strong>
              </div>
            </div>
          )}

          {isSuperAdmin && opsStatus && (
            <div className="card" style={{ padding: '20px' }}>
              <h3 style={{ margin: '0 0 10px', fontWeight: 800 }}>Platform Operational Health</h3>
              <div style={{ fontSize: '0.84rem', display: 'flex', flexWrap: 'wrap', gap: '16px' }}>
                <span>Status: <strong style={{ color: opsStatus.status === 'healthy' ? '#10b981' : '#f59e0b' }}>{opsStatus.status}</strong></span>
                <span>Redis: <strong>{opsStatus.redis_connected ? 'Connected' : 'Down'}</strong></span>
                <span>Pending Theaters: <strong>{opsStatus.counts?.pending_theater_approvals}</strong></span>
                <span>Pending Refunds: <strong>{opsStatus.counts?.pending_refund_requests}</strong></span>
                <span>Stale Pending Payments: <strong>{opsStatus.counts?.stale_pending_payments}</strong></span>
                <span>Active Shows: <strong>{opsStatus.counts?.active_shows}</strong></span>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
