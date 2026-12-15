"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { AudioLines, Eye, EyeOff, Loader2, Maximize2, MapPin, RefreshCw, X } from "lucide-react";
import { api, type LiveMap, type LiveMapSession, type SessionAudioSegment } from "../lib/api";
import { telHref } from "../lib/phone";
import dynamic from "next/dynamic";
import { fmtDuration } from "../lib/duration";
import { DAY_AUDIO_ENABLED } from "../lib/features";
import { localDay } from "./date-range-filter";
import { PhotoThumb } from "./lightbox";
import { useRowLink } from "./row-link";
import { PresenceBadge, presence } from "./attendance-status";

/**
 * Tracking page, bottom section: every app user who started My Day tracking
 * on the picked day, on one satellite map, next to a table of them.
 *
 * Each agent gets a colour: their route, a Start dot, and either their live
 * position (pulsing, while tracking runs) or an End dot. Today's map refreshes
 * every 30 seconds without losing the zoom: the frame is built once and the
 * data is posted into it, rather than rebuilding the map on each refresh.
 */

const REFRESH_MS = 30_000;
/** Re-poll this soon while the server is still snapping routes to roads. */
const ROAD_PENDING_MS = 5_000;

/** Distinct, readable over satellite imagery. */
const COLORS = [
  "#1E88E5", "#E53935", "#43A047", "#FB8C00", "#8E24AA", "#00ACC1", "#FDD835", "#D81B60",
  "#6D4C41", "#3949AB", "#7CB342", "#F4511E", "#00897B", "#C0CA33", "#5E35B1", "#039BE5",
];

const ROLE: Record<string, string> = {
  agronomist: "Agronomist",
  senior_agronomist: "Senior Agronomist",
  attendance_staff: "Attendance Staff",
};

const fmtTime = (s: string | null) =>
  s ? new Date(s).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" }) : "—";

function hm(from: string, to: string | null) {
  const m = Math.max(0, Math.round(((to ? new Date(to) : new Date()).getTime() - new Date(from).getTime()) / 60000));
  return `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, "0")}m`;
}

type Status = "live" | "paused" | "stale" | "ended";
const statusOf = (s: LiveMapSession): Status => (!s.live ? "ended" : s.paused ? "paused" : s.stale ? "stale" : "live");
const STATUS_LOOK: Record<Status, { label: string; cls: string; dot: string }> = {
  live: { label: "Live", cls: "bg-green-50 text-green-700 ring-green-200 dark:bg-green-950/40 dark:text-green-400 dark:ring-green-900", dot: "bg-green-600 animate-pulse" },
  paused: { label: "Paused", cls: "bg-amber-50 text-amber-700 ring-amber-200 dark:bg-amber-950/40 dark:text-amber-400 dark:ring-amber-900", dot: "bg-amber-500" },
  stale: { label: "No signal", cls: "bg-zinc-100 text-zinc-700 ring-zinc-300 dark:bg-zinc-900 dark:text-zinc-300 dark:ring-zinc-700", dot: "bg-zinc-500" },
  ended: { label: "Ended", cls: "bg-blue-50 text-blue-700 ring-blue-200 dark:bg-blue-950/40 dark:text-blue-400 dark:ring-blue-900", dot: "bg-blue-600" },
};

