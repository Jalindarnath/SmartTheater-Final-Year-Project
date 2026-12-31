import React, { useState } from 'react';
import { Search, MapPin, Loader2, CheckSquare, Square, Download } from 'lucide-react';
import { adminApi } from '../services/api';
import Modal from './Modal';

export default function DiscoverTheatersModal({ open, onClose, onImported }) {
  const [city, setCity] = useState('Nashik');
  const [searching, setSearching] = useState(false);
  const [importing, setImporting] = useState(false);
  const [results, setResults] = useState([]);
  const [selectedIds, setSelectedIds] = useState(new Set());
  const [createDefaultScreen, setCreateDefaultScreen] = useState(true);
  const [meta, setMeta] = useState(null);
  const [errorMsg, setErrorMsg] = useState('');

  const handleSearch = async (e) => {
    if (e) e.preventDefault();
    const cleanCity = city.trim();
    if (cleanCity.length < 2) {
      setErrorMsg('Enter at least 2 characters for the city name.');
      return;
    }
    setSearching(true);
    setErrorMsg('');
    setResults([]);
    setSelectedIds(new Set());
    setMeta(null);
    try {
      const res = await adminApi.discoverTheaters(cleanCity, false);
      const list = Array.isArray(res.theaters) ? res.theaters : [];
      setResults(list);
      setMeta({ city: res.city, count: res.count, radius_km: res.radius_km, cached: res.cached });
      setSelectedIds(new Set(list.map((t) => t.osm_id || t.name)));
    } catch (err) {
      setErrorMsg(err.message || 'Could not query OpenStreetMap Overpass API.');
    } finally {
      setSearching(false);
    }
  };

  const toggleItem = (id) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleAll = () => {
    if (selectedIds.size === results.length) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(results.map((t) => t.osm_id || t.name)));
    }
  };

  const handleImport = async () => {
    const chosen = results.filter((t) => selectedIds.has(t.osm_id || t.name));
    if (chosen.length === 0) {
      setErrorMsg('Select at least one cinema to import.');
      return;
    }
    setImporting(true);
    setErrorMsg('');
    try {
      const res = await adminApi.importTheaters({
        city: meta?.city || city.trim(),
        create_default_screen: createDefaultScreen,
        theaters: chosen.map((t) => ({
          name: t.name,
          location: t.location || meta?.city || city.trim(),
          distance_km: t.distance_km ?? null,
        })),
      });
      onImported?.(res);
      onClose();
    } catch (err) {
      setErrorMsg(err.message || 'Failed to import selected theaters.');
    } finally {
      setImporting(false);
    }
  };

  return (
    <Modal open={open} title="Discover & Import Real Cinemas (OpenStreetMap)" onClose={onClose}>
      <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
        <p style={{ fontSize: '0.82rem', color: 'var(--text-muted)', margin: 0 }}>
          Search any Indian city to fetch all mapped cinemas via the free OpenStreetMap Overpass API (no API key required) and import them straight into PostgreSQL.
        </p>

        <form onSubmit={handleSearch} style={{ display: 'flex', gap: '8px' }}>
          <div style={{ flex: 1, display: 'flex', alignItems: 'center', gap: '8px', background: 'var(--bg-secondary)', border: '1px solid var(--border-medium)', borderRadius: 'var(--radius-md)', padding: '0 10px' }}>
            <MapPin size={15} color="var(--teal-primary)" />
            <input
              type="text"
              placeholder="e.g. Nashik, Udaipur, Shimla, Madurai…"
              value={city}
              onChange={(e) => setCity(e.target.value)}
              style={{ border: 'none', outline: 'none', background: 'transparent', width: '100%', padding: '9px 0', fontSize: '0.88rem', color: 'var(--text-main)' }}
            />
          </div>
          <button type="submit" disabled={searching} className="btn-navy" style={{ padding: '8px 14px' }}>
            {searching ? <Loader2 size={15} /> : <Search size={15} />}
            <span>{searching ? 'Searching…' : 'Search'}</span>
          </button>
        </form>

        {errorMsg && (
          <div role="alert" style={{ padding: '9px 12px', borderRadius: 'var(--radius-md)', background: 'var(--danger-soft)', border: '1px solid var(--danger-border)', color: 'var(--danger-text)', fontSize: '0.82rem' }}>
            {errorMsg}
          </div>
        )}

        {meta && (
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '0.8rem', color: 'var(--text-muted)', flexWrap: 'wrap', gap: '8px' }}>
            <span>
              Found <strong>{meta.count}</strong> cinema{meta.count === 1 ? '' : 's'} within {meta.radius_km} km of <strong>{meta.city}</strong>
            </span>
            {results.length > 0 && (
              <button type="button" onClick={toggleAll} className="btn-outline" style={{ padding: '3px 9px', fontSize: '0.75rem' }}>
                {selectedIds.size === results.length ? 'Deselect all' : 'Select all'}
              </button>
            )}
          </div>
        )}

        {results.length > 0 && (
          <div style={{ maxHeight: '260px', overflowY: 'auto', border: '1px solid var(--border-subtle)', borderRadius: 'var(--radius-md)', padding: '6px', display: 'flex', flexDirection: 'column', gap: '4px' }}>
            {results.map((t) => {
              const id = t.osm_id || t.name;
              const checked = selectedIds.has(id);
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => toggleItem(id)}
                  style={{
                    display: 'flex',
                    alignItems: 'flex-start',
                    gap: '10px',
                    width: '100%',
                    textAlign: 'left',
                    padding: '8px 10px',
                    borderRadius: 'var(--radius-sm)',
                    background: checked ? 'var(--teal-soft)' : 'transparent',
                    fontSize: '0.82rem',
                  }}
                >
                  {checked ? <CheckSquare size={16} color="var(--teal-primary)" style={{ flexShrink: 0, marginTop: '2px' }} /> : <Square size={16} color="var(--text-dim)" style={{ flexShrink: 0, marginTop: '2px' }} />}
                  <div style={{ flex: 1 }}>
                    <div style={{ fontWeight: 700, color: 'var(--text-main)' }}>
                      {t.name}{' '}
                      {t.distance_km != null && <span style={{ fontWeight: 500, color: 'var(--text-dim)', fontSize: '0.74rem' }}>({t.distance_km} km)</span>}
                    </div>
                    <div style={{ color: 'var(--text-muted)', fontSize: '0.75rem' }}>{t.location}</div>
                  </div>
                </button>
              );
            })}
          </div>
        )}

        {results.length > 0 && (
          <label style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '0.82rem', fontWeight: 600 }}>
            <input
              type="checkbox"
              checked={createDefaultScreen}
              onChange={(e) => setCreateDefaultScreen(e.target.checked)}
            />
            <span>Also create default Screen 1 (2D, 8×10 seats) for each imported theater</span>
          </label>
        )}

        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px', marginTop: '4px' }}>
          <button type="button" onClick={onClose} className="btn-outline">Cancel</button>
          <button type="button" disabled={importing || selectedIds.size === 0} onClick={handleImport} className="btn-teal">
            <Download size={14} />
            <span>{importing ? 'Importing…' : `Import Selected (${selectedIds.size})`}</span>
          </button>
        </div>
      </div>
    </Modal>
  );
}
