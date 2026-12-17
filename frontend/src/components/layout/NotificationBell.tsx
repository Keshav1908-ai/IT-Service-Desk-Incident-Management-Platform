import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlarmClock, Bell, CheckCheck, CircleCheck, MessageSquare, RotateCcw, ShieldAlert, Ticket, UserPlus } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Link, useNavigate } from "react-router-dom";

import { Button } from "@/components/ui/button";
import { EmptyState, Skeleton } from "@/components/ui/misc";
import { Popover, PopoverContent, PopoverTrigger, Tooltip } from "@/components/ui/overlay";
import { api } from "@/lib/api";
import type { Notification } from "@/lib/types";
import { cn, fmtRelative } from "@/lib/utils";

interface NotificationPage { items: Notification[]; total: number; unread: number; pages: number }

export const NOTIFICATION_ICON: Record<string, ReactNode> = {
  ticket_created: <Ticket />, ticket_assigned: <UserPlus />, ticket_reassigned: <UserPlus />, comment: <MessageSquare />,
  status_changed: <Ticket />, sla_warning: <AlarmClock />, sla_breach: <ShieldAlert />, escalation: <ShieldAlert />,
  resolved: <CircleCheck />, reopened: <RotateCcw />, system: <Bell />,
};
export function notificationTone(type: string) {
  if (type === "sla_breach" || type === "escalation") return "bg-critical-soft text-critical-ink";
  if (type === "sla_warning") return "bg-warning-soft text-warning-ink";
  if (type === "resolved") return "bg-good-soft text-good-ink";
  return "bg-surface-2 text-ink-muted";
}

export function useNotifications(page = 1, unreadOnly = false) {
  return useQuery({
    queryKey: ["notifications", page, unreadOnly],
    queryFn: () => api.get<NotificationPage>("/notifications", { page, page_size: 20, unread_only: unreadOnly }),
    refetchInterval: 60_000, // fallback when the websocket is unavailable
  });
}
export function useUnreadCount(): number {
  return useNotifications().data?.unread ?? 0;
}

export function useNotificationMutations() {
  const qc = useQueryClient();
  const invalidate = () => qc.invalidateQueries({ queryKey: ["notifications"] });
  return {
    markRead: useMutation({ mutationFn: (id: number) => api.put(`/notifications/${id}/read`), onSuccess: invalidate }),
    markAll: useMutation({ mutationFn: () => api.put("/notifications/read-all"), onSuccess: invalidate }),
  };
}

export function NotificationRow({ n, onOpen }: { n: Notification; onOpen: (n: Notification) => void }) {
  return (
    <button onClick={() => onOpen(n)}
      className={cn("flex w-full items-start gap-3 rounded-md px-2.5 py-2 text-left hover:bg-surface-2", !n.is_read && "bg-primary-soft/40")}>
      <span className={cn("mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-full [&_svg]:size-3.5", notificationTone(n.notification_type))}>
        {NOTIFICATION_ICON[n.notification_type] ?? <Bell />}
      </span>
      <span className="min-w-0 flex-1">
        <span className={cn("block truncate text-[13px]", n.is_read ? "text-ink-muted" : "font-medium text-ink")}>{n.title}</span>
        <span className="line-clamp-2 text-[12px] text-ink-muted">{n.message}</span>
        <span className="mt-0.5 block text-[11px] text-ink-subtle">{fmtRelative(n.created_at)}</span>
      </span>
      {!n.is_read && <span className="mt-2 size-2 shrink-0 rounded-full bg-primary" aria-label="Unread" />}
    </button>
  );
}

export function NotificationBell() {
  const [open, setOpen] = useState(false);
  const { data, isLoading } = useNotifications();
  const { markRead, markAll } = useNotificationMutations();
  const navigate = useNavigate();
  const unread = data?.unread ?? 0;

  const openOne = (n: Notification) => {
    if (!n.is_read) markRead.mutate(n.id);
    setOpen(false);
    if (n.related_ticket_id) navigate(`/tickets/${n.related_ticket_id}`);
  };

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <Tooltip content="Notifications">
        <PopoverTrigger asChild>
          <Button variant="ghost" size="icon" className="relative" aria-label={`Notifications${unread ? `, ${unread} unread` : ""}`}>
            <Bell />
            {unread > 0 && (
              <span className="absolute right-1 top-1 flex h-[15px] min-w-[15px] items-center justify-center rounded-full bg-critical px-1 text-[10px] font-semibold leading-none text-white tabular">
                {unread > 99 ? "99+" : unread}
              </span>
            )}
          </Button>
        </PopoverTrigger>
      </Tooltip>
      <PopoverContent align="end" className="w-[min(380px,calc(100vw-1rem))] p-0">
        <div className="flex items-center justify-between border-b border-border px-3.5 py-2.5">
          <span className="text-[13.5px] font-semibold">Notifications</span>
          <Button variant="ghost" size="sm" disabled={!unread} loading={markAll.isPending} onClick={() => markAll.mutate()}>
            <CheckCheck /> Mark all read
          </Button>
        </div>
        <div className="max-h-[420px] overflow-y-auto scrollbar-thin p-1.5">
          {isLoading ? (
            <div className="flex flex-col gap-2 p-2">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-12" />)}</div>
          ) : !data?.items.length ? (
            <EmptyState icon={<Bell />} title="You're all caught up" description="Assignments, replies and SLA alerts will appear here." />
          ) : (
            data.items.map((n) => <NotificationRow key={n.id} n={n} onOpen={openOne} />)
          )}
        </div>
        <div className="border-t border-border px-3.5 py-2 text-center">
          <Link to="/notifications" onClick={() => setOpen(false)} className="text-[12.5px] font-medium text-primary hover:underline">View notification history</Link>
        </div>
      </PopoverContent>
    </Popover>
  );
}
