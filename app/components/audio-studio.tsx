"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import {
  Download,
  Minus,
  Pause,
  Play,
  Plus,
  RotateCcw,
  RotateCw,
  SkipBack,
  SkipForward,
  SlidersHorizontal,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";

import { Spinner } from "./loading";

/** "1:05", or "1:02:05" past an hour. */
export function clock(sec: number) {
  if (!Number.isFinite(sec) || sec < 0) return "0:00";
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = Math.floor(sec % 60);
  return h ? `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}` : `${m}:${String(s).padStart(2, "0")}`;
}

/**
 * A URL that downloads rather than streams: the backend's /api/media route
 * sends Content-Disposition with ?download=1, Cloudinary with fl_attachment.
 */
export function downloadUrl(src: string) {
  if (src.includes("/api/media/")) return `${src}${src.includes("?") ? "&" : "?"}download=1`;
  return src.includes("/upload/") ? src.replace("/upload/", "/upload/fl_attachment/") : src;
}

/** One tone control: its range in dB (or semitones for pitch) and step. */
type Knob = "bass" | "mid" | "treble" | "pitch";
const KNOBS: { key: Knob; label: string; hint: string; min: number; max: number; step: number; unit: string }[] = [
  { key: "bass", label: "Bass", hint: "Low end, below 200 Hz", min: -12, max: 12, step: 1, unit: "dB" },
  { key: "mid", label: "Mid", hint: "Voice body, around 1 kHz", min: -12, max: 12, step: 1, unit: "dB" },
  { key: "treble", label: "Treble", hint: "Clarity, above 3 kHz", min: -12, max: 12, step: 1, unit: "dB" },
  { key: "pitch", label: "Pitch", hint: "Higher or lower voice (also changes the pace)", min: -6, max: 6, step: 1, unit: "st" },
];
type Tone = Record<Knob, number>;
const FLAT: Tone = { bass: 0, mid: 0, treble: 0, pitch: 0 };

/** Quick settings for typical field recordings. */
const PRESETS: { label: string; tone: Tone }[] = [
  { label: "Normal", tone: FLAT },
  { label: "Clear voice", tone: { bass: -4, mid: 3, treble: 5, pitch: 0 } },
  { label: "Reduce hum", tone: { bass: -10, mid: 0, treble: 2, pitch: 0 } },
  { label: "Warm", tone: { bass: 5, mid: 1, treble: -3, pitch: 0 } },
];

const SPEEDS = [0.75, 1, 1.25, 1.5, 2];

const sameTone = (a: Tone, b: Tone) => KNOBS.every((k) => a[k.key] === b[k.key]);

/* ======================================================================== engine */

/**
 * One file of a recording. A recording may be several files played back to
 * back as one (a day's audio arrives in parts): `seconds` is the length known
 * up front, `startedAt` when it was recorded (for "recorded at" times).
 */
export type StudioTrack = { src: string; seconds?: number; startedAt?: string | null; label?: string };

type Graph = {
  ctx: AudioContext;
  bass: BiquadFilterNode;
  mid: BiquadFilterNode;
  treble: BiquadFilterNode;
  gain: GainNode;
  analyser: AnalyserNode;
};

/**
 * The player engine: one <audio> element that plays `tracks` one after
 * another as a single recording - one timeline, seeking across parts, the
 * next part starting by itself - with speed, volume and Bass / Mid / Treble /
 * Pitch applied live.
 *
 * Each part is fetched into the page first (the backend allows it from any
 * origin), so the browser's audio graph may process it - a cross-origin file
 * played straight from its URL would come out silent. A part that cannot be
 * fetched still plays, from its URL (the tone controls then sit out until the
 * graph exists). Only the playing part and the next are kept in memory.
 *
 * `tracks` is fixed for the life of the player: give the component a new
 * `key` for a different recording.
 */
/** Every studio player's element, so starting one pauses the others. */
const PLAYERS = new Set<HTMLAudioElement>();

