import { useQuery } from "@tanstack/react-query";
import { BarChart3, Download, FileSpreadsheet } from "lucide-react";
import { useState } from "react";
import { useSearchParams } from "react-router-dom";
import { toast } from "sonner";

import { ChartCard, ComplianceChart, HBarList, priorityLegend, VolumeChart, volumeLegend, WorkloadChart } from "@/components/charts/charts";
import { DateRangeFilter, PageHeader, rangeQuery } from "@/components/domain";
import { FilterPopover } from "@/components/tickets/FilterPopover";
import { Button } from "@/components/ui/button";
import { Card, CardHeader, EmptyState, ErrorState, Skeleton } from "@/components/ui/misc";
import { api, downloadFile, errorMessage } from "@/lib/api";
import { PRIORITY_META } from "@/lib/constants";
import type { Lookups, Priority } from "@/lib/types";
import { cn } from "@/lib/utils";
import { PRIORITY_COLOR, useRangeParam } from "./dashboard/shared";

const REPORTS = [
  { key: "incidents", label: "Incident volume", description: "Every ticket created in the period with status, owner and SLA outcome." },
  { key: "sla", label: "SLA compliance", description: "Response and resolution targets met or breached, by priority." },
  { key: "engineers", label: "Engineer performance", description: "Load, throughput, SLA and satisfaction per engineer." },
  { key: "departments", label: "Departments", description: "Which parts of the business raise the most tickets." },
  { key: "priority", label: "Priority distribution", description: "How tickets split across P1–P4." },
  { key: "resolution", label: "Resolution time", description: "How long tickets take to resolve, bucketed by priority." },
  { key: "recurring", label: "Recurring incidents", description: "Detected patterns and the services they affect." },
] as const;
type ReportKey = (typeof REPORTS)[number]["key"];

interface Report {
  title: string;
  summary: Record<string, number | string | null>;
  chart: Record<string, unknown>[];
  breakdown: Record<string, unknown>[];
  columns: string[];
  rows: Record<string, unknown>[];
}

const human = (s: string) => s.replace(/_/g, " ").replace(/^./, (m) => m.toUpperCase());
const fmtVal = (k: string, v: unknown) => v == null || v === "" ? "—" : typeof v === "number" && /compliance|pct|percent/.test(k) ? `${v}%` : String(v);

function ReportChart({ kind, r }: { kind: ReportKey; r: Report }) {
  const chart = r.chart as never[];
  switch (kind) {
    case "incidents":
      return <ChartCard title="Created vs resolved" legend={volumeLegend}><VolumeChart data={chart} /></ChartCard>;
    case "sla":
      return <ChartCard title="Resolution compliance over time" description="Dashed line is the 90% target"><ComplianceChart data={chart} /></ChartCard>;
    case "engineers":
      return <ChartCard title="Resolved in period" height={180}><HBarList data={(r.chart as { label: string; resolved: number }[]).map((d) => ({ key: d.label, label: d.label, value: d.resolved }))} colorFor={() => "var(--series-1)"} /></ChartCard>;
    case "priority":
      return <ChartCard title="Tickets by priority" height={160}><HBarList data={(r.chart as { key: string; label: string; value: number }[])} colorFor={(k) => PRIORITY_COLOR[k]} /></ChartCard>;
    case "resolution":
      return <ChartCard title="Resolution time buckets" description="Number of tickets by time to resolve" legend={priorityLegend} height={240}>
        <WorkloadChart data={(r.chart as { label: string; P1: number; P2: number; P3: number; P4: number }[]).map((d) => ({ ...d, name: d.label }))} /></ChartCard>;
    default:
      return <ChartCard title={kind === "departments" ? "Tickets by department" : "Patterns by affected service"} height={180}>
        <HBarList data={(r.chart as { label: string; value: number }[]).map((d) => ({ key: d.label, ...d }))} colorFor={() => "var(--series-1)"} /></ChartCard>;
  }
}

