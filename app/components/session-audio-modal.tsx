"use client";

// The day's audio is SWITCHED OFF (Dec 2026): this popup stays mounted on
// Tracking and Daily Reports, but nothing opens it while DAY_AUDIO_ENABLED
// (lib/features.ts) is false.

import { useEffect, useMemo, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { AudioLines, Download, Mic, MicOff, Timer, X } from "lucide-react";
import type { SessionAudioSegment } from "../lib/api";
import { fmtDuration } from "../lib/duration";
import { StudioPlayer, downloadUrl, useAudioStudio, type AudioStudio } from "./audio-studio";

export { fmtDuration };

const clockOf = (s: string | Date) => new Date(s).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
const ms = (s: string | null | undefined) => (s ? new Date(s).getTime() : NaN);

/** Why a part ended, as a short note. A plain rotation (a new file every so often) says nothing. */
const END_NOTE: Record<string, string> = {
  pause: "Paused here",
  end: "Day ended",
  interrupted: "Stopped on the phone",
  recovered: "App was closed - recovered",
};
/** What the silence after a part was, from how that part ended. */
const GAP_NOTE: Record<string, string> = {
  pause: "paused",
  interrupted: "stopped on the phone",
  recovered: "app was closed",
  end: "day ended",
};

/** A part's end: its recorded end, or start + length while it is still being written. */
const endOf = (s: SessionAudioSegment) => (s.endedAt ? ms(s.endedAt) : ms(s.startedAt) + (s.seconds || 0) * 1000);

/**
 * The day's recording, START to END, played as one: every part back to back
 * on a single timeline (the shared player, components/audio-studio.tsx), with
 * the parts' history beside it - when each was recorded, how it ended, and the
 * stretches nothing was recorded.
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
  if (!segments) return null;
  // A fresh player for each day opened.
  return createPortal(
    <DayAudio key={segments.map((s) => s._id).join("|") || "none"} name={name} date={date} segments={segments} onClose={onClose} />,
    document.body
  );
}

function DayAudio({ name, date, segments: raw, onClose }: { name: string; date: string; segments: SessionAudioSegment[]; onClose: () => void }) {
  const segments = useMemo(() => [...raw].sort((a, b) => ms(a.startedAt) - ms(b.startedAt)), [raw]);
  const tracks = useMemo(
    () => segments.map((s, i) => ({ src: s.audioUrl, seconds: s.seconds || 0, startedAt: s.startedAt, label: `Part ${i + 1}` })),
    [segments]
  );
  const studio = useAudioStudio(tracks);

  const total = segments.reduce((t, s) => t + (s.seconds || 0), 0);
  const first = segments[0];
  const last = segments[segments.length - 1];
  const span = first && last ? Math.max(0, (endOf(last) - ms(first.startedAt)) / 1000) : 0;
  const notRecorded = Math.max(0, span - total);
  const day = new Date(date).toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short", year: "numeric" });

  // Esc closes even with nothing to play (the player handles it otherwise).
  useEffect(() => {
    if (segments.length) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [segments.length, onClose]);

  return (
    <div className="modal-backdrop z-[60]" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="day-audio-title"
        onClick={(e) => e.stopPropagation()}
        className={`modal-panel flex max-h-[94dvh] flex-col overflow-hidden ${segments.length ? "sm:max-w-5xl" : "sm:max-w-lg"}`}
      >
        {/* Header */}
        <div className="flex items-start gap-3 bg-gradient-to-br from-brand-500 to-brand-700 px-4 py-4 text-white sm:px-5">
          <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-white/15 ring-1 ring-white/20">
            <AudioLines size={20} />
          </span>
          <div className="min-w-0 flex-1">
            <h2 id="day-audio-title" className="truncate text-lg font-semibold">
              Day recording · {name}
            </h2>
            <p className="truncate text-sm text-white/80">
              {day}
              {segments.length ? (
                <>
                  {" "}
                  · {clockOf(first.startedAt)} – {last.endedAt ? clockOf(last.endedAt) : "now"}
                </>
              ) : null}
            </p>
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="rounded-lg p-1.5 text-white/90 hover:bg-white/15">
            <X size={18} />
          </button>
        </div>

        {segments.length === 0 ? (
          <div className="flex flex-col items-center gap-2 px-6 py-12 text-center">
            <span className="flex h-12 w-12 items-center justify-center rounded-full bg-zinc-100 text-zinc-400 dark:bg-zinc-900">
              <MicOff size={22} />
            </span>
            <p className="text-sm font-medium">No recording for this day yet</p>
            <p className="text-xs text-zinc-500">Parts upload from the phone as it gets signal.</p>
          </div>
        ) : (
          <div className="grid min-h-0 flex-1 overflow-y-auto lg:grid-cols-[minmax(0,1fr)_360px] lg:overflow-hidden">
            {/* The day as one recording. */}
            <div className="scroll-thin min-w-0 px-4 py-5 sm:px-5 lg:overflow-y-auto">
              <StudioPlayer studio={studio} onEscape={onClose} compactTone />
            </div>

            {/* The parts' history. */}
            <aside className="scroll-thin min-w-0 border-t border-zinc-200 bg-zinc-50/70 px-4 py-5 dark:border-zinc-800 dark:bg-zinc-900/40 lg:overflow-y-auto lg:border-l lg:border-t-0">
              <div className="grid grid-cols-3 gap-2">
                <Stat icon={<Mic size={13} />} label="Recorded" value={fmtDuration(total)} tone="brand" />
                <Stat icon={<MicOff size={13} />} label="Not recorded" value={fmtDuration(notRecorded)} tone={notRecorded > 600 ? "amber" : "zinc"} />
                <Stat icon={<Timer size={13} />} label="Parts" value={String(segments.length)} tone="zinc" />
              </div>

              <DayStrip segments={segments} studio={studio} />

              <h3 className="mb-2 mt-5 text-xs font-semibold uppercase tracking-wide text-zinc-500">Parts history</h3>
              <ol className="space-y-1.5">
                {segments.map((s, i) => {
                  const prev = segments[i - 1];
                  const gapMin = prev ? Math.round((ms(s.startedAt) - endOf(prev)) / 60000) : 0;
                  return (
                    <li key={s._id}>
                      {gapMin >= 2 && (
                        <div className="my-1.5 flex items-center gap-2 px-1 text-[11px] text-amber-700 dark:text-amber-400">
                          <span className="h-px flex-1 border-t border-dashed border-amber-300 dark:border-amber-800" />
                          {fmtDuration(gapMin * 60)} not recorded
                          {GAP_NOTE[prev.endReason] ? ` · ${GAP_NOTE[prev.endReason]}` : ""}
                          <span className="h-px flex-1 border-t border-dashed border-amber-300 dark:border-amber-800" />
                        </div>
                      )}
                      <PartRow s={s} i={i} studio={studio} />
                    </li>
                  );
                })}
              </ol>
            </aside>
          </div>
        )}
      </div>
    </div>
  );
}

