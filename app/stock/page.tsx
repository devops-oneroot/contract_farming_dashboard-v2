"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, useCallback, useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  ArrowRight,
  Boxes,
  Building2,
  ChevronRight,
  Factory,
  History,
  IndianRupee,
  LayoutGrid,
  PackageCheck,
  PackageOpen,
  PackagePlus,
  Search,
  ShoppingCart,
  SlidersHorizontal,
  Split,
  Trophy,
  Truck,
  Undo2,
  Users,
  Warehouse as WarehouseIcon,
} from "lucide-react";

import {
  api,
  type ProductStockRow,
  type StockHistory,
  type StockSummaryRow,
  type StoreLine,
  type StoreStock,
  type Warehouse,
} from "../lib/api";
import { Select } from "../components/ui";
import { LoadingBlock } from "../components/loading";
import { Pagination, usePaged } from "../components/pagination";
import { ActionBtn, fmtDate, inr, qty, Stat } from "./stock-ui";
import { EntryDialog, KIND_HINT, KIND_LABEL, TransferDialog, WarehousesDialog, type EntryTarget } from "./stock-forms";
import { DistributeDialog } from "./distribute-dialog";
import { usePerm } from "../lib/use-perm";
import { RecentActivity, StockHistoryView } from "./stock-history";
import { ScreenFilters } from "../components/date-range-filter";
import { useRowLink } from "../components/row-link";

type Tab = "overview" | "people" | "history";

const TABS: { value: Tab; label: string; icon: typeof LayoutGrid }[] = [
  { value: "overview", label: "Overview", icon: LayoutGrid },
  { value: "people", label: "Field persons", icon: Users },
  { value: "history", label: "Stock history", icon: History },
];

const initials = (name = "") =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase())
    .join("") || "?";

const pcs = (n: number) => `${qty(n)} pc${Math.round(Math.abs(n)) === 1 ? "" : "s"}`;
const signed = (n: number) => (n > 0 ? `+${qty(n)}` : n < 0 ? `−${qty(-n)}` : "0");
const pctOf = (part: number, whole: number) => (whole > 0 ? part / whole : 0);

const STATUS_CHIP = {
  out: { label: "Out of stock", cls: "bg-red-50 text-red-700 dark:bg-red-950 dark:text-red-300" },
  low: { label: "Running low", cls: "bg-amber-50 text-amber-700 dark:bg-amber-950 dark:text-amber-300" },
  ok: { label: "In stock", cls: "bg-green-50 text-green-700 dark:bg-green-950 dark:text-green-300" },
};

type PeopleFilter = "all" | "holding" | "short" | "idle" | "notStarted";
type PeopleSort = "name" | "inHand" | "value" | "sold" | "amount" | "through";
type DialogState =
  | { kind: "entry"; target: EntryTarget; type: "receive" | "adjust" | "issue" | "return" | "opening" }
  | { kind: "transfer" }
  | { kind: "distribute" }
  | { kind: "warehouses" }
  | null;

