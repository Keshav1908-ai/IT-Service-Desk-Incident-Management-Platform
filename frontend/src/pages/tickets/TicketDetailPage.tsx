import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle, ArrowLeft, Check, CheckCircle2, ChevronDown, Download, Eye, EyeOff, FileText, Hand, Lock, MoreHorizontal, Paperclip, Pause,
  Pencil, Play, Repeat2, RotateCcw, Send, ShieldAlert, Star, ThumbsDown, Trash2, UserPlus, Zap,
} from "lucide-react";
import { useRef, useState, type ReactNode } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { toast } from "sonner";

import { CategoryTag, PriorityBadge, SlaFuse, SlaStatusLabel, StatusBadge } from "@/components/domain";
import { TicketActionDialog, useInvalidateTicket, type DialogKind } from "@/components/tickets/ActionDialog";
import { describeActivity, TicketMiniList } from "@/components/tickets/TicketBits";
import { Button } from "@/components/ui/button";
import { Field, Input, Textarea } from "@/components/ui/form";
import { Avatar, Badge, Card, CardHeader, EmptyState, ErrorState, Select, Skeleton, Switch, Tabs, TabsContent, TabsList, TabsTrigger, UserChip } from "@/components/ui/misc";
import { Dialog, DialogContent, DialogFooter, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger, Tooltip, useConfirm } from "@/components/ui/overlay";
import { api, ApiError, downloadFile, errorMessage } from "@/lib/api";
import { PERM, useAuth } from "@/lib/auth";
import { PRIORITY_META, STATUS_META } from "@/lib/constants";
import { validateAttachment } from "@/lib/schemas";
import type { Activity, Attachment, Comment, EscalationEvent, Level, Lookups, TicketAction, TicketDetail, TicketListItem } from "@/lib/types";
import { cn, fmtBytes, fmtDateTime, fmtDuration, fmtRelative } from "@/lib/utils";

const LEVEL_LABEL: Record<Level, string> = { high: "High", medium: "Medium", low: "Low" };
const CONTACT_LABEL: Record<string, string> = { email: "Email", phone: "Phone", chat: "Chat", in_person: "In person" };

export default function TicketDetailPage() {
  const id = Number(useParams().id);
  const { data: t, isLoading, error, refetch } = useQuery({
    queryKey: ["ticket", id],
    queryFn: () => api.get<TicketDetail>(`/tickets/${id}`),
    enabled: Number.isFinite(id),
    refetchInterval: 60_000,
  });

  if (isLoading) return <DetailSkeleton />;
  if (error || !t) {
    const notFound = error instanceof ApiError && (error.status === 404 || error.status === 403);
    return (
      <Card><ErrorState message={notFound ? "This ticket doesn't exist or you don't have access to it." : errorMessage(error)}
        onRetry={notFound ? undefined : () => refetch()} /></Card>
    );
  }
  return <Workspace t={t} />;
}

function DetailSkeleton() {
  return (
    <div className="flex flex-col gap-4" aria-busy="true">
      <Skeleton className="h-5 w-32" /><Skeleton className="h-8 w-2/3" />
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_320px]"><Skeleton className="h-[480px]" /><Skeleton className="h-[480px]" /></div>
    </div>
  );
}

// ---------------------------------------------------------------------------- action bar
const PRIMARY_ORDER: TicketAction[] = ["acknowledge", "self_assign", "start", "resolve", "close", "reopen", "rate"];
const ACTION_META: Record<string, { label: string; icon: ReactNode; danger?: boolean }> = {
  acknowledge: { label: "Acknowledge", icon: <Check /> },
  self_assign: { label: "Assign to me", icon: <Hand /> },
  assign: { label: "Assign…", icon: <UserPlus /> },
  start: { label: "Start work", icon: <Play /> },
  pend: { label: "Put on hold…", icon: <Pause /> },
  escalate: { label: "Escalate…", icon: <ShieldAlert />, danger: true },
  resolve: { label: "Resolve…", icon: <CheckCircle2 /> },
  close: { label: "Confirm & close", icon: <CheckCircle2 /> },
  reopen: { label: "Reopen…", icon: <RotateCcw /> },
  rate: { label: "Rate support", icon: <Star /> },
  override_priority: { label: "Override priority…", icon: <Zap /> },
  reject_assignment: { label: "Decline assignment…", icon: <ThumbsDown />, danger: true },
  edit: { label: "Edit details", icon: <Pencil /> },
  delete: { label: "Delete ticket", icon: <Trash2 />, danger: true },
};

