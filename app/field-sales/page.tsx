"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { CheckCircle2, Download, Phone, Search } from "lucide-react";
import { api, Person, ProductSale, Region, saleBuyer, type TeleCall } from "../lib/api";
import { useAuth } from "../lib/auth";
import { TeleCallDialog } from "../components/tele-call";
import { EditSaleDialog } from "../components/edit-sale-dialog";
import { isLateEntry, LateEntryTag } from "../components/late-entry-tag";
import {
  discountOf,
  fmtDay,
  fmtTime,
  money,
  PaymentPill,
  SaleDetailDialog,
  staffOf,
} from "../components/sale-detail-dialog";
import { AgronomistMultiSelect } from "../components/agronomist-multi-select";
import { ExcelExport } from "../components/excel-export";
import { SALE_COLUMNS, saleLines } from "../components/sale-export";
import { Select, Dropdown } from "../components/ui";
import { ScreenFilters } from "../components/date-range-filter";
import { Loader, LoadingBlock } from "../components/loading";
import { Pagination, usePaged } from "../components/pagination";
import { useDateRange } from "../lib/date-range";
import { usePerm } from "../lib/use-perm";
import { useMayCall } from "../lib/use-may-call";
import { useRowLink } from "../components/row-link";


/**
 * The two right-pinned columns. Total is fixed-width (wide enough for
 * ₹99,99,999.00) so Bill can be pinned exactly that far from the edge.
 */
const TOTAL_COL = "w-[8.5rem] min-w-[8.5rem]";
const BILL_COL = "[--pin-offset:8.5rem]";
/**
 * For a Telecaller a third pinned column, Call, sits at the far right (after
 * Total), so Total and Bill move in by its width. Spelt out in full so
 * Tailwind keeps the classes.
 */
const CALL_COL = "w-[6.5rem] min-w-[6.5rem]";
const TOTAL_COL_BESIDE_CALL = "[--pin-offset:6.5rem]";
const BILL_COL_BESIDE_CALL = "[--pin-offset:15rem]";

