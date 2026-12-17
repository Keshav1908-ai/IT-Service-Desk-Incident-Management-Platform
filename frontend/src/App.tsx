import { MutationCache, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Component, lazy, Suspense, type ErrorInfo, type ReactNode } from "react";
import { BrowserRouter, Navigate, Outlet, Route, Routes, useLocation } from "react-router-dom";
import { Toaster, toast } from "sonner";

import { AppShell } from "@/components/layout/AppShell";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/misc";
import { TooltipProvider } from "@/components/ui/overlay";
import { ApiError, errorMessage } from "@/lib/api";
import { AuthProvider, PERM, useAuth } from "@/lib/auth";
import { ThemeProvider, useTheme } from "@/lib/theme";

const LoginPage = lazy(() => import("@/pages/LoginPage"));
const DashboardPage = lazy(() => import("@/pages/dashboard/DashboardPage"));
const TicketsPage = lazy(() => import("@/pages/tickets/TicketsPage"));
const TicketDetailPage = lazy(() => import("@/pages/tickets/TicketDetailPage"));
const CreateTicketPage = lazy(() => import("@/pages/tickets/CreateTicketPage"));
const SlaPage = lazy(() => import("@/pages/SlaPage"));
const RecurringPage = lazy(() => import("@/pages/RecurringPage"));
const WorkloadPage = lazy(() => import("@/pages/WorkloadPage"));
const ReportsPage = lazy(() => import("@/pages/ReportsPage"));
const NotificationsPage = lazy(() => import("@/pages/NotificationsPage"));
const ProfilePage = lazy(() => import("@/pages/ProfilePage"));
const UsersPage = lazy(() => import("@/pages/admin/UsersPage"));
const TeamsPage = lazy(() => import("@/pages/admin/TeamsPage"));
const CategoriesPage = lazy(() => import("@/pages/admin/CategoriesPage"));
const SlaPoliciesPage = lazy(() => import("@/pages/admin/SlaPoliciesPage"));
const AutomationPage = lazy(() => import("@/pages/admin/AutomationPage"));
const AuditPage = lazy(() => import("@/pages/admin/AuditPage"));
const SettingsPage = lazy(() => import("@/pages/admin/SettingsPage"));
import { ForbiddenPage, NotFoundPage } from "@/pages/StatusPages";

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 15_000,
      // Polling fallback keeps data fresh when the realtime socket is unavailable.
      refetchInterval: 90_000,
      refetchOnWindowFocus: true,
      retry: (count, err) => !(err instanceof ApiError && err.status >= 400 && err.status < 500) && count < 2,
    },
  },
  mutationCache: new MutationCache({
    onError: (err, _v, _c, mutation) => {
      if (mutation.options.meta?.silent) return;
      toast.error(errorMessage(err));
    },
  }),
});

declare module "@tanstack/react-query" {
  interface Register { mutationMeta: { silent?: boolean } }
}

class ErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) { return { error }; }
  componentDidCatch(error: Error, info: ErrorInfo) { console.error("UI error", error, info.componentStack); }
  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="flex min-h-[60vh] flex-col items-center justify-center gap-3 p-8 text-center">
        <h1 className="text-[18px] font-semibold">This page hit a problem</h1>
        <p className="max-w-md text-[13px] text-ink-muted">The error has been logged to the browser console. Reloading usually fixes it; your data is safe on the server.</p>
        <Button variant="primary" onClick={() => location.reload()}>Reload page</Button>
      </div>
    );
  }
}

function PageFallback() {
  return (
    <div className="flex flex-col gap-4" aria-busy="true" aria-label="Loading">
      <Skeleton className="h-7 w-56" />
      <Skeleton className="h-24" />
      <div className="grid gap-4 lg:grid-cols-2"><Skeleton className="h-64" /><Skeleton className="h-64" /></div>
    </div>
  );
}

function FullScreenLoader() {
  return (
    <div className="flex min-h-screen items-center justify-center">
      <div className="flex items-center gap-3 text-[13px] text-ink-muted">
        <img src="/relay.svg" alt="" className="size-7 animate-pulse rounded-md" /> Restoring your session…
      </div>
    </div>
  );
}

