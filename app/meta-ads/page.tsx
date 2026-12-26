"use client";

import { useCallback, useEffect, useState } from "react";
import {
  Eye,
  History,
  IndianRupee,
  Megaphone,
  MessageCircle,
  MousePointerClick,
  Phone,
  PlayCircle,
  PlugZap,
  RefreshCw,
  Save,
  Search,
  Target,
  X,
} from "lucide-react";

import {
  META_LEAD_STAGES,
  metaAds,
  type MetaAdsCampaignName,
  type MetaAdsLead,
  type MetaAdsLeadsResponse,
  type MetaAdsOverview,
  type MetaAdsRange,
  type MetaAdsStatus,
  type MetaLeadFollowUpRecord,
  type MetaLeadStage,
} from "../lib/meta-ads";
import { isMaskedPhone } from "../lib/phone";
import { usePerm } from "../lib/use-perm";
import { Loader } from "../components/loading";

/**
 * Telecalling > Meta Ads: the ad account's spend, reach and clicks, and every
 * lead-form submission, read live from Meta - with the team's follow-up on
 * each lead (stage, who handles it, next follow-up, notes, history).
 * Access is the Meta Ads module on Roles & Access; Edit saves follow-ups.
 */

const PRESETS = [
  { id: "today", label: "Today" },
  { id: "yesterday", label: "Yesterday" },
  { id: "last_7d", label: "Last 7 days" },
  { id: "last_30d", label: "Last 30 days" },
  { id: "this_month", label: "This month" },
  { id: "last_month", label: "Last month" },
  { id: "last_90d", label: "Last 90 days" },
  { id: "maximum", label: "Lifetime" },
];

const money = (n: number, currency = "INR", digits = 0) =>
  new Intl.NumberFormat("en-IN", { style: "currency", currency, maximumFractionDigits: digits }).format(n || 0);
const count = (n: number) => new Intl.NumberFormat("en-IN").format(n || 0);
const errText = (e: unknown) => (e instanceof Error ? e.message : "Request failed");

