"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { ArrowRight, Check, Clock, History, Landmark, Pencil, Plus, Trash2, X } from "lucide-react";

import {
  api,
  type EnquiryBank,
  type EnquiryBankEntry,
  type EnquiryBankEntryInput,
  type EnquiryBankEvent,
  type EnquiryBankState,
  type EnquiryBankStatus,
} from "../lib/api";
import { BANK_REF_MAX, NOTES_MAX, errorText } from "./enquiry-bank";
import { Loader } from "./loading";
import { Select } from "./ui";

// ------------------------------------------------------------------ status

/** Each status, in the order an application moves through them. */
export const BANK_STATUSES: { key: EnquiryBankStatus; label: string; pill: string; dot: string }[] = [
  { key: "applied", label: "Applied", pill: "bg-zinc-100 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-200", dot: "bg-zinc-400" },
  { key: "in_process", label: "In process", pill: "bg-amber-50 text-amber-700 dark:bg-amber-950/50 dark:text-amber-300", dot: "bg-amber-500" },
  { key: "sanctioned", label: "Sanctioned", pill: "bg-sky-50 text-sky-700 dark:bg-sky-950/50 dark:text-sky-300", dot: "bg-sky-500" },
  { key: "disbursed", label: "Disbursed", pill: "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300", dot: "bg-emerald-500" },
  { key: "rejected", label: "Rejected", pill: "bg-red-50 text-red-700 dark:bg-red-950/50 dark:text-red-300", dot: "bg-red-500" },
];
const STATUS = Object.fromEntries(BANK_STATUSES.map((s) => [s.key, s])) as Record<EnquiryBankStatus, (typeof BANK_STATUSES)[number]>;
export const statusLabel = (s: EnquiryBankStatus | null | undefined) => (s ? (STATUS[s]?.label ?? s) : "—");

/** Statuses that carry a sanctioned amount / a disbursed amount. */
const HAS_SANCTION = new Set<EnquiryBankStatus>(["sanctioned", "disbursed"]);
const HAS_DISBURSAL = new Set<EnquiryBankStatus>(["disbursed"]);

export function BankStatusPill({ status, small }: { status: EnquiryBankStatus; small?: boolean }) {
  const s = STATUS[status] ?? STATUS.applied;
  return (
    <span
      className={`inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full font-medium ${s.pill} ${
        small ? "px-1.5 py-px text-[10px]" : "px-2 py-0.5 text-xs"
      }`}
    >
      <span className={`h-1.5 w-1.5 rounded-full ${s.dot}`} />
      {s.label}
    </span>
  );
}

// ------------------------------------------------------------------ formatting