function Stat({ icon, label, value, tone }: { icon: ReactNode; label: string; value: string; tone: "brand" | "amber" | "zinc" }) {
  const look = {
    brand: "bg-brand-50 text-brand-700 dark:bg-brand-500/10 dark:text-brand-300",
    amber: "bg-amber-50 text-amber-700 dark:bg-amber-950/40 dark:text-amber-400",
    zinc: "bg-white text-zinc-700 dark:bg-zinc-950 dark:text-zinc-200",
  }[tone];
  return (
    <div className={`min-w-0 rounded-xl px-2.5 py-2 ring-1 ring-zinc-200/70 dark:ring-zinc-800 ${look}`}>
      <div className="flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wide opacity-80">
        {icon}
        <span className="truncate">{label}</span>
      </div>
      <div className="mt-0.5 truncate text-sm font-semibold tabular-nums">{value}</div>
    </div>
  );
}

/**
 * The day on a clock: first part's start to the last one's end, each part
 * where it really sits in time, the silences left empty. Click a part to play it.
 */
function DayStrip({ segments, studio }: { segments: SessionAudioSegment[]; studio: AudioStudio }) {
  const from = ms(segments[0].startedAt);
  const to = Math.max(from + 60_000, endOf(segments[segments.length - 1]));
  const span = to - from;
  const now = studio.recordedAt?.getTime();
  return (
    <div className="mt-4">
      <div className="relative h-7 rounded-lg bg-zinc-200/70 dark:bg-zinc-800/70">
        {segments.map((s, i) => {
          const left = ((ms(s.startedAt) - from) / span) * 100;
          const width = Math.max(0.8, ((endOf(s) - ms(s.startedAt)) / span) * 100);
          const current = i === studio.index;
          return (
            <button
              key={s._id}
              type="button"
              onClick={() => studio.goTo(i, 0, true)}
              title={`Part ${i + 1}: ${clockOf(s.startedAt)} – ${s.endedAt ? clockOf(s.endedAt) : "…"} (${fmtDuration(s.seconds)})`}
              aria-label={`Play part ${i + 1}`}
              className={`absolute inset-y-1 rounded transition hover:brightness-110 ${current ? "bg-brand-600 ring-2 ring-brand-300 dark:ring-brand-700" : "bg-brand-400/80"}`}
              style={{ left: `${left}%`, width: `${width}%` }}
            />
          );
        })}
        {now && now >= from && now <= to ? (
          <span
            className="pointer-events-none absolute -inset-y-1 w-0.5 rounded-full bg-zinc-900 dark:bg-white"
            style={{ left: `${((now - from) / span) * 100}%` }}
            aria-hidden
          />
        ) : null}
      </div>
      <div className="mt-1 flex justify-between text-[10px] tabular-nums text-zinc-500">
        <span>{clockOf(new Date(from))}</span>
        <span>{segments[segments.length - 1].endedAt ? clockOf(new Date(to)) : "now"}</span>
      </div>
    </div>
  );
}

