"use client";

import { useEffect, useState } from "react";
import { api, Person, TrackingPause, TrackingSession } from "../lib/api";
import { Select } from "../components/ui";
import { ScreenFilters } from "../components/date-range-filter";
import { MapPopup } from "../components/route-map";
import { LiveStaffMapSection } from "../components/live-staff-map";
import { useDateRange } from "../lib/date-range";

function fmtDateTime(s: string) {
  return new Date(s).toLocaleString(undefined, {
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function duration(from: string, to: string | null) {
  const mins = Math.max(0, Math.round(((to ? new Date(to) : new Date()).getTime() - new Date(from).getTime()) / 60000));
  return `${Math.floor(mins / 60)}h ${mins % 60}m`;
}

function mins(from: string, to: string | null) {
  return Math.max(0, Math.round(((to ? new Date(to) : new Date()).getTime() - new Date(from).getTime()) / 60000));
}

function hm(m: number) {
  return m >= 60 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${m}m`;
}

function pausedMinutes(pauses: TrackingPause[] | undefined) {
  return (pauses || []).reduce((t, p) => t + mins(p.pausedAt, p.resumedAt), 0);
}


const PAGE_SIZE = 20;

/** Today as YYYY-MM-DD in the browser's timezone (toISOString is UTC: still yesterday before 05:30 IST). */
const localToday = () => {
  const n = new Date();
  return `${n.getFullYear()}-${String(n.getMonth() + 1).padStart(2, "0")}-${String(n.getDate()).padStart(2, "0")}`;
};

export default function TrackingPage() {
  const [page, setPage] = useState(1);
  /** Server-computed, so they cover the whole period rather than this page. */
  const [totals, setTotals] = useState({ km: 0, hours: 0, tracked: 0, live: 0, off: 0 });
  const [agents, setAgents] = useState<Person[]>([]);
  const [who, setWho] = useState("");
  // From the bar under the top bar, shared with every screen. Opens on today
  // (both ends) until a range is picked there; Clear shows every day.
  const { from, to } = useDateRange();
  const [loading, setLoading] = useState(true);

  // A new range from the bar must land on page one of the new results, like a
  // new agent does. Adjusted while rendering rather than in an effect, so the
  // fetch never runs for the old page number first.
  const rangeKey = `${from}|${to}`;
  const [seenRange, setSeenRange] = useState(rangeKey);
  if (seenRange !== rangeKey) {
    setSeenRange(rangeKey);
    setPage(1);
  }
  const [error, setError] = useState<string | null>(null);

  // The session whose route is open, fetched separately because the list
  // deliberately omits points.
  const [open, setOpen] = useState<TrackingSession | null>(null);
  const [openLoading, setOpenLoading] = useState(false);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the loading flag for the fetch started here
    setLoading(true);
    Promise.all([
      api.listTrackingPage({
        userId: who || undefined,
        // A closed range: both ends always go together (a preset or two
        // dates). "Not started" is listed when the range is a single day.
        from: from || undefined,
        to: to || undefined,
        page,
        limit: PAGE_SIZE,
      }),
      api.listAgronomists({ includeAttendance: true }).catch(() => [] as Person[]),
    ])
      .then(([res, a]) => {
        setTotals(res.totals);
        setAgents(a);
        setError(null);
      })
      .catch((e) => setError(e instanceof Error ? e.message : "Failed to load tracking"))
      .finally(() => setLoading(false));
  }, [who, from, to, page]);

  /** Changing agent must land on page one of the new results (dates: see above). */
  const applyFilter = (set: (v: string) => void) => (value: string) => {
    set(value);
    setPage(1);
  };

  const showRoute = async (id: string) => {
    setOpenLoading(true);
    try {
      setOpen(await api.getTrackingSession(id));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load the route");
    } finally {
      setOpenLoading(false);
    }
  };



  return (
    <div className="flex min-h-0 flex-col gap-3">
      {/* The agent filter sits on the second line of the bar under the top bar;
          the bar's one Clear filter clears the dates and calls onClear. */}
      <ScreenFilters
        onClear={
          who
            ? () => {
                setWho("");
                setPage(1);
              }
            : undefined
        }
      >
        <div className="filter-field">
          <span className="filter-label">Agent</span>
          <Select aria-label="Agent" value={who} onChange={(e) => applyFilter(setWho)(e.target.value)} className="w-full">
            <option value="">All agents</option>
            {agents.map((a) => (
              <option key={a._id} value={a._id}>
                {a.name}
              </option>
            ))}
          </Select>
        </div>
      </ScreenFilters>

      {error && (
        <p className="shrink-0 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-950/40 dark:text-red-400">{error}</p>
      )}

      {/* Everyone's day on one map (left) and a table (right). One day: the
          picked day when the filter is a single day, otherwise today. The
          period totals (Distance, Time tracked…) live inside the table popup. */}
      <LiveStaffMapSection
        date={from && from === to ? from : localToday()}
        singleDay={!!from && from === to}
        onDetails={showRoute}
        totals={totals}
        totalsLoading={loading}
      />

      {/* Route map - the shared map popup (components/route-map.tsx). */}
      {(open || openLoading) && (
        <MapPopup
          title={open?.user?.name || open?.userName || "Route"}
          subtitle={
            open ? (
              <>
                {fmtDateTime(open.startAt)} · {duration(open.startAt, open.endAt)} · {open.distanceKm} km ·{" "}
                {open.points?.length ?? 0} points
                {pausedMinutes(open.pauses) > 0 ? (
                  // The route will show a jump here. Say why, so the gap is
                  // not read as the tracking having failed.
                  <span className="text-amber-600 dark:text-amber-500"> · {hm(pausedMinutes(open.pauses))} paused (not counted)</span>
                ) : null}
              </>
            ) : null
          }
          session={open}
          loading={openLoading}
          loadingText="Loading route…"
          defaultAnchorLabel="last seen"
          nearby={(anchor, radiusKm) =>
            api.getTrackingNearby(open!._id, { lat: anchor?.lat, lng: anchor?.lng, radiusKm })
          }
          onClose={() => setOpen(null)}
        />
      )}
    </div>
  );
}
