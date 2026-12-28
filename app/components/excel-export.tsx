"use client";

import { Check, Download, X } from "lucide-react";
import { useState } from "react";
import { createPortal } from "react-dom";
import type { SheetData } from "write-excel-file/browser";

type Cell = string | number | Date | null | undefined;

/** One column the person can tick for the download. */
export type ExportColumn<T> = {
  key: string;
  label: string;
  value: (row: T) => Cell;
  /** Ticked when the dialog first opens. Defaults to true. */
  checked?: boolean;
};

const STORE = "oneroot_export_cols:";

/**
 * A time as the sheet should show it. The writer puts down UTC, which in India
 * is the day before for anything until 05:30, so shift it to read as local time.
 * Done here for every download: columns return the real time, unshifted.
 */
const sheetTime = (d: Date) => new Date(d.getTime() - d.getTimezoneOffset() * 60_000);

/** A spreadsheet mark in Excel green, so the button reads as "Excel" without the word. */
function ExcelIcon({ size = 16 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" className="shrink-0">
      <rect x="7" y="3" width="14" height="18" rx="2" fill="#21A366" />
      <path d="M14 3h5a2 2 0 0 1 2 2v3h-7z" fill="#33C481" />
      <path d="M14 8h7v4h-7z" fill="#21A366" />
      <path d="M14 12h7v4h-7z" fill="#107C41" />
      <path d="M14 16h7v3a2 2 0 0 1-2 2h-5z" fill="#185C37" />
      <rect x="2" y="7" width="11" height="10" rx="1.5" fill="#107C41" />
      <path d="M4.6 9.2h1.9l1.1 1.9 1.1-1.9h1.8l-1.9 2.8 2 3h-1.9l-1.1-2-1.2 2H4.5l2-3z" fill="#fff" />
    </svg>
  );
}

/** Which columns were ticked last time for this download, if remembered. */
function remembered(id: string): string[] | null {
  try {
    const raw = window.localStorage.getItem(STORE + id);
    return raw ? (JSON.parse(raw) as string[]) : null;
  } catch {
    return null;
  }
}

/**
 * "Download Excel": pick the columns with checkboxes, get an .xlsx of exactly
 * those, for exactly the rows the page's filters currently select.
 *
 * `rows` is a function so a paged list can fetch every matching row at the
 * moment of download rather than only the page on screen. The ticked columns
 * are remembered per download (`id`), so a report pulled every week keeps its
 * shape.
 */
/**
 * A download in the filter bar: "⬇ Excel", "⬇ PDF". One look for every file a
 * screen hands out, sized like the filters beside it.
 */
export const DOWNLOAD_BTN =
  "inline-flex h-9 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg border border-zinc-200 bg-white px-3 text-xs font-semibold text-zinc-700 shadow-sm transition hover:border-brand-300 hover:bg-brand-50 hover:text-brand-700 active:scale-95 disabled:cursor-not-allowed disabled:opacity-50 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:bg-brand-950 dark:hover:text-brand-300";

