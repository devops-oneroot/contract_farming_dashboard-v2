"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Banana, Check, Clock, Droplets, FlaskConical, History, Landmark, Phone, PlayCircle, Ruler, Search, ShieldCheck, Sprout, Tractor, UserCog, UserPlus, X } from "lucide-react";

import {
  api,
  type EnquiryAnswers,
  type EnquiryAssignee,
  type EnquiryBank,
  type EnquiryBankEntry,
  type EnquiryCategory,
  type EnquiryCrop,
  type EnquiryRow,
  type EnquiryStatusInput,
  type TeleCall,
  type TeleCallStatus,
} from "../lib/api";
import { ENQUIRY_STATUS, EnquiryStatusDialog, EnquiryStatusPill } from "../components/enquiry-status";
import { EnquiryCallDialog, lastCallFrom } from "../components/enquiry-call";
import { BankDialog } from "../components/enquiry-bank";
import { BANK_STATUSES, BanksCell, FarmerBanksDialog, statusLabel } from "../components/enquiry-farmer-banks";
import { fmtDuration, fmtWhen as fmtCallWhen, LastCalledBy } from "../components/tele-call";
import { useRowLink } from "../components/row-link";
import { useAuth } from "../lib/auth";
import { canDo } from "../lib/rbac";
import { Loader, LoadingOverlay } from "../components/loading";
import { Pagination, usePaged } from "../components/pagination";
import { Select } from "../components/ui";
import { inDateRange, ScreenFilters } from "../components/date-range-filter";
import { describe } from "../components/top-filter-bar";
import { ExcelExport, type ExportColumn } from "../components/excel-export";
import { useDateRange } from "../lib/date-range";
import { DopList, dopText, fmtDop } from "../components/dop-list";

const PAGE_SIZE = 20;

/** The enquiry departments, in the order the app asks them. */
const DEPARTMENTS: { key: EnquiryCategory; label: string; icon: typeof Tractor; tint: string }[] = [
  { key: "tractor", label: "Tractor implements", icon: Tractor, tint: "bg-amber-100 text-amber-700 dark:bg-amber-950/50 dark:text-amber-300" },
  { key: "drip", label: "Drip irrigation", icon: Droplets, tint: "bg-sky-100 text-sky-700 dark:bg-sky-950/50 dark:text-sky-300" },
  { key: "insurance", label: "Insurance", icon: ShieldCheck, tint: "bg-emerald-100 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300" },
  { key: "kcc", label: "KCC low cost", icon: Landmark, tint: "bg-violet-100 text-violet-700 dark:bg-violet-950/50 dark:text-violet-300" },
  { key: "chemicals", label: "Chemicals", icon: FlaskConical, tint: "bg-rose-100 text-rose-700 dark:bg-rose-950/50 dark:text-rose-300" },
  { key: "banana", label: "Banana tissue culture", icon: Banana, tint: "bg-yellow-100 text-yellow-700 dark:bg-yellow-950/50 dark:text-yellow-300" },
];
const LABEL = Object.fromEntries(DEPARTMENTS.map((d) => [d.key, d.label])) as Record<EnquiryCategory, string>;

const IMPLEMENTS: Record<string, string> = {
  rotavator: "Rotavators",
  mb_plough: "MB Ploughs",
  five_axle_plough: "5 axle ploughs",
  cultivator: "Cultivators",
  bed_farm: "Bed farms",
  power_tool: "Power tools",
  mulcher: "Mulcher",
};
const DRIP_PARTS: Record<string, string> = { laterals: "Laterals", attachments: "Attachments" };

/**
 * The two right-pinned columns, as on Field Sales: Call is fixed-width (the
 * button, with the recording link under it) so Status can be pinned exactly that far from
 * the edge.
 */
const CALL_COL = "w-[8.5rem] min-w-[8.5rem]";
const STATUS_COL = "[--pin-offset:8.5rem]";

/** A call's status in words, under the Call button. */
const CALL_LABEL: Record<TeleCallStatus, string> = {
  initiated: "Calling…",
  ringing: "Ringing",
  in_progress: "On call",
  completed: "Completed",
  no_answer: "No answer",
  busy: "Busy",
  failed: "Failed",
  canceled: "Cancelled",
};

const fmtDate = (iso: string) =>
  iso ? new Date(iso).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" }) : "-";

/** Yes / No / not asked, as a pill. */
function Answer({ v }: { v: boolean | null }) {
  if (v === null) return <span className="text-xs text-zinc-400">Not asked</span>;
  return v ? (
    <span className="inline-block rounded-full bg-emerald-50 px-2 py-0.5 text-xs font-medium text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300">
      Yes
    </span>
  ) : (
    <span className="inline-block rounded-full bg-zinc-100 px-2 py-0.5 text-xs font-medium text-zinc-600 dark:bg-zinc-900 dark:text-zinc-400">
      No
    </span>
  );
}

const ticked = (keys: string[], labels: Record<string, string>) =>
  keys.length ? keys.map((k) => labels[k] ?? k).join(", ") : "None ticked";

/** One department's answer in an enquiry. */
function Cell({ e, cat }: { e: EnquiryAnswers; cat: EnquiryCategory }) {
  if (cat === "tractor") {
    return e.tractorImplements === true ? (
      <div className="space-y-1">
        <Answer v />
        <div className="text-xs text-zinc-500">{ticked(e.implements, IMPLEMENTS)}</div>
      </div>
    ) : (
      <Answer v={e.tractorImplements} />
    );
  }
  if (cat === "drip") {
    return e.dripIrrigation === true ? (
      <div className="space-y-1">
        <Answer v />
        <div className="text-xs text-zinc-500">{ticked(e.dripParts, DRIP_PARTS)}</div>
      </div>
    ) : (
      <Answer v={e.dripIrrigation} />
    );
  }
  const simple: Record<"insurance" | "kcc" | "chemicals" | "banana", boolean | null> = {
    insurance: e.insurance,
    kcc: e.kccLowCost,
    // `?? null`: farmers saved before these questions existed have no key at all.
    chemicals: e.chemicals ?? null,
    banana: e.bananaTissueCulture ?? null,
  };
  return <Answer v={simple[cat]} />;
}

/**
 * Assign each department to users. One card per department: its leads, who
 * has it, and an Add user dropdown. Every change saves at once.
 */
