import React, { useEffect, useState } from 'react';
import { Building2, ExternalLink, Save, CheckCircle2, AlertCircle, ShieldAlert } from 'lucide-react';
import { adminApi } from '../services/api';
import { useAuth } from '../contexts/AuthContext';

const FACILITIES = [
  'Dolby Atmos',
  'IMAX',
  'Recliner Lounge',
  'Parking',
  'Food Court',
  'Wheelchair Access',
  'Online QR Entry',
  '3D Projection',
];

export default function TheaterProfilePage() {
  const { user, myTheater, setMyTheater, isSuperAdmin } = useAuth();
  const [theaters, setTheaters] = useState([]);
  const [selectedId, setSelectedId] = useState(user?.theater_id || myTheater?.id || '');
  const [form, setForm] = useState(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState('');
  const [errorMsg, setErrorMsg] = useState('');

  useEffect(() => {
    let active = true;
    const load = async () => {
      setLoading(true);
      setErrorMsg('');
      try {
        if (isSuperAdmin) {
          const all = await adminApi.getTheaters();
          if (active) setTheaters(all || []);
          const tid = selectedId || all?.[0]?.id;
          if (tid && !selectedId && active) setSelectedId(tid);
          const profile = await adminApi.getMyTheater(tid || undefined);
          if (active) setForm({ ...profile, facilities: profile.facilities || [] });
        } else {
          const profile = await adminApi.getMyTheater();
          if (active) {
            setSelectedId(profile.id);
            setForm({ ...profile, facilities: profile.facilities || [] });
          }
        }
      } catch (err) {
        if (active) setErrorMsg(err.message || 'Could not load theater profile.');
      } finally {
        if (active) setLoading(false);
      }
    };
    load();
    return () => { active = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isSuperAdmin, selectedId]);

  const toggleFacility = (fac) => {
    setForm((prev) => ({
      ...prev,
      facilities: (prev.facilities || []).includes(fac)
        ? prev.facilities.filter((f) => f !== fac)
        : [...(prev.facilities || []), fac],
    }));
  };

  const handleSave = async (e) => {
    e.preventDefault();
    if (!form) return;
    setSaving(true);
    setMsg('');
    setErrorMsg('');
    try {
      const payload = {
        name: form.name,
        slug: form.slug || undefined,
        location: form.location,
        city: form.city,
        logo_url: form.logo_url || null,
        banner_url: form.banner_url || null,
        description: form.description || null,
        contact_phone: form.contact_phone || null,
        contact_email: form.contact_email || null,
        website_url: form.website_url || null,
        operating_hours: form.operating_hours || null,
        brand_color: form.brand_color || '#00d4ff',
        facilities: form.facilities || [],
      };
      const updated = await adminApi.updateMyTheater(payload, isSuperAdmin ? selectedId : undefined);
      setForm({ ...updated, facilities: updated.facilities || [] });
      if (!isSuperAdmin || updated.id === myTheater?.id) setMyTheater(updated);
      setMsg('Theater profile & branding saved.');
    } catch (err) {
      setErrorMsg(err.message || 'Failed to save theater profile.');
    } finally {
      setSaving(false);
    }
  };

  const handleStatusChange = async (newStatus) => {
    if (!isSuperAdmin || !form) return;
    setMsg('');
    setErrorMsg('');
    try {
      const updated = await adminApi.updateTheaterStatus(form.id, { status: newStatus });
      setForm({ ...updated, facilities: updated.facilities || [] });
      setTheaters((prev) => prev.map((t) => (t.id === updated.id ? updated : t)));
      setMsg(`Theater status updated to ${updated.status}.`);
    } catch (err) {
      setErrorMsg(err.message || 'Failed to update theater status.');
    }
  };

  const customerUrl = import.meta.env.VITE_CUSTOMER_APP_URL || 'http://localhost:5173';

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '12px' }}>
        <div>
          <h1 style={{ fontSize: '1.5rem', fontWeight: 800, display: 'flex', alignItems: 'center', gap: '8px', margin: 0 }}>
            <Building2 size={22} color="var(--teal-primary)" />
            Theater Profile &amp; Branding
          </h1>
          <p style={{ color: 'var(--text-muted)', fontSize: '0.86rem', margin: '4px 0 0' }}>
            Manage your independent storefront branding, facilities, contact info, and public booking URL.
          </p>
        </div>

        <div style={{ display: 'flex', gap: '10px', alignItems: 'center', flexWrap: 'wrap' }}>
          {isSuperAdmin && theaters.length > 0 && (
            <select
              className="input-field"
              value={selectedId}
              onChange={(e) => setSelectedId(e.target.value)}
              style={{ minWidth: '240px' }}
            >
              {theaters.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name} ({t.city}) — {t.status}
                </option>
              ))}
            </select>
          )}
          {form?.slug && (
            <a
              href={`${customerUrl}/theater/${form.slug}`}
              target="_blank"
              rel="noreferrer"
              className="btn-outline"
              style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}
            >
              <span>Open Live Storefront</span>
              <ExternalLink size={14} />
            </a>
          )}
        </div>
      </div>

      {msg && (
        <div style={{ padding: '10px 14px', borderRadius: '8px', background: 'rgba(16,185,129,0.12)', border: '1px solid rgba(16,185,129,0.35)', color: '#10b981', display: 'flex', alignItems: 'center', gap: '8px', fontSize: '0.86rem' }}>
          <CheckCircle2 size={16} />
          <span>{msg}</span>
        </div>
      )}
      {errorMsg && (
        <div role="alert" style={{ padding: '10px 14px', borderRadius: '8px', background: 'rgba(239,68,68,0.12)', border: '1px solid rgba(239,68,68,0.35)', color: '#ef4444', display: 'flex', alignItems: 'center', gap: '8px', fontSize: '0.86rem' }}>
          <AlertCircle size={16} />
          <span>{errorMsg}</span>
        </div>
      )}

      {loading || !form ? (
        <div className="card" style={{ padding: '40px', textAlign: 'center', color: 'var(--text-muted)' }}>
          {loading ? 'Loading theater profile…' : 'No theater profile found.'}
        </div>
      ) : (
        <form onSubmit={handleSave} className="card" style={{ padding: '24px', display: 'flex', flexDirection: 'column', gap: '18px' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '10px', paddingBottom: '12px', borderBottom: '1px solid var(--border-subtle)' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
              <span style={{ fontWeight: 700, fontSize: '0.9rem' }}>Account Status:</span>
              <span className="badge-pill" style={{ background: form.status === 'Active' ? 'rgba(16,185,129,0.15)' : form.status === 'Pending' ? 'rgba(245,158,11,0.15)' : 'rgba(239,68,68,0.15)', color: form.status === 'Active' ? '#10b981' : form.status === 'Pending' ? '#f59e0b' : '#ef4444' }}>
                {form.status}
              </span>
            </div>
            {isSuperAdmin && (
              <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
                <ShieldAlert size={15} color="var(--teal-primary)" />
                <button type="button" className="btn-outline" onClick={() => handleStatusChange('Active')}>Approve / Active</button>
                <button type="button" className="btn-outline" onClick={() => handleStatusChange('Pending')}>Mark Pending</button>
                <button type="button" className="btn-outline" style={{ color: '#ef4444' }} onClick={() => handleStatusChange('Suspended')}>Suspend</button>
              </div>
            )}
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: '14px' }}>
            <label style={{ display: 'flex', flexDirection: 'column', gap: '6px', fontSize: '0.82rem', fontWeight: 600 }}>
              Theater Name
              <input className="input-field" required value={form.name || ''} onChange={(e) => setForm({ ...form, name: e.target.value })} />
            </label>
            <label style={{ display: 'flex', flexDirection: 'column', gap: '6px', fontSize: '0.82rem', fontWeight: 600 }}>
              Storefront URL Slug
              <input className="input-field" value={form.slug || ''} onChange={(e) => setForm({ ...form, slug: e.target.value })} placeholder="pvr-city-centre-nashik" />
            </label>
            <label style={{ display: 'flex', flexDirection: 'column', gap: '6px', fontSize: '0.82rem', fontWeight: 600 }}>
              City
              <input className="input-field" required value={form.city || ''} onChange={(e) => setForm({ ...form, city: e.target.value })} />
            </label>
            <label style={{ display: 'flex', flexDirection: 'column', gap: '6px', fontSize: '0.82rem', fontWeight: 600 }}>
              Address / Location
              <input className="input-field" required value={form.location || ''} onChange={(e) => setForm({ ...form, location: e.target.value })} />
            </label>
            <label style={{ display: 'flex', flexDirection: 'column', gap: '6px', fontSize: '0.82rem', fontWeight: 600 }}>
              Contact Phone
              <input className="input-field" value={form.contact_phone || ''} onChange={(e) => setForm({ ...form, contact_phone: e.target.value })} />
            </label>
            <label style={{ display: 'flex', flexDirection: 'column', gap: '6px', fontSize: '0.82rem', fontWeight: 600 }}>
              Contact Email
              <input className="input-field" value={form.contact_email || ''} onChange={(e) => setForm({ ...form, contact_email: e.target.value })} />
            </label>
            <label style={{ display: 'flex', flexDirection: 'column', gap: '6px', fontSize: '0.82rem', fontWeight: 600 }}>
              Operating Hours
              <input className="input-field" value={form.operating_hours || ''} onChange={(e) => setForm({ ...form, operating_hours: e.target.value })} placeholder="09:00 AM – 11:30 PM" />
            </label>
            <label style={{ display: 'flex', flexDirection: 'column', gap: '6px', fontSize: '0.82rem', fontWeight: 600 }}>
              Brand Accent Color
              <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
                <input type="color" value={form.brand_color || '#00d4ff'} onChange={(e) => setForm({ ...form, brand_color: e.target.value })} style={{ width: '42px', height: '36px', border: 'none', background: 'none' }} />
                <input className="input-field" value={form.brand_color || ''} onChange={(e) => setForm({ ...form, brand_color: e.target.value })} />
              </div>
            </label>
            <label style={{ display: 'flex', flexDirection: 'column', gap: '6px', fontSize: '0.82rem', fontWeight: 600 }}>
              Logo URL
              <input className="input-field" value={form.logo_url || ''} onChange={(e) => setForm({ ...form, logo_url: e.target.value })} placeholder="https://..." />
            </label>
            <label style={{ display: 'flex', flexDirection: 'column', gap: '6px', fontSize: '0.82rem', fontWeight: 600 }}>
              Banner / Cover URL
              <input className="input-field" value={form.banner_url || ''} onChange={(e) => setForm({ ...form, banner_url: e.target.value })} placeholder="https://..." />
            </label>
            <label style={{ display: 'flex', flexDirection: 'column', gap: '6px', fontSize: '0.82rem', fontWeight: 600, gridColumn: '1 / -1' }}>
              Website URL
              <input className="input-field" value={form.website_url || ''} onChange={(e) => setForm({ ...form, website_url: e.target.value })} />
            </label>
            <label style={{ display: 'flex', flexDirection: 'column', gap: '6px', fontSize: '0.82rem', fontWeight: 600, gridColumn: '1 / -1' }}>
              Description
              <textarea className="input-field" rows={3} value={form.description || ''} onChange={(e) => setForm({ ...form, description: e.target.value })} />
            </label>
          </div>

          <div>
            <div style={{ fontSize: '0.82rem', fontWeight: 600, marginBottom: '8px' }}>Facilities</div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
              {FACILITIES.map((fac) => {
                const active = (form.facilities || []).includes(fac);
                return (
                  <button
                    key={fac}
                    type="button"
                    onClick={() => toggleFacility(fac)}
                    className={active ? 'btn-primary' : 'btn-outline'}
                    style={{ padding: '5px 12px', fontSize: '0.78rem' }}
                  >
                    {fac}
                  </button>
                );
              })}
            </div>
          </div>

          <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
            <button type="submit" disabled={saving} className="btn-primary" style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
              <Save size={15} />
              <span>{saving ? 'Saving…' : 'Save Theater Profile'}</span>
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