export default function ReportsPage() {
  const [params, setParams] = useSearchParams();
  const kind = (params.get("report") as ReportKey) ?? "incidents";
  const [range, setRange] = useRangeParam("30d");
  const [priority, setPriority] = useState<string[]>([]);
  const [category, setCategory] = useState<string[]>([]);
  const [department, setDepartment] = useState<string[]>([]);
  const [team, setTeam] = useState<string[]>([]);
  const [exporting, setExporting] = useState(false);
  const { data: lookups } = useQuery({ queryKey: ["lookups"], queryFn: () => api.get<Lookups>("/lookups"), staleTime: 5 * 60_000 });

  const filters = {
    ...rangeQuery(range),
    priority: priority.join(",") || undefined, category_id: category.join(",") || undefined,
    department_id: department.join(",") || undefined, team_id: team.join(",") || undefined,
  };
  const { data, isLoading, isFetching, error, refetch } = useQuery({
    queryKey: ["report", kind, filters],
    queryFn: () => api.get<Report>(`/reports/${kind}`, filters),
    placeholderData: (p) => p,
  });
  const meta = REPORTS.find((r) => r.key === kind)!;

  const exportCsv = async () => {
    setExporting(true);
    try { await downloadFile("/reports/export", { report: kind, ...filters }, `${kind}-report.csv`); toast.success(`${meta.label} report exported`); }
    catch (e) { toast.error(errorMessage(e)); }
    finally { setExporting(false); }
  };

  return (
    <div className="flex flex-col gap-5">
      <PageHeader title="Reports & analytics" description="Built from live ticket data. Exports use the same filters and are recorded in the audit log."
        actions={<><DateRangeFilter value={range} onChange={setRange} /><Button variant="primary" onClick={exportCsv} loading={exporting}>{!exporting && <Download />} Export CSV</Button></>} />
      <div className="grid gap-5 lg:grid-cols-[220px_minmax(0,1fr)]">
        <nav aria-label="Reports" className="flex gap-1 overflow-x-auto lg:flex-col">
          {REPORTS.map((r) => (
            <button key={r.key} type="button" onClick={() => setParams((p) => { const n = new URLSearchParams(p); n.set("report", r.key); return n; }, { replace: true })}
              aria-current={kind === r.key ? "page" : undefined}
              className={cn("shrink-0 rounded-md px-3 py-2 text-left text-[13px] transition-colors",
                kind === r.key ? "bg-surface font-medium text-ink shadow-[var(--shadow-sm)] ring-1 ring-border" : "text-ink-muted hover:bg-surface-2 hover:text-ink")}>
              {r.label}
            </button>
          ))}
        </nav>
        <div className="flex min-w-0 flex-col gap-4">
          <div className="flex flex-wrap items-center gap-2">
            <p className="mr-2 text-[13px] text-ink-muted">{meta.description}</p>
            <div className="flex flex-wrap gap-2 sm:ml-auto">
              <FilterPopover label="Priority" value={priority} onChange={setPriority}
                options={(["P1", "P2", "P3", "P4"] as Priority[]).map((p) => ({ value: p, label: `${p} ${PRIORITY_META[p].label}` }))} />
              <FilterPopover label="Category" searchable value={category} onChange={setCategory} options={(lookups?.categories ?? []).map((c) => ({ value: String(c.id), label: c.name, search: c.name }))} />
              <FilterPopover label="Department" value={department} onChange={setDepartment} options={(lookups?.departments ?? []).map((d) => ({ value: String(d.id), label: d.name }))} />
              <FilterPopover label="Team" value={team} onChange={setTeam} options={(lookups?.teams ?? []).map((t) => ({ value: String(t.id), label: t.name }))} />
            </div>
          </div>

          {error ? <Card><ErrorState message={errorMessage(error)} onRetry={() => refetch()} /></Card> : isLoading || !data ? (
            <><Skeleton className="h-20" /><Skeleton className="h-64" /></>
          ) : (
            <div className={cn("flex flex-col gap-4 transition-opacity", isFetching && "opacity-70")}>
              <div className="grid grid-cols-2 gap-px overflow-hidden rounded-[var(--radius-card)] border border-border bg-border sm:grid-cols-4">
                {Object.entries(data.summary).map(([k, v]) => (
                  <div key={k} className="bg-surface px-4 py-3">
                    <p className="text-[12px] text-ink-muted">{human(k)}</p>
                    <p className="mt-1 text-[20px] font-semibold tabular">{fmtVal(k, v)}</p>
                  </div>
                ))}
              </div>
              <div className={cn("grid gap-4", data.breakdown.length > 0 && "xl:grid-cols-5")}>
                <div className={cn(data.breakdown.length > 0 && "xl:col-span-3")}>
                  {data.chart?.length ? <ReportChart kind={kind} r={data} /> : <Card><EmptyState icon={<BarChart3 />} title="No data for this period" /></Card>}
                </div>
                {data.breakdown.length > 0 && (
                  <Card className="xl:col-span-2 overflow-hidden">
                    <CardHeader title="Breakdown" />
                    <table className="w-full text-[12.5px]">
                      <thead><tr className="border-y border-border bg-surface-2/50 text-left text-ink-muted">
                        {Object.keys(data.breakdown[0]).filter((k) => k !== "priority").map((k) => <th key={k} className="px-3 py-1.5 font-medium first:pl-4">{human(k)}</th>)}
                      </tr></thead>
                      <tbody className="tabular">
                        {data.breakdown.map((b, i) => (
                          <tr key={i} className="border-b border-border last:border-0">
                            {Object.entries(b).filter(([k]) => k !== "priority").map(([k, v]) => <td key={k} className="px-3 py-1.5 first:pl-4">{fmtVal(k, v)}</td>)}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </Card>
                )}
              </div>
              <Card className="overflow-hidden">
                <CardHeader title="Data" description={`${data.rows.length} rows${data.rows.length > 100 ? "; first 100 shown, export for all" : ""}`}
                  action={<Button size="sm" onClick={exportCsv} loading={exporting}>{!exporting && <FileSpreadsheet />} CSV</Button>} />
                {data.rows.length ? (
                  <div className="max-h-[480px] overflow-auto scrollbar-thin border-t border-border">
                    <table className="w-full text-[12.5px]">
                      <thead className="sticky top-0 bg-surface-2"><tr className="text-left text-ink-muted">
                        {data.columns.map((c) => <th key={c} className="whitespace-nowrap px-3 py-2 font-medium first:pl-4">{human(c)}</th>)}
                      </tr></thead>
                      <tbody className="tabular">
                        {data.rows.slice(0, 100).map((row, i) => (
                          <tr key={i} className="border-t border-border">
                            {data.columns.map((c) => <td key={c} className="max-w-[280px] truncate whitespace-nowrap px-3 py-1.5 first:pl-4">{fmtVal(c, row[c])}</td>)}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : <EmptyState title="No rows match these filters" />}
              </Card>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
