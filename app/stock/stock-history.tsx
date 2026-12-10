"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { ArrowDownToLine, ArrowRight, ArrowUpFromLine, ClipboardCheck, History, PackagePlus, PenLine, ShoppingCart, SlidersHorizontal, Truck, Undo2, Warehouse, type LucideIcon } from "lucide-react";

import { api, type Product, type StockHistory, type StockHistoryEntry, type StockHistoryKind, type Warehouse as WarehouseRow } from "../lib/api";
import { Select } from "../components/ui";
import { ScreenFilters } from "../components/date-range-filter";
import { LoadingBlock } from "../components/loading";
import { Pagination } from "../components/pagination";
import { ExcelExport, type ExportColumn } from "../components/excel-export";
import { useDateRange } from "../lib/date-range";
import { inr, qty } from "./stock-ui";

/**
 * What each kind of entry is called, how it looks, and the sentence it reads
 * as - so every line says plainly who got what from whom.
 */
export const KIND_META: Record<
  StockHistoryKind,
  { label: string; short: string; icon: LucideIcon; tone: string; sign: 1 | -1 }
> = {
  receive: {
    label: "Received from supplier",
    short: "Received",
    icon: ArrowDownToLine,
    tone: "bg-indigo-50 text-indigo-700 ring-indigo-200 dark:bg-indigo-950/40 dark:text-indigo-300 dark:ring-indigo-900",
    sign: 1,
  },
  transfer: {
    label: "Transferred between warehouses",
    short: "Transfer",
    icon: Truck,
    tone: "bg-violet-50 text-violet-700 ring-violet-200 dark:bg-violet-950/40 dark:text-violet-300 dark:ring-violet-900",
    sign: 1,
  },
  store_adjust: {
    label: "Warehouse correction",
    short: "Warehouse fix",
    icon: SlidersHorizontal,
    tone: "bg-zinc-100 text-zinc-700 ring-zinc-200 dark:bg-zinc-900 dark:text-zinc-300 dark:ring-zinc-800",
    sign: 1,
  },
  issue: {
    label: "Allocated to salesperson",
    short: "Allocated",
    icon: ArrowUpFromLine,
    tone: "bg-blue-50 text-blue-700 ring-blue-200 dark:bg-blue-950/40 dark:text-blue-300 dark:ring-blue-900",
    sign: 1,
  },
  opening: {
    label: "Opening count",
    short: "Opening",
    icon: ClipboardCheck,
    tone: "bg-sky-50 text-sky-700 ring-sky-200 dark:bg-sky-950/40 dark:text-sky-300 dark:ring-sky-900",
    sign: 1,
  },
  return: {
    label: "Returned to warehouse",
    short: "Returned",
    icon: Undo2,
    tone: "bg-amber-50 text-amber-700 ring-amber-200 dark:bg-amber-950/40 dark:text-amber-300 dark:ring-amber-900",
    sign: -1,
  },
  adjust: {
    label: "Salesperson stock correction",
    short: "Adjusted",
    icon: SlidersHorizontal,
    tone: "bg-zinc-100 text-zinc-700 ring-zinc-200 dark:bg-zinc-900 dark:text-zinc-300 dark:ring-zinc-800",
    sign: 1,
  },
  sale: {
    label: "Sold to a buyer",
    short: "Sold",
    icon: ShoppingCart,
    tone: "bg-green-50 text-green-700 ring-green-200 dark:bg-green-950/40 dark:text-green-300 dark:ring-green-900",
    sign: -1,
  },
};

/** A warehouse's name, or a plain "Warehouse" for an entry that names none. */
const whName = (w: StockHistoryEntry["warehouse"]) => w?.name ?? "Warehouse";

/**
 * Where the stock moved FROM and TO, so each entry reads as a clear hand-off.
 * `correction` means it is a count fix in one place, not a transfer.
 */
