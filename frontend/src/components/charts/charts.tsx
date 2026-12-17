/**
 * Chart components (Recharts). Rules applied throughout:
 * - categorical hues in fixed slot order (never cycled), status colours only for SLA / severity
 * - thin marks, 2px lines, rounded data-ends, recessive grid, one y-axis
 * - every chart has a hover tooltip and a legend when it shows ≥ 2 series
 * - a "View as table" toggle provides the non-visual alternative
 */
import { format } from "date-fns";
import { Table2 } from "lucide-react";
import { useState, type ReactNode } from "react";
import {
  Area, AreaChart, Bar, BarChart, CartesianGrid, Cell, Line, LineChart, ResponsiveContainer, Tooltip as RTooltip, XAxis, YAxis,
} from "recharts";

import { Button } from "@/components/ui/button";
import { Card, CardHeader, EmptyState } from "@/components/ui/misc";
import { cn } from "@/lib/utils";

const AXIS = { stroke: "var(--chart-axis)", tickLine: false, axisLine: false, fontSize: 11 } as const;

interface TooltipRow { name: string; value: ReactNode; color: string }

function TooltipBox({ title, rows }: { title: ReactNode; rows: TooltipRow[] }) {
  return (
    <div className="min-w-[140px] rounded-lg border border-border bg-surface px-3 py-2 text-[12px] shadow-pop">
      <div className="mb-1 font-medium text-ink">{title}</div>
      {rows.map((r) => (
        <div key={r.name} className="flex items-center justify-between gap-4 text-ink-muted">
          <span className="inline-flex items-center gap-1.5">
            <span className="size-2 rounded-full" style={{ background: r.color }} />{r.name}
          </span>
          <span className="font-medium tabular text-ink">{r.value}</span>
        </div>
      ))}
    </div>
  );
}

export function Legend({ items }: { items: { label: string; color: string }[] }) {
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px] text-ink-muted">
      {items.map((i) => (
        <span key={i.label} className="inline-flex items-center gap-1.5">
          <span className="h-[3px] w-3 rounded-full" style={{ background: i.color }} />{i.label}
        </span>
      ))}
    </div>
  );
}

/** Card wrapper with title, legend slot and a table-view toggle. */
export function ChartCard({ title, description, legend, table, children, className, action, height = 220 }: {
  title: string; description?: ReactNode; legend?: ReactNode; table?: { columns: string[]; rows: (string | number)[][] };
  children: ReactNode; className?: string; action?: ReactNode; height?: number;
}) {
  const [asTable, setAsTable] = useState(false);
  return (
    <Card className={cn("flex flex-col", className)}>
      <CardHeader title={title} description={description} action={
        <div className="flex items-center gap-1">
          {action}
          {table && (
            <Button variant="ghost" size="icon-sm" aria-pressed={asTable} aria-label={asTable ? "Show chart" : "View as table"}
              title={asTable ? "Show chart" : "View as table"} onClick={() => setAsTable((v) => !v)}
              className={asTable ? "bg-surface-2 text-ink" : ""}>
              <Table2 />
            </Button>
          )}
        </div>
      } />
      {legend && !asTable && <div className="px-4 pb-1">{legend}</div>}
      <div className="px-2 pb-3" style={{ minHeight: height }}>
        {asTable && table ? (
          <div className="max-h-[260px] overflow-auto scrollbar-thin px-2">
            <table className="w-full text-[12px]">
              <thead><tr className="text-left text-ink-subtle">{table.columns.map((c) => <th key={c} className="py-1.5 pr-3 font-medium">{c}</th>)}</tr></thead>
              <tbody className="tabular">
                {table.rows.map((r, i) => <tr key={i} className="border-t border-border">{r.map((c, j) => <td key={j} className="py-1.5 pr-3">{c}</td>)}</tr>)}
              </tbody>
            </table>
          </div>
        ) : children}
      </div>
    </Card>
  );
}

const dayLabel = (d: string) => format(new Date(d + "T00:00:00"), "d MMM");

