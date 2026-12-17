import { AlarmClock, Clock3, Gauge, Inbox, ShieldAlert } from "lucide-react";
import { Link } from "react-router-dom";

import { ChartCard, HBarList, priorityLegend, SlaHealthBar, VolumeChart, volumeLegend, volumeTable, WorkloadChart } from "@/components/charts/charts";
import { DateRangeFilter, Kpi, KpiStrip } from "@/components/domain";
import { ActivityFeed, TicketMiniList } from "@/components/tickets/TicketBits";
import { Card, CardHeader, ErrorState, Skeleton, Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/misc";
import { errorMessage } from "@/lib/api";
import type { ActivityFeedItem, Distribution, Kpis, Period, SlaHealth, TeamPerformance, TicketListItem, VolumePoint, WorkloadRow } from "@/lib/types";
import { fmtMinutes, fmtNumber, fmtPct } from "@/lib/utils";
import { KpiSkeleton } from "./AdminDashboard";
import { distTable, ExportMenu, Greeting, PRIORITY_COLOR, useDashboard, useRangeParam, workloadChartData, workloadTable } from "./shared";

interface ManagerData {
  period: Period;
  totals: { active: number; open: number; in_progress: number; pending: number; escalated: number; critical: number; unassigned: number };
  kpis: Kpis;
  sla_health: SlaHealth;
  at_risk: TicketListItem[];
  breached: TicketListItem[];
  volume: VolumePoint[];
  by_department: Distribution[];
  by_priority: Distribution[];
  workload: WorkloadRow[];
  teams: TeamPerformance[];
  critical: TicketListItem[];
  recent_activity: ActivityFeedItem[];
}

export default function ManagerDashboard() {
  const [range, setRange] = useRangeParam();
  const { data, error, refetch } = useDashboard<ManagerData>("manager", range);

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <Greeting subtitle="Where the service desk is at risk of missing its commitments, and who has capacity." />
        <div className="flex gap-2"><DateRangeFilter value={range} onChange={setRange} /><ExportMenu range={range} /></div>
      </div>
      {error ? <Card><ErrorState message={errorMessage(error)} onRetry={() => refetch()} /></Card> : null}

      {!data ? <KpiSkeleton /> : (
        <KpiStrip cols={5}>
          <Kpi label="Active tickets" value={fmtNumber(data.totals.active)} icon={<Inbox />} hint={`${data.totals.in_progress} in progress · ${data.totals.pending} on hold`} />
          <Kpi label="Unassigned" value={data.totals.unassigned} icon={<AlarmClock />} tone={data.totals.unassigned > 5 ? "warning" : "default"}
            hint={<Link to="/tickets/unassigned" className="hover:text-primary">Open the queue</Link>} />
          <Kpi label="Escalated" value={data.totals.escalated} icon={<ShieldAlert />} tone={data.totals.escalated ? "critical" : "default"}
            hint={`${data.totals.critical} critical open`} />
          <Kpi label="SLA compliance" value={fmtPct(data.kpis.current.sla_compliance)} trend={data.kpis.trend.sla_compliance} icon={<Gauge />} hint="Resolved in period" />
          <Kpi label="Avg. resolution" value={fmtMinutes(data.kpis.current.avg_resolution_minutes)} trend={data.kpis.trend.avg_resolution_minutes}
            goodWhen="down" icon={<Clock3 />} hint={`${data.kpis.current.resolved} resolved in period`} />
        </KpiStrip>
      )}

      <div className="grid gap-4 xl:grid-cols-5">
        <Card className="xl:col-span-3">
          <CardHeader title="SLA watchlist" description="Tickets nearest to breach first"
            action={<Link to="/sla" className="text-[12.5px] font-medium text-primary hover:underline">SLA monitor</Link>} />
          {data && <SlaHealthBar counts={data.sla_health.counts} />}
          <Tabs defaultValue="risk" className="border-t border-border">
            <TabsList className="px-4 pt-2">
              <TabsTrigger value="risk">At risk {data && <span className="tabular text-ink-subtle">{data.at_risk.length}</span>}</TabsTrigger>
              <TabsTrigger value="breached">Breached {data && <span className="tabular text-ink-subtle">{data.breached.length}</span>}</TabsTrigger>
            </TabsList>
            <TabsContent value="risk"><TicketMiniList tickets={data?.at_risk} loading={!data} empty="Nothing approaching its deadline" /></TabsContent>
            <TabsContent value="breached"><TicketMiniList tickets={data?.breached} loading={!data} empty="No active breaches" /></TabsContent>
          </Tabs>
        </Card>
        <ChartCard className="xl:col-span-2" title="Engineer workload" description="Active tickets by priority" legend={priorityLegend}
          table={workloadTable(data?.workload)} height={260}>
          {data ? <WorkloadChart data={workloadChartData(data.workload)} height={260} /> : <Skeleton className="mx-2 h-64" />}
        </ChartCard>
      </div>

      <div className="grid gap-4 xl:grid-cols-3">
        <ChartCard className="xl:col-span-2" title="Tickets created vs resolved" legend={volumeLegend} table={data ? volumeTable(data.volume) : undefined}>
          {data ? <VolumeChart data={data.volume} /> : <Skeleton className="mx-2 h-[220px]" />}
        </ChartCard>
        <ChartCard title="Active by priority" table={distTable(data?.by_priority, "Priority")} height={150}>
          {data ? <HBarList data={data.by_priority} colorFor={(k) => PRIORITY_COLOR[k]} /> : <Skeleton className="mx-2 h-36" />}
        </ChartCard>
      </div>

      <div className="grid gap-4 xl:grid-cols-3">
        <Card className="xl:col-span-2 overflow-hidden">
          <CardHeader title="Team performance" description="Selected period" />
          <div className="overflow-x-auto">
            <table className="w-full text-[13px]">
              <thead>
                <tr className="border-y border-border bg-surface-2/50 text-left text-[12px] text-ink-muted">
                  <th className="px-4 py-2 font-medium">Team</th><th className="px-3 py-2 text-right font-medium">Active</th>
                  <th className="px-3 py-2 text-right font-medium">Resolved</th><th className="px-3 py-2 text-right font-medium">SLA met</th>
                  <th className="px-4 py-2 text-right font-medium">Avg. resolution</th>
                </tr>
              </thead>
              <tbody className="tabular">
                {(data?.teams ?? []).map((t) => (
                  <tr key={t.team.id} className="border-b border-border last:border-0">
                    <td className="px-4 py-2.5 font-medium">{t.team.name}</td>
                    <td className="px-3 py-2.5 text-right">{t.active}</td>
                    <td className="px-3 py-2.5 text-right">{t.resolved}</td>
                    <td className="px-3 py-2.5 text-right">{fmtPct(t.sla_compliance)}</td>
                    <td className="px-4 py-2.5 text-right">{t.avg_resolution_hours != null ? `${t.avg_resolution_hours} h` : "—"}</td>
                  </tr>
                ))}
                {!data && <tr><td colSpan={5} className="p-4"><Skeleton className="h-24" /></td></tr>}
              </tbody>
            </table>
          </div>
        </Card>
        <ChartCard title="Tickets by department" table={distTable(data?.by_department, "Department")} height={200}>
          {data ? <HBarList data={data.by_department.slice(0, 7)} colorFor={() => "var(--series-1)"} /> : <Skeleton className="mx-2 h-48" />}
        </ChartCard>
      </div>

      <div className="grid gap-4 xl:grid-cols-2">
        <Card>
          <CardHeader title="Critical incidents" description="Open P1 and escalated tickets" />
          <TicketMiniList tickets={data?.critical} loading={!data} empty="No critical incidents open" />
        </Card>
        <Card>
          <CardHeader title="Recent activity" />
          <ActivityFeed items={data?.recent_activity.slice(0, 8)} loading={!data} />
        </Card>
      </div>
    </div>
  );
}
