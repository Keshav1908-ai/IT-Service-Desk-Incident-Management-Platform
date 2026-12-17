import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation } from "@tanstack/react-query";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { toast } from "sonner";

import { PageHeader } from "@/components/domain";
import { SHORTCUTS } from "@/components/layout/shortcuts";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/form";
import { Avatar, Card, CardHeader, Kbd, Switch } from "@/components/ui/misc";
import { api, ApiError, errorMessage } from "@/lib/api";
import { PERM, useAuth } from "@/lib/auth";
import { ROLE_LABELS } from "@/lib/constants";
import { passwordChangeSchema, type PasswordChangeValues } from "@/lib/schemas";
import type { Me } from "@/lib/types";
import { fmtDateTime } from "@/lib/utils";

export default function ProfilePage() {
  const { user, setUser, can, logout } = useAuth();
  const [profile, setProfile] = useState({ full_name: user?.full_name ?? "", job_title: user?.job_title ?? "", phone: user?.phone ?? "" });
  const save = useMutation({
    mutationFn: (body: Record<string, unknown>) => api.put<Me>("/auth/me", body),
    onSuccess: (u) => { setUser({ ...user!, ...u, permissions: user!.permissions }); toast.success("Profile saved"); },
  });

  const pw = useForm<PasswordChangeValues>({ resolver: zodResolver(passwordChangeSchema), defaultValues: { current_password: "", new_password: "", confirm: "" } });
  const change = useMutation({
    meta: { silent: true },
    mutationFn: (v: PasswordChangeValues) => api.post("/auth/change-password", { current_password: v.current_password, new_password: v.new_password }),
    onSuccess: () => { toast.success("Password changed", { description: "All sessions were signed out. Sign in with your new password." }); logout(); },
    onError: (e) => {
      const fields = e instanceof ApiError ? e.fieldErrors : {};
      if (fields.current_password) pw.setError("current_password", { message: fields.current_password });
      else if (fields.new_password) pw.setError("new_password", { message: fields.new_password });
      else toast.error(errorMessage(e));
    },
  });

  if (!user) return null;
  const isEngineer = can(PERM.DASHBOARD_ENGINEER) && user.role.name === "engineer";

  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-4">
      <PageHeader title="Profile" />
      <Card className="flex items-center gap-4 p-5">
        <Avatar name={user.full_name} id={user.id} size={52} />
        <div className="min-w-0">
          <p className="text-[16px] font-semibold">{user.full_name}</p>
          <p className="text-[13px] text-ink-muted">{user.email} · {ROLE_LABELS[user.role.name]}{user.department && ` · ${user.department.name}`}</p>
          <p className="mt-0.5 text-[12px] text-ink-subtle">Last sign-in {fmtDateTime(user.last_login_at)}{user.teams.length > 0 && ` · Teams: ${user.teams.map((t) => t.name).join(", ")}`}</p>
        </div>
      </Card>

      <Card>
        <CardHeader title="Your details" />
        <form className="grid gap-4 px-4 pb-4 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); save.mutate(profile); }}>
          <Field label="Full name" htmlFor="p-name"><Input id="p-name" value={profile.full_name} onChange={(e) => setProfile({ ...profile, full_name: e.target.value })} /></Field>
          <Field label="Job title" htmlFor="p-title"><Input id="p-title" value={profile.job_title} onChange={(e) => setProfile({ ...profile, job_title: e.target.value })} /></Field>
          <Field label="Phone" htmlFor="p-phone"><Input id="p-phone" value={profile.phone} onChange={(e) => setProfile({ ...profile, phone: e.target.value })} /></Field>
          <div className="flex items-end sm:col-span-2"><Button type="submit" variant="primary" loading={save.isPending}>Save details</Button></div>
        </form>
        {isEngineer && (
          <div className="flex items-center justify-between gap-4 border-t border-border px-4 py-3">
            <div>
              <p className="text-[13px] font-medium">Available for new assignments</p>
              <p className="text-[12px] text-ink-muted">When off, automatic assignment skips you. Existing tickets stay with you.</p>
            </div>
            <Switch checked={user.is_available} onCheckedChange={(v) => save.mutate({ is_available: v })} aria-label="Available for new assignments" />
          </div>
        )}
      </Card>

      <Card>
        <CardHeader title="Change password" description="At least 8 characters, including letters and numbers. You will be signed out everywhere afterwards." />
        <form className="grid gap-4 px-4 pb-4 sm:grid-cols-3" onSubmit={pw.handleSubmit((v) => change.mutate(v))} noValidate>
          <Field label="Current password" htmlFor="cur" error={pw.formState.errors.current_password?.message}>
            <Input id="cur" type="password" autoComplete="current-password" {...pw.register("current_password")} />
          </Field>
          <Field label="New password" htmlFor="new" error={pw.formState.errors.new_password?.message}>
            <Input id="new" type="password" autoComplete="new-password" {...pw.register("new_password")} />
          </Field>
          <Field label="Confirm new password" htmlFor="confirm" error={pw.formState.errors.confirm?.message}>
            <Input id="confirm" type="password" autoComplete="new-password" {...pw.register("confirm")} />
          </Field>
          <div className="sm:col-span-3"><Button type="submit" variant="primary" loading={change.isPending}>Change password</Button></div>
        </form>
      </Card>

      <Card>
        <CardHeader title="Keyboard shortcuts" />
        <dl className="grid gap-x-8 gap-y-2 px-4 pb-4 text-[13px] sm:grid-cols-2">
          {SHORTCUTS.map(([k, d]) => (
            <div key={k} className="flex items-center justify-between gap-3">
              <dt className="text-ink-muted">{d}</dt><dd className="flex gap-1">{k.split(" ").map((x, i) => x === "or" || x === "then" ? <span key={i} className="text-[11.5px] text-ink-subtle">{x}</span> : <Kbd key={i}>{x}</Kbd>)}</dd>
            </div>
          ))}
        </dl>
      </Card>
    </div>
  );
}
