import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Bot, Pencil, Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import { PageHeader } from "@/components/domain";
import { Button } from "@/components/ui/button";
import { Field, Input, Textarea } from "@/components/ui/form";
import { Card, EmptyState, ErrorState, Select, Skeleton, Switch } from "@/components/ui/misc";
import { Dialog, DialogContent, DialogFooter, useConfirm } from "@/components/ui/overlay";
import { api, ApiError, errorMessage } from "@/lib/api";
import type { AutomationRule, Priority } from "@/lib/types";
import { cn, fmtRelative } from "@/lib/utils";

type Trigger = AutomationRule["trigger_type"];
const TRIGGERS: { value: Trigger; label: string }[] = [
  { value: "ticket_created", label: "When a ticket is created" },
  { value: "unacknowledged", label: "When a ticket isn't acknowledged in time" },
  { value: "critical_unresolved", label: "When a critical ticket stays unresolved" },
  { value: "repeated_reopen", label: "When a ticket keeps being reopened" },
];
const NOTIFY: Record<string, string> = { engineer: "the assigned engineer", team_lead: "the team lead", manager: "IT managers" };

/** Plain-language summary of a rule, so admins don't need to read JSON. */
export function describeRule(r: Pick<AutomationRule, "trigger_type" | "conditions" | "actions">): string {
  const c = r.conditions as Record<string, unknown>, a = r.actions as Record<string, unknown>;
  const prios = (c.priorities as string[] | undefined)?.length ? ` ${(c.priorities as string[]).join("/")}` : "";
  const then = [a.notify ? `notify ${NOTIFY[String(a.notify)] ?? a.notify}` : null, a.escalate ? "mark it escalated" : null].filter(Boolean).join(" and ");
  switch (r.trigger_type) {
    case "ticket_created": return `New${prios || ""} tickets are ${a.auto_assign ? "routed to their category's team and assigned to the least-loaded available engineer" : "left for manual triage"}.`;
    case "unacknowledged": return `If a${prios} ticket isn't acknowledged within ${c.minutes} minutes, ${then || "do nothing"}.`;
    case "critical_unresolved": return `If a${prios || " P1"} ticket is unresolved after ${c.hours} hours, ${then || "do nothing"}.`;
    case "repeated_reopen": return `If a ticket is reopened ${c.count} or more times, ${then || "do nothing"}.`;
  }
}

export default function AutomationPage() {
  const qc = useQueryClient();
  const { data, isLoading, error, refetch } = useQuery({ queryKey: ["automation"], queryFn: () => api.get<AutomationRule[]>("/automation/rules") });
  const [editing, setEditing] = useState<AutomationRule | "new" | null>(null);
  const { confirm, element } = useConfirm();
  const toggle = useMutation({
    mutationFn: (r: AutomationRule) => api.put(`/automation/rules/${r.id}`, { ...r, is_active: !r.is_active }),
    onSuccess: (_d, r) => { toast.success(r.is_active ? "Rule paused" : "Rule enabled"); qc.invalidateQueries({ queryKey: ["automation"] }); },
  });
  const del = useMutation({
    mutationFn: (id: number) => api.del(`/automation/rules/${id}`),
    onSuccess: () => { toast.success("Rule deleted"); qc.invalidateQueries({ queryKey: ["automation"] }); },
  });
  return (
    <div className="flex flex-col gap-4">
      <PageHeader title="Automation rules" description="Rules run in the local scheduler every minute and on ticket creation. Each firing is written to the ticket timeline."
        actions={<Button variant="primary" onClick={() => setEditing("new")}><Plus /> New rule</Button>} />
      {error ? <Card><ErrorState message={errorMessage(error)} onRetry={() => refetch()} /></Card> : isLoading ? <Skeleton className="h-64" /> :
        !data?.length ? <Card><EmptyState icon={<Bot />} title="No automation rules" /></Card> : (
          <div className="flex flex-col gap-3">
            {data.map((r) => (
              <Card key={r.id} className={cn("flex items-start gap-4 p-4", !r.is_active && "opacity-65")}>
                <Switch checked={r.is_active} onCheckedChange={() => toggle.mutate(r)} aria-label={`${r.name} enabled`} />
                <div className="min-w-0 flex-1">
                  <p className="text-[13.5px] font-semibold">{r.name}</p>
                  <p className="mt-0.5 text-[13px] text-ink-muted">{describeRule(r)}</p>
                  {r.description && <p className="mt-1 text-[12px] text-ink-subtle">{r.description}</p>}
                  <p className="mt-1.5 text-[11.5px] text-ink-subtle">Updated {fmtRelative(r.updated_at)}</p>
                </div>
                <Button variant="ghost" size="icon-sm" aria-label={`Edit ${r.name}`} onClick={() => setEditing(r)}><Pencil /></Button>
                <Button variant="ghost" size="icon-sm" aria-label={`Delete ${r.name}`} onClick={async () => {
                  if (await confirm({ title: `Delete “${r.name}”?`, description: "Pausing keeps the rule for later. Deleting removes it permanently.", confirmLabel: "Delete rule", destructive: true })) del.mutate(r.id);
                }}><Trash2 /></Button>
              </Card>
            ))}
          </div>
        )}
      {editing && <RuleDialog rule={editing === "new" ? null : editing} onClose={() => setEditing(null)} />}
      {element}
    </div>
  );
}

