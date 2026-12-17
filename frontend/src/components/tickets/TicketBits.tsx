import { Link } from "react-router-dom";

import { PriorityBadge, SlaFuse, StatusBadge } from "@/components/domain";
import { Avatar, EmptyState, Skeleton, UserChip } from "@/components/ui/misc";
import { ACTIVITY_LABELS, STATUS_META } from "@/lib/constants";
import type { ActivityFeedItem, TicketListItem, TicketStatus } from "@/lib/types";
import { fmtRelative } from "@/lib/utils";
import { Inbox } from "lucide-react";

/** Compact ticket rows used on dashboards and side panels. */
export function TicketMiniList({ tickets, loading, empty = "Nothing here right now", showAssignee = true, showSla = true }: {
  tickets?: TicketListItem[]; loading?: boolean; empty?: string; showAssignee?: boolean; showSla?: boolean;
}) {
  if (loading) return <div className="flex flex-col gap-2 px-4 pb-4">{[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-10" />)}</div>;
  if (!tickets?.length) return <EmptyState icon={<Inbox />} title={empty} className="py-8" />;
  return (
    <ul className="divide-y divide-border">
      {tickets.map((t) => (
        <li key={t.id}>
          <Link to={`/tickets/${t.id}`} className="grid grid-cols-[1fr_auto] items-center gap-x-4 gap-y-1 px-4 py-2.5 hover:bg-surface-2/60 sm:grid-cols-[minmax(0,1fr)_auto_auto]">
            <span className="min-w-0">
              <span className="flex items-center gap-2">
                <span className="text-[12px] font-medium text-ink-subtle tabular">{t.ticket_number}</span>
                <PriorityBadge priority={t.priority} compact />
              </span>
              <span className="mt-0.5 block truncate text-[13px] font-medium text-ink">{t.title}</span>
            </span>
            {showAssignee && <span className="hidden max-w-[150px] truncate text-[12.5px] sm:block"><UserChip user={t.assigned_engineer} /></span>}
            <span className="flex flex-col items-end gap-1">
              {showSla && t.sla.status && !["met"].includes(t.sla.status) ? <SlaFuse sla={t.sla} width="w-20" /> : <StatusBadge status={t.status} />}
            </span>
          </Link>
        </li>
      ))}
    </ul>
  );
}

export function describeActivity(a: { action: string; old_value: string | null; new_value: string | null }): string {
  const base = ACTIVITY_LABELS[a.action] ?? a.action.replace(/_/g, " ");
  if (a.action === "status_changed" && a.new_value) {
    const to = STATUS_META[a.new_value as TicketStatus]?.label ?? a.new_value;
    return `moved it to ${to}`;
  }
  if (a.action === "priority_changed" && a.new_value) return `changed priority ${a.old_value ?? ""} → ${a.new_value}`;
  if ((a.action === "assigned" || a.action === "reassigned") && a.new_value) return `assigned it to ${a.new_value}`;
  return base;
}

export function ActivityFeed({ items, loading }: { items?: ActivityFeedItem[]; loading?: boolean }) {
  if (loading) return <div className="flex flex-col gap-3 px-4 pb-4">{[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-9" />)}</div>;
  if (!items?.length) return <EmptyState title="No recent activity" className="py-8" />;
  return (
    <ol className="flex flex-col px-4 pb-3">
      {items.map((a) => (
        <li key={a.id} className="flex gap-3 py-2">
          {a.user ? <Avatar name={a.user.full_name} id={a.user.id} size={24} /> :
            <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-surface-2 text-[10px] font-semibold text-ink-subtle">SYS</span>}
          <div className="min-w-0 flex-1 text-[12.5px] leading-snug">
            <p className="text-ink-muted">
              <span className="font-medium text-ink">{a.user?.full_name ?? "Relay automation"}</span> {describeActivity(a)}
            </p>
            <Link to={`/tickets/${a.ticket_id}`} className="block truncate text-ink-muted hover:text-primary">
              <span className="tabular">{a.ticket_number}</span> · {a.ticket_title}
            </Link>
          </div>
          <span className="shrink-0 text-[11px] text-ink-subtle">{fmtRelative(a.created_at)}</span>
        </li>
      ))}
    </ol>
  );
}
