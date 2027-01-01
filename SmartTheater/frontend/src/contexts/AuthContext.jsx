import React, { createContext, useContext, useState, useEffect, useCallback } from 'react';
import { api, getStoredToken, setStoredToken, setUnauthorizedHandler } from '../services/api';
import { ROLES } from '../utils/formatters';

const AuthContext = createContext(null);

export const DEV_PERSONAS = import.meta.env.DEV
  ? {
      customer: {
        email: 'siddharth.joshi@gmail.com',
        password: 'Demo@1234',
        name: 'Siddharth Joshi',
        role: ROLES.CUSTOMER,
      },
      staff: {
        email: 'sayali.kulkarni@smarttheater.in',
        password: 'Staff@1234',
        name: 'Sayali Kulkarni',
        role: ROLES.SUPPORT_STAFF,
      },
      admin: {
        email: 'prajakta.deshmukh@smarttheater.in',
        password: 'Admin@1234',
        name: 'Prajakta Deshmukh',
        role: ROLES.ADMINISTRATOR,
      },
      theater: {
        email: 'owner.pvr@smarttheater.in',
        password: 'Owner@1234',
        name: 'Omkar Deshpande',
        role: ROLES.THEATER_ADMIN,
      },
    }
  : null;

export function getInitials(fullName) {
  if (!fullName) return 'ST';
  const parts = String(fullName).trim().split(/\s+/).filter(Boolean);
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

function normalizeUser(raw) {
  if (!raw) return null;
  const id = raw.id || raw.user_id;
  const full_name = raw.full_name || raw.name || 'User';
  return {
    ...raw,
    id,
    user_id: id,
    full_name,
    role: raw.role,
    initials: getInitials(full_name),
  };
}

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [token, setToken] = useState(() => getStoredToken());
  const [loading, setLoading] = useState(Boolean(getStoredToken()));

  const clearSession = useCallback(() => {
    setStoredToken(null);
    setToken(null);
    setUser(null);
  }, []);

  useEffect(() => {
    setUnauthorizedHandler(() => {
      clearSession();
    });
    return () => setUnauthorizedHandler(null);
  }, [clearSession]);

  useEffect(() => {
    let active = true;
    const initAuth = async () => {
      const existing = getStoredToken();
      if (!existing) {
        if (active) setLoading(false);
        return;
      }
      try {
        const me = await api.getMe();
        if (active) {
          setToken(existing);
          setUser(normalizeUser(me));
        }
      } catch {
        if (active) {
          clearSession();
        }
      } finally {
        if (active) setLoading(false);
      }
    };
    initAuth();
    return () => {
      active = false;
    };
  }, [clearSession]);

  const login = async (email, password, { portal = 'customer' } = {}) => {
    const res = portal === 'support'
      ? await api.login(email, password)
      : await api.customerLogin(email, password);
    const rawUser = res.user || res;
    if (portal === 'support' && rawUser.role !== ROLES.SUPPORT_STAFF) {
      setStoredToken(res.access_token);
      try { await api.logout(); } catch { /* ignore */ }
      setStoredToken(null);
      const err = new Error('Support Desk login accepts Support Staff accounts only. Use Theater or Super Admin Login for admin portals.');
      err.status = 403;
      throw err;
    }
    setStoredToken(res.access_token);
    setToken(res.access_token);
    const normalized = normalizeUser(rawUser);
    setUser(normalized);
    return normalized;
  };

  const register = async (payload) => {
    const res = await api.register(payload);
    setStoredToken(res.access_token);
    setToken(res.access_token);
    const normalized = normalizeUser(res.user || res);
    setUser(normalized);
    return normalized;
  };

  const logout = async () => {
    try {
      if (getStoredToken()) {
        await api.logout();
      }
    } catch {
      // Ignore network/expired token during sign out
    } finally {
      clearSession();
    }
  };

  const refreshUser = async () => {
    const me = await api.getMe();
    const normalized = normalizeUser(me);
    setUser(normalized);
    return normalized;
  };

  const updateToken = useCallback((newToken) => {
    setStoredToken(newToken);
    setToken(newToken || null);
  }, []);

  const switchPersona = import.meta.env.DEV
    ? async (personaKey) => {
        const persona = DEV_PERSONAS?.[personaKey];
        if (!persona) return null;
        if (persona.role === ROLES.SUPPORT_STAFF) {
          return login(persona.email, persona.password, { portal: 'support' });
        }
        if (persona.role === ROLES.ADMINISTRATOR) {
          const res = await api.login(persona.email, persona.password);
          setStoredToken(res.access_token);
          setToken(res.access_token);
          const normalized = normalizeUser(res.user || res);
          setUser(normalized);
          return normalized;
        }
        if (persona.role === ROLES.THEATER_ADMIN) {
          const res = await api.theaterLogin(persona.email, persona.password);
          setStoredToken(res.access_token);
          setToken(res.access_token);
          const normalized = normalizeUser(res.user || res);
          setUser(normalized);
          return normalized;
        }
        return login(persona.email, persona.password, { portal: 'customer' });
      }
    : undefined;

  return (
    <AuthContext.Provider
      value={{
        user,
        token,
        loading,
        isAuthenticated: Boolean(user && token),
        login,
        register,
        logout,
        refreshUser,
        updateToken,
        clearSession,
        switchPersona,
        DEV_PERSONAS,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) throw new Error('useAuth must be used within AuthProvider');
  return context;
}
