import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { FolderTree, Pencil, Plus, X } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import { PageHeader } from "@/components/domain";
import { Button } from "@/components/ui/button";
import { Field, Input, Textarea } from "@/components/ui/form";
import { Badge, Card, EmptyState, ErrorState, Select, Skeleton, Switch } from "@/components/ui/misc";
import { Sheet } from "@/components/ui/overlay";
import { api, ApiError, errorMessage } from "@/lib/api";
import type { Category, Lookups } from "@/lib/types";
import { cn } from "@/lib/utils";

const SWATCHES = ["#2563eb", "#0f6e84", "#7c3aed", "#db2777", "#ea580c", "#ca8a04", "#16a34a", "#475569"];

export default function CategoriesPage() {
  const { data, isLoading, error, refetch } = useQuery({ queryKey: ["categories"], queryFn: () => api.get<Category[]>("/categories") });
  const [editing, setEditing] = useState<Category | "new" | null>(null);
  return (
    <div className="flex flex-col gap-4">
      <PageHeader title="Categories" description="What requesters choose when they report an issue. Each category routes to a default team."
        actions={<Button variant="primary" onClick={() => setEditing("new")}><Plus /> New category</Button>} />
      <Card className="overflow-hidden">
        {error ? <ErrorState message={errorMessage(error)} onRetry={() => refetch()} /> : isLoading ? <Skeleton className="m-4 h-64" /> :
          !data?.length ? <EmptyState icon={<FolderTree />} title="No categories" /> : (
            <ul className="divide-y divide-border">
              {data.map((c) => (
                <li key={c.id} className={cn("flex items-start gap-3 px-4 py-3", !c.is_active && "opacity-60")}>
                  <span className="mt-1 size-3 shrink-0 rounded-[4px]" style={{ background: c.color ?? "var(--ink-subtle)" }} />
                  <div className="min-w-0 flex-1">
                    <p className="flex items-center gap-2 text-[13.5px] font-medium">{c.name}{!c.is_active && <Badge className="bg-surface-2 text-ink-muted">Inactive</Badge>}</p>
                    <p className="text-[12.5px] text-ink-muted">{c.description}</p>
                    <div className="mt-1.5 flex flex-wrap gap-1">{c.subcategories.map((s) => <span key={s.id} className="rounded bg-surface-2 px-1.5 py-0.5 text-[11.5px] text-ink-muted">{s.name}</span>)}</div>
                  </div>
                  <div className="hidden w-48 text-[12.5px] sm:block"><p className="text-ink-subtle">Routes to</p><p>{c.default_team?.name ?? "No team"}</p></div>
                  <div className="hidden w-20 text-right text-[12.5px] sm:block"><p className="text-ink-subtle">Tickets</p><p className="tabular">{c.ticket_count}</p></div>
                  <Button variant="ghost" size="icon-sm" aria-label={`Edit ${c.name}`} onClick={() => setEditing(c)}><Pencil /></Button>
                </li>
              ))}
            </ul>
          )}
      </Card>
      {editing && <CategorySheet cat={editing === "new" ? null : editing} onClose={() => setEditing(null)} />}
    </div>
  );
}

function CategorySheet({ cat, onClose }: { cat: Category | null; onClose: () => void }) {
  const qc = useQueryClient();
  const { data: lookups } = useQuery({ queryKey: ["lookups"], queryFn: () => api.get<Lookups>("/lookups"), staleTime: 5 * 60_000 });
  const [v, setV] = useState({ name: cat?.name ?? "", description: cat?.description ?? "", color: cat?.color ?? SWATCHES[0],
    default_team_id: cat?.default_team ? String(cat.default_team.id) : "", is_active: cat?.is_active ?? true,
    subcategories: cat?.subcategories.filter((s) => s.is_active).map((s) => s.name) ?? [] });
  const [sub, setSub] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const save = useMutation({
    meta: { silent: true },
    mutationFn: () => {
      const body = { ...v, default_team_id: v.default_team_id ? Number(v.default_team_id) : null, description: v.description || null, icon: cat?.icon ?? null };
      return cat ? api.put(`/categories/${cat.id}`, body) : api.post("/categories", body);
    },
    onSuccess: () => { toast.success(cat ? "Category updated" : "Category created"); qc.invalidateQueries({ queryKey: ["categories"] }); qc.invalidateQueries({ queryKey: ["lookups"] }); onClose(); },
    onError: (e) => setErr(e instanceof ApiError ? Object.values(e.fieldErrors)[0] ?? e.message : errorMessage(e)),
  });
  const addSub = () => { const s = sub.trim(); if (s && !v.subcategories.includes(s)) setV({ ...v, subcategories: [...v.subcategories, s] }); setSub(""); };
  return (
    <Sheet open onOpenChange={(o) => !o && onClose()} title={cat ? `Edit ${cat.name}` : "New category"}>
      <form className="flex flex-col gap-4" onSubmit={(e) => { e.preventDefault(); if (v.name.trim().length < 2) return setErr("Enter a name"); save.mutate(); }}>
        <Field label="Name" htmlFor="c-name" required><Input id="c-name" value={v.name} onChange={(e) => setV({ ...v, name: e.target.value })} /></Field>
        <Field label="Description" htmlFor="c-desc" hint="Shown to requesters on the ticket form."><Textarea id="c-desc" rows={2} value={v.description} onChange={(e) => setV({ ...v, description: e.target.value })} /></Field>
        <Field label="Colour">
          <div className="flex gap-1.5" role="radiogroup" aria-label="Colour">
            {SWATCHES.map((s) => <button key={s} type="button" role="radio" aria-checked={v.color === s} aria-label={s} onClick={() => setV({ ...v, color: s })}
              className={cn("size-7 rounded-md ring-offset-2 ring-offset-surface", v.color === s && "ring-2 ring-ink")} style={{ background: s }} />)}
          </div>
        </Field>
        <Field label="Default team"><Select value={v.default_team_id} onValueChange={(x) => setV({ ...v, default_team_id: x })} placeholder="None" options={(lookups?.teams ?? []).map((t) => ({ value: String(t.id), label: t.name }))} /></Field>
        <Field label="Subcategories" hint="Removing one hides it from new tickets; existing tickets keep it.">
          <div className="flex flex-wrap gap-1.5">
            {v.subcategories.map((s) => (
              <span key={s} className="inline-flex items-center gap-1 rounded-md bg-surface-2 py-0.5 pl-2 pr-1 text-[12.5px]">{s}
                <button type="button" aria-label={`Remove ${s}`} onClick={() => setV({ ...v, subcategories: v.subcategories.filter((x) => x !== s) })} className="text-ink-subtle hover:text-ink"><X className="size-3.5" /></button>
              </span>
            ))}
          </div>
          <div className="mt-1.5 flex gap-2">
            <Input value={sub} onChange={(e) => setSub(e.target.value)} placeholder="Add a subcategory" onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); addSub(); } }} />
            <Button type="button" onClick={addSub}>Add</Button>
          </div>
        </Field>
        {cat && <label className="flex items-center justify-between rounded-md border border-border px-3 py-2.5 text-[13px]">Available on the ticket form <Switch checked={v.is_active} onCheckedChange={(x) => setV({ ...v, is_active: x })} aria-label="Category active" /></label>}
        {err && <p role="alert" className="text-[12.5px] text-critical-ink">{err}</p>}
        <div className="flex justify-end gap-2"><Button type="button" onClick={onClose}>Cancel</Button><Button type="submit" variant="primary" loading={save.isPending}>Save category</Button></div>
      </form>
    </Sheet>
  );
}
