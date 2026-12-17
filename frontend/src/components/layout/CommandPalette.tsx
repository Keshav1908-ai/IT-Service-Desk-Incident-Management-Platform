import * as DialogPrimitive from "@radix-ui/react-dialog";
import { useQuery } from "@tanstack/react-query";
import { Command } from "cmdk";
import { CornerDownLeft, Moon, Repeat2, Search, Sun, Ticket, UserRound } from "lucide-react";
import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";

import { PriorityBadge, StatusBadge } from "@/components/domain";
import { Kbd } from "@/components/ui/misc";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { useTheme } from "@/lib/theme";
import type { Priority, TicketStatus } from "@/lib/types";
import { visibleNav } from "./nav";
import { SHORTCUTS } from "./shortcuts";

interface SearchResult {
  tickets: { id: number; ticket_number: string; title: string; status: TicketStatus; priority: Priority }[];
  users: { id: number; full_name: string; email: string; role: string }[];
  recurring: { id: number; title: string; occurrence_count: number }[];
}

function useDebounced<T>(value: T, ms = 200): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

const itemCls = "flex cursor-default items-center gap-2.5 rounded-md px-2.5 py-2 text-[13px] text-ink data-[selected=true]:bg-surface-2 [&_svg]:size-4 [&_svg]:text-ink-subtle";

