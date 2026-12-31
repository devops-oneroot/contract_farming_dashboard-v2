"use client";

import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { AlignLeft, ArrowRightCircle, Check, Copy, FileText, MessagesSquare, RefreshCw, Sparkles, X } from "lucide-react";

import { api, type Transcript, type TranscriptBrief, type TranscriptKind } from "../lib/api";
import { Loader, Spinner } from "./loading";

/** Which recording a transcript belongs to: what kind it is, and its record's id. */
export type TranscriptRef = { kind: TranscriptKind; id: string };

/* ================================================================== list briefs */

/**
 * Which recordings on screen already have a transcript. Every button asks for
 * its own; the asks of one render are sent together, so a list of 50 rows is
 * one request. Kept until the page is reloaded, and updated when one is made.
 */
const briefs = new Map<string, TranscriptBrief | null>();
const listeners = new Set<() => void>();
let waiting = new Map<string, TranscriptRef>();
const BATCH = 100;

const keyOf = (r: TranscriptRef) => `${r.kind}:${r.id}`;
const notify = () => listeners.forEach((l) => l());
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
};

function setBrief(ref: TranscriptRef, brief: TranscriptBrief) {
  briefs.set(keyOf(ref), brief);
  notify();
}

function ask(ref: TranscriptRef) {
  const key = keyOf(ref);
  if (briefs.has(key) || waiting.has(key)) return;
  if (!waiting.size) setTimeout(send, 0);
  waiting.set(key, ref);
}

function send() {
  const refs = [...waiting.values()];
  waiting = new Map();
  const byKind = new Map<TranscriptKind, string[]>();
  for (const r of refs) byKind.set(r.kind, [...(byKind.get(r.kind) ?? []), r.id]);
  for (const [kind, ids] of byKind) {
    for (let i = 0; i < ids.length; i += BATCH) {
      const part = ids.slice(i, i + BATCH);
      api
        .transcriptBriefs(kind, part)
        .then(({ items }) => {
          for (const id of part) {
            const key = keyOf({ kind, id });
            // One made while this was on its way is newer than the answer.
            if (!briefs.get(key)) briefs.set(key, items[id] ?? null);
          }
          notify();
        })
        .catch(() => {
          // The button still says Transcribe, and opening it shows a saved one.
        });
    }
  }
}

function useBrief(ref: TranscriptRef) {
  const { kind, id } = ref;
  useEffect(() => ask({ kind, id }), [kind, id]);
  return useSyncExternalStore(
    subscribe,
    () => briefs.get(keyOf(ref)) ?? null,
    () => null
  );
}

/* ================================================================== button */

const RESULT: Record<string, { label: string; cls: string }> = {
  interested: { label: "Interested", cls: "bg-sky-100 text-sky-700 dark:bg-sky-950/50 dark:text-sky-300" },
  follow_up: { label: "Follow-up", cls: "bg-amber-100 text-amber-700 dark:bg-amber-950/50 dark:text-amber-300" },
  issue_reported: { label: "Issue reported", cls: "bg-orange-100 text-orange-800 dark:bg-orange-950/50 dark:text-orange-300" },
  resolved: { label: "Resolved", cls: "bg-emerald-100 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300" },
  not_interested: { label: "Not interested", cls: "bg-rose-100 text-rose-700 dark:bg-rose-950/50 dark:text-rose-300" },
  information: { label: "Information", cls: "bg-indigo-100 text-indigo-700 dark:bg-indigo-950/50 dark:text-indigo-300" },
  no_conversation: { label: "No conversation", cls: "bg-zinc-100 text-zinc-500 dark:bg-zinc-800 dark:text-zinc-400" },
  unclear: { label: "Unclear", cls: "bg-zinc-100 text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300" },
};

function ResultBadge({ result }: { result: string }) {
  const r = RESULT[result] ?? RESULT.unclear;
  return <span className={`inline-flex whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-semibold ${r.cls}`}>{r.label}</span>;
}

/**
 * Under a recording's play button: "Transcribe", or once it has been, the
 * result and a line of the summary. Either opens the transcript.
 */
