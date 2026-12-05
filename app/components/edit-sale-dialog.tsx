"use client";

import { Plus, Save, Trash2, X } from "lucide-react";
import { useEffect, useMemo, useState } from "react";

import { api, type Fpo, type Person, type Product, type ProductSale } from "../lib/api";
import { Select } from "./ui";
import { asDecimal, asNote, asShortText, LIMITS, numberError } from "../lib/validation";
import { useFieldErrors } from "../lib/use-field-errors";
import { FieldError } from "./field-error";

/** A small number input's border: red while its field has an error. */
const numBorder = (bad: unknown) =>
  bad ? "rounded-lg border border-red-500 bg-transparent px-2 py-1" : "rounded-lg border border-zinc-300 bg-transparent px-2 py-1 dark:border-zinc-700";

const round2 = (n: number) => Math.round(n * 100) / 100;
/**
 * GST on farm inputs is 5%, already inside every price — the figure on a product
 * is what the farmer pays. The taxable value is worked backwards out of it, the
 * same way the row behind this dialog and the printed bill do.
 */
const taxableOf = (inclusive: number) => round2(inclusive / 1.05);
const money = (n: number) =>
  `₹${(n ?? 0).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

type Line = {
  productId: string;
  /** Which pack size, on a product that has them. Null otherwise. */
  variantId: string | null;
  name: string;
  qty: string;
  unitPrice: string;
  discount: string;
  discountType: "rs" | "pct";
  /** Whether this line already carries a handover photo, which an edit keeps. */
  hasPhoto: boolean;
};

/**
 * Everything that can be put on a line: a product sold in one size is one
 * option, a product with sizes is one option per size. The office picks from
 * these the same way the agronomist does in the field.
 */
type Offer = { key: string; productId: string; variantId: string | null; name: string; price: number };

const offerKey = (productId: string, variantId: string | null | undefined) =>
  `${productId}|${variantId ?? ""}`;

function offersOf(catalog: Product[]): Offer[] {
  return catalog.flatMap((p): Offer[] =>
    p.variants && p.variants.length > 0
      ? p.variants.map((v) => ({
          key: offerKey(p._id, v._id),
          productId: p._id,
          variantId: v._id,
          name: `${p.name} — ${v.label}`,
          price: v.price,
        }))
      : [{ key: offerKey(p._id, null), productId: p._id, variantId: null, name: p.name, price: p.price }]
  );
}

/** One line of the totals ladder. */
function Line({ label, value, tone }: { label: string; value: string; tone?: string }) {
  return (
    <div className="flex items-center justify-between gap-6">
      <span className="text-zinc-500">{label}</span>
      <span className={`tabular-nums ${tone ?? ""}`}>{value}</span>
    </div>
  );
}

/** The day of a sale, as an <input type="date"> wants it — in local time. */
function asInputDate(iso: string) {
  const d = new Date(iso);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/** The time of day for an <input type="time">, in local time: "14:49". */
function asInputTime(iso: string) {
  const d = new Date(iso);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${p(d.getHours())}:${p(d.getMinutes())}`;
}

/**
 * Correcting a sale the office has found a mistake in.
 *
 * Everything on the bill can be changed here — who bought, who sold, the crop,
 * the products, the prices, the discounts, the date, the note, and the invoice
 * number itself.
 *
 * Changing the number is called out on screen, because it is the one correction
 * the farmer cannot see from their own copy: their paper still reads the old
 * one. The handover photographs are the exception that stays — they are what
 * somebody saw in a field, and cannot honestly be swapped from a desk.
 *
 * The running total is a preview, not the answer. The server recomputes every
 * figure from the quantities, prices and discounts sent to it, which is why the
 * dialog closes on the sale the server returns.
 */