const formatDateTime = (iso?: string | null) =>
  iso
    ? new Date(iso).toLocaleString("en-IN", { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit", hour12: true })
    : "—";
function relativeTime(iso?: string | null) {
  if (!iso) return "";
  const s = Math.round((Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  return `${Math.floor(s / 86400)} d ago`;
}

const IST_DAY = (d: Date) => new Date(d.getTime() + 330 * 60 * 1000).toISOString().slice(0, 10);

const selectCls =
  "rounded-lg border border-zinc-200 bg-white px-3 py-2 text-sm text-zinc-600 outline-none focus:border-zinc-400 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-300";

function Kpi({ icon, label, value, sub, tint }: { icon: React.ReactNode; label: string; value: string | number; sub?: string; tint: string }) {
  return (
    <div className="card p-4">
      <div className="flex items-center justify-between">
        <span className="text-xs font-medium uppercase tracking-wide text-zinc-400">{label}</span>
        <span className={`rounded-lg p-1.5 ${tint}`}>{icon}</span>
      </div>
      <div className="mt-2 text-2xl font-semibold text-zinc-900 dark:text-zinc-100">{value}</div>
      {sub && <div className="mt-0.5 text-xs text-zinc-400">{sub}</div>}
    </div>
  );
}

function ErrorBox({ message }: { message: string }) {
  return <div className="rounded-xl bg-rose-50 p-4 text-sm text-rose-700 dark:bg-rose-950/40 dark:text-rose-300">{message}</div>;
}

function NotConnected({ missing, error }: { missing?: string[]; error?: string }) {
  const code = "rounded bg-zinc-100 px-1 dark:bg-zinc-800";
  return (
    <div className="card p-6">
      <div className="flex items-start gap-3">
        <span className="rounded-lg bg-brand-100 p-2 dark:bg-brand-500/15">
          <PlugZap size={18} className="text-brand-600" />
        </span>
        <div className="space-y-2 text-sm text-zinc-600 dark:text-zinc-300">
          <h3 className="text-base font-semibold text-zinc-900 dark:text-zinc-100">
            {error ? "Meta rejected the connection" : "Connect your Meta ad account"}
          </h3>
          {error ? (
            <p className="rounded-lg bg-rose-50 p-3 text-rose-700 dark:bg-rose-950/40 dark:text-rose-300">{error}</p>
          ) : (
            <p>
              Missing in the backend <code className={code}>.env</code>:{" "}
              {missing?.map((m) => (
                <code key={m} className={`mr-1 ${code}`}>
                  {m}
                </code>
              ))}
            </p>
          )}
          <ol className="list-decimal space-y-1 pl-5">
            <li>Meta Business Settings → Users → System users → Add (Admin).</li>
            <li>Assign assets: your Ad account and your Facebook Page.</li>
            <li>
              Generate token with <b>ads_read</b>, <b>leads_retrieval</b>, <b>pages_show_list</b>, <b>pages_read_engagement</b>,{" "}
              <b>pages_manage_ads</b>.
            </li>
            <li>
              Put it in <code className={code}>META_ADS_ACCESS_TOKEN</code> and the ad account number (from the Ads Manager URL{" "}
              <code>act=…</code>) in <code className={code}>META_AD_ACCOUNT_ID</code>, then restart the backend.
            </li>
          </ol>
        </div>
      </div>
    </div>
  );
}

/**
 * Budget from the lead form (any question containing "budget"). Meta sends
 * option keys like "💰₹5–15_lakhs"; strip emoji/underscores into "₹5–15 lakhs".
 * "" when the form did not ask.
 */
function budgetOf(l: MetaAdsLead): string {
  const a = l.answers.find((x) => /budget/i.test(x.question));
  if (!a?.answer) return "";
  return a.answer
    .replace(/_/g, " ")
    .replace(/[^\p{L}\p{N}\s₹+\-–.,/]/gu, "")
    .replace(/(\d)\s*lakhs?/gi, "$1 lakhs")
    .replace(/\s+/g, " ")
    .replace(/\s\+/g, "+")
    .trim();
}
/** Lower bound, for ordering the filter options. */
const budgetRank = (b: string) => parseFloat((b.match(/\d+(\.\d+)?/) || ["9999"])[0]);

const ownerOf = (l: MetaAdsLead) => l.followUp?.assignedTo || "";
const stageOf = (l: MetaAdsLead): MetaLeadStage => l.followUp?.stage || "new";
const nextOf = (l: MetaAdsLead) => l.followUp?.nextFollowUpAt || null;

/** overdue / today / upcoming / none, compared on IST calendar days */
function followUpState(l: MetaAdsLead): "overdue" | "today" | "upcoming" | "none" {
  const at = nextOf(l);
  if (!at) return "none";
  const due = IST_DAY(new Date(at));
  const today = IST_DAY(new Date());
  return due < today ? "overdue" : due === today ? "today" : "upcoming";
}

function StagePill({ stage }: { stage: MetaLeadStage }) {
  const s = META_LEAD_STAGES.find((x) => x.id === stage) || META_LEAD_STAGES[0];
  return <span className={`inline-flex whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium ring-1 ring-inset ${s.tone}`}>{s.label}</span>;
}

function HandledBy({ l }: { l: MetaAdsLead }) {
  const owner = ownerOf(l);
  if (!owner)
    return (
      <span className="whitespace-nowrap rounded-full bg-amber-50 px-2 py-0.5 text-xs font-medium text-amber-700 ring-1 ring-inset ring-amber-600/20 dark:bg-amber-950/50 dark:text-amber-300">
        Not assigned
      </span>
    );
  return <div className="whitespace-nowrap text-sm font-medium text-zinc-800 dark:text-zinc-200">{owner}</div>;
}

function FollowUp({ l, onUpdate, canEdit }: { l: MetaAdsLead; onUpdate: () => void; canEdit: boolean }) {
  const state = followUpState(l);
  const next = nextOf(l);
  const note = l.followUp?.lastNote || "";
  const badge = {
    overdue: "bg-rose-50 text-rose-700 ring-rose-600/20 dark:bg-rose-950/50 dark:text-rose-300",
    today: "bg-amber-50 text-amber-700 ring-amber-600/20 dark:bg-amber-950/50 dark:text-amber-300",
    upcoming: "bg-sky-50 text-sky-700 ring-sky-600/20 dark:bg-sky-950/50 dark:text-sky-300",
    none: "",
  }[state];
  return (
    <div className="min-w-[200px] max-w-[260px] space-y-1 text-xs">
      <div className="flex flex-wrap items-center gap-1.5">
        <StagePill stage={stageOf(l)} />
        {state !== "none" && (
          <span className={`inline-flex whitespace-nowrap rounded-full px-2 py-0.5 font-medium ring-1 ring-inset ${badge}`}>
            {state === "overdue" ? "Overdue · " : state === "today" ? "Today · " : "Next · "}
            {formatDateTime(next)}
          </span>
        )}
      </div>
      {note && (
        <div className="line-clamp-2 text-zinc-600 dark:text-zinc-400" title={note}>
          {note}
        </div>
      )}
      <div className="flex items-center gap-2">
        {canEdit && (
          <button onClick={onUpdate} className="rounded-md bg-brand-600 px-2.5 py-1 font-semibold text-white hover:bg-brand-700">
            Update
          </button>
        )}
        {l.followUp && (
          <span className="text-zinc-400">
            {l.followUp.updatedBy ? `${l.followUp.updatedBy} · ` : ""}
            {relativeTime(l.followUp.updatedAt)}
          </span>
        )}
      </div>
    </div>
  );
}

/** ISO → value for <input type="datetime-local"> in the viewer's local time */
function toLocalInput(iso?: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
/** Quick picks: tomorrow / in 3 days / next week, at 11:00 local. */
function inDays(n: number): string {
  const d = new Date();
  d.setDate(d.getDate() + n);
  d.setHours(11, 0, 0, 0);
  return toLocalInput(d.toISOString());
}

function FollowUpModal({ lead, onClose, onSaved }: { lead: MetaAdsLead; onClose: () => void; onSaved: () => void }) {
  const current = lead.followUp;
  const [stage, setStage] = useState<MetaLeadStage>(current?.stage || "new");
  const [assignedTo, setAssignedTo] = useState(current?.assignedTo || "");
  const [next, setNext] = useState(toLocalInput(current?.nextFollowUpAt));
  const [note, setNote] = useState("");
  const [record, setRecord] = useState<MetaLeadFollowUpRecord | null>(null);
  const [loadingHistory, setLoadingHistory] = useState(true);
  const [handlers, setHandlers] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    metaAds
      .followUp(lead.id)
      .then(setRecord)
      .catch(() => setRecord(null))
      .finally(() => setLoadingHistory(false));
    metaAds.handlers().then(setHandlers).catch(() => setHandlers([]));
  }, [lead.id]);

  const closed = stage === "won" || stage === "lost";

  const save = async () => {
    setSaving(true);
    setError(null);
    try {
      await metaAds.saveFollowUp(lead.id, {
        stage,
        assignedTo,
        nextFollowUpAt: closed || !next ? null : new Date(next).toISOString(),
        note: note.trim() || undefined,
        name: lead.name,
        phone: isMaskedPhone(lead.phone) ? undefined : lead.phone,
        campaignName: lead.campaignName,
      });
      onSaved();
    } catch (err) {
      setError(errText(err) || "Could not save follow-up");
    } finally {
      setSaving(false);
    }
  };

  const input =
    "w-full rounded-lg border border-zinc-200 bg-white px-3 py-2 text-sm text-zinc-700 outline-none focus:border-zinc-400 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200";
  const label = "mb-1.5 block text-xs font-medium uppercase tracking-wide text-zinc-400";

  return (
    <>
      <div className="fixed inset-0 z-40 bg-zinc-900/40 backdrop-blur-[1px]" onClick={onClose} />
      <div className="fixed left-1/2 top-1/2 z-50 flex max-h-[90vh] w-[calc(100%-24px)] max-w-xl -translate-x-1/2 -translate-y-1/2 flex-col rounded-2xl bg-white shadow-2xl dark:bg-zinc-900">
        <header className="flex items-start justify-between border-b border-zinc-100 px-5 py-4 dark:border-zinc-800">
          <div>
            <h2 className="text-base font-semibold text-zinc-900 dark:text-zinc-100">
              {lead.name || "Meta lead"} <span className="font-normal text-zinc-400">· {lead.phone}</span>
            </h2>
            <p className="mt-0.5 text-xs text-zinc-500">
              {lead.campaignName} · received {formatDateTime(lead.createdAt)}
            </p>
          </div>
          <button onClick={onClose} className="rounded-lg p-2 text-zinc-400 hover:bg-zinc-100 dark:hover:bg-zinc-800">
            <X size={18} />
          </button>
        </header>

        <div className="space-y-4 overflow-y-auto px-5 py-4">
          <div>
            <label className={label}>Stage</label>
            <div className="flex flex-wrap gap-1.5">
              {META_LEAD_STAGES.map((s) => (
                <button
                  key={s.id}
                  onClick={() => setStage(s.id)}
                  className={`rounded-full px-3 py-1 text-xs font-medium ring-1 ring-inset transition ${
                    stage === s.id
                      ? `${s.tone} ring-2`
                      : "bg-white text-zinc-500 ring-zinc-200 hover:bg-zinc-50 dark:bg-zinc-900 dark:ring-zinc-700 dark:hover:bg-zinc-800"
                  }`}
                >
                  {s.label}
                </button>
              ))}
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label className={label}>Handled by</label>
              <select value={assignedTo} onChange={(e) => setAssignedTo(e.target.value)} className={input}>
                <option value="">Not assigned</option>
                {[...new Set([...handlers, assignedTo].filter(Boolean))].map((h) => (
                  <option key={h} value={h}>
                    {h}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className={label}>Next follow-up</label>
              <input
                type="datetime-local"
                value={closed ? "" : next}
                disabled={closed}
                onChange={(e) => setNext(e.target.value)}
                className={`${input} disabled:bg-zinc-50 disabled:text-zinc-300 dark:disabled:bg-zinc-800`}
              />
              {closed ? (
                <p className="mt-1 text-xs text-zinc-400">Closed leads need no follow-up.</p>
              ) : (
                <div className="mt-1.5 flex gap-1.5">
                  {(
                    [
                      ["Tomorrow", 1],
                      ["In 3 days", 3],
                      ["Next week", 7],
                    ] as const
                  ).map(([text, n]) => (
                    <button
                      key={text}
                      onClick={() => setNext(inDays(n))}
                      className="rounded-md bg-zinc-100 px-2 py-0.5 text-xs text-zinc-600 hover:bg-zinc-200 dark:bg-zinc-800 dark:text-zinc-300 dark:hover:bg-zinc-700"
                    >
                      {text}
                    </button>
                  ))}
                  {next && (
                    <button onClick={() => setNext("")} className="rounded-md px-2 py-0.5 text-xs text-zinc-400 hover:bg-zinc-100 dark:hover:bg-zinc-800">
                      Clear
                    </button>
                  )}
                </div>
              )}
            </div>
          </div>

          <div>
            <label className={label}>What happened?</label>
            <textarea
              value={note}
              onChange={(e) => setNote(e.target.value)}
              rows={3}
              placeholder="e.g. Called — interested, sending details on WhatsApp"
              className={input}
            />
          </div>

          {error && <ErrorBox message={error} />}

          <div>
            <h3 className="mb-2 flex items-center gap-1.5 text-xs font-medium uppercase tracking-wide text-zinc-400">
              <History size={13} /> History
            </h3>
            {loadingHistory ? (
              <Loader label="Loading history…" />
            ) : !record?.history?.length ? (
              <p className="text-sm text-zinc-400">No follow-ups recorded yet.</p>
            ) : (
              <ol className="space-y-2 border-l-2 border-zinc-100 pl-4 dark:border-zinc-800">
                {record.history.map((h, i) => (
                  <li key={i} className="relative text-sm">
                    <span className="absolute -left-[21px] top-1.5 h-2 w-2 rounded-full bg-brand-400" />
                    <div className="flex flex-wrap items-center gap-2 text-xs text-zinc-400">
                      <span>{formatDateTime(h.at)}</span>
                      {h.by && <span>· {h.by}</span>}
                      {h.stage && <StagePill stage={h.stage} />}
                      {h.assignedTo && <span>→ {h.assignedTo}</span>}
                      {h.nextFollowUpAt && <span>· next {formatDateTime(h.nextFollowUpAt)}</span>}
                    </div>
                    {h.note && <p className="mt-0.5 text-zinc-700 dark:text-zinc-300">{h.note}</p>}
                  </li>
                ))}
              </ol>
            )}
          </div>
        </div>

        <footer className="flex justify-end gap-2 border-t border-zinc-100 px-5 py-3 dark:border-zinc-800">
          <button onClick={onClose} className="rounded-lg px-4 py-2 text-sm text-zinc-600 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-800">
            Cancel
          </button>
          <button
            onClick={save}
            disabled={saving}
            className="flex items-center gap-1.5 rounded-lg bg-brand-600 px-4 py-2 text-sm font-semibold text-white hover:bg-brand-700 disabled:opacity-50"
          >
            <Save size={15} /> {saving ? "Saving…" : "Save follow-up"}
          </button>
        </footer>
      </div>
    </>
  );
}

/** A lead's platform as people say it (ig_messenger = imported from the Business Suite inbox, channel unknown). */
const PLATFORM_LABEL: Record<string, string> = { fb: "Facebook", ig: "Instagram", whatsapp: "WhatsApp", ig_messenger: "Instagram / Messenger" };
const platformLabel = (p: string) => PLATFORM_LABEL[p] || p;

const NO_FILTER = { campaign: "", ad: "", platform: "", exec: "", followUp: "", stage: "", budget: "" };

export default function MetaAdsPage() {
  const perm = usePerm("meta_ads");
  const [range, setRange] = useState<MetaAdsRange>({ preset: "last_30d" });
  const [isCustom, setIsCustom] = useState(false);
  const [custom, setCustom] = useState({ since: "", until: "" });
  const [search, setSearch] = useState("");
  const [leadFilter, setLeadFilter] = useState(NO_FILTER);
  const [editing, setEditing] = useState<MetaAdsLead | null>(null);
  const setLF = (patch: Partial<typeof leadFilter>) => setLeadFilter((f) => ({ ...f, ...patch }));
  const [refreshing, setRefreshing] = useState(false);
  const [notice, setNotice] = useState<{ text: string; tone: "ok" | "bad" } | null>(null);

  const [status, setStatus] = useState<MetaAdsStatus | null>(null);
  const [statusLoading, setStatusLoading] = useState(true);
  const [overview, setOverview] = useState<MetaAdsOverview | null>(null);
  const [overviewError, setOverviewError] = useState<string | null>(null);
  const [leads, setLeads] = useState<MetaAdsLeadsResponse | null>(null);
  const [leadsError, setLeadsError] = useState<string | null>(null);
  const [allCampaigns, setAllCampaigns] = useState<MetaAdsCampaignName[]>([]);

  useEffect(() => {
    metaAds
      .status()
      .then(setStatus)
      .catch((e) => setStatus({ configured: true, ok: false, error: errText(e) }))
      .finally(() => setStatusLoading(false));
  }, []);
  const connected = status?.configured === true && status.ok;

  // Keeps the previous range's numbers on screen while the new range loads.
  const loadLeads = useCallback(
    (r: MetaAdsRange, refresh?: boolean) =>
      metaAds
        .leads(r, refresh)
        .then((d) => {
          setLeads(d);
          setLeadsError(null);
          return d;
        })
        .catch((e) => {
          setLeadsError(errText(e));
          throw e;
        }),
    []
  );
  useEffect(() => {
    if (!connected) return;
    metaAds
      .overview(range)
      .then((d) => {
        setOverview(d);
        setOverviewError(null);
      })
      .catch((e) => setOverviewError(errText(e)));
    loadLeads(range).catch(() => {});
  }, [connected, range, loadLeads]);
  useEffect(() => {
    if (connected) metaAds.campaigns().then(setAllCampaigns).catch(() => {});
  }, [connected]);

  useEffect(() => {
    if (!notice) return;
    const t = setTimeout(() => setNotice(null), 4000);
    return () => clearTimeout(t);
  }, [notice]);

  const refresh = async () => {
    setRefreshing(true);
    try {
      const [o] = await Promise.all([metaAds.overview(range, true), loadLeads(range, true)]);
      setOverview(o);
      setOverviewError(null);
      if (o.stale) setNotice({ text: o.staleReason || "Meta is busy — showing last loaded data", tone: "bad" });
    } catch (err) {
      setNotice({ text: errText(err), tone: "bad" });
    } finally {
      setRefreshing(false);
    }
  };

  if (statusLoading) return <Loader label="Connecting to Meta…" />;
  if (!status?.configured) return <NotConnected missing={status?.configured === false ? status.missing : []} />;
  if (!status.ok) return <NotConnected error={status.error} />;

  const o = overview;
  const cur = o?.account.currency || "INR";
  const t = o?.totals;
  const maxDaily = Math.max(1, ...(o?.daily || []).map((d) => d.leads));
  const q = search.trim().toLowerCase();
  const allLeads = leads?.leads || [];
  // Leads that came from an ad (not plain inbox chats imported from Business Suite).
  const adLeadCount = allLeads.filter((l) => l.campaignName !== "Inbox (no ad)").length;
  const uniq = (xs: string[]) => [...new Set(xs.filter(Boolean))].sort();
  const campaignCounts = allLeads.reduce<Record<string, number>>((m, l) => {
    m[l.campaignName] = (m[l.campaignName] || 0) + 1;
    return m;
  }, {});
  // Every campaign in the account (from Meta), plus any lead campaign not in that list.
  const campaignList = uniq([...allCampaigns.map((c) => c.name), ...Object.keys(campaignCounts)]);
  const statusOf = new Map(allCampaigns.map((c) => [c.name, c.status]));
  const byLeads = (a: string, b: string) => (campaignCounts[b] || 0) - (campaignCounts[a] || 0) || a.localeCompare(b);
  const campaignGroups = [
    { label: "Active", items: campaignList.filter((c) => statusOf.get(c) === "ACTIVE").sort(byLeads) },
    { label: "Paused / other", items: campaignList.filter((c) => statusOf.get(c) !== "ACTIVE").sort(byLeads) },
  ];
  const execCounts = allLeads.reduce<Record<string, number>>((m, l) => {
    const e = ownerOf(l);
    if (e) m[e] = (m[e] || 0) + 1;
    return m;
  }, {});
  const execOptions = Object.keys(execCounts).sort((a, b) => execCounts[b] - execCounts[a]);
  const unassignedCount = allLeads.filter((l) => !ownerOf(l)).length;
  const countWhere = (fn: (l: MetaAdsLead) => boolean) => allLeads.filter(fn).length;
  const budgetCounts = allLeads.reduce<Record<string, number>>((m, l) => {
    const b = budgetOf(l);
    if (b) m[b] = (m[b] || 0) + 1;
    return m;
  }, {});
  const budgetOptions = Object.keys(budgetCounts).sort((a, b) => budgetRank(a) - budgetRank(b));
  const quick = [
    { key: "overdue", label: "Overdue", n: countWhere((l) => followUpState(l) === "overdue"), tone: "text-rose-600", set: { followUp: "overdue" } },
    { key: "today", label: "Due today", n: countWhere((l) => followUpState(l) === "today"), tone: "text-amber-600", set: { followUp: "today" } },
    { key: "new", label: "Not contacted yet", n: countWhere((l) => stageOf(l) === "new"), tone: "text-zinc-700 dark:text-zinc-200", set: { stage: "new" } },
    { key: "unassigned", label: "Not assigned", n: unassignedCount, tone: "text-orange-600", set: { exec: "__none" } },
  ];
  const adOptions = uniq(allLeads.filter((l) => !leadFilter.campaign || l.campaignName === leadFilter.campaign).map((l) => l.adName));
  const platformOptions = uniq(allLeads.map((l) => l.platform));
  const leadRows = allLeads.filter(
    (l) =>
      (!leadFilter.campaign || l.campaignName === leadFilter.campaign) &&
      (!leadFilter.ad || l.adName === leadFilter.ad) &&
      (!leadFilter.platform || l.platform === leadFilter.platform) &&
      (!leadFilter.exec || (leadFilter.exec === "__none" ? !ownerOf(l) : ownerOf(l) === leadFilter.exec)) &&
      (!leadFilter.stage || stageOf(l) === leadFilter.stage) &&
      (!leadFilter.budget || (leadFilter.budget === "__none" ? !budgetOf(l) : budgetOf(l) === leadFilter.budget)) &&
      (!leadFilter.followUp || followUpState(l) === leadFilter.followUp) &&
      (!q || [l.name, l.phone, l.email, l.campaignName, l.adName].some((v) => (v || "").toLowerCase().includes(q)))
  );
  const filtersOn = Object.values(leadFilter).some(Boolean) || !!q;
  const ls = leads?.summary;

  return (
    <div className="space-y-4">
      {notice && (
        <div
          className={`fixed right-4 top-4 z-50 rounded-xl px-4 py-2.5 text-sm font-medium shadow-lg ${
            notice.tone === "ok" ? "bg-emerald-600 text-white" : "bg-rose-600 text-white"
          }`}
        >
          {notice.text}
        </div>
      )}

      {/* account + range bar */}
      <div className="card flex flex-wrap items-center gap-3 p-3">
        <div className="mr-auto text-sm">
          <span className="font-semibold text-zinc-800 dark:text-zinc-100">{status.account.name}</span>
          <span className="ml-2 text-zinc-400">{status.account.id}</span>
          {o && <span className="ml-2 text-xs text-zinc-400">· updated {relativeTime(o.fetchedAt)}</span>}
        </div>
        <select
          value={isCustom ? "custom" : range.preset}
          onChange={(e) => {
            const c = e.target.value === "custom";
            setIsCustom(c);
            if (!c) setRange({ preset: e.target.value });
          }}
          className={selectCls}
        >
          {PRESETS.map((p) => (
            <option key={p.id} value={p.id}>
              {p.label}
            </option>
          ))}
          <option value="custom">Custom…</option>
        </select>
        {isCustom && (
          <div className="flex items-center gap-2">
            <input
              type="date"
              value={custom.since}
              onChange={(e) => setCustom((c) => ({ ...c, since: e.target.value }))}
              className="rounded-lg border border-zinc-200 px-2 py-1.5 text-sm dark:border-zinc-700 dark:bg-zinc-900"
            />
            <span className="text-zinc-400">→</span>
            <input
              type="date"
              value={custom.until}
              onChange={(e) => setCustom((c) => ({ ...c, until: e.target.value }))}
              className="rounded-lg border border-zinc-200 px-2 py-1.5 text-sm dark:border-zinc-700 dark:bg-zinc-900"
            />
            <button
              onClick={() => custom.since && custom.until && setRange({ ...custom })}
              className="rounded-lg bg-zinc-900 px-3 py-1.5 text-sm text-white hover:bg-zinc-700 dark:bg-zinc-100 dark:text-zinc-900"
            >
              Apply
            </button>
          </div>
        )}
        <button
          onClick={refresh}
          disabled={refreshing}
          className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-200 px-3 py-2 text-sm text-zinc-600 hover:bg-zinc-50 disabled:opacity-50 dark:border-zinc-700 dark:text-zinc-300 dark:hover:bg-zinc-800"
        >
          <RefreshCw size={14} className={refreshing ? "animate-spin" : ""} />
          Refresh from Meta
        </button>
      </div>

      {overviewError ? (
        <ErrorBox message={overviewError} />
      ) : !o || !t ? (
        <Loader label="Loading ad performance…" />
      ) : (
        <>
          <div className="grid grid-cols-2 gap-4 md:grid-cols-3 xl:grid-cols-6">
            <Kpi
              icon={<IndianRupee size={16} className="text-emerald-600" />}
              label="Amount Spent"
              value={money(t.spend, cur)}
              sub={`Lifetime ${money(o.account.lifetimeSpent, cur)}`}
              tint="bg-emerald-100 dark:bg-emerald-500/15"
            />
            {/* Same number as the Leads table below (the people we have), with
                Meta's own count of chats its ads started, and how many of those
                we have no contact for yet (chats from before the webhook). */}
            <Kpi icon={<Megaphone size={16} className="text-brand-600" />} label="Leads"
              value={ls ? count(ls.total) : count(t.leads)}
              sub={
                ls
                  ? `Meta: ${count(t.leads)} from ads${t.leads > adLeadCount ? ` · ${count(t.leads - adLeadCount)} not in list yet` : ""}`
                  : "Loading leads…"
              }
              tint="bg-brand-100 dark:bg-brand-500/15"
            />
            <Kpi
              icon={<Target size={16} className="text-sky-600" />}
              label="Cost / Lead"
              value={t.leads ? money(t.costPerLead, cur, 2) : "—"}
              sub={t.leads ? `spend ÷ ${count(t.leads)} chats from ads` : undefined}
              tint="bg-sky-100 dark:bg-sky-500/15"
            />
            <Kpi
              icon={<PlayCircle size={16} className="text-amber-600" />}
              label="Ads Running"
              value={o.ads.active}
              sub={`${o.campaigns.active} active campaign${o.campaigns.active === 1 ? "" : "s"} · ${o.ads.total} ad${o.ads.total === 1 ? "" : "s"} total`}
              tint="bg-amber-100 dark:bg-amber-500/15"
            />
            <Kpi
              icon={<Eye size={16} className="text-zinc-600" />}
              label="Reach"
              value={count(t.reach)}
              sub={`${count(t.impressions)} impressions · CPM ${money(t.cpm, cur)}`}
              tint="bg-zinc-100 dark:bg-zinc-800"
            />
            <Kpi
              icon={<MousePointerClick size={16} className="text-rose-600" />}
              label="Clicks"
              value={count(t.clicks)}
              sub={`CTR ${t.ctr.toFixed(2)}% · CPC ${money(t.cpc, cur, 2)}`}
              tint="bg-rose-100 dark:bg-rose-500/15"
            />
          </div>

          {o.daily.length > 1 && (
            <div className="card p-4">
              <h3 className="mb-3 text-sm font-semibold text-zinc-700 dark:text-zinc-200">Leads per day</h3>
              <div className="flex h-28 items-end gap-[2px]">
                {o.daily.map((d) => (
                  <div
                    key={d.date}
                    title={`${d.date}: ${d.leads} leads${d.chats ? ` (${d.chats} chats)` : ""} · ${money(d.spend, cur)}`}
                    className="flex-1 rounded-t bg-brand-400 hover:bg-brand-600"
                    style={{ height: `${Math.max(2, (d.leads / maxDaily) * 100)}%` }}
                  />
                ))}
              </div>
              <div className="mt-1 flex justify-between text-xs text-zinc-400">
                <span>{o.daily[0].date}</span>
                <span>{o.daily[o.daily.length - 1].date}</span>
              </div>
            </div>
          )}
        </>
      )}

      {/* leads: chats started from ads (and lead forms, if any) */}
      <div className="card overflow-hidden">
        <div className="flex flex-wrap items-center gap-3 border-b border-zinc-100 px-5 py-3 dark:border-zinc-800">
          <h3 className="mr-auto text-sm font-semibold text-zinc-700 dark:text-zinc-200">
            Leads {ls ? (filtersOn ? `(${leadRows.length} of ${ls.total})` : `(${ls.total})`) : ""}
          </h3>
          <select value={leadFilter.campaign} onChange={(e) => setLF({ campaign: e.target.value, ad: "" })} className={`max-w-[240px] ${selectCls}`}>
            <option value="">All campaigns ({campaignList.length})</option>
            {campaignGroups.map((g) =>
              g.items.length ? (
                <optgroup key={g.label} label={`${g.label} (${g.items.length})`}>
                  {g.items.map((c) => (
                    <option key={c} value={c}>
                      {c} — {campaignCounts[c] || 0} leads
                    </option>
                  ))}
                </optgroup>
              ) : null
            )}
          </select>
          <select value={leadFilter.exec} onChange={(e) => setLF({ exec: e.target.value })} className={selectCls}>
            <option value="">All handlers</option>
            <option value="__none">Not assigned ({unassignedCount})</option>
            {execOptions.map((e) => (
              <option key={e} value={e}>
                {e} ({execCounts[e]})
              </option>
            ))}
          </select>
          <select value={leadFilter.followUp} onChange={(e) => setLF({ followUp: e.target.value })} className={selectCls}>
            <option value="">All follow-ups</option>
            <option value="overdue">Overdue</option>
            <option value="today">Due today</option>
            <option value="upcoming">Upcoming</option>
            <option value="none">No follow-up set</option>
          </select>
          <select value={leadFilter.stage} onChange={(e) => setLF({ stage: e.target.value })} className={selectCls}>
            <option value="">All stages</option>
            {META_LEAD_STAGES.map((st) => (
              <option key={st.id} value={st.id}>
                {st.label} ({countWhere((l) => stageOf(l) === st.id)})
              </option>
            ))}
          </select>
          <select value={leadFilter.budget} onChange={(e) => setLF({ budget: e.target.value })} className={selectCls}>
            <option value="">All budgets</option>
            {budgetOptions.map((b) => (
              <option key={b} value={b}>
                {b} ({budgetCounts[b]})
              </option>
            ))}
            <option value="__none">Not asked ({countWhere((l) => !budgetOf(l))})</option>
          </select>
          <select value={leadFilter.ad} onChange={(e) => setLF({ ad: e.target.value })} className={`max-w-[200px] ${selectCls}`}>
            <option value="">All ads</option>
            {adOptions.map((a) => (
              <option key={a} value={a}>
                {a}
              </option>
            ))}
          </select>
          {platformOptions.length > 1 && (
            <select value={leadFilter.platform} onChange={(e) => setLF({ platform: e.target.value })} className={selectCls}>
              <option value="">All platforms</option>
              {platformOptions.map((p) => (
                <option key={p} value={p}>
                  {platformLabel(p)}
                </option>
              ))}
            </select>
          )}
          {filtersOn && (
            <button
              onClick={() => {
                setLeadFilter(NO_FILTER);
                setSearch("");
              }}
              className="rounded px-2 py-1 text-xs font-medium text-brand-700 underline hover:bg-brand-50 dark:text-brand-300 dark:hover:bg-brand-500/10"
            >
              Clear
            </button>
          )}
          <div className="relative min-w-[220px]">
            <Search size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-zinc-400" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search name / phone / campaign…"
              className="w-full rounded-lg border border-zinc-200 bg-white py-2 pl-8 pr-3 text-sm outline-none focus:border-zinc-400 dark:border-zinc-700 dark:bg-zinc-900"
            />
          </div>
        </div>
        {leads && (
          <div className="grid grid-cols-2 gap-px border-b border-zinc-100 bg-zinc-100 sm:grid-cols-4 dark:border-zinc-800 dark:bg-zinc-800">
            {quick.map((c) => (
              <button
                key={c.key}
                onClick={() => setLeadFilter({ ...NO_FILTER, ...c.set })}
                className="bg-white px-5 py-3 text-left hover:bg-brand-50/50 dark:bg-zinc-900 dark:hover:bg-zinc-800"
              >
                <div className={`text-xl font-semibold ${c.tone}`}>{c.n}</div>
                <div className="text-xs text-zinc-500">{c.label}</div>
              </button>
            ))}
          </div>
        )}
        {leads?.warnings?.length ? (
          <div className="border-b border-amber-100 bg-amber-50 px-5 py-2 text-xs text-amber-700 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-300">
            Some leads could not be read: {leads.warnings[0]} — the token needs <b>leads_retrieval</b> and access to the Facebook Page that owns
            the forms.
          </div>
        ) : null}
        {leadsError && !leads ? (
          <div className="p-4">
            <ErrorBox message={leadsError} />
          </div>
        ) : !leads ? (
          <Loader label="Loading leads from Meta…" className="p-6" />
        ) : leadRows.length === 0 ? (
          <div className="p-8 text-center text-sm text-zinc-400">
            {filtersOn
              ? "No leads match these filters."
              : ls?.chats
                ? `No leads in this period yet. Meta counted ${count(ls.chats)} chats started from the ads; chats appear here once they reach our WhatsApp webhook (from when it was connected).`
                : "No leads in this period."}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[1400px] text-sm">
              <thead>
                <tr className="border-b border-zinc-100 text-left text-xs font-medium uppercase tracking-wide text-zinc-400 dark:border-zinc-800">
                  <th className="px-5 py-3">Received</th>
                  <th className="px-5 py-3">Name</th>
                  <th className="px-5 py-3">Phone</th>
                  <th className="px-5 py-3">Email</th>
                  <th className="px-5 py-3">Campaign / Ad</th>
                  <th className="px-5 py-3">Budget</th>
                  <th className="px-5 py-3">Form answers</th>
                  <th className="px-5 py-3">Handled by</th>
                  <th className="px-5 py-3">Follow-up</th>
                </tr>
              </thead>
              <tbody>
                {leadRows.map((l) => {
                  const dialable = l.phone && !isMaskedPhone(l.phone);
                  const wa = l.phone.replace(/\D/g, "");
                  return (
                    <tr
                      key={l.id}
                      className="border-b border-zinc-50 align-top last:border-0 hover:bg-zinc-50/60 dark:border-zinc-800/60 dark:hover:bg-zinc-800/40"
                    >
                      <td className="whitespace-nowrap px-5 py-3 text-zinc-600 dark:text-zinc-300">
                        {formatDateTime(l.createdAt)}
                        {l.platform && <div className="text-xs uppercase text-zinc-400">{platformLabel(l.platform)}</div>}
                      </td>
                      <td className="px-5 py-3 font-medium text-zinc-800 dark:text-zinc-100">{l.name || "—"}</td>
                      <td className="whitespace-nowrap px-5 py-3">
                        <div className="flex items-center gap-1.5">
                          <span className="text-zinc-600 dark:text-zinc-300">{l.phone || "—"}</span>
                          {dialable && (
                            <>
                              <a
                                href={`tel:${l.phone}`}
                                title={`Call ${l.name || l.phone}`}
                                className="rounded-md p-1 text-zinc-500 hover:bg-zinc-100 hover:text-brand-600 dark:hover:bg-zinc-800"
                              >
                                <Phone size={14} />
                              </a>
                              <a
                                href={`https://wa.me/${wa.length === 10 ? `91${wa}` : wa}`}
                                target="_blank"
                                rel="noreferrer"
                                title={`WhatsApp ${l.name || l.phone}`}
                                className="rounded-md p-1 text-emerald-600 hover:bg-emerald-50 dark:hover:bg-emerald-950/40"
                              >
                                <MessageCircle size={14} />
                              </a>
                            </>
                          )}
                        </div>
                      </td>
                      <td className="px-5 py-3 text-zinc-600 dark:text-zinc-300">{l.email || "—"}</td>
                      <td className="px-5 py-3">
                        <div className="text-zinc-700 dark:text-zinc-200">{l.campaignName}</div>
                        <div className="text-xs text-zinc-400">{l.adName}</div>
                      </td>
                      <td className="whitespace-nowrap px-5 py-3">
                        {budgetOf(l) ? (
                          <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-xs font-medium text-emerald-700 ring-1 ring-inset ring-emerald-600/20 dark:bg-emerald-950/50 dark:text-emerald-300">
                            {budgetOf(l)}
                          </span>
                        ) : (
                          <span className="text-xs text-zinc-300">—</span>
                        )}
                      </td>
                      <td className="px-5 py-3 text-xs text-zinc-600 dark:text-zinc-300">
                        {l.answers.length
                          ? l.answers.map((a) => (
                              <div key={a.question}>
                                <span className="capitalize text-zinc-400">{a.question}:</span> {a.answer}
                              </div>
                            ))
                          : "—"}
                      </td>
                      <td className="px-5 py-3">
                        <HandledBy l={l} />
                      </td>
                      <td className="px-5 py-3">
                        <FollowUp l={l} canEdit={perm.edit} onUpdate={() => setEditing(l)} />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
      {editing && (
        <FollowUpModal
          lead={editing}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            setNotice({ text: "Follow-up saved", tone: "ok" });
            loadLeads(range).catch(() => {});
          }}
        />
      )}
    </div>
  );
}
