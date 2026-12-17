import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CalendarDays, Pencil, Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import { PageHeader, PriorityBadge } from "@/components/domain";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/form";
import { Badge, Card, CardHeader, ErrorState, Select, Skeleton, Switch, Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/misc";
import { Dialog, DialogContent, DialogFooter, useConfirm } from "@/components/ui/overlay";
import { api, ApiError, errorMessage } from "@/lib/api";
import type { Calendar, EscalationRule, Priority, SLAPolicy } from "@/lib/types";
import { fmtDate, fmtMinutes } from "@/lib/utils";

const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const TARGET_LABEL: Record<string, string> = { engineer: "Assigned engineer", team_lead: "Team lead", manager: "IT managers" };

export default function SlaPoliciesPage() {
  return (
    <div className="flex flex-col gap-4">
      <PageHeader title="SLA policies" description="Response and resolution targets per priority, the calendars they run on, and the escalation ladder." />
      <Tabs defaultValue="policies">
        <TabsList>
          <TabsTrigger value="policies">Policies</TabsTrigger>
          <TabsTrigger value="calendars">Business calendars</TabsTrigger>
          <TabsTrigger value="escalation">Escalation rules</TabsTrigger>
        </TabsList>
        <TabsContent value="policies" className="pt-4"><Policies /></TabsContent>
        <TabsContent value="calendars" className="pt-4"><Calendars /></TabsContent>
        <TabsContent value="escalation" className="pt-4"><EscalationRules /></TabsContent>
      </Tabs>
    </div>
  );
}

function useCalendars() {
  return useQuery({ queryKey: ["calendars"], queryFn: () => api.get<Calendar[]>("/sla/calendars") });
}

function Policies() {
  const { data, isLoading, error, refetch } = useQuery({ queryKey: ["sla-policies"], queryFn: () => api.get<SLAPolicy[]>("/sla/policies") });
  const [editing, setEditing] = useState<SLAPolicy | null>(null);
  if (error) return <Card><ErrorState message={errorMessage(error)} onRetry={() => refetch()} /></Card>;
  return (
    <Card className="overflow-hidden">
      <table className="w-full text-[13px]">
        <thead><tr className="border-b border-border bg-surface-2/50 text-left text-[12px] text-ink-muted">
          <th className="px-4 py-2 font-medium">Priority</th><th className="px-3 py-2 font-medium">Policy</th>
          <th className="px-3 py-2 text-right font-medium">First response</th><th className="px-3 py-2 text-right font-medium">Resolution</th>
          <th className="px-3 py-2 font-medium">Calendar</th><th className="px-3 py-2 font-medium">Status</th><th className="w-10" />
        </tr></thead>
        <tbody>
          {isLoading ? <tr><td colSpan={7} className="p-4"><Skeleton className="h-32" /></td></tr> : data?.map((p) => (
            <tr key={p.id} className="border-b border-border last:border-0">
              <td className="px-4 py-2.5"><PriorityBadge priority={p.priority} /></td>
              <td className="px-3 py-2.5 font-medium">{p.name}</td>
              <td className="px-3 py-2.5 text-right tabular">{fmtMinutes(p.response_time_minutes)}</td>
              <td className="px-3 py-2.5 text-right tabular">{fmtMinutes(p.resolution_time_minutes)}</td>
              <td className="px-3 py-2.5 text-ink-muted">{p.calendar.name}</td>
              <td className="px-3 py-2.5">{p.is_active ? <Badge className="bg-good-soft text-good-ink">Active</Badge> : <Badge className="bg-surface-2 text-ink-muted">Inactive</Badge>}</td>
              <td className="px-2"><Button variant="ghost" size="icon-sm" aria-label={`Edit ${p.name}`} onClick={() => setEditing(p)}><Pencil /></Button></td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="border-t border-border px-4 py-2 text-[12px] text-ink-subtle">Times on a business calendar count working hours only. Changes apply to new tickets unless you choose to recalculate open ones.</p>
      {editing && <PolicyDialog p={editing} onClose={() => setEditing(null)} />}
    </Card>
  );
}

function PolicyDialog({ p, onClose }: { p: SLAPolicy; onClose: () => void }) {
  const qc = useQueryClient();
  const cals = useCalendars();
  const [v, setV] = useState({ name: p.name, response_time_minutes: String(p.response_time_minutes), resolution_time_minutes: String(p.resolution_time_minutes),
    business_calendar_id: String(p.business_calendar_id), is_active: p.is_active, recalculate_open_tickets: false });
  const [err, setErr] = useState<string | null>(null);
  const save = useMutation({
    meta: { silent: true },
    mutationFn: () => api.put(`/sla/policies/${p.id}`, { ...v, response_time_minutes: Number(v.response_time_minutes),
      resolution_time_minutes: Number(v.resolution_time_minutes), business_calendar_id: Number(v.business_calendar_id) }),
    onSuccess: () => { toast.success("SLA policy saved"); qc.invalidateQueries({ queryKey: ["sla-policies"] }); qc.invalidateQueries({ queryKey: ["sla"] }); onClose(); },
    onError: (e) => setErr(e instanceof ApiError ? Object.values(e.fieldErrors)[0] ?? e.message : errorMessage(e)),
  });
  const valid = Number(v.response_time_minutes) >= 1 && Number(v.resolution_time_minutes) > Number(v.response_time_minutes);
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent title={`Edit ${p.priority} policy`} description="Every change is recorded in the audit log.">
        <div className="flex flex-col gap-4">
          <Field label="Name" htmlFor="pn"><Input id="pn" value={v.name} onChange={(e) => setV({ ...v, name: e.target.value })} /></Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Response (minutes)" htmlFor="pr" hint={fmtMinutes(Number(v.response_time_minutes) || 0)}><Input id="pr" type="number" min={1} value={v.response_time_minutes} onChange={(e) => setV({ ...v, response_time_minutes: e.target.value })} /></Field>
            <Field label="Resolution (minutes)" htmlFor="ps" hint={fmtMinutes(Number(v.resolution_time_minutes) || 0)}><Input id="ps" type="number" min={1} value={v.resolution_time_minutes} onChange={(e) => setV({ ...v, resolution_time_minutes: e.target.value })} /></Field>
          </div>
          <Field label="Calendar"><Select value={v.business_calendar_id} onValueChange={(x) => setV({ ...v, business_calendar_id: x })} options={(cals.data ?? []).map((c) => ({ value: String(c.id), label: c.name }))} /></Field>
          <label className="flex items-center justify-between rounded-md border border-border px-3 py-2.5 text-[13px]">Policy active <Switch checked={v.is_active} onCheckedChange={(x) => setV({ ...v, is_active: x })} aria-label="Policy active" /></label>
          <label className="flex items-start justify-between gap-3 rounded-md border border-border px-3 py-2.5 text-[13px]">
            <span>Recalculate deadlines for open {p.priority} tickets<span className="block text-[12px] text-ink-muted">Otherwise only new tickets use the new targets.</span></span>
            <Switch checked={v.recalculate_open_tickets} onCheckedChange={(x) => setV({ ...v, recalculate_open_tickets: x })} aria-label="Recalculate open tickets" />
          </label>
          {!valid && <p className="text-[12.5px] text-warning-ink">Resolution time must be longer than response time.</p>}
          {err && <p role="alert" className="text-[12.5px] text-critical-ink">{err}</p>}
        </div>
        <DialogFooter><Button onClick={onClose}>Cancel</Button><Button variant="primary" disabled={!valid} loading={save.isPending} onClick={() => save.mutate()}>Save policy</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function Calendars() {
  const qc = useQueryClient();
  const { data, isLoading, error, refetch } = useCalendars();
  const [holiday, setHoliday] = useState<{ cal: number; date: string; desc: string } | null>(null);
  const { confirm, element } = useConfirm();
  const add = useMutation({
    mutationFn: () => api.post(`/sla/calendars/${holiday!.cal}/holidays`, { holiday_date: holiday!.date, description: holiday!.desc || null }),
    onSuccess: () => { toast.success("Holiday added"); setHoliday(null); qc.invalidateQueries({ queryKey: ["calendars"] }); },
  });
  const del = useMutation({
    mutationFn: ({ cal, id }: { cal: number; id: number }) => api.del(`/sla/calendars/${cal}/holidays/${id}`),
    onSuccess: () => { toast.success("Holiday removed"); qc.invalidateQueries({ queryKey: ["calendars"] }); },
  });
  if (error) return <Card><ErrorState message={errorMessage(error)} onRetry={() => refetch()} /></Card>;
  if (isLoading) return <Skeleton className="h-64" />;
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      {data?.map((c) => (
        <Card key={c.id}>
          <CardHeader title={c.name} description={c.configuration.mode === "24x7" ? `Around the clock (${c.timezone})` : `${c.configuration.start}–${c.configuration.end}, ${c.timezone}`}
            action={c.configuration.mode !== "24x7" && <Button size="sm" onClick={() => setHoliday({ cal: c.id, date: "", desc: "" })}><Plus /> Holiday</Button>} />
          <div className="px-4 pb-4">
            <div className="flex gap-1">
              {DAYS.map((d, i) => {
                const on = c.configuration.mode === "24x7" || (c.configuration.work_days ?? []).includes(i);
                return <span key={d} className={on ? "rounded bg-primary-soft px-2 py-1 text-[12px] font-medium text-ink" : "rounded bg-surface-2 px-2 py-1 text-[12px] text-ink-subtle"}>{d}</span>;
              })}
            </div>
            {c.configuration.mode !== "24x7" && (
              <>
                <p className="mb-1.5 mt-4 flex items-center gap-1.5 text-[12px] font-medium text-ink-muted"><CalendarDays className="size-3.5" /> Holidays (clock doesn't run)</p>
                {!c.holidays.length ? <p className="text-[12.5px] text-ink-subtle">None configured</p> : (
                  <ul className="divide-y divide-border rounded-md border border-border">
                    {c.holidays.map((h) => (
                      <li key={h.id} className="flex items-center gap-3 px-3 py-1.5 text-[12.5px]">
                        <span className="w-28 tabular">{fmtDate(h.holiday_date)}</span><span className="flex-1 text-ink-muted">{h.description}</span>
                        <Button variant="ghost" size="icon-sm" aria-label={`Remove ${h.description ?? h.holiday_date}`} onClick={async () => {
                          if (await confirm({ title: "Remove this holiday?", description: "SLA deadlines that fall on this day will count it as a working day.", confirmLabel: "Remove", destructive: true }))
                            del.mutate({ cal: c.id, id: h.id });
                        }}><Trash2 /></Button>
                      </li>
                    ))}
                  </ul>
                )}
              </>
            )}
          </div>
        </Card>
      ))}
      {holiday && (
        <Dialog open onOpenChange={(o) => !o && setHoliday(null)}>
          <DialogContent title="Add holiday">
            <div className="flex flex-col gap-4">
              <Field label="Date" htmlFor="hd" required><Input id="hd" type="date" value={holiday.date} onChange={(e) => setHoliday({ ...holiday, date: e.target.value })} /></Field>
              <Field label="Name" htmlFor="hn"><Input id="hn" value={holiday.desc} placeholder="e.g. New Year's Day" onChange={(e) => setHoliday({ ...holiday, desc: e.target.value })} /></Field>
            </div>
            <DialogFooter><Button onClick={() => setHoliday(null)}>Cancel</Button><Button variant="primary" disabled={!holiday.date} loading={add.isPending} onClick={() => add.mutate()}>Add holiday</Button></DialogFooter>
          </DialogContent>
        </Dialog>
      )}
      {element}
    </div>
  );
}

function EscalationRules() {
  const qc = useQueryClient();
  const { data, isLoading, error, refetch } = useQuery({ queryKey: ["escalation-rules"], queryFn: () => api.get<EscalationRule[]>("/sla/escalation-rules") });
  const [editing, setEditing] = useState<EscalationRule | "new" | null>(null);
  const { confirm, element } = useConfirm();
  const toggle = useMutation({
    mutationFn: (r: EscalationRule) => api.put(`/sla/escalation-rules/${r.id}`, { ...r, is_active: !r.is_active }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["escalation-rules"] }),
  });
  const del = useMutation({
    mutationFn: (id: number) => api.del(`/sla/escalation-rules/${id}`),
    onSuccess: () => { toast.success("Rule deleted"); qc.invalidateQueries({ queryKey: ["escalation-rules"] }); },
  });
  if (error) return <Card><ErrorState message={errorMessage(error)} onRetry={() => refetch()} /></Card>;
  return (
    <Card className="overflow-hidden">
      <CardHeader title="Escalation ladder" description="Each rule fires once per ticket per SLA cycle when the share of SLA time used crosses its threshold."
        action={<Button size="sm" variant="primary" onClick={() => setEditing("new")}><Plus /> Add rule</Button>} />
      <table className="w-full text-[13px]">
        <thead><tr className="border-y border-border bg-surface-2/50 text-left text-[12px] text-ink-muted">
          <th className="px-4 py-2 font-medium">Rule</th><th className="px-3 py-2 font-medium">Applies to</th><th className="px-3 py-2 text-right font-medium">Threshold</th>
          <th className="px-3 py-2 font-medium">Notifies</th><th className="px-3 py-2 font-medium">Marks escalated</th><th className="px-3 py-2 font-medium">Active</th><th className="w-20" />
        </tr></thead>
        <tbody>
          {isLoading ? <tr><td colSpan={7} className="p-4"><Skeleton className="h-24" /></td></tr> : [...(data ?? [])].sort((a, b) => a.threshold_percentage - b.threshold_percentage).map((r) => (
            <tr key={r.id} className="border-b border-border last:border-0">
              <td className="px-4 py-2.5 font-medium">{r.name}</td>
              <td className="px-3 py-2.5 text-ink-muted">{r.priority ?? "All priorities"}, {r.sla_type}</td>
              <td className="px-3 py-2.5 text-right tabular">{r.threshold_percentage}%</td>
              <td className="px-3 py-2.5">{TARGET_LABEL[r.target_role]}</td>
              <td className="px-3 py-2.5">{r.mark_escalated ? "Yes" : "No"}</td>
              <td className="px-3 py-2.5"><Switch checked={r.is_active} onCheckedChange={() => toggle.mutate(r)} aria-label={`${r.name} active`} /></td>
              <td className="px-2 text-right">
                <Button variant="ghost" size="icon-sm" aria-label={`Edit ${r.name}`} onClick={() => setEditing(r)}><Pencil /></Button>
                <Button variant="ghost" size="icon-sm" aria-label={`Delete ${r.name}`} onClick={async () => {
                  if (await confirm({ title: `Delete “${r.name}”?`, description: "Tickets already escalated by this rule keep their history.", confirmLabel: "Delete rule", destructive: true })) del.mutate(r.id);
                }}><Trash2 /></Button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {editing && <RuleDialog r={editing === "new" ? null : editing} onClose={() => setEditing(null)} />}
      {element}
    </Card>
  );
}

function RuleDialog({ r, onClose }: { r: EscalationRule | null; onClose: () => void }) {
  const qc = useQueryClient();
  const [v, setV] = useState({ name: r?.name ?? "", priority: r?.priority ?? "all", sla_type: r?.sla_type ?? "resolution",
    threshold_percentage: String(r?.threshold_percentage ?? 75), target_role: r?.target_role ?? "team_lead", mark_escalated: r?.mark_escalated ?? false, is_active: r?.is_active ?? true });
  const [err, setErr] = useState<string | null>(null);
  const save = useMutation({
    meta: { silent: true },
    mutationFn: () => {
      const body = { ...v, priority: v.priority === "all" ? null : v.priority, threshold_percentage: Number(v.threshold_percentage) };
      return r ? api.put(`/sla/escalation-rules/${r.id}`, body) : api.post("/sla/escalation-rules", body);
    },
    onSuccess: () => { toast.success("Escalation rule saved"); qc.invalidateQueries({ queryKey: ["escalation-rules"] }); onClose(); },
    onError: (e) => setErr(e instanceof ApiError ? Object.values(e.fieldErrors)[0] ?? e.message : errorMessage(e)),
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent title={r ? "Edit escalation rule" : "New escalation rule"}>
        <div className="flex flex-col gap-4">
          <Field label="Name" htmlFor="rn" required><Input id="rn" value={v.name} onChange={(e) => setV({ ...v, name: e.target.value })} /></Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Priority"><Select value={v.priority} onValueChange={(x) => setV({ ...v, priority: x as Priority | "all" })} options={[{ value: "all", label: "All priorities" }, ...(["P1", "P2", "P3", "P4"] as const).map((p) => ({ value: p, label: p }))]} /></Field>
            <Field label="Clock"><Select value={v.sla_type} onValueChange={(x) => setV({ ...v, sla_type: x as "response" | "resolution" })} options={[{ value: "resolution", label: "Resolution" }, { value: "response", label: "First response" }]} /></Field>
            <Field label="Threshold (% of SLA used)" htmlFor="rt"><Input id="rt" type="number" min={1} max={500} value={v.threshold_percentage} onChange={(e) => setV({ ...v, threshold_percentage: e.target.value })} /></Field>
            <Field label="Notify"><Select value={v.target_role} onValueChange={(x) => setV({ ...v, target_role: x as EscalationRule["target_role"] })} options={Object.entries(TARGET_LABEL).map(([value, label]) => ({ value, label }))} /></Field>
          </div>
          <label className="flex items-center justify-between rounded-md border border-border px-3 py-2.5 text-[13px]">Move ticket to Escalated status <Switch checked={v.mark_escalated} onCheckedChange={(x) => setV({ ...v, mark_escalated: x })} aria-label="Mark escalated" /></label>
          {err && <p role="alert" className="text-[12.5px] text-critical-ink">{err}</p>}
        </div>
        <DialogFooter><Button onClick={onClose}>Cancel</Button><Button variant="primary" disabled={v.name.trim().length < 2} loading={save.isPending} onClick={() => save.mutate()}>Save rule</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
