import { clsx, type ClassValue } from "clsx";
import { format, formatDistanceToNowStrict, isToday, isYesterday } from "date-fns";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

export function initials(name?: string | null): string {
  if (!name) return "?";
  const parts = name.trim().split(/\s+/);
  return ((parts[0]?.[0] ?? "") + (parts.length > 1 ? parts[parts.length - 1][0] : "")).toUpperCase();
}

/** Deterministic avatar hue per user — muted so avatars never compete with status colour. */
const AVATAR_TONES = [
  "bg-[#dbe7f5] text-[#1d4f8a] dark:bg-[#17304f] dark:text-[#9cc3ef]",
  "bg-[#e3efe6] text-[#24603a] dark:bg-[#15321f] dark:text-[#93d1a8]",
  "bg-[#efe6f4] text-[#5b2f78] dark:bg-[#2c1c3a] dark:text-[#cfaee6]",
  "bg-[#f4ebdf] text-[#77461a] dark:bg-[#36251a] dark:text-[#e5bd93]",
  "bg-[#e0eff1] text-[#1f5d67] dark:bg-[#123238] dark:text-[#8fcfd9]",
  "bg-[#f1e4e6] text-[#7a2c3b] dark:bg-[#3a1a21] dark:text-[#e7a8b4]",
];
export function avatarTone(id?: number | null): string {
  return AVATAR_TONES[Math.abs(id ?? 0) % AVATAR_TONES.length];
}

export function fmtDateTime(iso?: string | null): string {
  if (!iso) return "—";
  return format(new Date(iso), "d MMM yyyy, HH:mm");
}

export function fmtDate(iso?: string | null): string {
  if (!iso) return "—";
  return format(new Date(iso), "d MMM yyyy");
}

export function fmtRelative(iso?: string | null): string {
  if (!iso) return "—";
  const d = new Date(iso);
  const diff = Date.now() - d.getTime();
  if (diff < 45_000 && diff > -45_000) return "just now";
  return formatDistanceToNowStrict(d, { addSuffix: true });
}

export function fmtDayLabel(iso: string): string {
  const d = new Date(iso);
  if (isToday(d)) return "Today";
  if (isYesterday(d)) return "Yesterday";
  return format(d, "EEEE, d MMM");
}

/** Compact duration like "2h 15m", "3d 4h", "45m". */
export function fmtDuration(seconds: number | null | undefined): string {
  if (seconds === null || seconds === undefined) return "—";
  const s = Math.abs(Math.round(seconds));
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (d > 0) return h ? `${d}d ${h}h` : `${d}d`;
  if (h > 0) return m ? `${h}h ${m}m` : `${h}h`;
  return `${Math.max(m, s > 0 ? 1 : 0)}m`;
}

export function fmtMinutes(min: number | null | undefined): string {
  if (min === null || min === undefined) return "—";
  return fmtDuration(min * 60);
}

export function fmtPct(v: number | null | undefined, digits = 1): string {
  if (v === null || v === undefined) return "—";
  return `${v.toFixed(digits).replace(/\.0$/, "")}%`;
}

export function fmtBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

export function fmtNumber(n: number | null | undefined): string {
  if (n === null || n === undefined) return "—";
  return new Intl.NumberFormat().format(n);
}

export function greeting(): string {
  const h = new Date().getHours();
  if (h < 12) return "Good morning";
  if (h < 18) return "Good afternoon";
  return "Good evening";
}

export function firstName(full?: string): string {
  return full?.split(" ")[0] ?? "";
}
