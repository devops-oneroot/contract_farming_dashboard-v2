"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { useRowLink } from "./row-link";
import { rememberListUrl } from "../lib/list-memory";
import { telHref } from "../lib/phone";
import { FollowUpDialog } from "./follow-up-dialog";
import { PhotoLightbox } from "./photo-lightbox";
import { Search, ArrowRight, Plus, X, CalendarClock, MapPin } from "lucide-react";
import { api, CatalogCrop, missingDetails, Person, Region } from "../lib/api";
import { AcresCovered } from "./acres-covered";
import { RegionsDialog } from "./regions-dialog";
import { AudioPlayer } from "./audio-player";
import { EMPTY_LOCATION, FarmLocation, FarmLocationPicker } from "./farm-location-picker";
import { AgronomistMultiSelect } from "./agronomist-multi-select";
import { ExcelExport, type ExportColumn } from "./excel-export";
import { Select } from "./ui";
import { ScreenFilters } from "./date-range-filter";
import { LoadingOverlay } from "./loading";
import { Pagination } from "./pagination";
import { usePerm } from "../lib/use-perm";
import { useDateRange } from "../lib/date-range";
import { DopList, dopText } from "./dop-list";
import { FieldError } from "./field-error";
import { useFieldErrors } from "../lib/use-field-errors";

/** Red border on a field that has an error message under it. */
const red = (on: unknown) => (on ? " border-red-500!" : "");
import { asMobile, asName, asShortText, LIMITS, MOBILE_DIGITS, mobileError, mobileHint, nameError } from "../lib/validation";

const when = (s?: string | null) => (s ? new Date(s) : null);

/** Every column a farmers download can carry; the office ticks which. */
const FARMER_COLUMNS: ExportColumn<Person>[] = [
  { key: "name", label: "Name", value: (p) => p.name },
  { key: "mobile", label: "Mobile", value: (p) => p.mobile },
  { key: "createdAt", label: "Registered at", value: (p) => when(p.createdAt) },
  { key: "state", label: "State", value: (p) => p.farmAddress?.state, checked: false },
  { key: "district", label: "District", value: (p) => p.farmAddress?.district },
  { key: "taluk", label: "Taluk", value: (p) => p.farmAddress?.taluk },
  { key: "village", label: "Village", value: (p) => p.farmAddress?.village },
  { key: "acres", label: "Acres", value: (p) => p.acres ?? 0 },
  { key: "crops", label: "Crops", value: (p) => p.cropCount ?? 0, checked: false },
  { key: "dop", label: "D.O.P (date of planting)", value: (p) => dopText(p.plantings) },
  { key: "boundary", label: "Farm boundary drawn", value: (p) => ((p.geofenceCount ?? 0) >= 3 ? "Yes" : "No"), checked: false },
  { key: "onboardedBy", label: "Onboarded by", value: (p) => p.onboardedBy?.name ?? "Added from dashboard" },
  { key: "onboardedByMobile", label: "Onboarded by mobile", value: (p) => p.onboardedBy?.mobile, checked: false },
  { key: "agronomist", label: "Assigned agronomist", value: (p) => p.agronomist?.name, checked: false },
  { key: "fpo", label: "FPO", value: (p) => p.fpo?.name, checked: false },
  { key: "lastVisitedAt", label: "Last visited", value: (p) => when(p.lastVisitedAt), checked: false },
  { key: "nextFollowUpAt", label: "Next follow-up", value: (p) => when(p.nextFollowUpAt), checked: false },
  { key: "followUpNote", label: "Follow-up note", value: (p) => p.followUpNote, checked: false },
  { key: "latitude", label: "Latitude", value: (p) => p.location?.latitude, checked: false },
  { key: "longitude", label: "Longitude", value: (p) => p.location?.longitude, checked: false },
  { key: "photo", label: "Photo link", value: (p) => p.photoUrl, checked: false },
];

const PAGE_SIZE = 20;

// District/Taluk/Village come from the farm boundary, so they're blank until the farmer draws
// one. The tooltip says so — otherwise an empty cell reads like a bug.
function NoFarm() {
  return (
    <span className="text-zinc-400" title="No farm boundary drawn yet, or the location could not be named">
      —
    </span>
  );
}

/**
 * The agronomist list holds both plain and senior agronomists, and a senior
 * answers the disease reports the others send in — so which one someone is
 * decides who to route a question to. Seniors get the stronger colour because
 * they are the few in a list of many.
 */
