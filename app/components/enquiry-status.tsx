"use client";

import Link from "next/link";
import { useState } from "react";
import { useMayCall } from "../lib/use-may-call";
import { Ban, CalendarClock, CheckCircle2, Loader2, Phone, PhoneCall, Timer, User, X, type LucideIcon } from "lucide-react";
import { api, type EnquiryStatus, type EnquiryStatusInput, type TeleCall } from "../lib/api";
import { telHref } from "../lib/phone";

/**
 * Where a farmer's enquiry stands: In progress (new) -> Follow-up (a date and
 * a reason; it then shows for every telecaller under Calls > Follow-up) ->
 * Completed. Shared by the Enquiries page and the telecaller's Follow-up tab.
 */
export const ENQUIRY_STATUS: Record<EnquiryStatus, { label: string; icon: LucideIcon; pill: string; card: string }> = {
  in_progress: {
    label: "In progress",
    icon: Timer,
    pill: "bg-blue-50 text-blue-700 ring-blue-200 dark:bg-blue-950/50 dark:text-blue-300 dark:ring-blue-900",
    card: "border-blue-500 bg-blue-50 text-blue-800 dark:bg-blue-950/40 dark:text-blue-200",
  },
  follow_up: {
    label: "Follow-up",
    icon: CalendarClock,
    pill: "bg-amber-50 text-amber-800 ring-amber-200 dark:bg-amber-950/50 dark:text-amber-300 dark:ring-amber-900",
    card: "border-amber-500 bg-amber-50 text-amber-900 dark:bg-amber-950/40 dark:text-amber-200",
  },
  completed: {
    label: "Completed",
    icon: CheckCircle2,
    pill: "bg-green-50 text-green-700 ring-green-200 dark:bg-green-950/50 dark:text-green-300 dark:ring-green-900",
    card: "border-green-600 bg-green-50 text-green-800 dark:bg-green-950/40 dark:text-green-200",
  },
  // Not a real enquiry: the farmer says they never asked, knows nothing of it, or never picks up.
  not_genuine: {
    label: "Not genuine",
    icon: Ban,
    pill: "bg-zinc-100 text-zinc-700 ring-zinc-300 dark:bg-zinc-800 dark:text-zinc-300 dark:ring-zinc-700",
    card: "border-zinc-500 bg-zinc-100 text-zinc-800 dark:bg-zinc-800 dark:text-zinc-200",
  },
};

const STATUS_ORDER: EnquiryStatus[] = ["in_progress", "follow_up", "completed", "not_genuine"];

/** One tap fills the reason for the usual cases of a Not genuine enquiry. */
const NOT_GENUINE_REASONS = [
  "Farmer says they did not enquire",
  "Farmer does not know about it",
  "Not picking up the call",
  "Wrong number",
];

export function fmtDay(s: string | null | undefined) {
  if (!s) return "";
  return new Date(s).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
}

/** "Overdue 2d" / "Today" / "Tomorrow" / "In 5 days" for a follow-up date. */
export function dueLabel(at: string | null | undefined) {
  if (!at) return null;
  const day = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const diff = Math.round((day(new Date(at)) - day(new Date())) / 86_400_000);
  if (diff < 0) return { label: `Overdue ${-diff}d`, cls: "text-red-600" };
  if (diff === 0) return { label: "Today", cls: "text-amber-700 dark:text-amber-300" };
  if (diff === 1) return { label: "Tomorrow", cls: "text-blue-700 dark:text-blue-300" };
  return { label: `In ${diff} days`, cls: "text-zinc-500" };
}

/** The status as a pill; a follow-up carries its date and how soon it is. */
export function EnquiryStatusPill({ status, followUpAt }: { status: EnquiryStatus; followUpAt?: string | null }) {
  const s = ENQUIRY_STATUS[status] ?? ENQUIRY_STATUS.in_progress;
  const due = status === "follow_up" ? dueLabel(followUpAt) : null;
  return (
    <span className="inline-flex flex-col items-start gap-0.5">
      <span className={`inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-semibold ring-1 ring-inset ${s.pill}`}>
        <s.icon size={12} />
        {s.label}
      </span>
      {status === "follow_up" && followUpAt ? (
        <span className="whitespace-nowrap text-[11px] text-zinc-500">
          {fmtDay(followUpAt)}
          {due ? <span className={`ml-1 font-semibold ${due.cls}`}>· {due.label}</span> : null}
        </span>
      ) : null}
    </span>
  );
}

