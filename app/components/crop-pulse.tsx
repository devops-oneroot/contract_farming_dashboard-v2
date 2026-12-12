"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode, type RefObject } from "react";
import {
  Bug,
  ChevronLeft,
  ChevronRight,
  Cloud,
  CloudDrizzle,
  CloudFog,
  CloudLightning,
  CloudRain,
  CloudSnow,
  CloudSun,
  Droplets,
  FlaskConical,
  Images,
  Info,
  Layers,
  Leaf,
  ListOrdered,
  MapPin,
  Plus,
  RefreshCw,
  Satellite,
  ShieldCheck,
  Sprout,
  Sun,
  Thermometer,
  Trash2,
  // TrendingDown, // PAUSED with the summary cards
  TrendingUp,
  TriangleAlert,
  Wind,
  X,
  type LucideIcon,
} from "lucide-react";
import {
  api,
  type DiseaseReport,
  type FarmSatellite,
  type FarmSoil,
  type FarmWeather,
  type InsightMissing,
  type RiskItem,
  type RiskLevel,
  type SatelliteScene,
  type SoilTest,
  type SoilTestInput,
  type WeatherDay,
} from "../lib/api";
import { useDateRange } from "../lib/date-range";
import { DivergingBars, TrendChart } from "./charts";
import { Loader, Spinner } from "./loading";
import { PhotoThumb } from "./lightbox";

/**
 * NOW SHOWING ONLY two sections: the growth curve (Sentinel-2 NDVI over the
 * dates picked in the filter bar) and the farm from space (the current image
 * and the two clear images before it). Everything else - summary cards, the
 * change bars, the before / current / after table, image history, weather,
 * soil moisture, disease risk, soil & NPK, leaf water and nitrogen - is PAUSED:
 * its code is kept in this file, commented out where it was rendered or fetched.
 *
 * Crop Pulse: the farm seen from outside - Sentinel-2 crop health and every
 * picture the satellite took, weather and rain forecast, modelled soil
 * moisture, soil properties, and weather-driven disease and pest risk - next
 * to the farm's own lab soil tests and the disease reports field staff raised.
 *
 * Dates come from the dashboard's common filter under the top bar (the same
 * range every screen uses). The tab shows:
 *   - the satellite images taken in that range, the latest one opened;
 *   - the range's weather (one day in detail, or totals for several);
 *   - soil moisture, disease risk and the soil test as of the range's end.
 * "Clear" (all dates) shows the whole history as of today.
 *
 * Every section loads on its own, so the quick ones show while the slow ones
 * (satellite, the first time) are still being measured, and one source being
 * down never blanks the rest.
 */

// ---------------------------------------------------------------- dates & formatting

/** How far back weather can be shown (the backend's limit), and forward (the forecast). */
const WEATHER_BACK_DAYS = 200;
const FORECAST_DAYS = 15;

const localToday = () => new Date().toLocaleDateString("en-CA");
const addDays = (iso: string, n: number) => {
  const d = new Date(`${iso}T00:00:00`);
  d.setDate(d.getDate() + n);
  return d.toLocaleDateString("en-CA");
};
const daysBetween = (a: string, b: string) =>
  Math.round((new Date(`${b}T00:00:00`).getTime() - new Date(`${a}T00:00:00`).getTime()) / 86_400_000);
const asDate = (iso: string) => new Date(`${iso.slice(0, 10)}T00:00:00`);
const fmtDay = (iso: string) => asDate(iso).toLocaleDateString(undefined, { day: "numeric", month: "short" });
const fmtLong = (iso: string) =>
  asDate(iso).toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short", year: "numeric" });
const fmtWeekday = (iso: string) => asDate(iso).toLocaleDateString(undefined, { weekday: "short" });
const fmtWhen = (iso: string) =>
  new Date(iso).toLocaleString(undefined, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
const fmtMonth = (ym: string) =>
  new Date(Number(ym.slice(0, 4)), Number(ym.slice(5, 7)) - 1, 1).toLocaleDateString(undefined, { month: "long", year: "numeric" });
const pct = (v: number | null | undefined, dp = 0) => (v == null ? "—" : `${(v * 100).toFixed(dp)}%`);
const n2 = (v: number | null | undefined) => (v == null ? "—" : v.toFixed(2));
const isOk = <T extends { status: string }>(v: T | InsightMissing | null): v is T => !!v && v.status === "ok";
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
const avg = (xs: (number | null)[]) => {
  const v = xs.filter((x): x is number => x != null);
  return v.length ? v.reduce((s, x) => s + x, 0) / v.length : null;
};

function weatherLook(code: number | null): { label: string; icon: LucideIcon } {
  if (code == null) return { label: "—", icon: Cloud };
  if (code === 0) return { label: "Clear", icon: Sun };
  if (code <= 2) return { label: "Partly cloudy", icon: CloudSun };
  if (code === 3) return { label: "Overcast", icon: Cloud };
  if (code === 45 || code === 48) return { label: "Fog", icon: CloudFog };
  if (code >= 51 && code <= 57) return { label: "Drizzle", icon: CloudDrizzle };
  if ((code >= 61 && code <= 67) || (code >= 80 && code <= 82))
    return { label: code >= 65 || code === 82 ? "Heavy rain" : "Rain", icon: CloudRain };
  if ((code >= 71 && code <= 77) || code === 85 || code === 86) return { label: "Snow", icon: CloudSnow };
  if (code >= 95) return { label: "Thunderstorm", icon: CloudLightning };
  return { label: "Cloudy", icon: Cloud };
}

/** The common filter's range, as Crop Pulse uses it. */
type Range = {
  from: string;
  to: string;
  /** No dates set: the whole history, as of today. */
  all: boolean;
  /** One day picked. */
  single: boolean;
  /** The day risk, moisture and the soil test are shown as of: the range's end, within reach. */
  asOf: string;
  label: string;
  has: (iso: string) => boolean;
};

function makeRange(from: string, to: string, today: string): Range {
  const all = !from && !to;
  const single = !!from && from === to;
  const asOf = [[to || today, addDays(today, -WEATHER_BACK_DAYS)].sort()[1], addDays(today, FORECAST_DAYS)].sort()[0];
  const label = all
    ? "All dates"
    : single
      ? from === today
        ? `Today, ${fmtDay(from)}`
        : fmtLong(from)
      : from && to
        ? `${fmtDay(from)} – ${fmtDay(to)}`
        : from
          ? `From ${fmtDay(from)}`
          : `Until ${fmtDay(to)}`;
  return {
    from,
    to,
    all,
    single,
    asOf,
    label,
    has: (iso) => (!from || iso >= from) && (!to || iso <= to),
  };
}

// ---------------------------------------------------------------- tones & readings

type Tone = "good" | "warn" | "bad" | "neutral";
const TONE: Record<Tone, string> = {
  good: "bg-green-100 text-green-800 dark:bg-green-950/50 dark:text-green-300",
  warn: "bg-amber-100 text-amber-800 dark:bg-amber-950/50 dark:text-amber-300",
  bad: "bg-red-100 text-red-700 dark:bg-red-950/50 dark:text-red-300",
  neutral: "bg-zinc-100 text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300",
};
const ICON_TONE: Record<Tone, string> = {
  good: "bg-green-100 text-green-700 dark:bg-green-950/60 dark:text-green-300",
  warn: "bg-amber-100 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300",
  bad: "bg-red-100 text-red-600 dark:bg-red-950/60 dark:text-red-300",
  neutral: "bg-brand-100 text-brand-700 dark:bg-brand-950/60 dark:text-brand-300",
};
const EDGE_TONE: Record<Tone, string> = {
  good: "from-green-400 to-green-600",
  warn: "from-amber-400 to-amber-600",
  bad: "from-red-400 to-red-600",
  neutral: "from-brand-400 to-brand-600",
};
function Pill({ tone, children }: { tone: Tone; children: ReactNode }) {
  return (
    <span className={`inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold ${TONE[tone]}`}>
      {children}
    </span>
  );
}

/** Colour scales shared by the pictures' legends and the gauges. */
const SCALE = {
  ndvi: "linear-gradient(90deg,#a50026,#f46d43,#fee08b,#d9ef8b,#66bd63,#006837)",
  ndmi: "linear-gradient(90deg,#543005,#bf812d,#f6e8c3,#c7eae5,#35978f,#003c30)",
  ndre: "linear-gradient(90deg,#f2f0f7,#cbc9e2,#9e9ac8,#756bb1,#54278f)",
  water: "linear-gradient(90deg,#d7301f,#fc8d59,#fee08b,#91cf60,#1a9850,#2b83ba)",
  nutrient: "linear-gradient(90deg,#ef4444,#f59e0b,#22c55e)",
};

/** What an index value means for a crop. Thresholds are the usual field rules of thumb. */
const INDEX = {
  ndvi: {
    label: "Greenness",
    code: "NDVI",
    color: "var(--viz-6)",
    icon: Leaf,
    range: [0, 0.9] as [number, number],
    scale: SCALE.ndvi,
    about: "How green and dense the canopy is. Rises as the crop grows; drops with stress, harvest or damage.",
    read: (v: number): [string, Tone] =>
      v < 0.2
        ? ["Bare soil / very sparse", "bad"]
        : v < 0.35
          ? ["Sparse or stressed", "warn"]
          : v < 0.5
            ? ["Moderate", "neutral"]
            : v < 0.7
              ? ["Healthy, dense", "good"]
              : ["Very dense", "good"],
  },
  ndmi: {
    label: "Leaf water",
    code: "NDMI",
    color: "var(--viz-1)",
    icon: Droplets,
    range: [-0.3, 0.5] as [number, number],
    scale: SCALE.ndmi,
    about: "Water held in the leaves. A fall while vigour holds is an early sign of water stress.",
    read: (v: number): [string, Tone] =>
      v < 0 ? ["Water stress likely", "bad"] : v < 0.15 ? ["Low – watch", "warn"] : v < 0.35 ? ["Adequate", "good"] : ["High", "good"],
  },
  ndre: {
    label: "Nitrogen signal",
    code: "NDRE",
    color: "var(--viz-7)",
    icon: Sprout,
    range: [0, 0.6] as [number, number],
    scale: SCALE.ndre,
    about: "Red-edge chlorophyll. Low on a grown crop points to nitrogen shortfall – compare images, not farms.",
    read: (v: number): [string, Tone] => (v < 0.2 ? ["Low chlorophyll", "warn"] : v < 0.35 ? ["Moderate", "neutral"] : ["Healthy", "good"]),
  },
} as const;
type IndexKey = keyof typeof INDEX;
// eslint-disable-next-line @typescript-eslint/no-unused-vars -- PAUSED: growth-only view
const INDEX_KEYS = Object.keys(INDEX) as IndexKey[];

/** Plant-available water: 0 at wilting point, 100 at field capacity. */
function availableWater(theta: number | null | undefined, water: { fc: number; wp: number }) {
  if (theta == null) return null;
  return Math.round(((theta - water.wp) / (water.fc - water.wp)) * 100);
}
function moistureRead(paw: number | null): [string, Tone] {
  if (paw == null) return ["No data", "neutral"];
  if (paw < 30) return ["Dry – irrigate", "bad"];
  if (paw < 60) return ["Getting dry", "warn"];
  if (paw <= 105) return ["Good", "good"];
  return ["Wet / waterlogged", "warn"];
}
/** Loam, when the soil map has nothing for this spot. */
const DEFAULT_WATER = { fc: 0.27, wp: 0.12 };

const RISK_TONE: Record<RiskLevel, Tone> = { high: "bad", medium: "warn", low: "good" };
const RISK_LABEL: Record<RiskLevel, string> = { high: "High", medium: "Medium", low: "Low" };

// ---------------------------------------------------------------- data hooks

type Section<T> = {
  data: T | InsightMissing | null;
  loading: boolean;
  error: string | null;
  reload: (refresh: boolean) => void;
};

/**
 * One section's data. `key` names what is being shown (the date range, for
 * weather): a new key fetches again, and the old data stays on screen, dimmed,
 * until the new arrives - no flash of empty cards while the filter changes.
 */
function useSection<T>(load: (refresh: boolean) => Promise<T>, key = "") {
  const [st, setSt] = useState<{ key: string | null; data: T | null; error: string | null; refreshing: boolean }>({
    key: null,
    data: null,
    error: null,
    refreshing: false,
  });
  const why = (e: unknown) => (e instanceof Error ? e.message : "Could not load");
  useEffect(() => {
    let alive = true;
    load(false).then(
      (data) => alive && setSt({ key, data, error: null, refreshing: false }),
      (e) => alive && setSt((s) => ({ ...s, key, error: why(e), refreshing: false }))
    );
    return () => {
      alive = false;
    };
  }, [load, key]);
  const reload = useCallback(
    (refresh: boolean) => {
      setSt((s) => ({ ...s, refreshing: true, error: null }));
      load(refresh).then(
        (data) => setSt({ key, data, error: null, refreshing: false }),
        (e) => setSt((s) => ({ ...s, error: why(e), refreshing: false }))
      );
    },
    [load, key]
  );
  return { data: st.data, loading: st.key !== key || st.refreshing, error: st.error, reload };
}

/** Satellite pictures, fetched once per image, kind and size for the life of the page. */
const pictureCache = new Map<string, Promise<string>>();
function loadPicture(farmerId: string, item: string, kind: "tc" | "ndvi" | "ndmi" | "photo", size: 256 | 512) {
  const k = `${farmerId}|${item}|${kind}|${size}`;
  let p = pictureCache.get(k);
  if (!p) {
    p = api.farmSatelliteImage(farmerId, item, kind, size);
    p.catch(() => pictureCache.delete(k));
    pictureCache.set(k, p);
  }
  return p;
}
function usePicture(farmerId: string, item: string, kind: "tc" | "ndvi" | "ndmi" | "photo", size: 256 | 512, enabled = true) {
  const k = `${item}|${kind}|${size}`;
  const [st, setSt] = useState<{ k: string; url?: string; err?: string }>({ k: "" });
  useEffect(() => {
    if (!enabled) return undefined;
    let alive = true;
    loadPicture(farmerId, item, kind, size).then(
      (url) => alive && setSt({ k, url }),
      (e) => alive && setSt({ k, err: e instanceof Error ? e.message : "Picture failed" })
    );
    return () => {
      alive = false;
    };
  }, [farmerId, item, kind, size, enabled, k]);
  return st.k === k ? st : { k, url: undefined, err: undefined };
}

/** True once the element has scrolled near the screen - thumbnails load lazily. */
function useSeen(ref: RefObject<Element | null>) {
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el || seen) return undefined;
    const io = new IntersectionObserver(
      ([e]) => {
        if (e.isIntersecting) {
          setSeen(true);
          io.disconnect();
        }
      },
      { rootMargin: "300px" }
    );
    io.observe(el);
    return () => io.disconnect();
  }, [ref, seen]);
  return seen;
}


// ---------------------------------------------------------------- layout bits

