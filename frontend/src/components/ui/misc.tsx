import * as CheckboxPrimitive from "@radix-ui/react-checkbox";
import * as SelectPrimitive from "@radix-ui/react-select";
import * as SwitchPrimitive from "@radix-ui/react-switch";
import * as TabsPrimitive from "@radix-ui/react-tabs";
import { AlertTriangle, Check, ChevronDown, ChevronLeft, ChevronRight, Minus, RotateCw } from "lucide-react";
import type { ReactNode } from "react";

import { avatarTone, cn, initials } from "@/lib/utils";
import { Button } from "./button";
import { Tooltip } from "./overlay";

// ------------------------------------------------------------------------ card
export function Card({ className, children, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div className={cn("rounded-[var(--radius-card)] border border-border bg-surface shadow-[var(--shadow-sm)]", className)} {...props}>
      {children}
    </div>
  );
}
export function CardHeader({ title, description, action, className }: { title: ReactNode; description?: ReactNode; action?: ReactNode; className?: string }) {
  return (
    <div className={cn("flex items-start justify-between gap-3 px-4 pt-3.5 pb-2", className)}>
      <div className="min-w-0">
        <h3 className="text-[13.5px] font-semibold text-ink">{title}</h3>
        {description && <p className="mt-0.5 text-[12px] text-ink-subtle">{description}</p>}
      </div>
      {action}
    </div>
  );
}

// ------------------------------------------------------------------------ badge
export function Badge({ className, children, ...props }: React.HTMLAttributes<HTMLSpanElement>) {
  return (
    <span className={cn("inline-flex items-center gap-1 rounded-[5px] px-1.5 py-[1px] text-[11.5px] font-medium leading-[18px] whitespace-nowrap", className)} {...props}>
      {children}
    </span>
  );
}

// ------------------------------------------------------------------------ avatar
export function Avatar({ name, id, size = 24, className }: { name?: string | null; id?: number | null; size?: number; className?: string }) {
  return (
    <span
      className={cn("inline-flex shrink-0 items-center justify-center rounded-full font-semibold", avatarTone(id), className)}
      style={{ width: size, height: size, fontSize: Math.max(9, size * 0.38) }}
      aria-hidden
    >
      {initials(name)}
    </span>
  );
}

export function UserChip({ user, empty = "Unassigned", size = 20 }: { user?: { id: number; full_name: string } | null; empty?: string; size?: number }) {
  if (!user) return <span className="text-ink-subtle italic text-[12.5px]">{empty}</span>;
  return (
    <span className="inline-flex min-w-0 items-center gap-1.5">
      <Avatar name={user.full_name} id={user.id} size={size} />
      <span className="truncate">{user.full_name}</span>
    </span>
  );
}

// ------------------------------------------------------------------------ skeleton / states
export function Skeleton({ className }: { className?: string }) {
  return <div className={cn("skeleton rounded-md", className)} />;
}

