import React, { useState } from 'react';
import { NavLink, useNavigate } from 'react-router-dom';
import {
  LayoutDashboard,
  Users,
  Film,
  Monitor,
  CalendarClock,
  IndianRupee,
  CreditCard,
  RotateCcw,
  Tag,
  UserCheck,
  Headphones,
  History,
  Sun,
  Moon,
  LogOut,
  ExternalLink,
  Menu,
  X,
  ShieldCheck,
  Building2,
  QrCode,
  Ticket,
  SlidersHorizontal,
  Bell,
} from 'lucide-react';
import { adminApi } from '../services/api';
import { useAuth } from '../contexts/AuthContext';
import { useTheme } from '../contexts/ThemeContext';
import { ROLES, SUPER_ADMIN_ROLES } from '../utils/formatters';

const ALL_ADMINS = [...SUPER_ADMIN_ROLES, ROLES.THEATER_ADMIN];
const OPERATORS = [...ALL_ADMINS, ROLES.THEATER_MANAGER];
const BOOKERS = [...OPERATORS, ROLES.BOOKING_STAFF];
const VALIDATORS = [...BOOKERS, ROLES.TICKET_VALIDATOR];

const NAV_GROUPS = [
  {
    label: 'Overview',
    items: [
      { to: '/', label: 'Dashboard & Analytics', icon: LayoutDashboard, end: true, roles: OPERATORS },
      { to: '/theater-profile', label: 'Theater Profile', icon: Building2, roles: OPERATORS },
      { to: '/theater-ops', label: 'Policies & Closing', icon: SlidersHorizontal, roles: OPERATORS },
    ],
  },
  {
    label: 'Box Office & Entry',
    items: [
      { to: '/counter-booking', label: 'Counter Booking', icon: Ticket, roles: BOOKERS },
      { to: '/qr-validator', label: 'QR Ticket Validator', icon: QrCode, roles: VALIDATORS },
    ],
  },
  {
    label: 'Cinema Operations',
    items: [
      { to: '/movies', label: 'Movie Management', icon: Film, roles: OPERATORS },
      { to: '/screens', label: 'Screens & Seats', icon: Monitor, roles: OPERATORS },
      { to: '/shows', label: 'Show Management', icon: CalendarClock, roles: OPERATORS },
      { to: '/pricing', label: 'Pricing Management', icon: IndianRupee, roles: ALL_ADMINS },
    ],
  },
  {
    label: 'Commerce & Finance',
    items: [
      { to: '/bookings', label: 'Bookings & Payments', icon: CreditCard, roles: BOOKERS },
      { to: '/refunds', label: 'Refund Management', icon: RotateCcw, roles: OPERATORS },
      { to: '/discounts', label: 'Discounts & Coupons', icon: Tag, roles: OPERATORS },
    ],
  },
  {
    label: 'People & Support',
    items: [
      { to: '/staff', label: 'Staff Management', icon: Users, roles: ALL_ADMINS },
      { to: '/customers', label: 'Customer Management', icon: UserCheck, roles: ALL_ADMINS },
      { to: '/tickets', label: 'Support Tickets', icon: Headphones, roles: OPERATORS },
    ],
  },
  {
    label: 'Super Admin',
    items: [
      { to: '/platform', label: 'Platform Control', icon: ShieldCheck, roles: SUPER_ADMIN_ROLES },
    ],
  },
  {
    label: 'Governance',
    items: [{ to: '/activity-logs', label: 'Activity Logs', icon: History, roles: OPERATORS }],
  },
];

