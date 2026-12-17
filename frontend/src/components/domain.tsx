import { ArrowDownRight, ArrowUpRight, CalendarRange, Pause, Repeat2 } from "lucide-react";
import { useState, type ReactNode } from "react";

import { PRIORITY_META, RANGE_OPTIONS, SLA_META, STATUS_META } from "@/lib/constants";
import type { Priority, SLAInfo, TicketStatus } from "@/lib/types";
import { cn, fmtDuration } from "@/lib/utils";
import { Button } from "./ui/button";
import { Input } from "./ui/form";
import { Badge } from "./ui/misc";
import { Popover, PopoverContent, PopoverTrigger, Tooltip } from "./ui/overlay";

// ------------------------------------------------------------------------ priority
/** Signal-strength glyph: more bars = more severe. Always paired with a text label. */
export function PrioritySignal({ priority, className }: { priority: Priority; className?: string }) {
  const meta = PRIORITY_META[priority];
  return (
    <span className={cn("inline-flex h-3 items-end gap-[2px]", className)} aria-hidden>
      {[1, 2, 3, 4].map((i) => (
        <span key={i} className={cn("w-[3px] rounded-[1px]", i <= meta.bars ? meta.tone : "bg-border-strong/70")} style={{ height: 3 + i * 2.25 }} />
      ))}
    </span>
  );
}

export function PriorityBadge({ priority, overridden, compact }: { priority: Priority; overridden?: boolean; compact?: boolean }) {
  const meta = PRIORITY_META[priority];
  const critical = priority === "P1";
  return (
    <Tooltip content={overridden ? "Priority manually overridden" : undefined}>
      <span className={cn("inline-flex items-center gap-1.5 whitespace-nowrap text-[12.5px] font-medium",
        critical ? "rounded-[5px] bg-critical-soft px-1.5 py-[1px] text-critical-ink" : "text-ink")}>
        <PrioritySignal priority={priority} />
        <span className="tabular">{meta.short}</span>
        {!compact && <span className={cn(critical ? "" : "text-ink-muted font-normal")}>{meta.label}</span>}
        {overridden && <span className="text-ink-subtle" aria-label="overridden">*</span>}
      </span>
    </Tooltip>
  );
}

// ------------------------------------------------------------------------ status
export function StatusBadge({ status, className }: { status: TicketStatus; className?: string }) {
  const meta = STATUS_META[status];
  return (
    <Badge className={cn(meta.chip, className)}>
      <span className={cn("size-1.5 rounded-full", meta.dot)} aria-hidden />
      {meta.label}
    </Badge>
  );
}

// ------------------------------------------------------------------------ SLA fuse
/**
 * The SLA "fuse": a thin bar that burns down as business time is consumed.
 * Remaining length = time left; colour = SLA state; ember pulses on live clocks.
 */