// ------------------------------------------------------------------------ created vs resolved
export function VolumeChart({ data, height = 220 }: { data: { date: string; created: number; resolved: number }[]; height?: number }) {
  if (!data.length) return <EmptyState title="No tickets in this period" />;
  return (
    <ResponsiveContainer width="100%" height={height}>
      <AreaChart data={data} margin={{ top: 8, right: 12, left: -18, bottom: 0 }}>
        <defs>
          <linearGradient id="vol-created" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="var(--series-1)" stopOpacity={0.18} />
            <stop offset="100%" stopColor="var(--series-1)" stopOpacity={0} />
          </linearGradient>
        </defs>
        <CartesianGrid vertical={false} stroke="var(--chart-grid)" />
        <XAxis dataKey="date" tickFormatter={dayLabel} {...AXIS} minTickGap={24} />
        <YAxis allowDecimals={false} {...AXIS} width={40} />
        <RTooltip cursor={{ stroke: "var(--chart-axis)", strokeWidth: 1 }} content={({ active, payload, label }) =>
          active && payload?.length ? (
            <TooltipBox title={dayLabel(String(label))} rows={[
              { name: "Created", value: payload.find((p) => p.dataKey === "created")?.value as number, color: "var(--series-1)" },
              { name: "Resolved", value: payload.find((p) => p.dataKey === "resolved")?.value as number, color: "var(--series-3)" },
            ]} />
          ) : null} />
        <Area type="monotone" dataKey="created" stroke="var(--series-1)" strokeWidth={2} fill="url(#vol-created)" dot={false} activeDot={{ r: 4, strokeWidth: 2, stroke: "var(--surface)" }} />
        <Area type="monotone" dataKey="resolved" stroke="var(--series-3)" strokeWidth={2} fill="transparent" dot={false} activeDot={{ r: 4, strokeWidth: 2, stroke: "var(--surface)" }} />
      </AreaChart>
    </ResponsiveContainer>
  );
}
export const volumeLegend = <Legend items={[{ label: "Created", color: "var(--series-1)" }, { label: "Resolved", color: "var(--series-3)" }]} />;
export const volumeTable = (data: { date: string; created: number; resolved: number }[]) => ({
  columns: ["Date", "Created", "Resolved"], rows: data.map((d) => [dayLabel(d.date), d.created, d.resolved]),
});

// ------------------------------------------------------------------------ horizontal bars (distribution)
export function HBarList({ data, colorFor, valueLabel = "Tickets", max }: {
  data: { key: string; label: string; value: number; color?: string | null }[]; colorFor?: (key: string, i: number) => string;
  valueLabel?: string; max?: number;
}) {
  if (!data.length || data.every((d) => d.value === 0)) return <EmptyState title="Nothing to show for this period" />;
  const top = max ?? Math.max(...data.map((d) => d.value), 1);
  const total = data.reduce((s, d) => s + d.value, 0);
  return (
    <ul className="flex flex-col gap-2.5 px-2 pt-1">
      {data.map((d, i) => {
        const color = colorFor ? colorFor(d.key, i) : d.color ?? "var(--series-1)";
        return (
          <li key={d.key} className="group grid grid-cols-[minmax(90px,150px)_1fr_auto] items-center gap-3 text-[12.5px]"
            title={`${d.label}: ${d.value} ${valueLabel.toLowerCase()} (${total ? Math.round((d.value / total) * 100) : 0}%)`}>
            <span className="truncate text-ink-muted group-hover:text-ink">{d.label}</span>
            <span className="h-2 rounded-r-full bg-surface-2">
              <span className="block h-2 rounded-r-full transition-[width] duration-500" style={{ width: `${(d.value / top) * 100}%`, background: color }} />
            </span>
            <span className="w-8 text-right font-medium tabular text-ink">{d.value}</span>
          </li>
        );
      })}
    </ul>
  );
}

// ------------------------------------------------------------------------ SLA compliance line
export function ComplianceChart({ data, height = 220, target = 90 }: { data: { date: string; compliance: number | null; resolved: number; met: number }[]; height?: number; target?: number }) {
  const points = data.filter((d) => d.resolved > 0);
  if (!points.length) return <EmptyState title="No resolved tickets in this period" />;
  return (
    <ResponsiveContainer width="100%" height={height}>
      <LineChart data={data} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
        <CartesianGrid vertical={false} stroke="var(--chart-grid)" />
        <XAxis dataKey="date" tickFormatter={dayLabel} {...AXIS} minTickGap={24} />
        <YAxis domain={[0, 100]} ticks={[0, 50, 100]} tickFormatter={(v) => `${v}%`} {...AXIS} width={40} />
        <RTooltip cursor={{ stroke: "var(--chart-axis)" }} content={({ active, payload, label }) => {
          const p = payload?.[0]?.payload as { compliance: number | null; resolved: number; met: number } | undefined;
          return active && p ? <TooltipBox title={dayLabel(String(label))} rows={[
            { name: "Compliance", value: p.compliance == null ? "—" : `${p.compliance}%`, color: "var(--series-1)" },
            { name: "Met / resolved", value: `${p.met} / ${p.resolved}`, color: "var(--chart-axis)" },
          ]} /> : null;
        }} />
        <Line dataKey={() => target} stroke="var(--chart-axis)" strokeDasharray="3 4" strokeWidth={1} dot={false} activeDot={false} isAnimationActive={false} />
        <Line type="monotone" dataKey="compliance" connectNulls stroke="var(--series-1)" strokeWidth={2}
          dot={{ r: 2.5, strokeWidth: 0, fill: "var(--series-1)" }} activeDot={{ r: 4.5, strokeWidth: 2, stroke: "var(--surface)" }} />
      </LineChart>
    </ResponsiveContainer>
  );
}

