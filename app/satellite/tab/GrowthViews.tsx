"use client";

import { useEffect, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, Images, TrendingUp } from "lucide-react";
import { TrendChart } from "../../components/charts";
import { Loader, LoadingBlock } from "../../components/loading";
import { Frame } from "./SatelliteCards";

/**
 * The crop's growth, from the clear Sentinel-2 passes tab/dashboard.js reads
 * (its loadLive hands each one over as soon as it is measured): the growth
 * chart with its summary, and a card per pass with that pass's true-colour
 * and NDVI pictures - drawn by the tab's own growthPic - its NDVI, and the
 * rise or fall from the clear pass before.
 */

export type PassRow = { date: string; ndvi: number; clear?: number; scene: unknown };
export type Growth = {
  status: "idle" | "searching" | "analysing" | "done" | "error";
  /** Clear passes, newest first. */
  rows: PassRow[];
  checked: number;
  total: number;
  skipped: number;
  message?: string;
};
export const NO_GROWTH: Growth = { status: "idle", rows: [], checked: 0, total: 0, skipped: 0 };

/** Below this, a change between passes is noise, not growth (the tab's own rule). */
const STEADY = 0.015;

const day = (d: string) => new Date(`${d}T00:00:00`).toLocaleDateString("en-IN", { day: "numeric", month: "short" });
const long = (d: string) => new Date(`${d}T00:00:00`).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
const daysBetween = (a: string, b: string) => Math.round((new Date(b).getTime() - new Date(a).getTime()) / 86_400_000);
const signed = (v: number) => `${v > 0 ? "+" : ""}${v.toFixed(3)}`;
/** Crop cover %, as the tab works it out from NDVI. */
const cover = (v: number) => Math.round(Math.max(0, Math.min(1, (v - 0.15) / 0.7)) * 100);
/** The map legend's bands (<0.2 · 0.35 · 0.5 · 0.7). */
function level(v: number) {
  if (v < 0.2) return "Bare soil / no crop";
  if (v < 0.35) return "Sparse or young crop";
  if (v < 0.5) return "Moderate cover";
  if (v < 0.7) return "Healthy crop";
  return "Dense healthy crop";
}
/** The tab's verdict for a change in NDVI. */
function verdict(d: number): [string, "up" | "down" | "flat"] {
  if (d > 0.05) return ["Growing well", "up"];
  if (d > STEADY) return ["Growing steadily", "up"];
  if (d >= -STEADY) return ["No visible change", "flat"];
  if (d >= -0.05) return ["Slight decline", "down"];
  return ["Declining — check water, pests, disease", "down"];
}
const trend = (d: number) => (d > STEADY ? "up" : d < -STEADY ? "down" : "flat");

const TONE = {
  up: "bg-green-50 text-green-700 ring-green-600/15 dark:bg-green-950/40 dark:text-green-400",
  down: "bg-red-50 text-red-700 ring-red-600/15 dark:bg-red-950/40 dark:text-red-400",
  flat: "bg-zinc-100 text-zinc-600 ring-zinc-500/10 dark:bg-zinc-800 dark:text-zinc-300",
};
const ARROW = { up: "▲", down: "▼", flat: "●" };

/** NDVI's change from an earlier pass: ▲ greener, ▼ less green, ● steady. */
function Change({ now, then, compact }: { now: PassRow; then: PassRow | null; compact?: boolean }) {
  if (!then) {
    return <span className={`inline-flex rounded-full px-2 py-0.5 text-[11px] font-semibold ring-1 ring-inset ${TONE.flat}`}>First clear pass</span>;
  }
  const d = now.ndvi - then.ndvi;
  const t = trend(d);
  const pct = then.ndvi ? Math.round((d / Math.abs(then.ndvi)) * 100) : null;
  return (
    <span className={`inline-flex flex-col ${compact ? "items-start" : "items-end"} gap-0.5`}>
      <span className={`inline-flex items-baseline gap-1 rounded-full px-2 py-0.5 text-xs font-semibold tabular-nums ring-1 ring-inset ${TONE[t]}`}>
        {ARROW[t]} {signed(d)}
        {pct != null ? <span className="text-[10px] font-medium opacity-80">{`${pct > 0 ? "+" : ""}${pct}%`}</span> : null}
      </span>
      <span className="whitespace-nowrap text-[11px] text-zinc-500">
        vs {day(then.date)} · {daysBetween(then.date, now.date)} d
      </span>
    </span>
  );
}

