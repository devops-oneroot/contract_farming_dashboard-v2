"use client";

import { useEffect, useMemo, useState } from "react";
import {
  Briefcase,
  Filter,
  Flag,
  MapPin,
  Megaphone,
  Phone,
  Search,
  Store,
  Users,
  type LucideIcon,
} from "lucide-react";

import { api, LEAD_SOURCES, type Lead, type LeadSource, type LeadsPage, type TeleCall } from "../lib/api";
import { useAuth } from "../lib/auth";
import { canSeePhone } from "../lib/phone";
import { canDo } from "../lib/rbac";
import { Select } from "../components/ui";
import { ScreenFilters } from "../components/date-range-filter";
import { Loader, LoadingOverlay } from "../components/loading";
import { Pagination } from "../components/pagination";
import { TeleCallDialog, OutcomePill, LastCalledBy } from "../components/tele-call";

const PAGE_SIZE = 20;
const COLS = 8;

const num = (n: number) => n.toLocaleString("en-IN");

/** Google Maps at the lead's pin. */
const mapUrl = (l: Lead) => `https://www.google.com/maps?q=${l.latitude},${l.longitude}`;

const sourceLabel = (s: LeadSource) => LEAD_SOURCES.find((x) => x.value === s)?.label ?? s;

/**
 * One colour per card: the source pill in the table, the icon badge on the
 * card and the ring when the card's filter is on.
 */
type Tone = "brand" | "zinc" | "sky" | "blue" | "violet" | "emerald" | "amber";
const TONE: Record<Tone, { pill: string; icon: string; ring: string }> = {
  brand: {
    pill: "bg-brand-100 text-brand-800 dark:bg-brand-500/15 dark:text-brand-300",
    icon: "bg-brand-100 text-brand-600 dark:bg-brand-500/15 dark:text-brand-300",
    ring: "ring-brand-400",
  },
  zinc: {
    pill: "bg-zinc-100 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300",
    icon: "bg-zinc-100 text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300",
    ring: "ring-zinc-400",
  },
  sky: {
    pill: "bg-sky-100 text-sky-800 dark:bg-sky-500/15 dark:text-sky-300",
    icon: "bg-sky-100 text-sky-600 dark:bg-sky-500/15 dark:text-sky-300",
    ring: "ring-sky-400",
  },
  blue: {
    pill: "bg-blue-100 text-blue-800 dark:bg-blue-500/15 dark:text-blue-300",
    icon: "bg-blue-100 text-blue-600 dark:bg-blue-500/15 dark:text-blue-300",
    ring: "ring-blue-400",
  },
  violet: {
    pill: "bg-violet-100 text-violet-800 dark:bg-violet-500/15 dark:text-violet-300",
    icon: "bg-violet-100 text-violet-600 dark:bg-violet-500/15 dark:text-violet-300",
    ring: "ring-violet-400",
  },
  emerald: {
    pill: "bg-emerald-100 text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-300",
    icon: "bg-emerald-100 text-emerald-600 dark:bg-emerald-500/15 dark:text-emerald-300",
    ring: "ring-emerald-400",
  },
  amber: {
    pill: "bg-amber-100 text-amber-800 dark:bg-amber-500/15 dark:text-amber-300",
    icon: "bg-amber-100 text-amber-600 dark:bg-amber-500/15 dark:text-amber-300",
    ring: "ring-amber-400",
  },
};

const SOURCE_LOOK: Record<LeadSource, { tone: Tone; icon: LucideIcon }> = {
  digital_marketing: { tone: "blue", icon: Megaphone },
  field_marketing: { tone: "violet", icon: Flag },
  field_sales: { tone: "emerald", icon: Briefcase },
  markhet: { tone: "amber", icon: Store },
};

