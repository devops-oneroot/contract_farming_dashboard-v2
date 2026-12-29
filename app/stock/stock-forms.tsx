"use client";

import { useEffect, useMemo, useState } from "react";
import {
  ArrowRight,
  Building2,
  Check,
  Lock,
  PackagePlus,
  Pencil,
  Plus,
  RotateCcw,
  Split,
  Trash2,
  Truck,
  Undo2,
  Warehouse as WarehouseIcon,
  X,
} from "lucide-react";

import {
  api,
  type Product,
  type StaffStock,
  type StockEntryType,
  type StoreEntryType,
  type StoreLine,
  type StoreStock,
  type Warehouse,
  type WarehouseKind,
} from "../lib/api";
import { Select } from "../components/ui";
import { FieldError } from "../components/field-error";
import { LoadingBlock } from "../components/loading";
import { usePerm } from "../lib/use-perm";
import { asInteger, asNote, LIMITS, textError } from "../lib/validation";
import { localDay, qty } from "./stock-ui";

/**
 * The stock forms. Every one lists only what can actually move: an
 * allocation offers what the chosen warehouse holds, a return what the person
 * holds, a transfer what the sending warehouse holds - each with how many are
 * available and never more. Only receiving from a supplier (and a first
 * opening count) offers the whole catalogue. The server checks all of it
 * again, under a lock, when it saves.
 */

/** Largest quantity in one line - the server's limit too. */
const MAX_QTY = 100000;

export const KIND_LABEL: Record<WarehouseKind, string> = { main: "Main warehouse", distribution: "Distribution" };
export const KIND_HINT: Record<WarehouseKind, string> = {
  main: "Central store, can also allocate to field staff",
  distribution: "Serves field staff, can also receive from suppliers",
};

/** One product and size that can go on a line. `max` = how many are available (null = no limit). */
export type Opt = { key: string; product: string; variant: string | null; label: string; max: number | null };

const keyOf = (product: string, variant: string | null | undefined) => `${product}:${variant ?? ""}`;
const byLabel = (a: Opt, b: Opt) => a.label.localeCompare(b.label);

/** Every product and size in the catalogue (receiving, opening counts). */
export function catalogOptions(products: Product[]): Opt[] {
  return products
    .flatMap((p): Opt[] =>
      p.variants?.length
        ? p.variants.map((v) => ({ key: keyOf(p._id, v._id), product: p._id, variant: v._id, label: `${p.name} · ${v.label}`, max: null }))
        : [{ key: keyOf(p._id, null), product: p._id, variant: null, label: `${p.name}${p.unit ? ` · ${p.unit}` : ""}`, max: null }]
    )
    .sort(byLabel);
}

/** Stock lines as options, each limited to `have(line)`; lines with none left out unless `keepEmpty`. */
export function lineOptions<L extends { product: string; variant: string | null; name: string; unit: string }>(
  lines: L[],
  have: (l: L) => number,
  { keepEmpty = false } = {}
): Opt[] {
  return lines
    .map((l) => ({
      key: keyOf(l.product, l.variant),
      product: l.product,
      variant: l.variant,
      label: `${l.name}${l.unit ? ` · ${l.unit}` : ""}`,
      max: Math.max(0, Math.round(have(l))),
    }))
    .filter((o) => keepEmpty || (o.max ?? 0) > 0)
    .sort(byLabel);
}

export type Draft = { key: number; opt: string; qty: string };
let seq = 1;
export const newDraft = (): Draft => ({ key: seq++, opt: "", qty: "" });

/**
 * How a line's quantity is read:
 *   out    - taken from what is available: 1 to max
 *   in     - added (from a supplier, an opening count): 1 or more
 *   signed - a correction: non-zero; taking away no more than max
 */
export type QtyMode = "out" | "in" | "signed";

/** Errors for a set of lines, keyed p<key> / q<key>; empty when all is well. */
export function lineErrors(lines: Draft[], options: Opt[], mode: QtyMode, maxOf?: (d: Draft) => number | null) {
  const byKey = new Map(options.map((o) => [o.key, o]));
  const out: Record<string, string | null> = {};
  const filled = lines.filter((l) => l.opt || l.qty);
  if (!filled.length) out[`p${lines[0]?.key ?? 0}`] = "Choose at least one product.";
  for (const l of filled) {
    const o = byKey.get(l.opt);
    out[`p${l.key}`] = o ? null : "Choose a product.";
    const n = Number(l.qty);
    const max = maxOf ? maxOf(l) : (o?.max ?? null);
    let e: string | null = null;
    if (!l.qty.trim() || l.qty === "-" || !Number.isInteger(n)) e = "Enter a whole number.";
    else if (mode === "signed" ? n === 0 : n <= 0) e = mode === "signed" ? "Enter a non-zero number (minus to take away)." : "Enter 1 or more.";
    else if (Math.abs(n) > MAX_QTY) e = `At most ${MAX_QTY.toLocaleString("en-IN")}.`;
    else if (mode === "out" && max != null && n > max) e = max ? `Only ${qty(max)} available.` : "None available.";
    else if (mode === "signed" && n < 0 && max != null && -n > max) e = `Only ${qty(max)} to take away.`;
    out[`q${l.key}`] = e;
  }
  return out;
}

