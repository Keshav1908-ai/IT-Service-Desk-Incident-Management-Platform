import { useEffect, useRef } from "react";
import { useNavigate } from "react-router-dom";

function typing(e: KeyboardEvent): boolean {
  const t = e.target as HTMLElement | null;
  return !!t && (t.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(t.tagName) || t.getAttribute("role") === "combobox");
}

/**
 * Global keyboard shortcuts:
 *  Ctrl/⌘+K or "/" → command palette · C → create ticket
 *  G then D/T/M/N → dashboard / tickets / my tickets / notifications
 */
export function useShortcuts({ openPalette }: { openPalette: () => void }) {
  const navigate = useNavigate();
  const pendingG = useRef<number | null>(null);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        openPalette();
        return;
      }
      if (typing(e) || e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key === "/") {
        e.preventDefault();
        openPalette();
      } else if (pendingG.current) {
        const map: Record<string, string> = { d: "/", t: "/tickets", m: "/tickets/mine", n: "/notifications", s: "/sla" };
        const to = map[e.key.toLowerCase()];
        window.clearTimeout(pendingG.current);
        pendingG.current = null;
        if (to) navigate(to);
      } else if (e.key.toLowerCase() === "g") {
        pendingG.current = window.setTimeout(() => (pendingG.current = null), 900);
      } else if (e.key.toLowerCase() === "c") {
        navigate("/tickets/new");
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [navigate, openPalette]);
}

export const SHORTCUTS: [string, string][] = [
  ["Ctrl K or /", "Search and commands"],
  ["C", "Create a ticket"],
  ["G then D", "Go to dashboard"],
  ["G then T", "Go to tickets"],
  ["G then M", "Go to my tickets"],
  ["G then N", "Go to notifications"],
];