function StatusBadge({ status }: { status: Status }) {
  const l = STATUS_LOOK[status];
  return (
    <span className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-medium ring-1 ${l.cls}`}>
      <span className={`h-1.5 w-1.5 rounded-full ${l.dot}`} />
      {l.label}
    </span>
  );
}

/** The map document. Static: data arrives by postMessage, so a refresh keeps the view. */
const MAP_HTML = `<!DOCTYPE html><html><head>
<meta name="viewport" content="width=device-width, initial-scale=1.0"/>
<link rel="stylesheet" href="https://unpkg.com/leaflet@1.9.4/dist/leaflet.css"/>
<script src="https://unpkg.com/leaflet@1.9.4/dist/leaflet.js"></script>
<style>html,body,#map{height:100%;margin:0;padding:0;background:#ddd}
.pop{font:13px system-ui,sans-serif;line-height:1.5}.pop b{font-size:14px}
.pop a{color:#c23b02;text-decoration:none;font-weight:600}
.namelabel{border:0;color:#fff;font:600 11px system-ui,sans-serif;padding:1px 6px;border-radius:5px;box-shadow:0 1px 3px rgba(0,0,0,.4)}
.namelabel::before{display:none}
.btn{background:#fff;border-radius:6px;padding:5px 9px;font:600 12px system-ui,sans-serif;color:#c23b02;cursor:pointer;box-shadow:0 1px 4px rgba(0,0,0,.3)}
.empty{background:rgba(255,255,255,.92);border-radius:8px;padding:8px 12px;font:13px system-ui,sans-serif;color:#3f3f46}
@keyframes pulse{0%{transform:scale(.6);opacity:.9}100%{transform:scale(2.4);opacity:0}}
.live{position:relative;width:18px;height:18px}
.live .ring{position:absolute;inset:0;border-radius:50%;animation:pulse 1.6s ease-out infinite}
.live .core{position:absolute;inset:3px;border-radius:50%;border:2.5px solid #fff;box-shadow:0 0 3px rgba(0,0,0,.5)}
.legend{background:rgba(255,255,255,.92);border-radius:8px;padding:6px 9px;font:12px system-ui,sans-serif;line-height:1.8;color:#27272a}
.legend i{display:inline-block;width:10px;height:10px;border-radius:50%;margin-right:6px;border:2px solid #fff;vertical-align:-1px;box-shadow:0 0 1px #000}</style></head>
<body><div id="map"></div><script>
  var map = L.map('map', { attributionControl: false, maxZoom: 20 }).setView([12.9716, 77.5946], 9);
  var ESRI = 'https://server.arcgisonline.com/ArcGIS/rest/services/';
  var tileOpts = { maxZoom: 20, maxNativeZoom: 18 };
  L.tileLayer(ESRI + 'World_Imagery/MapServer/tile/{z}/{y}/{x}', tileOpts).addTo(map);
  var names = L.layerGroup([
    L.tileLayer(ESRI + 'Reference/World_Transportation/MapServer/tile/{z}/{y}/{x}', tileOpts),
    L.tileLayer(ESRI + 'Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}', tileOpts),
  ]).addTo(map);
  map.createPane('ends'); map.getPane('ends').style.zIndex = 650;

  var layers = {};   // session id -> { group, bounds, head }
  var allBounds = [];
  var GAP_MS = 20 * 60 * 1000;

  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
  function t(ms) { if (!ms) return ''; var d = new Date(ms); return isNaN(d) ? '' : d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }); }

  function popup(s, what, c) {
    return '<div class="pop"><b>' + esc(s.user.name) + '</b> <span style="color:#71717a">' + esc(s.roleLabel) + '</span><br/>' +
      what + (c ? ' - ' + t(c[2]) : '') + '<br/>' +
      'Started ' + t(new Date(s.startAt).getTime()) + (s.endAt ? ' - ended ' + t(new Date(s.endAt).getTime()) : ' - ' + esc(s.statusLabel)) + '<br/>' +
      s.distanceKm + ' km tracked' + (s.user.mobile ? '<br/>' + (s.user.mobile.indexOf('*') < 0 ? '<a href="tel:' + esc(s.user.mobile) + '">' + esc(s.user.mobile) + '</a>' : esc(s.user.mobile)) : '') +
      (c ? '<br/><a href="https://www.google.com/maps?q=' + c[0] + ',' + c[1] + '" target="_blank" rel="noopener">Open in Google Maps</a>' : '') + '</div>';
  }

  function draw(s) {
    var g = L.layerGroup();
    var R = s.route, color = s.color, b = [];
    function cased(ll, dashed) {
      if (ll.length < 2) return;
      L.polyline(ll, { color: '#fff', weight: 7, opacity: 0.8, lineJoin: 'round', lineCap: 'round' }).addTo(g);
      L.polyline(ll, { color: color, weight: 4, opacity: dashed ? 0.8 : 1, lineJoin: 'round', lineCap: 'round', dashArray: dashed ? '2 7' : null })
        .bindTooltip(esc(s.user.name) + (dashed ? ' - not matched to a road' : ''), { sticky: true }).addTo(g);
    }
    function gapLine(ll, mins) {
      L.polyline(ll, { color: '#71717a', weight: 3, opacity: 0.9, dashArray: '6 8' })
        .bindTooltip(esc(s.user.name) + ': no location for ' + mins + ' min', { sticky: true }).addTo(g);
    }
    var road = s.road && s.road.source !== 'none' && s.road.lines && s.road.lines.length ? s.road : null;
    if (road) {
      // Along the roads travelled (snapped on the server).
      road.lines.forEach(function (l) { cased(l.coords, !l.matched); l.coords.forEach(function (c) { b.push(c); }); });
      (road.gaps || []).forEach(function (gp) {
        gapLine(gp.coords && gp.coords.length > 1 ? gp.coords : [gp.from, gp.to], gp.minutes);
      });
      // Fixes newer than the last snap: joined straight until the next one.
      var cu = road.coveredUntil || 0, tail = [];
      for (var k = 0; k < R.length; k++) {
        if (R[k][2] > cu) { if (!tail.length && k > 0) tail.push([R[k - 1][0], R[k - 1][1]]); tail.push([R[k][0], R[k][1]]); }
      }
      cased(tail, false);
    } else if (R.length > 1) {
      var seg = [[R[0][0], R[0][1]]];
      function flush(dashed) {
        cased(seg, dashed);
      }
      for (var i = 1; i < R.length; i++) {
        if (R[i][2] - R[i - 1][2] > GAP_MS) {
          flush(false);
          gapLine([[R[i - 1][0], R[i - 1][1]], [R[i][0], R[i][1]]], Math.round((R[i][2] - R[i - 1][2]) / 60000));
          seg = [];
        }
        seg.push([R[i][0], R[i][1]]);
      }
      flush(false);
    }
    R.forEach(function (c) { b.push([c[0], c[1]]); });

    var head = null;
    if (R.length) {
      var first = R[0], last = R[R.length - 1];
      L.circleMarker([first[0], first[1]], { pane: 'ends', radius: 6, color: '#fff', weight: 2.5, fillColor: '#2E9E5B', fillOpacity: 1 })
        .bindTooltip('Start - ' + esc(s.user.name) + ' - ' + t(first[2])).bindPopup(popup(s, 'Start', first)).addTo(g);
      if (s.live) {
        var ringColor = s.status === 'live' ? color : '#71717a';
        head = L.marker([last[0], last[1]], {
          pane: 'ends', zIndexOffset: 1000,
          icon: L.divIcon({ className: '', iconSize: [18, 18], iconAnchor: [9, 9],
            html: '<div class="live">' + (s.status === 'live' ? '<div class="ring" style="background:' + ringColor + '"></div>' : '') +
              '<div class="core" style="background:' + ringColor + '"></div></div>' }),
        });
        head.bindPopup(popup(s, s.status === 'live' ? 'Now' : 'Last seen', last));
      } else if (R.length > 1) {
        head = L.circleMarker([last[0], last[1]], { pane: 'ends', radius: 7, color: '#fff', weight: 2.5, fillColor: '#E5484D', fillOpacity: 1 })
          .bindPopup(popup(s, 'End', last));
      }
      if (head) {
        head.bindTooltip(esc(s.user.name), { permanent: true, direction: 'top', offset: [0, -8], className: 'namelabel', opacity: 1 });
        head.on('add', function () { var el = this.getTooltip() && this.getTooltip().getElement(); if (el) el.style.background = color; });
        head.addTo(g);
      }
    }
    return { group: g, bounds: b, head: head };
  }

  var emptyCtl = null;
  function render(msg) {
    Object.keys(layers).forEach(function (id) { map.removeLayer(layers[id].group); });
    layers = {}; allBounds = [];
    msg.sessions.forEach(function (s) {
      var l = draw(s);
      layers[s._id] = l;
      if (msg.hidden.indexOf(s._id) === -1) l.group.addTo(map);
      allBounds = allBounds.concat(l.bounds);
    });
    if (emptyCtl) { map.removeControl(emptyCtl); emptyCtl = null; }
    if (!msg.sessions.length) {
      emptyCtl = L.control({ position: 'topleft' });
      emptyCtl.onAdd = function () { var d = L.DomUtil.create('div', 'empty'); d.innerHTML = 'Nobody started tracking on this day.'; return d; };
      emptyCtl.addTo(map);
    }
    if (msg.fit) fitAll();
  }
  function fitAll() {
    if (allBounds.length > 1) map.fitBounds(L.latLngBounds(allBounds), { padding: [40, 40], maxZoom: 16 });
    else if (allBounds.length === 1) map.setView(allBounds[0], 15);
  }
  function focus(id) {
    var l = layers[id]; if (!l) return;
    if (!map.hasLayer(l.group)) l.group.addTo(map);
    if (l.bounds.length > 1) map.fitBounds(L.latLngBounds(l.bounds), { padding: [50, 50], maxZoom: 17 });
    else if (l.bounds.length === 1) map.setView(l.bounds[0], 16);
    if (l.head) l.head.openPopup();
  }

  window.addEventListener('message', function (e) {
    var d = e.data; if (!d || typeof d !== 'object') return;
    if (d.type === 'livemap:data') render(d);
    else if (d.type === 'livemap:focus') focus(d.id);
    else if (d.type === 'livemap:show') { var l = layers[d.id]; if (l) { if (d.on) l.group.addTo(map); else map.removeLayer(l.group); } }
    else if (d.type === 'livemap:fit') fitAll();
  });

  var ctl = L.control({ position: 'topright' });
  ctl.onAdd = function () {
    var wrap = L.DomUtil.create('div');
    var fit = L.DomUtil.create('div', 'btn', wrap); fit.innerHTML = 'Show everyone';
    var nm = L.DomUtil.create('div', 'btn', wrap); nm.innerHTML = 'Hide names'; nm.style.marginTop = '6px';
    L.DomEvent.on(fit, 'click', function (e) { L.DomEvent.stop(e); fitAll(); });
    L.DomEvent.on(nm, 'click', function (e) {
      L.DomEvent.stop(e);
      if (map.hasLayer(names)) { map.removeLayer(names); nm.innerHTML = 'Show names'; } else { names.addTo(map); nm.innerHTML = 'Hide names'; }
    });
    L.DomEvent.disableClickPropagation(wrap);
    return wrap;
  };
  ctl.addTo(map);

  var legend = L.control({ position: 'bottomright' });
  legend.onAdd = function () {
    var d = L.DomUtil.create('div', 'legend');
    d.innerHTML = '<div><i style="background:#2E9E5B"></i>Start</div><div><i style="background:#1E88E5"></i>Live position (pulsing)</div>' +
      '<div><i style="background:#71717a"></i>Live, no signal / paused</div><div><i style="background:#E5484D"></i>End</div>' +
      '<div><span style="display:inline-block;width:16px;border-top:3px dashed #71717a;margin-right:6px;vertical-align:3px"></span>No location 20+ min</div>' +
      '<div><span style="display:inline-block;width:16px;border-top:3px dotted #52525b;margin-right:6px;vertical-align:3px"></span>Not matched to a road</div>';
    return d;
  };
  legend.addTo(map);
  parent.postMessage({ type: 'livemap:ready' }, '*');
</script></body></html>`;

type MapSession = LiveMapSession & { color: string; status: Status };

/** The day-audio player, loaded only when someone opens a recording. */
const SessionAudioModal = dynamic(() => import("./session-audio-modal").then((m) => m.SessionAudioModal), { ssr: false });

/**
 * The map frame. Built once; sessions are posted in, so a refresh keeps the
 * zoom. It fits everyone on its first draw and whenever `fitKey` changes, and
 * zooms to `focus.id` whenever `focus` changes.
 */
function StaffMapFrame({
  sessions,
  fitKey,
  focus,
  interactive = true,
  loading = false,
}: {
  sessions: MapSession[];
  fitKey: string;
  /** True while this day's data is being fetched: `sessions` is empty or another day's, so nothing is posted. */
  loading?: boolean;
  focus?: { id: string; n: number } | null;
  interactive?: boolean;
}) {
  const frameRef = useRef<HTMLIFrameElement>(null);
  const [ready, setReady] = useState(false);
  const fitted = useRef<string | null>(null);
  const post = useCallback((msg: object) => frameRef.current?.contentWindow?.postMessage(msg, "*"), []);

  useEffect(() => {
    const onMessage = (e: MessageEvent) => {
      if (e.source === frameRef.current?.contentWindow && e.data?.type === "livemap:ready") setReady(true);
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, []);

  useEffect(() => {
    // Wait for the day's data. The frame is up before the first fetch returns,
    // and drawing that empty list used to spend the one "fit everyone" on
    // nothing - leaving the map on its default view, with everyone off-screen
    // until the popup (a fresh frame, built with the data) was opened.
    if (!ready || loading) return;
    const fit = fitted.current !== fitKey;
    post({
      type: "livemap:data",
      fit,
      hidden: [],
      sessions: sessions.map((s) => ({
        ...s,
        roleLabel: ROLE[s.user.role] ?? s.user.role,
        statusLabel: STATUS_LOOK[s.status].label,
      })),
    });
    // Only a draw with someone in it counts as fitted: on a day nobody has
    // started yet, the first person to start is zoomed to when they appear.
    if (sessions.length) fitted.current = fitKey;
  }, [ready, loading, sessions, fitKey, post]);

  useEffect(() => {
    if (ready && focus) post({ type: "livemap:focus", id: focus.id });
  }, [ready, focus, post]);

  return (
    <iframe
      ref={frameRef}
      srcDoc={MAP_HTML}
      title="Field staff map"
      onLoad={() => setReady(true)}
      tabIndex={interactive ? 0 : -1}
      className="h-full w-full border-0"
      sandbox="allow-scripts allow-popups"
    />
  );
}

const minsBetween = (from: string, to: string | null) =>
  Math.max(0, Math.round(((to ? new Date(to) : new Date()).getTime() - new Date(from).getTime()) / 60000));
const hmm = (m: number) => `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, "0")}m`;
const pausedMins = (s: LiveMapSession) => (s.pauses || []).reduce((t, p) => t + minsBetween(p.pausedAt, p.resumedAt), 0);

/** What a row's buttons do - shared by the small table, the full table and the cards. */
type RowActions = {
  onDetails: (id: string) => void;
  onAudio: (s: MapSession) => void;
  audioLoading: string | null;
  /** When the data was generated (epoch ms): where a running day's bar ends. */
  now: number;
  /** Hide someone from Tracking (hide=true) or show them again. */
  onHide: (userId: string, name: string, hide: boolean) => void;
  /** The user whose visibility is being changed. */
  hiding: string | null;
};

/* Tables here are fixed-layout and wrap, so they always fit their box: no sideways scrolling. */
const TH = "sticky top-0 z-10 bg-zinc-50 px-3 py-2 text-left text-[11px] font-semibold uppercase tracking-wide text-zinc-500 dark:bg-zinc-900 dark:text-zinc-400";
const TD = "px-3 py-2.5 align-top";
const ROW = "border-b border-zinc-100 transition-colors last:border-0 hover:bg-zinc-50/70 dark:border-zinc-800/70 dark:hover:bg-zinc-900/50";

function PlaceLink({ p, label }: { p?: [number, number, number]; label: string }) {
  if (!p) return null;
  return (
    <a
      href={`https://www.google.com/maps?q=${p[0]},${p[1]}`}
      target="_blank"
      rel="noopener noreferrer"
      onClick={(e) => e.stopPropagation()}
      className="group/pl flex min-w-0 items-center gap-1 text-xs"
      title={`${label}: ${p[0].toFixed(5)}, ${p[1].toFixed(5)} - open in Google Maps`}
    >
      <span className="shrink-0 text-zinc-500">{label}</span>
      <span className="truncate font-medium text-brand-600 group-hover/pl:underline">
        {p[0].toFixed(4)}, {p[1].toFixed(4)}
      </span>
    </a>
  );
}

function Dot({ color }: { color?: string }) {
  return (
    <span
      className={`h-2.5 w-2.5 shrink-0 rounded-full ring-2 ring-white dark:ring-zinc-950 ${color ? "" : "bg-zinc-300 dark:bg-zinc-700"}`}
      style={color ? { background: color } : undefined}
    />
  );
}

function NotStartedBadge() {
  return (
    <span className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-full bg-red-50 px-2 py-0.5 text-[11px] font-medium text-red-700 ring-1 ring-red-200 dark:bg-red-950/40 dark:text-red-400 dark:ring-red-900">
      <span className="h-1.5 w-1.5 rounded-full bg-red-600" />
      Not started
    </span>
  );
}

/** The day's recording: a play chip with its length, or a quiet note when there is none. */
function AudioChip({ s, actions, compact = false }: { s: MapSession; actions: RowActions; compact?: boolean }) {
  const a = s.audio;
  if (!a || !a.count) return <span className="text-xs text-zinc-400">{s.live ? "None yet" : "No audio"}</span>;
  const busy = actions.audioLoading === s._id;
  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        actions.onAudio(s);
      }}
      disabled={busy}
      title={`Listen to the day's recording - ${a.count} part${a.count === 1 ? "" : "s"}, as uploaded so far`}
      className="inline-flex max-w-full items-center gap-1.5 rounded-full bg-brand-50 px-2.5 py-1 text-xs font-semibold text-brand-700 ring-1 ring-brand-200 transition hover:bg-brand-100 disabled:opacity-60 dark:bg-brand-500/10 dark:text-brand-300 dark:ring-brand-500/30 dark:hover:bg-brand-500/20"
    >
      {busy ? <Loader2 size={12} className="shrink-0 animate-spin" /> : <AudioLines size={12} className="shrink-0" />}
      <span className="truncate">
        {fmtDuration(a.seconds)}
        {compact ? "" : ` · ${a.count} part${a.count === 1 ? "" : "s"}`}
      </span>
    </button>
  );
}

