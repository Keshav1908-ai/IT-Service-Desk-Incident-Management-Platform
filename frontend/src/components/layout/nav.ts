import {
  Activity, AlarmClock, BarChart3, Bot, FileClock, FolderTree, Inbox, LayoutDashboard, ListTodo, PlusCircle, Repeat2,
  Settings, ShieldAlert, Timer, Users, UsersRound, type LucideIcon,
} from "lucide-react";

import { PERM } from "@/lib/auth";

export interface NavItem {
  to: string;
  label: string;
  icon: LucideIcon;
  /** Visible when the user has ANY of these permissions (empty = everyone). */
  anyOf?: string[];
  shortcut?: string;
  end?: boolean;
}
export interface NavSection { label: string; items: NavItem[] }

const STAFF = [PERM.TICKETS_VIEW_ALL, PERM.TICKETS_VIEW_TEAM];

export const NAV: NavSection[] = [
  { label: "Overview", items: [{ to: "/", label: "Dashboard", icon: LayoutDashboard, end: true, shortcut: "G D" }] },
  {
    label: "Service management",
    items: [
      { to: "/tickets", label: "All tickets", icon: ListTodo, anyOf: STAFF, end: true, shortcut: "G T" },
      { to: "/tickets/mine", label: "My tickets", icon: Inbox, shortcut: "G M" },
      { to: "/tickets/new", label: "Create ticket", icon: PlusCircle, shortcut: "C" },
      { to: "/tickets/unassigned", label: "Unassigned queue", icon: AlarmClock, anyOf: STAFF },
      { to: "/tickets/escalated", label: "Escalated incidents", icon: ShieldAlert, anyOf: STAFF },
    ],
  },
  {
    label: "Operations",
    items: [
      { to: "/sla", label: "SLA monitoring", icon: Timer, anyOf: [PERM.SLA_VIEW] },
      { to: "/recurring", label: "Recurring incidents", icon: Repeat2, anyOf: [PERM.RECURRING_VIEW] },
      { to: "/workload", label: "Engineer workload", icon: Activity, anyOf: [PERM.WORKLOAD_VIEW] },
      { to: "/reports", label: "Reports & analytics", icon: BarChart3, anyOf: [PERM.REPORTS_VIEW] },
    ],
  },
  {
    label: "Administration",
    items: [
      { to: "/admin/users", label: "User management", icon: Users, anyOf: [PERM.USERS_MANAGE] },
      { to: "/admin/teams", label: "Support teams", icon: UsersRound, anyOf: [PERM.TEAMS_MANAGE] },
      { to: "/admin/categories", label: "Categories", icon: FolderTree, anyOf: [PERM.CATEGORIES_MANAGE] },
      { to: "/admin/sla", label: "SLA policies", icon: Timer, anyOf: [PERM.SLA_MANAGE] },
      { to: "/admin/automation", label: "Automation rules", icon: Bot, anyOf: [PERM.AUTOMATION_MANAGE] },
      { to: "/admin/audit", label: "Audit logs", icon: FileClock, anyOf: [PERM.AUDIT_VIEW] },
      { to: "/admin/settings", label: "Settings", icon: Settings, anyOf: [PERM.SETTINGS_MANAGE] },
    ],
  },
];

export function visibleNav(canAny: (...p: string[]) => boolean): NavSection[] {
  return NAV.map((s) => ({ ...s, items: s.items.filter((i) => !i.anyOf?.length || canAny(...i.anyOf)) })).filter((s) => s.items.length);
}

/** Breadcrumb labels for path segments. */
export const CRUMBS: Record<string, string> = {
  tickets: "Tickets", mine: "My tickets", new: "Create ticket", unassigned: "Unassigned queue", escalated: "Escalated",
  sla: "SLA", recurring: "Recurring incidents", workload: "Engineer workload", reports: "Reports & analytics",
  admin: "Administration", users: "Users", teams: "Support teams", categories: "Categories", automation: "Automation rules",
  audit: "Audit logs", settings: "Settings", profile: "Profile", notifications: "Notifications",
};
