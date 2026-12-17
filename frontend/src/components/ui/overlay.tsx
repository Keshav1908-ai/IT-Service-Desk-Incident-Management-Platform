/** Dialog, sheet (drawer), alert dialog, popover, dropdown menu and tooltip primitives. */
import * as AlertPrimitive from "@radix-ui/react-alert-dialog";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import * as DropdownPrimitive from "@radix-ui/react-dropdown-menu";
import * as PopoverPrimitive from "@radix-ui/react-popover";
import * as TooltipPrimitive from "@radix-ui/react-tooltip";
import { Check, X } from "lucide-react";
import { useState, type ReactNode } from "react";

import { cn } from "@/lib/utils";
import { Button } from "./button";

const overlay = "fixed inset-0 z-50 bg-[#0c1626]/40 backdrop-blur-[2px] data-[state=open]:animate-in data-[state=open]:fade-in-0";

// ------------------------------------------------------------------------ dialog
export const Dialog = DialogPrimitive.Root;
export const DialogTrigger = DialogPrimitive.Trigger;
export const DialogClose = DialogPrimitive.Close;

export function DialogContent({ className, children, title, description, wide }: {
  className?: string; children: ReactNode; title: string; description?: ReactNode; wide?: boolean;
}) {
  return (
    <DialogPrimitive.Portal>
      <DialogPrimitive.Overlay className={overlay} />
      <DialogPrimitive.Content
        className={cn(
          "fixed left-1/2 top-[12vh] z-50 w-[calc(100vw-2rem)] -translate-x-1/2 rounded-xl border border-border bg-surface shadow-pop outline-none",
          wide ? "max-w-2xl" : "max-w-md",
          "max-h-[80vh] flex flex-col",
          className,
        )}
      >
        <div className="flex items-start justify-between gap-4 px-5 pt-4 pb-3">
          <div>
            <DialogPrimitive.Title className="text-[15px] font-semibold text-ink">{title}</DialogPrimitive.Title>
            {description ? (
              <DialogPrimitive.Description className="mt-0.5 text-[12.5px] text-ink-muted">{description}</DialogPrimitive.Description>
            ) : (
              <DialogPrimitive.Description className="sr-only">{title}</DialogPrimitive.Description>
            )}
          </div>
          <DialogPrimitive.Close asChild>
            <Button variant="ghost" size="icon-sm" aria-label="Close"><X /></Button>
          </DialogPrimitive.Close>
        </div>
        <div className="overflow-y-auto scrollbar-thin px-5 pb-5">{children}</div>
      </DialogPrimitive.Content>
    </DialogPrimitive.Portal>
  );
}

export function DialogFooter({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cn("mt-5 flex items-center justify-end gap-2", className)}>{children}</div>;
}

