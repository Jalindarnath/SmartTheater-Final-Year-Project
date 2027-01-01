import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  User as UserIcon,
  Sliders,
  ShieldCheck,
  KeyRound,
  Download,
  Trash2,
  CheckCircle2,
  AlertCircle,
  Sun,
  Moon,
  Laptop,
} from 'lucide-react';
import { api } from '../services/api';
import { useAuth } from '../contexts/AuthContext';
import { useCity } from '../contexts/CityContext';
import { useTheme } from '../contexts/ThemeContext';
import { formatISTDateTime } from '../utils/formatters';

const DEFAULT_CITIES = ['Nashik', 'Pune', 'Mumbai', 'Nagpur', 'Chhatrapati Sambhajinagar', 'Delhi NCR', 'Bengaluru', 'Hyderabad', 'Chennai', 'Kolkata'];
const LANGUAGES = ['English', 'Hindi', 'Marathi', 'Japanese', 'Tamil', 'Telugu', 'Kannada'];
const GENRE_OPTIONS = ['Sci-Fi', 'Action', 'Thriller', 'Drama', 'Romance', 'Adventure', 'Mystery', 'Comedy'];

export default function ProfilePage() {
  const { user, refreshUser, updateToken, clearSession } = useAuth();
  const { cities: cityOptions, setCity } = useCity();
  const { themePreference, resolvedTheme, setThemeMode } = useTheme();
  const CITIES = cityOptions?.length ? cityOptions : DEFAULT_CITIES;
  const navigate = useNavigate();

  const [fullName, setFullName] = useState(user?.full_name || '');
  const [mobile, setMobile] = useState(user?.mobile || '');
  const [profileSaving, setProfileSaving] = useState(false);

  const [prefs, setPrefs] = useState({
    preferred_city: 'Nashik',
    preferred_language: 'English',
    favourite_genres: [],
    notify_email: true,
    notify_sms: false,
    notify_push: false,
  });
  const [prefsLoading, setPrefsLoading] = useState(true);
  const [prefsSaving, setPrefsSaving] = useState(false);

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [invalidateOtherSessions, setInvalidateOtherSessions] = useState(true);
  const [passwordSaving, setPasswordSaving] = useState(false);

  const [exporting, setExporting] = useState(false);
  const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false);
  const [deleteConfirmText, setDeleteConfirmText] = useState('');
  const [deleting, setDeleting] = useState(false);

  const [statusMessage, setStatusMessage] = useState('');
  const [errorMessage, setErrorMessage] = useState('');

  useEffect(() => {
    let active = true;
    const loadProfileAndPrefs = async () => {
      setPrefsLoading(true);
      try {
        const [me, prefRes] = await Promise.all([api.getMe(), api.getMyPreferences()]);
        if (!active) return;
        setFullName(me.full_name || '');
        setMobile(me.mobile || '');
        setPrefs({
          preferred_city: prefRes.preferred_city || 'Nashik',
          preferred_language: prefRes.preferred_language || 'English',
          favourite_genres: Array.isArray(prefRes.favourite_genres) ? prefRes.favourite_genres : [],
          notify_email: Boolean(prefRes.notify_email),
          notify_sms: Boolean(prefRes.notify_sms),
          notify_push: Boolean(prefRes.notify_push),
        });
      } catch (err) {
        if (active) setErrorMessage(err.message || 'Unable to load account details.');
      } finally {
        if (active) setPrefsLoading(false);
      }
    };
    loadProfileAndPrefs();
    return () => {
      active = false;
    };
  }, []);

  const showNotice = (msg) => {
    setErrorMessage('');
    setStatusMessage(msg);
  };

  const showErr = (msg) => {
    setStatusMessage('');
    setErrorMessage(msg);
  };

  const handleSaveProfile = async (e) => {
    e.preventDefault();
    setProfileSaving(true);
    try {
      await api.updateMe({
        full_name: fullName.trim(),
        mobile: mobile.trim() || null,
      });
      await refreshUser();
      showNotice('Profile details updated.');
    } catch (err) {
      showErr(err.message || 'Could not update profile.');
    } finally {
      setProfileSaving(false);
    }
  };

  const toggleGenre = (genre) => {
    setPrefs((prev) => {
      const exists = prev.favourite_genres.includes(genre);
      return {
        ...prev,
        favourite_genres: exists
          ? prev.favourite_genres.filter((g) => g !== genre)
          : [...prev.favourite_genres, genre],
      };
    });
  };

  const handleSavePreferences = async (e) => {
    e.preventDefault();
    setPrefsSaving(true);
    try {
      const saved = await api.updateMyPreferences(prefs);
      setPrefs(saved);
      if (saved?.preferred_city) {
        setCity(saved.preferred_city, { skipPersist: true });
      }
      showNotice('Cinema and notification preferences saved.');
    } catch (err) {
      showErr(err.message || 'Could not save preferences.');
    } finally {
      setPrefsSaving(false);
    }
  };

  const handleChangePassword = async (e) => {
    e.preventDefault();
    if (newPassword !== confirmPassword) {
      showErr('New password and confirmation do not match.');
      return;
    }
    setPasswordSaving(true);
    try {
      const res = await api.changePassword({
        current_password: currentPassword,
        new_password: newPassword,
        invalidate_other_sessions: invalidateOtherSessions,
      });
      if (res?.access_token) {
        updateToken(res.access_token);
      }
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      showNotice(res?.message || 'Password updated successfully.');
    } catch (err) {
      showErr(err.message || 'Failed to change password.');
    } finally {
      setPasswordSaving(false);
    }
  };

  const handleExportData = async () => {
    setExporting(true);
    try {
      const data = await api.exportMyData();
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `smarttheater-export-${user?.id || 'account'}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      showNotice('Personal data export downloaded.');
    } catch (err) {
      showErr(err.message || 'Failed to export personal data.');
    } finally {
      setExporting(false);
    }
  };

  const handleDeleteAccount = async () => {
    if (deleteConfirmText.trim().toUpperCase() !== 'DELETE') {
      showErr('Type DELETE to confirm permanent account anonymization.');
      return;
    }
    setDeleting(true);
    try {
      await api.deleteMyAccount();
      clearSession();
      navigate('/login', { replace: true });
    } catch (err) {
      showErr(err.message || 'Could not delete account.');
      setDeleting(false);
    }
  };

  return (
    <div className="container" style={{ padding: '36px 24px 72px', maxWidth: '1040px' }}>
      <div style={{ marginBottom: '28px', display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end', flexWrap: 'wrap', gap: '12px' }}>
        <div>
          <span className="badge-pill badge-teal" style={{ marginBottom: '8px' }}>
            {user?.role}
          </span>
          <h1 style={{ fontSize: '2rem' }}>Profile & Settings</h1>
          <p style={{ color: 'var(--text-muted)', fontSize: '0.95rem' }}>
            Manage your contact information, cinema preferences, password, and GDPR privacy controls.
          </p>
        </div>
        {user?.created_at && (
          <div style={{ fontSize: '0.82rem', color: 'var(--text-dim)' }}>
            Member since {formatISTDateTime(user.created_at)}
          </div>
        )}
      </div>

      {statusMessage && (
        <div
          role="status"
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: '10px',
            padding: '12px 16px',
            marginBottom: '20px',
            borderRadius: 'var(--radius-md)',
            background: 'var(--success-soft)',
            border: '1px solid var(--success-border)',
            color: 'var(--success-text)',
          }}
        >
          <CheckCircle2 size={18} />
          <span>{statusMessage}</span>
        </div>
      )}

      {errorMessage && (
        <div
          role="alert"
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: '10px',
            padding: '12px 16px',
            marginBottom: '20px',
            borderRadius: 'var(--radius-md)',
            background: 'var(--danger-soft)',
            border: '1px solid var(--danger-border)',
            color: 'var(--danger-text)',
          }}
        >
          <AlertCircle size={18} />
          <span>{errorMessage}</span>
        </div>
      )}

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(340px, 1fr))', gap: '24px' }}>
        {/* 0. Appearance / Theme Settings */}
        <section className="card" style={{ padding: '24px' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '12px' }}>
            <Laptop size={20} color="var(--teal-primary)" />
            <h2 style={{ fontSize: '1.2rem' }}>Appearance</h2>
          </div>
          <p style={{ fontSize: '0.84rem', color: 'var(--text-muted)', marginBottom: '16px' }}>
            Defaults to your device&apos;s system theme automatically. Current:{' '}
            <strong>
              {themePreference === 'system' ? `System Auto (${resolvedTheme})` : `${themePreference} mode`}
            </strong>
          </p>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '10px' }}>
            {[
              { id: 'system', label: 'System (Auto)', Icon: Laptop },
              { id: 'light', label: 'Light Mode', Icon: Sun },
              { id: 'dark', label: 'Dark Mode', Icon: Moon },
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
                    gap: '6px',
                    padding: '12px 8px',
                    borderRadius: 'var(--radius-md)',
                    fontSize: '0.82rem',
                    fontWeight: active ? 700 : 500,
                    border: active ? '1.5px solid var(--teal-primary)' : '1px solid var(--border-subtle)',
                    background: active ? 'var(--teal-soft)' : 'var(--bg-secondary)',
                    color: active ? 'var(--teal-primary)' : 'var(--text-main)',
                  }}
                >
                  <Icon size={18} />
                  <span>{label}</span>
                </button>
              );
            })}
          </div>
        </section>

        {/* 1. Profile Details */}
        <section className="card" style={{ padding: '24px' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '18px' }}>
            <UserIcon size={20} color="var(--teal-primary)" />
            <h2 style={{ fontSize: '1.2rem' }}>Personal Information</h2>
          </div>

          <form onSubmit={handleSaveProfile} style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
            <div>
              <label htmlFor="profile-email" style={{ display: 'block', fontSize: '0.84rem', fontWeight: 600, marginBottom: '6px' }}>
                Email address
              </label>
              <input
                id="profile-email"
                type="email"
                disabled
                value={user?.email || ''}
                style={{
                  width: '100%',
                  padding: '10px 12px',
                  borderRadius: 'var(--radius-md)',
                  border: '1px solid var(--border-subtle)',
                  background: 'var(--bg-secondary)',
                  color: 'var(--text-muted)',
                }}
              />
            </div>

            <div>
              <label htmlFor="profile-name" style={{ display: 'block', fontSize: '0.84rem', fontWeight: 600, marginBottom: '6px' }}>
                Full name
              </label>
              <input
                id="profile-name"
                type="text"
                required
                minLength={2}
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                style={{
                  width: '100%',
                  padding: '10px 12px',
                  borderRadius: 'var(--radius-md)',
                  border: '1px solid var(--border-medium)',
                  background: 'var(--bg-base)',
                }}
              />
            </div>

            <div>
              <label htmlFor="profile-mobile" style={{ display: 'block', fontSize: '0.84rem', fontWeight: 600, marginBottom: '6px' }}>
                Mobile number
              </label>
              <input
                id="profile-mobile"
                type="tel"
                value={mobile}
                onChange={(e) => setMobile(e.target.value)}
                placeholder="+919876543210"
                style={{
                  width: '100%',
                  padding: '10px 12px',
                  borderRadius: 'var(--radius-md)',
                  border: '1px solid var(--border-medium)',
                  background: 'var(--bg-base)',
                }}
              />
            </div>

            <button type="submit" className="btn-navy" disabled={profileSaving} style={{ alignSelf: 'flex-start' }}>
              {profileSaving ? 'Saving…' : 'Save profile'}
            </button>
          </form>
        </section>

        {/* 2. Cinema & Notification Preferences */}
        <section className="card" style={{ padding: '24px' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '18px' }}>
            <Sliders size={20} color="var(--teal-primary)" />
            <h2 style={{ fontSize: '1.2rem' }}>Cinema & Notification Preferences</h2>
          </div>

          {prefsLoading ? (
            <div style={{ color: 'var(--text-muted)', fontSize: '0.9rem' }}>Loading preferences…</div>
          ) : (
            <form onSubmit={handleSavePreferences} style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
                <div>
                  <label htmlFor="pref-city" style={{ display: 'block', fontSize: '0.84rem', fontWeight: 600, marginBottom: '6px' }}>
                    Preferred city
                  </label>
                  <select
                    id="pref-city"
                    value={prefs.preferred_city || 'Nashik'}
                    onChange={(e) => setPrefs((p) => ({ ...p, preferred_city: e.target.value }))}
                    style={{
                      width: '100%',
                      padding: '10px',
                      borderRadius: 'var(--radius-md)',
                      border: '1px solid var(--border-medium)',
                      background: 'var(--bg-base)',
                    }}
                  >
                    {CITIES.map((c) => (
                      <option key={c} value={c}>{c}</option>
                    ))}
                  </select>
                </div>

                <div>
                  <label htmlFor="pref-lang" style={{ display: 'block', fontSize: '0.84rem', fontWeight: 600, marginBottom: '6px' }}>
                    Preferred language
                  </label>
                  <select
                    id="pref-lang"
                    value={prefs.preferred_language || 'English'}
                    onChange={(e) => setPrefs((p) => ({ ...p, preferred_language: e.target.value }))}
                    style={{
                      width: '100%',
                      padding: '10px',
                      borderRadius: 'var(--radius-md)',
                      border: '1px solid var(--border-medium)',
                      background: 'var(--bg-base)',
                    }}
                  >
                    {LANGUAGES.map((l) => (
                      <option key={l} value={l}>{l}</option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <div style={{ fontSize: '0.84rem', fontWeight: 600, marginBottom: '8px' }}>Favourite genres</div>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
                  {GENRE_OPTIONS.map((genre) => {
                    const active = prefs.favourite_genres.includes(genre);
                    return (
                      <button
                        key={genre}
                        type="button"
                        onClick={() => toggleGenre(genre)}
                        className="badge-pill"
                        style={{
                          padding: '6px 12px',
                          background: active ? 'var(--teal-primary)' : 'var(--bg-secondary)',
                          color: active ? '#ffffff' : 'var(--text-main)',
                          border: `1px solid ${active ? 'var(--teal-primary)' : 'var(--border-subtle)'}`,
                        }}
                      >
                        {genre}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', paddingTop: '4px' }}>
                <label style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '0.88rem', cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    checked={prefs.notify_email}
                    onChange={(e) => setPrefs((p) => ({ ...p, notify_email: e.target.checked }))}
                  />
                  <span>Email ticket confirmations & refund updates</span>
                </label>
                <label style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '0.88rem', cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    checked={prefs.notify_sms}
                    onChange={(e) => setPrefs((p) => ({ ...p, notify_sms: e.target.checked }))}
                  />
                  <span>SMS booking reminders</span>
                </label>
                <label style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '0.88rem', cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    checked={prefs.notify_push}
                    onChange={(e) => setPrefs((p) => ({ ...p, notify_push: e.target.checked }))}
                  />
                  <span>Browser push alerts for ticket replies</span>
                </label>
              </div>

              <button type="submit" className="btn-navy" disabled={prefsSaving} style={{ alignSelf: 'flex-start' }}>
                {prefsSaving ? 'Saving…' : 'Save preferences'}
              </button>
            </form>
          )}
        </section>

        {/* 3. Change Password */}
        <section className="card" style={{ padding: '24px' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '18px' }}>
            <KeyRound size={20} color="var(--teal-primary)" />
            <h2 style={{ fontSize: '1.2rem' }}>Change Password</h2>
          </div>

          <form onSubmit={handleChangePassword} style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
            <div>
              <label htmlFor="cp-current" style={{ display: 'block', fontSize: '0.84rem', fontWeight: 600, marginBottom: '6px' }}>
                Current password
              </label>
              <input
                id="cp-current"
                type="password"
                required
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
                style={{
                  width: '100%',
                  padding: '10px 12px',
                  borderRadius: 'var(--radius-md)',
                  border: '1px solid var(--border-medium)',
                  background: 'var(--bg-base)',
                }}
              />
            </div>

            <div>
              <label htmlFor="cp-new" style={{ display: 'block', fontSize: '0.84rem', fontWeight: 600, marginBottom: '6px' }}>
                New password (min 8 chars)
              </label>
              <input
                id="cp-new"
                type="password"
                required
                minLength={8}
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                style={{
                  width: '100%',
                  padding: '10px 12px',
                  borderRadius: 'var(--radius-md)',
                  border: '1px solid var(--border-medium)',
                  background: 'var(--bg-base)',
                }}
              />
            </div>

            <div>
              <label htmlFor="cp-confirm" style={{ display: 'block', fontSize: '0.84rem', fontWeight: 600, marginBottom: '6px' }}>
                Confirm new password
              </label>
              <input
                id="cp-confirm"
                type="password"
                required
                minLength={8}
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                style={{
                  width: '100%',
                  padding: '10px 12px',
                  borderRadius: 'var(--radius-md)',
                  border: '1px solid var(--border-medium)',
                  background: 'var(--bg-base)',
                }}
              />
            </div>

            <label style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '0.86rem', cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={invalidateOtherSessions}
                onChange={(e) => setInvalidateOtherSessions(e.target.checked)}
              />
              <span>Sign out other devices and browsers</span>
            </label>

            <button type="submit" className="btn-navy" disabled={passwordSaving} style={{ alignSelf: 'flex-start' }}>
              {passwordSaving ? 'Updating…' : 'Update password'}
            </button>
          </form>
        </section>

        {/* 4. Privacy, GDPR Export & Account Anonymization */}
        <section className="card" style={{ padding: '24px', display: 'flex', flexDirection: 'column', gap: '18px' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
            <ShieldCheck size={20} color="var(--teal-primary)" />
            <h2 style={{ fontSize: '1.2rem' }}>Privacy & Data Controls</h2>
          </div>

          <div style={{ padding: '16px', borderRadius: 'var(--radius-md)', background: 'var(--bg-secondary)', border: '1px solid var(--border-subtle)' }}>
            <div style={{ fontWeight: 600, fontSize: '0.94rem', marginBottom: '4px' }}>
              Export personal data (JSON)
            </div>
            <p style={{ fontSize: '0.84rem', color: 'var(--text-muted)', marginBottom: '12px' }}>
              Download a portable copy of your profile, preferences, bookings, refund requests, and sanitized support tickets.
            </p>
            <button type="button" className="btn-outline" onClick={handleExportData} disabled={exporting}>
              <Download size={16} />
              <span>{exporting ? 'Preparing export…' : 'Export my data'}</span>
            </button>
          </div>

          <div style={{ padding: '16px', borderRadius: 'var(--radius-md)', background: 'var(--danger-soft)', border: '1px solid var(--danger-border)' }}>
            <div style={{ fontWeight: 600, fontSize: '0.94rem', color: 'var(--danger-text)', marginBottom: '4px' }}>
              Delete & anonymize account
            </div>
            <p style={{ fontSize: '0.84rem', color: 'var(--danger-text)', marginBottom: '12px' }}>
              Deactivates your account, removes PII across bookings and support tickets, and revokes your session token immediately.
            </p>

            {!deleteConfirmOpen ? (
              <button
                type="button"
                className="btn-outline"
                style={{ borderColor: 'var(--danger-border)', color: 'var(--danger-text)' }}
                onClick={() => setDeleteConfirmOpen(true)}
              >
                <Trash2 size={16} />
                <span>Delete my account</span>
              </button>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                <label htmlFor="delete-confirm-input" style={{ fontSize: '0.82rem', fontWeight: 600, color: 'var(--danger-text)' }}>
                  Type DELETE to confirm permanent anonymization:
                </label>
                <input
                  id="delete-confirm-input"
                  type="text"
                  value={deleteConfirmText}
                  onChange={(e) => setDeleteConfirmText(e.target.value)}
                  placeholder="DELETE"
                  style={{
                    width: '100%',
                    padding: '8px 10px',
                    borderRadius: 'var(--radius-sm)',
                    border: '1px solid var(--danger-border)',
                    background: 'var(--bg-card)',
                  }}
                />
                <div style={{ display: 'flex', gap: '8px' }}>
                  <button
                    type="button"
                    disabled={deleting}
                    onClick={handleDeleteAccount}
                    style={{
                      padding: '8px 14px',
                      borderRadius: 'var(--radius-md)',
                      background: 'var(--danger)',
                      color: '#ffffff',
                      fontWeight: 600,
                      fontSize: '0.85rem',
                    }}
                  >
                    {deleting ? 'Anonymizing…' : 'Confirm deletion'}
                  </button>
                  <button
                    type="button"
                    className="btn-outline"
                    onClick={() => {
                      setDeleteConfirmOpen(false);
                      setDeleteConfirmText('');
                    }}
                  >
                    Cancel
                  </button>
                </div>
              </div>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}

