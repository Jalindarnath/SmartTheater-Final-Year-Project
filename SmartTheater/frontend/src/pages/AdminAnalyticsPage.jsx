import React, { useCallback, useEffect, useState } from 'react';
import { Download, Ticket, TrendingUp, Headphones, Sparkles, Calendar, AlertCircle } from 'lucide-react';
import { api } from '../services/api';
import { formatINR } from '../utils/formatters';

export default function AdminAnalyticsPage() {
  const [days, setDays] = useState(7);
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState('');
  const [exporting, setExporting] = useState(false);

  const loadAnalytics = useCallback(async () => {
    setLoading(true);
    setErrorMsg('');
    try {
      const res = await api.getAnalytics({ days });
      setData(res);
    } catch (err) {
      setErrorMsg(err.message || 'Unable to load live analytics.');
    } finally {
      setLoading(false);
    }
  }, [days]);

  useEffect(() => {
    let active = true;
    api
      .getAnalytics({ days })
      .then((res) => {
        if (active) {
          setData(res);
          setErrorMsg('');
        }
      })
      .catch((err) => {
        if (active) setErrorMsg(err.message || 'Unable to load live analytics.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [days]);

  const handleExportCsv = async () => {
    setExporting(true);
    try {
      const { blob } = await api.exportAnalyticsCsv({ days });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `smarttheater_analytics_${days}d.csv`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (err) {
      setErrorMsg(err.message || 'Failed to export analytics CSV.');
    } finally {
      setExporting(false);
    }
  };

  const trend = data?.booking_trend || [];
  const maxRevenue = Math.max(1, ...trend.map((p) => Number(p.revenue || 0)));
  const movieStats = data?.movie_stats || [];
  const categories = data?.category_distribution || data?.ticket_volume_by_category || [];
  const adminPanelUrl = import.meta.env.VITE_ADMIN_PANEL_URL || 'http://localhost:5174';

  return (
    <div style={{ paddingBottom: '80px' }}>
      <div style={{ background: 'var(--bg-card)', borderBottom: '1px solid var(--border-subtle)', padding: '14px 0' }}>
        <div className="container" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '12px' }}>
          <div style={{ fontSize: '0.84rem', color: 'var(--text-muted)' }}>
            <span>Workspace</span> / <span style={{ color: 'var(--text-main)', fontWeight: 600 }}>Analytics Overview</span>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', background: 'var(--teal-soft)', color: 'var(--teal-primary)', fontSize: '0.76rem', fontWeight: 600, padding: '4px 10px', borderRadius: 'var(--radius-full)' }}>
              <Sparkles size={13} />
              <span>Live Data</span>
            </span>
            <select
              aria-label="Date range"
              value={days}
              onChange={(e) => {
                setLoading(true);
                setDays(Number(e.target.value));
              }}
              className="btn-outline"
              style={{ padding: '6px 10px', fontSize: '0.82rem' }}
            >
              <option value={7}>Last 7 days</option>
              <option value={30}>Last 30 days</option>
              <option value={90}>Last 90 days</option>
            </select>
            <button type="button" onClick={handleExportCsv} disabled={exporting || loading} className="btn-outline" style={{ padding: '6px 12px', fontSize: '0.82rem' }}>
              <Download size={14} />
              <span>{exporting ? 'Exporting…' : 'Export CSV'}</span>
            </button>
            <a href={adminPanelUrl} target="_blank" rel="noreferrer" className="btn-navy" style={{ padding: '6px 12px', fontSize: '0.82rem' }}>
              Open Admin Panel
            </a>
          </div>
        </div>
      </div>

      <div className="container" style={{ marginTop: '28px' }}>
        <div style={{ marginBottom: '22px' }}>
          <h1 style={{ fontSize: '1.85rem', fontWeight: 800, marginBottom: '6px' }}>Platform Analytics Overview</h1>
          <p style={{ fontSize: '0.9rem', color: 'var(--text-muted)', display: 'flex', alignItems: 'center', gap: '6px' }}>
            <Calendar size={14} />
            <span>
              {data?.date_range
                ? `${data.date_range.start_date} to ${data.date_range.end_date}`
                : `Last ${days} days`}
            </span>
          </p>
        </div>

        {errorMsg && (
          <div role="alert" className="card" style={{ padding: '14px 18px', marginBottom: '20px', background: 'var(--danger-soft)', borderColor: 'var(--danger-border)', color: 'var(--danger-text)', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '12px' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
              <AlertCircle size={18} />
              <span>{errorMsg}</span>
            </div>
            <button type="button" className="btn-outline" onClick={loadAnalytics} style={{ padding: '4px 10px', fontSize: '0.8rem' }}>
              Retry
            </button>
          </div>
        )}

        {loading && !data ? (
          <div className="card" style={{ padding: '48px', textAlign: 'center', color: 'var(--text-muted)' }}>
            Loading live analytics…
          </div>
        ) : data ? (
          <>
            {/* KPI Row */}
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: '16px', marginBottom: '24px' }}>
              <div className="card" style={{ padding: '20px' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', color: 'var(--text-muted)', fontSize: '0.84rem', marginBottom: '8px' }}>
                  <span>Confirmed Bookings</span>
                  <Ticket size={16} color="var(--teal-primary)" />
                </div>
                <div style={{ fontSize: '1.75rem', fontWeight: 800 }}>{data.total_bookings ?? 0}</div>
              </div>

              <div className="card" style={{ padding: '20px' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', color: 'var(--text-muted)', fontSize: '0.84rem', marginBottom: '8px' }}>
                  <span>Net Revenue</span>
                  <TrendingUp size={16} color="var(--teal-primary)" />
                </div>
                <div style={{ fontSize: '1.75rem', fontWeight: 800 }}>{formatINR(data.net_revenue || 0)}</div>
                <div style={{ fontSize: '0.78rem', color: 'var(--text-dim)', marginTop: '4px' }}>
                  RevPAS: {formatINR(data.revpas || 0)}
                </div>
              </div>

              <div className="card" style={{ padding: '20px' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', color: 'var(--text-muted)', fontSize: '0.84rem', marginBottom: '8px' }}>
                  <span>Average Occupancy</span>
                  <TrendingUp size={16} color="#3b82f6" />
                </div>
                <div style={{ fontSize: '1.75rem', fontWeight: 800 }}>{data.average_occupancy ?? 0}%</div>
              </div>

              <div className="card" style={{ padding: '20px' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', color: 'var(--text-muted)', fontSize: '0.84rem', marginBottom: '8px' }}>
                  <span>Open Support Tickets</span>
                  <Headphones size={16} color="var(--warning)" />
                </div>
                <div style={{ fontSize: '1.75rem', fontWeight: 800 }}>{data.open_support_tickets ?? 0}</div>
                <div style={{ fontSize: '0.78rem', color: 'var(--text-dim)', marginTop: '4px' }}>
                  AI triage: {typeof data.ai_triage_accuracy === 'number' ? `${data.ai_triage_accuracy}%` : data.ai_triage_accuracy}
                </div>
              </div>
            </div>

            {/* Revenue Trend & Ticket Categories */}
            <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1.5fr) minmax(0, 1fr)', gap: '20px', marginBottom: '24px' }}>
              <div className="card" style={{ padding: '22px' }}>
                <h2 style={{ fontSize: '1.05rem', fontWeight: 700, marginBottom: '16px' }}>Daily Revenue Trend</h2>
                {trend.length === 0 ? (
                  <p style={{ color: 'var(--text-muted)', fontSize: '0.88rem' }}>No booking trend data for this range.</p>
                ) : (
                  <div style={{ display: 'flex', alignItems: 'flex-end', gap: '6px', height: '180px', paddingTop: '12px' }}>
                    {trend.slice(-14).map((pt) => {
                      const pct = Math.max(4, Math.round((Number(pt.revenue || 0) / maxRevenue) * 100));
                      return (
                        <div key={pt.date} title={`${pt.date}: ${pt.bookings} bookings, ${formatINR(pt.revenue || 0)}`} style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', height: '100%', justifyContent: 'flex-end', gap: '6px' }}>
                          <div style={{ width: '100%', maxWidth: '30px', height: `${pct}%`, background: 'var(--teal-primary)', borderRadius: '6px 6px 0 0', opacity: Number(pt.revenue || 0) > 0 ? 1 : 0.2 }} />
                          <span style={{ fontSize: '0.66rem', color: 'var(--text-dim)', whiteSpace: 'nowrap' }}>{pt.date}</span>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              <div className="card" style={{ padding: '22px' }}>
                <h2 style={{ fontSize: '1.05rem', fontWeight: 700, marginBottom: '16px' }}>Ticket Categories</h2>
                <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                  {categories.map((cat) => (
                    <div key={cat.category}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.84rem', marginBottom: '4px' }}>
                        <span>{cat.category}</span>
                        <span style={{ color: 'var(--text-muted)' }}>{cat.count} ({cat.percent}%)</span>
                      </div>
                      <div style={{ height: '8px', background: 'var(--bg-secondary)', borderRadius: '999px', overflow: 'hidden' }}>
                        <div style={{ height: '100%', width: `${cat.percent || 0}%`, background: 'var(--teal-primary)' }} />
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>

            {/* Movie Performance Table */}
            <div className="card" style={{ padding: '22px', overflowX: 'auto' }}>
              <h2 style={{ fontSize: '1.05rem', fontWeight: 700, marginBottom: '14px' }}>Movie Performance</h2>
              {movieStats.length === 0 ? (
                <p style={{ color: 'var(--text-muted)', fontSize: '0.88rem' }}>No movie booking stats available yet.</p>
              ) : (
                <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.88rem' }}>
                  <thead>
                    <tr style={{ textAlign: 'left', borderBottom: '1px solid var(--border-subtle)', color: 'var(--text-muted)' }}>
                      <th style={{ padding: '10px 8px' }}>Movie</th>
                      <th style={{ padding: '10px 8px' }}>Format</th>
                      <th style={{ padding: '10px 8px' }}>Bookings</th>
                      <th style={{ padding: '10px 8px' }}>Revenue</th>
                      <th style={{ padding: '10px 8px' }}>Occupancy</th>
                      <th style={{ padding: '10px 8px' }}>RevPAS</th>
                    </tr>
                  </thead>
                  <tbody>
                    {movieStats.map((mv) => (
                      <tr key={mv.movie_id || mv.title} style={{ borderBottom: '1px solid var(--border-subtle)' }}>
                        <td style={{ padding: '12px 8px', fontWeight: 600 }}>{mv.title}</td>
                        <td style={{ padding: '12px 8px', color: 'var(--text-muted)' }}>{mv.format}</td>
                        <td style={{ padding: '12px 8px' }}>{mv.bookings}</td>
                        <td style={{ padding: '12px 8px' }}>{formatINR(mv.net_revenue || 0)}</td>
                        <td style={{ padding: '12px 8px' }}>{mv.occupancy}%</td>
                        <td style={{ padding: '12px 8px' }}>{formatINR(mv.revpas || 0)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </>
        ) : null}
      </div>
    </div>
  );
}