/** One part in the history: when, how long, how it ended; the playing one shows its progress. */
function PartRow({ s, i, studio }: { s: SessionAudioSegment; i: number; studio: AudioStudio }) {
  const current = i === studio.index;
  const playingHere = current && studio.playing;
  const len = studio.durs[i] || s.seconds || 0;
  const progress = current && len ? Math.min(1, studio.partTime / len) : 0;
  return (
    <div
      className={`group relative overflow-hidden rounded-xl border bg-white transition dark:bg-zinc-950 ${
        current ? "border-brand-300 shadow-sm ring-1 ring-brand-200 dark:border-brand-700 dark:ring-brand-900" : "border-zinc-200 hover:border-zinc-300 dark:border-zinc-800 dark:hover:border-zinc-700"
      }`}
    >
      <button type="button" onClick={() => studio.goTo(i, 0, true)} className="flex w-full items-center gap-3 px-3 py-2.5 text-left" title={`Play part ${i + 1}`}>
        <span
          className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-xs font-bold ${
            current ? "bg-brand-600 text-white" : "bg-zinc-100 text-zinc-600 group-hover:bg-brand-50 group-hover:text-brand-700 dark:bg-zinc-900 dark:text-zinc-300"
          }`}
        >
          {playingHere ? <Equalizer /> : i + 1}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-semibold tabular-nums">
            {clockOf(s.startedAt)} – {s.endedAt ? clockOf(s.endedAt) : "…"}
          </span>
          <span className="flex flex-wrap items-center gap-x-1.5 text-xs text-zinc-500">
            <span className="tabular-nums">{fmtDuration(len)}</span>
            {END_NOTE[s.endReason] ? (
              <span
                className={`rounded-full px-1.5 py-px text-[10px] font-medium ${
                  s.endReason === "interrupted" || s.endReason === "recovered"
                    ? "bg-amber-50 text-amber-700 dark:bg-amber-950/40 dark:text-amber-400"
                    : "bg-zinc-100 text-zinc-600 dark:bg-zinc-900 dark:text-zinc-300"
                }`}
              >
                {END_NOTE[s.endReason]}
              </span>
            ) : null}
          </span>
        </span>
      </button>
      <a
        href={downloadUrl(s.audioUrl)}
        download
        onClick={(e) => e.stopPropagation()}
        title={`Download part ${i + 1}`}
        aria-label={`Download part ${i + 1}`}
        className="absolute right-2 top-1/2 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-full text-zinc-400 opacity-0 transition hover:bg-zinc-100 hover:text-brand-600 group-hover:opacity-100 focus:opacity-100 dark:hover:bg-zinc-900"
      >
        <Download size={14} />
      </a>
      {current && (
        <span className="absolute inset-x-0 bottom-0 h-0.5 bg-brand-100 dark:bg-brand-950" aria-hidden>
          <span className="block h-full bg-brand-500 transition-[width]" style={{ width: `${progress * 100}%` }} />
        </span>
      )}
    </div>
  );
}

/** Three bouncing bars: this part is playing. */
function Equalizer() {
  return (
    <span className="flex h-3.5 items-end gap-[2px]" aria-label="Playing">
      {[0, 150, 300].map((d) => (
        <span key={d} className="w-[3px] animate-pulse rounded-full bg-white" style={{ height: d === 150 ? "100%" : "60%", animationDelay: `${d}ms` }} />
      ))}
    </span>
  );
}
