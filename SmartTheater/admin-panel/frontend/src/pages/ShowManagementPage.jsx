import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Plus, RefreshCw, Edit3, Trash2, Grid, AlertCircle, CheckCircle2 } from 'lucide-react';
import { adminApi } from '../services/api';
import { formatINR, formatISTDateTime } from '../utils/formatters';
import Modal from '../components/Modal';
import Pagination from '../components/Pagination';

export default function ShowManagementPage() {
  const [shows, setShows] = useState([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [movies, setMovies] = useState([]);
  const [screens, setScreens] = useState([]);
  const [movieFilter, setMovieFilter] = useState('');
  const [activeFilter, setActiveFilter] = useState('');
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState('');
  const [statusMsg, setStatusMsg] = useState('');

  // Create / Edit modal
  const [modalOpen, setModalOpen] = useState(false);
  const [editingShow, setEditingShow] = useState(null);
  const [form, setForm] = useState({
    movie_id: '',
    screen_id: '',
    show_datetime: '',
    standard_price: 220,
    premium_price: 320,
    convenience_fee: 40,
    gst_rate: 0.18,
    cancellation_cutoff_hours: 2,
    language: '',
    is_active: true,
  });

  // Per-show seat maintenance modal
  const [seatModalShow, setSeatModalShow] = useState(null);
  const [showSeats, setShowSeats] = useState([]);
  const [loadingSeats, setLoadingSeats] = useState(false);

  const loadMeta = useCallback(async () => {
    try {
      const [mRes, sRes] = await Promise.all([
        adminApi.getMovies({ page: 1, page_size: 100 }),
        adminApi.getScreens(),
      ]);
      const mList = Array.isArray(mRes.items) ? mRes.items : [];
      const sList = Array.isArray(sRes) ? sRes : [];
      setMovies(mList);
      setScreens(sList);
    } catch {
      // Non-fatal
    }
  }, []);

  const loadShows = useCallback(async () => {
    setLoading(true);
    setErrorMsg('');
    try {
      const res = await adminApi.getShows({
        movie_id: movieFilter || undefined,
        is_active: activeFilter === '' ? undefined : activeFilter === 'true',
        page,
        page_size: 20,
      });
      setShows(Array.isArray(res.items) ? res.items : []);
      setTotal(res.total || 0);
    } catch (err) {
      setErrorMsg(err.message || 'Unable to load shows.');
    } finally {
      setLoading(false);
    }
  }, [movieFilter, activeFilter, page]);

  useEffect(() => {
    loadMeta();
  }, [loadMeta]);

  useEffect(() => {
    loadShows();
  }, [loadShows]);

  const openCreate = () => {
    setEditingShow(null);
    const defaultDt = new Date(Date.now() + 24 * 3600_000);
    defaultDt.setMinutes(0, 0, 0);
    const localDefaultIso = new Date(defaultDt.getTime() - defaultDt.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
    setForm({
      movie_id: movies.find((m) => m.is_active)?.id || movies[0]?.id || '',
      screen_id: screens[0]?.id || '',
      show_datetime: localDefaultIso,
      standard_price: 220,
      premium_price: 320,
      convenience_fee: 40,
      gst_rate: 0.18,
      cancellation_cutoff_hours: 2,
      language: '',
      is_active: true,
    });
    setModalOpen(true);
  };

  const openEdit = (sh) => {
    setEditingShow(sh);
    const dt = new Date(sh.show_datetime);
    const localIso = Number.isNaN(dt.getTime()) ? '' : new Date(dt.getTime() - dt.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
    setForm({
      movie_id: sh.movie_id,
      screen_id: sh.screen_id,
      show_datetime: localIso,
      standard_price: sh.standard_price,
      premium_price: sh.premium_price,
      convenience_fee: sh.convenience_fee,
      gst_rate: sh.gst_rate,
      cancellation_cutoff_hours: sh.cancellation_cutoff_hours,
      language: sh.language || '',
      is_active: Boolean(sh.is_active),
    });
    setModalOpen(true);
  };

  const handleSave = async (e) => {
    e.preventDefault();
    setErrorMsg('');
    setStatusMsg('');
    try {
      const isoDt = new Date(form.show_datetime).toISOString();
      if (editingShow) {
        await adminApi.updateShow(editingShow.id, {
          show_datetime: isoDt,
          standard_price: Number(form.standard_price),
          premium_price: Number(form.premium_price),
          convenience_fee: Number(form.convenience_fee),
          gst_rate: Number(form.gst_rate),
          cancellation_cutoff_hours: Number(form.cancellation_cutoff_hours),
          language: form.language.trim() || undefined,
          is_active: form.is_active,
        });
        setStatusMsg('Updated show schedule & seat pricing.');
      } else {
        await adminApi.createShow({
          movie_id: form.movie_id,
          screen_id: form.screen_id,
          show_datetime: isoDt,
          standard_price: Number(form.standard_price),
          premium_price: Number(form.premium_price),
          convenience_fee: Number(form.convenience_fee),
          gst_rate: Number(form.gst_rate),
          cancellation_cutoff_hours: Number(form.cancellation_cutoff_hours),
          language: form.language.trim() || undefined,
        });
        setStatusMsg('Scheduled new show and generated show seats.');
      }
      setModalOpen(false);
      await loadShows();
    } catch (err) {
      setErrorMsg(err.message || 'Unable to save show (check for screen overlap).');
    }
  };

  const handleDeactivate = async (sh) => {
    setErrorMsg('');
    setStatusMsg('');
    try {
      await adminApi.deleteShow(sh.id);
      setStatusMsg(`Deactivated show ${sh.id.slice(0, 8)}.`);
      await loadShows();
    } catch (err) {
      setErrorMsg(err.message || 'Unable to deactivate show.');
    }
  };

  const openShowSeats = async (sh) => {
    setSeatModalShow(sh);
    setShowSeats([]);
    setLoadingSeats(true);
    try {
      const list = await adminApi.getShowSeats(sh.id);
      setShowSeats(Array.isArray(list) ? list : []);
    } catch (err) {
      setShowSeats([]);
      setErrorMsg(err.message || 'Unable to load show seats.');
    } finally {
      setLoadingSeats(false);
    }
  };

  const toggleSeatMaintenance = async (seat) => {
    if (!seatModalShow) return;
    setErrorMsg('');
    try {
      let upd;
      if (seat.status === 'Available') {
        upd = await adminApi.blockShowSeat(seatModalShow.id, seat.id);
      } else if (seat.status === 'Maintenance_Blocked') {
        upd = await adminApi.releaseShowSeat(seatModalShow.id, seat.id);
      } else {
        return;
      }
      setShowSeats((prev) => prev.map((s) => (s.id === seat.id ? upd : s)));
    } catch (err) {
      setErrorMsg(err.message || 'Seat state update failed.');
    }
  };

  const modalSeatsByRow = useMemo(() => {
    const map = {};
    for (const s of showSeats) {
      if (!map[s.row_label]) map[s.row_label] = [];
      map[s.row_label].push(s);
    }
    return Object.entries(map).sort(([a], [b]) => a.localeCompare(b));
  }, [showSeats]);

  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: '16px', marginBottom: '20px' }}>
        <div>
          <h1 style={{ fontSize: '1.85rem', fontWeight: 800, marginBottom: '4px' }}>Show Management</h1>
          <p style={{ color: 'var(--text-muted)', fontSize: '0.88rem', margin: 0 }}>
            Schedule screenings with screen-overlap checks and block/release maintenance seats per show.
          </p>
        </div>
        <button type="button" onClick={openCreate} className="btn-teal">
          <Plus size={16} />
          <span>Schedule Show</span>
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

      <div className="card" style={{ padding: '14px 16px', display: 'flex', gap: '10px', flexWrap: 'wrap', alignItems: 'center', marginBottom: '16px' }}>
        <select aria-label="Filter movie" value={movieFilter} onChange={(e) => { setMovieFilter(e.target.value); setPage(1); }} className="input-field" style={{ width: 'auto', minWidth: '220px' }}>
          <option value="">All Movies</option>
          {movies.map((m) => (
            <option key={m.id} value={m.id}>{m.title}</option>
          ))}
        </select>

        <select aria-label="Filter active shows" value={activeFilter} onChange={(e) => { setActiveFilter(e.target.value); setPage(1); }} className="input-field" style={{ width: 'auto' }}>
          <option value="">All Statuses</option>
          <option value="true">Active Only</option>
          <option value="false">Inactive Only</option>
        </select>

        <button type="button" onClick={loadShows} className="btn-outline">
          <RefreshCw size={14} />
          <span>Refresh</span>
        </button>
      </div>

      <div className="card" style={{ padding: '16px' }}>
        {loading ? (
          <div style={{ padding: '36px', textAlign: 'center', color: 'var(--text-muted)' }}>Loading shows…</div>
        ) : shows.length === 0 ? (
          <div style={{ padding: '36px', textAlign: 'center', color: 'var(--text-muted)' }}>No shows match this filter.</div>
        ) : (
          <div className="admin-table-wrap">
            <table className="admin-table">
              <thead>
                <tr>
                  <th>Movie</th>
                  <th>Theater & Screen</th>
                  <th>Showtime (IST)</th>
                  <th>Prices (Std / Prem)</th>
                  <th>Available Seats</th>
                  <th>Status</th>
                  <th style={{ textAlign: 'right' }}>Actions</th>
                </tr>
              </thead>
              <tbody>
                {shows.map((sh) => (
                  <tr key={sh.id}>
                    <td>
                      <div style={{ fontWeight: 700 }}>{sh.movie_title || sh.movie_id.slice(0, 8)}</div>
                      <div style={{ fontSize: '0.74rem', color: 'var(--text-muted)' }}>{sh.language || '—'}</div>
                    </td>
                    <td>
                      <div style={{ fontWeight: 600 }}>{sh.screen?.theater?.name}</div>
                      <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>Screen {sh.screen?.screen_number} · {sh.screen?.screen_format}</div>
                    </td>
                    <td style={{ fontSize: '0.82rem' }}>{formatISTDateTime(sh.show_datetime)}</td>
                    <td>{formatINR(sh.standard_price)} / {formatINR(sh.premium_price)}</td>
                    <td>{sh.available_seats ?? '—'}</td>
                    <td>
                      <span className={`badge-pill ${sh.is_active ? 'badge-success' : 'badge-danger'}`}>
                        {sh.is_active ? 'Active' : 'Inactive'}
                      </span>
                    </td>
                    <td style={{ textAlign: 'right' }}>
                      <div style={{ display: 'inline-flex', gap: '6px' }}>
                        <button
                          type="button"
                          disabled={!sh.is_active}
                          title={sh.is_active ? 'Manage seats for this show' : 'Inactive shows cannot be opened in the seat map'}
                          onClick={() => openShowSeats(sh)}
                          className="btn-outline"
                          style={{ padding: '5px 10px', fontSize: '0.78rem', opacity: sh.is_active ? 1 : 0.5 }}
                        >
                          <Grid size={13} />
                          <span>Seats</span>
                        </button>
                        <button type="button" onClick={() => openEdit(sh)} className="btn-outline" style={{ padding: '5px 10px', fontSize: '0.78rem' }}>
                          <Edit3 size={13} />
                          <span>Edit</span>
                        </button>
                        {sh.is_active && (
                          <button type="button" onClick={() => handleDeactivate(sh)} className="btn-outline" style={{ padding: '5px 10px', fontSize: '0.78rem', color: 'var(--danger-text)' }}>
                            <Trash2 size={13} />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <Pagination page={page} pageSize={20} total={total} onPageChange={setPage} />
      </div>

      <Modal open={modalOpen} title={editingShow ? 'Edit Show Schedule' : 'Schedule New Show'} onClose={() => setModalOpen(false)}>
        <form onSubmit={handleSave} style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
          {!editingShow && (
            <>
              <div>
                <label htmlFor="sh-mv" style={{ display: 'block', fontSize: '0.8rem', fontWeight: 600, marginBottom: '4px' }}>Movie *</label>
                <select id="sh-mv" required value={form.movie_id} onChange={(e) => setForm((f) => ({ ...f, movie_id: e.target.value }))} className="input-field">
                  {movies.filter((m) => m.is_active).map((m) => (
                    <option key={m.id} value={m.id}>{m.title} ({m.language})</option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="sh-sc" style={{ display: 'block', fontSize: '0.8rem', fontWeight: 600, marginBottom: '4px' }}>Theater & Screen *</label>
                <select id="sh-sc" required value={form.screen_id} onChange={(e) => setForm((f) => ({ ...f, screen_id: e.target.value }))} className="input-field">
                  {screens.map((s) => (
                    <option key={s.id} value={s.id}>{s.theater?.name} — Screen {s.screen_number} ({s.screen_format})</option>
                  ))}
                </select>
              </div>
            </>
          )}

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
            <div>
              <label htmlFor="sh-dt" style={{ display: 'block', fontSize: '0.8rem', fontWeight: 600, marginBottom: '4px' }}>Show Date & Time *</label>
              <input id="sh-dt" type="datetime-local" required value={form.show_datetime} onChange={(e) => setForm((f) => ({ ...f, show_datetime: e.target.value }))} className="input-field" />
            </div>
            <div>
              <label htmlFor="sh-lang" style={{ display: 'block', fontSize: '0.8rem', fontWeight: 600, marginBottom: '4px' }}>Language Override</label>
              <input id="sh-lang" value={form.language} onChange={(e) => setForm((f) => ({ ...f, language: e.target.value }))} className="input-field" />
            </div>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: '10px' }}>
            <div>
              <label htmlFor="sh-std" style={{ display: 'block', fontSize: '0.78rem', fontWeight: 600, marginBottom: '4px' }}>Standard (₹)</label>
              <input id="sh-std" type="number" min={1} required value={form.standard_price} onChange={(e) => setForm((f) => ({ ...f, standard_price: e.target.value }))} className="input-field" />
            </div>
            <div>
              <label htmlFor="sh-prem" style={{ display: 'block', fontSize: '0.78rem', fontWeight: 600, marginBottom: '4px' }}>Premium (₹)</label>
              <input id="sh-prem" type="number" min={1} required value={form.premium_price} onChange={(e) => setForm((f) => ({ ...f, premium_price: e.target.value }))} className="input-field" />
            </div>
            <div>
              <label htmlFor="sh-fee" style={{ display: 'block', fontSize: '0.78rem', fontWeight: 600, marginBottom: '4px' }}>Conv Fee</label>
              <input id="sh-fee" type="number" min={0} required value={form.convenience_fee} onChange={(e) => setForm((f) => ({ ...f, convenience_fee: e.target.value }))} className="input-field" />
            </div>
            <div>
              <label htmlFor="sh-cut" style={{ display: 'block', fontSize: '0.78rem', fontWeight: 600, marginBottom: '4px' }}>Cutoff (h)</label>
              <input id="sh-cut" type="number" min={0} required value={form.cancellation_cutoff_hours} onChange={(e) => setForm((f) => ({ ...f, cancellation_cutoff_hours: e.target.value }))} className="input-field" />
            </div>
          </div>

          {editingShow && (
            <label style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '0.85rem', fontWeight: 600 }}>
              <input type="checkbox" checked={form.is_active} onChange={(e) => setForm((f) => ({ ...f, is_active: e.target.checked }))} />
              <span>Show Active</span>
            </label>
          )}

          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px', marginTop: '6px' }}>
            <button type="button" onClick={() => setModalOpen(false)} className="btn-outline">Cancel</button>
            <button type="submit" className="btn-teal">{editingShow ? 'Save Changes' : 'Schedule Show'}</button>
          </div>
        </form>
      </Modal>

      <Modal
        open={Boolean(seatModalShow)}
        title={`Maintenance Seat Control · ${seatModalShow?.movie_title || 'Show'}`}
        onClose={() => setSeatModalShow(null)}
        maxWidth="720px"
      >
        <p style={{ fontSize: '0.82rem', color: 'var(--text-muted)', marginTop: 0 }}>
          Click an <strong>Available</strong> seat to block for maintenance, or click a <strong>Blocked</strong> seat to release it. Booked seats cannot be changed.
        </p>
        <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', marginBottom: '14px' }}>
          <span className="badge-pill badge-teal">Available</span>
          <span className="badge-pill badge-danger">Maintenance_Blocked</span>
          <span className="badge-pill badge-neutral">Booked / Locked</span>
        </div>
        {loadingSeats ? (
          <div style={{ padding: '24px', textAlign: 'center', color: 'var(--text-muted)' }}>Loading show seats…</div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '6px', overflowX: 'auto' }}>
            {modalSeatsByRow.map(([rowLabel, rowSeats]) => (
              <div key={rowLabel} style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                <span style={{ width: '24px', fontWeight: 700, fontSize: '0.8rem' }}>{rowLabel}</span>
                {rowSeats.map((s) => {
                  const canToggle = s.status === 'Available' || s.status === 'Maintenance_Blocked';
                  const isBlocked = s.status === 'Maintenance_Blocked';
                  return (
                    <button
                      key={s.id}
                      type="button"
                      disabled={!canToggle}
                      onClick={() => toggleSeatMaintenance(s)}
                      title={`${s.seat_label} · ${s.status} · ${formatINR(s.price)}`}
                      style={{
                        minWidth: '34px',
                        height: '30px',
                        borderRadius: '6px',
                        fontSize: '0.74rem',
                        fontWeight: 700,
                        border: isBlocked ? '1.5px solid var(--danger)' : s.status === 'Available' ? '1.5px solid var(--teal-primary)' : '1px solid var(--border-subtle)',
                        background: isBlocked ? 'var(--danger-soft)' : s.status === 'Available' ? 'var(--teal-soft)' : 'var(--bg-secondary)',
                        color: isBlocked ? 'var(--danger-text)' : 'var(--text-main)',
                      }}
                    >
                      {s.col_number}
                    </button>
                  );
                })}
              </div>
            ))}
          </div>
        )}
      </Modal>
    </div>
  );
}

