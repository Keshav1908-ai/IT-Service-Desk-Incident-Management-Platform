import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Star } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";

import { PrioritySignal } from "@/components/domain";
import { Button } from "@/components/ui/button";
import { Field, Input, Textarea } from "@/components/ui/form";
import { Segmented, Select } from "@/components/ui/misc";
import { Dialog, DialogContent, DialogFooter } from "@/components/ui/overlay";
import { api, ApiError } from "@/lib/api";
import { PRIORITY_META, ROLE_LABELS } from "@/lib/constants";
import type { Priority, TicketDetail, TicketListItem, UserBrief } from "@/lib/types";
import { cn } from "@/lib/utils";

export type DialogKind = "assign" | "pend" | "escalate" | "resolve" | "reopen" | "reject_assignment" | "override_priority" | "rate";

const COPY: Record<DialogKind, { title: string; description: string; submit: string; done: string }> = {
  assign: { title: "Assign ticket", description: "Choose the engineer who will own this ticket. They'll be notified straight away.", submit: "Assign", done: "Ticket assigned" },
  pend: { title: "Put ticket on hold", description: "The resolution SLA clock pauses while the ticket waits.", submit: "Put on hold", done: "Ticket put on hold" },
  escalate: { title: "Escalate ticket", description: "The team lead and IT managers are notified. Explain what's blocking resolution.", submit: "Escalate", done: "Ticket escalated" },
  resolve: { title: "Resolve ticket", description: "The requester is asked to confirm the fix. Notes are visible to them.", submit: "Resolve", done: "Ticket resolved" },
  reopen: { title: "Reopen ticket", description: "A new SLA cycle starts and the assigned engineer is notified.", submit: "Reopen", done: "Ticket reopened" },
  reject_assignment: { title: "Decline assignment", description: "The ticket returns to the team queue and your manager is told why.", submit: "Decline", done: "Assignment declined" },
  override_priority: { title: "Override priority", description: "Overrides are recorded in the audit log with your reason. The SLA deadline is recalculated.", submit: "Change priority", done: "Priority changed" },
  rate: { title: "Rate this support", description: "Your rating helps the service desk improve.", submit: "Submit rating", done: "Thanks for the feedback" },
};

export const RESOLUTION_CODES = ["fixed", "workaround", "configuration", "user_education", "hardware_replaced", "vendor_fix", "duplicate", "no_fault_found"];
const codeLabel = (c: string) => c.replace(/_/g, " ").replace(/^./, (m) => m.toUpperCase());

export function useStaff(enabled = true) {
  return useQuery({ queryKey: ["staff"], queryFn: () => api.get<UserBrief[]>("/users/staff"), staleTime: 5 * 60_000, enabled });
}

export function useInvalidateTicket() {
  const qc = useQueryClient();
  return (id: number) => {
    qc.invalidateQueries({ queryKey: ["ticket", id] });
    qc.invalidateQueries({ queryKey: ["tickets"] });
    qc.invalidateQueries({ queryKey: ["dashboard"] });
    qc.invalidateQueries({ queryKey: ["sla"] });
    qc.invalidateQueries({ queryKey: ["notifications"] });
  };
}

interface Props {
  kind: DialogKind | null;
  ticket: Pick<TicketListItem, "id" | "ticket_number" | "priority" | "calculated_priority" | "assigned_engineer">;
  onOpenChange: (open: boolean) => void;
  /** For pend: preselect pending_external etc. */
  pendStatus?: "pending_requester" | "pending_external";
  onDone?: (t: TicketDetail) => void;
}

