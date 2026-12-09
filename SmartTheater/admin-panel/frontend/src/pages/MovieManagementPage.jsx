import React, { useCallback, useEffect, useState } from 'react';
import { Plus, Search, RefreshCw, Edit3, Power, AlertCircle, CheckCircle2 } from 'lucide-react';
import { adminApi } from '../services/api';
import Modal from '../components/Modal';
import Pagination from '../components/Pagination';

const EMPTY_MOVIE = {
  title: '',
  genre: '',
  language: 'English',
  duration_minutes: 120,
  rating: 8.5,
  certification: 'U/A 13+',
  director: '',
  cast: '',
  format: 'IMAX 2D',
  poster_url: '',
  trailer_url: '',
  description: '',
  critics_choice: false,
  is_active: true,
};

export default function MovieManagementPage() {
  const [searchInput, setSearchInput] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [activeFilter, setActiveFilter] = useState('');
  const [page, setPage] = useState(1);

  const [movies, setMovies] = useState([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState('');
  const [statusMsg, setStatusMsg] = useState('');

  const [modalOpen, setModalOpen] = useState(false);
  const [editingMovie, setEditingMovie] = useState(null);
  const [form, setForm] = useState(EMPTY_MOVIE);
  const [saving, setSaving] = useState(false);

  const loadMovies = useCallback(async () => {
    setLoading(true);
    setErrorMsg('');
    try {
      const res = await adminApi.getMovies({
        search: searchQuery || undefined,
        is_active: activeFilter === '' ? undefined : activeFilter === 'true',
        page,
        page_size: 20,
      });
      setMovies(Array.isArray(res.items) ? res.items : []);
      setTotal(res.total || 0);
    } catch (err) {
      setErrorMsg(err.message || 'Unable to load movies.');
    } finally {
      setLoading(false);
    }
  }, [searchQuery, activeFilter, page]);

  useEffect(() => {
    loadMovies();
  }, [loadMovies]);

  const openCreate = () => {
    setEditingMovie(null);
    setForm(EMPTY_MOVIE);
    setModalOpen(true);
  };

  const openEdit = (m) => {
    setEditingMovie(m);
    setForm({
      title: m.title || '',
      genre: m.genre || '',
      language: m.language || 'English',
      duration_minutes: m.duration_minutes || 120,
      rating: m.rating ?? 8.0,
      certification: m.certification || '',
      director: m.director || '',
      cast: m.cast || '',
      format: m.format || '',
      poster_url: m.poster_url || '',
      trailer_url: m.trailer_url || '',
      description: m.description || '',
      critics_choice: Boolean(m.critics_choice),
      is_active: Boolean(m.is_active),
    });
    setModalOpen(true);
  };

  const handleSave = async (e) => {
    e.preventDefault();
    setSaving(true);
    setErrorMsg('');
    setStatusMsg('');
    try {
      const payload = {
        ...form,
        duration_minutes: Number(form.duration_minutes),
        rating: form.rating === '' ? null : Number(form.rating),
        poster_url: form.poster_url.trim() || null,
        trailer_url: form.trailer_url.trim() || null,
      };
      if (editingMovie) {
        const upd = await adminApi.updateMovie(editingMovie.id, payload);
        setStatusMsg(`Updated movie '${upd.title}'.`);
      } else {
        const created = await adminApi.createMovie(payload);
        setStatusMsg(`Added movie '${created.title}' and generated semantic embedding.`);
      }
      setModalOpen(false);
      await loadMovies();
    } catch (err) {
      setErrorMsg(err.message || 'Failed to save movie.');
    } finally {
      setSaving(false);
    }
  };

  const toggleActive = async (m) => {
    setErrorMsg('');
    setStatusMsg('');
    try {
      if (m.is_active) {
        await adminApi.deleteMovie(m.id);
        setStatusMsg(`Deactivated '${m.title}'.`);
      } else {
        await adminApi.updateMovie(m.id, { is_active: true });
        setStatusMsg(`Reactivated '${m.title}'.`);
      }
      await loadMovies();
    } catch (err) {
      setErrorMsg(err.message || 'Unable to toggle movie status.');
    }
  };

  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: '16px', marginBottom: '20px' }}>
        <div>
          <h1 style={{ fontSize: '1.85rem', fontWeight: 800, marginBottom: '4px' }}>Movie Management</h1>
          <p style={{ color: 'var(--text-muted)', fontSize: '0.88rem', margin: 0 }}>
            Add, edit, activate/deactivate movies and regenerate pgvector semantic search embeddings.
          </p>
        </div>
        <button type="button" onClick={openCreate} className="btn-teal">
          <Plus size={16} />
          <span>Add Movie</span>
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
        <form
          onSubmit={(e) => {
            e.preventDefault();
            setSearchQuery(searchInput.trim());
            setPage(1);
          }}
          style={{ display: 'flex', alignItems: 'center', gap: '8px', flex: '1 1 240px', background: 'var(--bg-secondary)', borderRadius: 'var(--radius-md)', padding: '7px 12px' }}
        >
          <Search size={15} color="var(--text-muted)" />
          <input
            type="text"
            placeholder="Search movie title, genre, language, director..."
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            style={{ border: 'none', background: 'transparent', outline: 'none', width: '100%', fontSize: '0.85rem' }}
          />
        </form>

        <select
          aria-label="Filter active movies"
          value={activeFilter}
          onChange={(e) => {
            setActiveFilter(e.target.value);
            setPage(1);
          }}
          className="input-field"
          style={{ width: 'auto' }}
        >
          <option value="">All Movies</option>
          <option value="true">Active Only</option>
          <option value="false">Inactive Only</option>
        </select>

        <button type="button" onClick={loadMovies} className="btn-outline">
          <RefreshCw size={14} />
          <span>Refresh</span>
        </button>
      </div>

      <div className="card" style={{ padding: '16px' }}>
        {loading ? (
          <div style={{ padding: '36px', textAlign: 'center', color: 'var(--text-muted)' }}>Loading movies…</div>
        ) : movies.length === 0 ? (
          <div style={{ padding: '36px', textAlign: 'center', color: 'var(--text-muted)' }}>No movies found.</div>
        ) : (
          <div className="admin-table-wrap">
            <table className="admin-table">
              <thead>
                <tr>
                  <th>Title</th>
                  <th>Language / Format</th>
                  <th>Genre</th>
                  <th>Duration</th>
                  <th>Rating</th>
                  <th>Status</th>
                  <th style={{ textAlign: 'right' }}>Actions</th>
                </tr>
              </thead>
              <tbody>
                {movies.map((m) => (
                  <tr key={m.id}>
                    <td>
                      <div style={{ fontWeight: 700 }}>{m.title}</div>
                      <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>{m.director || '—'}</div>
                    </td>
                    <td>
                      {m.language} · {m.format || '2D'}
                    </td>
                    <td>{m.genre || '—'}</td>
                    <td>{m.duration_minutes} mins</td>
                    <td>{m.rating != null ? `${m.rating}/10` : '—'}</td>
                    <td>
                      <span className={`badge-pill ${m.is_active ? 'badge-success' : 'badge-danger'}`}>
                        {m.is_active ? 'Active' : 'Inactive'}
                      </span>
                    </td>
                    <td style={{ textAlign: 'right' }}>
                      <div style={{ display: 'inline-flex', gap: '6px' }}>
                        <button type="button" onClick={() => openEdit(m)} className="btn-outline" style={{ padding: '5px 10px', fontSize: '0.78rem' }}>
                          <Edit3 size={13} />
                          <span>Edit</span>
                        </button>
                        <button type="button" onClick={() => toggleActive(m)} className="btn-outline" style={{ padding: '5px 10px', fontSize: '0.78rem' }}>
                          <Power size={13} />
                          <span>{m.is_active ? 'Deactivate' : 'Activate'}</span>
                        </button>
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

      <Modal open={modalOpen} title={editingMovie ? `Edit ${editingMovie.title}` : 'Add Movie'} onClose={() => setModalOpen(false)} maxWidth="700px">
        <form onSubmit={handleSave} style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
            <div>
              <label htmlFor="mv-title" style={{ display: 'block', fontSize: '0.8rem', fontWeight: 600, marginBottom: '4px' }}>Title *</label>
              <input id="mv-title" required value={form.title} onChange={(e) => setForm((f) => ({ ...f, title: e.target.value }))} className="input-field" />
            </div>
            <div>
              <label htmlFor="mv-genre" style={{ display: 'block', fontSize: '0.8rem', fontWeight: 600, marginBottom: '4px' }}>Genre</label>
              <input id="mv-genre" value={form.genre} onChange={(e) => setForm((f) => ({ ...f, genre: e.target.value }))} className="input-field" />
            </div>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: '10px' }}>
            <div>
              <label htmlFor="mv-lang" style={{ display: 'block', fontSize: '0.8rem', fontWeight: 600, marginBottom: '4px' }}>Language *</label>
              <input id="mv-lang" required value={form.language} onChange={(e) => setForm((f) => ({ ...f, language: e.target.value }))} className="input-field" />
            </div>
            <div>
              <label htmlFor="mv-dur" style={{ display: 'block', fontSize: '0.8rem', fontWeight: 600, marginBottom: '4px' }}>Duration (m) *</label>
              <input id="mv-dur" type="number" min={1} max={600} required value={form.duration_minutes} onChange={(e) => setForm((f) => ({ ...f, duration_minutes: e.target.value }))} className="input-field" />
            </div>
            <div>
              <label htmlFor="mv-format" style={{ display: 'block', fontSize: '0.8rem', fontWeight: 600, marginBottom: '4px' }}>Format</label>
              <input id="mv-format" value={form.format} onChange={(e) => setForm((f) => ({ ...f, format: e.target.value }))} className="input-field" />
            </div>
            <div>
              <label htmlFor="mv-cert" style={{ display: 'block', fontSize: '0.8rem', fontWeight: 600, marginBottom: '4px' }}>Certification</label>
              <input id="mv-cert" value={form.certification} onChange={(e) => setForm((f) => ({ ...f, certification: e.target.value }))} className="input-field" />
            </div>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 110px', gap: '10px' }}>
            <div>
              <label htmlFor="mv-dir" style={{ display: 'block', fontSize: '0.8rem', fontWeight: 600, marginBottom: '4px' }}>Director</label>
              <input id="mv-dir" value={form.director} onChange={(e) => setForm((f) => ({ ...f, director: e.target.value }))} className="input-field" />
            </div>
            <div>
              <label htmlFor="mv-cast" style={{ display: 'block', fontSize: '0.8rem', fontWeight: 600, marginBottom: '4px' }}>Cast</label>
              <input id="mv-cast" value={form.cast} onChange={(e) => setForm((f) => ({ ...f, cast: e.target.value }))} className="input-field" />
            </div>
            <div>
              <label htmlFor="mv-rating" style={{ display: 'block', fontSize: '0.8rem', fontWeight: 600, marginBottom: '4px' }}>Rating</label>
              <input id="mv-rating" type="number" step="0.1" min="0" max="10" value={form.rating} onChange={(e) => setForm((f) => ({ ...f, rating: e.target.value }))} className="input-field" />
            </div>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
            <div>
              <label htmlFor="mv-poster" style={{ display: 'block', fontSize: '0.8rem', fontWeight: 600, marginBottom: '4px' }}>Poster URL</label>
              <input id="mv-poster" value={form.poster_url} onChange={(e) => setForm((f) => ({ ...f, poster_url: e.target.value }))} className="input-field" />
            </div>
            <div>
              <label htmlFor="mv-trailer" style={{ display: 'block', fontSize: '0.8rem', fontWeight: 600, marginBottom: '4px' }}>Trailer URL</label>
              <input id="mv-trailer" value={form.trailer_url} onChange={(e) => setForm((f) => ({ ...f, trailer_url: e.target.value }))} className="input-field" />
            </div>
          </div>

          <div>
            <label htmlFor="mv-desc" style={{ display: 'block', fontSize: '0.8rem', fontWeight: 600, marginBottom: '4px' }}>Synopsis / Description</label>
            <textarea id="mv-desc" rows={3} value={form.description} onChange={(e) => setForm((f) => ({ ...f, description: e.target.value }))} className="input-field" />
          </div>

          <div style={{ display: 'flex', gap: '18px' }}>
            <label style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '0.85rem', fontWeight: 600 }}>
              <input type="checkbox" checked={form.critics_choice} onChange={(e) => setForm((f) => ({ ...f, critics_choice: e.target.checked }))} />
              <span>Critics Choice</span>
            </label>
            <label style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '0.85rem', fontWeight: 600 }}>
              <input type="checkbox" checked={form.is_active} onChange={(e) => setForm((f) => ({ ...f, is_active: e.target.checked }))} />
              <span>Active & Visible</span>
            </label>
          </div>

          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px', marginTop: '6px' }}>
            <button type="button" onClick={() => setModalOpen(false)} className="btn-outline">Cancel</button>
            <button type="submit" disabled={saving} className="btn-teal">{saving ? 'Saving…' : editingMovie ? 'Save Movie' : 'Create Movie'}</button>
          </div>
        </form>
      </Modal>
    </div>
  );
}

