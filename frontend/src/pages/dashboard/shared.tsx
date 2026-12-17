import { useQuery } from "@tanstack/react-query";
import { Download } from "lucide-react";
import { useState } from "react";
import { useSearchParams } from "react-router-dom";
import { toast } from "sonner";

import { type RangeValue, rangeQuery } from "@/components/domain";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/overlay";
import { api, downloadFile, errorMessage } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import type { WorkloadRow } from "@/lib/types";
import { firstName, greeting } from "@/lib/utils";

/** Date range kept in the URL so a filtered dashboard can be shared or reloaded. */
export function useRangeParam(defaultRange = "30d"): [RangeValue, (v: RangeValue) => void] {
  const [params, setParams] = useSearchParams();
  const value: RangeValue = {
    range: params.get("range") ?? defaultRange,
    start: params.get("start") ?? undefined,
    end: params.get("end") ?? undefined,
  };
  const set = (v: RangeValue) => {
    const next = new URLSearchParams(params);
    next.set("range", v.range);
    if (v.range === "custom" && v.start && v.end) { next.set("start", v.start); next.set("end", v.end); }
    else { next.delete("start"); next.delete("end"); }
    setParams(next, { replace: true });
  };
  return [value, set];
}

export function useDashboard<T>(kind: string, range?: RangeValue) {
  return useQuery({
    queryKey: ["dashboard", kind, range ? rangeQuery(range) : null],
    queryFn: () => api.get<T>(`/dashboard/${kind}`, range ? rangeQuery(range) : undefined),
    placeholderData: (prev) => prev,
  });
}

export function Greeting({ subtitle }: { subtitle: string }) {
  const { user } = useAuth();
  return (
    <div className="min-w-0">
      <h1 className="text-[20px] font-semibold tracking-[-0.01em]">{greeting()}, {firstName(user?.full_name)}</h1>
      <p className="mt-1 text-[13px] text-ink-muted">{subtitle}</p>
    </div>
  );
}

export function ExportMenu({ range }: { range: RangeValue }) {
  const [busy, setBusy] = useState(false);
  const run = async (report: string, label: string) => {
    setBusy(true);
    try {
      await downloadFile("/reports/export", { report, ...rangeQuery(range) }, `${report}.csv`);
      toast.success(`${label} exported`);
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild><Button loading={busy}>{!busy && <Download />} Export CSV</Button></DropdownMenuTrigger>
      <DropdownMenuContent className="w-56">
        <DropdownMenuItem onSelect={() => run("incidents", "Incident report")}>Incidents in this period</DropdownMenuItem>
        <DropdownMenuItem onSelect={() => run("sla", "SLA report")}>SLA compliance</DropdownMenuItem>
        <DropdownMenuItem onSelect={() => run("engineers", "Engineer report")}>Engineer performance</DropdownMenuItem>
        <DropdownMenuItem onSelect={() => run("departments", "Department report")}>Tickets by department</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export const workloadChartData = (rows?: WorkloadRow[]) =>
  (rows ?? []).map((r) => ({ name: r.engineer.full_name, ...r.by_priority }));

export const workloadTable = (rows?: WorkloadRow[]) => ({
  columns: ["Engineer", "P1", "P2", "P3", "P4", "Active"],
  rows: (rows ?? []).map((r) => [r.engineer.full_name, r.by_priority.P1, r.by_priority.P2, r.by_priority.P3, r.by_priority.P4, r.active]),
});

export const distTable = (data?: { label: string; value: number }[], name = "Group") => ({
  columns: [name, "Tickets"], rows: (data ?? []).map((d) => [d.label, d.value]),
});

export const PRIORITY_COLOR: Record<string, string> = { P1: "var(--critical)", P2: "var(--serious)", P3: "var(--warning)", P4: "var(--ink-subtle)" };
