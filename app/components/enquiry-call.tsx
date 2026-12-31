"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Phone, PhoneCall, X } from "lucide-react";
import { useMayCall } from "../lib/use-may-call";

import { api, type TeleCall } from "../lib/api";
import { Loader } from "./loading";
import { AudioPlayer } from "./audio-player";
import { CallStatusPill, fmtDuration, fmtWhen, isLive } from "./tele-call";

/** 75 -> "01:15". */
const clock = (sec: number) => {
  const s = Math.max(0, Math.floor(sec));
  return `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
};

/**
 * Still waiting on Exotel: the call is connecting or on, or it has ended but
 * its talk time and recording are not in yet (Exotel adds them a little later).
 */
const waiting = (c: TeleCall) => isLive(c.status) || (c.status === "completed" && (!c.hasRecording || !c.durationSec));

/** How many times a finished call is asked again for its recording, 4 s apart (about 2 minutes). */
const RECORDING_TRIES = 30;

/**
 * Calling a farmer from the Enquiries page. Exotel rings the caller's own
 * mobile first, then the farmer, and records the call. The window shows the
 * call's live status and timer, then its recording, and every earlier call to
 * this farmer (from here or from Telecalling) with its recording.
 *
 * Open it with `call` set to a call that was just placed, or without one to
 * see the farmer's calls and place one from here.
 */
export function EnquiryCallDialog({
  farmer,
  call: initial,
  canCall,
  onClose,
  onCalls,
}: {
  farmer: { _id: string; name: string; mobile: string; place: string };
  call: TeleCall | null;
  /** False when Exotel is not set up on the server. */
  canCall: boolean;
  onClose: () => void;
  /** Every call to the farmer, newest first, whenever they change - to update the row. */
  onCalls?: (calls: TeleCall[]) => void;
}) {
  const [active, setActive] = useState<TeleCall | null>(initial);
  const [calls, setCalls] = useState<TeleCall[] | null>(null);
  const [placing, setPlacing] = useState(false);
  // Only with the Call button switch on Roles & Access; the history and recordings stay for everyone.
  const mayCall = useMayCall();
  const [error, setError] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const onCallsRef = useRef(onCalls);
  useEffect(() => {
    onCallsRef.current = onCalls;
  }, [onCalls]);

  const loadCalls = useCallback(() => {
    api
      .enquiryFarmerCalls(farmer._id)
      .then((r) => {
        setCalls(r.items);
        onCallsRef.current?.(r.items);
      })
      .catch((e) => {
        setCalls((c) => c ?? []);
        setError(e instanceof Error ? e.message : "Could not load the calls");
      });
  }, [farmer._id]);

  useEffect(loadCalls, [loadCalls]);

  // Follow the active call: every 3 s while it is on, then every 4 s until
  // Exotel has added its talk time and recording (or we give up).
  const activeId = active?._id;
  const activeWaiting = active ? waiting(active) : false;
  useEffect(() => {
    if (!activeId || !activeWaiting) return;
    let stopped = false;
    let tries = 0;
    let t: ReturnType<typeof setTimeout>;
    const tick = async () => {
      if (stopped) return;
      try {
        const { call: c } = await api.getEnquiryFarmerCall(farmer._id, activeId);
        if (stopped) return;
        setActive(c);
        if (!isLive(c.status)) tries += 1;
        if (waiting(c) && tries < RECORDING_TRIES) t = setTimeout(tick, isLive(c.status) ? 3000 : 4000);
        else loadCalls();
      } catch {
        if (!stopped) t = setTimeout(tick, 6000);
      }
    };
    t = setTimeout(tick, 2000);
    return () => {
      stopped = true;
      clearTimeout(t);
    };
    // Started once per call; the loop itself carries on until the call is done.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeId, farmer._id, loadCalls]);

  // The live timer.
  const live = active ? isLive(active.status) : false;
  useEffect(() => {
    if (!live) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [live]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const place = async () => {
    setPlacing(true);
    setError(null);
    try {
      const { call: c } = await api.callEnquiryFarmer(farmer._id);
      setActive(c);
      loadCalls();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not place the call");
    } finally {
      setPlacing(false);
    }
  };

  // The active call is shown on top; the list below is the rest.
  const earlier = (calls ?? []).filter((c) => c._id !== active?._id);

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="enquiry-call-title"
        onClick={(e) => e.stopPropagation()}
        className="modal-panel flex max-h-[92vh] flex-col sm:max-w-2xl"
      >
        <div className="flex items-start gap-3 border-b border-zinc-100 px-5 py-4 dark:border-zinc-900">
          <span
            className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-full ${
              live ? "animate-pulse bg-emerald-500 text-white" : "bg-brand-50 text-brand-600 dark:bg-brand-500/15"
            }`}
          >
            {live ? <PhoneCall size={20} /> : <Phone size={20} />}
          </span>
          <div className="min-w-0 flex-1">
            <h2 id="enquiry-call-title" className="truncate text-lg font-semibold">
              {farmer.name || farmer.mobile || "Farmer"}
            </h2>
            <p className="truncate text-xs text-zinc-500">{[farmer.mobile, farmer.place].filter(Boolean).join(" · ")}</p>
          </div>
          {mayCall && (
          <button
            type="button"
            onClick={place}
            disabled={!canCall || placing || live}
            title={
              !canCall ? "Calling through Exotel is not set up on the server yet" : live ? "A call is on" : `Call ${farmer.name || "the farmer"}`
            }
            className="flex shrink-0 items-center gap-1.5 rounded-lg bg-emerald-500 px-3 py-1.5 text-sm font-medium text-white hover:bg-emerald-600 disabled:cursor-not-allowed disabled:opacity-40"
          >
            {placing ? <Loader label="" size={14} /> : <Phone size={14} />} {active ? "Call again" : "Call"}
          </button>
          )}
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="shrink-0 rounded-lg p-1 text-zinc-500 hover:bg-zinc-100 dark:hover:bg-zinc-900"
          >
            <X size={18} />
          </button>
        </div>

        <div className="scroll-thin flex-1 space-y-4 overflow-y-auto px-5 py-4">
          {error && <p className="text-sm text-red-600">{error}</p>}

          {/* The call just placed: live status and timer, then its recording. */}
          {active && (
            <div className="rounded-xl border border-zinc-100 bg-zinc-50/60 p-3 dark:border-zinc-800 dark:bg-zinc-900/40">
              <div className="flex flex-wrap items-center gap-3">
                <div className="min-w-0 flex-1">
                  <div className="text-xs text-zinc-500">{live ? "Call time" : "Talk time"}</div>
                  <div className="font-mono text-2xl font-semibold tabular-nums">
                    {live
                      ? clock((now - new Date(active.startedAt).getTime()) / 1000)
                      : clock(active.durationSec)}
                  </div>
                </div>
                <CallStatusPill status={active.status} />
              </div>
              {live ? (
                <p className="mt-2 text-xs text-blue-700 dark:text-blue-300">
                  Your phone rings first - pick it up to be connected to the farmer. Hang up on your phone to end the call.
                </p>
              ) : active.hasRecording ? (
                <div className="mt-3">
                  <div className="mb-1 text-xs font-medium text-zinc-500">Recording</div>
                  <AudioPlayer
                    src={api.teleCallRecordingUrl(active._id)}
                    transcript={{ kind: "tele_call", id: active._id }}
                    fallbackSeconds={active.durationSec}
                    title={farmer.name || "Call recording"}
                    subtitle={`Call on ${fmtWhen(active.startedAt)}`}
                  />
                </div>
              ) : active.status === "completed" ? (
                <p className="mt-2 flex items-center gap-2 text-xs text-zinc-500">
                  {waiting(active) && <Loader label="" size={12} />}
                  The recording shows here once Exotel has it - usually within a minute of the call ending.
                </p>
              ) : null}
            </div>
          )}

          {/* Every call to this farmer, with recordings. */}
          <div>
            <div className="mb-1.5 text-xs font-medium text-zinc-500">{active ? "Earlier calls" : "Calls"}</div>
            {calls === null ? (
              <Loader />
            ) : earlier.length === 0 ? (
              <p className="text-xs text-zinc-400">
                {active ? "No earlier calls to this farmer." : "No calls to this farmer yet. Use Call to ring them through Exotel."}
              </p>
            ) : (
              <ol className="space-y-2">
                {earlier.map((c) => (
                  <li key={c._id} className="rounded-lg border border-zinc-100 px-3 py-2 dark:border-zinc-800">
                    <div className="flex flex-wrap items-center gap-2 text-xs text-zinc-500">
                      <span className="font-medium text-zinc-700 dark:text-zinc-300">{fmtWhen(c.startedAt)}</span>
                      <CallStatusPill status={c.status} />
                      {c.durationSec > 0 && <span>{fmtDuration(c.durationSec)}</span>}
                      <span className="ml-auto">{c.telecallerName}</span>
                    </div>
                    {c.hasRecording ? (
                      <div className="mt-2">
                        <AudioPlayer
                          src={api.teleCallRecordingUrl(c._id)}
                          transcript={{ kind: "tele_call", id: c._id }}
                          fallbackSeconds={c.durationSec}
                          title={farmer.name || "Call recording"}
                          subtitle={`Call on ${fmtWhen(c.startedAt)}${c.telecallerName ? ` by ${c.telecallerName}` : ""}`}
                        />
                      </div>
                    ) : c.status === "completed" ? (
                      <p className="mt-1 text-xs text-zinc-400">No recording yet.</p>
                    ) : null}
                    {c.feedback && <p className="mt-1 text-sm text-zinc-700 dark:text-zinc-300">{c.feedback}</p>}
                  </li>
                ))}
              </ol>
            )}
          </div>
        </div>

        <div className="flex justify-end border-t border-zinc-100 px-5 py-3 dark:border-zinc-900">
          <button type="button" onClick={onClose} className="rounded-lg px-3 py-2 text-sm hover:bg-zinc-100 dark:hover:bg-zinc-900">
            Close
          </button>
        </div>
      </div>
    </div>
  );
}

/** The newest call, shaped as an Enquiries row's `lastCall`. */
export function lastCallFrom(calls: TeleCall[]) {
  const c = calls[0];
  if (!c) return null;
  return {
    _id: c._id,
    at: c.startedAt,
    status: c.status,
    durationSec: c.durationSec,
    hasRecording: c.hasRecording,
    by: c.telecallerName,
  };
}