export const fmtINR = (n: number | null | undefined) =>
  n == null ? "—" : `₹${n.toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;

/** 'YYYY-MM-DD' as "15 Dec 2026", without any timezone shift. */
export const fmtDay = (d: string | null | undefined) => {
  if (!d) return "—";
  const [y, m, day] = d.split("-").map(Number);
  return new Date(y, m - 1, day).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });
};

const fmtWhen = (iso: string) =>
  new Date(iso).toLocaleString("en-IN", { day: "2-digit", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" });

const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

// ------------------------------------------------------------------ the form

type Form = {
  bankId: string;
  status: EnquiryBankStatus;
  bankRef: string;
  notes: string;
  sanctionedAmount: string;
  sanctionedOn: string;
  disbursedAmount: string;
  disbursedOn: string;
  note: string;
};

const BLANK: Form = {
  bankId: "",
  status: "applied",
  bankRef: "",
  notes: "",
  sanctionedAmount: "",
  sanctionedOn: "",
  disbursedAmount: "",
  disbursedOn: "",
  note: "",
};

const toForm = (e: EnquiryBankEntry): Form => ({
  bankId: e.bankId,
  status: e.status,
  bankRef: e.bankRef,
  notes: e.notes,
  sanctionedAmount: e.sanctionedAmount == null ? "" : String(e.sanctionedAmount),
  sanctionedOn: e.sanctionedOn ?? "",
  disbursedAmount: e.disbursedAmount == null ? "" : String(e.disbursedAmount),
  disbursedOn: e.disbursedOn ?? "",
  note: "",
});

const amount = (s: string) => (s.trim() === "" ? null : Number(s));

/** Everything the form holds, as the API takes it. Hidden amounts are sent unchanged, so nothing is lost. */
const fromForm = (f: Form): EnquiryBankEntryInput => ({
  bankId: f.bankId,
  status: f.status,
  bankRef: f.bankRef.trim(),
  notes: f.notes.trim(),
  sanctionedAmount: amount(f.sanctionedAmount),
  sanctionedOn: f.sanctionedOn || null,
  disbursedAmount: amount(f.disbursedAmount),
  disbursedOn: f.disbursedOn || null,
  note: f.note.trim() || undefined,
});

/** Whether the form differs from the saved entry (or carries a note). */
function isDirty(f: Form, e: EnquiryBankEntry) {
  const a = fromForm(f);
  return (
    a.bankId !== e.bankId ||
    a.status !== e.status ||
    a.bankRef !== e.bankRef ||
    a.notes !== e.notes ||
    a.sanctionedAmount !== e.sanctionedAmount ||
    a.sanctionedOn !== e.sanctionedOn ||
    a.disbursedAmount !== e.disbursedAmount ||
    a.disbursedOn !== e.disbursedOn ||
    !!a.note
  );
}

const LABEL_CLS = "mb-1 block text-xs font-medium text-zinc-500";

/** Pick a status: one button per step, the current one filled. */
function StatusPicker({ value, onChange, disabled }: { value: EnquiryBankStatus; onChange: (s: EnquiryBankStatus) => void; disabled?: boolean }) {
  return (
    <div role="radiogroup" aria-label="Status" className="flex flex-wrap gap-1.5">
      {BANK_STATUSES.map((s) => {
        const on = value === s.key;
        return (
          <button
            key={s.key}
            type="button"
            role="radio"
            aria-checked={on}
            disabled={disabled}
            onClick={() => onChange(s.key)}
            className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium transition disabled:opacity-50 ${
              on
                ? `${s.pill} border-transparent ring-2 ring-brand-500/40`
                : "border-zinc-200 text-zinc-600 hover:border-zinc-300 hover:bg-zinc-50 dark:border-zinc-700 dark:text-zinc-300 dark:hover:bg-zinc-900"
            }`}
          >
            <span className={`h-1.5 w-1.5 rounded-full ${s.dot}`} />
            {s.label}
          </button>
        );
      })}
    </div>
  );
}

/**
 * The fields of one bank entry, for adding and for editing: bank, status,
 * Ref. ID, the amounts and dates its status calls for, remarks, and a note
 * for the history.
 */
