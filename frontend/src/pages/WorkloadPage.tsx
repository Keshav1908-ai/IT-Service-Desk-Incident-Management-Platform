import { useQuery } from "@tanstack/react-query";
import { Users } from "lucide-react";
import { Link } from "react-router-dom";

import { ChartCard, priorityLegend, WorkloadChart } from "@/components/charts/charts";
import { DateRangeFilter, PageHeader, rangeQuery } from "@/components/domain";
import { Avatar, Card, EmptyState, ErrorState, Skeleton } from "@/components/ui/misc";
import { Tooltip } from "@/components/ui/overlay";
import { api, errorMessage } from "@/lib/api";
import type { WorkloadRow } from "@/lib/types";
import { cn, fmtPct } from "@/lib/utils";
import { useRangeParam, workloadChartData, workloadTable } from "./dashboard/shared";

export default function WorkloadPage() {
  const [range, setRange] = useRangeParam();
  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ["workload", rangeQuery(range)],
    queryFn: () => api.get<WorkloadRow[]>("/analytics/engineer-workload", rangeQuery(range)),
    placeholderData: (p) => p,
  });
  const { data: settings } = useQuery({
    queryKey: ["settings"], queryFn: () => api.get<{ values: Record<string, unknown> }>("/settings"), retry: false, staleTime: 5 * 60_000,
  });
  const cap = Number(settings?.values.max_active_tickets_per_engineer ?? 12);
  const maxActive = Math.max(cap, ...(data ?? []).map((r) => r.active));

  return (
    <div className="flex flex-col gap-5">
      <PageHeader title="Engineer workload" description="Active load is live; resolved counts, SLA and satisfaction cover the selected period."
        actions={<DateRangeFilter value={range} onChange={setRange} />} />
      {error ? <Card><ErrorState message={errorMessage(error)} onRetry={() => refetch()} /></Card> : (
        <>
          <Card className="overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-[13px]">
                <thead>
                  <tr className="border-b border-border bg-surface-2/50 text-left text-[12px] text-ink-muted">
                    <th className="px-4 py-2 font-medium">Engineer</th>
                    <th className="min-w-[220px] px-3 py-2 font-medium">Active load</th>
                    <th className="px-3 py-2 text-right font-medium">In progress</th>
                    <th className="px-3 py-2 text-right font-medium">Near breach</th>
                    <th className="px-3 py-2 text-right font-medium">Breached</th>
                    <th className="px-3 py-2 text-right font-medium">Resolved</th>
                    <th className="px-3 py-2 text-right font-medium">SLA met</th>
                    <th className="px-3 py-2 text-right font-medium">Avg. hours</th>
                    <th className="px-4 py-2 text-right font-medium">CSAT</th>
                  </tr>
                </thead>
                <tbody className="tabular">
                  {isLoading ? <tr><td colSpan={9} className="p-4"><Skeleton className="h-40" /></td></tr> : (data ?? []).map((r) => (
                    <tr key={r.engineer.id} className="border-b border-border last:border-0">
                      <td className="px-4 py-2.5">
                        <div className="flex items-center gap-2.5">
                          <span className="relative"><Avatar name={r.engineer.full_name} id={r.engineer.id} size={28} />
                            <span className={cn("absolute -bottom-0.5 -right-0.5 size-2.5 rounded-full ring-2 ring-surface", r.is_available ? "bg-good" : "bg-ink-subtle")}
                              aria-label={r.is_available ? "Available" : "Unavailable"} /></span>
                          <div className="min-w-0">
                            <Link to={`/tickets?assignee=${r.engineer.id}`} className="font-medium hover:text-primary">{r.engineer.full_name}</Link>
                            <p className="truncate text-[11.5px] text-ink-subtle">{r.engineer.job_title}{!r.is_available && " · unavailable"}</p>
                          </div>
                        </div>
                      </td>
                      <td className="px-3 py-2.5">
                        <Tooltip content={`P1 ${r.by_priority.P1} · P2 ${r.by_priority.P2} · P3 ${r.by_priority.P3} · P4 ${r.by_priority.P4} (auto-assign cap ${cap})`}>
                          <div className="flex items-center gap-2">
                            <div className="relative flex h-2 flex-1 gap-[2px] overflow-hidden rounded-full bg-surface-2">
                              {(["P1", "P2", "P3", "P4"] as const).map((p) => r.by_priority[p] > 0 && (
                                <span key={p} style={{ width: `${(r.by_priority[p] / maxActive) * 100}%`, background: `var(--${({ P1: "critical", P2: "serious", P3: "warning", P4: "ink-subtle" })[p]})` }} />
                              ))}
                              <span className="absolute inset-y-0 w-px bg-ink-muted" style={{ left: `${(cap / maxActive) * 100}%` }} aria-hidden />
                            </div>
                            <span className={cn("w-6 text-right font-medium", r.active >= cap && "text-critical-ink")}>{r.active}</span>
                          </div>
                        </Tooltip>
                      </td>
                      <td className="px-3 py-2.5 text-right">{r.in_progress}</td>
                      <td className={cn("px-3 py-2.5 text-right", r.at_risk > 0 && "text-warning-ink font-medium")}>{r.at_risk}</td>
                      <td className={cn("px-3 py-2.5 text-right", r.breached > 0 && "text-critical-ink font-medium")}>{r.breached}</td>
                      <td className="px-3 py-2.5 text-right">{r.resolved}</td>
                      <td className="px-3 py-2.5 text-right">{fmtPct(r.sla_compliance)}</td>
                      <td className="px-3 py-2.5 text-right">{r.avg_resolution_hours ?? "—"}</td>
                      <td className="px-4 py-2.5 text-right">{r.csat?.toFixed(1) ?? "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {!isLoading && !data?.length && <EmptyState icon={<Users />} title="No active engineers" />}
            <p className="border-t border-border px-4 py-2 text-[11.5px] text-ink-subtle">The thin vertical line marks the auto-assignment cap ({cap} active tickets). Engineers at or above it are skipped.</p>
          </Card>
          <ChartCard title="Load by priority" legend={priorityLegend} table={workloadTable(data)} height={280}>
            {data ? <WorkloadChart data={workloadChartData(data)} height={Math.max(220, data.length * 44)} /> : <Skeleton className="mx-2 h-64" />}
          </ChartCard>
        </>
      )}
    </div>
  );
}