export function useAudioStudio(tracks: StudioTrack[], fallbackSeconds = 0) {
  /**
   * The one element every part plays through. Made here rather than rendered,
   * so it outlives re-renders and the audio graph stays attached to it.
   */
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const getAudio = useCallback(() => {
    if (!audioRef.current && typeof Audio !== "undefined") audioRef.current = Object.assign(new Audio(), { preload: "auto" });
    return audioRef.current;
  }, []);
  const graph = useRef<Graph | null>(null);
  const [fixed] = useState(tracks);
  const n = fixed.length;

  /** Part loads: index -> { url, blob }. Blob URLs are revoked once out of reach. */
  const cache = useRef(new Map<number, Promise<{ url: string; blob: boolean }>>());
  const blobs = useRef(new Map<number, string>());
  const loadPart = useCallback(
    (i: number) => {
      let p = cache.current.get(i);
      if (!p) {
        const src = fixed[i].src;
        p = fetch(src)
          .then((r) => {
            if (!r.ok) throw new Error(String(r.status));
            return r.blob();
          })
          .then((b) => {
            const url = URL.createObjectURL(b);
            blobs.current.set(i, url);
            return { url, blob: true };
          })
          .catch(() => ({ url: src, blob: false }));
        cache.current.set(i, p);
      }
      return p;
    },
    [fixed]
  );

  const [index, setIndex] = useState(0);
  /** What the element is playing: the part's URL, and whether it needs CORS. */
  const [part, setPart] = useState<{ index: number; url: string; blob: boolean; cors: boolean } | null>(null);
  const [toneReady, setToneReady] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [playing, setPlaying] = useState(false);
  const [partTime, setPartTime] = useState(0);
  /** Each part's length: what the server said, then what the file says. */
  const [durs, setDurs] = useState<number[]>(() =>
    fixed.map((t) => (t.seconds && t.seconds > 0 ? t.seconds : n === 1 ? fallbackSeconds : 0))
  );
  const [speed, setSpeed] = useState(1);
  const [volume, setVolume] = useState(1);
  const [muted, setMuted] = useState(false);
  const [tone, setTone] = useState<Tone>(FLAT);
  /** The last settings changed by hand with − / +, brought back by the Custom chip. */
  const [customTone, setCustomTone] = useState<Tone | null>(null);

  /** Where to start the part being loaded, and whether to keep playing. */
  const pending = useRef<{ offset: number; play: boolean } | null>(null);
  const playingRef = useRef(false);
  useEffect(() => {
    playingRef.current = playing;
  }, [playing]);

  // Load the current part; fetch the next one ahead; let go of the rest.
  useEffect(() => {
    if (!n) return;
    let alive = true;
    loadPart(index).then((r) => {
      if (!alive) return;
      // Without the graph yet, tone works if this part is in the page. With
      // it, a part that could not be fetched is asked for with CORS instead
      // (through the graph a plain cross-origin file plays silent).
      if (!graph.current) setToneReady(r.blob);
      // The element takes the file where its listeners are set up (below).
      setPart({ index, url: r.url, blob: r.blob, cors: !r.blob && !!graph.current });
    });
    if (index + 1 < n) loadPart(index + 1);
    for (const [i, url] of [...blobs.current]) {
      if (i !== index && i !== index + 1) {
        URL.revokeObjectURL(url);
        blobs.current.delete(i);
        cache.current.delete(i);
      }
    }
    return () => {
      alive = false;
    };
  }, [index, n, loadPart, getAudio]);

  // Closing stops the sound and releases the audio graph and every fetched part.
  useEffect(() => {
    const held = blobs.current;
    const el = getAudio();
    if (el) PLAYERS.add(el);
    return () => {
      if (el) {
        el.pause();
        el.removeAttribute("src");
        el.load();
        PLAYERS.delete(el);
      }
      graph.current?.ctx.close().catch(() => {});
      graph.current = null;
      held.forEach((url) => URL.revokeObjectURL(url));
      held.clear();
    };
  }, [getAudio]);

  /** Build the audio graph once, on the first play (browsers need a click first). */
  const ensureGraph = useCallback(() => {
    const el = getAudio();
    if (!el || graph.current || !toneReady || !part?.blob) return;
    const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const ctx = new Ctx();
    const source = ctx.createMediaElementSource(el);
    const bass = Object.assign(ctx.createBiquadFilter(), { type: "lowshelf" as BiquadFilterType });
    bass.frequency.value = 200;
    const mid = Object.assign(ctx.createBiquadFilter(), { type: "peaking" as BiquadFilterType });
    mid.frequency.value = 1000;
    mid.Q.value = 0.9;
    const treble = Object.assign(ctx.createBiquadFilter(), { type: "highshelf" as BiquadFilterType });
    treble.frequency.value = 3000;
    const gain = ctx.createGain();
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 256;
    analyser.smoothingTimeConstant = 0.8;
    source.connect(bass).connect(mid).connect(treble).connect(gain).connect(analyser).connect(ctx.destination);
    graph.current = { ctx, bass, mid, treble, gain, analyser };
  }, [toneReady, part, getAudio]);

  // Tone, volume, speed and pitch follow the controls, live.
  useEffect(() => {
    const g = graph.current;
    if (g) {
      const t = g.ctx.currentTime;
      g.bass.gain.setTargetAtTime(tone.bass, t, 0.05);
      g.mid.gain.setTargetAtTime(tone.mid, t, 0.05);
      g.treble.gain.setTargetAtTime(tone.treble, t, 0.05);
      g.gain.gain.setTargetAtTime(muted ? 0 : volume, t, 0.05);
    }
    const el = getAudio();
    if (el) {
      // Without the graph, volume goes on the element itself.
      el.volume = g ? 1 : muted ? 0 : Math.min(1, volume);
      // Pitch: the playback rate moves the pitch too, so the speed setting is
      // kept as the base. At 0 semitones the browser keeps the voice natural.
      const ratio = Math.pow(2, tone.pitch / 12);
      el.preservesPitch = tone.pitch === 0;
      // A new part resets the rate to the default, so both are set.
      el.defaultPlaybackRate = speed * ratio;
      el.playbackRate = speed * ratio;
    }
  }, [tone, volume, muted, speed, part, getAudio]);

  const start = useCallback(async () => {
    const el = getAudio();
    if (!el) return;
    // Only one recording audible at a time.
    PLAYERS.forEach((a) => a !== el && a.pause());
    document.querySelectorAll("audio").forEach((a) => a !== el && a.pause());
    ensureGraph();
    await graph.current?.ctx.resume().catch(() => {});
    el.play().then(
      () => {
        setPlaying(true);
        setLoadError(null);
      },
      () => setLoadError(n > 1 ? `Part ${index + 1} could not be played.` : "This recording could not be played.")
    );
  }, [ensureGraph, index, n, getAudio]);

  /** Go to `offset` seconds into part `i`, playing on if it was playing. */
  const goTo = useCallback(
    (i: number, offset = 0, play = playingRef.current) => {
      const el = getAudio();
      const target = Math.max(0, Math.min(n - 1, i));
      if (el && target === index && part?.index === index) {
        el.currentTime = Math.max(0, offset);
        setPartTime(el.currentTime);
        if (play && el.paused) start();
        return;
      }
      // The part playing now stops while the other one loads.
      if (el && !el.paused) el.pause();
      pending.current = { offset: Math.max(0, offset), play };
      setPartTime(Math.max(0, offset));
      setIndex(target);
    },
    [index, n, part, start, getAudio]
  );

  // Element events: time, length, end of a part, errors.
  useEffect(() => {
    const el = getAudio();
    if (!el || !part) return;
    const onTime = () => setPartTime(el.currentTime);
    const onMeta = () => {
      if (Number.isFinite(el.duration) && el.duration > 0) {
        setDurs((d) => (Math.abs((d[part.index] || 0) - el.duration) < 0.5 ? d : d.map((v, i) => (i === part.index ? el.duration : v))));
      }
    };
    const onReady = () => {
      const p = pending.current;
      if (!p) return;
      pending.current = null;
      if (p.offset) el.currentTime = p.offset;
      if (p.play) start();
    };
    const onEnd = () => {
      if (part.index < n - 1) {
        pending.current = { offset: 0, play: true };
        setPartTime(0);
        setIndex(part.index + 1);
      } else setPlaying(false);
    };
    const onError = () => {
      setLoadError(n > 1 ? `Part ${part.index + 1} could not be played.` : "This recording could not be played.");
      // Keep the day going: skip a broken part while playing.
      if (playingRef.current && part.index < n - 1) {
        pending.current = { offset: 0, play: true };
        setIndex(part.index + 1);
      }
    };
    el.addEventListener("timeupdate", onTime);
    el.addEventListener("loadedmetadata", onMeta);
    el.addEventListener("durationchange", onMeta);
    el.addEventListener("loadedmetadata", onReady);
    el.addEventListener("ended", onEnd);
    el.addEventListener("error", onError);
    // The part goes into the element only now, with listeners that know which part it is.
    if (el.getAttribute("src") !== part.url) {
      el.crossOrigin = part.cors ? "anonymous" : null; // before src: it decides how the file is asked for
      el.src = part.url;
    } else if (el.readyState >= 1) {
      // Already loaded (this effect ran again): nothing new will fire.
      onMeta();
      onReady();
    }
    return () => {
      el.removeEventListener("timeupdate", onTime);
      el.removeEventListener("loadedmetadata", onMeta);
      el.removeEventListener("durationchange", onMeta);
      el.removeEventListener("loadedmetadata", onReady);
      el.removeEventListener("ended", onEnd);
      el.removeEventListener("error", onError);
    };
  }, [part, n, start, getAudio]);

  const offsets = useMemo(() => {
    const o: number[] = [];
    let t = 0;
    for (const d of durs) {
      o.push(t);
      t += d;
    }
    return o;
  }, [durs]);
  const total = durs.reduce((t, d) => t + d, 0);
  const elapsed = (offsets[index] ?? 0) + partTime;

  const toggle = useCallback(() => {
    const el = getAudio();
    if (!el || !part) return;
    // After the last part ended, play starts the whole recording again.
    if (el.paused && el.ended && index === n - 1 && n > 1) goTo(0, 0, true);
    else if (el.paused) start();
    else {
      el.pause();
      setPlaying(false);
    }
  }, [part, start, getAudio, goTo, index, n]);

  /** Seek on the whole recording's timeline. */
  const seek = useCallback(
    (t: number) => {
      const at = Math.max(0, Math.min(total || 0, t));
      let i = 0;
      while (i < n - 1 && at >= offsets[i + 1]) i++;
      goTo(i, at - (offsets[i] ?? 0));
    },
    [goTo, n, offsets, total]
  );

  const step = (k: Knob, dir: 1 | -1) => {
    const knob = KNOBS.find((x) => x.key === k)!;
    const next = { ...tone, [k]: Math.max(knob.min, Math.min(knob.max, tone[k] + dir * knob.step)) };
    setTone(next);
    // A hand-made setting that matches no preset is remembered as Custom.
    if (!PRESETS.some((p) => sameTone(p.tone, next))) setCustomTone(next);
  };

  /** The analyser while the audio graph exists (for the visualizer), else null. */
  const getAnalyser = useCallback(() => graph.current?.analyser ?? null, []);

  /** When the playing moment was recorded, for parts that carry a start time. */
  const startedAt = fixed[index]?.startedAt;
  const recordedAt = startedAt ? new Date(new Date(startedAt).getTime() + partTime * 1000) : null;

  return {
    getAnalyser,
    tracks: fixed,
    index,
    part,
    ready: !!part && part.index === index,
    playing,
    toggle,
    seek,
    goTo,
    elapsed,
    total,
    partTime,
    durs,
    offsets,
    recordedAt,
    loadError,
    toneReady,
    speed,
    setSpeed,
    volume,
    setVolume,
    muted,
    setMuted,
    tone,
    setTone,
    customTone,
    step,
  };
}

