import { useMutation, useQuery } from "@tanstack/react-query";
import { ArrowDown, ArrowUp, ArrowUpDown, Columns3, Inbox, Kanban, List, Plus, RotateCcw, Search, UserPlus, X, Zap } from "lucide-react";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { toast } from "sonner";

import { CategoryTag, PageHeader, PriorityBadge, PrioritySignal, RecurringMark, SlaFuse, StatusBadge } from "@/components/domain";
import { useInvalidateTicket, useStaff } from "@/components/tickets/ActionDialog";
import { FilterPopover } from "@/components/tickets/FilterPopover";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/form";
import { Card, Checkbox, EmptyState, ErrorState, Pagination, Segmented, Select, Skeleton, UserChip } from "@/components/ui/misc";
import { Dialog, DialogContent, DialogFooter, DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuLabel, DropdownMenuTrigger, Tooltip } from "@/components/ui/overlay";
import { api, errorMessage } from "@/lib/api";
import { PERM, useAuth } from "@/lib/auth";
import { PRIORITY_META, STATUS_META } from "@/lib/constants";
import type { Lookups, Page, Priority, TicketListItem, TicketStatus } from "@/lib/types";
import { cn, fmtDateTime, fmtRelative } from "@/lib/utils";
import { KanbanBoard } from "./KanbanBoard";

type Variant = "all" | "mine" | "unassigned" | "escalated";

const VARIANT_COPY: Record<Variant, { title: string; description: string }> = {
  all: { title: "All tickets", description: "Every ticket you're allowed to see, newest activity first." },
  mine: { title: "My tickets", description: "Tickets assigned to you or raised by you." },
  unassigned: { title: "Unassigned queue", description: "Active tickets waiting for an owner. Oldest SLA deadlines first." },
  escalated: { title: "Escalated incidents", description: "Tickets escalated manually or by an SLA rule." },
};

type ColumnKey = "ticket" | "priority" | "status" | "sla" | "category" | "requester" | "assignee" | "team" | "department" | "created" | "updated";
const COLUMNS: { key: ColumnKey; label: string; sort?: string; always?: boolean; defaultOn: boolean }[] = [
  { key: "ticket", label: "Ticket", sort: "ticket_number", always: true, defaultOn: true },
  { key: "priority", label: "Priority", sort: "priority", defaultOn: true },
  { key: "status", label: "Status", sort: "status", defaultOn: true },
  { key: "sla", label: "SLA", sort: "resolution_deadline", defaultOn: true },
  { key: "category", label: "Category", defaultOn: true },
  { key: "requester", label: "Requester", defaultOn: false },
  { key: "assignee", label: "Assignee", defaultOn: true },
  { key: "team", label: "Team", defaultOn: false },
  { key: "department", label: "Department", defaultOn: false },
  { key: "created", label: "Created", sort: "created_at", defaultOn: false },
  { key: "updated", label: "Updated", sort: "updated_at", defaultOn: true },
];
const COLS_KEY = "relay-ticket-columns";

function useColumns(): [Set<ColumnKey>, (k: ColumnKey) => void] {
  const [cols, setCols] = useState<Set<ColumnKey>>(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(COLS_KEY) ?? "null") as ColumnKey[] | null;
      if (saved?.length) return new Set(saved);
    } catch { /* ignore */ }
    return new Set(COLUMNS.filter((c) => c.defaultOn).map((c) => c.key));
  });
  const toggle = (k: ColumnKey) => setCols((prev) => {
    const next = new Set(prev);
    if (next.has(k)) next.delete(k); else next.add(k);
    localStorage.setItem(COLS_KEY, JSON.stringify([...next]));
    return next;
  });
  return [cols, toggle];
}

function useDebounced<T>(value: T, ms = 300) {
  const [v, setV] = useState(value);
  useEffect(() => { const t = setTimeout(() => setV(value), ms); return () => clearTimeout(t); }, [value, ms]);
  return v;
}

const list = (p: URLSearchParams, k: string) => (p.get(k) ? p.get(k)!.split(",").filter(Boolean) : []);

