"use client";

import { useEffect } from "react";
import { AudioLines, X } from "lucide-react";
import type { SessionAudioSegment } from "../lib/api";
import { AudioPlayer } from "./audio-player";

const clock = (s: string) => new Date(s).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });

/** 3725 -> "1h 2m", 95 -> "1m 35s". */
export const fmtDuration = (secs: number) => {
  const s = Math.max(0, Math.round(secs));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (h) return `${h}h ${m}m`;
  if (m) return `${m}m ${s % 60}s`;
  return `${s}s`;
};

const END_NOTE: Record<string, string> = {
  pause: "Paused here",
  end: "Day ended",
  interrupted: "Stopped on the phone",
  recovered: "App was closed - recovered",
};

/**
 * The day's audio recording, START to END: every segment in order, each
 * playable. Gaps between segments are pauses, or time the phone was not
 * recording (app closed, notification stopped).
 */
export function SessionAudioModal({
  name,
  date,
  segments,
  onClose,
}: {
  name: string;
  date: string;
  segments: SessionAudioSegment[] | null;
  onClose: () => void;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  if (!segments) return null;
  const total = segments.reduce((s, x) => s + (x.seconds || 0), 0);
  const day = new Date(date).toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short", year: "numeric" });

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-panel flex flex-col overflow-hidden sm:max-w-2xl" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-start justify-between gap-3 border-b border-zinc-200 px-4 py-3 sm:px-5 sm:py-4 dark:border-zinc-800">
          <div className="flex min-w-0 items-center gap-3">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-brand-600 text-white">
              <AudioLines size={18} />
            </span>
            <div className="min-w-0">
              <h3 className="truncate text-base font-semibold">Session recording · {name}</h3>
              <p className="text-xs text-zinc-500">
                {day} · {segments.length} part{segments.length === 1 ? "" : "s"} · {fmtDuration(total)}
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            aria-label="Close"
            className="rounded-lg p-1.5 text-zinc-500 hover:bg-zinc-100 dark:hover:bg-zinc-900"
          >
            <X size={18} />
          </button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4 sm:px-5">
          {segments.length === 0 ? (
            <p className="py-8 text-center text-sm text-zinc-500">
              No recording for this day yet. Parts upload from the phone as it gets signal.
            </p>
          ) : (
            <ol className="space-y-2">
              {segments.map((s, i) => {
                const prev = segments[i - 1];
                const gapMin =
                  prev?.endedAt != null
                    ? Math.round((new Date(s.startedAt).getTime() - new Date(prev.endedAt).getTime()) / 60000)
                    : 0;
                return (
                  <li key={s._id}>
                    {gapMin >= 2 && (
                      <p className="mb-2 text-center text-xs text-amber-700 dark:text-amber-400">
                        — {fmtDuration(gapMin * 60)} not recorded —
                      </p>
                    )}
                    <div className="flex flex-wrap items-center gap-3 rounded-xl border border-zinc-200 p-3 dark:border-zinc-800">
                      <div className="w-32 shrink-0 text-sm leading-tight">
                        <div className="font-medium">
                          {clock(s.startedAt)} – {s.endedAt ? clock(s.endedAt) : "…"}
                        </div>
                        <div className="text-xs text-zinc-500">
                          Part {i + 1} · {fmtDuration(s.seconds)}
                        </div>
                      </div>
                      <div className="min-w-0 flex-1">
                        <AudioPlayer
                          src={s.audioUrl}
                          fallbackSeconds={s.seconds}
                          title={`${name} · part ${i + 1}`}
                          subtitle={`${day}, ${clock(s.startedAt)}`}
                        />
                      </div>
                      {END_NOTE[s.endReason] && (
                        <span className="w-full text-xs text-zinc-500 sm:w-auto">{END_NOTE[s.endReason]}</span>
                      )}
                    </div>
                  </li>
                );
              })}
            </ol>
          )}
        </div>
      </div>
    </div>
  );
}