export function flowOf(e: StockHistoryEntry): { from: string; to: string; correction?: boolean } {
  const who = e.staff?.name ?? "a salesperson";
  switch (e.kind) {
    case "receive":
      return { from: "Supplier", to: whName(e.warehouse) };
    case "transfer":
      return { from: whName(e.warehouse), to: whName(e.toWarehouse) };
    case "store_adjust":
      return { from: whName(e.warehouse), to: whName(e.warehouse), correction: true };
    case "issue":
      return { from: whName(e.warehouse), to: who };
    case "opening":
      return { from: "Opening count", to: who };
    case "return":
      return { from: who, to: whName(e.warehouse) };
    case "adjust":
      return { from: who, to: who, correction: true };
    case "sale":
      return { from: who, to: e.buyer || "Walk-in buyer" };
  }
}

const KIND_ORDER: StockHistoryKind[] = ["receive", "transfer", "issue", "return", "sale", "opening", "adjust", "store_adjust"];

const item = (e: StockHistoryEntry) => `${e.name}${e.unit ? ` (${e.unit})` : ""}`;
const pcs = (n: number) => `${qty(Math.abs(n))} pc${Math.abs(n) === 1 ? "" : "s"}`;

/** The entry as one plain sentence: "Issued 10 pcs of Sticky traps to Haider". */
export function sentence(e: StockHistoryEntry) {
  const who = e.staff?.name ?? "a salesperson";
  switch (e.kind) {
    case "receive":
      return `Received ${pcs(e.qty)} of ${item(e)} into ${whName(e.warehouse)}`;
    case "transfer":
      return `Sent ${pcs(e.qty)} of ${item(e)} from ${whName(e.warehouse)} to ${whName(e.toWarehouse)}`;
    case "store_adjust":
      return `${whName(e.warehouse)} ${e.qty < 0 ? "reduced" : "increased"} by ${pcs(e.qty)} of ${item(e)}`;
    case "issue":
      return `Allocated ${pcs(e.qty)} of ${item(e)} from ${whName(e.warehouse)} to ${who}`;
    case "opening":
      return `Opening count of ${pcs(e.qty)} of ${item(e)} for ${who}`;
    case "return":
      return `${who} returned ${pcs(e.qty)} of ${item(e)} to ${whName(e.warehouse)}`;
    case "adjust":
      return `${who}'s stock ${e.qty < 0 ? "reduced" : "increased"} by ${pcs(e.qty)} of ${item(e)}`;
    case "sale":
      return `${who} sold ${pcs(e.qty)} of ${item(e)}${e.buyer ? ` to ${e.buyer}` : ""}`;
  }
}

/**
 * Who performed the entry, as a clear chip: allocations, returns and receipts
 * are recorded by a dashboard user; sales by the salesperson in the app.
 */
function ByChip({ e }: { e: StockHistoryEntry }) {
  const verb =
    e.kind === "issue"
      ? "Allocated by"
      : e.kind === "return"
        ? "Returned by"
        : e.kind === "sale"
          ? "Sold by"
          : e.kind === "transfer"
            ? "Sent by"
          : e.kind === "receive"
            ? "Received by"
            : e.kind === "opening"
              ? "Counted by"
              : "Changed by";
  const who = e.kind === "sale" ? (e.staff?.name ? `${e.staff.name} · in the app` : "the app") : e.by?.name || e.by?.mobile || "";
  if (!who) return null;
  return (
    <span
      className="inline-flex max-w-[16rem] items-center gap-1 truncate rounded-full bg-zinc-100 px-1.5 py-px text-[11px] font-medium text-zinc-700 dark:bg-zinc-800 dark:text-zinc-200"
      title={`${verb} ${who}`}
    >
      <PenLine size={10} className="shrink-0" />
      <span className="truncate">
        {verb} {who}
      </span>
    </span>
  );
}