export const linesPayload = (lines: Draft[], options: Opt[]) => {
  const byKey = new Map(options.map((o) => [o.key, o]));
  return lines
    .filter((l) => byKey.has(l.opt) && l.qty.trim())
    .map((l) => {
      const o = byKey.get(l.opt)!;
      return { product: o.product, variant: o.variant, qty: Number(l.qty) };
    });
};

/**
 * Product lines: each a product (only from `options`, never one already on
 * another line) and a quantity, with what is available beside it and a Max.
 */
export function LinesEditor({
  options,
  lines,
  setLines,
  mode,
  errors,
  clear,
  emptyText,
  maxOf,
}: {
  options: Opt[];
  lines: Draft[];
  setLines: (fn: (ls: Draft[]) => Draft[]) => void;
  mode: QtyMode;
  errors: Record<string, string | undefined>;
  clear: (k: string) => void;
  /** Said when there is nothing to choose from. */
  emptyText: string;
  /** What is left for this line, when other lines elsewhere share the same stock. */
  maxOf?: (d: Draft) => number | null;
}) {
  const byKey = useMemo(() => new Map(options.map((o) => [o.key, o])), [options]);
  const set = (key: number, patch: Partial<Draft>) => setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  const used = new Set(lines.map((l) => l.opt).filter(Boolean));
  const total = lines.reduce((n, l) => n + (Number.isFinite(Number(l.qty)) ? Number(l.qty) : 0), 0);

  if (!options.length) {
    return (
      <div className="flex items-start gap-2 rounded-xl border border-dashed border-amber-300 bg-amber-50/60 px-3 py-3 text-sm text-amber-800 dark:border-amber-900 dark:bg-amber-950/30 dark:text-amber-300">
        <Lock size={15} className="mt-0.5 shrink-0" />
        {emptyText}
      </div>
    );
  }

  return (
    <div className="space-y-2">
      <div className="hidden grid-cols-[minmax(0,1fr)_7rem_6.5rem_2rem] gap-2 px-1 text-[11px] font-semibold uppercase tracking-wide text-zinc-500 sm:grid">
        <span>Product</span>
        <span className="text-right">Quantity</span>
        <span className="text-right">{mode === "in" ? "" : "Available"}</span>
        <span />
      </div>
      {lines.map((l) => {
        const o = byKey.get(l.opt);
        const max = maxOf ? maxOf(l) : (o?.max ?? null);
        const n = Number(l.qty);
        const over = mode === "out" && max != null && Number.isInteger(n) && n > max;
        const choices = options.filter((x) => x.key === l.opt || !used.has(x.key));
        return (
          <div key={l.key} className="rounded-xl border border-zinc-200 bg-white p-2 dark:border-zinc-800 dark:bg-zinc-950">
            <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2 sm:grid-cols-[minmax(0,1fr)_7rem_6.5rem_2rem]">
              <Select
                value={l.opt}
                onValueChange={(v) => {
                  set(l.key, { opt: v });
                  clear(`p${l.key}`);
                  clear(`q${l.key}`);
                }}
                options={choices.map((x) => ({
                  value: x.key,
                  label: x.label,
                  hint: x.max != null && mode !== "in" ? `${qty(x.max)} avail.` : undefined,
                }))}
                placeholder="Choose product…"
                isSearch
                searchPlaceholder="Search product…"
                aria-label="Product"
                className={`col-span-2 w-full sm:col-span-1 ${errors[`p${l.key}`] ? "border-red-500!" : ""}`}
              />
              <input
                value={l.qty}
                onChange={(e) => {
                  const v = e.target.value;
                  const minus = mode === "signed" && v.trim().startsWith("-");
                  set(l.key, { qty: (minus ? "-" : "") + asInteger(v, 6) });
                  clear(`q${l.key}`);
                }}
                inputMode="numeric"
                maxLength={7}
                placeholder={mode === "signed" ? "± qty" : "Qty"}
                aria-label="Quantity"
                aria-invalid={!!errors[`q${l.key}`] || over}
                className={`filter-control text-right tabular-nums ${errors[`q${l.key}`] || over ? "border-red-500!" : ""}`}
              />
              <div className="flex items-center justify-end gap-1.5 text-xs">
                {o && max != null && mode !== "in" ? (
                  <>
                    <span className={`tabular-nums ${over ? "font-semibold text-red-600" : "text-zinc-500"}`}>{qty(max)}</span>
                    {mode === "out" && max > 0 ? (
                      <button
                        type="button"
                        onClick={() => {
                          set(l.key, { qty: String(max) });
                          clear(`q${l.key}`);
                        }}
                        className="rounded-md bg-brand-50 px-1.5 py-0.5 text-[11px] font-semibold text-brand-700 hover:bg-brand-100 dark:bg-brand-950/50 dark:text-brand-300"
                      >
                        Max
                      </button>
                    ) : null}
                  </>
                ) : null}
              </div>
              <button
                type="button"
                onClick={() => setLines((ls) => (ls.length > 1 ? ls.filter((x) => x.key !== l.key) : [newDraft()]))}
                className="justify-self-end rounded-lg p-1.5 text-zinc-400 hover:bg-zinc-100 hover:text-red-600 dark:hover:bg-zinc-900"
                title="Remove line"
                aria-label="Remove line"
              >
                <Trash2 size={15} />
              </button>
            </div>
            <FieldError message={errors[`p${l.key}`]} />
            <FieldError message={errors[`q${l.key}`] ?? (over ? `Only ${qty(max ?? 0)} available.` : undefined)} />
          </div>
        );
      })}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <button
          type="button"
          onClick={() => setLines((ls) => [...ls, newDraft()])}
          disabled={used.size >= options.length}
          className="inline-flex items-center gap-1 text-sm font-medium text-brand-700 hover:underline disabled:cursor-not-allowed disabled:text-zinc-400 disabled:no-underline dark:text-brand-400"
        >
          <Plus size={14} /> Add another product
        </button>
        <span className="text-xs text-zinc-500">
          {lines.filter((l) => l.opt).length} product{lines.filter((l) => l.opt).length === 1 ? "" : "s"} ·{" "}
          <b className="tabular-nums text-zinc-700 dark:text-zinc-200">{mode === "signed" && total > 0 ? "+" : ""}{qty(total)}</b> pcs
        </span>
      </div>
    </div>
  );
}

