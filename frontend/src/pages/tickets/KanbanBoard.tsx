import { DndContext, DragOverlay, PointerSensor, KeyboardSensor, useDraggable, useDroppable, useSensor, useSensors, type DragEndEvent, type DragStartEvent } from "@dnd-kit/core";
import { useMutation } from "@tanstack/react-query";
import { MessageSquare } from "lucide-react";
import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { toast } from "sonner";

import { CategoryTag, PriorityBadge, RecurringMark, SlaFuse } from "@/components/domain";
import { TicketActionDialog, useInvalidateTicket, type DialogKind } from "@/components/tickets/ActionDialog";
import { Avatar, Skeleton } from "@/components/ui/misc";
import { api, errorMessage } from "@/lib/api";
import { KANBAN_COLUMNS, STATUS_META } from "@/lib/constants";
import type { TicketListItem, TicketStatus } from "@/lib/types";
import { cn, fmtRelative } from "@/lib/utils";

/** Target statuses that need extra input go through the same dialogs as the ticket workspace. */
const NEEDS_DIALOG: Partial<Record<TicketStatus, DialogKind>> = {
  assigned: "assign", pending_requester: "pend", pending_external: "pend", escalated: "escalate", resolved: "resolve",
};

function targetFor(ticket: TicketListItem, column: (typeof KANBAN_COLUMNS)[number]): TicketStatus | null {
  if (column.statuses.includes(ticket.status)) return null;
  const candidates = column.key === "pending" ? (["pending_requester", "pending_external"] as TicketStatus[]) : [column.drop];
  return candidates.find((s) => ticket.allowed_transitions.includes(s)) ?? null;
}

function Card({ t, overlay }: { t: TicketListItem; overlay?: boolean }) {
  return (
    <div className={cn("rounded-lg border border-border bg-surface p-3 text-left shadow-[var(--shadow-sm)]", overlay && "rotate-[1.5deg] shadow-pop")}>
      <div className="flex items-center justify-between gap-2">
        <span className="text-[11.5px] font-medium text-ink-subtle tabular">{t.ticket_number}</span>
        <PriorityBadge priority={t.priority} compact />
      </div>
      <p className="mt-1.5 line-clamp-2 text-[13px] font-medium leading-snug text-ink">{t.title}</p>
      <div className="mt-2 flex flex-wrap items-center gap-1.5">
        <CategoryTag category={t.category} />
        {t.recurring && <RecurringMark count={t.recurring.occurrence_count} />}
      </div>
      {t.sla.status && t.sla.status !== "met" && <SlaFuse sla={t.sla} className="mt-2.5" width="w-full" />}
      <div className="mt-2.5 flex items-center justify-between text-[11.5px] text-ink-subtle">
        <span className="flex items-center gap-2">
          {t.comment_count > 0 && <span className="inline-flex items-center gap-0.5"><MessageSquare className="size-3" />{t.comment_count}</span>}
          <span>{fmtRelative(t.updated_at)}</span>
        </span>
        {t.assigned_engineer ? <Avatar name={t.assigned_engineer.full_name} id={t.assigned_engineer.id} size={20} /> : <span className="italic">Unassigned</span>}
      </div>
    </div>
  );
}

function DraggableCard({ t }: { t: TicketListItem }) {
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({ id: t.id, data: t });
  return (
    <div ref={setNodeRef} {...listeners} {...attributes} className={cn("touch-none outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-lg", isDragging && "opacity-40")}
      aria-roledescription="Draggable ticket" aria-label={`${t.ticket_number}: ${t.title}. ${STATUS_META[t.status].label}.`}>
      <Link to={`/tickets/${t.id}`} draggable={false} onClick={(e) => isDragging && e.preventDefault()} className="block"><Card t={t} /></Link>
    </div>
  );
}