function Card({
  icon: Icon,
  title,
  sub,
  right,
  children,
  id,
  busy,
  accent = "from-brand-500 to-brand-700",
}: {
  icon: LucideIcon;
  title: string;
  sub?: ReactNode;
  right?: ReactNode;
  children: ReactNode;
  id?: string;
  busy?: boolean;
  /** The icon badge's gradient - one per section, so the page reads in colour blocks. */
  accent?: string;
}) {
  return (
    <section
      id={id}
      className="scroll-mt-20 overflow-hidden rounded-2xl border border-zinc-200 bg-white shadow-sm dark:border-zinc-800 dark:bg-zinc-950"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-100 px-4 py-3 dark:border-zinc-800">
        <div className="flex min-w-0 items-center gap-3">
          <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br text-white shadow-sm ${accent}`}>
            <Icon size={18} />
          </span>
          <div className="min-w-0">
            <h3 className="flex items-center gap-2 text-[15px] font-semibold leading-tight">
              {title}
              {busy ? <Spinner size={13} className="text-zinc-400" /> : null}
            </h3>
            {sub ? <p className="mt-0.5 text-xs text-zinc-500">{sub}</p> : null}
          </div>
        </div>
        {right}
      </div>
      <div className={`p-4 transition-opacity ${busy ? "opacity-60" : ""}`}>{children}</div>
    </section>
  );
}

function SectionState({ s, slowNote }: { s: Section<unknown>; slowNote?: string }) {
  const missing = s.data && (s.data as { status: string }).status !== "ok" ? (s.data as InsightMissing) : null;
  if (s.loading && (!s.data || missing))
    return (
      <div className="flex flex-col items-center gap-1.5 py-10 text-sm text-zinc-500">
        <Loader />
        {slowNote ? <span className="max-w-sm text-center text-xs text-zinc-400">{slowNote}</span> : null}
      </div>
    );
  const msg = (!s.loading && s.error) || missing?.message;
  if (!msg) return null;
  return (
    <div
      className={`flex items-start gap-2 rounded-lg border p-3 text-sm ${
        missing?.status === "no_location"
          ? "border-dashed border-zinc-300 text-zinc-500 dark:border-zinc-700"
          : "border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-900 dark:bg-amber-950/30 dark:text-amber-300"
      }`}
    >
      <Info size={16} className="mt-0.5 shrink-0" />
      <span>{msg}</span>
    </div>
  );
}

/** A bar coloured along its scale with a marker where the value sits. */
function Gauge({ value, range, scale }: { value: number | null; range: [number, number]; scale: string }) {
  const at = value == null ? null : clamp(((value - range[0]) / (range[1] - range[0])) * 100, 0, 100);
  return (
    <div className="relative mt-2 h-1.5 w-full rounded-full" style={{ background: scale, opacity: value == null ? 0.3 : 1 }}>
      {at != null ? (
        <span
          className="absolute top-1/2 h-3.5 w-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white bg-zinc-900 shadow dark:border-zinc-950 dark:bg-white"
          style={{ left: `${at}%` }}
        />
      ) : null}
    </div>
  );
}

// eslint-disable-next-line @typescript-eslint/no-unused-vars -- PAUSED: only the growth curve and farm images are shown
function Tile({
  icon: Icon,
  label,
  value,
  sub,
  tone,
  gauge,
  code,
}: {
  icon: LucideIcon;
  label: string;
  value: string;
  sub?: ReactNode;
  tone?: [string, Tone];
  gauge?: { value: number | null; range: [number, number]; scale: string };
  /** A short tag after the value (NDVI, NDMI…), kept out of the label so it never truncates. */
  code?: string;
}) {
  const t = tone?.[1] ?? "neutral";
  return (
    <div className="relative min-w-0 overflow-hidden rounded-xl border border-zinc-200 bg-white p-3 pt-3.5 shadow-sm dark:border-zinc-800 dark:bg-zinc-950">
      {/* A thin coloured edge: the reading's tone at a glance across the row. */}
      <span className={`absolute inset-x-0 top-0 h-1 bg-gradient-to-r ${EDGE_TONE[t]}`} aria-hidden />
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="truncate text-[11px] font-semibold uppercase tracking-wide text-zinc-500" title={label}>
            {label}
          </div>
          <div className="mt-0.5 flex items-baseline gap-1.5">
            <span className="truncate text-2xl font-bold leading-tight tabular-nums">{value}</span>
            {code ? <span className="shrink-0 text-[10px] font-semibold text-zinc-400">{code}</span> : null}
          </div>
        </div>
        <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${ICON_TONE[t]}`}>
          <Icon size={17} />
        </span>
      </div>
      {gauge ? <Gauge {...gauge} /> : null}
      <div className="mt-2 flex flex-wrap items-center gap-1.5 text-[11px] text-zinc-500">
        {tone ? <Pill tone={tone[1]}>{tone[0]}</Pill> : null}
        {sub}
      </div>
    </div>
  );
}