// ------------------------------------------------------------------------ vertical bars
export function ColumnChart({ data, dataKey, label, color = "var(--series-1)", height = 220, valueFormat = (v: number) => String(v) }: {
  data: Record<string, unknown>[]; dataKey: string; label: string; color?: string; height?: number; valueFormat?: (v: number) => string;
}) {
  if (!data.length) return <EmptyState title="No data for this period" />;
  return (
    <ResponsiveContainer width="100%" height={height}>
      <BarChart data={data} margin={{ top: 8, right: 12, left: -18, bottom: 0 }} barCategoryGap="28%">
        <CartesianGrid vertical={false} stroke="var(--chart-grid)" />
        <XAxis dataKey="label" {...AXIS} interval={0} tick={{ fontSize: 11 }} />
        <YAxis allowDecimals={false} {...AXIS} width={40} />
        <RTooltip cursor={{ fill: "color-mix(in oklab, var(--ink) 5%, transparent)" }} content={({ active, payload, label: l }) =>
          active && payload?.length ? <TooltipBox title={String(l)} rows={[{ name: label, value: valueFormat(payload[0].value as number), color }]} /> : null} />
        <Bar dataKey={dataKey} fill={color} radius={[4, 4, 0, 0]} maxBarSize={36} />
      </BarChart>
    </ResponsiveContainer>
  );
}

// ------------------------------------------------------------------------ stacked workload bars
const PRIO_COLORS: Record<string, string> = { P1: "var(--critical)", P2: "var(--serious)", P3: "var(--warning)", P4: "var(--ink-subtle)" };
export function WorkloadChart({ data, height = 240 }: { data: { name: string; P1: number; P2: number; P3: number; P4: number }[]; height?: number }) {
  if (!data.length) return <EmptyState title="No active engineers" />;
  return (
    <ResponsiveContainer width="100%" height={height}>
      <BarChart data={data} layout="vertical" margin={{ top: 4, right: 16, left: 8, bottom: 0 }} barCategoryGap="30%">
        <CartesianGrid horizontal={false} stroke="var(--chart-grid)" />
        <XAxis type="number" allowDecimals={false} {...AXIS} />
        <YAxis type="category" dataKey="name" {...AXIS} width={110} tick={{ fontSize: 12, fill: "var(--ink-muted)" }} />
        <RTooltip cursor={{ fill: "color-mix(in oklab, var(--ink) 5%, transparent)" }} content={({ active, payload, label }) =>
          active && payload?.length ? <TooltipBox title={String(label)} rows={payload.map((p) => ({
            name: `${p.dataKey} ${({ P1: "Critical", P2: "High", P3: "Medium", P4: "Low" } as Record<string, string>)[String(p.dataKey)]}`,
            value: p.value as number, color: PRIO_COLORS[String(p.dataKey)] }))} /> : null} />
        {(["P1", "P2", "P3", "P4"] as const).map((p, i, arr) => (
          <Bar key={p} dataKey={p} stackId="a" fill={PRIO_COLORS[p]} stroke="var(--surface)" strokeWidth={1}
            radius={i === arr.length - 1 ? [0, 4, 4, 0] : 0} maxBarSize={18} />
        ))}
      </BarChart>
    </ResponsiveContainer>
  );
}
export const priorityLegend = <Legend items={[
  { label: "P1 Critical", color: "var(--critical)" }, { label: "P2 High", color: "var(--serious)" },
  { label: "P3 Medium", color: "var(--warning)" }, { label: "P4 Low", color: "var(--ink-subtle)" },
]} />;

// ------------------------------------------------------------------------ SLA health meter
export function SlaHealthBar({ counts }: { counts: Record<string, number> }) {
  const segs = [
    { key: "on_track", label: "On track", color: "var(--good)" },
    { key: "approaching", label: "Approaching", color: "var(--warning)" },
    { key: "at_risk", label: "At risk", color: "var(--serious)" },
    { key: "breached", label: "Breached", color: "var(--critical)" },
    { key: "paused", label: "Paused", color: "var(--ink-subtle)" },
  ];
  const total = segs.reduce((s, x) => s + (counts[x.key] ?? 0), 0);
  return (
    <div className="flex flex-col gap-3 px-4 pb-4">
      <div className="flex h-2.5 w-full gap-[2px] overflow-hidden rounded-full bg-surface-2" role="img"
        aria-label={segs.map((s) => `${s.label} ${counts[s.key] ?? 0}`).join(", ")}>
        {total > 0 && segs.map((s) => (counts[s.key] ?? 0) > 0 && (
          <span key={s.key} style={{ flexGrow: counts[s.key], background: s.color }} title={`${s.label}: ${counts[s.key]}`} />
        ))}
      </div>
      <dl className="grid grid-cols-[repeat(auto-fill,minmax(88px,1fr))] gap-x-3 gap-y-2">
        {segs.map((s) => (
          <div key={s.key} className="min-w-0">
            <dt className="flex items-center gap-1.5 whitespace-nowrap text-[11.5px] text-ink-muted">
              <span className="size-2 shrink-0 rounded-full" style={{ background: s.color }} />{s.label}
            </dt>
            <dd className="mt-0.5 text-[18px] font-semibold tabular">{counts[s.key] ?? 0}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

export const SliceCell = Cell;