function Workspace({ t }: { t: TicketDetail }) {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const invalidate = useInvalidateTicket();
  const { confirm, element: confirmEl } = useConfirm();
  const [dialog, setDialog] = useState<DialogKind | null>(null);
  const [editing, setEditing] = useState(false);
  const actions = t.available_actions;

  const simple = useMutation({
    mutationFn: ({ path, body }: { path: string; body?: unknown; done: string }) => api.post<TicketDetail>(`/tickets/${t.id}/${path}`, body),
    onSuccess: (_d, v) => { toast.success(v.done); invalidate(t.id); },
  });
  const remove = useMutation({
    mutationFn: () => api.del(`/tickets/${t.id}`),
    onSuccess: () => { toast.success(`${t.ticket_number} deleted`); qc.invalidateQueries({ queryKey: ["tickets"] }); navigate("/tickets", { replace: true }); },
  });

  const run = async (a: TicketAction) => {
    switch (a) {
      case "acknowledge": return simple.mutate({ path: "acknowledge", done: "Ticket acknowledged" });
      case "self_assign": return simple.mutate({ path: "assign", body: {}, done: "Assigned to you" });
      case "start": return simple.mutate({ path: "start", body: {}, done: "Work started" });
      case "close":
        if (await confirm({ title: "Close this ticket?", description: "Closing confirms the fix. It can still be reopened within the reopen window.", confirmLabel: "Close ticket" }))
          simple.mutate({ path: "close", done: "Ticket closed" });
        return;
      case "edit": return setEditing(true);
      case "delete":
        if (await confirm({ title: `Delete ${t.ticket_number}?`, description: "The ticket, its conversation and attachments are removed permanently. The deletion itself is kept in the audit log.", confirmLabel: "Delete ticket", destructive: true }))
          remove.mutate();
        return;
      default: setDialog(a as DialogKind);
    }
  };

  const primary = PRIMARY_ORDER.filter((a) => actions.includes(a)).slice(0, 2);
  const secondary = (["assign", "pend", "escalate", "override_priority", "reject_assignment", "edit"] as TicketAction[])
    .filter((a) => actions.includes(a)).concat(PRIMARY_ORDER.filter((a) => actions.includes(a) && !primary.includes(a)));
  const busy = simple.isPending;

  return (
    <div className="flex flex-col gap-4">
      <div>
        <button type="button" onClick={() => (history.length > 1 ? navigate(-1) : navigate("/tickets/mine"))} className="inline-flex items-center gap-1 text-[12.5px] text-ink-muted hover:text-ink">
          <ArrowLeft className="size-3.5" /> Back
        </button>
        <div className="mt-2 flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2 text-[12.5px] text-ink-muted">
              <span className="font-semibold tabular text-ink">{t.ticket_number}</span>
              <StatusBadge status={t.status} />
              <PriorityBadge priority={t.priority} overridden={t.priority_overridden} />
              {t.escalation_level > 0 && <Badge className="bg-critical-soft text-critical-ink"><ShieldAlert className="size-3" /> Escalation level {t.escalation_level}</Badge>}
              {t.reopen_count > 0 && <Badge className="bg-surface-2 text-ink-muted"><RotateCcw className="size-3" /> Reopened {t.reopen_count}×</Badge>}
            </div>
            <h1 className="mt-1.5 text-[21px] font-semibold leading-snug tracking-[-0.01em]">{t.title}</h1>
            <p className="mt-1 text-[12.5px] text-ink-muted">
              Raised by <span className="text-ink">{t.requester.full_name}</span> {fmtRelative(t.created_at)} · updated {fmtRelative(t.updated_at)}
            </p>
          </div>
          <div className="flex shrink-0 flex-wrap items-center gap-2">
            {primary.map((a, i) => (
              <Button key={a} variant={i === 0 ? "primary" : "secondary"} onClick={() => run(a)} loading={busy && i === 0} disabled={busy}>
                {ACTION_META[a].icon}{ACTION_META[a].label}
              </Button>
            ))}
            {(secondary.length > 0 || actions.includes("delete")) && (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button aria-label="More actions">{primary.length ? <MoreHorizontal /> : <>Actions <ChevronDown /></>}</Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent className="w-56">
                  {secondary.map((a) => (
                    <DropdownMenuItem key={a} destructive={ACTION_META[a].danger} onSelect={() => run(a)}>{ACTION_META[a].icon}{ACTION_META[a].label}</DropdownMenuItem>
                  ))}
                  {actions.includes("delete") && <><DropdownMenuSeparator /><DropdownMenuItem destructive onSelect={() => run("delete")}><Trash2 /> Delete ticket</DropdownMenuItem></>}
                </DropdownMenuContent>
              </DropdownMenu>
            )}
          </div>
        </div>
      </div>

      {t.status === "pending_requester" && t.pending_reason && (
        <Callout tone="warning" icon={<Pause />} title="Waiting for the requester">{t.pending_reason}</Callout>
      )}
      {t.status === "pending_external" && t.pending_reason && (
        <Callout tone="warning" icon={<Pause />} title="Waiting on an external party">{t.pending_reason}</Callout>
      )}
      {t.recurring && (
        <Callout tone="info" icon={<Repeat2 />} title={`Part of a recurring pattern: ${t.recurring.title}`}>
          {t.recurring.occurrence_count} similar tickets were detected by keyword matching. See the <a href="#related" className="font-medium text-primary hover:underline">related tickets</a> below.
        </Callout>
      )}

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_330px]">
        <div className="flex min-w-0 flex-col gap-4">
          <Card>
            <CardHeader title="Description" />
            <div className="whitespace-pre-wrap break-words px-4 pb-4 text-[13.5px] leading-relaxed text-ink">{t.description}</div>
          </Card>
          {(t.resolution_notes || t.satisfaction_rating) && (
            <Card className="border-good/30">
              <CardHeader title="Resolution" description={t.resolved_at ? `Resolved ${fmtDateTime(t.resolved_at)}${t.resolution_code ? ` with code “${t.resolution_code.replace(/_/g, " ")}”` : ""}` : undefined} />
              {t.resolution_notes && <p className="whitespace-pre-wrap px-4 pb-3 text-[13.5px] leading-relaxed">{t.resolution_notes}</p>}
              {t.satisfaction_rating && (
                <div className="flex items-center gap-2 border-t border-border px-4 py-3 text-[13px]">
                  <span className="flex text-warning">{[1, 2, 3, 4, 5].map((n) => <Star key={n} className={cn("size-4", n <= t.satisfaction_rating! ? "fill-current" : "text-border-strong")} />)}</span>
                  <span className="text-ink-muted">{t.satisfaction_comment || "Rated by the requester"}</span>
                </div>
              )}
            </Card>
          )}
          <WorkTabs t={t} />
          {t.recurring && (
            <Card id="related">
              <CardHeader title="Related tickets" description="Other tickets in the same recurring pattern" />
              <Related id={t.id} />
            </Card>
          )}
        </div>
        <aside className="flex flex-col gap-4">
          <SlaPanel t={t} />
          <DetailsPanel t={t} />
        </aside>
      </div>

      <TicketActionDialog kind={dialog} ticket={t} onOpenChange={(o) => !o && setDialog(null)} />
      {editing && <EditDialog t={t} onClose={() => setEditing(false)} />}
      {confirmEl}
    </div>
  );
}

