"use client";

/**
 * One sale in full - the bill, payment, proof photos and where it was made.
 * Opened from the Field Sales list and from the sales table on Analysis.
 */
import { useEffect } from "react";
import { createPortal } from "react-dom";
import { Download, ExternalLink, Pencil, MapPin, Trash2, X } from "lucide-react";
import { api, ProductSale, saleBuyer } from "../lib/api";
import { isLateEntry, LateEntryNote, LateEntryTag } from "./late-entry-tag";
import { PhotoThumb } from "./lightbox";

/** The day alone — for a sale whose time was never actually observed. */
export function fmtDay(s: string) {
  return new Date(s).toLocaleDateString(undefined, {
    day: "2-digit",
    month: "short",
    year: "numeric",
  });
}

export function fmtTime(s: string) {
  return new Date(s).toLocaleString(undefined, {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export const money = (n: number) =>
  `₹${(n ?? 0).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

const round2 = (n: number) => Math.round(n * 100) / 100;

/**
 * GST on farm inputs is 5%, and it is already inside every price — the figure
 * on a product is what the farmer pays. So the taxable value is worked
 * backwards out of it, exactly as the app and the PDF do.
 */
const taxableOf = (inclusive: number) => round2(inclusive / 1.05);
/** Courier and packaging carry 18%, their own supply at their own rate. */
const chargesTaxableOf = (inclusive: number) => round2(inclusive / 1.18);
/**
 * Whether a line's price carries the 5%. Set per product by the office; a line
 * saved before that switch existed has no flag and was billed with GST.
 */
const hasGst = (it: ProductSale["items"][number]) => it.gst !== false;
/** A line's figure net of its tax — the figure itself when it carries none. */
const exOf = (it: ProductSale["items"][number], inclusive: number) =>
  hasGst(it) ? taxableOf(inclusive) : round2(inclusive);

/**
 * The bill behind one sale.
 *
 * `saleOffEx` is derived as the gap between the two taxable figures rather than
 * by dividing the discount by 1.05 on its own: both give the same answer to the
 * paisa almost always, but only this way is Subtotal − discount guaranteed to
 * land exactly on the taxable value, with no rounding crumb left on screen.
 */
function billOf(s: ProductSale) {
  const subtotalInclusive = round2(s.items.reduce((n, i) => n + (i.lineTotal ?? 0), 0));
  const taxedInclusive = round2(s.items.filter(hasGst).reduce((n, i) => n + (i.lineTotal ?? 0), 0));
  const total = round2(s.total ?? 0);
  // The courier is taxed at 18%, apart from the products at 5%, so it is
  // split off first and the products' figures are worked out on what is left.
  const charges = round2(s.otherCharges ?? 0);
  const chargesEx = chargesTaxableOf(charges);
  const cgst18 = round2(chargesEx * 0.09);
  const sgst18 = round2(charges - chargesEx - cgst18);
  const goods = round2(total - charges);
  // Only the GST lines' share of the products is taxed; a basket discount
  // comes off both shares in proportion to what each was worth.
  const taxedGoods =
    subtotalInclusive > 0 ? round2((goods * taxedInclusive) / subtotalInclusive) : 0;
  const gstTaxable = taxableOf(taxedGoods);
  const goodsTaxable = round2(gstTaxable + goods - taxedGoods);
  const cgst = round2(gstTaxable * 0.025);
  const subtotalEx = round2(taxableOf(taxedInclusive) + subtotalInclusive - taxedInclusive);
  return {
    hasGoodsGst: taxedGoods > 0,
    subtotalEx,
    chargesEx,
    saleOffEx: round2(subtotalEx - goodsTaxable),
    goodsTaxable,
    taxable: round2(goodsTaxable + chargesEx),
    cgst,
    sgst: round2(taxedGoods - gstTaxable - cgst),
    cgst18,
    sgst18,
  };
}

/** One line of the totals ladder. */
function Row({ label, value, tone }: { label: string; value: string; tone?: string }) {
  return (
    <div className="flex items-center justify-between gap-6">
      <span className={tone ?? "text-zinc-500"}>{label}</span>
      <span className={tone ?? ""}>{value}</span>
    </div>
  );
}

/**
 * Before/after pair for one product. The after-photo is taken on a follow-up
 * visit a week later, so a missing one is "still waiting" rather than a gap —
 * only an overdue one is worth flagging.
 */
function ProofPhotos({
  before,
  after,
  dueAt,
}: {
  before: string;
  after: string;
  dueAt: string | null;
}) {
  const due = dueAt ? new Date(dueAt) : null;
  const daysLeft = due ? Math.ceil((due.getTime() - Date.now()) / 86_400_000) : 0;
  const overdue = !after && (!due || daysLeft <= 0);

  // Both shots of the same product form one group, so the lightbox arrows step
  // straight from before to after — which is the comparison being made.
  const pair = [
    ...(before ? [{ url: before, caption: "Before" }] : []),
    ...(after ? [{ url: after, caption: "After" }] : []),
  ];

  return (
    <div className="flex gap-2">
      <div>
        {before ? (
          <PhotoThumb
            url={before}
            caption="Before"
            group={pair}
            index={0}
            alt="Before photo"
            className="h-24 w-24 rounded-lg object-cover ring-1 ring-zinc-200 hover:ring-brand-400 dark:ring-zinc-700"
          />
        ) : (
          <div className="flex h-24 w-24 items-center justify-center rounded-lg bg-zinc-100 text-[11px] text-zinc-400 dark:bg-zinc-900">
            No photo
          </div>
        )}
        <div className="mt-1 text-center text-[11px] text-zinc-500">Before</div>
      </div>

      <div>
        {after ? (
          <PhotoThumb
            url={after}
            caption="After"
            group={pair}
            index={pair.length - 1}
            alt="After photo"
            className="h-24 w-24 rounded-lg object-cover ring-1 ring-zinc-200 hover:ring-brand-400 dark:ring-zinc-700"
          />
        ) : overdue ? (
          <div className="flex h-24 w-24 flex-col items-center justify-center rounded-lg bg-red-50 px-1 text-center text-[11px] font-medium text-red-600 ring-1 ring-red-200 dark:bg-red-950/40 dark:ring-red-900">
            Overdue
          </div>
        ) : (
          <div className="flex h-24 w-24 flex-col items-center justify-center rounded-lg bg-amber-50 px-1 text-center text-[11px] font-medium text-amber-600 ring-1 ring-amber-200 dark:bg-amber-950/40 dark:ring-amber-900">
            Due in {daysLeft}d
          </div>
        )}
        <div className="mt-1 text-center text-[11px] text-zinc-500">After</div>
      </div>
    </div>
  );
}

/** Who made the sale, as the app recorded it. */
export function staffOf(s: ProductSale) {
  return s.agronomist?.name || s.agronomistName || "";
}

/** Everything taken off a sale: the per-product discounts plus the basket one. */
export function discountOf(s: ProductSale) {
  return round2(s.items.reduce((m, i) => m + (i.discountAmount ?? 0), 0) + (s.discountAmount ?? 0));
}

/** Cash / UPI as a small pill; a dash when nobody recorded it. */
export function PaymentPill({ method }: { method?: ProductSale["paymentMethod"] }) {
  if (!method) return <span className="text-zinc-400">—</span>;
  return (
    <span
      className={`inline-flex rounded-full px-2 py-0.5 text-[11px] font-semibold uppercase ${
        method === "upi"
          ? "bg-violet-50 text-violet-700 ring-1 ring-violet-200 dark:bg-violet-950/40 dark:text-violet-300 dark:ring-violet-900"
          : "bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:ring-emerald-900"
      }`}
    >
      {method === "upi" ? "UPI" : "Cash"}
    </span>
  );
}

/**
 * One sale in full, over the list: who bought what from whom and when, each
 * product with its proof photos, and the bill as the app shows it. The list
 * keeps one line per sale; this is where the detail lives.
 *
 * On document.body, so the top bar and the filter bar never sit over it.
 */
export function SaleDetailDialog({
  sale: s,
  onClose,
  onEdit,
  onDelete,
  deleting,
}: {
  sale: ProductSale;
  onClose: () => void;
  onEdit?: () => void;
  onDelete?: () => void;
  deleting: boolean;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const hasLoc = s.location?.latitude != null && s.location?.longitude != null;
  const bill = billOf(s);
  // Farmer or FPO — one helper, so the two can never be shown as each other.
  const buyer = saleBuyer(s);

  return createPortal(
    <div className="modal-backdrop" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="sale-detail-title"
        onClick={(e) => e.stopPropagation()}
        className="modal-panel sm:max-w-5xl"
      >
        {/* Who gave what to whom, and when — the head of a bill. Pinned, so the
            actions stay in reach while the products scroll. */}
        <div className="sticky top-0 z-10 flex flex-wrap items-start justify-between gap-3 border-b border-zinc-100 bg-white px-4 py-3 sm:px-5 dark:border-zinc-900 dark:bg-zinc-950">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 id="sale-detail-title" className="min-w-0 break-words text-lg font-semibold">
                {buyer.name}
              </h2>
              {/* Said, not implied: without it an FPO sale reads as a farmer
                  sale whose details happen to be missing. */}
              {buyer.kind === "fpo" ? (
                <span className="rounded-full bg-amber-100 px-1.5 py-0.5 text-[10px] font-bold text-amber-800 dark:bg-amber-950/50 dark:text-amber-300">
                  FPO
                </span>
              ) : null}
              <LateEntryTag sale={s} />
              {buyer.mobile ? <span className="text-sm text-zinc-500">{buyer.mobile}</span> : null}
            </div>
            <div className="mt-0.5 text-xs text-zinc-500">
              {/* No time on an old sale: it was picked off a calendar, so the
                  hour stored with it is ours, not the field's. */}
              {isLateEntry(s) ? fmtDay(s.soldAt) : fmtTime(s.soldAt)} · by {staffOf(s) || "Agronomist"}
              {s.cropName ? ` · ${s.cropName}` : ""}
              {s.invoiceNo ? ` · Bill ${s.invoiceNo}` : ""}
            </div>
          </div>
          <div className="flex items-center gap-3">
            <div className="text-xl font-bold text-brand-600">{money(s.total)}</div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close"
              className="rounded-lg p-1.5 text-zinc-500 hover:bg-zinc-100 dark:hover:bg-zinc-900"
            >
              <X size={18} />
            </button>
          </div>
        </div>

        <div className="space-y-4 px-4 py-4 sm:px-5">
          {/* How it was paid and where, then what can be done with it. */}
          <div className="flex flex-wrap items-center gap-3">
            <PaymentPill method={s.paymentMethod} />
            {/* The proof the agent attached afterwards (a UPI screenshot or receipt) - tap to view. */}
            {s.paymentProofUrl ? (
              <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-700 dark:text-emerald-400">
                <PhotoThumb
                  url={s.paymentProofUrl}
                  caption="Payment proof"
                  alt="Payment proof"
                  className="h-8 w-8 rounded-md object-cover ring-1 ring-emerald-300 hover:ring-emerald-500 dark:ring-emerald-800"
                />
                Payment proof
              </span>
            ) : (
              <span className="text-xs text-zinc-400">No payment proof</span>
            )}
            {hasLoc && (
              <a
                href={`https://www.google.com/maps?q=${s.location.latitude},${s.location.longitude}`}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 text-xs font-medium text-brand-600 hover:underline"
              >
                <MapPin size={13} /> Map <ExternalLink size={11} />
              </a>
            )}
            <div className="ml-auto flex flex-wrap items-center gap-2">
              {/* A correction from the office: a quantity typed twice, a price
                  agreed lower on the field, the wrong buyer. */}
              {onEdit && (
                <button
                  onClick={onEdit}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-300 px-2.5 py-1.5 text-xs font-medium hover:bg-zinc-100 dark:border-zinc-700 dark:hover:bg-zinc-900"
                >
                  <Pencil size={13} /> Edit
                </button>
              )}
              {/* A sale entered by mistake or twice. Asks first: it is permanent. */}
              {onDelete && (
                <button
                  onClick={onDelete}
                  disabled={deleting}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-red-300 px-2.5 py-1.5 text-xs font-medium text-red-600 hover:bg-red-50 disabled:opacity-50 dark:border-red-900 dark:text-red-400 dark:hover:bg-red-950"
                >
                  <Trash2 size={13} /> {deleting ? "Deleting…" : "Delete"}
                </button>
              )}
              {/* The same PDF the agronomist hands the farmer, so office and
                  field are never reconciling two different bills. */}
              <a
                href={`${api.saleInvoicePdfUrl(s._id)}?view=1`}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-300 px-2.5 py-1.5 text-xs font-medium hover:bg-zinc-100 dark:border-zinc-700 dark:hover:bg-zinc-900"
              >
                <Download size={13} /> Bill
              </a>
            </div>
          </div>

          {/* On an old sale, the two dates it carries — read at a glance. */}
          <LateEntryNote sale={s} />

          {/* One row per product: the invoice columns, then the proof. A real
              table, so a narrow screen scrolls it sideways rather than
              scattering the numbers without their headings. */}
          <div className="scroll-thin overflow-x-auto rounded-xl border border-zinc-200 dark:border-zinc-800">
            <table className="data-table compact">
              <thead>
                <tr>
                  <th>Product</th>
                  <th className="num">Qty</th>
                  <th className="num">Rate</th>
                  <th className="num">Farmer/FPO rate</th>
                  <th className="num">Amount</th>
                  <th className="num">Discount</th>
                  <th className="num">Net</th>
                  <th>Proof</th>
                </tr>
              </thead>
              <tbody>
                {s.items.map((it, i) => {
                  const gross = round2(it.qty * it.unitPrice);
                  const off = round2(it.discountAmount ?? 0);
                  // Rate is the catalogue; Farmer/FPO rate is what was actually
                  // charged, shown only when it differs. Older sales kept no
                  // catalogue snapshot, so for them the rate charged stands in.
                  const overridden = it.listPrice != null && round2(it.unitPrice) !== round2(it.listPrice);
                  return (
                    <tr key={`${it.product}-${i}`}>
                      <td className="cell-wrap">
                        <div className="flex items-center gap-3">
                          {it.imageUrl ? (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img
                              src={it.imageUrl}
                              alt={it.name}
                              className="h-11 w-11 shrink-0 rounded-md object-cover ring-1 ring-zinc-200 dark:ring-zinc-700"
                            />
                          ) : (
                            <div className="h-11 w-11 shrink-0 rounded-md bg-zinc-100 dark:bg-zinc-900" />
                          )}
                          <div className="min-w-0">
                            <div className="font-medium">{it.name}</div>
                            {it.unit ? <div className="text-xs text-zinc-500">{it.unit}</div> : null}
                          </div>
                        </div>
                      </td>
                      <td className="num">{it.qty}</td>
                      {/* Struck through in red once a farmer/FPO rate replaced
                          it — the eye should land on the price that was charged. */}
                      <td className={`num ${overridden ? "text-zinc-400 line-through decoration-red-500" : ""}`}>
                        {money(it.listPrice ?? it.unitPrice)}
                      </td>
                      <td className="num font-medium text-brand-600">{overridden ? money(it.unitPrice) : "—"}</td>
                      {/* Stated ex-tax, the way a GST bill reads — the tax is
                          added once at the end, so this will not equal qty x rate. */}
                      <td className="num">{money(exOf(it, gross))}</td>
                      <td className="num text-red-600">
                        {off > 0 ? `${it.discountType === "pct" ? `${it.discount}% ` : ""}− ${money(off)}` : "—"}
                      </td>
                      <td className="num font-semibold">{money(exOf(it, round2(gross - off)))}</td>
                      <td>
                        <ProofPhotos before={it.beforePhotoUrl} after={it.afterPhotoUrl} dueAt={s.afterDueAt} />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* The bill, in the same order the app shows it: what the items come
              to, what came off, what is taxable, the tax, the total. */}
          <div className="flex flex-wrap items-start justify-between gap-4 rounded-xl bg-zinc-50/80 px-4 py-3 dark:bg-zinc-900/40">
            <div className="min-w-48 flex-1 break-words text-sm text-zinc-600 dark:text-zinc-300">
              <div className="mb-1 text-xs font-semibold uppercase tracking-wide text-zinc-400">Notes</div>
              {s.notes ? s.notes : <span className="italic text-zinc-400">No notes</span>}
            </div>
            <div className="w-full max-w-xs space-y-1 text-sm sm:w-auto">
              <Row label="Subtotal" value={money(bill.subtotalEx)} />
              {bill.saleOffEx > 0 ? (
                <Row
                  label={s.discountType === "pct" ? `Overall discount (${s.discount}%)` : "Overall discount"}
                  value={`− ${money(bill.saleOffEx)}`}
                  tone="text-red-600"
                />
              ) : null}
              {bill.chargesEx > 0 ? <Row label="Courier / other charges" value={`+ ${money(bill.chargesEx)}`} /> : null}
              <Row label="Taxable value" value={money(bill.taxable)} />
              {bill.hasGoodsGst ? (
                <>
                  <Row label="CGST 2.5%" value={money(bill.cgst)} />
                  <Row label="SGST 2.5%" value={money(bill.sgst)} />
                </>
              ) : null}
              {bill.chargesEx > 0 ? (
                <>
                  <Row label="CGST 9% (courier)" value={money(bill.cgst18)} />
                  <Row label="SGST 9% (courier)" value={money(bill.sgst18)} />
                </>
              ) : null}
              <div className="mt-1 flex items-center justify-between border-t border-zinc-200 pt-1.5 dark:border-zinc-700">
                <span className="font-semibold">Total payable</span>
                <span className="text-base font-bold text-brand-600">{money(s.total)}</span>
              </div>
              <div className="text-right text-[11px] text-zinc-400">
                {bill.hasGoodsGst ? "GST products include 5% · " : "No GST on products · "}
                courier 18%
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>,
    document.body
  );
}
