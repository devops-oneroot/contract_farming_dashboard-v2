import { memo, type ReactNode } from "react";
import { Map as MapIcon, Satellite, type LucideIcon } from "lucide-react";

// The two cards tab/dashboard.js draws into - the Sentinel-2 imagery strip and
// the NDVI crop-health map - from the standalone satellite tab
// (D:\OneRoot\oneroot-satellite-tab, app/SatelliteCards.js), in the
// dashboard's own card frame. The element ids are what the script fills in,
// so they must not change. Both are memoised: the script writes into them
// directly, and React must never re-render over that.

/** The dashboard's card frame (as in components/crop-pulse.tsx): icon chip, title, source line, an optional slot on the right. */
export function Frame({
  icon: Icon,
  accent,
  title,
  sub,
  right,
  children,
}: {
  icon: LucideIcon;
  accent: string;
  title: string;
  sub: ReactNode;
  right?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="flex min-w-0 flex-col overflow-hidden rounded-2xl border border-zinc-200 bg-white shadow-sm dark:border-zinc-800 dark:bg-zinc-950">
      <header className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 border-b border-zinc-100 px-4 py-3 dark:border-zinc-800">
        <div className="flex min-w-0 items-center gap-3">
          <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br text-white shadow-sm ${accent}`}>
            <Icon size={18} />
          </span>
          <div className="min-w-0">
            <h3 className="text-[15px] font-semibold leading-tight text-zinc-900 dark:text-zinc-100">{title}</h3>
            <p className="mt-0.5 text-xs text-zinc-500">{sub}</p>
          </div>
        </div>
        {right}
      </header>
      <div className="flex-1 p-4">{children}</div>
    </section>
  );
}

const SLIDER = "h-1.5 w-36 cursor-pointer accent-brand-600";
const CONTROLS = "mb-3 flex flex-wrap items-center gap-x-4 gap-y-2 rounded-xl bg-zinc-50 px-3 py-2.5 dark:bg-zinc-900/60";

export const ImageryCard = memo(function ImageryCard({ call }: { call: (fn: string, ...a: unknown[]) => void }) {
  return (
    <Frame
      icon={Satellite}
      accent="from-teal-500 to-cyan-700"
      title="Satellite imagery (Sentinel-2)"
      sub="Element 84 Earth Search STAC · NDVI = (B08−B04)/(B08+B04) · Sentinel-2 L2A, read in your browser · the first load takes a minute"
    >
      <div className={CONTROLS}>
        <label className="flex items-center gap-2 text-sm font-medium text-zinc-700 dark:text-zinc-300">
          This week&apos;s satellite colour
          <input
            type="range"
            id="blendOp"
            min="0"
            max="1"
            step="0.05"
            defaultValue="1"
            className={SLIDER}
            onInput={(e) => call("setBlend", e.currentTarget.value)}
          />
        </label>
        <span className="text-[11px] text-zinc-500">0 = sharp Esri photo only (older) · 1 = Sentinel-2 only (current, 10 m) · middle = blend</span>
      </div>
      <div id="sat" className="thumbs"></div>
      <div id="satErr" className="err"></div>
    </Frame>
  );
});

export const NdviMapCard = memo(function NdviMapCard() {
  return (
    <Frame
      icon={MapIcon}
      accent="from-emerald-500 to-green-700"
      title="NDVI crop-health map"
      sub="Sentinel-2 B08/B04 at 10 m, computed in the browser from the latest clear scene"
    >
      <div className={CONTROLS}>
        <label className="flex items-center gap-2 text-sm font-medium text-zinc-700 dark:text-zinc-300">
          Overlay opacity <input type="range" id="ndviOp" min="0" max="1" step="0.05" defaultValue="0.8" className={SLIDER} />
        </label>
        <span className="inline-flex items-center gap-2 text-xs text-zinc-600 dark:text-zinc-400">
          Bare/stressed
          <span
            className="h-2.5 w-32 rounded-full"
            style={{ background: "linear-gradient(90deg,#a50026,#d73027,#fee08b,#a6d96a,#1a9850,#006837)" }}
          ></span>
          Dense healthy
        </span>
        <span className="text-[11px] text-zinc-500">(&lt;0.2 · 0.35 · 0.5 · 0.7 · &gt;0.9)</span>
      </div>
      <div id="ndviMap" className="overflow-hidden rounded-xl border border-zinc-200 dark:border-zinc-800" style={{ height: 340 }}></div>
      <div id="ndviInfo" className="src" style={{ marginTop: 8 }}></div>
    </Frame>
  );
});
