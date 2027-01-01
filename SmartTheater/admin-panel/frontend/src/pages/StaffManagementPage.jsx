import React, { useCallback, useEffect, useState } from 'react';
import { Plus, Search, RefreshCw, AlertCircle, CheckCircle2, Edit3 } from 'lucide-react';
import { adminApi } from '../services/api';
import { ROLES, formatISTDateTime } from '../utils/formatters';
import Modal from '../components/Modal';
import Pagination from '../components/Pagination';
import { useAuth } from '../contexts/AuthContext';

export default function StaffManagementPage() {
  const { isSuperAdmin } = useAuth();
  const [roleFilter, setRoleFilter] = useState('');
  const [activeFilter, setActiveFilter] = useState('');
  const [searchInput, setSearchInput] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [page, setPage] = useState(1);

  const [staff, setStaff] = useState([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState('');
  const [statusMsg, setStatusMsg] = useState('');

  // Create Modal
  const [createOpen, setCreateOpen] = useState(false);
  const defaultNewRole = isSuperAdmin ? ROLES.SUPPORT_STAFF : 'Booking Staff';
  const [createForm, setCreateForm] = useState({
    full_name: '',
    email: '',
    mobile: '',
    password: '',
    role: defaultNewRole,
  });

  // Edit Modal
  const [editUser, setEditUser] = useState(null);
  const [editForm, setEditForm] = useState({ full_name: '', mobile: '', role: defaultNewRole, is_active: true, password: '' });
  const [saving, setSaving] = useState(false);

  const loadStaff = useCallback(async () => {
    setLoading(true);
    setErrorMsg('');
    try {
      const res = await adminApi.getStaff({
        role: roleFilter || undefined,
        is_active: activeFilter === '' ? undefined : activeFilter === 'true',
        search: searchQuery || undefined,
        page,
        page_size: 20,
      });
      setStaff(Array.isArray(res.items) ? res.items : []);
      setTotal(res.total || 0);
    } catch (err) {
      setErrorMsg(err.message || 'Unable to load staff accounts.');
    } finally {
      setLoading(false);
    }
  }, [roleFilter, activeFilter, searchQuery, page]);

  useEffect(() => {
    loadStaff();
  }, [loadStaff]);

  const handleCreate = async (e) => {
    e.preventDefault();
    setSaving(true);
    setErrorMsg('');
    setStatusMsg('');
    try {
      const created = await adminApi.createStaff({
        full_name: createForm.full_name.trim(),
        email: createForm.email.trim(),
        mobile: createForm.mobile.trim() || undefined,
        password: createForm.password,
        role: createForm.role,
      });
      setStatusMsg(`Created ${created.role} account for ${created.full_name} (${created.email}).`);
      setCreateOpen(false);
      setCreateForm({ full_name: '', email: '', mobile: '', password: '', role: ROLES.SUPPORT_STAFF });
      await loadStaff();
    } catch (err) {
      setErrorMsg(err.message || 'Failed to create staff account.');
    } finally {
      setSaving(false);
    }
  };

  const openEdit = (u) => {
    setEditUser(u);
    setEditForm({
      full_name: u.full_name || '',
      mobile: u.mobile || '',
      role: u.role,
      is_active: Boolean(u.is_active),
      password: '',
    });
  };

  const handleUpdate = async (e) => {
    e.preventDefault();
    if (!editUser) return;
    setSaving(true);
    setErrorMsg('');
    setStatusMsg('');
    try {
      const payload = {
        full_name: editForm.full_name.trim(),
        mobile: editForm.mobile.trim() || undefined,
        role: editForm.role,
        is_active: editForm.is_active,
      };
      if (editForm.password.trim()) {
        payload.password = editForm.password;
      }
      const updated = await adminApi.updateStaff(editUser.id, payload);
      setStatusMsg(`Updated ${updated.full_name} (${updated.role}).`);
      setEditUser(null);
      await loadStaff();
    } catch (err) {
      setErrorMsg(err.message || 'Failed to update user.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: '16px', marginBottom: '20px' }}>
        <div>
          <h1 style={{ fontSize: '1.85rem', fontWeight: 800, marginBottom: '4px' }}>Staff Management</h1>
          <p style={{ color: 'var(--text-muted)', fontSize: '0.88rem', margin: 0 }}>
            Create and manage Support Staff and Administrator accounts, roles, passwords, and active access.
          </p>
        </div>
        <button type="button" onClick={() => setCreateOpen(true)} className="btn-teal">
          <Plus size={16} />
          <span>Create Support Staff / Admin</span>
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
          style={{ display: 'flex', alignItems: 'center', gap: '8px', flex: '1 1 220px', background: 'var(--bg-secondary)', borderRadius: 'var(--radius-md)', padding: '7px 12px' }}
        >
          <Search size={15} color="var(--text-muted)" />
          <input
            type="text"
            placeholder="Search name, email, mobile..."
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            style={{ border: 'none', background: 'transparent', outline: 'none', width: '100%', fontSize: '0.85rem' }}
          />
        </form>

        <select
          aria-label="Filter role"
          value={roleFilter}
          onChange={(e) => {
            setRoleFilter(e.target.value);
            setPage(1);
          }}
          className="input-field"
          style={{ width: 'auto' }}
        >
          <option value="">All Roles</option>
          <option value="Theater Admin">Theater Admin</option>
          <option value="Theater Manager">Theater Manager</option>
          <option value="Booking Staff">Booking Staff</option>
          <option value="Ticket Validator">Ticket Validator</option>
          {isSuperAdmin && <option value={ROLES.SUPPORT_STAFF}>Support Staff</option>}
          {isSuperAdmin && <option value={ROLES.ADMINISTRATOR}>Administrator</option>}
          {isSuperAdmin && <option value="Super Admin">Super Admin</option>}
          {isSuperAdmin && <option value={ROLES.CUSTOMER}>Customer</option>}
        </select>

        <select
          aria-label="Filter active"
          value={activeFilter}
          onChange={(e) => {
            setActiveFilter(e.target.value);
            setPage(1);
          }}
          className="input-field"
          style={{ width: 'auto' }}
        >
          <option value="">All Statuses</option>
          <option value="true">Active Only</option>
          <option value="false">Inactive Only</option>
        </select>

        <button type="button" onClick={loadStaff} className="btn-outline">
          <RefreshCw size={14} />
          <span>Refresh</span>
        </button>
      </div>

      <div className="card" style={{ padding: '16px' }}>
        {loading ? (
          <div style={{ padding: '36px', textAlign: 'center', color: 'var(--text-muted)' }}>Loading staff directory…</div>
        ) : staff.length === 0 ? (
          <div style={{ padding: '36px', textAlign: 'center', color: 'var(--text-muted)' }}>No accounts match your filter.</div>
        ) : (
          <div className="admin-table-wrap">
            <table className="admin-table">
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Email</th>
                  <th>Mobile</th>
                  <th>Role</th>
                  <th>Status</th>
                  <th>Created</th>
                  <th style={{ textAlign: 'right' }}>Actions</th>
                </tr>
              </thead>
              <tbody>
                {staff.map((u) => (
                  <tr key={u.id}>
                    <td style={{ fontWeight: 700 }}>{u.full_name}</td>
                    <td>{u.email}</td>
                    <td>{u.mobile || '—'}</td>
                    <td>
                      <span className={`badge-pill ${u.role === ROLES.ADMINISTRATOR ? 'badge-teal' : u.role === ROLES.SUPPORT_STAFF ? 'badge-info' : 'badge-neutral'}`}>
                        {u.role}
                      </span>
                    </td>
                    <td>
                      <span className={`badge-pill ${u.is_active ? 'badge-success' : 'badge-danger'}`}>
                        {u.is_active ? 'Active' : 'Disabled'}
                      </span>
                    </td>
                    <td style={{ fontSize: '0.78rem', color: 'var(--text-muted)' }}>{formatISTDateTime(u.created_at)}</td>
                    <td style={{ textAlign: 'right' }}>
                      <button type="button" onClick={() => openEdit(u)} className="btn-outline" style={{ padding: '5px 10px', fontSize: '0.78rem' }}>
                        <Edit3 size={13} />
                        <span>Manage</span>
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <Pagination page={page} total={total} onPageChange={setPage} />
      </div>

      <Modal open={createOpen} title="Create Support Staff / Admin Account" onClose={() => setCreateOpen(false)}>
        <form onSubmit={handleCreate} style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
          <div>
            <label htmlFor="create-staff-name" style={{ display: 'block', fontSize: '0.8rem', fontWeight: 600, marginBottom: '4px' }}>Full Name *</label>
            <input id="create-staff-name" required value={createForm.full_name} onChange={(e) => setCreateForm((f) => ({ ...f, full_name: e.target.value }))} className="input-field" />
          </div>
          <div>
            <label htmlFor="create-staff-email" style={{ display: 'block', fontSize: '0.8rem', fontWeight: 600, marginBottom: '4px' }}>Email *</label>
            <input id="create-staff-email" type="email" required value={createForm.email} onChange={(e) => setCreateForm((f) => ({ ...f, email: e.target.value }))} className="input-field" />
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
            <div>
              <label htmlFor="create-staff-mobile" style={{ display: 'block', fontSize: '0.8rem', fontWeight: 600, marginBottom: '4px' }}>Mobile</label>
              <input id="create-staff-mobile" placeholder="+919876543210" value={createForm.mobile} onChange={(e) => setCreateForm((f) => ({ ...f, mobile: e.target.value }))} className="input-field" />
            </div>
            <div>
              <label htmlFor="create-staff-role" style={{ display: 'block', fontSize: '0.8rem', fontWeight: 600, marginBottom: '4px' }}>Role *</label>
              <select id="create-staff-role" value={createForm.role} onChange={(e) => setCreateForm((f) => ({ ...f, role: e.target.value }))} className="input-field">
                <option value="Booking Staff">Booking Staff</option>
                <option value="Ticket Validator">Ticket Validator</option>
                <option value="Theater Manager">Theater Manager</option>
                <option value="Theater Admin">Theater Admin</option>
                {isSuperAdmin && <option value={ROLES.SUPPORT_STAFF}>Support Staff</option>}
                {isSuperAdmin && <option value={ROLES.ADMINISTRATOR}>Administrator</option>}
              </select>
            </div>
          </div>
          <div>
            <label htmlFor="create-staff-pw" style={{ display: 'block', fontSize: '0.8rem', fontWeight: 600, marginBottom: '4px' }}>Temporary Password (min 8 chars) *</label>
            <input id="create-staff-pw" type="password" minLength={8} required value={createForm.password} onChange={(e) => setCreateForm((f) => ({ ...f, password: e.target.value }))} className="input-field" />
          </div>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px', marginTop: '6px' }}>
            <button type="button" onClick={() => setCreateOpen(false)} className="btn-outline">Cancel</button>
            <button type="submit" disabled={saving} className="btn-teal">{saving ? 'Creating…' : 'Create Account'}</button>
          </div>
        </form>
      </Modal>

      <Modal open={Boolean(editUser)} title={`Manage ${editUser?.full_name || 'Staff'}`} onClose={() => setEditUser(null)}>
        <form onSubmit={handleUpdate} style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
          <div>
            <label htmlFor="edit-staff-name" style={{ display: 'block', fontSize: '0.8rem', fontWeight: 600, marginBottom: '4px' }}>Full Name *</label>
            <input id="edit-staff-name" required value={editForm.full_name} onChange={(e) => setEditForm((f) => ({ ...f, full_name: e.target.value }))} className="input-field" />
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
            <div>
              <label htmlFor="edit-staff-mobile" style={{ display: 'block', fontSize: '0.8rem', fontWeight: 600, marginBottom: '4px' }}>Mobile</label>
              <input id="edit-staff-mobile" value={editForm.mobile} onChange={(e) => setEditForm((f) => ({ ...f, mobile: e.target.value }))} className="input-field" />
            </div>
            <div>
              <label htmlFor="edit-staff-role" style={{ display: 'block', fontSize: '0.8rem', fontWeight: 600, marginBottom: '4px' }}>Role</label>
              <select id="edit-staff-role" value={editForm.role} onChange={(e) => setEditForm((f) => ({ ...f, role: e.target.value }))} className="input-field">
                <option value="Booking Staff">Booking Staff</option>
                <option value="Ticket Validator">Ticket Validator</option>
                <option value="Theater Manager">Theater Manager</option>
                <option value="Theater Admin">Theater Admin</option>
                {isSuperAdmin && <option value={ROLES.SUPPORT_STAFF}>Support Staff</option>}
                {isSuperAdmin && <option value={ROLES.ADMINISTRATOR}>Administrator</option>}
                {isSuperAdmin && <option value={ROLES.CUSTOMER}>Customer</option>}
              </select>
            </div>
          </div>
          <div>
            <label htmlFor="edit-staff-pw" style={{ display: 'block', fontSize: '0.8rem', fontWeight: 600, marginBottom: '4px' }}>Reset Password (leave blank to keep)</label>
            <input id="edit-staff-pw" type="password" minLength={8} value={editForm.password} onChange={(e) => setEditForm((f) => ({ ...f, password: e.target.value }))} className="input-field" />
          </div>
          <label style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '0.86rem', fontWeight: 600 }}>
            <input type="checkbox" checked={editForm.is_active} onChange={(e) => setEditForm((f) => ({ ...f, is_active: e.target.checked }))} />
            <span>Account Active</span>
          </label>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px', marginTop: '6px' }}>
            <button type="button" onClick={() => setEditUser(null)} className="btn-outline">Cancel</button>
            <button type="submit" disabled={saving} className="btn-teal">{saving ? 'Saving…' : 'Save Changes'}</button>
          </div>
        </form>
      </Modal>
    </div>
  );
}

