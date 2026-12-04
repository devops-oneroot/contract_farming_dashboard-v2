"use client";

/** One crop's planting date (D.O.P). `dop` is null when it was never set. */
export type Planting = { name: string; dop: string | null };

const cropName = (name: string) =>
  name.replace(/[_-]+/g, " ").replace(/\s+/g, " ").trim().replace(/^\w/, (c) => c.toUpperCase()) || "Crop";

/** "20 Jun 2026" */
export const fmtDop = (iso: string) =>
  new Date(iso).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });

/** Plain text for an export: "Turmeric: 16 Jul 2026; Banana: not set". */
export const dopText = (plantings: Planting[] | undefined) =>
  (plantings ?? []).map((p) => `${cropName(p.name)}: ${p.dop ? fmtDop(p.dop) : "not set"}`).join("; ");

/**
 * Each crop's D.O.P (date of planting), one per line: the first few, then "+N"
 * with the rest in a tooltip. A crop without a date says so, because a missing
 * date on a contract crop means its schedule cannot be counted.
 */
export function DopList({ plantings, limit = 2 }: { plantings: Planting[] | undefined; limit?: number }) {
  const list = plantings ?? [];
  if (!list.length) return <span className="text-xs text-zinc-400">—</span>;
  const shown = list.slice(0, limit);
  const rest = list.length - shown.length;
  return (
    <div className="space-y-0.5 whitespace-nowrap text-xs">
      {shown.map((p, i) => (
        <div key={`${p.name}-${i}`}>
          <span className="text-zinc-500">{cropName(p.name)}:</span>{" "}
          {p.dop ? (
            <span className="font-medium text-zinc-800 dark:text-zinc-200">{fmtDop(p.dop)}</span>
          ) : (
            <span className="italic text-zinc-400">not set</span>
          )}
        </div>
      ))}
      {rest > 0 && (
        <div className="text-zinc-500" title={dopText(list.slice(limit))}>
          +{rest} more
        </div>
      )}
    </div>
  );
}
