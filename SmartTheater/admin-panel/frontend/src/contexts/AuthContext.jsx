import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { adminApi, getStoredToken, setStoredToken, setUnauthorizedHandler } from '../services/api';
import { ADMIN_PORTAL_ROLES, SUPER_ADMIN_ROLES, THEATER_SCOPED_ROLES } from '../utils/formatters';

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [myTheater, setMyTheater] = useState(null);
  const [loading, setLoading] = useState(true);
  const [sessionMessage, setSessionMessage] = useState('');

  const clearSession = useCallback((message = '') => {
    setStoredToken(null);
    setUser(null);
    setMyTheater(null);
    if (message) setSessionMessage(message);
  }, []);

  const loadMyTheater = useCallback(async (me) => {
    if (!me) return;
    if (THEATER_SCOPED_ROLES.includes(me.role) || SUPER_ADMIN_ROLES.includes(me.role)) {
      try {
        const th = await adminApi.getMyTheater(me.theater_id || undefined);
        setMyTheater(th);
      } catch {
        setMyTheater(null);
      }
    }
  }, []);

  useEffect(() => {
    setUnauthorizedHandler(() => {
      clearSession('Your session expired. Please sign in again.');
    });
    return () => setUnauthorizedHandler(null);
  }, [clearSession]);

  useEffect(() => {
    if (import.meta.env.DEV && window.location.hash.startsWith('#handoff=')) {
      const rawHandoff = decodeURIComponent(window.location.hash.slice('#handoff='.length));
      window.history.replaceState(null, '', window.location.pathname + window.location.search);
      if (rawHandoff) {
        setStoredToken(rawHandoff);
      }
    }
    const token = getStoredToken();
    if (!token) {
      setLoading(false);
      return;
    }
    adminApi
      .getMe()
      .then((me) => {
        if (!ADMIN_PORTAL_ROLES.includes(me?.role)) {
          clearSession('Theater Owner, Staff, or Administrator access required for this portal.');
        } else {
          setUser(me);
          if (me?.role !== 'Booking Staff' && me?.role !== 'Ticket Validator') {
            loadMyTheater(me);
          }
        }
      })
      .catch(() => {
        clearSession();
      })
      .finally(() => setLoading(false));
  }, [clearSession, loadMyTheater]);

  const _finalizeLogin = async (res) => {
    const loggedInUser = res.user || {
      user_id: res.user_id,
      full_name: res.full_name,
      email: res.email,
      role: res.role,
      theater_id: res.theater_id,
    };
    setStoredToken(res.access_token);
    try {
      const fullMe = await adminApi.getMe();
      setUser(fullMe);
      if (fullMe?.role !== 'Booking Staff' && fullMe?.role !== 'Ticket Validator') {
        await loadMyTheater(fullMe);
      }
      return fullMe;
    } catch {
      setUser(loggedInUser);
      return loggedInUser;
    }
  };

  const login = async (email, password) => {
    setSessionMessage('');
    const res = await adminApi.login(email, password);
    const loggedInUser = res.user || { role: res.role };
    if (!ADMIN_PORTAL_ROLES.includes(loggedInUser.role)) {
      setStoredToken(res.access_token);
      try { await adminApi.logout(); } catch { /* ignore */ }
      setStoredToken(null);
      setUser(null);
      const err = new Error(`Access denied: '${loggedInUser.role}' accounts cannot open this portal.`);
      err.status = 403;
      throw err;
    }
    return _finalizeLogin(res);
  };

  const loginTheater = async (email, password) => {
    setSessionMessage('');
    const res = await adminApi.theaterLogin(email, password);
    return _finalizeLogin(res);
  };

  const loginSuperAdmin = async (email, password) => {
    setSessionMessage('');
    const res = await adminApi.superAdminLogin(email, password);
    return _finalizeLogin(res);
  };

  const logout = async () => {
    try {
      if (getStoredToken()) await adminApi.logout();
    } catch {
      // Clear local state regardless
    } finally {
      clearSession('');
    }
  };

  const isSuperAdmin = Boolean(user && SUPER_ADMIN_ROLES.includes(user.role));
  const isTheaterScoped = Boolean(user && THEATER_SCOPED_ROLES.includes(user.role));

  return (
    <AuthContext.Provider
      value={{
        user,
        myTheater,
        setMyTheater,
        isSuperAdmin,
        isTheaterScoped,
        loading,
        sessionMessage,
        setSessionMessage,
        login,
        loginTheater,
        loginSuperAdmin,
        logout,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  return useContext(AuthContext);
}