function EntryFields({
  form,
  set,
  bankOptions,
  disabled,
  editing,
}: {
  form: Form;
  set: (patch: Partial<Form>) => void;
  bankOptions: EnquiryBank[];
  disabled?: boolean;
  editing?: boolean;
}) {
  const pickStatus = (s: EnquiryBankStatus) => {
    const patch: Partial<Form> = { status: s };
    // Moving to Sanctioned / Disbursed: date it today unless a date is already there.
    if (HAS_SANCTION.has(s) && !form.sanctionedOn) patch.sanctionedOn = today();
    if (HAS_DISBURSAL.has(s) && !form.disbursedOn) patch.disbursedOn = today();
    set(patch);
  };

  return (
    <div className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <span className={LABEL_CLS}>Bank</span>
          <Select
            aria-label="Bank"
            value={form.bankId}
            onValueChange={(v) => set({ bankId: v })}
            disabled={disabled}
            placeholder="Select bank"
            className="w-full"
            options={bankOptions.map((b) => ({ value: b._id, label: b.name }))}
          />
        </div>
        <label>
          <span className={LABEL_CLS}>Bank Ref. ID</span>
          <input
            value={form.bankRef}
            onChange={(e) => set({ bankRef: e.target.value })}
            maxLength={BANK_REF_MAX}
            disabled={disabled}
            placeholder="e.g. AXS/KCC/2026/0142"
            className="filter-control w-full"
          />
        </label>
      </div>

      <div>
        <span className={LABEL_CLS}>Status</span>
        <StatusPicker value={form.status} onChange={pickStatus} disabled={disabled} />
      </div>

      {HAS_SANCTION.has(form.status) && (
        <div className="grid gap-3 rounded-lg bg-sky-50/60 p-3 sm:grid-cols-2 dark:bg-sky-950/20">
          <label>
            <span className={LABEL_CLS}>Sanctioned amount (₹)</span>
            <input
              type="number"
              inputMode="decimal"
              min={0}
              step="0.01"
              value={form.sanctionedAmount}
              onChange={(e) => set({ sanctionedAmount: e.target.value })}
              disabled={disabled}
              placeholder="Optional"
              className="filter-control w-full"
            />
          </label>
          <label>
            <span className={LABEL_CLS}>Sanctioned on</span>
            <input
              type="date"
              value={form.sanctionedOn}
              onChange={(e) => set({ sanctionedOn: e.target.value })}
              disabled={disabled}
              className="filter-control w-full"
            />
          </label>
        </div>
      )}
      {HAS_DISBURSAL.has(form.status) && (
        <div className="grid gap-3 rounded-lg bg-emerald-50/60 p-3 sm:grid-cols-2 dark:bg-emerald-950/20">
          <label>
            <span className={LABEL_CLS}>Disbursed amount (₹)</span>
            <input
              type="number"
              inputMode="decimal"
              min={0}
              step="0.01"
              value={form.disbursedAmount}
              onChange={(e) => set({ disbursedAmount: e.target.value })}
              disabled={disabled}
              placeholder="Optional"
              className="filter-control w-full"
            />
          </label>
          <label>
            <span className={LABEL_CLS}>Disbursed on</span>
            <input
              type="date"
              value={form.disbursedOn}
              onChange={(e) => set({ disbursedOn: e.target.value })}
              disabled={disabled}
              className="filter-control w-full"
            />
          </label>
        </div>
      )}

      <label className="block">
        <span className={LABEL_CLS}>Remarks</span>
        <textarea
          value={form.notes}
          onChange={(e) => set({ notes: e.target.value })}
          maxLength={NOTES_MAX}
          disabled={disabled}
          rows={2}
          placeholder="Remarks / notes for this bank"
          className="filter-control !h-auto w-full resize-y py-1.5 text-sm"
        />
        <span
          className={`block text-right text-[11px] tabular-nums ${form.notes.length >= NOTES_MAX * 0.9 ? "text-amber-600" : "text-zinc-400"}`}
        >
          {form.notes.length}/{NOTES_MAX}
        </span>
      </label>

      <label className="block">
        <span className={LABEL_CLS}>Note for the history (optional)</span>
        <input
          value={form.note}
          onChange={(e) => set({ note: e.target.value })}
          maxLength={NOTES_MAX}
          disabled={disabled}
          placeholder={editing ? "Why this change, e.g. Bank asked for land records" : "e.g. Application handed in at the branch"}
          className="filter-control w-full"
        />
      </label>
    </div>
  );
}

// ------------------------------------------------------------------ history

const FIELD_LABEL: Record<string, string> = {
  bank: "Bank",
  bankRef: "Ref. ID",
  notes: "Remarks",
  sanctionedAmount: "Sanctioned amount",
  sanctionedOn: "Sanctioned on",
  disbursedAmount: "Disbursed amount",
  disbursedOn: "Disbursed on",
};

function fmtField(key: string, v: unknown) {
  if (v === null || v === undefined || v === "") return "—";
  if (key.endsWith("Amount")) return fmtINR(Number(v));
  if (key.endsWith("On")) return fmtDay(String(v));
  return String(v);
}

/** What one history event says, line by line. */
function eventLines(e: EnquiryBankEvent): { head: ReactNode; details: string[] } {
  const details = Object.entries(e.changes ?? {}).map(([k, [from, to]]) =>
    k === "notes"
      ? to
        ? `Remarks: “${String(to)}”`
        : "Remarks cleared"
      : `${FIELD_LABEL[k] ?? k}: ${fmtField(k, from)} → ${fmtField(k, to)}`
  );
  if (e.kind === "added") {
    return {
      head: (
        <>
          Added <b>{e.bankName}</b> as {e.toStatus ? <BankStatusPill status={e.toStatus} small /> : "Applied"}
        </>
      ),
      details,
    };
  }
  if (e.kind === "removed") {
    return {
      head: (
        <>
          Removed <b>{e.bankName}</b>
          {e.fromStatus && (
            <>
              {" "}
              (was <BankStatusPill status={e.fromStatus} small />)
            </>
          )}
        </>
      ),
      details,
    };
  }
  return {
    head:
      e.fromStatus && e.toStatus ? (
        <>
          <b>{e.bankName}</b> <BankStatusPill status={e.fromStatus} small /> <ArrowRight size={11} className="inline text-zinc-400" />{" "}
          <BankStatusPill status={e.toStatus} small />
        </>
      ) : details.length ? (
        <>
          Updated <b>{e.bankName}</b>
        </>
      ) : (
        <>
          Note on <b>{e.bankName}</b>
        </>
      ),
    details,
  };
}

