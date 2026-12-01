import React, { createContext, useContext, useEffect, useState } from 'react';
import { api } from './api';
import { AppRole, normalizeRole } from './roles';

export type User = {
  id: number;
  username: string;
  role: AppRole;
  full_name: string;
  supplier_id?: number | null;
  must_change_password?: boolean;
};

type AuthContextValue = {
  user: User | null;
  loading: boolean;
  login: (
    username: string,
    password: string
  ) => Promise<{
    ok: boolean;
    error?: string;
    warning?: string | null;
    must_change_password?: boolean;
    role?: AppRole;
  }>;
  logout: () => Promise<void>;
  refreshSession: () => Promise<void>;
  setUser: React.Dispatch<React.SetStateAction<User | null>>;
};

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);

  const refreshSession = async () => {
    const session = await api<User | null>('app:getSession');
    if (session) {
      setUser({ ...session, role: normalizeRole(session.role) });
    } else {
      setUser(null);
    }
  };

  useEffect(() => {
    refreshSession().finally(() => setLoading(false));
  }, []);

  const login = async (username: string, password: string) => {
    const res = await api<{
      ok: boolean;
      error?: string;
      warning?: string | null;
      user?: User;
    }>('auth:login', {
      username,
      password,
    });
    if (res.ok && res.user) {
      const next = {
        ...res.user,
        role: normalizeRole(res.user.role),
        must_change_password: Boolean(res.user.must_change_password),
      };
      setUser(next);
      return {
        ok: true,
        must_change_password: next.must_change_password,
        role: next.role,
      };
    }
    return {
      ok: false,
      error: res.error || 'Login failed',
      warning: res.warning || null,
    };
  };

  const logout = async () => {
    await api('app:logout');
    setUser(null);
  };

  return (
    <AuthContext.Provider value={{ user, loading, login, logout, refreshSession, setUser }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
}
