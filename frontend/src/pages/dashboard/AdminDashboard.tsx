import { AlertOctagon, Clock3, Gauge, Inbox, Smile } from "lucide-react";
import { Link } from "react-router-dom";

import {
  ChartCard, ColumnChart, ComplianceChart, HBarList, priorityLegend, SlaHealthBar, VolumeChart, volumeLegend, volumeTable, WorkloadChart,
} from "@/components/charts/charts";
import { DateRangeFilter, Kpi, KpiStrip } from "@/components/domain";
import { ActivityFeed, TicketMiniList } from "@/components/tickets/TicketBits";
import { Card, CardHeader, ErrorState, Skeleton } from "@/components/ui/misc";
import { errorMessage } from "@/lib/api";
import type { ActivityFeedItem, Distribution, Kpis, Period, SlaHealth, SlaTrendPoint, TicketListItem, VolumePoint, WorkloadRow } from "@/lib/types";
import { fmtMinutes, fmtNumber, fmtPct } from "@/lib/utils";
import { distTable, ExportMenu, Greeting, PRIORITY_COLOR, useDashboard, useRangeParam, workloadChartData, workloadTable } from "./shared";

interface AdminData {
  period: Period;
  totals: { all_time: number; resolved_all_time: number; active: number; open: number; in_progress: number; pending: number;
    escalated: number; critical: number; unassigned: number; active_engineers: number };
  kpis: Kpis;
  volume: VolumePoint[];
  by_priority: Distribution[];
  by_category: Distribution[];
  by_status: Distribution[];
  sla_trend: SlaTrendPoint[];
  monthly_resolution: { month: string; label: string; resolved: number; avg_resolution_hours: number | null }[];
  sla_health: SlaHealth;
  critical: TicketListItem[];
  workload: WorkloadRow[];
  recent_activity: ActivityFeedItem[];
}

export function KpiSkeleton({ n = 5 }: { n?: number }) {
  const cols: Record<number, string> = { 3: "lg:grid-cols-3", 4: "lg:grid-cols-4", 5: "lg:grid-cols-5" };
  return <div className={`grid grid-cols-2 gap-px overflow-hidden rounded-[var(--radius-card)] border border-border ${cols[n] ?? ""}`}>
    {Array.from({ length: n }).map((_, i) => <Skeleton key={i} className="h-[92px] rounded-none" />)}</div>;
}

