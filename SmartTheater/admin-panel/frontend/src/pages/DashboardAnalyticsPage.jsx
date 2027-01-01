import React, { useCallback, useEffect, useState } from 'react';
import {
  Download,
  RefreshCw,
  Brain,
  Sliders,
  AlertCircle,
  CheckCircle2,
  Sparkles,
} from 'lucide-react';
import { adminApi } from '../services/api';
import { formatINR } from '../utils/formatters';
import { useAuth } from '../contexts/AuthContext';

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

export default function DashboardAnalyticsPage() {
  const { isSuperAdmin } = useAuth();
  const [days, setDays] = useState(7);
  const [preset, setPreset] = useState('7d');
  const [data, setData] = useState(null);
  const [metrics, setMetrics] = useState(null);
  const [rulesData, setRulesData] = useState(null);
  const [thresholdInput, setThresholdInput] = useState('0.70');
  const [ruleNote, setRuleNote] = useState('');
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState('');
  const [statusMsg, setStatusMsg] = useState('');
  const [busyAction, setBusyAction] = useState(false);

  const buildRangeParams = useCallback(() => {
    const today = new Date();
    const fmt = (dt) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(dt);
    if (preset === 'today') {
      const d = fmt(today);
      return { start_date: d, end_date: d };
    }
    if (preset === 'yesterday') {
      const y = new Date(today.getTime() - 86400000);
      const d = fmt(y);
      return { start_date: d, end_date: d };
    }
    return { days };
  }, [days, preset]);

  const loadAll = useCallback(async () => {
    setLoading(true);
    setErrorMsg('');
    try {
      const rangeParams = buildRangeParams();
      const [analyticsRes, modelRes, rulesRes] = await Promise.all([
        adminApi.getAnalytics(rangeParams),
        isSuperAdmin ? adminApi.getModelMetrics().catch(() => null) : Promise.resolve(null),
        isSuperAdmin ? adminApi.getRules().catch(() => null) : Promise.resolve(null),
      ]);
      setData(analyticsRes);
      setMetrics(modelRes);
      setRulesData(rulesRes);
      if (rulesRes?.rules?.confidence_threshold != null) {
        setThresholdInput(String(rulesRes.rules.confidence_threshold));
      }
    } catch (err) {
      setErrorMsg(err.message || 'Unable to load analytics.');
    } finally {
      setLoading(false);
    }
  }, [buildRangeParams, isSuperAdmin]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const handleExportCsv = async () => {
    try {
      const blob = await adminApi.exportAnalyticsCsv(buildRangeParams());
      downloadBlob(blob, `smarttheater_analytics_${preset}.csv`);
    } catch (err) {
      setErrorMsg(err.message || 'CSV export failed.');
    }
  };

  const handleExportFeedback = async () => {
    try {
      const blob = await adminApi.exportFeedback('csv');
      downloadBlob(blob, 'ticket_feedback_logs.csv');
    } catch (err) {
      setErrorMsg(err.message || 'Feedback export failed.');
    }
  };

  const handleRetrain = async () => {
    setBusyAction(true);
    setErrorMsg('');
    setStatusMsg('');
    try {
      const res = await adminApi.retrainModel();
      const acc = res.active_accuracy ?? res.accuracy;
      const promotedTxt = res.promoted === false ? 'Candidate not promoted (kept active model).' : `Promoted ${res.active_version || res.model_version || 'updated model'}.`;
      setStatusMsg(
        `Retrain complete (${res.feedback_rows_used || 0} feedback samples). ${promotedTxt}${
          acc != null ? ` Accuracy: ${(Number(acc) <= 1 ? Number(acc) * 100 : Number(acc)).toFixed(1)}%.` : ''
        }`,
      );
      await loadAll();
    } catch (err) {
      setErrorMsg(err.message || 'Retraining failed.');
    } finally {
      setBusyAction(false);
    }
  };

  const handleSaveThreshold = async (e) => {
    e.preventDefault();
    const val = Number(thresholdInput);
    if (!Number.isFinite(val) || val < 0 || val > 1) {
      setErrorMsg('Confidence threshold must be between 0.0 and 1.0.');
      return;
    }
    setBusyAction(true);
    setErrorMsg('');
    setStatusMsg('');
    try {
      await adminApi.updateRules({
        confidence_threshold: val,
        note: ruleNote.trim() || `Updated confidence threshold to ${val}`,
      });
      setRuleNote('');
      setStatusMsg(`Routing rules updated (confidence threshold: ${val}).`);
      await loadAll();
    } catch (err) {
      setErrorMsg(err.message || 'Failed to save rules.');
    } finally {
      setBusyAction(false);
    }
  };

  const maxTrendRev = Math.max(1, ...(data?.booking_trend || []).map((b) => Number(b.revenue || 0)));

  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: '16px', marginBottom: '22px' }}>
        <div>
          <h1 style={{ fontSize: '1.85rem', fontWeight: 800, marginBottom: '4px' }}>Dashboard & Analytics</h1>
          <p style={{ color: 'var(--text-muted)', fontSize: '0.88rem', margin: 0 }}>
            Real-time PostgreSQL revenue, RevPAS, occupancy, SLA compliance, and AI ticket triage metrics.
          </p>
        </div>

        <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center' }}>
          {[
            { key: 'today', label: 'Today', d: 1 },
            { key: 'yesterday', label: 'Yesterday', d: 1 },
            { key: '7d', label: 'Last 7d', d: 7 },
            { key: '30d', label: 'Last 30d', d: 30 },
            { key: '90d', label: 'Last 90d', d: 90 },
          ].map((p) => (
            <button
              key={p.key}
              type="button"
              onClick={() => { setPreset(p.key); setDays(p.d); }}
              className={preset === p.key ? 'btn-navy' : 'btn-outline'}
              style={{ padding: '7px 12px', fontSize: '0.8rem' }}
            >
              {p.label}
            </button>
          ))}
          <button type="button" onClick={handleExportCsv} className="btn-outline" style={{ padding: '7px 12px', fontSize: '0.8rem' }}>
            <Download size={14} />
            <span>Export CSV</span>
          </button>
          <button type="button" onClick={loadAll} disabled={loading} className="btn-teal" style={{ padding: '7px 13px', fontSize: '0.8rem' }}>
            <RefreshCw size={14} />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      {statusMsg && (
        <div role="status" style={{ padding: '11px 14px', marginBottom: '16px', borderRadius: 'var(--radius-md)', background: 'var(--success-soft)', border: '1px solid var(--success-border)', color: 'var(--success-text)', fontSize: '0.86rem' }}>
          <CheckCircle2 size={15} style={{ verticalAlign: 'middle', marginRight: '6px' }} />
          {statusMsg}
        </div>
      )}

      {errorMsg && (
        <div role="alert" style={{ padding: '11px 14px', marginBottom: '16px', borderRadius: 'var(--radius-md)', background: 'var(--danger-soft)', border: '1px solid var(--danger-border)', color: 'var(--danger-text)', fontSize: '0.86rem' }}>
          <AlertCircle size={15} style={{ verticalAlign: 'middle', marginRight: '6px' }} />
          {errorMsg}
        </div>
      )}

      {loading || !data ? (
        <div className="card" style={{ padding: '44px', textAlign: 'center', color: 'var(--text-muted)' }}>
          Loading live analytics…
        </div>
      ) : (
        <>
          {/* KPI Grid */}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '14px', marginBottom: '20px' }}>
            <div className="card" style={{ padding: '18px 20px' }}>
              <div style={{ fontSize: '0.73rem', fontWeight: 700, color: 'var(--text-dim)' }}>CONFIRMED BOOKINGS</div>
              <div style={{ fontSize: '1.8rem', fontWeight: 800, marginTop: '4px' }}>{data.total_bookings}</div>
            </div>
            <div className="card" style={{ padding: '18px 20px' }}>
              <div style={{ fontSize: '0.73rem', fontWeight: 700, color: 'var(--teal-primary)' }}>NET COLLECTION</div>
              <div style={{ fontSize: '1.8rem', fontWeight: 800, color: 'var(--teal-primary)', marginTop: '4px' }}>
                {formatINR(data.net_revenue)}
              </div>
              <div style={{ fontSize: '0.74rem', color: 'var(--text-muted)' }}>
                Gross {formatINR(data.gross_booking_value || 0)} · Refunds {formatINR(data.refunds_total || 0)}
              </div>
            </div>
            <div className="card" style={{ padding: '18px 20px' }}>
              <div style={{ fontSize: '0.73rem', fontWeight: 700, color: 'var(--text-dim)' }}>TODAY&apos;S BOX OFFICE</div>
              <div style={{ fontSize: '1.55rem', fontWeight: 800, marginTop: '4px' }}>
                {formatINR(data.today_collection || 0)}
              </div>
              <div style={{ fontSize: '0.74rem', color: 'var(--text-muted)' }}>
                {data.today_shows || 0} shows · {data.today_tickets_sold || 0} tickets sold
              </div>
            </div>
            <div className="card" style={{ padding: '18px 20px' }}>
              <div style={{ fontSize: '0.73rem', fontWeight: 700, color: 'var(--text-dim)' }}>ONLINE VS COUNTER</div>
              <div style={{ fontSize: '1.25rem', fontWeight: 800, marginTop: '6px' }}>
                {data.online_vs_counter?.online_bookings || 0} / {data.online_vs_counter?.counter_bookings || 0}
              </div>
              <div style={{ fontSize: '0.74rem', color: 'var(--text-muted)' }}>
                Online {formatINR(data.online_vs_counter?.online_revenue || 0)} · Counter {formatINR(data.online_vs_counter?.counter_revenue || 0)}
              </div>
            </div>
            <div className="card" style={{ padding: '18px 20px' }}>
              <div style={{ fontSize: '0.73rem', fontWeight: 700, color: 'var(--text-dim)' }}>AVG SEAT OCCUPANCY</div>
              <div style={{ fontSize: '1.8rem', fontWeight: 800, marginTop: '4px' }}>{data.average_occupancy}%</div>
              <div style={{ fontSize: '0.76rem', color: 'var(--text-muted)' }}>RevPAS: {formatINR(data.revpas, { alwaysShowPaise: true })}</div>
            </div>
            <div className="card" style={{ padding: '18px 20px' }}>
              <div style={{ fontSize: '0.73rem', fontWeight: 700, color: 'var(--warning-text)' }}>OPEN / ESCALATED TICKETS</div>
              <div style={{ fontSize: '1.8rem', fontWeight: 800, marginTop: '4px' }}>
                {data.open_support_tickets}{' '}
                <span style={{ fontSize: '0.9rem', color: 'var(--danger-text)' }}>({data.escalated_tickets} urgent)</span>
              </div>
            </div>
            <div className="card" style={{ padding: '18px 20px' }}>
              <div style={{ fontSize: '0.73rem', fontWeight: 700, color: 'var(--text-dim)' }}>SLA COMPLIANCE</div>
              <div style={{ fontSize: '1.8rem', fontWeight: 800, marginTop: '4px' }}>
                {data.sla_compliance?.compliance_rate_pct ?? 100}%
              </div>
              <div style={{ fontSize: '0.76rem', color: 'var(--text-muted)' }}>
                {data.sla_compliance?.breached_count ?? 0} breached of {data.sla_compliance?.total_tracked ?? 0}
              </div>
            </div>
            <div className="card" style={{ padding: '18px 20px' }}>
              <div style={{ fontSize: '0.73rem', fontWeight: 700, color: 'var(--info-text)' }}>AI TRIAGE ACCURACY</div>
              <div style={{ fontSize: '1.55rem', fontWeight: 800, marginTop: '4px' }}>
                {typeof data.ai_triage_accuracy === 'number' ? `${data.ai_triage_accuracy}%` : data.ai_triage_accuracy}
              </div>
              <div style={{ fontSize: '0.76rem', color: 'var(--text-muted)' }}>
                {data.ai_triage_reviewed_count} reviewed · {data.staff_correction_rate}% corrected
              </div>
            </div>
          </div>

          {/* Trend + Category Split */}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(360px, 1fr))', gap: '18px', marginBottom: '20px' }}>
            <div className="card" style={{ padding: '20px' }}>
              <h2 style={{ fontSize: '1.05rem', fontWeight: 800, marginBottom: '14px' }}>Booking & Revenue Trend ({days}d)</h2>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', maxHeight: '280px', overflowY: 'auto' }}>
                {(data.booking_trend || []).map((b) => {
                  const pct = Math.max(4, Math.round((Number(b.revenue || 0) / maxTrendRev) * 100));
                  return (
                    <div key={b.date} style={{ display: 'grid', gridTemplateColumns: '64px 1fr 110px', alignItems: 'center', gap: '10px', fontSize: '0.8rem' }}>
                      <span style={{ color: 'var(--text-muted)', fontWeight: 600 }}>{b.date}</span>
                      <div style={{ height: '10px', background: 'var(--bg-secondary)', borderRadius: '999px', overflow: 'hidden' }}>
                        <div style={{ width: `${b.revenue > 0 ? pct : 0}%`, height: '100%', background: 'var(--teal-primary)' }} />
                      </div>
                      <span style={{ textAlign: 'right', fontWeight: 600 }}>
                        {b.bookings} · {formatINR(b.revenue)}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="card" style={{ padding: '20px' }}>
              <h2 style={{ fontSize: '1.05rem', fontWeight: 800, marginBottom: '14px' }}>Support Ticket Category & Routing Share</h2>
              <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', marginBottom: '14px' }}>
                <span className="badge-pill badge-teal">Auto_Routed: {data.routing_share?.auto_routed_count ?? 0} ({data.routing_share?.auto_routed_pct ?? 0}%)</span>
                <span className="badge-pill badge-warning">Manual_Triage: {data.routing_share?.manual_triage_count ?? 0} ({data.routing_share?.manual_triage_pct ?? 0}%)</span>
                <span className="badge-pill badge-danger">Escalated: {data.routing_share?.escalated_count ?? 0} ({data.routing_share?.escalated_pct ?? 0}%)</span>
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                {(data.category_distribution || []).map((c) => (
                  <div key={c.category}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.82rem', marginBottom: '4px' }}>
                      <span style={{ fontWeight: 600 }}>{c.category}</span>
                      <span style={{ color: 'var(--text-muted)' }}>
                        {c.count} ({c.percent}%)
                      </span>
                    </div>
                    <div style={{ height: '8px', background: 'var(--bg-secondary)', borderRadius: '999px', overflow: 'hidden' }}>
                      <div style={{ width: `${c.percent}%`, height: '100%', background: 'var(--btn-navy-bg)' }} />
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>

          {/* Movie Performance Table */}
          <div className="card" style={{ padding: '20px', marginBottom: '20px' }}>
            <h2 style={{ fontSize: '1.05rem', fontWeight: 800, marginBottom: '14px' }}>Movie Performance</h2>
            {!data.movie_stats?.length ? (
              <div style={{ color: 'var(--text-muted)', fontSize: '0.86rem' }}>No confirmed bookings in this window.</div>
            ) : (
              <div className="admin-table-wrap">
                <table className="admin-table">
                  <thead>
                    <tr>
                      <th>Movie</th>
                      <th>Format</th>
                      <th>Bookings</th>
                      <th>Occupancy</th>
                      <th>RevPAS</th>
                      <th>Net Revenue</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.movie_stats.map((m) => (
                      <tr key={m.movie_id}>
                        <td style={{ fontWeight: 700 }}>{m.title}</td>
                        <td>{m.format || '—'}</td>
                        <td>{m.bookings}</td>
                        <td>{m.occupancy}%</td>
                        <td>{formatINR(m.revpas, { alwaysShowPaise: true })}</td>
                        <td style={{ fontWeight: 700 }}>{formatINR(m.net_revenue)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* AI Classifier & Routing Rules Ops (Super Admin only) */}
          {isSuperAdmin && (
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(340px, 1fr))', gap: '18px' }}>
            <div className="card" style={{ padding: '20px' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <Brain size={18} color="var(--teal-primary)" />
                  <h2 style={{ fontSize: '1.05rem', fontWeight: 800 }}>SVM Triage Classifier & Feedback</h2>
                </div>
                <span className="badge-pill badge-teal">{metrics?.active_version || metrics?.metrics?.model_version || 'Loaded'}</span>
              </div>
              <p style={{ fontSize: '0.82rem', color: 'var(--text-muted)', marginBottom: '14px' }}>
                Held-out accuracy:{' '}
                <strong>
                  {metrics?.metrics?.accuracy != null
                    ? `${(Number(metrics.metrics.accuracy) <= 1 ? Number(metrics.metrics.accuracy) * 100 : Number(metrics.metrics.accuracy)).toFixed(1)}%`
                    : '—'}
                </strong>{' '}
                · Training classes:{' '}
                {Array.isArray(metrics?.metrics?.categories)
                  ? metrics.metrics.categories.length
                  : Array.isArray(metrics?.classes)
                  ? metrics.classes.length
                  : 6}
              </p>
              <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
                <button type="button" onClick={handleRetrain} disabled={busyAction} className="btn-navy">
                  <Sparkles size={15} />
                  <span>{busyAction ? 'Working…' : 'Retrain With Staff Feedback'}</span>
                </button>
                <button type="button" onClick={handleExportFeedback} className="btn-outline">
                  <Download size={14} />
                  <span>Feedback CSV</span>
                </button>
              </div>
            </div>

            <div className="card" style={{ padding: '20px' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '12px' }}>
                <Sliders size={18} color="var(--teal-primary)" />
                <h2 style={{ fontSize: '1.05rem', fontWeight: 800 }}>Dynamic Routing & SLA Rules</h2>
              </div>
              <form onSubmit={handleSaveThreshold} style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                <div style={{ display: 'flex', gap: '10px', alignItems: 'flex-end', flexWrap: 'wrap' }}>
                  <div style={{ flex: '0 1 160px' }}>
                    <label htmlFor="conf-thresh" style={{ display: 'block', fontSize: '0.78rem', fontWeight: 600, marginBottom: '4px' }}>
                      Confidence Threshold (0–1)
                    </label>
                    <input
                      id="conf-thresh"
                      type="number"
                      step="0.01"
                      min="0"
                      max="1"
                      value={thresholdInput}
                      onChange={(e) => setThresholdInput(e.target.value)}
                      className="input-field"
                    />
                  </div>
                  <div style={{ flex: '1 1 200px' }}>
                    <label htmlFor="rule-note" style={{ display: 'block', fontSize: '0.78rem', fontWeight: 600, marginBottom: '4px' }}>
                      Version Note
                    </label>
                    <input
                      id="rule-note"
                      type="text"
                      placeholder="Optional audit note"
                      value={ruleNote}
                      onChange={(e) => setRuleNote(e.target.value)}
                      className="input-field"
                    />
                  </div>
                  <button type="submit" disabled={busyAction} className="btn-teal">
                    Save Rules
                  </button>
                </div>
                {rulesData?.rules?.priority_sla_hours && (
                  <div style={{ fontSize: '0.78rem', color: 'var(--text-muted)' }}>
                    SLA Rules:{' '}
                    {Object.entries(rulesData.rules.priority_sla_hours)
                      .map(([k, v]) => (typeof v === 'object' && v ? `${k}=${v.priority} (${v.sla_minutes}m)` : `${k}=${v}h`))
                      .join(' · ')}
                  </div>
                )}
              </form>
            </div>
          </div>
          )}
        </>
      )}
    </div>
  );
}