/** The clear pass nearest `days` before the latest, within 5 days (the tab's rule). */
function near(rows: PassRow[], days: number) {
  const latest = rows[0];
  let best: PassRow | null = null;
  let gap = Infinity;
  for (const r of rows.slice(1)) {
    const g = Math.abs(daysBetween(r.date, latest.date) - days);
    if (g < gap) {
      gap = g;
      best = r;
    }
  }
  return gap <= 5 ? best : null;
}

const busy = (g: Growth) => g.status === "searching" || g.status === "analysing";
const progress = (g: Growth) => (g.total ? `Checking passes · ${g.checked} of ${g.total}` : "Searching Sentinel-2 passes…");

function Stat({ label, children, sub }: { label: string; children: React.ReactNode; sub?: React.ReactNode }) {
  return (
    <div className="min-w-0 rounded-xl border border-zinc-200 bg-zinc-50/60 px-3 py-2.5 dark:border-zinc-800 dark:bg-zinc-900/40">
      <div className="text-[11px] font-medium uppercase tracking-wide text-zinc-500">{label}</div>
      <div className="mt-1">{children}</div>
      {sub ? <div className="mt-1 truncate text-[11px] text-zinc-500">{sub}</div> : null}
    </div>
  );
}

function VsStat({ rows, days }: { rows: PassRow[]; days: number }) {
  const then = near(rows, days);
  if (!then) {
    return (
      <Stat label={`vs ~${days} days ago`} sub="No clear pass then (clouds)">
        <span className="text-lg font-semibold text-zinc-400">—</span>
      </Stat>
    );
  }
  const d = rows[0].ndvi - then.ndvi;
  const [word, t] = verdict(d);
  return (
    <Stat label={`vs ${daysBetween(then.date, rows[0].date)} days ago`} sub={`${then.ndvi.toFixed(2)} → ${rows[0].ndvi.toFixed(2)} · crop cover ${cover(then.ndvi)}% → ${cover(rows[0].ndvi)}%`}>
      <div className={`truncate text-sm font-semibold ${t === "up" ? "text-green-700 dark:text-green-400" : t === "down" ? "text-red-700 dark:text-red-400" : "text-zinc-700 dark:text-zinc-300"}`}>
        {ARROW[t]} {word}
      </div>
      <div className="text-xs tabular-nums text-zinc-500">{signed(d)} NDVI</div>
    </Stat>
  );
}