/** The From → To flow as chips, so "who to who" is clear at a glance. */
function Flow({ e }: { e: StockHistoryEntry }) {
  const f = flowOf(e);
  const chip = (text: string, kind: "warehouse" | "person" | "buyer" | "muted") => {
    const tone =
      kind === "warehouse"
        ? "bg-indigo-50 text-indigo-700 ring-indigo-200 dark:bg-indigo-950/40 dark:text-indigo-300 dark:ring-indigo-900"
        : kind === "person"
          ? "bg-blue-50 text-blue-700 ring-blue-200 dark:bg-blue-950/40 dark:text-blue-300 dark:ring-blue-900"
          : kind === "buyer"
            ? "bg-green-50 text-green-700 ring-green-200 dark:bg-green-950/40 dark:text-green-300 dark:ring-green-900"
            : "bg-zinc-100 text-zinc-600 ring-zinc-200 dark:bg-zinc-900 dark:text-zinc-400 dark:ring-zinc-800";
    return (
      <span className={`inline-flex max-w-[12rem] items-center gap-1 truncate rounded-full px-2 py-0.5 text-[11px] font-medium ring-1 ${tone}`}>
        {kind === "warehouse" && <Warehouse size={11} className="shrink-0" />}
        <span className="truncate">{text}</span>
      </span>
    );
  };
  const places = new Set([e.warehouse?.name ?? "Warehouse", e.toWarehouse?.name].filter(Boolean));
  const kindOf = (name: string): "warehouse" | "person" | "buyer" | "muted" => {
    if (places.has(name) && e.kind !== "sale") return "warehouse";
    if (name === "Supplier" || name === "Opening count") return "muted";
    if (e.kind === "sale" && name === f.to) return "buyer";
    return "person";
  };
  if (f.correction) {
    return (
      <span className="inline-flex items-center gap-1.5">
        {chip(f.from, kindOf(f.from))}
        <span className="text-[11px] text-zinc-400">correction</span>
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5">
      {chip(f.from, kindOf(f.from))}
      <ArrowRight size={13} className="shrink-0 text-zinc-400" />
      {chip(f.to, kindOf(f.to))}
    </span>
  );
}

const dayKey = (iso: string) => {
  const d = new Date(iso);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};
const dayTitle = (key: string) => {
  const today = dayKey(new Date().toISOString());
  const y = new Date();
  y.setDate(y.getDate() - 1);
  if (key === today) return "Today";
  if (key === dayKey(y.toISOString())) return "Yesterday";
  return new Date(`${key}T12:00:00`).toLocaleDateString(undefined, {
    weekday: "short",
    day: "numeric",
    month: "short",
    year: "numeric",
  });
};
const clock = (iso: string) => new Date(iso).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });

const PAGE = 50;

/**
 * The full stock history: every delivery into the Warehouse, every allocation
 * to a salesperson (to whom, what, how many), returns, corrections and sales, by
 * day - filtered by kind, salesperson, product and dates, with totals for
 * whatever is filtered and an Excel download.
 */
