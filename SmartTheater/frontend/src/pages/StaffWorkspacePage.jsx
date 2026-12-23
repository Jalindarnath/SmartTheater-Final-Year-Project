import React, { useState, useEffect, useCallback, useRef } from 'react';
import { Link } from 'react-router-dom';
import { api, buildWebSocketUrl, getStoredToken } from '../services/api';
import {
  TICKET_CATEGORIES,
  TICKET_PRIORITIES,
  TICKET_STATES,
  STAFF_DEPARTMENTS,
  formatINR,
  formatISTDateTime,
  formatSlaRemaining,
} from '../utils/formatters';
import {
  Search,
  CheckCircle2,
  Clock,
  AlertCircle,
  AlertTriangle,
  Bell,
  RefreshCw,
  Send,
  UserCheck,
  ShieldAlert,
  Wifi,
  WifiOff,
  RotateCcw,
  X,
  Ticket,
} from 'lucide-react';

const STAFF_QUEUE_STATUS_FILTERS = TICKET_STATES.filter(
  (s) => !['Submitted', 'PII_Sanitized', 'Classified'].includes(s)
);

function playSafetyBeep() {
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(880, ctx.currentTime);
    gain.gain.setValueAtTime(0.08, ctx.currentTime);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.18);
  } catch {
    // Ignore autoplay restriction errors in headless/muted environments
  }
}

function statusBadgeClass(status) {
  if (status === 'Escalated') return 'badge-danger';
  if (status === 'Manual_Triage') return 'badge-warning';
  if (status === 'Resolved' || status === 'Closed') return 'badge-success';
  if (status === 'In_Progress' || status === 'Auto_Routed') return 'badge-teal';
  return 'badge-neutral';
}

function priorityBadgeClass(priority) {
  if (priority === 'P1-CRITICAL' || priority === 'P2-HIGH') return 'badge-danger';
  if (priority === 'P3-MEDIUM') return 'badge-warning';
  return 'badge-neutral';
}

