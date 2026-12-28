"use client";

import { useEffect, useState } from "react";
import { ArrowRight, RefreshCw, X } from "lucide-react";

import { useDateRangeControls } from "../lib/date-range";
import { DATE_PRESETS, presetFor } from "./date-range-filter";
import { DateInput } from "./ui";

/** "4 Dec" or "4 Dec 2026". */
function fmtDay(day: string, withYear = false) {
  const [y, m, d] = day.split("-").map(Number);
  return new Date(y, m - 1, d).toLocaleDateString(undefined, {
    day: "numeric",
    month: "short",
    ...(withYear ? { year: "numeric" } : {}),
  });
}

/** The range in words, e.g. for a download's dialog. */
export function describe(from: string, to: string) {
  if (!from && !to) return "All dates";
  if (from && to && from === to) {
    const [y, m, d] = from.split("-").map(Number);
    return new Date(y, m - 1, d).toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" });
  }
  if (from && to) return `${fmtDay(from)} – ${fmtDay(to)}`;
  return from ? `From ${fmtDay(from, true)}` : `Until ${fmtDay(to, true)}`;
}

/** Square icon button with a tooltip, the bar's own actions. */
const ICON_BTN =
  "inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg transition active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-400 focus-visible:ring-offset-2 dark:focus-visible:ring-offset-zinc-950";

/**
 * The filter bar under the top bar, on every screen, in two lines:
 *   1. the shared dates (quick ranges, custom From / To), then Clear and
 *      Refresh as icons at the end;
 *   2. the screen's own filters and download (ScreenFilters portals them into
 *      the slot) in one row, wrapping only when they do not fit.
 */