function RuleDialog({ rule, onClose }: { rule: AutomationRule | null; onClose: () => void }) {
  const qc = useQueryClient();
  const c = (rule?.conditions ?? {}) as Record<string, unknown>, a = (rule?.actions ?? {}) as Record<string, unknown>;
  const [v, setV] = useState({
    name: rule?.name ?? "", description: rule?.description ?? "", trigger_type: (rule?.trigger_type ?? "unacknowledged") as Trigger,
    priorities: (c.priorities as Priority[] | undefined) ?? [], minutes: String(c.minutes ?? 30), hours: String(c.hours ?? 2), count: String(c.count ?? 2),
    notify: String(a.notify ?? "team_lead"), escalate: Boolean(a.escalate), auto_assign: a.auto_assign !== false, is_active: rule?.is_active ?? true,
  });
  const [err, setErr] = useState<string | null>(null);
  const build = () => {
    const conditions: Record<string, unknown> = {}, actions: Record<string, unknown> = {};
    if (v.trigger_type !== "repeated_reopen") conditions.priorities = v.priorities;
    if (v.trigger_type === "ticket_created") { conditions.category_ids = (c.category_ids as number[]) ?? []; actions.auto_assign = v.auto_assign; }
    else { actions.notify = v.notify; actions.escalate = v.escalate; }
    if (v.trigger_type === "unacknowledged") conditions.minutes = Number(v.minutes);
    if (v.trigger_type === "critical_unresolved") conditions.hours = Number(v.hours);
    if (v.trigger_type === "repeated_reopen") conditions.count = Number(v.count);
    return { name: v.name, description: v.description || null, trigger_type: v.trigger_type, conditions, actions, is_active: v.is_active };
  };
  const save = useMutation({
    meta: { silent: true },
    mutationFn: () => rule ? api.put(`/automation/rules/${rule.id}`, build()) : api.post("/automation/rules", build()),
    onSuccess: () => { toast.success("Rule saved"); qc.invalidateQueries({ queryKey: ["automation"] }); onClose(); },
    onError: (e) => setErr(e instanceof ApiError ? Object.values(e.fieldErrors)[0] ?? e.message : errorMessage(e)),
  });
  const preview = describeRule(build());
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent wide title={rule ? "Edit automation rule" : "New automation rule"}>
        <div className="flex flex-col gap-4">
          <Field label="Name" htmlFor="an" required><Input id="an" value={v.name} onChange={(e) => setV({ ...v, name: e.target.value })} /></Field>
          <Field label="Trigger"><Select value={v.trigger_type} onValueChange={(x) => setV({ ...v, trigger_type: x as Trigger })} options={TRIGGERS} /></Field>
          <div className="grid gap-4 sm:grid-cols-2">
            {v.trigger_type !== "repeated_reopen" && (
              <Field label="Priorities" hint="None selected means all priorities">
                <div className="flex gap-1.5">
                  {(["P1", "P2", "P3", "P4"] as Priority[]).map((p) => (
                    <button key={p} type="button" aria-pressed={v.priorities.includes(p)} onClick={() => setV({ ...v, priorities: v.priorities.includes(p) ? v.priorities.filter((x) => x !== p) : [...v.priorities, p] })}
                      className={cn("h-8 w-11 rounded-md border text-[12.5px] font-medium", v.priorities.includes(p) ? "border-primary bg-primary-soft" : "border-border text-ink-muted hover:bg-surface-2")}>{p}</button>
                  ))}
                </div>
              </Field>
            )}
            {v.trigger_type === "unacknowledged" && <Field label="Minutes without acknowledgement" htmlFor="am"><Input id="am" type="number" min={1} value={v.minutes} onChange={(e) => setV({ ...v, minutes: e.target.value })} /></Field>}
            {v.trigger_type === "critical_unresolved" && <Field label="Hours unresolved" htmlFor="ah"><Input id="ah" type="number" min={0.5} step={0.5} value={v.hours} onChange={(e) => setV({ ...v, hours: e.target.value })} /></Field>}
            {v.trigger_type === "repeated_reopen" && <Field label="Reopened at least" htmlFor="ac"><Input id="ac" type="number" min={1} value={v.count} onChange={(e) => setV({ ...v, count: e.target.value })} /></Field>}
          </div>
          {v.trigger_type === "ticket_created" ? (
            <label className="flex items-center justify-between rounded-md border border-border px-3 py-2.5 text-[13px]">Run automatic assignment <Switch checked={v.auto_assign} onCheckedChange={(x) => setV({ ...v, auto_assign: x })} aria-label="Run automatic assignment" /></label>
          ) : (
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Notify"><Select value={v.notify} onValueChange={(x) => setV({ ...v, notify: x })} options={Object.entries(NOTIFY).map(([value, label]) => ({ value, label: label.replace(/^the /, "").replace(/^./, (m) => m.toUpperCase()) }))} /></Field>
              <label className="flex items-center justify-between self-end rounded-md border border-border px-3 py-2 text-[13px]">Also mark escalated <Switch checked={v.escalate} onCheckedChange={(x) => setV({ ...v, escalate: x })} aria-label="Also mark escalated" /></label>
            </div>
          )}
          <Field label="Description" htmlFor="ad"><Textarea id="ad" rows={2} value={v.description} onChange={(e) => setV({ ...v, description: e.target.value })} /></Field>
          <p className="rounded-md bg-surface-2 px-3 py-2 text-[12.5px] text-ink-muted"><span className="font-medium text-ink">In plain words: </span>{preview}</p>
          {err && <p role="alert" className="text-[12.5px] text-critical-ink">{err}</p>}
        </div>
        <DialogFooter><Button onClick={onClose}>Cancel</Button><Button variant="primary" disabled={v.name.trim().length < 2} loading={save.isPending} onClick={() => save.mutate()}>Save rule</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
