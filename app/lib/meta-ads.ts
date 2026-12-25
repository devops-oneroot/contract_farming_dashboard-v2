import { API_URL, getToken } from "./api";
import { track } from "./loading";

/** Telecalling > Meta Ads: the backend's /api/meta-ads (live from Meta's Marketing API). */

export type MetaAdsRange = { preset?: string; since?: string; until?: string };

export type MetaAdsInsight = {
  spend: number;
  impressions: number;
  reach: number;
  clicks: number;
  ctr: number;
  cpc: number;
  cpm: number;
  /** Lead-form submissions + chats started from the ads. */
  leads: number;
  /** Lead-form submissions. */
  formLeads: number;
  /** Chats started on WhatsApp / Messenger / Instagram from click-to-message ads. */
  chats: number;
  costPerLead: number;
};

export type MetaAdsCampaign = MetaAdsInsight & {
  id: string;
  name: string;
  objective: string;
  status: string;
  dailyBudget: number | null;
  lifetimeBudget: number | null;
  activeAds: number;
};

export type MetaAdsOverview = {
  account: { id: string; name: string; currency: string; timezone: string; status: number; lifetimeSpent: number };
  totals: MetaAdsInsight;
  ads: { total: number; active: number };
  campaigns: { total: number; active: number; list: MetaAdsCampaign[] };
  daily: { date: string; spend: number; leads: number; chats: number }[];
  fetchedAt: string;
  /** Set when Meta refused and the backend served its last good copy. */
  stale?: boolean;
  staleReason?: string;
};

export const META_LEAD_STAGES = [
  { id: "new", label: "New", tone: "bg-zinc-100 text-zinc-700 ring-zinc-500/20 dark:bg-zinc-800 dark:text-zinc-300" },
  { id: "contacted", label: "Contacted", tone: "bg-sky-50 text-sky-700 ring-sky-600/20 dark:bg-sky-950/50 dark:text-sky-300" },
  { id: "not_reachable", label: "Not reachable", tone: "bg-orange-50 text-orange-700 ring-orange-600/20 dark:bg-orange-950/50 dark:text-orange-300" },
  { id: "interested", label: "Interested", tone: "bg-violet-50 text-violet-700 ring-violet-600/20 dark:bg-violet-950/50 dark:text-violet-300" },
  { id: "quote_sent", label: "Quote sent", tone: "bg-indigo-50 text-indigo-700 ring-indigo-600/20 dark:bg-indigo-950/50 dark:text-indigo-300" },
  { id: "site_visit", label: "Site visit", tone: "bg-cyan-50 text-cyan-700 ring-cyan-600/20 dark:bg-cyan-950/50 dark:text-cyan-300" },
  { id: "negotiation", label: "Negotiation", tone: "bg-amber-50 text-amber-700 ring-amber-600/20 dark:bg-amber-950/50 dark:text-amber-300" },
  { id: "won", label: "Won", tone: "bg-emerald-50 text-emerald-700 ring-emerald-600/20 dark:bg-emerald-950/50 dark:text-emerald-300" },
  { id: "lost", label: "Lost", tone: "bg-rose-50 text-rose-700 ring-rose-600/20 dark:bg-rose-950/50 dark:text-rose-300" },
] as const;
export type MetaLeadStage = (typeof META_LEAD_STAGES)[number]["id"];

export type MetaAdsLead = {
  id: string;
  createdAt: string;
  name: string;
  phone: string;
  email: string;
  answers: { question: string; answer: string }[];
  adName: string;
  campaignName: string;
  platform: string;
  /** Follow-up recorded on this page; null = never updated here. */
  followUp: {
    stage: MetaLeadStage;
    assignedTo: string;
    nextFollowUpAt: string | null;
    lastNote: string;
    updatedBy: string;
    updatedAt: string;
  } | null;
};

export type MetaLeadFollowUpRecord = {
  stage: MetaLeadStage;
  assignedTo: string;
  nextFollowUpAt: string | null;
  lastNote: string;
  history: {
    at: string;
    by: string;
    stage?: MetaLeadStage;
    assignedTo?: string;
    nextFollowUpAt?: string | null;
    note?: string;
  }[];
};

export type MetaLeadFollowUpInput = {
  stage?: MetaLeadStage;
  assignedTo?: string;
  nextFollowUpAt?: string | null;
  note?: string;
  name?: string;
  phone?: string;
  campaignName?: string;
};

export type MetaAdsLeadsResponse = {
  leads: MetaAdsLead[];
  /** chats = chats started from the ads in the range (they are in the WhatsApp / Messenger inbox, not here). */
  summary: { total: number; byCampaign: Record<string, number>; chats: number; whatsapp?: number };
  warnings: string[];
  fetchedAt: string;
};

export type MetaAdsStatus =
  | { configured: false; missing: string[] }
  | { configured: true; ok: true; user: string; account: { id: string; name: string; currency: string } }
  | { configured: true; ok: false; error: string };

export type MetaAdsCampaignName = { id: string; name: string; status: string };

async function request<T>(path: string, options?: RequestInit): Promise<T> {
  const token = getToken();
  const res = await fetch(`${API_URL}/api/meta-ads${path}`, {
    headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    cache: "no-store",
    ...options,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error((data as { message?: string })?.message || `Request failed (${res.status})`);
  return data as T;
}
const call = <T>(path: string, options?: RequestInit) => track(request<T>(path, options));

const qs = (r: MetaAdsRange, refresh?: boolean) => {
  const p = new URLSearchParams(r.since && r.until ? { since: r.since, until: r.until } : { preset: r.preset || "last_30d" });
  if (refresh) p.set("refresh", "1");
  return `?${p}`;
};

export const metaAds = {
  status: () => call<MetaAdsStatus>("/status"),
  overview: (r: MetaAdsRange, refresh?: boolean) => call<MetaAdsOverview>(`/overview${qs(r, refresh)}`),
  leads: (r: MetaAdsRange, refresh?: boolean) => call<MetaAdsLeadsResponse>(`/leads${qs(r, refresh)}`),
  campaigns: () => call<{ campaigns: MetaAdsCampaignName[] }>("/campaigns").then((d) => d.campaigns),
  handlers: () => call<{ handlers: string[] }>("/handlers").then((d) => d.handlers),
  followUp: (id: string) =>
    call<{ followUp: MetaLeadFollowUpRecord | null }>(`/leads/${encodeURIComponent(id)}/follow-up`).then((d) => d.followUp),
  saveFollowUp: (id: string, input: MetaLeadFollowUpInput) =>
    call<{ followUp: MetaLeadFollowUpRecord }>(`/leads/${encodeURIComponent(id)}/follow-up`, {
      method: "PUT",
      body: JSON.stringify(input),
    }).then((d) => d.followUp),
};