/** The history as a timeline, newest first. */
function Timeline({ events, empty }: { events: EnquiryBankEvent[]; empty: string }) {
  if (!events.length) return <p className="py-4 text-center text-sm text-zinc-500">{empty}</p>;
  return (
    <ol className="relative ml-2 space-y-4 border-l border-zinc-200 pl-5 dark:border-zinc-800">
      {events.map((e) => {
        const { head, details } = eventLines(e);
        const dot =
          e.kind === "removed"
            ? "bg-red-500"
            : e.toStatus
              ? (STATUS[e.toStatus]?.dot ?? "bg-brand-500")
              : "bg-brand-500";
        return (
          <li key={e._id} className="relative">
            <span className={`absolute -left-[1.6rem] top-1 h-2.5 w-2.5 rounded-full ring-4 ring-white dark:ring-zinc-950 ${dot}`} />
            <div className="flex flex-wrap items-center gap-1 text-sm">{head}</div>
            {details.length > 0 && (
              <ul className="mt-1 space-y-0.5 text-xs text-zinc-600 dark:text-zinc-400">
                {details.map((d) => (
                  <li key={d} className="break-words">
                    {d}
                  </li>
                ))}
              </ul>
            )}
            {e.note && (
              <p className="mt-1 rounded-md bg-zinc-50 px-2 py-1 text-xs italic text-zinc-700 dark:bg-zinc-900 dark:text-zinc-300">
                {e.note}
              </p>
            )}
            <div className="mt-1 flex items-center gap-1 text-[11px] text-zinc-400">
              <Clock size={11} /> {fmtWhen(e.createdAt)}
              {e.byName && <> · {e.byName}</>}
            </div>
          </li>
        );
      })}
    </ol>
  );
}

// ------------------------------------------------------------------ one entry

