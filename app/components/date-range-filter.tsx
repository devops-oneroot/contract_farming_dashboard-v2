"use client";

import { useEffect, useLayoutEffect, useRef } from "react";
import { createPortal } from "react-dom";

import { useDateRangeControls, type DayRange } from "../lib/date-range";

/** A day as YYYY-MM-DD in the browser's timezone (toISOString is UTC: still yesterday before 05:30 IST). */
export function localDay(d: Date = new Date()) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** The day `n` days before today, as YYYY-MM-DD. */
export function daysAgo(n: number) {
  const d = new Date();
  d.setDate(d.getDate() - n);
  return localDay(d);
}

/** The last `days` days, today included. */
export function lastDays(days: number): DayRange {
  return { from: daysAgo(days - 1), to: localDay() };
}

/** Today only. */
export const todayRange = (): DayRange => ({ from: localDay(), to: localDay() });

/**
 * The quick ranges in the filter bar under the top bar. `range()` is worked out
 * when used, so a tab left open overnight still means the new day.
 */
export const DATE_PRESETS: { key: string; label: string; range: () => DayRange }[] = [
  { key: "today", label: "Today", range: todayRange },
  { key: "yesterday", label: "Yesterday", range: () => ({ from: daysAgo(1), to: daysAgo(1) }) },
  { key: "3d", label: "Last 3 days", range: () => lastDays(3) },
  { key: "7d", label: "Last 7 days", range: () => lastDays(7) },
];

/** The preset a range matches, if any. */
export function presetFor(from: string, to: string) {
  return DATE_PRESETS.find((p) => {
    const r = p.range();
    return r.from === from && r.to === to;
  });
}

/**
 * Inclusive day check for client-side filtering: is this timestamp on a day
 * between `from` and `to` (YYYY-MM-DD, either may be empty)? Compared on the
 * local day, so an evening entry in IST counts on its own date.
 */
export function inDateRange(iso: string | null | undefined, from: string, to: string) {
  if (!from && !to) return true;
  if (!iso) return false;
  const day = localDay(new Date(iso));
  if (from && day < from) return false;
  if (to && day > to) return false;
  return true;
}

/**
 * A screen's own filters (search, agronomist, district...) and its download,
 * shown in the filter bar under the top bar, in the same row as the dates. The state stays in the screen; only where the controls render moves
 * (a portal into the bar), so nothing about how a screen filters changes.
 *
 * Children are laid out as a `.filter-bar`: give each control a `.filter-field`
 * wrapper with a `.filter-label`, as before.
 *
 * `onClear` resets the screen's filters (pass undefined while none are set).
 * There is no per-screen Clear button any more: the bar's one "Clear filter"
 * clears the dates and calls this.
 */
export function ScreenFilters({ children, onClear }: { children: React.ReactNode; onClear?: () => void }) {
  const { slot, setScreenClear } = useDateRangeControls();

  // The latest onClear, so the bar always calls the current closure.
  const clearRef = useRef(onClear);
  useLayoutEffect(() => {
    clearRef.current = onClear;
  });
  const hasClear = !!onClear;
  useEffect(() => {
    setScreenClear(hasClear ? () => clearRef.current?.() : null);
    return () => setScreenClear(null);
  }, [hasClear, setScreenClear]);

  return slot ? createPortal(children, slot) : null;
}