function Callout({ tone, icon, title, children }: { tone: "warning" | "info"; icon: ReactNode; title: string; children: ReactNode }) {
  return (
    <div className={cn("flex items-start gap-3 rounded-[var(--radius-card)] border px-4 py-3 text-[13px]",
      tone === "warning" ? "border-warning/35 bg-warning-soft" : "border-primary/25 bg-primary-soft/60")}>
      <span className={cn("mt-0.5 [&_svg]:size-4", tone === "warning" ? "text-warning-ink" : "text-primary")}>{icon}</span>
      <div><p className="font-medium">{title}</p><p className="mt-0.5 text-ink-muted">{children}</p></div>
    </div>
  );
}

// ---------------------------------------------------------------------------- SLA + details
function SlaPanel({ t }: { t: TicketDetail }) {
  const s = t.sla;
  const done = t.status === "resolved" || t.status === "closed";
  return (
    <Card>
      <CardHeader title="Service level" description={s.policy_name ?? "No SLA policy applies"} />
      <div className="flex flex-col gap-4 px-4 pb-4">
        <div>
          <div className="mb-1.5 flex items-baseline justify-between text-[12.5px]">
            <span className="font-medium">Resolution</span>
            {s.status && <SlaStatusLabel status={s.status} />}
          </div>
          {s.status ? <SlaFuse sla={s} width="w-full" showLabel={false} className="mt-1 flex w-full" /> : <p className="text-[12.5px] text-ink-subtle">Not tracked</p>}
          <dl className="mt-2 grid grid-cols-2 gap-y-1 text-[12px]">
            <dt className="text-ink-muted">Deadline</dt><dd className="text-right tabular">{fmtDateTime(t.resolution_deadline)}</dd>
            {!done && s.remaining_seconds != null && <>
              <dt className="text-ink-muted">{s.remaining_seconds >= 0 ? "Time left" : "Overdue by"}</dt>
              <dd className={cn("text-right font-medium tabular", s.remaining_seconds < 0 && "text-critical-ink")}>{fmtDuration(s.remaining_seconds)}{s.is_paused && " (paused)"}</dd>
            </>}
            {t.resolved_at && <><dt className="text-ink-muted">Resolved</dt><dd className="text-right tabular">{fmtDateTime(t.resolved_at)}</dd></>}
          </dl>
        </div>
        <div className="border-t border-border pt-3">
          <div className="mb-1 flex items-baseline justify-between text-[12.5px]">
            <span className="font-medium">First response</span>
            {s.response_status && <SlaStatusLabel status={s.response_status} />}
          </div>
          <dl className="grid grid-cols-2 gap-y-1 text-[12px]">
            <dt className="text-ink-muted">Due</dt><dd className="text-right tabular">{fmtDateTime(t.response_deadline)}</dd>
            <dt className="text-ink-muted">Responded</dt><dd className="text-right tabular">{t.first_response_at ? fmtDateTime(t.first_response_at) : "Not yet"}</dd>
          </dl>
        </div>
        {s.is_paused && <p className="rounded-md bg-surface-2 px-2.5 py-1.5 text-[12px] text-ink-muted">The clock is paused while the ticket is on hold. Paused time is added back to the deadline.</p>}
        {t.sla_cycle > 1 && <p className="text-[12px] text-ink-subtle">SLA cycle {t.sla_cycle} (restarted on reopen)</p>}
      </div>
    </Card>
  );
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid grid-cols-[110px_minmax(0,1fr)] items-start gap-2 py-1.5 text-[12.5px]">
      <dt className="text-ink-muted">{label}</dt><dd className="min-w-0 break-words">{children}</dd>
    </div>
  );
}

