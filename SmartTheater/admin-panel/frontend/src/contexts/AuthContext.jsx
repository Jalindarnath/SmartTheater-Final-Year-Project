import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { adminApi, getStoredToken, setStoredToken, setUnauthorizedHandler } from '../services/api';
import { ROLES } from '../utils/formatters';

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);
  const [sessionMessage, setSessionMessage] = useState('');

  const clearSession = useCallback((message = '') => {
    setStoredToken(null);
    setUser(null);
    if (message) setSessionMessage(message);
  }, []);

  useEffect(() => {
    setUnauthorizedHandler(() => {
      clearSession('Your administrator session expired. Please sign in again.');
    });
    return () => setUnauthorizedHandler(null);
  }, [clearSession]);

  useEffect(() => {
    const token = getStoredToken();
    if (!token) {
      setLoading(false);
      return;
    }
    adminApi
      .getMe()
      .then((me) => {
        if (me?.role !== ROLES.ADMINISTRATOR) {
          clearSession('Administrator access required for this portal.');
        } else {
          setUser(me);
        }
      })
      .catch(() => {
        clearSession();
      })
      .finally(() => setLoading(false));
  }, [clearSession]);

  const login = async (email, password) => {
    setSessionMessage('');
    const res = await adminApi.login(email, password);
    const loggedInUser = res.user || {
      user_id: res.user_id,
      full_name: res.full_name,
      email: res.email,
      role: res.role,
    };
    if (loggedInUser.role !== ROLES.ADMINISTRATOR) {
      // Immediately revoke non-admin token issued during central /auth/login
      setStoredToken(res.access_token);
      try {
        await adminApi.logout();
      } catch {
        // Ignore logout error
      }
      setStoredToken(null);
      setUser(null);
      const err = new Error(
        `Access denied: '${loggedInUser.role}' accounts cannot open the Admin Panel. Administrator role required.`,
      );
      err.status = 403;
      throw err;
    }
    setStoredToken(res.access_token);
    try {
      const fullMe = await adminApi.getMe();
      setUser(fullMe);
      return fullMe;
    } catch {
      setUser(loggedInUser);
      return loggedInUser;
    }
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

  return (
    <AuthContext.Provider value={{ user, loading, sessionMessage, setSessionMessage, login, logout }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  return useContext(AuthContext);
}

