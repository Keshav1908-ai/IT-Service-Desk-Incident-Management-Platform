export type RoleName = "admin" | "manager" | "engineer" | "employee";
export type Priority = "P1" | "P2" | "P3" | "P4";
export type Level = "high" | "medium" | "low";
export type TicketStatus =
  | "open" | "acknowledged" | "assigned" | "in_progress" | "pending_requester"
  | "pending_external" | "escalated" | "resolved" | "closed" | "reopened";
export type SLAStatus = "on_track" | "approaching" | "at_risk" | "breached" | "met" | "paused";

export interface Page<T> {
  items: T[];
  total: number;
  page: number;
  page_size: number;
  pages: number;
}

export interface UserBrief {
  id: number;
  full_name: string;
  email: string;
  job_title?: string | null;
  role_name?: string | null;
}
export interface Department { id: number; name: string; description?: string | null }
export interface TeamBrief { id: number; name: string }
export interface Role { id: number; name: RoleName; description?: string | null }

export interface User {
  id: number;
  full_name: string;
  email: string;
  job_title: string | null;
  phone: string | null;
  department: Department | null;
  role: Role;
  is_active: boolean;
  is_available: boolean;
  last_login_at: string | null;
  created_at: string;
  assigned_ticket_count: number;
  active_ticket_count: number;
  teams: TeamBrief[];
  skill_category_ids: number[];
}
export interface Me extends User { permissions: string[] }

export interface CategoryBrief { id: number; name: string; color?: string | null; icon?: string | null }

export interface SLAInfo {
  status: SLAStatus | null;
  percent_consumed: number | null;
  remaining_seconds: number | null;
  is_paused: boolean;
  response_status: SLAStatus | null;
  response_remaining_seconds: number | null;
  policy_name: string | null;
}

export interface TicketListItem {
  id: number;
  ticket_number: string;
  title: string;
  status: TicketStatus;
  priority: Priority;
  calculated_priority: Priority;
  priority_overridden: boolean;
  impact: Level;
  urgency: Level;
  category: CategoryBrief;
  requester: UserBrief;
  assigned_engineer: UserBrief | null;
  assigned_team: TeamBrief | null;
  affected_department: Department | null;
  affected_service: string | null;
  escalation_level: number;
  reopen_count: number;
  created_at: string;
  updated_at: string;
  response_deadline: string | null;
  resolution_deadline: string | null;
  resolved_at: string | null;
  sla: SLAInfo;
  recurring: { id: number; title: string; occurrence_count: number } | null;
  comment_count: number;
  allowed_transitions: TicketStatus[];
}

export type TicketAction =
  | "acknowledge" | "assign" | "self_assign" | "reject_assignment" | "start" | "pend" | "escalate"
  | "resolve" | "close" | "reopen" | "rate" | "override_priority" | "edit" | "delete" | "comment" | "internal_note";

export interface TicketDetail extends TicketListItem {
  description: string;
  subcategory: { id: number; name: string } | null;
  contact_method: string;
  contact_details: string | null;
  pending_reason: string | null;
  resolution_notes: string | null;
  resolution_code: string | null;
  satisfaction_rating: number | null;
  satisfaction_comment: string | null;
  acknowledged_at: string | null;
  first_response_at: string | null;
  closed_at: string | null;
  sla_started_at: string | null;
  sla_cycle: number;
  attachment_count: number;
  available_actions: TicketAction[];
}

export interface Attachment {
  id: number;
  ticket_id: number;
  comment_id: number | null;
  file_name: string;
  file_type: string;
  file_size: number;
  is_internal: boolean;
  created_at: string;
  uploader: UserBrief;
}

export interface Comment {
  id: number;
  ticket_id: number;
  content: string;
  is_internal: boolean;
  created_at: string;
  author: UserBrief;
  author_is_staff: boolean;
  attachments: Attachment[];
}

export interface Activity {
  id: number;
  action: string;
  old_value: string | null;
  new_value: string | null;
  meta: Record<string, unknown> | null;
  is_internal: boolean;
  created_at: string;
  user: UserBrief | null;
}

export interface EscalationEvent {
  id: number;
  kind: string;
  level: number;
  reason: string;
  rule_key: string;
  sla_cycle: number;
  created_at: string;
  triggered_by: UserBrief | null;
  assignee_at_time: UserBrief | null;
}

export interface Notification {
  id: number;
  title: string;
  message: string;
  notification_type: string;
  related_ticket_id: number | null;
  is_read: boolean;
  created_at: string;
}