function RequireAuth() {
  const { user, loading, signedOut } = useAuth();
  const location = useLocation();
  if (loading) return <FullScreenLoader />;
  // Remember where an expired session was so sign-in can return there, but not after a deliberate sign-out.
  if (!user) return <Navigate to="/login" replace state={signedOut ? null : { from: location.pathname + location.search }} />;
  return <AppShell />;
}

/** UX guard only — every endpoint is also authorised on the server. */
function RequireAny({ perms }: { perms: string[] }) {
  const { canAny } = useAuth();
  return canAny(...perms) ? <Outlet /> : <ForbiddenPage />;
}

function ThemedToaster() {
  const { resolved } = useTheme();
  return <Toaster theme={resolved} position="bottom-right" closeButton richColors={false} toastOptions={{ className: "text-[13px]" }} />;
}

const STAFF = [PERM.TICKETS_VIEW_ALL, PERM.TICKETS_VIEW_TEAM];

export function AppRoutes() {
  return (
    <Suspense fallback={<PageFallback />}>
      <Routes>
        <Route path="/login" element={<LoginPage />} />
        <Route element={<RequireAuth />}>
          <Route index element={<DashboardPage />} />
          <Route path="tickets">
            <Route element={<RequireAny perms={STAFF} />}>
              <Route index element={<TicketsPage variant="all" />} />
              <Route path="unassigned" element={<TicketsPage variant="unassigned" />} />
              <Route path="escalated" element={<TicketsPage variant="escalated" />} />
            </Route>
            <Route path="mine" element={<TicketsPage variant="mine" />} />
            <Route path="new" element={<CreateTicketPage />} />
            <Route path=":id" element={<TicketDetailPage />} />
          </Route>
          <Route element={<RequireAny perms={[PERM.SLA_VIEW, PERM.SLA_MANAGE]} />}><Route path="sla" element={<SlaPage />} /></Route>
          <Route element={<RequireAny perms={[PERM.RECURRING_VIEW]} />}><Route path="recurring" element={<RecurringPage />} /></Route>
          <Route element={<RequireAny perms={[PERM.WORKLOAD_VIEW]} />}><Route path="workload" element={<WorkloadPage />} /></Route>
          <Route element={<RequireAny perms={[PERM.REPORTS_VIEW]} />}><Route path="reports" element={<ReportsPage />} /></Route>
          <Route path="notifications" element={<NotificationsPage />} />
          <Route path="profile" element={<ProfilePage />} />
          <Route path="admin">
            <Route element={<RequireAny perms={[PERM.USERS_MANAGE]} />}><Route path="users" element={<UsersPage />} /></Route>
            <Route element={<RequireAny perms={[PERM.TEAMS_MANAGE]} />}><Route path="teams" element={<TeamsPage />} /></Route>
            <Route element={<RequireAny perms={[PERM.CATEGORIES_MANAGE]} />}><Route path="categories" element={<CategoriesPage />} /></Route>
            <Route element={<RequireAny perms={[PERM.SLA_MANAGE]} />}><Route path="sla" element={<SlaPoliciesPage />} /></Route>
            <Route element={<RequireAny perms={[PERM.AUTOMATION_MANAGE]} />}><Route path="automation" element={<AutomationPage />} /></Route>
            <Route element={<RequireAny perms={[PERM.AUDIT_VIEW]} />}><Route path="audit" element={<AuditPage />} /></Route>
            <Route element={<RequireAny perms={[PERM.SETTINGS_MANAGE]} />}><Route path="settings" element={<SettingsPage />} /></Route>
          </Route>
          <Route path="*" element={<NotFoundPage />} />
        </Route>
      </Routes>
    </Suspense>
  );
}

export function App() {
  return (
    <ErrorBoundary>
      <QueryClientProvider client={queryClient}>
        <ThemeProvider>
          <AuthProvider>
            <TooltipProvider delayDuration={300}>
              <BrowserRouter>
                <AppRoutes />
              </BrowserRouter>
              <ThemedToaster />
            </TooltipProvider>
          </AuthProvider>
        </ThemeProvider>
      </QueryClientProvider>
    </ErrorBoundary>
  );
}