export default function StaffWorkspacePage({ embedded = false } = {}) {
  // Filters & Pagination
  const [mineOnly, setMineOnly] = useState(false);
  const [statusFilter, setStatusFilter] = useState('');
  const [priorityFilter, setPriorityFilter] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('');
  const [departmentFilter, setDepartmentFilter] = useState('');
  const [searchInput, setSearchInput] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [page, setPage] = useState(1);

  // Queue & Metrics
  const [tickets, setTickets] = useState([]);
  const [totalTickets, setTotalTickets] = useState(0);
  const [kpis, setKpis] = useState({ total: 0, escalated: 0, manualTriage: 0, inProgress: 0 });
  const [loadingQueue, setLoadingQueue] = useState(true);
  const [queueError, setQueueError] = useState('');

  // Selected Ticket Detail
  const [selectedId, setSelectedId] = useState(null);
  const [detail, setDetail] = useState(null);
  const [linkedBooking, setLinkedBooking] = useState(null);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [actionBusy, setActionBusy] = useState(false);
  const [actionError, setActionError] = useState('');
  const [actionSuccess, setActionSuccess] = useState('');

  // Action inputs
  const [assignCat, setAssignCat] = useState(TICKET_CATEGORIES[0]);
  const [assignReason, setAssignReason] = useState('');
  const [correctCat, setCorrectCat] = useState(TICKET_CATEGORIES[0]);
  const [correctReason, setCorrectReason] = useState('');
  const [resolveResponse, setResolveResponse] = useState('');
  const [resolveNote, setResolveNote] = useState('');

  // Notifications & WebSocket Live State
  const [notifications, setNotifications] = useState([]);
  const [notifOpen, setNotifOpen] = useState(false);
  const [wsStatus, setWsStatus] = useState('connecting'); // 'connected' | 'reconnecting' | 'disconnected'
  const [liveAlert, setLiveAlert] = useState(null);
  const [nowMs, setNowMs] = useState(() => Date.now());

  const selectedIdRef = useRef(null);
  useEffect(() => {
    selectedIdRef.current = selectedId;
  }, [selectedId]);

  // SLA clock refresh every 30s
  useEffect(() => {
    const id = setInterval(() => setNowMs(Date.now()), 30_000);
    return () => clearInterval(id);
  }, []);

  const loadNotifications = useCallback(async () => {
    try {
      const list = await api.getStaffNotifications(false);
      setNotifications(Array.isArray(list) ? list : []);
    } catch {
      // Non-fatal notifications failure
    }
  }, []);

  const loadKpis = useCallback(async () => {
    try {
      const [allMeta, escMeta, manMeta, progMeta] = await Promise.all([
        api.getStaffTickets({ page: 1, page_size: 1 }),
        api.getStaffTickets({ status: 'Escalated', page: 1, page_size: 1 }),
        api.getStaffTickets({ status: 'Manual_Triage', page: 1, page_size: 1 }),
        api.getStaffTickets({ status: 'In_Progress', page: 1, page_size: 1 }),
      ]);
      setKpis({
        total: allMeta.total || 0,
        escalated: escMeta.total || 0,
        manualTriage: manMeta.total || 0,
        inProgress: progMeta.total || 0,
      });
    } catch {
      // Leave previous KPIs intact on transient failure
    }
  }, []);

  const loadDetail = useCallback(async (ticketId) => {
    if (!ticketId) {
      setDetail(null);
      setLinkedBooking(null);
      return;
    }
    setLoadingDetail(true);
    setLinkedBooking(null);
    try {
      const full = await api.getTicketDetail(ticketId);
      setDetail(full);
      setAssignCat(full.confirmed_category || full.category || TICKET_CATEGORIES[0]);
      setCorrectCat(full.confirmed_category || full.category || TICKET_CATEGORIES[0]);
      if (full.booking_id) {
        api.getBookingDetail(full.booking_id).then(setLinkedBooking).catch(() => {});
      } else if (full.related_booking_ref) {
        api
          .getStaffBookings({ search: full.related_booking_ref, page: 1, page_size: 1 })
          .then((res) => {
            if (Array.isArray(res.items) && res.items[0]) setLinkedBooking(res.items[0]);
          })
          .catch(() => {});
      }
    } catch (err) {
      setActionError(err.message || 'Unable to load ticket details.');
    } finally {
      setLoadingDetail(false);
    }
  }, []);

  const loadQueue = useCallback(async () => {
    setLoadingQueue(true);
    setQueueError('');
    try {
      const res = await api.getStaffTickets({
        status: statusFilter || undefined,
        priority: priorityFilter || undefined,
        category: categoryFilter || undefined,
        department: departmentFilter || undefined,
        search: searchQuery || undefined,
        mine_only: mineOnly ? 'true' : undefined,
        page,
        page_size: 20,
      });
      const rows = Array.isArray(res.items) ? res.items : [];
      setTickets(rows);
      setTotalTickets(res.total || 0);
      if (rows.length > 0 && (!selectedIdRef.current || !rows.some((r) => r.id === selectedIdRef.current))) {
        setSelectedId(rows[0].id);
      } else if (rows.length === 0) {
        setSelectedId(null);
        setDetail(null);
      }
    } catch (err) {
      setQueueError(err.message || 'Failed to load staff ticket queue.');
    } finally {
      setLoadingQueue(false);
    }
  }, [statusFilter, priorityFilter, categoryFilter, departmentFilter, searchQuery, mineOnly, page]);

  useEffect(() => {
    loadQueue();
    loadKpis();
    loadNotifications();
  }, [loadQueue, loadKpis, loadNotifications]);

  useEffect(() => {
    if (selectedId) {
      loadDetail(selectedId);
    }
  }, [selectedId, loadDetail]);

  // WebSocket live subscription with exponential backoff reconnect
  useEffect(() => {
    let closedByUnmount = false;
    let ws = null;
    let reconnectTimer = null;
    let attempt = 0;

    const connectWs = () => {
      const token = getStoredToken();
      if (!token) {
        setWsStatus('disconnected');
        return;
      }
      setWsStatus(attempt === 0 ? 'connecting' : 'reconnecting');

      try {
        ws = new WebSocket(buildWebSocketUrl(`/ws/staff/tickets?token=${encodeURIComponent(token)}`));
      } catch {
        setWsStatus('disconnected');
        return;
      }

      ws.onmessage = (event) => {
        try {
          const msg = JSON.parse(event.data);
          if (msg.event === 'connected') {
            attempt = 0;
            setWsStatus('connected');
            return;
          }
          if (msg.event === 'ticket.safety_escalated') {
            playSafetyBeep();
            setLiveAlert({
              type: 'danger',
              ticketId: msg.ticket_id,
              text: `SAFETY ESCALATION · ${msg.reference} (${msg.priority}) -> ${msg.department}`,
            });
            loadQueue();
            loadKpis();
            loadNotifications();
            return;
          }
          if (msg.event === 'ticket.created' || msg.event === 'ticket.updated') {
            setLiveAlert({
              type: 'info',
              ticketId: msg.ticket_id,
              text:
                msg.event === 'ticket.created'
                  ? `New ticket ${msg.reference} · ${msg.category} (${msg.priority})`
                  : `Ticket ${msg.reference} updated -> ${msg.status}`,
            });
            loadQueue();
            loadKpis();
            loadNotifications();
            if (selectedIdRef.current && msg.ticket_id === selectedIdRef.current) {
              loadDetail(selectedIdRef.current);
            }
          }
        } catch {
          // Ignore malformed frame
        }
      };

      ws.onclose = () => {
        if (closedByUnmount) return;
        setWsStatus('reconnecting');
        attempt += 1;
        const delayMs = Math.min(30_000, 2000 * Math.pow(2, attempt - 1));
        reconnectTimer = setTimeout(connectWs, delayMs);
      };

      ws.onerror = () => {
        ws?.close();
      };
    };

    connectWs();
    return () => {
      closedByUnmount = true;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      if (ws) ws.close();
    };
  }, [loadQueue, loadKpis, loadNotifications, loadDetail]);

  // Polling fallback every 30s whenever WebSocket is NOT connected
  useEffect(() => {
    if (wsStatus === 'connected') return undefined;
    const pollId = setInterval(() => {
      loadQueue();
      loadKpis();
      loadNotifications();
    }, 30_000);
    return () => clearInterval(pollId);
  }, [wsStatus, loadQueue, loadKpis, loadNotifications]);

  const executeTicketAction = async (fn, successMsg) => {
    if (!detail) return false;
    setActionBusy(true);
    setActionError('');
    setActionSuccess('');
    try {
      const updated = await fn(detail.id);
      setDetail(updated);
      setActionSuccess(successMsg);
      await Promise.all([loadQueue(), loadKpis(), loadNotifications()]);
      return true;
    } catch (err) {
      if (err.status === 409) {
        const allowed = Array.isArray(err.details?.allowed)
          ? ` Allowed next states: ${err.details.allowed.join(', ')}.`
          : '';
        setActionError(`${err.message}${allowed}`);
        await Promise.all([loadQueue(), loadDetail(detail.id)]);
      } else {
        setActionError(err.message || 'Ticket action failed.');
      }
      return false;
    } finally {
      setActionBusy(false);
    }
  };

  const unreadNotifs = notifications.filter((n) => !n.is_read);
  const totalPages = Math.max(1, Math.ceil(totalTickets / 20));
  const openStatesForCorrection = ['Escalated', 'Manual_Triage', 'Auto_Routed', 'In_Progress'];

  return (
    <div style={{ paddingBottom: '80px' }}>
      {/* Header + Sub-nav + WS Status + Notifications */}
      <div className="container" style={{ marginTop: '28px', marginBottom: '20px' }}>
        <div
          style={{
            display: 'flex',
            alignItems: embedded ? 'center' : 'flex-start',
            justifyContent: 'space-between',
            flexWrap: 'wrap',
            gap: '16px',
            marginBottom: '20px',
          }}
        >
          {!embedded ? (
            <div>
              <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '6px', flexWrap: 'wrap' }}>
                <span
                  style={{
                    color: 'var(--teal-primary)',
                    fontSize: '0.78rem',
                    fontWeight: 700,
                    letterSpacing: '0.06em',
                    textTransform: 'uppercase',
                  }}
                >
                  STAFF TRIAGE WORKSPACE
                </span>
                <span
                  className={`badge-pill ${wsStatus === 'connected' ? 'badge-success' : 'badge-warning'}`}
                  data-testid="ws-status-indicator"
                >
                  {wsStatus === 'connected' ? <Wifi size={12} /> : <WifiOff size={12} />}
                  <span>{wsStatus === 'connected' ? 'Live' : 'Reconnecting (30s poll)'}</span>
                </span>
              </div>
              <h1 style={{ fontSize: '2.1rem', fontWeight: 800, marginBottom: '4px' }}>Support Ticket Queue</h1>
              <p style={{ fontSize: '0.9rem', color: 'var(--text-muted)' }}>
                Ordered P1-CRITICAL & Escalated first, then shortest SLA remaining.
              </p>
            </div>
          ) : (
            <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
              <span
                className={`badge-pill ${wsStatus === 'connected' ? 'badge-success' : 'badge-warning'}`}
                data-testid="ws-status-indicator"
              >
                {wsStatus === 'connected' ? <Wifi size={12} /> : <WifiOff size={12} />}
                <span>{wsStatus === 'connected' ? 'Live' : 'Reconnecting (30s poll)'}</span>
              </span>
              <span style={{ fontSize: '0.84rem', color: 'var(--text-muted)' }}>
                Ordered P1-CRITICAL & Escalated first, then shortest SLA remaining.
              </span>
            </div>
          )}

          <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
            {!embedded && (
              <Link to="/support/dashboard?tab=refunds" className="btn-outline" style={{ padding: '8px 14px', fontSize: '0.86rem' }}>
                <Ticket size={15} />
                <span>Refund Queue</span>
              </Link>
            )}

            {/* Notifications Bell */}
            <div style={{ position: 'relative' }}>
              <button
                type="button"
                aria-label="Duty notifications"
                onClick={() => setNotifOpen((v) => !v)}
                className="btn-outline"
                style={{ padding: '8px 14px', fontSize: '0.86rem', position: 'relative' }}
              >
                <Bell size={16} color={unreadNotifs.length > 0 ? 'var(--danger)' : 'var(--text-main)'} />
                <span>Alerts ({unreadNotifs.length})</span>
              </button>

              {notifOpen && (
                <div
                  className="card"
                  style={{
                    position: 'absolute',
                    right: 0,
                    top: '115%',
                    width: '340px',
                    maxHeight: '380px',
                    overflowY: 'auto',
                    padding: '14px',
                    zIndex: 300,
                    boxShadow: 'var(--shadow-lg)',
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '10px' }}>
                    <strong style={{ fontSize: '0.88rem' }}>Duty Notifications</strong>
                    <button type="button" onClick={() => setNotifOpen(false)} style={{ color: 'var(--text-dim)' }}>
                      <X size={16} />
                    </button>
                  </div>
                  {notifications.length === 0 ? (
                    <div style={{ fontSize: '0.82rem', color: 'var(--text-muted)', padding: '12px 0' }}>
                      No escalations or SLA alerts.
                    </div>
                  ) : (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                      {notifications.map((n) => (
                        <button
                          key={n.id}
                          type="button"
                          onClick={() => {
                            setSelectedId(n.ticket_id);
                            setNotifOpen(false);
                          }}
                          style={{
                            textAlign: 'left',
                            padding: '10px',
                            borderRadius: 'var(--radius-sm)',
                            background: n.is_read ? 'var(--bg-secondary)' : 'var(--danger-soft)',
                            border: `1px solid ${n.is_read ? 'var(--border-subtle)' : 'var(--danger-border)'}`,
                            fontSize: '0.8rem',
                          }}
                        >
                          <div style={{ fontWeight: 700 }}>{n.priority} · {n.title || 'Alert'}</div>
                          <div style={{ color: 'var(--text-muted)', marginTop: '2px' }}>{n.message}</div>
                          <div style={{ fontSize: '0.72rem', color: 'var(--text-dim)', marginTop: '4px' }}>
                            {formatISTDateTime(n.created_at)}
                          </div>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>

            <button
              type="button"
              onClick={() => {
                loadQueue();
                loadKpis();
                loadNotifications();
              }}
              className="btn-navy"
              style={{ padding: '8px 14px', fontSize: '0.86rem' }}
            >
              <RefreshCw size={15} />
              <span>Refresh</span>
            </button>
          </div>
        </div>

        {/* Live WebSocket Alert Banner */}
        {liveAlert && (
          <div
            role="alert"
            className="card"
            style={{
              padding: '12px 18px',
              marginBottom: '16px',
              background: liveAlert.type === 'danger' ? 'var(--danger-soft)' : 'var(--teal-soft)',
              border: `1px solid ${liveAlert.type === 'danger' ? 'var(--danger)' : 'var(--teal-border)'}`,
              color: liveAlert.type === 'danger' ? 'var(--danger-text)' : 'var(--teal-primary)',
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              gap: '12px',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '10px', fontWeight: 700, fontSize: '0.9rem' }}>
              {liveAlert.type === 'danger' ? <ShieldAlert size={18} /> : <CheckCircle2 size={18} />}
              <span>{liveAlert.text}</span>
            </div>
            <div style={{ display: 'flex', gap: '8px' }}>
              {liveAlert.ticketId && (
                <button
                  type="button"
                  onClick={() => setSelectedId(liveAlert.ticketId)}
                  className="btn-outline"
                  style={{ padding: '4px 10px', fontSize: '0.78rem' }}
                >
                  Open ticket
                </button>
              )}
              <button type="button" onClick={() => setLiveAlert(null)} style={{ color: 'inherit' }}>
                <X size={16} />
              </button>
            </div>
          </div>
        )}

        {/* Live API-computed KPI Cards */}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: '16px', marginBottom: '20px' }}>
          <div className="card" style={{ padding: '18px 20px' }}>
            <div style={{ fontSize: '0.76rem', fontWeight: 700, color: 'var(--text-dim)' }}>TOTAL TICKETS</div>
            <div style={{ fontSize: '1.8rem', fontWeight: 800, marginTop: '4px' }}>{kpis.total}</div>
          </div>
          <div className="card" style={{ padding: '18px 20px', borderColor: kpis.escalated > 0 ? 'var(--danger-border)' : 'var(--border-subtle)' }}>
            <div style={{ fontSize: '0.76rem', fontWeight: 700, color: 'var(--danger-text)' }}>ESCALATED (P1)</div>
            <div style={{ fontSize: '1.8rem', fontWeight: 800, color: 'var(--danger-text)', marginTop: '4px' }}>{kpis.escalated}</div>
          </div>
          <div className="card" style={{ padding: '18px 20px' }}>
            <div style={{ fontSize: '0.76rem', fontWeight: 700, color: 'var(--warning-text)' }}>MANUAL TRIAGE</div>
            <div style={{ fontSize: '1.8rem', fontWeight: 800, color: 'var(--warning-text)', marginTop: '4px' }}>{kpis.manualTriage}</div>
          </div>
          <div className="card" style={{ padding: '18px 20px' }}>
            <div style={{ fontSize: '0.76rem', fontWeight: 700, color: 'var(--teal-primary)' }}>IN PROGRESS</div>
            <div style={{ fontSize: '1.8rem', fontWeight: 800, color: 'var(--teal-primary)', marginTop: '4px' }}>{kpis.inProgress}</div>
          </div>
        </div>

        {/* Filter Bar */}
        <div className="card" style={{ padding: '14px 16px', display: 'flex', flexWrap: 'wrap', gap: '10px', alignItems: 'center' }}>
          <div style={{ display: 'flex', gap: '6px' }}>
            <button
              type="button"
              onClick={() => {
                setMineOnly(false);
                setPage(1);
              }}
              style={{
                padding: '7px 14px',
                borderRadius: 'var(--radius-full)',
                fontSize: '0.82rem',
                fontWeight: 600,
                background: !mineOnly ? 'var(--btn-navy-bg)' : 'var(--bg-secondary)',
                color: !mineOnly ? '#ffffff' : 'var(--text-muted)',
              }}
            >
              All Tickets
            </button>
            <button
              type="button"
              onClick={() => {
                setMineOnly(true);
                setPage(1);
              }}
              style={{
                padding: '7px 14px',
                borderRadius: 'var(--radius-full)',
                fontSize: '0.82rem',
                fontWeight: 600,
                background: mineOnly ? 'var(--btn-navy-bg)' : 'var(--bg-secondary)',
                color: mineOnly ? '#ffffff' : 'var(--text-muted)',
              }}
            >
              Assigned to Me
            </button>
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              setSearchQuery(searchInput.trim());
              setPage(1);
            }}
            style={{ display: 'flex', alignItems: 'center', gap: '8px', flex: '1 1 200px', background: 'var(--bg-secondary)', borderRadius: 'var(--radius-md)', padding: '6px 10px' }}
          >
            <Search size={15} color="var(--text-muted)" />
            <input
              type="text"
              placeholder="Search ref, subject, text..."
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              style={{ border: 'none', background: 'transparent', outline: 'none', width: '100%', fontSize: '0.85rem' }}
            />
          </form>

          <select
            aria-label="Filter by status"
            value={statusFilter}
            onChange={(e) => {
              setStatusFilter(e.target.value);
              setPage(1);
            }}
            style={{ padding: '7px 10px', borderRadius: 'var(--radius-sm)', border: '1px solid var(--border-medium)', background: 'var(--bg-base)', fontSize: '0.82rem' }}
          >
            <option value="">All Statuses</option>
            {STAFF_QUEUE_STATUS_FILTERS.map((s) => (
              <option key={s} value={s}>{s}</option>
            ))}
          </select>

          <select
            aria-label="Filter by priority"
            value={priorityFilter}
            onChange={(e) => {
              setPriorityFilter(e.target.value);
              setPage(1);
            }}
            style={{ padding: '7px 10px', borderRadius: 'var(--radius-sm)', border: '1px solid var(--border-medium)', background: 'var(--bg-base)', fontSize: '0.82rem' }}
          >
            <option value="">All Priorities</option>
            {TICKET_PRIORITIES.map((p) => (
              <option key={p} value={p}>{p}</option>
            ))}
          </select>

          <select
            aria-label="Filter by category"
            value={categoryFilter}
            onChange={(e) => {
              setCategoryFilter(e.target.value);
              setPage(1);
            }}
            style={{ padding: '7px 10px', borderRadius: 'var(--radius-sm)', border: '1px solid var(--border-medium)', background: 'var(--bg-base)', fontSize: '0.82rem' }}
          >
            <option value="">All Categories</option>
            {TICKET_CATEGORIES.map((c) => (
              <option key={c} value={c}>{c}</option>
            ))}
          </select>

          <select
            aria-label="Filter by department"
            value={departmentFilter}
            onChange={(e) => {
              setDepartmentFilter(e.target.value);
              setPage(1);
            }}
            style={{ padding: '7px 10px', borderRadius: 'var(--radius-sm)', border: '1px solid var(--border-medium)', background: 'var(--bg-base)', fontSize: '0.82rem' }}
          >
            <option value="">All Departments</option>
            {STAFF_DEPARTMENTS.map((d) => (
              <option key={d} value={d}>{d}</option>
            ))}
          </select>
        </div>
      </div>

      {/* Main Split Workspace: Left Queue Table/List + Right Detail Drawer */}
      <div className="container">
        {queueError && (
          <div role="alert" className="card" style={{ padding: '14px 18px', marginBottom: '16px', background: 'var(--danger-soft)', borderColor: 'var(--danger-border)', color: 'var(--danger-text)' }}>
            {queueError}
          </div>
        )}

        <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) minmax(340px, 480px)', gap: '24px', alignItems: 'start' }}>
          {/* Left Queue */}
          <div>
            {loadingQueue ? (
              <div className="card" style={{ padding: '40px', textAlign: 'center', color: 'var(--text-muted)' }}>
                Loading ticket queue…
              </div>
            ) : tickets.length === 0 ? (
              <div className="card" style={{ padding: '40px', textAlign: 'center', color: 'var(--text-muted)' }}>
                No tickets match the current filters.
              </div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                {tickets.map((t) => {
                  const selected = t.id === selectedId;
                  const isBreached =
                    t.sla_breached ||
                    (t.sla_due_at && Date.parse(t.sla_due_at) < nowMs && !['Resolved', 'Closed'].includes(t.status));

                  return (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => {
                        setActionError('');
                        setActionSuccess('');
                        setSelectedId(t.id);
                        setResolveResponse('');
                        setResolveNote('');
                        setAssignReason('');
                        setCorrectReason('');
                      }}
                      className="card"
                      style={{
                        width: '100%',
                        textAlign: 'left',
                        padding: '16px 18px',
                        border: selected
                          ? '2px solid var(--teal-primary)'
                          : t.priority === 'P1-CRITICAL' || t.status === 'Escalated'
                            ? '1.5px solid var(--danger-border)'
                            : '1px solid var(--border-subtle)',
                      }}
                    >
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '8px', marginBottom: '6px', flexWrap: 'wrap' }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                          <span style={{ fontWeight: 800, fontSize: '0.88rem' }}>{t.reference}</span>
                          <span className={`badge-pill ${priorityBadgeClass(t.priority)}`}>{t.priority}</span>
                          <span className={`badge-pill ${statusBadgeClass(t.status)}`}>{t.status}</span>
                          {isBreached && <span className="badge-pill badge-danger">SLA BREACHED</span>}
                        </div>
                        <span style={{ fontSize: '0.76rem', color: isBreached ? 'var(--danger-text)' : 'var(--text-muted)', fontWeight: 600 }}>
                          <Clock size={12} style={{ verticalAlign: 'middle', marginRight: '4px' }} />
                          {formatSlaRemaining(t.sla_due_at, t.status)}
                        </span>
                      </div>

                      <div style={{ fontWeight: 700, fontSize: '0.96rem', marginBottom: '4px', color: 'var(--text-main)' }}>
                        {t.subject}
                      </div>

                      <div style={{ fontSize: '0.8rem', color: 'var(--text-muted)', display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
                        <span>{t.confirmed_category || t.category}</span>
                        <span>·</span>
                        <span>{t.assigned_department}</span>
                        <span>·</span>
                        <span>{t.customer_name || 'Customer'}</span>
                      </div>
                    </button>
                  );
                })}

                {totalPages > 1 && (
                  <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', gap: '12px', marginTop: '8px' }}>
                    <button type="button" className="btn-outline" disabled={page <= 1} onClick={() => setPage((p) => Math.max(1, p - 1))}>
                      Previous
                    </button>
                    <span style={{ fontSize: '0.84rem', color: 'var(--text-muted)' }}>
                      Page {page} of {totalPages} ({totalTickets} total)
                    </span>
                    <button type="button" className="btn-outline" disabled={page >= totalPages} onClick={() => setPage((p) => p + 1)}>
                      Next
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Right Staff Detail Panel */}
          <aside className="card" style={{ padding: '24px', position: 'sticky', top: '88px' }}>
            {!selectedId ? (
              <div style={{ textAlign: 'center', padding: '32px 12px', color: 'var(--text-muted)' }}>
                Select a ticket from the queue to inspect AI metadata and take action.
              </div>
            ) : loadingDetail || !detail ? (
              <div style={{ textAlign: 'center', padding: '32px 12px', color: 'var(--text-muted)' }}>
                Loading ticket details…
              </div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
                {actionError && (
                  <div role="alert" style={{ padding: '10px 12px', borderRadius: 'var(--radius-md)', background: 'var(--danger-soft)', border: '1px solid var(--danger-border)', color: 'var(--danger-text)', fontSize: '0.84rem' }}>
                    <AlertCircle size={15} style={{ verticalAlign: 'middle', marginRight: '6px' }} />
                    {actionError}
                  </div>
                )}
                {actionSuccess && (
                  <div role="status" style={{ padding: '10px 12px', borderRadius: 'var(--radius-md)', background: 'var(--success-soft)', border: '1px solid var(--success-border)', color: 'var(--success-text)', fontSize: '0.84rem' }}>
                    <CheckCircle2 size={15} style={{ verticalAlign: 'middle', marginRight: '6px' }} />
                    {actionSuccess}
                  </div>
                )}

                <div>
                  <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', marginBottom: '8px' }}>
                    <span style={{ fontWeight: 800, fontSize: '0.9rem' }}>{detail.reference}</span>
                    <span className={`badge-pill ${priorityBadgeClass(detail.priority)}`}>{detail.priority}</span>
                    <span className={`badge-pill ${statusBadgeClass(detail.status)}`}>{detail.status}</span>
                    {detail.safety_critical && <span className="badge-pill badge-danger">SAFETY CRITICAL</span>}
                  </div>
                  <h2 style={{ fontSize: '1.22rem', fontWeight: 800, marginBottom: '4px' }}>{detail.subject}</h2>
                  <div style={{ fontSize: '0.8rem', color: 'var(--text-muted)' }}>
                    {detail.customer_name} ({detail.customer_email || 'no email'}) · Dept: <strong>{detail.assigned_department}</strong>
                  </div>
                  {(detail.related_booking_ref || detail.booking_id) && (
                    <div style={{ fontSize: '0.8rem', color: 'var(--teal-primary)', fontWeight: 600, marginTop: '4px' }}>
                      Linked Booking: {linkedBooking?.reference || detail.related_booking_ref || detail.booking_id}
                    </div>
                  )}
                  <div style={{ fontSize: '0.78rem', color: 'var(--text-dim)', marginTop: '4px' }}>
                    SLA Due: {formatISTDateTime(detail.sla_due_at, { showZone: true })} ({formatSlaRemaining(detail.sla_due_at, detail.status)})
                    {detail.assigned_staff_name ? ` · Assigned: ${detail.assigned_staff_name}` : ''}
                  </div>
                </div>

                {linkedBooking && (
                  <div style={{ padding: '12px 14px', borderRadius: 'var(--radius-md)', background: 'var(--teal-soft)', border: '1px solid var(--teal-border)', fontSize: '0.82rem', display: 'flex', flexDirection: 'column', gap: '4px' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px' }}>
                      <strong style={{ color: 'var(--teal-primary)' }}>Booking & Payment Context</strong>
                      <span className="badge-pill badge-neutral">{linkedBooking.status}</span>
                    </div>
                    <div>
                      <strong>Ref:</strong> {linkedBooking.reference} · <strong>Total:</strong> {formatINR(linkedBooking.total_amount, { alwaysShowPaise: true })}
                    </div>
                    {linkedBooking.movie_title && (
                      <div>
                        <strong>Show:</strong> {linkedBooking.movie_title} · {linkedBooking.theater_name} (Screen {linkedBooking.screen_number})
                      </div>
                    )}
                    {Array.isArray(linkedBooking.items) && linkedBooking.items.length > 0 && (
                      <div>
                        <strong>Seats:</strong> {linkedBooking.items.map((i) => i.seat_label).join(', ')}
                      </div>
                    )}
                    {linkedBooking.payment && (
                      <div>
                        <strong>Payment:</strong> {linkedBooking.payment.status}
                        {linkedBooking.payment.razorpay_payment_id ? ` · ${linkedBooking.payment.razorpay_payment_id}` : ''}
                        {linkedBooking.payment.failure_reason ? ` · Reason: ${linkedBooking.payment.failure_reason}` : ''}
                      </div>
                    )}
                    {linkedBooking.refund_request && (
                      <div>
                        <strong>Refund:</strong> {linkedBooking.refund_request.status} ({formatINR(linkedBooking.refund_request.amount, { alwaysShowPaise: true })})
                      </div>
                    )}
                  </div>
                )}

                {/* Staff ML & PII Metadata */}
                <div style={{ padding: '12px 14px', borderRadius: 'var(--radius-md)', background: 'var(--bg-secondary)', fontSize: '0.82rem', display: 'flex', flexDirection: 'column', gap: '6px' }}>
                  <div>
                    <strong>Category:</strong> {detail.confirmed_category || detail.category}{' '}
                    {typeof detail.confidence === 'number' && `(${(detail.confidence * 100).toFixed(1)}% confidence)`}
                  </div>
                  <div><strong>Sentiment:</strong> {detail.sentiment || 'Neutral'} · <strong>Model:</strong> {detail.model_version || '—'}</div>
                  {detail.summary && <div><strong>Summary:</strong> {detail.summary}</div>}
                  {detail.entities && (
                    <div>
                      <strong>Entities:</strong>{' '}
                      {JSON.stringify(detail.entities)}
                    </div>
                  )}
                </div>

                {/* Sanitized vs Original Text (Staff Only) */}
                <div>
                  <div style={{ fontSize: '0.72rem', fontWeight: 700, color: 'var(--text-dim)', marginBottom: '4px' }}>
                    PII-MASKED TEXT (SENT TO AI)
                  </div>
                  <div style={{ padding: '10px', borderRadius: 'var(--radius-sm)', background: 'var(--bg-secondary)', fontSize: '0.82rem', whiteSpace: 'pre-wrap' }}>
                    {detail.masked_text || '—'}
                  </div>
                </div>

                <div>
                  <div style={{ fontSize: '0.72rem', fontWeight: 700, color: 'var(--text-dim)', marginBottom: '4px' }}>
                    ORIGINAL CUSTOMER DESCRIPTION (STAFF ONLY)
                  </div>
                  <div style={{ padding: '10px', borderRadius: 'var(--radius-sm)', border: '1px solid var(--border-subtle)', fontSize: '0.84rem', whiteSpace: 'pre-wrap' }}>
                    {detail.description}
                  </div>
                </div>

                {/* Valid State Workflow Actions */}
                <div style={{ borderTop: '1px solid var(--border-subtle)', paddingTop: '14px', display: 'flex', flexDirection: 'column', gap: '12px' }}>
                  <div style={{ fontSize: '0.74rem', fontWeight: 700, color: 'var(--text-dim)' }}>WORKFLOW ACTIONS</div>

                  {detail.status === 'Escalated' && (
                    <button
                      type="button"
                      disabled={actionBusy}
                      onClick={() => executeTicketAction((id) => api.acknowledgeTicket(id, {}), 'Escalated incident acknowledged (-> In_Progress).')}
                      className="btn-navy"
                      style={{ background: 'var(--danger)' }}
                    >
                      <AlertTriangle size={15} />
                      <span>Acknowledge Escalated Incident</span>
                    </button>
                  )}

                  {detail.status === 'Manual_Triage' && (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', padding: '12px', borderRadius: 'var(--radius-md)', background: 'var(--warning-soft)', border: '1px solid var(--warning-border)' }}>
                      <div style={{ fontSize: '0.8rem', fontWeight: 700, color: 'var(--warning-text)' }}>Assign Category (Manual_Triage -&gt; Auto_Routed)</div>
                      <select
                        aria-label="Assign category"
                        value={assignCat}
                        onChange={(e) => setAssignCat(e.target.value)}
                        style={{ padding: '8px', borderRadius: 'var(--radius-sm)', border: '1px solid var(--border-medium)', background: 'var(--bg-card)' }}
                      >
                        {TICKET_CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
                      </select>
                      <input
                        type="text"
                        placeholder="Optional assignment reason"
                        value={assignReason}
                        onChange={(e) => setAssignReason(e.target.value)}
                        style={{ padding: '8px', borderRadius: 'var(--radius-sm)', border: '1px solid var(--border-medium)', background: 'var(--bg-card)' }}
                      />
                      <button
                        type="button"
                        disabled={actionBusy}
                        onClick={() => executeTicketAction((id) => api.assignTicketCategory(id, assignCat, assignReason), 'Category assigned (-> Auto_Routed).')}
                        className="btn-navy"
                      >
                        Assign Category
                      </button>
                    </div>
                  )}

                  {detail.status === 'Auto_Routed' && (
                    <button
                      type="button"
                      disabled={actionBusy}
                      onClick={() => executeTicketAction((id) => api.takeTicket(id, {}), 'Ticket claimed (-> In_Progress).')}
                      className="btn-navy"
                    >
                      <UserCheck size={15} />
                      <span>Take Ticket</span>
                    </button>
                  )}

                  {detail.status === 'In_Progress' && (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                      <label htmlFor="staff-reply-box" style={{ fontSize: '0.8rem', fontWeight: 600 }}>
                        Resolution response to customer *
                      </label>
                      <textarea
                        id="staff-reply-box"
                        rows={3}
                        placeholder="Write the customer-facing resolution message..."
                        value={resolveResponse}
                        onChange={(e) => setResolveResponse(e.target.value)}
                        style={{ padding: '9px', borderRadius: 'var(--radius-sm)', border: '1px solid var(--border-medium)', background: 'var(--bg-base)' }}
                      />
                      <input
                        type="text"
                        placeholder="Internal resolution note (optional)"
                        value={resolveNote}
                        onChange={(e) => setResolveNote(e.target.value)}
                        style={{ padding: '8px', borderRadius: 'var(--radius-sm)', border: '1px solid var(--border-medium)', background: 'var(--bg-base)' }}
                      />
                      <button
                        type="button"
                        disabled={actionBusy || !resolveResponse.trim()}
                        onClick={() =>
                          executeTicketAction(
                            (id) => api.resolveTicket(id, { staff_response: resolveResponse.trim(), note: resolveNote.trim() || undefined }),
                            'Ticket resolved.'
                          ).then((ok) => {
                            if (ok) {
                              setResolveResponse('');
                              setResolveNote('');
                            }
                          })
                        }
                        className="btn-navy"
                        style={{ background: 'var(--teal-primary)' }}
                      >
                        <Send size={15} />
                        <span>Resolve Ticket</span>
                      </button>
                    </div>
                  )}

                  {detail.status === 'Resolved' && (
                    <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
                      <button
                        type="button"
                        disabled={actionBusy}
                        onClick={() => executeTicketAction((id) => api.closeTicket(id, {}), 'Ticket closed.')}
                        className="btn-navy"
                        style={{ flex: 1 }}
                      >
                        <CheckCircle2 size={15} />
                        <span>Close Ticket</span>
                      </button>
                      <button
                        type="button"
                        disabled={actionBusy}
                        onClick={() => executeTicketAction((id) => api.reopenTicket(id, {}), 'Ticket reopened (-> In_Progress).')}
                        className="btn-outline"
                        style={{ flex: 1 }}
                      >
                        <RotateCcw size={15} />
                        <span>Reopen</span>
                      </button>
                    </div>
                  )}

                  {/* Category Correction available in any open state */}
                  {openStatesForCorrection.includes(detail.status) && (
                    <div style={{ paddingTop: '10px', borderTop: '1px dashed var(--border-subtle)', display: 'flex', flexDirection: 'column', gap: '8px' }}>
                      <div style={{ fontSize: '0.76rem', fontWeight: 700, color: 'var(--text-muted)' }}>
                        Correct ML Category (Logs Feedback)
                      </div>
                      <div style={{ display: 'flex', gap: '8px' }}>
                        <select
                          aria-label="Correct category"
                          value={correctCat}
                          onChange={(e) => setCorrectCat(e.target.value)}
                          style={{ flex: 1, padding: '7px', borderRadius: 'var(--radius-sm)', border: '1px solid var(--border-medium)', background: 'var(--bg-base)', fontSize: '0.82rem' }}
                        >
                          {TICKET_CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
                        </select>
                        <button
                          type="button"
                          disabled={actionBusy}
                          onClick={() => executeTicketAction((id) => api.correctTicketCategory(id, correctCat, correctReason), 'Category corrected.')}
                          className="btn-outline"
                          style={{ padding: '7px 12px', fontSize: '0.82rem' }}
                        >
                          Correct
                        </button>
                      </div>
                      <input
                        type="text"
                        placeholder="Correction reason (optional)"
                        value={correctReason}
                        onChange={(e) => setCorrectReason(e.target.value)}
                        style={{ padding: '7px 10px', borderRadius: 'var(--radius-sm)', border: '1px solid var(--border-medium)', background: 'var(--bg-base)', fontSize: '0.82rem' }}
                      />
                    </div>
                  )}
                </div>

                {/* Transitions & Activities Audit Trail */}
                <div style={{ borderTop: '1px solid var(--border-subtle)', paddingTop: '14px' }}>
                  <div style={{ fontSize: '0.74rem', fontWeight: 700, color: 'var(--text-dim)', marginBottom: '8px' }}>
                    AUDIT TIMELINE
                  </div>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', maxHeight: '220px', overflowY: 'auto' }}>
                    {(detail.activities || []).map((act) => (
                      <div key={act.id} style={{ fontSize: '0.78rem', padding: '8px 10px', borderRadius: 'var(--radius-sm)', background: 'var(--bg-secondary)' }}>
                        <div style={{ fontWeight: 700 }}>{act.action} · {act.actor_name}</div>
                        {act.note && <div style={{ color: 'var(--text-muted)' }}>{act.note}</div>}
                        <div style={{ fontSize: '0.7rem', color: 'var(--text-dim)' }}>{formatISTDateTime(act.created_at)}</div>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            )}
          </aside>
        </div>
      </div>
    </div>
  );
}
