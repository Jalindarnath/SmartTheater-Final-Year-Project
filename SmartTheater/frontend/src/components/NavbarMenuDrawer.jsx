import React, { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import {
  X,
  Film,
  Ticket,
  Headphones,
  UserCog,
  MapPin,
  Settings,
  Sun,
  Moon,
  Laptop,
  LayoutDashboard,
  ShieldCheck,
  LogOut,
  LogIn,
  UserPlus,
  ChevronDown,
  ChevronUp,
  RotateCcw,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { useTheme } from '../contexts/ThemeContext';
import { useCity } from '../contexts/CityContext';
import { ROLES } from '../utils/formatters';

export default function NavbarMenuDrawer({ open, onClose }) {
  const { user, logout, switchPersona, DEV_PERSONAS } = useAuth();
  const { themePreference, resolvedTheme, setThemeMode } = useTheme();
  const { currentCity, openCityModal } = useCity();
  const location = useLocation();
  const navigate = useNavigate();

  const [settingsExpanded, setSettingsExpanded] = useState(true);

  useEffect(() => {
    if (!open) return undefined;
    const onKeyDown = (e) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const isStaff = user?.role === ROLES.SUPPORT_STAFF || user?.role === ROLES.ADMINISTRATOR;
  const isAdmin = user?.role === ROLES.ADMINISTRATOR;
  const adminPanelUrl = import.meta.env.VITE_ADMIN_PANEL_URL || 'http://localhost:5174';

  const isActive = (path) => {
    if (path === '/movies') return location.pathname === '/' || location.pathname === '/movies';
    return location.pathname === path || (path !== '/' && location.pathname.startsWith(path));
  };

  const navItemStyle = (active) => ({
    display: 'flex',
    alignItems: 'center',
    gap: '12px',
    width: '100%',
    padding: '10px 14px',
    borderRadius: 'var(--radius-md)',
    fontSize: '0.92rem',
    fontWeight: active ? 700 : 500,
    color: active ? 'var(--teal-primary)' : 'var(--text-main)',
    background: active ? 'var(--teal-soft)' : 'transparent',
    textAlign: 'left',
    textDecoration: 'none',
    transition: 'background-color 0.15s ease',
  });

  const handleLogout = async () => {
    onClose();
    await logout();
    navigate('/');
  };

  const handleDevSwitch = async (key) => {
    if (!switchPersona) return;
    onClose();
    try {
      await switchPersona(key);
    } catch {
      // Ignore; user stays unchanged if login fails
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="SmartTheater navigation menu"
      onClick={onClose}
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 1100,
        background: 'rgba(15, 23, 42, 0.55)',
        backdropFilter: 'blur(2px)',
        display: 'flex',
      }}
    >
      <aside
        onClick={(e) => e.stopPropagation()}
        style={{
          width: '310px',
          maxWidth: '88vw',
          height: '100%',
          background: 'var(--bg-card)',
          borderRight: '1px solid var(--border-subtle)',
          boxShadow: 'var(--shadow-lg)',
          display: 'flex',
          flexDirection: 'column',
          overflow: 'hidden',
        }}
      >
        {/* Header / User Banner */}
        <div
          style={{
            padding: '18px 20px',
            borderBottom: '1px solid var(--border-subtle)',
            background: 'var(--bg-hero-gradient)',
            color: '#ffffff',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '12px' }}>
            <span style={{ fontFamily: 'var(--font-display)', fontWeight: 800, fontSize: '1.1rem', letterSpacing: '-0.02em' }}>
              SmartTheater
            </span>
            <button
              type="button"
              aria-label="Close menu"
              onClick={onClose}
              style={{ color: '#cbd5e1', display: 'flex', padding: '4px', borderRadius: 'var(--radius-full)' }}
            >
              <X size={20} />
            </button>
          </div>

          {user ? (
            <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
              <div
                style={{
                  width: '40px',
                  height: '40px',
                  borderRadius: '50%',
                  background: '#0d9488',
                  color: '#ffffff',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  fontWeight: 800,
                  fontSize: '0.92rem',
                  flexShrink: 0,
                }}
              >
                {user.initials}
              </div>
              <div style={{ minWidth: 0 }}>
                <div style={{ fontWeight: 700, fontSize: '0.94rem', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                  {user.full_name}
                </div>
                <div style={{ fontSize: '0.76rem', color: '#cbd5e1', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                  {user.email}
                </div>
                <span
                  style={{
                    display: 'inline-block',
                    marginTop: '4px',
                    fontSize: '0.68rem',
                    fontWeight: 700,
                    padding: '2px 8px',
                    borderRadius: '999px',
                    background: 'rgba(20, 184, 166, 0.25)',
                    color: '#5eead4',
                  }}
                >
                  {user.role}
                </span>
              </div>
            </div>
          ) : (
            <div style={{ fontSize: '0.84rem', color: '#cbd5e1', lineHeight: 1.45 }}>
              Hey! Sign in to manage your bookings, tickets, and saved preferences.
            </div>
          )}
        </div>

        {/* Scrollable Menu Content */}
        <div style={{ flex: 1, overflowY: 'auto', padding: '14px 12px', display: 'flex', flexDirection: 'column', gap: '18px' }}>
          {/* Main Movie Experience */}
          <div>
            <div style={{ fontSize: '0.72rem', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.06em', color: 'var(--text-dim)', padding: '0 14px 6px' }}>
              Explore & Bookings
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
              <Link to="/movies" onClick={onClose} style={navItemStyle(isActive('/movies'))}>
                <Film size={18} />
                <span>Movies & Showtimes</span>
              </Link>

              <button
                type="button"
                onClick={() => {
                  onClose();
                  openCityModal();
                }}
                style={navItemStyle(false)}
              >
                <MapPin size={18} color="var(--teal-primary)" />
                <span style={{ flex: 1 }}>City</span>
                <span style={{ fontSize: '0.78rem', color: 'var(--text-muted)', fontWeight: 600 }}>{currentCity}</span>
              </button>

              {user && (
                <Link to="/my-bookings" onClick={onClose} style={navItemStyle(isActive('/my-bookings'))}>
                  <Ticket size={18} />
                  <span>My Bookings & Refunds</span>
                </Link>
              )}

              <Link to="/support" onClick={onClose} style={navItemStyle(isActive('/support') && !location.pathname.startsWith('/support/dashboard'))}>
                <Headphones size={18} />
                <span>Help & Support</span>
              </Link>

              {user && (
                <Link to="/profile" onClick={onClose} style={navItemStyle(isActive('/profile'))}>
                  <UserCog size={18} />
                  <span>Profile & Account</span>
                </Link>
              )}
            </div>
          </div>

          {/* Support Staff Tools */}
          {isStaff && (
            <div>
              <div style={{ fontSize: '0.72rem', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.06em', color: 'var(--text-dim)', padding: '0 14px 6px' }}>
                Staff Workspace
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
                <Link to="/support/dashboard" onClick={onClose} style={navItemStyle(isActive('/support/dashboard'))}>
                  <Headphones size={18} color="var(--teal-primary)" />
                  <span>Support Dashboard</span>
                </Link>
                <Link to="/support/dashboard?tab=bookings" onClick={onClose} style={navItemStyle(false)}>
                  <Ticket size={18} color="var(--teal-primary)" />
                  <span>Bookings & Payments</span>
                </Link>
                <Link to="/support/dashboard?tab=refunds" onClick={onClose} style={navItemStyle(false)}>
                  <RotateCcw size={18} color="var(--warning)" />
                  <span>Refund Queue</span>
                </Link>
                <Link to="/admin/analytics" onClick={onClose} style={navItemStyle(isActive('/admin/analytics'))}>
                  <LayoutDashboard size={18} color="#3b82f6" />
                  <span>Analytics Overview</span>
                </Link>
              </div>
            </div>
          )}

          {/* Administrator Controls */}
          {isAdmin && (
            <div>
              <div style={{ fontSize: '0.72rem', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.06em', color: 'var(--text-dim)', padding: '0 14px 6px' }}>
                Administration
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
                <a
                  href={adminPanelUrl}
                  target="_blank"
                  rel="noreferrer"
                  onClick={onClose}
                  style={navItemStyle(false)}
                >
                  <ShieldCheck size={18} color="var(--teal-primary)" />
                  <span>Open Admin Panel</span>
                </a>
              </div>
            </div>
          )}

          {/* Settings Section (including Auto System / Light / Dark Theme) */}
          <div style={{ borderTop: '1px solid var(--border-subtle)', paddingTop: '14px' }}>
            <button
              type="button"
              onClick={() => setSettingsExpanded((v) => !v)}
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                width: '100%',
                padding: '6px 14px 10px',
                fontSize: '0.78rem',
                fontWeight: 700,
                textTransform: 'uppercase',
                letterSpacing: '0.06em',
                color: 'var(--text-dim)',
              }}
            >
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: '7px' }}>
                <Settings size={14} />
                <span>Settings</span>
              </span>
              {settingsExpanded ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
            </button>

            {settingsExpanded && (
              <div style={{ padding: '0 8px', display: 'flex', flexDirection: 'column', gap: '10px' }}>
                <div
                  style={{
                    padding: '12px',
                    borderRadius: 'var(--radius-md)',
                    background: 'var(--bg-secondary)',
                    border: '1px solid var(--border-subtle)',
                  }}
                >
                  <div style={{ fontSize: '0.8rem', fontWeight: 700, marginBottom: '2px', color: 'var(--text-main)' }}>
                    Appearance
                  </div>
                  <div style={{ fontSize: '0.72rem', color: 'var(--text-dim)', marginBottom: '10px' }}>
                    {themePreference === 'system'
                      ? `Following system theme (${resolvedTheme})`
                      : `Using ${themePreference} mode`}
                  </div>
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '6px' }}>
                    {[
                      { id: 'system', label: 'Auto', Icon: Laptop },
                      { id: 'light', label: 'Light', Icon: Sun },
                      { id: 'dark', label: 'Dark', Icon: Moon },
                    ].map(({ id, label, Icon }) => {
                      const active = themePreference === id;
                      return (
                        <button
                          key={id}
                          type="button"
                          onClick={() => setThemeMode(id)}
                          style={{
                            display: 'flex',
                            flexDirection: 'column',
                            alignItems: 'center',
                            gap: '4px',
                            padding: '8px 4px',
                            borderRadius: 'var(--radius-sm)',
                            fontSize: '0.74rem',
                            fontWeight: active ? 700 : 500,
                            border: active ? '1.5px solid var(--teal-primary)' : '1px solid var(--border-subtle)',
                            background: active ? 'var(--teal-soft)' : 'var(--bg-card)',
                            color: active ? 'var(--teal-primary)' : 'var(--text-main)',
                          }}
                        >
                          <Icon size={15} />
                          <span>{label}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {user && (
                  <Link
                    to="/profile"
                    onClick={onClose}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: '10px',
                      padding: '8px 10px',
                      borderRadius: 'var(--radius-sm)',
                      fontSize: '0.84rem',
                      color: 'var(--text-muted)',
                      fontWeight: 500,
                    }}
                  >
                    <UserCog size={15} />
                    <span>Notifications, Password & Privacy</span>
                  </Link>
                )}
              </div>
            )}
          </div>

          {/* Dev Quick Switch */}
          {import.meta.env.DEV && DEV_PERSONAS && (
            <div style={{ borderTop: '1px solid var(--border-subtle)', paddingTop: '12px' }}>
              <div style={{ fontSize: '0.7rem', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.06em', color: 'var(--text-dim)', padding: '0 14px 6px' }}>
                Dev Switch Persona
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
                {Object.entries(DEV_PERSONAS).map(([key, persona]) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => handleDevSwitch(key)}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      padding: '7px 14px',
                      borderRadius: 'var(--radius-sm)',
                      fontSize: '0.8rem',
                      color: 'var(--text-main)',
                      textAlign: 'left',
                    }}
                  >
                    <span>{persona.name} ({persona.role})</span>
                    {user?.role === persona.role && <span style={{ color: 'var(--teal-primary)', fontWeight: 700 }}>✓</span>}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Footer Auth CTA */}
        <div style={{ padding: '14px 16px', borderTop: '1px solid var(--border-subtle)', background: 'var(--bg-primary)' }}>
          {user ? (
            <button
              type="button"
              onClick={handleLogout}
              className="btn-outline"
              style={{
                width: '100%',
                justifyContent: 'center',
                color: 'var(--danger-text)',
                borderColor: 'var(--danger-border)',
                fontWeight: 600,
              }}
            >
              <LogOut size={16} />
              <span>Sign out</span>
            </button>
          ) : (
            <div style={{ display: 'flex', gap: '8px' }}>
              <Link to="/login" onClick={onClose} className="btn-outline" style={{ flex: 1, justifyContent: 'center', padding: '8px' }}>
                <LogIn size={15} />
                <span>Sign in</span>
              </Link>
              <Link to="/register" onClick={onClose} className="btn-navy" style={{ flex: 1, justifyContent: 'center', padding: '8px' }}>
                <UserPlus size={15} />
                <span>Register</span>
              </Link>
            </div>
          )}
        </div>
      </aside>
    </div>
  );
}
