import React, { useCallback, useEffect, useState } from 'react';
import { Search, RefreshCw, AlertCircle, History } from 'lucide-react';
import { adminApi } from '../services/api';
import { ROLES, formatISTDateTime } from '../utils/formatters';
import Pagination from '../components/Pagination';

const ENTITY_TYPES = [
  'user',
  'customer',
  'movie',
  'theater',
  'screen',
  'seat',
  'show',
  'show_seat',
  'booking',
  'refund_request',
  'discount_code',
  'support_ticket',
  'rules_config',
  'ml_model',
];

export default function ActivityLogsPage() {
  const [entityType, setEntityType] = useState('');
  const [actorRole, setActorRole] = useState('');
  const [searchInput, setSearchInput] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [page, setPage] = useState(1);

  const [logs, setLogs] = useState([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState('');

  const loadLogs = useCallback(async () => {
    setLoading(true);
    setErrorMsg('');
    try {
      const res = await adminApi.getActivityLogs({
        entity_type: entityType || undefined,
        actor_role: actorRole || undefined,
        search: searchQuery || undefined,
        page,
        page_size: 30,
      });
      setLogs(Array.isArray(res.items) ? res.items : []);
      setTotal(res.total || 0);
    } catch (err) {
      setErrorMsg(err.message || 'Unable to load activity logs.');
    } finally {
      setLoading(false);
    }
  }, [entityType, actorRole, searchQuery, page]);

  useEffect(() => {
    loadLogs();
  }, [loadLogs]);

  return (
    <div>
      <div style={{ marginBottom: '20px' }}>
        <h1 style={{ fontSize: '1.85rem', fontWeight: 800, marginBottom: '4px' }}>Activity Logs</h1>
        <p style={{ color: 'var(--text-muted)', fontSize: '0.88rem', margin: 0 }}>
          Immutable PostgreSQL audit trail across Staff, Customer, Movie, Screen, Show, Pricing, Refund, Discount, Support, and ML Rule actions.
        </p>
      </div>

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
            placeholder="Search actor, action, summary, entity ID..."
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            style={{ border: 'none', background: 'transparent', outline: 'none', width: '100%', fontSize: '0.85rem' }}
          />
        </form>

        <select aria-label="Filter entity type" value={entityType} onChange={(e) => { setEntityType(e.target.value); setPage(1); }} className="input-field" style={{ width: 'auto' }}>
          <option value="">All Entities</option>
          {ENTITY_TYPES.map((t) => <option key={t} value={t}>{t}</option>)}
        </select>

        <select aria-label="Filter actor role" value={actorRole} onChange={(e) => { setActorRole(e.target.value); setPage(1); }} className="input-field" style={{ width: 'auto' }}>
          <option value="">All Roles</option>
          <option value={ROLES.ADMINISTRATOR}>Administrator</option>
          <option value={ROLES.SUPPORT_STAFF}>Support Staff</option>
          <option value={ROLES.CUSTOMER}>Customer</option>
        </select>

        <button type="button" onClick={loadLogs} className="btn-outline">
          <RefreshCw size={14} />
          <span>Refresh</span>
        </button>
      </div>

      <div className="card" style={{ padding: '16px' }}>
        {loading ? (
          <div style={{ padding: '36px', textAlign: 'center', color: 'var(--text-muted)' }}>Loading audit logs…</div>
        ) : logs.length === 0 ? (
          <div style={{ padding: '36px', textAlign: 'center', color: 'var(--text-muted)' }}>
            <History size={28} style={{ marginBottom: '8px', opacity: 0.5 }} />
            <div>No activity logs recorded for this filter yet.</div>
          </div>
        ) : (
          <div className="admin-table-wrap">
            <table className="admin-table">
              <thead>
                <tr>
                  <th>Timestamp (IST)</th>
                  <th>Actor</th>
                  <th>Action & Entity</th>
                  <th>Summary</th>
                  <th>Details</th>
                </tr>
              </thead>
              <tbody>
                {logs.map((l) => (
                  <tr key={l.id}>
                    <td style={{ fontSize: '0.76rem', color: 'var(--text-muted)', whiteSpace: 'nowrap' }}>
                      {formatISTDateTime(l.created_at)}
                    </td>
                    <td>
                      <div style={{ fontWeight: 700 }}>{l.actor_name || 'System'}</div>
                      <div style={{ fontSize: '0.74rem', color: 'var(--text-muted)' }}>{l.actor_role || '—'}</div>
                    </td>
                    <td>
                      <span className="badge-pill badge-teal">{l.action}</span>
                      <div style={{ fontSize: '0.74rem', color: 'var(--text-muted)', marginTop: '3px' }}>
                        {l.entity_type} {l.entity_id ? `· ${l.entity_id.slice(0, 8)}` : ''}
                      </div>
                    </td>
                    <td style={{ fontSize: '0.84rem' }}>{l.summary}</td>
                    <td style={{ fontSize: '0.74rem', color: 'var(--text-muted)', maxWidth: '240px' }}>
                      {l.details ? <code>{JSON.stringify(l.details)}</code> : '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <Pagination page={page} pageSize={30} total={total} onPageChange={setPage} />
      </div>
    </div>
  );
}