export function TopFilterBar() {
  const { picked, setPicked, pageDefault, refresh, setSlot, screenClear } = useDateRangeControls();
  const hasDates = pageDefault !== null;
  const from = picked?.from ?? pageDefault?.from ?? "";
  const to = picked?.to ?? pageDefault?.to ?? "";
  const active = hasDates ? presetFor(from, to)?.key : undefined;
  // Dates set by hand: no quick range matches, but there is a range.
  const custom = hasDates && !active && !!(from || to);
  // Any range at all - Today, the default, included. Clear lifts it to every
  // date, so the overall figures are one press away from any screen.
  const hasRange = hasDates && !!(from || to);
  // The screen hands its clear over only while one of its own filters is set.
  const canClear = hasRange || !!screenClear;
  const clearAll = () => {
    if (hasRange) setPicked({ from: "", to: "" });
    screenClear?.();
  };

  // A short spin on click, so the press registers even when the screen reloads instantly.
  const [spinning, setSpinning] = useState(false);
  useEffect(() => {
    if (!spinning) return;
    const t = setTimeout(() => setSpinning(false), 700);
    return () => clearTimeout(t);
  }, [spinning]);

  const onRefresh = () => {
    setSpinning(true);
    refresh();
  };

  return (
    <section
      aria-label="Filters"
      className="top-filter relative z-20 shrink-0 rounded-[10px] border border-zinc-200/70 bg-white shadow-[0_1px_3px_rgba(16,16,16,0.05)] dark:border-zinc-800 dark:bg-zinc-950"
    >
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 px-2 py-1.5">
        {hasDates && (
          <div className="flex min-w-0 max-w-full items-center gap-2 sm:shrink-0">
            {/* On a phone the quick ranges and the date boxes wrap onto two lines
                instead of running off the screen; one row from sm up. */}
            {/* Line 1 is one row: the label sits beside the controls, not above
                (line 2's filters keep theirs on top). The range in words is its tooltip. */}
            {/* <span className="filter-label" title={describe(from, to)}>
              Date
            </span> */}
            <div className="flex min-w-0 flex-wrap items-center gap-1.5 sm:flex-nowrap">
              {/* Quick ranges: one segmented control; the chosen one is filled in the brand colour. */}
              <div
                role="group"
                aria-label="Quick range"
                className="flex h-9 max-w-full shrink-0 items-center gap-0.5 overflow-x-auto rounded-lg border border-zinc-200 bg-zinc-50 p-0.5 dark:border-zinc-800 dark:bg-zinc-900/60"
              >
                {DATE_PRESETS.map((p) => {
                  const on = active === p.key;
                  return (
                    <button
                      key={p.key}
                      type="button"
                      aria-pressed={on}
                      onClick={() => setPicked(p.range())}
                      className={`h-full whitespace-nowrap rounded-md px-2.5 text-xs font-semibold transition-all ${
                        on
                          ? "bg-brand-600 text-white shadow-md shadow-brand-600/30"
                          : "text-zinc-600 hover:bg-white hover:text-zinc-900 hover:shadow-sm dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100"
                      }`}
                    >
                      {p.label}
                    </button>
                  );
                })}
              </div>

              {/* Custom range: highlighted when the dates are the user's own, not a quick range. */}
              <div
                className={`flex h-9 shrink-0 items-center gap-1 rounded-lg border p-0.5 transition-all ${
                  custom
                    ? "border-brand-400 bg-brand-50 ring-2 ring-brand-500/20 dark:border-brand-500/50 dark:bg-brand-500/10"
                    : "border-zinc-200 bg-zinc-50 dark:border-zinc-800 dark:bg-zinc-900/60"
                }`}
              >
                <DateInput
                  aria-label="From date"
                  value={from}
                  max={to || undefined}
                  onChange={(e) => {
                    const f = e.target.value;
                    setPicked({ from: f, to: to && f > to ? f : to });
                  }}
                  className="!h-7 !w-auto min-w-[8.5rem] shrink-0 sm:min-w-[10rem]"
                />
                <ArrowRight size={13} className="shrink-0 text-zinc-400" aria-hidden />
                <DateInput
                  aria-label="To date"
                  value={to}
                  min={from || undefined}
                  onChange={(e) => {
                    const t = e.target.value;
                    setPicked({ from: from && t < from ? t : from, to: t });
                  }}
                  className="!h-7 !w-auto min-w-[8.5rem] shrink-0 sm:min-w-[10rem]"
                />
              </div>
            </div>
          </div>
        )}

        {/* The bar's own actions, as icons at the end of line 1. */}
        <div className="ml-auto flex shrink-0 items-center gap-1.5">
          {(hasDates || screenClear) && (
            <button
              type="button"
              onClick={clearAll}
              disabled={!canClear}
              title={canClear ? "Clear filters - show all dates" : "Showing all dates, no filter set"}
              aria-label="Clear filters"
              className={`${ICON_BTN} border border-red-200 bg-red-50 text-red-600 hover:bg-red-100 disabled:pointer-events-none disabled:border-zinc-200 disabled:bg-transparent disabled:text-zinc-300 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300 dark:hover:bg-red-950/70 dark:disabled:border-zinc-800 dark:disabled:bg-transparent dark:disabled:text-zinc-600`}
            >
              <X size={16} />
            </button>
          )}
          <button
            type="button"
            onClick={onRefresh}
            title="Refresh"
            aria-label="Refresh"
            className={`${ICON_BTN} group bg-brand-600 text-white shadow-sm shadow-brand-600/25 hover:bg-brand-700`}
          >
            <RefreshCw size={16} className={spinning ? "animate-spin" : "transition-transform group-hover:rotate-45"} />
          </button>
        </div>
      </div>

      {/* Line 2: this screen's own filters and download (ScreenFilters portals
          them into the slot). Hidden while the screen puts nothing there. */}
      <div className="filter-line flex items-end rounded-b-[10px] border-t border-zinc-100 bg-zinc-50/70 px-2 py-2 dark:border-zinc-800 dark:bg-zinc-900/40">
        <div ref={setSlot} className="filter-slot min-w-0 flex-1" />
      </div>
    </section>
  );
}