export function EmptyState({ icon, title, description, action, className }: {
  icon?: ReactNode; title: string; description?: ReactNode; action?: ReactNode; className?: string;
}) {
  return (
    <div className={cn("flex flex-col items-center justify-center px-6 py-12 text-center", className)}>
      {icon && <div className="mb-3 flex size-10 items-center justify-center rounded-full bg-surface-2 text-ink-subtle [&_svg]:size-5">{icon}</div>}
      <p className="text-[13.5px] font-medium text-ink">{title}</p>
      {description && <p className="mt-1 max-w-sm text-[12.5px] text-ink-muted">{description}</p>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export function ErrorState({ message, onRetry, className }: { message: string; onRetry?: () => void; className?: string }) {
  return (
    <div className={cn("flex flex-col items-center justify-center px-6 py-10 text-center", className)} role="alert">
      <div className="mb-3 flex size-10 items-center justify-center rounded-full bg-critical-soft text-critical-ink"><AlertTriangle className="size-5" /></div>
      <p className="text-[13.5px] font-medium">Couldn't load this</p>
      <p className="mt-1 max-w-sm text-[12.5px] text-ink-muted">{message}</p>
      {onRetry && <Button className="mt-4" size="sm" onClick={onRetry}><RotateCw /> Try again</Button>}
    </div>
  );
}

// ------------------------------------------------------------------------ select (Radix)
export interface Option { value: string; label: ReactNode }
export function Select({ value, onValueChange, options, placeholder, className, id, disabled, "aria-invalid": invalid }: {
  value?: string; onValueChange: (v: string) => void; options: Option[]; placeholder?: string; className?: string; id?: string;
  disabled?: boolean; "aria-invalid"?: boolean;
}) {
  return (
    <SelectPrimitive.Root value={value || undefined} onValueChange={onValueChange} disabled={disabled}>
      <SelectPrimitive.Trigger id={id} aria-invalid={invalid}
        className={cn("flex h-8 w-full items-center justify-between gap-2 rounded-md border border-border bg-surface px-2.5 text-[13px] text-ink shadow-[0_1px_2px_rgb(13_22_38/0.03)] outline-none focus:border-ring focus:ring-3 focus:ring-ring/15 data-[placeholder]:text-ink-subtle aria-[invalid=true]:border-critical disabled:opacity-60", className)}>
        <SelectPrimitive.Value placeholder={placeholder} />
        <SelectPrimitive.Icon><ChevronDown className="size-3.5 text-ink-subtle" /></SelectPrimitive.Icon>
      </SelectPrimitive.Trigger>
      <SelectPrimitive.Portal>
        <SelectPrimitive.Content position="popper" sideOffset={4}
          className="z-[70] max-h-72 min-w-[var(--radix-select-trigger-width)] overflow-hidden rounded-lg border border-border bg-surface shadow-pop">
          <SelectPrimitive.Viewport className="p-1">
            {options.map((o) => (
              <SelectPrimitive.Item key={o.value} value={o.value}
                className="relative flex cursor-default select-none items-center rounded-md py-1.5 pl-7 pr-2 text-[13px] outline-none data-[highlighted]:bg-surface-2">
                <SelectPrimitive.ItemIndicator className="absolute left-2"><Check className="size-3.5" /></SelectPrimitive.ItemIndicator>
                <SelectPrimitive.ItemText>{o.label}</SelectPrimitive.ItemText>
              </SelectPrimitive.Item>
            ))}
          </SelectPrimitive.Viewport>
        </SelectPrimitive.Content>
      </SelectPrimitive.Portal>
    </SelectPrimitive.Root>
  );
}

// ------------------------------------------------------------------------ checkbox / switch
export function Checkbox({ checked, onCheckedChange, indeterminate, ...props }: {
  checked: boolean; onCheckedChange: (v: boolean) => void; indeterminate?: boolean; "aria-label"?: string; id?: string;
}) {
  return (
    <CheckboxPrimitive.Root
      checked={indeterminate ? "indeterminate" : checked}
      onCheckedChange={(v) => onCheckedChange(v === true)}
      onClick={(e) => e.stopPropagation()}
      className="flex size-4 shrink-0 items-center justify-center rounded-[4px] border border-border-strong bg-surface data-[state=checked]:border-primary data-[state=checked]:bg-primary data-[state=indeterminate]:border-primary data-[state=indeterminate]:bg-primary text-primary-ink"
      {...props}
    >
      <CheckboxPrimitive.Indicator>{indeterminate ? <Minus className="size-3" /> : <Check className="size-3" strokeWidth={3} />}</CheckboxPrimitive.Indicator>
    </CheckboxPrimitive.Root>
  );
}

export function Switch({ checked, onCheckedChange, disabled, ...props }: {
  checked: boolean; onCheckedChange: (v: boolean) => void; disabled?: boolean; "aria-label"?: string; id?: string;
}) {
  return (
    <SwitchPrimitive.Root checked={checked} onCheckedChange={onCheckedChange} disabled={disabled}
      className="relative h-[18px] w-8 shrink-0 rounded-full bg-border-strong transition-colors data-[state=checked]:bg-primary disabled:opacity-50" {...props}>
      <SwitchPrimitive.Thumb className="block size-3.5 translate-x-0.5 rounded-full bg-white shadow transition-transform data-[state=checked]:translate-x-[16px]" />
    </SwitchPrimitive.Root>
  );
}

// ------------------------------------------------------------------------ tabs
export const Tabs = TabsPrimitive.Root;
export const TabsContent = TabsPrimitive.Content;
export function TabsList({ className, ...props }: TabsPrimitive.TabsListProps) {
  return <TabsPrimitive.List className={cn("flex items-center gap-4 border-b border-border", className)} {...props} />;
}
export function TabsTrigger({ className, ...props }: TabsPrimitive.TabsTriggerProps) {
  return (
    <TabsPrimitive.Trigger
      className={cn("-mb-px flex items-center gap-1.5 border-b-2 border-transparent pb-2 pt-1 text-[13px] font-medium text-ink-muted hover:text-ink data-[state=active]:border-primary data-[state=active]:text-ink", className)}
      {...props}
    />
  );
}

// ------------------------------------------------------------------------ segmented control
export function Segmented<T extends string>({ value, onChange, options, size = "md", label }: {
  value: T; onChange: (v: T) => void; options: { value: T; label: ReactNode; icon?: ReactNode; title?: string }[]; size?: "sm" | "md"; label?: string;
}) {
  return (
    <div className="inline-flex rounded-md border border-border bg-surface-2 p-0.5" role="radiogroup" aria-label={label}>
      {options.map((o) => (
        <Tooltip key={o.value} content={o.title}>
          <button type="button" role="radio" aria-checked={value === o.value} onClick={() => onChange(o.value)}
            className={cn("inline-flex items-center gap-1.5 rounded-[5px] font-medium text-ink-muted transition-colors [&_svg]:size-3.5",
              size === "sm" ? "h-6 px-2 text-[12px]" : "h-7 px-2.5 text-[12.5px]",
              value === o.value ? "bg-surface text-ink shadow-[0_1px_2px_rgb(13_22_38/0.1)]" : "hover:text-ink")}>
            {o.icon}{o.label}
          </button>
        </Tooltip>
      ))}
    </div>
  );
}

// ------------------------------------------------------------------------ pagination
export function Pagination({ page, pages, total, pageSize, onPage }: { page: number; pages: number; total: number; pageSize: number; onPage: (p: number) => void }) {
  const from = total === 0 ? 0 : (page - 1) * pageSize + 1;
  const to = Math.min(total, page * pageSize);
  return (
    <div className="flex items-center justify-between gap-3 px-4 py-2.5 text-[12.5px] text-ink-muted">
      <span className="tabular">{from}–{to} of {total}</span>
      <div className="flex items-center gap-1">
        <Button variant="ghost" size="icon-sm" disabled={page <= 1} onClick={() => onPage(page - 1)} aria-label="Previous page"><ChevronLeft /></Button>
        <span className="tabular px-1">Page {page} of {pages}</span>
        <Button variant="ghost" size="icon-sm" disabled={page >= pages} onClick={() => onPage(page + 1)} aria-label="Next page"><ChevronRight /></Button>
      </div>
    </div>
  );
}

export function Kbd({ children }: { children: ReactNode }) {
  return <kbd className="inline-flex h-[18px] min-w-[18px] items-center justify-center rounded border border-border bg-surface-2 px-1 font-sans text-[10.5px] font-medium text-ink-muted">{children}</kbd>;
}