/** Row 1, left: the growth chart and its summary. */
export function GrowthChartCard({ growth }: { growth: Growth }) {
  const { rows } = growth;
  const latest = rows[0] ?? null;
  const oldestFirst = [...rows].reverse();
  const points = oldestFirst.map((r, i) => {
    const prev = oldestFirst[i - 1];
    return {
      label: day(r.date),
      value: Math.max(0, r.ndvi),
      notes: [level(r.ndvi), prev ? `${signed(r.ndvi - prev.ndvi)} since ${day(prev.date)} (${daysBetween(prev.date, r.date)} days)` : "First clear pass"],
    };
  });
  return (
    <Frame
      icon={TrendingUp}
      accent="from-brand-500 to-brand-700"
      title="Crop growth graph"
      sub={`NDVI over the field on every clear Sentinel-2 pass · last 120 days${rows.length ? ` · ${rows.length} clear pass${rows.length === 1 ? "" : "es"}` : ""}`}
      right={busy(growth) && rows.length ? <Loader label={progress(growth)} size={13} className="text-xs!" /> : null}
    >
      {growth.status === "error" ? <p className="text-sm text-red-600">{growth.message}</p> : null}
      {!rows.length && busy(growth) ? <LoadingBlock label={progress(growth)} fill={false} className="min-h-80" /> : null}
      {!rows.length && growth.status === "done" ? <p className="py-10 text-center text-sm text-zinc-500">{growth.message}</p> : null}
      {latest ? (
        <>
          <div className="mb-4 grid grid-cols-2 gap-2.5 lg:grid-cols-4">
            <Stat label="NDVI now" sub={`${long(latest.date)} · ${level(latest.ndvi)}`}>
              <span className="text-2xl font-bold leading-none tabular-nums">{latest.ndvi.toFixed(2)}</span>
              <span className="ml-1 text-[11px] text-zinc-500">crop cover {cover(latest.ndvi)}%</span>
            </Stat>
            <Stat label="Since last pass">
              <Change now={latest} then={rows[1] ?? null} compact />
            </Stat>
            <VsStat rows={rows} days={7} />
            <VsStat rows={rows} days={14} />
          </div>
          <TrendChart
            points={points}
            height={250}
            color="var(--viz-6)"
            highlight={points.length - 1}
            format={(v) => v.toFixed(3)}
            shortFormat={(v) => v.toFixed(2)}
            emptyLabel="No clear satellite pass yet"
          />
          <p className="mt-2 text-[11px] text-zinc-500">
            NDVI = (B08−B04)/(B08+B04), averaged inside the farm boundary. Rises as the crop grows; drops with stress, harvest or damage. Hover a point
            for its change.
          </p>
        </>
      ) : null}
    </Frame>
  );
}

