import { zodResolver } from "@hookform/resolvers/zod";
import { Eye, EyeOff, LogIn } from "lucide-react";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { Navigate, useLocation, useNavigate } from "react-router-dom";

import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/form";
import { Avatar } from "@/components/ui/misc";
import { ApiError, errorMessage } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { ROLE_LABELS } from "@/lib/constants";
import { loginSchema, type LoginValues } from "@/lib/schemas";
import { cn } from "@/lib/utils";

/** Demonstration accounts created by `python -m scripts.seed` — not real people. */
const DEMO_ACCOUNTS = [
  { id: 1, name: "Alex Morgan", email: "admin@demo.example.com", role: "admin", note: "Full configuration and audit access" },
  { id: 2, name: "Priya Raman", email: "priya.raman@demo.example.com", role: "manager", note: "SLA oversight, reports, escalations" },
  { id: 4, name: "Daniel Okafor", email: "daniel.okafor@demo.example.com", role: "engineer", note: "Service Desk team queue" },
  { id: 9, name: "Grace Liu", email: "grace.liu@demo.example.com", role: "employee", note: "Raises and tracks own requests" },
];
const DEMO_PASSWORD = "Demo@12345";

/** The SLA fuse motif, drawn large: burning down from left to right across four tickets. */
function FuseIllustration() {
  const rows = [
    { id: "INC-2026-0142", label: "VPN drops every 20 minutes", pct: 34, color: "var(--good)" },
    { id: "INC-2026-0139", label: "Payroll export failing", pct: 78, color: "var(--warning)" },
    { id: "INC-2026-0137", label: "Core switch packet loss", pct: 93, color: "var(--serious)" },
    { id: "INC-2026-0131", label: "Shared mailbox not syncing", pct: 100, color: "var(--critical)" },
  ];
  return (
    <div className="flex flex-col gap-4" aria-hidden>
      {rows.map((r, i) => (
        <div key={r.id} className="login-row" style={{ "--d": `${120 + i * 90}ms` } as React.CSSProperties}>
          <div className="mb-1.5 flex items-baseline justify-between gap-3 text-[12px]">
            <span className="truncate text-white/80"><span className="mr-2 tabular text-white/45">{r.id}</span>{r.label}</span>
            <span className="tabular text-white/45">{r.pct >= 100 ? "Breached" : `${r.pct}%`}</span>
          </div>
          <div className="h-[5px] rounded-full bg-white/8">
            <div className="h-[5px] rounded-full" style={{ width: `${r.pct}%`, background: r.color }} />
          </div>
        </div>
      ))}
    </div>
  );
}