function DetailsPanel({ t }: { t: TicketDetail }) {
  return (
    <Card>
      <CardHeader title="Details" />
      <dl className="px-4 pb-3">
        <Row label="Requester"><UserChip user={t.requester} /><span className="block text-[11.5px] text-ink-subtle">{t.requester.email}</span></Row>
        <Row label="Assignee"><UserChip user={t.assigned_engineer} /></Row>
        <Row label="Team">{t.assigned_team?.name ?? <span className="text-ink-subtle">None</span>}</Row>
        <Row label="Category"><CategoryTag category={t.category} />{t.subcategory && <span className="ml-1.5 text-ink-muted">/ {t.subcategory.name}</span>}</Row>
        <Row label="Impact">{LEVEL_LABEL[t.impact]}</Row>
        <Row label="Urgency">{LEVEL_LABEL[t.urgency]}</Row>
        <Row label="Priority">
          <span>{t.priority} {PRIORITY_META[t.priority].label}</span>
          {t.priority_overridden && <span className="block text-[11.5px] text-ink-subtle">Overridden; matrix says {t.calculated_priority}</span>}
        </Row>
        <Row label="Department">{t.affected_department?.name ?? "—"}</Row>
        <Row label="Service">{t.affected_service ?? "—"}</Row>
        <Row label="Contact">{CONTACT_LABEL[t.contact_method] ?? t.contact_method}{t.contact_details && <span className="block text-ink-muted">{t.contact_details}</span>}</Row>
      </dl>
      <dl className="border-t border-border px-4 py-3">
        <Row label="Created">{fmtDateTime(t.created_at)}</Row>
        <Row label="Acknowledged">{fmtDateTime(t.acknowledged_at)}</Row>
        {t.closed_at && <Row label="Closed">{fmtDateTime(t.closed_at)}</Row>}
      </dl>
    </Card>
  );
}