export default function FieldSalesPage() {
  const perm = usePerm("field_sales");
  const rowLink = useRowLink();
  const { admin } = useAuth();
  /**
   * A Telecaller works this list to ring buyers: no money figures in the cards
   * above it, and a Call button at the end of each row.
   */
  const isTelecaller = admin?.role === "telecaller";
  // The Call button switch on Roles & Access (the server checks it too).
  const mayCall = useMayCall();
  /** The sale whose call is being placed, and the call window once it is. */
  const [callingId, setCallingId] = useState<string | null>(null);
  const [activeCall, setActiveCall] = useState<TeleCall | null>(null);
  const [callError, setCallError] = useState<string | null>(null);

  /** Exotel rings the telecaller's phone, then the farmer (recorded); the call window follows it. */
  const callBuyer = async (s: ProductSale) => {
    const buyer = saleBuyer(s);
    if (buyer.kind !== "farmer" || !buyer.id) return;
    setCallingId(s._id);
    setCallError(null);
    try {
      const { call } = await api.placeFarmerTeleCall(buyer.id);
      setActiveCall(call);
    } catch (e) {
      setCallError(e instanceof Error ? e.message : "Could not place the call");
    } finally {
      setCallingId(null);
    }
  };
  const [sales, setSales] = useState<ProductSale[]>([]);
  /** The sale being corrected, if any. */
  const [editing, setEditing] = useState<ProductSale | null>(null);
  /** The sale whose delete is in flight, so its button cannot be pressed twice. */
  const [deletingId, setDeletingId] = useState<string | null>(null);

  /** The sale open in the detail popup, if any. */
  const [open, setOpen] = useState<ProductSale | null>(null);

  const deleteSale = async (s: ProductSale) => {
    const buyer = saleBuyer(s);
    const ok = window.confirm(
      `Delete this sale?\n\n${buyer.name} · ${money(s.total)}${s.invoiceNo ? ` · Bill ${s.invoiceNo}` : ""}\n\n` +
        "The sale and its bill are removed for good, and the products go back into the agronomist's stock. This cannot be undone."
    );
    if (!ok) return;
    setDeletingId(s._id);
    try {
      await api.deleteProductSale(s._id);
      setSales((rows) => rows.filter((r) => r._id !== s._id));
      // Gone, so its popup has nothing left to show.
      setOpen((o) => (o?._id === s._id ? null : o));
    } catch (e) {
      window.alert(`Could not delete the sale: ${e instanceof Error ? e.message : "please try again."}`);
    } finally {
      setDeletingId(null);
    }
  };
  const closeDetail = useCallback(() => setOpen(null), []);
  /** When the page opened: an after-photo past its due time by then is overdue. */
  const [nowMs] = useState(() => Date.now());
  /** Edit from the popup: the edit dialog replaces it, and it comes back with the saved figures. */
  const editSale = (s: ProductSale) => {
    setOpen(null);
    setEditing(s);
  };
  const [agronomists, setPersons] = useState<Person[]>([]);
  /** Agronomists picked; none picked means everyone. */
  const [who, setWho] = useState<string[]>([]);
  const whoKey = who.join(",");
  // A closed window, not an open-ended "since": a lone date read as a picker
  // but meant "everything from here onward", with no way to bound the far end.
  // Shared with every screen, from the bar under the top bar; everything until
  // a range is picked there.
  const { from, to } = useDateRange();
  /**
   * Which kind of buyer. Narrowed here rather than on the server: the two live
   * in one collection and the page already has every sale it is showing, so a
   * round trip would only make the toggle feel slower than it is.
   */
  const [buyerKind, setBuyerKind] = useState<"" | "farmer" | "fpo">("");
  /** The taluk code a bill was numbered in, e.g. CHM out of Chamarajanagar. */
  const [code, setCode] = useState("");
  const [regions, setRegions] = useState<Region[]>([]);
  /** Buyer name or number, or the staff member who made the sale. Narrowed
   *  here, like the kind — the page already holds every sale it is showing. */
  const [query, setQuery] = useState("");
  /** How it was paid; "none" finds the sales where nobody recorded it. */
  const [payment, setPayment] = useState<"" | "cash" | "upi" | "none">("");
  /**
   * Products UNticked in the product filter. Kept as the ones left out rather
   * than the ones picked, so every product starts ticked, and a product that
   * first appears after a date change or a refresh comes in ticked too.
   */
  const [hiddenProducts, setHiddenProducts] = useState<Set<string>>(() => new Set());
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  /** Re-run whenever the agronomists or the dates change; Refresh in the top bar remounts the page instead. */
  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [s, a, r] = await Promise.all([
        api.listProductSales({
          agronomistId: whoKey || undefined,
          from: from || undefined,
          to: to || undefined,
        }),
        api.listAgronomists().catch(() => [] as Person[]),
        api.listRegions().catch(() => [] as Region[]),
      ]);
      setSales(s);
      setPersons(a);
      setRegions(r);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load field sales");
    } finally {
      setLoading(false);
    }
  }, [whoKey, from, to]);

  useEffect(() => {
    // Wrapped rather than called straight from the effect body: `load` sets
    // state on its first line, which the compiler lint reads as a cascading
    // render when it happens synchronously during the effect.
    const run = () => load();
    run();
  }, [load]);

  /**
   * Every product sold in the fetched sales, by name, with how many sales
   * carry it. Keyed by product id, so a renamed product or its pack sizes are
   * still one entry.
   */
  const productOptions = useMemo(() => {
    const byId = new Map<string, { name: string; sales: number }>();
    sales.forEach((s) => {
      new Set(s.items.map((i) => i.product || i.name)).forEach((id) => {
        const item = s.items.find((i) => (i.product || i.name) === id)!;
        const p = byId.get(id) ?? { name: item.name, sales: 0 };
        p.sales += 1;
        byId.set(id, p);
      });
    });
    return [...byId.entries()]
      .map(([value, p]) => ({ value, label: p.name, hint: `${p.sales} sale${p.sales === 1 ? "" : "s"}` }))
      .sort((a, b) => a.label.localeCompare(b.label));
  }, [sales]);

  const ALL_PRODUCTS = "__all__";
  const pickedProducts = productOptions.map((o) => o.value).filter((id) => !hiddenProducts.has(id));
  const allProductsPicked = pickedProducts.length === productOptions.length;
  /** What the dropdown shows ticked: "All products" row included when every product is. */
  const productValues = allProductsPicked ? [ALL_PRODUCTS, ...pickedProducts] : pickedProducts;

  const onProductsChange = (next: string[]) => {
    const ids = productOptions.map((o) => o.value);
    const allTicked = next.includes(ALL_PRODUCTS);
    if (allTicked && !allProductsPicked) {
      setHiddenProducts(new Set()); // "All products" ticked: everything
    } else if (!allTicked && allProductsPicked && ids.every((id) => next.includes(id))) {
      setHiddenProducts(new Set(ids)); // "All products" unticked: nothing, ready to tick a few
    } else {
      setHiddenProducts(new Set(ids.filter((id) => !next.includes(id))));
    }
  };
  const productsKey = [...hiddenProducts].sort().join(",");

  const rows = useMemo(() => {
    const q = query.trim().toLowerCase();
    const digits = q.replace(/\D/g, "");
    return sales.filter((s) => {
      const buyer = saleBuyer(s);
      if (buyerKind && buyer.kind !== buyerKind) return false;
      if (payment && (s.paymentMethod || "none") !== payment) return false;
      // A sale stays when any of its products is ticked.
      if (hiddenProducts.size && !s.items.some((i) => !hiddenProducts.has(i.product || i.name))) return false;
      /**
       * Matched against the bill's own number, not against where the agent
       * works today. An agronomist who moves taluk keeps their old sales under
       * the code those bills were actually issued in, which is what anybody
       * reconciling a paper run needs.
       */
      if (code) {
        const no = (s.invoiceNo ?? "").toUpperCase();
        // The code has to end where the digits begin, or a taluk coded CH
        // would swallow every bill belonging to CHM.
        const isRegional = /^ENP-([A-Z0-9]+?)\d*$/.exec(no);
        if (code === "__") {
          if (isRegional) return false;
        } else if (isRegional?.[1] !== code) {
          return false;
        }
      }
      if (!q) return true;
      // Name or number, whichever kind of buyer it was — searching "Rafk"
      // should find an FPO's sales as readily as a farmer's — or the staff
      // member who made the sale.
      return (
        buyer.name.toLowerCase().includes(q) ||
        (!!digits && buyer.mobile.replace(/\D/g, "").includes(digits)) ||
        staffOf(s).toLowerCase().includes(q)
      );
    });
  }, [sales, buyerKind, payment, code, query, hiddenProducts]);

  // One line per sale now (the bill opens in a popup), so 20 to a page. Totals
  // and the Excel export still cover every matching sale, not just this page.
  const { pageItems, pager } = usePaged(
    rows,
    20,
    `${whoKey}|${from}|${to}|${buyerKind}|${payment}|${code}|${query}|${productsKey}`
  );

  /** How the fetched sales were paid, so each option carries its count. */
  const payments = useMemo(() => {
    const out = { cash: 0, upi: 0, none: 0 };
    sales.forEach((s) => (out[s.paymentMethod || "none"] += 1));
    return out;
  }, [sales]);

  /**
   * How many of the fetched sales sit under each code, so the dropdown says so
   * rather than making somebody pick one to find out.
   */
  const codeCounts = useMemo(() => {
    const out: Record<string, number> = { __: 0 };
    sales.forEach((s) => {
      const no = (s.invoiceNo ?? "").toUpperCase();
      const m = no.match(/^ENP-([A-Z0-9]+?)\d*$/);
      if (m) out[m[1]] = (out[m[1]] ?? 0) + 1;
      else out.__ += 1;
    });
    return out;
  }, [sales]);

  /** How the fetched set splits, so each option can carry its own count. */
  const kinds = useMemo(
    () => ({
      farmer: sales.filter((s) => saleBuyer(s).kind === "farmer").length,
      fpo: sales.filter((s) => saleBuyer(s).kind === "fpo").length,
    }),
    [sales]
  );

  // Headline numbers for whatever filter is currently applied.
  const stats = useMemo(() => {
    const revenue = rows.reduce((s, x) => s + (x.total ?? 0), 0);
    const units = rows.reduce((s, x) => s + x.items.reduce((n, i) => n + i.qty, 0), 0);
    const lines = rows.reduce((s, x) => s + x.items.length, 0);
    const complete = rows.reduce(
      (s, x) => s + x.items.filter((i) => i.beforePhotoUrl && i.afterPhotoUrl).length,
      0
    );
    // Only count an after-photo as missing once its waiting period has elapsed;
    // before that it is simply not due yet, which is not a failure.
    const overdue = rows.reduce((s, x) => {
      const due = x.afterDueAt ? new Date(x.afterDueAt).getTime() : 0;
      if (due > nowMs) return s;
      return s + x.items.filter((i) => !i.afterPhotoUrl).length;
    }, 0);
    /**
     * Everything taken off the list price — the per-product discounts plus the
     * basket-wide ones. Worth its own figure: it is the difference between what
     * the catalogue says and what the company actually collected, and until now
     * nothing on this page showed it at all.
     */
    const discounts = rows.reduce((n, x) => {
      const lines = x.items.reduce((m, i) => m + (i.discountAmount ?? 0), 0);
      return n + lines + (x.discountAmount ?? 0);
    }, 0);
    return { revenue, units, lines, complete, overdue, discounts };
  }, [rows, nowMs]);

  return (
    <div className="space-y-4">
      {/* Search and filters on the second line of the bar under the top bar,
          the same place as on the Farmers tab - somebody who has learned to
          filter farmers should not have to learn a second arrangement here.
          The bar's one Clear filter clears the dates itself, then calls this. */}
      <ScreenFilters
        onClear={
          who.length || buyerKind || payment || code || query || hiddenProducts.size > 0
            ? () => {
                setWho([]);
                setHiddenProducts(new Set());
                setBuyerKind("");
                setPayment("");
                setCode("");
                setQuery("");
              }
            : undefined
        }
      >
        <div className="filter-field wide">
          <span className="filter-label">Search</span>
          <div className="relative">
            <Search size={14} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-zinc-400" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              maxLength={60}
              placeholder="Farmer, FPO, number or staff"
              aria-label="Search"
              className="h-9 w-full rounded-lg border border-zinc-300 bg-white pl-8 pr-3 text-sm outline-none transition focus:border-brand-500 focus:ring-2 focus:ring-brand-500/20 dark:border-zinc-700 dark:bg-zinc-900"
            />
          </div>
        </div>

        <div className="filter-field">
          <span className="filter-label">Payment</span>
          <Select
            aria-label="Payment method"
            value={payment}
            onChange={(e) => setPayment(e.target.value as "" | "cash" | "upi" | "none")}
            className="w-full"
          >
            <option value="">All ({sales.length})</option>
            <option value="cash">Cash ({payments.cash})</option>
            <option value="upi">UPI ({payments.upi})</option>
            <option value="none">Not recorded ({payments.none})</option>
          </Select>
        </div>

        <div className="filter-field">
          <span className="filter-label">Sold to</span>
          <Select
            aria-label="Sold to"
            value={buyerKind}
            onChange={(e) => setBuyerKind(e.target.value as "" | "farmer" | "fpo")}
            className="w-full"
          >
            <option value="">All ({sales.length})</option>
            <option value="farmer">Farmers ({kinds.farmer})</option>
            <option value="fpo">FPOs ({kinds.fpo})</option>
          </Select>
        </div>

        <div className="filter-field">
          <span className="filter-label">Code</span>
          <Select aria-label="Code" value={code} onChange={(e) => setCode(e.target.value)} className="w-full">
            <option value="">All</option>
            {regions.map((r) => (
              <option key={r._id} value={r.code}>
                ENP-{r.code} · {r.taluk} ({codeCounts[r.code] ?? 0})
              </option>
            ))}
            {/* The sales numbered before the taluk series existed still have to
                be findable, and they are the ones an office is most likely to
                be chasing. */}
            <option value="__">Older numbering ({codeCounts.__ ?? 0})</option>
          </Select>
        </div>

        <div className="filter-field wide">
          <span className="filter-label">Products</span>
          <Dropdown
            aria-label="Products"
            multiple
            isSearch
            searchPlaceholder="Search products"
            placeholder="No products"
            emptyText="No product sold in these sales"
            options={
              productOptions.length
                ? [{ value: ALL_PRODUCTS, label: "All products", hint: `${productOptions.length}` }, ...productOptions]
                : []
            }
            values={productValues}
            onValuesChange={onProductsChange}
            className="w-full"
          />
        </div>

        <div className="filter-field wide">
          <span className="filter-label">Agronomist</span>
          <AgronomistMultiSelect agronomists={agronomists} value={who} onChange={setWho} allLabel="All" />
        </div>

        <div className="filter-field w-fit">
          <span className="filter-label invisible" aria-hidden>
            Export
          </span>
          <ExcelExport id="field-sales" fileName="field-sales" columns={SALE_COLUMNS} rows={() => saleLines(rows)} compact />
        </div>
      </ScreenFilters>

      {/* Totals for the current filter. No money figures for a Telecaller. */}
      <div className={`grid grid-cols-2 gap-3 sm:grid-cols-3 ${isTelecaller ? "lg:grid-cols-4" : "lg:grid-cols-6"}`}>
        {[
          ...(isTelecaller
            ? []
            : [
                { label: "Revenue", value: money(stats.revenue) },
                { label: "Discounts given", value: money(stats.discounts) },
              ]),
          { label: "Sales", value: String(rows.length) },
          { label: "Units given", value: String(stats.units) },
          { label: "Both photos", value: `${stats.complete}/${stats.lines}` },
          {
            label: "After photo overdue",
            value: String(stats.overdue),
            alert: stats.overdue > 0,
          },
        ].map((s) => (
          <div
            key={s.label}
            className="min-w-0 rounded-xl border border-zinc-200 bg-white p-3 dark:border-zinc-800 dark:bg-zinc-950"
          >
            <div className="text-xs uppercase tracking-wide text-zinc-500">{s.label}</div>
            <div className={`mt-1 break-words text-lg font-semibold tabular-nums sm:text-xl${s.alert ? " text-red-600" : ""}`}>
              {s.value}
            </div>
          </div>
        ))}
      </div>

      {callError && (
        <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-950/40 dark:text-red-300">{callError}</p>
      )}

      {loading ? (
        <LoadingBlock />
      ) : error ? (
        <p className="text-red-600">{error}</p>
      ) : rows.length === 0 ? (
        <p className="text-sm text-zinc-500">
          {sales.length === 0
            ? "No field sales yet. They appear when an agronomist gives a product to a farmer or an FPO in the app."
            : `No sales to ${buyerKind === "fpo" ? "FPOs" : "farmers"} match these filters.`}
        </p>
      ) : (
        /* One line per sale, every column on it; a narrow screen scrolls the
           table sideways. Clicking a row opens the sale in full (the bill,
           each product's proof photos) in a popup. */
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              {/* Bill no. pinned left; Bill and Total pinned right - the rest
                  scrolls between them. Total has a fixed width: Bill is pinned
                  that far from the edge (--pin-offset). */}
              <tr>
                <th className="pin-left pin-edge">Bill no.</th>
                <th>Staff (sold by)</th>
                <th>Given to (farmer)</th>
                <th>Date</th>
                <th>Crop</th>
                <th>Products</th>
                <th className="num">Units</th>
                <th>Payment</th>
                <th>Photos</th>
                <th className="num">Discount</th>
                <th className={`pin-right pin-edge ${isTelecaller ? BILL_COL_BESIDE_CALL : BILL_COL}`}>Bill</th>
                <th className={`num pin-right ${TOTAL_COL} ${isTelecaller ? TOTAL_COL_BESIDE_CALL : ""}`}>Total</th>
                {isTelecaller && <th className={`pin-right text-center ${CALL_COL}`}>Call</th>}
              </tr>
            </thead>
            <tbody>
              {pageItems.map((s) => {
                const buyer = saleBuyer(s);
                const units = s.items.reduce((n, i) => n + i.qty, 0);
                const both = s.items.filter((i) => i.beforePhotoUrl && i.afterPhotoUrl).length;
                // Only an after-photo past its wait counts as missing.
                const due = s.afterDueAt ? new Date(s.afterDueAt).getTime() : 0;
                const overdue = s.items.some((i) => !i.afterPhotoUrl) && due <= nowMs;
                const off = discountOf(s);
                const names = s.items.map((i) => i.name);
                return (
                  <tr key={s._id} aria-label={`Open sale to ${buyer.name}`} {...rowLink(() => setOpen(s))}>
                    <td className="pin-left pin-edge whitespace-nowrap font-mono text-xs font-medium text-zinc-700 dark:text-zinc-200">
                      {s.invoiceNo || "—"}
                    </td>
                    <td className="whitespace-nowrap">{staffOf(s) || "—"}</td>
                    <td>
                      <div className="flex items-center gap-1.5 whitespace-nowrap font-medium">
                        {buyer.name}
                        {buyer.kind === "fpo" ? (
                          <span className="rounded-full bg-amber-100 px-1.5 py-0.5 text-[10px] font-bold text-amber-800 dark:bg-amber-950/50 dark:text-amber-300">
                            FPO
                          </span>
                        ) : null}
                        <LateEntryTag sale={s} />
                      </div>
                      {buyer.mobile ? <div className="text-xs text-zinc-500">{buyer.mobile}</div> : null}
                    </td>
                    <td className="whitespace-nowrap">
                      {/* No time on an old sale: the hour stored with it is ours. */}
                      <div className="font-medium">{isLateEntry(s) ? fmtDay(s.soldAt) : fmtTime(s.soldAt)}</div>
                    </td>
                    <td className="whitespace-nowrap">{s.cropName || "—"}</td>
                    <td className="max-w-64">
                      {/* The first two by name; the rest are in the popup. */}
                      <div className="truncate" title={names.join(", ")}>
                        {names.slice(0, 2).join(", ")}
                        {names.length > 2 ? <span className="text-zinc-500"> +{names.length - 2} more</span> : null}
                      </div>
                    </td>
                    <td className="num">{units}</td>
                    <td>
                      <div className="flex items-center gap-1.5 whitespace-nowrap">
                        <PaymentPill method={s.paymentMethod} />
                        {s.paymentProofUrl ? (
                          <span title="Payment proof attached" className="text-emerald-600 dark:text-emerald-400">
                            <CheckCircle2 size={14} />
                          </span>
                        ) : null}
                      </div>
                    </td>
                    <td className="whitespace-nowrap">
                      <span className={overdue ? "font-medium text-red-600" : "text-zinc-600 dark:text-zinc-300"}>
                        {both}/{s.items.length}
                      </span>
                      {overdue ? <span className="ml-1.5 text-[11px] font-semibold text-red-600">Overdue</span> : null}
                    </td>
                    <td className="num text-red-600">{off > 0 ? `− ${money(off)}` : <span className="text-zinc-400">—</span>}</td>
                    {/* The bill straight from the list; the row's click is not set off by it. */}
                    <td
                      onClick={(e) => e.stopPropagation()}
                      className={`pin-right pin-edge whitespace-nowrap ${isTelecaller ? BILL_COL_BESIDE_CALL : BILL_COL}`}
                    >
                      <a
                        href={`${api.saleInvoicePdfUrl(s._id)}?view=1`}
                        target="_blank"
                        rel="noreferrer"
                        title="Open bill (PDF)"
                        className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium text-zinc-600 hover:bg-zinc-100 hover:text-zinc-900 dark:text-zinc-300 dark:hover:bg-zinc-900"
                      >
                        <Download size={13} /> Bill
                      </a>
                    </td>
                    <td className={`num pin-right font-semibold text-brand-600 ${TOTAL_COL} ${isTelecaller ? TOTAL_COL_BESIDE_CALL : ""}`}>
                      {money(s.total)}
                    </td>
                    {isTelecaller && (
                      // The row's click (open the sale) is not set off by the button.
                      <td onClick={(e) => e.stopPropagation()} className={`pin-right text-center ${CALL_COL}`}>
                        {mayCall ? (
                        <button
                          type="button"
                          onClick={() => callBuyer(s)}
                          disabled={callingId === s._id || buyer.kind !== "farmer" || !buyer.id}
                          title={
                            buyer.kind !== "farmer"
                              ? "Calling an FPO from here is not set up yet"
                              : !buyer.id
                                ? "This farmer's record was deleted"
                                : `Call ${buyer.name}`
                          }
                          className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500 px-3 py-1.5 text-sm font-medium text-white hover:bg-emerald-600 disabled:cursor-not-allowed disabled:opacity-40"
                        >
                          {callingId === s._id ? <Loader label="" size={14} /> : <Phone size={14} />} Call
                        </button>
                        ) : (
                          <span className="text-xs text-zinc-400" title="Needs Call button on Roles & Access">
                            No call access
                          </span>
                        )}
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {!loading && !error && <Pagination {...pager} noun="sales" />}

      {open && (
        <SaleDetailDialog
          sale={open}
          onClose={closeDetail}
          onEdit={perm.edit ? () => editSale(open) : undefined}
          onDelete={perm.delete ? () => deleteSale(open) : undefined}
          deleting={deletingId === open._id}
        />
      )}

      {activeCall && <TeleCallDialog call={activeCall} onClose={() => setActiveCall(null)} />}

      {/* The corrected sale comes back from the server, so the row redraws with
          the figures the server computed - not with what the dialog guessed. */}
      {editing && (
        <EditSaleDialog
          sale={editing}
          onClose={() => setEditing(null)}
          onSaved={(updated) => {
            setSales((rows) => rows.map((r) => (r._id === updated._id ? { ...r, ...updated } : r)));
            setEditing(null);
          }}
        />
      )}
    </div>
  );
}
