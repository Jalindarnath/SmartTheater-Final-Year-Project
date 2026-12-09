import React, { useState, useEffect, useCallback } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  Headphones,
  Ticket,
  CreditCard,
  Search,
  RefreshCw,
  AlertCircle,
  RotateCcw,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { api } from '../services/api';
import { BOOKING_STATUSES, PAYMENT_STATUSES, formatINR, formatISTDateTime } from '../utils/formatters';
import StaffWorkspacePage from './StaffWorkspacePage';
import StaffRefundsPage from './StaffRefundsPage';

const TABS = [
  { id: 'tickets', label: 'Support Tickets', icon: Headphones },
  { id: 'bookings', label: 'Bookings & Payments', icon: CreditCard },
  { id: 'refunds', label: 'Refund Requests', icon: Ticket },
];

function StaffBookingsPaymentsTab() {
  const [searchInput, setSearchInput] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [paymentStatusFilter, setPaymentStatusFilter] = useState('');
  const [page, setPage] = useState(1);
  const [bookings, setBookings] = useState([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState('');

  const loadBookings = useCallback(async () => {
    setLoading(true);
    setErrorMsg('');
    try {
      const res = await api.getStaffBookings({
        search: searchQuery || undefined,
        status: statusFilter || undefined,
        payment_status: paymentStatusFilter || undefined,
        page,
        page_size: 15,
      });
      setBookings(Array.isArray(res.items) ? res.items : []);
      setTotal(res.total || 0);
    } catch (err) {
      setErrorMsg(err.message || 'Unable to load customer bookings.');
    } finally {
      setLoading(false);
    }
  }, [searchQuery, statusFilter, paymentStatusFilter, page]);

  useEffect(() => {
    loadBookings();
  }, [loadBookings]);

  const totalPages = Math.max(1, Math.ceil(total / 15));

  return (
    <div style={{ paddingBottom: '56px' }}>
      <div
        className="card"
        style={{ padding: '14px 16px', display: 'flex', flexWrap: 'wrap', gap: '10px', alignItems: 'center', marginBottom: '18px' }}
      >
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
            placeholder="Search booking ref, email, customer name, mobile..."
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            style={{ border: 'none', background: 'transparent', outline: 'none', width: '100%', fontSize: '0.86rem' }}
          />
        </form>

        <select
          aria-label="Filter booking status"
          value={statusFilter}
          onChange={(e) => {
            setStatusFilter(e.target.value);
            setPage(1);
          }}
          style={{ padding: '7px 10px', borderRadius: 'var(--radius-sm)', border: '1px solid var(--border-medium)', background: 'var(--bg-base)', fontSize: '0.84rem' }}
        >
          <option value="">All Booking Statuses</option>
          {BOOKING_STATUSES.map((s) => (
            <option key={s} value={s}>{s}</option>
          ))}
        </select>

        <select
          aria-label="Filter payment status"
          value={paymentStatusFilter}
          onChange={(e) => {
            setPaymentStatusFilter(e.target.value);
            setPage(1);
          }}
          style={{ padding: '7px 10px', borderRadius: 'var(--radius-sm)', border: '1px solid var(--border-medium)', background: 'var(--bg-base)', fontSize: '0.84rem' }}
        >
          <option value="">All Payment Statuses</option>
          {PAYMENT_STATUSES.map((p) => (
            <option key={p} value={p}>{p}</option>
          ))}
        </select>

        {(searchQuery || statusFilter || paymentStatusFilter) && (
          <button
            type="button"
            className="btn-outline"
            style={{ padding: '7px 12px', fontSize: '0.82rem' }}
            onClick={() => {
              setSearchInput('');
              setSearchQuery('');
              setStatusFilter('');
              setPaymentStatusFilter('');
              setPage(1);
            }}
          >
            <RotateCcw size={14} />
            <span>Reset</span>
          </button>
        )}

        <button type="button" onClick={loadBookings} className="btn-navy" style={{ padding: '7px 14px', fontSize: '0.84rem' }}>
          <RefreshCw size={14} />
          <span>Refresh</span>
        </button>
      </div>

      {errorMsg && (
        <div role="alert" style={{ padding: '12px 16px', marginBottom: '16px', borderRadius: 'var(--radius-md)', background: 'var(--danger-soft)', border: '1px solid var(--danger-border)', color: 'var(--danger-text)' }}>
          <AlertCircle size={16} style={{ verticalAlign: 'middle', marginRight: '8px' }} />
          {errorMsg}
        </div>
      )}

      {loading ? (
        <div className="card" style={{ padding: '40px', textAlign: 'center', color: 'var(--text-muted)' }}>
          Loading customer bookings & payment records…
        </div>
      ) : bookings.length === 0 ? (
        <div className="card" style={{ padding: '44px', textAlign: 'center', color: 'var(--text-muted)' }}>
          No bookings match your search or filters.
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
          {bookings.map((bk) => (
            <div key={bk.id} className="card" style={{ padding: '18px 22px' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: '12px', marginBottom: '10px' }}>
                <div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                    <span style={{ fontWeight: 800, fontSize: '1.02rem' }}>{bk.reference}</span>
                    <span className={`badge-pill ${bk.status === 'Confirmed' ? 'badge-success' : bk.status === 'Cancelled' ? 'badge-danger' : 'badge-warning'}`}>
                      {bk.status}
                    </span>
                    {bk.payment && (
                      <span className={`badge-pill ${bk.payment.status === 'Success' ? 'badge-teal' : bk.payment.status === 'Failed' ? 'badge-danger' : 'badge-neutral'}`}>
                        Payment: {bk.payment.status}
                      </span>
                    )}
                    {bk.refund_request && (
                      <span className="badge-pill badge-warning">
                        Refund: {bk.refund_request.status} ({formatINR(bk.refund_request.amount, { alwaysShowPaise: true })})
                      </span>
                    )}
                  </div>
                  <div style={{ fontSize: '0.86rem', color: 'var(--text-main)', marginTop: '4px', fontWeight: 600 }}>
                    {bk.movie_title || 'Movie Booking'} · {bk.theater_name || 'Theater'} {bk.screen_number ? `(Screen ${bk.screen_number})` : ''}
                  </div>
                  <div style={{ fontSize: '0.8rem', color: 'var(--text-muted)', marginTop: '2px' }}>
                    Customer: {bk.customer_name || 'Customer'} ({bk.customer_email || bk.contact_email})
                    {bk.contact_mobile ? ` · ${bk.contact_mobile}` : ''}
                    {bk.show_datetime ? ` · Show: ${formatISTDateTime(bk.show_datetime)}` : ''}
                  </div>
                </div>
                <div style={{ textAlign: 'right' }}>
                  <div style={{ fontWeight: 800, fontSize: '1.15rem' }}>{formatINR(bk.total_amount, { alwaysShowPaise: true })}</div>
                  <div style={{ fontSize: '0.76rem', color: 'var(--text-dim)' }}>
                    Booked {formatISTDateTime(bk.created_at)}
                  </div>
                </div>
              </div>

              <div
                style={{
                  display: 'flex',
                  flexWrap: 'wrap',
                  gap: '16px',
                  paddingTop: '10px',
                  borderTop: '1px solid var(--border-subtle)',
                  fontSize: '0.8rem',
                  color: 'var(--text-muted)',
                }}
              >
                <span>
                  <strong>Seats:</strong> {Array.isArray(bk.items) && bk.items.length ? bk.items.map((i) => i.seat_label).join(', ') : '—'}
                </span>
                <span>
                  <strong>Tickets:</strong> {formatINR(bk.ticket_amount)} · <strong>Fee + GST:</strong> {formatINR((bk.convenience_fee || 0) + (bk.gst_amount || 0))}
                  {bk.discount_amount > 0 ? ` · Discount: -${formatINR(bk.discount_amount)}` : ''}
                </span>
                {bk.payment?.razorpay_order_id && <span><strong>Order ID:</strong> <code>{bk.payment.razorpay_order_id}</code></span>}
                {bk.payment?.razorpay_payment_id && <span><strong>Payment ID:</strong> <code>{bk.payment.razorpay_payment_id}</code></span>}
                {bk.payment?.failure_reason && <span style={{ color: 'var(--danger-text)' }}><strong>Failure:</strong> {bk.payment.failure_reason}</span>}
              </div>
            </div>
          ))}

          {totalPages > 1 && (
            <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', gap: '12px', marginTop: '10px' }}>
              <button type="button" className="btn-outline" disabled={page <= 1} onClick={() => setPage((p) => Math.max(1, p - 1))}>
                Previous
              </button>
              <span style={{ fontSize: '0.84rem', color: 'var(--text-muted)' }}>
                Page {page} of {totalPages} ({total} total)
              </span>
              <button type="button" className="btn-outline" disabled={page >= totalPages} onClick={() => setPage((p) => p + 1)}>
                Next
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export default function SupportDashboardPage() {
  const { user } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();
  const rawTab = searchParams.get('tab') || 'tickets';
  const activeTab = TABS.some((t) => t.id === rawTab) ? rawTab : 'tickets';

  const setTab = (tabId) => {
    if (tabId === 'tickets') {
      setSearchParams({});
    } else {
      setSearchParams({ tab: tabId });
    }
  };

  return (
    <div style={{ paddingBottom: '48px' }}>
      <div className="container" style={{ marginTop: '28px' }}>
        <div
          style={{
            background: 'var(--bg-hero-gradient)',
            color: '#ffffff',
            borderRadius: 'var(--radius-lg)',
            padding: '24px 28px',
            marginBottom: '20px',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            flexWrap: 'wrap',
            gap: '16px',
          }}
        >
          <div>
            <span className="badge-pill badge-teal" style={{ marginBottom: '8px' }}>
              SUPPORT STAFF DASHBOARD
            </span>
            <h1 style={{ fontSize: '1.9rem', fontWeight: 800, color: '#ffffff', marginBottom: '4px' }}>
              Customer Support Operations
            </h1>
            <p style={{ fontSize: '0.88rem', color: '#cbd5e1' }}>
              Signed in as {user?.full_name || 'Support Staff'} ({user?.role}) · Manage tickets, inspect bookings & payments, and approve authorized refunds.
            </p>
          </div>
        </div>

        {/* Dedicated Support Dashboard Tabs */}
        <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap', marginBottom: '20px' }}>
          {TABS.map((t) => {
            const Icon = t.icon;
            const active = activeTab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setTab(t.id)}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '8px',
                  padding: '10px 18px',
                  borderRadius: 'var(--radius-md)',
                  fontWeight: 700,
                  fontSize: '0.9rem',
                  background: active ? 'var(--btn-navy-bg)' : 'var(--bg-card)',
                  color: active ? '#ffffff' : 'var(--text-main)',
                  border: active ? '1px solid transparent' : '1px solid var(--border-subtle)',
                  boxShadow: active ? 'var(--shadow-sm)' : 'none',
                }}
              >
                <Icon size={16} />
                <span>{t.label}</span>
              </button>
            );
          })}
        </div>

        {activeTab === 'tickets' && <StaffWorkspacePage embedded />}
        {activeTab === 'bookings' && <StaffBookingsPaymentsTab />}
        {activeTab === 'refunds' && <StaffRefundsPage embedded />}
      </div>
    </div>
  );
}