function AssignPanel({ onSaved }: { onSaved: () => void }) {
  const [routes, setRoutes] = useState<Record<EnquiryCategory, EnquiryAssignee[]> | null>(null);
  const [counts, setCounts] = useState<Record<EnquiryCategory, number> | null>(null);
  const [users, setUsers] = useState<{ id: string; label: string; role: string }[]>([]);
  const [busy, setBusy] = useState<EnquiryCategory | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api
      .getEnquiryRoutes()
      .then((r) => {
        setRoutes(r.routes);
        setUsers(r.users);
        setCounts(r.counts);
      })
      .catch((e) => setError(e instanceof Error ? e.message : "Could not load"));
  }, []);

  const save = async (cat: EnquiryCategory, next: EnquiryAssignee[]) => {
    setBusy(cat);
    setError(null);
    try {
      const r = await api.saveEnquiryRoute(
        cat,
        next.map((a) => ({ type: a.type, id: a.id }))
      );
      setRoutes(r.routes);
      onSaved();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not save");
    } finally {
      setBusy(null);
    }
  };

  if (!routes) {
    return <div className="py-10">{error ? <p className="text-sm text-red-600">{error}</p> : <Loader />}</div>;
  }

  return (
    <div>
      <div className="grid gap-4 md:grid-cols-2">
        {DEPARTMENTS.map((d) => {
          const list = routes[d.key];
          const has = (type: string, id: string) => list.some((a) => a.type === type && a.id === id);
          const free = users.filter((u) => !has("user", u.id));
          const Icon = d.icon;
          return (
            <div
              key={d.key}
              className="flex flex-col rounded-xl border border-zinc-200 bg-zinc-50/50 p-4 dark:border-zinc-800 dark:bg-zinc-900/30"
            >
              {/* Department header */}
              <div className="mb-3 flex items-center gap-3">
                <span className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${d.tint}`}>
                  <Icon size={20} />
                </span>
                <div className="min-w-0 flex-1">
                  <div className="font-semibold">{d.label}</div>
                  <div className="text-xs text-zinc-500">
                    {list.length === 0 ? "No one assigned" : `${list.length} assigned`}
                  </div>
                </div>
                {busy === d.key && <Loader label="" size={14} />}
                {/* Leads: farmers who said Yes to this department. */}
                <div className="shrink-0 text-right">
                  <div className="text-2xl font-semibold tabular-nums leading-none">{counts?.[d.key] ?? 0}</div>
                  <div className="mt-0.5 text-[11px] uppercase tracking-wide text-zinc-500">
                    {(counts?.[d.key] ?? 0) === 1 ? "lead" : "leads"}
                  </div>
                </div>
              </div>

              {/* Who handles it */}
              <div className="mb-3 flex min-h-[2.25rem] flex-wrap gap-2">
                {list.length === 0 ? (
                  <span className="self-center text-sm text-zinc-400">Add a user below to start.</span>
                ) : (
                  list.map((a) => (
                    <span
                      key={`${a.type}-${a.id}`}
                      className="inline-flex items-center gap-1.5 rounded-full border border-zinc-200 bg-white py-1 pl-1 pr-2 text-sm dark:border-zinc-700 dark:bg-zinc-900"
                    >
                      <span className="flex h-6 w-6 items-center justify-center rounded-full bg-brand-500 text-[11px] font-semibold text-white">
                        {initials(a.label)}
                      </span>
                      <span className="font-medium">{a.label}</span>
                      {a.type === "role" && <span className="text-xs text-zinc-400">(role)</span>}
                      <button
                        type="button"
                        aria-label={`Remove ${a.label}`}
                        title={`Remove ${a.label}`}
                        disabled={busy === d.key}
                        onClick={() => save(d.key, list.filter((x) => !(x.type === a.type && x.id === a.id)))}
                        className="rounded-full p-0.5 text-zinc-400 hover:bg-red-50 hover:text-red-600 disabled:opacity-40 dark:hover:bg-red-950/40"
                      >
                        <X size={13} />
                      </button>
                    </span>
                  ))
                )}
              </div>

              {/* Add a user */}
              <div className="relative mt-auto">
                <UserPlus size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-brand-600" />
                <select
                  aria-label={`Add user to ${d.label}`}
                  value=""
                  disabled={busy === d.key || free.length === 0}
                  onChange={(e) => {
                    const id = e.target.value;
                    if (!id) return;
                    const label = users.find((u) => u.id === id)?.label;
                    save(d.key, [...list, { type: "user", id, label: label ?? id }]);
                  }}
                  className="w-full cursor-pointer appearance-none rounded-lg border border-dashed border-brand-300 bg-white py-2 pl-9 pr-3 text-sm font-medium text-brand-700 hover:border-brand-500 disabled:cursor-not-allowed disabled:opacity-50 dark:border-brand-500/40 dark:bg-zinc-900 dark:text-brand-300"
                >
                  <option value="">{free.length ? "Add user" : "Everyone is added"}</option>
                  {free.map((u) => (
                    <option key={u.id} value={u.id}>
                      {u.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          );
        })}
      </div>
      {error && <p className="mt-3 text-sm text-red-600">{error}</p>}
    </div>
  );
}

/** The assign panel as a popup. Closes on the backdrop, the X, or Escape. */
function AssignDialog({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="assign-title"
        onClick={(e) => e.stopPropagation()}
        className="modal-panel flex flex-col sm:max-w-4xl"
      >
        <div className="flex items-start gap-3 border-b border-zinc-100 px-5 py-4 dark:border-zinc-900">
          <div className="min-w-0 flex-1">
            <h2 id="assign-title" className="text-lg font-semibold">
              Assign enquiries
            </h2>
            <p className="text-sm text-zinc-500">Add users to a department. They will see every farmer who said Yes to it.</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="shrink-0 rounded-lg p-1 text-zinc-500 hover:bg-zinc-100 dark:hover:bg-zinc-900"
          >
            <X size={18} />
          </button>
        </div>
        <div className="px-5 py-4">
          <AssignPanel onSaved={onSaved} />
        </div>
      </div>
    </div>
  );
}

/** How many of these farmers ticked each item. */
function itemCounts(rows: EnquiryRow[], pick: (r: EnquiryRow) => string[], labels: Record<string, string>) {
  return Object.entries(labels).map(([key, label]) => ({
    label,
    n: rows.filter((r) => pick(r).includes(key)).length,
  }));
}

/**
 * One card per department the viewer handles: how many leads said Yes, and
 * for tractor implements and drip irrigation, how many asked for each item.
 *
 * Each card is also the department filter: a click shows only that
 * department's leads (the same filter as Department in the bar, kept in step),
 * a second click shows all again.
 */
function DepartmentSummary({
  rows,
  categories,
  active,
  onPick,
}: {
  rows: EnquiryRow[];
  categories: EnquiryCategory[];
  /** The department filter now applied ("" = all). */
  active: "" | EnquiryCategory;
  onPick: (d: "" | EnquiryCategory) => void;
}) {
  if (!categories.length) return null;
  const yes = {
    tractor: rows.filter((r) => r.enquiry.tractorImplements === true || r.enquiry.implements.length > 0),
    drip: rows.filter((r) => r.enquiry.dripIrrigation === true),
    insurance: rows.filter((r) => r.enquiry.insurance === true),
    kcc: rows.filter((r) => r.enquiry.kccLowCost === true),
    chemicals: rows.filter((r) => r.enquiry.chemicals === true),
    banana: rows.filter((r) => r.enquiry.bananaTissueCulture === true),
  };
  const items: Partial<Record<EnquiryCategory, { label: string; n: number }[]>> = {
    tractor: itemCounts(yes.tractor, (r) => r.enquiry.implements, IMPLEMENTS),
    drip: itemCounts(yes.drip, (r) => r.enquiry.dripParts, DRIP_PARTS),
  };

  const shown = DEPARTMENTS.filter((d) => categories.includes(d.key));
  return (
    // Even, compact cards; the breakdown lives in a popover on hover so every
    // card is the same size. auto-rows-fr makes all rows equal height too.
    <div className="grid shrink-0 auto-rows-fr grid-cols-2 gap-2.5 sm:grid-cols-3 xl:grid-cols-6">
      {shown.map((d) => {
        const Icon = d.icon;
        const list = items[d.key];
        const n = yes[d.key].length;
        const on = active === d.key;
        const pick = () => onPick(on ? "" : d.key);
        return (
          // A div with button behaviour, not a <button>: it holds the hover
          // popover, which is block content a button may not contain.
          <div
            key={d.key}
            role="button"
            tabIndex={0}
            aria-pressed={on}
            title={on ? "Showing only these leads - click to show all" : `Show only ${d.label} leads`}
            onClick={pick}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                pick();
              }
            }}
            className={`group relative flex h-full cursor-pointer select-none flex-col rounded-xl border p-3 text-left transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/50 ${
              on
                ? "border-brand-500 bg-brand-50 shadow-md ring-2 ring-brand-500/25 dark:border-brand-500 dark:bg-brand-500/10"
                : `border-zinc-200 bg-white hover:border-brand-300 hover:shadow-md dark:border-zinc-800 dark:bg-zinc-950 dark:hover:border-brand-500/40 ${
                    active ? "opacity-60 hover:opacity-100" : ""
                  }`
            }`}
          >
            <div className="flex items-start gap-2">
              <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg ${d.tint}`}>
                <Icon size={18} />
              </span>
              <div className="ml-auto text-right">
                <div className="text-xl font-semibold tabular-nums leading-none">{n}</div>
                <div className="text-[10px] uppercase tracking-wide text-zinc-500">{n === 1 ? "lead" : "leads"}</div>
              </div>
            </div>
            <div className="mt-2 line-clamp-2 text-sm font-semibold leading-tight">{d.label}</div>
            {on ? (
              <div className="mt-1 flex items-center gap-1 text-[11px] font-medium text-brand-700 dark:text-brand-300">
                <Check size={12} /> Filtered · click to clear
              </div>
            ) : null}

            {/* Hover detail popover: the item breakdown, or a short summary. */}
            <div className="pointer-events-none absolute left-0 right-0 top-full z-30 mt-1 hidden rounded-xl border border-zinc-200 bg-white p-3 text-sm shadow-xl group-hover:block dark:border-zinc-700 dark:bg-zinc-900">
              <div className="mb-2 flex items-center gap-2 border-b border-zinc-100 pb-2 dark:border-zinc-800">
                <span className={`flex h-7 w-7 items-center justify-center rounded-lg ${d.tint}`}>
                  <Icon size={14} />
                </span>
                <span className="min-w-0 flex-1 truncate font-semibold">{d.label}</span>
                <span className="shrink-0 rounded-full bg-brand-50 px-2 py-0.5 text-xs font-semibold text-brand-700 dark:bg-brand-500/15 dark:text-brand-300">
                  {n} {n === 1 ? "lead" : "leads"}
                </span>
              </div>
              {list ? (
                <ul className="space-y-1">
                  {list.map((it) => (
                    <li key={it.label} className="flex items-center justify-between gap-3">
                      <span className={it.n ? "text-zinc-700 dark:text-zinc-300" : "text-zinc-400"}>{it.label}</span>
                      <span className={`tabular-nums ${it.n ? "font-semibold" : "text-zinc-400"}`}>{it.n}</span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-xs text-zinc-500">
                  {n === 0 ? "No farmer has asked about this yet." : `${n} ${n === 1 ? "farmer is" : "farmers are"} interested in ${d.label.toLowerCase()}.`}
                </p>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}

const fmtWhen = (iso: string) =>
  new Date(iso).toLocaleString("en-IN", { day: "2-digit", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" });

/**
 * One farmer's enquiry history: every save made in the app, newest first, with
 * who shared it and what was answered (only the departments this account handles).
 */
function HistoryDialog({ row, onClose }: { row: EnquiryRow; onClose: () => void }) {
  type Data = Awaited<ReturnType<typeof api.getEnquiryHistory>>;
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api
      .getEnquiryHistory(row._id)
      .then(setData)
      .catch((e) => setError(e instanceof Error ? e.message : "Could not load the history"));
  }, [row._id]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const cats = data?.categories ?? [];

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="history-title"
        onClick={(e) => e.stopPropagation()}
        className="modal-panel flex flex-col sm:max-w-3xl"
      >
        <div className="flex items-start gap-3 border-b border-zinc-100 px-5 py-4 dark:border-zinc-900">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-brand-50 text-brand-600 dark:bg-brand-500/15">
            <History size={20} />
          </span>
          <div className="min-w-0 flex-1">
            <h2 id="history-title" className="truncate text-lg font-semibold">
              {row.name || "Farmer"} · enquiry history
            </h2>
            <p className="truncate text-sm text-zinc-500">
              {[row.mobile, [row.village, row.taluk, row.district].filter(Boolean).join(", ")].filter(Boolean).join(" · ")}
            </p>
            {(row.crops.length > 0 || row.acres != null) && (
              <div className="mt-2 flex flex-wrap items-center gap-1.5">
                {row.acres != null && (
                  <span className="inline-flex items-center gap-1 rounded-full bg-zinc-100 px-2 py-0.5 text-xs font-medium text-zinc-700 dark:bg-zinc-800 dark:text-zinc-200">
                    <Ruler size={11} /> {fmtAcres(row.acres)} land
                  </span>
                )}
                {row.crops.map((c, i) => (
                  <span
                    key={`${c.name}-${i}`}
                    title={cropLine(c)}
                    className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-xs font-medium text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300"
                  >
                    <Sprout size={11} /> {cropLabel(c.name)}
                    {c.area != null && <span className="font-normal opacity-80">· {c.area % 1 === 0 ? c.area : c.area.toFixed(1)}ac</span>}
                  </span>
                ))}
              </div>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="shrink-0 rounded-lg p-1 text-zinc-500 hover:bg-zinc-100 dark:hover:bg-zinc-900"
          >
            <X size={18} />
          </button>
        </div>

        <div className="space-y-3 px-5 py-4">
          {error ? (
            <p className="text-sm text-red-600">{error}</p>
          ) : !data ? (
            <div className="py-8">
              <Loader />
            </div>
          ) : data.history.length === 0 ? (
            <p className="py-6 text-center text-sm text-zinc-500">
              No history yet. This enquiry was saved before the app started keeping history; the next save from the app
              will appear here.
            </p>
          ) : (
            data.history.map((h, i) => (
              <div key={h._id} className="rounded-xl border border-zinc-200 p-4 dark:border-zinc-800">
                <div className="mb-3 flex flex-wrap items-center gap-2 text-sm">
                  <span className="flex h-7 w-7 items-center justify-center rounded-full bg-brand-500 text-[11px] font-semibold text-white">
                    {initials(h.recordedByName || "?")}
                  </span>
                  <span className="font-medium">{h.recordedByName || "Unknown user"}</span>
                  <span className="inline-flex items-center gap-1 text-xs text-zinc-500">
                    <Clock size={12} /> {fmtWhen(h.createdAt)}
                  </span>
                  {i === 0 && (
                    <span className="ml-auto rounded-full bg-brand-50 px-2 py-0.5 text-xs font-medium text-brand-700 dark:bg-brand-500/15 dark:text-brand-300">
                      Latest
                    </span>
                  )}
                </div>
                <dl className="grid gap-3 sm:grid-cols-2">
                  {cats.map((c) => (
                    <div key={c}>
                      <dt className="mb-1 text-xs text-zinc-500">{LABEL[c]}</dt>
                      <dd>
                        <Cell e={h.enquiry} cat={c} />
                      </dd>
                    </div>
                  ))}
                </dl>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}

/** "Test TeleCaller" -> "TT". */
function initials(name: string) {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  return ((parts[0]?.[0] ?? "") + (parts[1]?.[0] ?? "")).toUpperCase() || "?";
}

/** A crop name tidied for display: "banana_tissue" -> "Banana tissue". */
const cropLabel = (name: string) =>
  name.replace(/[_-]+/g, " ").replace(/\s+/g, " ").trim().replace(/^\w/, (c) => c.toUpperCase()) || "Crop";

const fmtAcres = (a: number | null) => (a == null ? null : `${a % 1 === 0 ? a : a.toFixed(2)} ac`);

/** One crop as a readable line, e.g. "Banana · Grand Naine · 2 ac · Contract". */
function cropLine(c: EnquiryCrop) {
  const bits = [cropLabel(c.name)];
  if (c.variety) bits.push(c.variety);
  if (c.area != null) bits.push(`${c.area % 1 === 0 ? c.area : c.area.toFixed(2)} ac`);
  if (c.farmingType) bits.push(c.farmingType === "contract" ? "Contract" : "Regular");
  if (c.dop) bits.push(`Planted ${fmtDop(c.dop)}`);
  return bits.join(" · ");
}

/** The crops a farmer grows, as chips: the first few, then "+N". */
function CropChips({ crops, limit = 2 }: { crops: EnquiryCrop[]; limit?: number }) {
  if (!crops.length) return <span className="text-xs text-zinc-400">—</span>;
  const shown = crops.slice(0, limit);
  const rest = crops.length - shown.length;
  return (
    <div className="flex flex-wrap items-center gap-1">
      {shown.map((c, i) => (
        <span
          key={`${c.name}-${i}`}
          title={cropLine(c)}
          className="inline-flex max-w-[11rem] items-center gap-1 truncate rounded-full bg-emerald-50 px-2 py-0.5 text-xs font-medium text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300"
        >
          <Sprout size={11} className="shrink-0" />
          <span className="truncate">{cropLabel(c.name)}</span>
          {c.area != null && <span className="shrink-0 font-normal text-emerald-600/80 dark:text-emerald-400/80">{c.area % 1 === 0 ? c.area : c.area.toFixed(1)}ac</span>}
        </span>
      ))}
      {rest > 0 && (
        <span
          title={crops.slice(limit).map(cropLine).join("\n")}
          className="rounded-full bg-zinc-100 px-2 py-0.5 text-xs font-medium text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300"
        >
          +{rest}
        </span>
      )}
    </div>
  );
}

/** A farmer's total land, or a dash. */
function LandCell({ acres }: { acres: number | null }) {
  const label = fmtAcres(acres);
  if (!label) return <span className="text-xs text-zinc-400">—</span>;
  return (
    <span className="inline-flex items-center gap-1 whitespace-nowrap font-medium tabular-nums">
      <Ruler size={12} className="text-zinc-400" />
      {label}
    </span>
  );
}

/** Which department a farmer said Yes to (for the department filter). */
const SAID_YES: Record<EnquiryCategory, (e: EnquiryAnswers) => boolean> = {
  tractor: (e) => e.tractorImplements === true || e.implements.length > 0,
  drip: (e) => e.dripIrrigation === true,
  insurance: (e) => e.insurance === true,
  kcc: (e) => e.kccLowCost === true,
  chemicals: (e) => e.chemicals === true,
  banana: (e) => e.bananaTissueCulture === true,
};

/**
 * The day an enquiry counts on: when it was last recorded, or (saved before
 * the app kept that) when the farmer was added.
 */
const enquiryDate = (r: EnquiryRow) => r.enquiryAt ?? r.createdAt;

const when = (iso?: string | null) => (iso ? new Date(iso) : null);

/** One department's answer as text: "Yes: Rotavators, Mulcher", "No", or blank when not asked. */
function answerText(e: EnquiryAnswers, cat: EnquiryCategory) {
  const items =
    cat === "tractor"
      ? e.implements.map((k) => IMPLEMENTS[k] ?? k)
      : cat === "drip"
        ? e.dripParts.map((k) => DRIP_PARTS[k] ?? k)
        : [];
  if (SAID_YES[cat](e)) return items.length ? `Yes: ${items.join(", ")}` : "Yes";
  const answer = {
    tractor: e.tractorImplements,
    drip: e.dripIrrigation,
    insurance: e.insurance,
    kcc: e.kccLowCost,
    chemicals: e.chemicals,
    banana: e.bananaTissueCulture,
  }[cat];
  return answer === false ? "No" : "";
}

/** A line per bank, in the same order in every bank column. */
const bankLines = (r: EnquiryRow, pick: (b: EnquiryBankEntry) => string) =>
  (r.banks ?? []).map((b) => `${b.bankName}: ${pick(b) || "-"}`).join("; ");

/** Every column an enquiries download can carry; only the departments this account handles. */
const exportColumns = (categories: EnquiryCategory[]): ExportColumn<EnquiryRow>[] => [
  { key: "name", label: "Farmer", value: (r) => r.name },
  { key: "mobile", label: "Mobile", value: (r) => r.mobile },
  { key: "enquiryDate", label: "Enquiry date", value: (r) => when(enquiryDate(r)) },
  { key: "village", label: "Village", value: (r) => r.village },
  { key: "taluk", label: "Taluk", value: (r) => r.taluk },
  { key: "district", label: "District", value: (r) => r.district },
  { key: "crops", label: "Crops", value: (r) => r.crops.map((c) => cropLabel(c.name)).join(", ") },
  { key: "dop", label: "D.O.P (date of planting)", value: (r) => dopText(r.crops.map((c) => ({ name: c.name, dop: c.dop ?? null }))) },
  { key: "acres", label: "Land (acres)", value: (r) => r.acres },
  ...categories.map((c) => ({ key: `dept_${c}`, label: LABEL[c], value: (r: EnquiryRow) => answerText(r.enquiry, c) })),
  { key: "enquiryBy", label: "Enquiry by", value: (r) => r.enquiryByName },
  { key: "assignedTo", label: "Assigned to", value: (r) => (r.assignedTo ?? []).map((a) => a.label).join(", ") },
  { key: "onboardedBy", label: "Onboarded by", value: (r) => r.onboardedByName },
  { key: "createdAt", label: "Onboarded on", value: (r) => when(r.createdAt) },
  { key: "banks", label: "Banks and status", value: (r) => bankLines(r, (b) => statusLabel(b.status)) },
  { key: "bankRefs", label: "Bank ref. IDs", value: (r) => bankLines(r, (b) => b.bankRef) },
  { key: "bankNotes", label: "Bank remarks", value: (r) => bankLines(r, (b) => b.notes) },
  { key: "status", label: "Status", value: (r) => ENQUIRY_STATUS[r.status ?? "in_progress"]?.label ?? r.status },
  { key: "statusReason", label: "Status reason", value: (r) => r.statusReason || r.followUpReason },
  { key: "followUpAt", label: "Follow-up date", value: (r) => when(r.followUpAt) },
  { key: "statusBy", label: "Status set by", value: (r) => r.statusBy },
  { key: "statusAt", label: "Status set on", value: (r) => when(r.statusAt) },
  { key: "lastCallAt", label: "Last call", value: (r) => when(r.lastCall?.at) },
  { key: "lastCallStatus", label: "Last call status", value: (r) => (r.lastCall ? (CALL_LABEL[r.lastCall.status] ?? r.lastCall.status) : "") },
  { key: "lastCallBy", label: "Last called by", value: (r) => r.lastCall?.by },
  { key: "callCount", label: "Calls made", value: (r) => r.callCount ?? 0 },
];

/**
 * Enquiries - farmers who said Yes to an enquiry department (tractor
 * implements, drip irrigation, insurance, KCC low cost). Each user sees the
 * departments assigned to them; the Super admin sees all.
 */
export default function EnquiriesPage() {
  const { admin } = useAuth();
  const rowLink = useRowLink();
  const canAssign = canDo(admin, "enquiries", "edit");
  const mayCall = canDo(admin, "calling", "view");
  const [search, setSearch] = useState("");
  const [rows, setRows] = useState<EnquiryRow[]>([]);
  const [categories, setCategories] = useState<EnquiryCategory[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [assignOpen, setAssignOpen] = useState(false);
  /** The farmer whose enquiry history is open. */
  const [historyFor, setHistoryFor] = useState<EnquiryRow | null>(null);
  /** Every lead this account sees, unfiltered by the search - what the cards count. */
  const [summaryRows, setSummaryRows] = useState<EnquiryRow[]>([]);
  /** The farmer whose enquiry status is being changed. */
  const [statusFor, setStatusFor] = useState<EnquiryRow | null>(null);
  /** Whether Exotel calling is set up on the server (assumed so on an older backend). */
  const [calling, setCalling] = useState<{ configured: boolean; missing: string[] }>({ configured: true, missing: [] });
  /** The farmer whose call window is open, and the call just placed (null: only their calls). */
  const [callFor, setCallFor] = useState<{ row: EnquiryRow; call: TeleCall | null } | null>(null);
  /** The farmer a call is being placed to. */
  const [placing, setPlacing] = useState<string | null>(null);
  /** Banks an enquiry can go to (the Bank column), and whether their popup is open. */
  const [banks, setBanks] = useState<EnquiryBank[]>([]);
  const [bankOpen, setBankOpen] = useState(false);
  /**
   * The farmer whose banks popup is open (by id, so it follows saves to the
   * row), opened on one bank's editor or on the add form.
   */
  const [banksFor, setBanksFor] = useState<{ id: string; entryId?: string; adding?: boolean } | null>(null);

  useEffect(() => {
    api
      .listEnquiryBanks()
      .then((r) => setBanks(r.items))
      // An older backend has no banks: the column then offers none.
      .catch(() => setBanks([]));
  }, []);

  /** Put a farmer's bank entries (after an add, edit or remove) on their row. */
  const putBanks = (farmerId: string, items: EnquiryBankEntry[]) => {
    const put = (list: EnquiryRow[]) => list.map((x) => (x._id === farmerId ? { ...x, banks: items } : x));
    setRows(put);
    setSummaryRows(put);
  };
  const banksRow = banksFor
    ? (rows.find((x) => x._id === banksFor.id) ?? summaryRows.find((x) => x._id === banksFor.id))
    : null;

  /** Ring this account's mobile, then the farmer; the call window follows the call. */
  const callFarmer = async (row: EnquiryRow) => {
    setPlacing(row._id);
    setError(null);
    try {
      const { call } = await api.callEnquiryFarmer(row._id);
      setCallFor({ row, call });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not place the call");
    } finally {
      setPlacing(null);
    }
  };

  /** Put a farmer's latest call on their row. */
  const putCalls = (farmerId: string, calls: TeleCall[]) => {
    const put = (list: EnquiryRow[]) =>
      list.map((x) => (x._id === farmerId ? { ...x, lastCall: lastCallFrom(calls), callCount: calls.length } : x));
    setRows(put);
    setSummaryRows(put);
  };

  /** Save a status (the dialog shows any error) and put it on the row. */
  const saveStatus = async (row: EnquiryRow, input: EnquiryStatusInput) => {
    const saved = await api.setEnquiryStatus(row._id, input);
    const put = (list: EnquiryRow[]) =>
      list.map((x) =>
        x._id === row._id
          ? {
              ...x,
              status: saved.status,
              followUpAt: saved.followUpAt,
              followUpReason: saved.followUpReason,
              statusReason: saved.statusReason,
              statusAt: saved.statusAt,
              statusBy: saved.statusBy,
            }
          : x
      );
    setRows(put);
    setSummaryRows(put);
    setStatusFor(null);
  };

  useEffect(() => {
    let live = true;
    const t = setTimeout(() => {
      setLoading(true);
      api
        .listEnquiries({ search: search.trim() || undefined })
        .then((r) => {
          if (!live) return;
          setRows(r.items);
          if (!search.trim()) {
            setSummaryRows(r.items);
            // Opened from a notification (/enquiries?farmer=<id>): show that farmer's history.
            const id = new URLSearchParams(window.location.search).get("farmer");
            if (id) {
              const row = r.items.find((x) => x._id === id);
              if (row) setHistoryFor(row);
              window.history.replaceState(null, "", "/enquiries");
            }
          }
          setCategories(r.categories);
          if (r.calling) setCalling(r.calling);
          setError(null);
        })
        .catch((e) => live && setError(e instanceof Error ? e.message : "Could not load enquiries"))
        .finally(() => live && setLoading(false));
      // Wait for a pause only while typing a search; the first load (and a
      // cleared search or a reload after assigning) fetches at once.
    }, search.trim() ? 300 : 0);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [search, reloadKey]);

  // Filters, all applied in the browser over the loaded rows. The dates are the
  // shared range from the bar under the top bar.
  const { from, to } = useDateRange();
  const [dept, setDept] = useState<"" | EnquiryCategory>("");
  const [district, setDistrict] = useState("");
  const [taluk, setTaluk] = useState("");
  const [crop, setCrop] = useState("");
  const [assign, setAssign] = useState<"" | "assigned" | "unassigned" | "land" | "noland">("");
  /** A bank id, or "none" for farmers with no bank yet. */
  const [bankFilter, setBankFilter] = useState("");
  /** A bank status: farmers with at least one bank (the picked one, if any) in it. */
  const [bankStatus, setBankStatus] = useState("");

  // Options come from what is loaded, so they only ever offer real values.
  const districts = useMemo(
    () => [...new Set(rows.map((r) => r.district).filter(Boolean))].sort((a, b) => a.localeCompare(b)),
    [rows]
  );
  const taluks = useMemo(
    () =>
      [...new Set(rows.filter((r) => !district || r.district === district).map((r) => r.taluk).filter(Boolean))].sort((a, b) =>
        a.localeCompare(b)
      ),
    [rows, district]
  );
  const crops = useMemo(
    () => [...new Set(rows.flatMap((r) => r.crops.map((c) => cropLabel(c.name))).filter(Boolean))].sort((a, b) => a.localeCompare(b)),
    [rows]
  );

  // A taluk no longer offered (its district changed, or a search narrowed the
  // rows) falls back to "all" without being stored stale - no reset effect.
  const activeTaluk = taluk && taluks.includes(taluk) ? taluk : "";

  const filtered = useMemo(
    () =>
      rows.filter((r) => {
        if (!inDateRange(enquiryDate(r), from, to)) return false;
        if (dept && !SAID_YES[dept](r.enquiry)) return false;
        if (district && r.district !== district) return false;
        if (activeTaluk && r.taluk !== activeTaluk) return false;
        if (crop && !r.crops.some((c) => cropLabel(c.name) === crop)) return false;
        const assigned = (r.assignedTo ?? []).length > 0;
        if (assign === "assigned" && !assigned) return false;
        if (assign === "unassigned" && assigned) return false;
        if (assign === "land" && r.acres == null) return false;
        if (assign === "noland" && r.acres != null) return false;
        const rb = r.banks ?? [];
        if (bankFilter === "none" && rb.length > 0) return false;
        if (bankFilter && bankFilter !== "none" && !rb.some((b) => b.bankId === bankFilter)) return false;
        // With a bank picked, the status is that bank's; otherwise any of the farmer's banks.
        if (bankStatus && !rb.some((b) => b.status === bankStatus && (!bankFilter || bankFilter === "none" || b.bankId === bankFilter)))
          return false;
        return true;
      }),
    [rows, from, to, dept, district, activeTaluk, crop, assign, bankFilter, bankStatus]
  );

  // The department cards count the same dates as the table.
  const datedSummary = useMemo(
    () => summaryRows.filter((r) => inDateRange(enquiryDate(r), from, to)),
    [summaryRows, from, to]
  );
  const columns = useMemo(() => exportColumns(categories), [categories]);

  const activeFilters = [dept, district, activeTaluk, crop, assign, bankFilter, bankStatus].filter(Boolean).length;
  // What the bar's one Clear filter resets on this screen, the search included.
  const clearFilters = () => {
    setSearch("");
    setDept("");
    setDistrict("");
    setTaluk("");
    setCrop("");
    setAssign("");
    setBankFilter("");
    setBankStatus("");
  };

  const filterKey = `${from}|${to}|${search}|${dept}|${district}|${activeTaluk}|${crop}|${assign}|${bankFilter}|${bankStatus}`;
  const { pageItems, pager, total } = usePaged(filtered, PAGE_SIZE, filterKey);

  // A notification clicked while already on this page: open that farmer's history.
  const rowsRef = useRef(summaryRows);
  useEffect(() => {
    rowsRef.current = summaryRows;
  }, [summaryRows]);
  useEffect(() => {
    const onOpen = (e: Event) => {
      const row = rowsRef.current.find((r) => r._id === (e as CustomEvent<string>).detail);
      if (row) setHistoryFor(row);
    };
    window.addEventListener("enquiry:open-history", onOpen);
    return () => window.removeEventListener("enquiry:open-history", onOpen);
  }, []);

  return (
    <div className="flex min-h-0 flex-col gap-4">
      

      {canAssign && assignOpen && (
        <AssignDialog onClose={() => setAssignOpen(false)} onSaved={() => setReloadKey((k) => k + 1)} />
      )}

      {banksRow && banksFor && (
        <FarmerBanksDialog
          // Each opening starts afresh (on the bank or the add form it was opened for).
          key={`${banksFor.id}:${banksFor.entryId ?? ""}:${banksFor.adding ? 1 : 0}`}
          farmer={{ _id: banksRow._id, name: banksRow.name, mobile: banksRow.mobile }}
          entries={banksRow.banks ?? []}
          banks={banks}
          focusEntryId={banksFor.entryId}
          startAdding={banksFor.adding}
          canManageList={canAssign}
          onOpenList={() => setBankOpen(true)}
          // Esc with the bank list open on top closes only the list.
          onClose={() => !bankOpen && setBanksFor(null)}
          onChanged={(items) => putBanks(banksRow._id, items)}
        />
      )}

      {/* After the farmer's popup, so "Add a bank to the list" opens on top of it. */}
      {canAssign && bankOpen && <BankDialog banks={banks} onClose={() => setBankOpen(false)} onChanged={setBanks} />}

      {historyFor && <HistoryDialog row={historyFor} onClose={() => setHistoryFor(null)} />}

      {statusFor && (
        <EnquiryStatusDialog
          farmerName={statusFor.name}
          current={statusFor.status ?? "in_progress"}
          followUpAt={statusFor.followUpAt}
          reason={statusFor.statusReason ?? statusFor.followUpReason}
          onClose={() => setStatusFor(null)}
          onSave={(input) => saveStatus(statusFor, input)}
        />
      )}

      {callFor && (
        <EnquiryCallDialog
          farmer={{
            _id: callFor.row._id,
            name: callFor.row.name,
            mobile: callFor.row.mobile,
            place: [callFor.row.village, callFor.row.taluk, callFor.row.district].filter(Boolean).join(", "),
          }}
          call={callFor.call}
          canCall={calling.configured}
          onClose={() => setCallFor(null)}
          onCalls={(calls) => putCalls(callFor.row._id, calls)}
        />
      )}

      {!calling.configured && (
        <p className="shrink-0 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800 dark:bg-amber-950/40 dark:text-amber-300">
          Calling through Exotel is not set up on the server yet (missing {calling.missing.join(", ")}).
        </p>
      )}

      <DepartmentSummary rows={datedSummary} categories={categories} active={dept} onPick={setDept} />

      {/* Search + filters on every dimension, in the bar under the top bar (a portal). */}
      <ScreenFilters onClear={search || activeFilters > 0 ? clearFilters : undefined}>
        <div className="filter-field wide">
          <span className="filter-label">Search</span>
          <div className="relative">
            <Search size={15} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-zinc-400" />
            <input
              aria-label="Search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              maxLength={100}
              placeholder="Name, mobile or place"
              className="filter-control pl-8 pr-8"
            />
            {search && (
              <button
                type="button"
                onClick={() => setSearch("")}
                aria-label="Clear search"
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-zinc-400 hover:text-zinc-600"
              >
                <X size={15} />
              </button>
            )}
          </div>
        </div>
        <div className="filter-field">
          <span className="filter-label">Department</span>
          <Select
            aria-label="Department"
            value={dept}
            onValueChange={(v) => setDept(v as "" | EnquiryCategory)}
            options={[{ value: "", label: "All departments" }, ...categories.map((c) => ({ value: c, label: LABEL[c] }))]}
          />
        </div>
        <div className="filter-field">
          <span className="filter-label">District</span>
          <Select
            aria-label="District"
            value={district}
            onValueChange={(v) => {
              setDistrict(v);
              setTaluk("");
            }}
            isSearch
            options={[{ value: "", label: "All districts" }, ...districts.map((d) => ({ value: d, label: d }))]}
          />
        </div>
        <div className="filter-field">
          <span className="filter-label">Taluk</span>
          <Select
            aria-label="Taluk"
            value={activeTaluk}
            onValueChange={setTaluk}
            isSearch
            options={[{ value: "", label: "All taluks" }, ...taluks.map((t) => ({ value: t, label: t }))]}
          />
        </div>
        <div className="filter-field">
          <span className="filter-label">Crop</span>
          <Select
            aria-label="Crop"
            value={crop}
            onValueChange={setCrop}
            isSearch
            options={[{ value: "", label: "All crops" }, ...crops.map((c) => ({ value: c, label: c }))]}
          />
        </div>
        <div className="filter-field">
          <span className="filter-label">Status</span>
          <Select
            aria-label="Assignment and land"
            value={assign}
            onValueChange={(v) => setAssign(v as typeof assign)}
            options={[
              { value: "", label: "Any status" },
              { value: "assigned", label: "Assigned" },
              { value: "unassigned", label: "Not assigned" },
              { value: "land", label: "Land recorded" },
              { value: "noland", label: "No land recorded" },
            ]}
          />
        </div>
        <div className="filter-field">
          <span className="filter-label">Bank</span>
          <Select
            aria-label="Bank"
            value={bankFilter}
            onValueChange={(v) => {
              setBankFilter(v);
              // A farmer with no bank has no bank status.
              if (v === "none") setBankStatus("");
            }}
            isSearch
            options={[
              { value: "", label: "Any bank" },
              { value: "none", label: "No bank yet" },
              ...banks.map((b) => ({ value: b._id, label: b.name })),
            ]}
          />
        </div>
        <div className="filter-field">
          <span className="filter-label">Bank status</span>
          <Select
            aria-label="Bank status"
            value={bankStatus}
            onValueChange={setBankStatus}
            disabled={bankFilter === "none"}
            options={[{ value: "", label: "Any status" }, ...BANK_STATUSES.map((s) => ({ value: s.key, label: s.label }))]}
          />
        </div>
        {/* Exactly the farmers the dates and filters leave, on every page of the table. */}
        <div className="filter-field w-fit">
          <span className="filter-label invisible" aria-hidden>
            Export
          </span>
          <ExcelExport
            id="enquiries"
            fileName="enquiries"
            columns={columns}
            rows={() => filtered}
            scope={`${describe(from, to)} · ${filtered.length} ${filtered.length === 1 ? "farmer" : "farmers"}`}
            compact
          />
        </div>
        {canAssign && (
          <div className="flex shrink-0 justify-end gap-2 ml-auto">
            <button
              type="button"
              onClick={() => setBankOpen(true)}
              className="flex items-center gap-1.5 rounded-lg border border-zinc-300 bg-white px-4 py-2 text-sm font-medium text-zinc-700 hover:bg-zinc-50 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:bg-zinc-800"
            >
              <Landmark size={15} /> Bank
            </button>
            <button
              type="button"
              onClick={() => setAssignOpen(true)}
              className="flex items-center gap-1.5 rounded-lg bg-brand-500 px-4 py-2 text-sm font-medium text-white hover:bg-brand-600"
            >
              <UserCog size={15} /> Assign enquiries
            </button>
          </div>
        )}
      </ScreenFilters>

      {/* How many the filters above leave, out of what is loaded. */}
      {/* <p className="shrink-0 text-xs font-medium tabular-nums text-zinc-600 dark:text-zinc-300">
        {filtered.length} {filtered.length === 1 ? "farmer" : "farmers"}
        {filtered.length !== rows.length && ` of ${rows.length}`}
      </p> */}

      {error && <p className="text-sm text-red-600">{error}</p>}

      {/* The same table as Field Sales: one line per farmer, Farmer pinned left
          and Call pinned right - the rest scrolls sideways between them.
          Clicking a row opens the farmer's enquiry history; the Call, Recording
          and Change buttons do their own thing (useRowLink skips them). */}
      <div className="table-wrap relative">
        {/* Loading: a spinner centred over the table. */}
        <LoadingOverlay show={loading} />
        <table className="data-table">
          <thead>
            <tr>
              <th className="pin-left pin-edge">Farmer</th>
              <th>Place</th>
              <th>Crops</th>
              <th>D.O.P</th>
              <th className="num">Land</th>
              {categories.map((c) => (
                <th key={c}>{LABEL[c]}</th>
              ))}
              <th>Enquiry by</th>
              <th>Assigned to</th>
              <th>Onboarded by</th>
              <th>Onboarded on</th>
              <th>Banks · Status · Ref. ID · Remarks</th>
              <th className={`pin-right pin-edge ${STATUS_COL}`}>Status</th>
              <th className={`pin-right ${CALL_COL}`}>Call</th>
            </tr>
          </thead>
          <tbody>
            {loading ? null : pageItems.length === 0 ? (
              <tr>
                <td colSpan={12 + categories.length} className="py-10 text-center text-zinc-500">
                  {categories.length === 0
                    ? "No enquiry department is assigned to you yet."
                    : search || activeFilters > 0
                      ? "No enquiries match these filters."
                      : from || to
                        ? "No enquiries on these dates. Pick other dates above, or clear them to see all."
                        : "No farmer enquiries yet."}
                </td>
              </tr>
            ) : (
              pageItems.map((r) => {
                const place = [r.village, r.taluk, r.district].filter(Boolean).join(", ");
                const assigned = r.assignedTo ?? [];
                const why = r.status === "follow_up" || r.status === "not_genuine" ? r.statusReason || r.followUpReason : "";
                return (
                  <tr key={r._id} aria-label={`Open ${r.name || "farmer"}'s enquiry history`} {...rowLink(() => setHistoryFor(r))}>
                    <td className="pin-left pin-edge">
                      <div className="font-medium">{r.name || "—"}</div>
                      <div className="text-xs text-zinc-500">{r.mobile}</div>
                    </td>
                    <td>
                      <div className="max-w-56 truncate text-zinc-600 dark:text-zinc-300" title={place}>
                        {place || "—"}
                      </div>
                    </td>
                    <td>
                      <CropChips crops={r.crops} />
                    </td>
                    <td>
                      <DopList plantings={r.crops.map((c) => ({ name: c.name, dop: c.dop ?? null }))} />
                    </td>
                    <td className="num">
                      <LandCell acres={r.acres} />
                    </td>
                    {categories.map((c) => (
                      <td key={c}>
                        <Cell e={r.enquiry} cat={c} />
                      </td>
                    ))}
                    <td>
                      {r.enquiryByName ? (
                        <>
                          <div className="font-medium">{r.enquiryByName}</div>
                          {r.enquiryAt && <div className="text-xs text-zinc-500">{fmtDate(r.enquiryAt)}</div>}
                        </>
                      ) : (
                        // Saved before the app kept who recorded each enquiry.
                        <span
                          className="text-xs text-zinc-400"
                          title="This enquiry was saved before the app started recording who shared it. It fills in the next time it is saved from the app."
                        >
                          Not recorded
                        </span>
                      )}
                    </td>
                    <td>
                      {/* Missing on an older backend: treated as nobody. */}
                      {assigned.length === 0 ? (
                        <span className="text-xs text-zinc-400" title="No one handles these departments yet - use Assign enquiries">
                          Not assigned
                        </span>
                      ) : (
                        <>
                          <div className="font-medium">
                            {assigned[0].label}
                            {assigned[0].type === "role" && <span className="ml-1 text-xs font-normal text-zinc-400">(role)</span>}
                            {assigned.length > 1 && (
                              <span
                                className="ml-1 text-xs font-normal text-zinc-500"
                                title={assigned.map((a) => `${a.label}: ${a.categories.map((c) => LABEL[c]).join(", ")}`).join("\n")}
                              >
                                +{assigned.length - 1} more
                              </span>
                            )}
                          </div>
                          <div className="max-w-56 truncate text-xs text-zinc-500">
                            {assigned[0].categories.map((c) => LABEL[c]).join(", ")}
                          </div>
                        </>
                      )}
                    </td>
                    <td className="text-zinc-600 dark:text-zinc-300">{r.onboardedByName || "—"}</td>
                    <td className="text-zinc-600 dark:text-zinc-300">{fmtDate(r.createdAt)}</td>
                    {/* The banks this enquiry went to; Add / Manage opens the farmer's banks (useRowLink ignores the button). */}
                    <td>
                      <BanksCell
                        entries={r.banks ?? []}
                        onEdit={(entryId) => setBanksFor({ id: r._id, entryId })}
                        onAdd={() => setBanksFor({ id: r._id, adding: true })}
                      />
                    </td>
                    <td className={`pin-right pin-edge ${STATUS_COL}`}>
                      <div className="flex items-center gap-2">
                        <EnquiryStatusPill status={r.status ?? "in_progress"} followUpAt={r.followUpAt} />
                        <button
                          type="button"
                          onClick={() => setStatusFor(r)}
                          className="rounded-md px-2 py-1 text-xs font-medium text-zinc-600 hover:bg-zinc-100 hover:text-zinc-900 dark:text-zinc-300 dark:hover:bg-zinc-900"
                        >
                          Change
                        </button>
                      </div>
                      {/* Why: a follow-up's reason, or why it is Not genuine; else who set it. */}
                      {why ? (
                        <div className="mt-0.5 max-w-48 truncate text-[11px] text-zinc-500" title={why}>
                          {why}
                        </div>
                      ) : r.statusBy ? (
                        <div className="mt-0.5 text-[11px] text-zinc-400">
                          by {r.statusBy}
                          {r.statusAt ? ` · ${fmtDate(r.statusAt)}` : ""}
                        </div>
                      ) : null}
                    </td>
                    {/* Call through Exotel, then the latest call's recording - pinned right, like Field Sales' Bill. */}
                    <td className={`pin-right ${CALL_COL}`}>
                      {/* Calling needs the Call button switch (Roles & Access), the server's rule; the
                          recording and history below stay for everyone. */}
                      {mayCall ? (
                      <button
                        type="button"
                        onClick={() => callFarmer(r)}
                        disabled={placing === r._id || !calling.configured}
                        title={calling.configured ? `Call ${r.name || r.mobile}` : "Calling through Exotel is not set up on the server yet"}
                        className="inline-flex items-center gap-1 rounded-md bg-emerald-500 px-2.5 py-1 text-xs font-medium text-white hover:bg-emerald-600 disabled:cursor-not-allowed disabled:opacity-40"
                      >
                        {placing === r._id ? <Loader label="" size={13} /> : <Phone size={13} />} Call
                      </button>
                      ) : (
                        <span className="text-[11px] text-zinc-400" title="Needs Call button on Roles & Access">
                          No call access
                        </span>
                      )}
                      {/* Under the button: the latest call's recording (or its status), opening every call. */}
                      {r.lastCall ? (
                        <button
                          type="button"
                          onClick={() => setCallFor({ row: r, call: null })}
                          title={[
                            CALL_LABEL[r.lastCall.status] ?? r.lastCall.status,
                            r.lastCall.durationSec > 0 ? fmtDuration(r.lastCall.durationSec) : "",
                            fmtCallWhen(r.lastCall.at),
                            r.lastCall.by ? `by ${r.lastCall.by}` : "",
                          ]
                            .filter(Boolean)
                            .join(" · ")}
                          className="mt-0.5 flex items-center gap-1 text-[11px] font-medium text-brand-600 hover:underline"
                        >
                          <PlayCircle size={12} />
                          {r.lastCall.hasRecording ? "Recording" : CALL_LABEL[r.lastCall.status] ?? "Calls"}
                          {(r.callCount ?? 0) > 1 ? ` (${r.callCount})` : ""}
                        </button>
                      ) : null}
                      {r.lastCall ? (
                        <LastCalledBy call={r.lastCall} />
                      ) : (
                        <div className="mt-0.5 text-[11px] text-zinc-400">Not called yet</div>
                      )}
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>
      {!loading && total > 0 && <Pagination {...pager} noun="farmers" alwaysShow className="shrink-0" />}
    </div>
  );
}