/** One stage of the supplier → warehouse → staff → farmer pipeline. */
function Stage({
  icon: Icon,
  tone,
  title,
  sub,
  value,
  foot,
}: {
  icon: typeof Truck;
  tone: string;
  title: string;
  sub: string;
  value: string;
  foot?: string;
}) {
  return (
    <div className="flex min-w-[10.5rem] flex-1 items-center gap-2.5 rounded-xl border border-zinc-200 bg-white px-3 py-2.5 dark:border-zinc-800 dark:bg-zinc-950">
      <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg ${tone}`}>
        <Icon size={17} />
      </span>
      <div className="min-w-0">
        <div className="truncate text-[11px] font-semibold uppercase tracking-wide text-zinc-500">{title}</div>
        <div className="truncate text-base font-bold tabular-nums leading-tight">{value}</div>
        <div className="truncate text-[11px] text-zinc-500" title={foot ? `${sub} · ${foot}` : sub}>
          {sub}
          {foot ? ` · ${foot}` : ""}
        </div>
      </div>
    </div>
  );
}

function Arrow({ label }: { label: string }) {
  return (
    <div className="flex shrink-0 flex-col items-center justify-center px-1 text-zinc-400">
      <span className="whitespace-nowrap text-[10px] font-semibold tabular-nums text-zinc-500">{label}</span>
      <ArrowRight size={16} />
    </div>
  );
}

/**
 * One warehouse: what it holds and everything that moved it - from suppliers,
 * in and out between warehouses, out to field staff and back - so the closing
 * figure reads straight off the card.
 */
function WarehouseCard({
  w,
  share,
  onAction,
  perm,
}: {
  w: Warehouse;
  share: number;
  onAction: (a: "receive" | "transfer" | "allocate" | "adjust") => void;
  perm: { add: boolean; edit: boolean };
}) {
  const t = w.totals;
  const main = w.kind === "main";
  const rows: { label: string; value: number; sign: 1 | -1 | 0; icon: typeof Truck; show: boolean }[] = [
    { label: "From suppliers", value: t.received, sign: 1, icon: PackagePlus, show: main || t.received > 0 },
    { label: "Transferred in", value: t.transferIn, sign: 1, icon: Truck, show: !main || t.transferIn > 0 },
    { label: "Transferred out", value: t.transferOut, sign: -1, icon: Truck, show: main || t.transferOut > 0 },
    { label: "Allocated to staff", value: t.issued, sign: -1, icon: Split, show: !main || t.issued > 0 },
    { label: "Returned by staff", value: t.returned, sign: 1, icon: Undo2, show: !main || t.returned > 0 },
    { label: "Corrections", value: t.adjusted, sign: 0, icon: SlidersHorizontal, show: t.adjusted !== 0 },
  ];
  const inflow = t.received + t.transferIn + t.returned + Math.max(t.adjusted, 0);
  return (
    <div className={`card flex flex-col overflow-hidden border-t-4 ${main ? "border-t-indigo-500" : "border-t-teal-500"} ${w.active ? "" : "opacity-60"}`}>
      <div className="flex items-start gap-3 px-4 pt-4">
        <span
          className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-xl ${
            main ? "bg-indigo-100 text-indigo-700 dark:bg-indigo-950 dark:text-indigo-300" : "bg-teal-100 text-teal-700 dark:bg-teal-950 dark:text-teal-300"
          }`}
        >
          {main ? <Building2 size={20} /> : <WarehouseIcon size={20} />}
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <h3 className="truncate text-base font-semibold">{w.name}</h3>
            <span className="rounded bg-zinc-100 px-1.5 py-px font-mono text-[10px] text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300">{w.code}</span>
            <span
              className={`rounded-full px-2 py-px text-[10px] font-semibold ${
                main ? "bg-indigo-50 text-indigo-700 dark:bg-indigo-950 dark:text-indigo-300" : "bg-teal-50 text-teal-700 dark:bg-teal-950 dark:text-teal-300"
              }`}
            >
              {KIND_LABEL[w.kind]}
            </span>
            {!w.active && <span className="rounded-full bg-red-50 px-2 py-px text-[10px] font-semibold text-red-700">Closed</span>}
          </div>
          <p className="truncate text-xs text-zinc-500">
            {KIND_HINT[w.kind]}
            {w.district ? ` · ${w.district}` : ""}
          </p>
        </div>
      </div>

      <div className="grid grid-cols-3 gap-2 px-4 pt-3">
        <div className="col-span-1">
          <div className="text-[11px] uppercase tracking-wide text-zinc-500">In stock</div>
          <div className="text-2xl font-bold tabular-nums leading-tight">{qty(t.units)}</div>
          <div className="text-[11px] text-zinc-500">pcs · {Math.round(share * 100)}% of all</div>
        </div>
        <div>
          <div className="text-[11px] uppercase tracking-wide text-zinc-500">Value</div>
          <div className="text-lg font-semibold tabular-nums leading-tight">{inr(t.value)}</div>
          <div className="text-[11px] text-zinc-500">at catalog price</div>
        </div>
        <div>
          <div className="text-[11px] uppercase tracking-wide text-zinc-500">Products</div>
          <div className="text-lg font-semibold tabular-nums leading-tight">{qty(t.products)}</div>
          <div className="flex flex-wrap gap-1 text-[10px]">
            {t.low ? <span className="rounded bg-amber-50 px-1 font-medium text-amber-700 dark:bg-amber-950 dark:text-amber-300">{t.low} low</span> : null}
            {t.out ? <span className="rounded bg-red-50 px-1 font-medium text-red-700 dark:bg-red-950 dark:text-red-300">{t.out} out</span> : null}
            {!t.low && !t.out ? <span className="text-zinc-500">all healthy</span> : null}
          </div>
        </div>
      </div>

      <dl className="mx-4 mt-3 space-y-1.5 border-t border-dashed border-zinc-200 pt-3 text-xs dark:border-zinc-800">
        {rows
          .filter((r) => r.show)
          .map((r) => {
            const v = r.sign === 0 ? r.value : r.value * r.sign;
            return (
              <div key={r.label} className="flex items-center gap-2">
                <r.icon size={12} className="shrink-0 text-zinc-400" />
                <dt className="min-w-0 flex-1 text-zinc-600 dark:text-zinc-400">{r.label}</dt>
                <span className="h-1 w-16 overflow-hidden rounded-full bg-zinc-100 dark:bg-zinc-800">
                  <span
                    className={`block h-full rounded-full ${v < 0 ? "bg-red-400" : "bg-green-500"}`}
                    style={{ width: `${Math.min(1, pctOf(Math.abs(r.value), inflow)) * 100}%` }}
                  />
                </span>
                <dd className={`w-16 text-right font-semibold tabular-nums ${v < 0 ? "text-red-600" : v > 0 ? "text-green-700 dark:text-green-400" : "text-zinc-500"}`}>
                  {signed(v)}
                </dd>
              </div>
            );
          })}
        <div className="flex items-center gap-2 border-t border-zinc-100 pt-1.5 font-semibold dark:border-zinc-800">
          <WarehouseIcon size={12} className="shrink-0 text-zinc-400" />
          <dt className="flex-1">In stock now</dt>
          <dd className="tabular-nums">{pcs(t.units)}</dd>
        </div>
      </dl>

      <div className="mt-auto flex flex-wrap gap-1.5 border-t border-zinc-100 px-4 py-3 dark:border-zinc-800">
        {w.active && perm.add && main && (
          <button onClick={() => onAction("receive")} className="inline-flex items-center gap-1 rounded-lg bg-indigo-600 px-2.5 py-1 text-xs font-semibold text-white hover:bg-indigo-700">
            <PackagePlus size={13} /> Add stock
          </button>
        )}
        {w.active && perm.add && t.units > 0 && (
          <button onClick={() => onAction("transfer")} className="inline-flex items-center gap-1 rounded-lg bg-violet-600 px-2.5 py-1 text-xs font-semibold text-white hover:bg-violet-700">
            <Truck size={13} /> Transfer
          </button>
        )}
        {w.active && perm.add && !main && (
          <button
            onClick={() => onAction("allocate")}
            disabled={t.units <= 0}
            className="inline-flex items-center gap-1 rounded-lg bg-brand-500 px-2.5 py-1 text-xs font-semibold text-white hover:bg-brand-600 disabled:opacity-50"
          >
            <Split size={13} /> Allocate to staff
          </button>
        )}
        {w.active && perm.edit && w.since && (
          <button onClick={() => onAction("adjust")} className="inline-flex items-center gap-1 rounded-lg border border-zinc-200 px-2.5 py-1 text-xs font-medium hover:bg-zinc-50 dark:border-zinc-800 dark:hover:bg-zinc-900">
            <SlidersHorizontal size={13} /> Adjust
          </button>
        )}
        <span className="ml-auto self-center text-[11px] text-zinc-400">{w.since ? `since ${fmtDate(w.since)}` : "no entries yet"}</span>
      </div>
    </div>
  );
}

/**
 * The Stock, run by the Stock in-charge.
 *
 * Overview: the pipeline from suppliers through the warehouses to field staff
 * and buyers, a card per warehouse, what each holds product by product, and
 * the latest movements. Field persons: each salesperson's allocated, sold, in
 * hand and sales. Stock history: every receipt, transfer, allocation, return,
 * correction and sale, filterable.
 *
 * Nothing stores a stock figure: every number is worked out from the entries
 * and from Field Sales, so each can be traced in the history.
 */
