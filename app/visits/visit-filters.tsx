"use client";


import type { ReactNode } from "react";

import type { Person } from "../lib/api";
import { AgronomistMultiSelect } from "../components/agronomist-multi-select";
import { SearchInput } from "../components/ui";
import { ScreenFilters } from "../components/date-range-filter";

/**
 * The filters every Visits tab shares: which agronomists and which dates.
 * Held by the page, so moving between tabs keeps them.
 *
 * The dates are picked in the filter bar under the top bar, not here; the tabs
 * only read them to fetch, and the bar's Clear filter resets them itself.
 */
export type CommonVisitFilters = {
  agronomists: Person[];
  who: string[];
  setWho: (ids: string[]) => void;
  from: string;
  to: string;
};

/**
 * One tab's filters: its own search, the shared agronomist filter, then
 * whatever fields only that tab has (`children`). They render on the second
 * line of the bar under the top bar. Only the open tab mounts this, so there
 * is only ever one ScreenFilters (and one clear) on the screen.
 */
export function VisitFilters({
  common,
  search,
  onSearch,
  searchPlaceholder,
  agronomistLabel = "Agronomist",
  active,
  onClear,
  children,
  actions,
}: {
  common: CommonVisitFilters;
  search: string;
  onSearch: (v: string) => void;
  searchPlaceholder: string;
  agronomistLabel?: string;
  /** Anything set that is this tab's own (the shared ones are checked here). */
  active: boolean;
  /** Clears this tab's own filters; the shared ones are cleared here. */
  onClear: () => void;
  children?: ReactNode;
  /** Icon buttons at the end of the row (the tab's Excel download). */
  actions?: ReactNode;
}) {
  const { agronomists, who, setWho } = common;
  const any = active || !!search || who.length > 0;
  return (
    <ScreenFilters
      onClear={
        any
          ? () => {
              setWho([]);
              onSearch("");
              onClear();
            }
          : undefined
      }
    >
      <div className="filter-field wide">
        <span className="filter-label">Search</span>
        <SearchInput value={search} onChange={onSearch} placeholder={searchPlaceholder} className="w-full" />
      </div>
      {children}
      <div className="filter-field wide">
        <span className="filter-label">{agronomistLabel}</span>
        <AgronomistMultiSelect agronomists={agronomists} value={who} onChange={setWho} />
      </div>
      {actions && (
        <div className="filter-field w-fit">
          <span className="filter-label invisible" aria-hidden>
            Export
          </span>
          <div className="flex items-center gap-1.5">{actions}</div>
        </div>
      )}
    </ScreenFilters>
  );
}