export type AudioStudio = ReturnType<typeof useAudioStudio>;

/* ======================================================================== UI */

/** Frequency bars while playing, a calm line when paused. */
function Visualizer({ studio, children }: { studio: AudioStudio; children?: ReactNode }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const { getAnalyser, playing } = studio;
  useEffect(() => {
    let raf = 0;
    const draw = () => {
      const c = canvasRef.current;
      if (c) {
        const dpr = window.devicePixelRatio || 1;
        const w = c.clientWidth;
        const h = c.clientHeight;
        if (c.width !== w * dpr || c.height !== h * dpr) {
          c.width = w * dpr;
          c.height = h * dpr;
        }
        const g2 = c.getContext("2d");
        if (g2) {
          g2.setTransform(dpr, 0, 0, dpr, 0, 0);
          g2.clearRect(0, 0, w, h);
          const color = getComputedStyle(c).color;
          const bars = Math.max(24, Math.min(72, Math.floor(w / 9)));
          const gap = 3;
          const bw = (w - gap * (bars - 1)) / bars;
          const analyser = getAnalyser();
          const data = new Uint8Array(analyser?.frequencyBinCount ?? 0);
          if (analyser && playing) analyser.getByteFrequencyData(data);
          for (let i = 0; i < bars; i++) {
            // Mirrored from the centre, so the voice band sits in the middle.
            const k = Math.abs(i - bars / 2) / (bars / 2);
            const v = data.length ? data[Math.floor(k * data.length * 0.7)] / 255 : 0;
            // A gentle idle wave when there is nothing to show.
            const idle = playing && !analyser ? 0.25 + 0.2 * Math.abs(Math.sin(Date.now() / 300 + i / 3)) : 0.06;
            const bh = Math.max(3, (v || idle) * h);
            g2.fillStyle = color;
            g2.globalAlpha = 0.35 + 0.65 * (v || idle);
            const x = i * (bw + gap);
            const y = (h - bh) / 2;
            g2.beginPath();
            g2.roundRect(x, y, bw, bh, Math.min(bw / 2, 3));
            g2.fill();
          }
          g2.globalAlpha = 1;
        }
      }
      raf = requestAnimationFrame(draw);
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, [getAnalyser, playing]);

  return (
    <div className="relative overflow-hidden rounded-2xl bg-gradient-to-b from-zinc-900 to-zinc-950 p-4 ring-1 ring-white/5 dark:from-black dark:to-zinc-950">
      <canvas ref={canvasRef} className="h-24 w-full text-brand-400" aria-hidden />
      {children}
      {!studio.ready && (
        <div className="absolute inset-0 flex items-center justify-center gap-2 bg-zinc-950/40 text-sm text-zinc-300">
          <Spinner className="text-brand-400" /> Loading{studio.tracks.length > 1 ? ` part ${studio.index + 1}` : " recording"}…
        </div>
      )}
    </div>
  );
}

/**
 * The seek bar. One segment per part (one for a single file), the played
 * stretch filled; a native range on top does the dragging, clicking and keys.
 */
function SeekBar({ studio }: { studio: AudioStudio }) {
  const { durs, total, elapsed, index, offsets, tracks } = studio;
  const many = tracks.length > 1;
  const [hover, setHover] = useState<{ x: number; t: number } | null>(null);
  const barRef = useRef<HTMLDivElement>(null);
  let hoverPart = -1;
  if (hover && many) {
    hoverPart = 0;
    while (hoverPart < offsets.length - 1 && hover.t >= offsets[hoverPart + 1]) hoverPart++;
  }

  return (
    <div>
      <div
        ref={barRef}
        className="group relative h-6"
        onMouseMove={(e) => {
          const r = barRef.current?.getBoundingClientRect();
          if (!r || !total) return;
          const x = Math.max(0, Math.min(r.width, e.clientX - r.left));
          setHover({ x, t: (x / r.width) * total });
        }}
        onMouseLeave={() => setHover(null)}
      >
        <div className="absolute inset-x-0 top-1/2 flex h-2 -translate-y-1/2 gap-[3px] transition-[height] group-hover:h-2.5">
          {(total ? durs : [1]).map((d, i) => {
            const from = offsets[i] ?? 0;
            const fill = total ? Math.max(0, Math.min(1, (elapsed - from) / (d || 1))) : 0;
            return (
              <div
                key={i}
                className={`relative h-full overflow-hidden rounded-full ${
                  many && i === index ? "bg-brand-200 dark:bg-brand-900/60" : "bg-zinc-200 dark:bg-zinc-800"
                }`}
                style={{ flexGrow: Math.max(d, total * 0.004 || 1), flexBasis: 0 }}
              >
                <div className="absolute inset-y-0 left-0 rounded-full bg-brand-500" style={{ width: `${fill * 100}%` }} />
              </div>
            );
          })}
        </div>
        {/* The playhead. */}
        {total > 0 && (
          <span
            className="pointer-events-none absolute top-1/2 h-4 w-4 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white bg-brand-600 shadow-md transition-transform group-hover:scale-110 dark:border-zinc-950"
            style={{ left: `${(Math.min(elapsed, total) / total) * 100}%` }}
          />
        )}
        {hover && total > 0 && (
          <span
            className="pointer-events-none absolute -top-7 -translate-x-1/2 whitespace-nowrap rounded-md bg-zinc-900 px-1.5 py-0.5 font-mono text-[11px] text-white shadow dark:bg-zinc-700"
            style={{ left: hover.x }}
          >
            {clock(hover.t)}
            {hoverPart >= 0 ? ` · part ${hoverPart + 1}` : ""}
          </span>
        )}
        <input
          type="range"
          min={0}
          max={total || 0}
          step={0.1}
          value={Math.min(elapsed, total || 0)}
          onChange={(e) => studio.seek(Number(e.target.value))}
          aria-label="Seek"
          aria-valuetext={`${clock(elapsed)} of ${clock(total)}`}
          className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
          disabled={!total}
        />
      </div>
      <div className="mt-1 flex items-center justify-between gap-2 font-mono text-xs tabular-nums text-zinc-500">
        <span>{clock(elapsed)}</span>
        {many ? (
          <span className="truncate font-sans font-medium text-zinc-600 dark:text-zinc-300">
            Part {index + 1} of {tracks.length}
          </span>
        ) : null}
        <span>{clock(total)}</span>
      </div>
    </div>
  );
}

const ROUND = "relative flex h-11 w-11 items-center justify-center rounded-full text-zinc-600 transition hover:bg-zinc-100 disabled:opacity-40 dark:text-zinc-300 dark:hover:bg-zinc-900";

/**
 * The player body: visualizer, seek bar, transport, speed and volume, and the
 * Sound panel (Bass / Mid / Treble / Pitch). Drive it with useAudioStudio;
 * Space plays / pauses and ← / → move 5 s while it is on screen.
 */
export function StudioPlayer({ studio, onEscape, compactTone = false }: { studio: AudioStudio; onEscape?: () => void; compactTone?: boolean }) {
  const { tracks, index, ready, playing, toggle, seek, goTo, elapsed, toneReady, tone } = studio;
  const many = tracks.length > 1;

  // Keys: Space play/pause, ←/→ 5 s, Esc close.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onEscape?.();
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === "INPUT" || tag === "BUTTON" || tag === "SELECT" || tag === "TEXTAREA") return;
      if (e.key === " ") {
        e.preventDefault();
        toggle();
      } else if (e.key === "ArrowRight") seek(elapsed + 5);
      else if (e.key === "ArrowLeft") seek(elapsed - 5);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onEscape, toggle, seek, elapsed]);

  // Settings that match no preset (changed by hand) show as Custom.
  const activePreset = PRESETS.find((p) => sameTone(p.tone, tone))?.label ?? "Custom";
  const recordedAt = studio.recordedAt;

  return (
    <div className="space-y-5">
      <Visualizer studio={studio}>
        {/* What is playing, over the bars. */}
        <div className="pointer-events-none absolute inset-x-3 top-2 flex items-start justify-between gap-2 text-[11px] font-medium text-zinc-300">
          <span className="inline-flex items-center gap-1.5 rounded-full bg-white/10 px-2 py-0.5 backdrop-blur">
            <span className={`h-1.5 w-1.5 rounded-full ${playing ? "animate-pulse bg-green-400" : "bg-zinc-500"}`} />
            {playing ? "Playing" : "Paused"}
            {many ? ` · part ${index + 1}/${tracks.length}` : ""}
          </span>
          {recordedAt ? (
            <span className="rounded-full bg-white/10 px-2 py-0.5 tabular-nums backdrop-blur" title="When this moment was recorded">
              Recorded {recordedAt.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit", second: "2-digit" })}
            </span>
          ) : null}
        </div>
      </Visualizer>

      <SeekBar studio={studio} />

      {/* Transport */}
      <div className="flex items-center justify-center gap-2 sm:gap-4">
        {many && (
          <button type="button" onClick={() => goTo(index - 1, 0)} disabled={index === 0} aria-label="Previous part" title="Previous part" className={ROUND}>
            <SkipBack size={19} />
          </button>
        )}
        <button type="button" onClick={() => seek(elapsed - 10)} disabled={!ready} aria-label="Back 10 seconds" title="Back 10 s" className={ROUND}>
          <RotateCcw size={20} />
          <span className="absolute text-[8px] font-bold">10</span>
        </button>
        <button
          type="button"
          onClick={toggle}
          disabled={!ready}
          aria-label={playing ? "Pause" : "Play"}
          className="flex h-16 w-16 items-center justify-center rounded-full bg-gradient-to-br from-brand-500 to-brand-600 text-white shadow-lg shadow-brand-500/30 transition hover:scale-105 disabled:opacity-50"
        >
          {!ready ? <Spinner className="" size={22} /> : playing ? <Pause size={28} /> : <Play size={28} className="ml-1" />}
        </button>
        <button type="button" onClick={() => seek(elapsed + 10)} disabled={!ready} aria-label="Forward 10 seconds" title="Forward 10 s" className={ROUND}>
          <RotateCw size={20} />
          <span className="absolute text-[8px] font-bold">10</span>
        </button>
        {many && (
          <button
            type="button"
            onClick={() => goTo(index + 1, 0)}
            disabled={index >= tracks.length - 1}
            aria-label="Next part"
            title="Next part"
            className={ROUND}
          >
            <SkipForward size={19} />
          </button>
        )}
      </div>

      {studio.loadError && <p className="text-center text-sm text-red-600">{studio.loadError}</p>}

      {/* Speed and volume */}
      <div className="flex flex-wrap items-center gap-x-5 gap-y-3">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-xs font-semibold uppercase tracking-wide text-zinc-500">Speed</span>
          {SPEEDS.map((s) => (
            <button
              key={s}
              type="button"
              onClick={() => studio.setSpeed(s)}
              aria-pressed={studio.speed === s}
              className={`rounded-full px-2.5 py-1 text-xs font-semibold tabular-nums transition ${
                studio.speed === s
                  ? "bg-brand-500 text-white"
                  : "bg-zinc-100 text-zinc-600 hover:bg-zinc-200 dark:bg-zinc-900 dark:text-zinc-300 dark:hover:bg-zinc-800"
              }`}
            >
              {s}×
            </button>
          ))}
        </div>
        <div className="flex min-w-[10rem] flex-1 items-center gap-2">
          <button
            type="button"
            onClick={() => studio.setMuted((m) => !m)}
            aria-label={studio.muted ? "Unmute" : "Mute"}
            className="rounded-lg p-1 text-zinc-500 hover:bg-zinc-100 dark:hover:bg-zinc-900"
          >
            {studio.muted || studio.volume === 0 ? <VolumeX size={18} /> : <Volume2 size={18} />}
          </button>
          <input
            type="range"
            min={0}
            max={toneReady ? 2 : 1}
            step={0.05}
            value={studio.muted ? 0 : studio.volume}
            onChange={(e) => {
              studio.setMuted(false);
              studio.setVolume(Number(e.target.value));
            }}
            aria-label="Volume"
            className="flex-1 accent-brand-500"
          />
          <span className="w-10 text-right font-mono text-xs tabular-nums text-zinc-500">
            {Math.round((studio.muted ? 0 : studio.volume) * 100)}%
          </span>
        </div>
      </div>

      {/* Tone */}
      <div className="rounded-2xl border border-zinc-200 p-4 dark:border-zinc-800">
        <div className="mb-3 flex flex-wrap items-center gap-2">
          <SlidersHorizontal size={15} className="text-brand-600" />
          <span className="text-sm font-semibold">Sound</span>
          <div className="ml-auto flex flex-wrap gap-1.5">
            {PRESETS.map((p) => (
              <button
                key={p.label}
                type="button"
                onClick={() => studio.setTone(p.tone)}
                disabled={!toneReady && p.label !== "Normal"}
                aria-pressed={activePreset === p.label}
                className={`rounded-full px-2.5 py-1 text-xs font-medium transition disabled:opacity-40 ${
                  activePreset === p.label
                    ? "bg-brand-500 text-white"
                    : "bg-zinc-100 text-zinc-600 hover:bg-zinc-200 dark:bg-zinc-900 dark:text-zinc-300 dark:hover:bg-zinc-800"
                }`}
              >
                {p.label}
              </button>
            ))}
            {/* Selected on its own when a control is changed by hand; tapping it
                brings back the last hand-made settings after trying a preset. */}
            <button
              type="button"
              onClick={() => studio.customTone && studio.setTone(studio.customTone)}
              disabled={!studio.customTone}
              aria-pressed={activePreset === "Custom"}
              title={studio.customTone ? "Your own settings" : "Change Bass, Mid, Treble or Pitch with − / + to make your own"}
              className={`rounded-full px-2.5 py-1 text-xs font-medium transition disabled:opacity-40 ${
                activePreset === "Custom"
                  ? "bg-brand-500 text-white"
                  : "bg-zinc-100 text-zinc-600 hover:bg-zinc-200 dark:bg-zinc-900 dark:text-zinc-300 dark:hover:bg-zinc-800"
              }`}
            >
              Custom
            </button>
          </div>
        </div>

        <div className={`grid gap-3 ${compactTone ? "grid-cols-4" : "grid-cols-2 sm:grid-cols-4"}`}>
          {KNOBS.map((k) => {
            const v = tone[k.key];
            // Bass, Mid and Treble need the audio graph; Pitch works on any file.
            const off = k.key !== "pitch" && !toneReady;
            const range = k.max - k.min;
            return (
              <div
                key={k.key}
                title={k.hint}
                className={`flex flex-col items-center gap-2 rounded-xl bg-zinc-50 dark:bg-zinc-900 ${compactTone ? "p-2" : "p-3"} ${off ? "opacity-40" : ""}`}
              >
                <span className="text-xs font-semibold uppercase tracking-wide text-zinc-500">{k.label}</span>
                {/* A vertical meter: the centre line is 0, the fill shows up or down. */}
                <div className={`relative w-3 overflow-hidden rounded-full bg-zinc-200 dark:bg-zinc-800 ${compactTone ? "h-14" : "h-20"}`}>
                  <span className="absolute inset-x-0 top-1/2 h-px bg-zinc-400 dark:bg-zinc-600" aria-hidden />
                  <span
                    className={`absolute inset-x-0 rounded-full transition-all duration-150 ${v >= 0 ? "bg-brand-500" : "bg-sky-500"}`}
                    style={v >= 0 ? { bottom: "50%", height: `${(v / range) * 100}%` } : { top: "50%", height: `${(-v / range) * 100}%` }}
                    aria-hidden
                  />
                </div>
                <span className="font-mono text-sm font-semibold tabular-nums">
                  {v > 0 ? "+" : ""}
                  {v} <span className="text-[10px] font-normal text-zinc-400">{k.unit}</span>
                </span>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => studio.step(k.key, -1)}
                    disabled={off || v <= k.min}
                    aria-label={`Decrease ${k.label}`}
                    className="flex h-7 w-7 items-center justify-center rounded-full border border-zinc-300 text-zinc-600 hover:border-brand-400 hover:text-brand-600 disabled:opacity-40 dark:border-zinc-700 dark:text-zinc-300"
                  >
                    <Minus size={13} />
                  </button>
                  <button
                    type="button"
                    onClick={() => studio.step(k.key, 1)}
                    disabled={off || v >= k.max}
                    aria-label={`Increase ${k.label}`}
                    className="flex h-7 w-7 items-center justify-center rounded-full border border-zinc-300 text-zinc-600 hover:border-brand-400 hover:text-brand-600 disabled:opacity-40 dark:border-zinc-700 dark:text-zinc-300"
                  >
                    <Plus size={13} />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
        {studio.ready && !toneReady && (
          <p className="mt-3 text-xs text-zinc-500">
            Bass, Mid and Treble aren&apos;t available for this recording (its source doesn&apos;t allow it). Pitch, speed and volume still work.
          </p>
        )}
      </div>

    </div>
  );
}

/**
 * The recording player popup for one file: StudioPlayer in a dialog, with a
 * download button. For a day of parts, see SessionAudioModal.
 */
export function AudioStudioDialog({
  src,
  title = "Recording",
  subtitle,
  fallbackSeconds = 0,
  onClose,
}: {
  src: string;
  title?: string;
  subtitle?: string;
  fallbackSeconds?: number;
  onClose: () => void;
}) {
  const tracks = useMemo(() => [{ src, seconds: fallbackSeconds }], [src, fallbackSeconds]);
  const studio = useAudioStudio(tracks, fallbackSeconds);

  return createPortal(
    <div className="modal-backdrop z-[60]" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="audio-studio-title"
        onClick={(e) => e.stopPropagation()}
        className="modal-panel flex flex-col overflow-hidden sm:max-w-xl"
      >
        {/* Header */}
        <div className="flex items-start gap-3 bg-gradient-to-br from-brand-500 to-brand-700 px-5 py-4 text-white">
          <div className="min-w-0 flex-1">
            <h2 id="audio-studio-title" className="truncate text-lg font-semibold">
              {title}
            </h2>
            {subtitle && <p className="truncate text-sm text-white/80">{subtitle}</p>}
          </div>
          <a href={downloadUrl(src)} download title="Download" aria-label="Download recording" className="rounded-lg p-1.5 text-white/90 hover:bg-white/15">
            <Download size={18} />
          </a>
          <button type="button" onClick={onClose} aria-label="Close" className="rounded-lg p-1.5 text-white/90 hover:bg-white/15">
            <X size={18} />
          </button>
        </div>

        <div className="scroll-thin max-h-[80dvh] overflow-y-auto px-5 py-5">
          <StudioPlayer studio={studio} onEscape={onClose} />
        </div>
      </div>
    </div>,
    document.body
  );
}
