import React, { useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../contexts/AuthContext';
import { useCity } from '../contexts/CityContext';
import NavbarMovieSearch from './NavbarMovieSearch';
import { ROLES } from '../utils/formatters';
import {
  MapPin,
  ChevronDown,
  Film,
  Headphones,
  Ticket,
  LayoutDashboard,
  Settings,
  ShieldCheck,
  RotateCcw,
  LogOut,
  LogIn,
  UserPlus,
} from 'lucide-react';

export default function Navbar() {
  const { user, loading, logout, switchPersona, DEV_PERSONAS } = useAuth();
  const { currentCity, openCityModal } = useCity();
  const location = useLocation();
  const navigate = useNavigate();

  const userMenuRef = useRef(null);
  const [userMenuOpen, setUserMenuOpen] = useState(false);

  useEffect(() => {
    if (!userMenuOpen) return undefined;
    const onPointerDown = (e) => {
      if (userMenuRef.current && !userMenuRef.current.contains(e.target)) {
        setUserMenuOpen(false);
      }
    };
    const onKeyDown = (e) => {
      if (e.key === 'Escape') setUserMenuOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [userMenuOpen]);

  const isActive = (path) => {
    if (path === '/') return location.pathname === '/' || location.pathname === '/movies';
    return location.pathname.startsWith(path);
  };

  const isStaff = user?.role === ROLES.SUPPORT_STAFF || user?.role === ROLES.ADMINISTRATOR;
  const isAdmin = user?.role === ROLES.ADMINISTRATOR;

  const handleLogout = async () => {
    setUserMenuOpen(false);
    await logout();
    navigate('/');
  };

  const handleDevPersonaSwitch = async (key) => {
    if (!switchPersona) return;
    setUserMenuOpen(false);
    try {
      await switchPersona(key);
    } catch {
      // Ignore; user stays unchanged if login fails
    }
  };

  return (
    <nav
      style={{
        position: 'sticky',
        top: 0,
        zIndex: 100,
        background: 'var(--bg-card)',
        borderBottom: '1px solid var(--border-subtle)',
        transition: 'background-color 0.25s ease, border-color 0.25s ease',
      }}
    >
      <div
        className="container"
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          height: '72px',
          gap: '16px',
        }}
      >
        {/* Left: Brand Logo, Search & Navigation */}
        <div style={{ display: 'flex', alignItems: 'center', gap: '20px', flex: 1, minWidth: 0 }}>
          <Link to="/" style={{ display: 'flex', alignItems: 'center', gap: '10px', flexShrink: 0 }}>
            <svg width="32" height="32" viewBox="0 0 32 32" fill="none">
              <circle cx="16" cy="16" r="14" stroke="#0d9488" strokeWidth="2.5" />
              <path d="M16 4C22.6274 4 28 9.37258 28 16" stroke="#0f766e" strokeWidth="3" strokeLinecap="round" />
              <circle cx="16" cy="16" r="6" fill="#0f766e" />
              <path d="M10 16C10 12.6863 12.6863 10 16 10" stroke="#14b8a6" strokeWidth="2" strokeLinecap="round" />
            </svg>
            <span
              style={{
                fontFamily: 'var(--font-display)',
                fontWeight: 800,
                fontSize: '1.28rem',
                letterSpacing: '-0.03em',
                color: 'var(--text-main)',
              }}
            >
              SmartTheater
            </span>
          </Link>

          <NavbarMovieSearch />

          <div style={{ display: 'flex', alignItems: 'center', gap: '18px', flexShrink: 0 }}>
            <Link
              to="/movies"
              style={{
                fontSize: '0.94rem',
                fontWeight: isActive('/') ? 600 : 500,
                color: isActive('/') ? 'var(--text-main)' : 'var(--text-muted)',
                position: 'relative',
                padding: '6px 0',
              }}
            >
              Movies
              {isActive('/') && (
                <span
                  style={{
                    position: 'absolute',
                    bottom: 0,
                    left: 0,
                    right: 0,
                    height: '2px',
                    background: 'var(--teal-primary)',
                    borderRadius: '2px',
                  }}
                />
              )}
            </Link>

            {user && (
              <Link
                to="/my-bookings"
                style={{
                  fontSize: '0.94rem',
                  fontWeight: isActive('/my-bookings') ? 600 : 500,
                  color: isActive('/my-bookings') ? 'var(--text-main)' : 'var(--text-muted)',
                  position: 'relative',
                  padding: '6px 0',
                }}
              >
                My Bookings
                {isActive('/my-bookings') && (
                  <span
                    style={{
                      position: 'absolute',
                      bottom: 0,
                      left: 0,
                      right: 0,
                      height: '2px',
                      background: 'var(--teal-primary)',
                      borderRadius: '2px',
                    }}
                  />
                )}
              </Link>
            )}

            <Link
              to="/support"
              style={{
                fontSize: '0.94rem',
                fontWeight: isActive('/support') ? 600 : 500,
                color: isActive('/support') ? 'var(--text-main)' : 'var(--text-muted)',
                position: 'relative',
                padding: '6px 0',
              }}
            >
              Support
              {isActive('/support') && (
                <span
                  style={{
                    position: 'absolute',
                    bottom: 0,
                    left: 0,
                    right: 0,
                    height: '2px',
                    background: 'var(--teal-primary)',
                    borderRadius: '2px',
                  }}
                />
              )}
            </Link>

            {isStaff && (
              <Link
                to="/support/dashboard"
                style={{
                  fontSize: '0.94rem',
                  fontWeight: isActive('/support/dashboard') || isActive('/staff') ? 600 : 500,
                  color: isActive('/support/dashboard') || isActive('/staff') ? 'var(--text-main)' : 'var(--text-muted)',
                  position: 'relative',
                  padding: '6px 0',
                }}
              >
                Support Dashboard
                {(isActive('/support/dashboard') || isActive('/staff')) && (
                  <span
                    style={{
                      position: 'absolute',
                      bottom: 0,
                      left: 0,
                      right: 0,
                      height: '2px',
                      background: 'var(--teal-primary)',
                      borderRadius: '2px',
                    }}
                  />
                )}
              </Link>
            )}

            {isAdmin && (
              <a
                href={import.meta.env.VITE_ADMIN_PANEL_URL || 'http://localhost:5174'}
                target="_blank"
                rel="noreferrer"
                style={{
                  fontSize: '0.94rem',
                  fontWeight: 500,
                  color: 'var(--text-muted)',
                  padding: '6px 0',
                }}
              >
                Admin Panel
              </a>
            )}
          </div>
        </div>

        {/* Right Section: Location + User Profile or Auth CTAs */}
        <div style={{ display: 'flex', alignItems: 'center', gap: '14px' }}>
          {/* Location Modal Trigger */}
          <button
            type="button"
            aria-label={`Select city (current: ${currentCity})`}
            onClick={() => {
              setUserMenuOpen(false);
              openCityModal();
            }}
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '6px',
              fontSize: '0.9rem',
              fontWeight: 600,
              color: 'var(--text-main)',
              padding: '6px 12px',
              borderRadius: 'var(--radius-md)',
              border: '1px solid var(--border-subtle)',
              background: 'var(--bg-secondary)',
            }}
          >
            <MapPin size={16} color="var(--teal-primary)" />
            <span>{currentCity}</span>
            <ChevronDown size={14} color="var(--text-muted)" />
          </button>

          <div style={{ width: '1px', height: '24px', background: 'var(--border-subtle)' }} />

          {/* Authenticated User Dropdown vs Sign In / Register */}
          {loading ? (
            <span style={{ fontSize: '0.85rem', color: 'var(--text-dim)' }}>Checking session…</span>
          ) : !user ? (
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
              <Link to="/login" className="btn-outline" style={{ padding: '7px 14px', fontSize: '0.86rem' }}>
                <LogIn size={15} />
                <span>Sign in</span>
              </Link>
              <Link to="/register" className="btn-navy" style={{ padding: '7px 14px', fontSize: '0.86rem' }}>
                <UserPlus size={15} />
                <span>Register</span>
              </Link>
            </div>
          ) : (
            <div ref={userMenuRef} style={{ position: 'relative' }}>
              <button
                type="button"
                aria-label="Account menu"
                aria-expanded={userMenuOpen}
                onClick={() => setUserMenuOpen((v) => !v)}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: '8px',
                  padding: '4px',
                  borderRadius: 'var(--radius-full)',
                }}
              >
                <div
                  style={{
                    width: '34px',
                    height: '34px',
                    borderRadius: '50%',
                    background: '#134e4a',
                    color: '#ffffff',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    fontSize: '0.85rem',
                    fontWeight: 700,
                    letterSpacing: '0.02em',
                  }}
                >
                  {user.initials}
                </div>
                <span style={{ fontSize: '0.92rem', fontWeight: 600, color: 'var(--text-main)' }}>
                  {user.full_name.split(' ')[0]}
                </span>
                <ChevronDown size={14} color="var(--text-muted)" />
              </button>

              {userMenuOpen && (
                <div
                  style={{
                    position: 'absolute',
                    top: '115%',
                    right: 0,
                    background: 'var(--bg-card)',
                    border: '1px solid var(--border-subtle)',
                    borderRadius: 'var(--radius-md)',
                    boxShadow: 'var(--shadow-lg)',
                    padding: '10px',
                    width: '290px',
                    maxHeight: '82vh',
                    overflowY: 'auto',
                    zIndex: 250,
                  }}
                >
                  {/* User Header */}
                  <div style={{ padding: '6px 12px 10px', borderBottom: '1px solid var(--border-subtle)' }}>
                    <div style={{ fontWeight: 700, fontSize: '0.92rem', color: 'var(--text-main)' }}>
                      {user.full_name}
                    </div>
                    <div style={{ fontSize: '0.78rem', color: 'var(--text-muted)' }}>
                      {user.email}
                    </div>
                    <div
                      style={{
                        marginTop: '6px',
                        display: 'inline-block',
                        fontSize: '0.72rem',
                        fontWeight: 600,
                        color: 'var(--teal-primary)',
                        background: 'var(--teal-soft)',
                        padding: '2px 8px',
                        borderRadius: 'var(--radius-full)',
                      }}
                    >
                      {user.role}
                    </div>
                  </div>

                  {/* Explore & Bookings */}
                  <div style={{ padding: '8px 0', borderBottom: '1px solid var(--border-subtle)' }}>
                    <div style={{ fontSize: '0.68rem', fontWeight: 700, color: 'var(--text-dim)', padding: '2px 12px 4px', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
                      Explore & Bookings
                    </div>
                    <Link
                      to="/movies"
                      onClick={() => setUserMenuOpen(false)}
                      style={{ display: 'flex', alignItems: 'center', gap: '10px', padding: '7px 12px', fontSize: '0.86rem', color: 'var(--text-main)', borderRadius: 'var(--radius-sm)' }}
                    >
                      <Film size={16} color="var(--text-muted)" />
                      <span>Movies & Showtimes</span>
                    </Link>

                    <button
                      type="button"
                      onClick={() => {
                        setUserMenuOpen(false);
                        openCityModal();
                      }}
                      style={{ display: 'flex', alignItems: 'center', gap: '10px', width: '100%', padding: '7px 12px', fontSize: '0.86rem', color: 'var(--text-main)', borderRadius: 'var(--radius-sm)', textAlign: 'left' }}
                    >
                      <MapPin size={16} color="var(--teal-primary)" />
                      <span style={{ flex: 1 }}>City</span>
                      <span style={{ fontSize: '0.76rem', color: 'var(--text-muted)', fontWeight: 600 }}>{currentCity}</span>
                    </button>

                    <Link
                      to="/my-bookings"
                      onClick={() => setUserMenuOpen(false)}
                      style={{ display: 'flex', alignItems: 'center', gap: '10px', padding: '7px 12px', fontSize: '0.86rem', color: 'var(--text-main)', borderRadius: 'var(--radius-sm)' }}
                    >
                      <Ticket size={16} color="var(--text-muted)" />
                      <span>My Bookings & Refunds</span>
                    </Link>

                    <Link
                      to="/support"
                      onClick={() => setUserMenuOpen(false)}
                      style={{ display: 'flex', alignItems: 'center', gap: '10px', padding: '7px 12px', fontSize: '0.86rem', color: 'var(--text-main)', borderRadius: 'var(--radius-sm)' }}
                    >
                      <Headphones size={16} color="var(--text-muted)" />
                      <span>Help & Support</span>
                    </Link>

                    <Link
                      to="/profile"
                      onClick={() => setUserMenuOpen(false)}
                      style={{ display: 'flex', alignItems: 'center', gap: '10px', padding: '7px 12px', fontSize: '0.86rem', color: 'var(--text-main)', borderRadius: 'var(--radius-sm)' }}
                    >
                      <Settings size={16} color="var(--text-muted)" />
                      <span>Settings</span>
                    </Link>
                  </div>

                  {/* Staff & Admin Workspace */}
                  {isStaff && (
                    <div style={{ padding: '8px 0', borderBottom: '1px solid var(--border-subtle)' }}>
                      <div style={{ fontSize: '0.68rem', fontWeight: 700, color: 'var(--text-dim)', padding: '2px 12px 4px', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
                        {isAdmin ? 'Staff & Administration' : 'Staff Workspace'}
                      </div>
                      <Link
                        to="/support/dashboard"
                        onClick={() => setUserMenuOpen(false)}
                        style={{ display: 'flex', alignItems: 'center', gap: '10px', padding: '7px 12px', fontSize: '0.86rem', color: 'var(--text-main)', borderRadius: 'var(--radius-sm)' }}
                      >
                        <Headphones size={16} color="var(--teal-primary)" />
                        <span>Support Dashboard</span>
                      </Link>
                      <Link
                        to="/support/dashboard?tab=bookings"
                        onClick={() => setUserMenuOpen(false)}
                        style={{ display: 'flex', alignItems: 'center', gap: '10px', padding: '7px 12px', fontSize: '0.86rem', color: 'var(--text-main)', borderRadius: 'var(--radius-sm)' }}
                      >
                        <Ticket size={16} color="var(--teal-primary)" />
                        <span>Bookings & Payments</span>
                      </Link>
                      <Link
                        to="/support/dashboard?tab=refunds"
                        onClick={() => setUserMenuOpen(false)}
                        style={{ display: 'flex', alignItems: 'center', gap: '10px', padding: '7px 12px', fontSize: '0.86rem', color: 'var(--text-main)', borderRadius: 'var(--radius-sm)' }}
                      >
                        <RotateCcw size={16} color="var(--warning)" />
                        <span>Refund Queue</span>
                      </Link>
                      <Link
                        to="/admin/analytics"
                        onClick={() => setUserMenuOpen(false)}
                        style={{ display: 'flex', alignItems: 'center', gap: '10px', padding: '7px 12px', fontSize: '0.86rem', color: 'var(--text-main)', borderRadius: 'var(--radius-sm)' }}
                      >
                        <LayoutDashboard size={16} color="#3b82f6" />
                        <span>Analytics Overview</span>
                      </Link>
                      {isAdmin && (
                        <a
                          href={import.meta.env.VITE_ADMIN_PANEL_URL || 'http://localhost:5174'}
                          target="_blank"
                          rel="noreferrer"
                          onClick={() => setUserMenuOpen(false)}
                          style={{ display: 'flex', alignItems: 'center', gap: '10px', padding: '7px 12px', fontSize: '0.86rem', color: 'var(--text-main)', borderRadius: 'var(--radius-sm)' }}
                        >
                          <ShieldCheck size={16} color="var(--teal-primary)" />
                          <span>Open Admin Panel</span>
                        </a>
                      )}
                    </div>
                  )}

                  {import.meta.env.DEV && DEV_PERSONAS && (
                    <div style={{ padding: '8px 6px', borderBottom: '1px solid var(--border-subtle)' }}>
                      <div style={{ fontSize: '0.7rem', fontWeight: 600, color: 'var(--text-dim)', padding: '0 6px 6px', textTransform: 'uppercase' }}>
                        Dev Switch Persona
                      </div>
                      {Object.entries(DEV_PERSONAS).map(([key, persona]) => (
                        <button
                          key={key}
                          type="button"
                          onClick={() => handleDevPersonaSwitch(key)}
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'space-between',
                            width: '100%',
                            padding: '5px 8px',
                            fontSize: '0.8rem',
                            color: 'var(--text-main)',
                            borderRadius: 'var(--radius-sm)',
                          }}
                        >
                          <span>{persona.name} ({persona.role})</span>
                          {user.role === persona.role && <span style={{ color: 'var(--teal-primary)', fontWeight: 700 }}>✓</span>}
                        </button>
                      ))}
                    </div>
                  )}

                  <div style={{ paddingTop: '6px' }}>
                    <button
                      type="button"
                      onClick={handleLogout}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: '10px',
                        width: '100%',
                        padding: '8px 12px',
                        fontSize: '0.86rem',
                        color: 'var(--danger-text)',
                        borderRadius: 'var(--radius-sm)',
                        fontWeight: 600,
                      }}
                    >
                      <LogOut size={16} />
                      <span>Sign out</span>
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </nav>
  );
}