export function SlaFuse({ sla, className, showLabel = true, width = "w-24" }: { sla: SLAInfo; className?: string; showLabel?: boolean; width?: string }) {
  if (!sla?.status) return <span className="text-[12px] text-ink-subtle">No SLA</span>;
  const meta = SLA_META[sla.status];
  const pct = Math.min(100, Math.max(0, sla.percent_consumed ?? 0));
  const done = sla.status === "met" || (sla.status === "breached" && sla.remaining_seconds === null);
  const remainingPct = sla.status === "met" ? 100 : Math.max(0, 100 - pct);
  const live = !done && !sla.is_paused && sla.status !== "breached";
  let label: ReactNode;
  if (sla.status === "met") label = "Met";
  else if (sla.status === "paused") label = <><Pause className="size-3" /> Paused</>;
  else if (sla.status === "breached") label = sla.remaining_seconds != null && sla.remaining_seconds < 0 ? `${fmtDuration(sla.remaining_seconds)} over` : "Breached";
  else label = `${fmtDuration(sla.remaining_seconds)} left`;

  return (
    <Tooltip content={`${meta.label}${sla.percent_consumed != null ? ` · ${Math.round(sla.percent_consumed)}% of SLA used` : ""}${sla.policy_name ? ` · ${sla.policy_name}` : ""}`}>
      <span className={cn("inline-flex min-w-0 flex-col gap-1", className)}>
        {showLabel && (
          <span className={cn("inline-flex items-center gap-1 text-[12px] font-medium tabular whitespace-nowrap", meta.text)}>
            {label}
          </span>
        )}
        <span className={cn("relative h-[3px] rounded-full bg-surface-3", width)} role="meter" aria-valuemin={0} aria-valuemax={100}
          aria-valuenow={Math.round(pct)} aria-label={`SLA ${meta.label}`}>
          {sla.status === "breached" ? (
            <span className="absolute inset-0 rounded-full bg-critical" />
          ) : (
            <span className={cn("absolute inset-y-0 left-0 rounded-full", meta.bar)} style={{ width: `${remainingPct}%` }}>
              {live && <span className="fuse-ember absolute -right-[3px] -top-[2px] size-[7px] rounded-full bg-inherit ring-2 ring-surface" style={{ background: "inherit" }} />}
            </span>
          )}
        </span>
      </span>
    </Tooltip>
  );
}

export function SlaStatusLabel({ status }: { status: SLAInfo["status"] }) {
  if (!status) return <span className="text-ink-subtle">—</span>;
  const meta = SLA_META[status];
  return <Badge className={cn(meta.soft, meta.text)}>{meta.label}</Badge>;
}

export function CategoryTag({ category }: { category: { name: string; color?: string | null } }) {
  return (
    <span className="inline-flex min-w-0 items-center gap-1.5 text-[12.5px] text-ink-muted">
      <span className="size-2 shrink-0 rounded-[2px]" style={{ background: category.color ?? "var(--ink-subtle)" }} aria-hidden />
      <span className="truncate">{category.name}</span>
    </span>
  );
}

export function RecurringMark({ count }: { count: number }) {
  return (
    <Tooltip content={`Part of a recurring pattern · ${count} related tickets`}>
      <span className="inline-flex items-center gap-0.5 text-[11.5px] font-medium text-[#7a62e6] dark:text-[#b4a6f4]">
        <Repeat2 className="size-3.5" /> {count}
      </span>
    </Tooltip>
  );
}