// ---------------------------------------------------------------------------- tabs
function WorkTabs({ t }: { t: TicketDetail }) {
  const { can } = useAuth();
  const staff = can(PERM.COMMENTS_INTERNAL);
  const comments = useQuery({ queryKey: ["ticket", t.id, "comments"], queryFn: () => api.get<Comment[]>(`/tickets/${t.id}/comments`) });
  const activity = useQuery({ queryKey: ["ticket", t.id, "activity"], queryFn: () => api.get<Activity[]>(`/tickets/${t.id}/activity`) });
  const attachments = useQuery({ queryKey: ["ticket", t.id, "attachments"], queryFn: () => api.get<Attachment[]>(`/tickets/${t.id}/attachments`) });
  const escalations = useQuery({ queryKey: ["ticket", t.id, "escalations"], queryFn: () => api.get<EscalationEvent[]>(`/tickets/${t.id}/escalations`), enabled: staff });

  const count = (n?: number) => n ? <span className="rounded-full bg-surface-2 px-1.5 text-[11px] tabular text-ink-muted">{n}</span> : null;
  return (
    <Card>
      <Tabs defaultValue="conversation">
        <TabsList className="px-4 pt-2">
          <TabsTrigger value="conversation">Conversation {count(comments.data?.length)}</TabsTrigger>
          <TabsTrigger value="timeline">Timeline {count(activity.data?.length)}</TabsTrigger>
          <TabsTrigger value="files">Attachments {count(attachments.data?.length)}</TabsTrigger>
          {staff && <TabsTrigger value="escalations">Escalations {count(escalations.data?.length)}</TabsTrigger>}
        </TabsList>
        <TabsContent value="conversation" className="outline-none">
          <Conversation t={t} comments={comments.data} loading={comments.isLoading} />
        </TabsContent>
        <TabsContent value="timeline" className="outline-none"><Timeline items={activity.data} loading={activity.isLoading} /></TabsContent>
        <TabsContent value="files" className="outline-none"><Files t={t} items={attachments.data} loading={attachments.isLoading} /></TabsContent>
        {staff && <TabsContent value="escalations" className="outline-none"><Escalations items={escalations.data} loading={escalations.isLoading} /></TabsContent>}
      </Tabs>
    </Card>
  );
}

