"use client";

import { useEffect, useMemo, useState } from "react";
import { Plus, Split, Trash2, X } from "lucide-react";

import { api, type StoreStock } from "../lib/api";
import { Select } from "../components/ui";
import { FieldError } from "../components/field-error";
import { LoadingBlock } from "../components/loading";
import { asNote, LIMITS } from "../lib/validation";
import { localDay, qty } from "./stock-ui";
import { lineErrors, lineOptions, LinesEditor, linesPayload, newDraft, WarehousePicker, type Draft } from "./stock-forms";

type Row = { key: number; staff: string; lines: Draft[] };
let seq = 1;
const newRow = (): Row => ({ key: seq++, staff: "", lines: [newDraft()] });

/**
 * Allocate from one warehouse to several salespeople at once - a
 * card per person, each with one or more products.
 *
 * Only what the warehouse holds is offered, and what one person is given comes
 * off what the next can be: every line shows what is still left after the
 * other cards. The server checks the total again, under a lock.
 */
export function DistributeDialog({
  warehouse,
  staff,
  onClose,
  onSaved,
}: {
  /** The warehouse to start on; any other with stock can still be picked. */
  warehouse?: string;
  staff: { _id: string; name: string; mobile: string }[];
  onClose: () => void;
  onSaved: (message: string) => void;
}) {
  const [store, setStore] = useState<StoreStock | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  useEffect(() => {
    api
      .storeStock()
      .then(setStore)
      .catch((e) => setLoadError(e instanceof Error ? e.message : "Could not load stock"));
  }, []);
  const whs = useMemo(() => (store?.warehouses ?? []).filter((w) => w.active), [store]);
  const [whPick, setWhPick] = useState(warehouse ?? "");
  const wh =
    whs.find((w) => w._id === whPick) ??
    whs.find((w) => w.kind === "distribution" && w.totals.units > 0) ??
    whs.find((w) => w.totals.units > 0) ??
    whs[0] ??
    null;
  const options = useMemo(() => (wh && store ? lineOptions(store.lines, (l) => l.at[wh._id] ?? 0) : []), [store, wh]);
  const avail = useMemo(() => new Map(options.map((o) => [o.key, o.max ?? 0])), [options]);

  const [rows, setRows] = useState<Row[]>(() => [newRow()]);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [errors, setErrors] = useState<Record<string, string | undefined>>({});
  const clear = (k: string) => setErrors((e) => (e[k] ? { ...e, [k]: undefined } : e));
  const [seenWh, setSeenWh] = useState(wh?._id);
  if (seenWh !== wh?._id) {
    setSeenWh(wh?._id);
    setRows([newRow()]);
  }

  /** Units of a product on every card but one line. */
  const takenElsewhere = (opt: string, lineKey: number) =>
    rows.reduce((n, r) => n + r.lines.filter((l) => l.opt === opt && l.key !== lineKey).reduce((m, l) => m + (Number(l.qty) || 0), 0), 0);
  const leftFor = (d: Draft) => (d.opt ? Math.max(0, (avail.get(d.opt) ?? 0) - takenElsewhere(d.opt, d.key)) : null);

  const taken = new Set(rows.map((r) => r.staff).filter(Boolean));
  const people = rows.filter((r) => r.staff && r.lines.some((l) => l.opt && Number(l.qty) > 0)).length;
  const units = rows.reduce((n, r) => n + r.lines.reduce((m, l) => m + (Number(l.qty) || 0), 0), 0);

  const save = async () => {
    setError(null);
    const next: Record<string, string | undefined> = {};
    const used = rows.filter((r) => r.staff || r.lines.some((l) => l.opt || l.qty));
    if (!used.length) next[`s${rows[0].key}`] = "Choose a salesperson and what they get.";
    for (const r of used) {
      if (!r.staff) next[`s${r.key}`] = "Choose who gets these products.";
      for (const [k, v] of Object.entries(lineErrors(r.lines, options, "out", leftFor))) if (v) next[k] = v;
    }
    setErrors(next);
    if (Object.values(next).some(Boolean)) return;
    setBusy(true);
    try {
      const res = await api.distributeStock({
        warehouse: wh!._id,
        note: note.trim() || undefined,
        allocations: used.map((r) => ({ staff: r.staff, items: linesPayload(r.lines, options) })).filter((a) => a.items.length),
      });
      onSaved(`Allocated ${qty(units)} pcs from ${wh!.name} to ${res.people} salesperson${res.people === 1 ? "" : "s"}. They see it in the app straight away.`);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not allocate stock");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="modal-backdrop">
      <div className="modal-panel flex flex-col sm:max-w-4xl">
        <div className="flex items-start gap-3 border-b border-zinc-100 px-4 py-4 sm:px-5 dark:border-zinc-900">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-blue-100 text-blue-700 dark:bg-blue-950 dark:text-blue-300">
            <Split size={19} />
          </span>
          <div className="min-w-0">
            <h2 className="text-lg font-semibold leading-tight">Allocate stock to field staff</h2>
            <p className="text-xs text-zinc-500">From the warehouse you choose - only what it holds, shared across everyone below.</p>
          </div>
          <button onClick={onClose} className="ml-auto shrink-0 rounded-lg p-1 text-zinc-500 hover:bg-zinc-100 dark:hover:bg-zinc-900" aria-label="Close">
            <X size={18} />
          </button>
        </div>

        <div className="scroll-thin min-h-0 flex-1 space-y-4 overflow-y-auto px-4 py-4 sm:px-5">
          {loadError ? <p className="text-sm text-red-600">{loadError}</p> : null}
          {!store ? (
            <LoadingBlock fill={false} />
          ) : !whs.length ? (
            <p className="text-sm text-zinc-500">No warehouse is open. Open one under Warehouses first.</p>
          ) : (
            <>
              <WarehousePicker
                warehouses={whs}
                value={wh?._id ?? ""}
                onChange={setWhPick}
                label="Allocate from"
                disabledReason={(w) => (w.totals.units > 0 ? null : "Holds no stock - add or transfer some in first")}
              />
              {rows.map((r, ri) => (
                <div key={r.key} className="rounded-2xl border border-zinc-200 bg-zinc-50/60 p-3 dark:border-zinc-800 dark:bg-zinc-900/40">
                  <div className="mb-2 flex items-center gap-2">
                    <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-brand-500 text-xs font-semibold text-white">{ri + 1}</span>
                    <Select
                      value={r.staff}
                      onValueChange={(v) => {
                        setRows((rs) => rs.map((x) => (x.key === r.key ? { ...x, staff: v } : x)));
                        clear(`s${r.key}`);
                      }}
                      options={staff
                        .filter((s) => s._id === r.staff || !taken.has(s._id))
                        .map((s) => ({ value: s._id, label: s.name, hint: s.mobile }))}
                      placeholder="Choose salesperson…"
                      isSearch
                      searchPlaceholder="Search name or mobile…"
                      aria-label="Salesperson"
                      className={`min-w-0 flex-1 ${errors[`s${r.key}`] ? "border-red-500!" : ""}`}
                    />
                    {rows.length > 1 && (
                      <button
                        onClick={() => setRows((rs) => rs.filter((x) => x.key !== r.key))}
                        className="rounded-lg p-1.5 text-zinc-400 hover:bg-zinc-100 hover:text-red-600 dark:hover:bg-zinc-900"
                        title="Remove this salesperson"
                        aria-label="Remove this salesperson"
                      >
                        <Trash2 size={15} />
                      </button>
                    )}
                  </div>
                  <div className="sm:pl-9">
                    <FieldError message={errors[`s${r.key}`]} />
                    <LinesEditor
                      options={options}
                      lines={r.lines}
                      setLines={(fn) => setRows((rs) => rs.map((x) => (x.key === r.key ? { ...x, lines: fn(x.lines) } : x)))}
                      mode="out"
                      errors={errors}
                      clear={clear}
                      maxOf={leftFor}
                      emptyText={`${wh?.name ?? "This warehouse"} holds no stock to allocate. Add stock to it or transfer some in first.`}
                    />
                  </div>
                </div>
              ))}
              {options.length > 0 && (
                <button
                  onClick={() => setRows((rs) => [...rs, newRow()])}
                  disabled={taken.size >= staff.length}
                  className="flex w-full items-center justify-center gap-1.5 rounded-xl border border-dashed border-zinc-300 py-2.5 text-sm font-medium text-zinc-600 hover:border-brand-400 hover:text-brand-700 disabled:opacity-50 dark:border-zinc-700 dark:text-zinc-300"
                >
                  <Plus size={15} /> Add salesperson
                </button>
              )}
              <label className="block text-sm">
                <span className="mb-1 block text-xs font-semibold uppercase tracking-wide text-zinc-500">Note (optional)</span>
                <input
                  value={note}
                  onChange={(e) => setNote(asNote(e.target.value, LIMITS.reason))}
                  maxLength={LIMITS.reason}
                  placeholder="e.g. Week 50 allocation"
                  className="filter-control"
                />
              </label>
              {error && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-950/40 dark:text-red-400">{error}</p>}
            </>
          )}
        </div>

        <div className="flex flex-col-reverse gap-2 border-t border-zinc-100 px-4 py-3 sm:flex-row sm:items-center sm:justify-end sm:px-5 dark:border-zinc-900">
          <span className="text-xs text-zinc-500 sm:mr-auto">
            {wh ? `${wh.name} → ` : ""}
            {people} salesperson{people === 1 ? "" : "s"} · {qty(units)} pcs · {localDay()}
          </span>
          <button onClick={onClose} className="rounded-lg px-3 py-1.5 text-sm hover:bg-zinc-100 dark:hover:bg-zinc-900">
            Cancel
          </button>
          <button
            onClick={save}
            disabled={busy || people === 0 || !options.length}
            className="rounded-lg bg-brand-500 px-4 py-1.5 text-sm font-medium text-white hover:bg-brand-600 disabled:opacity-50"
          >
            {busy ? "Allocating…" : "Allocate"}
          </button>
        </div>
      </div>
    </div>
  );
}
