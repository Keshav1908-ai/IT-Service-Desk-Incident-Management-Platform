import { useQuery } from "@tanstack/react-query";
import { ChevronRight, FileClock, Search, ShieldCheck } from "lucide-react";
import { Fragment, useEffect, useState } from "react";
import { Link } from "react-router-dom";

import { PageHeader } from "@/components/domain";
import { Input } from "@/components/ui/form";
import { Avatar, Card, EmptyState, ErrorState, Pagination, Select, Skeleton } from "@/components/ui/misc";
import { api, errorMessage } from "@/lib/api";
import type { AuditLog, Page } from "@/lib/types";
import { cn, fmtDateTime } from "@/lib/utils";

const ACTION_GROUPS = [
  { value: "all", label: "All actions" }, { value: "auth.", label: "Sign-ins and sessions" }, { value: "ticket.", label: "Tickets" },
  { value: "user.", label: "Users" }, { value: "sla", label: "SLA configuration" }, { value: "automation", label: "Automation" },
  { value: "settings.", label: "Settings" }, { value: "report.", label: "Report exports" },
];

function Json({ value }: { value: Record<string, unknown> | null }) {
  if (!value || !Object.keys(value).length) return <span className="text-ink-subtle">—</span>;
  return (
    <dl className="grid grid-cols-[minmax(90px,auto)_1fr] gap-x-3 gap-y-0.5">
      {Object.entries(value).map(([k, v]) => (
        <Fragment key={k}><dt className="text-ink-subtle">{k}</dt><dd className="break-all">{typeof v === "object" ? JSON.stringify(v) : String(v)}</dd></Fragment>
      ))}
    </dl>
  );
}

export default function AuditPage() {
  const [q, setQ] = useState(""), [dq, setDq] = useState("");
  const [group, setGroup] = useState("all");
  const [from, setFrom] = useState(""), [to, setTo] = useState("");
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState<number | null>(null);
  useEffect(() => { const t = setTimeout(() => { setDq(q.trim()); setPage(1); }, 300); return () => clearTimeout(t); }, [q]);
  const isTicket = /^INC-\d{4}-\d+$/i.test(dq);
  const query = { q: isTicket ? undefined : dq || undefined, ticket: isTicket ? dq : undefined, action: group === "all" ? undefined : group,
    date_from: from || undefined, date_to: to || undefined, page, page_size: 30 };
  const { data, isLoading, error, refetch } = useQuery({ queryKey: ["audit", query], queryFn: () => api.get<Page<AuditLog>>("/audit-logs", query), placeholderData: (p) => p });

  return (
    <div className="flex flex-col gap-4">
      <PageHeader title="Audit logs" description="Append-only record of security-relevant and administrative actions. Entries can't be edited or deleted from the application." />
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative w-full sm:w-72">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-ink-subtle" />
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Action, IP, entity or INC-…" className="pl-8" aria-label="Search audit log" />
        </div>
        <Select className="w-52" value={group} onValueChange={(v) => { setGroup(v); setPage(1); }} options={ACTION_GROUPS} />
        <Input type="date" className="w-40" value={from} onChange={(e) => { setFrom(e.target.value); setPage(1); }} aria-label="From date" />
        <Input type="date" className="w-40" value={to} min={from || undefined} onChange={(e) => { setTo(e.target.value); setPage(1); }} aria-label="To date" />
        <span className="ml-auto inline-flex items-center gap-1.5 text-[12px] text-ink-subtle"><ShieldCheck className="size-3.5" /> Passwords and tokens are never recorded</span>
      </div>
      <Card className="overflow-hidden">
        {error ? <ErrorState message={errorMessage(error)} onRetry={() => refetch()} /> : (
          <div className="overflow-x-auto">
            <table className="w-full text-[13px]">
              <thead><tr className="border-b border-border bg-surface-2/50 text-left text-[12px] text-ink-muted">
                <th className="w-8" /><th className="px-3 py-2 font-medium">When</th><th className="px-3 py-2 font-medium">Actor</th>
                <th className="px-3 py-2 font-medium">Action</th><th className="px-3 py-2 font-medium">Entity</th><th className="px-4 py-2 font-medium">IP address</th>
              </tr></thead>
              <tbody>
                {isLoading ? <tr><td colSpan={6} className="p-4"><Skeleton className="h-64" /></td></tr> : data?.items.map((l) => (
                  <Fragment key={l.id}>
                    <tr className={cn("cursor-pointer border-b border-border hover:bg-surface-2/40", open === l.id && "bg-surface-2/40")} onClick={() => setOpen(open === l.id ? null : l.id)}
                      aria-expanded={open === l.id}>
                      <td className="pl-3"><ChevronRight className={cn("size-4 text-ink-subtle transition-transform", open === l.id && "rotate-90")} /></td>
                      <td className="whitespace-nowrap px-3 py-2 tabular text-ink-muted">{fmtDateTime(l.created_at)}</td>
                      <td className="px-3 py-2">{l.user ? <span className="flex items-center gap-2"><Avatar name={l.user.full_name} id={l.user.id} size={20} />{l.user.full_name}</span> : <span className="text-ink-subtle">System</span>}</td>
                      <td className="px-3 py-2"><code className="rounded bg-surface-2 px-1.5 py-0.5 text-[12px]">{l.action}</code></td>
                      <td className="px-3 py-2 text-ink-muted">{l.entity_type}{l.entity_id && <> · {l.ticket_id ? <Link className="text-primary hover:underline" to={`/tickets/${l.ticket_id}`} onClick={(e) => e.stopPropagation()}>{l.entity_id}</Link> : l.entity_id}</>}</td>
                      <td className="px-4 py-2 tabular text-ink-muted">{l.ip_address ?? "—"}</td>
                    </tr>
                    {open === l.id && (
                      <tr className="border-b border-border bg-surface-2/30">
                        <td />
                        <td colSpan={5} className="px-3 py-3 text-[12px]">
                          <div className="grid gap-4 md:grid-cols-3">
                            <div><p className="mb-1 font-medium text-ink-muted">Before</p><Json value={l.old_value} /></div>
                            <div><p className="mb-1 font-medium text-ink-muted">After</p><Json value={l.new_value} /></div>
                            <div><p className="mb-1 font-medium text-ink-muted">Context</p><Json value={l.meta} /></div>
                          </div>
                        </td>
                      </tr>
                    )}
                  </Fragment>
                ))}
              </tbody>
            </table>
            {!isLoading && !data?.items.length && <EmptyState icon={<FileClock />} title="No audit entries match" />}
          </div>
        )}
        {data && data.total > 0 && <div className="border-t border-border"><Pagination page={data.page} pages={data.pages} total={data.total} pageSize={data.page_size} onPage={setPage} /></div>}
      </Card>
    </div>
  );
}