/** One bank entry: read-only details with Edit, History and Remove; or its edit form. */
function EntryCard({
  entry,
  events,
  bankOptions,
  editing,
  onEdit,
  onCancel,
  onSave,
  onRemove,
}: {
  entry: EnquiryBankEntry;
  /** This entry's history, newest first. */
  events: EnquiryBankEvent[];
  bankOptions: EnquiryBank[];
  editing: boolean;
  onEdit: () => void;
  onCancel: () => void;
  onSave: (input: EnquiryBankEntryInput) => Promise<void>;
  onRemove: () => Promise<void>;
}) {
  const [form, setForm] = useState<Form>(() => toForm(entry));
  const [busy, setBusy] = useState<"save" | "remove" | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [showHistory, setShowHistory] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const ref = useRef<HTMLLIElement>(null);

  // Opening the editor starts it from what is saved, and brings the card into view.
  const [wasEditing, setWasEditing] = useState(editing);
  if (editing !== wasEditing) {
    setWasEditing(editing);
    if (editing) {
      setForm(toForm(entry));
      setError(null);
    }
  }
  useEffect(() => {
    if (editing) ref.current?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [editing]);

  const run = async (kind: "save" | "remove", fn: () => Promise<void>) => {
    setBusy(kind);
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError(errorText(e, kind === "save" ? "Could not save" : "Could not remove"));
    } finally {
      setBusy(null);
    }
  };

  const dirty = editing && isDirty(form, entry);
  const by = entry.statusBy || entry.updatedBy || entry.createdBy;

  return (
    <li
      ref={ref}
      className={`rounded-xl border p-4 transition ${
        editing ? "border-brand-400 ring-2 ring-brand-500/20 dark:border-brand-500/60" : "border-zinc-200 dark:border-zinc-800"
      }`}
    >
      {/* Header: bank, status, actions */}
      <div className="flex flex-wrap items-center gap-2">
        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-zinc-100 text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300">
          <Landmark size={16} />
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="truncate font-semibold">{entry.bankName}</span>
            <BankStatusPill status={entry.status} />
          </div>
          <div className="text-[11px] text-zinc-400">
            {statusLabel(entry.status)} {by ? `by ${by}` : ""} · {fmtWhen(entry.statusAt)}
          </div>
        </div>
        {!editing && (
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => setShowHistory((v) => !v)}
              aria-expanded={showHistory}
              className="flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium text-zinc-600 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-900"
            >
              <History size={12} /> History{events.length ? ` (${events.length})` : ""}
            </button>
            <button
              type="button"
              onClick={onEdit}
              className="flex items-center gap-1 rounded-md bg-brand-50 px-2.5 py-1 text-xs font-medium text-brand-700 hover:bg-brand-100 dark:bg-brand-500/15 dark:text-brand-300"
            >
              <Pencil size={12} /> Edit
            </button>
          </div>
        )}
      </div>

      {editing ? (
        <div className="mt-4">
          <EntryFields form={form} set={(p) => setForm((f) => ({ ...f, ...p }))} bankOptions={bankOptions} disabled={!!busy} editing />
          {error && <p className="mt-2 text-sm text-red-600">{error}</p>}
          <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-zinc-100 pt-3 dark:border-zinc-900">
            {confirming ? (
              <>
                <span className="text-xs text-zinc-600 dark:text-zinc-300">Remove {entry.bankName} from this farmer?</span>
                <button
                  type="button"
                  onClick={() => run("remove", onRemove)}
                  disabled={!!busy}
                  className="flex items-center gap-1 rounded-md bg-red-600 px-2.5 py-1 text-xs font-medium text-white hover:bg-red-700 disabled:opacity-50"
                >
                  {busy === "remove" ? <Loader label="" size={12} /> : <Trash2 size={12} />} Remove
                </button>
                <button
                  type="button"
                  onClick={() => setConfirming(false)}
                  disabled={!!busy}
                  className="rounded-md px-2.5 py-1 text-xs font-medium text-zinc-600 hover:bg-zinc-100 disabled:opacity-50 dark:text-zinc-300 dark:hover:bg-zinc-900"
                >
                  Keep
                </button>
              </>
            ) : (
              <button
                type="button"
                onClick={() => setConfirming(true)}
                disabled={!!busy}
                className="flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-medium text-red-600 hover:bg-red-50 disabled:opacity-50 dark:hover:bg-red-950/40"
              >
                <Trash2 size={12} /> Remove bank
              </button>
            )}
            <span className="flex-1" />
            <button
              type="button"
              onClick={onCancel}
              disabled={!!busy}
              className="rounded-md px-3 py-1.5 text-xs font-medium text-zinc-600 hover:bg-zinc-100 disabled:opacity-50 dark:text-zinc-300 dark:hover:bg-zinc-900"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={() => run("save", () => onSave(fromForm(form)))}
              disabled={!dirty || !!busy || !form.bankId}
              className="flex items-center gap-1 rounded-md bg-brand-500 px-3 py-1.5 text-xs font-medium text-white hover:bg-brand-600 disabled:cursor-not-allowed disabled:opacity-40"
            >
              {busy === "save" ? <Loader label="" size={12} /> : <Check size={12} />} Save changes
            </button>
          </div>
        </div>
      ) : (
        <>
          {/* Details */}
          <dl className="mt-3 grid gap-x-4 gap-y-2 text-sm sm:grid-cols-3">
            <div>
              <dt className="text-[11px] uppercase tracking-wide text-zinc-400">Ref. ID</dt>
              <dd className="break-all font-medium">{entry.bankRef || <span className="text-zinc-400">—</span>}</dd>
            </div>
            <div>
              <dt className="text-[11px] uppercase tracking-wide text-zinc-400">Sanctioned</dt>
              <dd className="font-medium tabular-nums">
                {entry.sanctionedAmount != null || entry.sanctionedOn ? (
                  <>
                    {fmtINR(entry.sanctionedAmount)}
                    {entry.sanctionedOn && <span className="block text-xs font-normal text-zinc-500">{fmtDay(entry.sanctionedOn)}</span>}
                  </>
                ) : (
                  <span className="text-zinc-400">—</span>
                )}
              </dd>
            </div>
            <div>
              <dt className="text-[11px] uppercase tracking-wide text-zinc-400">Disbursed</dt>
              <dd className="font-medium tabular-nums">
                {entry.disbursedAmount != null || entry.disbursedOn ? (
                  <>
                    {fmtINR(entry.disbursedAmount)}
                    {entry.disbursedOn && <span className="block text-xs font-normal text-zinc-500">{fmtDay(entry.disbursedOn)}</span>}
                  </>
                ) : (
                  <span className="text-zinc-400">—</span>
                )}
              </dd>
            </div>
          </dl>
          {entry.notes && (
            <p className="mt-3 whitespace-pre-wrap break-words rounded-lg bg-zinc-50 px-3 py-2 text-sm text-zinc-700 dark:bg-zinc-900 dark:text-zinc-300">
              {entry.notes}
            </p>
          )}
          {showHistory && (
            <div className="mt-4 border-t border-zinc-100 pt-3 dark:border-zinc-900">
              <Timeline events={events} empty="No history for this bank yet." />
            </div>
          )}
        </>
      )}
    </li>
  );
}

