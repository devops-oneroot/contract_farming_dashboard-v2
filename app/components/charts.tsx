"use client";

import { useEffect, useId, useRef, useState } from "react";

/**
 * Charts drawn as inline SVG, deliberately without a charting library.
 *
 * The dashboard has four dependencies and no build step worth defending; adding
 * a charting package for three simple forms would be the largest thing in it.
 * These are also the only two forms the sales data needs — a trend over time and
 * a magnitude comparison — so the general machinery would go mostly unused.
 *
 * Colours come from the validated data-viz palette: blue as the single
 * sequential hue, orange as the second when two series share a chart. Both
 * modes were run through the palette validator rather than eyeballed — the four
 * hues clear the CVD, lightness and chroma gates in light and dark.
 */
const BLUE = "var(--viz-1)";

export const money = (n: number) =>
  `₹${Math.round(n).toLocaleString("en-IN")}`;

/** Rupees at a glance: ₹1.2L, ₹45.0k, ₹900. Axis ticks only — never a total. */
export const shortMoney = (n: number) => {
  const v = Math.abs(n);
  if (v >= 1e7) return `₹${(n / 1e7).toFixed(1)}Cr`;
  if (v >= 1e5) return `₹${(n / 1e5).toFixed(1)}L`;
  if (v >= 1e3) return `₹${(n / 1e3).toFixed(1)}k`;
  return `₹${Math.round(n)}`;
};

/**
 * A period of takings, as an area with a 2px line.
 *
 * One series, so no legend: the card's title already says what is plotted, and
 * a box with a single swatch would only restate it.
 */
