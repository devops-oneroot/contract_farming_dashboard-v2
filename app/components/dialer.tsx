"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { CheckCircle2, Delete, Mic, Phone, PhoneCall, PhoneOff, UserPlus, X } from "lucide-react";

import { api, type Person, type TeleCall } from "../lib/api";
import { AddFarmerDialog } from "./add-farmer-dialog";
import { mobileError, mobileHint } from "../lib/validation";
import { useAuth } from "../lib/auth";
import { canDo } from "../lib/rbac";
import { CallStatusPill, fmtDuration, isLive } from "./tele-call";

/** The keypad, with the letters a phone shows under each digit. */
const KEYS: [string, string][] = [
  ["1", ""],
  ["2", "ABC"],
  ["3", "DEF"],
  ["4", "GHI"],
  ["5", "JKL"],
  ["6", "MNO"],
  ["7", "PQRS"],
  ["8", "TUV"],
  ["9", "WXYZ"],
  ["*", ""],
  ["0", "+"],
  ["#", ""],
];

/** Up to 10 digits, as an Indian mobile is written: 98765 43210. */
const MAX_DIGITS = 10;
const pretty = (d: string) => (d.length > 5 ? `${d.slice(0, 5)} ${d.slice(5)}` : d);

/** Whatever was typed or pasted, as the 10 digits that are dialled (+91 / 0 dropped). */
function digitsOf(text: string) {
  let d = text.replace(/\D/g, "");
  if (d.length > MAX_DIGITS && d.startsWith("91")) d = d.slice(2);
  if (d.length > MAX_DIGITS && d.startsWith("0")) d = d.slice(1);
  return d.slice(0, MAX_DIGITS);
}

/**
 * The dialer in the top bar, on every screen: a keypad like a phone's, and a
 * green Call button. The call goes through Exotel like every other call here -
 * your own mobile rings first, and when you pick up the number is dialled from
 * the company number. It is recorded and listed under Telecalling, against the
 * farmer when the number is one.
 *
 * Shown to accounts that may place calls (Telecalling > Calls: Add, or the
 * Super admin) - the same rule the server applies.
 */
export function Dialer() {
  const { admin } = useAuth();
  const [open, setOpen] = useState(false);
  const panel = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);

  // Click outside or Escape closes it - unless a call is being followed.
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node;
      if (!busy && !panel.current?.contains(t) && !button.current?.contains(t)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && !busy && setOpen(false);
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open, busy]);

  if (!canDo(admin, "calling", "view")) return null;

  // A round button floating at the bottom right of every screen; the pad opens
  // above it. The pad comes after the button so the Add farmer popup it opens
  // is drawn over the button, not under it.
  return (
    <>
      <button
        ref={button}
        type="button"
        onClick={() => !busy && setOpen((v) => !v)}
        title={busy ? "A call is on" : open ? "Close dialer" : "Dialer"}
        aria-label={open ? "Close dialer" : "Open dialer"}
        aria-expanded={open}
        className={`fixed bottom-[max(1.5rem,env(safe-area-inset-bottom))] right-6 z-50 flex h-14 w-14 items-center justify-center rounded-full text-white shadow-lg transition active:scale-95 ${
          busy
            ? "animate-pulse bg-emerald-600 shadow-emerald-600/40"
            : open
              ? "bg-zinc-700 shadow-zinc-700/30 hover:bg-zinc-800 dark:bg-zinc-600"
              : "bg-emerald-500 shadow-emerald-500/40 hover:bg-emerald-600"
        }`}
      >
        {open && !busy ? <X size={24} /> : <Phone size={24} fill="currentColor" />}
      </button>
      {open && (
        <div
          ref={panel}
          role="dialog"
          aria-label="Dialer"
          className="scroll-thin fixed inset-x-2 bottom-24 z-50 max-h-[calc(100dvh-7rem)] overflow-y-auto rounded-2xl sm:inset-x-auto sm:right-6 sm:w-80"
        >
          <DialPad onBusy={setBusy} onClose={() => setOpen(false)} canOnboard={canDo(admin, "farmers", "add")} />
        </div>
      )}
    </>
  );
}