export default function AdminLayout({ children }) {
  const { user, myTheater, isSuperAdmin, logout } = useAuth();
  const { theme, toggleTheme } = useTheme();
  const navigate = useNavigate();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const [notifData, setNotifData] = useState({ unread_count: 0, items: [] });

  React.useEffect(() => {
    if (!user) return;
    adminApi.getNotifications().then(setNotifData).catch(() => {});
  }, [user, notifOpen]);

  const handleLogout = async () => {
    const goSuper = isSuperAdmin;
    await logout();
    navigate(goSuper ? '/super-admin-login' : '/theater-login');
  };

  const customerUrl = import.meta.env.VITE_CUSTOMER_APP_URL || 'http://localhost:5173';

  return (
    <div style={{ display: 'flex', minHeight: '100vh', background: 'var(--bg-base)' }}>
      {/* Sidebar */}
      <aside
        style={{
          width: '264px',
          flexShrink: 0,
          background: 'var(--bg-sidebar)',
          color: '#e2e8f0',
          display: 'flex',
          flexDirection: 'column',
          borderRight: '1px solid rgba(255,255,255,0.08)',
          position: 'sticky',
          top: 0,
          height: '100vh',
          overflowY: 'auto',
        }}
        className={`admin-sidebar-desktop${mobileMenuOpen ? ' open' : ''}`}
      >
        <div style={{ padding: '20px 18px', borderBottom: '1px solid rgba(255,255,255,0.08)' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
            <div
              style={{
                width: '34px',
                height: '34px',
                borderRadius: '10px',
                background: myTheater?.brand_color || 'var(--teal-primary)',
                display: 'grid',
                placeItems: 'center',
                color: '#ffffff',
                fontWeight: 800,
              }}
            >
              <ShieldCheck size={18} />
            </div>
            <div>
              <div style={{ fontFamily: 'var(--font-display)', fontWeight: 800, fontSize: '1.08rem', color: '#ffffff' }}>
                {isSuperAdmin ? 'SmartTheater' : (myTheater?.name || 'SmartTheater')}
              </div>
              <div style={{ fontSize: '0.72rem', color: '#94a3b8', letterSpacing: '0.06em', textTransform: 'uppercase' }}>
                {isSuperAdmin ? 'Super Admin Platform' : (myTheater ? `${myTheater.city} · Theater Portal` : 'Theater Portal')}
              </div>
            </div>
          </div>
        </div>

        <nav style={{ flex: 1, padding: '14px 12px', display: 'flex', flexDirection: 'column', gap: '18px' }}>
          {NAV_GROUPS.map((group) => {
            const visibleItems = group.items.filter((item) => !item.roles || item.roles.includes(user?.role));
            if (visibleItems.length === 0) return null;
            return (
            <div key={group.label}>
              <div
                style={{
                  fontSize: '0.68rem',
                  fontWeight: 700,
                  textTransform: 'uppercase',
                  letterSpacing: '0.08em',
                  color: '#64748b',
                  padding: '0 10px 6px',
                }}
              >
                {group.label}
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '3px' }}>
                {visibleItems.map((item) => {
                  const Icon = item.icon;
                  return (
                    <NavLink
                      key={item.to}
                      to={item.to}
                      end={item.end}
                      onClick={() => setMobileMenuOpen(false)}
                      style={({ isActive }) => ({
                        display: 'flex',
                        alignItems: 'center',
                        gap: '10px',
                        padding: '9px 12px',
                        borderRadius: '8px',
                        fontSize: '0.85rem',
                        fontWeight: isActive ? 700 : 500,
                        background: isActive ? 'var(--bg-sidebar-active)' : 'transparent',
                        color: isActive ? '#ffffff' : '#cbd5e1',
                      })}
                    >
                      <Icon size={16} />
                      <span>{item.label}</span>
                    </NavLink>
                  );
                })}
              </div>
            </div>
            );
          })}
        </nav>

        <div style={{ padding: '14px 16px', borderTop: '1px solid rgba(255,255,255,0.08)', fontSize: '0.78rem' }}>
          <div style={{ fontWeight: 700, color: '#ffffff' }}>{user?.full_name}</div>
          <div style={{ color: '#94a3b8', fontSize: '0.74rem', marginBottom: '10px' }}>{user?.email}</div>
          <a
            href={customerUrl}
            target="_blank"
            rel="noreferrer"
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '6px',
              color: '#5eead4',
              fontSize: '0.78rem',
              fontWeight: 600,
            }}
          >
            <span>Open Customer Portal</span>
            <ExternalLink size={12} />
          </a>
        </div>
      </aside>

      {/* Main Content Area */}
      <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column' }}>
        <header
          style={{
            position: 'sticky',
            top: 0,
            zIndex: 100,
            background: 'var(--bg-card)',
            borderBottom: '1px solid var(--border-subtle)',
            padding: '12px 24px',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: '12px',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
            <button
              type="button"
              aria-label="Toggle navigation menu"
              onClick={() => setMobileMenuOpen((v) => !v)}
              style={{ display: 'none' }}
              className="admin-mobile-menu-btn"
            >
              {mobileMenuOpen ? <X size={20} /> : <Menu size={20} />}
            </button>
            <span className="badge-pill badge-teal">{user?.role || 'Administrator'}</span>
            <span style={{ fontSize: '0.84rem', color: 'var(--text-muted)' }}>
              {isSuperAdmin ? 'Platform-Wide Access' : (myTheater?.name || 'Theater-Isolated Workspace')}
            </span>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: '10px', position: 'relative' }}>
            <button
              type="button"
              onClick={() => setNotifOpen((v) => !v)}
              className="btn-outline"
              style={{ padding: '7px 10px', fontSize: '0.8rem', position: 'relative' }}
              aria-label="Notifications"
            >
              <Bell size={15} />
              {notifData.unread_count > 0 && (
                <span style={{ position: 'absolute', top: '-5px', right: '-5px', background: 'var(--teal-primary)', color: '#fff', borderRadius: '999px', fontSize: '0.65rem', fontWeight: 800, padding: '1px 5px' }}>
                  {notifData.unread_count}
                </span>
              )}
            </button>

            {notifOpen && (
              <div className="card" style={{ position: 'absolute', top: '115%', right: 0, width: '310px', maxWidth: 'calc(100vw - 32px)', maxHeight: '320px', overflowY: 'auto', padding: '12px', zIndex: 260, boxShadow: 'var(--shadow-lg)' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
                  <strong style={{ fontSize: '0.84rem' }}>Notifications ({notifData.unread_count})</strong>
                  {notifData.unread_count > 0 && (
                    <button
                      type="button"
                      onClick={async () => {
                        await adminApi.markAllNotificationsRead().catch(() => {});
                        adminApi.getNotifications().then(setNotifData).catch(() => {});
                      }}
                      style={{ fontSize: '0.72rem', color: 'var(--teal-primary)', fontWeight: 700 }}
                    >
                      Mark all read
                    </button>
                  )}
                </div>
                {(notifData.items || []).length === 0 ? (
                  <div style={{ fontSize: '0.8rem', color: 'var(--text-muted)', padding: '10px 0' }}>All caught up!</div>
                ) : (
                  notifData.items.slice(0, 10).map((n) => (
                    <div key={n.id} style={{ padding: '8px 0', borderBottom: '1px solid var(--border-subtle)', opacity: n.is_read ? 0.65 : 1, fontSize: '0.78rem' }}>
                      <div style={{ fontWeight: 700 }}>{n.title}</div>
                      <div style={{ color: 'var(--text-muted)' }}>{n.message}</div>
                    </div>
                  ))
                )}
              </div>
            )}
            <button
              type="button"
              onClick={toggleTheme}
              className="btn-outline"
              style={{ padding: '7px 11px', fontSize: '0.8rem' }}
              aria-label="Toggle color theme"
            >
              {theme === 'dark' ? <Sun size={15} /> : <Moon size={15} />}
              <span>{theme === 'dark' ? 'Light' : 'Dark'}</span>
            </button>

            <button
              type="button"
              onClick={handleLogout}
              className="btn-outline"
              style={{ padding: '7px 12px', fontSize: '0.8rem', color: 'var(--danger-text)', borderColor: 'var(--danger-border)' }}
            >
              <LogOut size={14} />
              <span>Sign out</span>
            </button>
          </div>
        </header>

        <main style={{ padding: '24px', flex: 1, maxWidth: '1400px', width: '100%', margin: '0 auto' }}>
          {children}
        </main>
      </div>
    </div>
  );
}

