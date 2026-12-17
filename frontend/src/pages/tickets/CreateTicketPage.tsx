import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQuery } from "@tanstack/react-query";
import { FileText, Paperclip, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { Controller, useForm, useWatch } from "react-hook-form";
import { Link, useNavigate } from "react-router-dom";
import { toast } from "sonner";

import { PageHeader, PrioritySignal, StatusBadge } from "@/components/domain";
import { Button } from "@/components/ui/button";
import { Field, Input, Textarea } from "@/components/ui/form";
import { Card, CardHeader, Segmented, Select } from "@/components/ui/misc";
import { api, ApiError, errorMessage } from "@/lib/api";
import { PERM, useAuth } from "@/lib/auth";
import { PRIORITY_META } from "@/lib/constants";
import { MAX_ATTACHMENT_MB, ticketSchema, toTicketPayload, validateAttachment, type TicketFormValues } from "@/lib/schemas";
import type { Level, Lookups, Priority, TicketDetail, TicketStatus, UserBrief } from "@/lib/types";
import { cn, fmtBytes } from "@/lib/utils";

interface MatrixCell { impact: Level; urgency: Level; priority: Priority; label: string }

const LEVELS: { value: Level; label: string }[] = [{ value: "low", label: "Low" }, { value: "medium", label: "Medium" }, { value: "high", label: "High" }];
const IMPACT_HINT: Record<Level, string> = {
  high: "A whole department, a customer-facing service or the company",
  medium: "A team or several people",
  low: "Just you, or a workaround exists",
};
const URGENCY_HINT: Record<Level, string> = {
  high: "Work has stopped or there's a security or compliance risk",
  medium: "Work is slowed, a deadline is coming up",
  low: "It can wait for normal scheduling",
};

function useDebounced<T>(value: T, ms = 400) {
  const [v, setV] = useState(value);
  useEffect(() => { const t = setTimeout(() => setV(value), ms); return () => clearTimeout(t); }, [value, ms]);
  return v;
}

export default function CreateTicketPage() {
  const navigate = useNavigate();
  const { canAny } = useAuth();
  const isStaff = canAny(PERM.TICKETS_VIEW_ALL, PERM.TICKETS_VIEW_TEAM);
  const [files, setFiles] = useState<File[]>([]);
  const [requesterQ, setRequesterQ] = useState("");
  const fileRef = useRef<HTMLInputElement>(null);

  const lookups = useQuery({ queryKey: ["lookups"], queryFn: () => api.get<Lookups>("/lookups"), staleTime: 5 * 60_000 });
  const matrix = useQuery({ queryKey: ["priority-matrix"], queryFn: () => api.get<MatrixCell[]>("/tickets/priority-matrix"), staleTime: Infinity });

  const { register, handleSubmit, control, setValue, setError, formState: { errors } } = useForm<TicketFormValues>({
    resolver: zodResolver(ticketSchema),
    defaultValues: { title: "", description: "", category_id: "", subcategory_id: "", impact: "medium", urgency: "medium",
      affected_department_id: "", affected_service: "", contact_method: "email", contact_details: "", requester_id: "" },
  });
  const [impact, urgency, categoryId, title] = useWatch({ control, name: ["impact", "urgency", "category_id", "title"] });
  const category = lookups.data?.categories.find((c) => String(c.id) === categoryId);
  const priority = matrix.data?.find((m) => m.impact === impact && m.urgency === urgency)?.priority;

  const debouncedTitle = useDebounced(title?.trim() ?? "");
  const similar = useQuery({
    queryKey: ["search", "similar", debouncedTitle],
    queryFn: () => api.get<{ tickets: { id: number; ticket_number: string; title: string; status: TicketStatus; priority: Priority }[] }>("/search", { q: debouncedTitle }),
    enabled: debouncedTitle.length >= 8,
  });
  const similarOpen = (similar.data?.tickets ?? []).filter((t) => !["resolved", "closed"].includes(t.status)).slice(0, 3);

  const directory = useQuery({
    queryKey: ["directory", requesterQ],
    queryFn: () => api.get<UserBrief[]>("/users/directory", { q: requesterQ || undefined }),
    enabled: isStaff,
    staleTime: 60_000,
  });

  const create = useMutation({
    meta: { silent: true },
    mutationFn: async (v: TicketFormValues) => {
      const t = await api.post<TicketDetail>("/tickets", toTicketPayload(v));
      const failed: string[] = [];
      for (const f of files) {
        const fd = new FormData();
        fd.append("file", f);
        try { await api.upload(`/tickets/${t.id}/attachments`, fd); } catch { failed.push(f.name); }
      }
      return { t, failed };
    },
    onSuccess: ({ t, failed }) => {
      toast.success(`${t.ticket_number} created`, { description: t.assigned_engineer ? `Assigned to ${t.assigned_engineer.full_name}` : "The service desk has been notified." });
      if (failed.length) toast.warning(`Couldn't upload ${failed.join(", ")}`, { description: "Add them from the ticket's Attachments tab." });
      navigate(`/tickets/${t.id}`, { replace: true });
    },
    onError: (e) => {
      if (e instanceof ApiError && Object.keys(e.fieldErrors).length) {
        Object.entries(e.fieldErrors).forEach(([k, m]) => setError(k as keyof TicketFormValues, { message: m }));
      } else toast.error(errorMessage(e));
    },
  });

  const addFiles = (list: FileList | null) => {
    const ok: File[] = [];
    for (const f of Array.from(list ?? [])) { const err = validateAttachment(f); if (err) toast.error(err); else ok.push(f); }
    setFiles((prev) => [...prev, ...ok].slice(0, 5));
  };

  const categoryOptions = useMemo(() => (lookups.data?.categories ?? []).map((c) => ({
    value: String(c.id), label: <span className="inline-flex items-center gap-2"><span className="size-2 rounded-full" style={{ background: c.color ?? "var(--ink-subtle)" }} />{c.name}</span>,
  })), [lookups.data]);

  return (
    <div className="mx-auto max-w-5xl">
      <PageHeader title="Report an issue" description="Describe what's wrong. Priority is worked out from impact and urgency, and the right team is assigned automatically." />
      <form onSubmit={handleSubmit((v) => create.mutate(v))} noValidate className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_300px]">
        <div className="flex flex-col gap-4">
          <Card className="p-5">
            <div className="flex flex-col gap-4">
              <Field label="Summary" htmlFor="title" required error={errors.title?.message} hint="One line, e.g. “Outlook won't open on my laptop”">
                <Input id="title" autoFocus aria-invalid={!!errors.title} aria-describedby={errors.title ? "title-error" : undefined} {...register("title")} />
              </Field>
              {similarOpen.length > 0 && (
                <div className="rounded-md border border-border bg-surface-2/60 px-3 py-2 text-[12.5px]">
                  <p className="font-medium text-ink-muted">Similar open tickets. Is one of these yours?</p>
                  <ul className="mt-1 flex flex-col gap-1">
                    {similarOpen.map((t) => (
                      <li key={t.id} className="flex items-center gap-2">
                        <Link to={`/tickets/${t.id}`} className="truncate text-primary hover:underline"><span className="tabular">{t.ticket_number}</span> {t.title}</Link>
                        <StatusBadge status={t.status} />
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              <Field label="What happened?" htmlFor="description" required error={errors.description?.message}
                hint="Include error messages, when it started, and what you've already tried.">
                <Textarea id="description" rows={7} aria-invalid={!!errors.description} {...register("description")} />
              </Field>
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label="Category" htmlFor="category" required error={errors.category_id?.message}>
                  <Controller control={control} name="category_id" render={({ field }) => (
                    <Select id="category" value={field.value} aria-invalid={!!errors.category_id} placeholder={lookups.isLoading ? "Loading…" : "Choose a category"}
                      onValueChange={(v) => { field.onChange(v); setValue("subcategory_id", ""); }} options={categoryOptions} />
                  )} />
                </Field>
                <Field label="Subcategory" htmlFor="subcategory">
                  <Controller control={control} name="subcategory_id" render={({ field }) => (
                    <Select id="subcategory" value={field.value} onValueChange={field.onChange} disabled={!category?.subcategories.length}
                      placeholder={category ? "Optional" : "Choose a category first"} options={(category?.subcategories ?? []).map((s) => ({ value: String(s.id), label: s.name }))} />
                  )} />
                </Field>
              </div>
              {category?.description && <p className="-mt-2 text-[12px] text-ink-subtle">{category.description}</p>}
            </div>
          </Card>

          <Card className="p-5">
            <h2 className="text-[13.5px] font-semibold">How bad is it?</h2>
            <div className="mt-3 grid gap-5 sm:grid-cols-2">
              <Field label="Impact" hint={IMPACT_HINT[impact]}>
                <Controller control={control} name="impact" render={({ field }) => <Segmented label="Impact" value={field.value} onChange={field.onChange} options={LEVELS} />} />
              </Field>
              <Field label="Urgency" hint={URGENCY_HINT[urgency]}>
                <Controller control={control} name="urgency" render={({ field }) => <Segmented label="Urgency" value={field.value} onChange={field.onChange} options={LEVELS} />} />
              </Field>
            </div>
          </Card>

          <Card className="p-5">
            <h2 className="text-[13.5px] font-semibold">Context</h2>
            <div className="mt-3 grid gap-4 sm:grid-cols-2">
              <Field label="Affected department" htmlFor="dept">
                <Controller control={control} name="affected_department_id" render={({ field }) => (
                  <Select id="dept" value={field.value} onValueChange={field.onChange} placeholder="Optional"
                    options={(lookups.data?.departments ?? []).map((d) => ({ value: String(d.id), label: d.name }))} />
                )} />
              </Field>
              <Field label="Affected service or device" htmlFor="svc" error={errors.affected_service?.message}>
                <Input id="svc" placeholder="e.g. VPN, Payroll system, Laptop LT-0423" {...register("affected_service")} />
              </Field>
              <Field label="Preferred contact" htmlFor="contact">
                <Controller control={control} name="contact_method" render={({ field }) => (
                  <Select id="contact" value={field.value} onValueChange={field.onChange} options={[
                    { value: "email", label: "Email" }, { value: "phone", label: "Phone" }, { value: "chat", label: "Chat" }, { value: "in_person", label: "In person" }]} />
                )} />
              </Field>
              <Field label="Contact details" htmlFor="contact-details" hint="Phone number or desk location, if not email">
                <Input id="contact-details" {...register("contact_details")} />
              </Field>
              {isStaff && (
                <Field label="Raise on behalf of" htmlFor="requester" className="sm:col-span-2" hint="Leave empty to raise it as yourself">
                  <div className="flex gap-2">
                    <Input placeholder="Search people…" value={requesterQ} onChange={(e) => setRequesterQ(e.target.value)} className="w-48" aria-label="Search people" />
                    <Controller control={control} name="requester_id" render={({ field }) => (
                      <Select id="requester" value={field.value} onValueChange={field.onChange} placeholder="Myself"
                        options={(directory.data ?? []).map((u) => ({ value: String(u.id), label: `${u.full_name} (${u.email})` }))} />
                    )} />
                  </div>
                </Field>
              )}
            </div>
          </Card>

          <Card className="p-5">
            <h2 className="text-[13.5px] font-semibold">Attachments</h2>
            <input ref={fileRef} type="file" multiple className="hidden" onChange={(e) => { addFiles(e.target.files); e.target.value = ""; }} />
            <button type="button" onClick={() => fileRef.current?.click()} onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); addFiles(e.dataTransfer.files); }}
              className="mt-3 flex w-full flex-col items-center gap-1 rounded-lg border border-dashed border-border-strong px-4 py-5 text-[12.5px] text-ink-muted hover:bg-surface-2/60">
              <Paperclip className="size-4" />
              <span><span className="font-medium text-primary">Choose files</span> or drop screenshots and logs here</span>
              <span className="text-ink-subtle">Up to 5 files, {MAX_ATTACHMENT_MB} MB each</span>
            </button>
            {files.length > 0 && (
              <ul className="mt-3 flex flex-col gap-1.5">
                {files.map((f, i) => (
                  <li key={i} className="flex items-center gap-2 rounded-md border border-border px-2.5 py-1.5 text-[12.5px]">
                    <FileText className="size-4 text-ink-subtle" /><span className="min-w-0 flex-1 truncate">{f.name}</span><span className="text-ink-subtle">{fmtBytes(f.size)}</span>
                    <button type="button" onClick={() => setFiles(files.filter((_, j) => j !== i))} aria-label={`Remove ${f.name}`} className="text-ink-subtle hover:text-ink"><X className="size-4" /></button>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>

        <aside className="flex flex-col gap-4 lg:sticky lg:top-20 lg:self-start">
          <Card>
            <CardHeader title="Calculated priority" description="From the impact × urgency matrix" />
            <div className="px-4 pb-4">
              {priority ? (
                <div className={cn("flex items-center gap-3 rounded-lg px-3 py-3", PRIORITY_META[priority].soft)}>
                  <PrioritySignal priority={priority} className="scale-125" />
                  <div>
                    <p className={cn("text-[15px] font-semibold", PRIORITY_META[priority].text)} data-testid="priority-preview">{priority} {PRIORITY_META[priority].label}</p>
                    <p className="text-[12px] text-ink-muted">Impact {impact}, urgency {urgency}</p>
                  </div>
                </div>
              ) : <div className="skeleton h-16 rounded-lg" />}
              <MatrixMini cells={matrix.data} impact={impact} urgency={urgency} />
              <p className="mt-3 text-[12px] leading-relaxed text-ink-subtle">Engineers can override the priority later. Every override is recorded with a reason.</p>
            </div>
          </Card>
          <div className="flex gap-2">
            <Button type="button" className="flex-1" onClick={() => navigate(-1)}>Cancel</Button>
            <Button type="submit" variant="primary" className="flex-1" loading={create.isPending}>Submit ticket</Button>
          </div>
        </aside>
      </form>
    </div>
  );
}

function MatrixMini({ cells, impact, urgency }: { cells?: MatrixCell[]; impact: Level; urgency: Level }) {
  if (!cells) return null;
  const order: Level[] = ["high", "medium", "low"];
  return (
    <table className="mt-3 w-full table-fixed text-center text-[11.5px]" aria-label="Priority matrix">
      <thead><tr><th className="w-14" /><th colSpan={3} className="pb-1 font-medium text-ink-subtle">Urgency</th></tr>
        <tr><th className="text-left font-medium text-ink-subtle">Impact</th>{order.map((u) => <th key={u} className="pb-1 font-normal capitalize text-ink-subtle">{u}</th>)}</tr></thead>
      <tbody>
        {order.map((i) => (
          <tr key={i}>
            <th className="py-0.5 text-left font-normal capitalize text-ink-subtle">{i}</th>
            {order.map((u) => {
              const p = cells.find((c) => c.impact === i && c.urgency === u)?.priority;
              const on = i === impact && u === urgency;
              return (
                <td key={u} className="p-0.5">
                  <span className={cn("block rounded py-1 tabular", on ? "bg-primary font-semibold text-primary-ink" : "bg-surface-2 text-ink-muted")}>{p}</span>
                </td>
              );
            })}
          </tr>
        ))}
      </tbody>
    </table>
  );
}