export function CommandPalette({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const [q, setQ] = useState("");
  const debounced = useDebounced(q.trim());
  const navigate = useNavigate();
  const { canAny } = useAuth();
  const { resolved, setTheme } = useTheme();
  const { data, isFetching } = useQuery({
    queryKey: ["search", debounced],
    queryFn: () => api.get<SearchResult>("/search", { q: debounced }),
    enabled: open && debounced.length > 0,
    staleTime: 10_000,
  });

  const [selected, setSelected] = useState("");
  useEffect(() => { if (!open) setQ(""); }, [open]);
  // Results arrive asynchronously; highlight the first one so Enter opens it.
  useEffect(() => {
    if (!debounced) return;
    const first = data?.tickets[0] ? `t-${data.tickets[0].id}` : data?.users[0] ? `u-${data.users[0].id}` : data?.recurring[0] ? `r-${data.recurring[0].id}` : "";
    setSelected(first);
  }, [data, debounced]);
  const go = (to: string) => { onOpenChange(false); navigate(to); };
  const pages = visibleNav(canAny).flatMap((s) => s.items);

  return (
    <DialogPrimitive.Root open={open} onOpenChange={onOpenChange}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-[#0c1626]/40 backdrop-blur-[2px]" />
        <DialogPrimitive.Content className="fixed left-1/2 top-[14vh] z-50 w-[calc(100vw-2rem)] max-w-xl -translate-x-1/2 overflow-hidden rounded-xl border border-border bg-surface shadow-pop">
          <DialogPrimitive.Title className="sr-only">Search and commands</DialogPrimitive.Title>
          <DialogPrimitive.Description className="sr-only">Search tickets, people and pages</DialogPrimitive.Description>
          <Command shouldFilter={false} loop label="Search and commands" value={selected} onValueChange={setSelected}>
            <div className="flex items-center gap-2 border-b border-border px-3.5">
              <Search className="size-4 text-ink-subtle" />
              <Command.Input value={q} onValueChange={setQ} autoFocus placeholder="Search tickets by number or title, people, pages…"
                className="h-12 flex-1 bg-transparent text-[14px] outline-none placeholder:text-ink-subtle" />
              {isFetching && <span className="text-[11.5px] text-ink-subtle">Searching…</span>}
            </div>
            <Command.List className="max-h-[52vh] overflow-y-auto scrollbar-thin p-1.5">
              {debounced && !isFetching && data && !data.tickets.length && !data.users.length && !data.recurring.length && (
                <Command.Empty className="px-3 py-8 text-center text-[13px] text-ink-muted">No matches for “{debounced}”.</Command.Empty>
              )}
              {data?.tickets.length ? (
                <Command.Group heading="Tickets" className="[&_[cmdk-group-heading]]:px-2.5 [&_[cmdk-group-heading]]:py-1.5 [&_[cmdk-group-heading]]:text-[11.5px] [&_[cmdk-group-heading]]:text-ink-subtle">
                  {data.tickets.map((t) => (
                    <Command.Item key={t.id} value={`t-${t.id}`} onSelect={() => go(`/tickets/${t.id}`)} className={itemCls}>
                      <Ticket />
                      <span className="w-[104px] shrink-0 font-medium tabular text-ink-muted">{t.ticket_number}</span>
                      <span className="min-w-0 flex-1 truncate">{t.title}</span>
                      <PriorityBadge priority={t.priority} compact />
                      <StatusBadge status={t.status} />
                    </Command.Item>
                  ))}
                </Command.Group>
              ) : null}
              {data?.users.length ? (
                <Command.Group heading="People" className="[&_[cmdk-group-heading]]:px-2.5 [&_[cmdk-group-heading]]:py-1.5 [&_[cmdk-group-heading]]:text-[11.5px] [&_[cmdk-group-heading]]:text-ink-subtle">
                  {data.users.map((u) => (
                    <Command.Item key={u.id} value={`u-${u.id}`} onSelect={() => go(`/admin/users?q=${encodeURIComponent(u.email)}`)} className={itemCls}>
                      <UserRound /><span className="flex-1">{u.full_name}</span><span className="text-[12px] text-ink-subtle">{u.email}</span>
                    </Command.Item>
                  ))}
                </Command.Group>
              ) : null}
              {data?.recurring.length ? (
                <Command.Group heading="Recurring patterns" className="[&_[cmdk-group-heading]]:px-2.5 [&_[cmdk-group-heading]]:py-1.5 [&_[cmdk-group-heading]]:text-[11.5px] [&_[cmdk-group-heading]]:text-ink-subtle">
                  {data.recurring.map((r) => (
                    <Command.Item key={r.id} value={`r-${r.id}`} onSelect={() => go(`/recurring?id=${r.id}`)} className={itemCls}>
                      <Repeat2 /><span className="flex-1 truncate">{r.title}</span><span className="text-[12px] text-ink-subtle">{r.occurrence_count} tickets</span>
                    </Command.Item>
                  ))}
                </Command.Group>
              ) : null}
              {!debounced && (
                <>
                  <Command.Group heading="Go to" className="[&_[cmdk-group-heading]]:px-2.5 [&_[cmdk-group-heading]]:py-1.5 [&_[cmdk-group-heading]]:text-[11.5px] [&_[cmdk-group-heading]]:text-ink-subtle">
                    {pages.map((p) => (
                      <Command.Item key={p.to} value={p.to} onSelect={() => go(p.to)} className={itemCls}>
                        <p.icon /><span className="flex-1">{p.label}</span>
                        {p.shortcut && <span className="flex gap-1">{p.shortcut.split(" ").map((k) => <Kbd key={k}>{k}</Kbd>)}</span>}
                      </Command.Item>
                    ))}
                  </Command.Group>
                  <Command.Group heading="Preferences" className="[&_[cmdk-group-heading]]:px-2.5 [&_[cmdk-group-heading]]:py-1.5 [&_[cmdk-group-heading]]:text-[11.5px] [&_[cmdk-group-heading]]:text-ink-subtle">
                    <Command.Item value="theme" onSelect={() => { setTheme(resolved === "dark" ? "light" : "dark"); onOpenChange(false); }} className={itemCls}>
                      {resolved === "dark" ? <Sun /> : <Moon />} Switch to {resolved === "dark" ? "light" : "dark"} theme
                    </Command.Item>
                  </Command.Group>
                </>
              )}
            </Command.List>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-border px-3.5 py-2 text-[11.5px] text-ink-subtle">
              <span className="inline-flex items-center gap-1"><CornerDownLeft className="size-3" /> open</span>
              {SHORTCUTS.slice(1, 4).map(([k, d]) => <span key={k}><span className="font-medium text-ink-muted">{k}</span> {d.toLowerCase()}</span>)}
            </div>
          </Command>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
