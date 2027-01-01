import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Plus, Trash2, RefreshCw, AlertCircle, CheckCircle2, Accessibility, Globe } from 'lucide-react';
import { adminApi } from '../services/api';
import { SEAT_TYPES } from '../utils/formatters';
import Modal from '../components/Modal';
import DiscoverTheatersModal from '../components/DiscoverTheatersModal';
import { useAuth } from '../contexts/AuthContext';

export default function ScreenSeatManagementPage() {
  const { isSuperAdmin } = useAuth();
  const [theaters, setTheaters] = useState([]);
  const [screens, setScreens] = useState([]);
  const [selectedScreenId, setSelectedScreenId] = useState('');
  const [seats, setSeats] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadingSeats, setLoadingSeats] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [statusMsg, setStatusMsg] = useState('');

  // Create Theater Modal
  const [theaterOpen, setTheaterOpen] = useState(false);
  const [discoverOpen, setDiscoverOpen] = useState(false);
  const [theaterForm, setTheaterForm] = useState({ name: '', location: '', city: 'Nashik', distance_km: '' });

  // Create Screen Modal
  const [screenOpen, setScreenOpen] = useState(false);
  const [screenForm, setScreenForm] = useState({
    theater_id: '',
    screen_number: 1,
    screen_format: '2D',
    total_rows: 8,
    total_cols: 10,
    premium_rows: 'F,G,H',
  });

  // Bulk row type
  const [rowToUpdate, setRowToUpdate] = useState('A');
  const [rowSeatType, setRowSeatType] = useState('premium');

  const loadBase = useCallback(async () => {
    setLoading(true);
    setErrorMsg('');
    try {
      const [thRes, scRes] = await Promise.all([adminApi.getTheaters(), adminApi.getScreens()]);
      const thList = Array.isArray(thRes) ? thRes : [];
      const scList = Array.isArray(scRes) ? scRes : [];
      setTheaters(thList);
      setScreens(scList);
      if (scList.length > 0) {
        setSelectedScreenId((prev) => prev || scList[0].id);
      }
      if (thList.length > 0) {
        setScreenForm((f) => (f.theater_id ? f : { ...f, theater_id: thList[0].id }));
      }
    } catch (err) {
      setErrorMsg(err.message || 'Unable to load theaters and screens.');
    } finally {
      setLoading(false);
    }
  }, []);

  const loadSeats = useCallback(async (screenId) => {
    if (!screenId) {
      setSeats([]);
      return;
    }
    setLoadingSeats(true);
    try {
      const list = await adminApi.getScreenSeats(screenId);
      setSeats(Array.isArray(list) ? list : []);
    } catch (err) {
      setErrorMsg(err.message || 'Unable to load seat layout.');
    } finally {
      setLoadingSeats(false);
    }
  }, []);

  useEffect(() => {
    loadBase();
  }, [loadBase]);

  useEffect(() => {
    if (selectedScreenId) loadSeats(selectedScreenId);
  }, [selectedScreenId, loadSeats]);

  const seatsByRow = useMemo(() => {
    const map = {};
    for (const s of seats) {
      if (!map[s.row_label]) map[s.row_label] = [];
      map[s.row_label].push(s);
    }
    return Object.entries(map).sort(([a], [b]) => a.localeCompare(b));
  }, [seats]);

  const handleCreateTheater = async (e) => {
    e.preventDefault();
    setErrorMsg('');
    setStatusMsg('');
    try {
      const created = await adminApi.createTheater({
        name: theaterForm.name.trim(),
        location: theaterForm.location.trim(),
        city: theaterForm.city.trim() || 'Nashik',
        distance_km: theaterForm.distance_km === '' ? null : Number(theaterForm.distance_km),
      });
      setStatusMsg(`Created theater '${created.name}'.`);
      setTheaterOpen(false);
      setTheaterForm({ name: '', location: '', city: 'Nashik', distance_km: '' });
      await loadBase();
    } catch (err) {
      setErrorMsg(err.message || 'Failed to create theater.');
    }
  };

  const handleCreateScreen = async (e) => {
    e.preventDefault();
    setErrorMsg('');
    setStatusMsg('');
    try {
      const premRows = screenForm.premium_rows
        .split(',')
        .map((r) => r.trim().toUpperCase())
        .filter(Boolean);
      const created = await adminApi.createScreen({
        theater_id: screenForm.theater_id,
        screen_number: Number(screenForm.screen_number),
        screen_format: screenForm.screen_format.trim() || '2D',
        total_rows: Number(screenForm.total_rows),
        total_cols: Number(screenForm.total_cols),
        premium_rows: premRows,
      });
      setStatusMsg(`Created Screen ${created.screen_number} (${created.total_rows}×${created.total_cols} seats).`);
      setScreenOpen(false);
      setSelectedScreenId(created.id);
      await loadBase();
    } catch (err) {
      setErrorMsg(err.message || 'Failed to create screen.');
    }
  };

  const handleDeleteScreen = async (screen) => {
    setErrorMsg('');
    setStatusMsg('');
    try {
      await adminApi.deleteScreen(screen.id);
      setStatusMsg(`Deleted Screen ${screen.screen_number}.`);
      setSelectedScreenId('');
      await loadBase();
    } catch (err) {
      setErrorMsg(err.message || 'Cannot delete screen.');
    }
  };

  const cycleSeatType = async (seat) => {
    const nextIdx = (SEAT_TYPES.indexOf(seat.seat_type) + 1) % SEAT_TYPES.length;
    const nextType = SEAT_TYPES[nextIdx];
    try {
      const updated = await adminApi.updateScreenSeat(selectedScreenId, seat.id, { seat_type: nextType });
      setSeats((prev) => prev.map((s) => (s.id === seat.id ? updated : s)));
      setStatusMsg(`Updated ${updated.seat_label} -> ${updated.seat_type}.`);
    } catch (err) {
      setErrorMsg(err.message || 'Failed to update seat.');
    }
  };

  const handleBulkRowUpdate = async (e) => {
    e.preventDefault();
    if (!selectedScreenId) return;
    try {
      await adminApi.updateScreenRowType(selectedScreenId, { row_label: rowToUpdate, seat_type: rowSeatType });
      setStatusMsg(`Set row ${rowToUpdate} to ${rowSeatType}.`);
      await loadSeats(selectedScreenId);
    } catch (err) {
      setErrorMsg(err.message || 'Failed to update row seat type.');
    }
  };

  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: '16px', marginBottom: '20px' }}>
        <div>
          <h1 style={{ fontSize: '1.85rem', fontWeight: 800, marginBottom: '4px' }}>Screen & Seat Management</h1>
          <p style={{ color: 'var(--text-muted)', fontSize: '0.88rem', margin: 0 }}>
            Manage cinema venues, screens, and physical seat tier layouts (Silver, Gold, Platinum).
          </p>
        </div>

        <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
          {isSuperAdmin && (
            <button type="button" onClick={() => setDiscoverOpen(true)} className="btn-navy">
              <Globe size={15} />
              <span>Discover & Import</span>
            </button>
          )}
          {isSuperAdmin && (
            <button type="button" onClick={() => setTheaterOpen(true)} className="btn-outline">
              <Plus size={15} />
              <span>Add Theater</span>
            </button>
          )}
          <button type="button" onClick={() => setScreenOpen(true)} className="btn-teal">
            <Plus size={15} />
            <span>Add Screen</span>
          </button>
          <button type="button" onClick={loadBase} className="btn-outline">
            <RefreshCw size={14} />
          </button>
        </div>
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

      <div style={{ display: 'grid', gridTemplateColumns: 'minmax(290px, 370px) minmax(0, 1fr)', gap: '18px', alignItems: 'start' }}>
        {/* Left: Theaters & Screens List */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
          <div className="card" style={{ padding: '18px' }}>
            <h2 style={{ fontSize: '1.05rem', fontWeight: 800, marginBottom: '12px' }}>Theaters ({theaters.length})</h2>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
              {theaters.map((t) => (
                <div key={t.id} style={{ padding: '10px 12px', borderRadius: 'var(--radius-md)', background: 'var(--bg-secondary)', fontSize: '0.84rem' }}>
                  <div style={{ fontWeight: 700 }}>{t.name}</div>
                  <div style={{ color: 'var(--text-muted)', fontSize: '0.76rem' }}>{t.city ? `${t.city} · ` : ''}{t.location}</div>
                </div>
              ))}
            </div>
          </div>

          <div className="card" style={{ padding: '18px' }}>
            <h2 style={{ fontSize: '1.05rem', fontWeight: 800, marginBottom: '12px' }}>Screens ({screens.length})</h2>
            {loading ? (
              <div style={{ color: 'var(--text-muted)', fontSize: '0.84rem' }}>Loading screens…</div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                {screens.map((sc) => {
                  const selected = sc.id === selectedScreenId;
                  return (
                    <div
                      key={sc.id}
                      style={{
                        padding: '10px 12px',
                        borderRadius: 'var(--radius-md)',
                        border: selected ? '1.5px solid var(--teal-primary)' : '1px solid var(--border-subtle)',
                        background: selected ? 'var(--teal-soft)' : 'var(--bg-base)',
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        gap: '8px',
                      }}
                    >
                      <button type="button" onClick={() => setSelectedScreenId(sc.id)} style={{ textAlign: 'left', flex: 1 }}>
                        <div style={{ fontWeight: 700, fontSize: '0.88rem' }}>
                          Screen {sc.screen_number} · {sc.screen_format || '2D'}
                        </div>
                        <div style={{ fontSize: '0.76rem', color: 'var(--text-muted)' }}>
                          {sc.theater?.name} · {sc.total_rows} rows × {sc.total_cols} cols
                        </div>
                      </button>
                      <button
                        type="button"
                        aria-label={`Delete Screen ${sc.screen_number}`}
                        onClick={() => handleDeleteScreen(sc)}
                        style={{ color: 'var(--danger-text)', padding: '4px' }}
                      >
                        <Trash2 size={14} />
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        {/* Right: Physical Seat Layout Designer */}
        <div className="card" style={{ padding: '22px' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '12px', marginBottom: '16px' }}>
            <div>
              <h2 style={{ fontSize: '1.1rem', fontWeight: 800 }}>Physical Seat Layout Editor</h2>
              <p style={{ fontSize: '0.8rem', color: 'var(--text-muted)', margin: 0 }}>
                Click any seat to cycle Standard -&gt; Premium -&gt; Recliner, or batch-assign an entire row.
              </p>
            </div>
            <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
              <span className="badge-pill badge-neutral">Standard</span>
              <span className="badge-pill badge-teal">Premium</span>
              <span className="badge-pill badge-warning">Recliner</span>
            </div>
          </div>

          {seatsByRow.length > 0 && (
            <form onSubmit={handleBulkRowUpdate} style={{ display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap', marginBottom: '18px', padding: '10px 12px', background: 'var(--bg-secondary)', borderRadius: 'var(--radius-md)' }}>
              <span style={{ fontSize: '0.8rem', fontWeight: 700 }}>Bulk Row Update:</span>
              <select value={rowToUpdate} onChange={(e) => setRowToUpdate(e.target.value)} className="input-field" style={{ width: 'auto' }}>
                {seatsByRow.map(([r]) => (
                  <option key={r} value={r}>Row {r}</option>
                ))}
              </select>
              <select value={rowSeatType} onChange={(e) => setRowSeatType(e.target.value)} className="input-field" style={{ width: 'auto' }}>
                {SEAT_TYPES.map((t) => (
                  <option key={t} value={t}>{t}</option>
                ))}
              </select>
              <button type="submit" className="btn-navy" style={{ padding: '7px 12px', fontSize: '0.8rem' }}>
                Apply to Row
              </button>
            </form>
          )}

          {loadingSeats ? (
            <div style={{ padding: '40px', textAlign: 'center', color: 'var(--text-muted)' }}>Loading screen seats…</div>
          ) : seatsByRow.length === 0 ? (
            <div style={{ padding: '40px', textAlign: 'center', color: 'var(--text-muted)' }}>Select a screen on the left to manage its seats.</div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', overflowX: 'auto' }}>
              <div style={{ textAlign: 'center', padding: '6px', background: 'var(--bg-secondary)', borderRadius: 'var(--radius-sm)', fontSize: '0.72rem', fontWeight: 700, letterSpacing: '0.1em', color: 'var(--text-muted)', marginBottom: '8px' }}>
                SCREEN THIS WAY
              </div>
              {seatsByRow.map(([rowLabel, rowSeats]) => (
                <div key={rowLabel} style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                  <span style={{ width: '24px', fontWeight: 700, fontSize: '0.8rem', color: 'var(--text-muted)' }}>{rowLabel}</span>
                  <div style={{ display: 'flex', gap: '6px', flexWrap: 'nowrap' }}>
                    {rowSeats.map((s) => {
                      const bg =
                        s.seat_type === 'recliner'
                          ? 'var(--warning-soft)'
                          : s.seat_type === 'premium'
                            ? 'var(--teal-soft)'
                            : 'var(--bg-base)';
                      const border =
                        s.seat_type === 'recliner'
                          ? 'var(--warning)'
                          : s.seat_type === 'premium'
                            ? 'var(--teal-primary)'
                            : 'var(--border-medium)';
                      return (
                        <button
                          key={s.id}
                          type="button"
                          onClick={() => cycleSeatType(s)}
                          title={`${s.seat_label} (${s.seat_type}) — click to change type`}
                          style={{
                            minWidth: '34px',
                            height: '32px',
                            borderRadius: '6px',
                            border: `1.5px solid ${border}`,
                            background: bg,
                            fontSize: '0.75rem',
                            fontWeight: 700,
                            display: 'inline-flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            gap: '2px',
                          }}
                        >
                          {s.col_number}
                          {s.is_accessible && <Accessibility size={10} />}
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      <DiscoverTheatersModal
        open={discoverOpen}
        onClose={() => setDiscoverOpen(false)}
        onImported={async (res) => {
          setStatusMsg(
            `Imported ${res.imported_count} cinema${res.imported_count === 1 ? '' : 's'} in ${res.city}${
              res.skipped_count ? ` (${res.skipped_count} already existed)` : ''
            }.`,
          );
          await loadBase();
        }}
      />

      <Modal open={theaterOpen} title="Add Theater Venue" onClose={() => setTheaterOpen(false)}>
        <form onSubmit={handleCreateTheater} style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
          <div>
            <label htmlFor="th-name" style={{ display: 'block', fontSize: '0.8rem', fontWeight: 600, marginBottom: '4px' }}>Theater Name *</label>
            <input id="th-name" required value={theaterForm.name} onChange={(e) => setTheaterForm((f) => ({ ...f, name: e.target.value }))} className="input-field" />
          </div>
          <div>
            <label htmlFor="th-city" style={{ display: 'block', fontSize: '0.8rem', fontWeight: 600, marginBottom: '4px' }}>City *</label>
            <input id="th-city" required value={theaterForm.city} onChange={(e) => setTheaterForm((f) => ({ ...f, city: e.target.value }))} placeholder="e.g. Nashik, Pune, Mumbai" className="input-field" />
          </div>
          <div>
            <label htmlFor="th-loc" style={{ display: 'block', fontSize: '0.8rem', fontWeight: 600, marginBottom: '4px' }}>Location *</label>
            <input id="th-loc" required value={theaterForm.location} onChange={(e) => setTheaterForm((f) => ({ ...f, location: e.target.value }))} className="input-field" />
          </div>
          <div>
            <label htmlFor="th-dist" style={{ display: 'block', fontSize: '0.8rem', fontWeight: 600, marginBottom: '4px' }}>Distance (km)</label>
            <input id="th-dist" type="number" step="0.1" min="0" value={theaterForm.distance_km} onChange={(e) => setTheaterForm((f) => ({ ...f, distance_km: e.target.value }))} className="input-field" />
          </div>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px' }}>
            <button type="button" onClick={() => setTheaterOpen(false)} className="btn-outline">Cancel</button>
            <button type="submit" className="btn-teal">Create Theater</button>
          </div>
        </form>
      </Modal>

      <Modal open={screenOpen} title="Add Screen" onClose={() => setScreenOpen(false)}>
        <form onSubmit={handleCreateScreen} style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
          <div>
            <label htmlFor="sc-th" style={{ display: 'block', fontSize: '0.8rem', fontWeight: 600, marginBottom: '4px' }}>Theater *</label>
            <select id="sc-th" required value={screenForm.theater_id} onChange={(e) => setScreenForm((f) => ({ ...f, theater_id: e.target.value }))} className="input-field">
              {theaters.map((t) => (
                <option key={t.id} value={t.id}>{t.name}</option>
              ))}
            </select>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
            <div>
              <label htmlFor="sc-num" style={{ display: 'block', fontSize: '0.8rem', fontWeight: 600, marginBottom: '4px' }}>Screen Number *</label>
              <input id="sc-num" type="number" min={1} required value={screenForm.screen_number} onChange={(e) => setScreenForm((f) => ({ ...f, screen_number: e.target.value }))} className="input-field" />
            </div>
            <div>
              <label htmlFor="sc-fmt" style={{ display: 'block', fontSize: '0.8rem', fontWeight: 600, marginBottom: '4px' }}>Format</label>
              <input id="sc-fmt" value={screenForm.screen_format} onChange={(e) => setScreenForm((f) => ({ ...f, screen_format: e.target.value }))} className="input-field" />
            </div>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: '10px' }}>
            <div>
              <label htmlFor="sc-rows" style={{ display: 'block', fontSize: '0.8rem', fontWeight: 600, marginBottom: '4px' }}>Rows *</label>
              <input id="sc-rows" type="number" min={1} max={20} required value={screenForm.total_rows} onChange={(e) => setScreenForm((f) => ({ ...f, total_rows: e.target.value }))} className="input-field" />
            </div>
            <div>
              <label htmlFor="sc-cols" style={{ display: 'block', fontSize: '0.8rem', fontWeight: 600, marginBottom: '4px' }}>Cols *</label>
              <input id="sc-cols" type="number" min={1} max={30} required value={screenForm.total_cols} onChange={(e) => setScreenForm((f) => ({ ...f, total_cols: e.target.value }))} className="input-field" />
            </div>
            <div>
              <label htmlFor="sc-prem" style={{ display: 'block', fontSize: '0.8rem', fontWeight: 600, marginBottom: '4px' }}>Premium Rows</label>
              <input id="sc-prem" value={screenForm.premium_rows} onChange={(e) => setScreenForm((f) => ({ ...f, premium_rows: e.target.value }))} className="input-field" />
            </div>
          </div>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px' }}>
            <button type="button" onClick={() => setScreenOpen(false)} className="btn-outline">Cancel</button>
            <button type="submit" className="btn-teal">Create Screen</button>
          </div>
        </form>
      </Modal>
    </div>
  );
}

