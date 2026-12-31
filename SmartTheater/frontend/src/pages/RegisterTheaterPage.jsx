import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { Building2, CheckCircle2, AlertCircle, ArrowRight } from 'lucide-react';
import { api } from '../services/api';

const FACILITY_OPTIONS = [
  'Dolby Atmos',
  'IMAX',
  'Recliner Lounge',
  'Parking',
  'Food Court',
  'Wheelchair Access',
  'Online QR Entry',
  '3D Projection',
];

export default function RegisterTheaterPage() {
  const [form, setForm] = useState({
    theater_name: '',
    location: '',
    city: 'Nashik',
    contact_phone: '',
    contact_email: '',
    website_url: '',
    operating_hours: '09:00 AM – 11:30 PM',
    description: '',
    brand_color: '#00d4ff',
    facilities: ['Online QR Entry', 'Parking'],
    owner_name: '',
    owner_email: '',
    owner_mobile: '',
    owner_password: '',
  });
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [result, setResult] = useState(null);

  const toggleFacility = (fac) => {
    setForm((prev) => ({
      ...prev,
      facilities: prev.facilities.includes(fac)
        ? prev.facilities.filter((f) => f !== fac)
        : [...prev.facilities, fac],
    }));
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setSubmitting(true);
    setErrorMsg('');
    try {
      const payload = {
        ...form,
        contact_email: form.contact_email || undefined,
        website_url: form.website_url || undefined,
        owner_mobile: form.owner_mobile || undefined,
      };
      const res = await api.registerTheater(payload);
      setResult(res);
    } catch (err) {
      setErrorMsg(err.message || 'Could not register your theater right now.');
    } finally {
      setSubmitting(false);
    }
  };

  if (result) {
    return (
      <div className="container" style={{ maxWidth: '620px', padding: '64px 16px' }}>
        <div className="card" style={{ padding: '36px 32px', textAlign: 'center' }}>
          <CheckCircle2 size={46} color="var(--success-text)" style={{ marginBottom: '14px' }} />
          <h1 style={{ fontSize: '1.6rem', fontWeight: 800, marginBottom: '10px' }}>Theater Registered!</h1>
          <p style={{ color: 'var(--text-muted)', fontSize: '0.94rem', lineHeight: 1.55, marginBottom: '20px' }}>
            {result.message}
          </p>
          <div style={{ background: 'var(--bg-secondary)', borderRadius: 'var(--radius-md)', padding: '14px', textAlign: 'left', fontSize: '0.86rem', marginBottom: '22px' }}>
            <div><strong>Theater:</strong> {result.theater?.name} ({result.theater?.city})</div>
            <div><strong>Storefront Slug:</strong> <code>/theater/{result.theater?.slug}</code></div>
            <div><strong>Owner Login:</strong> {result.owner_email} ({result.owner_role})</div>
            <div><strong>Status:</strong> {result.theater?.status}</div>
          </div>
          <div style={{ display: 'flex', justifyContent: 'center', gap: '12px', flexWrap: 'wrap' }}>
            <a
              href={import.meta.env.VITE_ADMIN_PANEL_URL || 'http://localhost:5174'}
              className="btn-navy"
              target="_blank"
              rel="noreferrer"
            >
              <span>Open Theater Admin Portal</span>
              <ArrowRight size={15} />
            </a>
            <Link to="/" className="btn-outline">Back to Home</Link>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="container" style={{ maxWidth: '820px', padding: '44px 16px 70px' }}>
      <div style={{ marginBottom: '26px' }}>
        <div style={{ display: 'inline-flex', alignItems: 'center', gap: '8px', color: 'var(--teal-primary)', fontWeight: 700, fontSize: '0.82rem', textTransform: 'uppercase', letterSpacing: '0.06em' }}>
          <Building2 size={16} />
          <span>SmartTheater Partner Onboarding</span>
        </div>
        <h1 style={{ fontSize: '2rem', fontWeight: 800, margin: '8px 0 8px' }}>
          Own your cinema&apos;s booking platform
        </h1>
        <p style={{ color: 'var(--text-muted)', fontSize: '0.94rem', margin: 0 }}>
          Register your independent theater to get a branded direct storefront, private admin dashboard, screen &amp; seat management, offline counter box-office, QR ticket scanner, and AI support triage.
        </p>
      </div>

      {errorMsg && (
        <div role="alert" style={{ marginBottom: '18px', padding: '12px 14px', borderRadius: 'var(--radius-md)', background: 'var(--danger-soft)', border: '1px solid var(--danger-border)', color: 'var(--danger-text)', display: 'flex', alignItems: 'center', gap: '8px', fontSize: '0.88rem' }}>
          <AlertCircle size={16} />
          <span>{errorMsg}</span>
        </div>
      )}

      <form onSubmit={handleSubmit} className="card" style={{ padding: '28px', display: 'flex', flexDirection: 'column', gap: '22px' }}>
        <div>
          <h3 style={{ fontSize: '1.08rem', fontWeight: 800, marginBottom: '12px' }}>1. Theater Details</h3>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: '14px' }}>
            <label style={{ display: 'flex', flexDirection: 'column', gap: '6px', fontSize: '0.84rem', fontWeight: 600 }}>
              Theater Name *
              <input className="input-field" required value={form.theater_name} onChange={(e) => setForm({ ...form, theater_name: e.target.value })} placeholder="e.g., Raviraj Multiplex" />
            </label>
            <label style={{ display: 'flex', flexDirection: 'column', gap: '6px', fontSize: '0.84rem', fontWeight: 600 }}>
              City *
              <input className="input-field" required value={form.city} onChange={(e) => setForm({ ...form, city: e.target.value })} placeholder="Nashik" />
            </label>
            <label style={{ display: 'flex', flexDirection: 'column', gap: '6px', fontSize: '0.84rem', fontWeight: 600, gridColumn: '1 / -1' }}>
              Address / Location *
              <input className="input-field" required value={form.location} onChange={(e) => setForm({ ...form, location: e.target.value })} placeholder="College Road, Near Big Bazaar, Nashik" />
            </label>
            <label style={{ display: 'flex', flexDirection: 'column', gap: '6px', fontSize: '0.84rem', fontWeight: 600 }}>
              Contact Phone
              <input className="input-field" value={form.contact_phone} onChange={(e) => setForm({ ...form, contact_phone: e.target.value })} placeholder="+91 253 000 0000" />
            </label>
            <label style={{ display: 'flex', flexDirection: 'column', gap: '6px', fontSize: '0.84rem', fontWeight: 600 }}>
              Operating Hours
              <input className="input-field" value={form.operating_hours} onChange={(e) => setForm({ ...form, operating_hours: e.target.value })} placeholder="09:00 AM – 11:30 PM" />
            </label>
            <label style={{ display: 'flex', flexDirection: 'column', gap: '6px', fontSize: '0.84rem', fontWeight: 600 }}>
              Brand Accent Color
              <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                <input type="color" value={form.brand_color} onChange={(e) => setForm({ ...form, brand_color: e.target.value })} style={{ width: '44px', height: '38px', border: 'none', background: 'none', cursor: 'pointer' }} />
                <input className="input-field" value={form.brand_color} onChange={(e) => setForm({ ...form, brand_color: e.target.value })} />
              </div>
            </label>
            <label style={{ display: 'flex', flexDirection: 'column', gap: '6px', fontSize: '0.84rem', fontWeight: 600 }}>
              Theater Website (optional)
              <input className="input-field" value={form.website_url} onChange={(e) => setForm({ ...form, website_url: e.target.value })} placeholder="https://..." />
            </label>
            <label style={{ display: 'flex', flexDirection: 'column', gap: '6px', fontSize: '0.84rem', fontWeight: 600, gridColumn: '1 / -1' }}>
              About Your Theater
              <textarea className="input-field" rows={3} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} placeholder="Tell moviegoers what makes your cinema special..." />
            </label>
          </div>

          <div style={{ marginTop: '14px' }}>
            <div style={{ fontSize: '0.84rem', fontWeight: 600, marginBottom: '8px' }}>Facilities</div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
              {FACILITY_OPTIONS.map((fac) => {
                const active = form.facilities.includes(fac);
                return (
                  <button
                    key={fac}
                    type="button"
                    onClick={() => toggleFacility(fac)}
                    className={active ? 'btn-navy' : 'btn-outline'}
                    style={{ padding: '5px 12px', fontSize: '0.78rem' }}
                  >
                    {fac}
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        <div style={{ borderTop: '1px solid var(--border-subtle)', paddingTop: '20px' }}>
          <h3 style={{ fontSize: '1.08rem', fontWeight: 800, marginBottom: '12px' }}>2. Owner Admin Account</h3>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: '14px' }}>
            <label style={{ display: 'flex', flexDirection: 'column', gap: '6px', fontSize: '0.84rem', fontWeight: 600 }}>
              Full Name *
              <input className="input-field" required value={form.owner_name} onChange={(e) => setForm({ ...form, owner_name: e.target.value })} placeholder="Full Name" />
            </label>
            <label style={{ display: 'flex', flexDirection: 'column', gap: '6px', fontSize: '0.84rem', fontWeight: 600 }}>
              Owner Email *
              <input className="input-field" type="email" required value={form.owner_email} onChange={(e) => setForm({ ...form, owner_email: e.target.value })} placeholder="owner@yourcinema.in" />
            </label>
            <label style={{ display: 'flex', flexDirection: 'column', gap: '6px', fontSize: '0.84rem', fontWeight: 600 }}>
              Mobile Number
              <input className="input-field" value={form.owner_mobile} onChange={(e) => setForm({ ...form, owner_mobile: e.target.value })} placeholder="+919822000000" />
            </label>
            <label style={{ display: 'flex', flexDirection: 'column', gap: '6px', fontSize: '0.84rem', fontWeight: 600 }}>
              Admin Password *
              <input className="input-field" type="password" minLength={8} required value={form.owner_password} onChange={(e) => setForm({ ...form, owner_password: e.target.value })} placeholder="Min 8 characters" />
            </label>
          </div>
        </div>

        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '12px' }}>
          <Link to="/" className="btn-outline">Cancel</Link>
          <button type="submit" disabled={submitting} className="btn-navy" style={{ padding: '10px 22px' }}>
            {submitting ? 'Submitting…' : 'Register My Theater'}
          </button>
        </div>
      </form>
    </div>
  );
}
