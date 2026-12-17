import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { MoreHorizontal, Plus, Search, Users } from "lucide-react";
import { useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { toast } from "sonner";

import { PageHeader } from "@/components/domain";
import { FilterPopover } from "@/components/tickets/FilterPopover";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/form";
import { Avatar, Badge, Card, EmptyState, ErrorState, Pagination, Select, Skeleton, Switch } from "@/components/ui/misc";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger, Sheet, useConfirm } from "@/components/ui/overlay";
import { api, ApiError, errorMessage } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { ROLE_LABELS } from "@/lib/constants";
import type { Lookups, Page, RoleName, User } from "@/lib/types";
import { cn, fmtRelative } from "@/lib/utils";

const ROLES: RoleName[] = ["employee", "engineer", "manager", "admin"];

export default function UsersPage() {
  const qc = useQueryClient();
  const { user: me } = useAuth();
  const [params] = useSearchParams();
  const [q, setQ] = useState(params.get("q") ?? "");
  const [dq, setDq] = useState(q);
  const [roles, setRoles] = useState<string[]>([]);
  const [status, setStatus] = useState<string[]>([]);
  const [page, setPage] = useState(1);
  const [editing, setEditing] = useState<User | "new" | null>(null);
  const { confirm, element } = useConfirm();
  useEffect(() => { const t = setTimeout(() => { setDq(q); setPage(1); }, 300); return () => clearTimeout(t); }, [q]);

  const query = { q: dq || undefined, role: roles.join(",") || undefined, is_active: status.length === 1 ? status[0] === "active" : undefined, page, page_size: 20 };
  const { data, isLoading, error, refetch } = useQuery({ queryKey: ["users", query], queryFn: () => api.get<Page<User>>("/users", query), placeholderData: (p) => p });
  const toggleActive = useMutation({
    mutationFn: (u: User) => u.is_active ? api.del<User>(`/users/${u.id}`) : api.put<User>(`/users/${u.id}`, { is_active: true }),
    onSuccess: (u) => { toast.success(u.is_active ? `${u.full_name} reactivated` : `${u.full_name} deactivated`); qc.invalidateQueries({ queryKey: ["users"] }); },
  });

  return (
    <div className="flex flex-col gap-4">
      <PageHeader title="User management" description="Accounts, roles and team membership. Deactivating keeps a user's ticket history intact."
        actions={<Button variant="primary" onClick={() => setEditing("new")}><Plus /> Add user</Button>} />
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative w-full sm:w-72">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-ink-subtle" />
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search name or email" className="pl-8" aria-label="Search users" />
        </div>
        <FilterPopover label="Role" value={roles} onChange={(v) => { setRoles(v); setPage(1); }} options={ROLES.map((r) => ({ value: r, label: ROLE_LABELS[r] }))} />
        <FilterPopover label="Status" value={status} onChange={(v) => { setStatus(v); setPage(1); }} options={[{ value: "active", label: "Active" }, { value: "inactive", label: "Deactivated" }]} />
      </div>
      <Card className="overflow-hidden">
        {error ? <ErrorState message={errorMessage(error)} onRetry={() => refetch()} /> : (
          <div className="overflow-x-auto">
            <table className="w-full text-[13px]">
              <thead>
                <tr className="border-b border-border bg-surface-2/50 text-left text-[12px] text-ink-muted">
                  <th className="px-4 py-2 font-medium">Name</th><th className="px-3 py-2 font-medium">Role</th>
                  <th className="px-3 py-2 font-medium">Department</th><th className="px-3 py-2 font-medium">Teams</th>
                  <th className="px-3 py-2 text-right font-medium">Active tickets</th><th className="px-3 py-2 font-medium">Last sign-in</th>
                  <th className="px-3 py-2 font-medium">Status</th><th className="w-10" />
                </tr>
              </thead>
              <tbody>
                {isLoading ? <tr><td colSpan={8} className="p-4"><Skeleton className="h-48" /></td></tr> : data?.items.map((u) => (
                  <tr key={u.id} className={cn("border-b border-border last:border-0 hover:bg-surface-2/40", !u.is_active && "text-ink-muted")}>
                    <td className="px-4 py-2.5">
                      <button type="button" className="flex items-center gap-2.5 text-left" onClick={() => setEditing(u)}>
                        <Avatar name={u.full_name} id={u.id} size={28} />
                        <span className="min-w-0"><span className="block font-medium hover:text-primary">{u.full_name}</span><span className="block text-[11.5px] text-ink-subtle">{u.email}</span></span>
                      </button>
                    </td>
                    <td className="px-3 py-2.5">{ROLE_LABELS[u.role.name]}</td>
                    <td className="px-3 py-2.5 text-ink-muted">{u.department?.name ?? "—"}</td>
                    <td className="max-w-[200px] truncate px-3 py-2.5 text-ink-muted">{u.teams.map((t) => t.name).join(", ") || "—"}</td>
                    <td className="px-3 py-2.5 text-right tabular">{u.role.name === "engineer" || u.role.name === "manager" ? u.active_ticket_count : "—"}</td>
                    <td className="whitespace-nowrap px-3 py-2.5 text-ink-muted">{u.last_login_at ? fmtRelative(u.last_login_at) : "Never"}</td>
                    <td className="px-3 py-2.5">{u.is_active ? <Badge className="bg-good-soft text-good-ink">Active</Badge> : <Badge className="bg-surface-2 text-ink-muted">Deactivated</Badge>}</td>
                    <td className="px-2 py-2.5">
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild><Button variant="ghost" size="icon-sm" aria-label={`Actions for ${u.full_name}`}><MoreHorizontal /></Button></DropdownMenuTrigger>
                        <DropdownMenuContent className="w-44">
                          <DropdownMenuItem onSelect={() => setEditing(u)}>Edit user</DropdownMenuItem>
                          {u.id !== me?.id && (
                            <DropdownMenuItem destructive={u.is_active} onSelect={async () => {
                              if (!u.is_active || await confirm({ title: `Deactivate ${u.full_name}?`, description: "They won't be able to sign in. Their tickets and history are kept. Active tickets assigned to them should be reassigned.", confirmLabel: "Deactivate", destructive: true }))
                                toggleActive.mutate(u);
                            }}>{u.is_active ? "Deactivate" : "Reactivate"}</DropdownMenuItem>
                          )}
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {!isLoading && !data?.items.length && <EmptyState icon={<Users />} title="No users match" />}
          </div>
        )}
        {data && data.total > 0 && <div className="border-t border-border"><Pagination page={data.page} pages={data.pages} total={data.total} pageSize={data.page_size} onPage={setPage} /></div>}
      </Card>
      {editing && <UserSheet user={editing === "new" ? null : editing} onClose={() => setEditing(null)} />}
      {element}
    </div>
  );
}

function UserSheet({ user, onClose }: { user: User | null; onClose: () => void }) {
  const qc = useQueryClient();
  const { data: lookups } = useQuery({ queryKey: ["lookups"], queryFn: () => api.get<Lookups>("/lookups"), staleTime: 5 * 60_000 });
  const [v, setV] = useState({
    full_name: user?.full_name ?? "", email: user?.email ?? "", role: (user?.role.name ?? "employee") as RoleName,
    department_id: user?.department ? String(user.department.id) : "", job_title: user?.job_title ?? "", phone: user?.phone ?? "",
    password: "", team_ids: user?.teams.map((t) => t.id) ?? [], skill_category_ids: user?.skill_category_ids ?? [], is_available: user?.is_available ?? true,
  });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const save = useMutation({
    meta: { silent: true },
    mutationFn: () => {
      const body: Record<string, unknown> = { ...v, department_id: v.department_id ? Number(v.department_id) : null, job_title: v.job_title || null, phone: v.phone || null };
      if (!v.password) delete body.password;
      if (!["engineer", "manager"].includes(v.role)) { body.team_ids = []; body.skill_category_ids = []; }
      return user ? api.put<User>(`/users/${user.id}`, body) : api.post<User>("/users", body);
    },
    onSuccess: (u) => { toast.success(user ? "User updated" : `${u.full_name} added`); qc.invalidateQueries({ queryKey: ["users"] }); qc.invalidateQueries({ queryKey: ["staff"] }); onClose(); },
    onError: (e) => setErrors(e instanceof ApiError && Object.keys(e.fieldErrors).length ? e.fieldErrors : { _: errorMessage(e) }),
  });
  const submit = () => {
    const e: Record<string, string> = {};
    if (v.full_name.trim().length < 2) e.full_name = "Enter a name";
    if (!/^\S+@\S+\.\S+$/.test(v.email)) e.email = "Enter a valid email";
    if (!user && v.password.length < 8) e.password = "At least 8 characters with letters and numbers";
    if (v.password && !(/[A-Za-z]/.test(v.password) && /\d/.test(v.password))) e.password = "Use letters and numbers";
    setErrors(e);
    if (!Object.keys(e).length) save.mutate();
  };
  const staffRole = v.role === "engineer" || v.role === "manager";
  const toggle = (list: number[], id: number) => (list.includes(id) ? list.filter((x) => x !== id) : [...list, id]);

  return (
    <Sheet open onOpenChange={(o) => !o && onClose()} title={user ? `Edit ${user.full_name}` : "Add user"} description={user ? user.email : "The person can sign in straight away with the password you set."}>
      <form className="flex flex-col gap-4" onSubmit={(e) => { e.preventDefault(); submit(); }} noValidate>
        <Field label="Full name" htmlFor="u-name" required error={errors.full_name}><Input id="u-name" value={v.full_name} onChange={(e) => setV({ ...v, full_name: e.target.value })} /></Field>
        <Field label="Email" htmlFor="u-email" required error={errors.email}><Input id="u-email" type="email" value={v.email} onChange={(e) => setV({ ...v, email: e.target.value })} /></Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Role" required error={errors.role}><Select value={v.role} onValueChange={(r) => setV({ ...v, role: r as RoleName })} options={ROLES.map((r) => ({ value: r, label: ROLE_LABELS[r] }))} /></Field>
          <Field label="Department"><Select value={v.department_id} onValueChange={(d) => setV({ ...v, department_id: d })} placeholder="None" options={(lookups?.departments ?? []).map((d) => ({ value: String(d.id), label: d.name }))} /></Field>
          <Field label="Job title" htmlFor="u-title"><Input id="u-title" value={v.job_title} onChange={(e) => setV({ ...v, job_title: e.target.value })} /></Field>
          <Field label="Phone" htmlFor="u-phone"><Input id="u-phone" value={v.phone} onChange={(e) => setV({ ...v, phone: e.target.value })} /></Field>
        </div>
        <Field label={user ? "Reset password" : "Initial password"} htmlFor="u-pw" required={!user} error={errors.password}
          hint={user ? "Leave empty to keep the current password. Resetting signs the user out everywhere." : "8+ characters with letters and numbers. Share it securely."}>
          <Input id="u-pw" type="password" autoComplete="new-password" value={v.password} onChange={(e) => setV({ ...v, password: e.target.value })} />
        </Field>
        {staffRole && (
          <>
            <Field label="Support teams">
              <div className="flex flex-wrap gap-1.5">
                {(lookups?.teams ?? []).map((t) => (
                  <button key={t.id} type="button" aria-pressed={v.team_ids.includes(t.id)} onClick={() => setV({ ...v, team_ids: toggle(v.team_ids, t.id) })}
                    className={cn("rounded-md border px-2.5 py-1 text-[12.5px]", v.team_ids.includes(t.id) ? "border-primary bg-primary-soft text-ink" : "border-border text-ink-muted hover:bg-surface-2")}>{t.name}</button>
                ))}
              </div>
            </Field>
            <Field label="Skills" hint="Auto-assignment prefers engineers whose skills match the ticket category.">
              <div className="flex flex-wrap gap-1.5">
                {(lookups?.categories ?? []).map((c) => (
                  <button key={c.id} type="button" aria-pressed={v.skill_category_ids.includes(c.id)} onClick={() => setV({ ...v, skill_category_ids: toggle(v.skill_category_ids, c.id) })}
                    className={cn("rounded-md border px-2.5 py-1 text-[12.5px]", v.skill_category_ids.includes(c.id) ? "border-primary bg-primary-soft text-ink" : "border-border text-ink-muted hover:bg-surface-2")}>{c.name}</button>
                ))}
              </div>
            </Field>
            {user && (
              <label className="flex items-center justify-between gap-3 rounded-md border border-border px-3 py-2.5 text-[13px]">
                <span>Available for automatic assignment</span>
                <Switch checked={v.is_available} onCheckedChange={(x) => setV({ ...v, is_available: x })} aria-label="Available for automatic assignment" />
              </label>
            )}
          </>
        )}
        {errors._ && <p role="alert" className="rounded-md bg-critical-soft px-3 py-2 text-[12.5px] text-critical-ink">{errors._}</p>}
        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="primary" loading={save.isPending}>{user ? "Save changes" : "Add user"}</Button>
        </div>
      </form>
    </Sheet>
  );
}