/** Warehouses as selectable cards: name, kind and what it holds. */
export function WarehousePicker({
  warehouses,
  value,
  onChange,
  label,
  disabledReason,
}: {
  warehouses: Warehouse[];
  value: string;
  onChange: (id: string) => void;
  label: string;
  /** A reason a warehouse cannot be picked here, or null. */
  disabledReason?: (w: Warehouse) => string | null;
}) {
  return (
    <div>
      <div className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-zinc-500">{label}</div>
      <div className="grid gap-2 sm:grid-cols-2">
        {warehouses
          .filter((w) => w.active)
          .map((w) => {
            const why = disabledReason?.(w) ?? null;
            const on = value === w._id;
            return (
              <button
                key={w._id}
                type="button"
                disabled={!!why}
                onClick={() => onChange(w._id)}
                title={why ?? KIND_HINT[w.kind]}
                className={`flex items-start gap-2.5 rounded-xl border p-2.5 text-left transition ${
                  on
                    ? "border-brand-500 bg-brand-50/70 ring-2 ring-brand-500/20 dark:bg-brand-950/30"
                    : "border-zinc-200 hover:border-zinc-300 dark:border-zinc-800 dark:hover:border-zinc-700"
                } disabled:cursor-not-allowed disabled:opacity-45`}
              >
                <span
                  className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${
                    w.kind === "main" ? "bg-indigo-100 text-indigo-700 dark:bg-indigo-950 dark:text-indigo-300" : "bg-teal-100 text-teal-700 dark:bg-teal-950 dark:text-teal-300"
                  }`}
                >
                  {w.kind === "main" ? <Building2 size={16} /> : <WarehouseIcon size={16} />}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="flex items-center gap-1.5 text-sm font-semibold">
                    <span className="truncate">{w.name}</span>
                    {on ? <Check size={14} className="shrink-0 text-brand-600" /> : null}
                  </span>
                  <span className="block truncate text-[11px] text-zinc-500">
                    {why ?? `${KIND_LABEL[w.kind]} · ${qty(w.totals.units)} pcs in stock`}
                  </span>
                </span>
              </button>
            );
          })}
      </div>
    </div>
  );
}

function DateNote({
  date,
  setDate,
  note,
  setNote,
  noteRequired,
  placeholder,
  error,
  clear,
  min,
}: {
  date: string;
  setDate: (v: string) => void;
  note: string;
  setNote: (v: string) => void;
  noteRequired: boolean;
  placeholder: string;
  error?: string;
  clear: () => void;
  /** Earliest allowed day, e.g. a warehouse's first entry. */
  min?: string;
}) {
  return (
    <div className="grid gap-3 sm:grid-cols-[10rem_minmax(0,1fr)]">
      <label className="text-sm">
        <span className="mb-1 block text-xs font-semibold uppercase tracking-wide text-zinc-500">Date</span>
        <input type="date" value={date} min={min} max={localDay()} onChange={(e) => setDate(e.target.value || localDay())} className="filter-control" />
      </label>
      <label className="min-w-0 text-sm">
        <span className="mb-1 block text-xs font-semibold uppercase tracking-wide text-zinc-500">
          Note {noteRequired ? <span className="text-red-500">* reason required</span> : <span className="font-normal normal-case">(optional)</span>}
        </span>
        <input
          value={note}
          onChange={(e) => {
            setNote(asNote(e.target.value, LIMITS.reason));
            clear();
          }}
          maxLength={LIMITS.reason}
          aria-invalid={!!error}
          placeholder={placeholder}
          className={`filter-control ${error ? "border-red-500!" : ""}`}
        />
        <FieldError message={error} />
      </label>
    </div>
  );
}

/** Today keeps the exact time; a back-dated entry is taken as noon that day. */
const atOf = (date: string) => (date === localDay() ? undefined : new Date(`${date}T12:00:00`).toISOString());
const dayOf = (iso: string | null | undefined) => (iso ? new Date(iso).toLocaleDateString("en-CA") : undefined);

function useErrors() {
  const [errors, setErrors] = useState<Record<string, string | undefined>>({});
  const check = (c: Record<string, string | null | undefined>) => {
    const next: Record<string, string | undefined> = {};
    for (const [k, v] of Object.entries(c)) if (v) next[k] = v;
    setErrors(next);
    return !Object.keys(next).length;
  };
  const clear = (k: string) => setErrors((e) => (e[k] ? { ...e, [k]: undefined } : e));
  return { errors, check, clear };
}

function Modal({
  icon: Icon,
  tone,
  title,
  subtitle,
  onClose,
  children,
  footer,
  wide,
}: {
  icon: typeof Truck;
  tone: string;
  title: string;
  subtitle: string;
  onClose: () => void;
  children: React.ReactNode;
  footer: React.ReactNode;
  wide?: boolean;
}) {
  return (
    <div className="modal-backdrop">
      <div className={`modal-panel flex flex-col ${wide ? "sm:max-w-4xl" : "sm:max-w-2xl"}`}>
        <div className="flex items-start gap-3 border-b border-zinc-100 px-4 py-4 sm:px-5 dark:border-zinc-900">
          <span className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${tone}`}>
            <Icon size={19} />
          </span>
          <div className="min-w-0">
            <h2 className="text-lg font-semibold leading-tight">{title}</h2>
            <p className="truncate text-xs text-zinc-500">{subtitle}</p>
          </div>
          <button onClick={onClose} className="ml-auto shrink-0 rounded-lg p-1 text-zinc-500 hover:bg-zinc-100 dark:hover:bg-zinc-900" aria-label="Close">
            <X size={18} />
          </button>
        </div>
        <div className="scroll-thin min-h-0 flex-1 space-y-4 overflow-y-auto px-4 py-4 sm:px-5">{children}</div>
        <div className="flex flex-col-reverse gap-2 border-t border-zinc-100 px-4 py-3 sm:flex-row sm:items-center sm:justify-end sm:px-5 dark:border-zinc-900">
          {footer}
        </div>
      </div>
    </div>
  );
}

function Footer({ onClose, busy, disabled, label, busyLabel, onSave, summary }: {
  onClose: () => void;
  busy: boolean;
  disabled: boolean;
  label: string;
  busyLabel: string;
  onSave: () => void;
  summary?: string;
}) {
  return (
    <>
      {summary ? <span className="text-xs text-zinc-500 sm:mr-auto">{summary}</span> : null}
      <button onClick={onClose} className="rounded-lg px-3 py-1.5 text-sm hover:bg-zinc-100 dark:hover:bg-zinc-900">
        Cancel
      </button>
      <button
        onClick={onSave}
        disabled={busy || disabled}
        className="rounded-lg bg-brand-500 px-4 py-1.5 text-sm font-medium text-white hover:bg-brand-600 disabled:opacity-50"
      >
        {busy ? busyLabel : label}
      </button>
    </>
  );
}

/** Who an entry is for: one field person, or a warehouse. */
export type EntryTarget = { kind: "staff"; id: string; name: string } | { kind: "store"; warehouse?: string };
type AnyEntry = StockEntryType | StoreEntryType;

const ENTRY_META: Record<AnyEntry, { label: string; help: string; mode: QtyMode; icon: typeof Truck; tone: string }> = {
  receive: {
    label: "Receive from supplier",
    help: "Stock delivered by a supplier or the company, into the warehouse you choose.",
    mode: "in",
    icon: PackagePlus,
    tone: "bg-indigo-100 text-indigo-700 dark:bg-indigo-950 dark:text-indigo-300",
  },
  issue: {
    label: "Allocate",
    help: "Give stock to this person from the warehouse you choose. Only what the warehouse holds is offered.",
    mode: "out",
    icon: Split,
    tone: "bg-blue-100 text-blue-700 dark:bg-blue-950 dark:text-blue-300",
  },
  return: {
    label: "Return",
    help: "Stock they hand back into the warehouse you choose. Only what they hold is offered.",
    mode: "out",
    icon: Undo2,
    tone: "bg-amber-100 text-amber-700 dark:bg-amber-950 dark:text-amber-300",
  },
  opening: {
    label: "Opening count",
    help: "What they hold right now, from a physical count - entered once, before any allocation.",
    mode: "in",
    icon: RotateCcw,
    tone: "bg-sky-100 text-sky-700 dark:bg-sky-950 dark:text-sky-300",
  },
  adjust: {
    label: "Adjust",
    help: "Damaged, lost or a recount difference. Minus to take away (e.g. -2). A reason is required.",
    mode: "signed",
    icon: Pencil,
    tone: "bg-zinc-100 text-zinc-700 dark:bg-zinc-900 dark:text-zinc-300",
  },
};

/**
 * Record stock moving for one warehouse (receive, correct) or one person
 * (allocate, return, opening count, correct) - several products at once, each
 * limited to what is there.
 */
export function EntryDialog({
  target,
  initialType,
  onClose,
  onSaved,
}: {
  target: EntryTarget;
  initialType: AnyEntry;
  onClose: () => void;
  onSaved: (message: string) => void;
}) {
  const perm = usePerm("stock");
  const [store, setStore] = useState<StoreStock | null>(null);
  const [staff, setStaff] = useState<StaffStock | null>(null);
  const [products, setProducts] = useState<Product[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  const staffId = target.kind === "staff" ? target.id : null;
  useEffect(() => {
    Promise.all([api.storeStock(), api.listProducts(), staffId ? api.staffStock(staffId) : Promise.resolve(null)])
      .then(([s, p, st]) => {
        setStore(s);
        setProducts(p);
        setStaff(st);
      })
      .catch((e) => setLoadError(e instanceof Error ? e.message : "Could not load stock"));
  }, [staffId]);

  const started = !!staff?.since && (staff.history ?? []).some((m) => m.type === "issue" || m.type === "return");
  const types: AnyEntry[] = (target.kind === "store" ? (["receive", "adjust"] as AnyEntry[]) : (["issue", "return", "opening", "adjust"] as AnyEntry[]))
    .filter((t) => (t === "adjust" ? perm.edit : perm.add))
    .filter((t) => t !== "opening" || !started);
  const [type, setType] = useState<AnyEntry>(initialType);
  const active = types.includes(type) ? type : (types[0] ?? initialType);
  const meta = ENTRY_META[active];

  const whs = useMemo(() => (store?.warehouses ?? []).filter((w) => w.active), [store]);
  const toStaff = active === "issue" || active === "return";
  const [whPick, setWhPick] = useState(target.kind === "store" ? (target.warehouse ?? "") : "");
  const whNeeded = target.kind === "store" || toStaff;
  // Any open warehouse can be picked; staff entries start on a distribution one (with stock, when allocating).
  const whDefault =
    (active === "issue"
      ? whs.find((w) => w.kind === "distribution" && w.totals.units > 0) ?? whs.find((w) => w.totals.units > 0)
      : undefined) ??
    (toStaff ? whs.find((w) => w.kind === "distribution") : undefined) ??
    whs[0] ??
    null;
  const wh = whNeeded ? whs.find((w) => w._id === whPick) ?? whDefault : null;

  const options = useMemo<Opt[]>(() => {
    if (!products || !store) return [];
    if (active === "receive" || active === "opening") return catalogOptions(products);
    if (target.kind === "store") return wh ? lineOptions(store.lines.filter((l) => wh._id in l.at), (l) => l.at[wh._id] ?? 0, { keepEmpty: true }) : [];
    if (active === "issue") return wh ? lineOptions(store.lines, (l) => l.at[wh._id] ?? 0) : [];
    if (active === "return") return lineOptions(staff?.lines ?? [], (l) => l.inHand);
    return lineOptions(staff?.lines ?? [], (l) => Math.max(l.inHand, 0), { keepEmpty: true });
  }, [products, store, staff, active, wh, target.kind]);

  const [lines, setLines] = useState<Draft[]>(() => [newDraft()]);
  const [note, setNote] = useState("");
  const [date, setDate] = useState(localDay);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { errors, check, clear } = useErrors();

  // A new type offers different products, and so does a new warehouse when the
  // lines come from what it holds: start the lines again.
  const scope = `${active}|${active === "issue" || active === "adjust" ? (wh?._id ?? "") : ""}`;
  const [seenScope, setSeenScope] = useState(scope);
  if (seenScope !== scope) {
    setSeenScope(scope);
    setLines([newDraft()]);
  }

  const save = async () => {
    setError(null);
    const ok = check({
      ...lineErrors(lines, options, meta.mode),
      note: active === "adjust" ? textError(note, { label: "a reason for the adjustment", min: 3 }) : null,
      wh: whNeeded && !wh ? "Choose a warehouse." : null,
    });
    if (!ok) return;
    setBusy(true);
    try {
      const items = linesPayload(lines, options);
      const body = { note: note.trim() || undefined, at: atOf(date), items };
      const units = items.reduce((n, i) => n + Math.abs(i.qty), 0);
      if (target.kind === "store") {
        await api.addStoreStock({ ...body, warehouse: wh!._id, type: active as StoreEntryType });
        onSaved(`${meta.label}: ${qty(units)} pcs at ${wh!.name}. It shows in the stock history.`);
      } else {
        await api.addStock({ ...body, staff: target.id, type: active as StockEntryType, warehouse: wh?._id });
        onSaved(
          active === "issue"
            ? `Allocated ${qty(units)} pcs from ${wh!.name} to ${target.name}. They see it in the app straight away.`
            : active === "return"
              ? `${target.name} returned ${qty(units)} pcs to ${wh!.name}.`
              : `${meta.label} saved for ${target.name}.`
        );
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not save");
    } finally {
      setBusy(false);
    }
  };

  const empty =
    active === "issue"
      ? `${wh?.name ?? "This warehouse"} holds no stock to allocate. Add stock to it or transfer some in first.`
      : active === "return"
        ? `${target.kind === "staff" ? target.name : "They"} hold no stock to return.`
        : active === "adjust" && target.kind === "staff"
          ? `${target.name} has never had any stock, so there is nothing to correct.`
          : `Nothing has ever been in ${wh?.name ?? "this warehouse"}, so there is nothing to correct.`;

  return (
    <Modal
      icon={meta.icon}
      tone={meta.tone}
      title={target.kind === "store" ? `Warehouse · ${meta.label}` : `${meta.label} · ${target.name}`}
      subtitle={meta.help}
      onClose={onClose}
      footer={
        <Footer
          onClose={onClose}
          busy={busy}
          disabled={!options.length || !lines.some((l) => l.opt && l.qty)}
          label="Save"
          busyLabel="Saving…"
          onSave={save}
          summary="Entries cannot be edited or deleted - fix a mistake with an adjustment."
        />
      }
    >
      {loadError ? <p className="text-sm text-red-600">{loadError}</p> : null}
      {!store || !products ? (
        <LoadingBlock fill={false} />
      ) : (
        <>
          {types.length > 1 && (
            <div className="flex flex-wrap gap-1.5 rounded-xl bg-zinc-100 p-1 dark:bg-zinc-900">
              {types.map((t) => {
                const M = ENTRY_META[t];
                return (
                  <button
                    key={t}
                    type="button"
                    onClick={() => setType(t)}
                    className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-medium transition ${
                      active === t ? "bg-white text-brand-700 shadow-sm dark:bg-zinc-950 dark:text-brand-300" : "text-zinc-600 hover:text-zinc-900 dark:text-zinc-300"
                    }`}
                  >
                    <M.icon size={14} /> {M.label}
                  </button>
                );
              })}
            </div>
          )}
          {whNeeded && (
            <div>
              <WarehousePicker
                warehouses={whs}
                value={wh?._id ?? ""}
                onChange={(id) => {
                  setWhPick(id);
                  clear("wh");
                }}
                label={active === "issue" ? "Allocate from" : active === "return" ? "Return into" : active === "receive" ? "Add stock to" : "Warehouse"}
                disabledReason={(w) => (active === "issue" && w.totals.units <= 0 ? "Holds no stock - add or transfer some in first" : null)}
              />
              <FieldError message={errors.wh} />
            </div>
          )}
          <LinesEditor
            options={options}
            lines={lines}
            setLines={setLines}
            mode={meta.mode}
            errors={errors}
            clear={clear}
            emptyText={empty}
          />
          <DateNote
            date={date}
            setDate={setDate}
            note={note}
            setNote={setNote}
            noteRequired={active === "adjust"}
            placeholder={
              active === "adjust"
                ? "e.g. 2 bottles damaged in transit"
                : active === "receive"
                  ? "e.g. invoice 1452 from the company"
                  : "e.g. for this week's visits"
            }
            error={errors.note}
            clear={() => clear("note")}
            min={dayOf(wh?.since)}
          />
          {error && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-950/40 dark:text-red-400">{error}</p>}
        </>
      )}
    </Modal>
  );
}

/** Send stock from one warehouse to another - Gokak to Chamarajanagar. */
export function TransferDialog({ onClose, onSaved }: { onClose: () => void; onSaved: (message: string) => void }) {
  const [store, setStore] = useState<StoreStock | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  useEffect(() => {
    api
      .storeStock()
      .then(setStore)
      .catch((e) => setLoadError(e instanceof Error ? e.message : "Could not load stock"));
  }, []);
  const whs = useMemo(() => (store?.warehouses ?? []).filter((w) => w.active), [store]);
  const [fromPick, setFromPick] = useState("");
  const [toPick, setToPick] = useState("");
  const from = whs.find((w) => w._id === fromPick) ?? whs.find((w) => w.kind === "main" && w.totals.units > 0) ?? whs.find((w) => w.totals.units > 0) ?? null;
  const to = whs.find((w) => w._id === toPick && w._id !== from?._id) ?? whs.find((w) => w.kind === "distribution" && w._id !== from?._id) ?? whs.find((w) => w._id !== from?._id) ?? null;

  const options = useMemo(() => (from && store ? lineOptions(store.lines, (l: StoreLine) => l.at[from._id] ?? 0) : []), [store, from]);
  const [lines, setLines] = useState<Draft[]>(() => [newDraft()]);
  const [note, setNote] = useState("");
  const [date, setDate] = useState(localDay);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { errors, check, clear } = useErrors();
  const [seenFrom, setSeenFrom] = useState(from?._id);
  if (seenFrom !== from?._id) {
    setSeenFrom(from?._id);
    setLines([newDraft()]);
  }

  const save = async () => {
    setError(null);
    if (!check({ ...lineErrors(lines, options, "out"), wh: !from || !to ? "Choose both warehouses." : null })) return;
    setBusy(true);
    try {
      const r = await api.transferStock({ from: from!._id, to: to!._id, items: linesPayload(lines, options), note: note.trim() || undefined, at: atOf(date) });
      onSaved(`Sent ${qty(r.units)} pcs (${r.lines} product${r.lines === 1 ? "" : "s"}) from ${r.from} to ${r.to}.`);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not transfer");
    } finally {
      setBusy(false);
    }
  };
  const units = lines.reduce((n, l) => n + (Number(l.qty) || 0), 0);

  return (
    <Modal
      icon={Truck}
      tone="bg-violet-100 text-violet-700 dark:bg-violet-950 dark:text-violet-300"
      title="Transfer between warehouses"
      subtitle="Move stock from one warehouse to another - only what the sender holds."
      onClose={onClose}
      footer={
        <Footer
          onClose={onClose}
          busy={busy}
          disabled={!options.length || !to}
          label="Send stock"
          busyLabel="Sending…"
          onSave={save}
          summary={from && to ? `${from.name} → ${to.name} · ${qty(units)} pcs` : undefined}
        />
      }
    >
      {loadError ? <p className="text-sm text-red-600">{loadError}</p> : null}
      {!store ? (
        <LoadingBlock fill={false} />
      ) : whs.length < 2 ? (
        <p className="text-sm text-zinc-500">Open a second warehouse first - there is nowhere to send stock to.</p>
      ) : (
        <>
          <div className="grid items-center gap-3 lg:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)]">
            <WarehousePicker
              warehouses={whs}
              value={from?._id ?? ""}
              onChange={setFromPick}
              label="From"
              disabledReason={(w) => (w.totals.units > 0 ? null : "Holds no stock")}
            />
            <ArrowRight className="mx-auto hidden text-zinc-400 lg:block" size={22} />
            <WarehousePicker
              warehouses={whs}
              value={to?._id ?? ""}
              onChange={setToPick}
              label="To"
              disabledReason={(w) => (w._id === from?._id ? "Sending from here" : null)}
            />
          </div>
          <FieldError message={errors.wh} />
          <LinesEditor
            options={options}
            lines={lines}
            setLines={setLines}
            mode="out"
            errors={errors}
            clear={clear}
            emptyText={`${from?.name ?? "The warehouse"} holds no stock to send. Receive stock from a supplier first.`}
          />
          <DateNote
            date={date}
            setDate={setDate}
            note={note}
            setNote={setNote}
            noteRequired={false}
            placeholder="e.g. lorry KA-22 1234, challan 88"
            clear={() => clear("note")}
            min={dayOf(from?.since)}
          />
          {error && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-950/40 dark:text-red-400">{error}</p>}
        </>
      )}
    </Modal>
  );
}

/** Open, rename, close and reopen warehouses. */
export function WarehousesDialog({ onClose, onSaved }: { onClose: () => void; onSaved: (message: string) => void }) {
  const perm = usePerm("stock");
  const [list, setList] = useState<Warehouse[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [edit, setEdit] = useState<{ id: string | null; name: string; code: string; kind: WarehouseKind; district: string; address: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const { errors, check, clear } = useErrors();
  const load = () =>
    api
      .listWarehouses()
      .then(setList)
      .catch((e) => setError(e instanceof Error ? e.message : "Could not load warehouses"));
  useEffect(() => {
    load();
  }, []);

  const save = async () => {
    if (!edit) return;
    setError(null);
    const ok = check({
      name: edit.name.trim().length < 2 ? "Name the warehouse." : null,
      code: !edit.id && !/^[A-Z0-9]{2,6}$/.test(edit.code) ? "2 to 6 letters or digits." : null,
    });
    if (!ok) return;
    setBusy(true);
    try {
      const body = { name: edit.name.trim(), kind: edit.kind, district: edit.district.trim(), address: edit.address.trim() };
      if (edit.id) await api.updateWarehouse(edit.id, body);
      else await api.createWarehouse({ ...body, code: edit.code });
      onSaved(edit.id ? `${body.name} updated.` : `${body.name} opened.`);
      setEdit(null);
      load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not save");
    } finally {
      setBusy(false);
    }
  };
  const toggle = async (w: Warehouse) => {
    if (w.active && !confirm(`Close ${w.name}? It must be empty. It can be reopened later.`)) return;
    setError(null);
    try {
      await api.updateWarehouse(w._id, { active: !w.active });
      onSaved(`${w.name} ${w.active ? "closed" : "reopened"}.`);
      load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not change it");
    }
  };

  return (
    <Modal
      icon={WarehouseIcon}
      tone="bg-brand-100 text-brand-700 dark:bg-brand-950 dark:text-brand-300"
      title="Warehouses"
      subtitle="Every open warehouse can receive from suppliers and allocate to field staff."
      onClose={onClose}
      footer={
        edit ? (
          <Footer onClose={() => setEdit(null)} busy={busy} disabled={false} label={edit.id ? "Save changes" : "Open warehouse"} busyLabel="Saving…" onSave={save} />
        ) : (
          <button onClick={onClose} className="rounded-lg px-3 py-1.5 text-sm hover:bg-zinc-100 dark:hover:bg-zinc-900">
            Close
          </button>
        )
      }
    >
      {error && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-950/40 dark:text-red-400">{error}</p>}
      {!list ? (
        <LoadingBlock fill={false} />
      ) : edit ? (
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="text-sm">
            <span className="mb-1 block text-xs font-semibold uppercase tracking-wide text-zinc-500">Name *</span>
            <input value={edit.name} maxLength={60} onChange={(e) => (setEdit({ ...edit, name: e.target.value }), clear("name"))} className={`filter-control ${errors.name ? "border-red-500!" : ""}`} />
            <FieldError message={errors.name} />
          </label>
          <label className="text-sm">
            <span className="mb-1 block text-xs font-semibold uppercase tracking-wide text-zinc-500">Code * {edit.id ? "(fixed)" : ""}</span>
            <input
              value={edit.code}
              disabled={!!edit.id}
              maxLength={6}
              onChange={(e) => (setEdit({ ...edit, code: e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, "") }), clear("code"))}
              placeholder="e.g. MYS"
              className={`filter-control uppercase disabled:opacity-60 ${errors.code ? "border-red-500!" : ""}`}
            />
            <FieldError message={errors.code} />
          </label>
          <div className="text-sm sm:col-span-2">
            <span className="mb-1 block text-xs font-semibold uppercase tracking-wide text-zinc-500">Kind</span>
            <div className="grid gap-2 sm:grid-cols-2">
              {(["main", "distribution"] as WarehouseKind[]).map((k) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => setEdit({ ...edit, kind: k })}
                  className={`rounded-xl border p-2.5 text-left ${edit.kind === k ? "border-brand-500 bg-brand-50/70 dark:bg-brand-950/30" : "border-zinc-200 dark:border-zinc-800"}`}
                >
                  <div className="text-sm font-semibold">{KIND_LABEL[k]}</div>
                  <div className="text-[11px] text-zinc-500">{KIND_HINT[k]}</div>
                </button>
              ))}
            </div>
          </div>
          <label className="text-sm">
            <span className="mb-1 block text-xs font-semibold uppercase tracking-wide text-zinc-500">District</span>
            <input value={edit.district} maxLength={60} onChange={(e) => setEdit({ ...edit, district: e.target.value })} className="filter-control" />
          </label>
          <label className="text-sm">
            <span className="mb-1 block text-xs font-semibold uppercase tracking-wide text-zinc-500">Address</span>
            <input value={edit.address} maxLength={200} onChange={(e) => setEdit({ ...edit, address: e.target.value })} className="filter-control" />
          </label>
        </div>
      ) : (
        <div className="space-y-2">
          {list.map((w) => (
            <div key={w._id} className={`flex flex-wrap items-center gap-3 rounded-xl border border-zinc-200 p-3 dark:border-zinc-800 ${w.active ? "" : "opacity-60"}`}>
              <span
                className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${
                  w.kind === "main" ? "bg-indigo-100 text-indigo-700 dark:bg-indigo-950 dark:text-indigo-300" : "bg-teal-100 text-teal-700 dark:bg-teal-950 dark:text-teal-300"
                }`}
              >
                {w.kind === "main" ? <Building2 size={18} /> : <WarehouseIcon size={18} />}
              </span>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2 font-semibold">
                  {w.name}
                  <span className="rounded bg-zinc-100 px-1.5 py-px font-mono text-[10px] text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300">{w.code}</span>
                  <span className="rounded-full bg-zinc-100 px-2 py-px text-[10px] font-semibold text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300">{KIND_LABEL[w.kind]}</span>
                  {!w.active && <span className="rounded-full bg-red-50 px-2 py-px text-[10px] font-semibold text-red-700 dark:bg-red-950 dark:text-red-300">Closed</span>}
                </div>
                <div className="text-xs text-zinc-500">
                  {[w.district, `${qty(w.totals.units)} pcs in stock`, w.since ? `since ${new Date(w.since).toLocaleDateString()}` : "no entries yet"].filter(Boolean).join(" · ")}
                </div>
              </div>
              {perm.edit && (
                <div className="flex gap-1.5">
                  <button
                    onClick={() => setEdit({ id: w._id, name: w.name, code: w.code, kind: w.kind, district: w.district, address: w.address })}
                    className="rounded-lg border border-zinc-200 px-2.5 py-1 text-xs font-medium hover:bg-zinc-50 dark:border-zinc-800 dark:hover:bg-zinc-900"
                  >
                    Edit
                  </button>
                  <button
                    onClick={() => toggle(w)}
                    className="rounded-lg border border-zinc-200 px-2.5 py-1 text-xs font-medium hover:bg-zinc-50 dark:border-zinc-800 dark:hover:bg-zinc-900"
                  >
                    {w.active ? "Close" : "Reopen"}
                  </button>
                </div>
              )}
            </div>
          ))}
          {perm.add && (
            <button
              onClick={() => setEdit({ id: null, name: "", code: "", kind: "distribution", district: "", address: "" })}
              className="flex w-full items-center justify-center gap-1.5 rounded-xl border border-dashed border-zinc-300 py-2.5 text-sm font-medium text-zinc-600 hover:border-brand-400 hover:text-brand-700 dark:border-zinc-700 dark:text-zinc-300"
            >
              <Plus size={15} /> Open a new warehouse
            </button>
          )}
        </div>
      )}
    </Modal>
  );
}
