"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";

/**
 * The dashboard-wide date range and Refresh, shown in the filter bar under the
 * top bar (see components/top-filter-bar.tsx).
 *
 * One range for every screen: pick "Yesterday" on Field Sales and Farm Visits
 * opens on yesterday too. Until something is picked, each screen shows its own
 * default (Daily Reports and Tracking today, Sales Analysis the last 30 days,
 * now Today on every screen) - `picked` stays null and `useDateRange` falls back to
 * the default the screen passes in.
 *
 * Refresh remounts the current screen (Shell keys it on `refreshKey`), so every
 * screen reloads its data the same way it does when first opened.
 */

export type DayRange = { from: string; to: string };

/** Everything: no date bounds. */
export const ALL_TIME: DayRange = { from: "", to: "" };

type Ctx = {
  /** The range chosen in the filter bar, or null while untouched. */
  picked: DayRange | null;
  setPicked: React.Dispatch<React.SetStateAction<DayRange | null>>;
  /** The current screen's default, or null when it has no dates to filter. */
  pageDefault: DayRange | null;
  setPageDefault: (r: DayRange | null) => void;
  refreshKey: number;
  refresh: () => void;
  /** The bar's second line, where a screen's own filters render (ScreenFilters). */
  slot: HTMLElement | null;
  setSlot: (el: HTMLElement | null) => void;
  /** The current screen's "clear my filters", or null when none are set. */
  screenClear: (() => void) | null;
  setScreenClear: (fn: (() => void) | null) => void;
};

const DateRangeContext = createContext<Ctx | null>(null);

export function DateRangeProvider({ children }: { children: React.ReactNode }) {
  const [picked, setPicked] = useState<DayRange | null>(null);
  const [pageDefault, setPageDefault] = useState<DayRange | null>(null);
  const [refreshKey, setRefreshKey] = useState(0);
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  // Held as { fn } so React does not mistake the function for an updater.
  const [clearBox, setClearBox] = useState<{ fn: () => void } | null>(null);

  const refresh = useCallback(() => setRefreshKey((k) => k + 1), []);
  const setScreenClear = useCallback((fn: (() => void) | null) => setClearBox(fn ? { fn } : null), []);
  const screenClear = clearBox?.fn ?? null;

  const value = useMemo(
    () => ({
      picked,
      setPicked,
      pageDefault,
      setPageDefault,
      refreshKey,
      refresh,
      slot,
      setSlot,
      screenClear,
      setScreenClear,
    }),
    [picked, pageDefault, refreshKey, refresh, slot, screenClear, setScreenClear]
  );
  return <DateRangeContext.Provider value={value}>{children}</DateRangeContext.Provider>;
}

function useCtx() {
  const ctx = useContext(DateRangeContext);
  if (!ctx) throw new Error("useDateRange must be used inside <DateRangeProvider>");
  return ctx;
}

/** For the filter bar itself. */
export const useDateRangeControls = useCtx;

/** Today as YYYY-MM-DD in the browser's timezone (toISOString is UTC). */
function today() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/**
 * The date range a screen filters by, from the filter bar under the top bar.
 *
 * Calling it is what shows the date controls there; a screen without dates
 * does not call it and gets only Refresh.
 *
 * Every screen opens on Today until another range is picked in the bar, and
 * the bar's Clear goes back to Today. Worked out on each render, so a tab left
 * open overnight moves on to the new day.
 *
 * The setters change the shared range, so a change on one screen holds on all.
 */
export function useDateRange() {
  const { picked, setPicked, setPageDefault } = useCtx();
  const defFrom = today();
  const defTo = defFrom;

  // Tell the bar this screen has dates, and what it shows by default.
  useEffect(() => {
    setPageDefault({ from: defFrom, to: defTo });
    return () => setPageDefault(null);
  }, [defFrom, defTo, setPageDefault]);

  const from = picked ? picked.from : defFrom;
  const to = picked ? picked.to : defTo;

  const setRange = useCallback((f: string, t: string) => setPicked({ from: f, to: t }), [setPicked]);
  // Updater form, so setFrom("") then setTo("") in one handler clears both.
  const setFrom = useCallback((f: string) => setPicked((p) => ({ from: f, to: p ? p.to : defTo })), [setPicked, defTo]);
  const setTo = useCallback((t: string) => setPicked((p) => ({ from: p ? p.from : defFrom, to: t })), [setPicked, defFrom]);

  return { from, to, setRange, setFrom, setTo };
}
