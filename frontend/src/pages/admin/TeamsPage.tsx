import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Pencil, Plus, UsersRound } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import { PageHeader } from "@/components/domain";
import { useStaff } from "@/components/tickets/ActionDialog";
import { Button } from "@/components/ui/button";
import { Field, Input, Textarea } from "@/components/ui/form";
import { Avatar, Badge, Card, EmptyState, ErrorState, Select, Skeleton, Switch } from "@/components/ui/misc";
import { Sheet } from "@/components/ui/overlay";
import { api, ApiError, errorMessage } from "@/lib/api";
import type { Team } from "@/lib/types";
import { cn } from "@/lib/utils";

export default function TeamsPage() {
  const { data, isLoading, error, refetch } = useQuery({ queryKey: ["teams"], queryFn: () => api.get<Team[]>("/teams") });
  const [editing, setEditing] = useState<Team | "new" | null>(null);
  return (
    <div className="flex flex-col gap-4">
      <PageHeader title="Support teams" description="Teams receive tickets from their categories. Team leads are notified on escalation."
        actions={<Button variant="primary" onClick={() => setEditing("new")}><Plus /> New team</Button>} />
      {error ? <Card><ErrorState message={errorMessage(error)} onRetry={() => refetch()} /></Card> :
        isLoading ? <div className="grid gap-3 md:grid-cols-2">{[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-44" />)}</div> :
        !data?.length ? <Card><EmptyState icon={<UsersRound />} title="No teams yet" /></Card> : (
          <div className="grid gap-3 md:grid-cols-2">
            {data.map((t) => (
              <Card key={t.id} className={cn("flex flex-col p-4", !t.is_active && "opacity-70")}>
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="flex items-center gap-2 text-[14px] font-semibold">{t.name}{!t.is_active && <Badge className="bg-surface-2 text-ink-muted">Inactive</Badge>}</p>
                    <p className="mt-0.5 text-[12.5px] text-ink-muted">{t.description}</p>
                  </div>
                  <Button variant="ghost" size="icon-sm" aria-label={`Edit ${t.name}`} onClick={() => setEditing(t)}><Pencil /></Button>
                </div>
                <dl className="mt-4 grid grid-cols-3 gap-3 text-[12px]">
                  <div><dt className="text-ink-muted">Lead</dt><dd className="mt-0.5 truncate font-medium">{t.team_lead?.full_name ?? "—"}</dd></div>
                  <div><dt className="text-ink-muted">Members</dt><dd className="mt-0.5 font-medium tabular">{t.members.length}</dd></div>
                  <div><dt className="text-ink-muted">Active tickets</dt><dd className="mt-0.5 font-medium tabular">{t.active_ticket_count}</dd></div>
                </dl>
                <div className="mt-3 flex -space-x-1.5">
                  {t.members.slice(0, 8).map((m) => <span key={m.id} title={m.full_name} className="rounded-full ring-2 ring-surface"><Avatar name={m.full_name} id={m.id} size={26} /></span>)}
                </div>
                {t.category_names.length > 0 && <p className="mt-3 text-[12px] text-ink-subtle">Routes: {t.category_names.join(", ")}</p>}
              </Card>
            ))}
          </div>
        )}
      {editing && <TeamSheet team={editing === "new" ? null : editing} onClose={() => setEditing(null)} />}
    </div>
  );
}

function TeamSheet({ team, onClose }: { team: Team | null; onClose: () => void }) {
  const qc = useQueryClient();
  const staff = useStaff();
  const [v, setV] = useState({ name: team?.name ?? "", description: team?.description ?? "", team_lead_id: team?.team_lead ? String(team.team_lead.id) : "",
    member_ids: team?.members.map((m) => m.id) ?? [], is_active: team?.is_active ?? true });
  const [err, setErr] = useState<string | null>(null);
  const save = useMutation({
    meta: { silent: true },
    mutationFn: () => {
      const body = { ...v, team_lead_id: v.team_lead_id ? Number(v.team_lead_id) : null, description: v.description || null };
      return team ? api.put(`/teams/${team.id}`, body) : api.post("/teams", body);
    },
    onSuccess: () => { toast.success(team ? "Team updated" : "Team created"); qc.invalidateQueries({ queryKey: ["teams"] }); qc.invalidateQueries({ queryKey: ["lookups"] }); onClose(); },
    onError: (e) => setErr(e instanceof ApiError ? Object.values(e.fieldErrors)[0] ?? e.message : errorMessage(e)),
  });
  const people = staff.data ?? [];
  return (
    <Sheet open onOpenChange={(o) => !o && onClose()} title={team ? `Edit ${team.name}` : "New team"}>
      <form className="flex flex-col gap-4" onSubmit={(e) => { e.preventDefault(); if (v.name.trim().length < 2) return setErr("Enter a team name"); save.mutate(); }}>
        <Field label="Name" htmlFor="t-name" required><Input id="t-name" value={v.name} onChange={(e) => setV({ ...v, name: e.target.value })} /></Field>
        <Field label="Description" htmlFor="t-desc"><Textarea id="t-desc" rows={2} value={v.description} onChange={(e) => setV({ ...v, description: e.target.value })} /></Field>
        <Field label="Team lead" hint="Receives 90% SLA escalations for this team.">
          <Select value={v.team_lead_id} onValueChange={(x) => setV({ ...v, team_lead_id: x })} placeholder="None"
            options={people.filter((p) => p.role_name === "manager" || p.role_name === "engineer").map((p) => ({ value: String(p.id), label: p.full_name }))} />
        </Field>
        <Field label="Members">
          <ul className="max-h-72 overflow-y-auto rounded-md border border-border">
            {people.filter((p) => p.role_name === "engineer" || p.role_name === "manager").map((p) => (
              <li key={p.id} className="flex items-center gap-2.5 border-b border-border px-3 py-2 last:border-0">
                <Avatar name={p.full_name} id={p.id} size={24} />
                <span className="flex-1 text-[13px]">{p.full_name}<span className="ml-1.5 text-[11.5px] text-ink-subtle">{p.job_title}</span></span>
                <Switch checked={v.member_ids.includes(p.id)} aria-label={`Member: ${p.full_name}`}
                  onCheckedChange={(on) => setV({ ...v, member_ids: on ? [...v.member_ids, p.id] : v.member_ids.filter((x) => x !== p.id) })} />
              </li>
            ))}
          </ul>
        </Field>
        {team && (
          <label className="flex items-center justify-between rounded-md border border-border px-3 py-2.5 text-[13px]">
            Team is active <Switch checked={v.is_active} onCheckedChange={(x) => setV({ ...v, is_active: x })} aria-label="Team is active" />
          </label>
        )}
        {err && <p role="alert" className="text-[12.5px] text-critical-ink">{err}</p>}
        <div className="flex justify-end gap-2"><Button type="button" onClick={onClose}>Cancel</Button><Button type="submit" variant="primary" loading={save.isPending}>Save team</Button></div>
      </form>
    </Sheet>
  );
}