function DialPad({
  onBusy,
  onClose,
  canOnboard,
}: {
  onBusy: (b: boolean) => void;
  onClose: () => void;
  /** May add farmers (Farmers: Add) - shows "Onboard farmer" on a call. */
  canOnboard: boolean;
}) {
  const [digits, setDigits] = useState("");
  const [placing, setPlacing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [call, setCall] = useState<TeleCall | null>(null);
  const input = useRef<HTMLInputElement>(null);

  const live = !!call && isLive(call.status);

  // Follow the call while it connects and runs: every 3 seconds, as the Telecalling screen does.
  const callId = call?._id;
  useEffect(() => {
    if (!callId || !live) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    const tick = async () => {
      try {
        const { call: c } = await api.getTeleCall(callId);
        if (stopped) return;
        setCall(c);
        if (isLive(c.status)) timer = setTimeout(tick, 3000);
      } catch {
        if (!stopped) timer = setTimeout(tick, 6000);
      }
    };
    timer = setTimeout(tick, 2000);
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [callId, live]);

  // A live timer once the call is answered.
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (call?.status !== "in_progress") return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [call?.status]);

  const press = (k: string) => {
    setError(null);
    // * and # are on the pad for a phone's look; a mobile number has neither.
    if (!/\d/.test(k)) return;
    setDigits((d) => (d.length < MAX_DIGITS ? d + k : d));
    input.current?.focus();
  };
  const back = () => {
    setError(null);
    setDigits((d) => d.slice(0, -1));
  };

  // The same rules as every mobile field (lib/validation.ts): 10 digits from
  // 6-9, no more than three 0s in a row, no 9999999999 or 9876543210.
  const hint = mobileHint(digits);

  const dial = async () => {
    const problem = mobileError(digits);
    if (problem) {
      setError(problem);
      return;
    }
    setPlacing(true);
    setError(null);
    try {
      const { call: c } = await api.placeDialedCall(digits);
      setCall(c);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not place the call");
    } finally {
      setPlacing(false);
    }
  };

  /** End: ask the server to cut the call. If Exotel will not, say so - never show it ended when it is not. */
  const [ending, setEnding] = useState(false);
  const end = async () => {
    if (!call) return;
    setEnding(true);
    setError(null);
    try {
      const { call: c } = await api.hangupTeleCall(call._id);
      setCall(c);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not end the call. Hang up on your phone.");
    } finally {
      setEnding(false);
    }
  };

  const reset = () => {
    setCall(null);
    setOnboarded(null);
    setDigits("");
    setError(null);
    setTimeout(() => input.current?.focus(), 0);
  };

  // ---------------------------------------------------- Onboard farmer
  /** The Add farmer popup, opened from the call; and who was added on it. */
  const [onboarding, setOnboarding] = useState(false);
  const [onboarded, setOnboarded] = useState<Person | null>(null);
  /** A number that is not a farmer yet, and an account that may add one. */
  const mayOnboard = !!call && canOnboard && !call.farmerId && !onboarded;
  // A call on, or the popup open: the dialer stays open (no click-away / Escape).
  useEffect(() => onBusy(placing || live || onboarding), [placing, live, onboarding, onBusy]);

  // After the call: keep asking about it until its recording is in (up to ~3
  // minutes). Each ask lets the server fetch Exotel's details, which is when
  // the recording is saved as the farmer's onboarding audio.
  const waitingForAudio = !!onboarded && !!call && !live && !call.hasRecording;
  useEffect(() => {
    if (!waitingForAudio || !callId) return;
    let stopped = false;
    let tries = 0;
    let timer: ReturnType<typeof setTimeout>;
    const tick = async () => {
      try {
        const { call: c } = await api.getTeleCall(callId);
        if (stopped) return;
        setCall(c);
        if (!c.hasRecording && ++tries < 36) timer = setTimeout(tick, 5000);
      } catch {
        if (!stopped && ++tries < 36) timer = setTimeout(tick, 8000);
      }
    };
    timer = setTimeout(tick, 4000);
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [waitingForAudio, callId]);

  const elapsed =
    call?.status === "in_progress" && call.startedAt
      ? Math.max(0, Math.round((now - new Date(call.startedAt).getTime()) / 1000))
      : null;

  return (
    <div className="overflow-hidden rounded-2xl border border-zinc-200 bg-white shadow-2xl dark:border-zinc-800 dark:bg-zinc-950">
      <div className="flex items-center justify-between border-b border-zinc-100 px-4 py-2.5 dark:border-zinc-900">
        <span className="flex items-center gap-2 text-sm font-semibold">
          <PhoneCall size={15} className="text-emerald-600" /> Dialer
        </span>
        <button
          type="button"
          onClick={onClose}
          disabled={placing || live}
          title={live ? "The call is still on" : "Close"}
          aria-label="Close dialer"
          className="rounded-lg p-1 text-zinc-500 hover:bg-zinc-100 disabled:opacity-40 dark:hover:bg-zinc-900"
        >
          <X size={16} />
        </button>
      </div>

      {call ? (
        // ---------------------------------------------------------- the call
        <div className="flex flex-col items-center gap-3 px-5 py-6 text-center">
          <span className={`flex h-16 w-16 items-center justify-center rounded-full ${live ? "animate-pulse bg-emerald-100 dark:bg-emerald-950/50" : "bg-zinc-100 dark:bg-zinc-900"}`}>
            <PhoneCall size={26} className={live ? "text-emerald-600" : "text-zinc-500"} />
          </span>
          <div>
            {call.leadName ? <p className="text-base font-semibold">{call.leadName}</p> : null}
            {/* The number as typed: the call's own copy may come back masked for this role. */}
            <p className="text-lg tabular-nums tracking-wide">+91 {pretty(digits)}</p>
          </div>
          <CallStatusPill status={call.status} />
          {elapsed != null ? <p className="text-sm tabular-nums text-zinc-500">{fmtDuration(elapsed)}</p> : null}
          {!live && call.durationSec > 0 ? <p className="text-sm text-zinc-500">Talk time {fmtDuration(call.durationSec)}</p> : null}
          <p className="text-xs text-zinc-500">
            {call.status === "initiated" || call.status === "ringing"
              ? "Your mobile rings first. Pick up, and the number is dialled from the company number."
              : live
                ? "On the call through your mobile."
                : "Saved under Telecalling with its recording."}
          </p>
          {error ? <p className="text-xs text-red-600">{error}</p> : null}
          {/* Onboarded on this call: the farmer, and where their audio stands. */}
          {onboarded ? (
            <div className="w-full rounded-lg bg-emerald-50 px-3 py-2 text-left text-xs text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300">
              <p className="flex items-center gap-1.5 font-semibold">
                <CheckCircle2 size={14} /> {onboarded.name} onboarded
              </p>
              <p className="mt-0.5 flex items-center gap-1.5">
                <Mic size={12} className="shrink-0" />
                {call.hasRecording
                  ? "Call recording saved as their onboarding audio."
                  : "The call recording becomes their onboarding audio as soon as Exotel has it."}
              </p>
              <Link href={`/farmers/${onboarded._id}`} className="mt-1 inline-block font-medium underline">
                View farmer
              </Link>
            </div>
          ) : call.farmerId ? (
            <Link href={`/farmers/${call.farmerId}`} className="text-xs font-medium text-brand-600 underline dark:text-brand-400">
              Already a farmer - view their page
            </Link>
          ) : null}

          {/* On the call: Onboard farmer beside End. */}
          {(live || mayOnboard) && (
            <div className="mt-1 flex items-center justify-center gap-6">
              {mayOnboard && (
                <div className="flex flex-col items-center gap-1">
                  <button
                    type="button"
                    onClick={() => setOnboarding(true)}
                    aria-label="Onboard farmer"
                    title="Onboard farmer"
                    className="flex h-14 w-14 items-center justify-center rounded-full bg-brand-500 text-white shadow-lg shadow-brand-500/30 transition hover:bg-brand-600 active:scale-95"
                  >
                    <UserPlus size={22} />
                  </button>
                  <span className="text-[11px] text-zinc-500">Onboard</span>
                </div>
              )}
              {live && (
                <div className="flex flex-col items-center gap-1">
                  <button
                    type="button"
                    onClick={end}
                    disabled={ending}
                    aria-label="End call"
                    title="End call"
                    className="flex h-14 w-14 items-center justify-center rounded-full bg-red-500 text-white shadow-lg shadow-red-500/30 transition hover:bg-red-600 active:scale-95 disabled:opacity-60"
                  >
                    {ending ? (
                      <span className="h-5 w-5 animate-spin rounded-full border-2 border-white/40 border-t-white" />
                    ) : (
                      <PhoneOff size={24} />
                    )}
                  </button>
                  <span className="text-[11px] text-zinc-500">End</span>
                </div>
              )}
            </div>
          )}
          {!live && (
            <div className="mt-1 flex w-full gap-2">
              <button
                type="button"
                onClick={reset}
                className="flex-1 rounded-lg border border-zinc-300 px-3 py-2 text-sm hover:bg-zinc-50 dark:border-zinc-700 dark:hover:bg-zinc-900"
              >
                New number
              </button>
              <button
                type="button"
                onClick={() => {
                  setCall(null);
                  void dial();
                }}
                className="flex flex-1 items-center justify-center gap-1.5 rounded-lg bg-emerald-500 px-3 py-2 text-sm font-medium text-white hover:bg-emerald-600"
              >
                <Phone size={14} /> Call again
              </button>
            </div>
          )}
        </div>
      ) : (
        // ---------------------------------------------------------- the pad
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void dial();
          }}
          className="px-5 pb-5 pt-3"
        >
          <div className="flex items-center gap-1">
            <span className="shrink-0 text-sm text-zinc-400">+91</span>
            <input
              ref={input}
              autoFocus
              value={pretty(digits)}
              onChange={(e) => {
                setDigits(digitsOf(e.target.value));
                setError(null);
              }}
              onPaste={(e) => {
                e.preventDefault();
                setDigits(digitsOf(e.clipboardData.getData("text")));
                setError(null);
              }}
              inputMode="tel"
              placeholder="Mobile number"
              aria-label="Mobile number"
              className="min-w-0 flex-1 bg-transparent py-2 text-center text-2xl font-medium tabular-nums tracking-wide outline-none placeholder:text-base placeholder:font-normal placeholder:text-zinc-400"
            />
            <button
              type="button"
              onClick={back}
              onContextMenu={(e) => {
                e.preventDefault();
                setDigits("");
              }}
              disabled={!digits}
              title="Delete (right-click clears)"
              aria-label="Delete last digit"
              className="shrink-0 rounded-lg p-2 text-zinc-500 hover:bg-zinc-100 disabled:opacity-30 dark:hover:bg-zinc-900"
            >
              <Delete size={20} />
            </button>
          </div>
          {/* What is wrong with the number as it is typed, else how many digits so far. */}
          <p className={`min-h-5 text-center text-xs ${error || hint ? "text-red-600" : "text-zinc-400"}`}>
            {error ?? hint ?? (digits.length ? `${digits.length}/${MAX_DIGITS}` : "")}
          </p>

          <div className="mt-1 grid grid-cols-3 gap-x-5 gap-y-3 px-2 [@media(max-height:700px)]:gap-y-2">
            {KEYS.map(([k, letters]) => (
              <button
                key={k}
                type="button"
                onClick={() => press(k)}
                aria-label={k}
                className="mx-auto flex h-14 w-14 flex-col items-center [@media(max-height:700px)]:h-12 [@media(max-height:700px)]:w-12 justify-center rounded-full bg-zinc-100 leading-none transition hover:bg-zinc-200 active:scale-95 active:bg-zinc-300 dark:bg-zinc-900 dark:hover:bg-zinc-800 dark:active:bg-zinc-700"
              >
                <span className="text-xl font-medium">{k}</span>
                <span className="mt-0.5 h-2.5 text-[9px] font-semibold tracking-widest text-zinc-500">{letters}</span>
              </button>
            ))}
          </div>

          <div className="mt-4 flex justify-center [@media(max-height:700px)]:mt-3">
            <button
              type="submit"
              disabled={placing}
              aria-label="Call"
              title="Call"
              className="flex h-14 w-14 items-center justify-center rounded-full bg-emerald-500 text-white shadow-lg shadow-emerald-500/30 transition hover:bg-emerald-600 active:scale-95 disabled:opacity-60"
            >
              {placing ? (
                <span className="h-5 w-5 animate-spin rounded-full border-2 border-white/40 border-t-white" />
              ) : (
                <Phone size={24} fill="currentColor" />
              )}
            </button>
          </div>
          <p className="mt-3 text-center text-[11px] text-zinc-400">Your mobile rings first, then this number.</p>
        </form>
      )}

      {/* Onboard farmer: the Add farmer popup, with this call's number; the
          call's recording becomes the farmer's onboarding audio. */}
      {onboarding && call ? (
        <AddFarmerDialog
          mobile={digits}
          callId={call._id}
          onClose={() => setOnboarding(false)}
          onAdded={(farmer) => {
            setOnboarding(false);
            setOnboarded(farmer);
            setCall((c) => (c ? { ...c, farmerId: farmer._id, leadName: farmer.name } : c));
          }}
        />
      ) : null}
    </div>
  );
}
