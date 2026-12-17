import { Bell, CheckCheck } from "lucide-react";
import { useState } from "react";
import { useNavigate } from "react-router-dom";

import { PageHeader } from "@/components/domain";
import { NotificationRow, useNotificationMutations, useNotifications } from "@/components/layout/NotificationBell";
import { Button } from "@/components/ui/button";
import { Card, EmptyState, ErrorState, Pagination, Segmented, Skeleton } from "@/components/ui/misc";
import { errorMessage } from "@/lib/api";
import type { Notification } from "@/lib/types";
import { fmtDayLabel } from "@/lib/utils";

export default function NotificationsPage() {
  const [page, setPage] = useState(1);
  const [filter, setFilter] = useState<"all" | "unread">("all");
  const { data, isLoading, error, refetch } = useNotifications(page, filter === "unread");
  const { markRead, markAll } = useNotificationMutations();
  const navigate = useNavigate();

  const open = (n: Notification) => {
    if (!n.is_read) markRead.mutate(n.id);
    if (n.related_ticket_id) navigate(`/tickets/${n.related_ticket_id}`);
  };
  const groups = new Map<string, Notification[]>();
  for (const n of data?.items ?? []) {
    const k = fmtDayLabel(n.created_at);
    groups.set(k, [...(groups.get(k) ?? []), n]);
  }

  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-4">
      <PageHeader title="Notifications" description="Assignments, replies, SLA warnings and escalations that involve you."
        actions={<Button onClick={() => markAll.mutate()} disabled={!data?.unread} loading={markAll.isPending}><CheckCheck /> Mark all read</Button>} />
      <Segmented value={filter} size="sm" onChange={(v) => { setFilter(v); setPage(1); }}
        options={[{ value: "all", label: "All" }, { value: "unread", label: `Unread${data ? ` (${data.unread})` : ""}` }]} />
      <Card className="overflow-hidden">
        {error ? <ErrorState message={errorMessage(error)} onRetry={() => refetch()} /> : isLoading ? (
          <div className="flex flex-col gap-2 p-4">{[0, 1, 2, 3, 4].map((i) => <Skeleton key={i} className="h-14" />)}</div>
        ) : !data?.items.length ? (
          <EmptyState icon={<Bell />} title={filter === "unread" ? "No unread notifications" : "No notifications yet"} />
        ) : (
          <div className="p-2">
            {[...groups.entries()].map(([day, items]) => (
              <section key={day} className="mb-2">
                <h2 className="px-2.5 pb-1 pt-2 text-[12px] font-medium text-ink-subtle">{day}</h2>
                {items.map((n) => <NotificationRow key={n.id} n={n} onOpen={open} />)}
              </section>
            ))}
          </div>
        )}
        {data && data.total > 20 && <div className="border-t border-border"><Pagination page={page} pages={data.pages} total={data.total} pageSize={20} onPage={setPage} /></div>}
      </Card>
    </div>
  );
}
