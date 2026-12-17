import { useQueryClient } from "@tanstack/react-query";
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";

import { api, refreshSession, tokenStore } from "./api";
import type { Me } from "./types";

interface AuthState {
  user: Me | null;
  loading: boolean;
  login: (email: string, password: string) => Promise<Me>;
  logout: () => Promise<void>;
  setUser: (u: Me) => void;
  /** True after the user signed out on purpose (vs. an expired session). */
  signedOut: boolean;
  can: (...perms: string[]) => boolean;
  canAny: (...perms: string[]) => boolean;
}

const AuthContext = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<Me | null>(null);
  const [loading, setLoading] = useState(true);
  const [signedOut, setSignedOut] = useState(false);
  const qc = useQueryClient();

  useEffect(() => {
    let alive = true;
    tokenStore.onExpired(() => {
      setUser(null);
      qc.clear();
    });
    refreshSession().then((data) => {
      if (!alive) return;
      const payload = data as unknown as { user?: Me } | null;
      if (payload?.user) setUser(payload.user);
      setLoading(false);
    });
    return () => {
      alive = false;
    };
  }, [qc]);

  const login = useCallback(async (email: string, password: string) => {
    const data = await api.post<{ access_token: string; user: Me }>("/auth/login", { email, password });
    tokenStore.set(data.access_token);
    setSignedOut(false);
    setUser(data.user);
    return data.user;
  }, []);

  const logout = useCallback(async () => {
    try {
      await api.post("/auth/logout");
    } catch {
      /* ignore */
    }
    tokenStore.set(null);
    setSignedOut(true);
    setUser(null);
    qc.clear();
  }, [qc]);

  const value = useMemo<AuthState>(() => {
    const perms = new Set(user?.permissions ?? []);
    return {
      user,
      loading,
      login,
      logout,
      setUser,
      signedOut,
      can: (...p) => p.every((x) => perms.has(x)),
      canAny: (...p) => p.some((x) => perms.has(x)),
    };
  }, [user, loading, signedOut, login, logout]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthState {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used within AuthProvider");
  return ctx;
}

export const PERM = {
  TICKETS_VIEW_ALL: "tickets.view_all",
  TICKETS_VIEW_TEAM: "tickets.view_team",
  TICKETS_BULK: "tickets.bulk_update",
  TICKETS_ASSIGN: "tickets.assign",
  USERS_VIEW: "users.view",
  USERS_MANAGE: "users.manage",
  TEAMS_MANAGE: "teams.manage",
  CATEGORIES_MANAGE: "categories.manage",
  SLA_VIEW: "sla.view",
  SLA_MANAGE: "sla.manage",
  AUTOMATION_MANAGE: "automation.manage",
  AUDIT_VIEW: "audit.view",
  REPORTS_VIEW: "reports.view",
  WORKLOAD_VIEW: "workload.view",
  RECURRING_VIEW: "recurring.view",
  RECURRING_MANAGE: "recurring.manage",
  SETTINGS_MANAGE: "settings.manage",
  DASHBOARD_ADMIN: "dashboard.admin",
  DASHBOARD_MANAGER: "dashboard.manager",
  DASHBOARD_ENGINEER: "dashboard.engineer",
  COMMENTS_INTERNAL: "comments.internal",
} as const;
