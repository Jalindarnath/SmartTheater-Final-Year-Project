import React, { useCallback, useEffect, useState } from 'react';
import {
  ShieldCheck,
  Building2,
  Megaphone,
  Film,
  CheckCircle2,
  AlertCircle,
  ExternalLink,
  RefreshCw,
  Send,
} from 'lucide-react';
import { adminApi } from '../services/api';
import { formatINR, formatISTDateTime } from '../utils/formatters';

export default function PlatformGovernancePage() {
  const [tab, setTab] = useState('overview');
  const [overview, setOverview] = useState(null);
  const [theaters, setTheaters] = useState([]);
  const [moviesAudit, setMoviesAudit] = useState(null);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [bcForm, setBcForm] = useState({ title: '', message: '', category: 'system', theater_id: '' });

  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [errorMsg, setErrorMsg] = useState('');

  const customerUrl = import.meta.env.VITE_CUSTOMER_APP_URL || 'http://localhost:5173';

  const loadAll = useCallback(async () => {
    setLoading(true);
    setErrorMsg('');
    try {
      const [ov, th, ma] = await Promise.all([
        adminApi.getPlatformOverview(),
        adminApi.getPlatformTheaters({ status: statusFilter || undefined, search: search || undefined }),
        adminApi.getPlatformMoviesAudit(),
      ]);
      setOverview(ov);
      setTheaters(th || []);
      setMoviesAudit(ma);
    } catch (err) {
      setErrorMsg(err.message || 'Could not load platform overview.');
    } finally {
      setLoading(false);
    }
  }, [statusFilter, search]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const handleStatusChange = async (theaterId, newStatus) => {
    setBusy(true); setMsg(''); setErrorMsg('');
    try {
      await adminApi.updateTheaterStatus(theaterId, { status: newStatus });
      setMsg(`Theater status updated to ${newStatus}.`);
      await loadAll();
    } catch (err) {
      setErrorMsg(err.message || 'Failed to update theater status.');
    } finally {
      setBusy(false);
    }
  };

  const handleBroadcast = async (e) => {
    e.preventDefault();
    setBusy(true); setMsg(''); setErrorMsg('');
    try {
      const res = await adminApi.broadcastPlatformNotification({
        title: bcForm.title,
        message: bcForm.message,
        category: bcForm.category,
        theater_id: bcForm.theater_id || undefined,
      });
      setMsg(`Notification delivered to ${res.recipients_notified} theater admin account(s).`);
      setBcForm({ title: '', message: '', category: 'system', theater_id: '' });
      await loadAll();
    } catch (err) {
      setErrorMsg(err.message || 'Broadcast failed.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '12px' }}>
        <div>
          <h1 style={{ fontSize: '1.55rem', fontWeight: 800, display: 'flex', alignItems: 'center', gap: '8px', margin: 0 }}>
            <ShieldCheck size={24} color="var(--teal-primary)" />
            Super Admin Platform Control
          </h1>
          <p style={{ color: 'var(--text-muted)', fontSize: '0.86rem', margin: '4px 0 0' }}>
            Platform-wide monitoring, theater approvals, broadcasts, movie catalog quality audit, and system health.
          </p>
        </div>
        <button type="button" onClick={loadAll} disabled={loading} className="btn-outline">
          <RefreshCw size={14} /> Refresh
        </button>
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
          { key: 'overview', label: 'Platform Overview', icon: ShieldCheck },
          { key: 'theaters', label: `Theaters & Approvals (${theaters.length})`, icon: Building2 },
          { key: 'broadcast', label: 'Broadcast Notifications', icon: Megaphone },
          { key: 'movies', label: 'Movies Audit & Health', icon: Film },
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

      {tab === 'overview' && overview && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '18px' }}>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))', gap: '12px' }}>
            <div className="card" style={{ padding: '16px' }}>
              <div style={{ fontSize: '0.72rem', fontWeight: 700, color: 'var(--text-dim)' }}>REGISTERED THEATERS</div>
              <div style={{ fontSize: '1.7rem', fontWeight: 800 }}>{overview.theaters.total}</div>
              <div style={{ fontSize: '0.76rem', color: 'var(--text-muted)' }}>
                {overview.theaters.active} active · {overview.theaters.pending} pending · {overview.theaters.suspended} suspended
              </div>
            </div>
            <div className="card" style={{ padding: '16px' }}>
              <div style={{ fontSize: '0.72rem', fontWeight: 700, color: 'var(--text-dim)' }}>PLATFORM CUSTOMERS</div>
              <div style={{ fontSize: '1.7rem', fontWeight: 800 }}>{overview.users.total_customers}</div>
              <div style={{ fontSize: '0.76rem', color: 'var(--text-muted)' }}>
                {overview.users.total_theater_admins} theater admins
              </div>
            </div>
            <div className="card" style={{ padding: '16px' }}>
              <div style={{ fontSize: '0.72rem', fontWeight: 700, color: 'var(--teal-primary)' }}>PLATFORM NET REVENUE</div>
              <div style={{ fontSize: '1.7rem', fontWeight: 800, color: 'var(--teal-primary)' }}>{formatINR(overview.revenue.net)}</div>
              <div style={{ fontSize: '0.76rem', color: 'var(--text-muted)' }}>
                Gross {formatINR(overview.revenue.gross)} · Refunds {formatINR(overview.revenue.refunds_approved)}
              </div>
            </div>
            <div className="card" style={{ padding: '16px' }}>
              <div style={{ fontSize: '0.72rem', fontWeight: 700, color: 'var(--text-dim)' }}>TOTAL BOOKINGS</div>
              <div style={{ fontSize: '1.7rem', fontWeight: 800 }}>{overview.bookings.total}</div>
              <div style={{ fontSize: '0.76rem', color: 'var(--text-muted)' }}>
                {overview.bookings.confirmed} confirmed · {overview.bookings.cancelled} cancelled
              </div>
            </div>
            <div className="card" style={{ padding: '16px' }}>
              <div style={{ fontSize: '0.72rem', fontWeight: 700, color: 'var(--text-dim)' }}>SUPPORT &amp; PAYMENTS</div>
              <div style={{ fontSize: '1.25rem', fontWeight: 800, marginTop: '6px' }}>
                {overview.support.open_tickets} open tickets
              </div>
              <div style={{ fontSize: '0.76rem', color: 'var(--text-muted)' }}>
                {overview.revenue.pending_refunds} pending refunds · {overview.revenue.failed_payments} failed pay
              </div>
            </div>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(340px, 1fr))', gap: '16px' }}>
            <div className="card" style={{ padding: '18px' }}>
              <h3 style={{ margin: '0 0 12px', fontWeight: 800 }}>Top Performing Theaters</h3>
              {overview.top_theaters.length === 0 ? (
                <div style={{ color: 'var(--text-muted)', fontSize: '0.86rem' }}>No confirmed bookings yet.</div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                  {overview.top_theaters.map((t) => (
                    <div key={t.theater_id} style={{ display: 'flex', justifyContent: 'space-between', padding: '8px 10px', borderRadius: '8px', background: 'var(--bg-secondary)', fontSize: '0.85rem' }}>
                      <div><strong>{t.name}</strong> <span style={{ color: 'var(--text-muted)' }}>({t.city})</span></div>
                      <div><strong>{formatINR(t.revenue)}</strong> · {t.bookings} bk</div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="card" style={{ padding: '18px' }}>
              <h3 style={{ margin: '0 0 12px', fontWeight: 800 }}>Recent Platform Activity</h3>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', maxHeight: '280px', overflowY: 'auto' }}>
                {overview.recent_activities.map((a) => (
                  <div key={a.id} style={{ padding: '8px 10px', borderRadius: '8px', background: 'var(--bg-secondary)', fontSize: '0.8rem' }}>
                    <div><strong>{a.action}</strong> — {a.summary}</div>
                    <div style={{ color: 'var(--text-dim)', fontSize: '0.72rem' }}>
                      {a.actor_name} ({a.actor_role}) · {a.created_at ? formatISTDateTime(a.created_at) : '—'}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {tab === 'theaters' && (
        <div className="card" style={{ padding: '18px' }}>
          <div style={{ display: 'flex', gap: '10px', marginBottom: '14px', flexWrap: 'wrap' }}>
            <input className="input-field" placeholder="Search theater or city..." value={search} onChange={(e) => setSearch(e.target.value)} style={{ maxWidth: '280px' }} />
            <select className="input-field" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} style={{ maxWidth: '180px' }}>
              <option value="">All Statuses</option>
              <option value="Active">Active</option>
              <option value="Pending">Pending</option>
              <option value="Suspended">Suspended</option>
            </select>
          </div>

          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.84rem' }}>
              <thead>
                <tr style={{ textAlign: 'left', borderBottom: '1px solid var(--border-subtle)', color: 'var(--text-muted)' }}>
                  <th style={{ padding: '8px' }}>Theater</th>
                  <th style={{ padding: '8px' }}>City</th>
                  <th style={{ padding: '8px' }}>Status</th>
                  <th style={{ padding: '8px' }}>Screens / Shows</th>
                  <th style={{ padding: '8px' }}>Bookings / Rev</th>
                  <th style={{ padding: '8px' }}>Admin</th>
                  <th style={{ padding: '8px' }}>Actions</th>
                </tr>
              </thead>
              <tbody>
                {theaters.map((t) => (
                  <tr key={t.id} style={{ borderBottom: '1px solid var(--border-subtle)' }}>
                    <td style={{ padding: '10px 8px', fontWeight: 700 }}>
                      {t.name}
                      {t.slug && (
                        <a href={`${customerUrl}/theater/${t.slug}`} target="_blank" rel="noreferrer" style={{ marginLeft: '6px', color: 'var(--teal-primary)' }}>
                          <ExternalLink size={12} />
                        </a>
                      )}
                    </td>
                    <td style={{ padding: '10px 8px' }}>{t.city}</td>
                    <td style={{ padding: '10px 8px' }}>
                      <span className="badge-pill" style={{ background: t.status === 'Active' ? 'rgba(16,185,129,0.14)' : t.status === 'Pending' ? 'rgba(245,158,11,0.14)' : 'rgba(239,68,68,0.14)', color: t.status === 'Active' ? '#10b981' : t.status === 'Pending' ? '#f59e0b' : '#ef4444' }}>
                        {t.status}
                      </span>
                    </td>
                    <td style={{ padding: '10px 8px' }}>{t.screens_count} / {t.active_shows_count}</td>
                    <td style={{ padding: '10px 8px' }}>{t.confirmed_bookings} / {formatINR(t.gross_revenue)}</td>
                    <td style={{ padding: '10px 8px', fontSize: '0.78rem', color: 'var(--text-muted)' }}>
                      {t.admin_emails.length ? t.admin_emails.join(', ') : '—'}
                    </td>
                    <td style={{ padding: '10px 8px', display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                      {t.status !== 'Active' && (
                        <button type="button" disabled={busy} className="btn-outline" style={{ padding: '4px 8px', fontSize: '0.74rem', color: '#10b981' }} onClick={() => handleStatusChange(t.id, 'Active')}>
                          Approve
                        </button>
                      )}
                      {t.status !== 'Suspended' && (
                        <button type="button" disabled={busy} className="btn-outline" style={{ padding: '4px 8px', fontSize: '0.74rem', color: '#ef4444' }} onClick={() => handleStatusChange(t.id, 'Suspended')}>
                          Suspend
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === 'broadcast' && (
        <form onSubmit={handleBroadcast} className="card" style={{ padding: '22px', maxWidth: '640px', display: 'flex', flexDirection: 'column', gap: '12px' }}>
          <h3 style={{ margin: 0, fontWeight: 800 }}>Broadcast Notification to Theater Admins</h3>
          <label style={{ display: 'flex', flexDirection: 'column', gap: '5px', fontSize: '0.82rem', fontWeight: 600 }}>
            Target Audience
            <select className="input-field" value={bcForm.theater_id} onChange={(e) => setBcForm({ ...bcForm, theater_id: e.target.value })}>
              <option value="">All Registered Theaters</option>
              {theaters.map((t) => (
                <option key={t.id} value={t.id}>{t.name} ({t.city})</option>
              ))}
            </select>
          </label>
          <label style={{ display: 'flex', flexDirection: 'column', gap: '5px', fontSize: '0.82rem', fontWeight: 600 }}>
            Category
            <select className="input-field" value={bcForm.category} onChange={(e) => setBcForm({ ...bcForm, category: e.target.value })}>
              <option value="system">System / Maintenance</option>
              <option value="promo">Platform Policy / Promo</option>
              <option value="show">Show Operations</option>
            </select>
          </label>
          <label style={{ display: 'flex', flexDirection: 'column', gap: '5px', fontSize: '0.82rem', fontWeight: 600 }}>
            Title *
            <input className="input-field" required value={bcForm.title} onChange={(e) => setBcForm({ ...bcForm, title: e.target.value })} placeholder="e.g., Scheduled Maintenance Window" />
          </label>
          <label style={{ display: 'flex', flexDirection: 'column', gap: '5px', fontSize: '0.82rem', fontWeight: 600 }}>
            Message *
            <textarea className="input-field" rows={4} required value={bcForm.message} onChange={(e) => setBcForm({ ...bcForm, message: e.target.value })} placeholder="Details delivered directly to theater admin accounts..." />
          </label>
          <button type="submit" disabled={busy} className="btn-primary" style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: '6px' }}>
            <Send size={14} /> {busy ? 'Sending…' : 'Send Broadcast'}
          </button>
        </form>
      )}

      {tab === 'movies' && moviesAudit && overview && (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))', gap: '16px' }}>
          <div className="card" style={{ padding: '18px' }}>
            <h3 style={{ margin: '0 0 10px', fontWeight: 800 }}>Catalog Quality Audit ({moviesAudit.total_movies} movies)</h3>
            <div style={{ fontSize: '0.84rem', marginBottom: '10px' }}>
              Duplicate title groups: <strong>{moviesAudit.duplicate_groups.length}</strong> · Incomplete records: <strong>{moviesAudit.incomplete_movies.length}</strong>
            </div>
            {moviesAudit.incomplete_movies.length > 0 && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '6px', maxHeight: '240px', overflowY: 'auto' }}>
                {moviesAudit.incomplete_movies.map((m) => (
                  <div key={m.id} style={{ padding: '8px', borderRadius: '6px', background: 'var(--bg-secondary)', fontSize: '0.8rem' }}>
                    <strong>{m.title}</strong> — missing: {m.missing_fields.join(', ')}
                  </div>
                ))}
              </div>
            )}
          </div>
          <div className="card" style={{ padding: '18px' }}>
            <h3 style={{ margin: '0 0 10px', fontWeight: 800 }}>System &amp; Gateway Configuration</h3>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', fontSize: '0.86rem' }}>
              <div>Environment: <strong>{overview.system.environment}</strong></div>
              <div>Redis Lock Service: <strong style={{ color: overview.system.redis_connected ? '#10b981' : '#ef4444' }}>{overview.system.redis_connected ? 'Connected' : 'Unavailable'}</strong></div>
              <div>Payment Gateway Mode: <strong>{overview.system.payment_mode}</strong></div>
              <div>Last Checked: <strong>{formatISTDateTime(overview.system.checked_at)}</strong></div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