export function EditSaleDialog({
  sale,
  onClose,
  onSaved,
}: {
  sale: ProductSale;
  onClose: () => void;
  onSaved: (updated: ProductSale) => void;
}) {
  const [catalog, setCatalog] = useState<Product[]>([]);
  const [farmers, setFarmers] = useState<Person[]>([]);
  const [fpos, setFpos] = useState<Fpo[]>([]);
  const [agronomists, setAgronomists] = useState<Person[]>([]);

  const startedAsFpo = !!(sale.fpo?._id || sale.fpoName);
  const [buyerKind, setBuyerKind] = useState<"farmer" | "fpo">(startedAsFpo ? "fpo" : "farmer");
  const [farmerId, setFarmerId] = useState(sale.farmer?._id ?? "");
  const [fpoId, setFpoId] = useState(sale.fpo?._id ?? "");
  const [agronomistId, setAgronomistId] = useState(sale.agronomist?._id ?? "");
  const [cropName, setCropName] = useState(sale.cropName ?? "");
  const [invoiceNo, setInvoiceNo] = useState(sale.invoiceNo ?? "");

  const [lines, setLines] = useState<Line[]>(() =>
    sale.items.map((it) => ({
      productId: it.product,
      variantId: it.variant ?? null,
      name: [it.name, it.unit].filter(Boolean).join(" — "),
      qty: String(it.qty ?? 1),
      unitPrice: String(it.unitPrice ?? 0),
      discount: it.discount ? String(it.discount) : "",
      discountType: it.discountType === "pct" ? "pct" : "rs",
      hasPhoto: !!it.beforePhotoUrl,
    }))
  );
  const [basketOff, setBasketOff] = useState(sale.discount ? String(sale.discount) : "");
  const [basketOffType, setBasketOffType] = useState<"rs" | "pct">(
    sale.discountType === "pct" ? "pct" : "rs"
  );
  /** Courier / packaging / other charges, in rupees, GST-inclusive. */
  const [charges, setCharges] = useState(sale.otherCharges ? String(sale.otherCharges) : "");
  const [soldAt, setSoldAt] = useState(asInputDate(sale.soldAt));
  const [soldTime, setSoldTime] = useState(asInputTime(sale.soldAt));
  /** Touched at all? Untouched, the sale keeps its exact recorded time. */
  const whenChanged = soldAt !== asInputDate(sale.soldAt) || soldTime !== asInputTime(sale.soldAt);
  const [notes, setNotes] = useState(sale.notes ?? "");
  const [reason, setReason] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Field messages, shown in red under each field. Line fields are keyed by row: q0, r0, d0…
  const { errors, check, clear, setErrors } = useFieldErrors<string>();

  useEffect(() => {
    api.listProducts().then(setCatalog).catch(() => setCatalog([]));
    api.listAgronomists().then(setAgronomists).catch(() => setAgronomists([]));
    // A page each: enough to find anyone by scrolling the select, and the sale's
    // own buyer is added below whether or not they land in it.
    api
      .listFarmersPage({ page: 1, limit: 500 })
      .then((r) => setFarmers(r.items))
      .catch(() => setFarmers([]));
    api
      .listFposPage({ page: 1, limit: 500 })
      .then((r) => setFpos(r.items))
      .catch(() => setFpos([]));
  }, []);

  /**
   * Whether a line carries 5% GST, decided the way the server decides it: a
   * line the sale already had keeps the GST it was billed with (older lines,
   * with no flag, were billed with it); a new one takes the product's switch.
   */
  const gstOf = useMemo(() => {
    const had = new Map(sale.items.map((it) => [offerKey(it.product, it.variant), it.gst !== false]));
    const switched = new Map(catalog.map((p) => [p._id, !!p.gstEnabled]));
    return (l: Line) => had.get(offerKey(l.productId, l.variantId)) ?? switched.get(l.productId) ?? false;
  }, [sale.items, catalog]);

  const preview = useMemo(() => {
    const rows = lines.map((l) => {
      const gross = round2((Number(l.qty) || 0) * (Number(l.unitPrice) || 0));
      const entered = Math.max(0, Number(l.discount) || 0);
      const off = Math.min(gross, round2(l.discountType === "pct" ? (gross * entered) / 100 : entered));
      return { gross, off, net: round2(gross - off), gst: gstOf(l) };
    });
    const subtotal = round2(rows.reduce((n, r) => n + r.net, 0));
    const taxedSubtotal = round2(rows.filter((r) => r.gst).reduce((n, r) => n + r.net, 0));
    const enteredBasket = Math.max(0, Number(basketOff) || 0);
    const basket = Math.min(
      subtotal,
      round2(basketOffType === "pct" ? (subtotal * enteredBasket) / 100 : enteredBasket)
    );
    // On after the discount, the same place the server adds it, so a
    // percentage off is off the products alone.
    const extra = Math.max(0, round2(Number(charges) || 0));
    const goods = round2(subtotal - basket);
    const total = round2(goods + extra);

    /**
     * The same ladder the sale's own row shows, so nobody has to hold two
     * different pictures of one bill in their head while editing it.
     *
     * The discount is taken as the gap between the two taxable figures rather
     * than divided out on its own: both agree to the paisa almost always, but
     * only this way is Subtotal − discount guaranteed to land exactly on the
     * taxable value with no crumb left on screen.
     */
    // Products at 5%, the courier at 18% — two groups, each split on its own.
    // Only the GST lines' share of the products is taxed; the basket discount
    // comes off both shares in proportion to what each was worth.
    const taxedGoods = subtotal > 0 ? round2((goods * taxedSubtotal) / subtotal) : 0;
    const gstTaxable = taxableOf(taxedGoods);
    const goodsTaxable = round2(gstTaxable + goods - taxedGoods);
    const cgst = round2(gstTaxable * 0.025);
    const subtotalEx = round2(taxableOf(taxedSubtotal) + subtotal - taxedSubtotal);
    const chargesEx = round2(extra / 1.18);
    const cgst18 = round2(chargesEx * 0.09);
    return {
      rows,
      subtotal,
      basket,
      total,
      subtotalEx,
      chargesEx,
      basketEx: round2(subtotalEx - goodsTaxable),
      taxable: round2(goodsTaxable + chargesEx),
      hasGoodsGst: taxedGoods > 0,
      cgst,
      sgst: round2(taxedGoods - gstTaxable - cgst),
      cgst18,
      sgst18: round2(extra - chargesEx - cgst18),
    };
  }, [lines, basketOff, basketOffType, charges, gstOf]);

  const set = (i: number, patch: Partial<Line>) =>
    setLines((ls) => ls.map((l, n) => (n === i ? { ...l, ...patch } : l)));

  const offers = offersOf(catalog);

  const addLine = () => {
    const first = offers[0];
    if (!first) return;
    setLines((ls) => [
      ...ls,
      {
        productId: first.productId,
        variantId: first.variantId,
        name: first.name,
        qty: "1",
        unitPrice: String(first.price ?? 0),
        discount: "",
        discountType: "rs",
        hasPhoto: false,
      },
    ]);
  };

  const save = async () => {
    if (!lines.length) {
      setError("A sale needs at least one product.");
      return;
    }
    const checks: Record<string, string | null> = {
      buyer:
        buyerKind === "farmer" && !farmerId
          ? "Choose the farmer this sale went to."
          : buyerKind === "fpo" && !fpoId
            ? "Choose the FPO this sale went to."
            : null,
      charges: numberError(charges, { required: false, allowZero: true, label: "courier / other charges", max: 10000000 }),
      basketOff: numberError(basketOff, {
        required: false,
        allowZero: true,
        label: "basket discount",
        max: basketOffType === "pct" ? 100 : undefined,
      }),
    };
    for (const [n, l] of lines.entries()) {
      const gross = (Number(l.qty) || 0) * (Number(l.unitPrice) || 0);
      checks[`q${n}`] = numberError(l.qty, { label: "quantity", max: 100000 });
      checks[`r${n}`] = numberError(l.unitPrice, { label: "rate", allowZero: true, max: 10000000 });
      checks[`d${n}`] = numberError(l.discount, {
        required: false,
        allowZero: true,
        label: "discount",
        max: l.discountType === "pct" ? 100 : Math.max(0, Math.round(gross * 100) / 100),
      });
    }
    if (!check(checks)) {
      setError(null);
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const updated = await api.updateProductSale(sale._id, {
        items: lines.map((l) => ({
          productId: l.productId,
          variantId: l.variantId,
          qty: Number(l.qty) || 0,
          unitPrice: Number(l.unitPrice) || 0,
          discount: Math.max(0, Number(l.discount) || 0),
          discountType: l.discountType,
        })),
        discount: Math.max(0, Number(basketOff) || 0),
        discountType: basketOffType,
        otherCharges: Math.max(0, Number(charges) || 0),
        // One buyer, never both — the server refuses a request carrying two.
        farmerId: buyerKind === "farmer" ? farmerId : null,
        fpoId: buyerKind === "fpo" ? fpoId : null,
        agronomistId: agronomistId || undefined,
        invoiceNo,
        cropName,
        notes,
        // Sent only when the date or time was changed. It used to be sent on
        // every save as the day at 12:00, which wiped the real time of every
        // sale anyone corrected - each one then read "12:00 pm".
        ...(whenChanged ? { soldAt: new Date(`${soldAt}T${soldTime || "12:00"}:00`).toISOString() } : {}),
        reason: reason.trim(),
      });
      onSaved(updated);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not save the changes.");
    } finally {
      setSaving(false);
    }
  };

  const field = "w-full rounded-lg border border-zinc-300 bg-transparent px-3 py-2 text-sm dark:border-zinc-700";
  const label = "mb-1 block text-xs font-medium text-zinc-500";

  return (
    <div className="modal-backdrop">
      <div className="modal-panel sm:max-w-3xl">
        <div className="flex items-start justify-between gap-3 border-b border-zinc-100 px-4 py-4 sm:px-5 dark:border-zinc-900">
          <div className="min-w-0">
            <h2 className="text-lg font-semibold">Edit sale</h2>
            <p className="mt-0.5 text-xs text-zinc-500">
              recorded {new Date(sale.createdAt).toLocaleDateString()} · the handover photos stay as
              they are
            </p>
          </div>
          <button onClick={onClose} className="shrink-0 rounded-lg p-1 text-zinc-500 hover:bg-zinc-100 dark:hover:bg-zinc-900">
            <X size={18} />
          </button>
        </div>

        <div className="space-y-4 px-4 py-4 sm:px-5">
          {/* Who bought, who sold, and what it was for. */}
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <span className={label}>Sold to</span>
              <div className="flex gap-2">
                <Select
                  value={buyerKind}
                  onChange={(e) => {
                    setBuyerKind(e.target.value as "farmer" | "fpo");
                    clear("buyer");
                  }}
                  className="w-auto shrink-0 rounded-lg border border-zinc-300 bg-transparent px-2 py-2 text-sm dark:border-zinc-700"
                >
                  <option value="farmer">Farmer</option>
                  <option value="fpo">FPO</option>
                </Select>
                {buyerKind === "farmer" ? (
                  <Select
                    value={farmerId}
                    onChange={(e) => {
                      setFarmerId(e.target.value);
                      clear("buyer");
                    }}
                    className={`${field} min-w-0`}
                  >
                    <option value="">Choose a farmer…</option>
                    {/* The sale's own buyer first, in case they are not on the
                        page of farmers that was loaded. */}
                    {sale.farmer?._id && !farmers.some((f) => f._id === sale.farmer?._id) && (
                      <option value={sale.farmer._id}>{sale.farmer.name} (current)</option>
                    )}
                    {farmers.map((f) => (
                      <option key={f._id} value={f._id}>
                        {f.name} · {f.mobile}
                      </option>
                    ))}
                  </Select>
                ) : (
                  <Select
                    value={fpoId}
                    onChange={(e) => {
                      setFpoId(e.target.value);
                      clear("buyer");
                    }}
                    className={`${field} min-w-0`}
                  >
                    <option value="">Choose an FPO…</option>
                    {sale.fpo?._id && !fpos.some((f) => f._id === sale.fpo?._id) && (
                      <option value={sale.fpo._id}>{sale.fpo.name} (current)</option>
                    )}
                    {fpos.map((f) => (
                      <option key={f._id} value={f._id}>
                        {f.name} · {f.mobile}
                      </option>
                    ))}
                  </Select>
                )}
              </div>
              <FieldError message={errors.buyer} />
            </div>

            <label className="text-sm">
              <span className={label}>Sold by</span>
              <Select
                value={agronomistId}
                onChange={(e) => setAgronomistId(e.target.value)}
                className={field}
              >
                <option value="">{sale.agronomistName || "Unchanged"}</option>
                {agronomists.map((a) => (
                  <option key={a._id} value={a._id}>
                    {a.name} · {a.mobile}
                  </option>
                ))}
              </Select>
            </label>

            <label className="text-sm">
              <span className={label}>Date & time of sale</span>
              <span className="flex gap-2">
                <input type="date" value={soldAt} onChange={(e) => setSoldAt(e.target.value)} className={field} />
                <input
                  type="time"
                  value={soldTime}
                  onChange={(e) => setSoldTime(e.target.value)}
                  aria-label="Time of sale"
                  className={`${field} max-w-32`}
                />
              </span>
            </label>

            {/* Editable, but not lightly: the farmer's copy still reads the old
                number, so the change is written into the trail by name. */}
            <label className="text-sm">
              <span className={label}>Invoice number</span>
              <input
                value={invoiceNo}
                onChange={(e) => setInvoiceNo(e.target.value.toUpperCase().replace(/[^A-Z0-9/-]/g, "").slice(0, 30))}
                maxLength={30}
                placeholder="ENP-GOK01"
                className={`${field} font-mono`}
              />
              {invoiceNo !== (sale.invoiceNo ?? "") && (
                <span className="mt-1 block text-[11px] text-amber-600 dark:text-amber-400">
                  The farmer&apos;s copy still reads {sale.invoiceNo || "no number"}
                </span>
              )}
            </label>

            <label className="text-sm">
              <span className={label}>Crop</span>
              <input
                value={cropName}
                onChange={(e) => setCropName(asShortText(e.target.value))}
                maxLength={LIMITS.shortText}
                placeholder="Optional"
                className={field}
              />
            </label>
          </div>

          <div className="scroll-thin overflow-x-auto rounded-lg border border-zinc-200 dark:border-zinc-800">
            <table className="data-table compact">
              <thead>
                <tr>
                  <th>Product</th>
                  <th>Qty</th>
                  <th>Rate</th>
                  <th>Discount</th>
                  <th className="num">Amount</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {lines.map((l, i) => (
                  <tr key={i}>
                    <td>
                      <Select
                        value={offerKey(l.productId, l.variantId)}
                        onChange={(e) => {
                          const o = offers.find((x) => x.key === e.target.value);
                          if (!o) return;
                          set(i, {
                            productId: o.productId,
                            variantId: o.variantId,
                            name: o.name,
                            unitPrice: String(o.price ?? 0),
                          });
                        }}
                        className="w-44 rounded-lg border border-zinc-300 bg-transparent px-2 py-1 sm:w-52 dark:border-zinc-700"
                      >
                        {/* The sale's own product (and size) stays selectable
                            even if it has since been removed from the catalogue. */}
                        {!offers.some((o) => o.key === offerKey(l.productId, l.variantId)) && (
                          <option value={offerKey(l.productId, l.variantId)}>{l.name}</option>
                        )}
                        {offers.map((o) => (
                          <option key={o.key} value={o.key}>
                            {o.name}
                          </option>
                        ))}
                      </Select>
                      {l.hasPhoto && <div className="mt-1 text-[11px] text-zinc-400">handover photo kept</div>}
                    </td>
                    <td>
                      <input
                        value={l.qty}
                        onChange={(e) => {
                          set(i, { qty: asDecimal(e.target.value, { int: 6, dp: 2 }) });
                          clear(`q${i}`);
                        }}
                        inputMode="decimal"
                        aria-invalid={!!errors[`q${i}`]}
                        className={`w-16 ${numBorder(errors[`q${i}`])}`}
                      />
                      <FieldError message={errors[`q${i}`]} />
                    </td>
                    <td>
                      <input
                        value={l.unitPrice}
                        onChange={(e) => {
                          set(i, { unitPrice: asDecimal(e.target.value, { int: 8, dp: 2 }) });
                          clear(`r${i}`);
                        }}
                        inputMode="decimal"
                        aria-invalid={!!errors[`r${i}`]}
                        className={`w-24 ${numBorder(errors[`r${i}`])}`}
                      />
                      <FieldError message={errors[`r${i}`]} />
                    </td>
                    <td>
                      <div className="flex items-center gap-1">
                        <input
                          value={l.discount}
                          onChange={(e) => {
                            set(i, { discount: asDecimal(e.target.value, { int: l.discountType === "pct" ? 3 : 8, dp: 2 }) });
                            clear(`d${i}`);
                          }}
                          placeholder="0"
                          inputMode="decimal"
                          aria-invalid={!!errors[`d${i}`]}
                          className={`w-16 ${numBorder(errors[`d${i}`])}`}
                        />
                        <Select
                          value={l.discountType}
                          onChange={(e) => set(i, { discountType: e.target.value as "rs" | "pct" })}
                          className="h-8 w-auto rounded-lg border border-zinc-300 bg-transparent px-1.5 py-1 dark:border-zinc-700"
                        >
                          <option value="rs">₹</option>
                          <option value="pct">%</option>
                        </Select>
                      </div>
                      <FieldError message={errors[`d${i}`]} />
                    </td>
                    <td className="num">{money(preview.rows[i]?.net ?? 0)}</td>
                    <td className="text-right">
                      <button
                        onClick={() => {
                          setLines((ls) => ls.filter((_, n) => n !== i));
                          // Row keys shift when a line goes; stale messages would land on the wrong row.
                          setErrors({});
                        }}
                        className="rounded-lg p-1 text-zinc-400 hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-950/40"
                        aria-label={`Remove ${l.name}`}
                      >
                        <Trash2 size={15} />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <button
            onClick={addLine}
            disabled={!catalog.length}
            className="inline-flex items-center gap-1 rounded-lg border border-zinc-300 px-2.5 py-1.5 text-xs font-medium hover:bg-zinc-100 disabled:opacity-50 dark:border-zinc-700 dark:hover:bg-zinc-900"
          >
            <Plus size={14} /> Add product
          </button>

          <div className="flex flex-wrap items-end justify-between gap-4 rounded-lg bg-zinc-50 p-3 dark:bg-zinc-900/50">
            <div className="flex flex-wrap gap-4">
            <label className="text-sm">
              <span className={label}>Courier / other charges (₹)</span>
              <input
                value={charges}
                onChange={(e) => {
                  setCharges(asDecimal(e.target.value, { int: 8, dp: 2 }));
                  clear("charges");
                }}
                placeholder="0"
                inputMode="decimal"
                aria-invalid={!!errors.charges}
                className={`w-24 ${numBorder(errors.charges)}`}
              />
              <FieldError message={errors.charges} />
            </label>
            <label className="text-sm">
              <span className={label}>Discount on the whole basket</span>
              <div className="flex items-center gap-1">
                <input
                  value={basketOff}
                  onChange={(e) => {
                    setBasketOff(asDecimal(e.target.value, { int: basketOffType === "pct" ? 3 : 8, dp: 2 }));
                    clear("basketOff");
                  }}
                  placeholder="0"
                  inputMode="decimal"
                  aria-invalid={!!errors.basketOff}
                  className={`w-24 ${numBorder(errors.basketOff)}`}
                />
                <Select
                  value={basketOffType}
                  onChange={(e) => setBasketOffType(e.target.value as "rs" | "pct")}
                  className="h-8 w-auto rounded-lg border border-zinc-300 bg-transparent px-1.5 py-1 dark:border-zinc-700"
                >
                  <option value="rs">₹</option>
                  <option value="pct">%</option>
                </Select>
              </div>
              <FieldError message={errors.basketOff} />
            </label>
            </div>
            {/* The whole ladder, as the row and the printed bill show it — not
                just the figure at the bottom. Somebody correcting a sale is
                usually checking the tax too. */}
            <div className="w-full text-sm sm:w-auto sm:min-w-[15rem]">
              <Line label="Subtotal" value={money(preview.subtotalEx)} />
              {preview.basketEx > 0 && (
                <Line label="Less : Discount" value={`− ${money(preview.basketEx)}`} tone="text-red-600" />
              )}
              {preview.chargesEx > 0 && (
                <Line label="Add : Courier / other charges" value={`+ ${money(preview.chargesEx)}`} />
              )}
              <Line label="Taxable value" value={money(preview.taxable)} />
              {preview.hasGoodsGst && (
                <>
                  <Line label="CGST 2.5%" value={money(preview.cgst)} />
                  <Line label="SGST 2.5%" value={money(preview.sgst)} />
                </>
              )}
              {preview.chargesEx > 0 && (
                <>
                  <Line label="CGST 9% (courier)" value={money(preview.cgst18)} />
                  <Line label="SGST 9% (courier)" value={money(preview.sgst18)} />
                </>
              )}
              <div className="mt-1 flex items-center justify-between gap-6 border-t border-zinc-200 pt-1.5 dark:border-zinc-700">
                <span className="font-semibold">Total payable</span>
                <span className="text-base font-bold text-brand-600">{money(preview.total)}</span>
              </div>
              {round2(preview.total) !== round2(sale.total) && (
                <div className="text-right text-xs text-amber-600 dark:text-amber-400">
                  was {money(sale.total)}
                </div>
              )}
              <div className="text-right text-[11px] text-zinc-400">
                {preview.hasGoodsGst ? "GST products include 5% · " : "No GST on products · "}courier 18%
              </div>
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <label className="text-sm">
              <span className={label}>Note on the bill</span>
              <input
                value={notes}
                onChange={(e) => setNotes(asNote(e.target.value, LIMITS.note))}
                maxLength={LIMITS.note}
                placeholder="Optional"
                className={field}
              />
            </label>
            <label className="text-sm">
              <span className={label}>Why is this being corrected? (kept with the sale)</span>
              <input
                value={reason}
                onChange={(e) => setReason(asNote(e.target.value, LIMITS.reason))}
                maxLength={LIMITS.reason}
                placeholder="e.g. quantity was entered twice"
                className={field}
              />
            </label>
          </div>

          {sale.edits && sale.edits.length > 0 && (
            <div className="break-words rounded-lg border border-zinc-200 p-3 text-xs text-zinc-500 dark:border-zinc-800">
              <div className="mb-1 font-semibold text-zinc-600 dark:text-zinc-300">Earlier corrections</div>
              {sale.edits.map((e, i) => (
                <div key={i}>
                  {new Date(e.at).toLocaleString()} · {e.by} · {money(e.wasTotal)} → {money(e.nowTotal)}
                  {e.nowInvoiceNo ? ` · number ${e.wasInvoiceNo || "(none)"} → ${e.nowInvoiceNo}` : ""}
                  {e.reason ? ` · ${e.reason}` : ""}
                </div>
              ))}
            </div>
          )}

          {error && <p className="text-sm text-red-600">{error}</p>}
        </div>

        <div className="flex flex-col-reverse gap-2 border-t border-zinc-100 px-4 py-3 sm:flex-row sm:items-center sm:justify-end sm:px-5 dark:border-zinc-900">
          <button
            onClick={onClose}
            className="rounded-lg px-3 py-2 text-sm text-zinc-600 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-900"
          >
            Cancel
          </button>
          <button
            onClick={save}
            disabled={saving}
            className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-brand-500 px-3 py-2 text-sm font-semibold text-white hover:bg-brand-600 disabled:opacity-60"
          >
            <Save size={15} /> {saving ? "Saving…" : "Save changes"}
          </button>
        </div>
      </div>
    </div>
  );
}
