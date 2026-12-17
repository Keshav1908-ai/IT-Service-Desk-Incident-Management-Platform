import type { Priority, SLAStatus, TicketStatus } from "./types";

export const PRIORITY_META: Record<Priority, { label: string; short: string; bars: number; tone: string; text: string; soft: string; color: string }> = {
  P1: { label: "Critical", short: "P1", bars: 4, tone: "bg-critical", text: "text-critical-ink", soft: "bg-critical-soft", color: "var(--critical)" },
  P2: { label: "High", short: "P2", bars: 3, tone: "bg-serious", text: "text-serious-ink", soft: "bg-serious-soft", color: "var(--serious)" },
  P3: { label: "Medium", short: "P3", bars: 2, tone: "bg-warning", text: "text-warning-ink", soft: "bg-warning-soft", color: "var(--warning)" },
  P4: { label: "Low", short: "P4", bars: 1, tone: "bg-ink-subtle", text: "text-ink-muted", soft: "bg-surface-2", color: "var(--ink-subtle)" },
};

export const STATUS_META: Record<TicketStatus, { label: string; dot: string; chip: string }> = {
  open: { label: "Open", dot: "bg-[#8791a2]", chip: "bg-surface-2 text-ink" },
  acknowledged: { label: "Acknowledged", dot: "bg-[#5aa6e8]", chip: "bg-info-soft text-info-ink" },
  assigned: { label: "Assigned", dot: "bg-[#7a62e6]", chip: "bg-[#eeebfc] text-[#4b34b8] dark:bg-[#1e1940] dark:text-[#b4a6f4]" },
  in_progress: { label: "In progress", dot: "bg-[#257de0]", chip: "bg-info-soft text-info-ink" },
  pending_requester: { label: "Pending requester", dot: "bg-warning", chip: "bg-warning-soft text-warning-ink" },
  pending_external: { label: "Pending external", dot: "bg-warning", chip: "bg-warning-soft text-warning-ink" },
  escalated: { label: "Escalated", dot: "bg-critical", chip: "bg-critical-soft text-critical-ink" },
  resolved: { label: "Resolved", dot: "bg-good", chip: "bg-good-soft text-good-ink" },
  closed: { label: "Closed", dot: "bg-ink-subtle", chip: "bg-surface-2 text-ink-muted" },
  reopened: { label: "Reopened", dot: "bg-[#e24d8b]", chip: "bg-[#fce9f1] text-[#a3245a] dark:bg-[#36142a] dark:text-[#f09cc0]" },
};

export const SLA_META: Record<SLAStatus, { label: string; bar: string; text: string; soft: string }> = {
  on_track: { label: "On track", bar: "bg-good", text: "text-good-ink", soft: "bg-good-soft" },
  approaching: { label: "Approaching", bar: "bg-warning", text: "text-warning-ink", soft: "bg-warning-soft" },
  at_risk: { label: "At risk", bar: "bg-serious", text: "text-serious-ink", soft: "bg-serious-soft" },
  breached: { label: "Breached", bar: "bg-critical", text: "text-critical-ink", soft: "bg-critical-soft" },
  met: { label: "Met", bar: "bg-good", text: "text-good-ink", soft: "bg-good-soft" },
  paused: { label: "Paused", bar: "bg-ink-subtle", text: "text-ink-muted", soft: "bg-surface-2" },
};

export const KANBAN_COLUMNS: { key: string; label: string; statuses: TicketStatus[]; drop: TicketStatus }[] = [
  { key: "open", label: "Open", statuses: ["open", "reopened"], drop: "open" },
  { key: "acknowledged", label: "Acknowledged", statuses: ["acknowledged"], drop: "acknowledged" },
  { key: "assigned", label: "Assigned", statuses: ["assigned"], drop: "assigned" },
  { key: "in_progress", label: "In progress", statuses: ["in_progress"], drop: "in_progress" },
  { key: "pending", label: "Pending", statuses: ["pending_requester", "pending_external"], drop: "pending_requester" },
  { key: "escalated", label: "Escalated", statuses: ["escalated"], drop: "escalated" },
  { key: "resolved", label: "Resolved", statuses: ["resolved"], drop: "resolved" },
];

export const ACTIVITY_LABELS: Record<string, string> = {
  created: "created the ticket",
  assigned: "assigned the ticket",
  reassigned: "reassigned the ticket",
  unassigned: "unassigned the ticket",
  acknowledged: "acknowledged the ticket",
  status_changed: "changed status",
  priority_changed: "changed priority",
  escalated: "escalated the ticket",
  sla_warning: "SLA warning",
  automation_alert: "automation alert",
  resolved: "resolved the ticket",
  closed: "closed the ticket",
  reopened: "reopened the ticket",
  comment: "replied",
  internal_note: "added an internal note",
  attachment_added: "attached a file",
  rated: "rated the support",
  updated: "updated details",
  assignment_rejected: "declined the assignment",
  auto_assign_failed: "auto-assignment found no engineer",
  recurring_detected: "linked to a recurring pattern",
};

export const ROLE_LABELS: Record<string, string> = {
  admin: "Administrator",
  manager: "IT manager",
  engineer: "Support engineer",
  employee: "Employee",
};

export const RANGE_OPTIONS = [
  { value: "7d", label: "Last 7 days" },
  { value: "30d", label: "Last 30 days" },
  { value: "90d", label: "Last 90 days" },
  { value: "custom", label: "Custom range" },
] as const;

export const SERIES = ["var(--series-1)", "var(--series-2)", "var(--series-3)", "var(--series-4)",
  "var(--series-5)", "var(--series-6)", "var(--series-7)", "var(--series-8)"];