function Column({ col, tickets, dragging }: { col: (typeof KANBAN_COLUMNS)[number]; tickets: TicketListItem[]; dragging: TicketListItem | null }) {
  const { setNodeRef, isOver } = useDroppable({ id: col.key });
  const valid = dragging ? !!targetFor(dragging, col) : false;
  const home = dragging ? col.statuses.includes(dragging.status) : false;
  return (
    <section ref={setNodeRef} aria-label={`${col.label} column`}
      className={cn("flex w-[272px] shrink-0 flex-col rounded-xl border border-transparent bg-surface-2/70 transition-colors",
        dragging && valid && "border-dashed border-primary/50 bg-primary-soft/40",
        dragging && valid && isOver && "border-solid border-primary bg-primary-soft",
        dragging && !valid && !home && "opacity-45")}>
      <header className="flex items-center gap-2 px-3 pb-2 pt-3">
        <span className={cn("size-2 rounded-full", STATUS_META[col.statuses[0]].dot)} />
        <h3 className="text-[12.5px] font-semibold">{col.label}</h3>
        <span className="text-[12px] text-ink-subtle tabular">{tickets.length}</span>
      </header>
      <div className="flex min-h-24 flex-1 flex-col gap-2 overflow-y-auto scrollbar-thin px-2 pb-2">
        {tickets.map((t) => <DraggableCard key={t.id} t={t} />)}
        {!tickets.length && <p className="px-2 py-6 text-center text-[12px] text-ink-subtle">{dragging && valid ? "Drop here" : "No tickets"}</p>}
      </div>
    </section>
  );
}

export function KanbanBoard({ tickets, loading }: { tickets: TicketListItem[]; loading: boolean }) {
  const [dragging, setDragging] = useState<TicketListItem | null>(null);
  const [dialog, setDialog] = useState<{ kind: DialogKind; ticket: TicketListItem; pend?: "pending_requester" | "pending_external" } | null>(null);
  const invalidate = useInvalidateTicket();
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }), useSensor(KeyboardSensor));

  const move = useMutation({
    meta: { silent: true },
    mutationFn: ({ t, status }: { t: TicketListItem; status: TicketStatus }) => api.post(`/tickets/${t.id}/status`, { status }),
    onSuccess: (_d, { t, status }) => { toast.success(`${t.ticket_number} moved to ${STATUS_META[status].label}`); invalidate(t.id); },
    onError: (e) => toast.error(errorMessage(e)),
  });

  const grouped = useMemo(() => KANBAN_COLUMNS.map((c) => ({ col: c, items: tickets.filter((t) => c.statuses.includes(t.status)) })), [tickets]);

  const onStart = (e: DragStartEvent) => setDragging(e.active.data.current as TicketListItem);
  const onEnd = (e: DragEndEvent) => {
    const t = dragging;
    setDragging(null);
    if (!t || !e.over) return;
    const col = KANBAN_COLUMNS.find((c) => c.key === e.over!.id);
    if (!col || col.statuses.includes(t.status)) return;
    const status = targetFor(t, col);
    if (!status) {
      toast.error(`${STATUS_META[t.status].label} tickets can't move to ${col.label}`, { description: "The lifecycle rules don't allow that transition for your role." });
      return;
    }
    const kind = NEEDS_DIALOG[status];
    if (kind) setDialog({ kind, ticket: t, pend: status === "pending_external" ? "pending_external" : "pending_requester" });
    else move.mutate({ t, status });
  };

  if (loading) {
    return <div className="flex gap-3 overflow-hidden">{KANBAN_COLUMNS.slice(0, 5).map((c) => <Skeleton key={c.key} className="h-[480px] w-[272px] shrink-0 rounded-xl" />)}</div>;
  }

  return (
    <>
      <DndContext sensors={sensors} onDragStart={onStart} onDragEnd={onEnd} onDragCancel={() => setDragging(null)}
        accessibility={{ screenReaderInstructions: { draggable: "Press space to pick up a ticket, arrow keys to move, space again to drop on a status column." } }}>
        <div className="-mx-4 flex gap-3 overflow-x-auto scrollbar-thin px-4 pb-3 lg:-mx-8 lg:px-8" style={{ height: "calc(100vh - 250px)", minHeight: 460 }}>
          {grouped.map(({ col, items }) => <Column key={col.key} col={col} tickets={items} dragging={dragging} />)}
        </div>
        <DragOverlay dropAnimation={null}>{dragging ? <div className="w-[256px]"><Card t={dragging} overlay /></div> : null}</DragOverlay>
      </DndContext>
      {dialog && (
        <TicketActionDialog kind={dialog.kind} ticket={dialog.ticket} pendStatus={dialog.pend} onOpenChange={(o) => !o && setDialog(null)} />
      )}
    </>
  );
}