function Conversation({ t, comments, loading }: { t: TicketDetail; comments?: Comment[]; loading: boolean }) {
  const { user } = useAuth();
  const invalidate = useInvalidateTicket();
  const qc = useQueryClient();
  const canComment = t.available_actions.includes("comment");
  const canInternal = t.available_actions.includes("internal_note");
  const [text, setText] = useState("");
  const [internal, setInternal] = useState(false);
  const [files, setFiles] = useState<File[]>([]);
  const fileRef = useRef<HTMLInputElement>(null);

  const post = useMutation({
    mutationFn: async () => {
      const c = await api.post<Comment>(`/tickets/${t.id}/comments`, { content: text.trim(), is_internal: internal });
      for (const f of files) {
        const fd = new FormData();
        fd.append("file", f); fd.append("is_internal", String(internal)); fd.append("comment_id", String(c.id));
        await api.upload(`/tickets/${t.id}/attachments`, fd);
      }
      return c;
    },
    onSuccess: () => {
      toast.success(internal ? "Internal note added" : "Reply sent");
      setText(""); setFiles([]);
      invalidate(t.id);
      qc.invalidateQueries({ queryKey: ["ticket", t.id, "comments"] });
      qc.invalidateQueries({ queryKey: ["ticket", t.id, "attachments"] });
    },
  });

  const addFiles = (list: FileList | null) => {
    if (!list) return;
    const ok: File[] = [];
    for (const f of Array.from(list)) { const e = validateAttachment(f); if (e) toast.error(e); else ok.push(f); }
    setFiles((prev) => [...prev, ...ok].slice(0, 5));
  };

  return (
    <div>
      {loading ? <div className="flex flex-col gap-3 p-4">{[0, 1].map((i) => <Skeleton key={i} className="h-20" />)}</div> :
        !comments?.length ? <EmptyState title="No replies yet" description={canComment ? "Start the conversation below." : undefined} className="py-8" /> : (
          <ol className="flex flex-col gap-1 px-4 py-3">
            {comments.map((c) => {
              const mine = c.author.id === user?.id;
              return (
                <li key={c.id} className={cn("rounded-lg px-3 py-2.5", c.is_internal ? "border border-dashed border-warning/50 bg-warning-soft/50" : "")}>
                  <div className="flex items-center gap-2 text-[12.5px]">
                    <Avatar name={c.author.full_name} id={c.author.id} size={24} />
                    <span className="font-medium">{c.author.full_name}{mine && <span className="font-normal text-ink-subtle"> (you)</span>}</span>
                    {c.author_is_staff && !c.is_internal && <span className="text-[11.5px] text-ink-subtle">Service desk</span>}
                    {c.is_internal && <Badge className="bg-warning-soft text-warning-ink"><Lock className="size-3" /> Internal note</Badge>}
                    <Tooltip content={fmtDateTime(c.created_at)}><span className="ml-auto text-[11.5px] text-ink-subtle">{fmtRelative(c.created_at)}</span></Tooltip>
                  </div>
                  <p className="mt-1.5 whitespace-pre-wrap break-words pl-8 text-[13.5px] leading-relaxed">{c.content}</p>
                  {c.attachments.length > 0 && <div className="mt-2 flex flex-wrap gap-2 pl-8">{c.attachments.map((a) => <FileChip key={a.id} a={a} />)}</div>}
                </li>
              );
            })}
          </ol>
        )}
      {canComment ? (
        <form className={cn("border-t border-border p-4", internal && "bg-warning-soft/30")} onSubmit={(e) => { e.preventDefault(); if (text.trim()) post.mutate(); }}>
          <label htmlFor="reply" className="sr-only">{internal ? "Internal note" : "Reply"}</label>
          <Textarea id="reply" value={text} onChange={(e) => setText(e.target.value)} maxLength={20000}
            placeholder={internal ? "Visible to support staff only…" : canInternal ? "Reply to the requester…" : "Add a reply for the service desk…"}
            onKeyDown={(e) => { if ((e.ctrlKey || e.metaKey) && e.key === "Enter" && text.trim()) post.mutate(); }} />
          {files.length > 0 && (
            <ul className="mt-2 flex flex-wrap gap-2">
              {files.map((f, i) => (
                <li key={i} className="inline-flex items-center gap-1.5 rounded-md border border-border bg-surface px-2 py-1 text-[12px]">
                  <FileText className="size-3.5 text-ink-subtle" />{f.name}<span className="text-ink-subtle">{fmtBytes(f.size)}</span>
                  <button type="button" onClick={() => setFiles(files.filter((_, j) => j !== i))} aria-label={`Remove ${f.name}`} className="text-ink-subtle hover:text-ink">×</button>
                </li>
              ))}
            </ul>
          )}
          <div className="mt-2 flex flex-wrap items-center gap-3">
            <input ref={fileRef} type="file" multiple className="hidden" onChange={(e) => { addFiles(e.target.files); e.target.value = ""; }} />
            <Button type="button" variant="ghost" size="sm" onClick={() => fileRef.current?.click()}><Paperclip /> Attach</Button>
            {canInternal && (
              <label className="flex items-center gap-2 text-[12.5px] text-ink-muted">
                <Switch checked={internal} onCheckedChange={setInternal} aria-label="Make this an internal note" />
                {internal ? <><EyeOff className="size-3.5" /> Internal note</> : <><Eye className="size-3.5" /> Visible to requester</>}
              </label>
            )}
            <span className="ml-auto hidden text-[11.5px] text-ink-subtle sm:inline">Ctrl + Enter to send</span>
            <Button type="submit" variant="primary" size="sm" loading={post.isPending} disabled={!text.trim()}>
              {!post.isPending && <Send />} {internal ? "Add note" : "Send reply"}
            </Button>
          </div>
        </form>
      ) : (
        <p className="border-t border-border px-4 py-3 text-[12.5px] text-ink-subtle">Closed tickets can't receive new replies. Reopen the ticket if the problem has come back.</p>
      )}
    </div>
  );
}

function Timeline({ items, loading }: { items?: Activity[]; loading: boolean }) {
  if (loading) return <div className="flex flex-col gap-3 p-4">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-8" />)}</div>;
  if (!items?.length) return <EmptyState title="No activity yet" className="py-8" />;
  return (
    <ol className="relative px-4 py-4">
      <span className="absolute bottom-6 left-[27px] top-6 w-px bg-border" aria-hidden />
      {items.map((a) => {
        const reason = a.meta && typeof a.meta.reason === "string" ? a.meta.reason : null;
        const alert = ["escalated", "sla_warning", "automation_alert", "auto_assign_failed"].includes(a.action);
        return (
          <li key={a.id} className="relative flex gap-3 py-2">
            <span className={cn("relative z-10 mt-0.5 flex size-[22px] shrink-0 items-center justify-center rounded-full border-2 border-surface",
              alert ? "bg-critical-soft text-critical-ink" : "bg-surface-2 text-ink-subtle")}>
              {alert ? <AlertTriangle className="size-3" /> : <span className="size-1.5 rounded-full bg-current" />}
            </span>
            <div className="min-w-0 flex-1 text-[12.5px]">
              <p><span className="font-medium">{a.user?.full_name ?? "Relay automation"}</span> <span className="text-ink-muted">{describeActivity(a)}</span>
                {a.is_internal && <Lock className="ml-1 inline size-3 text-ink-subtle" aria-label="Internal" />}</p>
              {a.action === "status_changed" && a.old_value && (
                <p className="mt-0.5 text-[11.5px] text-ink-subtle">from {STATUS_META[a.old_value as keyof typeof STATUS_META]?.label ?? a.old_value}</p>
              )}
              {reason && <p className="mt-1 rounded-md bg-surface-2 px-2 py-1 text-[12px] text-ink-muted">{reason}</p>}
            </div>
            <Tooltip content={fmtDateTime(a.created_at)}><span className="shrink-0 text-[11.5px] text-ink-subtle">{fmtRelative(a.created_at)}</span></Tooltip>
          </li>
        );
      })}
    </ol>
  );
}

