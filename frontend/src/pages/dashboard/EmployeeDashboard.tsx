import { Bell, CheckCircle2, Inbox, MessageSquareReply, Plus } from "lucide-react";
import { Link } from "react-router-dom";

import { StatusBadge } from "@/components/domain";
import { ActivityFeed } from "@/components/tickets/TicketBits";
import { Button } from "@/components/ui/button";
import { Card, CardHeader, EmptyState, ErrorState, Skeleton, UserChip } from "@/components/ui/misc";
import { errorMessage } from "@/lib/api";
import type { ActivityFeedItem, TicketListItem } from "@/lib/types";
import { fmtRelative } from "@/lib/utils";
import { Greeting, useDashboard } from "./shared";

interface RequesterData {
  totals: { submitted: number; open: number; awaiting_me: number; resolved: number };
  recent: TicketListItem[];
  recent_activity: ActivityFeedItem[];
}

export default function EmployeeDashboard() {
  const { data, error, refetch } = useDashboard<RequesterData>("requester");
  const awaiting = data?.recent.filter((t) => t.status === "pending_requester") ?? [];
  const toRate = data?.recent.filter((t) => t.status === "resolved") ?? [];

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <Greeting subtitle="Report a problem and follow it through to the fix." />
        <Button asChild variant="primary" size="lg"><Link to="/tickets/new"><Plus /> Report an issue</Link></Button>
      </div>
      {error ? <Card><ErrorState message={errorMessage(error)} onRetry={() => refetch()} /></Card> : null}

      {awaiting.length > 0 && (
        <Card className="border-warning/40 bg-warning-soft/60">
          <div className="flex items-start gap-3 px-4 py-3">
            <MessageSquareReply className="mt-0.5 size-4 text-warning-ink" />
            <div className="text-[13px]">
              <p className="font-medium text-ink">The service desk is waiting for your reply</p>
              <ul className="mt-1 flex flex-col gap-0.5">
                {awaiting.map((t) => <li key={t.id}><Link className="text-primary hover:underline" to={`/tickets/${t.id}`}>{t.ticket_number}: {t.title}</Link></li>)}
              </ul>
            </div>
          </div>
        </Card>
      )}

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {[
          { label: "Requests submitted", value: data?.totals.submitted, icon: <Inbox /> },
          { label: "Still open", value: data?.totals.open, icon: <Bell /> },
          { label: "Waiting on you", value: data?.totals.awaiting_me, icon: <MessageSquareReply /> },
          { label: "Resolved", value: data?.totals.resolved, icon: <CheckCircle2 /> },
        ].map((k) => (
          <Card key={k.label} className="px-4 py-3.5">
            <div className="flex items-center justify-between text-[12.5px] text-ink-muted"><span>{k.label}</span><span className="text-ink-subtle [&_svg]:size-4">{k.icon}</span></div>
            <div className="mt-2 text-[24px] font-semibold leading-none tabular">{k.value ?? <Skeleton className="h-6 w-10" />}</div>
          </Card>
        ))}
      </div>

      <div className="grid gap-4 xl:grid-cols-5">
        <Card className="xl:col-span-3">
          <CardHeader title="Your recent requests" action={<Link to="/tickets/mine" className="text-[12.5px] font-medium text-primary hover:underline">See all</Link>} />
          {!data ? <div className="flex flex-col gap-2 px-4 pb-4">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-12" />)}</div> :
            !data.recent.length ? (
              <EmptyState icon={<Inbox />} title="You haven't raised any requests yet" description="When something isn't working, report it here and track progress in one place."
                action={<Button asChild variant="primary"><Link to="/tickets/new"><Plus /> Report an issue</Link></Button>} />
            ) : (
              <ul className="divide-y divide-border">
                {data.recent.map((t) => (
                  <li key={t.id}>
                    <Link to={`/tickets/${t.id}`} className="flex items-center gap-4 px-4 py-3 hover:bg-surface-2/60">
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-[13px] font-medium">{t.title}</p>
                        <p className="mt-0.5 flex items-center gap-2 text-[12px] text-ink-muted">
                          <span className="tabular">{t.ticket_number}</span>
                          <span>updated {fmtRelative(t.updated_at)}</span>
                        </p>
                      </div>
                      <span className="hidden text-[12.5px] sm:block"><UserChip user={t.assigned_engineer} empty="Awaiting assignment" /></span>
                      <StatusBadge status={t.status} />
                    </Link>
                  </li>
                ))}
              </ul>
            )}
        </Card>
        <div className="flex flex-col gap-4 xl:col-span-2">
          {toRate.length > 0 && (
            <Card>
              <CardHeader title="Was it fixed?" description="Confirm the fix or reopen the ticket if the problem is back." />
              <ul className="px-4 pb-3 text-[13px]">
                {toRate.map((t) => <li key={t.id} className="py-1"><Link to={`/tickets/${t.id}`} className="text-primary hover:underline">{t.ticket_number}: {t.title}</Link></li>)}
              </ul>
            </Card>
          )}
          <Card>
            <CardHeader title="Latest updates" />
            <ActivityFeed items={data?.recent_activity.slice(0, 8)} loading={!data} />
          </Card>
        </div>
      </div>
    </div>
  );
}
