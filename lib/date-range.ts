/**
 * Date-range filter for staff reports (requested by the client, Week 5).
 * Dates are calendar days in Malaysia time; "to" includes the whole day.
 */

export type RangePreset = "all" | "7d" | "30d" | "month" | "lastMonth" | "custom";

export type DateRange = { preset: RangePreset; from: string; to: string }; // from/to: "YYYY-MM-DD" or ""

export const ALL_DATES: DateRange = { preset: "all", from: "", to: "" };

export const RANGE_PRESETS: { id: RangePreset; label: string }[] = [
  { id: "all", label: "Any date" },
  { id: "7d", label: "Last 7 days" },
  { id: "30d", label: "Last 30 days" },
  { id: "month", label: "This month" },
  { id: "lastMonth", label: "Last month" },
  { id: "custom", label: "Custom range…" },
];

const TZ_OFFSET_MS = 8 * 3600000; // Asia/Kuala_Lumpur, no daylight saving

/** "YYYY-MM-DD" for the Malaysian calendar day of a timestamp. */
export function dayKey(ms: number): string {
  return new Date(ms + TZ_OFFSET_MS).toISOString().slice(0, 10);
}

function shiftDays(key: string, days: number): string {
  const d = new Date(key + "T00:00:00Z");
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** Resolve a preset to concrete from/to days (both inclusive). */
export function resolveRange(range: DateRange, now = Date.now()): { from: string; to: string } {
  const today = dayKey(now);
  switch (range.preset) {
    case "7d":
      return { from: shiftDays(today, -6), to: today };
    case "30d":
      return { from: shiftDays(today, -29), to: today };
    case "month":
      return { from: today.slice(0, 8) + "01", to: today };
    case "lastMonth": {
      const firstThis = today.slice(0, 8) + "01";
      const lastPrev = shiftDays(firstThis, -1);
      return { from: lastPrev.slice(0, 8) + "01", to: lastPrev };
    }
    case "custom": {
      const { from, to } = range;
      // Swap if HR picks them the wrong way round.
      return from && to && from > to ? { from: to, to: from } : { from, to };
    }
    default:
      return { from: "", to: "" };
  }
}

/** True when the ISO timestamp falls inside the range. Records without a date only show under "Any date". */
export function inRange(iso: string | null | undefined, range: DateRange, now = Date.now()): boolean {
  const { from, to } = resolveRange(range, now);
  if (!from && !to) return true;
  const ms = iso ? Date.parse(iso) : NaN;
  if (Number.isNaN(ms)) return false;
  const key = dayKey(ms);
  return (!from || key >= from) && (!to || key <= to);
}

const fmt = (key: string) =>
  new Date(key + "T00:00:00Z").toLocaleDateString("en-MY", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

/** Short human label, e.g. "1 Dec 2026 – 9 Dec 2026". */
export function rangeLabel(range: DateRange, now = Date.now()): string {
  const { from, to } = resolveRange(range, now);
  if (!from && !to) return "Any date";
  if (from && to) return from === to ? fmt(from) : `${fmt(from)} – ${fmt(to)}`;
  return from ? `From ${fmt(from)}` : `Until ${fmt(to)}`;
}

/** Suffix for export file names, e.g. "_2026-12-01_to_2026-12-09". */
export function rangeFileSuffix(range: DateRange, now = Date.now()): string {
  const { from, to } = resolveRange(range, now);
  if (!from && !to) return "";
  return `_${from || "start"}_to_${to || dayKey(now)}`;
}

/** Compact label for buttons, e.g. "25 Nov – 5 Dec" (year shown only when it differs from now). */
export function rangeShortLabel(range: DateRange, now = Date.now()): string {
  const preset = RANGE_PRESETS.find((p) => p.id === range.preset);
  if (range.preset !== "custom") return preset?.label ?? "Any date";
  const { from, to } = resolveRange(range, now);
  const year = dayKey(now).slice(0, 4);
  const f = (key: string) =>
    new Date(key + "T00:00:00Z").toLocaleDateString("en-MY", {
      day: "numeric", month: "short", timeZone: "UTC", ...(key.slice(0, 4) !== year ? { year: "numeric" } : {}),
    });
  if (from && to) return from === to ? f(from) : `${f(from)} – ${f(to)}`;
  if (from) return `From ${f(from)}`;
  if (to) return `Until ${f(to)}`;
  return "Custom range";
}