// ------------------------------------------------------------------------ sheet (side drawer)
export function Sheet({ open, onOpenChange, title, description, children, width = "max-w-xl" }: {
  open: boolean; onOpenChange: (o: boolean) => void; title: string; description?: ReactNode; children: ReactNode; width?: string;
}) {
  return (
    <DialogPrimitive.Root open={open} onOpenChange={onOpenChange}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className={overlay} />
        <DialogPrimitive.Content className={cn("fixed inset-y-0 right-0 z-50 flex w-full flex-col border-l border-border bg-surface shadow-pop outline-none", width)}>
          <div className="flex items-start justify-between gap-4 border-b border-border px-5 py-4">
            <div className="min-w-0">
              <DialogPrimitive.Title className="text-[15px] font-semibold text-ink truncate">{title}</DialogPrimitive.Title>
              <DialogPrimitive.Description className={description ? "mt-0.5 text-[12.5px] text-ink-muted" : "sr-only"}>
                {description ?? title}
              </DialogPrimitive.Description>
            </div>
            <DialogPrimitive.Close asChild>
              <Button variant="ghost" size="icon-sm" aria-label="Close"><X /></Button>
            </DialogPrimitive.Close>
          </div>
          <div className="flex-1 overflow-y-auto scrollbar-thin px-5 py-4">{children}</div>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}

// ------------------------------------------------------------------------ confirm
export function ConfirmDialog({ open, onOpenChange, title, description, confirmLabel, destructive, onConfirm, loading }: {
  open: boolean; onOpenChange: (o: boolean) => void; title: string; description: ReactNode; confirmLabel: string;
  destructive?: boolean; onConfirm: () => void; loading?: boolean;
}) {
  return (
    <AlertPrimitive.Root open={open} onOpenChange={onOpenChange}>
      <AlertPrimitive.Portal>
        <AlertPrimitive.Overlay className={overlay} />
        <AlertPrimitive.Content className="fixed left-1/2 top-[20vh] z-50 w-[calc(100vw-2rem)] max-w-sm -translate-x-1/2 rounded-xl border border-border bg-surface p-5 shadow-pop">
          <AlertPrimitive.Title className="text-[15px] font-semibold">{title}</AlertPrimitive.Title>
          <AlertPrimitive.Description className="mt-1.5 text-[13px] text-ink-muted">{description}</AlertPrimitive.Description>
          <div className="mt-5 flex justify-end gap-2">
            <AlertPrimitive.Cancel asChild><Button>Cancel</Button></AlertPrimitive.Cancel>
            <Button variant={destructive ? "danger" : "primary"} loading={loading} onClick={onConfirm}>{confirmLabel}</Button>
          </div>
        </AlertPrimitive.Content>
      </AlertPrimitive.Portal>
    </AlertPrimitive.Root>
  );
}

export function useConfirm() {
  const [state, setState] = useState<{ open: boolean; resolve?: (v: boolean) => void; title: string; description: ReactNode; confirmLabel: string; destructive?: boolean }>({
    open: false, title: "", description: "", confirmLabel: "Confirm",
  });
  const confirm = (opts: { title: string; description: ReactNode; confirmLabel: string; destructive?: boolean }) =>
    new Promise<boolean>((resolve) => setState({ ...opts, open: true, resolve }));
  const element = (
    <ConfirmDialog
      open={state.open}
      onOpenChange={(o) => { if (!o) { state.resolve?.(false); setState((s) => ({ ...s, open: false })); } }}
      title={state.title} description={state.description} confirmLabel={state.confirmLabel} destructive={state.destructive}
      onConfirm={() => { state.resolve?.(true); setState((s) => ({ ...s, open: false })); }}
    />
  );
  return { confirm, element };
}

// ------------------------------------------------------------------------ popover
export const Popover = PopoverPrimitive.Root;
export const PopoverTrigger = PopoverPrimitive.Trigger;
export function PopoverContent({ className, align = "start", children, ...props }: PopoverPrimitive.PopoverContentProps) {
  return (
    <PopoverPrimitive.Portal>
      <PopoverPrimitive.Content align={align} sideOffset={6}
        className={cn("z-50 rounded-lg border border-border bg-surface p-2 shadow-pop outline-none", className)} {...props}>
        {children}
      </PopoverPrimitive.Content>
    </PopoverPrimitive.Portal>
  );
}

// ------------------------------------------------------------------------ dropdown
export const DropdownMenu = DropdownPrimitive.Root;
export const DropdownMenuTrigger = DropdownPrimitive.Trigger;
export function DropdownMenuContent({ className, align = "end", ...props }: DropdownPrimitive.DropdownMenuContentProps) {
  return (
    <DropdownPrimitive.Portal>
      <DropdownPrimitive.Content align={align} sideOffset={6}
        className={cn("z-50 min-w-[180px] rounded-lg border border-border bg-surface p-1 shadow-pop", className)} {...props} />
    </DropdownPrimitive.Portal>
  );
}
export function DropdownMenuItem({ className, destructive, ...props }: DropdownPrimitive.DropdownMenuItemProps & { destructive?: boolean }) {
  return (
    <DropdownPrimitive.Item
      className={cn("flex cursor-default select-none items-center gap-2 rounded-md px-2 py-1.5 text-[13px] outline-none data-[highlighted]:bg-surface-2 data-[disabled]:opacity-50 [&_svg]:size-4 [&_svg]:text-ink-subtle",
        destructive && "text-critical-ink [&_svg]:text-critical-ink", className)} {...props} />
  );
}
export function DropdownMenuCheckboxItem({ className, children, ...props }: DropdownPrimitive.DropdownMenuCheckboxItemProps) {
  return (
    <DropdownPrimitive.CheckboxItem
      className={cn("relative flex cursor-default select-none items-center rounded-md py-1.5 pl-7 pr-2 text-[13px] outline-none data-[highlighted]:bg-surface-2", className)} {...props}>
      <DropdownPrimitive.ItemIndicator className="absolute left-2"><Check className="size-3.5" /></DropdownPrimitive.ItemIndicator>
      {children}
    </DropdownPrimitive.CheckboxItem>
  );
}
export const DropdownMenuSeparator = () => <DropdownPrimitive.Separator className="my-1 h-px bg-border" />;
export const DropdownMenuLabel = ({ children }: { children: ReactNode }) => (
  <DropdownPrimitive.Label className="px-2 py-1.5 text-[11.5px] font-medium text-ink-subtle">{children}</DropdownPrimitive.Label>
);

// ------------------------------------------------------------------------ tooltip
export const TooltipProvider = TooltipPrimitive.Provider;
export function Tooltip({ content, children, side = "top" }: { content: ReactNode; children: ReactNode; side?: "top" | "right" | "bottom" | "left" }) {
  if (!content) return <>{children}</>;
  return (
    <TooltipPrimitive.Root>
      <TooltipPrimitive.Trigger asChild>{children}</TooltipPrimitive.Trigger>
      <TooltipPrimitive.Portal>
        <TooltipPrimitive.Content side={side} sideOffset={6}
          className="z-[60] max-w-xs rounded-md bg-[#0c1626] px-2 py-1 text-[12px] text-white shadow-pop dark:bg-[#e6ebf2] dark:text-[#0c1626]">
          {content}
        </TooltipPrimitive.Content>
      </TooltipPrimitive.Portal>
    </TooltipPrimitive.Root>
  );
}