function FileChip({ a }: { a: Attachment }) {
  return (
    <button type="button" onClick={() => downloadFile(`/attachments/${a.id}/download`, undefined, a.file_name).catch((e) => toast.error(errorMessage(e)))}
      className="inline-flex max-w-[260px] items-center gap-1.5 rounded-md border border-border bg-surface px-2 py-1 text-[12px] hover:border-border-strong">
      <FileText className="size-3.5 shrink-0 text-ink-subtle" /><span className="truncate">{a.file_name}</span><span className="text-ink-subtle">{fmtBytes(a.file_size)}</span>
    </button>
  );
}

function Files({ t, items, loading }: { t: TicketDetail; items?: Attachment[]; loading: boolean }) {
  const qc = useQueryClient();
  const ref = useRef<HTMLInputElement>(null);
  const upload = useMutation({
    mutationFn: async (files: File[]) => {
      for (const f of files) { const fd = new FormData(); fd.append("file", f); await api.upload(`/tickets/${t.id}/attachments`, fd); }
    },
    onSuccess: () => { toast.success("Attachment uploaded"); qc.invalidateQueries({ queryKey: ["ticket", t.id] }); },
  });
  const pick = (list: FileList | null) => {
    const ok = Array.from(list ?? []).filter((f) => { const e = validateAttachment(f); if (e) toast.error(e); return !e; });
    if (ok.length) upload.mutate(ok);
  };
  return (
    <div className="p-4">
      {t.status !== "closed" && (
        <>
          <input ref={ref} type="file" multiple className="hidden" onChange={(e) => { pick(e.target.files); e.target.value = ""; }} />
          <button type="button" onClick={() => ref.current?.click()} onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); pick(e.dataTransfer.files); }}
            className="mb-4 flex w-full flex-col items-center gap-1 rounded-lg border border-dashed border-border-strong px-4 py-5 text-[12.5px] text-ink-muted hover:bg-surface-2/60">
            <Paperclip className="size-4" />
            {upload.isPending ? "Uploading…" : <span><span className="font-medium text-primary">Choose files</span> or drop them here. Up to 10 MB each.</span>}
          </button>
        </>
      )}
      {loading ? <Skeleton className="h-16" /> : !items?.length ? <p className="py-4 text-center text-[12.5px] text-ink-subtle">No attachments</p> : (
        <ul className="divide-y divide-border rounded-lg border border-border">
          {items.map((a) => (
            <li key={a.id} className="flex items-center gap-3 px-3 py-2 text-[12.5px]">
              <FileText className="size-4 text-ink-subtle" />
              <div className="min-w-0 flex-1">
                <p className="truncate font-medium">{a.file_name} {a.is_internal && <Badge className="ml-1 bg-warning-soft text-warning-ink">Internal</Badge>}</p>
                <p className="text-ink-subtle">{fmtBytes(a.file_size)} · {a.uploader.full_name} · {fmtRelative(a.created_at)}</p>
              </div>
              <Button variant="ghost" size="icon-sm" aria-label={`Download ${a.file_name}`}
                onClick={() => downloadFile(`/attachments/${a.id}/download`, undefined, a.file_name).catch((e) => toast.error(errorMessage(e)))}><Download /></Button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function Escalations({ items, loading }: { items?: EscalationEvent[]; loading: boolean }) {
  if (loading) return <div className="p-4"><Skeleton className="h-16" /></div>;
  if (!items?.length) return <EmptyState icon={<ShieldAlert />} title="Never escalated" description="SLA rules escalate automatically at 75%, 90% and 100% of the resolution time." className="py-8" />;
  return (
    <ul className="divide-y divide-border">
      {items.map((e) => (
        <li key={e.id} className="flex items-start gap-3 px-4 py-3 text-[12.5px]">
          <span className={cn("mt-0.5 rounded px-1.5 text-[11px] font-semibold", e.level >= 2 ? "bg-critical-soft text-critical-ink" : "bg-warning-soft text-warning-ink")}>L{e.level}</span>
          <div className="min-w-0 flex-1">
            <p className="font-medium">{e.kind === "manual" ? `Escalated by ${e.triggered_by?.full_name ?? "staff"}` : "Automatic SLA escalation"}</p>
            <p className="text-ink-muted">{e.reason}</p>
            {e.assignee_at_time && <p className="text-[11.5px] text-ink-subtle">Assignee at the time: {e.assignee_at_time.full_name}</p>}
          </div>
          <span className="text-[11.5px] text-ink-subtle">{fmtDateTime(e.created_at)}</span>
        </li>
      ))}
    </ul>
  );
}

function Related({ id }: { id: number }) {
  const { data, isLoading } = useQuery({ queryKey: ["ticket", id, "related"], queryFn: () => api.get<TicketListItem[]>(`/tickets/${id}/related`) });
  return <TicketMiniList tickets={data} loading={isLoading} empty="No related tickets found" />;
}

// ---------------------------------------------------------------------------- edit
function EditDialog({ t, onClose }: { t: TicketDetail; onClose: () => void }) {
  const invalidate = useInvalidateTicket();
  const { data: lookups } = useQuery({ queryKey: ["lookups"], queryFn: () => api.get<Lookups>("/lookups"), staleTime: 5 * 60_000 });
  const [v, setV] = useState({ title: t.title, description: t.description, impact: t.impact, urgency: t.urgency,
    category_id: String(t.category.id), affected_service: t.affected_service ?? "" });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const save = useMutation({
    meta: { silent: true },
    mutationFn: () => api.put<TicketDetail>(`/tickets/${t.id}`, { ...v, category_id: Number(v.category_id), affected_service: v.affected_service || null }),
    onSuccess: () => { toast.success("Ticket updated"); invalidate(t.id); onClose(); },
    onError: (e) => setErrors(e instanceof ApiError && Object.keys(e.fieldErrors).length ? e.fieldErrors : { _: errorMessage(e) }),
  });
  const submit = () => {
    const e: Record<string, string> = {};
    if (v.title.trim().length < 5) e.title = "Use at least 5 characters";
    if (v.description.trim().length < 10) e.description = "Use at least 10 characters";
    setErrors(e);
    if (!Object.keys(e).length) save.mutate();
  };
  const levels = (["high", "medium", "low"] as Level[]).map((l) => ({ value: l, label: LEVEL_LABEL[l] }));
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent wide title={`Edit ${t.ticket_number}`} description="Changing impact or urgency recalculates the priority and SLA deadline unless the priority was overridden.">
        <div className="flex flex-col gap-4">
          <Field label="Title" htmlFor="e-title" required error={errors.title}><Input id="e-title" value={v.title} onChange={(e) => setV({ ...v, title: e.target.value })} /></Field>
          <Field label="Description" htmlFor="e-desc" required error={errors.description}>
            <Textarea id="e-desc" rows={6} value={v.description} onChange={(e) => setV({ ...v, description: e.target.value })} />
          </Field>
          <div className="grid gap-4 sm:grid-cols-3">
            <Field label="Category"><Select value={v.category_id} onValueChange={(x) => setV({ ...v, category_id: x })} options={(lookups?.categories ?? []).map((c) => ({ value: String(c.id), label: c.name }))} /></Field>
            <Field label="Impact"><Select value={v.impact} onValueChange={(x) => setV({ ...v, impact: x as Level })} options={levels} /></Field>
            <Field label="Urgency"><Select value={v.urgency} onValueChange={(x) => setV({ ...v, urgency: x as Level })} options={levels} /></Field>
          </div>
          <Field label="Affected service" htmlFor="e-svc"><Input id="e-svc" value={v.affected_service} onChange={(e) => setV({ ...v, affected_service: e.target.value })} /></Field>
          {errors._ && <p role="alert" className="text-[12.5px] text-critical-ink">{errors._}</p>}
        </div>
        <DialogFooter><Button onClick={onClose}>Cancel</Button><Button variant="primary" loading={save.isPending} onClick={submit}>Save changes</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
