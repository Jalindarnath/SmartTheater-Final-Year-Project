import React, { useCallback, useEffect, useState } from 'react';
import { Save, RefreshCw, AlertCircle, CheckCircle2 } from 'lucide-react';
import { adminApi } from '../services/api';
import { formatINR, formatISTDateTime } from '../utils/formatters';
import Pagination from '../components/Pagination';

export default function PricingManagementPage() {
  const [shows, setShows] = useState([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [drafts, setDrafts] = useState({});
  const [loading, setLoading] = useState(true);
  const [savingId, setSavingId] = useState(null);
  const [errorMsg, setErrorMsg] = useState('');
  const [statusMsg, setStatusMsg] = useState('');

  const loadShows = useCallback(async () => {
    setLoading(true);
    setErrorMsg('');
    try {
      const res = await adminApi.getShows({ is_active: true, page, page_size: 20 });
      const items = Array.isArray(res.items) ? res.items : [];
      setShows(items);
      setTotal(res.total || 0);
      const nextDrafts = {};
      items.forEach((sh) => {
        nextDrafts[sh.id] = {
          standard_price: sh.standard_price,
          premium_price: sh.premium_price,
          convenience_fee: sh.convenience_fee,
          gst_rate: sh.gst_rate,
          cancellation_cutoff_hours: sh.cancellation_cutoff_hours,
        };
      });
      setDrafts(nextDrafts);
    } catch (err) {
      setErrorMsg(err.message || 'Unable to load show pricing.');
    } finally {
      setLoading(false);
    }
  }, [page]);

  useEffect(() => {
    loadShows();
  }, [loadShows]);

  const updateDraft = (showId, field, value) => {
    setDrafts((prev) => ({
      ...prev,
      [showId]: {
        ...prev[showId],
        [field]: value,
      },
    }));
  };

  const handleSaveRow = async (showId) => {
    const d = drafts[showId];
    if (!d) return;
    const fields = ['standard_price', 'premium_price', 'convenience_fee', 'gst_rate', 'cancellation_cutoff_hours'];
    for (const f of fields) {
      if (d[f] === '' || d[f] == null || !Number.isFinite(Number(d[f]))) {
        setErrorMsg(`Please enter a valid number for ${f.replace(/_/g, ' ')}.`);
        return;
      }
    }
    setSavingId(showId);
    setErrorMsg('');
    setStatusMsg('');
    try {
      const updated = await adminApi.updateShow(showId, {
        standard_price: Number(d.standard_price),
        premium_price: Number(d.premium_price),
        convenience_fee: Number(d.convenience_fee),
        gst_rate: Number(d.gst_rate),
        cancellation_cutoff_hours: Number(d.cancellation_cutoff_hours),
      });
      setStatusMsg(
        `Updated pricing for ${updated.movie_title || 'show'} (${formatINR(updated.standard_price)} / ${formatINR(updated.premium_price)}). Unbooked seats synced.`,
      );
      await loadShows();
    } catch (err) {
      setErrorMsg(err.message || 'Failed to update pricing.');
    } finally {
      setSavingId(null);
    }
  };

  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: '16px', marginBottom: '20px' }}>
        <div>
          <h1 style={{ fontSize: '1.85rem', fontWeight: 800, marginBottom: '4px' }}>Pricing Management</h1>
          <p style={{ color: 'var(--text-muted)', fontSize: '0.88rem', margin: 0 }}>
            Configure Standard & Premium ticket rates, convenience fees, GST rate, and cancellation cutoff hours. Saving syncs all unbooked seat prices.
          </p>
        </div>
        <button type="button" onClick={loadShows} className="btn-outline">
          <RefreshCw size={14} />
          <span>Refresh</span>
        </button>
      </div>

      {statusMsg && (
        <div role="status" style={{ padding: '11px 14px', marginBottom: '14px', borderRadius: 'var(--radius-md)', background: 'var(--success-soft)', border: '1px solid var(--success-border)', color: 'var(--success-text)', fontSize: '0.86rem' }}>
          <CheckCircle2 size={15} style={{ verticalAlign: 'middle', marginRight: '6px' }} />
          {statusMsg}
        </div>
      )}
      {errorMsg && (
        <div role="alert" style={{ padding: '11px 14px', marginBottom: '14px', borderRadius: 'var(--radius-md)', background: 'var(--danger-soft)', border: '1px solid var(--danger-border)', color: 'var(--danger-text)', fontSize: '0.86rem' }}>
          <AlertCircle size={15} style={{ verticalAlign: 'middle', marginRight: '6px' }} />
          {errorMsg}
        </div>
      )}

      <div className="card" style={{ padding: '16px' }}>
        {loading ? (
          <div style={{ padding: '36px', textAlign: 'center', color: 'var(--text-muted)' }}>Loading show pricing table…</div>
        ) : shows.length === 0 ? (
          <div style={{ padding: '36px', textAlign: 'center', color: 'var(--text-muted)' }}>No active shows scheduled.</div>
        ) : (
          <div className="admin-table-wrap">
            <table className="admin-table">
              <thead>
                <tr>
                  <th>Show & Theater</th>
                  <th>Standard (₹)</th>
                  <th>Premium / Recliner (₹)</th>
                  <th>Conv. Fee (₹)</th>
                  <th>GST Rate (0–1)</th>
                  <th>Cutoff (hrs)</th>
                  <th style={{ textAlign: 'right' }}>Update</th>
                </tr>
              </thead>
              <tbody>
                {shows.map((sh) => {
                  const d = drafts[sh.id] || {};
                  return (
                    <tr key={sh.id}>
                      <td>
                        <div style={{ fontWeight: 700 }}>{sh.movie_title || sh.movie_id.slice(0, 8)}</div>
                        <div style={{ fontSize: '0.74rem', color: 'var(--text-muted)' }}>
                          {sh.screen?.theater?.name} · Screen {sh.screen?.screen_number} · {formatISTDateTime(sh.show_datetime)}
                        </div>
                      </td>
                      <td>
                        <input
                          type="number"
                          min={1}
                          aria-label={`Standard price ${sh.id}`}
                          value={d.standard_price ?? ''}
                          onChange={(e) => updateDraft(sh.id, 'standard_price', e.target.value)}
                          className="input-field"
                          style={{ width: '92px' }}
                        />
                      </td>
                      <td>
                        <input
                          type="number"
                          min={1}
                          aria-label={`Premium price ${sh.id}`}
                          value={d.premium_price ?? ''}
                          onChange={(e) => updateDraft(sh.id, 'premium_price', e.target.value)}
                          className="input-field"
                          style={{ width: '92px' }}
                        />
                      </td>
                      <td>
                        <input
                          type="number"
                          min={0}
                          value={d.convenience_fee ?? ''}
                          onChange={(e) => updateDraft(sh.id, 'convenience_fee', e.target.value)}
                          className="input-field"
                          style={{ width: '80px' }}
                        />
                      </td>
                      <td>
                        <input
                          type="number"
                          step="0.01"
                          min={0}
                          max={1}
                          value={d.gst_rate ?? ''}
                          onChange={(e) => updateDraft(sh.id, 'gst_rate', e.target.value)}
                          className="input-field"
                          style={{ width: '78px' }}
                        />
                      </td>
                      <td>
                        <input
                          type="number"
                          min={0}
                          value={d.cancellation_cutoff_hours ?? ''}
                          onChange={(e) => updateDraft(sh.id, 'cancellation_cutoff_hours', e.target.value)}
                          className="input-field"
                          style={{ width: '68px' }}
                        />
                      </td>
                      <td style={{ textAlign: 'right' }}>
                        <button
                          type="button"
                          disabled={savingId === sh.id}
                          onClick={() => handleSaveRow(sh.id)}
                          className="btn-teal"
                          style={{ padding: '6px 12px', fontSize: '0.78rem' }}
                        >
                          <Save size={13} />
                          <span>{savingId === sh.id ? 'Saving…' : 'Save'}</span>
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        <Pagination page={page} pageSize={20} total={total} onPageChange={setPage} />
      </div>
    </div>
  );
}