export function TrendChart({
  points,
  height = 200,
  format = money,
  shortFormat = shortMoney,
  emptyLabel = "No sales in this period",
  color = BLUE,
  highlight = null,
}: {
  points: {
    label: string;
    value: number;
    /** Sales that day, shown in the tooltip; leave out for a non-sales series. */
    sales?: number;
    /**
     * Anything else worth reading for that day, in the order it should appear
     * under the takings — "3 farmers onboarded · Haider 2, Teja 1", "5 farm
     * visits". A day's money is rarely the whole story, and the hover is where
     * somebody is already looking when they ask why a spike happened.
     */
    notes?: string[];
  }[];
  height?: number;
  /** Tooltip value; rupees by default. */
  format?: (n: number) => string;
  /** Axis ticks; short rupees by default. */
  shortFormat?: (n: number) => string;
  emptyLabel?: string;
  /** The series hue, a --viz-* variable. Blue by default. */
  color?: string;
  /** A point to keep marked (a selected date), shown whenever nothing is hovered. */
  highlight?: number | null;
}) {
  const gid = useId();
  const [hover, setHover] = useState<number | null>(null);

  /**
   * The drawing is as wide as its card, measured, rather than a fixed 800-wide
   * viewBox scaled to fit: scaled down to a phone, that shrank the axis labels
   * to an unreadable 4px. Drawn at the real width, text stays at 11px and only
   * the number of date labels changes.
   */
  const box = useRef<HTMLDivElement>(null);
  const [W, setW] = useState(800);
  const empty = points.length === 0;
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(([entry]) => {
      setW(Math.max(260, Math.round(entry.contentRect.width)));
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [empty]);

  if (empty) {
    return <Empty height={height} label={emptyLabel} />;
  }

  const H = height;
  const PAD = { top: 16, right: 16, bottom: 26, left: 52 };
  const iw = W - PAD.left - PAD.right;
  const ih = H - PAD.top - PAD.bottom;

  const max = Math.max(...points.map((p) => p.value), 1);
  // A single point has no span to divide by; centre it rather than divide by 0.
  const x = (i: number) =>
    PAD.left + (points.length === 1 ? iw / 2 : (i / (points.length - 1)) * iw);
  const y = (v: number) => PAD.top + ih - (v / max) * ih;

  const line = points.map((p, i) => `${i === 0 ? "M" : "L"}${x(i)},${y(p.value)}`).join(" ");
  const area = `${line} L${x(points.length - 1)},${PAD.top + ih} L${x(0)},${PAD.top + ih} Z`;

  // Four ticks is enough to read a magnitude; more is grid for its own sake.
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((f) => max * f);
  // Labels thin out rather than overlap — as many as fit at ~60px each, and
  // never more than eight.
  const fit = Math.max(2, Math.min(8, Math.floor(iw / 60)));
  const every = Math.max(1, Math.ceil(points.length / fit));

  // Near either edge the tooltip hangs inward, so it never pokes out of the
  // card and pushes the page sideways on a phone.
  const tipAt = hover === null ? 0.5 : x(hover) / W;
  const tipShift = tipAt < 0.25 ? "" : tipAt > 0.75 ? "-translate-x-full" : "-translate-x-1/2";

  return (
    <div ref={box} className="relative w-full">
      <svg viewBox={`0 0 ${W} ${H}`} className="block w-full" role="img" style={{ height }}>
        <defs>
          <linearGradient id={`${gid}-fill`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={color} stopOpacity="0.18" />
            <stop offset="100%" stopColor={color} stopOpacity="0.02" />
          </linearGradient>
        </defs>

        {/* Recessive grid: hairline, solid, one step off the surface. */}
        {ticks.map((t, i) => (
          <g key={i}>
            <line
              x1={PAD.left}
              x2={W - PAD.right}
              y1={y(t)}
              y2={y(t)}
              className="stroke-zinc-200 dark:stroke-zinc-800"
              strokeWidth="1"
            />
            <text
              x={PAD.left - 8}
              y={y(t) + 4}
              textAnchor="end"
              className="fill-zinc-400 text-[11px]"
            >
              {shortFormat(t)}
            </text>
          </g>
        ))}

        <path d={area} fill={`url(#${gid}-fill)`} />
        <path
          d={line}
          fill="none"
          stroke={color}
          strokeWidth="2"
          strokeLinejoin="round"
          strokeLinecap="round"
        />

        {points.map((p, i) => (
          <text
            key={`x${i}`}
            x={x(i)}
            y={H - 8}
            textAnchor="middle"
            className="fill-zinc-400 text-[11px]"
          >
            {i % every === 0 ? p.label : ""}
          </text>
        ))}

        {/* The selected point, kept marked while nothing is hovered. */}
        {hover === null && highlight != null && points[highlight] ? (
          <g>
            <line
              x1={x(highlight)}
              x2={x(highlight)}
              y1={PAD.top}
              y2={PAD.top + ih}
              className="stroke-zinc-400 dark:stroke-zinc-600"
              strokeWidth="1"
              strokeDasharray="3 3"
            />
            <circle
              cx={x(highlight)}
              cy={y(points[highlight].value)}
              r="5"
              fill={color}
              className="stroke-white dark:stroke-zinc-950"
              strokeWidth="2"
            />
          </g>
        ) : null}

        {/* The hovered point, ringed in the surface colour so it stays legible
            where it sits on the line. */}
        {hover !== null ? (
          <g>
            <line
              x1={x(hover)}
              x2={x(hover)}
              y1={PAD.top}
              y2={PAD.top + ih}
              className="stroke-zinc-300 dark:stroke-zinc-700"
              strokeWidth="1"
            />
            <circle
              cx={x(hover)}
              cy={y(points[hover].value)}
              r="5"
              fill={color}
              className="stroke-white dark:stroke-zinc-950"
              strokeWidth="2"
            />
          </g>
        ) : null}

        {/* Hit targets wider than the marks: a 5px dot is far too small to aim
            at, so each point owns a full-height band of the plot. */}
        {points.map((p, i) => (
          <rect
            key={`h${i}`}
            x={x(i) - iw / Math.max(points.length, 1) / 2}
            y={PAD.top}
            width={iw / Math.max(points.length, 1)}
            height={ih}
            fill="transparent"
            onMouseEnter={() => setHover(i)}
            onMouseLeave={() => setHover(null)}
          />
        ))}
      </svg>

      {hover !== null ? (
        <div
          className={`pointer-events-none absolute w-max max-w-[16rem] ${tipShift} rounded-lg border border-zinc-200 bg-white px-2.5 py-1.5 text-xs shadow-lg dark:border-zinc-700 dark:bg-zinc-900`}
          style={{ left: `${tipAt * 100}%`, top: 0 }}
        >
          <div className="font-semibold">{points[hover].label}</div>
          <div className="text-zinc-500">
            {format(points[hover].value)}
            {points[hover].sales != null
              ? ` · ${points[hover].sales} sale${points[hover].sales === 1 ? "" : "s"}`
              : ""}
          </div>
          {points[hover].notes?.map((n, i) => (
            <div key={i} className="text-zinc-500">
              {n}
            </div>
          ))}
        </div>
      ) : null}
    </div>
  );
}

/**
 * Magnitude, ranked high to low.
 *
 * Horizontal because the categories are names — an agronomist, a product, a
 * village — and names read badly rotated. One hue, because one series: colour
 * here would encode nothing that the length does not already say.
 */
export function RankedBars({
  rows,
  max: maxProp,
  emptyLabel = "Nothing to show",
  format = money,
  color = BLUE,
}: {
  rows: { label: string; value: number; sub?: string }[];
  max?: number;
  emptyLabel?: string;
  /** The figure beside each bar; rupees by default. */
  format?: (n: number) => string;
  /** The series hue, a --viz-* variable. Blue by default. */
  color?: string;
}) {
  if (rows.length === 0) {
    return <p className="py-8 text-center text-sm text-zinc-400">{emptyLabel}</p>;
  }
  const max = maxProp ?? Math.max(...rows.map((r) => r.value), 1);

  return (
    <div className="space-y-2.5">
      {rows.map((r) => (
        <div key={r.label} className="group">
          <div className="mb-1 flex items-baseline justify-between gap-3 text-sm">
            <span className="min-w-0 truncate" title={r.label}>
              {r.label}
            </span>
            {/* Direct label on every row is legitimate here: the rows are few
                and ranked, and the number IS the comparison being made. */}
            <span className="shrink-0 font-semibold tabular-nums">{format(r.value)}</span>
          </div>
          <div className="h-2 w-full overflow-hidden rounded-full bg-zinc-100 dark:bg-zinc-800">
            <div
              className="h-full rounded-full transition-[width]"
              style={{
                width: `${Math.max((r.value / max) * 100, r.value > 0 ? 2 : 0)}%`,
                backgroundColor: color,
              }}
            />
          </div>
          {r.sub ? <div className="mt-0.5 text-xs text-zinc-400">{r.sub}</div> : null}
        </div>
      ))}
    </div>
  );
}

/**
 * The four validated hues, in the order they are handed out.
 *
 * Assigned in fixed order and never cycled: a fifth slice does not get a
 * generated colour, it folds into "Other". Both modes cleared the palette
 * validator's colour-blindness, lightness and contrast checks - they were not
 * eyeballed.
 */
const SLICE_HUES = ["var(--viz-1)", "var(--viz-2)", "var(--viz-3)", "var(--viz-4)"];

/** x,y on a circle, with 0° at twelve o'clock rather than three. */
const onCircle = (cx: number, cy: number, r: number, turns: number) => {
  const a = turns * 2 * Math.PI - Math.PI / 2;
  return [cx + r * Math.cos(a), cy + r * Math.sin(a)];
};

/**
 * A part-to-whole ring: where a period's money came from.
 *
 * A ring rather than a pie, and never more than four slices. People read arc
 * LENGTH far better than arc area, and a fifth slice would need a hue the
 * validated palette does not have - so the tail is grouped into "Other" and
 * every slice is labelled with its own figure beside the ring. The ring itself
 * carries the shape of the split; the numbers do the precise work.
 *
 * A single slice at 100% is drawn as a plain circle: an arc that starts and
 * ends at the same point renders as nothing at all in SVG.
 */
export function DonutChart({
  slices,
  total,
  centreLabel,
  format = money,
  shortFormat = shortMoney,
  emptyLabel = "Nothing to split yet",
  hues = SLICE_HUES,
}: {
  slices: { label: string; value: number }[];
  total: number;
  centreLabel: string;
  /** The figure in the middle; rupees by default. */
  format?: (n: number) => string;
  /** The figure on each legend row; short rupees by default. */
  shortFormat?: (n: number) => string;
  emptyLabel?: string;
  /**
   * The series hues, in order - a run of adjacent --viz-* slots, which is what
   * the palette validated. Defaults to slots 1-4.
   */
  hues?: string[];
}) {
  const [hover, setHover] = useState<number | null>(null);

  const shown = slices.filter((s) => s.value > 0);
  if (!shown.length || total <= 0) {
    return (
      <div className="flex h-[168px] items-center justify-center text-sm text-zinc-400">
        {emptyLabel}
      </div>
    );
  }

  const SIZE = 168;
  const c = SIZE / 2;
  const THICK = 26;
  // The ring must fit its box even when a slice is hovered and drawn 6px
  // thicker: centre minus half the widest stroke, minus 1px. At R = 74 the
  // outer edge (74 + 13 = 87) ran past the 84px half-width and was clipped.
  const R = c - (THICK + 6) / 2 - 1;

  // Each slice starts where every slice before it ended, worked out from the
  // list rather than from a running variable - a value mutated during render is
  // a value that can be left half-updated when React re-renders mid-pass.
  const arcs = shown.map((s, i) => {
    const before = shown.slice(0, i).reduce((n, x) => n + x.value, 0) / total;
    const frac = s.value / total;
    const from = before;
    const to = before + frac;
    const [x0, y0] = onCircle(c, c, R, from);
    const [x1, y1] = onCircle(c, c, R, to);
    const large = frac > 0.5 ? 1 : 0;
    return {
      ...s,
      frac,
      // By position in the list given, not among the non-empty ones: colour
      // follows the entity, so an empty slice never repaints the rest.
      hue: hues[slices.indexOf(s) % hues.length],
      // A full circle has no arc to draw - two identical points would vanish.
      d:
        frac >= 0.999
          ? `M ${c - R} ${c} A ${R} ${R} 0 1 1 ${c + R} ${c} A ${R} ${R} 0 1 1 ${c - R} ${c}`
          : `M ${x0} ${y0} A ${R} ${R} 0 ${large} 1 ${x1} ${y1}`,
    };
  });

  return (
    <div className="flex flex-wrap items-center gap-5">
      <svg viewBox={`0 0 ${SIZE} ${SIZE}`} width={SIZE} height={SIZE} role="img" className="shrink-0">
        {arcs.map((a, i) => (
          <path
            key={i}
            d={a.d}
            fill="none"
            stroke={a.hue}
            strokeWidth={hover === i ? THICK + 6 : THICK}
            strokeLinecap="butt"
            opacity={hover === null || hover === i ? 1 : 0.45}
            onMouseEnter={() => setHover(i)}
            onMouseLeave={() => setHover(null)}
            className="transition-[stroke-width,opacity]"
          />
        ))}
        {/* The total sits where the pie's middle would have been - the one
            number everybody looks for, in the space a ring gives back. */}
        <text
          x={c}
          y={c - 2}
          textAnchor="middle"
          className="fill-zinc-900 text-[15px] font-semibold dark:fill-zinc-100"
        >
          {hover === null ? format(total) : format(arcs[hover].value)}
        </text>
        <text x={c} y={c + 14} textAnchor="middle" className="fill-zinc-400 text-[10px]">
          {hover === null ? centreLabel : `${Math.round(arcs[hover].frac * 100)}% · ${arcs[hover].label}`}
        </text>
      </svg>

      {/* Every slice labelled: four rows are quicker to read than four arcs,
          and identity never rests on colour alone. */}
      <div className="min-w-[9rem] flex-1 space-y-1.5">
        {arcs.map((a, i) => (
          <div
            key={i}
            onMouseEnter={() => setHover(i)}
            onMouseLeave={() => setHover(null)}
            className={`flex items-center gap-2 text-sm ${hover === i ? "" : "opacity-90"}`}
          >
            <span
              className="h-2.5 w-2.5 shrink-0 rounded-full"
              style={{ backgroundColor: a.hue }}
              aria-hidden
            />
            <span className="min-w-0 flex-1 truncate" title={a.label}>
              {a.label}
            </span>
            <span className="shrink-0 tabular-nums text-zinc-500">
              {Math.round(a.frac * 100)}%
            </span>
            <span className="shrink-0 font-medium tabular-nums">{shortFormat(a.value)}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

/**
 * The top few by value, with everything else folded into one row.
 *
 * Four is the ceiling because the palette holds four validated hues; a fifth
 * would mean inventing one.
 */
export function topSlices(rows: { label: string; value: number }[], keep = 3) {
  const sorted = [...rows].filter((r) => r.value > 0).sort((a, b) => b.value - a.value);
  if (sorted.length <= keep + 1) return sorted;
  const rest = sorted.slice(keep).reduce((n, r) => n + r.value, 0);
  return [...sorted.slice(0, keep), { label: `Other (${sorted.length - keep})`, value: rest }];
}

/**
 * Part and whole per category: each row is one bar split into its series
 * (contract / regular acres of a crop), ranked by the row's total.
 *
 * Two or more series, so a legend sits above; the row total is the one direct
 * label, and the split is on hover. Segments are separated by a 2px surface
 * gap, and colour follows the series - never its position in the row.
 */
export function StackedBars({
  rows,
  series,
  format = money,
  emptyLabel = "Nothing to show",
  hues = SLICE_HUES,
}: {
  rows: { label: string; values: number[] }[];
  /** Series names, in the order of each row's `values`. Four at most. */
  series: string[];
  format?: (n: number) => string;
  emptyLabel?: string;
  /**
   * The series hues, in order - a run of adjacent --viz-* slots, which is what
   * the palette validated. Defaults to slots 1-4.
   */
  hues?: string[];
}) {
  const [hover, setHover] = useState<number | null>(null);
  if (rows.length === 0) {
    return <p className="py-8 text-center text-sm text-zinc-400">{emptyLabel}</p>;
  }
  const totals = rows.map((r) => r.values.reduce((n, v) => n + v, 0));
  const max = Math.max(...totals, 1);

  return (
    <div>
      <div className="mb-3 flex flex-wrap gap-x-4 gap-y-1 text-xs text-zinc-500">
        {series.map((s, i) => (
          <span key={s} className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-sm" style={{ backgroundColor: hues[i] }} aria-hidden />
            {s}
          </span>
        ))}
      </div>
      <div className="space-y-3">
        {rows.map((r, ri) => (
          <div
            key={r.label}
            className="relative"
            onMouseEnter={() => setHover(ri)}
            onMouseLeave={() => setHover(null)}
          >
            <div className="mb-1 flex items-baseline justify-between gap-3 text-sm">
              <span className="min-w-0 truncate" title={r.label}>
                {r.label}
              </span>
              <span className="shrink-0 font-semibold tabular-nums">{format(totals[ri])}</span>
            </div>
            <div className="flex h-3 w-full gap-[2px] overflow-hidden rounded-[4px] bg-zinc-100 dark:bg-zinc-800">
              {r.values.map((v, si) =>
                v > 0 ? (
                  <div
                    key={si}
                    className={`h-full transition-opacity ${hover === null || hover === ri ? "" : "opacity-60"}`}
                    style={{ width: `${(v / max) * 100}%`, backgroundColor: hues[si] }}
                  />
                ) : null
              )}
            </div>
            {/* The split, on hover: the bar shows its shape, this gives the figures. */}
            {hover === ri ? (
              <div className="pointer-events-none absolute right-0 top-full z-10 mt-1 w-max rounded-lg border border-zinc-200 bg-white px-2.5 py-1.5 text-xs shadow-lg dark:border-zinc-700 dark:bg-zinc-900">
                <div className="font-semibold">{r.label}</div>
                {series.map((s, si) => (
                  <div key={s} className="flex items-center gap-1.5 text-zinc-500">
                    <span className="h-2 w-2 rounded-sm" style={{ backgroundColor: hues[si] }} aria-hidden />
                    {s}: <span className="tabular-nums text-zinc-700 dark:text-zinc-200">{format(r.values[si] ?? 0)}</span>
                  </div>
                ))}
              </div>
            ) : null}
          </div>
        ))}
      </div>
    </div>
  );
}

/**
 * Magnitude as upright columns, one per category, tallest wherever it falls.
 *
 * One series and one hue. The value sits above each column and the name below,
 * truncated on a narrow screen; the full name and figure are on hover.
 */
export function ColumnChart({
  rows,
  height = 200,
  format = money,
  unit = "",
  emptyLabel = "Nothing to show",
  color = BLUE,
  tipFormat,
}: {
  rows: { label: string; value: number }[];
  height?: number;
  /** The figure above each column - keep it short. */
  format?: (n: number) => string;
  /** The exact figure in the hover; `format` when not given. */
  tipFormat?: (n: number) => string;
  /** Said after the figure in the hover, e.g. "farmers". */
  unit?: string;
  emptyLabel?: string;
  /** The series hue, a --viz-* variable. Blue by default. */
  color?: string;
}) {
  const [hover, setHover] = useState<number | null>(null);
  if (rows.length === 0) {
    return <p className="py-8 text-center text-sm text-zinc-400">{emptyLabel}</p>;
  }
  const max = Math.max(...rows.map((r) => r.value), 1);

  return (
    <div>
      <div
        className="flex items-end gap-2 border-b border-zinc-200 sm:gap-3 dark:border-zinc-800"
        style={{ height }}
      >
        {rows.map((r, i) => (
          <div
            key={r.label}
            className="relative flex h-full min-w-0 flex-1 flex-col items-center justify-end"
            onMouseEnter={() => setHover(i)}
            onMouseLeave={() => setHover(null)}
          >
            <span className="mb-1 text-xs font-semibold tabular-nums">{format(r.value)}</span>
            <div
              className={`w-full max-w-12 rounded-t-[4px] transition-opacity ${hover === null || hover === i ? "" : "opacity-60"}`}
              style={{ height: `${Math.max((r.value / max) * 85, r.value > 0 ? 2 : 0)}%`, backgroundColor: color }}
            />
            {hover === i ? (
              <div
                className={`pointer-events-none absolute bottom-full z-10 mb-1 w-max max-w-[14rem] rounded-lg border border-zinc-200 bg-white px-2.5 py-1.5 text-xs shadow-lg dark:border-zinc-700 dark:bg-zinc-900 ${
                  i === 0 ? "left-0" : i === rows.length - 1 ? "right-0" : "left-1/2 -translate-x-1/2"
                }`}
              >
                <div className="font-semibold">{r.label}</div>
                <div className="text-zinc-500">
                  {(tipFormat ?? format)(r.value)}
                  {unit ? ` ${unit}` : ""}
                </div>
              </div>
            ) : null}
          </div>
        ))}
      </div>
      <div className="mt-1.5 flex gap-2 sm:gap-3">
        {rows.map((r) => (
          <span key={r.label} className="min-w-0 flex-1 truncate text-center text-xs text-zinc-500" title={r.label}>
            {r.label}
          </span>
        ))}
      </div>
    </div>
  );
}

/**
 * One whole split into a few parts, as a single wide bar with each part's
 * figure and share written out large beneath it.
 *
 * For a two- or three-way split a ring wastes most of its area on a hole;
 * this reads in one glance and leaves room for the numbers. Parts are
 * separated by a 2px surface gap and labelled, so identity is not colour alone.
 */
export function SplitBar({
  parts,
  format = money,
  hues = SLICE_HUES,
  emptyLabel = "Nothing to split yet",
}: {
  parts: { label: string; value: number }[];
  format?: (n: number) => string;
  /** One per part, in order - adjacent --viz-* slots. */
  hues?: string[];
  emptyLabel?: string;
}) {
  const [hover, setHover] = useState<number | null>(null);
  const total = parts.reduce((n, p) => n + p.value, 0);
  if (total <= 0) {
    return <p className="py-8 text-center text-sm text-zinc-400">{emptyLabel}</p>;
  }
  return (
    <div>
      <div className="flex h-5 w-full gap-[2px] overflow-hidden rounded-[6px] bg-zinc-100 dark:bg-zinc-800">
        {parts.map((p, i) =>
          p.value > 0 ? (
            <div
              key={p.label}
              title={`${p.label}: ${format(p.value)} (${Math.round((p.value / total) * 100)}%)`}
              onMouseEnter={() => setHover(i)}
              onMouseLeave={() => setHover(null)}
              className={`h-full transition-opacity ${hover === null || hover === i ? "" : "opacity-50"}`}
              style={{ width: `${(p.value / total) * 100}%`, backgroundColor: hues[i % hues.length] }}
            />
          ) : null
        )}
      </div>
      <div className="mt-4 grid gap-3" style={{ gridTemplateColumns: `repeat(${parts.length}, minmax(0, 1fr))` }}>
        {parts.map((p, i) => (
          <div
            key={p.label}
            onMouseEnter={() => setHover(i)}
            onMouseLeave={() => setHover(null)}
            className={`min-w-0 rounded-lg p-3 ring-1 ring-zinc-200 transition dark:ring-zinc-800 ${hover === i ? "bg-zinc-50 dark:bg-zinc-900" : ""}`}
          >
            <div className="flex items-center gap-1.5 text-xs text-zinc-500">
              <span className="h-2.5 w-2.5 shrink-0 rounded-sm" style={{ backgroundColor: hues[i % hues.length] }} aria-hidden />
              <span className="truncate">{p.label}</span>
            </div>
            <div className="mt-1 truncate text-lg font-semibold tabular-nums">{format(p.value)}</div>
            <div className="text-xs tabular-nums text-zinc-500">{Math.round((p.value / total) * 100)}% of total</div>
          </div>
        ))}
      </div>
    </div>
  );
}

/**
 * Ranked magnitudes as a thin stem and a dot - a bar chart with the ink taken
 * out, for a list that sits beside other bars and should not look like them.
 */
export function LollipopChart({
  rows,
  format = money,
  color = BLUE,
  emptyLabel = "Nothing to show",
}: {
  rows: { label: string; value: number; sub?: string }[];
  format?: (n: number) => string;
  color?: string;
  emptyLabel?: string;
}) {
  if (rows.length === 0) {
    return <p className="py-8 text-center text-sm text-zinc-400">{emptyLabel}</p>;
  }
  const max = Math.max(...rows.map((r) => r.value), 1);
  return (
    <div className="space-y-3">
      {rows.map((r) => {
        const pct = Math.max((r.value / max) * 100, r.value > 0 ? 3 : 0);
        return (
          <div key={r.label} title={`${r.label}: ${format(r.value)}${r.sub ? ` · ${r.sub}` : ""}`}>
            <div className="mb-1 flex items-baseline justify-between gap-3 text-sm">
              <span className="min-w-0 truncate">{r.label}</span>
              <span className="shrink-0 font-semibold tabular-nums">{format(r.value)}</span>
            </div>
            <div className="relative h-3">
              <div className="absolute inset-x-0 top-1/2 h-px -translate-y-1/2 bg-zinc-200 dark:bg-zinc-800" />
              <div
                className="absolute left-0 top-1/2 h-[2px] -translate-y-1/2 rounded-full"
                style={{ width: `${pct}%`, backgroundColor: color }}
              />
              {/* The dot sits on the end of the stem, ringed in the surface colour. */}
              <div
                className="absolute top-1/2 h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-full ring-2 ring-white dark:ring-zinc-950"
                style={{ left: `${pct}%`, backgroundColor: color }}
              />
            </div>
            {r.sub ? <div className="mt-0.5 text-xs text-zinc-400">{r.sub}</div> : null}
          </div>
        );
      })}
    </div>
  );
}

function Empty({ height, label }: { height: number; label: string }) {
  return (
    <div
      className="flex items-center justify-center text-sm text-zinc-400"
      style={{ height }}
    >
      {label}
    </div>
  );
}

/**
 * Change against a zero line: each bar rises above it for a gain and falls
 * below it for a loss - the crop's greenness from one satellite image to the
 * next, say.
 *
 * Polarity is carried by position first (above or below the line) and by the
 * signed figure in the hover, so the two hues are a second cue, never the
 * only one. Changes inside `steady` draw in neutral gray: noise between two
 * images is not growth. The scale is symmetric about zero, so a drop and a
 * gain of the same size are bars of the same length.
 */
export function DivergingBars({
  rows,
  height = 220,
  format = (n: number) => `${n > 0 ? "+" : n < 0 ? "−" : ""}${Math.abs(n).toFixed(2)}`,
  steady = 0,
  up = "var(--viz-6)",
  down = "var(--viz-8)",
  emptyLabel = "Nothing to compare",
  highlight = null,
  onPick,
}: {
  rows: { label: string; value: number; title?: string; notes?: string[] }[];
  height?: number;
  format?: (n: number) => string;
  /** Changes this small or smaller are drawn neutral ("steady"). */
  steady?: number;
  up?: string;
  down?: string;
  emptyLabel?: string;
  /** A bar to keep marked (the open image). */
  highlight?: number | null;
  /** Clicking a bar. */
  onPick?: (i: number) => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [W, setW] = useState(800);
  const [hover, setHover] = useState<number | null>(null);
  const empty = rows.length === 0;
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(([entry]) => setW(Math.max(260, Math.round(entry.contentRect.width))));
    ro.observe(el);
    return () => ro.disconnect();
  }, [empty]);

  if (empty) return <Empty height={height} label={emptyLabel} />;

  const H = height;
  const PAD = { top: 14, right: 12, bottom: 26, left: 48 };
  const iw = W - PAD.left - PAD.right;
  const ih = H - PAD.top - PAD.bottom;
  // Symmetric, and never so tight that a tiny wobble fills the plot.
  const lim = Math.max(...rows.map((r) => Math.abs(r.value)), steady * 3, 0.05) * 1.1;
  const y = (v: number) => PAD.top + ih / 2 - (v / lim) * (ih / 2);
  const zero = y(0);
  const band = iw / rows.length;
  // Thin marks: at most 24px, and the rest of the band is air (>= 2px gap).
  const bw = Math.max(2, Math.min(24, band * 0.62, band - 2));
  const cx = (i: number) => PAD.left + band * i + band / 2;
  const R = Math.min(4, bw / 2);

  const fit = Math.max(2, Math.min(8, Math.floor(iw / 60)));
  const every = Math.max(1, Math.ceil(rows.length / fit));
  const ticks = [-lim / 1.1, 0, lim / 1.1];

  const hueOf = (v: number) => (Math.abs(v) <= steady ? "#85858d" : v > 0 ? up : down);

  /** A bar with a 4px rounded data end, square where it meets the zero line. */
  const barPath = (i: number, v: number) => {
    const x0 = cx(i) - bw / 2;
    const x1 = x0 + bw;
    const end = y(v);
    const h = Math.abs(end - zero);
    if (h < 0.5) return `M${x0},${zero - 0.75}H${x1}V${zero + 0.75}H${x0}Z`;
    const r = Math.min(R, h);
    return v >= 0
      ? `M${x0},${zero}V${end + r}Q${x0},${end} ${x0 + r},${end}H${x1 - r}Q${x1},${end} ${x1},${end + r}V${zero}Z`
      : `M${x0},${zero}V${end - r}Q${x0},${end} ${x0 + r},${end}H${x1 - r}Q${x1},${end} ${x1},${end - r}V${zero}Z`;
  };

  const tipAt = hover === null ? 0.5 : cx(hover) / W;
  const tipShift = tipAt < 0.25 ? "" : tipAt > 0.75 ? "-translate-x-full" : "-translate-x-1/2";
  const marked = hover ?? highlight;

  return (
    <div ref={box} className="relative w-full">
      <svg viewBox={`0 0 ${W} ${H}`} className="block w-full" role="img" aria-label="Change from each image to the next" style={{ height }}>
        {/* Recessive grid, and the zero line a step stronger: it is the baseline. */}
        {ticks.map((t, i) => (
          <g key={i}>
            <line
              x1={PAD.left}
              x2={W - PAD.right}
              y1={y(t)}
              y2={y(t)}
              className={t === 0 ? "stroke-zinc-300 dark:stroke-zinc-700" : "stroke-zinc-200 dark:stroke-zinc-800"}
              strokeWidth="1"
            />
            <text x={PAD.left - 8} y={y(t) + 4} textAnchor="end" className="fill-zinc-400 text-[11px]">
              {t === 0 ? "0" : format(t)}
            </text>
          </g>
        ))}

        {marked != null && rows[marked] ? (
          <rect x={cx(marked) - band / 2} y={PAD.top} width={band} height={ih} className="fill-zinc-100 dark:fill-zinc-900" />
        ) : null}

        {rows.map((r, i) => (
          <path
            key={`b${i}`}
            d={barPath(i, r.value)}
            fill={hueOf(r.value)}
            className={`transition-opacity ${marked === null || marked === i ? "" : "opacity-55"}`}
          />
        ))}

        {rows.map((r, i) => (
          <text key={`x${i}`} x={cx(i)} y={H - 8} textAnchor="middle" className="fill-zinc-400 text-[11px]">
            {i % every === 0 ? r.label : ""}
          </text>
        ))}

        {/* Each bar owns its full-height band: a 6px bar is too thin to aim at. */}
        {rows.map((r, i) => (
          <rect
            key={`h${i}`}
            x={cx(i) - band / 2}
            y={PAD.top}
            width={band}
            height={ih}
            fill="transparent"
            className={onPick ? "cursor-pointer" : undefined}
            onMouseEnter={() => setHover(i)}
            onMouseLeave={() => setHover(null)}
            onClick={onPick ? () => onPick(i) : undefined}
          />
        ))}
      </svg>

      {hover !== null ? (
        <div
          className={`pointer-events-none absolute z-10 w-max max-w-[16rem] ${tipShift} rounded-lg border border-zinc-200 bg-white px-2.5 py-1.5 text-xs shadow-lg dark:border-zinc-700 dark:bg-zinc-900`}
          style={{ left: `${tipAt * 100}%`, top: 0 }}
        >
          <div className="font-semibold">{rows[hover].title ?? rows[hover].label}</div>
          <div className="flex items-center gap-1.5 text-zinc-700 dark:text-zinc-200">
            <span className="inline-block h-2 w-2 rounded-sm" style={{ background: hueOf(rows[hover].value) }} />
            <span className="font-semibold tabular-nums">{format(rows[hover].value)}</span>
            <span className="text-zinc-500">
              {Math.abs(rows[hover].value) <= steady ? "steady" : rows[hover].value > 0 ? "gain" : "drop"}
            </span>
          </div>
          {rows[hover].notes?.map((n, i) => (
            <div key={i} className="text-zinc-500">
              {n}
            </div>
          ))}
        </div>
      ) : null}
    </div>
  );
}