const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};
const toInputDate = (s?: string | null) => {
  if (!s) return "";
  const d = new Date(s);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

/**
 * Pick a status; Follow-up asks for its date and reason (both required).
 * `onSave` throws to show its message here.
 */
export function EnquiryStatusForm({
  current,
  followUpAt,
  reason,
  only,
  onSave,
  onCancel,
}: {
  current: EnquiryStatus;
  followUpAt?: string | null;
  reason?: string;
  /** Limit the choices (a telecaller finishes a follow-up: Follow-up again or Completed). */
  only?: EnquiryStatus[];
  onSave: (input: EnquiryStatusInput) => Promise<void>;
  onCancel?: () => void;
}) {
  const choices = only ?? STATUS_ORDER;
  const [status, setStatus] = useState<EnquiryStatus>(choices.includes(current) ? current : choices[0]);
  // Editing the same status keeps its reason (and a follow-up its date); a
  // telecaller's reschedule starts empty - the old date and reason are spent.
  const keep = (current === "follow_up" || current === "not_genuine") && !only;
  const [date, setDate] = useState(keep && current === "follow_up" ? toInputDate(followUpAt) : "");
  const [why, setWhy] = useState(keep ? reason ?? "" : "");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const save = async () => {
    if (status === "follow_up") {
      if (!date) return setError("Pick the follow-up date.");
      if (!why.trim()) return setError("Write the reason for the follow-up.");
    }
    if (status === "not_genuine" && !why.trim()) return setError("Say why the enquiry is not genuine.");
    setSaving(true);
    setError(null);
    try {
      await onSave(
        status === "follow_up"
          ? // Mid-morning local time, so the day never shifts across time zones.
            { status, followUpAt: new Date(`${date}T10:00:00`).toISOString(), reason: why.trim() }
          : status === "not_genuine"
            ? { status, reason: why.trim() }
            : { status }
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not save. Please try again.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-3">
      <div
        className={`grid gap-2 ${
          choices.length >= 4 ? "grid-cols-2 sm:grid-cols-4" : choices.length === 3 ? "grid-cols-3" : "grid-cols-2"
        }`}
      >
        {choices.map((k) => {
          const s = ENQUIRY_STATUS[k];
          const on = status === k;
          return (
            <button
              key={k}
              type="button"
              aria-pressed={on}
              onClick={() => {
                setStatus(k);
                setError(null);
              }}
              className={`flex flex-col items-center gap-1 rounded-xl border-2 px-2 py-2.5 text-xs font-semibold transition ${
                on ? s.card : "border-zinc-200 text-zinc-600 hover:border-zinc-300 dark:border-zinc-800 dark:text-zinc-300"
              }`}
            >
              <s.icon size={18} />
              {s.label}
            </button>
          );
        })}
      </div>

      {status === "follow_up" && (
        <div className="space-y-3 rounded-xl border border-amber-200 bg-amber-50/50 p-3 dark:border-amber-900/60 dark:bg-amber-950/20">
          <label className="block">
            <span className="mb-1 block text-xs font-medium text-zinc-600 dark:text-zinc-300">
              Follow-up date <span className="text-red-500">*</span>
            </span>
            <input
              type="date"
              min={today()}
              value={date}
              onChange={(e) => {
                setDate(e.target.value);
                setError(null);
              }}
              className="h-9 w-full rounded-lg border border-zinc-300 bg-white px-2.5 text-sm dark:border-zinc-700 dark:bg-zinc-900"
            />
          </label>
          <label className="block">
            <span className="mb-1 block text-xs font-medium text-zinc-600 dark:text-zinc-300">
              Reason <span className="text-red-500">*</span>
            </span>
            <textarea
              value={why}
              onChange={(e) => {
                setWhy(e.target.value.slice(0, 500));
                setError(null);
              }}
              rows={3}
              placeholder="What the telecaller should follow up on"
              className="w-full rounded-lg border border-zinc-300 bg-white px-2.5 py-2 text-sm dark:border-zinc-700 dark:bg-zinc-900"
            />
          </label>
          <p className="text-xs text-amber-800 dark:text-amber-300">
            The telecallers will see this under Telecalling › Calls › Follow-up on that day.
          </p>
        </div>
      )}

      {status === "not_genuine" && (
        <div className="space-y-2 rounded-xl border border-zinc-200 bg-zinc-50 p-3 dark:border-zinc-800 dark:bg-zinc-900/50">
          <span className="block text-xs font-medium text-zinc-600 dark:text-zinc-300">
            Why is it not genuine? <span className="text-red-500">*</span>
          </span>
          <div className="flex flex-wrap gap-1.5">
            {NOT_GENUINE_REASONS.map((r) => (
              <button
                key={r}
                type="button"
                aria-pressed={why === r}
                onClick={() => {
                  setWhy(r);
                  setError(null);
                }}
                className={`rounded-full px-2.5 py-1 text-xs font-medium transition ${
                  why === r
                    ? "bg-zinc-700 text-white dark:bg-zinc-200 dark:text-zinc-900"
                    : "bg-white text-zinc-700 ring-1 ring-zinc-300 hover:ring-zinc-400 dark:bg-zinc-900 dark:text-zinc-300 dark:ring-zinc-700"
                }`}
              >
                {r}
              </button>
            ))}
          </div>
          <textarea
            value={why}
            onChange={(e) => {
              setWhy(e.target.value.slice(0, 500));
              setError(null);
            }}
            rows={2}
            placeholder="Or write what happened"
            className="w-full rounded-lg border border-zinc-300 bg-white px-2.5 py-2 text-sm dark:border-zinc-700 dark:bg-zinc-900"
          />
        </div>
      )}

      {error && <p className="text-sm text-red-600">{error}</p>}

      <div className="flex justify-end gap-2">
        {onCancel && (
          <button type="button" onClick={onCancel} className="rounded-lg border border-zinc-300 px-4 py-2 text-sm dark:border-zinc-700">
            Cancel
          </button>
        )}
        <button
          type="button"
          onClick={save}
          disabled={saving}
          className="inline-flex items-center gap-2 rounded-lg bg-brand-500 px-4 py-2 text-sm font-medium text-white hover:bg-brand-600 disabled:opacity-60"
        >
          {saving && <Loader2 size={14} className="animate-spin" />}
          Save status
        </button>
      </div>
    </div>
  );
}

function Modal({ title, sub, onClose, children }: { title: string; sub?: string; onClose: () => void; children: React.ReactNode }) {
  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        role="dialog"
        aria-label={title}
        onClick={(e) => e.stopPropagation()}
        className="modal-panel border border-zinc-200 p-4 sm:max-w-md sm:p-5 dark:border-zinc-800"
      >
        <div className="mb-4 flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 className="text-lg font-semibold">{title}</h2>
            {sub ? <p className="truncate text-sm text-zinc-500">{sub}</p> : null}
          </div>
          <button type="button" onClick={onClose} className="rounded-lg p-1 text-zinc-500 hover:bg-zinc-100 dark:hover:bg-zinc-900">
            <X size={18} />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

/** Enquiries page: change one farmer's enquiry status. */
export function EnquiryStatusDialog({
  farmerName,
  current,
  followUpAt,
  reason,
  onClose,
  onSave,
}: {
  farmerName: string;
  current: EnquiryStatus;
  followUpAt?: string | null;
  reason?: string;
  onClose: () => void;
  onSave: (input: EnquiryStatusInput) => Promise<void>;
}) {
  return (
    <Modal title="Enquiry status" sub={farmerName} onClose={onClose}>
      <EnquiryStatusForm current={current} followUpAt={followUpAt} reason={reason} onSave={onSave} onCancel={onClose} />
    </Modal>
  );
}

/**
 * Calls > Follow-up: an enquiry follow-up. The telecaller calls the farmer
 * (Exotel, recorded - the call lands in Recent), then marks the enquiry
 * Completed or sets another follow-up date and reason.
 */
export function EnquiryFollowUpDialog({
  item,
  onClose,
  onSaved,
}: {
  item: TeleCall;
  onClose: () => void;
  onSaved: () => void;
}) {
  const farmerId = item.farmerId ?? "";
  const [calling, setCalling] = useState(false);
  // Only with the Call button switch on Roles & Access (the server checks it too).
  const mayCall = useMayCall();
  const [callMsg, setCallMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const due = dueLabel(item.followUpAt);

  const call = async () => {
    setCalling(true);
    setCallMsg(null);
    try {
      await api.placeFarmerTeleCall(farmerId);
      setCallMsg({ ok: true, text: "Calling - your phone will ring first, then the farmer." });
    } catch (e) {
      setCallMsg({ ok: false, text: e instanceof Error ? e.message : "Could not place the call." });
    } finally {
      setCalling(false);
    }
  };

  return (
    <Modal title="Enquiry follow-up" sub={item.leadName} onClose={onClose}>
      <div className="space-y-4">
        <div className="rounded-xl border border-zinc-200 p-3 text-sm dark:border-zinc-800">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <div className="font-semibold">{item.leadName || "Farmer"}</div>
              <div className="text-xs text-zinc-500">
                {item.toPhone}
                {[item.village, item.taluk, item.district].filter(Boolean).length
                  ? ` · ${[item.village, item.taluk, item.district].filter(Boolean).join(", ")}`
                  : ""}
              </div>
            </div>
            {farmerId && (
              <Link href={`/farmers/${farmerId}`} className="shrink-0 text-xs font-medium text-brand-700 hover:underline dark:text-brand-400">
                Open farmer
              </Link>
            )}
          </div>
          {(item.departments ?? []).length > 0 && (
            <div className="mt-2 flex flex-wrap gap-1">
              {(item.departments ?? []).map((d) => (
                <span key={d} className="rounded-full bg-brand-50 px-2 py-0.5 text-[11px] font-medium text-brand-700 dark:bg-brand-950/50 dark:text-brand-300">
                  {d}
                </span>
              ))}
            </div>
          )}
          <div className="mt-3 space-y-1.5 border-t border-zinc-100 pt-3 dark:border-zinc-800">
            <div className="flex items-center gap-2">
              <CalendarClock size={14} className="shrink-0 text-amber-600" />
              <span className="font-medium">{fmtDay(item.followUpAt)}</span>
              {due && <span className={`text-xs font-semibold ${due.cls}`}>{due.label}</span>}
            </div>
            {item.followUpNote && <p className="whitespace-pre-line break-words text-zinc-700 dark:text-zinc-300">{item.followUpNote}</p>}
            {item.telecallerName && (
              <div className="flex items-center gap-2 text-xs text-zinc-500">
                <User size={12} /> Asked by {item.telecallerName}
                {item.startedAt ? ` on ${fmtDay(item.startedAt)}` : ""}
              </div>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {mayCall && (
          <button
            type="button"
            onClick={call}
            disabled={calling || !farmerId}
            className="inline-flex items-center gap-2 rounded-lg bg-green-600 px-3.5 py-2 text-sm font-medium text-white hover:bg-green-700 disabled:opacity-60"
          >
            {calling ? <Loader2 size={15} className="animate-spin" /> : <PhoneCall size={15} />} Call farmer
          </button>
          )}
          {/* Only with the full number (Phone numbers access); "Call farmer" works for everyone. */}
          {telHref(item.toPhone) && (
            <a
              href={telHref(item.toPhone)}
              className="inline-flex items-center gap-2 rounded-lg border border-zinc-300 px-3.5 py-2 text-sm font-medium hover:bg-zinc-100 dark:border-zinc-700 dark:hover:bg-zinc-900"
            >
              <Phone size={15} /> Dial directly
            </a>
          )}
        </div>
        {callMsg && <p className={`text-sm ${callMsg.ok ? "text-green-700 dark:text-green-400" : "text-red-600"}`}>{callMsg.text}</p>}

        <div>
          <div className="mb-2 text-sm font-semibold">After the call</div>
          {/* Starts on Completed - the usual end of a follow-up call. Not genuine
              when the farmer says they never asked, or never picks up. */}
          <EnquiryStatusForm
            current="completed"
            only={["completed", "follow_up", "not_genuine"]}
            onCancel={onClose}
            onSave={async (input) => {
              await api.updateEnquiryFollowUp(farmerId, input);
              onSaved();
              onClose();
            }}
          />
        </div>
      </div>
    </Modal>
  );
}