function RouteButton({ s, actions, label = true }: { s: MapSession; actions: RowActions; label?: boolean }) {
  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        actions.onDetails(s._id);
      }}
      title="View this route with nearby farmers"
      aria-label={`View ${s.user.name}'s route`}
      className="inline-flex items-center gap-1 whitespace-nowrap rounded-lg px-1.5 py-1 text-xs font-semibold text-brand-600 transition hover:bg-brand-50 dark:hover:bg-brand-500/10"
    >
      <MapPin size={14} /> {label ? "Route" : null}
    </button>
  );
}

/** The day as a bar in the agent's colour, start to end (or now); paused stretches amber. */
function DayBar({ s, now }: { s: MapSession; now: number }) {
  const start = new Date(s.startAt).getTime();
  const end = s.endAt ? new Date(s.endAt).getTime() : Math.max(start, now);
  const span = Math.max(1, end - start);
  return (
    <div className="relative mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-zinc-200 dark:bg-zinc-800" aria-hidden>
      <div className="absolute inset-0 rounded-full opacity-80" style={{ background: s.color }} />
      {s.pauses.map((p, i) => {
        const a = new Date(p.pausedAt).getTime();
        const b = p.resumedAt ? new Date(p.resumedAt).getTime() : end;
        const left = Math.min(100, Math.max(0, ((a - start) / span) * 100));
        const width = Math.max(1, Math.min(100 - left, ((b - a) / span) * 100));
        return <span key={i} className="absolute inset-y-0 bg-amber-400" style={{ left: `${left}%`, width: `${width}%` }} />;
      })}
      {s.live && s.status === "live" ? <span className="absolute inset-y-0 right-0 w-1.5 animate-pulse bg-white/80" /> : null}
    </div>
  );
}