export function TranscriptButton({ of, src, title, subtitle }: { of: TranscriptRef; src: string; title?: string; subtitle?: string }) {
  const brief = useBrief(of);
  const [open, setOpen] = useState(false);
  const close = useCallback(() => setOpen(false), []);

  return (
    <>
      {brief ? (
        <button type="button" onClick={() => setOpen(true)} title="Open the transcript" className="block max-w-[15rem] whitespace-normal text-left">
          <ResultBadge result={brief.result} />
          <span className="mt-0.5 line-clamp-2 text-xs text-zinc-500 hover:text-zinc-700 dark:hover:text-zinc-300">
            {brief.summary || "View transcript"}
          </span>
        </button>
      ) : (
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border border-brand-200 px-2.5 py-1 text-xs font-medium text-brand-700 hover:bg-brand-50 dark:border-brand-800 dark:text-brand-300 dark:hover:bg-brand-950/40"
        >
          <FileText size={12} /> Transcribe
        </button>
      )}
      {open && <TranscriptDialog of={of} src={src} title={title} subtitle={subtitle} onClose={close} />}
    </>
  );
}

/* ================================================================== dialog */

const message = (e: unknown) => (e instanceof Error ? e.message : "Something went wrong");

function TranscriptDialog({
  of: { kind, id },
  src,
  title = "Recording",
  subtitle,
  onClose,
}: {
  of: TranscriptRef;
  src: string;
  title?: string;
  subtitle?: string;
  onClose: () => void;
}) {
  const [data, setData] = useState<Transcript | null>(null);
  const [state, setState] = useState<"loading" | "making" | "ready">("loading");
  const [configured, setConfigured] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    let live = true;
    api
      .getTranscript(kind, id)
      .then((r) => {
        if (!live) return;
        setData(r.transcript);
        setConfigured(r.configured);
      })
      .catch((e) => live && setError(message(e)))
      .finally(() => live && setState("ready"));
    return () => {
      live = false;
    };
  }, [kind, id]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const make = async (force: boolean) => {
    setState("making");
    setError("");
    try {
      const { transcript } = await api.createTranscript(kind, id, force);
      setData(transcript);
      // Also when the dialog was closed meanwhile: the row shows the result.
      if (transcript) setBrief({ kind, id }, { summary: transcript.summary, result: transcript.result });
    } catch (e) {
      setError(message(e));
    } finally {
      setState("ready");
    }
  };

  return createPortal(
    <div
      className="modal-backdrop z-[60]"
      onClick={(e) => {
        e.stopPropagation(); // React also bubbles it to the row or dialog this was opened from
        onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="transcript-title"
        onClick={(e) => e.stopPropagation()}
        className="modal-panel flex flex-col !overflow-hidden sm:max-w-2xl"
      >
        <div className="flex items-start gap-3 bg-gradient-to-br from-brand-500 to-brand-700 px-5 py-4 text-white">
          <div className="min-w-0 flex-1">
            <h2 id="transcript-title" className="truncate text-lg font-semibold">
              Transcript · {title}
            </h2>
            {subtitle && <p className="truncate text-sm text-white/80">{subtitle}</p>}
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="rounded-lg p-1.5 text-white/90 hover:bg-white/15">
            <X size={18} />
          </button>
        </div>

        <div className="scroll-thin min-h-0 flex-1 space-y-4 overflow-y-auto px-5 py-5">
          <audio src={src} controls preload="none" crossOrigin="anonymous" className="h-10 w-full" />
          {error && (
            <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-950/40 dark:text-red-300">
              {error}
            </p>
          )}
          {state === "loading" ? (
            <Loader label="Loading transcript…" />
          ) : state === "making" ? (
            <div role="status" className="flex flex-col items-center gap-2 py-10 text-center text-sm text-zinc-500">
              <Spinner size={22} className="text-brand-600" />
              Listening to the recording and writing it up in English…
              <span className="text-xs text-zinc-400">You can close this; the transcript is saved when it is done.</span>
            </div>
          ) : data ? (
            <TranscriptView data={data} />
          ) : (
            <div className="flex flex-col items-center gap-3 py-8 text-center">
              <MessagesSquare size={28} className="text-zinc-300 dark:text-zinc-600" />
              <p className="text-sm text-zinc-500">
                {configured ? "This recording has not been transcribed yet." : "Transcription is not set up on the server yet."}
              </p>
              {configured && (
                <button
                  type="button"
                  onClick={() => make(false)}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-brand-600 px-4 py-2 text-sm font-medium text-white hover:bg-brand-700"
                >
                  <Sparkles size={15} /> Transcribe
                </button>
              )}
            </div>
          )}
        </div>

        {data && state === "ready" && (
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-zinc-100 px-5 py-3 text-[11px] text-zinc-500 dark:border-zinc-800">
            <span>Machine transcript, translated to English. Listen to confirm numbers and names.</span>
            {configured && (
              <button type="button" onClick={() => make(true)} className="inline-flex items-center gap-1.5 font-medium hover:text-brand-600">
                <RefreshCw size={12} /> Transcribe again
              </button>
            )}
          </div>
        )}
      </div>
    </div>,
    document.body
  );
}

function TranscriptView({ data }: { data: Transcript }) {
  const [raw, setRaw] = useState(false);
  const [copied, setCopied] = useState(false);
  const staff = data.staffName || "Staff";
  const farmer = data.farmerName || "Farmer";
  const chat = data.turns.length > 0 && !raw;

  const copy = async () => {
    const text = chat ? data.turns.map((t) => `${t.speaker === "staff" ? staff : farmer}: ${t.text}`).join("\n") : data.text;
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // Clipboard blocked by the browser: the text can still be selected.
    }
  };

  const tab = (on: boolean) =>
    `inline-flex items-center gap-1 rounded-md px-2 py-1 ${on ? "bg-white text-zinc-800 shadow-sm dark:bg-zinc-700 dark:text-zinc-100" : "text-zinc-500"}`;

  return (
    <>
      <div className="rounded-xl border border-brand-100 bg-brand-50/50 p-4 dark:border-brand-900 dark:bg-brand-950/20">
        <div className="mb-2 flex items-center gap-2">
          <Sparkles size={14} className="text-brand-600" />
          <span className="text-xs font-semibold uppercase tracking-wide text-brand-700 dark:text-brand-300">Summary</span>
          <ResultBadge result={data.result} />
        </div>
        <p className="text-sm leading-relaxed text-zinc-700 dark:text-zinc-200">{data.summary || "No summary available."}</p>
        {data.nextStep && (
          <p className="mt-2 flex items-start gap-1.5 text-sm font-medium text-amber-700 dark:text-amber-400">
            <ArrowRightCircle size={15} className="mt-0.5 shrink-0" /> Next step: {data.nextStep}
          </p>
        )}
        {data.details.length > 0 && (
          <dl className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-3">
            {data.details.map((d, i) => (
              <div key={i} className="min-w-0 rounded-lg bg-white px-3 py-2 ring-1 ring-zinc-200 dark:bg-zinc-900 dark:ring-zinc-800">
                <dt className="text-[10px] font-semibold uppercase tracking-wide text-zinc-400">{d.label}</dt>
                <dd className="break-words text-sm font-medium">{d.value}</dd>
              </div>
            ))}
          </dl>
        )}
      </div>

      <div>
        <div className="mb-2 flex items-center justify-end gap-1">
          {data.turns.length > 0 && (
            <div className="flex rounded-lg bg-zinc-100 p-0.5 text-[11px] font-medium dark:bg-zinc-800">
              <button type="button" aria-pressed={!raw} onClick={() => setRaw(false)} className={tab(!raw)}>
                <MessagesSquare size={12} /> Chat
              </button>
              <button type="button" aria-pressed={raw} onClick={() => setRaw(true)} className={tab(raw)}>
                <AlignLeft size={12} /> Raw
              </button>
            </div>
          )}
          <button
            type="button"
            onClick={copy}
            title="Copy transcript"
            aria-label="Copy transcript"
            className="rounded-md p-1.5 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-600 dark:hover:bg-zinc-800"
          >
            {copied ? <Check size={14} className="text-emerald-600" /> : <Copy size={14} />}
          </button>
        </div>

        {chat ? (
          <ol className="space-y-1.5 rounded-xl bg-zinc-50 p-4 dark:bg-zinc-900/60">
            {data.turns.map((t, i) => {
              const isStaff = t.speaker === "staff";
              const first = data.turns[i - 1]?.speaker !== t.speaker;
              return (
                <li key={i} className={`flex flex-col ${isStaff ? "items-end" : "items-start"}`}>
                  {first && (
                    <span className="mb-1 mt-2 px-1 text-[11px] font-semibold text-zinc-500">
                      {isStaff ? staff : farmer}
                      <span className="font-normal text-zinc-400"> · {isStaff ? "OneRoot" : "Farmer"}</span>
                    </span>
                  )}
                  <span
                    className={`max-w-[82%] break-words rounded-2xl px-3.5 py-2 text-sm leading-relaxed ${
                      isStaff
                        ? "rounded-br-md bg-brand-600 text-white"
                        : "rounded-bl-md bg-white text-zinc-700 ring-1 ring-zinc-200 dark:bg-zinc-800 dark:text-zinc-100 dark:ring-zinc-700"
                    }`}
                  >
                    {t.text}
                  </span>
                </li>
              );
            })}
          </ol>
        ) : (
          <p className="whitespace-pre-wrap break-words rounded-xl bg-zinc-50 p-4 text-sm leading-relaxed text-zinc-700 dark:bg-zinc-900/60 dark:text-zinc-200">
            {data.text || "No speech was heard in this recording."}
          </p>
        )}
      </div>
    </>
  );
}
