import { AlarmClock, Gauge, Hourglass, Inbox, PlayCircle, Users } from "lucide-react";
import { Link } from "react-router-dom";

import { ChartCard, HBarList, VolumeChart, volumeLegend, volumeTable } from "@/components/charts/charts";
import { DateRangeFilter, Kpi, KpiStrip } from "@/components/domain";
import { ActivityFeed, TicketMiniList } from "@/components/tickets/TicketBits";
import { Button } from "@/components/ui/button";
import { Card, CardHeader, ErrorState, Skeleton } from "@/components/ui/misc";
import { errorMessage } from "@/lib/api";
import type { ActivityFeedItem, Distribution, Kpis, Period, TicketListItem, VolumePoint, WorkloadRow } from "@/lib/types";
import { fmtPct } from "@/lib/utils";
import { KpiSkeleton } from "./AdminDashboard";
import { Greeting, PRIORITY_COLOR, useDashboard, useRangeParam } from "./shared";

interface EngineerData {
  period: Period;
  totals: { assigned: number; open: number; in_progress: number; pending: number; critical: number; approaching_sla: number; team_queue: number };
  personal: WorkloadRow | null;
  kpis: Kpis;
  approaching: TicketListItem[];
  critical: TicketListItem[];
  recent: TicketListItem[];
  by_priority: Distribution[];
  volume: VolumePoint[];
  recent_activity: ActivityFeedItem[];
}

export default function EngineerDashboard() {
  const [range, setRange] = useRangeParam();
  const { data, error, refetch } = useDashboard<EngineerData>("engineer", range);
  const p = data?.personal;

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <Greeting subtitle={data ? (data.totals.approaching_sla
          ? `${data.totals.approaching_sla} of your tickets are close to their SLA deadline.`
          : "None of your tickets are near an SLA deadline.") : "Loading your queue…"} />
        <div className="flex gap-2">
          <DateRangeFilter value={range} onChange={setRange} />
          <Button asChild variant="primary"><Link to="/tickets/mine">Open my queue</Link></Button>
        </div>
      </div>
      {error ? <Card><ErrorState message={errorMessage(error)} onRetry={() => refetch()} /></Card> : null}

      {!data ? <KpiSkeleton /> : (
        <KpiStrip cols={5}>
          <Kpi label="Assigned to me" value={data.totals.assigned} icon={<Inbox />} hint={`${data.totals.critical} critical`} tone={data.totals.critical ? "critical" : "default"} />
          <Kpi label="Waiting to start" value={data.totals.open} icon={<PlayCircle />} hint="Open, assigned or acknowledged" />
          <Kpi label="On hold" value={data.totals.pending} icon={<Hourglass />} hint="SLA clock paused" />
          <Kpi label="Near deadline" value={data.totals.approaching_sla} icon={<AlarmClock />} tone={data.totals.approaching_sla ? "warning" : "default"} hint="75% or more of SLA used" />
          <Kpi label="Team queue" value={data.totals.team_queue} icon={<Users />}
            hint={<Link to="/tickets/unassigned" className="hover:text-primary">Unassigned in your teams</Link>} />
        </KpiStrip>
      )}

      <div className="grid gap-4 xl:grid-cols-5">
        <Card className="xl:col-span-3">
          <CardHeader title="Closest to breach" description="Your tickets ordered by resolution deadline" />
          <TicketMiniList tickets={data?.approaching} loading={!data} showAssignee={false} empty="Nothing close to breach. Nice work." />
        </Card>
        <Card className="xl:col-span-2">
          <CardHeader title="Your performance" description="Selected period" />
          {!data ? <Skeleton className="mx-4 mb-4 h-40" /> : (
            <dl className="grid grid-cols-2 gap-px border-t border-border bg-border">
              {[
                ["Resolved", p?.resolved ?? 0],
                ["SLA met", fmtPct(p?.sla_compliance)],
                ["Avg. resolution", p?.avg_resolution_hours != null ? `${p.avg_resolution_hours} h` : "—"],
                ["Satisfaction", p?.csat != null ? `${p.csat.toFixed(1)} / 5` : "—"],
              ].map(([k, v]) => (
                <div key={k} className="bg-surface px-4 py-3">
                  <dt className="text-[12px] text-ink-muted">{k}</dt>
                  <dd className="mt-1 text-[20px] font-semibold tabular">{v}</dd>
                </div>
              ))}
            </dl>
          )}
          <div className="px-4 pb-4 pt-3">
            <p className="mb-2 flex items-center gap-1.5 text-[12px] font-medium text-ink-muted"><Gauge className="size-3.5" /> Active by priority</p>
            {data ? <HBarList data={data.by_priority} colorFor={(k) => PRIORITY_COLOR[k]} /> : <Skeleton className="h-24" />}
          </div>
        </Card>
      </div>

      <div className="grid gap-4 xl:grid-cols-2">
        <Card>
          <CardHeader title="Critical tickets" description="P1 tickets assigned to you" />
          <TicketMiniList tickets={data?.critical} loading={!data} showAssignee={false} empty="No critical tickets assigned" />
        </Card>
        <Card>
          <CardHeader title="Recently updated" />
          <TicketMiniList tickets={data?.recent} loading={!data} showAssignee={false} showSla={false} empty="No tickets yet" />
        </Card>
      </div>

      <div className="grid gap-4 xl:grid-cols-5">
        <ChartCard className="xl:col-span-3" title="Your volume" description="Assigned tickets created vs resolved" legend={volumeLegend}
          table={data ? volumeTable(data.volume) : undefined}>
          {data ? <VolumeChart data={data.volume} /> : <Skeleton className="mx-2 h-[220px]" />}
        </ChartCard>
        <Card className="xl:col-span-2">
          <CardHeader title="Activity on your tickets" />
          <ActivityFeed items={data?.recent_activity.slice(0, 7)} loading={!data} />
        </Card>
      </div>
    </div>
  );
}