function Seg<T extends string>({
  value,
  options,
  onChange,
}: {
  value: T;
  options: { value: T; label: string }[];
  onChange: (v: T) => void;
}) {
  return (
    <div className="inline-flex rounded-lg bg-zinc-100 p-0.5 dark:bg-zinc-900" role="tablist">
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="tab"
          aria-selected={value === o.value}
          onClick={() => onChange(o.value)}
          className={`whitespace-nowrap rounded-md px-2.5 py-1 text-xs font-medium transition ${
            value === o.value
              ? "bg-white text-zinc-900 shadow-sm dark:bg-zinc-800 dark:text-zinc-100"
              : "text-zinc-500 hover:text-zinc-800 dark:hover:text-zinc-200"
          }`}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

/** The farm boundary over a picture whose extent is `bbox`. */
/**
 * A gentle zoom onto the farm, as a CSS transform for the picture and its
 * boundary together: the field is centred and fills about 60% of the frame,
 * at most 2.5x so the 10 m pixels do not turn to blocks. Never moved so far
 * that the edge of the picture shows.
 */
function fieldZoom(sat: FarmSatellite): CSSProperties {
  const [minLon, minLat, maxLon, maxLat] = sat.bbox;
  const xs = sat.farm.polygon.map((p) => ((p.longitude - minLon) / (maxLon - minLon)) * 1000);
  const ys = sat.farm.polygon.map((p) => ((maxLat - p.latitude) / (maxLat - minLat)) * 1000);
  if (xs.length < 3) return {};
  const w = Math.max(...xs) - Math.min(...xs);
  const h = Math.max(...ys) - Math.min(...ys);
  const k = clamp(600 / Math.max(w, h, 1), 1, 2.5);
  const half = 500 / k;
  const cx = clamp((Math.max(...xs) + Math.min(...xs)) / 2, half, 1000 - half);
  const cy = clamp((Math.max(...ys) + Math.min(...ys)) / 2, half, 1000 - half);
  return {
    transform: `scale(${k}) translate(${(500 - cx) / 10}%, ${(500 - cy) / 10}%)`,
    transformOrigin: "50% 50%",
  };
}

function BoundaryOverlay({ sat, thin }: { sat: FarmSatellite; thin?: boolean }) {
  const [minLon, minLat, maxLon, maxLat] = sat.bbox;
  const ring = sat.farm.polygon
    .map((p) => `${((p.longitude - minLon) / (maxLon - minLon)) * 1000},${((maxLat - p.latitude) / (maxLat - minLat)) * 1000}`)
    .join(" ");
  // The farm's edge: a solid dark line on a white halo that reads on green,
  // brown and grey alike. Widths in screen pixels, so a small thumbnail, a
  // large picture and a zoomed one (fieldZoom) all draw the same line.
  return (
    <svg viewBox="0 0 1000 1000" className="pointer-events-none absolute inset-0 h-full w-full" aria-hidden>
      <polygon points={ring} fill="none" stroke="#fff" strokeWidth={thin ? 4 : 5} strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
      <polygon points={ring} fill="none" stroke="#0a0a0a" strokeWidth={thin ? 2 : 2.5} strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

// ---------------------------------------------------------------- main

const SECTIONS = [
  { id: "pulse-overview", label: "Summary", icon: Sprout },
  { id: "pulse-growth", label: "Growth charts", icon: TrendingUp },
  { id: "pulse-changes", label: "Before · After", icon: ListOrdered },
  { id: "pulse-satellite", label: "Farm image", icon: Satellite },
  { id: "pulse-history", label: "Image history", icon: Images },
  // PAUSED - this view shows the crop's growth only:
  // { id: "pulse-weather", label: "Weather", icon: CloudSun },
  // { id: "pulse-moisture", label: "Soil moisture", icon: Layers },
  // { id: "pulse-risk", label: "Disease risk", icon: Bug },
  // { id: "pulse-soil", label: "Soil & NPK", icon: FlaskConical },
];

/**
 * The page's own contents bar: pinned to the top of the page while it
 * scrolls, the section in view lit up, a click scrolls to one.
 */
// eslint-disable-next-line @typescript-eslint/no-unused-vars -- PAUSED: only the growth curve and farm images are shown
function SectionNav({
  busy,
  onRefresh,
  farm,
}: {
  busy: boolean;
  onRefresh: () => void;
  farm: FarmWeather["farm"] | null;
}) {
  const [active, setActive] = useState(SECTIONS[0].id);
  useEffect(() => {
    const els = SECTIONS.map((s) => document.getElementById(s.id)).filter((e): e is HTMLElement => !!e);
    const io = new IntersectionObserver(
      (entries) => {
        const seen = entries.filter((e) => e.isIntersecting).sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top);
        if (seen[0]) setActive(seen[0].target.id);
      },
      // The band just under the bar counts as "in view".
      { rootMargin: "-90px 0px -55% 0px" }
    );
    els.forEach((e) => io.observe(e));
    return () => io.disconnect();
  }, []);
  return (
    <nav
      aria-label="Sections"
      className="sticky top-0 z-20 -mx-1 flex items-center gap-2 rounded-2xl border border-zinc-200/80 bg-white/90 p-1.5 shadow-sm backdrop-blur-md dark:border-zinc-800 dark:bg-zinc-950/90"
    >
      <span className="hidden shrink-0 items-center gap-1.5 pl-1.5 pr-1 text-xs font-bold text-teal-700 lg:inline-flex dark:text-teal-300">
        <Satellite size={15} /> Crop Pulse
      </span>
      <span className="hidden h-5 w-px shrink-0 bg-zinc-200 lg:block dark:bg-zinc-800" aria-hidden />
      <div className="scroll-thin flex min-w-0 flex-1 gap-1 overflow-x-auto">
        {SECTIONS.map((x) => {
          const on = active === x.id;
          return (
            <button
              key={x.id}
              type="button"
              onClick={() => document.getElementById(x.id)?.scrollIntoView({ behavior: "smooth", block: "start" })}
              className={`inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl px-3 py-1.5 text-xs font-semibold transition ${
                on
                  ? "bg-gradient-to-r from-emerald-600 to-teal-700 text-white shadow-sm"
                  : "text-zinc-600 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-900"
              }`}
            >
              <x.icon size={13} /> {x.label}
            </button>
          );
        })}
      </div>
      {farm ? (
        <span
          className="hidden shrink-0 rounded-full bg-emerald-50 px-2.5 py-1 text-[11px] font-semibold text-emerald-800 xl:inline dark:bg-emerald-950/50 dark:text-emerald-300"
          title={`${farm.centre.latitude.toFixed(5)}, ${farm.centre.longitude.toFixed(5)}`}
        >
          {farm.source === "boundary" ? `Boundary${farm.areaAcres != null ? ` · ${farm.areaAcres.toFixed(2)} ac` : ""}` : "GPS point only"}
        </span>
      ) : null}
      <button
        type="button"
        onClick={onRefresh}
        disabled={busy}
        className="inline-flex shrink-0 items-center gap-1.5 rounded-xl border border-zinc-200 px-2.5 py-1.5 text-xs font-semibold text-zinc-700 hover:bg-zinc-50 disabled:opacity-70 dark:border-zinc-700 dark:text-zinc-200 dark:hover:bg-zinc-900"
        title="Ask every source for fresh data now, instead of the copy saved in the last hour"
      >
        <RefreshCw size={13} className={busy ? "animate-spin" : ""} />
        <span className="hidden sm:inline">{busy ? "Updating…" : "Fetch fresh data"}</span>
      </button>
    </nav>
  );
}

export function CropPulse({
  farmerId,
  // Used by the soil-test section, PAUSED in this growth-only view.
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  canAdd,
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  canDelete,
}: {
  farmerId: string;
  canAdd: boolean;
  canDelete: boolean;
}) {
  // Fixed for the life of the page, so "today" cannot change under an open page at midnight.
  const [today] = useState(localToday);

  // The common date filter under the top bar; calling it is what shows the
  // date controls there. Untouched, every screen means Today.
  const { from: rangeFrom, to: rangeTo, setRange } = useDateRange();
  const range = useMemo(() => makeRange(rangeFrom, rangeTo, today), [rangeFrom, rangeTo, today]);

  /*
   * PAUSED: weather, soil, soil tests and disease reports. This view shows only
   * the crop's growth and greenness from the satellite, so those sources are
   * not fetched. Their sections are still below, commented out where rendered.
   *
  const weatherFrom = range.from ? [range.from, addDays(today, -WEATHER_BACK_DAYS)].sort()[1] : "";
  const weatherLoad = useCallback(
    (r: boolean) =>
      api.getFarmWeather(farmerId, r, range.asOf === today ? undefined : range.asOf, weatherFrom && weatherFrom < range.asOf ? weatherFrom : undefined),
    [farmerId, range.asOf, weatherFrom, today]
  );
  const soilLoad = useCallback((r: boolean) => api.getFarmSoil(farmerId, r), [farmerId]);
  const testsLoad = useCallback(() => api.listSoilTests(farmerId).catch(() => [] as SoilTest[]), [farmerId]);
  const reportsLoad = useCallback(() => api.listFarmerDiseaseReports(farmerId).catch(() => [] as DiseaseReport[]), [farmerId]);
  const weather = useSection(weatherLoad, `${weatherFrom}|${range.asOf}`);
  const soil = useSection(soilLoad);
  const tests = useSection(testsLoad);
  const reports = useSection(reportsLoad);
  const w = isOk<FarmWeather>(weather.data) ? weather.data : null;
  const s = isOk<FarmSoil>(soil.data) ? soil.data : null;
  */
  const satLoad = useCallback((r: boolean) => api.getFarmSatellite(farmerId, r), [farmerId]);
  const sat = useSection(satLoad);

  const sv = isOk<FarmSatellite>(sat.data) ? sat.data : null;
  // const farm = sv?.farm ?? null; // PAUSED with the contents bar
  const noLocation = !!sat.data && sat.data.status === "no_location";
  // PAUSED with the contents bar:
  // const busy = sat.loading;
  // const refreshAll = () => sat.reload(true);

  // ---- satellite images and the one open
  const allPasses = useMemo(
    () => (sv?.scenes ?? []).filter((x) => !x.error).sort((a, b) => b.date.localeCompare(a.date)),
    [sv]
  );
  const clear = useMemo(() => allPasses.filter((x) => x.usable), [allPasses]);
  const inRange = useMemo(() => allPasses.filter((x) => range.has(x.date)), [allPasses, range]);
  const clearInRange = useMemo(() => inRange.filter((x) => x.usable), [inRange]);

  /**
   * The crop's growth: its greenness (NDVI, field average) on every clear image
   * in the filter's dates, oldest first. Only those dates - "All dates" is
   * every image the satellite holds.
   */
  const growth = useMemo(
    () => [...(range.all ? clear : clearInRange)].reverse().filter((x) => x.ndvi != null),
    [range.all, clear, clearInRange]
  );
  // const first = growth[0] ?? null;
  // const last = growth[growth.length - 1] ?? null;
  // const change = first && last && growth.length > 1 ? (last.ndvi as number) - (first.ndvi as number) : null;
  // const peak = growth.reduce<SatelliteScene | null>((p, x) => (!p || (x.ndvi as number) > (p.ndvi as number) ? x : p), null);
  //
  // /** Every clear image in the dates against the one before it, oldest first. */
  // // Before / current / after: what a spray or a dose of fertiliser did shows
  // // as the change across the image that follows it.
  // const diffs = useMemo<GrowthRow[]>(
  // () =>
  //   growth.map((x, i) => {
  //     const prev = growth[i - 1] ?? null;
  //     const next = growth[i + 1] ?? null;
  //     const ndvi = x.ndvi as number;
  //     const d = prev ? ndvi - (prev.ndvi as number) : null;
  //     const days = prev ? daysBetween(prev.date, x.date) : null;
  //     return {
  //       scene: x,
  //       ndvi,
  //       prev,
  //       d,
  //       days,
  //       perWeek: d != null && days ? (d / days) * 7 : null,
  //       next,
  //       dNext: next ? (next.ndvi as number) - ndvi : null,
  //       daysNext: next ? daysBetween(x.date, next.date) : null,
  //     };
  //   }),
  // [growth]
  // );
  // const spanDays = first && last ? daysBetween(first.date, last.date) : 0;
  // const perWeek = change != null && spanDays > 0 ? (change / spanDays) * 7 : null;
  // const bestGain = diffs.reduce<GrowthRow | null>((b, r) => (r.d != null && r.d > STEADY && (!b || r.d > (b.d as number)) ? r : b), null);
  // const worstDrop = diffs.reduce<GrowthRow | null>((b, r) => (r.d != null && r.d < -STEADY && (!b || r.d < (b.d as number)) ? r : b), null);

  // // An image picked by hand holds until the filter changes.
  // const rangeKey = `${range.from}|${range.to}`;
  // const [pick, setPick] = useState<{ key: string; item: string } | null>(null);
  // const pickedItem = pick?.key === rangeKey ? pick.item : null;
  // const select = (item: string) => setPick({ key: rangeKey, item });

  // The current image: the newest clear one in the dates, else the nearest.
  const scene: SatelliteScene | null =
    clearInRange[0] ||
    clear.find((x) => x.date <= range.asOf) ||
    clear[clear.length - 1] ||
    null;
  // Said when the filter's dates hold no clear image and a nearby one is shown instead.
  const nearestNote =
    scene && !range.all && !range.has(scene.date)
      ? `No clear satellite image in ${range.single ? "the selected date" : "the selected dates"} – showing the nearest, ${fmtLong(scene.date)}.`
      : null;

  /* PAUSED with the weather and soil sections (see above).
  // ---- the range's weather
  const wReady = w && w.asOf === range.asOf ? w : null;
  const rangeDays = (wReady?.days ?? []).filter((d) => (range.all ? d.date === today : range.has(d.date)));
  const day = range.single || range.all ? (wReady?.days.find((d) => d.date === range.asOf) ?? null) : null;
  const water = s?.water ?? DEFAULT_WATER;
  const rootNow = wReady?.soilNow.find((l) => l.key === "soil_moisture_9_to_27cm")?.value ?? null;
  const rootPaw = availableWater(rootNow, water);
  const rainTotal = rangeDays.reduce((t, d) => t + (d.rain || 0), 0);
  const wetDays = rangeDays.filter((d) => d.rain >= 1).length;
  const hiAvg = avg(rangeDays.map((d) => d.tMax));
  const loAvg = avg(rangeDays.map((d) => d.tMin));
  */

  // /** Quick ranges for the shared date filter: growth needs weeks, and every screen opens on Today. */
  // const quick = [
  // { label: "Last 30 days", from: addDays(today, -30) },
  // { label: "Last 3 months", from: addDays(today, -91) },
  // { label: "Last 6 months", from: addDays(today, -182) },
  // ];
  //
  if (noLocation) {
    return (
      <div className="space-y-3">
        <div className="flex flex-col items-center gap-3 rounded-2xl border border-dashed border-zinc-300 bg-white px-4 py-14 text-center text-sm text-zinc-500 dark:border-zinc-700 dark:bg-zinc-950">
          <span className="flex h-14 w-14 items-center justify-center rounded-2xl bg-zinc-100 dark:bg-zinc-900">
            <MapPin size={26} className="text-zinc-400" />
          </span>
          <b className="text-base text-zinc-700 dark:text-zinc-200">This farm has no location yet</b>
          <p className="max-w-md">
            Draw the farm boundary in the app (or save the farmer&apos;s GPS location) and the crop&apos;s growth from the
            satellite will appear here. Meanwhile pick another farmer in the filter bar above.
          </p>
        </div>
      </div>
    );
  }

  // PAUSED: the full layout - contents bar, summary cards, growth charts,
  // before / current / after table, single-image view and image history.
  // Only the growth curve and the farm from space are shown now.
  // return (
  //   <div className="space-y-4">
  //     <SectionNav busy={busy} onRefresh={refreshAll} farm={farm} />
  //
  //     {/* ---- Growth for the filter's dates: one row of cards ---- */}
  //     <section id="pulse-overview" className="scroll-mt-20 space-y-2">
  //       <div className="flex flex-wrap items-center justify-between gap-2">
  //         <h3 className="flex items-center gap-2 text-sm font-semibold">
  //           <Sprout size={15} className="text-brand-600" /> Crop growth · {range.label}
  //           {sat.loading && sv ? <Spinner size={13} className="text-zinc-400" /> : null}
  //         </h3>
  //         {/* Growth is read over weeks; these set the dates in the filter bar. */}
  //         <div className="flex flex-wrap items-center gap-1.5">
  //           {quick.map((q) => {
  //             const on = range.from === q.from && range.to === today;
  //             return (
  //               <button
  //                 key={q.label}
  //                 type="button"
  //                 onClick={() => setRange(q.from, today)}
  //                 className={`rounded-lg border px-2.5 py-1 text-xs font-medium transition ${
  //                   on
  //                     ? "border-brand-400 bg-brand-50 text-brand-800 dark:border-brand-700 dark:bg-brand-950/40 dark:text-brand-200"
  //                     : "border-zinc-200 text-zinc-600 hover:bg-zinc-50 dark:border-zinc-800 dark:text-zinc-300 dark:hover:bg-zinc-900"
  //                 }`}
  //               >
  //                 {q.label}
  //               </button>
  //             );
  //           })}
  //           <button
  //             type="button"
  //             onClick={() => setRange("", "")}
  //             className={`rounded-lg border px-2.5 py-1 text-xs font-medium transition ${
  //               range.all
  //                 ? "border-brand-400 bg-brand-50 text-brand-800 dark:border-brand-700 dark:bg-brand-950/40 dark:text-brand-200"
  //                 : "border-zinc-200 text-zinc-600 hover:bg-zinc-50 dark:border-zinc-800 dark:text-zinc-300 dark:hover:bg-zinc-900"
  //             }`}
  //           >
  //             All dates
  //           </button>
  //         </div>
  //       </div>
  //       <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
  //         <Tile
  //           icon={Leaf}
  //           label={`${INDEX.ndvi.label} now`}
  //           code={INDEX.ndvi.code}
  //           value={last?.ndvi != null ? last.ndvi.toFixed(2) : sat.loading ? "…" : "—"}
  //           tone={last?.ndvi != null ? INDEX.ndvi.read(last.ndvi) : undefined}
  //           gauge={{ value: last?.ndvi ?? null, range: INDEX.ndvi.range, scale: INDEX.ndvi.scale }}
  //           sub={last ? `latest clear image · ${fmtDay(last.date)}` : sv ? "No clear image in these dates" : undefined}
  //         />
  //         <Tile
  //           icon={change != null && change < -STEADY ? TrendingDown : TrendingUp}
  //           label="Growth in these dates"
  //           value={change != null ? signed(change) : sat.loading ? "…" : "—"}
  //           tone={change == null ? undefined : change > 0.05 ? ["Growing", "good"] : change < -0.05 ? ["Declining", "bad"] : ["Steady", "neutral"]}
  //           sub={
  //             first && last && change != null
  //               ? `${first.ndvi?.toFixed(2)} → ${last.ndvi?.toFixed(2)}${perWeek != null ? ` · ${signed(perWeek)} a week` : ""}`
  //               : sv
  //                 ? "Needs 2 or more clear images"
  //                 : undefined
  //           }
  //         />
  //         <Tile
  //           icon={TrendingUp}
  //           label="Biggest gain"
  //           value={bestGain?.d != null ? signed(bestGain.d) : sat.loading ? "…" : "—"}
  //           tone={bestGain ? ["Greener", "good"] : sv && diffs.length > 1 ? ["No gain", "neutral"] : undefined}
  //           sub={bestGain?.prev ? `${fmtDay(bestGain.prev.date)} → ${fmtDay(bestGain.scene.date)} · ${bestGain.days} days` : peak ? `peak ${peak.ndvi?.toFixed(2)} on ${fmtDay(peak.date)}` : undefined}
  //         />
  //         <Tile
  //           icon={TrendingDown}
  //           label="Biggest drop"
  //           value={worstDrop?.d != null ? signed(worstDrop.d) : sat.loading ? "…" : "—"}
  //           tone={worstDrop ? ["Less green", "bad"] : sv && diffs.length > 1 ? ["No drop", "good"] : undefined}
  //           sub={worstDrop?.prev ? `${fmtDay(worstDrop.prev.date)} → ${fmtDay(worstDrop.scene.date)} · ${worstDrop.days} days` : sv ? `${growth.length} clear images in these dates` : undefined}
  //         />
  //         {/*
  //           PAUSED: leaf water / nitrogen, rain, temperature, root-zone moisture
  //           and disease risk tiles. This view shows the crop's growth only.
  //         */}
  //       </div>
  //     </section>
  //
  //     <GrowthSection sat={sat} rows={diffs} range={range} selected={scene?.item ?? null} onSelect={select} />
  //     <SatelliteSection
  //       farmerId={farmerId}
  //       sat={sat}
  //       scene={scene}
  //       row={diffs.find((r) => r.scene.item === scene?.item) ?? null}
  //       clear={clear}
  //       growth={growth}
  //       note={nearestNote}
  //       onSelect={select}
  //     />
  //     <HistorySection farmerId={farmerId} sat={sat} passes={allPasses} inRange={inRange} range={range} selected={scene?.item ?? null} onSelect={select} />
  //     {/*
  //       PAUSED: weather, soil moisture, disease risk, soil & NPK and the data
  //       sources. Kept below for when they come back.
  //     <WeatherSection weather={weather} range={range} today={today} />
  //     <MoistureSection weather={weather} soil={s} range={range} />
  //     <RiskSection weather={weather} range={range} today={today} reports={reports.data ?? []} reportsLoading={reports.loading} />
  //     <SoilSection
  //       farmerId={farmerId}
  //       soil={soil}
  //       tests={tests.data ?? []}
  //       testsLoading={tests.loading}
  //       onTestsChange={() => tests.reload(false)}
  //       canAdd={canAdd}
  //       canDelete={canDelete}
  //       asOf={range.asOf}
  //     />
  //     <Sources w={w} s={s} sv={sv} />
  //     */}
  //   </div>
  // );

  return (
    <div className="space-y-4">
      <GrowthCurve sat={sat} growth={growth} current={scene} range={range} today={today} setRange={setRange} />
      <FarmFromSpace farmerId={farmerId} sat={sat} growth={growth} current={scene} note={nearestNote} />
    </div>
  );
}

// ---------------------------------------------------------------- the two sections shown

/**
 * The growth curve: the crop's greenness (NDVI, field average) on every clear
 * image in the filter's dates, oldest to newest, the current image marked.
 */
function GrowthCurve({
  sat,
  growth,
  current,
  range,
  today,
  setRange,
}: {
  sat: Section<FarmSatellite>;
  /** Clear images in the dates with a greenness reading, oldest first. */
  growth: SatelliteScene[];
  current: SatelliteScene | null;
  range: Range;
  today: string;
  setRange: (from: string, to: string) => void;
}) {
  const sv = isOk<FarmSatellite>(sat.data) ? sat.data : null;
  // Growth is read over weeks and every screen opens on Today: these set the
  // dates in the filter bar.
  const quick = [
    { label: "30 days", from: addDays(today, -30), to: today },
    { label: "3 months", from: addDays(today, -91), to: today },
    { label: "6 months", from: addDays(today, -182), to: today },
    { label: "All", from: "", to: "" },
  ];
  const points = growth.map((x, i) => {
    const prev = growth[i - 1];
    const d = prev ? (x.ndvi as number) - (prev.ndvi as number) : null;
    return {
      label: fmtDay(x.date),
      value: Math.max(0, x.ndvi as number),
      notes: [
        INDEX.ndvi.read(x.ndvi as number)[0],
        d == null || !prev ? "First image in these dates" : `${signed(d)} since ${fmtDay(prev.date)} (${daysBetween(prev.date, x.date)} days)`,
      ],
    };
  });
  const at = current ? growth.findIndex((x) => x.item === current.item) : -1;

  return (
    <Card
      id="pulse-growth"
      icon={TrendingUp}
      accent="from-emerald-500 to-green-700"
      title="Crop growth trend"
      busy={sat.loading && !!sv}
      sub={`How green the crop is on each cloud-free satellite pass (${INDEX.ndvi.code}, farm average) · ${range.all ? "all dates" : range.label} · a rising line means the crop is growing`}
      right={
        <div className="inline-flex rounded-lg bg-zinc-100 p-0.5 dark:bg-zinc-900" role="tablist" aria-label="Dates">
          {quick.map((q) => {
            const on = q.from ? range.from === q.from && range.to === q.to : range.all;
            return (
              <button
                key={q.label}
                type="button"
                role="tab"
                aria-selected={on}
                onClick={() => setRange(q.from, q.to)}
                className={`whitespace-nowrap rounded-md px-2.5 py-1 text-xs font-medium transition ${
                  on ? "bg-white text-zinc-900 shadow-sm dark:bg-zinc-800 dark:text-zinc-100" : "text-zinc-500 hover:text-zinc-800 dark:hover:text-zinc-200"
                }`}
              >
                {q.label}
              </button>
            );
          })}
        </div>
      }
    >
      <SectionState s={sat as Section<unknown>} slowNote="Reading every Sentinel-2 pass of this farm from Earth Search. The first time takes 20–40 seconds; after that it is instant." />
      {sv ? (
        <>
          <TrendChart
            points={points}
            height={260}
            color={INDEX.ndvi.color}
            highlight={at >= 0 ? at : null}
            format={(v) => v.toFixed(3)}
            shortFormat={(v) => v.toFixed(2)}
            emptyLabel="No clear satellite image in these dates – pick a wider range above"
          />
          <p className="mt-2 text-xs text-zinc-500">{INDEX.ndvi.about}</p>
        </>
      ) : null}
    </Card>
  );
}

/**
 * The farm from space: every image the growth curve plots - each clear image
 * in the filter's dates, oldest to newest - in one row that scrolls sideways,
 * opened at the newest. Each shows its greenness and the change from the one
 * before, so a spray or a dose of fertiliser shows across its neighbours.
 *
 * Laid out like the standalone satellite tab: Sentinel-2 passes found through
 * Element 84 Earth Search, true colour first, and a "this week's satellite
 * colour" slider that blends each image with a sharp aerial photo of the same
 * ground (Esri, ~0.6 m, of an older unknown date) to make the field clear.
 */
function FarmFromSpace({
  farmerId,
  sat,
  growth,
  current,
  note,
}: {
  farmerId: string;
  sat: Section<FarmSatellite>;
  /** The growth curve's images: clear, in the dates, oldest first. */
  growth: SatelliteScene[];
  /** The image shown when the dates hold none: the nearest clear one. */
  current: SatelliteScene | null;
  note: string | null;
}) {
  const sv = isOk<FarmSatellite>(sat.data) ? sat.data : null;
  const [view, setView] = useState<"tc" | "ndvi" | "ndmi">("tc");
  const shots = growth.length ? growth : current ? [current] : [];
  // 1 = the satellite image alone, 0 = the sharp photo alone, between = a blend.
  const [mix, setMix] = useState(1);
  const photo = usePicture(farmerId, "", "photo", 512, !!sv && shots.length > 0);
  const strip = useRef<HTMLDivElement>(null);
  const key = shots.map((x) => x.item).join("|");

  // Open at the newest image: the right-hand end.
  useEffect(() => {
    const el = strip.current;
    if (el) el.scrollLeft = el.scrollWidth;
  }, [key, sv]);

  const scrollBy = (dir: 1 | -1) => {
    const el = strip.current;
    if (el) el.scrollBy({ left: dir * Math.max(240, el.clientWidth * 0.8), behavior: "smooth" });
  };

  return (
    <Card
      id="pulse-satellite"
      icon={Satellite}
      accent="from-teal-500 to-cyan-700"
      title="Satellite imagery (Sentinel-2)"
      busy={sat.loading && !!sv}
      sub={`Element 84 Earth Search STAC · NDVI = (B08−B04)/(B08+B04)${
        growth.length ? ` · the ${growth.length} cloud-free image${growth.length === 1 ? "" : "s"} behind the trend above, oldest to newest · scroll sideways` : ""
      }`}
      right={
        sv && shots.length ? (
          <div className="flex items-center gap-2">
            <Seg
              value={view}
              onChange={setView}
              options={[
                { value: "ndvi", label: "Greenness" },
                { value: "tc", label: "True colour" },
                // PAUSED: { value: "ndmi", label: "Leaf water" },
              ]}
            />
            {shots.length > 1 ? (
              <div className="hidden gap-1 sm:flex">
                <button
                  type="button"
                  onClick={() => scrollBy(-1)}
                  aria-label="Older images"
                  className="rounded-lg border border-zinc-300 p-1.5 hover:bg-zinc-50 dark:border-zinc-700 dark:hover:bg-zinc-900"
                >
                  <ChevronLeft size={14} />
                </button>
                <button
                  type="button"
                  onClick={() => scrollBy(1)}
                  aria-label="Newer images"
                  className="rounded-lg border border-zinc-300 p-1.5 hover:bg-zinc-50 dark:border-zinc-700 dark:hover:bg-zinc-900"
                >
                  <ChevronRight size={14} />
                </button>
              </div>
            ) : null}
          </div>
        ) : null
      }
    >
      <SectionState s={sat as Section<unknown>} />
      {sv && !shots.length && !sat.loading ? <p className="text-sm text-zinc-500">No cloud-free image of this farm yet.</p> : null}
      {note && !growth.length ? (
        <div className="mb-3 flex items-start gap-2 rounded-lg bg-sky-50 px-3 py-2 text-xs text-sky-800 dark:bg-sky-950/30 dark:text-sky-300">
          <Info size={14} className="mt-0.5 shrink-0" /> {note}
        </div>
      ) : null}
      {sv && shots.length && photo.url ? (
        <div className="mb-3 flex flex-wrap items-center gap-x-3 gap-y-1">
          <label className="flex items-center gap-2 text-sm font-medium text-zinc-700 dark:text-zinc-300">
            This week&apos;s satellite colour
            <input
              type="range"
              min={0}
              max={1}
              step={0.05}
              value={mix}
              onChange={(e) => setMix(Number(e.target.value))}
              aria-label="Blend between the sharp Esri photo and the Sentinel-2 image"
              className="h-1 w-32 cursor-pointer accent-brand-600"
            />
          </label>
          <span className="text-[11px] text-zinc-500">
            0 = sharp Esri photo only (older) · 1 = Sentinel-2 only (current, 10 m) · middle = blend
          </span>
        </div>
      ) : null}
      {sv && shots.length ? (
        <>
          <div ref={strip} className="scroll-thin -mx-1 flex snap-x gap-3 overflow-x-auto px-1 pb-3">
            {shots.map((x, i) => (
              <div key={x.item} className="w-60 shrink-0 snap-start">
                <FarmShot
                  farmerId={farmerId}
                  scene={x}
                  prev={shots[i - 1] ?? null}
                  sat={sv}
                  kind={view}
                  label={i === shots.length - 1 ? "Latest" : `${i + 1} of ${shots.length}`}
                  now={i === shots.length - 1}
                  photo={photo.url}
                  mix={mix}
                />
              </div>
            ))}
          </div>
          {view === "ndvi" ? (
            <div className="mt-1 max-w-md">
              <div className="h-2 rounded-full" style={{ background: SCALE.ndvi }} />
              <div className="mt-0.5 flex justify-between text-[10px] text-zinc-500">
                <span>Bare soil 0</span>
                <span>0.45</span>
                <span>Dense crop 0.9</span>
              </div>
            </div>
          ) : null}
        </>
      ) : null}
    </Card>
  );
}

/** One image in the row: the picture, its date and greenness, and the change from the image before. */
function FarmShot({
  farmerId,
  scene,
  prev,
  sat,
  kind,
  label,
  now,
  photo,
  mix,
}: {
  farmerId: string;
  scene: SatelliteScene;
  prev: SatelliteScene | null;
  sat: FarmSatellite;
  kind: "tc" | "ndvi" | "ndmi";
  label: string;
  now: boolean;
  /** The sharp photo under the picture, and how much of the satellite shows over it (0-1). */
  photo?: string;
  mix: number;
}) {
  const blend = photo ? mix : 1;
  // Loaded once scrolled near: a season can hold thirty images.
  const ref = useRef<HTMLElement>(null);
  const seen = useSeen(ref);
  const pic = usePicture(farmerId, scene.item, kind, 512, seen);
  const zoom = useMemo(() => fieldZoom(sat), [sat]);
  const d = prev && scene.ndvi != null && prev.ndvi != null ? scene.ndvi - prev.ndvi : null;
  return (
    <figure
      ref={ref}
      className={`min-w-0 overflow-hidden rounded-xl border bg-white dark:bg-zinc-950 ${
        now ? "border-brand-400 shadow-md ring-1 ring-brand-300 dark:border-brand-700 dark:ring-brand-800" : "border-zinc-200 dark:border-zinc-800"
      }`}
    >
      <div className="relative aspect-square overflow-hidden bg-zinc-100 dark:bg-zinc-900">
        {pic.url ? (
          // Zoomed onto the field, picture and boundary together.
          <div className="absolute inset-0" style={zoom}>
            {photo && blend < 1 ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={photo} alt="" className="absolute inset-0 h-full w-full" />
            ) : null}
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={pic.url}
              alt={`Satellite picture of the farm, ${scene.date}`}
              className="absolute inset-0 h-full w-full"
              style={{ opacity: blend }}
            />
            <BoundaryOverlay sat={sat} />
          </div>
        ) : (
          <div className="absolute inset-0 flex items-center justify-center text-xs text-zinc-500">
            {pic.err ?? <Loader label="Loading picture…" />}
          </div>
        )}
        <span className={`absolute left-2 top-2 rounded-md px-2 py-1 text-[11px] font-semibold text-white ${now ? "bg-brand-600" : "bg-black/60"}`}>
          {label}
        </span>
        <span
          className={`absolute bottom-2 left-2 rounded px-1.5 py-0.5 text-[10px] font-semibold text-white ${
            blend === 1 ? "bg-[#2e6b3a]" : blend === 0 ? "bg-[#b33]" : "bg-[#c80]"
          }`}
        >
          {blend === 1 ? "Sentinel-2 · this date" : blend === 0 ? "Esri photo only — NOT this date" : `Blend · ${Math.round(blend * 100)}% Sentinel-2`}
        </span>
      </div>
      <figcaption className="flex items-end justify-between gap-2 px-3 py-2.5">
        <div className="min-w-0">
          <div className="truncate text-[11px] text-zinc-500">
            {fmtLong(scene.date)} · ☁ tile {Math.round(scene.tileCloud ?? 0)}%
          </div>
          <div className="flex items-baseline gap-1">
            <span className="text-xl font-bold tabular-nums">{n2(scene.ndvi)}</span>
            <span className="text-[10px] font-semibold text-zinc-400">{INDEX.ndvi.code}</span>
          </div>
        </div>
        <div className="shrink-0 text-right">
          {d != null && prev ? (
            <>
              <Change d={d} />
              <div className="text-[11px] text-zinc-500">
                vs {fmtDay(prev.date)} · {daysBetween(prev.date, scene.date)} d
              </div>
            </>
          ) : (
            <span className="text-[11px] text-zinc-400">{scene.ndvi != null ? INDEX.ndvi.read(scene.ndvi)[0] : ""}</span>
          )}
        </div>
      </figcaption>
    </figure>
  );
}

// ---------------------------------------------------------------- growth

/** A change between two images this small is noise, not growth. */
const STEADY = 0.02;
const GAIN = "var(--viz-6)";
const DROP = "var(--viz-8)";
const FLAT = "#85858d"; // neutral midpoint; >= 3:1 on both surfaces

/** One clear image against the clear image before it. */
type GrowthRow = {
  scene: SatelliteScene;
  ndvi: number;
  prev: SatelliteScene | null;
  /** Greenness change since `prev`. */
  d: number | null;
  /** Days since `prev`. */
  days: number | null;
  /** `d` spread over a week, so images 5 and 20 days apart compare. */
  perWeek: number | null;
  /** The clear image after this one, when there is one yet. */
  next: SatelliteScene | null;
  /** Greenness change from this image to `next`. */
  dNext: number | null;
  /** Days to `next`. */
  daysNext: number | null;
};

/** "+0.12", "−0.05", "±0.00": the sign always written, a true minus sign. */
const signed = (v: number) => `${v > 0.0049 ? "+" : v < -0.0049 ? "−" : "±"}${Math.abs(v).toFixed(2)}`;

/** One image's greenness in a table cell: the value, then its date under it. */
function Reading({ scene, strong, empty = "—" }: { scene: SatelliteScene | null; strong?: boolean; empty?: string }) {
  if (!scene || scene.ndvi == null) return <span className="text-xs text-zinc-400">{empty}</span>;
  return (
    <div>
      <div className={`tabular-nums ${strong ? "text-lg font-bold" : "font-semibold text-zinc-700 dark:text-zinc-200"}`}>{scene.ndvi.toFixed(2)}</div>
      <div className="text-[11px] text-zinc-500">
        {fmtWeekday(scene.date)} {fmtDay(scene.date)}
      </div>
    </div>
  );
}

/** A difference between two images: the signed change, a bar, and over how many days. */
function Diff({ d, days, max }: { d: number | null; days: number | null; max: number }) {
  if (d == null) return <span className="text-xs text-zinc-400">—</span>;
  const word = d > STEADY ? "greener" : d < -STEADY ? "less green" : "steady";
  return (
    <div className="flex items-center gap-3">
      <div className="w-24">
        <Change d={d} />
        <div className="text-[11px] text-zinc-500">
          {word}
          {days != null ? ` · ${days} d` : ""}
        </div>
      </div>
      <MiniDiverging d={d} max={max} />
    </div>
  );
}
const hueFor = (d: number | null) => (d == null || Math.abs(d) <= STEADY ? FLAT : d > 0 ? GAIN : DROP);

/** The change, in ink, with a coloured arrow beside it carrying the direction. */
function Change({ d, size = "sm" }: { d: number | null; size?: "sm" | "lg" }) {
  if (d == null) return <span className="text-zinc-400">—</span>;
  const flat = Math.abs(d) <= STEADY;
  return (
    <span className={`inline-flex items-center gap-1 font-semibold tabular-nums ${size === "lg" ? "text-2xl" : "text-sm"}`}>
      <span aria-hidden style={{ color: hueFor(d) }} className={size === "lg" ? "text-base" : "text-[10px]"}>
        {flat ? "●" : d > 0 ? "▲" : "▼"}
      </span>
      {signed(d)}
    </span>
  );
}

/** A small bar either side of a centre line: the change at a glance in a table row. */
function MiniDiverging({ d, max }: { d: number | null; max: number }) {
  const w = d == null ? 0 : Math.max(2, Math.min(50, (Math.abs(d) / max) * 50));
  return (
    <span className="relative inline-block h-2.5 w-20 rounded-full bg-zinc-100 align-middle dark:bg-zinc-800" aria-hidden>
      <span className="absolute inset-y-0 left-1/2 w-px bg-zinc-300 dark:bg-zinc-600" />
      {d != null ? (
        <span
          className={`absolute inset-y-0 ${d >= 0 ? "rounded-r-full" : "rounded-l-full"}`}
          style={{ background: hueFor(d), width: `${w}%`, left: d >= 0 ? "50%" : `${50 - w}%` }}
        />
      ) : null}
    </span>
  );
}

/** One figure in the growth card's header strip. */
function Stat({ label, children, sub }: { label: string; children: ReactNode; sub?: ReactNode }) {
  return (
    <div className="min-w-0 px-4 py-3">
      <div className="text-[11px] font-semibold uppercase tracking-wide text-zinc-500">{label}</div>
      <div className="mt-1 text-2xl font-bold leading-tight tabular-nums">{children}</div>
      {sub ? <div className="mt-0.5 truncate text-[11px] text-zinc-500">{sub}</div> : null}
    </div>
  );
}

// eslint-disable-next-line @typescript-eslint/no-unused-vars -- PAUSED: only the growth curve and farm images are shown
function GrowthSection({
  sat,
  rows,
  range,
  selected,
  onSelect,
}: {
  sat: Section<FarmSatellite>;
  /** Clear images in the dates, oldest first, each against the one before. */
  rows: GrowthRow[];
  range: Range;
  selected: string | null;
  onSelect: (item: string) => void;
}) {
  const sv = isOk<FarmSatellite>(sat.data) ? sat.data : null;
  const first = rows[0] ?? null;
  const last = rows[rows.length - 1] ?? null;
  const total = first && last && rows.length > 1 ? last.ndvi - first.ndvi : null;
  const span = first && last ? daysBetween(first.scene.date, last.scene.date) : 0;
  const perWeek = total != null && span > 0 ? (total / span) * 7 : null;
  const changes = rows.filter((r) => r.d != null);
  const gains = changes.filter((r) => (r.d as number) > STEADY).length;
  const drops = changes.filter((r) => (r.d as number) < -STEADY).length;
  const flat = changes.length - gains - drops;
  const maxAbs = Math.max(0.05, ...changes.map((r) => Math.abs(r.d as number)));
  const dates = range.all ? "all dates" : range.label;
  const at = selected ? rows.findIndex((r) => r.scene.item === selected) : -1;

  const curve = rows.map((r) => ({
    label: fmtDay(r.scene.date),
    value: Math.max(0, r.ndvi),
    notes: [
      INDEX.ndvi.read(r.ndvi)[0],
      r.d == null || !r.prev ? "First image in these dates" : `${signed(r.d)} since ${fmtDay(r.prev.date)} (${r.days} days)`,
    ],
  }));
  const bars = changes.map((r) => ({
    label: fmtDay(r.scene.date),
    title: `${r.prev ? fmtDay(r.prev.date) : ""} → ${fmtDay(r.scene.date)}`,
    value: r.d as number,
    notes: [
      `${INDEX.ndvi.code} ${r.prev?.ndvi?.toFixed(2) ?? "—"} → ${r.ndvi.toFixed(2)}`,
      `${r.days} days apart${r.perWeek != null ? ` · ${signed(r.perWeek)} a week` : ""}`,
    ],
  }));

  const open = (item: string) => {
    onSelect(item);
    document.getElementById("pulse-satellite")?.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  const legend = (
    <div className="flex flex-wrap items-center gap-3 text-[11px] text-zinc-500" aria-label="Legend">
      {[
        ["Gain", GAIN],
        ["Drop", DROP],
        [`Steady (±${STEADY})`, FLAT],
      ].map(([l, c]) => (
        <span key={l} className="inline-flex items-center gap-1.5">
          <span className="inline-block h-2.5 w-2.5 rounded-[3px]" style={{ background: c }} /> {l}
        </span>
      ))}
    </div>
  );

  return (
    <>
      <Card
        id="pulse-growth"
        icon={TrendingUp}
        accent="from-emerald-500 to-green-700"
        title="Crop growth"
        busy={sat.loading && !!sv}
        sub={`Greenness (${INDEX.ndvi.code}, field average) on every clear satellite image · ${dates}`}
        right={rows.length > 1 ? legend : null}
      >
        <SectionState s={sat as Section<unknown>} slowNote="Reading every Sentinel-2 pass of this farm from Earth Search. The first time takes 20–40 seconds; after that it is instant." />
        {sv && rows.length < 2 && !sat.loading ? (
          <div className="flex flex-col items-center gap-2 rounded-xl border border-dashed border-zinc-300 py-10 text-center text-sm text-zinc-500 dark:border-zinc-700">
            <TrendingUp size={24} className="text-zinc-300 dark:text-zinc-600" />
            <b className="text-zinc-700 dark:text-zinc-200">
              {rows.length === 1 ? "Only one clear image in these dates" : "No clear image in these dates"}
            </b>
            <span className="max-w-sm text-xs">
              Growth is a change between two images. Pick a wider range with the quick buttons above or the dates in the filter bar.
            </span>
          </div>
        ) : null}
        {sv && rows.length > 1 && first && last ? (
          <div className="space-y-4">
            {/* The period at a glance */}
            <div className="grid grid-cols-2 overflow-hidden rounded-xl border border-zinc-200 bg-zinc-50/60 lg:grid-cols-4 lg:divide-x lg:divide-zinc-200 dark:border-zinc-800 dark:bg-zinc-900/40 dark:lg:divide-zinc-800">
              <Stat label="Start" sub={fmtLong(first.scene.date)}>
                {first.ndvi.toFixed(2)}
              </Stat>
              <Stat label="Now" sub={fmtLong(last.scene.date)}>
                {last.ndvi.toFixed(2)}
              </Stat>
              <Stat label="Overall change" sub={perWeek != null ? `${signed(perWeek)} a week over ${span} days` : undefined}>
                <Change d={total} size="lg" />
              </Stat>
              <Stat label="Image to image" sub={`${changes.length} comparisons`}>
                <span className="text-base font-semibold">
                  <span style={{ color: GAIN }}>▲</span> {gains} gain{gains === 1 ? "" : "s"}
                  <span className="mx-1.5 text-zinc-300">·</span>
                  <span style={{ color: DROP }}>▼</span> {drops} drop{drops === 1 ? "" : "s"}
                  <span className="mx-1.5 text-zinc-300">·</span>
                  <span style={{ color: FLAT }}>●</span> {flat} steady
                </span>
              </Stat>
            </div>

            <div className="grid gap-4 xl:grid-cols-2">
              <div className="min-w-0 rounded-xl border border-zinc-200 p-3 dark:border-zinc-800">
                <div className="mb-1 flex flex-wrap items-baseline justify-between gap-2">
                  <span className="text-xs font-semibold text-zinc-700 dark:text-zinc-200">Growth curve</span>
                  <span className="text-[11px] text-zinc-500">{INDEX.ndvi.code} on each image · open image marked</span>
                </div>
                <TrendChart
                  points={curve}
                  height={220}
                  color={INDEX.ndvi.color}
                  highlight={at >= 0 ? at : null}
                  format={(v) => v.toFixed(3)}
                  shortFormat={(v) => v.toFixed(2)}
                />
              </div>
              <div className="min-w-0 rounded-xl border border-zinc-200 p-3 dark:border-zinc-800">
                <div className="mb-1 flex flex-wrap items-baseline justify-between gap-2">
                  <span className="text-xs font-semibold text-zinc-700 dark:text-zinc-200">Change since the previous image</span>
                  <span className="text-[11px] text-zinc-500">above 0 = greener · click a bar to open it</span>
                </div>
                <DivergingBars
                  rows={bars}
                  height={220}
                  steady={STEADY}
                  format={signed}
                  up={GAIN}
                  down={DROP}
                  highlight={at > 0 ? at - 1 : null}
                  onPick={(i) => open(changes[i].scene.item)}
                />
              </div>
            </div>
            <p className="text-xs text-zinc-500">{INDEX.ndvi.about}</p>
          </div>
        ) : null}
      </Card>

      <Card
        id="pulse-changes"
        icon={ListOrdered}
        accent="from-sky-500 to-indigo-700"
        title="Before · Current · After"
        sub={
          sv
            ? `Greenness (${INDEX.ndvi.code}) of each clear image next to the image before and after it · ${dates} · newest first · click a row to open the image`
            : undefined
        }
      >
        <SectionState s={sat as Section<unknown>} />
        {sv && rows.length === 0 && !sat.loading ? <p className="text-sm text-zinc-500">No clear image in these dates.</p> : null}
        {rows.length > 0 ? (
          <div className="scroll-thin -mx-4 -mb-4 overflow-x-auto">
            <table className="w-full min-w-[52rem] text-sm">
              <thead>
                <tr className="border-t border-zinc-100 bg-zinc-50/80 text-[11px] font-semibold uppercase tracking-wide text-zinc-400 dark:border-zinc-800 dark:bg-zinc-900/50">
                  <th colSpan={3} className="border-r border-zinc-200 px-4 pt-2 text-center dark:border-zinc-800">
                    Greenness ({INDEX.ndvi.code})
                  </th>
                  <th colSpan={2} className="px-4 pt-2 text-center">
                    Difference
                  </th>
                </tr>
                <tr className="border-b border-zinc-100 bg-zinc-50/80 text-left text-[11px] font-semibold uppercase tracking-wide text-zinc-500 dark:border-zinc-800 dark:bg-zinc-900/50">
                  <th className="px-4 py-2">Before</th>
                  <th className="bg-brand-50/70 px-4 py-2 text-brand-800 dark:bg-brand-950/30 dark:text-brand-200">Current</th>
                  <th className="border-r border-zinc-200 px-4 py-2 dark:border-zinc-800">After</th>
                  <th className="px-4 py-2">Before → Current</th>
                  <th className="px-4 py-2">Current → After</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800/70">
                {[...rows].reverse().map((r) => {
                  const on = r.scene.item === selected;
                  return (
                    <tr
                      key={r.scene.item}
                      onClick={() => open(r.scene.item)}
                      className={`cursor-pointer transition ${on ? "bg-brand-50/50 ring-1 ring-inset ring-brand-300 dark:bg-brand-950/20 dark:ring-brand-800" : "hover:bg-zinc-50 dark:hover:bg-zinc-900/60"}`}
                    >
                      <td className="whitespace-nowrap px-4 py-3">
                        <Reading scene={r.prev} empty="First in these dates" />
                      </td>
                      <td className="whitespace-nowrap bg-brand-50/40 px-4 py-3 dark:bg-brand-950/15">
                        <Reading scene={r.scene} strong />
                      </td>
                      <td className="whitespace-nowrap border-r border-zinc-100 px-4 py-3 dark:border-zinc-800">
                        <Reading scene={r.next} empty="No later image yet" />
                      </td>
                      <td className="whitespace-nowrap px-4 py-3">
                        <Diff d={r.d} days={r.days} max={maxAbs} />
                      </td>
                      <td className="whitespace-nowrap px-4 py-3">
                        <Diff d={r.dNext} days={r.daysNext} max={maxAbs} />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
              {total != null && first && last ? (
                <tfoot>
                  <tr className="border-t border-zinc-200 bg-zinc-50/80 text-xs dark:border-zinc-800 dark:bg-zinc-900/50">
                    <td className="px-4 py-3" colSpan={3}>
                      <span className="font-semibold">Whole period</span> · {fmtDay(first.scene.date)} ({first.ndvi.toFixed(2)}) →{" "}
                      {fmtDay(last.scene.date)} ({last.ndvi.toFixed(2)})
                    </td>
                    <td className="px-4 py-3" colSpan={2}>
                      <Diff d={total} days={span} max={maxAbs} />
                    </td>
                  </tr>
                </tfoot>
              ) : null}
            </table>
          </div>
        ) : null}
      </Card>
    </>
  );
}

// ---------------------------------------------------------------- satellite

// eslint-disable-next-line @typescript-eslint/no-unused-vars -- PAUSED: only the growth curve and farm images are shown
function SatelliteSection({
  farmerId,
  sat,
  scene,
  row,
  clear,
  growth,
  note,
  onSelect,
}: {
  farmerId: string;
  sat: Section<FarmSatellite>;
  scene: SatelliteScene | null;
  /** The open image against the one before it, when it is in the dates. */
  row: GrowthRow | null;
  clear: SatelliteScene[];
  /** Clear images in the filter's dates with a greenness reading, oldest first. */
  growth: SatelliteScene[];
  note: string | null;
  onSelect: (item: string) => void;
}) {
  const sv = isOk<FarmSatellite>(sat.data) ? sat.data : null;
  // Greenness only. PAUSED: the leaf-water (NDMI) and nitrogen (NDRE) readings,
  // and their cards (INDEX_KEYS.map) beside the picture.
  const [view, setView] = useState<"tc" | "ndvi" | "ndmi">("ndvi");

  // Step through the clear images in the filter's dates (newest first); all of
  // them when the open image is outside those dates.
  const steps = scene && growth.some((x) => x.item === scene.item) ? [...growth].reverse() : clear;
  const at = scene ? steps.findIndex((x) => x.item === scene.item) : -1;
  const older = at >= 0 ? steps[at + 1] : scene ? steps.find((x) => x.date < scene.date) : undefined;
  const newer = at > 0 ? steps[at - 1] : scene ? [...steps].reverse().find((x) => x.date > scene.date) : undefined;
  const v = scene?.ndvi ?? null;
  const facts: [string, ReactNode][] = scene
    ? [
        ["Change vs previous", row?.d != null ? <Change d={row.d} /> : "—"],
        ["Previous image", row?.prev ? `${fmtDay(row.prev.date)} · ${row.days} days` : "—"],
        ["Field under cloud", pct(scene.cloud)],
        ["Pixels on the farm", String(scene.pixels)],
      ]
    : [];

  return (
    <Card
      id="pulse-satellite"
      icon={Satellite}
      accent="from-teal-500 to-cyan-700"
      title="The farm from space"
      busy={sat.loading && !!sv}
      sub={
        sv
          ? `Sentinel-2 · 10 m pixels · ${sv.scenes.length} images in ${Math.round(sv.historyDays / 30)} months, ${clear.length} clear`
          : "Sentinel-2, a new image every ~5 days"
      }
      right={
        sv && scene ? (
          <Seg
            value={view}
            onChange={setView}
            options={[
              { value: "ndvi", label: "Greenness" },
              { value: "tc", label: "True colour" },
              // PAUSED: { value: "ndmi", label: "Leaf water" },
            ]}
          />
        ) : null
      }
    >
      <SectionState s={sat as Section<unknown>} />
      {sv && clear.length === 0 && !sat.loading ? (
        <p className="text-sm text-zinc-500">No cloud-free image of this farm in the last six months yet.</p>
      ) : null}
      {note ? (
        <div className="mb-3 flex items-start gap-2 rounded-lg bg-sky-50 px-3 py-2 text-xs text-sky-800 dark:bg-sky-950/30 dark:text-sky-300">
          <Info size={14} className="mt-0.5 shrink-0" /> {note}
        </div>
      ) : null}
      {sv && scene ? (
        <div className="grid gap-5 lg:grid-cols-[minmax(0,26rem)_minmax(0,1fr)]">
          {/* The picture */}
          <div className="min-w-0">
            <SatViewer farmerId={farmerId} scene={scene} kind={view} sat={sv} />
            <div className="mt-2 flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => older && onSelect(older.item)}
                disabled={!older}
                className="inline-flex items-center gap-1 rounded-lg border border-zinc-300 px-2.5 py-1.5 text-xs font-medium hover:bg-zinc-50 disabled:opacity-40 dark:border-zinc-700 dark:hover:bg-zinc-900"
              >
                <ChevronLeft size={14} /> {older ? fmtDay(older.date) : "Older"}
              </button>
              <span className="text-[11px] text-zinc-500">{at >= 0 ? `Clear image ${steps.length - at} of ${steps.length}` : "Cloudy image"}</span>
              <button
                type="button"
                onClick={() => newer && onSelect(newer.item)}
                disabled={!newer}
                className="inline-flex items-center gap-1 rounded-lg border border-zinc-300 px-2.5 py-1.5 text-xs font-medium hover:bg-zinc-50 disabled:opacity-40 dark:border-zinc-700 dark:hover:bg-zinc-900"
              >
                {newer ? fmtDay(newer.date) : "Newer"} <ChevronRight size={14} />
              </button>
            </div>
          </div>

          {/* The open image's reading */}
          <div className="min-w-0 space-y-4">
            <div className="flex flex-wrap items-center gap-2">
              <div className="text-sm font-semibold">Image of {fmtLong(scene.date)}</div>
              {scene.usable ? (
                <Pill tone="good">Clear view</Pill>
              ) : (
                <Pill tone="warn">
                  <TriangleAlert size={11} /> Cloudy – values unreliable
                </Pill>
              )}
            </div>

            <div className="rounded-2xl border border-zinc-200 bg-gradient-to-br from-white to-emerald-50/40 p-4 dark:border-zinc-800 dark:from-zinc-950 dark:to-emerald-950/10">
              <div className="flex items-center justify-between gap-2 text-[11px] font-semibold uppercase tracking-wide text-zinc-500">
                <span className="flex items-center gap-1">
                  <Leaf size={12} /> {INDEX.ndvi.label}
                </span>
                <span>{INDEX.ndvi.code}</span>
              </div>
              <div className="mt-1 flex flex-wrap items-baseline gap-x-3 gap-y-1">
                <span className="text-5xl font-bold leading-none tabular-nums">{n2(v)}</span>
                {v != null ? <Pill tone={INDEX.ndvi.read(v)[1]}>{INDEX.ndvi.read(v)[0]}</Pill> : null}
              </div>
              <div className="mt-3">
                <Gauge value={v} range={INDEX.ndvi.range} scale={INDEX.ndvi.scale} />
                <div className="mt-1 flex justify-between text-[10px] text-zinc-400">
                  <span>Bare soil 0</span>
                  <span>0.45</span>
                  <span>Dense crop 0.9</span>
                </div>
              </div>
            </div>

            <dl className="grid grid-cols-2 gap-px overflow-hidden rounded-xl border border-zinc-200 bg-zinc-200 text-sm sm:grid-cols-4 dark:border-zinc-800 dark:bg-zinc-800">
              {facts.map(([k, val]) => (
                <div key={k} className="bg-white px-3 py-2.5 dark:bg-zinc-950">
                  <dt className="text-[11px] text-zinc-500">{k}</dt>
                  <dd className="mt-0.5 font-semibold tabular-nums">{val}</dd>
                </div>
              ))}
            </dl>
            <p className="text-xs text-zinc-500">{INDEX.ndvi.about}</p>
          </div>
        </div>
      ) : null}
    </Card>
  );
}

function SatViewer({ farmerId, scene, kind, sat }: { farmerId: string; scene: SatelliteScene; kind: "tc" | "ndvi" | "ndmi"; sat: FarmSatellite }) {
  const pic = usePicture(farmerId, scene.item, kind, 512);
  const sideM = Math.round(((sat.bbox[3] - sat.bbox[1]) * 110540) / 10) * 10;
  return (
    <div>
      <div className="relative aspect-square w-full overflow-hidden rounded-xl bg-zinc-100 shadow-inner ring-1 ring-zinc-200 dark:bg-zinc-900 dark:ring-zinc-800">
        {pic.url ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={pic.url} alt={`Satellite picture of the farm, ${scene.date}`} className="absolute inset-0 h-full w-full" style={{ imageRendering: "pixelated" }} />
        ) : (
          <div className="absolute inset-0 flex items-center justify-center text-xs text-zinc-500">{pic.err ?? <Loader label="Loading picture…" />}</div>
        )}
        <BoundaryOverlay sat={sat} />
        <span className="absolute left-2 top-2 rounded-md bg-black/60 px-2 py-1 text-[11px] font-semibold text-white">{fmtLong(scene.date)}</span>
        {!scene.usable ? (
          <span className="absolute right-2 top-2 inline-flex items-center gap-1 rounded-md bg-amber-500 px-2 py-1 text-[11px] font-semibold text-white">
            <Cloud size={12} /> Cloudy
          </span>
        ) : null}
        <span className="absolute bottom-2 left-2 rounded bg-black/55 px-1.5 py-0.5 text-[10px] text-white">{sideM} m across · 10 m pixels</span>
      </div>
      {kind !== "tc" ? (
        <div className="mt-2">
          <div className="h-2 rounded-full" style={{ background: kind === "ndvi" ? SCALE.ndvi : SCALE.ndmi }} />
          <div className="mt-0.5 flex justify-between text-[10px] text-zinc-500">
            {kind === "ndvi" ? (
              <>
                <span>Bare soil 0</span>
                <span>0.45</span>
                <span>Dense crop 0.9</span>
              </>
            ) : (
              <>
                <span>Dry −0.3</span>
                <span>0.1</span>
                <span>Wet 0.5</span>
              </>
            )}
          </div>
        </div>
      ) : (
        <p className="mt-2 text-[11px] text-zinc-500">Dashed line: the farm boundary. Each square is one 10 m satellite pixel.</p>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- image history

// eslint-disable-next-line @typescript-eslint/no-unused-vars -- PAUSED: only the growth curve and farm images are shown
function HistorySection({
  farmerId,
  sat,
  passes,
  inRange,
  range,
  selected,
  onSelect,
}: {
  farmerId: string;
  sat: Section<FarmSatellite>;
  passes: SatelliteScene[];
  inRange: SatelliteScene[];
  range: Range;
  selected: string | null;
  onSelect: (item: string) => void;
}) {
  const sv = isOk<FarmSatellite>(sat.data) ? sat.data : null;
  const [kind, setKind] = useState<"tc" | "ndvi" | "ndmi">("ndvi");
  // Only the filter's dates ("All dates" is everything). PAUSED: the
  // All / Clear-only switch, which showed images outside the dates.
  // const [which, setWhich] = useState<"range" | "all" | "clear" | null>(null);
  const mode: "range" | "all" = range.all ? "all" : "range";
  const shown = mode === "range" ? inRange : passes;
  const months = useMemo(() => {
    const m = new Map<string, SatelliteScene[]>();
    for (const p of shown) {
      const k = p.date.slice(0, 7);
      if (!m.has(k)) m.set(k, []);
      m.get(k)!.push(p);
    }
    return [...m.entries()];
  }, [shown]);

  return (
    <Card
      id="pulse-history"
      icon={Images}
      accent="from-violet-500 to-indigo-700"
      title="Image history"
      sub={
        sv
          ? `Images of this farm · ${range.all ? "all dates" : range.label} · ${shown.filter((p) => p.usable).length} clear, ${shown.filter((p) => !p.usable).length} cloudy`
          : "Every image the satellite took of this farm"
      }
      right={
        sv ? (
          <div className="flex flex-wrap gap-2">
            <Seg
              value={kind}
              onChange={setKind}
              options={[
                { value: "ndvi", label: "Greenness" },
                { value: "tc", label: "True colour" },
                // PAUSED: { value: "ndmi", label: "Water" },
              ]}
            />
          </div>
        ) : null
      }
    >
      <SectionState s={sat as Section<unknown>} />
      {sv && shown.length === 0 && !sat.loading ? (
        <div className="flex flex-col items-center gap-2 rounded-xl border border-dashed border-zinc-300 py-8 text-center text-sm text-zinc-500 dark:border-zinc-700">
          <Images size={24} className="text-zinc-300 dark:text-zinc-600" />
          {mode === "range" ? `The satellite took no image of this farm in ${range.label.toLowerCase()}.` : "No images to show."}
          {mode === "range" ? <span className="text-xs">Pick a wider range in the filter bar, or a quick range above.</span> : null}
        </div>
      ) : null}
      {sv && shown.length > 0 ? (
        <div className="space-y-5">
          {months.map(([ym, list]) => (
            <div key={ym}>
              <div className="mb-2 flex items-center gap-2 text-xs font-semibold text-zinc-700 dark:text-zinc-200">
                {fmtMonth(ym)}
                <span className="rounded-full bg-zinc-100 px-1.5 py-px text-[10px] font-medium text-zinc-500 dark:bg-zinc-800">{list.length}</span>
                <span className="h-px flex-1 bg-zinc-200 dark:bg-zinc-800" />
              </div>
              <div className="grid grid-cols-3 gap-2.5 sm:grid-cols-4 lg:grid-cols-5 2xl:grid-cols-7">
                {list.map((p) => (
                  <Thumb
                    key={p.item}
                    farmerId={farmerId}
                    scene={p}
                    kind={kind}
                    sat={sv}
                    selected={selected === p.item}
                    inRange={false}
                    onPick={() => {
                      onSelect(p.item);
                      document.getElementById("pulse-satellite")?.scrollIntoView({ behavior: "smooth", block: "start" });
                    }}
                  />
                ))}
              </div>
            </div>
          ))}
          <p className="text-[11px] text-zinc-500">
            Click an image to open it above with its readings. Cloudy images are kept so you can see what the satellite saw.
          </p>
        </div>
      ) : null}
    </Card>
  );
}

function Thumb({
  farmerId,
  scene,
  kind,
  sat,
  selected,
  inRange,
  onPick,
}: {
  farmerId: string;
  scene: SatelliteScene;
  kind: "tc" | "ndvi" | "ndmi";
  sat: FarmSatellite;
  selected: boolean;
  inRange: boolean;
  onPick: () => void;
}) {
  const ref = useRef<HTMLButtonElement>(null);
  const seen = useSeen(ref);
  const pic = usePicture(farmerId, scene.item, kind, 256, seen);
  return (
    <button
      ref={ref}
      type="button"
      onClick={onPick}
      title={`${fmtLong(scene.date)} · NDVI ${n2(scene.ndvi)} · ${pct(scene.cloud)} cloud over the field`}
      className={`group relative overflow-hidden rounded-xl text-left shadow-sm ring-2 ring-offset-1 transition ring-offset-white hover:-translate-y-0.5 hover:shadow-md dark:ring-offset-zinc-950 ${
        selected ? "ring-brand-500" : inRange ? "ring-sky-400/70" : "ring-transparent hover:ring-zinc-300 dark:hover:ring-zinc-700"
      }`}
    >
      <div className={`relative aspect-square bg-zinc-100 dark:bg-zinc-900 ${scene.usable ? "" : "opacity-75 saturate-50"}`}>
        {pic.url ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={pic.url} alt={`Satellite image ${scene.date}`} className="h-full w-full transition duration-300 group-hover:scale-105" style={{ imageRendering: "pixelated" }} />
        ) : (
          <div className="flex h-full w-full items-center justify-center">
            {pic.err ? <Cloud size={16} className="text-zinc-400" /> : <Spinner size={14} className="text-zinc-400" />}
          </div>
        )}
        <BoundaryOverlay sat={sat} thin />
      </div>
      <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/85 via-black/45 to-transparent px-2 pb-1.5 pt-5 text-white">
        <div className="text-[11px] font-semibold leading-tight">
          {fmtWeekday(scene.date)} {fmtDay(scene.date)}
        </div>
        <div className="text-[10px] leading-tight opacity-90">{scene.usable ? `NDVI ${n2(scene.ndvi)}` : `Cloud ${pct(scene.cloud)}`}</div>
      </div>
      <div className="absolute left-1 right-1 top-1 flex justify-between gap-1">
        {selected ? (
          <span className="rounded bg-brand-500 px-1 py-px text-[9px] font-bold uppercase tracking-wide text-white">Open</span>
        ) : inRange ? (
          <span className="rounded bg-sky-500 px-1 py-px text-[9px] font-bold uppercase tracking-wide text-white">In dates</span>
        ) : (
          <span />
        )}
        {!scene.usable ? <span className="rounded bg-amber-500 px-1 py-px text-[9px] font-bold uppercase tracking-wide text-white">Cloudy</span> : null}
      </div>
    </button>
  );
}

// ---------------------------------------------------------------- weather

// eslint-disable-next-line @typescript-eslint/no-unused-vars -- PAUSED: growth-only view
function WeatherSection({ weather, range, today }: { weather: Section<FarmWeather>; range: Range; today: string }) {
  const w = isOk<FarmWeather>(weather.data) ? weather.data : null;
  const oneDay = range.single || range.all;
  const isToday = oneDay && range.asOf === today;
  const days = w?.days ?? [];
  const day = oneDay ? (days.find((d) => d.date === range.asOf) ?? null) : null;
  const inRange = days.filter((d) => range.has(d.date));
  // The strip: the forecast from today, a week either side of one day, or the range itself.
  const strip = isToday
    ? days.filter((d) => d.date >= today)
    : oneDay
      ? days.filter((d) => d.date >= addDays(range.asOf, -7) && d.date <= addDays(range.asOf, 7))
      : inRange;
  const cur = isToday ? w?.current : null;
  const look = weatherLook(cur?.code ?? day?.code ?? null);

  const total = inRange.reduce((t, d) => t + (d.rain || 0), 0);
  const wet = inRange.filter((d) => d.rain >= 1).length;
  const hot = inRange.reduce<WeatherDay | null>((m, d) => (d.tMax != null && (!m || (m.tMax ?? -99) < d.tMax) ? d : m), null);
  const et = inRange.reduce((t, d) => t + (d.et0 || 0), 0);
  const leafWet = inRange.reduce((t, d) => t + (d.wetHours || 0), 0);

  return (
    <Card
      id="pulse-weather"
      icon={CloudSun}
      accent="from-sky-500 to-blue-700"
      title={isToday ? "Weather & rain forecast" : oneDay ? `Weather on ${fmtLong(range.asOf)}` : `Weather · ${range.label}`}
      busy={weather.loading && !!w}
      sub={w ? `${w.provider}${w.mode === "history" ? " archive" : ""} · at the farm · updated ${fmtWhen(w.fetchedAt)}` : "Hourly model data at the farm"}
      right={day ? <Pill tone={day.forecast ? "neutral" : "good"}>{day.forecast ? "Forecast" : day.today ? "Today" : "Recorded"}</Pill> : null}
    >
      <SectionState s={weather as Section<unknown>} />
      {w ? (
        <div className="space-y-4">
          {/* The day itself, or the range in totals */}
          <div className="relative overflow-hidden rounded-2xl bg-gradient-to-br from-sky-500 to-blue-700 p-4 text-white">
            <div className="pointer-events-none absolute -right-10 -top-10 h-40 w-40 rounded-full bg-white/10" />
            <div className="relative grid gap-4 sm:grid-cols-[auto_1fr] sm:items-center">
              {oneDay ? (
                <div className="flex items-center gap-3">
                  <look.icon size={52} className="text-white drop-shadow" />
                  <div>
                    <div className="text-4xl font-bold tabular-nums">
                      {cur?.temp != null ? `${Math.round(cur.temp)}°` : day?.tMax != null ? `${Math.round(day.tMax)}°` : "—"}
                      {!cur && day?.tMin != null ? <span className="text-xl font-medium text-white/75"> / {Math.round(day.tMin)}°</span> : null}
                    </div>
                    <div className="text-xs text-white/85">
                      {look.label}
                      {cur ? " · now" : ""}
                      {cur && day ? ` · ${Math.round(day.tMax ?? 0)}° / ${Math.round(day.tMin ?? 0)}° today` : ""}
                    </div>
                  </div>
                </div>
              ) : (
                <div className="flex items-center gap-3">
                  <CloudRain size={52} className="text-white drop-shadow" />
                  <div>
                    <div className="text-4xl font-bold tabular-nums">{Math.round(total)} mm</div>
                    <div className="text-xs text-white/85">
                      rain over {inRange.length} days · {wet} wet day{wet === 1 ? "" : "s"}
                    </div>
                  </div>
                </div>
              )}
              <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm sm:grid-cols-3 xl:grid-cols-6">
                {oneDay ? (
                  <>
                    <HeroStat icon={Droplets} label="Humidity" value={cur?.humidity != null ? `${cur.humidity}%` : day ? `${day.rhMin ?? "—"}–${day.rhMax ?? "—"}%` : "—"} />
                    <HeroStat icon={CloudRain} label="Rain" value={day ? `${day.rain} mm${day.forecast && day.rainChance != null ? ` · ${day.rainChance}%` : ""}` : "—"} />
                    <HeroStat icon={Wind} label="Wind" value={cur?.wind != null ? `${Math.round(cur.wind)} km/h` : day?.windMax != null ? `${Math.round(day.windMax)} km/h` : "—"} />
                    <HeroStat icon={Sun} label="Crop water use" value={day?.et0 != null ? `${day.et0} mm` : "—"} />
                    <HeroStat icon={Leaf} label="Leaves wet" value={day ? `${day.wetHours} h` : "—"} />
                    <HeroStat icon={Thermometer} label="Soil temp" value={day?.soilTemp != null ? `${Math.round(day.soilTemp)}°` : "—"} />
                  </>
                ) : (
                  <>
                    <HeroStat icon={Thermometer} label="Avg high / low" value={`${Math.round(avg(inRange.map((d) => d.tMax)) ?? 0)}° / ${Math.round(avg(inRange.map((d) => d.tMin)) ?? 0)}°`} />
                    <HeroStat icon={Sun} label="Hottest" value={hot ? `${Math.round(hot.tMax ?? 0)}° · ${fmtDay(hot.date)}` : "—"} />
                    <HeroStat icon={Droplets} label="Avg humidity" value={`${Math.round(avg(inRange.map((d) => d.rhMean)) ?? 0)}%`} />
                    <HeroStat icon={Sun} label="Crop water use" value={`${Math.round(et)} mm`} />
                    <HeroStat icon={Leaf} label="Leaves wet" value={`${leafWet} h`} />
                    <HeroStat icon={CloudRain} label="Wettest" value={(() => {
                      const m = inRange.reduce<WeatherDay | null>((a, d) => (!a || d.rain > a.rain ? d : a), null);
                      return m && m.rain > 0 ? `${m.rain} mm · ${fmtDay(m.date)}` : "No rain";
                    })()} />
                  </>
                )}
              </dl>
            </div>
          </div>

          {/* The days */}
          {strip.length ? (
            <div>
              <div className="mb-1.5 text-xs font-medium text-zinc-600 dark:text-zinc-300">
                {isToday ? "16-day forecast" : oneDay ? "The week before and after" : "Day by day"}
              </div>
              <div className="scroll-thin -mx-1 flex gap-2 overflow-x-auto px-1 pb-1">
                {strip.map((d) => {
                  const l = weatherLook(d.code);
                  const on = oneDay && d.date === range.asOf;
                  return (
                    <div
                      key={d.date}
                      className={`w-[5.6rem] shrink-0 rounded-xl border p-2 text-center text-xs ${
                        on
                          ? "border-sky-400 bg-sky-50 shadow-sm ring-1 ring-sky-300 dark:border-sky-700 dark:bg-sky-950/40"
                          : d.forecast
                            ? "border-dashed border-zinc-300 dark:border-zinc-700"
                            : "border-zinc-200 dark:border-zinc-800"
                      }`}
                      title={`${l.label}. Humidity ${d.rhMin ?? "—"}–${d.rhMax ?? "—"}%. Crop water use ${d.et0 ?? "—"} mm.`}
                    >
                      <div className="font-semibold">{d.today ? "Today" : fmtWeekday(d.date)}</div>
                      <div className="text-[10px] text-zinc-500">{fmtDay(d.date)}</div>
                      <l.icon size={22} className="mx-auto my-1 text-sky-600 dark:text-sky-400" />
                      <div className="tabular-nums">
                        <b>{d.tMax != null ? Math.round(d.tMax) : "—"}°</b> <span className="text-zinc-500">{d.tMin != null ? Math.round(d.tMin) : "—"}°</span>
                      </div>
                      <div className={`mt-0.5 tabular-nums ${d.rain >= 2.5 ? "font-semibold text-sky-700 dark:text-sky-400" : "text-zinc-500"}`}>
                        {d.rain > 0 ? `${d.rain} mm` : "No rain"}
                      </div>
                      <div className="text-[10px] tabular-nums text-zinc-500">
                        {d.forecast && d.rainChance != null ? `${d.rainChance}% chance` : `RH ${d.rhMean ?? "—"}%`}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          ) : null}

          <div className="rounded-xl border border-zinc-200 p-3 dark:border-zinc-800">
            <div className="mb-1 text-xs font-medium text-zinc-600 dark:text-zinc-300">Daily rain · selected dates shaded</div>
            <DailyBars days={days} range={range} />
          </div>
        </div>
      ) : null}
    </Card>
  );
}

function HeroStat({ icon: Icon, label, value }: { icon: LucideIcon; label: string; value: string }) {
  return (
    <div className="min-w-0 rounded-lg bg-white/10 px-2 py-1.5">
      <dt className="flex items-center gap-1 text-[11px] text-white/75">
        <Icon size={12} /> {label}
      </dt>
      <dd className="truncate font-semibold tabular-nums" title={value}>
        {value}
      </dd>
    </div>
  );
}

/**
 * Rain per day as columns: recorded days solid, forecast days lighter, so the
 * two read apart without a second hue. The filter's dates are shaded.
 */
function DailyBars({ days, range }: { days: WeatherDay[]; range: Range }) {
  const [hover, setHover] = useState<number | null>(null);
  const max = Math.max(5, ...days.map((d) => d.rain || 0));
  const H = 130;
  const shade = (d: WeatherDay) => (range.all ? d.today : range.has(d.date));
  return (
    <div>
      <div className="mb-1.5 flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-zinc-500">
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-sm" style={{ backgroundColor: "var(--viz-1)" }} /> Recorded
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-sm opacity-45" style={{ backgroundColor: "var(--viz-1)" }} /> Forecast
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-sm bg-brand-100 dark:bg-brand-950" /> Selected dates
        </span>
        <span className="ml-auto tabular-nums">max {Math.round(max)} mm</span>
      </div>
      <div className="relative">
        <div className="flex items-end gap-[2px] border-b border-zinc-200 dark:border-zinc-800" style={{ height: H }}>
          {days.map((d, i) => (
            <div
              key={d.date}
              className="relative flex h-full min-w-0 flex-1 items-end"
              onMouseEnter={() => setHover(i)}
              onMouseLeave={() => setHover(null)}
            >
              {shade(d) ? <div className="absolute inset-0 bg-brand-100/80 dark:bg-brand-950/60" /> : null}
              <div
                className={`relative w-full rounded-t-[3px] ${d.forecast ? "opacity-45" : ""} ${hover === i ? "ring-2 ring-zinc-400" : ""}`}
                style={{ height: `${Math.max(((d.rain || 0) / max) * 100, d.rain > 0 ? 2 : 0)}%`, backgroundColor: "var(--viz-1)" }}
              />
            </div>
          ))}
        </div>
        {hover !== null ? (
          <div
            className="pointer-events-none absolute bottom-full z-10 mb-1 w-max rounded-lg border border-zinc-200 bg-white px-2.5 py-1.5 text-xs shadow-lg dark:border-zinc-700 dark:bg-zinc-900"
            style={{
              left: `${((hover + 0.5) / days.length) * 100}%`,
              transform: hover < days.length * 0.25 ? "none" : hover > days.length * 0.75 ? "translateX(-100%)" : "translateX(-50%)",
            }}
          >
            <div className="font-semibold">
              {fmtWeekday(days[hover].date)} {fmtDay(days[hover].date)} {days[hover].today ? "(today)" : days[hover].forecast ? "(forecast)" : ""}
            </div>
            <div className="text-zinc-500">
              {days[hover].rain} mm rain
              {days[hover].rainChance != null && days[hover].forecast ? ` · ${days[hover].rainChance}% chance` : ""}
            </div>
            <div className="text-zinc-500">
              {days[hover].tMin ?? "—"}–{days[hover].tMax ?? "—"}°C · humidity {days[hover].rhMean ?? "—"}%
            </div>
          </div>
        ) : null}
      </div>
      <div className="mt-1 flex justify-between text-[10px] text-zinc-500">
        <span>{days[0] ? fmtDay(days[0].date) : ""}</span>
        <span>{days.length ? fmtDay(days[days.length - 1].date) : ""}</span>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- soil moisture

// eslint-disable-next-line @typescript-eslint/no-unused-vars -- PAUSED: growth-only view
function MoistureSection({ weather, soil, range }: { weather: Section<FarmWeather>; soil: FarmSoil | null; range: Range }) {
  const w = isOk<FarmWeather>(weather.data) ? weather.data : null;
  const water = soil?.water ?? DEFAULT_WATER;
  const [depth, setDepth] = useState<"soil_moisture_3_to_9cm" | "soil_moisture_9_to_27cm" | "soil_moisture_27_to_81cm">(
    "soil_moisture_9_to_27cm"
  );

  const rows = (w?.days ?? []).filter((d) => d.soil[depth] != null);
  const points = rows.map((d) => {
    const paw = availableWater(d.soil[depth], water);
    return {
      label: fmtDay(d.date),
      value: Math.max(0, paw ?? 0),
      notes: [`${pct(d.soil[depth], 1)} water by volume`, d.today ? "Today" : d.forecast ? "Forecast" : "Recorded", moistureRead(paw)[0]],
    };
  });
  const hi = rows.findIndex((d) => d.date === range.asOf);

  return (
    <Card
      id="pulse-moisture"
      icon={Layers}
      accent="from-teal-500 to-cyan-700"
      title={`Soil moisture · ${fmtLong(range.asOf)}`}
      busy={weather.loading && !!w}
      sub={`Modelled for this area (~10 km grid) · read against ${soil?.texture ? `${soil.texture.toLowerCase()} soil` : "loam (soil map not loaded)"}`}
    >
      <SectionState s={weather as Section<unknown>} />
      {w ? (
        <div className="grid gap-5 lg:grid-cols-[minmax(0,18rem)_minmax(0,1fr)]">
          {/* A soil column: each layer a band, shallow to deep. */}
          <div className="space-y-1.5">
            {w.soilNow.map((l, i) => {
              const paw = availableWater(l.value, water);
              const [label, tone] = moistureRead(paw);
              return (
                <div
                  key={l.key}
                  className="rounded-lg border border-zinc-200 p-2.5 dark:border-zinc-800"
                  style={{ background: `linear-gradient(90deg, rgba(120,72,30,${0.04 + i * 0.04}), transparent)` }}
                >
                  <div className="flex items-center justify-between gap-2 text-sm">
                    <span className="font-medium">{l.depth}</span>
                    <Pill tone={tone}>{label}</Pill>
                  </div>
                  <div className="mt-1 flex items-baseline gap-2">
                    <span className="text-lg font-bold tabular-nums">{paw != null ? `${clamp(paw, 0, 150)}%` : "—"}</span>
                    <span className="text-[11px] text-zinc-500">available · {pct(l.value, 1)} by volume</span>
                  </div>
                  <Gauge value={paw} range={[0, 120]} scale={SCALE.water} />
                </div>
              );
            })}
            <p className="pt-1 text-[11px] leading-snug text-zinc-500">
              0% is wilting point ({pct(water.wp)} vol), 100% is field capacity ({pct(water.fc)} vol). A model estimate for the area, not a
              reading from this field – a ₹2–5k soil sensor gives the real figure.
            </p>
          </div>
          <div className="min-w-0 rounded-xl border border-zinc-200 p-3 dark:border-zinc-800">
            <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-medium text-zinc-600 dark:text-zinc-300">Available water (%) · {fmtDay(range.asOf)} marked</span>
              <Seg
                value={depth}
                onChange={setDepth}
                options={[
                  { value: "soil_moisture_3_to_9cm", label: "3–9 cm" },
                  { value: "soil_moisture_9_to_27cm", label: "9–27 cm" },
                  { value: "soil_moisture_27_to_81cm", label: "27–81 cm" },
                ]}
              />
            </div>
            <TrendChart
              points={points}
              height={230}
              color="var(--viz-3)"
              highlight={hi >= 0 ? hi : null}
              format={(v) => `${Math.round(v)}%`}
              shortFormat={(v) => `${Math.round(v)}%`}
              emptyLabel="No moisture data"
            />
          </div>
        </div>
      ) : null}
    </Card>
  );
}

// ---------------------------------------------------------------- disease & pest risk

// eslint-disable-next-line @typescript-eslint/no-unused-vars -- PAUSED: growth-only view
function RiskSection({
  weather,
  range,
  today,
  reports,
  reportsLoading,
}: {
  weather: Section<FarmWeather>;
  range: Range;
  today: string;
  reports: DiseaseReport[];
  reportsLoading: boolean;
}) {
  const w = isOk<FarmWeather>(weather.data) ? weather.data : null;
  const [showLow, setShowLow] = useState(false);
  const items = w?.risk.items ?? [];
  const raised = items.filter((i) => i.level !== "low");
  const low = items.filter((i) => i.level === "low");
  // Field reports from the selected dates first (or the fortnight around a single day).
  const near = (r: DiseaseReport) => {
    const d = r.createdAt.slice(0, 10);
    return range.single || range.all ? Math.abs(daysBetween(d, range.asOf)) <= 14 : range.has(d);
  };
  const sortedReports = [...reports].sort((a, b) => Number(near(b)) - Number(near(a)));

  return (
    <Card
      id="pulse-risk"
      icon={Bug}
      accent="from-rose-500 to-red-700"
      title="Disease & pest risk"
      busy={weather.loading && !!w}
      sub={
        w
          ? `${range.asOf === today ? "Last 7 days and next 7" : `The week before and after ${fmtDay(range.asOf)}`} · for ${w.crops.length ? w.crops.join(", ") : "all crops"}`
          : "Rules on humidity, leaf wetness, temperature and rain"
      }
      right={
        w ? (
          <div className="flex gap-1.5">
            <Pill tone="bad">{w.risk.summary.high} high</Pill>
            <Pill tone="warn">{w.risk.summary.medium} medium</Pill>
            <Pill tone="good">{w.risk.summary.low} low</Pill>
          </div>
        ) : null
      }
    >
      <SectionState s={weather as Section<unknown>} />
      {w ? (
        <div className="space-y-3">
          {raised.length === 0 ? (
            <div className="flex items-center gap-3 rounded-xl bg-gradient-to-r from-green-500 to-emerald-600 p-4 text-sm text-white">
              <ShieldCheck size={30} className="shrink-0" />
              <span>
                <b className="block text-base">All clear</b>
                The weather does not favour any of the {items.length} diseases and pests checked for this farm in the week before or after{" "}
                {range.asOf === today ? "today" : fmtDay(range.asOf)}.
              </span>
            </div>
          ) : (
            <div className="grid gap-2 xl:grid-cols-2">
              {raised.map((i) => (
                <RiskRow key={`${i.group}-${i.id}`} item={i} />
              ))}
            </div>
          )}
          {low.length > 0 ? (
            <div>
              <button type="button" onClick={() => setShowLow((v) => !v)} className="text-xs font-medium text-brand-700 hover:underline dark:text-brand-300">
                {showLow ? "Hide" : "Show"} {low.length} low-risk check{low.length === 1 ? "" : "s"}
              </button>
              {showLow ? (
                <div className="mt-2 grid gap-2 xl:grid-cols-2">
                  {low.map((i) => (
                    <RiskRow key={`${i.group}-${i.id}`} item={i} />
                  ))}
                </div>
              ) : null}
            </div>
          ) : null}
          <p className="text-[11px] text-zinc-500">A prompt to scout the field, not a diagnosis. Confirm in the field and with the agronomist before any spray.</p>
        </div>
      ) : null}

      {/* What the field team actually saw on this farm. */}
      <div className="mt-4 border-t border-zinc-100 pt-3 dark:border-zinc-800">
        <div className="mb-2 text-xs font-semibold uppercase tracking-wide text-zinc-500">Reported from the field</div>
        {reportsLoading && reports.length === 0 ? (
          <Loader />
        ) : reports.length === 0 ? (
          <p className="text-sm text-zinc-500">No disease reports raised for this farmer.</p>
        ) : (
          <div className="grid gap-2 xl:grid-cols-2">
            {sortedReports.slice(0, 8).map((r) => (
              <div key={r._id} className={`flex gap-3 rounded-xl border p-2.5 ${near(r) ? "border-brand-300 bg-brand-50/40 dark:border-brand-800 dark:bg-brand-950/20" : "border-zinc-200 dark:border-zinc-800"}`}>
                {r.photos[0] ? (
                  <PhotoThumb
                    url={r.photos[0]}
                    caption={r.cropName || "Disease report"}
                    group={r.photos.map((u) => ({ url: u, caption: r.cropName || "Disease report" }))}
                    index={0}
                    alt="Disease report"
                    className="h-16 w-16 shrink-0 rounded-lg object-cover"
                  />
                ) : null}
                <div className="min-w-0 flex-1 text-sm">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-medium">{r.cropName || "Crop"}</span>
                    <Pill tone={r.status === "answered" ? "good" : "warn"}>{r.status === "answered" ? "Answered" : "Waiting for advice"}</Pill>
                  </div>
                  <div className="text-xs text-zinc-500">
                    {fmtWhen(r.createdAt)} · by {r.reporter?.name ?? r.reporterName ?? "field staff"}
                    {near(r) && !range.all ? " · in the selected dates" : ""}
                  </div>
                  {r.note ? <p className="mt-1 break-words text-zinc-700 dark:text-zinc-300">{r.note}</p> : null}
                  {r.replies?.length ? (
                    <p className="mt-1 break-words rounded bg-zinc-50 p-1.5 text-xs text-zinc-600 dark:bg-zinc-900 dark:text-zinc-300">
                      <b>Advice:</b> {r.replies[r.replies.length - 1].advice}
                    </p>
                  ) : null}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </Card>
  );
}

function RiskRow({ item }: { item: RiskItem }) {
  const Icon = item.level === "low" ? ShieldCheck : TriangleAlert;
  const bar = item.level === "high" ? "bg-red-500" : item.level === "medium" ? "bg-amber-500" : "bg-green-500";
  return (
    <div className="relative overflow-hidden rounded-xl border border-zinc-200 p-3 pl-4 dark:border-zinc-800">
      <span className={`absolute inset-y-0 left-0 w-1 ${bar}`} aria-hidden />
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5 text-sm font-semibold">
            {item.kind === "pest" ? <Bug size={14} className="shrink-0 text-zinc-500" /> : <Sprout size={14} className="shrink-0 text-zinc-500" />}
            <span className="min-w-0 break-words">{item.name}</span>
          </div>
          <div className="text-[11px] text-zinc-500">
            {item.crop} · {item.kind === "pest" ? "Pest" : "Disease"}
          </div>
        </div>
        <Pill tone={RISK_TONE[item.level]}>
          <Icon size={11} /> {RISK_LABEL[item.level]}
        </Pill>
      </div>
      <p className="mt-1.5 text-xs text-zinc-700 dark:text-zinc-300">{item.reason}</p>
      {item.when && item.level !== "low" ? <p className="mt-0.5 text-[11px] text-zinc-500">Days: {item.when}</p> : null}
      <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[10px]">
        <span className="text-zinc-500">Week before</span>
        <Pill tone={RISK_TONE[item.past.level]}>{RISK_LABEL[item.past.level]}</Pill>
        <span className="text-zinc-500">Week after</span>
        <Pill tone={RISK_TONE[item.next.level]}>{RISK_LABEL[item.next.level]}</Pill>
      </div>
      {item.level !== "low" ? (
        <p className="mt-1.5 text-[11px] text-zinc-500">
          <b>Look for:</b> {item.look}
        </p>
      ) : null}
    </div>
  );
}

// ---------------------------------------------------------------- soil & nutrients

type Rating = [string, Tone];
const rate = {
  ph: (v: number): Rating =>
    v < 5.5 ? ["Strongly acidic", "bad"] : v < 6.5 ? ["Slightly acidic", "warn"] : v <= 7.5 ? ["Neutral", "good"] : v <= 8.5 ? ["Alkaline", "warn"] : ["Strongly alkaline", "bad"],
  oc: (v: number): Rating => (v < 0.5 ? ["Low", "bad"] : v <= 0.75 ? ["Medium", "warn"] : ["High", "good"]),
  totalN: (v: number): Rating => (v < 0.5 ? ["Very low", "bad"] : v < 1 ? ["Low", "warn"] : v <= 2 ? ["Medium", "neutral"] : ["High", "good"]),
  cec: (v: number): Rating => (v < 10 ? ["Low – holds few nutrients", "warn"] : v <= 25 ? ["Medium", "neutral"] : ["High – holds nutrients well", "good"]),
  // Soil Health Card ratings, kg/ha available.
  n: (v: number): Rating => (v < 280 ? ["Low", "bad"] : v <= 560 ? ["Medium", "warn"] : ["High", "good"]),
  p: (v: number): Rating => (v < 10 ? ["Low", "bad"] : v <= 25 ? ["Medium", "warn"] : ["High", "good"]),
  k: (v: number): Rating => (v < 108 ? ["Low", "bad"] : v <= 280 ? ["Medium", "warn"] : ["High", "good"]),
  ec: (v: number): Rating => (v < 1 ? ["Normal", "good"] : v <= 3 ? ["Slightly saline", "warn"] : ["Saline", "bad"]),
};

// eslint-disable-next-line @typescript-eslint/no-unused-vars -- PAUSED: growth-only view
function SoilSection({
  farmerId,
  soil,
  tests,
  testsLoading,
  onTestsChange,
  canAdd,
  canDelete,
  asOf,
}: {
  farmerId: string;
  soil: Section<FarmSoil>;
  tests: SoilTest[];
  testsLoading: boolean;
  onTestsChange: () => void;
  canAdd: boolean;
  canDelete: boolean;
  asOf: string;
}) {
  const s = isOk<FarmSoil>(soil.data) ? soil.data : null;
  const [adding, setAdding] = useState(false);
  const p = s?.props ?? {};
  // SoilGrids units: organic carbon g/kg -> %, nitrogen g/kg.
  const rows: { label: string; key: keyof NonNullable<FarmSoil["props"]>; unit: string; scale: number; rate?: (v: number) => Rating; dp?: number }[] = [
    { label: "pH (water)", key: "phh2o", unit: "", scale: 1, rate: rate.ph, dp: 1 },
    { label: "Organic carbon", key: "soc", unit: "%", scale: 0.1, rate: rate.oc, dp: 2 },
    { label: "Total nitrogen", key: "nitrogen", unit: "g/kg", scale: 1, rate: rate.totalN, dp: 2 },
    { label: "CEC", key: "cec", unit: "cmol/kg", scale: 1, rate: rate.cec, dp: 1 },
    { label: "Clay", key: "clay", unit: "%", scale: 1, dp: 0 },
    { label: "Sand", key: "sand", unit: "%", scale: 1, dp: 0 },
    { label: "Silt", key: "silt", unit: "%", scale: 1, dp: 0 },
  ];
  // The test in force on the filter's end date: the latest sampled on or before it.
  const current = tests.find((t) => t.sampledAt.slice(0, 10) <= asOf) ?? null;
  const texture = [p.sand?.topsoil, p.silt?.topsoil, p.clay?.topsoil];

  async function remove(t: SoilTest) {
    if (!confirm(`Delete the soil test from ${fmtDay(t.sampledAt)}? This cannot be undone.`)) return;
    try {
      await api.deleteSoilTest(farmerId, t._id);
      onTestsChange();
    } catch (e) {
      alert(e instanceof Error ? e.message : "Could not delete");
    }
  }

  return (
    <Card
      id="pulse-soil"
      icon={FlaskConical}
      accent="from-amber-500 to-orange-700"
      title="Soil & nutrients (NPK)"
      sub="Lab soil tests for this farm, and the soil map for the area"
      right={
        canAdd ? (
          <button
            type="button"
            onClick={() => setAdding(true)}
            className="inline-flex items-center gap-1.5 rounded-lg bg-brand-500 px-2.5 py-1.5 text-xs font-medium text-white shadow-sm hover:bg-brand-600"
          >
            <Plus size={13} /> Add soil test
          </button>
        ) : null
      }
    >
      {/* Lab tests: the only real N, P, K */}
      <div className="mb-5">
        <div className="mb-2 flex flex-wrap items-center gap-2 text-xs font-semibold uppercase tracking-wide text-zinc-500">
          Lab soil test
          {current ? <span className="font-normal normal-case text-zinc-400">in force on {fmtDay(asOf)}: sampled {fmtLong(current.sampledAt)}</span> : null}
        </div>
        {testsLoading && tests.length === 0 ? (
          <Loader />
        ) : tests.length === 0 ? (
          <div className="flex items-start gap-3 rounded-xl border border-dashed border-zinc-300 p-4 text-sm text-zinc-500 dark:border-zinc-700">
            <FlaskConical size={22} className="shrink-0 text-zinc-300 dark:text-zinc-600" />
            <span>
              No soil test recorded. Satellites cannot measure N, P or K – one lab test per farm per season (₹300–1,500) gives the real values.
              {canAdd ? " Use Add soil test to record a Soil Health Card or lab report." : ""}
            </span>
          </div>
        ) : (
          <div className="space-y-3">
            {current ? (
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 2xl:grid-cols-6">
                {(
                  [
                    ["Nitrogen (N)", current.nitrogen, "kg/ha", rate.n, [0, 840]],
                    ["Phosphorus (P)", current.phosphorus, "kg/ha", rate.p, [0, 40]],
                    ["Potassium (K)", current.potassium, "kg/ha", rate.k, [0, 420]],
                    ["pH", current.ph, "", rate.ph, [4, 10]],
                    ["EC", current.ec, "dS/m", rate.ec, [0, 4]],
                    ["Organic carbon", current.organicCarbon, "%", rate.oc, [0, 1.2]],
                  ] as [string, number | null, string, (v: number) => Rating, [number, number]][]
                ).map(([label, v, unit, r, rg]) => (
                  <div key={label} className="min-w-0 rounded-xl border border-zinc-200 p-2.5 dark:border-zinc-800">
                    <div className="truncate text-[11px] font-semibold uppercase tracking-wide text-zinc-500">{label}</div>
                    <div className="truncate text-lg font-bold tabular-nums">
                      {v != null ? v : "—"} <span className="text-[10px] font-normal text-zinc-500">{v != null ? unit : ""}</span>
                    </div>
                    <Gauge value={v} range={rg} scale={SCALE.nutrient} />
                    <div className="mt-2">{v != null ? <Pill tone={r(v)[1]}>{r(v)[0]}</Pill> : <span className="text-[11px] text-zinc-400">Not tested</span>}</div>
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-sm text-zinc-500">No test had been sampled by {fmtDay(asOf)}. All tests are listed below.</p>
            )}
            <div className="pulse-table">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Sampled</th>
                    <th className="num">N</th>
                    <th className="num">P</th>
                    <th className="num">K</th>
                    <th className="num">pH</th>
                    <th className="num">EC</th>
                    <th className="num">OC %</th>
                    <th>Lab / notes</th>
                    {canDelete ? <th aria-label="Actions" /> : null}
                  </tr>
                </thead>
                <tbody>
                  {tests.map((t) => (
                    <tr key={t._id} className={current?._id === t._id ? "bg-brand-50/60 dark:bg-brand-950/30" : ""}>
                      <td>{fmtLong(t.sampledAt)}</td>
                      <td className="num">{t.nitrogen ?? "—"}</td>
                      <td className="num">{t.phosphorus ?? "—"}</td>
                      <td className="num">{t.potassium ?? "—"}</td>
                      <td className="num">{t.ph ?? "—"}</td>
                      <td className="num">{t.ec ?? "—"}</td>
                      <td className="num">{t.organicCarbon ?? "—"}</td>
                      <td className="cell-wrap max-w-xs text-zinc-500">
                        {[t.lab, t.notes].filter(Boolean).join(" · ") || "—"}
                        {t.createdByName ? <span className="block text-[11px] text-zinc-400">Added by {t.createdByName}</span> : null}
                      </td>
                      {canDelete ? (
                        <td>
                          <button
                            type="button"
                            onClick={() => remove(t)}
                            title="Delete this test"
                            className="rounded p-1 text-zinc-400 hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-950/40"
                          >
                            <Trash2 size={14} />
                          </button>
                        </td>
                      ) : null}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="text-[11px] text-zinc-500">N, P, K are available nutrients in kg/ha, rated as on the Soil Health Card.</p>
          </div>
        )}
      </div>

      {/* Soil map */}
      <div className="border-t border-zinc-100 pt-4 dark:border-zinc-800">
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs font-semibold uppercase tracking-wide text-zinc-500">Soil map for this spot</span>
          {s?.texture ? <Pill tone="neutral">Texture: {s.texture}</Pill> : null}
        </div>
        <SectionState s={soil as Section<unknown>} slowNote="Reading the global soil map…" />
        {s ? (
          !s.available ? (
            <p className="text-sm text-zinc-500">The soil map has no values for this spot (water, town or unmapped land).</p>
          ) : (
            <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,14rem)]">
              <div className="pulse-table">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Property</th>
                      {s.depths.map((d) => (
                        <th key={d} className="num">
                          {d.replace("cm", " cm")}
                        </th>
                      ))}
                      <th>Topsoil rating</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((r) => {
                      const prop = p[r.key];
                      if (!prop) return null;
                      const top = prop.topsoil != null ? prop.topsoil * r.scale : null;
                      return (
                        <tr key={r.key}>
                          <td>
                            {r.label}
                            {r.unit ? <span className="text-zinc-400"> ({r.unit})</span> : null}
                          </td>
                          {s.depths.map((d) => (
                            <td key={d} className="num">
                              {prop.byDepth[d] != null ? (prop.byDepth[d]! * r.scale).toFixed(r.dp ?? 1) : "—"}
                            </td>
                          ))}
                          <td>{top != null && r.rate ? <Pill tone={r.rate(top)[1]}>{r.rate(top)[0]}</Pill> : <span className="text-zinc-400">—</span>}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              {/* What the topsoil is made of, as one split bar. */}
              {texture.every((v) => v != null) ? (
                <div className="rounded-xl border border-zinc-200 p-3 dark:border-zinc-800">
                  <div className="text-[11px] font-semibold uppercase tracking-wide text-zinc-500">Topsoil make-up</div>
                  <div className="mt-2 flex h-4 w-full gap-[2px] overflow-hidden rounded-md">
                    {(["Sand", "Silt", "Clay"] as const).map((name, i) => (
                      <div key={name} style={{ width: `${texture[i]}%`, backgroundColor: ["var(--viz-4)", "var(--viz-2)", "var(--viz-7)"][i] }} title={`${name} ${texture[i]}%`} />
                    ))}
                  </div>
                  <div className="mt-2 space-y-1 text-xs">
                    {(["Sand", "Silt", "Clay"] as const).map((name, i) => (
                      <div key={name} className="flex items-center gap-2">
                        <span className="h-2.5 w-2.5 rounded-sm" style={{ backgroundColor: ["var(--viz-4)", "var(--viz-2)", "var(--viz-7)"][i] }} />
                        <span className="flex-1">{name}</span>
                        <span className="font-semibold tabular-nums">{Math.round(texture[i]!)}%</span>
                      </div>
                    ))}
                  </div>
                  {s.texture ? (
                    <div className="mt-2 text-xs text-zinc-500">
                      USDA class: <b>{s.texture}</b>
                    </div>
                  ) : null}
                </div>
              ) : null}
            </div>
          )
        ) : null}
        {s?.available ? (
          <p className="mt-2 text-[11px] text-zinc-500">
            {s.provider}: a model&apos;s prediction on a 250 m grid, not a test of this field. It has no phosphorus or potassium – only a lab test does.
          </p>
        ) : null}
      </div>

      {adding ? (
        <SoilTestDialog
          farmerId={farmerId}
          onClose={() => setAdding(false)}
          onSaved={() => {
            setAdding(false);
            onTestsChange();
          }}
        />
      ) : null}
    </Card>
  );
}

function SoilTestDialog({ farmerId, onClose, onSaved }: { farmerId: string; onClose: () => void; onSaved: () => void }) {
  const [f, setF] = useState<SoilTestInput>({ sampledAt: localToday() });
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const set = (k: keyof SoilTestInput) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
    const v = e.target.value;
    // Numbers only (one decimal point) for the result fields.
    if (!["sampledAt", "lab", "notes"].includes(k) && !/^\d{0,5}(\.\d{0,2})?$/.test(v)) return;
    setF((x) => ({ ...x, [k]: v }));
  };

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setErr(null);
    if (!f.sampledAt) return setErr("Please enter the date the sample was taken.");
    if (f.ph && Number(f.ph) > 14) return setErr("pH must be between 0 and 14.");
    if (!["nitrogen", "phosphorus", "potassium", "ph", "ec", "organicCarbon"].some((k) => f[k as keyof SoilTestInput])) {
      return setErr("Enter at least one result.");
    }
    setSaving(true);
    try {
      await api.addSoilTest(farmerId, f);
      onSaved();
    } catch (e2) {
      setErr(e2 instanceof Error ? e2.message : "Could not save");
    } finally {
      setSaving(false);
    }
  }

  const field = "w-full rounded-lg border border-zinc-300 bg-transparent px-3 py-2 text-sm dark:border-zinc-700";
  const num = (k: keyof SoilTestInput, label: string, ph: string) => (
    <div>
      <label className="mb-1 block text-xs text-zinc-500">{label}</label>
      <input inputMode="decimal" value={f[k] ?? ""} onChange={set(k)} placeholder={ph} className={field} />
    </div>
  );

  return (
    <div className="modal-backdrop">
      <form onSubmit={submit} className="modal-panel border border-zinc-200 p-4 sm:max-w-lg sm:p-5 dark:border-zinc-800">
        <div className="mb-4 flex items-center justify-between gap-3">
          <h2 className="flex items-center gap-2 text-lg font-semibold">
            <FlaskConical size={18} className="text-brand-600" /> Add soil test
          </h2>
          <button type="button" onClick={onClose} className="rounded-lg p-1 text-zinc-500 hover:bg-zinc-100 dark:hover:bg-zinc-900">
            <X size={18} />
          </button>
        </div>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div>
            <label className="mb-1 block text-xs text-zinc-500">
              Date sampled <span className="text-red-500">*</span>
            </label>
            <input type="date" max={localToday()} value={f.sampledAt} onChange={set("sampledAt")} className={field} />
          </div>
          <div>
            <label className="mb-1 block text-xs text-zinc-500">Lab / source</label>
            <input value={f.lab ?? ""} onChange={set("lab")} maxLength={120} placeholder="e.g. KVK lab, Soil Health Card" className={field} />
          </div>
        </div>
        <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-3">
          {num("nitrogen", "Nitrogen N (kg/ha)", "e.g. 250")}
          {num("phosphorus", "Phosphorus P (kg/ha)", "e.g. 18")}
          {num("potassium", "Potassium K (kg/ha)", "e.g. 190")}
          {num("ph", "pH", "e.g. 6.8")}
          {num("ec", "EC (dS/m)", "e.g. 0.4")}
          {num("organicCarbon", "Organic carbon (%)", "e.g. 0.6")}
        </div>
        <div className="mt-3">
          <label className="mb-1 block text-xs text-zinc-500">Notes</label>
          <textarea value={f.notes ?? ""} onChange={set("notes")} maxLength={500} rows={2} className={field} placeholder="Micronutrients, recommendations…" />
        </div>
        <p className="mt-2 text-xs text-zinc-500">Leave a value empty if it wasn&apos;t tested. Units as on the Soil Health Card.</p>
        {err ? <p className="mt-2 text-sm text-red-600">{err}</p> : null}
        <div className="mt-4 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <button type="button" onClick={onClose} className="rounded-lg border border-zinc-300 px-4 py-2 text-sm dark:border-zinc-700">
            Cancel
          </button>
          <button type="submit" disabled={saving} className="rounded-lg bg-brand-500 px-4 py-2 text-sm font-medium text-white hover:bg-brand-600 disabled:opacity-60">
            {saving ? "Saving…" : "Save soil test"}
          </button>
        </div>
      </form>
    </div>
  );
}

// ---------------------------------------------------------------- sources

// eslint-disable-next-line @typescript-eslint/no-unused-vars -- PAUSED: growth-only view
function Sources({ w, s, sv }: { w: FarmWeather | null; s: FarmSoil | null; sv: FarmSatellite | null }) {
  return (
    <div className="rounded-2xl border border-zinc-200 bg-white p-4 text-[11px] leading-relaxed text-zinc-500 dark:border-zinc-800 dark:bg-zinc-950">
      <div className="mb-1 flex items-center gap-1.5 font-semibold text-zinc-600 dark:text-zinc-300">
        <Info size={13} /> Where this comes from
      </div>
      <ul className="list-disc space-y-0.5 pl-4">
        <li>
          Satellite: {sv?.provider ?? "Sentinel-2 L2A (ESA Copernicus)"}. Averages over the farm boundary; images with more than{" "}
          {Math.round((sv?.maxCloud ?? 0.2) * 100)}% of the field under cloud are marked cloudy and kept out of the charts.
          {sv ? ` Updated ${fmtWhen(sv.fetchedAt)}.` : ""}
        </li>
        <li>
          Weather, rain forecast and soil moisture: {w?.provider ?? "Open-Meteo"} weather models at the farm centre; older dates from its archive.
          {w ? ` Updated ${fmtWhen(w.fetchedAt)}.` : ""}
        </li>
        <li>Soil map: {s?.provider ?? "ISRIC SoilGrids 2.0"}. Lab tests: entered by the office.</li>
        <li>Disease and pest risk: rules on the weather for each crop on this farm – a reason to scout, not a diagnosis.</li>
      </ul>
    </div>
  );
}