/** A card that filters the table when clicked, and shows when its filter is on. */
function StatCard({
  label,
  value,
  icon: Icon,
  tone,
  active,
  onClick,
}: {
  label: string;
  value: number;
  icon: LucideIcon;
  tone: Tone;
  active?: boolean;
  onClick?: () => void;
}) {
  const t = TONE[tone];
  const body = (
    <div className="flex items-center gap-3">
      <span className={`grid h-10 w-10 shrink-0 place-items-center rounded-xl ${t.icon}`}>
        <Icon size={18} />
      </span>
      <div className="min-w-0">
        <div className="truncate text-xs font-medium text-zinc-500">{label}</div>
        <div className="text-xl font-semibold leading-tight tabular-nums">{num(value)}</div>
      </div>
    </div>
  );
  const base = "card w-44 shrink-0 grow px-3.5 py-3 text-left";
  if (!onClick) return <div className={base}>{body}</div>;
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={`${base} outline-none transition hover:-translate-y-px hover:shadow-md focus-visible:ring-2 focus-visible:ring-zinc-400 ${active ? `ring-2 ${t.ring}` : ""}`}
    >
      {body}
    </button>
  );
}

/**
 * Leads - the people imported from the Markhet app and the farmers, for the
 * telecallers to call: name, place, where they came from (Source, shown
 * as a chip), and a Call button that rings the
 * telecaller's phone and then the person through Exotel (recorded). The call
 * window opens at once for notes while they talk.
 */
