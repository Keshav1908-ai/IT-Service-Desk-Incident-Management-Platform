import { Check, ChevronDown, X } from "lucide-react";
import { useState, type ReactNode } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/form";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/overlay";
import { cn } from "@/lib/utils";

export interface FilterOption { value: string; label: ReactNode; search?: string }

/** Multi-select filter chip. Shows the selection count when active; clearing is one click. */
export function FilterPopover({ label, options, value, onChange, searchable }: {
  label: string; options: FilterOption[]; value: string[]; onChange: (v: string[]) => void; searchable?: boolean;
}) {
  const [q, setQ] = useState("");
  const active = value.length > 0;
  const shown = searchable && q ? options.filter((o) => (o.search ?? String(o.label)).toLowerCase().includes(q.toLowerCase())) : options;
  const toggle = (v: string) => onChange(value.includes(v) ? value.filter((x) => x !== v) : [...value, v]);
  const summary = value.length === 1 ? options.find((o) => o.value === value[0])?.label : `${value.length} selected`;

  return (
    <Popover onOpenChange={(o) => !o && setQ("")}>
      <div className={cn("inline-flex h-8 items-center rounded-md border text-[12.5px] transition-colors",
        active ? "border-primary/40 bg-primary-soft text-ink" : "border-dashed border-border-strong text-ink-muted hover:text-ink hover:bg-surface")}>
        <PopoverTrigger asChild>
          <button type="button" className="inline-flex h-full items-center gap-1.5 pl-2.5 pr-2 font-medium" aria-label={`Filter by ${label}`}>
            {label}
            {active && <span className="max-w-[140px] truncate font-normal text-ink-muted">: {summary}</span>}
            {!active && <ChevronDown className="size-3.5" />}
          </button>
        </PopoverTrigger>
        {active && (
          <button type="button" onClick={() => onChange([])} className="mr-1 rounded p-0.5 text-ink-subtle hover:text-ink" aria-label={`Clear ${label} filter`}>
            <X className="size-3.5" />
          </button>
        )}
      </div>
      <PopoverContent className="w-60 p-1">
        {searchable && <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder={`Search ${label.toLowerCase()}…`} className="mb-1" autoFocus />}
        <div className="max-h-64 overflow-y-auto scrollbar-thin" role="listbox" aria-multiselectable aria-label={label}>
          {shown.map((o) => {
            const on = value.includes(o.value);
            return (
              <button key={o.value} type="button" role="option" aria-selected={on} onClick={() => toggle(o.value)}
                className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-[13px] hover:bg-surface-2">
                <span className={cn("flex size-4 items-center justify-center rounded-[4px] border", on ? "border-primary bg-primary text-primary-ink" : "border-border-strong")}>
                  {on && <Check className="size-3" strokeWidth={3} />}
                </span>
                <span className="min-w-0 flex-1 truncate">{o.label}</span>
              </button>
            );
          })}
          {!shown.length && <p className="px-2 py-3 text-center text-[12.5px] text-ink-subtle">No matches</p>}
        </div>
        {active && (
          <div className="mt-1 border-t border-border pt-1">
            <Button variant="ghost" size="sm" className="w-full" onClick={() => onChange([])}>Clear selection</Button>
          </div>
        )}
      </PopoverContent>
    </Popover>
  );
}