// ------------------------------------------------------------------------ page header
export function PageHeader({ title, description, actions, children }: { title: string; description?: ReactNode; actions?: ReactNode; children?: ReactNode }) {
  return (
    <div className="mb-5 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
      <div className="min-w-0">
        <h1 className="text-[20px] font-semibold tracking-[-0.01em] text-ink">{title}</h1>
        {description && <p className="mt-1 text-[13px] text-ink-muted">{description}</p>}
        {children}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

// ------------------------------------------------------------------------ KPI tile
export function Kpi({ label, value, hint, trend, goodWhen = "up", icon, tone }: {
  label: string; value: ReactNode; hint?: ReactNode; trend?: number | null; goodWhen?: "up" | "down"; icon?: ReactNode;
  tone?: "critical" | "warning" | "default";
}) {
  // Percentages above 200% come from a near-empty previous period and mislead more than they inform.
  const hasTrend = trend !== null && trend !== undefined && Number.isFinite(trend);
  const trendText = hasTrend ? (Math.abs(trend!) > 200 ? ">200%" : `${Math.abs(trend!).toFixed(0)}%`) : "";
  const good = hasTrend && (goodWhen === "up" ? trend! >= 0 : trend! <= 0);
  return (
    <div className="flex flex-col gap-2 px-4 py-3.5">
      <div className="flex items-center justify-between gap-2 text-[12.5px] text-ink-muted">
        <span>{label}</span>
        {icon && <span className={cn("[&_svg]:size-4", tone === "critical" ? "text-critical-ink" : tone === "warning" ? "text-warning-ink" : "text-ink-subtle")}>{icon}</span>}
      </div>
      <div className="flex items-baseline gap-2">
        <span className={cn("text-[24px] font-semibold leading-none tracking-[-0.02em]", tone === "critical" && "text-critical-ink")}>{value}</span>
        {hasTrend && (
          <span className={cn("inline-flex items-center text-[11.5px] font-medium tabular", good ? "text-good-ink" : "text-critical-ink")}>
            {trend! >= 0 ? <ArrowUpRight className="size-3.5" /> : <ArrowDownRight className="size-3.5" />}
            {trendText}
          </span>
        )}
      </div>
      {hint && <div className="text-[11.5px] text-ink-subtle">{hint}</div>}
    </div>
  );
}

/** KPI strip: tiles share one card, separated by hairlines (not a row of identical cards). */
export function KpiStrip({ children, cols = 4 }: { children: ReactNode; cols?: number }) {
  return (
    <div className={cn("grid overflow-hidden rounded-[var(--radius-card)] border border-border bg-surface shadow-[var(--shadow-sm)] divide-border",
      "grid-cols-2 [&>*]:border-border [&>*:nth-child(odd)]:border-r [&>*:nth-child(n+3)]:border-t",
      cols === 4 && "lg:grid-cols-4 lg:[&>*]:border-t-0 lg:[&>*]:border-r lg:[&>*:last-child]:border-r-0",
      cols === 5 && "lg:grid-cols-5 lg:[&>*]:border-t-0 lg:[&>*]:border-r lg:[&>*:last-child]:border-r-0",
      cols === 3 && "lg:grid-cols-3 lg:[&>*]:border-t-0 lg:[&>*]:border-r lg:[&>*:last-child]:border-r-0",
    )}>
      {children}
    </div>
  );
}

// ------------------------------------------------------------------------ date range
export interface RangeValue { range: string; start?: string; end?: string }

export function DateRangeFilter({ value, onChange }: { value: RangeValue; onChange: (v: RangeValue) => void }) {
  const [open, setOpen] = useState(false);
  const [start, setStart] = useState(value.start ?? "");
  const [end, setEnd] = useState(value.end ?? "");
  const current = RANGE_OPTIONS.find((o) => o.value === value.range);
  const label = value.range === "custom" && value.start && value.end ? `${value.start} → ${value.end}` : current?.label;
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button size="md"><CalendarRange className="text-ink-subtle" />{label}</Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-64 p-1">
        {RANGE_OPTIONS.filter((o) => o.value !== "custom").map((o) => (
          <button key={o.value} type="button"
            className={cn("flex w-full items-center justify-between rounded-md px-2 py-1.5 text-left text-[13px] hover:bg-surface-2", value.range === o.value && "font-semibold")}
            onClick={() => { onChange({ range: o.value }); setOpen(false); }}>
            {o.label}{value.range === o.value && <span className="text-primary">✓</span>}
          </button>
        ))}
        <div className="mt-1 border-t border-border px-2 pb-1.5 pt-2">
          <p className="mb-1.5 text-[12px] font-medium text-ink-muted">Custom range</p>
          <div className="flex flex-col gap-1.5">
            <Input type="date" value={start} max={end || undefined} onChange={(e) => setStart(e.target.value)} aria-label="Start date" />
            <Input type="date" value={end} min={start || undefined} onChange={(e) => setEnd(e.target.value)} aria-label="End date" />
            <Button size="sm" variant="primary" disabled={!start || !end}
              onClick={() => { onChange({ range: "custom", start, end }); setOpen(false); }}>Apply range</Button>
          </div>
        </div>
      </PopoverContent>
    </Popover>
  );
}

export function rangeQuery(v: RangeValue) {
  return v.range === "custom" ? { range: "custom", start: v.start, end: v.end } : { range: v.range };
}
