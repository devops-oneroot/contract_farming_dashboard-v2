"use client";

import { useEffect, useState, useMemo } from "react";
import { Phone, User } from "lucide-react";
import { api, Order, OrderStatus } from "../lib/api";
import { telHref } from "../lib/phone";
import { LoadingBlock } from "../components/loading";
import { Pagination, usePaged } from "../components/pagination";
import { inDateRange, ScreenFilters } from "../components/date-range-filter";
import { useDateRange } from "../lib/date-range";
import { Select } from "../components/ui";
import { usePerm } from "../lib/use-perm";

const STATUSES: OrderStatus[] = ["pending", "confirmed", "delivered", "cancelled"];

const STATUS_STYLE: Record<OrderStatus, string> = {
  pending: "bg-amber-100 text-amber-700 dark:bg-amber-950/40 dark:text-amber-300",
  confirmed: "bg-blue-100 text-blue-700 dark:bg-blue-950/40 dark:text-blue-300",
  delivered: "bg-green-100 text-green-700 dark:bg-green-950/40 dark:text-green-300",
  cancelled: "bg-red-100 text-red-700 dark:bg-red-950/40 dark:text-red-300",
};

function fmt(s: string) {
  return new Date(s).toLocaleString(undefined, {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export default function OrdersPage() {
  const perm = usePerm("orders");
  const [allOrders, setOrders] = useState<Order[]>([]);
  // The shared date range from the bar under the top bar, applied here: the
  // list is loaded whole.
  const { from, to } = useDateRange();
  const orders = useMemo(() => allOrders.filter((r) => inDateRange(r.createdAt, from, to)), [allOrders, from, to]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<"" | OrderStatus>("");
  // A new status filter or date range starts again from page 1.
  const { pageItems, pager } = usePaged(orders, 24, `${filter}|${from}|${to}`);

  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      setOrders(await api.listOrders(filter || undefined));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the loading flag for the fetch started here
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filter]);

  async function changeStatus(order: Order, status: OrderStatus) {
    const prev = order.status;
    setOrders((os) => os.map((o) => (o._id === order._id ? { ...o, status } : o)));
    try {
      await api.updateOrderStatus(order._id, status);
      if (filter && status !== filter) {
        setOrders((os) => os.filter((o) => o._id !== order._id));
      }
    } catch (e) {
      setOrders((os) => os.map((o) => (o._id === order._id ? { ...o, status: prev } : o)));
      setError(e instanceof Error ? e.message : "Could not update status");
    }
  }

  return (
    <div>
      {/* The status filter, on the second line of the bar under the top bar
          beside the dates; the bar's one Clear filter calls onClear. */}
      <ScreenFilters onClear={filter ? () => setFilter("") : undefined}>
        <div className="filter-field">
          <span className="filter-label">Status</span>
          <Select
            aria-label="Status"
            value={filter}
            onChange={(e) => setFilter(e.target.value as "" | OrderStatus)}
            className="w-full"
          >
            <option value="" className="dark:bg-zinc-900">All statuses</option>
            {STATUSES.map((s) => (
              <option key={s} value={s} className="capitalize dark:bg-zinc-900">
                {s.charAt(0).toUpperCase() + s.slice(1)}
              </option>
            ))}
          </Select>
        </div>
      </ScreenFilters>

      {error && <p className="mt-4 text-sm text-red-600">{error}</p>}

      {loading ? (
        <LoadingBlock />
      ) : orders.length === 0 ? (
        <p className="mt-6 text-zinc-500">{from || to ? "No orders in these dates." : "No orders yet."}</p>
      ) : (
        <div className="mt-2 grid grid-cols-1 gap-4 xl:grid-cols-2">
          {pageItems.map((o) => (
            <div
              key={o._id}
              className="rounded-xl border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-zinc-950"
            >
              {/* Farmer + date */}
              <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1">
                <div className="min-w-0">
                  <div className="flex min-w-0 items-center gap-2 font-semibold">
                    <User size={15} className="shrink-0 text-zinc-400" />
                    <span className="truncate">{o.farmerName || "Unknown farmer"}</span>
                  </div>
                  <a
                    href={telHref(o.farmerMobile)}
                    className="mt-0.5 flex items-center gap-2 text-sm text-zinc-500 hover:text-brand-600"
                  >
                    <Phone size={14} /> {o.farmerMobile || "—"}
                  </a>
                </div>
                <span className="text-xs text-zinc-400">{fmt(o.createdAt)}</span>
              </div>

              {/* Items */}
              <div className="mt-3 divide-y divide-zinc-100 rounded-lg border border-zinc-100 dark:divide-zinc-800 dark:border-zinc-800">
                {o.items.map((it, i) => (
                  <div key={i} className="flex items-center gap-3 p-2.5">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={it.imageUrl || "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg'/%3E"}
                      alt={it.name}
                      className="h-10 w-10 shrink-0 rounded bg-zinc-100 object-cover dark:bg-zinc-900"
                    />
                    <div className="min-w-0 flex-1 text-sm">
                      <div className="break-words font-medium">{it.name}</div>
                      <div className="text-zinc-500">
                        ₹{it.price} {it.unit} × {it.qty}
                      </div>
                    </div>
                    <div className="shrink-0 text-sm font-medium tabular-nums">₹{it.price * it.qty}</div>
                  </div>
                ))}
              </div>

              {/* Footer: total + status */}
              <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
                <div className="text-sm">
                  Total: <span className="font-semibold text-brand-600">₹{o.total}</span>
                </div>
                <div className="flex items-center gap-2">
                  <span className={`rounded-full px-2.5 py-1 text-xs font-medium capitalize ${STATUS_STYLE[o.status]}`}>
                    {o.status}
                  </span>
                  {perm.edit && (
                    <Select
                      value={o.status}
                      onChange={(e) => changeStatus(o, e.target.value as OrderStatus)}
                      className="h-8 w-auto rounded-lg border border-zinc-300 bg-transparent px-2 py-1 text-sm dark:border-zinc-700"
                    >
                      {STATUSES.map((s) => (
                        <option key={s} value={s} className="capitalize dark:bg-zinc-900">
                          {s.charAt(0).toUpperCase() + s.slice(1)}
                        </option>
                      ))}
                    </Select>
                  )}
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
      {!loading && <Pagination {...pager} noun="orders" className="mt-4" />}
    </div>
  );
}