export function StockHistoryView({
  staff,
  fixedStaff,
}: {
  staff: { _id: string; name: string }[];
  /** Show one salesperson's history only (their own page). */
  fixedStaff?: string;
}) {
  const [kind, setKind] = useState<StockHistoryKind | "">("");
  const [person, setPerson] = useState(fixedStaff ?? "");
  const [warehouse, setWarehouse] = useState("");
  const [warehouses, setWarehouses] = useState<WarehouseRow[]>([]);
  const [product, setProduct] = useState("");
  // The dates come from the bar under the top bar, shared with every screen.
  const { from, to } = useDateRange();
  const [page, setPage] = useState(1);
  const [data, setData] = useState<StockHistory | null>(null);
  const [products, setProducts] = useState<Product[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  // A new range from the bar is a filter change like any other: back to page
  // one, showing the loader. Adjusted while rendering rather than in an effect,
  // so the fetch never runs for the old page first.
  const rangeKey = `${from}|${to}`;
  const [seenRange, setSeenRange] = useState(rangeKey);
  if (seenRange !== rangeKey) {
    setSeenRange(rangeKey);
    setLoading(true);
    setPage(1);
  }

  useEffect(() => {
    api
      .listProducts()
      .then((p) => setProducts([...p].sort((a, b) => a.name.localeCompare(b.name))))
      .catch(() => setProducts([]));
    if (!fixedStaff) api.listWarehouses().then(setWarehouses).catch(() => setWarehouses([]));
  }, [fixedStaff]);

  const filters = useMemo(
    () => ({
      kind: kind ? [kind] : undefined,
      staff: person || undefined,
      warehouse: warehouse || undefined,
      product: product || undefined,
      from: from || undefined,
      to: to || undefined,
    }),
    [kind, person, warehouse, product, from, to]
  );

  useEffect(() => {
    let live = true;
    api
      .stockHistory({ ...filters, page, limit: PAGE })
      .then((d) => {
        if (!live) return;
        setData(d);
        setError(null);
      })
      .catch((e) => live && setError(e instanceof Error ? e.message : "Could not load the history"))
      .finally(() => live && setLoading(false));
    return () => {
      live = false;
    };
  }, [filters, page]);

  /** Any filter change goes back to page one, showing the loader. */
  const pick = useCallback(<T,>(set: (v: T) => void) => (v: T) => {
    setLoading(true);
    setPage(1);
    set(v);
  }, []);

  // The bar's Clear filter clears the dates itself, then calls `clear`.
  const filtered = !!(kind || (!fixedStaff && person) || warehouse || product);
  const clear = () => {
    setLoading(true);
    setPage(1);
    setKind("");
    setWarehouse("");
    if (!fixedStaff) setPerson("");
    setProduct("");
  };

  // Group the page's entries by day, newest first.
  const days = useMemo(() => {
    const m = new Map<string, StockHistoryEntry[]>();
    (data?.items ?? []).forEach((e) => {
      const k = dayKey(e.at);
      if (!m.has(k)) m.set(k, []);
      m.get(k)!.push(e);
    });
    return [...m.entries()];
  }, [data]);

  const t = data?.totals ?? {};
  const summary = KIND_ORDER.filter((k) => t[k]?.entries).map((k) => ({ k, ...t[k]! }));

  const columns: ExportColumn<StockHistoryEntry>[] = [
    { key: "at", label: "Date & time", value: (e) => new Date(e.at) },
    { key: "kind", label: "Type", value: (e) => KIND_META[e.kind].short },
    { key: "warehouse", label: "Warehouse", value: (e) => e.warehouse?.name ?? "" },
    { key: "toWarehouse", label: "To warehouse", value: (e) => e.toWarehouse?.name ?? "", checked: false },
    { key: "staff", label: "Salesperson", value: (e) => e.staff?.name ?? "" },
    { key: "from", label: "From", value: (e) => flowOf(e).from },
    { key: "to", label: "To", value: (e) => flowOf(e).to },
    { key: "staffMobile", label: "Salesperson mobile", value: (e) => e.staff?.mobile ?? "", checked: false },
    { key: "product", label: "Product", value: (e) => e.name },
    { key: "unit", label: "Size", value: (e) => e.unit },
    { key: "qty", label: "Quantity", value: (e) => e.qty },
    { key: "amount", label: "Sale amount (₹)", value: (e) => (e.kind === "sale" ? e.amount ?? 0 : null) },
    { key: "buyer", label: "Buyer", value: (e) => e.buyer },
    { key: "invoice", label: "Invoice", value: (e) => e.invoiceNo, checked: false },
    { key: "by", label: "Recorded by", value: (e) => e.by?.name || e.by?.mobile || (e.kind === "sale" ? "Salesperson (app)" : "") },
    { key: "note", label: "Note", value: (e) => e.note },
  ];

  /** Every entry the filters match, for the download - not just this page. */
  const allRows = async () => {
    const out: StockHistoryEntry[] = [];
    for (let p = 1; p <= 40; p++) {
      const d = await api.stockHistory({ ...filters, page: p, limit: 500 });
      out.push(...d.items);
      if (p >= d.pages) break;
    }
    return out;
  };

  return (
    <div className="space-y-4">
      {/* Filters, on the second line of the bar under the top bar beside the
          dates. The bar takes one screen's filters at a time, so the Stock
          page shows its own (Overview, Field persons) only on the other tabs. */}
      <ScreenFilters onClear={filtered ? clear : undefined}>
        <label className="filter-field">
          <span className="filter-label">Type</span>
          <Select value={kind} onChange={(e) => pick(setKind)(e.target.value as StockHistoryKind | "")} aria-label="Type">
            <option value="">All activity</option>
            {KIND_ORDER.map((k) => (
              <option key={k} value={k}>
                {KIND_META[k].label}
              </option>
            ))}
          </Select>
        </label>
        {!fixedStaff && warehouses.length > 0 && (
          <label className="filter-field">
            <span className="filter-label">Warehouse</span>
            <Select value={warehouse} onChange={(e) => pick(setWarehouse)(e.target.value)} aria-label="Warehouse">
              <option value="">All warehouses</option>
              {warehouses.map((w) => (
                <option key={w._id} value={w._id}>
                  {w.name}
                </option>
              ))}
            </Select>
          </label>
        )}
        {!fixedStaff && (
          <label className="filter-field">
            <span className="filter-label">Salesperson</span>
            <Select value={person} onChange={(e) => pick(setPerson)(e.target.value)} aria-label="Salesperson">
              <option value="">Everyone</option>
              {staff.map((s) => (
                <option key={s._id} value={s._id}>
                  {s.name}
                </option>
              ))}
            </Select>
          </label>
        )}
        <label className="filter-field">
          <span className="filter-label">Product</span>
          <Select value={product} onChange={(e) => pick(setProduct)(e.target.value)} aria-label="Product">
            <option value="">All products</option>
            {products.map((p) => (
              <option key={p._id} value={p._id}>
                {p.name}
              </option>
            ))}
          </Select>
        </label>
        <div className="filter-field w-fit">
          <span className="filter-label invisible" aria-hidden>
            Export
          </span>
          <ExcelExport id="stock-history" fileName="stock-history" columns={columns} rows={allRows} compact />
        </div>
      </ScreenFilters>

      {/* What the filtered history adds up to: one tile per kind, click to filter. */}
      {summary.length > 0 && (
        <>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-7">
            {summary.map(({ k, entries, qty: q, amount }) => {
              const M = KIND_META[k];
              const isAdjust = k === "adjust" || k === "store_adjust";
              return (
                <button
                  key={k}
                  onClick={() => pick(setKind)(kind === k ? "" : k)}
                  className={`flex min-w-0 flex-col items-start gap-1 rounded-xl px-3 py-2.5 text-left ring-1 transition hover:opacity-90 ${M.tone} ${
                    kind === k ? "ring-2" : ""
                  }`}
                  title={kind === k ? "Show all activity" : `Show only: ${M.label}`}
                >
                  <span className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide">
                    <M.icon size={13} /> {M.short}
                  </span>
                  <span className="text-lg font-semibold tabular-nums leading-tight">
                    {isAdjust && q > 0 ? "+" : isAdjust && q < 0 ? "−" : ""}
                    {qty(Math.abs(q))} <span className="text-xs font-normal">pcs</span>
                  </span>
                  <span className="text-[11px] opacity-75">
                    {qty(entries)} entr{entries === 1 ? "y" : "ies"}
                    {k === "sale" && amount ? ` · ${inr(amount)}` : ""}
                  </span>
                </button>
              );
            })}
          </div>
          {/* The flow in one line: what came in, went out to staff, came back, got sold. */}
          <div className="card flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-2.5 text-xs text-zinc-600 dark:text-zinc-400">
            <span className="font-semibold text-zinc-800 dark:text-zinc-200">
              {data?.total ? `${qty(data.total)} entries` : ""}
              {filtered ? " (filtered)" : ""}
            </span>
            {t.receive ? <span>From suppliers: <b className="tabular-nums">{pcs(t.receive.qty)}</b></span> : null}
            {t.transfer ? <span>Transferred: <b className="tabular-nums">{pcs(t.transfer.qty)}</b></span> : null}
            {t.issue ? <span>Allocated to staff: <b className="tabular-nums">{pcs(t.issue.qty)}</b></span> : null}
            {t.return ? <span>Back: <b className="tabular-nums">{pcs(t.return.qty)}</b></span> : null}
            {t.sale ? (
              <span>
                Sold: <b className="tabular-nums">{pcs(t.sale.qty)}</b> for <b className="tabular-nums">{inr(t.sale.amount)}</b>
                {t.sale.qty ? ` (avg ${inr(t.sale.amount / Math.abs(t.sale.qty))}/pc)` : ""}
              </span>
            ) : null}
          </div>
        </>
      )}

      {error && <p className="text-sm text-red-600">{error}</p>}
      {loading && !data ? (
        <LoadingBlock />
      ) : !data || data.items.length === 0 ? (
        <div className="card flex flex-col items-center gap-2 px-4 py-10 text-center text-sm text-zinc-500">
          <History size={26} className="text-zinc-400" />
          {filtered ? "Nothing matches these filters." : "No stock activity yet. Receive stock to start the history."}
        </div>
      ) : (
        <div className={`space-y-4 transition-opacity ${loading ? "opacity-60" : ""}`}>
          {days.map(([day, entries]) => {
            // The day at a glance (this page's entries for the day).
            const sum = (ks: StockHistoryKind[]) => entries.filter((e) => ks.includes(e.kind)).reduce((n, e) => n + Math.abs(e.qty), 0);
            const received = sum(["receive"]);
            const moved = sum(["transfer"]);
            const issued = sum(["issue"]);
            const returned = sum(["return"]);
            const sold = sum(["sale"]);
            const sales = entries.filter((e) => e.kind === "sale").reduce((n, e) => n + (e.amount ?? 0), 0);
            const people = new Set(entries.filter((e) => e.staff).map((e) => e.staff!._id)).size;
            return (
            <div key={day} className="card overflow-hidden">
              <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 border-b border-zinc-100 bg-zinc-50/70 px-4 py-2 text-sm dark:border-zinc-800 dark:bg-zinc-900/50">
                <span className="font-semibold">{dayTitle(day)}</span>
                <span className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-zinc-500">
                  {received ? <span className="text-indigo-700 dark:text-indigo-300">↓ {pcs(received)} received</span> : null}
                  {moved ? <span className="text-violet-700 dark:text-violet-300">⇄ {pcs(moved)} transferred</span> : null}
                  {issued ? <span className="text-blue-700 dark:text-blue-300">↑ {pcs(issued)} allocated</span> : null}
                  {returned ? <span className="text-amber-700 dark:text-amber-300">↩ {pcs(returned)} returned</span> : null}
                  {sold ? (
                    <span className="text-green-700 dark:text-green-400">
                      {pcs(sold)} sold · {inr(sales)}
                    </span>
                  ) : null}
                  {people ? <span>{people} {people === 1 ? "person" : "people"}</span> : null}
                  <span>
                    {entries.length} entr{entries.length === 1 ? "y" : "ies"}
                  </span>
                </span>
              </div>
              <ul className="divide-y divide-zinc-100 dark:divide-zinc-800">
                {entries.map((e) => {
                  const M = KIND_META[e.kind];
                  const signed = e.kind === "adjust" || e.kind === "store_adjust" ? e.qty : M.sign * Math.abs(e.qty);
                  const moving = e.kind === "transfer";
                  return (
                    <li key={e.id} className="flex items-start gap-3 px-4 py-3">
                      <span className={`mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ring-1 ${M.tone}`}>
                        <M.icon size={15} />
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                          <span className={`rounded-full px-1.5 py-px text-[10px] font-semibold uppercase tracking-wide ring-1 ${M.tone}`}>
                            {M.short}
                          </span>
                          <Flow e={e} />
                          <span className="text-sm font-medium">· {pcs(e.qty)} of {item(e)}</span>
                        </div>
                        <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-zinc-500">
                          <span>{clock(e.at)}</span>
                          <ByChip e={e} />
                          {e.kind === "sale" && e.amount ? (
                            <span className="font-medium text-zinc-700 dark:text-zinc-300">
                              · {inr(e.amount)}
                              {e.qty ? ` (${inr(e.amount / Math.abs(e.qty))}/pc)` : ""}
                            </span>
                          ) : null}
                          {e.invoiceNo ? <span>· Bill {e.invoiceNo}</span> : null}
                        </div>
                        {e.note ? <div className="mt-1 text-xs italic text-zinc-500">“{e.note}”</div> : null}
                      </div>
                      <span
                        className={`shrink-0 rounded-lg px-2 py-1 text-sm font-semibold tabular-nums ${
                          moving
                            ? "bg-violet-50 text-violet-700 dark:bg-violet-950/40 dark:text-violet-300"
                            : signed < 0
                              ? "bg-red-50 text-red-700 dark:bg-red-950/40 dark:text-red-400"
                              : "bg-green-50 text-green-700 dark:bg-green-950/40 dark:text-green-400"
                        }`}
                        title={moving ? "Moved between warehouses" : e.staff ? `Change to ${e.staff.name}'s stock` : `Change to ${e.warehouse?.name ?? "the warehouse"}`}
                      >
                        {moving ? "⇄ " : signed > 0 ? "+" : "−"}
                        {qty(Math.abs(signed))}
                      </span>
                    </li>
                  );
                })}
              </ul>
            </div>
            );
          })}
        </div>
      )}

      {data && (
        <Pagination
          page={page}
          total={data.total}
          pageSize={PAGE}
          onPage={(p) => {
            setLoading(true);
            setPage(p);
          }}
          noun="entries"
          alwaysShow={data.total > 0}
        />
      )}
      <p className="text-xs text-zinc-400">
        + adds to the holder&apos;s stock, − takes from it, ⇄ moves it between warehouses. Suppliers deliver to the main
        warehouse, transfers carry it on, and allocations go out from a distribution warehouse; returns go back to it.
        Sales are recorded by the salesperson in the app.
      </p>
    </div>
  );
}

/** A compact list of the latest entries, for the Overview tab. */
export function RecentActivity({ onViewAll }: { onViewAll: () => void }) {
  const [items, setItems] = useState<StockHistoryEntry[] | null>(null);
  useEffect(() => {
    api
      .stockHistory({ limit: 30 })
      .then((d) => setItems(d.items))
      .catch(() => setItems([]));
  }, []);

  return (
    <div className="card flex min-h-0 flex-col overflow-hidden">
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-zinc-100 px-4 py-2.5 dark:border-zinc-800">
        <h3 className="flex items-center gap-2 text-sm font-semibold">
          <History size={16} className="text-brand-600" /> Recent stock movements
        </h3>
        <button onClick={onViewAll} className="text-xs font-medium text-brand-700 hover:underline dark:text-brand-400">
          Full history →
        </button>
      </div>
      {!items ? (
        <LoadingBlock />
      ) : items.length === 0 ? (
        <p className="flex flex-1 items-center justify-center px-4 py-8 text-center text-sm text-zinc-500">
          <PackagePlus size={16} className="mr-2 text-zinc-400" /> Nothing moved yet.
        </p>
      ) : (
        <ul className="scroll-thin min-h-0 flex-1 divide-y divide-zinc-100 overflow-auto dark:divide-zinc-800">
          {items.map((e) => {
            const M = KIND_META[e.kind];
            return (
              <li key={e.id} className="flex items-start gap-3 px-4 py-2.5">
                <span className={`mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg ring-1 ${M.tone}`}>
                  <M.icon size={14} />
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-x-1.5 gap-y-1">
                    <span className={`rounded-full px-1.5 py-px text-[10px] font-semibold uppercase tracking-wide ring-1 ${M.tone}`}>
                      {M.short}
                    </span>
                    <Flow e={e} />
                    <span className="text-xs text-zinc-600 dark:text-zinc-300">{pcs(e.qty)}</span>
                  </div>
                  <div className="mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs text-zinc-500">
                    <span className="truncate">{item(e)}</span>
                    <span>
                      {new Date(e.at).toLocaleDateString(undefined, { day: "numeric", month: "short" })} · {clock(e.at)}
                    </span>
                    <ByChip e={e} />
                    {e.kind === "sale" && e.amount ? <span className="font-medium text-zinc-700 dark:text-zinc-300">· {inr(e.amount)}</span> : null}
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
