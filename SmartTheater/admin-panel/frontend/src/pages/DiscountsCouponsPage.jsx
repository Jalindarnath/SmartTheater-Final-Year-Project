import React, { useCallback, useEffect, useState } from 'react';
import { Plus, RefreshCw, Edit3, Power, AlertCircle, CheckCircle2 } from 'lucide-react';
import { adminApi } from '../services/api';
import { formatINR, formatISTDateTime } from '../utils/formatters';
import Modal from '../components/Modal';
import Pagination from '../components/Pagination';

const EMPTY_DISCOUNT = {
  code: '',
  description: '',
  mode: 'percent',
  discount_percent: 15,
  discount_amount: 100,
  max_discount: 150,
  min_booking_amount: 200,
  usage_limit: 500,
  valid_until: '',
  is_active: true,
};

export default function DiscountsCouponsPage() {
  const [codes, setCodes] = useState([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState('');
  const [statusMsg, setStatusMsg] = useState('');

  const [modalOpen, setModalOpen] = useState(false);
  const [editingCode, setEditingCode] = useState(null);
  const [form, setForm] = useState(EMPTY_DISCOUNT);
  const [saving, setSaving] = useState(false);

  const loadDiscounts = useCallback(async () => {
    setLoading(true);
    setErrorMsg('');
    try {
      const res = await adminApi.getDiscounts({ page, page_size: 20 });
      setCodes(Array.isArray(res.items) ? res.items : []);
      setTotal(res.total || 0);
    } catch (err) {
      setErrorMsg(err.message || 'Unable to load discount codes.');
    } finally {
      setLoading(false);
    }
  }, [page]);

  useEffect(() => {
    loadDiscounts();
  }, [loadDiscounts]);

  const openCreate = () => {
    setEditingCode(null);
    setForm(EMPTY_DISCOUNT);
    setModalOpen(true);
  };

  const openEdit = (dc) => {
    setEditingCode(dc);
    setForm({
      code: dc.code,
      description: dc.description || '',
      mode: dc.discount_percent != null ? 'percent' : 'flat',
      discount_percent: dc.discount_percent ?? 15,
      discount_amount: dc.discount_amount ?? 100,
      max_discount: dc.max_discount ?? '',
      min_booking_amount: dc.min_booking_amount ?? 0,
      usage_limit: dc.usage_limit ?? '',
      valid_until: dc.valid_until
        ? (() => {
            const dt = new Date(dc.valid_until);
            return Number.isNaN(dt.getTime())
              ? ''
              : new Date(dt.getTime() - dt.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
          })()
        : '',
      is_active: Boolean(dc.is_active),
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
        description: form.description.trim() || null,
        discount_percent: form.mode === 'percent' ? Number(form.discount_percent) : null,
        discount_amount: form.mode === 'flat' ? Number(form.discount_amount) : null,
        max_discount: form.mode === 'percent' && form.max_discount !== '' ? Number(form.max_discount) : null,
        min_booking_amount: Number(form.min_booking_amount || 0),
        usage_limit: form.usage_limit !== '' ? Number(form.usage_limit) : null,
        valid_until: form.valid_until ? new Date(form.valid_until).toISOString() : null,
        is_active: form.is_active,
      };
      if (editingCode) {
        const upd = await adminApi.updateDiscount(editingCode.id, payload);
        setStatusMsg(`Updated coupon ${upd.code}.`);
      } else {
        const created = await adminApi.createDiscount({ ...payload, code: form.code.trim().toUpperCase() });
        setStatusMsg(`Created promo code ${created.code}.`);
      }
      setModalOpen(false);
      await loadDiscounts();
    } catch (err) {
      setErrorMsg(err.message || 'Unable to save discount code.');
    } finally {
      setSaving(false);
    }
  };

  const toggleActive = async (dc) => {
    setErrorMsg('');
    setStatusMsg('');
    try {
      if (dc.is_active) {
        await adminApi.deleteDiscount(dc.id);
        setStatusMsg(`Deactivated code ${dc.code}.`);
      } else {
        await adminApi.updateDiscount(dc.id, { is_active: true });
        setStatusMsg(`Reactivated code ${dc.code}.`);
      }
      await loadDiscounts();
    } catch (err) {
      setErrorMsg(err.message || 'Unable to toggle code status.');
    }
  };

  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: '16px', marginBottom: '20px' }}>
        <div>
          <h1 style={{ fontSize: '1.85rem', fontWeight: 800, marginBottom: '4px' }}>Discounts & Coupons</h1>
          <p style={{ color: 'var(--text-muted)', fontSize: '0.88rem', margin: 0 }}>
            Configure promotional codes, percentage/flat discounts, minimum spend, caps, expiry, and usage caps.
          </p>
        </div>
        <div style={{ display: 'flex', gap: '8px' }}>
          <button type="button" onClick={loadDiscounts} className="btn-outline">
            <RefreshCw size={14} />
          </button>
          <button type="button" onClick={openCreate} className="btn-teal">
            <Plus size={16} />
            <span>Create Coupon</span>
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

      <div className="card" style={{ padding: '16px' }}>
        {loading ? (
          <div style={{ padding: '36px', textAlign: 'center', color: 'var(--text-muted)' }}>Loading discount codes…</div>
        ) : codes.length === 0 ? (
          <div style={{ padding: '36px', textAlign: 'center', color: 'var(--text-muted)' }}>No coupons configured yet.</div>
        ) : (
          <div className="admin-table-wrap">
            <table className="admin-table">
              <thead>
                <tr>
                  <th>Code</th>
                  <th>Benefit</th>
                  <th>Min Spend</th>
                  <th>Redemptions</th>
                  <th>Valid Until</th>
                  <th>Status</th>
                  <th style={{ textAlign: 'right' }}>Actions</th>
                </tr>
              </thead>
              <tbody>
                {codes.map((dc) => (
                  <tr key={dc.id}>
                    <td>
                      <div style={{ fontWeight: 800, color: 'var(--teal-primary)' }}>{dc.code}</div>
                      <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>{dc.description || '—'}</div>
                    </td>
                    <td>
                      {dc.discount_percent != null
                        ? `${dc.discount_percent}% off${dc.max_discount ? ` (up to ${formatINR(dc.max_discount)})` : ''}`
                        : `${formatINR(dc.discount_amount)} flat`}
                    </td>
                    <td>{formatINR(dc.min_booking_amount)}</td>
                    <td>
                      {dc.times_used} / {dc.usage_limit ?? '∞'}
                    </td>
                    <td style={{ fontSize: '0.78rem', color: 'var(--text-muted)' }}>
                      {dc.valid_until ? formatISTDateTime(dc.valid_until) : 'No expiry'}
                    </td>
                    <td>
                      <span className={`badge-pill ${dc.is_active ? 'badge-success' : 'badge-danger'}`}>
                        {dc.is_active ? 'Active' : 'Inactive'}
                      </span>
                    </td>
                    <td style={{ textAlign: 'right' }}>
                      <div style={{ display: 'inline-flex', gap: '6px' }}>
                        <button type="button" onClick={() => openEdit(dc)} className="btn-outline" style={{ padding: '5px 10px', fontSize: '0.78rem' }}>
                          <Edit3 size={13} />
                          <span>Edit</span>
                        </button>
                        <button type="button" onClick={() => toggleActive(dc)} className="btn-outline" style={{ padding: '5px 10px', fontSize: '0.78rem' }}>
                          <Power size={13} />
                          <span>{dc.is_active ? 'Disable' : 'Enable'}</span>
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

      <Modal open={modalOpen} title={editingCode ? `Edit ${editingCode.code}` : 'Create Discount Code'} onClose={() => setModalOpen(false)}>
        <form onSubmit={handleSave} style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
          {!editingCode && (
            <div>
              <label htmlFor="dc-code" style={{ display: 'block', fontSize: '0.8rem', fontWeight: 600, marginBottom: '4px' }}>Promo Code *</label>
              <input id="dc-code" required value={form.code} onChange={(e) => setForm((f) => ({ ...f, code: e.target.value.toUpperCase() }))} placeholder="FESTIVE25" className="input-field" />
            </div>
          )}
          <div>
            <label htmlFor="dc-desc" style={{ display: 'block', fontSize: '0.8rem', fontWeight: 600, marginBottom: '4px' }}>Description</label>
            <input id="dc-desc" value={form.description} onChange={(e) => setForm((f) => ({ ...f, description: e.target.value }))} className="input-field" />
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
            <div>
              <label htmlFor="dc-mode" style={{ display: 'block', fontSize: '0.8rem', fontWeight: 600, marginBottom: '4px' }}>Discount Type</label>
              <select id="dc-mode" value={form.mode} onChange={(e) => setForm((f) => ({ ...f, mode: e.target.value }))} className="input-field">
                <option value="percent">Percentage (%)</option>
                <option value="flat">Flat Amount (₹)</option>
              </select>
            </div>
            {form.mode === 'percent' ? (
              <div>
                <label htmlFor="dc-pct" style={{ display: 'block', fontSize: '0.8rem', fontWeight: 600, marginBottom: '4px' }}>Percent (1–100) *</label>
                <input id="dc-pct" type="number" min={1} max={100} required value={form.discount_percent} onChange={(e) => setForm((f) => ({ ...f, discount_percent: e.target.value }))} className="input-field" />
              </div>
            ) : (
              <div>
                <label htmlFor="dc-amt" style={{ display: 'block', fontSize: '0.8rem', fontWeight: 600, marginBottom: '4px' }}>Flat Discount (₹) *</label>
                <input id="dc-amt" type="number" min={1} required value={form.discount_amount} onChange={(e) => setForm((f) => ({ ...f, discount_amount: e.target.value }))} className="input-field" />
              </div>
            )}
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: form.mode === 'percent' ? 'repeat(3, 1fr)' : 'repeat(2, 1fr)', gap: '10px' }}>
            {form.mode === 'percent' && (
              <div>
                <label htmlFor="dc-max" style={{ display: 'block', fontSize: '0.78rem', fontWeight: 600, marginBottom: '4px' }}>Max Discount (₹)</label>
                <input id="dc-max" type="number" min={1} value={form.max_discount} onChange={(e) => setForm((f) => ({ ...f, max_discount: e.target.value }))} className="input-field" />
              </div>
            )}
            <div>
              <label htmlFor="dc-min" style={{ display: 'block', fontSize: '0.78rem', fontWeight: 600, marginBottom: '4px' }}>Min Spend (₹)</label>
              <input id="dc-min" type="number" min={0} value={form.min_booking_amount} onChange={(e) => setForm((f) => ({ ...f, min_booking_amount: e.target.value }))} className="input-field" />
            </div>
            <div>
              <label htmlFor="dc-limit" style={{ display: 'block', fontSize: '0.78rem', fontWeight: 600, marginBottom: '4px' }}>Usage Limit</label>
              <input id="dc-limit" type="number" min={1} value={form.usage_limit} onChange={(e) => setForm((f) => ({ ...f, usage_limit: e.target.value }))} className="input-field" />
            </div>
          </div>
          <div>
            <label htmlFor="dc-exp" style={{ display: 'block', fontSize: '0.8rem', fontWeight: 600, marginBottom: '4px' }}>Valid Until (optional)</label>
            <input id="dc-exp" type="datetime-local" value={form.valid_until} onChange={(e) => setForm((f) => ({ ...f, valid_until: e.target.value }))} className="input-field" />
          </div>
          <label style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '0.85rem', fontWeight: 600 }}>
            <input type="checkbox" checked={form.is_active} onChange={(e) => setForm((f) => ({ ...f, is_active: e.target.checked }))} />
            <span>Active</span>
          </label>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px', marginTop: '6px' }}>
            <button type="button" onClick={() => setModalOpen(false)} className="btn-outline">Cancel</button>
            <button type="submit" disabled={saving} className="btn-teal">{saving ? 'Saving…' : 'Save Coupon'}</button>
          </div>
        </form>
      </Modal>
    </div>
  );
}

