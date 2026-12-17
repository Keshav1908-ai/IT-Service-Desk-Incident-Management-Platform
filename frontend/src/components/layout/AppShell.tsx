import { useQuery } from "@tanstack/react-query";
import { ChevronRight, ChevronsLeft, ChevronsRight, LogOut, Menu, Moon, Monitor, Search, Sun, UserRound, X } from "lucide-react";
import { useEffect, useState } from "react";
import { Link, NavLink, Outlet, useLocation, useNavigate } from "react-router-dom";

import { Button } from "@/components/ui/button";
import { Avatar, Kbd } from "@/components/ui/misc";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger, Tooltip,
} from "@/components/ui/overlay";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { ROLE_LABELS } from "@/lib/constants";
import { useRealtime } from "@/lib/realtime";
import { useTheme } from "@/lib/theme";
import type { Lookups } from "@/lib/types";
import { cn } from "@/lib/utils";
import { CommandPalette } from "./CommandPalette";
import { CRUMBS, visibleNav } from "./nav";
import { NotificationBell, useUnreadCount } from "./NotificationBell";
import { useShortcuts } from "./shortcuts";

function Brand({ collapsed }: { collapsed: boolean }) {
  return (
    <Link to="/" className="flex items-center gap-2.5 px-1 py-0.5" aria-label="Relay home">
      <img src="/relay.svg" alt="" className="size-7 rounded-md ring-1 ring-white/10" />
      {!collapsed && (
        <span className="leading-tight">
          <span className="block text-[14px] font-semibold tracking-[-0.01em] text-white">Relay</span>
          <span className="block text-[11px] text-sidebar-muted">Service Desk</span>
        </span>
      )}
    </Link>
  );
}

