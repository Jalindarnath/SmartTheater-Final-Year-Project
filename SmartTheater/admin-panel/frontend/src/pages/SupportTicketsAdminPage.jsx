import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Search,
  RefreshCw,
  Wifi,
  WifiOff,
  AlertTriangle,
  AlertCircle,
  CheckCircle2,
  UserCheck,
  Send,
  RotateCcw,
} from 'lucide-react';
import { adminApi, buildWebSocketUrl, getStoredToken } from '../services/api';
import {
  ROLES,
  TICKET_CATEGORIES,
  TICKET_PRIORITIES,
  TICKET_STATES,
  STAFF_DEPARTMENTS,
  formatISTDateTime,
  formatSlaRemaining,
} from '../utils/formatters';
import Pagination from '../components/Pagination';

export default function SupportTicketsAdminPage() {
  const [tickets, setTickets] = useState([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [staffMembers, setStaffMembers] = useState([]);

  const [statusFilter, setStatusFilter] = useState('');
  const [priorityFilter, setPriorityFilter] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('');
  const [departmentFilter, setDepartmentFilter] = useState('');
  const [searchInput, setSearchInput] = useState('');
  const [searchQuery, setSearchQuery] = useState('');

  const [selectedId, setSelectedId] = useState(null);
  const selectedIdRef = useRef(null);
  selectedIdRef.current = selectedId;
  const [detail, setDetail] = useState(null);
  const [loadingQueue, setLoadingQueue] = useState(true);
  const [loadingDetail, setLoadingDetail] = useState(false);

  const [assigneeId, setAssigneeId] = useState('');
  const [correctCat, setCorrectCat] = useState(TICKET_CATEGORIES[0]);
  const [resolveReply, setResolveReply] = useState('');
  const [wsConnected, setWsConnected] = useState(false);
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [statusMsg, setStatusMsg] = useState('');

  const loadQueue = useCallback(async () => {
    setLoadingQueue(true);
    setErrorMsg('');
    try {
      const res = await adminApi.getTickets({
        status: statusFilter || undefined,
        priority: priorityFilter || undefined,
        category: categoryFilter || undefined,
        department: departmentFilter || undefined,
        search: searchQuery || undefined,
        page,
        page_size: 20,
      });
      const rows = Array.isArray(res.items) ? res.items : [];
      setTickets(rows);
      setTotal(res.total || 0);
      if (rows.length > 0 && (!selectedIdRef.current || !rows.some((r) => r.id === selectedIdRef.current))) {
        setSelectedId(rows[0].id);
      } else if (rows.length === 0) {
        setSelectedId(null);
        setDetail(null);
      }
    } catch (err) {
      setErrorMsg(err.message || 'Unable to load support queue.');
    } finally {
      setLoadingQueue(false);
    }
  }, [statusFilter, priorityFilter, categoryFilter, departmentFilter, searchQuery, page]);

  const loadDetail = useCallback(async (id) => {
    if (!id) {
      setDetail(null);
      return;
    }
    setLoadingDetail(true);
    try {
      const full = await adminApi.getTicketDetail(id);
      setDetail(full);
      setAssigneeId(full.assigned_staff_id || '');
      setCorrectCat(full.confirmed_category || full.category || TICKET_CATEGORIES[0]);
    } catch (err) {
      setErrorMsg(err.message || 'Unable to load ticket details.');
    } finally {
      setLoadingDetail(false);
    }
  }, []);

  useEffect(() => {
    adminApi
      .getStaff({ page: 1, page_size: 100 })
      .then((res) => {
        const allowed = new Set([
          ROLES.SUPPORT_STAFF,
          ROLES.ADMINISTRATOR,
          'Super Admin',
          'Theater Admin',
          'Theater Manager',
        ]);
        const list = (res.items || []).filter((u) => allowed.has(u.role));
        setStaffMembers(list);
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    loadQueue();
  }, [loadQueue]);

  useEffect(() => {
    if (selectedId) loadDetail(selectedId);
  }, [selectedId, loadDetail]);

  // Live WebSocket feed + fallback polling
  useEffect(() => {
    const tok = getStoredToken();
    if (!tok) return undefined;
    let disposed = false;
    let ws = null;
    let reconnectTimer = null;
    let backoffMs = 1500;

    const connect = () => {
      if (disposed) return;
      try {
        ws = new WebSocket(buildWebSocketUrl(`/ws/staff/tickets?token=${encodeURIComponent(tok)}`));
        ws.onopen = () => {
          backoffMs = 1500;
          setWsConnected(true);
        };
        ws.onmessage = (evt) => {
          try {
            const msg = JSON.parse(evt.data);
            if (msg.event === 'ticket.created' || msg.event === 'ticket.safety_escalated' || msg.event === 'ticket.updated') {
              loadQueue();
              if (selectedIdRef.current && msg.ticket_id === selectedIdRef.current) {
                loadDetail(selectedIdRef.current);
              }
            }
          } catch {
            // Ignore ping/text
          }
        };
        ws.onclose = (evt) => {
          setWsConnected(false);
          if (!disposed && evt?.code !== 1008) {
            reconnectTimer = setTimeout(() => {
              backoffMs = Math.min(30_000, backoffMs * 2);
              connect();
            }, backoffMs);
          }
        };
      } catch {
        setWsConnected(false);
      }
    };
    connect();
    const pollId = setInterval(() => {
      loadQueue();
    }, 30_000);
    return () => {
      disposed = true;
      clearTimeout(reconnectTimer);
      clearInterval(pollId);
      if (ws) ws.close();
    };
  }, [loadQueue, loadDetail]);

  const runAction = async (fn, msg) => {
    if (!detail) return;
    setBusy(true);
    setErrorMsg('');
    setStatusMsg('');
    try {
      const upd = await fn(detail.id);
      setDetail(upd);
      setStatusMsg(msg);
      await loadQueue();
      return true;
    } catch (err) {
      setErrorMsg(err.message || 'Ticket action failed.');
      await loadDetail(detail.id);
      return false;
    } finally {
      setBusy(false);
    }
  };

  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: '16px', marginBottom: '20px' }}>
        <div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '4px' }}>
            <h1 style={{ fontSize: '1.85rem', fontWeight: 800 }}>Support Ticket Management</h1>
            <span className={`badge-pill ${wsConnected ? 'badge-success' : 'badge-warning'}`}>
              {wsConnected ? <Wifi size={12} /> : <WifiOff size={12} />}
              <span>{wsConnected ? 'Live' : 'Reconnecting'}</span>
            </span>
          </div>
          <p style={{ color: 'var(--text-muted)', fontSize: '0.88rem', margin: 0 }}>
            Admin triage oversight: inspect AI classification/entities, reassign staff, override categories, and manage SLA escalations.
          </p>
        </div>
        <button type="button" onClick={loadQueue} className="btn-outline">
          <RefreshCw size={14} />
          <span>Refresh</span>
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
          style={{ display: 'flex', alignItems: 'center', gap: '8px', flex: '1 1 200px', background: 'var(--bg-secondary)', borderRadius: 'var(--radius-md)', padding: '7px 12px' }}
        >
          <Search size={15} color="var(--text-muted)" />
          <input
            type="text"
            placeholder="Search reference, subject, text..."
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            style={{ border: 'none', background: 'transparent', outline: 'none', width: '100%', fontSize: '0.85rem' }}
          />
        </form>

        <select value={statusFilter} onChange={(e) => { setStatusFilter(e.target.value); setPage(1); }} className="input-field" style={{ width: 'auto' }}>
          <option value="">All Statuses</option>
          {TICKET_STATES.map((s) => <option key={s} value={s}>{s}</option>)}
        </select>

        <select value={priorityFilter} onChange={(e) => { setPriorityFilter(e.target.value); setPage(1); }} className="input-field" style={{ width: 'auto' }}>
          <option value="">All Priorities</option>
          {TICKET_PRIORITIES.map((p) => <option key={p} value={p}>{p}</option>)}
        </select>

        <select value={categoryFilter} onChange={(e) => { setCategoryFilter(e.target.value); setPage(1); }} className="input-field" style={{ width: 'auto' }}>
          <option value="">All Categories</option>
          {TICKET_CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
        </select>

        <select value={departmentFilter} onChange={(e) => { setDepartmentFilter(e.target.value); setPage(1); }} className="input-field" style={{ width: 'auto' }}>
          <option value="">All Departments</option>
          {STAFF_DEPARTMENTS.map((d) => <option key={d} value={d}>{d}</option>)}
        </select>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'minmax(320px, 1.05fr) minmax(340px, 1fr)', gap: '18px', alignItems: 'start' }}>
        <div className="card" style={{ padding: '14px' }}>
          {loadingQueue ? (
            <div style={{ padding: '32px', textAlign: 'center', color: 'var(--text-muted)' }}>Loading ticket queue…</div>
          ) : tickets.length === 0 ? (
            <div style={{ padding: '32px', textAlign: 'center', color: 'var(--text-muted)' }}>No tickets match your filter.</div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
              {tickets.map((t) => {
                const selected = t.id === selectedId;
                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setSelectedId(t.id)}
                    style={{
                      textAlign: 'left',
                      padding: '12px 14px',
                      borderRadius: '10px',
                      border: selected ? '1.5px solid var(--teal-primary)' : '1px solid var(--border-subtle)',
                      background: selected ? 'var(--teal-soft)' : 'var(--bg-base)',
                    }}
                  >
                    <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', alignItems: 'center', marginBottom: '4px' }}>
                      <strong style={{ fontSize: '0.84rem' }}>{t.reference}</strong>
                      <span className={`badge-pill ${t.priority === 'P1-CRITICAL' ? 'badge-danger' : 'badge-neutral'}`}>{t.priority}</span>
                      <span className="badge-pill badge-teal">{t.status}</span>
                      {t.sla_breached && <span className="badge-pill badge-danger">SLA BREACHED</span>}
                    </div>
                    <div style={{ fontWeight: 700, fontSize: '0.9rem' }}>{t.subject}</div>
                    <div style={{ fontSize: '0.76rem', color: 'var(--text-muted)', marginTop: '3px' }}>
                      {t.confirmed_category || t.category} · {t.assigned_department} · {formatSlaRemaining(t.sla_due_at, t.status)}
                    </div>
                  </button>
                );
              })}
              <Pagination page={page} pageSize={20} total={total} onPageChange={setPage} />
            </div>
          )}
        </div>

        <aside className="card" style={{ padding: '20px', position: 'sticky', top: '80px' }}>
          {!selectedId || loadingDetail || !detail ? (
            <div style={{ padding: '28px', textAlign: 'center', color: 'var(--text-muted)' }}>
              {loadingDetail ? 'Loading ticket detail…' : 'Select a ticket to inspect & manage.'}
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
              <div>
                <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', marginBottom: '6px' }}>
                  <strong>{detail.reference}</strong>
                  <span className="badge-pill badge-teal">{detail.status}</span>
                  <span className={`badge-pill ${detail.priority === 'P1-CRITICAL' ? 'badge-danger' : 'badge-neutral'}`}>{detail.priority}</span>
                </div>
                <h2 style={{ fontSize: '1.15rem', fontWeight: 800 }}>{detail.subject}</h2>
                <div style={{ fontSize: '0.78rem', color: 'var(--text-muted)' }}>
                  {detail.customer_name} ({detail.customer_email || '—'}) · Dept: {detail.assigned_department}
                </div>
                <div style={{ fontSize: '0.76rem', color: 'var(--text-dim)' }}>
                  SLA Due: {formatISTDateTime(detail.sla_due_at, { showZone: true })}
                </div>
              </div>

              <div style={{ padding: '10px 12px', borderRadius: '8px', background: 'var(--bg-secondary)', fontSize: '0.8rem' }}>
                <div><strong>Description:</strong> {detail.description}</div>
                {detail.masked_text && <div style={{ marginTop: '6px', color: 'var(--text-muted)' }}><strong>Masked AI Input:</strong> {detail.masked_text}</div>}
                <div style={{ marginTop: '6px' }}>
                  <strong>Confidence:</strong> {detail.confidence != null ? `${(detail.confidence * 100).toFixed(1)}%` : '—'} · <strong>Sentiment:</strong> {detail.sentiment || '—'}
                </div>
              </div>

              {/* Admin Staff Assignment */}
              <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
                <select aria-label="Assign staff member" value={assigneeId} onChange={(e) => setAssigneeId(e.target.value)} className="input-field">
                  <option value="">Unassigned</option>
                  {staffMembers.map((s) => (
                    <option key={s.id} value={s.id}>{s.full_name} ({s.role})</option>
                  ))}
                </select>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => runAction((id) => adminApi.updateTicket(id, { assigned_staff_id: assigneeId, note: assigneeId ? 'Assigned by Administrator' : 'Unassigned by Administrator' }), assigneeId ? 'Updated ticket assignee.' : 'Ticket unassigned.')}
                  className="btn-outline"
                >
                  {assigneeId ? 'Assign Staff' : 'Unassign'}
                </button>
              </div>

              {/* State workflow actions */}
              <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                {detail.status === 'Escalated' && (
                  <button type="button" disabled={busy} onClick={() => runAction((id) => adminApi.acknowledgeTicket(id, {}), 'Escalated ticket acknowledged.')} className="btn-navy" style={{ background: 'var(--danger)' }}>
                    <AlertTriangle size={14} />
                    <span>Acknowledge Escalated</span>
                  </button>
                )}
                {detail.status === 'Auto_Routed' && (
                  <button type="button" disabled={busy} onClick={() => runAction((id) => adminApi.takeTicket(id, {}), 'Ticket moved to In_Progress.')} className="btn-navy">
                    <UserCheck size={14} />
                    <span>Take Ticket</span>
                  </button>
                )}
                {detail.status === 'Manual_Triage' && (
                  <button type="button" disabled={busy} onClick={() => runAction((id) => adminApi.assignTicketCategory(id, correctCat, 'Admin assigned category'), 'Assigned category (-> Auto_Routed).')} className="btn-teal">
                    Assign Category ({correctCat})
                  </button>
                )}
                {detail.status === 'Resolved' && (
                  <>
                    <button type="button" disabled={busy} onClick={() => runAction((id) => adminApi.closeTicket(id, {}), 'Ticket closed.')} className="btn-navy">Close Ticket</button>
                    <button type="button" disabled={busy} onClick={() => runAction((id) => adminApi.reopenTicket(id, {}), 'Ticket reopened.')} className="btn-outline">
                      <RotateCcw size={14} />
                      <span>Reopen</span>
                    </button>
                  </>
                )}
              </div>

              {detail.status === 'In_Progress' && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                  <textarea rows={2} placeholder="Write customer-facing resolution..." value={resolveReply} onChange={(e) => setResolveReply(e.target.value)} className="input-field" />
                  <button
                    type="button"
                    disabled={busy || !resolveReply.trim()}
                    onClick={() => runAction((id) => adminApi.resolveTicket(id, { staff_response: resolveReply.trim() }), 'Ticket resolved.').then((ok) => { if (ok) setResolveReply(''); })}
                    className="btn-teal"
                  >
                    <Send size={14} />
                    <span>Resolve Ticket</span>
                  </button>
                </div>
              )}

              {detail.status !== 'Closed' && (
                <div style={{ display: 'flex', gap: '8px', alignItems: 'center', borderTop: '1px solid var(--border-subtle)', paddingTop: '10px' }}>
                  <select aria-label="Override category" value={correctCat} onChange={(e) => setCorrectCat(e.target.value)} className="input-field">
                    {TICKET_CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
                  </select>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => runAction((id) => adminApi.correctTicketCategory(id, correctCat, 'Admin category correction'), 'Updated category & recorded FeedbackLog.')}
                    className="btn-outline"
                  >
                    Correct Category
                  </button>
                </div>
              )}
            </div>
          )}
        </aside>
      </div>
    </div>
  );
}