export interface Lookups {
  categories: { id: number; name: string; color: string | null; icon: string | null; description: string | null;
    subcategories: { id: number; name: string }[] }[];
  departments: Department[];
  teams: TeamBrief[];
  statuses: { value: TicketStatus; label: string }[];
  priorities: { value: Priority; label: string }[];
  levels: Level[];
  contact_methods: string[];
  organization_name: string;
  demo_mode: boolean;
}

export interface Team {
  id: number;
  name: string;
  description: string | null;
  is_active: boolean;
  team_lead: UserBrief | null;
  members: UserBrief[];
  active_ticket_count: number;
  category_names: string[];
}

export interface Category {
  id: number;
  name: string;
  description: string | null;
  icon: string | null;
  color: string | null;
  is_active: boolean;
  default_team: TeamBrief | null;
  subcategories: { id: number; name: string; is_active: boolean }[];
  ticket_count: number;
}

export interface Calendar {
  id: number;
  name: string;
  timezone: string;
  configuration: { mode: "business" | "24x7"; work_days?: number[]; start?: string; end?: string };
  holidays: { id: number; holiday_date: string; description: string | null }[];
}

export interface SLAPolicy {
  id: number;
  name: string;
  priority: Priority;
  response_time_minutes: number;
  resolution_time_minutes: number;
  business_calendar_id: number;
  calendar: Calendar;
  is_active: boolean;
  updated_at: string;
}

export interface EscalationRule {
  id: number;
  name: string;
  priority: Priority | null;
  sla_type: "response" | "resolution";
  threshold_percentage: number;
  target_role: "engineer" | "team_lead" | "manager";
  mark_escalated: boolean;
  is_active: boolean;
}

export interface AutomationRule {
  id: number;
  name: string;
  description: string | null;
  trigger_type: "ticket_created" | "unacknowledged" | "critical_unresolved" | "repeated_reopen";
  conditions: Record<string, unknown>;
  actions: Record<string, unknown>;
  is_active: boolean;
  updated_at: string;
}

export interface AuditLog {
  id: number;
  action: string;
  entity_type: string;
  entity_id: string | null;
  ticket_id: number | null;
  old_value: Record<string, unknown> | null;
  new_value: Record<string, unknown> | null;
  meta: Record<string, unknown> | null;
  ip_address: string | null;
  created_at: string;
  user: UserBrief | null;
}

export interface RecurringIncident {
  id: number;
  title: string;
  category_id: number | null;
  category_name: string | null;
  affected_service: string | null;
  keywords: string[] | null;
  occurrence_count: number;
  status: "active" | "investigating" | "resolved";
  notes: string | null;
  first_detected_at: string;
  last_detected_at: string;
  open_ticket_count: number;
}

export interface ActivityFeedItem {
  id: number;
  action: string;
  old_value: string | null;
  new_value: string | null;
  created_at: string;
  ticket_id: number;
  ticket_number: string;
  ticket_title: string;
  user: { id: number; full_name: string } | null;
}

export interface PeriodMetrics {
  created: number;
  resolved: number;
  sla_compliance: number | null;
  avg_first_response_minutes: number | null;
  avg_resolution_minutes: number | null;
  csat: number | null;
}
export interface Kpis {
  current: PeriodMetrics;
  previous: PeriodMetrics;
  trend: Partial<Record<keyof PeriodMetrics, number | null>>;
}
export interface Distribution { key: string; label: string; value: number; color?: string | null }
export interface VolumePoint { date: string; created: number; resolved: number }
export interface SlaTrendPoint { date: string; resolved: number; met: number; compliance: number | null }
export interface SlaHealth {
  counts: Record<"on_track" | "approaching" | "at_risk" | "breached" | "paused" | "none", number>;
  total_active: number;
}
export interface WorkloadRow {
  engineer: { id: number; full_name: string; email: string; job_title: string | null };
  is_available: boolean;
  active: number;
  by_priority: Record<Priority, number>;
  in_progress: number;
  at_risk: number;
  breached: number;
  resolved: number;
  avg_resolution_hours: number | null;
  sla_compliance: number | null;
  csat: number | null;
}
export interface TeamPerformance {
  team: TeamBrief;
  active: number;
  resolved: number;
  sla_compliance: number | null;
  avg_resolution_hours: number | null;
}
export interface Period { range: string; start: string; end: string }
