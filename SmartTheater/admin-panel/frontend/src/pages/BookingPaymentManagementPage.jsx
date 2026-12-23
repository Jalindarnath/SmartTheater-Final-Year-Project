import React, { useCallback, useEffect, useState } from 'react';
import { Search, RefreshCw, AlertCircle, CheckCircle2, XCircle } from 'lucide-react';
import { adminApi } from '../services/api';
import { BOOKING_STATUSES, PAYMENT_STATUSES, formatINR, formatISTDateTime } from '../utils/formatters';
import Pagination from '../components/Pagination';

export default function BookingPaymentManagementPage() {
  const [subTab, setSubTab] = useState('bookings');
  const [searchInput, setSearchInput] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [bookingStatus, setBookingStatus] = useState('');
  const [paymentStatus, setPaymentStatus] = useState('');
  const [page, setPage] = useState(1);

  const [rows, setRows] = useState([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState('');
  const [statusMsg, setStatusMsg] = useState('');

  const loadData = useCallback(async () => {
    setLoading(true);
    setErrorMsg('');
    try {
      if (subTab === 'bookings') {
        const res = await adminApi.getBookings({
          search: searchQuery || undefined,
          status: bookingStatus || undefined,
          payment_status: paymentStatus || undefined,
          page,
          page_size: 20,
        });
        setRows(Array.isArray(res.items) ? res.items : []);
        setTotal(res.total || 0);
      } else {
        const res = await adminApi.getPayments({
          search: searchQuery || undefined,
          status: paymentStatus || undefined,
          page,
          page_size: 20,
        });
        setRows(Array.isArray(res.items) ? res.items : []);
        setTotal(res.total || 0);
      }
    } catch (err) {
      setErrorMsg(err.message || 'Unable to load booking & payment records.');
    } finally {
      setLoading(false);
    }
  }, [subTab, searchQuery, bookingStatus, paymentStatus, page]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const handleAdminCancel = async (booking) => {
    setErrorMsg('');
    setStatusMsg('');
    try {
      const updated = await adminApi.adminCancelBooking(booking.id);
      setStatusMsg(`Booking ${updated.reference} cancelled and seats released.`);
      await loadData();
    } catch (err) {
      setErrorMsg(err.message || 'Unable to cancel booking.');
    }
  };

  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: '16px', marginBottom: '20px' }}>
        <div>
          <h1 style={{ fontSize: '1.85rem', fontWeight: 800, marginBottom: '4px' }}>Booking & Payment Management</h1>
          <p style={{ color: 'var(--text-muted)', fontSize: '0.88rem', margin: 0 }}>
            Inspect bookings, Razorpay order & payment IDs, signature verification, failure reasons, and issue Admin cancellations.
          </p>
        </div>

        <div style={{ display: 'flex', gap: '8px' }}>
          <button
            type="button"
            className={subTab === 'bookings' ? 'btn-navy' : 'btn-outline'}
            onClick={() => {
              setRows([]);
              setLoading(true);
              setSubTab('bookings');
              setPage(1);
            }}
          >
            Bookings
          </button>
          <button
            type="button"
            className={subTab === 'payments' ? 'btn-navy' : 'btn-outline'}
            onClick={() => {
              setRows([]);
              setLoading(true);
              setSubTab('payments');
              setPage(1);
            }}
          >
            Payment Transactions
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

      <div className="card" style={{ padding: '14px 16px', display: 'flex', gap: '10px', flexWrap: 'wrap', alignItems: 'center', marginBottom: '16px' }}>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            setSearchQuery(searchInput.trim());
            setPage(1);
          }}
          style={{ display: 'flex', alignItems: 'center', gap: '8px', flex: '1 1 250px', background: 'var(--bg-secondary)', borderRadius: 'var(--radius-md)', padding: '7px 12px' }}
        >
          <Search size={15} color="var(--text-muted)" />
          <input
            type="text"
            placeholder={
              subTab === 'bookings'
                ? 'Search booking ref, customer email/mobile/name...'
                : 'Search booking ref, customer email/name, Razorpay order/payment ID...'
            }
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            style={{ border: 'none', background: 'transparent', outline: 'none', width: '100%', fontSize: '0.85rem' }}
          />
        </form>

        {subTab === 'bookings' && (
          <select value={bookingStatus} onChange={(e) => { setBookingStatus(e.target.value); setPage(1); }} className="input-field" style={{ width: 'auto' }}>
            <option value="">All Booking Statuses</option>
            {BOOKING_STATUSES.map((s) => <option key={s} value={s}>{s}</option>)}
          </select>
        )}

        <select value={paymentStatus} onChange={(e) => { setPaymentStatus(e.target.value); setPage(1); }} className="input-field" style={{ width: 'auto' }}>
          <option value="">All Payment Statuses</option>
          {PAYMENT_STATUSES.map((p) => <option key={p} value={p}>{p}</option>)}
        </select>

        <button type="button" onClick={loadData} className="btn-outline">
          <RefreshCw size={14} />
          <span>Refresh</span>
        </button>
      </div>

      <div className="card" style={{ padding: '16px' }}>
        {loading ? (
          <div style={{ padding: '36px', textAlign: 'center', color: 'var(--text-muted)' }}>Loading {subTab}…</div>
        ) : rows.length === 0 ? (
          <div style={{ padding: '36px', textAlign: 'center', color: 'var(--text-muted)' }}>No records match this filter.</div>
        ) : subTab === 'bookings' ? (
          <div className="admin-table-wrap">
            <table className="admin-table">
              <thead>
                <tr>
                  <th>Reference</th>
                  <th>Customer</th>
                  <th>Show & Seats</th>
                  <th>Amount</th>
                  <th>Status / Payment</th>
                  <th>Created</th>
                  <th style={{ textAlign: 'right' }}>Override</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((b) => (
                  <tr key={b.id}>
                    <td style={{ fontWeight: 700 }}>{b.reference}</td>
                    <td>
                      <div style={{ fontWeight: 600 }}>{b.customer_name || 'Customer'}</div>
                      <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>{b.customer_email || b.contact_email}</div>
                    </td>
                    <td>
                      <div style={{ fontWeight: 600 }}>{b.movie_title || '—'}</div>
                      <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>
                        {Array.isArray(b.items) ? b.items.map((i) => i.seat_label).join(', ') : '—'}
                      </div>
                    </td>
                    <td style={{ fontWeight: 700 }}>{formatINR(b.total_amount, { alwaysShowPaise: true })}</td>
                    <td>
                      <div style={{ display: 'flex', gap: '4px', flexWrap: 'wrap' }}>
                        <span className={`badge-pill ${b.status === 'Confirmed' ? 'badge-success' : b.status === 'Cancelled' ? 'badge-danger' : 'badge-warning'}`}>
                          {b.status}
                        </span>
                        {b.payment && (
                          <span className={`badge-pill ${b.payment.status === 'Success' ? 'badge-teal' : b.payment.status === 'Failed' ? 'badge-danger' : 'badge-neutral'}`}>
                            {b.payment.status}
                          </span>
                        )}
                      </div>
                    </td>
                    <td style={{ fontSize: '0.76rem', color: 'var(--text-muted)' }}>{formatISTDateTime(b.created_at)}</td>
                    <td style={{ textAlign: 'right' }}>
                      {(b.status === 'Confirmed' || b.status === 'Pending') && (
                        <button
                          type="button"
                          onClick={() => handleAdminCancel(b)}
                          className="btn-outline"
                          style={{ padding: '5px 10px', fontSize: '0.76rem', color: 'var(--danger-text)', borderColor: 'var(--danger-border)' }}
                        >
                          <XCircle size={13} />
                          <span>Cancel</span>
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="admin-table-wrap">
            <table className="admin-table">
              <thead>
                <tr>
                  <th>Booking Ref</th>
                  <th>Customer</th>
                  <th>Amount</th>
                  <th>Gateway Order / Payment ID</th>
                  <th>Mode / Verified</th>
                  <th>Status</th>
                  <th>Created</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((p) => (
                  <tr key={p.id}>
                    <td style={{ fontWeight: 700 }}>{p.booking_reference || (p.booking_id || '').slice(0, 8) || '—'}</td>
                    <td>
                      <div style={{ fontWeight: 600 }}>{p.customer_name || 'Customer'}</div>
                      <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>{p.customer_email || '—'}</div>
                    </td>
                    <td style={{ fontWeight: 700 }}>{formatINR(p.amount, { alwaysShowPaise: true })}</td>
                    <td style={{ fontSize: '0.75rem' }}>
                      <div>Order: <code>{p.razorpay_order_id || '—'}</code></div>
                      <div>Pay: <code>{p.razorpay_payment_id || '—'}</code></div>
                    </td>
                    <td style={{ fontSize: '0.78rem' }}>
                      {p.is_simulated ? 'Mock' : 'Razorpay'} · {p.signature_verified ? 'Verified' : 'Unverified'}
                    </td>
                    <td>
                      <span className={`badge-pill ${p.status === 'Success' ? 'badge-success' : p.status === 'Failed' ? 'badge-danger' : 'badge-warning'}`}>
                        {p.status}
                      </span>
                      {p.failure_reason && <div style={{ fontSize: '0.72rem', color: 'var(--danger-text)', marginTop: '2px' }}>{p.failure_reason}</div>}
                    </td>
                    <td style={{ fontSize: '0.76rem', color: 'var(--text-muted)' }}>{formatISTDateTime(p.created_at)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <Pagination page={page} pageSize={20} total={total} onPageChange={setPage} />
      </div>
    </div>
  );
}

