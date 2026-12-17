import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Info, RefreshCw, Repeat2 } from "lucide-react";
import { useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { toast } from "sonner";

import { PageHeader } from "@/components/domain";
import { TicketMiniList } from "@/components/tickets/TicketBits";
import { Button } from "@/components/ui/button";
import { Field, Textarea } from "@/components/ui/form";
import { Badge, Card, CardHeader, EmptyState, ErrorState, Segmented, Skeleton } from "@/components/ui/misc";
import { Sheet } from "@/components/ui/overlay";
import { api, errorMessage } from "@/lib/api";
import { PERM, useAuth } from "@/lib/auth";
import type { RecurringIncident, TicketListItem } from "@/lib/types";
import { cn, fmtDate, fmtRelative } from "@/lib/utils";

const STATUS_TONE: Record<RecurringIncident["status"], string> = {
  active: "bg-critical-soft text-critical-ink", investigating: "bg-warning-soft text-warning-ink", resolved: "bg-good-soft text-good-ink",
};
const STATUS_LABEL: Record<RecurringIncident["status"], string> = { active: "Active", investigating: "Investigating", resolved: "Problem resolved" };

export default function RecurringPage() {
  const { can } = useAuth();
  const qc = useQueryClient();
  const [params, setParams] = useSearchParams();
  const [filter, setFilter] = useState<"all" | RecurringIncident["status"]>("all");
  const openId = params.get("id") ? Number(params.get("id")) : null;
  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ["recurring", filter],
    queryFn: () => api.get<RecurringIncident[]>("/recurring-incidents", { status: filter === "all" ? undefined : filter }),
  });
  const rescan = useMutation({
    mutationFn: () => api.post<{ clusters?: number; linked?: number }>("/recurring-incidents/rescan"),
    onSuccess: () => { toast.success("Rescan complete"); qc.invalidateQueries({ queryKey: ["recurring"] }); },
  });

  return (
    <div className="flex flex-col gap-5">
      <PageHeader title="Recurring incidents" description="Groups of similar tickets that suggest an underlying problem worth fixing once."
        actions={can(PERM.RECURRING_MANAGE) && <Button onClick={() => rescan.mutate()} loading={rescan.isPending}>{!rescan.isPending && <RefreshCw />} Rescan now</Button>} />
      <div className="flex items-start gap-2.5 rounded-[var(--radius-card)] border border-border bg-surface px-4 py-3 text-[12.5px] text-ink-muted">
        <Info className="mt-0.5 size-4 shrink-0 text-ink-subtle" />
        <p>Detection is rule-based keyword matching, not AI. Titles and descriptions are tokenised, common words removed, and tickets in the same category scored by word overlap (plus a bonus for the same affected service). Three or more matches within the detection window form a pattern. Thresholds are set in <span className="font-medium text-ink">Settings</span>.</p>
      </div>
      <Segmented value={filter} onChange={setFilter} size="sm" options={[
        { value: "all", label: "All" }, { value: "active", label: "Active" }, { value: "investigating", label: "Investigating" }, { value: "resolved", label: "Resolved" }]} />
      {error ? <Card><ErrorState message={errorMessage(error)} onRetry={() => refetch()} /></Card> :
        isLoading ? <div className="grid gap-3 md:grid-cols-2">{[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-36" />)}</div> :
        !data?.length ? <Card><EmptyState icon={<Repeat2 />} title="No recurring patterns found" description="When three or more similar tickets appear within the detection window, they'll be grouped here." /></Card> : (
          <div className="grid gap-3 md:grid-cols-2">
            {data.map((r) => (
              <button key={r.id} type="button" onClick={() => setParams({ id: String(r.id) })}
                className="flex flex-col rounded-[var(--radius-card)] border border-border bg-surface p-4 text-left shadow-[var(--shadow-sm)] hover:border-border-strong">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-[14px] font-semibold leading-snug">{r.title}</p>
                    <p className="mt-0.5 text-[12px] text-ink-muted">{[r.category_name, r.affected_service].filter(Boolean).join(" / ") || "Mixed services"}</p>
                  </div>
                  <Badge className={STATUS_TONE[r.status]}>{STATUS_LABEL[r.status]}</Badge>
                </div>
                <div className="mt-4 flex items-end gap-6">
                  <div><p className="text-[26px] font-semibold leading-none tabular">{r.occurrence_count}</p><p className="mt-1 text-[11.5px] text-ink-muted">linked tickets</p></div>
                  <div><p className={cn("text-[18px] font-semibold leading-none tabular", r.open_ticket_count > 0 && "text-critical-ink")}>{r.open_ticket_count}</p><p className="mt-1 text-[11.5px] text-ink-muted">still open</p></div>
                  <div className="ml-auto text-right text-[11.5px] text-ink-subtle">First seen {fmtDate(r.first_detected_at)}<br />Latest {fmtRelative(r.last_detected_at)}</div>
                </div>
                {r.keywords?.length ? (
                  <div className="mt-3 flex flex-wrap gap-1">{r.keywords.slice(0, 6).map((k) => <span key={k} className="rounded bg-surface-2 px-1.5 py-0.5 text-[11px] text-ink-muted">{k}</span>)}</div>
                ) : null}
              </button>
            ))}
          </div>
        )}
      {openId && <RecurringSheet id={openId} onClose={() => setParams({})} canManage={can(PERM.RECURRING_MANAGE)} />}
    </div>
  );
}

function RecurringSheet({ id, onClose, canManage }: { id: number; onClose: () => void; canManage: boolean }) {
  const qc = useQueryClient();
  const { data, isLoading } = useQuery({
    queryKey: ["recurring", "detail", id],
    queryFn: () => api.get<RecurringIncident & { tickets: TicketListItem[] }>(`/recurring-incidents/${id}`),
  });
  const [notes, setNotes] = useState("");
  useEffect(() => { setNotes(data?.notes ?? ""); }, [data?.notes]);
  const update = useMutation({
    mutationFn: (body: Partial<Pick<RecurringIncident, "status" | "notes">>) => api.put(`/recurring-incidents/${id}`, body),
    onSuccess: () => { toast.success("Pattern updated"); qc.invalidateQueries({ queryKey: ["recurring"] }); },
  });
  return (
    <Sheet open onOpenChange={(o) => !o && onClose()} title={data?.title ?? "Recurring pattern"} description={data ? `${data.occurrence_count} linked tickets` : undefined}>
      {isLoading || !data ? <Skeleton className="h-64" /> : (
        <div className="flex flex-col gap-5">
          {canManage && (
            <div className="flex flex-col gap-4">
              <Field label="Problem status">
                <Segmented value={data.status} onChange={(v) => update.mutate({ status: v })} options={[
                  { value: "active", label: "Active" }, { value: "investigating", label: "Investigating" }, { value: "resolved", label: "Resolved" }]} />
              </Field>
              <Field label="Root cause notes" htmlFor="notes" hint="Shared with everyone who can view recurring incidents.">
                <Textarea id="notes" value={notes} onChange={(e) => setNotes(e.target.value)} rows={4} />
              </Field>
              <div><Button size="sm" variant="primary" loading={update.isPending} disabled={notes === (data.notes ?? "")} onClick={() => update.mutate({ notes })}>Save notes</Button></div>
            </div>
          )}
          {!canManage && data.notes && <Card className="p-3 text-[13px]">{data.notes}</Card>}
          <Card><CardHeader title="Linked tickets" /><TicketMiniList tickets={data.tickets} /></Card>
        </div>
      )}
    </Sheet>
  );
}
