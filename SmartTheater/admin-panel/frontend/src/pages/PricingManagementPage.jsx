import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Save, RefreshCw, AlertCircle, CheckCircle2, MapPin, Layers } from 'lucide-react';
import { adminApi } from '../services/api';
import { formatINR, formatISTDateTime } from '../utils/formatters';
import Pagination from '../components/Pagination';

export default function PricingManagementPage() {
  const [theaters, setTheaters] = useState([]);
  const [cityFilter, setCityFilter] = useState('');
  const [theaterFilter, setTheaterFilter] = useState('');

  const [shows, setShows] = useState([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [drafts, setDrafts] = useState({});
  const [loading, setLoading] = useState(true);
  const [savingId, setSavingId] = useState(null);
  const [errorMsg, setErrorMsg] = useState('');
  const [statusMsg, setStatusMsg] = useState('');

  // Bulk pricing state for selected city/theater
  const [bulkForm, setBulkForm] = useState({
    standard_price: '',
    premium_price: '',
    convenience_fee: '',
    gst_rate: '',
    cancellation_cutoff_hours: '',
  });
  const [bulkSaving, setBulkSaving] = useState(false);

  useEffect(() => {
    adminApi
      .getTheaters()
      .then((list) => setTheaters(Array.isArray(list) ? list : []))
      .catch(() => {});
  }, []);

  const cities = useMemo(() => {
    const set = new Set();
    theaters.forEach((t) => {
      if (t.city) set.add(t.city);
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [theaters]);

  const filteredTheaters = useMemo(() => {
    if (!cityFilter) return theaters;
    return theaters.filter((t) => t.city === cityFilter);
  }, [theaters, cityFilter]);

  const loadShows = useCallback(async () => {
    setLoading(true);
    setErrorMsg('');
    try {
      const res = await adminApi.getShows({
        is_active: true,
        city: cityFilter || undefined,
        theater_id: theaterFilter || undefined,
        page,
        page_size: 20,
      });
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
  }, [cityFilter, theaterFilter, page]);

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

  const handleBulkUpdate = async (e) => {
    e.preventDefault();
    if (!cityFilter && !theaterFilter) {
      setErrorMsg('Please select a city or theater first to bulk-update pricing.');
      return;
    }
    const payload = {
      city: cityFilter || undefined,
      theater_id: theaterFilter || undefined,
    };
    let hasField = false;
    for (const key of ['standard_price', 'premium_price', 'convenience_fee', 'gst_rate', 'cancellation_cutoff_hours']) {
      if (bulkForm[key] !== '' && bulkForm[key] != null) {
        const num = Number(bulkForm[key]);
        if (!Number.isFinite(num)) {
          setErrorMsg(`Invalid number for ${key.replace(/_/g, ' ')}.`);
          return;
        }
        payload[key] = num;
        hasField = true;
      }
    }
    if (!hasField) {
      setErrorMsg('Enter at least one pricing field to apply across the selected city/theater.');
      return;
    }
    setBulkSaving(true);
    setErrorMsg('');
    setStatusMsg('');
    try {
      const res = await adminApi.bulkUpdateShowPricing(payload);
      setStatusMsg(
        `Applied pricing update to ${res.shows_updated} active show${res.shows_updated === 1 ? '' : 's'} in ${theaterFilter ? 'the selected theater' : cityFilter}. All unbooked seats synced.`,
      );
      setBulkForm({
        standard_price: '',
        premium_price: '',
        convenience_fee: '',
        gst_rate: '',
        cancellation_cutoff_hours: '',
      });
      await loadShows();
    } catch (err) {
      setErrorMsg(err.message || 'Bulk pricing update failed.');
    } finally {
      setBulkSaving(false);
    }
  };

  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: '16px', marginBottom: '20px' }}>
        <div>
          <h1 style={{ fontSize: '1.85rem', fontWeight: 800, marginBottom: '4px' }}>Pricing Management</h1>
          <p style={{ color: 'var(--text-muted)', fontSize: '0.88rem', margin: 0 }}>
            Filter by city or theater to adjust individual show rates or bulk-update ticket pricing for an entire city. Saving syncs all unbooked seat prices.
          </p>
        </div>
        <button type="button" onClick={loadShows} className="btn-outline">
          <RefreshCw size={14} />
          <span>Refresh</span>
        </button>
      </div>

      {/* City & Theater Filters */}
      <div className="card" style={{ padding: '14px 16px', marginBottom: '16px', display: 'flex', gap: '12px', flexWrap: 'wrap', alignItems: 'center' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', minWidth: '220px' }}>
          <MapPin size={16} color="var(--teal-primary)" />
          <select
            aria-label="Filter by city"
            value={cityFilter}
            onChange={(e) => {
              setCityFilter(e.target.value);
              setTheaterFilter('');
              setPage(1);
            }}
            className="input-field"
          >
            <option value="">All Cities ({cities.length})</option>
            {cities.map((c) => (
              <option key={c} value={c}>{c}</option>
            ))}
          </select>
        </div>

        <div style={{ minWidth: '260px', flex: '1 1 260px' }}>
          <select
            aria-label="Filter by theater"
            value={theaterFilter}
            onChange={(e) => {
              setTheaterFilter(e.target.value);
              setPage(1);
            }}
            className="input-field"
          >
            <option value="">
              {cityFilter ? `All Theaters in ${cityFilter} (${filteredTheaters.length})` : `All Theaters (${filteredTheaters.length})`}
            </option>
            {filteredTheaters.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}{!cityFilter && t.city ? ` (${t.city})` : ''}
              </option>
            ))}
          </select>
        </div>

        {(cityFilter || theaterFilter) && (
          <button
            type="button"
            className="btn-outline"
            onClick={() => {
              setCityFilter('');
              setTheaterFilter('');
              setPage(1);
            }}
            style={{ fontSize: '0.82rem' }}
          >
            Clear filters
          </button>
        )}

        <span style={{ marginLeft: 'auto', fontSize: '0.82rem', color: 'var(--text-muted)' }}>
          {total} active show{total === 1 ? '' : 's'}
        </span>
      </div>

      {/* Bulk Update Bar when a City or Theater is selected */}
      {(cityFilter || theaterFilter) && (
        <form onSubmit={handleBulkUpdate} className="card" style={{ padding: '16px', marginBottom: '16px', borderColor: 'var(--teal-primary)' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '12px', fontWeight: 700, fontSize: '0.92rem' }}>
            <Layers size={16} color="var(--teal-primary)" />
            <span>
              Bulk update all {total} active shows in{' '}
              {theaterFilter
                ? theaters.find((t) => t.id === theaterFilter)?.name || 'selected theater'
                : cityFilter}
            </span>
            <span style={{ fontSize: '0.78rem', fontWeight: 400, color: 'var(--text-muted)' }}>
              (leave any field blank to keep unchanged)
            </span>
          </div>
          <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap', alignItems: 'flex-end' }}>
            <div>
              <label htmlFor="bulk-std" style={{ display: 'block', fontSize: '0.74rem', fontWeight: 600, marginBottom: '4px' }}>Standard (₹)</label>
              <input id="bulk-std" type="number" min={1} placeholder="e.g. 220" value={bulkForm.standard_price} onChange={(e) => setBulkForm((f) => ({ ...f, standard_price: e.target.value }))} className="input-field" style={{ width: '110px' }} />
            </div>
            <div>
              <label htmlFor="bulk-prem" style={{ display: 'block', fontSize: '0.74rem', fontWeight: 600, marginBottom: '4px' }}>Premium (₹)</label>
              <input id="bulk-prem" type="number" min={1} placeholder="e.g. 340" value={bulkForm.premium_price} onChange={(e) => setBulkForm((f) => ({ ...f, premium_price: e.target.value }))} className="input-field" style={{ width: '110px' }} />
            </div>
            <div>
              <label htmlFor="bulk-fee" style={{ display: 'block', fontSize: '0.74rem', fontWeight: 600, marginBottom: '4px' }}>Conv. Fee (₹)</label>
              <input id="bulk-fee" type="number" min={0} placeholder="40" value={bulkForm.convenience_fee} onChange={(e) => setBulkForm((f) => ({ ...f, convenience_fee: e.target.value }))} className="input-field" style={{ width: '95px' }} />
            </div>
            <div>
              <label htmlFor="bulk-gst" style={{ display: 'block', fontSize: '0.74rem', fontWeight: 600, marginBottom: '4px' }}>GST (0–1)</label>
              <input id="bulk-gst" type="number" step="0.01" min={0} max={1} placeholder="0.18" value={bulkForm.gst_rate} onChange={(e) => setBulkForm((f) => ({ ...f, gst_rate: e.target.value }))} className="input-field" style={{ width: '90px' }} />
            </div>
            <div>
              <label htmlFor="bulk-cut" style={{ display: 'block', fontSize: '0.74rem', fontWeight: 600, marginBottom: '4px' }}>Cutoff (hrs)</label>
              <input id="bulk-cut" type="number" min={0} placeholder="2" value={bulkForm.cancellation_cutoff_hours} onChange={(e) => setBulkForm((f) => ({ ...f, cancellation_cutoff_hours: e.target.value }))} className="input-field" style={{ width: '90px' }} />
            </div>
            <button type="submit" disabled={bulkSaving} className="btn-teal" style={{ padding: '9px 16px' }}>
              <Save size={14} />
              <span>{bulkSaving ? 'Applying…' : `Apply to ${cityFilter || 'theater'}`}</span>
            </button>
          </div>
        </form>
      )}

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
          <div style={{ padding: '36px', textAlign: 'center', color: 'var(--text-muted)' }}>
            No active shows scheduled{cityFilter ? ` in ${cityFilter}` : ''}.
          </div>
        ) : (
          <div className="admin-table-wrap">
            <table className="admin-table">
              <thead>
                <tr>
                  <th>Show & Theater</th>
                  <th>City</th>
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
                        <span className="badge-pill badge-teal" style={{ fontSize: '0.72rem' }}>
                          {sh.screen?.theater?.city || 'Nashik'}
                        </span>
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