export function ExcelExport<T>({
  id,
  fileName,
  columns,
  rows,
  label = "Download",
  className,
  compact = false,
  scope,
}: {
  id: string;
  fileName: string;
  columns: ExportColumn<T>[];
  rows: () => T[] | Promise<T[]>;
  label?: string;
  /** Replaces the button's look, for a page that styles its downloads together. */
  className?: string;
  /** The filter bar's small "⬇ Excel" button (DOWNLOAD_BTN), not the full one. */
  compact?: boolean;
  /** What the file will hold, shown in the dialog: "1 Dec – 28 Dec · 45 farmers". */
  scope?: string;
}) {
  const [open, setOpen] = useState(false);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const start = () => {
    const last = remembered(id);
    const known = new Set(columns.map((c) => c.key));
    setPicked(
      new Set(last ? last.filter((k) => known.has(k)) : columns.filter((c) => c.checked !== false).map((c) => c.key))
    );
    setError(null);
    setOpen(true);
  };

  const toggle = (k: string) =>
    setPicked((p) => {
      const n = new Set(p);
      if (n.has(k)) n.delete(k);
      else n.add(k);
      return n;
    });

  const download = async () => {
    const cols = columns.filter((c) => picked.has(c.key));
    if (!cols.length) return;
    setBusy(true);
    setError(null);
    try {
      const data = await rows();
      if (!data.length) {
        setError("Nothing to download - no rows match the current filters.");
        return;
      }
      const { default: writeXlsxFile } = await import("write-excel-file/browser");
      const header: SheetData[number] = cols.map((c) => ({ value: c.label, fontWeight: "bold" as const }));
      const body: SheetData = data.map((r) =>
        cols.map((c) => {
          const v = c.value(r);
          if (v instanceof Date) return Number.isNaN(v.getTime()) ? null : { value: sheetTime(v), format: "dd/mm/yyyy hh:mm" };
          return v === undefined || v === null || v === "" ? null : { value: v };
        })
      );
      await writeXlsxFile([header, ...body], {
        columns: cols.map((c) => ({ width: Math.min(Math.max(c.label.length + 4, 14), 40) })),
        stickyRowsCount: 1,
      }).toFile(`${fileName}-${new Date().toISOString().slice(0, 10)}.xlsx`);
      try {
        window.localStorage.setItem(STORE + id, JSON.stringify(cols.map((c) => c.key)));
      } catch {
        // Not remembering the columns is harmless.
      }
      setOpen(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not create the file");
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <button
        type="button"
        onClick={start}
        title={compact ? `${label} Excel` : undefined}
        className={
          className ||
          (compact
            ? DOWNLOAD_BTN
            : "inline-flex items-center gap-1.5 rounded-lg border border-brand-600 px-2.5 py-1.5 text-sm font-medium text-brand-700 hover:bg-brand-50 dark:text-brand-300 dark:hover:bg-brand-950")
        }
      >
        {compact ? (
          <>
            <Download size={14} aria-hidden /> Excel
          </>
        ) : (
          <>
            <ExcelIcon size={16} /> {label}
          </>
        )}
      </button>

      {/* On document.body: the button may sit in the filter bar, whose stacking
          context would otherwise put the top bar over this dialog. */}
      {open &&
        createPortal(
        <div className="modal-backdrop">
          <div className="modal-panel sm:max-w-md">
            <div className="flex items-start gap-3 border-b border-zinc-100 px-4 py-4 sm:px-5 dark:border-zinc-900">
              <div className="min-w-0">
                <h2 className="text-lg font-semibold">Download Excel</h2>
                <p className="text-xs text-zinc-500">Tick the columns you want. The current filters apply.</p>
                {scope && <p className="mt-1 text-xs font-medium text-zinc-700 dark:text-zinc-300">{scope}</p>}
              </div>
              <button
                onClick={() => setOpen(false)}
                className="ml-auto shrink-0 rounded-lg p-1 text-zinc-500 hover:bg-zinc-100 dark:hover:bg-zinc-900"
              >
                <X size={18} />
              </button>
            </div>

            <div className="px-4 py-3 sm:px-5">
              <div className="mb-2 flex justify-between text-xs">
                <button onClick={() => setPicked(new Set(columns.map((c) => c.key)))} className="text-brand-700 hover:underline">
                  Select all
                </button>
                <button onClick={() => setPicked(new Set())} className="rounded-md bg-red-600 px-2 py-0.5 font-medium text-white hover:bg-red-700">
                  Clear
                </button>
              </div>
              <div className="scroll-thin grid max-h-80 grid-cols-1 gap-x-3 overflow-y-auto sm:grid-cols-2">
                {columns.map((c) => (
                  <button
                    key={c.key}
                    type="button"
                    onClick={() => toggle(c.key)}
                    className="flex items-center gap-2 rounded px-1 py-1.5 text-left text-sm hover:bg-zinc-50 dark:hover:bg-zinc-900"
                  >
                    <span
                      className={`flex h-4 w-4 shrink-0 items-center justify-center rounded border ${
                        picked.has(c.key) ? "border-brand-500 bg-brand-500 text-white" : "border-zinc-300 dark:border-zinc-700"
                      }`}
                    >
                      {picked.has(c.key) && <Check size={12} />}
                    </span>
                    {c.label}
                  </button>
                ))}
              </div>
              {error && <p className="mt-2 text-sm text-red-600">{error}</p>}
            </div>

            <div className="flex flex-wrap items-center justify-end gap-2 border-t border-zinc-100 px-4 py-3 sm:px-5 dark:border-zinc-900">
              <span className="mr-auto text-xs text-zinc-500">{picked.size} column(s)</span>
              <button onClick={() => setOpen(false)} className="rounded-lg px-3 py-1.5 text-sm hover:bg-zinc-100 dark:hover:bg-zinc-900">
                Cancel
              </button>
              <button
                onClick={download}
                disabled={busy || picked.size === 0}
                className="inline-flex items-center gap-1.5 rounded-lg bg-brand-500 px-4 py-1.5 text-sm font-medium text-white hover:bg-brand-600 disabled:opacity-50"
              >
                <Download size={15} /> {busy ? "Preparing…" : "Download"}
              </button>
            </div>
          </div>
        </div>,
          document.body
        )}
    </>
  );
}