// ------------------------------------------------------------------ the popup

/** Totals over a farmer's banks: how many in each status, and the money sanctioned / disbursed. */
function Summary({ entries }: { entries: EnquiryBankEntry[] }) {
  if (!entries.length) return null;
  const sanctioned = entries.reduce((s, e) => s + (e.sanctionedAmount ?? 0), 0);
  const disbursed = entries.reduce((s, e) => s + (e.disbursedAmount ?? 0), 0);
  return (
    <div className="flex flex-wrap items-center gap-2">
      {BANK_STATUSES.map((s) => {
        const n = entries.filter((e) => e.status === s.key).length;
        return n ? (
          <span key={s.key} className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium ${s.pill}`}>
            <span className={`h-1.5 w-1.5 rounded-full ${s.dot}`} />
            {n} {s.label}
          </span>
        ) : null;
      })}
      <span className="flex-1" />
      {sanctioned > 0 && (
        <span className="text-xs text-zinc-500">
          Sanctioned <b className="tabular-nums text-zinc-800 dark:text-zinc-100">{fmtINR(sanctioned)}</b>
        </span>
      )}
      {disbursed > 0 && (
        <span className="text-xs text-zinc-500">
          Disbursed <b className="tabular-nums text-zinc-800 dark:text-zinc-100">{fmtINR(disbursed)}</b>
        </span>
      )}
    </div>
  );
}

/**
 * One farmer's banks as a popup. The Banks tab lists every bank their enquiry
 * went to as a card (status, Ref. ID, amounts, remarks) with its own Edit,
 * History and Remove, and a form to add another; the History tab is every
 * change to them, removed banks included. A bank can be added once per farmer.
 */
export function FarmerBanksDialog({
  farmer,
  entries,
  banks,
  focusEntryId,
  startAdding,
  canManageList,
  onOpenList,
  onClose,
  onChanged,
}: {
  farmer: { _id: string; name: string; mobile: string };
  entries: EnquiryBankEntry[];
  banks: EnquiryBank[];
  /** Open with this entry's editor showing (its pencil in the table). */
  focusEntryId?: string | null;
  /** Open with the add form showing. */
  startAdding?: boolean;
  /** Whether this account may add banks to the list (offers the shortcut when none are left). */
  canManageList: boolean;
  onOpenList: () => void;
  onClose: () => void;
  /** The farmer's entries after a change. */
  onChanged: (items: EnquiryBankEntry[]) => void;
}) {
  const [tab, setTab] = useState<"banks" | "history">("banks");
  const [events, setEvents] = useState<EnquiryBankEvent[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(focusEntryId ?? null);
  const [adding, setAdding] = useState(!!startAdding || entries.length === 0);
  const [form, setForm] = useState<Form>(BLANK);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const used = new Set(entries.map((e) => e.bankId));
  const free = banks.filter((b) => !used.has(b._id));

  // The latest entries and the history (the row's entries may be a moment old).
  const onChangedRef = useRef(onChanged);
  useEffect(() => {
    onChangedRef.current = onChanged;
  }, [onChanged]);
  useEffect(() => {
    api
      .getEnquiryBankEntries(farmer._id)
      .then((s) => {
        setEvents(s.events);
        onChangedRef.current(s.items);
      })
      .catch((e) => setLoadError(errorText(e, "Could not load the history")));
  }, [farmer._id]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      // Esc first leaves an editor, then closes.
      if (editingId) setEditingId(null);
      else onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose, editingId]);

  const apply = (s: EnquiryBankState) => {
    onChanged(s.items);
    setEvents(s.events);
  };

  const add = async () => {
    if (!form.bankId) return;
    setSaving(true);
    setError(null);
    try {
      apply(await api.addEnquiryBankEntry(farmer._id, fromForm(form)));
      setForm(BLANK);
      setAdding(false);
    } catch (e) {
      setError(errorText(e, "Could not add the bank"));
    } finally {
      setSaving(false);
    }
  };

  const byEntry = (id: string) => (events ?? []).filter((e) => e.entryId === id);

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="farmer-banks-title"
        onClick={(e) => e.stopPropagation()}
        className="modal-panel flex flex-col sm:max-w-3xl"
      >
        {/* Header */}
        <div className="space-y-3 border-b border-zinc-100 px-5 py-4 dark:border-zinc-900">
          <div className="flex items-start gap-3">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-brand-50 text-brand-600 dark:bg-brand-500/15">
              <Landmark size={20} />
            </span>
            <div className="min-w-0 flex-1">
              <h2 id="farmer-banks-title" className="truncate text-lg font-semibold">
                {farmer.name || "Farmer"} · banks
              </h2>
              <p className="truncate text-sm text-zinc-500">
                {farmer.mobile} · {entries.length} {entries.length === 1 ? "bank" : "banks"}
              </p>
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
          <Summary entries={entries} />
          <div role="tablist" className="flex gap-1 text-sm">
            {(
              [
                ["banks", `Banks (${entries.length})`],
                ["history", `History${events ? ` (${events.length})` : ""}`],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                role="tab"
                aria-selected={tab === key}
                onClick={() => setTab(key)}
                className={`rounded-lg px-3 py-1.5 font-medium ${
                  tab === key
                    ? "bg-brand-50 text-brand-700 dark:bg-brand-500/15 dark:text-brand-300"
                    : "text-zinc-600 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-900"
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        <div className="space-y-4 px-5 py-4">
          {tab === "history" ? (
            loadError ? (
              <p className="text-sm text-red-600">{loadError}</p>
            ) : !events ? (
              <div className="py-8">
                <Loader />
              </div>
            ) : (
              <Timeline events={events} empty="No changes yet. Adding or editing a bank is recorded here." />
            )
          ) : (
            <>
              {entries.length > 0 && (
                <ul className="space-y-3">
                  {entries.map((e) => (
                    <EntryCard
                      key={e._id}
                      entry={e}
                      events={byEntry(e._id)}
                      bankOptions={banks.filter((b) => b._id === e.bankId || !used.has(b._id))}
                      editing={editingId === e._id}
                      onEdit={() => setEditingId(e._id)}
                      onCancel={() => setEditingId(null)}
                      onSave={async (input) => {
                        apply(await api.updateEnquiryBankEntry(farmer._id, e._id, input));
                        setEditingId(null);
                      }}
                      onRemove={async () => {
                        apply(await api.removeEnquiryBankEntry(farmer._id, e._id));
                        setEditingId(null);
                      }}
                    />
                  ))}
                </ul>
              )}

              {/* Add another bank */}
              {adding ? (
                <div className="rounded-xl border border-dashed border-brand-300 bg-brand-50/30 p-4 dark:border-brand-500/40 dark:bg-brand-500/5">
                  <div className="mb-3 flex items-center gap-2">
                    <span className="flex-1 text-sm font-semibold">{entries.length ? "Add another bank" : "Add a bank"}</span>
                    {entries.length > 0 && (
                      <button
                        type="button"
                        onClick={() => {
                          setAdding(false);
                          setForm(BLANK);
                          setError(null);
                        }}
                        aria-label="Close the add form"
                        className="rounded-md p-1 text-zinc-500 hover:bg-zinc-100 dark:hover:bg-zinc-900"
                      >
                        <X size={15} />
                      </button>
                    )}
                  </div>
                  {free.length === 0 ? (
                    <p className="text-sm text-zinc-500">
                      {banks.length === 0
                        ? "There are no banks in the list yet."
                        : "Every bank in the list is already added for this farmer."}
                      {canManageList && (
                        <>
                          {" "}
                          <button type="button" onClick={onOpenList} className="font-medium text-brand-600 hover:underline">
                            Add a bank to the list
                          </button>
                        </>
                      )}
                    </p>
                  ) : (
                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        add();
                      }}
                    >
                      <EntryFields form={form} set={(p) => setForm((f) => ({ ...f, ...p }))} bankOptions={free} disabled={saving} />
                      {error && <p className="mt-2 text-sm text-red-600">{error}</p>}
                      <div className="mt-3 flex justify-end">
                        <button
                          type="submit"
                          disabled={saving || !form.bankId}
                          className="flex items-center gap-1.5 rounded-lg bg-brand-500 px-4 py-2 text-sm font-medium text-white hover:bg-brand-600 disabled:cursor-not-allowed disabled:opacity-50"
                        >
                          {saving ? <Loader label="" size={14} /> : <Plus size={15} />} Add bank
                        </button>
                      </div>
                    </form>
                  )}
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setAdding(true)}
                  className="flex w-full items-center justify-center gap-1.5 rounded-xl border border-dashed border-brand-300 py-3 text-sm font-medium text-brand-700 hover:border-brand-500 hover:bg-brand-50/50 dark:border-brand-500/40 dark:text-brand-300 dark:hover:bg-brand-500/5"
                >
                  <Plus size={15} /> Add another bank
                </button>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ the table cell

/**
 * The Banks cell: every bank this enquiry went to - status, bank, Ref. ID,
 * the amount, remarks - each with its own edit button; then Add bank.
 */
export function BanksCell({
  entries,
  onEdit,
  onAdd,
}: {
  entries: EnquiryBankEntry[];
  /** Open the farmer's banks with this entry's editor showing. */
  onEdit: (entryId: string) => void;
  onAdd: () => void;
}) {
  return (
    <div className="w-72 space-y-1.5">
      {entries.map((e) => {
        const money =
          e.status === "disbursed" && e.disbursedAmount != null
            ? `${fmtINR(e.disbursedAmount)} disbursed`
            : HAS_SANCTION.has(e.status) && e.sanctionedAmount != null
              ? `${fmtINR(e.sanctionedAmount)} sanctioned`
              : "";
        return (
          <div
            key={e._id}
            title={[
              `${e.bankName} · ${statusLabel(e.status)}`,
              e.bankRef && `Ref. ID: ${e.bankRef}`,
              e.sanctionedAmount != null && `Sanctioned: ${fmtINR(e.sanctionedAmount)}${e.sanctionedOn ? ` on ${fmtDay(e.sanctionedOn)}` : ""}`,
              e.disbursedAmount != null && `Disbursed: ${fmtINR(e.disbursedAmount)}${e.disbursedOn ? ` on ${fmtDay(e.disbursedOn)}` : ""}`,
              e.notes && `Remarks: ${e.notes}`,
            ]
              .filter(Boolean)
              .join("\n")}
            className="group/bank flex items-start gap-1.5 rounded-md px-1 py-0.5 text-xs hover:bg-zinc-50 dark:hover:bg-zinc-900/60"
          >
            <div className="min-w-0 flex-1">
              <div className="flex min-w-0 items-center gap-1.5">
                <BankStatusPill status={e.status} small />
                <span className="truncate font-medium">{e.bankName}</span>
                {e.bankRef && <span className="min-w-0 truncate text-zinc-500">· {e.bankRef}</span>}
              </div>
              {(money || e.notes) && (
                <div className="truncate text-[11px] text-zinc-500">
                  {money && <span className="font-medium text-zinc-700 dark:text-zinc-300">{money}</span>}
                  {money && e.notes && " · "}
                  {e.notes}
                </div>
              )}
            </div>
            <button
              type="button"
              onClick={() => onEdit(e._id)}
              aria-label={`Edit ${e.bankName}`}
              title={`Edit ${e.bankName}`}
              className="shrink-0 rounded p-1 text-zinc-400 hover:bg-zinc-100 hover:text-brand-600 dark:hover:bg-zinc-800"
            >
              <Pencil size={12} />
            </button>
          </div>
        );
      })}
      <button
        type="button"
        onClick={onAdd}
        className="flex items-center gap-1 px-1 text-[11px] font-medium text-brand-600 hover:underline"
      >
        <Plus size={11} /> Add bank
      </button>
    </div>
  );
}