export default function LeadsPage() {
  const [data, setData] = useState<LeadsPage | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [page, setPage] = useState(1);
  const [query, setQuery] = useState("");
  const [type, setType] = useState<"" | "lead" | "farmer" | "meta">("");
  const [source, setSource] = useState<"" | LeadSource>("");
  const [district, setDistrict] = useState("");
  const [taluk, setTaluk] = useState("");
  const [village, setVillage] = useState("");
  // No date filter, like Enquiries: leads are a list to work through, not a
  // day's activity, so the top bar shows no dates on this screen.
  const [reloadKey, setReloadKey] = useState(0);
  const [calling, setCalling] = useState<string | null>(null);
  const [active, setActive] = useState<TeleCall | null>(null);
  const { admin } = useAuth();
  // Roles with Phone numbers access get full numbers; the server masks them for everyone else.
  const fullPhones = canSeePhone(admin);
  // Calling needs the Call button switch on Roles & Access - the server's
  // rule too - so a role without it sees no Call button rather than one that fails.
  const mayCall = canDo(admin, "calling", "view");

  // Debounced: searching happens on the server, so not one request per keystroke.
  useEffect(() => {
    const t = setTimeout(() => {
      setLoading(true);
      api
        .listLeads({
          search: query || undefined,
          type: type || undefined,
          source: source || undefined,
          district: district || undefined,
          taluk: taluk || undefined,
          village: village || undefined,
          page,
          limit: PAGE_SIZE,
        })
        .then((r) => {
          setData(r);
          setError(null);
        })
        .catch((e) => setError(e instanceof Error ? e.message : "Failed to load leads"))
        .finally(() => setLoading(false));
    }, 300);
    return () => clearTimeout(t);
  }, [query, type, source, district, taluk, village, page, reloadKey]);

  /** Every filter change goes back to page one. */
  const applyFilter =
    <T,>(set: (v: T) => void) =>
    (value: T) => {
      set(value);
      setPage(1);
    };

  const call = async (l: Lead) => {
    setCalling(l._id);
    setError(null);
    try {
      const { call: c } =
        l.kind === "farmer"
          ? await api.placeFarmerTeleCall(l._id)
          : l.kind === "meta"
            ? await api.placeMetaLeadTeleCall(l._id)
            : await api.placeTeleCall(l._id);
      setActive(c);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not place the call");
    } finally {
      setCalling(null);
    }
  };

  const places = useMemo(() => data?.places ?? [], [data]);
  const talukOptions = useMemo(
    () => (district ? places.find((p) => p.district === district)?.taluks ?? [] : [...new Set(places.flatMap((p) => p.taluks))].sort()),
    [places, district]
  );

  const total = data?.total ?? 0;
  const pageCount = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const current = Math.min(page, pageCount);
  const rows = data?.items ?? [];
  const villageOptions = data?.villages ?? [];
  const totals = data?.totals;
  const filtersOn = !!(query || type || source || district || taluk || village);

  return (
    <div className="space-y-4">
      {/* Search and filters: on the second line of the bar under the top bar. */}
      <ScreenFilters
        onClear={
          filtersOn
            ? () => {
                setQuery("");
                setType("");
                setSource("");
                setDistrict("");
                setTaluk("");
                setVillage("");
                setPage(1);
              }
            : undefined
        }
      >
        <div className="filter-field wide">
          <span className="filter-label">Search</span>
          <div className="relative">
            <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-zinc-400" />
            <input
              value={query}
              onChange={(e) => applyFilter(setQuery)(e.target.value)}
              maxLength={100}
              placeholder={fullPhones ? "Search by name, phone or place…" : "Search by name or place…"}
              className="h-9 w-full rounded-lg border border-zinc-300 bg-transparent pl-9 pr-3 text-sm dark:border-zinc-700"
            />
          </div>
        </div>
        <div className="filter-field">
          <span className="filter-label">Type</span>
          <Select
            aria-label="Type"
            value={type}
            onChange={(e) => applyFilter(setType)(e.target.value as "" | "lead" | "farmer" | "meta")}
            className="w-full"
          >
            <option value="">All (leads, farmers, Meta Ads)</option>
            <option value="lead">Leads ({num(totals?.leads ?? 0)})</option>
            <option value="farmer">Farmers ({num(totals?.farmers ?? 0)})</option>
            {totals?.meta ? <option value="meta">Meta Ads ({num(totals.meta)})</option> : null}
          </Select>
        </div>
        <div className="filter-field">
          <span className="filter-label">Source</span>
          <Select
            aria-label="Source"
            value={source}
            onChange={(e) => applyFilter(setSource)(e.target.value as "" | LeadSource)}
            className="w-full"
          >
            <option value="">All sources</option>
            {LEAD_SOURCES.map((s) => (
              <option key={s.value} value={s.value}>
                {s.label} ({num(totals?.bySource?.[s.value] ?? 0)})
              </option>
            ))}
          </Select>
        </div>
        <div className="filter-field">
          <span className="filter-label">District</span>
          <Select
            aria-label="District"
            value={district}
            onChange={(e) => {
              setDistrict(e.target.value);
              setTaluk("");
              setVillage("");
              setPage(1);
            }}
            className="w-full"
          >
            <option value="">All districts</option>
            {places.map((p) => (
              <option key={p.district} value={p.district}>
                {p.district} ({num(p.n)})
              </option>
            ))}
          </Select>
        </div>
        <div className="filter-field">
          <span className="filter-label">Taluk</span>
          <Select
            aria-label="Taluk"
            value={taluk}
            onChange={(e) => {
              setTaluk(e.target.value);
              setVillage("");
              setPage(1);
            }}
            className="w-full"
          >
            <option value="">{district ? `All of ${district}` : "All taluks"}</option>
            {talukOptions.map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </Select>
        </div>
        <div className="filter-field">
          <span className="filter-label">Village</span>
          <Select aria-label="Village" value={village} onChange={(e) => applyFilter(setVillage)(e.target.value)} className="w-full">
            <option value="">{taluk ? `All of ${taluk}` : district ? `All of ${district}` : "All villages"}</option>
            {/* Keep the picked village listed even before the reload returns. */}
            {village && !villageOptions.some((v) => v.village === village) && <option value={village}>{village}</option>}
            {villageOptions.map((v) => (
              <option key={v.village} value={v.village}>
                {v.village} ({num(v.n)})
              </option>
            ))}
          </Select>
        </div>
      </ScreenFilters>

      {/* Cards: every lead and farmer, whatever the filters. Click one to filter the table by it. */}
      {/* shrink-0: the table below takes the rest of the screen and must not squash this row. */}
      <div className="scroll-thin flex shrink-0 gap-3 overflow-x-auto px-0.5 pb-2 pt-0.5">
        <StatCard
          label="All"
          value={totals?.all ?? 0}
          icon={Users}
          tone="brand"
          active={!type && !source}
          onClick={() => {
            setType("");
            setSource("");
            setPage(1);
          }}
        />
        <StatCard label="Matching filters" value={total} icon={Filter} tone="zinc" />
        {LEAD_SOURCES.map((s) => (
          <StatCard
            key={s.value}
            label={s.label}
            value={totals?.bySource?.[s.value] ?? 0}
            icon={SOURCE_LOOK[s.value].icon}
            tone={SOURCE_LOOK[s.value].tone}
            active={source === s.value}
            onClick={() => applyFilter(setSource)(source === s.value ? "" : s.value)}
          />
        ))}
      </div>

      <div className="card overflow-hidden">
        {error && <p className="m-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-600 dark:bg-red-950/40">{error}</p>}
        {data && !data.available && (
          <p className="m-3 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-700 dark:bg-amber-950/40 dark:text-amber-300">
            Markhet leads are not on this database (markhet_leads is only on the live database), so only farmers are listed.
          </p>
        )}

        {/* Table */}
        <div className="fill-scroll scroll-thin relative overflow-auto">
          {/* Loading: a spinner centred over the table, not in the filters. */}
          <LoadingOverlay show={loading} />
          <table className="data-table">
            <thead className="sticky top-0 z-10 [&>tr>th]:bg-zinc-50 dark:[&>tr>th]:bg-zinc-900">
              <tr>
                <th>#</th>
                <th>Name</th>
                <th>Source</th>
                <th>District</th>
                <th>Taluk</th>
                <th>Village</th>
                <th>Map</th>
                <th className="text-right">Call</th>
              </tr>
            </thead>
            <tbody>
              {!loading && rows.length === 0 && (
                <tr>
                  <td colSpan={COLS} className="py-10 text-center text-zinc-500">
                    {filtersOn ? "Nothing matches these filters." : "No leads or farmers yet."}
                  </td>
                </tr>
              )}
              {rows.map((l, i) => (
                <tr key={`${l.kind}:${l._id}`}>
                  <td className="tabular-nums text-zinc-400">{(current - 1) * PAGE_SIZE + i + 1}</td>
                  <td>
                    <div className="font-medium">{l.name || <span className="text-zinc-400">No name yet</span>}</div>
                    <div className="flex items-center gap-1 text-xs text-zinc-500">
                      {!l.phone ? "No phone" : <span className="tabular-nums">{l.phone}</span>}
                    </div>
                    {l.lastCall && (
                      <LastCalledBy call={l.lastCall}>
                        <OutcomePill outcome={l.lastCall.outcome ?? null} />
                      </LastCalledBy>
                    )}
                  </td>
                  <td>
                    <span
                      className={`inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium ${
                        SOURCE_LOOK[l.source] ? TONE[SOURCE_LOOK[l.source].tone].pill : TONE.zinc.pill
                      }`}
                    >
                      {(() => {
                        const Icon = SOURCE_LOOK[l.source]?.icon;
                        return Icon ? <Icon size={12} /> : null;
                      })()}
                      {sourceLabel(l.source)}
                    </span>
                  </td>
                  <td>{l.district || "-"}</td>
                  <td>{l.taluk || "-"}</td>
                  <td>{l.village || "-"}</td>
                  <td>
                    {l.latitude != null && l.longitude != null ? (
                      <a href={mapUrl(l)} target="_blank" rel="noreferrer" className="inline-flex items-center gap-0.5 text-xs text-brand-600 hover:underline">
                        <MapPin size={12} /> Map
                      </a>
                    ) : (
                      <span className="text-xs text-zinc-400">-</span>
                    )}
                  </td>
                  <td className="text-right">
                    {mayCall ? (
                    <button
                      onClick={() => call(l)}
                      disabled={!l.callable || calling === l._id}
                      title={l.callable ? `Call ${l.name || "this lead"}` : l.phone ? "Test data - cannot be called" : "No phone number yet"}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500 px-3 py-1.5 text-sm font-medium text-white hover:bg-emerald-600 disabled:cursor-not-allowed disabled:opacity-40"
                    >
                      {calling === l._id ? <Loader label="" size={14} /> : <Phone size={14} />} Call
                    </button>
                    ) : (
                      <span className="text-xs text-zinc-400" title="Needs Call button on Roles & Access">
                        No call access
                      </span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <Pagination
          page={current}
          total={total}
          pageSize={PAGE_SIZE}
          onPage={setPage}
          noun="rows"
          alwaysShow
          className="border-t border-zinc-100 p-3 dark:border-zinc-800"
        />
      </div>

      {active && (
        <TeleCallDialog
          call={active}
          onClose={() => {
            setActive(null);
            setReloadKey((k) => k + 1);
          }}
        />
      )}
    </div>
  );
}
