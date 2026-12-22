import React, { useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../contexts/AuthContext';
import { useTheme } from '../contexts/ThemeContext';
import { ROLES } from '../utils/formatters';
import {
  MapPin,
  ChevronDown,
  Sun,
  Moon,
  Laptop,
  Headphones,
  Ticket,
  LayoutDashboard,
  UserCog,
  LogOut,
  LogIn,
  UserPlus,
} from 'lucide-react';

export default function Navbar() {
  const { user, loading, logout, switchPersona, DEV_PERSONAS } = useAuth();
  const { themePreference, resolvedTheme, setThemeMode } = useTheme();
  const location = useLocation();
  const navigate = useNavigate();

  const [locationOpen, setLocationOpen] = useState(false);
  const [userMenuOpen, setUserMenuOpen] = useState(false);
  const [themeMenuOpen, setThemeMenuOpen] = useState(false);
  const [currentCity, setCurrentCity] = useState('Nashik');

  const isActive = (path) => {
    if (path === '/') return location.pathname === '/' || location.pathname === '/movies';
    return location.pathname.startsWith(path);
  };

  const isStaff = user?.role === ROLES.SUPPORT_STAFF || user?.role === ROLES.ADMINISTRATOR;
  const isAdmin = user?.role === ROLES.ADMINISTRATOR;

  const cities = ['Nashik', 'Pune', 'Mumbai', 'Chhatrapati Sambhajinagar', 'Nagpur'];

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
        {/* Left: Brand Logo & Navigation */}
        <div style={{ display: 'flex', alignItems: 'center', gap: '32px' }}>
          <Link to="/" style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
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

          <div style={{ display: 'flex', alignItems: 'center', gap: '24px' }}>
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

        {/* Right Section: Location + Theme Switcher + User Profile or Auth CTAs */}
        <div style={{ display: 'flex', alignItems: 'center', gap: '14px' }}>
          {/* Location Dropdown */}
          <div style={{ position: 'relative' }}>
            <button
              type="button"
              onClick={() => {
                setLocationOpen(!locationOpen);
                setUserMenuOpen(false);
                setThemeMenuOpen(false);
              }}
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '6px',
                fontSize: '0.9rem',
                fontWeight: 500,
                color: 'var(--text-main)',
                padding: '6px 10px',
                borderRadius: 'var(--radius-md)',
              }}
            >
              <MapPin size={16} color="var(--text-muted)" />
              <span>{currentCity}</span>
              <ChevronDown size={14} color="var(--text-muted)" />
            </button>

            {locationOpen && (
              <div
                style={{
                  position: 'absolute',
                  top: '110%',
                  right: 0,
                  background: 'var(--bg-card)',
                  border: '1px solid var(--border-subtle)',
                  borderRadius: 'var(--radius-md)',
                  boxShadow: 'var(--shadow-lg)',
                  padding: '6px 0',
                  minWidth: '150px',
                  zIndex: 200,
                }}
              >
                {cities.map((city) => (
                  <button
                    key={city}
                    type="button"
                    onClick={() => {
                      setCurrentCity(city);
                      setLocationOpen(false);
                    }}
                    style={{
                      width: '100%',
                      textAlign: 'left',
                      padding: '8px 16px',
                      fontSize: '0.88rem',
                      color: city === currentCity ? 'var(--teal-primary)' : 'var(--text-main)',
                      fontWeight: city === currentCity ? 600 : 400,
                      background: city === currentCity ? 'var(--teal-soft)' : 'transparent',
                    }}
                  >
                    {city}
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Theme Switcher */}
          <div style={{ position: 'relative' }}>
            <button
              type="button"
              onClick={() => {
                setThemeMenuOpen(!themeMenuOpen);
                setLocationOpen(false);
                setUserMenuOpen(false);
              }}
              title={`Current Theme: ${themePreference === 'system' ? `System (${resolvedTheme})` : themePreference}`}
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '6px',
                padding: '6px 12px',
                borderRadius: 'var(--radius-full)',
                background: 'var(--bg-secondary)',
                border: '1px solid var(--border-subtle)',
                color: 'var(--text-main)',
                fontSize: '0.82rem',
                fontWeight: 500,
              }}
            >
              {themePreference === 'system' ? (
                <Laptop size={15} color="var(--teal-primary)" />
              ) : resolvedTheme === 'dark' ? (
                <Moon size={15} color="#38bdf8" />
              ) : (
                <Sun size={15} color="#f59e0b" />
              )}
              <span style={{ textTransform: 'capitalize' }}>
                {themePreference === 'system' ? `Auto (${resolvedTheme})` : themePreference}
              </span>
              <ChevronDown size={13} color="var(--text-dim)" />
            </button>

            {themeMenuOpen && (
              <div
                style={{
                  position: 'absolute',
                  top: '110%',
                  right: 0,
                  background: 'var(--bg-card)',
                  border: '1px solid var(--border-subtle)',
                  borderRadius: 'var(--radius-md)',
                  boxShadow: 'var(--shadow-lg)',
                  padding: '6px',
                  minWidth: '160px',
                  zIndex: 200,
                }}
              >
                <button
                  type="button"
                  onClick={() => {
                    setThemeMode('system');
                    setThemeMenuOpen(false);
                  }}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: '10px',
                    width: '100%',
                    padding: '8px 12px',
                    fontSize: '0.86rem',
                    borderRadius: 'var(--radius-sm)',
                    background: themePreference === 'system' ? 'var(--teal-soft)' : 'transparent',
                    color: themePreference === 'system' ? 'var(--teal-primary)' : 'var(--text-main)',
                    fontWeight: themePreference === 'system' ? 600 : 400,
                  }}
                >
                  <Laptop size={16} />
                  <span>System (Auto)</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setThemeMode('light');
                    setThemeMenuOpen(false);
                  }}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: '10px',
                    width: '100%',
                    padding: '8px 12px',
                    fontSize: '0.86rem',
                    borderRadius: 'var(--radius-sm)',
                    background: themePreference === 'light' ? 'var(--teal-soft)' : 'transparent',
                    color: themePreference === 'light' ? 'var(--teal-primary)' : 'var(--text-main)',
                    fontWeight: themePreference === 'light' ? 600 : 400,
                  }}
                >
                  <Sun size={16} color="#f59e0b" />
                  <span>Light Mode</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setThemeMode('dark');
                    setThemeMenuOpen(false);
                  }}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: '10px',
                    width: '100%',
                    padding: '8px 12px',
                    fontSize: '0.86rem',
                    borderRadius: 'var(--radius-sm)',
                    background: themePreference === 'dark' ? 'var(--teal-soft)' : 'transparent',
                    color: themePreference === 'dark' ? 'var(--teal-primary)' : 'var(--text-main)',
                    fontWeight: themePreference === 'dark' ? 600 : 400,
                  }}
                >
                  <Moon size={16} color="#38bdf8" />
                  <span>Dark Mode</span>
                </button>
              </div>
            )}
          </div>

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
            <div style={{ position: 'relative' }}>
              <button
                type="button"
                aria-label="Account menu"
                onClick={() => {
                  setUserMenuOpen(!userMenuOpen);
                  setLocationOpen(false);
                  setThemeMenuOpen(false);
                }}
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
                    minWidth: '250px',
                    zIndex: 200,
                  }}
                >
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

                  <div style={{ padding: '8px 0', borderBottom: '1px solid var(--border-subtle)' }}>
                    <Link
                      to="/my-bookings"
                      onClick={() => setUserMenuOpen(false)}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: '10px',
                        padding: '8px 12px',
                        fontSize: '0.86rem',
                        color: 'var(--text-main)',
                        borderRadius: 'var(--radius-sm)',
                      }}
                    >
                      <Ticket size={16} color="var(--text-muted)" />
                      <span>My Bookings</span>
                    </Link>

                    <Link
                      to="/profile"
                      onClick={() => setUserMenuOpen(false)}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: '10px',
                        padding: '8px 12px',
                        fontSize: '0.86rem',
                        color: 'var(--text-main)',
                        borderRadius: 'var(--radius-sm)',
                      }}
                    >
                      <UserCog size={16} color="var(--text-muted)" />
                      <span>Profile & Settings</span>
                    </Link>

                    {isStaff && (
                      <>
                        <Link
                          to="/support/dashboard"
                          onClick={() => setUserMenuOpen(false)}
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            gap: '10px',
                            padding: '8px 12px',
                            fontSize: '0.86rem',
                            color: 'var(--text-main)',
                            borderRadius: 'var(--radius-sm)',
                          }}
                        >
                          <Headphones size={16} color="var(--teal-primary)" />
                          <span>Support Dashboard</span>
                        </Link>
                        <Link
                          to="/support/dashboard?tab=bookings"
                          onClick={() => setUserMenuOpen(false)}
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            gap: '10px',
                            padding: '8px 12px',
                            fontSize: '0.86rem',
                            color: 'var(--text-main)',
                            borderRadius: 'var(--radius-sm)',
                          }}
                        >
                          <Ticket size={16} color="var(--teal-primary)" />
                          <span>Bookings & Payments</span>
                        </Link>
                        <Link
                          to="/support/dashboard?tab=refunds"
                          onClick={() => setUserMenuOpen(false)}
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            gap: '10px',
                            padding: '8px 12px',
                            fontSize: '0.86rem',
                            color: 'var(--text-main)',
                            borderRadius: 'var(--radius-sm)',
                          }}
                        >
                          <Ticket size={16} color="var(--warning)" />
                          <span>Refund Queue</span>
                        </Link>
                      </>
                    )}

                    {isAdmin && (
                      <Link
                        to="/admin/analytics"
                        onClick={() => setUserMenuOpen(false)}
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          gap: '10px',
                          padding: '8px 12px',
                          fontSize: '0.86rem',
                          color: 'var(--text-main)',
                          borderRadius: 'var(--radius-sm)',
                        }}
                      >
                        <LayoutDashboard size={16} color="#3b82f6" />
                        <span>Analytics Overview</span>
                      </Link>
                    )}
                  </div>

                  {import.meta.env.DEV && DEV_PERSONAS && (
                    <div style={{ padding: '8px 6px', borderBottom: '1px solid var(--border-subtle)' }}>
                      <div style={{ fontSize: '0.72rem', fontWeight: 600, color: 'var(--text-dim)', padding: '0 6px 6px', textTransform: 'uppercase' }}>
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
                            padding: '6px 8px',
                            fontSize: '0.82rem',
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