/** Small table beside the map: who, their day, status, audio, route. */
/** The day's START and END photos as small thumbnails (click to enlarge), or a dash. */
function DayShots({ s }: { s: MapSession }) {
  const shots = [
    { url: s.startPhotoUrl, label: "Start" },
    { url: s.endPhotoUrl, label: "End" },
  ].filter((p) => p.url);
  if (!shots.length) return <span className="text-xs text-zinc-400">—</span>;
  const group = shots.map((x) => ({ url: x.url, caption: `${s.user.name} - ${x.label}` }));
  return (
    // Start and End side by side, never wrapped onto two lines.
    <div className="flex flex-nowrap gap-1">
      {shots.map((p, i) => (
        <div key={p.label} className="flex shrink-0 flex-col items-center">
          <PhotoThumb
            url={p.url}
            caption={`${s.user.name} - ${p.label}`}
            group={group}
            index={i}
            alt={p.label}
            className="h-8 w-8 rounded-md object-cover ring-1 ring-zinc-200 dark:ring-zinc-700"
          />
          <span className="mt-0.5 text-[10px] text-zinc-500">{p.label}</span>
        </div>
      ))}
    </div>
  );
}

function StaffTable({
  sessions,
  notStarted,
  onRow,
  actions,
}: {
  sessions: MapSession[];
  notStarted: LiveMap["notStarted"];
  onRow: (id: string) => void;
  actions: RowActions;
}) {
  return (
    <table className="w-full table-fixed border-collapse text-left text-sm">
      <thead>
        <tr>
          <th className={TH}>Agent</th>
          <th className={`${TH} hidden w-[27%] sm:table-cell`}>Day</th>
          <th className={`${TH} w-[24%] sm:w-[17%]`}>Status</th>
          {DAY_AUDIO_ENABLED && <th className={`${TH} w-[24%] sm:w-[17%]`}>Audio</th>}
          {/* Wide enough for the Start and End thumbnails side by side. */}
          <th className={`${TH} w-[92px]`}>Photos</th>
          <th className={`${TH} w-[76px] px-1`}>
            <span className="sr-only">Route</span>
          </th>
        </tr>
      </thead>
      <tbody>
        {sessions.map((s) => (
          <tr key={s._id} onClick={() => onRow(s._id)} className={`${ROW} cursor-pointer`}>
            <td className={TD}>
              <div className="flex min-w-0 items-center gap-2">
                <Dot color={s.color} />
                <span className="truncate font-medium" title={s.user.name}>
                  {s.user.name}
                </span>
              </div>
              <div className="truncate pl-[18px] text-xs text-zinc-500">
                {ROLE[s.user.role] ?? s.user.role}
                <span className="sm:hidden"> · {s.distanceKm} km</span>
              </div>
            </td>
            <td className={`${TD} hidden sm:table-cell`}>
              <div className="whitespace-nowrap text-xs font-medium tabular-nums">
                {fmtTime(s.startAt)} – {s.endAt ? fmtTime(s.endAt) : "now"}
              </div>
              <div className="whitespace-nowrap text-[11px] text-zinc-500 tabular-nums">
                {hm(s.startAt, s.endAt)} · {s.distanceKm} km
              </div>
              <DayBar s={s} now={actions.now} />
            </td>
            <td className={TD}>
              <StatusBadge status={s.status} />
              {s.live && s.lastAt ? <div className="mt-0.5 text-[11px] text-zinc-500">last {fmtTime(s.lastAt)}</div> : null}
            </td>
            {DAY_AUDIO_ENABLED && (
              <td className={TD}>
                <AudioChip s={s} actions={actions} compact />
              </td>
            )}
            <td className={TD}>
              <DayShots s={s} />
            </td>
            <td className={`${TD} px-1`}>
              <RouteButton s={s} actions={actions} />
            </td>
          </tr>
        ))}
        {notStarted.map((u) => (
          <tr key={`ns-${u._id}`} className={ROW}>
            <td className={TD}>
              <div className="flex min-w-0 items-center gap-2">
                <Dot />
                <span className="truncate font-medium text-zinc-600 dark:text-zinc-300" title={u.name}>
                  {u.name}
                </span>
              </div>
              <div className="truncate pl-[18px] text-xs text-zinc-500">{u.mobile || ROLE[u.role] || u.role}</div>
            </td>
            <td className={`${TD} hidden text-zinc-400 sm:table-cell`}>—</td>
            <td className={TD}>
              <NotStartedBadge />
            </td>
            {DAY_AUDIO_ENABLED && <td className={`${TD} text-zinc-400`}>—</td>}
            <td className={`${TD} text-zinc-400`}>—</td>
            <td className={TD} />
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** Every detail of one agent's day, as pieces both the full table and the cards lay out. */
function dayParts(s: MapSession, actions: RowActions) {
  const paused = pausedMins(s);
  const worked = Math.max(0, minsBetween(s.startAt, s.endAt) - paused);
  const shots = [
    { url: s.startPhotoUrl, label: "Start" },
    { url: s.endPhotoUrl, label: "End" },
  ].filter((p) => p.url);
  const group = shots.map((x) => ({ url: x.url, caption: `${s.user.name} - ${x.label}` }));
  return {
    agent: (
      <div className="min-w-0">
        <div className="flex min-w-0 items-center gap-2">
          <Dot color={s.color} />
          <span className="truncate font-semibold" title={s.user.name}>
            {s.user.name}
          </span>
        </div>
        <div className="truncate pl-[18px] text-xs text-zinc-500">{ROLE[s.user.role] ?? s.user.role}</div>
        {s.user.mobile ? (
          <a
            href={telHref(s.user.mobile)}
            onClick={(e) => e.stopPropagation()}
            className="block truncate pl-[18px] text-xs font-medium text-brand-600 hover:underline"
          >
            {s.user.mobile}
          </a>
        ) : null}
      </div>
    ),
    status: (
      <div className="flex flex-col items-start gap-1">
        <StatusBadge status={s.status} />
        <PresenceBadge status={presence({ workedMinutes: worked, running: s.live })} />
      </div>
    ),
    day: (
      <div className="min-w-0">
        <div className="text-sm font-medium tabular-nums">
          {fmtTime(s.startAt)} – {s.endAt ? fmtTime(s.endAt) : <span className="text-green-600">now</span>}
        </div>
        <DayBar s={s} now={actions.now} />
        <div className="mt-1 text-xs text-zinc-500 tabular-nums">
          {hmm(worked)} working
          {paused > 0 ? <span className="text-amber-600 dark:text-amber-500"> · {hmm(paused)} paused</span> : null}
        </div>
      </div>
    ),
    distance: (
      <div className="tabular-nums">
        <div className="text-base font-semibold leading-tight">
          {s.distanceKm}
          <span className="ml-0.5 text-xs font-medium text-zinc-500">km</span>
        </div>
        <div className="text-xs text-zinc-500">{s.pointCount} points</div>
        {s.lastAt ? <div className="text-xs text-zinc-500">last {fmtTime(s.lastAt)}</div> : null}
      </div>
    ),
    places: s.route.length ? (
      <div className="min-w-0 space-y-0.5">
        <PlaceLink p={s.route[0]} label="Start" />
        <PlaceLink p={s.route[s.route.length - 1]} label={s.live ? "Now" : "End"} />
      </div>
    ) : (
      <span className="text-xs text-zinc-400">No location yet</span>
    ),
    pauses:
      s.pauses.length === 0 ? (
        <span className="text-xs text-zinc-400">None</span>
      ) : (
        <ul className="min-w-0 space-y-1">
          {s.pauses.map((p, i) => (
            <li key={`${p.pausedAt}-${i}`} className="text-xs leading-snug">
              <span className="font-semibold text-amber-700 tabular-nums dark:text-amber-500">
                {fmtTime(p.pausedAt)}–{p.resumedAt ? fmtTime(p.resumedAt) : "now"}
              </span>{" "}
              <span className="break-words text-zinc-600 dark:text-zinc-300">{p.reason || "No reason"}</span>
            </li>
          ))}
        </ul>
      ),
    photos: shots.length ? (
      <div className="flex flex-wrap gap-1.5" onClick={(e) => e.stopPropagation()}>
        {shots.map((p, pi) => (
          <div key={p.label}>
            <PhotoThumb
              url={p.url}
              caption={`${s.user.name} - ${p.label}`}
              group={group}
              index={pi}
              alt={p.label}
              className="h-10 w-10 rounded-md object-cover ring-1 ring-zinc-200 dark:ring-zinc-700"
            />
            <div className="mt-0.5 text-center text-[10px] text-zinc-500">{p.label}</div>
          </div>
        ))}
      </div>
    ) : (
      <span className="text-xs text-zinc-400">—</span>
    ),
    audio: <AudioChip s={s} actions={actions} />,
    route: (
      <div className="flex flex-col items-start gap-0.5">
        <RouteButton s={s} actions={actions} />
        <VisibilityButton id={s.user._id} name={s.user.name} hide actions={actions} />
      </div>
    ),
  };
}

/** Hide someone from Tracking (or show them again). Their app keeps tracking either way. */
function VisibilityButton({
  id,
  name,
  hide,
  actions,
  iconOnly = false,
}: {
  id: string;
  name: string;
  hide: boolean;
  actions: RowActions;
  iconOnly?: boolean;
}) {
  const busy = actions.hiding === id;
  const Icon = busy ? Loader2 : hide ? EyeOff : Eye;
  const label = hide ? "Hide" : "Show";
  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        actions.onHide(id, name, hide);
      }}
      disabled={!!actions.hiding}
      title={hide ? `Hide ${name} from Tracking (their app keeps tracking)` : `Show ${name} on Tracking again`}
      aria-label={hide ? `Hide ${name} from Tracking` : `Show ${name} on Tracking`}
      className={`inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-lg px-1.5 py-1 text-xs font-medium transition disabled:opacity-50 ${
        hide
          ? "text-zinc-500 hover:bg-zinc-200/70 hover:text-zinc-800 dark:hover:bg-zinc-800 dark:hover:text-zinc-200"
          : "text-brand-600 hover:bg-brand-50 dark:hover:bg-brand-500/10"
      }`}
    >
      <Icon size={13} className={busy ? "animate-spin" : ""} />
      {iconOnly ? null : label}
    </button>
  );
}

/** A labelled row of name chips: who has not started, or who is hidden. */
function PeopleChips({
  people,
  heading,
  hint,
  hide,
  actions,
}: {
  people: LiveMap["notStarted"];
  heading: ReactNode;
  hint: string;
  hide: boolean;
  actions: RowActions;
}) {
  if (!people.length) return null;
  return (
    <div className="border-t border-zinc-200 px-4 py-3 dark:border-zinc-800">
      <div className="mb-2 flex flex-wrap items-center gap-2">
        {heading}
        <span className="text-xs text-zinc-500">{hint}</span>
      </div>
      <div className="flex flex-wrap gap-1.5">
        {people.map((u) => (
          <span
            key={u._id}
            className="inline-flex max-w-full items-center gap-1.5 rounded-full bg-zinc-100 py-0.5 pl-2.5 pr-0.5 text-xs dark:bg-zinc-900"
            title={ROLE[u.role] ?? u.role}
          >
            <span className={`truncate font-medium ${hide ? "" : "text-zinc-500"}`}>{u.name}</span>
            {u.mobile ? (
              <a href={telHref(u.mobile)} className="shrink-0 font-medium text-brand-600 hover:underline">
                {u.mobile}
              </a>
            ) : null}
            <VisibilityButton id={u._id} name={u.name} hide={hide} actions={actions} iconOnly={hide} />
          </span>
        ))}
      </div>
    </div>
  );
}

/**
 * The full view: every detail of the day. A fixed-layout table on wide
 * screens, cards on narrow ones - either way it fits the window, no sideways
 * scrolling.
 */
function FullStaffTable({
  sessions,
  notStarted,
  hidden,
  actions,
}: {
  sessions: MapSession[];
  notStarted: LiveMap["notStarted"];
  hidden: LiveMap["notStarted"];
  actions: RowActions;
}) {
  const ALL_COLS: { key: keyof ReturnType<typeof dayParts>; label: string; w: string }[] = [
    { key: "agent", label: "Agent", w: "w-[15%]" },
    { key: "status", label: "Status", w: "w-[11%]" },
    { key: "day", label: "Day", w: "w-[15%]" },
    { key: "distance", label: "Distance", w: "w-[8%]" },
    { key: "places", label: "Locations", w: "w-[14%]" },
    { key: "pauses", label: "Pauses", w: "w-[14%]" },
    { key: "photos", label: "Photos", w: "w-[8%]" },
    { key: "audio", label: "Day audio", w: "w-[9%]" },
    { key: "route", label: "", w: "w-[6%]" },
  ];
  const COLS = ALL_COLS.filter((c) => DAY_AUDIO_ENABLED || c.key !== "audio");
  const rows = sessions.map((s) => ({ s, parts: dayParts(s, actions) }));
  const rowLink = useRowLink();
  return (
    <>
      {sessions.length === 0 ? (
        <p className="p-6 text-center text-sm text-zinc-500">Nobody started tracking on this day.</p>
      ) : (
        <>
          {/* Wide screens: one row per agent. */}
          <table className="hidden w-full table-fixed border-collapse text-left text-sm lg:table">
            <colgroup>
              {COLS.map((c) => (
                <col key={c.key} className={c.w} />
              ))}
            </colgroup>
            <thead>
              <tr>
                {COLS.map((c) => (
                  <th key={c.key} className={TH}>
                    {c.label || <span className="sr-only">Route</span>}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map(({ s, parts }) => (
                // The row opens the agent's day on the map, like its Route button.
                <tr key={s._id} {...rowLink(() => actions.onDetails(s._id), ROW)}>
                  {COLS.map((c) => (
                    <td key={c.key} className={`${TD} min-w-0 break-words`}>
                      {parts[c.key]}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>

          {/* Narrow screens: a card per agent. */}
          <div className="grid gap-3 p-3 sm:grid-cols-2 lg:hidden">
            {rows.map(({ s, parts }) => (
              <article
                key={s._id}
                {...rowLink(
                  () => actions.onDetails(s._id),
                  "min-w-0 rounded-xl border border-zinc-200 bg-white p-3 shadow-sm dark:border-zinc-800 dark:bg-zinc-950"
                )}
                style={{ borderTop: `3px solid ${s.color}` }}
              >
                <div className="flex items-start justify-between gap-2">
                  {parts.agent}
                  <div className="shrink-0">{parts.status}</div>
                </div>
                <div className="mt-3 grid grid-cols-[1fr_auto] items-start gap-3">
                  {parts.day}
                  {parts.distance}
                </div>
                <dl className="mt-3 space-y-2 border-t border-zinc-100 pt-3 text-xs dark:border-zinc-800">
                  {(
                    [
                      ["Locations", parts.places],
                      ["Pauses", parts.pauses],
                      ["Photos", parts.photos],
                    ] as const
                  ).map(([label, node]) => (
                    <div key={label} className="grid grid-cols-[72px_1fr] gap-2">
                      <dt className="pt-0.5 font-semibold uppercase tracking-wide text-[10px] text-zinc-500">{label}</dt>
                      <dd className="min-w-0">{node}</dd>
                    </div>
                  ))}
                </dl>
                <div className="mt-3 flex items-center justify-between gap-2 border-t border-zinc-100 pt-3 dark:border-zinc-800">
                  {DAY_AUDIO_ENABLED ? parts.audio : <span />}
                  {parts.route}
                </div>
              </article>
            ))}
          </div>
        </>
      )}
      <PeopleChips
        people={notStarted}
        heading={<NotStartedBadge />}
        hint={`${notStarted.length} not started`}
        hide
        actions={actions}
      />
      <PeopleChips
        people={hidden}
        heading={
          <span className="inline-flex items-center gap-1.5 rounded-full bg-zinc-100 px-2 py-0.5 text-[11px] font-medium text-zinc-600 ring-1 ring-zinc-200 dark:bg-zinc-900 dark:text-zinc-300 dark:ring-zinc-700">
            <EyeOff size={11} /> Hidden from tracking
          </span>
        }
        hint={`${hidden.length} - their app still tracks; Show brings them back`}
        hide={false}
        actions={actions}
      />
    </>
  );
}

/**
 * Tracking page, bottom: every agent who started tracking on `date`, on one
 * map (left) and in a table (right). Clicking the map opens the map alone,
 * large; clicking the table opens the table alone with every column. "View
 * route" opens that session's own route (the page's route popup).
 * Today's view refreshes every 30 seconds.
 */
/** The period totals shown in the table popup (from the page's filter). */
export type TrackingTotals = { km: number; hours: number; tracked: number; live: number; off: number };

/** The Distance / Time / Tracked-days / No-field / Running-now tiles, inside the table popup. */
function TotalsStrip({ totals, loading }: { totals: TrackingTotals; loading?: boolean }) {
  const tiles = [
    { label: "Distance", value: `${totals.km} km` },
    { label: "Time tracked", value: `${totals.hours} h` },
    { label: "Tracked days", value: String(totals.tracked) },
    { label: "No field work", value: String(totals.off) },
    { label: "Running now", value: String(totals.live), alert: totals.live > 0 },
  ];
  return (
    <div className="shrink-0 border-b border-zinc-200 bg-zinc-50/60 px-3 py-2.5 dark:border-zinc-800 dark:bg-zinc-900/40">
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5">
        {tiles.map((t) => (
          <div key={t.label} className="rounded-lg border border-zinc-200 bg-white px-3 py-2 dark:border-zinc-800 dark:bg-zinc-950">
            <div className="truncate text-[10px] font-semibold uppercase tracking-wide text-zinc-500">{t.label}</div>
            <div className={`mt-0.5 text-lg font-semibold tabular-nums ${t.alert ? "text-green-600" : ""} ${loading ? "opacity-50" : ""}`}>
              {t.value}
            </div>
          </div>
        ))}
      </div>
      <p className="mt-1.5 text-[11px] text-zinc-500">For the selected agent and date range.</p>
    </div>
  );
}

export function LiveStaffMapSection({
  date,
  onDetails,
  totals,
  totalsLoading,
  singleDay = true,
}: {
  date: string;
  /**
   * The filter is one day. False for a range (Last 3 days…): the map still
   * shows today, but the header must not call the range "Today".
   */
  singleDay?: boolean;
  onDetails: (sessionId: string) => void;
  /** Period totals for the Distance… tiles in the table popup. */
  totals?: TrackingTotals;
  totalsLoading?: boolean;
}) {
  const [data, setData] = useState<LiveMap | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  /** Which popup is open: the map alone, or the table alone. */
  const [expanded, setExpanded] = useState<null | "map" | "table">(null);
  const isToday = date === localDay();

  // The day's audio, fetched on click so it is always the latest parts the
  // phone has uploaded - for a running day too.
  const [listening, setListening] = useState<{ name: string; date: string; segments: SessionAudioSegment[] } | null>(null);
  const [audioLoading, setAudioLoading] = useState<string | null>(null);
  const onAudio = useCallback(
    async (s: MapSession) => {
      if (audioLoading) return;
      setAudioLoading(s._id);
      try {
        const segments = await api.trackingRecordings(s._id);
        setListening({ name: s.user.name, date: s.startAt, segments });
      } catch (e) {
        setError(e instanceof Error ? e.message : "Failed to load the recording");
      } finally {
        setAudioLoading(null);
      }
    },
    [audioLoading]
  );
  const now = data ? new Date(data.generatedAt).getTime() : 0;

  const load = useCallback(
    (quiet = false) => {
      if (!quiet) setLoading(true);
      return api
        .trackingLiveMap(date)
        .then((d) => {
          setData(d);
          setError(null);
        })
        .catch((e) => setError(e instanceof Error ? e.message : "Failed to load the map"))
        .finally(() => setLoading(false));
    },
    [date]
  );

  // Hiding someone from Tracking: their app keeps tracking; only this page leaves them out.
  const [hiding, setHiding] = useState<string | null>(null);
  const onHide = useCallback(
    async (userId: string, name: string, hide: boolean) => {
      if (hide && !window.confirm(`Hide ${name} from Tracking?

Their app keeps tracking. You can show them again from "Hidden from tracking" in the full table.`)) return;
      setHiding(userId);
      try {
        await api.setTrackingHidden(userId, hide);
        await load(true);
      } catch (e) {
        setError(e instanceof Error ? e.message : "Could not change who is shown");
      } finally {
        setHiding(null);
      }
    },
    [load]
  );
  const actions: RowActions = { onDetails, onAudio, audioLoading, now, onHide, hiding };

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the loading flag for the fetch started here
    load();
  }, [load]);

  useEffect(() => {
    if (!isToday) return;
    const id = setInterval(() => {
      if (document.visibilityState === "visible") load(true);
    }, REFRESH_MS);
    return () => clearInterval(id);
  }, [isToday, load]);

  // Road routes still being snapped on the server: look again soon, on any day,
  // so the straight lines give way to roads without waiting for the 30 s poll.
  const roadPending = data?.roadPending ?? 0;
  useEffect(() => {
    if (!roadPending) return;
    const id = setTimeout(() => {
      if (document.visibilityState === "visible") load(true);
    }, ROAD_PENDING_MS);
    return () => clearTimeout(id);
  }, [roadPending, data, load]);

  useEffect(() => {
    // While the audio popup is open, Escape is its to close - not this one's.
    if (!expanded || listening) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setExpanded(null);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [expanded, listening]);

  /** Live first, each agent with a colour of their own. */
  const sessions = useMemo<MapSession[]>(() => {
    const list = data?.sessions ?? [];
    const colorOf = new Map<string, string>();
    [...new Set(list.map((s) => s.user._id))].forEach((uid, i) => colorOf.set(uid, COLORS[i % COLORS.length]));
    const rank: Record<Status, number> = { live: 0, paused: 1, stale: 2, ended: 3 };
    return list
      .map((s) => ({ ...s, color: colorOf.get(s.user._id)!, status: statusOf(s) }))
      .sort((a, b) => rank[a.status] - rank[b.status] || a.user.name.localeCompare(b.user.name));
  }, [data]);

  const live = sessions.filter((s) => s.live).length;
  const notStarted = data?.notStarted ?? [];
  const hidden = data?.hidden ?? [];
  const totalKm = Math.round(sessions.reduce((t, s) => t + (s.distanceKm || 0), 0) * 10) / 10;
  const audioSecs = sessions.reduce((t, s) => t + (s.audio?.seconds || 0), 0);

  const header = (
    <div className="flex flex-wrap items-center gap-2 text-sm">
      {/* "· Today" only when the filter is Today itself - not another day, and
          not a range that merely ends today (Last 3 days, Last 7 days). */}
      <span className="font-semibold">Field Staff Map{isToday && singleDay ? " · Today" : ""}</span>
      <span className="rounded-full bg-green-50 px-2 py-0.5 text-xs font-medium text-green-700 dark:bg-green-950/40 dark:text-green-400">{live} live</span>
      <span className="rounded-full bg-blue-50 px-2 py-0.5 text-xs font-medium text-blue-700 dark:bg-blue-950/40 dark:text-blue-400">
        {sessions.length - live} ended
      </span>
      <span className="rounded-full bg-red-50 px-2 py-0.5 text-xs font-medium text-red-700 dark:bg-red-950/40 dark:text-red-400">
        {notStarted.length} not started
      </span>
      <span className="hidden rounded-full bg-zinc-100 px-2 py-0.5 text-xs font-medium text-zinc-700 tabular-nums sm:inline dark:bg-zinc-900 dark:text-zinc-300">
        {totalKm} km
      </span>
      {hidden.length > 0 ? (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            setExpanded("table");
          }}
          title={hidden.map((u) => u.name).join(", ") + " - open the full table to show them again"}
          className="inline-flex items-center gap-1 rounded-full bg-zinc-100 px-2 py-0.5 text-xs font-medium text-zinc-600 hover:bg-zinc-200 dark:bg-zinc-900 dark:text-zinc-300 dark:hover:bg-zinc-800"
        >
          <EyeOff size={11} /> {hidden.length} hidden
        </button>
      ) : null}
      {DAY_AUDIO_ENABLED && audioSecs > 0 ? (
        <span className="hidden items-center gap-1 rounded-full bg-brand-50 px-2 py-0.5 text-xs font-medium text-brand-700 sm:inline-flex dark:bg-brand-500/10 dark:text-brand-300">
          <AudioLines size={11} /> {fmtDuration(audioSecs)} audio
        </span>
      ) : null}
      <span className="ml-auto flex items-center gap-2 text-xs text-zinc-500">
        {data ? `Updated ${fmtTime(data.generatedAt)}${isToday ? " · every 30 s" : ""}` : null}
        <button
          onClick={() => load(true)}
          aria-label="Refresh map"
          className="inline-flex items-center gap-1 rounded-lg border border-zinc-300 px-2 py-1 hover:bg-zinc-100 dark:border-zinc-700 dark:hover:bg-zinc-900"
        >
          {loading ? <Loader2 size={12} className="animate-spin" /> : <RefreshCw size={12} />} Refresh
        </button>
      </span>
    </div>
  );

  return (
    // Fills the page: the map + table grid (.fill-scroll) takes the height left
    // under the toolbar and filters, so the cards reach the bottom with no gap.
    <section className="flex min-h-0 flex-1 flex-col gap-2">
      <div className="shrink-0">{header}</div>
      {error && <p className="shrink-0 text-sm text-red-600">{error}</p>}
      <div className="fill-scroll grid min-h-0 grid-rows-2 gap-3 lg:grid-cols-2 lg:grid-rows-1">
        {/* Left: the map. A preview - clicking opens the large one. */}
        <div
          role="button"
          tabIndex={0}
          onClick={() => setExpanded("map")}
          onKeyDown={(e) => e.key === "Enter" && setExpanded("map")}
          className="card group relative h-full min-h-0 cursor-pointer overflow-hidden p-0"
          title="Open the large map"
        >
          {expanded !== "map" && (
            <StaffMapFrame sessions={sessions} fitKey={date} loading={loading} interactive={false} />
          )}
          {/* Over the frame, so the click reaches the page instead of the map. */}
          <div className="absolute inset-0" />
          <span className="pointer-events-none absolute bottom-3 left-3 inline-flex items-center gap-1 rounded-lg bg-white/90 px-2 py-1 text-xs font-medium text-zinc-700 shadow group-hover:bg-white">
            <Maximize2 size={12} /> Click to expand
          </span>
        </div>

        {/* Right: the table. Clicking it opens the full table (every column). */}
        <div
          role="button"
          tabIndex={0}
          onClick={() => setExpanded("table")}
          onKeyDown={(e) => e.key === "Enter" && setExpanded("table")}
          className="card group relative h-full min-h-0 cursor-pointer overflow-y-auto overflow-x-hidden p-0"
          title="Open the full table"
        >
          {loading && !data ? (
            <p className="p-3 text-sm text-zinc-500">Loading…</p>
          ) : sessions.length === 0 && notStarted.length === 0 ? (
            <p className="p-3 text-sm text-zinc-500">Nobody to show for this day.</p>
          ) : (
            <StaffTable sessions={sessions} notStarted={notStarted} onRow={() => setExpanded("table")} actions={actions} />
          )}
          <span className="pointer-events-none sticky bottom-3 left-3 ml-3 inline-flex items-center gap-1 rounded-lg bg-white/90 px-2 py-1 text-xs font-medium text-zinc-700 shadow group-hover:bg-white dark:bg-zinc-800/90 dark:text-zinc-200">
            <Maximize2 size={12} /> Click for all details
          </span>
        </div>
      </div>

      {expanded && (
        <div className="modal-backdrop" onClick={() => setExpanded(null)}>
          <div
            onClick={(e) => e.stopPropagation()}
            className="modal-panel flex h-[94dvh] w-full max-w-none flex-col overflow-hidden sm:h-[90dvh] sm:w-[94vw] sm:max-w-none 2xl:w-[88vw]"
          >
            <div className="flex items-center gap-3 border-b border-zinc-200 px-4 py-3 dark:border-zinc-800">
              <div className="min-w-0 flex-1">{header}</div>
              <button
                onClick={() => setExpanded(null)}
                aria-label="Close"
                className="shrink-0 rounded-lg p-1.5 text-zinc-500 hover:bg-zinc-100 dark:hover:bg-zinc-900"
              >
                <X size={18} />
              </button>
            </div>
            {expanded === "map" ? (
              <div className="min-h-0 flex-1">
                <StaffMapFrame sessions={sessions} fitKey={date} loading={loading} />
              </div>
            ) : (
              <div className="flex min-h-0 flex-1 flex-col">
                {/* The period totals (Distance, Time tracked…) live here, above the full table. */}
                {totals && <TotalsStrip totals={totals} loading={totalsLoading} />}
                <div className="scroll-thin min-h-0 flex-1 overflow-y-auto overflow-x-hidden">
                  <FullStaffTable sessions={sessions} notStarted={notStarted} hidden={hidden} actions={actions} />
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* The day's audio - the same popup Daily Reports uses. Last, so it sits above the expanded view. */}
      <SessionAudioModal
        name={listening?.name ?? ""}
        date={listening?.date ?? ""}
        segments={listening?.segments ?? null}
        onClose={() => setListening(null)}
      />
    </section>
  );
}