export default function TicketsPage({ variant }: { variant: Variant }) {
  const { can, canAny } = useAuth();
  const navigate = useNavigate();
  const isStaff = canAny(PERM.TICKETS_VIEW_ALL, PERM.TICKETS_VIEW_TEAM);
  const canBulk = can(PERM.TICKETS_BULK);
  const [params, setParams] = useSearchParams();
  const [view, setView] = useState<"table" | "board">(() => (isStaff && localStorage.getItem("relay-ticket-view") === "board" ? "board" : "table"));
  const [cols, toggleCol] = useColumns();
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [bulk, setBulk] = useState<"assign" | "priority" | null>(null);
  const [search, setSearch] = useState(params.get("q") ?? "");
  const q = useDebounced(search.trim());

  const scope = params.get("scope") ?? (isStaff ? "assigned" : "requested");
  const page = Number(params.get("page") ?? 1);
  const sort = params.get("sort") ?? (variant === "unassigned" ? "resolution_deadline" : "-updated_at");
  const status = list(params, "status"), priority = list(params, "priority"), category = list(params, "category"), team = list(params, "team");
  const breached = params.get("breached") === "1", recurring = params.get("recurring") === "1";

  const setParam = (updates: Record<string, string | null>) => {
    const next = new URLSearchParams(params);
    Object.entries(updates).forEach(([k, v]) => (v ? next.set(k, v) : next.delete(k)));
    if (!("page" in updates)) next.delete("page");
    setParams(next, { replace: true });
    setSelected(new Set());
  };
  useEffect(() => { if ((params.get("q") ?? "") !== q) setParam({ q: q || null }); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [q]);
  useEffect(() => { localStorage.setItem("relay-ticket-view", view); }, [view]);

  const { data: lookups } = useQuery({ queryKey: ["lookups"], queryFn: () => api.get<Lookups>("/lookups"), staleTime: 5 * 60_000 });

  const board = view === "board";
  const query = {
    q: q || undefined,
    status: status.join(",") || undefined,
    priority: priority.join(",") || undefined,
    category_id: category.join(",") || undefined,
    team_id: team.join(",") || undefined,
    assignee: variant === "all" ? params.get("assignee") ?? undefined : undefined,
    breached: breached || undefined,
    recurring: recurring || undefined,
    sort,
    page: board ? 1 : page,
    page_size: board ? 200 : 25,
    ...(variant === "mine" ? (scope === "requested" ? { requester: "me" } : { assignee: "me" }) : {}),
    ...(variant === "unassigned" ? { assignee: "unassigned", active_only: true } : {}),
    ...(variant === "escalated" ? { escalated: true, active_only: true } : {}),
    ...(board && !status.length ? { active_only: true } : {}),
  };
  const { data, isLoading, isFetching, error, refetch } = useQuery({
    queryKey: ["tickets", variant, query],
    queryFn: () => api.get<Page<TicketListItem>>("/tickets", query),
    placeholderData: (prev) => prev,
  });

  const items = data?.items ?? [];
  const filtersActive = status.length + priority.length + category.length + team.length + (breached ? 1 : 0) + (recurring ? 1 : 0) + (q ? 1 : 0) > 0;
  const allChecked = items.length > 0 && items.every((t) => selected.has(t.id));
  const someChecked = items.some((t) => selected.has(t.id));
  const copy = VARIANT_COPY[variant];

  const sortBy = (key?: string) => {
    if (!key) return;
    const next = sort === key ? `-${key}` : sort === `-${key}` ? key : (key === "updated_at" || key === "created_at" ? `-${key}` : key);
    setParam({ sort: next });
  };
  const SortIcon = ({ k }: { k?: string }) => !k ? null : sort === k ? <ArrowUp className="size-3" /> : sort === `-${k}` ? <ArrowDown className="size-3" /> : <ArrowUpDown className="size-3 opacity-0 group-hover:opacity-60" />;

  const cell: Record<ColumnKey, (t: TicketListItem) => ReactNode> = {
    ticket: (t) => (
      <div className="min-w-0 max-w-[460px]">
        <div className="flex items-center gap-2 text-[11.5px] text-ink-subtle"><span className="font-medium tabular">{t.ticket_number}</span>
          {t.recurring && <RecurringMark count={t.recurring.occurrence_count} />}
          {t.escalation_level > 0 && <span className="text-critical-ink">Escalation L{t.escalation_level}</span>}</div>
        <Link to={`/tickets/${t.id}`} className="mt-0.5 block truncate text-[13px] font-medium text-ink hover:text-primary" onClick={(e) => e.stopPropagation()}>{t.title}</Link>
      </div>
    ),
    priority: (t) => <PriorityBadge priority={t.priority} overridden={t.priority_overridden} />,
    status: (t) => <StatusBadge status={t.status} />,
    sla: (t) => t.sla.status ? <SlaFuse sla={t.sla} width="w-24" /> : <span className="text-ink-subtle">—</span>,
    category: (t) => <CategoryTag category={t.category} />,
    requester: (t) => <UserChip user={t.requester} />,
    assignee: (t) => <UserChip user={t.assigned_engineer} />,
    team: (t) => <span className="text-ink-muted">{t.assigned_team?.name ?? "—"}</span>,
    department: (t) => <span className="text-ink-muted">{t.affected_department?.name ?? "—"}</span>,
    created: (t) => <Tooltip content={fmtDateTime(t.created_at)}><span className="text-ink-muted">{fmtRelative(t.created_at)}</span></Tooltip>,
    updated: (t) => <Tooltip content={fmtDateTime(t.updated_at)}><span className="text-ink-muted">{fmtRelative(t.updated_at)}</span></Tooltip>,
  };
  const visibleCols = COLUMNS.filter((c) => cols.has(c.key) || c.always);

  return (
    <div className="flex flex-col gap-4">
      <PageHeader title={copy.title} description={copy.description}
        actions={<>
          {isStaff && <Segmented label="View" value={view} onChange={setView} options={[
            { value: "table", label: "Table", icon: <List />, title: "Table view" }, { value: "board", label: "Board", icon: <Kanban />, title: "Kanban board" }]} />}
          <Button asChild variant="primary"><Link to="/tickets/new"><Plus /> New ticket</Link></Button>
        </>} />

      {variant === "mine" && isStaff && (
        <Segmented size="sm" value={scope} onChange={(v) => setParam({ scope: v })} options={[
          { value: "assigned", label: "Assigned to me" }, { value: "requested", label: "Raised by me" }]} />
      )}

      <div className="flex flex-wrap items-center gap-2">
        <div className="relative w-full sm:w-72">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-ink-subtle" />
          <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search number, title or service" className="pl-8" aria-label="Search tickets" />
        </div>
        <FilterPopover label="Status" value={status} onChange={(v) => setParam({ status: v.join(",") || null })}
          options={(Object.keys(STATUS_META) as TicketStatus[]).map((s) => ({ value: s, label: <span className="inline-flex items-center gap-2"><span className={cn("size-2 rounded-full", STATUS_META[s].dot)} />{STATUS_META[s].label}</span> }))} />
        <FilterPopover label="Priority" value={priority} onChange={(v) => setParam({ priority: v.join(",") || null })}
          options={(["P1", "P2", "P3", "P4"] as Priority[]).map((p) => ({ value: p, label: <span className="inline-flex items-center gap-2"><PrioritySignal priority={p} />{p} {PRIORITY_META[p].label}</span> }))} />
        <FilterPopover label="Category" searchable value={category} onChange={(v) => setParam({ category: v.join(",") || null })}
          options={(lookups?.categories ?? []).map((c) => ({ value: String(c.id), label: c.name, search: c.name }))} />
        {isStaff && <FilterPopover label="Team" value={team} onChange={(v) => setParam({ team: v.join(",") || null })}
          options={(lookups?.teams ?? []).map((t) => ({ value: String(t.id), label: t.name }))} />}
        {isStaff && (
          <button type="button" onClick={() => setParam({ breached: breached ? null : "1" })} aria-pressed={breached}
            className={cn("inline-flex h-8 items-center gap-1.5 rounded-md border px-2.5 text-[12.5px] font-medium",
              breached ? "border-critical/40 bg-critical-soft text-critical-ink" : "border-dashed border-border-strong text-ink-muted hover:text-ink")}>
            <Zap className="size-3.5" /> SLA breached
          </button>
        )}
        {isStaff && (
          <button type="button" onClick={() => setParam({ recurring: recurring ? null : "1" })} aria-pressed={recurring}
            className={cn("inline-flex h-8 items-center gap-1.5 rounded-md border px-2.5 text-[12.5px] font-medium",
              recurring ? "border-primary/40 bg-primary-soft text-ink" : "border-dashed border-border-strong text-ink-muted hover:text-ink")}>
            <RotateCcw className="size-3.5" /> Recurring
          </button>
        )}
        {filtersActive && (
          <Button variant="ghost" size="sm" onClick={() => { setSearch(""); setParams(new URLSearchParams(scope && variant === "mine" ? { scope } : {}), { replace: true }); }}>
            <X /> Reset
          </Button>
        )}
        <div className="ml-auto flex items-center gap-2">
          {isFetching && !isLoading && <span className="text-[12px] text-ink-subtle">Updating…</span>}
          {!board && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild><Button size="sm"><Columns3 /> Columns</Button></DropdownMenuTrigger>
              <DropdownMenuContent className="w-48">
                <DropdownMenuLabel>Show columns</DropdownMenuLabel>
                {COLUMNS.filter((c) => !c.always).map((c) => (
                  <DropdownMenuCheckboxItem key={c.key} checked={cols.has(c.key)} onCheckedChange={() => toggleCol(c.key)} onSelect={(e) => e.preventDefault()}>
                    {c.label}
                  </DropdownMenuCheckboxItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        </div>
      </div>

      {error ? <Card><ErrorState message={errorMessage(error)} onRetry={() => refetch()} /></Card> : board ? (
        <>
          <KanbanBoard tickets={items} loading={isLoading} />
          {data && data.total > items.length && <p className="text-[12px] text-ink-subtle">Showing the {items.length} most recently updated tickets. Narrow the filters to see the rest.</p>}
        </>
      ) : (
        <Card className="overflow-hidden">
          {canBulk && someChecked && (
            <div className="flex flex-wrap items-center gap-2 border-b border-border bg-primary-soft/60 px-4 py-2 text-[13px]" role="region" aria-label="Bulk actions">
              <span className="font-medium">{selected.size} selected</span>
              <Button size="sm" onClick={() => setBulk("assign")}><UserPlus /> Assign</Button>
              <Button size="sm" onClick={() => setBulk("priority")}><Zap /> Change priority</Button>
              <Button size="sm" variant="ghost" onClick={() => setSelected(new Set())}>Clear</Button>
            </div>
          )}
          <div className="overflow-x-auto">
            <table className="w-full text-[13px]">
              <thead>
                <tr className="border-b border-border bg-surface-2/50 text-left text-[12px] text-ink-muted">
                  {canBulk && (
                    <th className="w-10 py-2 pl-4">
                      <Checkbox aria-label="Select all on this page" checked={allChecked} indeterminate={someChecked && !allChecked}
                        onCheckedChange={(v) => setSelected(v ? new Set(items.map((t) => t.id)) : new Set())} />
                    </th>
                  )}
                  {visibleCols.map((c) => (
                    <th key={c.key} className={cn("whitespace-nowrap px-3 py-2 font-medium", !canBulk && c.key === "ticket" && "pl-4")}
                      aria-sort={c.sort ? (sort === c.sort ? "ascending" : sort === `-${c.sort}` ? "descending" : "none") : undefined}>
                      {c.sort ? (
                        <button type="button" className="group inline-flex items-center gap-1 hover:text-ink" onClick={() => sortBy(c.sort)}>{c.label}<SortIcon k={c.sort} /></button>
                      ) : c.label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {isLoading ? Array.from({ length: 8 }).map((_, i) => (
                  <tr key={i} className="border-b border-border"><td colSpan={visibleCols.length + 1} className="px-4 py-3"><Skeleton className="h-8" /></td></tr>
                )) : items.map((t) => (
                  <tr key={t.id} onClick={() => navigate(`/tickets/${t.id}`)}
                    className={cn("cursor-pointer border-b border-border last:border-0 hover:bg-surface-2/50", selected.has(t.id) && "bg-primary-soft/40")}>
                    {canBulk && (
                      <td className="py-2.5 pl-4" onClick={(e) => e.stopPropagation()}>
                        <Checkbox aria-label={`Select ${t.ticket_number}`} checked={selected.has(t.id)}
                          onCheckedChange={(v) => setSelected((s) => { const n = new Set(s); if (v) n.add(t.id); else n.delete(t.id); return n; })} />
                      </td>
                    )}
                    {visibleCols.map((c) => (
                      <td key={c.key} className={cn("px-3 py-2.5 align-middle", !canBulk && c.key === "ticket" && "pl-4", c.key !== "ticket" && "whitespace-nowrap")}>{cell[c.key](t)}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {!isLoading && !items.length && (
            filtersActive
              ? <EmptyState icon={<Search />} title="No tickets match these filters" description="Try removing a filter or searching for a ticket number." />
              : <EmptyState icon={<Inbox />} title={variant === "unassigned" ? "The queue is empty" : "No tickets yet"}
                  description={variant === "unassigned" ? "Every active ticket has an owner." : "Tickets you raise or work on will show up here."}
                  action={variant !== "unassigned" ? <Button asChild variant="primary"><Link to="/tickets/new"><Plus /> New ticket</Link></Button> : undefined} />
          )}
          {data && data.total > 0 && (
            <div className="border-t border-border">
              <Pagination page={data.page} pages={data.pages} total={data.total} pageSize={data.page_size} onPage={(p) => setParam({ page: String(p) })} />
            </div>
          )}
        </Card>
      )}
      {bulk && <BulkDialog kind={bulk} ids={[...selected]} onClose={(done) => { setBulk(null); if (done) setSelected(new Set()); }} />}
      <span className="sr-only" aria-live="polite">{data ? `${data.total} tickets` : ""}</span>
    </div>
  );
}

function BulkDialog({ kind, ids, onClose }: { kind: "assign" | "priority"; ids: number[]; onClose: (done: boolean) => void }) {
  const staff = useStaff();
  const invalidate = useInvalidateTicket();
  const [engineer, setEngineer] = useState("");
  const [priority, setPriority] = useState<Priority>("P3");
  const [reason, setReason] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const engineers = useMemo(() => (staff.data ?? []).filter((u) => u.role_name === "engineer" || u.role_name === "manager"), [staff.data]);
  const m = useMutation({
    meta: { silent: true },
    mutationFn: () => kind === "assign"
      ? api.post<{ updated: number[]; failed: { id: number; error: string }[] }>("/tickets/bulk/assign", { ticket_ids: ids, engineer_id: Number(engineer), reason: reason || null })
      : api.post<{ updated: number[]; failed: { id: number; error: string }[] }>("/tickets/bulk/priority", { ticket_ids: ids, priority, reason }),
    onSuccess: (r) => {
      r.updated.forEach((id) => invalidate(id));
      if (r.failed.length) toast.warning(`${r.updated.length} updated, ${r.failed.length} skipped`, { description: r.failed.slice(0, 3).map((f) => f.error).join(" · ") });
      else toast.success(`${r.updated.length} tickets updated`);
      onClose(true);
    },
    onError: (e) => setErr(errorMessage(e)),
  });
  const submit = () => {
    if (kind === "assign" && !engineer) return setErr("Choose an engineer");
    if (kind === "priority" && reason.trim().length < 5) return setErr("Explain the change (at least 5 characters)");
    setErr(null);
    m.mutate();
  };
  return (
    <Dialog open onOpenChange={(o) => !o && onClose(false)}>
      <DialogContent title={kind === "assign" ? `Assign ${ids.length} tickets` : `Change priority of ${ids.length} tickets`}
        description={kind === "assign" ? "Tickets the engineer can't take (inactive, closed) are skipped and reported." : "Each change is audited with your reason and SLA deadlines are recalculated."}>
        <div className="flex flex-col gap-4">
          {kind === "assign" ? (
            <Field label="Engineer" required>
              <Select value={engineer} onValueChange={setEngineer} placeholder="Choose an engineer" options={engineers.map((u) => ({ value: String(u.id), label: u.full_name }))} />
            </Field>
          ) : (
            <Field label="New priority" required>
              <Select value={priority} onValueChange={(v) => setPriority(v as Priority)}
                options={(["P1", "P2", "P3", "P4"] as Priority[]).map((p) => ({ value: p, label: `${p} ${PRIORITY_META[p].label}` }))} />
            </Field>
          )}
          <Field label={kind === "assign" ? "Note (optional)" : "Reason"} required={kind === "priority"}>
            <Input value={reason} onChange={(e) => setReason(e.target.value)} />
          </Field>
          {err && <p role="alert" className="text-[12.5px] text-critical-ink">{err}</p>}
        </div>
        <DialogFooter>
          <Button onClick={() => onClose(false)}>Cancel</Button>
          <Button variant="primary" loading={m.isPending} onClick={submit}>{kind === "assign" ? "Assign tickets" : "Change priority"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
