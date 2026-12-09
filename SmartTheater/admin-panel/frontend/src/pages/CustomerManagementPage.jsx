import React, { useCallback, useEffect, useState } from 'react';
import { Search, RefreshCw, Eye, AlertCircle, CheckCircle2, X } from 'lucide-react';
import { adminApi } from '../services/api';
import { formatINR, formatISTDateTime } from '../utils/formatters';
import Pagination from '../components/Pagination';

export default function CustomerManagementPage() {
  const [searchInput, setSearchInput] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [activeFilter, setActiveFilter] = useState('');
  const [page, setPage] = useState(1);

  const [customers, setCustomers] = useState([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState('');
  const [statusMsg, setStatusMsg] = useState('');

  const [selectedDetail, setSelectedDetail] = useState(null);
  const [loadingDetail, setLoadingDetail] = useState(false);

  const loadCustomers = useCallback(async () => {
    setLoading(true);
    setErrorMsg('');
    try {
      const res = await adminApi.getCustomers({
        search: searchQuery || undefined,
        is_active: activeFilter === '' ? undefined : activeFilter === 'true',
        page,
        page_size: 20,
      });
      setCustomers(Array.isArray(res.items) ? res.items : []);
      setTotal(res.total || 0);
    } catch (err) {
      setErrorMsg(err.message || 'Unable to load customer accounts.');
    } finally {
      setLoading(false);
    }
  }, [searchQuery, activeFilter, page]);

  useEffect(() => {
    loadCustomers();
  }, [loadCustomers]);

  const openDetail = async (custId) => {
    setLoadingDetail(true);
    setErrorMsg('');
    try {
      const d = await adminApi.getCustomerDetail(custId);
      setSelectedDetail(d);
    } catch (err) {
      setErrorMsg(err.message || 'Unable to load customer history.');
    } finally {
      setLoadingDetail(false);
    }
  };

  const toggleActive = async (cust) => {
    setErrorMsg('');
    setStatusMsg('');
    try {
      const updated = await adminApi.updateCustomer(cust.id, { is_active: !cust.is_active });
      setStatusMsg(`${updated.full_name} is now ${updated.is_active ? 'Active' : 'Disabled'}.`);
      if (selectedDetail?.id === cust.id) {
        setSelectedDetail((prev) => ({ ...prev, is_active: updated.is_active }));
      }
      await loadCustomers();
    } catch (err) {
      setErrorMsg(err.message || 'Unable to update customer status.');
    }
  };

  return (
    <div>
      <div style={{ marginBottom: '20px' }}>
        <h1 style={{ fontSize: '1.85rem', fontWeight: 800, marginBottom: '4px' }}>Customer Management</h1>
        <p style={{ color: 'var(--text-muted)', fontSize: '0.88rem', margin: 0 }}>
          View registered customers, lifetime booking spend, support ticket counts, and manage account status.
        </p>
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
            placeholder="Search customer name, email, mobile..."
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            style={{ border: 'none', background: 'transparent', outline: 'none', width: '100%', fontSize: '0.85rem' }}
          />
        </form>

        <select value={activeFilter} onChange={(e) => { setActiveFilter(e.target.value); setPage(1); }} className="input-field" style={{ width: 'auto' }}>
          <option value="">All Statuses</option>
          <option value="true">Active Only</option>
          <option value="false">Disabled Only</option>
        </select>

        <button type="button" onClick={loadCustomers} className="btn-outline">
          <RefreshCw size={14} />
          <span>Refresh</span>
        </button>
      </div>

      <div className="card" style={{ padding: '16px' }}>
        {loading ? (
          <div style={{ padding: '36px', textAlign: 'center', color: 'var(--text-muted)' }}>Loading customers…</div>
        ) : customers.length === 0 ? (
          <div style={{ padding: '36px', textAlign: 'center', color: 'var(--text-muted)' }}>No customers found.</div>
        ) : (
          <div className="admin-table-wrap">
            <table className="admin-table">
              <thead>
                <tr>
                  <th>Customer</th>
                  <th>Mobile</th>
                  <th>Bookings</th>
                  <th>Lifetime Spend</th>
                  <th>Tickets</th>
                  <th>Status</th>
                  <th style={{ textAlign: 'right' }}>Actions</th>
                </tr>
              </thead>
              <tbody>
                {customers.map((c) => (
                  <tr key={c.id}>
                    <td>
                      <div style={{ fontWeight: 700 }}>{c.full_name}</div>
                      <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>{c.email}</div>
                    </td>
                    <td>{c.mobile || '—'}</td>
                    <td>{c.bookings_count}</td>
                    <td style={{ fontWeight: 700 }}>{formatINR(c.total_spent)}</td>
                    <td>{c.tickets_count}</td>
                    <td>
                      <span className={`badge-pill ${c.is_active ? 'badge-success' : 'badge-danger'}`}>
                        {c.is_active ? 'Active' : 'Disabled'}
                      </span>
                    </td>
                    <td style={{ textAlign: 'right' }}>
                      <div style={{ display: 'inline-flex', gap: '6px' }}>
                        <button type="button" onClick={() => openDetail(c.id)} className="btn-outline" style={{ padding: '5px 10px', fontSize: '0.78rem' }}>
                          <Eye size={13} />
                          <span>Inspect</span>
                        </button>
                        <button type="button" onClick={() => toggleActive(c)} className="btn-outline" style={{ padding: '5px 10px', fontSize: '0.78rem' }}>
                          <span>{c.is_active ? 'Disable' : 'Enable'}</span>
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

      {/* Customer Detail Drawer */}
      {(selectedDetail || loadingDetail) && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Customer 360 detail"
          onClick={() => setSelectedDetail(null)}
          style={{ position: 'fixed', inset: 0, background: 'rgba(15, 23, 42, 0.55)', display: 'flex', justifyContent: 'flex-end', zIndex: 450 }}
        >
          <div onClick={(e) => e.stopPropagation()} style={{ width: '100%', maxWidth: '500px', height: '100%', overflowY: 'auto', background: 'var(--bg-card)', padding: '24px' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '16px' }}>
              <h2 style={{ fontSize: '1.2rem', fontWeight: 800 }}>Customer Profile & History</h2>
              <button type="button" aria-label="Close customer drawer" onClick={() => setSelectedDetail(null)}>
                <X size={20} />
              </button>
            </div>
            {loadingDetail ? (
              <div style={{ color: 'var(--text-muted)' }}>Loading customer details…</div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
                <div className="card" style={{ padding: '14px', background: 'var(--bg-secondary)' }}>
                  <div style={{ fontWeight: 800, fontSize: '1.05rem' }}>{selectedDetail.full_name}</div>
                  <div style={{ fontSize: '0.82rem', color: 'var(--text-muted)' }}>{selectedDetail.email} · {selectedDetail.mobile || 'No mobile'}</div>
                  <div style={{ fontSize: '0.82rem', marginTop: '8px' }}>
                    <strong>{selectedDetail.bookings_count}</strong> bookings · <strong>{formatINR(selectedDetail.total_spent)}</strong> spent · <strong>{selectedDetail.tickets_count}</strong> tickets
                  </div>
                </div>

                <div>
                  <h3 style={{ fontSize: '0.92rem', fontWeight: 800, marginBottom: '8px' }}>Recent Bookings</h3>
                  {!selectedDetail.recent_bookings?.length ? (
                    <div style={{ fontSize: '0.82rem', color: 'var(--text-muted)' }}>No bookings yet.</div>
                  ) : (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                      {selectedDetail.recent_bookings.map((b) => (
                        <div key={b.id} style={{ padding: '10px', borderRadius: '8px', border: '1px solid var(--border-subtle)', fontSize: '0.8rem', display: 'flex', justifyContent: 'space-between' }}>
                          <div>
                            <strong>{b.reference}</strong> · {b.status}
                            <div style={{ fontSize: '0.72rem', color: 'var(--text-dim)' }}>{formatISTDateTime(b.created_at)}</div>
                          </div>
                          <strong>{formatINR(b.total_amount)}</strong>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <div>
                  <h3 style={{ fontSize: '0.92rem', fontWeight: 800, marginBottom: '8px' }}>Recent Support Tickets</h3>
                  {!selectedDetail.recent_tickets?.length ? (
                    <div style={{ fontSize: '0.82rem', color: 'var(--text-muted)' }}>No support tickets.</div>
                  ) : (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                      {selectedDetail.recent_tickets.map((t) => (
                        <div key={t.id} style={{ padding: '10px', borderRadius: '8px', border: '1px solid var(--border-subtle)', fontSize: '0.8rem' }}>
                          <div><strong>{t.reference}</strong> · {t.status} · {t.priority}</div>
                          <div>{t.subject}</div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