export default function LoginPage() {
  const { user, login } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [showPw, setShowPw] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const from = (location.state as { from?: string } | null)?.from ?? "/";

  const { register, handleSubmit, setValue, formState: { errors, isSubmitting } } = useForm<LoginValues>({
    resolver: zodResolver(loginSchema),
    defaultValues: { email: "", password: "" },
  });

  if (user) return <Navigate to={from} replace />;

  const onSubmit = async (v: LoginValues) => {
    setFormError(null);
    try {
      await login(v.email.trim(), v.password);
      navigate(from, { replace: true });
    } catch (e) {
      setFormError(e instanceof ApiError && e.status === 401 ? "That email and password combination didn't match an active account." : errorMessage(e));
    }
  };

  const pick = (email: string) => {
    setValue("email", email, { shouldValidate: true });
    setValue("password", DEMO_PASSWORD, { shouldValidate: true });
    setFormError(null);
  };

  return (
    <div className="grid min-h-screen bg-background lg:grid-cols-[minmax(0,1fr)_minmax(0,1.05fr)]">
      <aside className="relative hidden flex-col justify-between overflow-hidden bg-sidebar p-10 text-white lg:flex">
        <div className="flex items-center gap-2.5">
          <img src="/relay.svg" alt="" className="size-8 rounded-md ring-1 ring-white/10" />
          <span className="text-[15px] font-semibold">Relay</span>
          <span className="text-[13px] text-sidebar-muted">Service Desk</span>
        </div>
        <div className="max-w-md">
          <h2 className="text-[28px] font-semibold leading-[1.15] tracking-[-0.02em]">Every incident has a clock. Relay shows you which one is about to run out.</h2>
          <p className="mt-3 text-[14px] leading-relaxed text-sidebar-muted">
            Priority from impact and urgency, business-hours SLAs, automatic assignment and escalation, all recorded in an append-only audit trail.
          </p>
          <div className="mt-9"><FuseIllustration /></div>
        </div>
        <p className="text-[12px] text-sidebar-muted">Runs entirely on your machine: FastAPI, MySQL and React.</p>
      </aside>

      <main className="flex items-center justify-center px-5 py-10">
        <div className="w-full max-w-[400px]">
          <div className="mb-8 flex items-center gap-2.5 lg:hidden">
            <img src="/relay.svg" alt="" className="size-8 rounded-md" />
            <span className="text-[15px] font-semibold">Relay Service Desk</span>
          </div>
          <h1 className="text-[22px] font-semibold tracking-[-0.01em]">Sign in</h1>
          <p className="mt-1 text-[13px] text-ink-muted">Use your work account to open the service desk.</p>

          <form onSubmit={handleSubmit(onSubmit)} className="mt-6 flex flex-col gap-4" noValidate>
            <Field label="Email" htmlFor="email" error={errors.email?.message}>
              <Input id="email" type="email" autoComplete="username" autoFocus className="h-10" aria-invalid={!!errors.email}
                aria-describedby={errors.email ? "email-error" : undefined} {...register("email")} />
            </Field>
            <Field label="Password" htmlFor="password" error={errors.password?.message}>
              <div className="relative">
                <Input id="password" type={showPw ? "text" : "password"} autoComplete="current-password" className="h-10 pr-10"
                  aria-invalid={!!errors.password} aria-describedby={errors.password ? "password-error" : undefined} {...register("password")} />
                <button type="button" onClick={() => setShowPw((s) => !s)} aria-label={showPw ? "Hide password" : "Show password"}
                  className="absolute right-1.5 top-1/2 -translate-y-1/2 rounded p-1.5 text-ink-subtle hover:text-ink">
                  {showPw ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
                </button>
              </div>
            </Field>
            {formError && <p role="alert" className="rounded-md border border-critical/25 bg-critical-soft px-3 py-2 text-[12.5px] text-critical-ink">{formError}</p>}
            <Button type="submit" variant="primary" size="lg" loading={isSubmitting} className="mt-1 w-full">
              {!isSubmitting && <LogIn />} Sign in
            </Button>
          </form>

          <section className="mt-9" aria-labelledby="demo-heading">
            <div className="flex items-baseline justify-between">
              <h2 id="demo-heading" className="text-[13px] font-semibold">Demo accounts</h2>
              <span className="text-[12px] text-ink-subtle">Password <code className="rounded bg-surface-2 px-1 py-0.5 text-[11.5px]">{DEMO_PASSWORD}</code></span>
            </div>
            <p className="mt-0.5 text-[12px] text-ink-subtle">Sample people from the seed script. Pick one to fill the form.</p>
            <ul className="mt-3 overflow-hidden rounded-lg border border-border bg-surface">
              {DEMO_ACCOUNTS.map((a, i) => (
                <li key={a.email}>
                  <button type="button" onClick={() => pick(a.email)} data-testid={`demo-${a.role}`}
                    className={cn("flex w-full items-center gap-3 px-3 py-2.5 text-left hover:bg-surface-2", i > 0 && "border-t border-border")}>
                    <Avatar name={a.name} id={a.id} size={30} />
                    <span className="min-w-0 flex-1">
                      <span className="flex items-baseline gap-2">
                        <span className="text-[13px] font-medium">{a.name}</span>
                        <span className="text-[11.5px] text-ink-subtle">{ROLE_LABELS[a.role]}</span>
                      </span>
                      <span className="block truncate text-[12px] text-ink-muted">{a.note}</span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </section>
        </div>
      </main>
    </div>
  );
}