export function TicketActionDialog({ kind, ticket, onOpenChange, pendStatus, onDone }: Props) {
  const invalidate = useInvalidateTicket();
  const [reason, setReason] = useState("");
  const [engineer, setEngineer] = useState("");
  const [pending, setPending] = useState<"pending_requester" | "pending_external">("pending_requester");
  const [code, setCode] = useState("fixed");
  const [priority, setPriority] = useState<Priority>(ticket.priority);
  const [rating, setRating] = useState(0);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const staff = useStaff(kind === "assign");

  useEffect(() => {
    if (!kind) return;
    setReason(""); setErrors({}); setRating(0); setCode("fixed");
    setEngineer(ticket.assigned_engineer ? String(ticket.assigned_engineer.id) : "");
    setPriority(ticket.priority);
    setPending(pendStatus ?? "pending_requester");
  }, [kind, ticket, pendStatus]);

  const mutation = useMutation({
    meta: { silent: true },
    mutationFn: async (): Promise<TicketDetail> => {
      const base = `/tickets/${ticket.id}`;
      switch (kind) {
        case "assign": return api.post(`${base}/assign`, { engineer_id: Number(engineer), reason: reason || null });
        case "pend": return api.post(`${base}/status`, { status: pending, reason });
        case "escalate": return api.post(`${base}/escalate`, { reason });
        case "resolve": return api.post(`${base}/resolve`, { resolution_notes: reason, resolution_code: code });
        case "reopen": return api.post(`${base}/reopen`, { reason });
        case "reject_assignment": return api.post(`${base}/reject`, { reason });
        case "override_priority": return api.post(`${base}/priority`, { priority, reason });
        case "rate": return api.post(`${base}/rating`, { rating, comment: reason || null });
        default: throw new Error("Unknown action");
      }
    },
    onSuccess: (t) => {
      toast.success(COPY[kind!].done, { description: ticket.ticket_number });
      invalidate(ticket.id);
      onDone?.(t);
      onOpenChange(false);
    },
    onError: (e) => {
      if (e instanceof ApiError && Object.keys(e.fieldErrors).length) setErrors(e.fieldErrors);
      else setErrors({ _: e instanceof Error ? e.message : "Something went wrong" });
    },
  });

  if (!kind) return null;
  const copy = COPY[kind];

  const validate = (): boolean => {
    const e: Record<string, string> = {};
    if (kind === "assign" && !engineer) e.engineer_id = "Choose an engineer";
    if (["pend", "escalate", "reopen", "reject_assignment"].includes(kind) && reason.trim().length < 3) e.reason = "Add a short reason (at least 3 characters)";
    if (kind === "override_priority") {
      if (priority === ticket.priority) e.priority = "Pick a different priority";
      if (reason.trim().length < 5) e.reason = "Explain the override (at least 5 characters)";
    }
    if (kind === "resolve" && reason.trim().length < 10) e.resolution_notes = "Describe the fix (at least 10 characters)";
    if (kind === "rate" && !rating) e.rating = "Choose a rating";
    setErrors(e);
    return !Object.keys(e).length;
  };

  const reasonError = errors.reason ?? errors.resolution_notes ?? errors.comment;
  const reasonLabel = kind === "resolve" ? "Resolution notes" : kind === "rate" ? "Comment (optional)" : kind === "assign" ? "Note (optional)" : "Reason";

  return (
    <Dialog open={!!kind} onOpenChange={onOpenChange}>
      <DialogContent title={`${copy.title} ${ticket.ticket_number}`} description={copy.description}>
        <form className="flex flex-col gap-4" onSubmit={(e) => { e.preventDefault(); if (validate()) mutation.mutate(); }} noValidate>
          {kind === "assign" && (
            <Field label="Engineer" htmlFor="engineer" required error={errors.engineer_id}>
              <Select id="engineer" value={engineer} onValueChange={setEngineer} placeholder={staff.isLoading ? "Loading staff…" : "Choose an engineer"}
                aria-invalid={!!errors.engineer_id}
                options={(staff.data ?? []).map((u) => ({ value: String(u.id), label: <span>{u.full_name} <span className="text-ink-subtle">· {ROLE_LABELS[u.role_name ?? ""] ?? u.role_name}</span></span> }))} />
            </Field>
          )}
          {kind === "pend" && (
            <Field label="Waiting on">
              <Segmented value={pending} onChange={setPending} options={[
                { value: "pending_requester", label: "Requester" }, { value: "pending_external", label: "External vendor" },
              ]} />
            </Field>
          )}
          {kind === "override_priority" && (
            <Field label="New priority" required error={errors.priority} hint={`Calculated from impact and urgency: ${ticket.calculated_priority} ${PRIORITY_META[ticket.calculated_priority].label}`}>
              <div className="grid grid-cols-4 gap-1.5" role="radiogroup" aria-label="Priority">
                {(["P1", "P2", "P3", "P4"] as Priority[]).map((p) => (
                  <button key={p} type="button" role="radio" aria-checked={priority === p} onClick={() => setPriority(p)}
                    className={cn("flex flex-col items-center gap-1 rounded-md border px-2 py-2 text-[12px] transition-colors",
                      priority === p ? "border-primary bg-primary-soft text-ink" : "border-border hover:bg-surface-2 text-ink-muted")}>
                    <PrioritySignal priority={p} />
                    <span className="font-medium">{p}</span>
                    <span className="text-[11px]">{PRIORITY_META[p].label}</span>
                  </button>
                ))}
              </div>
            </Field>
          )}
          {kind === "resolve" && (
            <Field label="Resolution code">
              <Select value={code} onValueChange={setCode} options={RESOLUTION_CODES.map((c) => ({ value: c, label: codeLabel(c) }))} />
            </Field>
          )}
          {kind === "rate" && (
            <Field label="Rating" required error={errors.rating}>
              <div className="flex gap-1" role="radiogroup" aria-label="Rating">
                {[1, 2, 3, 4, 5].map((n) => (
                  <button key={n} type="button" role="radio" aria-checked={rating === n} aria-label={`${n} star${n > 1 ? "s" : ""}`} onClick={() => setRating(n)}
                    className="rounded p-0.5 text-warning hover:scale-110 transition-transform">
                    <Star className={cn("size-6", n <= rating ? "fill-current" : "fill-transparent text-border-strong")} />
                  </button>
                ))}
              </div>
            </Field>
          )}
          <Field label={reasonLabel} htmlFor="reason" error={reasonError}
            required={!["assign", "rate"].includes(kind)}>
            {kind === "resolve" || kind === "escalate" ? (
              <Textarea id="reason" value={reason} onChange={(e) => setReason(e.target.value)} aria-invalid={!!reasonError} autoFocus
                placeholder={kind === "resolve" ? "What was wrong and what fixed it?" : "What's blocking resolution?"} />
            ) : (
              <Input id="reason" value={reason} onChange={(e) => setReason(e.target.value)} aria-invalid={!!reasonError} autoFocus={kind !== "assign"} />
            )}
          </Field>
          {errors._ && <p role="alert" className="rounded-md bg-critical-soft px-3 py-2 text-[12.5px] text-critical-ink">{errors._}</p>}
          <DialogFooter>
            <Button type="button" onClick={() => onOpenChange(false)}>Cancel</Button>
            <Button type="submit" variant={kind === "escalate" || kind === "reject_assignment" ? "danger" : "primary"} loading={mutation.isPending}>{copy.submit}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