function StockPortal() {
  const rowLink = useRowLink();
  const params = useSearchParams();
  const perm = usePerm("stock");
  const [tab, setTab] = useState<Tab>(() => (["overview", "people", "history"].includes(params.get("tab") ?? "") ? (params.get("tab") as Tab) : "overview"));
  const [store, setStore] = useState<StoreStock | null>(null);
  const [rows, setRows] = useState<StockSummaryRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [peopleFilter, setPeopleFilter] = useState<PeopleFilter>("all");
  const [peopleSort, setPeopleSort] = useState<PeopleSort>("amount");
  const [productSearch, setProductSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<"all" | "ok" | "low" | "out">("all");
  /** The product table's warehouse: "" = all of them side by side. */
  const [whView, setWhView] = useState("");
  const [whStock, setWhStock] = useState<StoreStock | null>(null);
  /** Per-kind totals over the whole history: deliveries, transfers, issues, returns, sales. */
  const [kinds, setKinds] = useState<StockHistory["totals"]>({});
  /** Per product: given to which field person, sold, in hand. */
  const [byProduct, setByProduct] = useState<ProductStockRow[]>([]);
  /** The line whose field allocation is shown beside it; "all" = every product. */
  const [picked, setPicked] = useState<string>("all");
  const [dialog, setDialog] = useState<DialogState>(null);
  const [notice, setNotice] = useState<string | null>(null);
  /** Bumped after every save, so the history, recent list and tables reload. */
  const [version, setVersion] = useState(0);

  const load = useCallback(() => {
    Promise.all([api.storeStock(), api.stockSummary()])
      .then(([s, r]) => {
        setStore(s);
        setRows(r);
        setError(null);
      })
      .catch((e) => setError(e instanceof Error ? e.message : "Could not load stock"));
    // Only the totals are wanted; they cover every entry, not just this page.
    api
      .stockHistory({ page: 1, limit: 1 })
      .then((h) => setKinds(h.totals ?? {}))
      .catch(() => setKinds({}));
    api
      .stockByProduct()
      .then(setByProduct)
      .catch(() => setByProduct([]));
  }, []);
  useEffect(load, [load]);

  // One warehouse's own flows, when the table is narrowed to it.
  useEffect(() => {
    if (!whView) return undefined;
    let live = true;
    api
      .storeStock(whView)
      .then((s) => live && setWhStock(s))
      .catch(() => live && setWhStock(null));
    return () => {
      live = false;
    };
  }, [whView, version]);

  const goTab = (t: Tab) => {
    setTab(t);
    // Kept in the address, so a refresh or a shared link opens the same tab.
    window.history.replaceState(null, "", t === "overview" ? "/stock" : `/stock?tab=${t}`);
  };

  const saved = (message: string) => {
    setDialog(null);
    setNotice(message);
    setVersion((v) => v + 1);
    load();
  };

  const PEOPLE_FILTERS: { value: PeopleFilter; label: string; test: (r: StockSummaryRow) => boolean }[] = [
    { value: "all", label: "All", test: () => true },
    { value: "holding", label: "Holding stock", test: (r) => r.units > 0 },
    { value: "short", label: "Shortages", test: (r) => r.short > 0 },
    { value: "idle", label: "Stock but no sales", test: (r) => r.units > 0 && r.sold === 0 },
    { value: "notStarted", label: "Not started", test: (r) => !r.since },
  ];

  const shown = useMemo(() => {
    const t = search.trim().toLowerCase();
    const f = PEOPLE_FILTERS.find((x) => x.value === peopleFilter)!.test;
    const through = (r: StockSummaryRow) => pctOf(r.sold, r.allocated);
    const by: Record<PeopleSort, (a: StockSummaryRow, b: StockSummaryRow) => number> = {
      name: (a, b) => a.name.localeCompare(b.name),
      inHand: (a, b) => b.units - a.units,
      value: (a, b) => b.value - a.value,
      sold: (a, b) => b.sold - a.sold,
      amount: (a, b) => b.soldAmount - a.soldAmount,
      through: (a, b) => through(b) - through(a),
    };
    return (rows ?? [])
      .filter((r) => f(r))
      .filter((r) => !t || r.name.toLowerCase().includes(t) || r.mobile.includes(t) || r.region.toLowerCase().includes(t))
      .sort(by[peopleSort]);
    // PEOPLE_FILTERS is a constant list rebuilt each render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, search, peopleFilter, peopleSort]);
  const { pageItems, pager } = usePaged(shown, 25, `${search}|${peopleFilter}|${peopleSort}`);

  const field = useMemo(() => {
    const rs = rows ?? [];
    const top = [...rs].filter((r) => r.soldAmount > 0).sort((a, b) => b.soldAmount - a.soldAmount);
    return {
      units: rs.reduce((n, r) => n + Math.max(r.units, 0), 0),
      value: rs.reduce((n, r) => n + Math.max(r.value, 0), 0),
      allocated: rs.reduce((n, r) => n + r.allocated, 0),
      sold: rs.reduce((n, r) => n + r.sold, 0),
      soldAmount: rs.reduce((n, r) => n + r.soldAmount, 0),
      holding: rs.filter((r) => r.units > 0).length,
      started: rs.filter((r) => r.since).length,
      notStarted: rs.filter((r) => !r.since).length,
      sellers: rs.filter((r) => r.sold > 0).length,
      idle: rs.filter((r) => r.units > 0 && r.sold === 0).length,
      short: rs.filter((r) => r.short > 0).length,
      top,
    };
  }, [rows]);

  /** Totals for the people currently listed (after search and filter). */
  const shownTotals = useMemo(
    () => ({
      allocated: shown.reduce((n, r) => n + (r.since ? r.allocated : 0), 0),
      sold: shown.reduce((n, r) => n + (r.since ? r.sold : 0), 0),
      units: shown.reduce((n, r) => n + (r.since ? r.units : 0), 0),
      value: shown.reduce((n, r) => n + (r.since ? r.value : 0), 0),
      amount: shown.reduce((n, r) => n + (r.since ? r.soldAmount : 0), 0),
    }),
    [shown]
  );

  const warehouses = store?.warehouses ?? [];
  const mains = warehouses.filter((w) => w.kind === "main");
  const dists = warehouses.filter((w) => w.kind === "distribution");
  const viewWh = warehouses.find((w) => w._id === whView) ?? null;
  const table: StoreStock | null = whView ? (whStock?.warehouse === whView ? whStock : null) : store;
  const tableLines = (table?.lines ?? []).filter((l) => l.inStore !== 0 || l.received || l.transferIn || l.issued);
  const statusCount = {
    ok: tableLines.filter((l) => l.status === "ok").length,
    low: tableLines.filter((l) => l.status === "low").length,
    out: tableLines.filter((l) => l.status === "out").length,
  };
  const shownLines = tableLines
    .filter((l) => statusFilter === "all" || l.status === statusFilter)
    .filter((l) => {
      const t = productSearch.trim().toLowerCase();
      return !t || l.name.toLowerCase().includes(t) || (l.unit ?? "").toLowerCase().includes(t);
    });
  const sumLines = (f: (l: StoreLine) => number) => shownLines.reduce((n, l) => n + f(l), 0);

  const lineKey = (l: { product: string; variant: string | null }) => `${l.product}:${l.variant ?? ""}`;
  const fieldOf = new Map(byProduct.map((p) => [lineKey(p), p]));
  const allLines = (store?.lines ?? []).filter((l) => l.inStore !== 0 || l.received || l.issued);
  const isAll = picked === "all";
  // "All products": every line added up, and each field person's lines summed.
  const allField = useMemo<ProductStockRow>(() => {
    const people = new Map<string, ProductStockRow["holders"][number]>();
    for (const p of byProduct) {
      for (const h of p.holders) {
        const t = people.get(h._id) ?? { ...h, allocated: 0, sold: 0, soldAmount: 0, inHand: 0, value: 0 };
        t.allocated += h.allocated;
        t.sold += h.sold;
        t.soldAmount += h.soldAmount;
        t.inHand += h.inHand;
        t.value += h.value;
        people.set(h._id, t);
      }
    }
    const sum = (f: (p: ProductStockRow) => number) => byProduct.reduce((n, p) => n + f(p), 0);
    return {
      product: "all",
      variant: null,
      name: "All products",
      unit: "",
      price: 0,
      allocated: sum((p) => p.allocated),
      sold: sum((p) => p.sold),
      soldAmount: Math.round(sum((p) => p.soldAmount) * 100) / 100,
      inHand: sum((p) => p.inHand),
      value: sum((p) => p.value),
      holders: [...people.values()].sort((a, b) => b.allocated - a.allocated || a.name.localeCompare(b.name)),
    };
  }, [byProduct]);
  const pickedLine = isAll
    ? { name: "All products", unit: "", received: store?.totals.received ?? 0, adjusted: store?.totals.adjusted ?? 0, inStore: store?.totals.units ?? 0 }
    : allLines.find((l) => lineKey(l) === picked) ?? null;
  const pickedField = isAll ? allField : fieldOf.get(picked) ?? null;

  // Headline figures.
  const whUnits = store?.totals.units ?? 0;
  const whValue = store?.totals.value ?? 0;
  const k = (kind: keyof StockHistory["totals"]) => kinds[kind] ?? { entries: 0, qty: 0, amount: 0 };
  const sumWh = (ws: Warehouse[], f: (t: Warehouse["totals"]) => number) => ws.reduce((n, w) => n + f(w.totals), 0);

  const act = (w: Warehouse, a: "receive" | "transfer" | "allocate" | "adjust") => {
    if (a === "transfer") setDialog({ kind: "transfer" });
    else if (a === "allocate") setDialog({ kind: "distribute" });
    else setDialog({ kind: "entry", target: { kind: "store", warehouse: w._id }, type: a });
  };

  return (
    <div className="space-y-4">
      {/* Tabs - first on the page - and the actions */}
      <div
        role="tablist"
        className="scroll-thin flex items-center gap-1 overflow-x-auto overflow-y-hidden rounded-xl bg-zinc-100 p-1 dark:bg-zinc-900"
      >
        {TABS.map((t) => {
          const on = tab === t.value;
          return (
            <button
              key={t.value}
              role="tab"
              aria-selected={on}
              onClick={() => goTab(t.value)}
              className={`flex h-9 shrink-0 items-center gap-2 whitespace-nowrap rounded-lg px-3.5 text-sm font-medium leading-none transition ${
                on
                  ? "bg-white text-brand-700 shadow-sm dark:bg-zinc-950 dark:text-brand-300"
                  : "text-zinc-500 hover:text-zinc-800 dark:hover:text-zinc-200"
              }`}
            >
              <t.icon size={15} />
              {t.label}
              {t.value === "people" && rows ? (
                <span className="inline-flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-zinc-200 px-1.5 text-[11px] leading-none text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300">{rows.length}</span>
              ) : null}
            </button>
          );
        })}

        <div className="ml-auto flex shrink-0 gap-2">
          {perm.add && (
            <ActionBtn
              primary
              onClick={() => setDialog({ kind: "entry", target: { kind: "store", warehouse: mains.find((w) => w.active)?._id }, type: "receive" })}
              icon={<PackagePlus size={14} />}
              label="Add Stock"
            />
          )}
          {perm.add && <ActionBtn primary onClick={() => setDialog({ kind: "transfer" })} icon={<Truck size={14} />} label="Transfer" />}
          {perm.add && <ActionBtn primary onClick={() => setDialog({ kind: "distribute" })} icon={<Split size={14} />} label="Allocate" />}
          {perm.edit && (
            <ActionBtn onClick={() => setDialog({ kind: "entry", target: { kind: "store" }, type: "adjust" })} icon={<SlidersHorizontal size={14} />} label="Adjust" />
          )}
          <ActionBtn onClick={() => setDialog({ kind: "warehouses" })} icon={<WarehouseIcon size={14} />} label="Warehouses" />
        </div>
      </div>

      {error && <p className="text-sm text-red-600">{error}</p>}
      {notice && (
        <p className="flex items-center justify-between gap-2 rounded-lg bg-green-50 px-3 py-2 text-sm text-green-700 dark:bg-green-950/40 dark:text-green-400">
          {notice}
          <button onClick={() => setNotice(null)} className="text-xs font-medium opacity-70 hover:opacity-100">
            Dismiss
          </button>
        </p>
      )}

      {tab === "overview" && !store && !error && <LoadingBlock />}

      {tab === "overview" && store && rows && (
        <>
          {/* Headline figures */}
          <div className="grid shrink-0 grid-cols-2 gap-3 lg:grid-cols-5">
            <Stat
              minimal
              icon={WarehouseIcon}
              color="var(--viz-1)"
              label="Total warehouse stock"
              value={`${qty(whUnits)} pcs`}
              hint={`${inr(whValue)} at catalog price · ${warehouses.length} warehouses`}
              bar={{ pct: pctOf(sumWh(mains, (t) => t.units), whUnits), label: "in the main warehouse" }}
              about="Everything held across the warehouses right now - not counting what field staff carry."
              rows={[
                ...warehouses.map((w, i) => ({
                  label: `${w.name} (${w.kind === "main" ? "main" : "distribution"})`,
                  value: `${pcs(w.totals.units)} · ${Math.round(pctOf(w.totals.units, whUnits) * 100)}%`,
                  divider: i === 0 ? false : undefined,
                })),
                { label: "Total in warehouses", value: pcs(whUnits), strong: true },
                ...warehouses.map((w, i) => ({ label: `${w.name} value`, value: inr(w.totals.value), divider: i === 0 })),
                { label: "Total value", value: inr(whValue), strong: true },
                { label: "Products in stock", value: qty(store.totals.products), divider: true },
                { label: "Running low (≤ 20% left)", value: qty(store.totals.low), tone: store.totals.low ? "bad" : undefined },
                { label: "Out of stock", value: qty(store.totals.out), tone: store.totals.out ? "bad" : undefined },
                { label: "With field staff (not in warehouses)", value: pcs(field.units), tone: "muted", divider: true },
              ]}
            />
            <Stat
              minimal
              icon={PackageCheck}
              color="var(--accent-indigo)"
              label="Received from suppliers"
              value={`${qty(store.totals.received)} pcs`}
              hint={store.since ? `since ${fmtDate(store.since)}` : "nothing received yet"}
              bar={{ pct: pctOf(store.totals.transferIn, store.totals.received), label: "sent on to distribution" }}
              about="Every piece delivered by suppliers into a main warehouse, and where it has gone since."
              align="right"
              rows={[
                ...mains.map((w) => ({ label: `Into ${w.name}`, value: pcs(w.totals.received) })),
                ...dists.filter((w) => w.totals.received).map((w) => ({ label: `Into ${w.name} (before warehouses)`, value: pcs(w.totals.received), tone: "muted" as const })),
                { label: "Received in total", value: pcs(store.totals.received), strong: true },
                { label: "Deliveries recorded", value: qty(k("receive").entries) },
                { label: "Transfers between warehouses", value: `${qty(k("transfer").entries)} · ${pcs(store.totals.transferIn)}`, divider: true },
                { label: "Allocated to staff", value: `−${qty(store.totals.issued)}` },
                { label: "Returned by staff", value: `+${qty(store.totals.returned)}`, tone: "good" },
                { label: "Warehouse corrections", value: signed(store.totals.adjusted), tone: store.totals.adjusted < 0 ? "bad" : undefined },
                { label: "Left in warehouses", value: pcs(whUnits), strong: true },
              ]}
            />
            <Stat
              minimal
              icon={Boxes}
              color="var(--viz-2)"
              label="Allocated to staff"
              value={`${qty(field.allocated)} pcs`}
              hint={`across ${field.started} field person${field.started === 1 ? "" : "s"}`}
              bar={{ pct: pctOf(field.sold, field.allocated), label: "of allocated stock sold" }}
              about="Everything handed to field staff - allocated from a distribution warehouse or their opening count - less what came back."
              rows={[
                ...dists.map((w) => ({ label: `From ${w.name}`, value: `+${qty(w.totals.issued)}` })),
                { label: "Opening counts", value: `+${qty(Math.abs(k("opening").qty))}` },
                { label: "Returned to warehouses", value: `−${qty(Math.abs(k("return").qty))}` },
                { label: "Staff adjustments", value: signed(k("adjust").qty), tone: k("adjust").qty < 0 ? "bad" : undefined },
                { label: "Allocated", value: pcs(field.allocated), strong: true },
                { label: "Field persons counting", value: `${field.started} of ${rows.length}`, divider: true },
                { label: "Avg. per field person", value: field.started ? pcs(field.allocated / field.started) : "—" },
                { label: "Sold so far", value: `${pcs(field.sold)} · ${Math.round(pctOf(field.sold, field.allocated) * 100)}%`, tone: "good", divider: true },
                { label: "Still with staff", value: `${pcs(field.units)} · ${Math.round(pctOf(field.units, field.allocated) * 100)}%` },
              ]}
            />
            <Stat
              minimal
              icon={Users}
              color="var(--viz-3)"
              label="Stock with staff now"
              value={`${qty(field.units)} pcs`}
              hint={`${inr(field.value)} at catalog price`}
              bar={{ pct: pctOf(field.units, field.allocated), label: "of allocated still unsold" }}
              about="What field staff are carrying right now: allocated to them and not yet sold."
              align="right"
              rows={[
                { label: "Allocated", value: pcs(field.allocated) },
                { label: "Sold", value: `−${qty(field.sold)}` },
                { label: "In hand now", value: pcs(field.units), strong: true },
                { label: "Value at catalog price", value: inr(field.value) },
                { label: "People holding stock", value: `${field.holding} of ${rows.length}`, divider: true },
                { label: "Avg. per person holding", value: field.holding ? pcs(field.units / field.holding) : "—" },
                { label: "Holding but no sales yet", value: qty(field.idle), tone: field.idle ? "bad" : undefined, divider: true },
                { label: "With shortages (sold more than given)", value: qty(field.short), tone: field.short ? "bad" : "good" },
                { label: "Not started counting", value: qty(field.notStarted), tone: "muted" },
              ]}
            />
            <Stat
              minimal
              icon={IndianRupee}
              color="var(--viz-6)"
              label="Field sales"
              value={inr(field.soldAmount)}
              hint={`${pcs(field.sold)} sold`}
              bar={{ pct: pctOf(field.sold, field.allocated), label: "sell-through of allocated stock" }}
              about="What field staff have sold out of the stock allocated to them, from Field Sales."
              className="col-span-2 lg:col-span-1"
              align="right"
              rows={[
                { label: "Sales amount", value: inr(field.soldAmount), strong: true },
                { label: "Pieces sold", value: pcs(field.sold) },
                { label: "Sale lines (all time)", value: qty(k("sale").entries) },
                { label: "Avg. price per pc", value: field.sold ? inr(field.soldAmount / field.sold) : "—" },
                { label: "People who sold", value: `${field.sellers} of ${field.started}`, divider: true },
                ...field.top.slice(0, 3).map((r, i) => ({
                  label: `${i + 1}. ${r.name}`,
                  value: `${inr(r.soldAmount)} · ${pcs(r.sold)}`,
                  tone: "good" as const,
                  divider: i === 0,
                })),
              ]}
            />
          </div>

          {/* The pipeline: supplier → main → distribution → staff → buyers */}
          <div className="card px-3 py-3">
            <div className="mb-2 flex items-center gap-2 px-1 text-xs font-semibold uppercase tracking-wide text-zinc-500">
              <Truck size={13} /> How stock flows
            </div>
            <div className="scroll-thin flex items-stretch gap-1 overflow-x-auto pb-1">
              <Stage icon={Factory} tone="bg-zinc-100 text-zinc-600 dark:bg-zinc-900 dark:text-zinc-300" title="Suppliers" sub="delivered in" value={pcs(store.totals.received)} />
              <Arrow label={qty(sumWh(mains, (t) => t.received))} />
              {mains.map((w) => (
                <Stage
                  key={w._id}
                  icon={Building2}
                  tone="bg-indigo-100 text-indigo-700 dark:bg-indigo-950 dark:text-indigo-300"
                  title={w.name}
                  sub="main · in stock"
                  value={pcs(w.totals.units)}
                />
              ))}
              <Arrow label={qty(sumWh(dists, (t) => t.transferIn))} />
              {dists.map((w) => (
                <Stage
                  key={w._id}
                  icon={WarehouseIcon}
                  tone="bg-teal-100 text-teal-700 dark:bg-teal-950 dark:text-teal-300"
                  title={w.name}
                  sub="distribution · in stock"
                  value={pcs(w.totals.units)}
                />
              ))}
              <Arrow label={qty(sumWh(dists, (t) => t.issued - t.returned))} />
              <Stage
                icon={Users}
                tone="bg-blue-100 text-blue-700 dark:bg-blue-950 dark:text-blue-300"
                title="Field staff"
                sub="in hand"
                value={pcs(field.units)}
                foot={`${field.holding} people`}
              />
              <Arrow label={qty(field.sold)} />
              <Stage
                icon={ShoppingCart}
                tone="bg-green-100 text-green-700 dark:bg-green-950 dark:text-green-300"
                title="Farmers & FPOs"
                sub="sold"
                value={pcs(field.sold)}
                foot={inr(field.soldAmount)}
              />
            </div>
          </div>

          {/* A card per warehouse */}
          <div className={`grid gap-3 ${warehouses.length >= 3 ? "lg:grid-cols-3" : "lg:grid-cols-2"}`}>
            {warehouses.map((w) => (
              <WarehouseCard key={w._id} w={w} share={pctOf(w.totals.units, whUnits)} onAction={(a) => act(w, a)} perm={perm} />
            ))}
          </div>

          {/* Warehouse lines + who has them, latest movements + top sellers */}
          <div className="grid gap-4 lg:grid-cols-2 [&>*]:h-[calc(100dvh-7rem)] [&>*]:min-h-[26rem]">
            {/* The table's warehouse, search and status, on the bar under the top bar. */}
            <ScreenFilters
              onClear={
                productSearch || statusFilter !== "all" || whView
                  ? () => {
                      setProductSearch("");
                      setStatusFilter("all");
                      setWhView("");
                    }
                  : undefined
              }
            >
              <div className="filter-field">
                <span className="filter-label">Warehouse</span>
                <Select value={whView} onChange={(e) => setWhView(e.target.value)} aria-label="Warehouse" className="w-full">
                  <option value="">All warehouses</option>
                  {warehouses.map((w) => (
                    <option key={w._id} value={w._id}>
                      {w.name}
                    </option>
                  ))}
                </Select>
              </div>
              <div className="filter-field wide">
                <span className="filter-label">Search</span>
                <div className="relative">
                  <Search size={14} className="absolute left-2.5 top-2.5 text-zinc-400" />
                  <input
                    value={productSearch}
                    onChange={(e) => setProductSearch(e.target.value)}
                    maxLength={60}
                    placeholder="Search product"
                    aria-label="Search product"
                    className="filter-control pl-8"
                  />
                </div>
              </div>
              {tableLines.length > 0 && (
                <div className="filter-field w-fit chips">
                  <span className="filter-label">Status</span>
                  <div className="chip-row flex min-h-9 items-center gap-1.5">
                    {(
                      [
                        ["all", `All (${tableLines.length})`, "bg-zinc-100 text-zinc-700 dark:bg-zinc-900 dark:text-zinc-300"],
                        ["ok", `${STATUS_CHIP.ok.label} (${statusCount.ok})`, STATUS_CHIP.ok.cls],
                        ["low", `${STATUS_CHIP.low.label} (${statusCount.low})`, STATUS_CHIP.low.cls],
                        ["out", `${STATUS_CHIP.out.label} (${statusCount.out})`, STATUS_CHIP.out.cls],
                      ] as const
                    ).map(([v, label, cls]) => (
                      <button
                        key={v}
                        type="button"
                        onClick={() => setStatusFilter(v)}
                        className={`whitespace-nowrap rounded-full px-2.5 py-1 text-xs font-medium transition ${cls} ${
                          statusFilter === v ? "ring-2 ring-brand-400" : "opacity-80 hover:opacity-100"
                        }`}
                      >
                        {v === "out" && <AlertTriangle size={11} className="-mt-0.5 mr-1 inline" />}
                        {label}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </ScreenFilters>

            <div className="card flex min-h-0 flex-col overflow-hidden">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-100 px-4 py-2.5 dark:border-zinc-800">
                <h3 className="flex items-center gap-2 text-sm font-semibold">
                  <WarehouseIcon size={16} className="text-brand-600" /> {viewWh ? viewWh.name : "All warehouses"}
                  <span className="font-normal text-zinc-500">· {tableLines.length} products</span>
                </h3>
                {viewWh && <span className="text-[11px] text-zinc-500">{KIND_LABEL[viewWh.kind]}</span>}
              </div>
              {!table ? (
                <LoadingBlock fill={false} />
              ) : tableLines.length === 0 ? (
                <div className="flex flex-col items-center gap-2 px-4 py-10 text-center text-sm text-zinc-500">
                  <PackageOpen size={26} className="text-zinc-400" />
                  {viewWh ? `Nothing has moved through ${viewWh.name} yet.` : "Nothing in the warehouses yet. Use Add Stock to record a delivery."}
                </div>
              ) : (
                <div className="scroll-thin min-h-0 flex-1 overflow-auto">
                  <table className="data-table compact">
                    <thead className="sticky top-0 z-10 [&>tr>th]:bg-zinc-50 dark:[&>tr>th]:bg-zinc-900">
                      {viewWh ? (
                        <tr>
                          <th>Product</th>
                          <th className="num">{viewWh.kind === "main" ? "Received" : "Came in"}</th>
                          <th className="num">Sent out</th>
                          {viewWh.kind === "distribution" && <th className="num">To staff</th>}
                          {viewWh.kind === "distribution" && <th className="num">Returned</th>}
                          <th className="num">In stock</th>
                          <th className="num">Value</th>
                        </tr>
                      ) : (
                        <tr>
                          <th>Product</th>
                          {warehouses.map((w) => (
                            <th key={w._id} className="num" title={KIND_LABEL[w.kind]}>
                              {w.name}
                            </th>
                          ))}
                          <th className="num">Total</th>
                          <th className="num">With staff</th>
                          <th className="num">Value</th>
                        </tr>
                      )}
                    </thead>
                    <tbody>
                      {shownLines.map((l) => {
                        const f = fieldOf.get(lineKey(l));
                        const on = lineKey(l) === picked;
                        const st = l.status;
                        return (
                          <tr
                            key={lineKey(l)}
                            onClick={() => setPicked(on ? "all" : lineKey(l))}
                            className={`cursor-pointer ${on ? "bg-brand-50/70 dark:bg-brand-950/40" : ""}`}
                            title={`${l.name}${l.unit ? ` (${l.unit})` : ""} · price ${l.price ? inr(l.price) : "—"}\nFrom suppliers ${qty(l.received)} · transferred in ${qty(l.transferIn)} / out ${qty(l.transferOut)} · to staff ${qty(l.issued)} · returned ${qty(l.returned)} · corrections ${signed(l.adjusted)}`}
                          >
                            <td>
                              <div className="font-medium leading-tight">{l.name}</div>
                              <div className="mt-1 flex flex-wrap items-center gap-1.5">
                                {l.unit && <span className="text-xs text-zinc-500">{l.unit}</span>}
                                <span className={`rounded px-1.5 py-px text-[10px] font-medium ${STATUS_CHIP[st].cls}`}>{STATUS_CHIP[st].label}</span>
                              </div>
                            </td>
                            {viewWh ? (
                              <>
                                <td className="num">{qty(l.received + l.transferIn) || "—"}</td>
                                <td className="num">{l.transferOut ? qty(l.transferOut) : "—"}</td>
                                {viewWh.kind === "distribution" && <td className="num">{l.issued ? qty(l.issued) : "—"}</td>}
                                {viewWh.kind === "distribution" && <td className="num">{l.returned ? qty(l.returned) : "—"}</td>}
                              </>
                            ) : (
                              warehouses.map((w) => (
                                <td key={w._id} className={`num ${(l.at[w._id] ?? 0) > 0 ? "" : "text-zinc-400"}`}>
                                  {w._id in l.at ? qty(l.at[w._id]) : "—"}
                                </td>
                              ))
                            )}
                            <td className={`num font-semibold ${st === "out" ? "text-red-600" : st === "low" ? "text-amber-600" : ""}`}>{qty(l.inStore)}</td>
                            {!viewWh && (
                              <td className="num">
                                {f?.inHand ? qty(f.inHand) : "—"}
                                {f && f.holders.length > 0 && (
                                  <div className="text-[10px] text-zinc-500">
                                    {f.holders.length} person{f.holders.length === 1 ? "" : "s"}
                                  </div>
                                )}
                              </td>
                            )}
                            <td className="num">{inr(l.value)}</td>
                          </tr>
                        );
                      })}
                      {shownLines.length === 0 && (
                        <tr>
                          <td colSpan={8} className="py-6 text-center text-zinc-500">
                            No products match.
                          </td>
                        </tr>
                      )}
                    </tbody>
                    {shownLines.length > 1 && (
                      <tfoot className="sticky bottom-0 [&>tr>td]:bg-zinc-50 dark:[&>tr>td]:bg-zinc-900">
                        <tr className="font-semibold">
                          <td>Total · {shownLines.length}</td>
                          {viewWh ? (
                            <>
                              <td className="num">{qty(sumLines((l) => l.received + l.transferIn))}</td>
                              <td className="num">{qty(sumLines((l) => l.transferOut))}</td>
                              {viewWh.kind === "distribution" && <td className="num">{qty(sumLines((l) => l.issued))}</td>}
                              {viewWh.kind === "distribution" && <td className="num">{qty(sumLines((l) => l.returned))}</td>}
                            </>
                          ) : (
                            warehouses.map((w) => (
                              <td key={w._id} className="num">
                                {qty(sumLines((l) => l.at[w._id] ?? 0))}
                              </td>
                            ))
                          )}
                          <td className="num">{qty(sumLines((l) => l.inStore))}</td>
                          {!viewWh && <td className="num">{qty(shownLines.reduce((n, l) => n + (fieldOf.get(lineKey(l))?.inHand ?? 0), 0))}</td>}
                          <td className="num">{inr(sumLines((l) => l.value))}</td>
                        </tr>
                      </tfoot>
                    )}
                  </table>
                </div>
              )}
            </div>

            {/* The picked product: given to whom, how much sold, how much in hand. */}
            <div className="card flex min-h-0 flex-col overflow-hidden">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-100 px-4 py-2.5 dark:border-zinc-800">
                <h3 className="flex min-w-0 items-center gap-2 text-sm font-semibold">
                  <Users size={16} className="shrink-0 text-brand-600" />
                  <span className="truncate">
                    Assigned to staff
                    {pickedLine && (
                      <span className="font-normal text-zinc-500">
                        {" "}· {pickedLine.name}
                        {pickedLine.unit ? ` (${pickedLine.unit})` : ""}
                      </span>
                    )}
                  </span>
                </h3>
                {allLines.length > 0 && (
                  <Select value={picked} onChange={(e) => setPicked(e.target.value)} aria-label="Product" className="!w-full sm:!w-52">
                    <option value="all">All products</option>
                    {allLines.map((l) => (
                      <option key={lineKey(l)} value={lineKey(l)}>
                        {l.name}
                        {l.unit ? ` (${l.unit})` : ""}
                      </option>
                    ))}
                  </Select>
                )}
              </div>
              {pickedLine && (
                <div className="grid shrink-0 grid-cols-2 gap-px border-b border-zinc-100 bg-zinc-100 text-xs sm:grid-cols-4 dark:border-zinc-800 dark:bg-zinc-800">
                  {[
                    ["Given to staff", pcs(pickedField?.allocated ?? 0)],
                    ["Sold", `${pcs(pickedField?.sold ?? 0)} · ${Math.round(pctOf(pickedField?.sold ?? 0, pickedField?.allocated ?? 0) * 100)}%`],
                    ["In hand (staff)", pcs(pickedField?.inHand ?? 0)],
                    ["In warehouses", pcs(Math.max(pickedLine.inStore, 0))],
                  ].map(([label, value]) => (
                    <div key={label} className="bg-white px-3 py-2 dark:bg-zinc-950">
                      <div className="text-zinc-500">{label}</div>
                      <div className="font-semibold tabular-nums">{value}</div>
                    </div>
                  ))}
                </div>
              )}
              {!pickedField || pickedField.holders.length === 0 ? (
                <div className="flex flex-col items-center gap-2 px-4 py-10 text-center text-sm text-zinc-500">
                  <Users size={26} className="text-zinc-400" />
                  {pickedLine ? "Not allocated to any field staff yet." : "Pick a product to see who has it."}
                </div>
              ) : (
                <div className="scroll-thin min-h-0 flex-1 overflow-auto">
                  <table className="data-table compact">
                    <thead className="sticky top-0 z-10 [&>tr>th]:bg-zinc-50 dark:[&>tr>th]:bg-zinc-900">
                      <tr>
                        <th>Field person</th>
                        <th className="num">Given</th>
                        <th className="num">Sold</th>
                        <th className="num">Sales</th>
                        <th className="num">In hand</th>
                      </tr>
                    </thead>
                    <tbody>
                      {pickedField.holders.map((h) => {
                        const through = pctOf(h.sold, h.allocated);
                        return (
                          <tr key={h._id} {...rowLink(`/stock/${h._id}`)}>
                            <td>
                              <Link href={`/stock/${h._id}`} className="flex items-center gap-2 hover:underline">
                                <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-brand-100 text-[10px] font-semibold text-brand-700 dark:bg-brand-950 dark:text-brand-400">
                                  {initials(h.name)}
                                </span>
                                <span className="min-w-0">
                                  <span className="block truncate font-medium leading-tight">{h.name}</span>
                                  <span className="mt-0.5 flex items-center gap-1.5 text-[10px] text-zinc-500">
                                    <span className="h-1 w-10 overflow-hidden rounded-full bg-zinc-100 dark:bg-zinc-800">
                                      <span className="block h-full rounded-full bg-green-500" style={{ width: `${Math.min(through, 1) * 100}%` }} />
                                    </span>
                                    {Math.round(through * 100)}% sold
                                  </span>
                                </span>
                              </Link>
                            </td>
                            <td className="num">{qty(h.allocated)}</td>
                            <td className="num text-green-700 dark:text-green-400">{h.sold ? qty(h.sold) : "—"}</td>
                            <td className="num">{h.soldAmount ? inr(h.soldAmount) : "—"}</td>
                            <td className={`num font-semibold ${h.inHand < 0 ? "text-red-600" : ""}`} title={h.inHand < 0 ? "Sold more than given" : undefined}>
                              {qty(h.inHand)}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                    {pickedField.holders.length > 1 && (
                      <tfoot className="sticky bottom-0 [&>tr>td]:bg-zinc-50 dark:[&>tr>td]:bg-zinc-900">
                        <tr className="font-semibold">
                          <td>Total · {pickedField.holders.length}</td>
                          <td className="num">{qty(pickedField.allocated)}</td>
                          <td className="num">{qty(pickedField.sold)}</td>
                          <td className="num">{inr(pickedField.soldAmount)}</td>
                          <td className="num">{qty(pickedField.inHand)}</td>
                        </tr>
                      </tfoot>
                    )}
                  </table>
                </div>
              )}
            </div>
            <RecentActivity key={version} onViewAll={() => goTab("history")} />
            {/* Who is selling the most of what they were given. */}
            <div className="card flex min-h-0 flex-col overflow-hidden">
              <div className="flex items-center justify-between gap-2 border-b border-zinc-100 px-4 py-2.5 dark:border-zinc-800">
                <h3 className="flex items-center gap-2 text-sm font-semibold">
                  <Trophy size={16} className="text-brand-600" /> Top field sellers
                </h3>
                <button onClick={() => goTab("people")} className="inline-flex items-center gap-0.5 text-xs font-medium text-brand-700 hover:underline dark:text-brand-400">
                  All <ChevronRight size={13} />
                </button>
              </div>
              {field.top.length === 0 ? (
                <p className="px-4 py-6 text-center text-sm text-zinc-500">No field sales yet.</p>
              ) : (
                <ul className="scroll-thin min-h-0 flex-1 divide-y divide-zinc-100 overflow-auto dark:divide-zinc-800">
                  {field.top.map((r, i) => {
                    const through = pctOf(r.sold, r.allocated);
                    return (
                      <li key={r._id}>
                        <Link href={`/stock/${r._id}`} className="flex items-center gap-3 px-4 py-2.5 hover:bg-zinc-50 dark:hover:bg-zinc-900/60">
                          <span className="w-4 text-xs font-semibold text-zinc-400">{i + 1}</span>
                          <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-brand-100 text-[11px] font-semibold text-brand-700 dark:bg-brand-950 dark:text-brand-400">
                            {initials(r.name)}
                          </span>
                          <div className="min-w-0 flex-1">
                            <div className="truncate text-sm font-medium">{r.name}</div>
                            <div className="text-xs text-zinc-500">
                              {pcs(r.sold)} sold · {qty(Math.max(r.units, 0))} in hand · {Math.round(through * 100)}% sell-through
                            </div>
                          </div>
                          <span className="shrink-0 text-sm font-semibold tabular-nums">{inr(r.soldAmount)}</span>
                        </Link>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          </div>
        </>
      )}

      {/* ---- Field persons: allocated, sold, in hand, sales ---- */}
      {tab === "people" && rows && (
        <>
          {/* Search, sort and the quick filters, on the second line of the bar
              under the top bar. Sort only orders the list, so Clear leaves it. */}
          <ScreenFilters
            onClear={
              search || peopleFilter !== "all"
                ? () => {
                    setSearch("");
                    setPeopleFilter("all");
                  }
                : undefined
            }
          >
            <div className="filter-field wide">
              <span className="filter-label">Search</span>
              <div className="relative">
                <Search size={14} className="absolute left-2.5 top-2.5 text-zinc-400" />
                <input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  maxLength={60}
                  placeholder="Search name, mobile, region"
                  aria-label="Search"
                  className="filter-control pl-8"
                />
              </div>
            </div>
            <label className="filter-field">
              <span className="filter-label">Sort by</span>
              <Select value={peopleSort} onChange={(e) => setPeopleSort(e.target.value as PeopleSort)} aria-label="Sort by" className="w-full">
                <option value="amount">Sales amount</option>
                <option value="sold">Units sold</option>
                <option value="through">Sell-through %</option>
                <option value="inHand">In hand (pcs)</option>
                <option value="value">In-hand value</option>
                <option value="name">Name</option>
              </Select>
            </label>
            {/* Quick filters, each with how many people it holds. */}
            <div className="filter-field w-fit chips">
              <span className="filter-label">Show</span>
              <div className="chip-row flex min-h-9 items-center gap-1.5">
                {PEOPLE_FILTERS.map((f) => {
                  const n = (rows ?? []).filter(f.test).length;
                  const on = peopleFilter === f.value;
                  const bad = (f.value === "short" || f.value === "idle") && n > 0;
                  return (
                    <button
                      key={f.value}
                      type="button"
                      onClick={() => setPeopleFilter(f.value)}
                      className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-3 py-1 text-xs font-medium transition ${
                        on
                          ? "bg-brand-500 text-white"
                          : bad
                            ? "bg-red-50 text-red-700 hover:bg-red-100 dark:bg-red-950 dark:text-red-300"
                            : "bg-zinc-100 text-zinc-700 hover:bg-zinc-200 dark:bg-zinc-900 dark:text-zinc-300"
                      }`}
                    >
                      {f.value === "short" && <AlertTriangle size={11} />}
                      {f.label}
                      <span className={on ? "opacity-80" : "opacity-60"}>{n}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          </ScreenFilters>
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Field person</th>
                  <th>Region</th>
                  <th className="num">Products</th>
                  <th className="num">Allocated</th>
                  <th className="num">Sold</th>
                  <th className="num">In hand</th>
                  <th className="num">In-hand value</th>
                  <th className="num">Sales amount</th>
                  <th>Counting since</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {pageItems.map((r) => {
                  const soldPct = r.allocated > 0 ? Math.min(1, r.sold / r.allocated) : 0;
                  const avg = r.sold > 0 ? r.soldAmount / r.sold : 0;
                  return (
                    <tr key={r._id} {...rowLink(`/stock/${r._id}`)}>
                      <td>
                        <div className="flex items-center gap-2.5">
                          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-brand-100 text-xs font-semibold text-brand-700 dark:bg-brand-950 dark:text-brand-400">
                            {initials(r.name)}
                          </span>
                          <div className="min-w-0 leading-tight">
                            <Link href={`/stock/${r._id}`} onClick={(e) => e.stopPropagation()} className="font-medium text-brand-700 hover:underline dark:text-brand-400">
                              {r.name}
                            </Link>
                            <div className="text-xs text-zinc-500">{r.mobile}</div>
                          </div>
                        </div>
                      </td>
                      <td className="text-zinc-600 dark:text-zinc-400">{r.region || "—"}</td>
                      <td className="num">{r.since ? qty(r.products) : "—"}</td>
                      <td className="num">{r.since ? qty(r.allocated) : "—"}</td>
                      <td className="num">
                        {r.since ? (
                          <div className="flex flex-col items-end gap-1">
                            {qty(r.sold)}
                            <span className="h-1 w-14 overflow-hidden rounded-full bg-zinc-100 dark:bg-zinc-800" title={`${Math.round(soldPct * 100)}% of allocated sold`}>
                              <span className="block h-full rounded-full bg-green-500" style={{ width: `${soldPct * 100}%` }} />
                            </span>
                            <span className="text-[10px] text-zinc-500">{Math.round(soldPct * 100)}% sold</span>
                          </div>
                        ) : (
                          "—"
                        )}
                      </td>
                      <td className="num font-semibold">
                        {r.since ? qty(r.units) : "—"}
                        {r.short > 0 && (
                          <span
                            title={`${r.short} product(s) sold beyond what was given`}
                            className="ml-2 inline-flex items-center gap-1 rounded bg-red-50 px-1.5 py-0.5 text-xs font-normal text-red-700 dark:bg-red-950 dark:text-red-300"
                          >
                            <AlertTriangle size={11} /> {r.short} short
                          </span>
                        )}
                      </td>
                      <td className="num text-zinc-600 dark:text-zinc-400">{r.since ? inr(r.value) : "—"}</td>
                      <td className="num">
                        {r.since ? (
                          <>
                            {inr(r.soldAmount)}
                            {avg > 0 && <div className="text-[10px] text-zinc-500">avg {inr(avg)}/pc</div>}
                          </>
                        ) : (
                          "—"
                        )}
                      </td>
                      <td className="text-zinc-600 dark:text-zinc-400">
                        {r.since ? fmtDate(r.since) : <span className="text-zinc-400">Not started</span>}
                      </td>
                      <td className="text-right" onClick={(e) => e.stopPropagation()}>
                        <div className="flex items-center justify-end gap-2">
                          {perm.add && (
                            <button
                              onClick={() => setDialog({ kind: "entry", target: { kind: "staff", id: r._id, name: r.name }, type: r.since ? "issue" : "opening" })}
                              className="whitespace-nowrap rounded-lg bg-brand-500 px-2.5 py-1 text-xs font-medium text-white hover:bg-brand-600"
                            >
                              {r.since ? "Allocate" : "Opening stock"}
                            </button>
                          )}
                          <ArrowRight size={15} className="text-zinc-400" />
                        </div>
                      </td>
                    </tr>
                  );
                })}
                {!shown.length && (
                  <tr>
                    <td colSpan={10} className="py-6 text-center text-zinc-500">
                      No field persons match.
                    </td>
                  </tr>
                )}
              </tbody>
              {shown.length > 1 && (
                <tfoot>
                  <tr className="bg-zinc-50 font-semibold dark:bg-zinc-900/60">
                    <td colSpan={3}>
                      Total · {shown.length} field person{shown.length === 1 ? "" : "s"}
                    </td>
                    <td className="num">{qty(shownTotals.allocated)}</td>
                    <td className="num">
                      {qty(shownTotals.sold)}
                      <div className="text-[10px] font-normal text-zinc-500">
                        {Math.round(pctOf(shownTotals.sold, shownTotals.allocated) * 100)}% sold
                      </div>
                    </td>
                    <td className="num">{qty(shownTotals.units)}</td>
                    <td className="num">{inr(shownTotals.value)}</td>
                    <td className="num">{inr(shownTotals.amount)}</td>
                    <td colSpan={2} />
                  </tr>
                </tfoot>
              )}
            </table>
          </div>
          <Pagination {...pager} noun="field persons" />
        </>
      )}


      {/* ---- Stock history: every movement ---- */}
      {tab === "history" && (
        <StockHistoryView key={version} staff={(rows ?? []).map((r) => ({ _id: r._id, name: r.name }))} />
      )}

      {dialog?.kind === "distribute" && (
        <DistributeDialog
          staff={(rows ?? []).map((r) => ({ _id: r._id, name: r.name, mobile: r.mobile }))}
          onClose={() => setDialog(null)}
          onSaved={saved}
        />
      )}
      {dialog?.kind === "transfer" && <TransferDialog onClose={() => setDialog(null)} onSaved={saved} />}
      {dialog?.kind === "warehouses" && (
        <WarehousesDialog
          onClose={() => setDialog(null)}
          onSaved={(m) => {
            setNotice(m);
            setVersion((v) => v + 1);
            load();
          }}
        />
      )}
      {dialog?.kind === "entry" && (
        <EntryDialog target={dialog.target} initialType={dialog.type} onClose={() => setDialog(null)} onSaved={saved} />
      )}
    </div>
  );
}

// Suspense: the tab is read from the address (?tab=history).
export default function StockPortalPage() {
  return (
    <Suspense fallback={<LoadingBlock />}>
      <StockPortal />
    </Suspense>
  );
}