function RoleBadge({ role }: { role?: string }) {
  if (!role) return <span className="text-zinc-400">—</span>;
  const senior = role === "senior_agronomist";
  const label = senior
    ? "Senior agronomist"
    : role === "agronomist"
      ? "Agronomist"
      : // Anything the enum grows later still reads sensibly.
        role.replace(/_/g, " ");
  return (
    <span
      className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-1 text-xs font-medium capitalize ${
        senior
          ? "bg-violet-100 text-violet-800 dark:bg-violet-950/50 dark:text-violet-300"
          : "bg-zinc-100 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300"
      }`}
    >
      <span className={`h-1.5 w-1.5 rounded-full ${senior ? "bg-violet-600" : "bg-zinc-400"}`} />
      {label}
    </span>
  );
}

function fmtDate(s: string) {
  return new Date(s).toLocaleDateString(undefined, {
    day: "2-digit",
    month: "short",
    year: "numeric",
  });
}

/** Every control in the Add-farmer dialog, so none can drift from the others. */
const FIELD =
  "w-full rounded-lg border border-zinc-300 bg-transparent px-3 py-2 text-sm dark:border-zinc-700";

/** A labelled cell of the form grid, with an optional note under the control. */
function Field({
  label,
  required,
  hint,
  children,
}: {
  label: string;
  required?: boolean;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <div>
      <label className="mb-1 block text-sm text-zinc-500">
        {label} {required ? <span className="text-red-600">*</span> : null}
      </label>
      {children}
      {hint ? <p className="mt-1 text-xs text-zinc-500">{hint}</p> : null}
    </div>
  );
}

export function PeopleTable({ role }: { role: "farmer" | "agronomist" }) {
  const label = role === "farmer" ? "farmers" : "agronomists";
  const farmerPerm = usePerm("farmers");
  const agronomistPerm = usePerm("agronomists");
  const showDetail = role === "farmer"; // only farmers have a detail page + agronomist
  const rowLink = useRowLink();
  // Agronomists get Onboarded / Assigned counts instead of the farmer-only columns.
  const showCounts = role === "agronomist";
  // Grows with the Photo column, or the loading and empty rows stop short of
  // the table's width.
  // The agronomist table gained a Region column.
  const colCount = showDetail ? 17 : 8;

  // Filters. On farmers these narrow the rows; on agronomists they narrow the
  // onboarded/assigned counts. The registered-on dates come from the shared
  // filter bar under the top bar.
  const { from, to } = useDateRange();
  // Farmers: the filters live in the address too, so a farmer's page can send
  // "Back to farmers" to this exact list - same filters, same page.
  const urlParams = useSearchParams();
  const fromUrl = (k: string) => (role === "farmer" ? urlParams.get(k) ?? "" : "");
  /**
   * Which agronomist registered the farmer in the field. "none" is the farmers
   * nobody registered — the ones added from this dashboard.
   *
   * Replaced the filter on `agronomist` (who looks after them now). The two
   * differ for any farmer who was reassigned, and this is the one that answers
   * "who brought this farmer in".
   */
  const [onboardedByFilter, setOnboardedByFilter] = useState(() => fromUrl("by"));
  /**
   * Arrived from the home page's "without an agronomist" notice
   * (/farmers?unassigned=1&highlight=<id,…>): show only unassigned farmers
   * and mark the ones that were clicked.
   */
  const params = useSearchParams();
  const [unassignedOnly, setUnassignedOnly] = useState(
    () => role === "farmer" && params.get("unassigned") === "1"
  );
  const [highlight, setHighlight] = useState<Set<string>>(
    () => new Set((params.get("highlight") || "").split(",").filter(Boolean))
  );
  /** "" = every farmer, else only those with a crop of that kind. */
  const [farmingType, setFarmingType] = useState(() => fromUrl("farming"));
  /**
   * Where the farm is. Exact values chosen from the dropdowns, which are built
   * from the addresses that actually exist rather than a fixed list of places.
   */
  const [district, setDistrict] = useState(() => fromUrl("district"));
  const [taluk, setTaluk] = useState(() => fromUrl("taluk"));
  const [village, setVillage] = useState(() => fromUrl("village"));
  /** Which farmer's photo is open, if any. Null closes the lightbox. */
  const [photo, setPhoto] = useState<{ url: string; name: string } | null>(null);
  /** Whose follow-up is being set. Null closes that dialog. */
  const [followUpFor, setFollowUpFor] = useState<Person | null>(null);
  const [places, setPlaces] = useState<{ districts: string[]; taluks: string[]; villages: string[] }>({
    districts: [],
    taluks: [],
    villages: [],
  });
  const [people, setPeople] = useState<Person[]>([]);
  const [loading, setLoading] = useState(true);
  /** The taluks bills are numbered by. Agronomist table only. */
  const [regions, setRegions] = useState<Region[]>([]);
  const [showRegions, setShowRegions] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState(() => fromUrl("q"));
  /** How many rows the current filters match in total, not just on this page. */
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(() => Math.max(1, Number(fromUrl("page")) || 1));

  // The dates are picked in the bar above the screen, so no handler here sends
  // the table back to page one - this does, whenever the range changes. During
  // render rather than in an effect, so the load below goes out once, for page
  // one, instead of once for the old page and again.
  const rangeKey = `${from}|${to}`;
  const [seenRange, setSeenRange] = useState(rangeKey);
  if (seenRange !== rangeKey) {
    setSeenRange(rangeKey);
    setPage(1);
  }

  // "Add farmer" form (farmers only).
  const [adding, setAdding] = useState(false);
  const [agronomists, setAgronomists] = useState<Person[]>([]);
  const [catalog, setCatalog] = useState<CatalogCrop[]>([]);
  const [mobileBlurred, setMobileBlurred] = useState(false);
  const [form, setForm] = useState({
    name: "",
    mobile: "",
    agronomistId: "",
    // The day we want the assigned agronomist to visit — yyyy-mm-dd, straight
    // from <input type="date">. Not the same as `dop`, which is the crop's
    // planting date.
    visitDate: "",
    crop: "",
    variety: "",
    /** Matches the crop schema's default, which treats anything else as contract. */
    farmingType: "contract",
    dop: "",
  });
  /** Where the farm is - State > District > Taluk > Village, picked not typed. */
  const [location, setLocation] = useState<FarmLocation>(EMPTY_LOCATION);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const { errors, check, clear, set, setErrors } = useFieldErrors<"name" | "mobile" | "dop">();

  /**
   * One page from the server, filters and search included.
   *
   * Both moved server-side together: filtering a page of twenty in the browser
   * would silently drop every match sitting on the other pages.
   */
  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      const res =
        role === "farmer"
          ? await api.listFarmersPage({
              agronomist: unassignedOnly ? "none" : undefined,
              onboardedBy: onboardedByFilter,
              search: query,
              farmingType,
              district,
              taluk,
              village,
              from,
              to,
              page,
              limit: PAGE_SIZE,
            })
          : await api.listAgronomistsPage({ search: query, from, to, page, limit: PAGE_SIZE });
      setPeople(res.items);
      setTotal(res.total);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load");
    } finally {
      setLoading(false);
    }
  };

  /**
   * Every filter goes through here, so none can change without returning to
   * page one. Staying on page 4 of a result set that now has two shows an
   * empty table, which reads as "nothing matches" rather than "past the end".
   */
  const applyFilter = (set: (v: string) => void) => (value: string) => {
    set(value);
    setPage(1);
  };

  /**
   * Picking a district drops the taluk and village under it; picking a taluk
   * drops the village. Left in place they would contradict the new choice and
   * the table would come back empty for no visible reason.
   */
  const pickDistrict = (v: string) => {
    setDistrict(v);
    setTaluk("");
    setVillage("");
    setPage(1);
  };
  const pickTaluk = (v: string) => {
    setTaluk(v);
    setVillage("");
    setPage(1);
  };

  // Farmers: keep the address in step with the filters (replacing, so no new
  // history entry per keystroke), and remember it for the farmer page's Back.
  useEffect(() => {
    if (role !== "farmer") return;
    const q = new URLSearchParams();
    if (unassignedOnly) q.set("unassigned", "1");
    if (highlight.size) q.set("highlight", [...highlight].join(","));
    if (query.trim()) q.set("q", query.trim());
    if (onboardedByFilter) q.set("by", onboardedByFilter);
    if (farmingType) q.set("farming", farmingType);
    if (district) q.set("district", district);
    if (taluk) q.set("taluk", taluk);
    if (village) q.set("village", village);
    if (page > 1) q.set("page", String(page));
    const qs = q.toString();
    const url = `${window.location.pathname}${qs ? `?${qs}` : ""}`;
    if (url !== `${window.location.pathname}${window.location.search}`) window.history.replaceState(null, "", url);
    rememberListUrl("farmers", url);
  }, [role, unassignedOnly, highlight, query, onboardedByFilter, farmingType, district, taluk, village, page]);

  // Typing is debounced; page moves are not, so the request fires at once.
  useEffect(() => {
    const t = setTimeout(load, query ? 300 : 0);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [role, from, to, onboardedByFilter, farmingType, district, taluk, village, query, page, unassignedOnly]);

  // Bring the first highlighted farmer into view once their row is on screen.
  useEffect(() => {
    if (loading || highlight.size === 0) return;
    const first = people.find((p) => highlight.has(p._id));
    if (!first) return;
    document.getElementById(`person-${first._id}`)?.scrollIntoView({ block: "center", behavior: "smooth" });
  }, [loading, people, highlight]);

  /** Back to every farmer: drop the unassigned filter and the highlight. */
  const clearUnassigned = () => {
    setUnassignedOnly(false);
    setHighlight(new Set());
    setPage(1);
    window.history.replaceState(null, "", window.location.pathname);
  };

  /**
   * Reload the dropdowns whenever the level above changes, so the taluk list
   * only holds that district's taluks and the village list only that taluk's
   * villages. Without it the lower dropdowns would offer every place in the
   * country and most choices would return nothing.
   */
  // The taluks that number the bills, for the agronomist table's Region column.
  useEffect(() => {
    if (role !== "agronomist") return;
    api.listRegions().then(setRegions).catch(() => setRegions([]));
  }, [role, showRegions]);

  useEffect(() => {
    if (role !== "farmer") return;
    api
      .farmerPlaces({ district, taluk })
      .then(setPlaces)
      .catch(() => setPlaces({ districts: [], taluks: [], villages: [] }));
  }, [role, district, taluk]);

  // Another role starts from clean filters. During render, like the range
  // check above, so the old role's filters never reach a request. Not the
  // dates: they are shared by every screen, and clearing them here would throw
  // away the range picked in the bar.
  const [seenRole, setSeenRole] = useState(role);
  if (seenRole !== role) {
    setSeenRole(role);
    setPage(1);
    setQuery("");
    setOnboardedByFilter("");
    setFarmingType("");
    setDistrict("");
    setTaluk("");
    setVillage("");
  }

  useEffect(() => {
    // The agronomist list feeds both the filter and the Add-farmer dropdown.
    api.listAgronomists().then(setAgronomists).catch(() => {});
    if (role === "farmer") api.listCropCatalog().then(setCatalog).catch(() => {});
  }, [role]);

  const openAdd = () => {
    setForm({
      name: "",
      mobile: "",
      agronomistId: "",
      visitDate: "",
      crop: "",
      variety: "",
      farmingType: "contract",
      dop: "",
    });
    setLocation(EMPTY_LOCATION);
    setFormError(null);
    setErrors({});
    setMobileBlurred(false);
    setAdding(true);
  };

  // Varieties offered depend on which catalog crop is picked.
  const varieties = catalog.find((c) => c.name === form.crop)?.varieties ?? [];

  const submitAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    const ok = check({
      name: nameError(form.name, { label: "farmer's name" }),
      mobile: mobileError(form.mobile),
      // A crop needs its planting date - the server refuses one without.
      dop: form.crop && !form.dop && `Please enter the date of planting (D.O.P) for ${form.crop}.`,
    });
    if (!ok) return;
    setSaving(true);
    setFormError(null);
    try {
      await api.createFarmer({
        name: form.name.trim(),
        mobile: form.mobile,
        agronomistId: form.agronomistId || null,
        // Meaningless without someone to do the visiting, so it only goes up
        // when an agronomist was actually picked.
        visitDate: (form.agronomistId && form.visitDate) || null,
        crop: form.crop || undefined,
        variety: form.variety || undefined,
        farmingType: form.farmingType,
        dop: form.dop || null,
        // Only once something below state is chosen: a state on its own - and
        // it is filled in for you when there is only one - says nothing about
        // where the farm is.
        farmAddress:
          location.district || location.taluk || location.village ? location : undefined,
      });
      setAdding(false);
      await load();
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Could not add farmer";
      // A reply about the number (already registered…) goes under the number.
      if (/mobile|number|registered/i.test(msg)) set("mobile", msg);
      else setFormError(msg);
    } finally {
      setSaving(false);
    }
  };


  // The server decides what a page holds; these only place it in the whole.
  const pageCount = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const current = Math.min(page, pageCount);
  const rows = people;

  return (
    <div className="card min-w-0 overflow-hidden">
      {unassignedOnly && (
        <div className="flex flex-wrap items-center gap-2 border-b border-blue-200 bg-blue-50 px-3 py-2 text-sm text-blue-800 dark:border-blue-900/50 dark:bg-blue-950/30 dark:text-blue-300">
          <span className="font-medium">Showing farmers without an agronomist</span>
          {highlight.size > 0 && (
            <span className="text-xs text-blue-700/80 dark:text-blue-400/80">
              · {highlight.size} highlighted from the home page — open one to assign an agronomist
            </span>
          )}
          <button
            onClick={clearUnassigned}
            className="ml-auto inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-medium hover:bg-blue-100 dark:hover:bg-blue-900/40"
          >
            <X size={13} /> Show all farmers
          </button>
        </div>
      )}

      {/* Search and filters: on the second line of the bar under the top bar. On
          farmers they pick the rows; on agronomists the search does, and the
          dates narrow the onboarded/assigned counts. */}
      <ScreenFilters
        onClear={
          query || onboardedByFilter || farmingType || district || taluk || village || unassignedOnly
            ? () => {
                setQuery("");
                setOnboardedByFilter("");
                setFarmingType("");
                setDistrict("");
                setTaluk("");
                setVillage("");
                setPage(1);
                if (unassignedOnly) clearUnassigned();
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
              maxLength={LIMITS.shortText}
              placeholder="Search by name, number or place…"
              className="h-9 w-20 rounded-lg border border-zinc-300 bg-transparent pl-9 pr-3 text-sm dark:border-zinc-700"
            />
          </div>
        </div>
        {showDetail && (
          <div className="filter-field wide">
            <span className="filter-label">Onboarded by</span>
            {/* Several can be picked; sent comma-separated, which the server
                reads as "any of these". */}
            <AgronomistMultiSelect
              agronomists={agronomists}
              value={onboardedByFilter ? onboardedByFilter.split(",") : []}
              onChange={(ids) => applyFilter(setOnboardedByFilter)(ids.join(","))}
              allLabel="All"
              noneLabel="Added from dashboard"
            />
          </div>
        )}
        {showDetail && (
          <>
            <div className="filter-field">
              <span className="filter-label">Farming</span>
              <Select
                aria-label="Farming"
                value={farmingType}
                onChange={(e) => applyFilter(setFarmingType)(e.target.value)}
                className="w-full"
              >
                <option value="">All</option>
                <option value="contract">Contract farming</option>
                <option value="regular">Regular farming</option>
              </Select>
            </div>

            {/* Where the farm is. Three dropdowns rather than a typed box: the
                addresses are reverse-geocoded, so the spellings are the
                geocoder's and nobody would guess them reliably. */}
            <div className="filter-field">
              <span className="filter-label">District</span>
              <Select aria-label="District" value={district} onChange={(e) => pickDistrict(e.target.value)} className="w-full">
                <option value="">All districts</option>
                {places.districts.map((d) => (
                  <option key={d} value={d}>
                    {d}
                  </option>
                ))}
              </Select>
            </div>
            <div className="filter-field">
              <span className="filter-label">Taluk</span>
              <Select aria-label="Taluk" value={taluk} onChange={(e) => pickTaluk(e.target.value)} className="w-full">
                <option value="">All taluks</option>
                {places.taluks.map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </Select>
            </div>
            <div className="filter-field">
              <span className="filter-label">Village</span>
              <Select
                aria-label="Village"
                value={village}
                onChange={(e) => applyFilter(setVillage)(e.target.value)}
                className="w-full"
              >
                <option value="">All villages</option>
                {places.villages.map((v) => (
                  <option key={v} value={v}>
                    {v}
                  </option>
                ))}
              </Select>
            </div>
          </>
        )}
        {showDetail && (
          // Every farmer the filters match, not just this page of twenty.
          <div className="filter-field w-fit">
            <span className="filter-label invisible" aria-hidden>
              Export
            </span>
            <ExcelExport
              id="farmers"
              fileName="farmers"
              columns={FARMER_COLUMNS}
              compact
              rows={() =>
                api.listFarmersAll({
                  onboardedBy: onboardedByFilter,
                  search: query,
                  farmingType,
                  district,
                  taluk,
                  village,
                  from,
                  to,
                })
              }
            />
          </div>
        )}
        {showDetail && (
        <div className="border-b border-zinc-100  dark:border-zinc-800">
          <AcresCovered agronomists={agronomists} />
        </div>
      )}
      </ScreenFilters>

      {/* Actions stay with the table they act on: Regions on agronomists,
          Add farmer on farmers (the download is in the filter bar). */}
      {(showCounts || (showDetail && farmerPerm.add)) && (
      <div className="flex flex-wrap items-center justify-end gap-2 border-b border-zinc-100 p-3 dark:border-zinc-800">
        {showCounts && (
          <button
            onClick={() => setShowRegions(true)}
            className="flex items-center gap-2 rounded-lg border border-zinc-300 px-3 py-2 text-sm hover:bg-zinc-100 dark:border-zinc-700 dark:hover:bg-zinc-900"
          >
            <MapPin size={15} /> Regions
          </button>
        )}
        {showDetail && farmerPerm.add && (
          <button
            onClick={openAdd}
            className="flex items-center gap-2 rounded-lg bg-brand-500 px-3 py-2 text-sm font-medium text-white hover:bg-brand-600"
          >
            <Plus size={15} /> Add farmer
          </button>
        )}
      </div>
      )}

      {/* How much land one agronomist covers. Shared with Sales Analysis, so
          the two screens can never answer it differently. */}
      

      {/* Table */}
      {/* Fixed height with the header pinned: twenty rows plus the actions and a
          footer otherwise push the pager off the bottom of the screen, and
          scrolling the page to reach it loses the column names on the way.
          Capped against the viewport rather than a pixel count, so a laptop
          and a large monitor both fill what they have. The 19rem reserved is
          the chrome above and below — header, actions and pager — and
          little enough beyond that to keep the pager on screen. */}
      <div className="relative fill-scroll scroll-thin min-h-[24rem] overflow-auto">
        {/* Loading: a spinner centred over the table. */}
        <LoadingOverlay show={loading} />
        {/* Columns size to their content; when they add up to more than the
            screen, this wrapper scrolls sideways instead. The header cells get
            an opaque background so rows don't show through while it's pinned. */}
        <table className="data-table">
          <thead className="sticky top-0 z-10 [&>tr>th]:bg-zinc-50 dark:[&>tr>th]:bg-zinc-900">
            <tr>
              {showDetail && <th>Photo</th>}
              <th>Name</th>
              {showCounts && <th>Role</th>}
              <th>Registered at</th>
              <th>Mobile Number</th>
              <th>Location</th>
              {showDetail && <th>District</th>}
              {showDetail && <th>Taluk</th>}
              {showDetail && <th>Village</th>}
              {showDetail && <th className="text-right">Acres</th>}
              {showDetail && <th>D.O.P</th>}
              {showDetail && <th>FPO</th>}
              {showDetail && <th>Agronomist</th>}
              {showDetail && <th>Onboarded by</th>}
              {showDetail && (
                <th>Recording</th>
              )}
              {showDetail && <th>Follow up</th>}
              {showDetail && <th>Status</th>}
              {showDetail && <th className="text-right">Details</th>}
              {showCounts && <th>Onboarded</th>}
              {showCounts && <th>Assigned</th>}
              {showCounts && <th>Region</th>}
            </tr>
          </thead>
          <tbody>
            {loading ? null : error ? (
              <tr>
                <td colSpan={colCount} className="py-10 text-center text-red-600">
                  {error}
                </td>
              </tr>
            ) : rows.length === 0 ? (
              <tr>
                <td colSpan={colCount} className="py-10 text-center text-zinc-500">
                  No {label} found.
                </td>
              </tr>
            ) : (
              rows.map((p) => {
                const missing = showDetail ? missingDetails(p) : [];
                return (
                <tr
                  key={p._id}
                  id={`person-${p._id}`}
                  // A farmer's row opens their detail page; agronomists have none.
                  {...rowLink(
                    showDetail && `/farmers/${p._id}`,
                    highlight.has(p._id)
                      ? "bg-brand-50 outline outline-2 -outline-offset-2 outline-brand-500 dark:bg-brand-950/40"
                      : ""
                  )}
                >
                  {/* The photo taken when this farmer was registered. A
                      thumbnail is too small to recognise anyone by, so it is a
                      button into the full picture rather than the picture
                      itself. Farmers registered before photos were captured —
                      and any added from this dashboard — simply have none. */}
                  {showDetail && (
                    <td>
                      {p.photoUrl ? (
                        <button
                          onClick={() => setPhoto({ url: p.photoUrl!, name: p.name })}
                          title={`View ${p.name}'s photo`}
                          className="block overflow-hidden rounded-lg ring-1 ring-zinc-200 transition hover:ring-2 hover:ring-brand-400 dark:ring-zinc-700"
                        >
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img
                            src={p.photoUrl}
                            alt={p.name}
                            loading="lazy"
                            className="h-10 w-10 object-cover"
                          />
                        </button>
                      ) : (
                        <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-zinc-100 text-xs font-semibold text-zinc-400 dark:bg-zinc-900">
                          {p.name?.charAt(0)?.toUpperCase() || "?"}
                        </div>
                      )}
                    </td>
                  )}
                  <td className="font-medium">{p.name}</td>
                  {showCounts && (
                    <td>
                      <RoleBadge role={p.role} />
                    </td>
                  )}
                  <td className="text-zinc-500">{fmtDate(p.createdAt)}</td>
                  <td>{p.mobile}</td>
                  <td className="text-zinc-500">
                    {p.location?.latitude != null && p.location?.longitude != null
                      ? `${p.location.latitude.toFixed(3)}, ${p.location.longitude.toFixed(3)}`
                      : "—"}
                  </td>
                  {showDetail && <td>{p.farmAddress?.district || <NoFarm />}</td>}
                  {showDetail && <td>{p.farmAddress?.taluk || <NoFarm />}</td>}
                  {showDetail && <td>{p.farmAddress?.village || <NoFarm />}</td>}
                  {/* Land across all of this farmer's crops. A farmer with
                      crops but no areas recorded shows a dash rather than 0 —
                      "nothing written down" and "no land" are different
                      answers, and only one of them needs chasing. */}
                  {showDetail && (
                    <td className="num">
                      {p.acres ? (
                        <span className="font-medium">{p.acres}</span>
                      ) : p.cropCount ? (
                        <span className="italic text-zinc-400" title="Crops added, but no area recorded">
                          —
                        </span>
                      ) : (
                        <NoFarm />
                      )}
                    </td>
                  )}
                  {/* Each crop's date of planting. */}
                  {showDetail && (
                    <td>
                      <DopList plantings={p.plantings} />
                    </td>
                  )}
                  {showDetail && (
                    <td>
                      {p.fpo ? (
                        <div className="leading-tight">
                          <div className="font-medium">{p.fpo.name}</div>
                          {/* The number, because "which FPO" is usually asked
                              right before somebody rings them. */}
                          {p.fpo.mobile ? (
                            <a
                              href={telHref(p.fpo.mobile)}
                              className="text-xs text-zinc-500 hover:text-brand-600"
                            >
                              {p.fpo.mobile}
                            </a>
                          ) : null}
                        </div>
                      ) : (
                        <span className="text-zinc-400" title="No FPO recorded at onboarding">
                          —
                        </span>
                      )}
                    </td>
                  )}
                  {showDetail && (
                    <td>
                      {p.agronomist ? (
                        p.agronomist.name
                      ) : (
                        <span className="text-zinc-400">Unassigned</span>
                      )}
                    </td>
                  )}
                  {showDetail && (
                    <td>
                      {p.onboardedBy ? (
                        <span className="inline-flex items-center gap-1.5 rounded-full bg-brand-100 px-2.5 py-1 text-xs font-medium text-brand-800 dark:bg-brand-950/50 dark:text-brand-300">
                          {p.onboardedBy.name}
                        </span>
                      ) : (
                        <span
                          className="inline-flex items-center gap-1.5 rounded-full bg-orange-100 px-2.5 py-1 text-xs font-medium text-orange-800 dark:bg-orange-950/50 dark:text-orange-300"
                          title="Added from the dashboard, or registered before this was recorded"
                        >
                          Dashboard
                        </span>
                      )}
                    </td>
                  )}
                  {/* The conversation recorded while this farmer was onboarded. */}
                  {showDetail && (
                    <td>
                      {p.onboardingAudioUrl ? (
                        <AudioPlayer
                          src={p.onboardingAudioUrl}
                          compact
                          fallbackSeconds={p.onboardingAudioSeconds ?? 0}
                        />
                      ) : (
                        <span className="text-xs text-zinc-400">—</span>
                      )}
                    </td>
                  )}
                  {/*
                    What the field agent did about this farmer, in one cell.
                    Read in priority order: a date still pending is work owed
                    and outranks anything already finished, a skip explains an
                    absence, and a completed follow-up is only worth showing
                    once nothing is outstanding.
                  */}
                  {showDetail && (
                    <td>
                      {(() => {
                        const fmt = (d: string) =>
                          new Date(d).toLocaleDateString(undefined, {
                            day: "numeric",
                            month: "short",
                          });

                        if (p.nextFollowUpAt) {
                          const due = new Date(p.nextFollowUpAt);
                          const today = new Date();
                          today.setHours(23, 59, 59, 999);
                          const overdue = due.getTime() < today.getTime() - 86_400_000;
                          // A farmer who has been visited leads with that: the
                          // badge answers "did the agent go?", and the next date
                          // is the follow-on. Without the visit shown, this cell
                          // reads the same whether they went or not.
                          const visited = p.lastVisitedAt;
                          return (
                            <div className="min-w-0">
                              <span
                                className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-1 text-xs font-medium ${
                                  visited
                                    ? "bg-green-100 text-green-800 dark:bg-green-950/50 dark:text-green-300"
                                    : overdue
                                      ? "bg-red-100 text-red-800 dark:bg-red-950/50 dark:text-red-300"
                                      : "bg-blue-100 text-blue-800 dark:bg-blue-950/50 dark:text-blue-300"
                                }`}
                              >
                                <span
                                  className={`h-1.5 w-1.5 rounded-full ${
                                    visited
                                      ? "bg-green-600"
                                      : overdue
                                        ? "bg-red-600"
                                        : "bg-blue-600"
                                  }`}
                                />
                                {visited
                                  ? `Visited ${fmt(visited)}`
                                  : `${overdue ? "Overdue" : "Due"} ${fmt(p.nextFollowUpAt)}`}
                              </span>
                              <div className="mt-1 max-w-[16rem] text-xs text-zinc-500">
                                <span className={overdue && visited ? "text-red-600" : undefined}>
                                  Next {fmt(p.nextFollowUpAt)}
                                  {overdue && visited ? " · overdue" : ""}
                                </span>
                                {p.followUpNote ? (
                                  <span className="block truncate" title={p.followUpNote}>
                                    {p.followUpNote}
                                  </span>
                                ) : null}
                              </div>
                            </div>
                          );
                        }

                        if (p.skippedAt) {
                          return (
                            <div className="min-w-0">
                              <span className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-full bg-amber-100 px-2.5 py-1 text-xs font-medium text-amber-800 dark:bg-amber-950/50 dark:text-amber-300">
                                <span className="h-1.5 w-1.5 rounded-full bg-amber-500" />
                                Not needed
                              </span>
                              <div
                                className="mt-1 max-w-[16rem] truncate text-xs text-zinc-500"
                                title={p.skipReason || undefined}
                              >
                                {p.skipReason || "No reason given"}
                              </div>
                            </div>
                          );
                        }

                        if (p.lastFollowUpDoneAt) {
                          return (
                            <span className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-full bg-green-100 px-2.5 py-1 text-xs font-medium text-green-800 dark:bg-green-950/50 dark:text-green-300">
                              <span className="h-1.5 w-1.5 rounded-full bg-green-600" />
                              Done {fmt(p.lastFollowUpDoneAt)}
                            </span>
                          );
                        }

                        return <span className="text-xs text-zinc-400">—</span>;
                      })()}
                      {/* Setting the day the agent should come back.
                          Offered whatever the cell says above, because the case
                          that needs it most is the one with nothing in it: a
                          farmer visited and then owed nothing drops off every
                          list without anyone noticing. */}
                      {farmerPerm.edit && (
                        <button
                          onClick={() => setFollowUpFor(p)}
                          className="mt-1.5 inline-flex items-center gap-1 rounded-lg border border-brand-600/40 px-2 py-1 text-[11px] font-semibold text-brand-700 hover:bg-brand-50 dark:text-brand-400 dark:hover:bg-brand-950/40"
                        >
                          <CalendarClock size={11} />
                          {p.nextFollowUpAt ? "Change" : "Set follow-up"}
                        </button>
                      )}
                    </td>
                  )}
                  {showDetail && (
                    <td>
                      {missing.length === 0 ? (
                        <span className="inline-flex items-center gap-1.5 rounded-full bg-green-100 px-2.5 py-1 text-xs font-medium text-green-800 dark:bg-green-950/50 dark:text-green-300">
                          <span className="h-1.5 w-1.5 rounded-full bg-green-600" />
                          Complete
                        </span>
                      ) : (
                        <span
                          className="inline-flex items-center gap-1.5 rounded-full bg-amber-100 px-2.5 py-1 text-xs font-medium text-amber-800 dark:bg-amber-950/50 dark:text-amber-300"
                          title={`Missing: ${missing.join(", ")}`}
                        >
                          <span className="h-1.5 w-1.5 rounded-full bg-amber-500" />
                          Incomplete
                        </span>
                      )}
                      {missing.length > 0 && (
                        <div className="mt-1 max-w-[16rem] whitespace-normal text-xs text-zinc-500">
                          {missing.join(" · ")}
                        </div>
                      )}
                    </td>
                  )}
                  {showCounts && (
                    <td>
                      <span className="inline-flex items-center gap-1.5 rounded-full bg-brand-100 px-2.5 py-1 text-xs font-semibold text-brand-800 dark:bg-brand-950/50 dark:text-brand-300">
                        {p.onboardedCount ?? 0}
                      </span>
                      <span className="ml-2 text-xs text-zinc-500">by them</span>
                    </td>
                  )}
                  {showCounts && (
                    <td>
                      <span className="inline-flex items-center gap-1.5 rounded-full bg-orange-100 px-2.5 py-1 text-xs font-semibold text-orange-800 dark:bg-orange-950/50 dark:text-orange-300">
                        {p.assignedCount ?? 0}
                      </span>
                      <span className="ml-2 text-xs text-zinc-500">handed over</span>
                    </td>
                  )}
                  {/* The taluk this agent sells out of, which decides how their
                      bills are numbered. Changing it only affects sales made
                      afterwards — the bills already handed over keep theirs. */}
                  {showCounts && (
                    <td>
                      {!agronomistPerm.edit ? (
                        <span className="text-xs">
                          {p.region ? `${p.region.taluk} · ENP-${p.region.code}` : "Not mapped"}
                        </span>
                      ) : (
                        <Select
                          value={p.region?._id ?? ""}
                          onChange={async (e) => {
                            const regionId = e.target.value || null;
                            try {
                              await api.setAgronomistRegion(p._id, regionId);
                              await load();
                            } catch (err) {
                              alert(err instanceof Error ? err.message : "Could not set the region.");
                            }
                          }}
                          className="rounded-lg border border-zinc-300 bg-transparent px-2 py-1 text-xs dark:border-zinc-700"
                        >
                          <option value="">Not mapped</option>
                          {regions.map((r) => (
                            <option key={r._id} value={r._id}>
                              {r.taluk} · ENP-{r.code}
                            </option>
                          ))}
                        </Select>
                      )}
                    </td>
                  )}
                  {showDetail && (
                    <td className="text-right">
                      <Link
                        href={`/farmers/${p._id}`}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-brand-500 px-3 py-1.5 text-sm font-medium text-white hover:bg-brand-600"
                      >
                        Detail <ArrowRight size={14} />
                      </Link>
                    </td>
                  )}
                </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      {/* Footer / pagination */}
      <Pagination
        page={current}
        total={total}
        pageSize={PAGE_SIZE}
        onPage={setPage}
        noun="records"
        alwaysShow
        className="border-t border-zinc-100 p-3 dark:border-zinc-800"
      />

      {/* Add farmer */}
      {adding && (
        <div className="modal-backdrop">
          <form
            onSubmit={submitAdd}
            className="modal-panel border border-zinc-200 p-4 sm:max-w-3xl sm:p-6 dark:border-zinc-800"
          >
            <div className="mb-5 flex items-center justify-between gap-3">
              <h2 className="text-lg font-semibold">Add farmer</h2>
              <button
                type="button"
                onClick={() => setAdding(false)}
                className="rounded-lg p-1 text-zinc-500 hover:bg-zinc-100 dark:hover:bg-zinc-900"
              >
                <X size={18} />
              </button>
            </div>

            {/* Two columns. The form is short fields — a name, a number, a
                date — and one per row made a tall dialog out of very little,
                with the crop half of it pushed below the fold. */}
            <div className="grid grid-cols-1 gap-x-4 gap-y-3 sm:grid-cols-2">
              <Field label="Name" required>
                <input
                  value={form.name}
                  onChange={(e) => {
                    setForm((f) => ({ ...f, name: asName(e.target.value) }));
                    clear("name");
                  }}
                  maxLength={LIMITS.name}
                  autoFocus
                  placeholder="Farmer's full name"
                  aria-invalid={!!errors.name}
                  className={FIELD + red(errors.name)}
                />
                <FieldError message={errors.name} />
              </Field>

              <Field label="Mobile number" required>
                <input
                  value={form.mobile}
                  onChange={(e) => {
                    setForm((f) => ({ ...f, mobile: asMobile(e.target.value) }));
                    clear("mobile");
                  }}
                  onBlur={() => setMobileBlurred(true)}
                  maxLength={MOBILE_DIGITS}
                  inputMode="numeric"
                  placeholder="10-digit number"
                  aria-invalid={!!errors.mobile}
                  className={FIELD + red(errors.mobile || mobileHint(form.mobile, mobileBlurred))}
                />
                <FieldError message={errors.mobile ?? mobileHint(form.mobile, mobileBlurred)} />
              </Field>

              <Field label="Assign agronomist">
                <Select
                  value={form.agronomistId}
                  onChange={(e) => setForm((f) => ({ ...f, agronomistId: e.target.value }))}
                  className={FIELD}
                >
                  <option value="">— Unassigned —</option>
                  {agronomists.map((a) => (
                    <option key={a._id} value={a._id}>
                      {a.name} ({a.mobile})
                    </option>
                  ))}
                </Select>
              </Field>

              {/*
                Only offered once an agronomist is picked — a visit day with
                nobody to do the visiting is not a thing we can ask for, and the
                submit handler drops it in that case anyway.
              */}
              {form.agronomistId ? (
                <Field label="Visit by" hint="Shows against them in the app under Farm Visits.">
                  <input
                    type="date"
                    value={form.visitDate}
                    onChange={(e) => setForm((f) => ({ ...f, visitDate: e.target.value }))}
                    className={FIELD}
                  />
                </Field>
              ) : (
                <div className="hidden sm:block" />
              )}
            </div>

            <div className="mt-5 border-t border-zinc-100 pt-4 dark:border-zinc-800">
              <p className="text-sm font-medium">Farm location (optional)</p>
              <p className="mb-3 text-xs text-zinc-500">
                Every district, taluk and village in the state, spelled the way the app names a farm
                from its boundary. When the boundary is drawn, its village, taluk and district
                replace this.
              </p>
              <FarmLocationPicker value={location} onChange={setLocation} />
            </div>

            <div className="mt-5 border-t border-zinc-100 pt-4 dark:border-zinc-800">
              <p className="mb-3 text-sm font-medium">First crop (optional)</p>

              <div className="grid grid-cols-1 gap-x-4 gap-y-3 sm:grid-cols-2">
                <Field label="Crop">
                  <Select
                    value={form.crop}
                    onChange={(e) =>
                      // Varieties belong to a crop, so clear the old one on change.
                      setForm((f) => ({ ...f, crop: e.target.value, variety: "" }))
                    }
                    className={FIELD}
                  >
                    <option value="">— No crop yet —</option>
                    {catalog.map((c) => (
                      <option key={c._id} value={c.name}>
                        {c.name}
                      </option>
                    ))}
                  </Select>
                </Field>

                {form.crop ? (
                  <>
                    {/* Asked before variety and planting date, because it
                        decides what those mean: a contract crop is worked to a
                        Package of Practices counted from the D.O.P, a regular
                        one is not. */}
                    <Field label="Farming type">
                      <Select
                        value={form.farmingType}
                        onChange={(e) => setForm((f) => ({ ...f, farmingType: e.target.value }))}
                        className={FIELD}
                      >
                        <option value="contract">Contract farming</option>
                        <option value="regular">Regular farming</option>
                      </Select>
                    </Field>

                    <Field label="Variety">
                      {varieties.length > 0 ? (
                        <Select
                          value={form.variety}
                          onChange={(e) => setForm((f) => ({ ...f, variety: e.target.value }))}
                          className={FIELD}
                        >
                          <option value="">— Any —</option>
                          {varieties.map((v) => (
                            <option key={v} value={v}>
                              {v}
                            </option>
                          ))}
                        </Select>
                      ) : (
                        <input
                          value={form.variety}
                          onChange={(e) => setForm((f) => ({ ...f, variety: asShortText(e.target.value) }))}
                          maxLength={LIMITS.shortText}
                          placeholder="Variety name"
                          className={FIELD}
                        />
                      )}
                    </Field>

                    {/* Mandatory for both farming types, as in the app and on
                        the server: a contract crop's schedule counts from it,
                        and a regular crop's planting date is tracked too. */}
                    <Field
                      label="Date of planting (D.O.P) *"
                      hint={
                        form.farmingType === "contract"
                          ? "Required. The Package of Practices schedule is counted from this date."
                          : "Required. When the crop was actually sown."
                      }
                    >
                      <input
                        type="date"
                        max={new Date().toISOString().slice(0, 10)}
                        value={form.dop}
                        onChange={(e) => {
                          setForm((f) => ({ ...f, dop: e.target.value }));
                          clear("dop");
                        }}
                        aria-invalid={!!errors.dop}
                        className={FIELD + red(errors.dop)}
                      />
                      <FieldError message={errors.dop} />
                    </Field>
                  </>
                ) : null}
              </div>
            </div>

            <p className="mt-3 text-xs text-zinc-500">
              The farmer stays <strong>Incomplete</strong> until they have an agronomist, a farm
              boundary and at least one crop. The farm boundary is drawn in the mobile app.
            </p>

            {formError && <p className="mt-3 text-sm text-red-600">{formError}</p>}

            <div className="mt-5 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <button
                type="button"
                onClick={() => setAdding(false)}
                className="rounded-lg border border-zinc-300 px-4 py-2 text-sm dark:border-zinc-700"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving}
                className="rounded-lg bg-brand-500 px-4 py-2 text-sm font-medium text-white hover:bg-brand-600 disabled:opacity-60"
              >
                {saving ? "Adding…" : "Add farmer"}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Sits outside the table so it is never clipped by the scroll container
          the rows live in. */}
      {/* Saving patches the one row in place — reloading would rebuild the
          table and lose whatever the reader had scrolled to. */}
      {followUpFor ? (
        <FollowUpDialog
          key={followUpFor._id}
          farmer={followUpFor}
          onClose={() => setFollowUpFor(null)}
          onSaved={(updated) =>
            setPeople((list) => list.map((x) => (x._id === updated._id ? { ...x, ...updated } : x)))
          }
        />
      ) : null}

      <PhotoLightbox
        url={photo?.url ?? null}
        caption={photo?.name}
        onClose={() => setPhoto(null)}
      />

      {/* Closing it reloads the list, so a region added here is immediately
          choosable against every agronomist. */}
      {showRegions && <RegionsDialog onClose={() => setShowRegions(false)} />}
    </div>
  );
}
