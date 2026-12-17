import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { toast } from "sonner";

import { PageHeader } from "@/components/domain";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/form";
import { Card, CardHeader, ErrorState, Select, Skeleton, Switch } from "@/components/ui/misc";
import { api, ApiError, errorMessage } from "@/lib/api";
import { STATUS_META } from "@/lib/constants";
import type { TicketStatus } from "@/lib/types";
import { cn } from "@/lib/utils";

interface SettingDef { key: string; description: string; type: "str" | "bool" | "int" | "float" | "choice" | "list"; choices?: string[] | null; min?: number | null; max?: number | null }
interface SettingsResponse { values: Record<string, unknown>; schema: SettingDef[] }

const GROUPS: { title: string; description: string; keys: string[] }[] = [
  { title: "Organisation", description: "How the application presents itself.", keys: ["organization_name", "demo_mode"] },
  { title: "SLA behaviour", description: "Thresholds shown as Approaching and At risk, and what pauses the clock.", keys: ["sla_approaching_pct", "sla_at_risk_pct", "sla_pause_statuses", "reopen_window_days", "reopen_sla_policy"] },
  { title: "Assignment", description: "How new tickets are distributed between available engineers.", keys: ["assignment_strategy", "max_active_tickets_per_engineer"] },
  { title: "Recurring incident detection", description: "Keyword-overlap matching. Lower thresholds group more tickets together.", keys: ["recurring_window_days", "recurring_similarity_threshold", "recurring_min_occurrences"] },
];
const LABELS: Record<string, string> = {
  organization_name: "Organisation name", demo_mode: "Show demonstration-data banner", sla_approaching_pct: "Approaching at (% used)",
  sla_at_risk_pct: "At risk at (% used)", sla_pause_statuses: "Statuses that pause the clock", reopen_window_days: "Reopen window (days)",
  reopen_sla_policy: "SLA on reopen", assignment_strategy: "Strategy", max_active_tickets_per_engineer: "Max active tickets per engineer",
  recurring_window_days: "Detection window (days)", recurring_similarity_threshold: "Similarity threshold (0–1)", recurring_min_occurrences: "Minimum tickets per pattern",
};
const CHOICE_LABELS: Record<string, string> = { restart: "Start a new SLA cycle", continue: "Continue the original deadline", least_loaded: "Least loaded engineer", round_robin: "Round robin" };
const PAUSABLE: TicketStatus[] = ["pending_requester", "pending_external", "escalated", "acknowledged", "assigned"];

export default function SettingsPage() {
  const qc = useQueryClient();
  const { data, isLoading, error, refetch } = useQuery({ queryKey: ["settings"], queryFn: () => api.get<SettingsResponse>("/settings") });
  const [draft, setDraft] = useState<Record<string, unknown>>({});
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => { if (data) setDraft(data.values); }, [data]);
  const changed = data ? Object.keys(draft).filter((k) => JSON.stringify(draft[k]) !== JSON.stringify(data.values[k])) : [];
  const save = useMutation({
    meta: { silent: true },
    mutationFn: () => api.put<SettingsResponse>("/settings", { values: Object.fromEntries(changed.map((k) => [k, draft[k]])) }),
    onSuccess: (r) => { toast.success("Settings saved"); setErr(null); qc.setQueryData(["settings"], r); qc.invalidateQueries({ queryKey: ["lookups"] }); },
    onError: (e) => setErr(e instanceof ApiError ? e.message : errorMessage(e)),
  });

  if (error) return <Card><ErrorState message={errorMessage(error)} onRetry={() => refetch()} /></Card>;
  const schema = new Map((data?.schema ?? []).map((s) => [s.key, s]));
  const set = (k: string, v: unknown) => setDraft((d) => ({ ...d, [k]: v }));

  const control = (def: SettingDef) => {
    const v = draft[def.key];
    switch (def.type) {
      case "bool": return <Switch checked={Boolean(v)} onCheckedChange={(x) => set(def.key, x)} aria-label={LABELS[def.key]} />;
      case "choice": return <Select className="w-64" value={String(v ?? "")} onValueChange={(x) => set(def.key, x)} options={(def.choices ?? []).map((c) => ({ value: c, label: CHOICE_LABELS[c] ?? c }))} />;
      case "int": case "float":
        return <Input type="number" className="w-32" min={def.min ?? undefined} max={def.max ?? undefined} step={def.type === "float" ? 0.05 : 1}
          value={String(v ?? "")} onChange={(e) => set(def.key, e.target.value === "" ? "" : Number(e.target.value))} aria-label={LABELS[def.key]} />;
      case "list": {
        const list = (v as string[]) ?? [];
        return (
          <div className="flex flex-wrap gap-1.5">
            {PAUSABLE.map((s) => (
              <button key={s} type="button" aria-pressed={list.includes(s)} onClick={() => set(def.key, list.includes(s) ? list.filter((x) => x !== s) : [...list, s])}
                className={cn("rounded-md border px-2.5 py-1 text-[12.5px]", list.includes(s) ? "border-primary bg-primary-soft text-ink" : "border-border text-ink-muted hover:bg-surface-2")}>{STATUS_META[s].label}</button>
            ))}
          </div>
        );
      }
      default: return <Input className="w-72" value={String(v ?? "")} onChange={(e) => set(def.key, e.target.value)} aria-label={LABELS[def.key]} />;
    }
  };

  return (
    <div className="flex flex-col gap-4 pb-16">
      <PageHeader title="Settings" description="System-wide behaviour. Every change is recorded in the audit log with old and new values." />
      {isLoading ? <Skeleton className="h-96" /> : GROUPS.map((g) => (
        <Card key={g.title}>
          <CardHeader title={g.title} description={g.description} />
          <ul className="divide-y divide-border border-t border-border">
            {g.keys.filter((k) => schema.has(k)).map((k) => (
              <li key={k} className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center sm:justify-between sm:gap-6">
                <div className="min-w-0">
                  <p className="text-[13px] font-medium">{LABELS[k] ?? k}{changed.includes(k) && <span className="ml-2 text-[11.5px] font-normal text-primary">Edited</span>}</p>
                  <p className="text-[12px] text-ink-muted">{schema.get(k)!.description}</p>
                </div>
                <div className="shrink-0">{control(schema.get(k)!)}</div>
              </li>
            ))}
          </ul>
        </Card>
      ))}
      {changed.length > 0 && (
        <div className="fixed inset-x-0 bottom-4 z-30 mx-auto flex w-fit items-center gap-3 rounded-xl border border-border bg-surface px-4 py-2.5 shadow-pop">
          <span className="text-[13px]">{changed.length} unsaved change{changed.length > 1 && "s"}</span>
          {err && <span className="text-[12.5px] text-critical-ink">{err}</span>}
          <Button size="sm" onClick={() => { setDraft(data!.values); setErr(null); }}>Discard</Button>
          <Button size="sm" variant="primary" loading={save.isPending} onClick={() => save.mutate()}>Save changes</Button>
        </div>
      )}
    </div>
  );
}