function Sidebar({ collapsed, onToggle, mobileOpen, onClose }: { collapsed: boolean; onToggle: () => void; mobileOpen: boolean; onClose: () => void }) {
  const { user, canAny, logout } = useAuth();
  const unread = useUnreadCount();
  const sections = visibleNav(canAny);
  const navigate = useNavigate();
  return (
    <>
      {mobileOpen && <div className="fixed inset-0 z-30 bg-black/40 lg:hidden" onClick={onClose} aria-hidden />}
      <aside
        className={cn(
          "fixed inset-y-0 left-0 z-40 flex flex-col border-r border-sidebar-border bg-sidebar text-sidebar-ink transition-[width,transform] duration-200",
          collapsed ? "lg:w-[60px]" : "lg:w-[232px]", "w-[248px]",
          mobileOpen ? "translate-x-0" : "-translate-x-full lg:translate-x-0",
        )}
        aria-label="Main navigation"
      >
        <div className={cn("flex h-14 items-center justify-between px-3", collapsed && "lg:justify-center")}>
          <Brand collapsed={collapsed} />
          <button className="text-sidebar-muted hover:text-white lg:hidden" onClick={onClose} aria-label="Close menu"><X className="size-5" /></button>
        </div>
        <nav className="sidebar-scroll flex-1 overflow-y-auto px-2 pb-3">
          {sections.map((section) => (
            <div key={section.label} className="mt-4 first:mt-1">
              {!collapsed ? (
                <p className="px-2.5 pb-1.5 text-[11.5px] font-medium text-sidebar-muted">{section.label}</p>
              ) : (
                <div className="mx-auto mb-2 hidden h-px w-6 bg-sidebar-border lg:block" />
              )}
              <ul className="flex flex-col gap-0.5">
                {section.items.map((item) => (
                  <li key={item.to}>
                    <Tooltip content={collapsed ? item.label : undefined} side="right">
                      <NavLink to={item.to} end={item.end} onClick={onClose}
                        className={({ isActive }) => cn(
                          "group relative flex h-8 items-center gap-2.5 rounded-md px-2.5 text-[13px] transition-colors",
                          collapsed && "lg:justify-center lg:px-0",
                          isActive ? "bg-sidebar-2 font-medium text-white" : "text-sidebar-ink/85 hover:bg-sidebar-2/60 hover:text-white",
                        )}>
                        {({ isActive }) => (
                          <>
                            {isActive && <span className="absolute left-0 top-1.5 bottom-1.5 w-[2px] rounded-full bg-sidebar-accent" aria-hidden />}
                            <item.icon className={cn("size-4 shrink-0", isActive ? "text-sidebar-accent" : "text-sidebar-muted group-hover:text-sidebar-ink")} />
                            <span className={cn("truncate", collapsed && "lg:hidden")}>{item.label}</span>
                          </>
                        )}
                      </NavLink>
                    </Tooltip>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </nav>
        <div className="border-t border-sidebar-border p-2">
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button className={cn("flex w-full items-center gap-2.5 rounded-md p-1.5 text-left hover:bg-sidebar-2", collapsed && "lg:justify-center")}
                aria-label="Account menu">
                <span className="relative">
                  <Avatar name={user?.full_name} id={user?.id} size={28} />
                  {unread > 0 && <span className="absolute -right-0.5 -top-0.5 size-2.5 rounded-full bg-sidebar-accent ring-2 ring-sidebar" aria-label={`${unread} unread notifications`} />}
                </span>
                <span className={cn("min-w-0 flex-1", collapsed && "lg:hidden")}>
                  <span className="block truncate text-[12.5px] font-medium text-white">{user?.full_name}</span>
                  <span className="block truncate text-[11px] text-sidebar-muted">{ROLE_LABELS[user?.role.name ?? ""]}</span>
                </span>
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent side="top" align="start" className="w-56">
              <DropdownMenuLabel>{user?.email}</DropdownMenuLabel>
              <DropdownMenuItem onSelect={() => navigate("/profile")}><UserRound /> Profile & password</DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem destructive onSelect={() => void logout()}><LogOut /> Sign out</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
          <button onClick={onToggle}
            className="mt-1 hidden h-7 w-full items-center justify-center gap-2 rounded-md text-[12px] text-sidebar-muted hover:bg-sidebar-2 hover:text-white lg:flex"
            aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}>
            {collapsed ? <ChevronsRight className="size-4" /> : <><ChevronsLeft className="size-4" /> Collapse</>}
          </button>
        </div>
      </aside>
    </>
  );
}

function Breadcrumbs() {
  const { pathname } = useLocation();
  const parts = pathname.split("/").filter(Boolean);
  if (!parts.length) return <span className="text-[13px] font-medium">Dashboard</span>;
  return (
    <nav aria-label="Breadcrumb" className="flex min-w-0 items-center gap-1 text-[13px]">
      {parts.map((p, i) => {
        const to = "/" + parts.slice(0, i + 1).join("/");
        const last = i === parts.length - 1;
        const label = CRUMBS[p] ?? (parts[0] === "tickets" && /^\d+$/.test(p) ? "Ticket" : p);
        return (
          <span key={to} className="flex min-w-0 items-center gap-1">
            {i > 0 && <ChevronRight className="size-3.5 shrink-0 text-ink-subtle" />}
            {last || p === "admin" ? (
              <span className={cn("truncate", last ? "font-medium text-ink" : "text-ink-muted")}>{label}</span>
            ) : (
              <Link to={to} className="truncate text-ink-muted hover:text-ink">{label}</Link>
            )}
          </span>
        );
      })}
    </nav>
  );
}

function ThemeSwitcher() {
  const { theme, setTheme, resolved } = useTheme();
  return (
    <DropdownMenu>
      <Tooltip content="Theme">
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="icon" aria-label="Change theme">{resolved === "dark" ? <Moon /> : <Sun />}</Button>
        </DropdownMenuTrigger>
      </Tooltip>
      <DropdownMenuContent className="w-40">
        {([["light", "Light", Sun], ["dark", "Dark", Moon], ["system", "System", Monitor]] as const).map(([v, l, Icon]) => (
          <DropdownMenuItem key={v} onSelect={() => setTheme(v)} className={theme === v ? "font-semibold" : ""}>
            <Icon /> {l}{theme === v && <span className="ml-auto text-primary">✓</span>}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function AppShell() {
  const { user } = useAuth();
  const [collapsed, setCollapsed] = useState(() => localStorage.getItem("relay-sidebar") === "collapsed");
  const [mobileOpen, setMobileOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const realtime = useRealtime(!!user);
  const { data: lookups } = useQuery({ queryKey: ["lookups"], queryFn: () => api.get<Lookups>("/lookups"), staleTime: 5 * 60_000 });
  useShortcuts({ openPalette: () => setPaletteOpen(true) });

  useEffect(() => localStorage.setItem("relay-sidebar", collapsed ? "collapsed" : "expanded"), [collapsed]);

  return (
    <div className="min-h-screen">
      <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:left-2 focus:top-2 focus:z-[100] focus:rounded-md focus:bg-surface focus:px-3 focus:py-2">Skip to content</a>
      <Sidebar collapsed={collapsed} onToggle={() => setCollapsed((c) => !c)} mobileOpen={mobileOpen} onClose={() => setMobileOpen(false)} />
      <div className={cn("flex min-h-screen flex-col transition-[padding] duration-200", collapsed ? "lg:pl-[60px]" : "lg:pl-[232px]")}>
        {lookups?.demo_mode && (
          <div className="border-b border-warning/30 bg-warning-soft px-4 py-1 text-center text-[12px] text-warning-ink">
            Demonstration environment — all people, tickets and activity are sample data.
          </div>
        )}
        <header className="sticky top-0 z-20 flex h-14 items-center gap-3 border-b border-border bg-background/85 px-4 backdrop-blur-md lg:px-6">
          <Button variant="ghost" size="icon" className="lg:hidden" onClick={() => setMobileOpen(true)} aria-label="Open menu"><Menu /></Button>
          <div className="min-w-0 flex-1"><Breadcrumbs /></div>
          <button onClick={() => setPaletteOpen(true)}
            className="hidden h-8 w-64 items-center gap-2 rounded-md border border-border bg-surface px-2.5 text-[13px] text-ink-subtle shadow-[var(--shadow-sm)] hover:border-border-strong md:flex"
            aria-label="Search">
            <Search className="size-4" /> <span className="flex-1 text-left">Search tickets, people…</span><Kbd>Ctrl K</Kbd>
          </button>
          <Button variant="ghost" size="icon" className="md:hidden" onClick={() => setPaletteOpen(true)} aria-label="Search"><Search /></Button>
          <Tooltip content={realtime === "live" ? "Live updates connected" : "Live updates unavailable — refreshing periodically"}>
            <span className={cn("hidden size-2 rounded-full sm:block", realtime === "live" ? "bg-good" : realtime === "connecting" ? "bg-warning" : "bg-ink-subtle")}
              aria-label={`Realtime ${realtime}`} />
          </Tooltip>
          <NotificationBell />
          <ThemeSwitcher />
        </header>
        <main id="main" className="mx-auto w-full max-w-[1440px] flex-1 px-4 py-6 lg:px-8">
          <Outlet />
        </main>
      </div>
      <CommandPalette open={paletteOpen} onOpenChange={setPaletteOpen} />
    </div>
  );
}