export default function AdminDashboard() {
  const [range, setRange] = useRangeParam();
  const { data, isLoading, error, refetch } = useDashboard<AdminData>("admin", range);

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <Greeting subtitle="Organisation-wide service health, computed live from the ticket database." />
        <div className="flex gap-2"><DateRangeFilter value={range} onChange={setRange} /><ExportMenu range={range} /></div>
      </div>
      {error ? <Card><ErrorState message={errorMessage(error)} onRetry={() => refetch()} /></Card> : null}

      {isLoading || !data ? <KpiSkeleton /> : (
        <KpiStrip cols={5}>
          <Kpi label="Active tickets" value={fmtNumber(data.totals.active)} icon={<Inbox />}
            hint={<><Link className="hover:text-primary" to="/tickets/unassigned">{data.totals.unassigned} unassigned</Link> · {data.totals.critical} critical</>} />
          <Kpi label="Created in period" value={fmtNumber(data.kpis.current.created)} trend={data.kpis.trend.created} goodWhen="down"
            hint={`${data.kpis.current.resolved} resolved`} icon={<AlertOctagon />} />
          <Kpi label="SLA compliance" value={fmtPct(data.kpis.current.sla_compliance)} trend={data.kpis.trend.sla_compliance} icon={<Gauge />}
            tone={data.kpis.current.sla_compliance != null && data.kpis.current.sla_compliance < 90 ? "warning" : "default"} hint="Resolution target, resolved tickets" />
          <Kpi label="Avg. resolution" value={fmtMinutes(data.kpis.current.avg_resolution_minutes)} trend={data.kpis.trend.avg_resolution_minutes} goodWhen="down"
            icon={<Clock3 />} hint={`First response ${fmtMinutes(data.kpis.current.avg_first_response_minutes)}`} />
          <Kpi label="Satisfaction" value={data.kpis.current.csat != null ? `${data.kpis.current.csat.toFixed(1)} / 5` : "—"} icon={<Smile />}
            hint={`${data.totals.active_engineers} engineers on shift`} />
        </KpiStrip>
      )}

      <div className="grid gap-4 xl:grid-cols-3">
        <ChartCard className="xl:col-span-2" title="Tickets created vs resolved" description="Daily volume in the selected period"
          legend={volumeLegend} table={data ? volumeTable(data.volume) : undefined}>
          {data ? <VolumeChart data={data.volume} /> : <Skeleton className="mx-2 h-[220px]" />}
        </ChartCard>
        <Card className="flex flex-col">
          <CardHeader title="Live SLA health" description={data ? `${data.sla_health.total_active} active tickets with a running clock` : "Loading…"}
            action={<Link to="/sla" className="text-[12.5px] font-medium text-primary hover:underline">Open monitor</Link>} />
          {data ? <SlaHealthBar counts={data.sla_health.counts} /> : <Skeleton className="mx-4 h-20" />}
          <div className="mt-auto border-t border-border px-4 py-3">
            <p className="mb-2 text-[12px] font-medium text-ink-muted">Active by status</p>
            {data ? <HBarList data={data.by_status.filter((s) => !["Resolved", "Closed"].includes(s.label))} colorFor={() => "var(--series-1)"} /> : <Skeleton className="h-24" />}
          </div>
        </Card>
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <ChartCard title="Priority mix" description="Tickets created in period" table={distTable(data?.by_priority, "Priority")} height={160}>
          {data ? <HBarList data={data.by_priority} colorFor={(k) => PRIORITY_COLOR[k]} /> : <Skeleton className="mx-2 h-40" />}
        </ChartCard>
        <ChartCard title="Top categories" description="Tickets created in period" table={distTable(data?.by_category, "Category")} height={160}>
          {data ? <HBarList data={data.by_category.slice(0, 6)} colorFor={() => "var(--series-1)"} /> : <Skeleton className="mx-2 h-40" />}
        </ChartCard>
        <ChartCard title="SLA compliance trend" description="Share of resolved tickets that met the deadline; dashed line is the 90% target"
          table={data ? { columns: ["Date", "Resolved", "Met", "Compliance"], rows: data.sla_trend.map((p) => [p.date, p.resolved, p.met, p.compliance == null ? "—" : `${p.compliance}%`]) } : undefined} height={180}>
          {data ? <ComplianceChart data={data.sla_trend} height={180} /> : <Skeleton className="mx-2 h-44" />}
        </ChartCard>
      </div>

      <div className="grid gap-4 xl:grid-cols-5">
        <Card className="xl:col-span-3">
          <CardHeader title="Critical incidents" description="Open P1 tickets and anything escalated"
            action={<Link to="/tickets/escalated" className="text-[12.5px] font-medium text-primary hover:underline">View escalated</Link>} />
          <TicketMiniList tickets={data?.critical} loading={!data} empty="No critical incidents open" />
        </Card>
        <ChartCard className="xl:col-span-2" title="Engineer workload" description="Active tickets by priority" legend={priorityLegend}
          table={workloadTable(data?.workload)} height={240}>
          {data ? <WorkloadChart data={workloadChartData(data.workload)} /> : <Skeleton className="mx-2 h-60" />}
        </ChartCard>
      </div>

      <div className="grid gap-4 xl:grid-cols-5">
        <ChartCard className="xl:col-span-2" title="Monthly resolution time" description="Average hours from creation to resolution, last 6 months"
          table={data ? { columns: ["Month", "Resolved", "Avg hours"], rows: data.monthly_resolution.map((m) => [m.label, m.resolved, m.avg_resolution_hours ?? "—"]) } : undefined}>
          {data ? <ColumnChart data={data.monthly_resolution.map((m) => ({ ...m, label: m.label.split(" ")[0], hours: m.avg_resolution_hours ?? 0 }))}
            dataKey="hours" label="Avg resolution" valueFormat={(v) => `${v} h`} /> : <Skeleton className="mx-2 h-[220px]" />}
        </ChartCard>
        <Card className="xl:col-span-3">
          <CardHeader title="Recent activity" description="Latest changes across all tickets" />
          <ActivityFeed items={data?.recent_activity.slice(0, 8)} loading={!data} />
        </Card>
      </div>
    </div>
  );
}