/** One clear pass: its two pictures (each with its own loader), NDVI and the change from the pass before. */
function PassCard({
  row,
  prev,
  latest,
  draw,
}: {
  row: PassRow;
  prev: PassRow | null;
  latest: PassRow;
  draw: (scene: unknown, id: string) => Promise<unknown>;
}) {
  const id = `gp-${row.date}-`;
  const [st, setSt] = useState<"loading" | "done" | "error">("loading");
  const isLatest = row === latest;
  useEffect(() => {
    let alive = true;
    draw(row.scene, id).then(
      () => alive && setSt("done"),
      () => alive && setSt("error")
    );
    return () => {
      alive = false;
    };
  }, [row.scene, id, draw]);

  return (
    <figure
      className={`min-w-0 overflow-hidden rounded-xl border bg-white transition dark:bg-zinc-950 ${
        isLatest ? "border-brand-300 shadow-md ring-1 ring-brand-300 dark:border-brand-800 dark:ring-brand-800" : "border-zinc-200 hover:shadow-sm dark:border-zinc-800"
      }`}
    >
      <div className="flex items-center justify-between gap-2 px-3 py-2.5">
        <div className="min-w-0">
          <div className="truncate text-sm font-semibold text-zinc-900 dark:text-zinc-100">{long(row.date)}</div>
          <div className="text-[11px] text-zinc-500">{isLatest ? "Latest clear pass" : `${daysBetween(row.date, latest.date)} days before the latest`}</div>
        </div>
        <span
          className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold ${
            isLatest ? "bg-brand-600 text-white" : "bg-zinc-100 text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300"
          }`}
        >
          {isLatest ? "Latest" : day(row.date)}
        </span>
      </div>
      <div className="grid grid-cols-2 gap-1.5 px-3">
        {(["rgb", "ndvi"] as const).map((k) => (
          <div key={k} className="relative aspect-square overflow-hidden rounded-lg bg-zinc-100 dark:bg-zinc-900">
            <canvas id={`${id}${k}`} className="pix absolute inset-0 h-full w-full" />
            {st !== "done" ? (
              <div className="absolute inset-0 flex items-center justify-center bg-zinc-100 dark:bg-zinc-900">
                {st === "error" ? <span className="text-xs text-red-600">Picture failed</span> : <Loader label="" size={18} />}
              </div>
            ) : null}
            <span className="absolute bottom-1.5 left-1.5 rounded bg-black/60 px-1.5 py-0.5 text-[10px] font-semibold text-white">
              {k === "rgb" ? "True colour" : "NDVI map"}
            </span>
          </div>
        ))}
      </div>
      <figcaption className="flex items-end justify-between gap-3 px-3 pb-3 pt-2.5">
        <div className="min-w-0">
          <div className="flex items-baseline gap-1">
            <span className="text-2xl font-bold leading-none tabular-nums text-zinc-900 dark:text-zinc-100">{row.ndvi.toFixed(2)}</span>
            <span className="text-[10px] font-semibold text-zinc-400">NDVI</span>
          </div>
          <div className="mt-1 truncate text-[11px] text-zinc-500">
            {level(row.ndvi)} · cover {cover(row.ndvi)}%
          </div>
        </div>
        <Change now={row} then={prev} />
      </figcaption>
    </figure>
  );
}

/** A pass still being checked: the card's shape, with the app's loader. */
function PassPlaceholder({ label }: { label: string }) {
  return (
    <div className={`${SLOT} flex min-h-72 items-center justify-center rounded-xl border border-dashed border-zinc-300 bg-zinc-50/60 dark:border-zinc-700 dark:bg-zinc-900/40`}>
      <Loader label={label} />
    </div>
  );
}

/** One slot in the sideways row: every card the same width, snapping into place. */
const SLOT = "w-[min(22rem,85vw)] shrink-0 snap-start";
const NAV_BTN =
  "rounded-lg border border-zinc-300 p-1.5 text-zinc-600 hover:bg-zinc-50 disabled:opacity-40 dark:border-zinc-700 dark:text-zinc-300 dark:hover:bg-zinc-900";

/** Row 3: every clear pass's pictures in one line, newest first, scrolling sideways; each card appears as soon as its pass is read. */
export function PassesCard({ growth, draw }: { growth: Growth; draw: (scene: unknown, id: string) => Promise<unknown> }) {
  const { rows } = growth;
  const strip = useRef<HTMLDivElement>(null);
  const scrollBy = (dir: 1 | -1) => {
    const el = strip.current;
    if (el) el.scrollBy({ left: dir * Math.max(360, el.clientWidth * 0.8), behavior: "smooth" });
  };
  return (
    <Frame
      icon={Images}
      accent="from-sky-500 to-indigo-700"
      title="Satellite pictures"
      sub="Every clear pass in the last 120 days, newest first · scroll sideways · true colour and NDVI map of the field · ▲ greener / ▼ less green than the pass before · white line = farm boundary"
      right={
        <div className="flex items-center gap-3">
          {busy(growth) ? <Loader label={progress(growth)} size={13} className="text-xs!" /> : null}
          {rows.length > 1 ? (
            <div className="flex gap-1">
              <button type="button" onClick={() => scrollBy(-1)} aria-label="Newer passes" className={NAV_BTN}>
                <ChevronLeft size={14} />
              </button>
              <button type="button" onClick={() => scrollBy(1)} aria-label="Older passes" className={NAV_BTN}>
                <ChevronRight size={14} />
              </button>
            </div>
          ) : null}
        </div>
      }
    >
      {growth.status === "error" ? <p className="text-sm text-red-600">{growth.message}</p> : null}
      {!rows.length && growth.status === "done" ? <p className="py-10 text-center text-sm text-zinc-500">{growth.message}</p> : null}
      <div ref={strip} className="scroll-thin -mx-1 flex snap-x gap-4 overflow-x-auto px-1 pb-3">
        {rows.map((r, i) => (
          <div key={r.date} className={SLOT}>
            <PassCard row={r} prev={rows[i + 1] ?? null} latest={rows[0]} draw={draw} />
          </div>
        ))}
        {busy(growth)
          ? Array.from({ length: rows.length ? 1 : 3 }, (_, i) => <PassPlaceholder key={`wait-${i}`} label={i ? "Waiting…" : progress(growth)} />)
          : null}
      </div>
      {rows.length ? (
        <p className="mt-3 text-[11px] text-zinc-500">
          Sentinel-2 passes every ~5 days; clouds can hide some passes, so the gap between pictures may be 5–12 days.
        </p>
      ) : null}
    </Frame>
  );
}
