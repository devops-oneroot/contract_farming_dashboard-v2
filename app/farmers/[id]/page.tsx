"use client";

import { useParams, useRouter } from "next/navigation";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import {
  ArrowLeft,
  Ban,
  CalendarClock,
  Camera,
  ClipboardCheck,
  Footprints,
  Home,
  IndianRupee,
  Map as MapIcon,
  MapPin,
  Mic,
  Navigation,
  Pencil,
  Phone,
  Plus,
  Receipt,
  Ruler,
  ShoppingCart,
  Sprout,
  Trash2,
  UserCog,
  X,
  type LucideIcon,
} from "lucide-react";
import {
  api,
  CatalogCrop,
  Crop,
  Order,
  OrderStatus,
  PackageOfPractices,
  Person,
  Product,
  ProductSale,
  Visit,
} from "../../lib/api";
import { AudioPlayer } from "../../components/audio-player";
import { useRowLink } from "../../components/row-link";
import { listUrl } from "../../lib/list-memory";
import { fmtDay, money, SaleDetailDialog } from "../../components/sale-detail-dialog";
import { PhotoThumb } from "../../components/lightbox";
import { LoadingBlock } from "../../components/loading";
import { Select } from "../../components/ui";
import { usePerm } from "../../lib/use-perm";
import { asDecimal, asMobile, asName, asShortText, LIMITS, MOBILE_DIGITS, mobileError, mobileHint, nameError, numberError } from "../../lib/validation";
import { FieldError } from "../../components/field-error";
import { useFieldErrors } from "../../lib/use-field-errors";

/** Red border on a field that has an error message under it. */
const red = (on: unknown) => (on ? " border-red-500!" : "");

const DAY_MS = 24 * 60 * 60 * 1000;

const STATUS_STYLE: Record<OrderStatus, string> = {
  pending: "bg-amber-100 text-amber-700 dark:bg-amber-950/40 dark:text-amber-300",
  confirmed: "bg-blue-100 text-blue-700 dark:bg-blue-950/40 dark:text-blue-300",
  delivered: "bg-green-100 text-green-700 dark:bg-green-950/40 dark:text-green-300",
  cancelled: "bg-red-100 text-red-700 dark:bg-red-950/40 dark:text-red-300",
};

function fmtDate(s: string | null) {
  if (!s) return "—";
  return new Date(s).toLocaleDateString(undefined, { day: "2-digit", month: "short", year: "numeric" });
}

// Read-only Leaflet satellite map (via iframe srcDoc) showing the farm boundary polygon.
function geofenceMapHtml(points: { latitude: number; longitude: number }[]) {
  return `<!DOCTYPE html><html><head>
<meta name="viewport" content="width=device-width, initial-scale=1"/>
<link rel="stylesheet" href="https://unpkg.com/leaflet@1.9.4/dist/leaflet.css"/>
<script src="https://unpkg.com/leaflet@1.9.4/dist/leaflet.js"></script>
<style>html,body,#map{height:100%;margin:0}</style></head>
<body><div id="map"></div><script>
  var pts = ${JSON.stringify(points)};
  var map = L.map('map');
  // Esri's imagery stops around zoom 17 over rural India; past that it serves
  // "Map data not yet available" tiles. So real tiles are fetched only up to
  // 17 (maxNativeZoom), and zooming in further enlarges those instead.
  var IMAGERY_MAX = 17;
  L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',{maxNativeZoom:IMAGERY_MAX,maxZoom:20}).addTo(map);
  var latlngs = pts.map(function(p){return [p.latitude, p.longitude];});
  var poly = L.polygon(latlngs,{color:'#2e9e5b',weight:3,fillColor:'#2e9e5b',fillOpacity:0.25}).addTo(map);
  latlngs.forEach(function(ll){ L.circleMarker(ll,{radius:5,color:'#fff',weight:2,fillColor:'#2e9e5b',fillOpacity:1}).addTo(map); });
  // A small farm fits at zoom 19-20, where there is no imagery: never open
  // closer than the imagery goes. Refit once the frame has its real size - it
  // can still be laying out when this runs.
  function fit(){ map.invalidateSize(); map.fitBounds(poly.getBounds(),{padding:[24,24],maxZoom:IMAGERY_MAX}); }
  fit();
  window.addEventListener('load', fit);
  window.addEventListener('resize', fit);
</script></body></html>`;
}

function dayNumber(dop: string | null) {
  if (!dop) return null;
  return Math.floor((Date.now() - new Date(dop).getTime()) / DAY_MS) + 1;
}

/**
 * How this crop entered its schedule.
 *
 * A crop registered the day it was sown follows the Package of Practices from
 * step one. A crop sown weeks earlier and registered later joins partway
 * through, and every step whose day had already passed was never recorded —
 * not skipped by the agent, simply never seen. The two look identical on a
 * progress bar, which is why they are spelled out here.
 */
function dopStory(
  crop: { dop: string | null; createdAt: string },
  pop: PackageOfPractices | undefined
) {
  if (!crop.dop) return null;
  const planted = new Date(crop.dop);
  const registered = new Date(crop.createdAt);
  if (Number.isNaN(planted.getTime()) || Number.isNaN(registered.getTime())) return null;

  const day = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const plantedAgo = Math.floor((day(new Date()) - day(planted)) / DAY_MS);
  // How far into the cycle the crop already was on the day it was registered.
  const dayAtRegistration = Math.floor((day(registered) - day(planted)) / DAY_MS) + 1;

  // Steps whose scheduled day had already gone by before anyone was watching.
  const missed = pop
    ? pop.steps.filter((st) => st.day[1] < dayAtRegistration).length
    : 0;
  const joinedAt = pop
    ? pop.steps.findIndex((st) => st.day[1] >= dayAtRegistration) + 1
    : 0;

  return {
    planted,
    registered,
    plantedAgo,
    dayAtRegistration,
    missed,
    joinedAt,
    // A day or less between sowing and registering is "from the start" — an
    // agent registering the same afternoon should not read as having missed
    // anything.
    fromStart: dayAtRegistration <= 1,
  };
}

// Current POP stage + progress for a crop, given its schedule and day count.
function stageInfo(pop: PackageOfPractices | undefined, dayN: number | null) {
  if (!pop) return { stage: "No schedule available", stepNo: 0, total: 0, pct: 0 };
  const total = pop.steps.length;
  if (dayN == null) return { stage: "Planting date not set", stepNo: 0, total, pct: 0 };
  if (dayN < 1) return { stage: "Not planted yet", stepNo: 0, total, pct: 0 };
  if (dayN > pop.durationDays) return { stage: "Cycle complete", stepNo: total, total, pct: 100 };
  let stepNo = 1;
  let stage = pop.steps[0]?.operation ?? "—";
  pop.steps.forEach((s, i) => {
    if (s.day[0] <= dayN) {
      stage = s.operation;
      stepNo = i + 1;
    }
  });
  return { stage, stepNo, total, pct: Math.min(100, Math.round((dayN / pop.durationDays) * 100)) };
}

/** "Pradeep R" -> "PR", "Teja" -> "TE". */
function initials(name?: string) {
  const parts = String(name || "").trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return "?";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

type DetailTab = "crops" | "visits" | "purchases" | "verifications" | "photos";

/** A headline figure, sized for the profile panel: icon, label, value, one line of context. */
function StatCard({ icon: Icon, label, value, sub }: { icon: LucideIcon; label: string; value: string; sub?: string }) {
  return (
    <div className="min-w-0 rounded-lg bg-zinc-50 p-2.5 dark:bg-zinc-900">
      <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-zinc-500">
        <Icon size={13} className="shrink-0 text-brand-600 dark:text-brand-400" />
        {label}
      </div>
      <div className="mt-1 truncate text-lg font-bold leading-tight tabular-nums">{value}</div>
      {sub ? (
        <div className="truncate text-[11px] text-zinc-500" title={sub}>
          {sub}
        </div>
      ) : null}
    </div>
  );
}

/** A sidebar panel. `flush` lets a map run edge to edge under the title. */
function SideCard({
  icon: Icon,
  title,
  extra,
  flush,
  children,
}: {
  icon: LucideIcon;
  title: string;
  extra?: string;
  flush?: boolean;
  children: ReactNode;
}) {
  return (
    <section className="overflow-hidden rounded-xl border border-zinc-200 bg-white shadow-sm dark:border-zinc-800 dark:bg-zinc-950">
      <h3 className="flex items-center gap-2 border-b border-zinc-100 px-4 py-2.5 text-sm font-semibold dark:border-zinc-800">
        <Icon size={16} className="text-brand-600" /> {title}
        {extra ? <span className="ml-auto text-xs font-normal text-zinc-500">{extra}</span> : null}
      </h3>
      <div className={flush ? "" : "p-4"}>{children}</div>
    </section>
  );
}

function DetailRow({ label, value }: { label: string; value?: string | null }) {
  return (
    <div className="flex items-start justify-between gap-3 py-2 first:pt-0 last:pb-0">
      <dt className="shrink-0 text-zinc-500">{label}</dt>
      <dd className={`min-w-0 break-words text-right font-medium ${value ? "" : "font-normal text-zinc-400"}`}>
        {value || "Not recorded"}
      </dd>
    </div>
  );
}

function EmptyState({ icon: Icon, children }: { icon: LucideIcon; children: ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-2 rounded-xl border border-dashed border-zinc-300 bg-white px-4 py-10 text-center text-sm text-zinc-500 dark:border-zinc-700 dark:bg-zinc-950">
      <Icon size={24} className="text-zinc-300 dark:text-zinc-600" />
      <div className="max-w-sm">{children}</div>
    </div>
  );
}

export default function FarmerDetailPage() {
  const { id } = useParams<{ id: string }>();
  const perm = usePerm("farmers");
  const router = useRouter();
  const rowLink = useRowLink();

  const [visits, setVisits] = useState<Visit[]>([]);
  const [sales, setSales] = useState<ProductSale[]>([]);
  const [tab, setTab] = useState<DetailTab>("crops");
  const [openSale, setOpenSale] = useState<ProductSale | null>(null);
  const closeSale = useCallback(() => setOpenSale(null), []);

  /** Back to the farmers list as it was left - its filters and page - or its start. */
  const backToList = () => router.push(listUrl("farmers", "/farmers"));

  const [farmer, setFarmer] = useState<Person | null>(null);
  const [crops, setCrops] = useState<Crop[]>([]);
  const [pops, setPops] = useState<Record<string, PackageOfPractices>>({});
  const [orders, setOrders] = useState<Order[]>([]);
  const [agronomists, setAgronomists] = useState<Person[]>([]);
  const [productById, setProductById] = useState<Record<string, Product>>({});
  const [savingAgro, setSavingAgro] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Edit farmer identity (admin only).
  const [editing, setEditing] = useState(false);
  const [editForm, setEditForm] = useState({ name: "", mobile: "" });
  const [mobileBlurred, setMobileBlurred] = useState(false);

  // Crops are added from the same Edit modal. A farmer can have several.
  const [catalog, setCatalog] = useState<CatalogCrop[]>([]);
  const [cropForm, setCropForm] = useState({ name: "", variety: "", dop: "", area: "" });

  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const { errors, check, clear, set, setErrors } = useFieldErrors<"name" | "mobile" | "dop" | "area">();

  useEffect(() => {
    (async () => {
      try {
        const [user, cropList, orderList, agroList, productList] = await Promise.all([
          api.getUser(id),
          api.listUserCrops(id),
          api.listUserOrders(id).catch(() => []),
          api.listAgronomists().catch(() => []),
          api.listProducts().catch(() => []),
        ]);
        api.listCropCatalog().then(setCatalog).catch(() => {});
        // History tabs: loaded alongside, and an empty list if either fails -
        // the page still shows everything else.
        api
          .listVisits({ farmer: id })
          .then((v) => setVisits([...v].sort((a, b) => +new Date(b.visitedAt) - +new Date(a.visitedAt))))
          .catch(() => {});
        api
          .listProductSales({ farmerId: id })
          .then((s) => setSales([...s].sort((a, b) => +new Date(b.soldAt) - +new Date(a.soldAt))))
          .catch(() => {});
        setFarmer(user);
        setCrops(cropList);
        setOrders(orderList);
        setAgronomists(agroList);
        setProductById(Object.fromEntries(productList.map((p) => [p._id, p])));

        // Fetch each distinct crop's Package of Practices.
        const names = [...new Set(cropList.map((c) => c.name))];
        const results = await Promise.all(names.map((n) => api.getPractices(n).catch(() => null)));
        const map: Record<string, PackageOfPractices> = {};
        results.forEach((p, i) => {
          if (p) map[names[i].toLowerCase()] = p;
        });
        setPops(map);
      } catch (e) {
        setError(e instanceof Error ? e.message : "Failed to load farmer");
      } finally {
        setLoading(false);
      }
    })();
  }, [id]);

  async function onAssign(agronomistId: string) {
    setSavingAgro(true);
    try {
      const updated = await api.assignAgronomist(id, agronomistId || null);
      setFarmer((f) => (f ? { ...f, agronomist: updated.agronomist } : f));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not assign agronomist");
    } finally {
      setSavingAgro(false);
    }
  }

  // Existing crops' planting dates, keyed by crop id, as yyyy-mm-dd for <input type="date">.
  const [cropDops, setCropDops] = useState<Record<string, string>>({});

  const toInputDate = (s: string | null) => (s ? new Date(s).toISOString().slice(0, 10) : "");

  function openEdit() {
    if (!farmer) return;
    setEditForm({ name: farmer.name, mobile: farmer.mobile });
    setCropForm({ name: "", variety: "", dop: "", area: "" });
    setCropDops(Object.fromEntries(crops.map((c) => [c._id, toInputDate(c.dop)])));
    setFormError(null);
    setErrors({});
    setEditing(true);
  }

  // Saves identity changes and, if a crop was picked, adds it in the same step.
  async function submitEdit(e: React.FormEvent) {
    e.preventDefault();
    // Name and number are checked only when changed: a record saved before
    // these rules is left alone until someone edits it.
    const ok = check({
      name: farmer && editForm.name.trim() !== farmer.name ? nameError(editForm.name, { label: "farmer's name" }) : null,
      mobile: farmer && editForm.mobile.trim() !== farmer.mobile ? mobileError(editForm.mobile) : null,
      area: cropForm.name ? numberError(cropForm.area, { required: false, label: "area (acres)", max: 10000 }) : null,
      // A new crop needs its planting date - the server refuses one without.
      dop: cropForm.name && !cropForm.dop && `Please enter the date of planting (D.O.P) for ${cropForm.name}.`,
    });
    if (!ok) return;
    setSaving(true);
    setFormError(null);
    try {
      if (farmer && (editForm.name !== farmer.name || editForm.mobile !== farmer.mobile)) {
        const updated = await api.updateFarmer(id, editForm);
        setFarmer((f) => (f ? { ...f, name: updated.name, mobile: updated.mobile } : f));
      }

      // Planting dates changed on existing crops.
      const changed = crops.filter((c) => (cropDops[c._id] ?? "") !== toInputDate(c.dop));
      if (changed.length) {
        const updated = await Promise.all(
          changed.map((c) =>
            api.updateCrop(c._id, { dop: cropDops[c._id] ? cropDops[c._id] : null })
          )
        );
        const byId = new Map(updated.map((u) => [u._id, u]));
        setCrops((cs) => cs.map((c) => byId.get(c._id) ?? c));
      }

      if (cropForm.name) {
        const created = await api.addUserCrop(id, {
          name: cropForm.name,
          variety: cropForm.variety || undefined,
          dop: cropForm.dop || null,
          area: cropForm.area ? Number(cropForm.area) : null,
        });
        setCrops((cs) => [created, ...cs]);
        // Pull in this crop's Package of Practices if it's one we haven't seen.
        const key = created.name.toLowerCase();
        if (!pops[key]) {
          const pop = await api.getPractices(created.name).catch(() => null);
          if (pop) setPops((p) => ({ ...p, [key]: pop }));
        }
      }

      setEditing(false);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Could not save";
      // "That number is already registered" belongs under the number.
      if (/mobile|number|registered/i.test(msg)) set("mobile", msg);
      else setFormError(msg);
    } finally {
      setSaving(false);
    }
  }

  async function removeCrop(cropId: string, cropName: string) {
    if (!confirm(`Remove "${cropName}" from this farmer? This cannot be undone.`)) return;
    try {
      await api.deleteCrop(cropId);
      setCrops((cs) => cs.filter((c) => c._id !== cropId));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not remove crop");
    }
  }

  // Varieties depend on which catalog crop is selected.
  const varieties = catalog.find((c) => c.name === cropForm.name)?.varieties ?? [];

  if (loading) return <LoadingBlock />;
  if (error) return <p className="text-red-600">{error}</p>;
  if (!farmer) return <p className="text-zinc-500">Farmer not found.</p>;

  const hasLoc = farmer.location?.latitude != null && farmer.location?.longitude != null;
  const geofence = farmer.geofence ?? [];

  // Agronomist verifications across all crops (newest first) — proof the
  // agronomist checked whether the farmer did each day's task.
  const verifications = crops
    .flatMap((c) => (c.verifications ?? []).map((v) => ({ ...v, crop: c.name })))
    .sort((a, b) => new Date(b.verifiedAt).getTime() - new Date(a.verifiedAt).getTime());

  // Every product-application photo the farmer uploaded (newest first).
  const productPhotos = crops
    .flatMap((c) =>
      (c.productProgress ?? [])
        .filter((pp) => pp.imageUrl)
        .map((pp) => ({ ...pp, crop: c.name }))
    )
    .sort((a, b) => new Date(b.completedAt).getTime() - new Date(a.completedAt).getTime());

  // ---- Headline figures ----
  const addr = farmer.farmAddress ?? {};
  const place = [addr.village, addr.taluk, addr.district].filter(Boolean).join(", ");
  // Land is the crops' recorded area; a crop's quantity is acres unless it says otherwise.
  const acres = crops.reduce(
    (n, c) => n + (c.quantity && (!c.unit || /acre/i.test(c.unit)) ? c.quantity : 0),
    0
  );
  const salesTotal = sales.reduce((n, s) => n + (s.total ?? 0), 0);
  const lastVisit = farmer.lastVisitedAt ?? visits[0]?.visitedAt ?? null;
  const followUp = farmer.nextFollowUpAt ? new Date(farmer.nextFollowUpAt) : null;
  const followUpOverdue = (() => {
    if (!followUp) return false;
    const endOfToday = new Date();
    endOfToday.setHours(23, 59, 59, 999);
    return followUp.getTime() < endOfToday.getTime() - DAY_MS;
  })();
  const contract = crops.some((c) => c.farmingType !== "regular");
  const mapsUrl = hasLoc
    ? `https://www.google.com/maps?q=${farmer.location.latitude},${farmer.location.longitude}`
    : geofence.length
      ? `https://www.google.com/maps?q=${geofence[0].latitude},${geofence[0].longitude}`
      : null;

  const TABS: { value: DetailTab; label: string; count: number }[] = [
    { value: "crops", label: "Crops", count: crops.length },
    { value: "visits", label: "Visits", count: visits.length },
    { value: "purchases", label: "Purchases", count: sales.length + orders.length },
    { value: "verifications", label: "Verifications", count: verifications.length },
    { value: "photos", label: "Photos", count: productPhotos.length },
  ];

  return (
    // Two screen-tall panels side by side, each scrolling on its own, so a
    // long side never leaves the other with an empty column below it. They
    // stack (and the page scrolls) below lg.
    <div className="grid gap-3 lg:h-[calc(100dvh-7.5rem)] lg:min-h-[34rem] lg:grid-cols-[minmax(0,23rem)_minmax(0,1fr)] xl:grid-cols-[minmax(0,26rem)_minmax(0,1fr)]">
      {/* ---- Left: the farmer ---- */}
      <aside className="scroll-thin min-h-0 min-w-0 space-y-3 lg:overflow-y-auto lg:pr-1">
        {/* Who this farmer is: back, identity, actions and the headline figures. */}
        <section className="rounded-xl border border-zinc-200 bg-white p-4 shadow-sm dark:border-zinc-800 dark:bg-zinc-950">
          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={backToList}
              className="-ml-2 inline-flex items-center gap-1.5 rounded-lg px-2 py-1 text-sm font-medium text-zinc-600 transition hover:bg-zinc-100 hover:text-brand-700 dark:text-zinc-300 dark:hover:bg-zinc-900 dark:hover:text-brand-300"
            >
              <ArrowLeft size={16} /> Back to farmers
            </button>
            {perm.edit && (
              <button
                onClick={openEdit}
                className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-300 px-2.5 py-1.5 text-xs font-medium hover:bg-zinc-100 dark:border-zinc-700 dark:hover:bg-zinc-900"
              >
                <Pencil size={13} /> Edit
              </button>
            )}
          </div>

          <div className="mt-3 flex items-center gap-3">
            {farmer.photoUrl ? (
              <PhotoThumb
                url={farmer.photoUrl}
                caption={farmer.name}
                alt={farmer.name}
                className="h-16 w-16 shrink-0 rounded-2xl object-cover ring-2 ring-brand-100 dark:ring-brand-950"
              />
            ) : (
              <div className="flex h-16 w-16 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-br from-brand-400 to-brand-600 text-xl font-bold text-white">
                {initials(farmer.name)}
              </div>
            )}
            <div className="min-w-0 flex-1">
              <h1 className="truncate text-xl font-bold tracking-tight" title={farmer.name}>
                {farmer.name}
              </h1>
              <div className="mt-0.5 flex items-center gap-1 text-sm text-zinc-500">
                <MapPin size={13} className="shrink-0" />
                <span className="truncate" title={place}>
                  {place || "Village not recorded"}
                </span>
              </div>
              <div className="mt-1.5 flex flex-wrap gap-1.5">
                {crops.length > 0 && (
                  <span
                    className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                      contract
                        ? "bg-green-100 text-green-800 dark:bg-green-950/50 dark:text-green-300"
                        : "bg-zinc-100 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300"
                    }`}
                  >
                    {contract ? "Contract farming" : "Regular farming"}
                  </span>
                )}
                {followUpOverdue && (
                  <span className="rounded-full bg-red-100 px-2 py-0.5 text-[11px] font-semibold text-red-700 dark:bg-red-950/50 dark:text-red-300">
                    Follow-up overdue
                  </span>
                )}
              </div>
            </div>
          </div>

          <div className="mt-3 grid grid-cols-2 gap-2">
            <a
              href={`tel:${farmer.mobile}`}
              className="inline-flex items-center justify-center gap-2 rounded-lg bg-brand-500 px-3 py-2 text-sm font-medium text-white shadow-sm hover:bg-brand-600"
            >
              <Phone size={15} /> Call
            </a>
            {mapsUrl ? (
              <a
                href={mapsUrl}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center justify-center gap-2 rounded-lg border border-zinc-300 px-3 py-2 text-sm font-medium hover:bg-zinc-100 dark:border-zinc-700 dark:hover:bg-zinc-900"
              >
                <Navigation size={15} /> Directions
              </a>
            ) : (
              <span className="inline-flex cursor-not-allowed items-center justify-center gap-2 rounded-lg border border-zinc-200 px-3 py-2 text-sm text-zinc-400 dark:border-zinc-800">
                <Navigation size={15} /> No location
              </span>
            )}
          </div>

          <div className="mt-3 grid grid-cols-2 gap-2">
            <StatCard
              icon={Sprout}
              label="Crops"
              value={String(crops.length)}
              sub={crops.length ? [...new Set(crops.map((c) => c.name))].join(", ") : "None added"}
            />
            <StatCard
              icon={Ruler}
              label="Land"
              value={acres ? `${+acres.toFixed(2)} ac` : "—"}
              sub={acres ? "Across all crops" : "No area recorded"}
            />
            <StatCard
              icon={Footprints}
              label="Visits"
              value={String(visits.length)}
              sub={lastVisit ? `Last ${fmtDate(lastVisit)}` : "Never visited"}
            />
            <StatCard
              icon={IndianRupee}
              label="Purchases"
              value={sales.length ? money(salesTotal) : "—"}
              sub={sales.length ? `${sales.length} bill${sales.length === 1 ? "" : "s"}` : "Nothing bought yet"}
            />
          </div>

          <dl className="mt-3 divide-y divide-zinc-100 border-t border-zinc-100 pt-2 text-sm dark:divide-zinc-800 dark:border-zinc-800">
            <DetailRow label="Mobile" value={farmer.mobile} />
            <DetailRow label="Registered" value={fmtDate(farmer.createdAt)} />
            <DetailRow label="Onboarded by" value={farmer.onboardedBy?.name ?? "The office"} />
          </dl>
        </section>
          {/* Agronomist */}
          <SideCard icon={UserCog} title="Assigned agronomist">
            {farmer.agronomist ? (
              <div className="flex items-center gap-3">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-brand-100 text-sm font-semibold text-brand-700 dark:bg-brand-950 dark:text-brand-300">
                  {initials(farmer.agronomist.name)}
                </div>
                <div className="min-w-0">
                  <div className="truncate font-medium">{farmer.agronomist.name}</div>
                  <a href={`tel:${farmer.agronomist.mobile}`} className="text-sm text-zinc-500 hover:text-brand-600">
                    {farmer.agronomist.mobile}
                  </a>
                </div>
              </div>
            ) : (
              <p className="text-sm text-zinc-500">Not assigned to anyone yet.</p>
            )}
            {perm.edit && (
              <Select
                value={farmer.agronomist?._id ?? ""}
                disabled={savingAgro}
                onChange={(e) => onAssign(e.target.value)}
                className="mt-3 w-full rounded-lg border border-zinc-300 bg-transparent px-3 py-2 text-sm disabled:opacity-60 dark:border-zinc-700"
              >
                <option value="" className="dark:bg-zinc-900">
                  — Unassigned —
                </option>
                {agronomists.map((a) => (
                  <option key={a._id} value={a._id} className="dark:bg-zinc-900">
                    {a.name} ({a.mobile})
                  </option>
                ))}
              </Select>
            )}
          </SideCard>

          {/* Follow-up: what the field decided about this farmer. */}
          <SideCard icon={CalendarClock} title="Follow-up">
            {!followUp && !farmer.skippedAt ? (
              <p className="text-sm text-zinc-500">No follow-up planned.</p>
            ) : (
              <div className="space-y-3">
                {followUp && (
                  <div className="flex items-start gap-3">
                    <span
                      className={`mt-0.5 rounded-md p-1.5 ${
                        followUpOverdue
                          ? "bg-red-50 text-red-600 dark:bg-red-950/40"
                          : "bg-green-50 text-green-600 dark:bg-green-950/30"
                      }`}
                    >
                      <CalendarClock size={15} />
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="text-sm font-medium">
                        Next visit{" "}
                        {followUp.toLocaleDateString(undefined, {
                          weekday: "short",
                          day: "numeric",
                          month: "short",
                          year: "numeric",
                        })}
                        {followUpOverdue && (
                          <span className="ml-2 rounded bg-red-50 px-1.5 py-0.5 text-xs font-semibold text-red-600 dark:bg-red-950/40">
                            Overdue
                          </span>
                        )}
                      </div>
                      <div className="text-xs text-zinc-500">{farmer.followUpNote || "No reason recorded"}</div>
                    </div>
                  </div>
                )}
                {farmer.skippedAt && (
                  <div className="flex items-start gap-3">
                    <span className="mt-0.5 rounded-md bg-amber-50 p-1.5 text-amber-600 dark:bg-amber-950/40">
                      <Ban size={15} />
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="text-sm font-medium">Marked no visit needed · {fmtDate(farmer.skippedAt)}</div>
                      <div className="text-xs text-zinc-500">{farmer.skipReason || "No reason recorded"}</div>
                    </div>
                  </div>
                )}
              </div>
            )}
          </SideCard>

          {/* Farm boundary */}
          <SideCard
            icon={MapIcon}
            title="Farm boundary"
            extra={geofence.length >= 3 ? `${geofence.length} corners` : undefined}
            flush={geofence.length >= 3}
          >
            {geofence.length >= 3 ? (
              <iframe
                title="Farm boundary"
                srcDoc={geofenceMapHtml(geofence)}
                className="block h-64 w-full lg:h-72"
                sandbox="allow-scripts"
              />
            ) : (
              <p className="text-sm text-zinc-500">This farmer hasn&apos;t drawn a farm boundary yet.</p>
            )}
          </SideCard>

          {/* The conversation recorded while this farmer was being onboarded. */}
          {farmer.onboardingAudioUrl ? (
            <SideCard icon={Mic} title="Onboarding recording">
              <AudioPlayer src={farmer.onboardingAudioUrl} fallbackSeconds={farmer.onboardingAudioSeconds ?? 0} />
              <div className="mt-2 text-xs text-zinc-500">
                {farmer.onboardingAudioAt
                  ? new Date(farmer.onboardingAudioAt).toLocaleString(undefined, {
                      day: "2-digit",
                      month: "short",
                      year: "numeric",
                      hour: "2-digit",
                      minute: "2-digit",
                    })
                  : "Recorded at registration"}
                {farmer.onboardingAudioSeconds
                  ? ` · ${Math.floor(farmer.onboardingAudioSeconds / 60)}m ${farmer.onboardingAudioSeconds % 60}s`
                  : ""}
                {farmer.onboardedBy?.name ? ` · by ${farmer.onboardedBy.name}` : ""}
              </div>
            </SideCard>
          ) : null}

          {/* Farm details */}
          <SideCard icon={Home} title="Farm details">
            <dl className="divide-y divide-zinc-100 text-sm dark:divide-zinc-800">
              <DetailRow label="Village" value={addr.village} />
              <DetailRow label="Taluk" value={addr.taluk} />
              <DetailRow label="District" value={addr.district} />
              <DetailRow label="State" value={addr.state} />
              <DetailRow
                label="GPS"
                value={
                  hasLoc
                    ? `${farmer.location.latitude!.toFixed(5)}, ${farmer.location.longitude!.toFixed(5)}`
                    : undefined
                }
              />
              <DetailRow label="FPO" value={farmer.fpo ? `${farmer.fpo.name} · ${farmer.fpo.mobile}` : undefined} />
            </dl>
          </SideCard>
      </aside>

      {/* ---- Right: the farmer's work, by tab ---- */}
      <div className="flex min-h-0 min-w-0 flex-col overflow-hidden rounded-xl border border-zinc-200 bg-white shadow-sm dark:border-zinc-800 dark:bg-zinc-950">
          <div
            role="tablist"
            className="scroll-thin flex shrink-0 gap-1 overflow-x-auto border-b border-zinc-200 p-1.5 dark:border-zinc-800"
          >
            {TABS.map((t) => {
              const on = tab === t.value;
              return (
                <button
                  key={t.value}
                  role="tab"
                  aria-selected={on}
                  onClick={() => setTab(t.value)}
                  className={`inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg px-3 py-2 text-sm font-medium transition ${
                    on
                      ? "bg-brand-500 text-white shadow-sm"
                      : "text-zinc-600 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-900"
                  }`}
                >
                  {t.label}
                  <span
                    className={`rounded-full px-1.5 text-[11px] tabular-nums ${
                      on ? "bg-white/25" : "bg-zinc-100 text-zinc-500 dark:bg-zinc-800"
                    }`}
                  >
                    {t.count}
                  </span>
                </button>
              );
            })}
          </div>
        <div className="scroll-thin min-h-0 flex-1 space-y-4 overflow-y-auto bg-zinc-50/70 p-3 sm:p-4 dark:bg-zinc-900/30">
          {tab === "crops" && (
            <section className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h2 className="flex items-center gap-2 text-base font-semibold">
                  <Sprout size={18} className="text-brand-600" /> Crops and their schedule
                </h2>
                {perm.add && (
                  <button
                    onClick={openEdit}
                    className="flex items-center gap-2 rounded-lg bg-brand-500 px-3 py-2 text-sm font-medium text-white hover:bg-brand-600"
                  >
                    <Plus size={15} /> Add crop
                  </button>
                )}
              </div>
              {crops.length === 0 ? (
                <EmptyState icon={Sprout}>
                  This farmer hasn&apos;t added any crops yet.
                  {perm.add ? " Use Add crop to add one." : ""}
                </EmptyState>
              ) : (
          <div className="grid gap-4 xl:grid-cols-2">
            {crops.map((crop) => {
              // A regular crop has no schedule, even with a planting date: no
              // progress, stage or "started mid-schedule" for it.
              const regular = crop.farmingType === "regular";
              const pop = regular ? undefined : pops[crop.name.toLowerCase()];
              const dayN = dayNumber(crop.dop);
              const info = stageInfo(pop, dayN);
              const story = regular ? null : dopStory(crop, pop);
              const doneCount = (crop.progress ?? []).filter((p) => p.done).length;
              return (
                <div
                  key={crop._id}
                  className="rounded-xl border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-zinc-950"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="min-w-0 break-words font-semibold">
                      {crop.name}
                      {crop.variety ? <span className="text-zinc-400"> · {crop.variety}</span> : null}
                    </div>
                    <div className="ml-auto flex items-center gap-2">
                      <span className="text-xs text-zinc-400">Planted {fmtDate(crop.dop)}</span>
                      {perm.delete && (
                        <button
                          onClick={() => removeCrop(crop._id, crop.name)}
                          title="Remove this crop"
                          className="rounded p-1 text-zinc-400 hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-950/40"
                        >
                          <Trash2 size={14} />
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Progress bar */}
                  <div className="mt-3 h-2 w-full overflow-hidden rounded-full bg-zinc-100 dark:bg-zinc-800">
                    <div className="h-full rounded-full bg-brand-600" style={{ width: `${info.pct}%` }} />
                  </div>
                  <div className="mt-1 flex justify-between text-xs text-zinc-500">
                    <span>
                      {dayN != null && dayN >= 1 && pop
                        ? `Day ${Math.min(dayN, pop.durationDays)} of ${pop.durationDays}`
                        : dayN != null && dayN < 1
                          ? "Not planted yet"
                          : "—"}
                    </span>
                    <span>{info.pct}%</span>
                  </div>

                  {/* What happened around the planting date. */}
                  {story ? (
                    <div className="mt-3 rounded-lg border border-zinc-200 p-3 dark:border-zinc-800">
                      <div className="mb-2 flex flex-wrap items-center gap-2">
                        <span className="text-xs font-semibold uppercase tracking-wide text-zinc-500">
                          Planting timeline
                        </span>
                        {story.fromStart ? (
                          <span className="rounded-full bg-green-100 px-2 py-0.5 text-xs font-medium text-green-800 dark:bg-green-950/50 dark:text-green-300">
                            Followed from the start
                          </span>
                        ) : (
                          <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-800 dark:bg-amber-950/50 dark:text-amber-300">
                            Started mid-schedule
                          </span>
                        )}
                      </div>

                      <ol className="space-y-1.5 text-sm">
                        <li className="flex items-start gap-2">
                          <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-brand-600" />
                          <span>
                            <b>Sown</b> {fmtDate(crop.dop)}
                            <span className="text-zinc-500">
                              {" "}
                              · {story.plantedAgo} day{story.plantedAgo === 1 ? "" : "s"} ago
                            </span>
                          </span>
                        </li>
                        <li className="flex items-start gap-2">
                          <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-zinc-400" />
                          <span>
                            <b>Registered</b> {fmtDate(crop.createdAt)}
                            {story.fromStart ? (
                              <span className="text-zinc-500"> · same day as sowing</span>
                            ) : (
                              <span className="text-zinc-500">
                                {" "}
                                · {story.dayAtRegistration - 1} day
                                {story.dayAtRegistration - 1 === 1 ? "" : "s"} after sowing, so the
                                crop was already on day {story.dayAtRegistration} of its cycle
                              </span>
                            )}
                          </span>
                        </li>
                        {!story.fromStart && pop ? (
                          <li className="flex items-start gap-2">
                            <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-amber-500" />
                            <span>
                              <b>Joined the schedule</b> at step {Math.max(story.joinedAt, 1)} of{" "}
                              {pop.steps.length}
                              {story.missed > 0 ? (
                                <span className="text-zinc-500">
                                  {" "}
                                  · {story.missed} earlier step
                                  {story.missed === 1 ? "" : "s"} fell before registration and were
                                  never recorded
                                </span>
                              ) : null}
                            </span>
                          </li>
                        ) : null}
                      </ol>
                    </div>
                  ) : regular ? (
                    <div className="mt-3 rounded-lg border border-zinc-200 p-3 text-sm text-zinc-600 dark:border-zinc-800 dark:text-zinc-400">
                      Regular farming — no Package of Practices.
                      {crop.dop ? ` Sown ${fmtDate(crop.dop)}.` : " No planting date recorded."}
                    </div>
                  ) : (
                    <div className="mt-3 rounded-lg border border-dashed border-amber-300 p-3 text-sm text-amber-700 dark:border-amber-900 dark:text-amber-400">
                      No planting date set — the schedule cannot be counted until one is.
                    </div>
                  )}

                  {/* Current stage + tasks */}
                  <div className="mt-3 grid grid-cols-1 gap-3 min-[400px]:grid-cols-2">
                    <div className="rounded-lg bg-zinc-50 p-3 dark:bg-zinc-900">
                      <div className="text-xs text-zinc-500">Current stage</div>
                      <div className="text-sm font-medium">{info.stage}</div>
                      {info.total > 0 && info.stepNo > 0 && (
                        <div className="text-xs text-zinc-400">
                          Step {info.stepNo} of {info.total}
                        </div>
                      )}
                    </div>
                    <div className="rounded-lg bg-zinc-50 p-3 dark:bg-zinc-900">
                      <div className="text-xs text-zinc-500">Tasks done</div>
                      <div className="text-sm font-medium">
                        {doneCount}
                        {info.total ? ` / ${info.total}` : ""}
                      </div>
                    </div>
                  </div>

                  {/* Completed task photos */}
                  {(crop.progress ?? []).some((p) => p.imageUrl) && (
                    <div className="mt-3 flex flex-wrap gap-2">
                      {crop.progress
                        .filter((p) => p.imageUrl)
                        .map((p, pi, all) => (
                          <PhotoThumb
                            key={p.stepIndex}
                            url={p.imageUrl}
                            caption={pop?.steps[p.stepIndex]?.operation ?? `Step ${p.stepIndex + 1}`}
                            group={all.map((x) => ({
                              url: x.imageUrl,
                              caption:
                                pop?.steps[x.stepIndex]?.operation ?? `Step ${x.stepIndex + 1}`,
                            }))}
                            index={pi}
                            alt={`Step ${p.stepIndex + 1}`}
                            className="h-12 w-12 rounded-md object-cover"
                          />
                        ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
              )}
            </section>
          )}

          {tab === "visits" && (
            <section className="space-y-3">
              <h2 className="flex items-center gap-2 text-base font-semibold">
                <Footprints size={18} className="text-brand-600" /> Farm visits
              </h2>
              {visits.length === 0 ? (
                <EmptyState icon={Footprints}>No agronomist has visited this farm yet.</EmptyState>
              ) : (
                <ol className="relative space-y-3 border-l-2 border-brand-100 pl-5 dark:border-brand-950">
                  {visits.map((v, i) => {
                    const photos = [
                      v.farmPhotoUrl && { url: v.farmPhotoUrl, caption: "Farm" },
                      v.farmerPhotoUrl && { url: v.farmerPhotoUrl, caption: "Farmer" },
                    ].filter(Boolean) as { url: string; caption: string }[];
                    return (
                      <li key={v._id} className="relative">
                        <span
                          className={`absolute -left-[27px] top-4 h-3 w-3 rounded-full ring-4 ring-white dark:ring-zinc-950 ${
                            i === 0 ? "bg-brand-500" : "bg-zinc-300 dark:bg-zinc-600"
                          }`}
                        />
                        <div className="rounded-xl border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-zinc-950">
                          <div className="flex flex-wrap items-start justify-between gap-2">
                            <div>
                              <div className="font-medium">
                                {new Date(v.visitedAt).toLocaleDateString(undefined, {
                                  weekday: "short",
                                  day: "numeric",
                                  month: "short",
                                  year: "numeric",
                                })}
                                <span className="ml-2 text-xs font-normal text-zinc-500">
                                  {new Date(v.visitedAt).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" })}
                                </span>
                              </div>
                              <div className="mt-0.5 text-xs text-zinc-500">
                                by {v.agronomist?.name ?? "Agronomist"}
                              </div>
                            </div>
                            {i === 0 && (
                              <span className="rounded-full bg-brand-50 px-2 py-0.5 text-[11px] font-semibold text-brand-700 dark:bg-brand-950/50 dark:text-brand-300">
                                Latest
                              </span>
                            )}
                          </div>
                          {v.notes ? (
                            <p className="mt-2 whitespace-pre-line break-words text-sm text-zinc-700 dark:text-zinc-300">{v.notes}</p>
                          ) : null}
                          {v.nextFollowUpAt ? (
                            <div className="mt-2 inline-flex items-center gap-1.5 rounded-md bg-zinc-50 px-2 py-1 text-xs text-zinc-600 dark:bg-zinc-900 dark:text-zinc-400">
                              <CalendarClock size={12} /> Promised to return {fmtDate(v.nextFollowUpAt)}
                              {v.followUpNote ? ` · ${v.followUpNote}` : ""}
                            </div>
                          ) : null}
                          {photos.length > 0 && (
                            <div className="mt-3 flex gap-2">
                              {photos.map((p, pi) => (
                                <PhotoThumb
                                  key={p.url}
                                  url={p.url}
                                  caption={p.caption}
                                  group={photos}
                                  index={pi}
                                  alt={p.caption}
                                  className="h-20 w-20 rounded-lg object-cover"
                                />
                              ))}
                            </div>
                          )}
                        </div>
                      </li>
                    );
                  })}
                </ol>
              )}
            </section>
          )}

          {tab === "purchases" && (
            <section className="space-y-5">
              <div className="space-y-3">
                <h2 className="flex items-center gap-2 text-base font-semibold">
                  <Receipt size={18} className="text-brand-600" /> Bills from field sales
                  {sales.length > 0 && (
                    <span className="text-sm font-normal text-zinc-500">· {money(salesTotal)} in total</span>
                  )}
                </h2>
                {sales.length === 0 ? (
                  <EmptyState icon={Receipt}>No products sold to this farmer yet.</EmptyState>
                ) : (
                  <div className="table-wrap">
                    <table className="data-table">
                      <thead>
                        <tr>
                          <th>Date</th>
                          <th>Bill</th>
                          <th>Products</th>
                          <th>Sold by</th>
                          <th className="num">Amount</th>
                        </tr>
                      </thead>
                      <tbody>
                        {sales.map((s) => (
                          <tr key={s._id} {...rowLink(() => setOpenSale(s))}>
                            <td>{fmtDay(s.soldAt)}</td>
                            <td className="text-zinc-500">{s.invoiceNo || "—"}</td>
                            <td className="cell-wrap max-w-xs">
                              {s.items.map((it) => it.name).join(", ") || "—"}
                            </td>
                            <td className="text-zinc-500">{s.agronomist?.name ?? s.agronomistName ?? "—"}</td>
                            <td className="num font-semibold">{money(s.total)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>

              <div className="space-y-3">
                <h2 className="flex items-center gap-2 text-base font-semibold">
                  <ShoppingCart size={18} className="text-brand-600" /> Orders from the app
                </h2>
                {orders.length === 0 ? (
                  <EmptyState icon={ShoppingCart}>
                    No orders placed from the app. The in-app cart lives on the farmer&apos;s phone — only placed
                    orders appear here.
                  </EmptyState>
                ) : (
          <div className="space-y-3">
            {orders.map((o) => (
              <div
                key={o._id}
                className="rounded-xl border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-zinc-950"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs text-zinc-400">{fmtDate(o.createdAt)}</span>
                  <span className={`rounded-full px-2.5 py-1 text-xs font-medium capitalize ${STATUS_STYLE[o.status]}`}>
                    {o.status}
                  </span>
                </div>
                <div className="mt-2 space-y-1">
                  {o.items.map((it, i) => (
                    <div key={i} className="flex items-start justify-between gap-3 text-sm">
                      <span className="min-w-0 break-words">
                        {it.name} <span className="text-zinc-400">× {it.qty}</span>
                      </span>
                      <span className="shrink-0 tabular-nums text-zinc-500">₹{it.price * it.qty}</span>
                    </div>
                  ))}
                </div>
                <div className="mt-2 border-t border-zinc-100 pt-2 text-sm dark:border-zinc-800">
                  Total: <span className="font-semibold text-brand-600">₹{o.total}</span>
                </div>
              </div>
            ))}
          </div>
                )}
              </div>
            </section>
          )}

          {tab === "verifications" && (
            <section className="space-y-3">
              <h2 className="flex items-center gap-2 text-base font-semibold">
                <ClipboardCheck size={18} className="text-brand-600" /> Agronomist verifications
              </h2>
              {verifications.length === 0 ? (
                <EmptyState icon={ClipboardCheck}>
                  No verifications yet. They appear when the agronomist checks a day&apos;s task in the app and marks it
                  done or not done.
                </EmptyState>
              ) : (
          <div className="space-y-3">
            {verifications.map((v, i) => (
              <div
                key={i}
                className="flex gap-3 rounded-xl border border-zinc-200 bg-white p-3 sm:gap-4 dark:border-zinc-800 dark:bg-zinc-950"
              >
                {v.imageUrl ? (
                  <PhotoThumb
                    url={v.imageUrl}
                    caption="Verification proof"
                    alt="Verification proof"
                    className="h-16 w-16 shrink-0 rounded-md object-cover"
                  />
                ) : (
                  <div className="flex h-16 w-16 shrink-0 items-center justify-center rounded-md bg-zinc-100 text-zinc-400 dark:bg-zinc-900">
                    <Camera size={20} />
                  </div>
                )}
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-2">
                      <span className="truncate font-medium">{v.operation || `Day ${v.day}`}</span>
                      <span className="shrink-0 rounded-full bg-zinc-100 px-2 py-0.5 text-[11px] font-medium capitalize text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300">
                        {v.kind === "product" ? "Product" : "Operation"}
                      </span>
                    </div>
                    <span
                      className={`shrink-0 rounded-full px-2.5 py-1 text-xs font-medium ${
                        v.status === "done"
                          ? "bg-green-100 text-green-700 dark:bg-green-950/40 dark:text-green-300"
                          : "bg-red-100 text-red-700 dark:bg-red-950/40 dark:text-red-300"
                      }`}
                    >
                      {v.status === "done" ? "Done" : "Not done"}
                    </span>
                  </div>
                  <div className="mt-0.5 text-xs text-zinc-500">
                    {v.crop} · Day {v.day}
                    {v.dayEnd && v.dayEnd !== v.day ? `–${v.dayEnd}` : ""} · {fmtDate(v.verifiedAt)}
                  </div>
                  {v.note ? <div className="mt-1 break-words text-sm text-zinc-600 dark:text-zinc-300">{v.note}</div> : null}
                </div>
              </div>
            ))}
          </div>
              )}
            </section>
          )}

          {tab === "photos" && (
            <section className="space-y-3">
              <h2 className="flex items-center gap-2 text-base font-semibold">
                <Camera size={18} className="text-brand-600" /> Product usage photos
              </h2>
              {productPhotos.length === 0 ? (
                <EmptyState icon={Camera}>
                  No product photos yet. They appear when the farmer takes a photo after applying a product.
                </EmptyState>
              ) : (
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-3">
            {productPhotos.map((pp, i) => (
              <div
                key={i}
                className="overflow-hidden rounded-xl border border-zinc-200 bg-white dark:border-zinc-800 dark:bg-zinc-950"
              >
                <PhotoThumb
                  url={pp.imageUrl}
                  caption={productById[pp.productId]?.name ?? "Product usage"}
                  alt="Product usage"
                  className="h-40 w-full object-cover"
                />
                <div className="p-3">
                  <div className="text-sm font-medium">
                    {productById[pp.productId]?.name ?? "Product"}
                  </div>
                  <div className="text-xs text-zinc-500">
                    {pp.crop} · {fmtDate(pp.completedAt)}
                  </div>
                </div>
              </div>
            ))}
          </div>
              )}
            </section>
          )}
        </div>
      </div>

      {/* A purchase row opens the full bill - read-only here. */}
      {openSale && <SaleDetailDialog sale={openSale} onClose={closeSale} deleting={false} />}

      {/* Edit farmer details */}
      {editing && (
        <div className="modal-backdrop">
          <form
            onSubmit={submitEdit}
            className="modal-panel border border-zinc-200 p-4 sm:max-w-md sm:p-5 dark:border-zinc-800"
          >
            <div className="mb-4 flex items-center justify-between gap-3">
              <h2 className="text-lg font-semibold">Edit farmer details</h2>
              <button
                type="button"
                onClick={() => setEditing(false)}
                className="rounded-lg p-1 text-zinc-500 hover:bg-zinc-100 dark:hover:bg-zinc-900"
              >
                <X size={18} />
              </button>
            </div>

            {/* Name, mobile and planting dates are edits; the crop below is an add. */}
            {perm.edit && (
              <>
                <label className="mb-1 block text-sm text-zinc-500">Name</label>
                <div className="mb-3">
                  <input
                    value={editForm.name}
                    onChange={(e) => {
                      setEditForm((f) => ({ ...f, name: asName(e.target.value) }));
                      clear("name");
                    }}
                    maxLength={LIMITS.name}
                    autoFocus
                    aria-invalid={!!errors.name}
                    className={"w-full rounded-lg border border-zinc-300 bg-transparent px-3 py-2 text-sm dark:border-zinc-700" + red(errors.name)}
                  />
                  <FieldError message={errors.name} />
                </div>
    
                <label className="mb-1 block text-sm text-zinc-500">Mobile number</label>
                <input
                  value={editForm.mobile}
                  onChange={(e) => {
                    setEditForm((f) => ({ ...f, mobile: asMobile(e.target.value) }));
                    clear("mobile");
                  }}
                  onBlur={() => setMobileBlurred(true)}
                  inputMode="numeric"
                  maxLength={MOBILE_DIGITS}
                  placeholder="10-digit mobile number"
                  aria-invalid={!!errors.mobile}
                  className={"w-full rounded-lg border border-zinc-300 bg-transparent px-3 py-2 text-sm dark:border-zinc-700" + red(errors.mobile || (editForm.mobile !== farmer?.mobile && mobileHint(editForm.mobile, mobileBlurred)))}
                />
                <FieldError
                  message={errors.mobile ?? (editForm.mobile === farmer?.mobile ? null : mobileHint(editForm.mobile, mobileBlurred))}
                />
                <p className="mt-1 text-xs text-amber-600">
                  The mobile number is how this farmer signs into the app — changing it changes their
                  login.
                </p>
    
                {/* Planting dates on crops this farmer already has. */}
                {crops.length > 0 && (
                  <div className="mt-4 border-t border-zinc-100 pt-3 dark:border-zinc-800">
                    <p className="mb-1 text-sm font-medium">Planting dates (D.O.P)</p>
                    <p className="mb-2 text-xs text-zinc-500">
                      The Package of Practices schedule is counted from this date — a crop with no
                      date has no schedule.
                    </p>
                    <div className="space-y-2">
                      {crops.map((c) => (
                        <div key={c._id} className="flex flex-wrap items-center gap-x-3 gap-y-1">
                          <div className="min-w-0 flex-1 truncate text-sm">
                            {c.name}
                            {c.variety ? <span className="text-zinc-400"> · {c.variety}</span> : null}
                            {!c.dop && !cropDops[c._id] && (
                              <span className="ml-2 rounded bg-amber-100 px-1.5 py-0.5 text-xs text-amber-700 dark:bg-amber-950/40 dark:text-amber-300">
                                not set
                              </span>
                            )}
                          </div>
                          <input
                            type="date"
                            value={cropDops[c._id] ?? ""}
                            onChange={(e) =>
                              setCropDops((d) => ({ ...d, [c._id]: e.target.value }))
                            }
                            className="shrink-0 rounded-lg border border-zinc-300 bg-transparent px-2 py-1.5 text-sm dark:border-zinc-700"
                          />
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </>
            )}

            {/* Add a crop in the same step. A farmer can have several. */}
            {perm.add && (
              <div className="mt-4 border-t border-zinc-100 pt-3 dark:border-zinc-800">
                <p className="mb-2 text-sm font-medium">
                  Add a crop <span className="font-normal text-zinc-500">(optional)</span>
                </p>
  
                <label className="mb-1 block text-sm text-zinc-500">Crop</label>
                <Select
                  value={cropForm.name}
                  onChange={(e) => setCropForm((f) => ({ ...f, name: e.target.value, variety: "" }))}
                  className="mb-3 w-full rounded-lg border border-zinc-300 bg-transparent px-3 py-2 text-sm dark:border-zinc-700"
                >
                  <option value="">— Don&apos;t add a crop —</option>
                  {catalog.map((c) => (
                    <option key={c._id} value={c.name}>
                      {c.name}
                    </option>
                  ))}
                </Select>
  
                {cropForm.name && (
                  <>
                    <label className="mb-1 block text-sm text-zinc-500">Variety</label>
                    {varieties.length > 0 ? (
                      <Select
                        value={cropForm.variety}
                        onChange={(e) => setCropForm((f) => ({ ...f, variety: e.target.value }))}
                        className="mb-3 w-full rounded-lg border border-zinc-300 bg-transparent px-3 py-2 text-sm dark:border-zinc-700"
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
                        value={cropForm.variety}
                        onChange={(e) => setCropForm((f) => ({ ...f, variety: asShortText(e.target.value) }))}
                        maxLength={LIMITS.shortText}
                        placeholder="Variety name"
                        className="mb-3 w-full rounded-lg border border-zinc-300 bg-transparent px-3 py-2 text-sm dark:border-zinc-700"
                      />
                    )}
  
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <div>
                        <label className="mb-1 block text-sm text-zinc-500">
                          Date of planting (D.O.P) <span className="text-red-500">*</span>
                        </label>
                        <input
                          type="date"
                          max={new Date().toISOString().slice(0, 10)}
                          value={cropForm.dop}
                          onChange={(e) => {
                            setCropForm((f) => ({ ...f, dop: e.target.value }));
                            clear("dop");
                          }}
                          aria-invalid={!!errors.dop}
                          className={"w-full rounded-lg border border-zinc-300 bg-transparent px-3 py-2 text-sm dark:border-zinc-700" + red(errors.dop)}
                        />
                        <FieldError message={errors.dop} />
                      </div>
                      <div>
                        <label className="mb-1 block text-sm text-zinc-500">Area (acres)</label>
                        <input
                          inputMode="decimal"
                          placeholder="e.g. 2.5"
                          value={cropForm.area}
                          onChange={(e) => {
                            setCropForm((f) => ({ ...f, area: asDecimal(e.target.value, { int: 5, dp: 2 }) }));
                            clear("area");
                          }}
                          aria-invalid={!!errors.area}
                          className={"w-full rounded-lg border border-zinc-300 bg-transparent px-3 py-2 text-sm dark:border-zinc-700" + red(errors.area)}
                        />
                        <FieldError message={errors.area} />
                      </div>
                    </div>
                    <p className="mt-1 text-xs text-zinc-500">
                      The Package of Practices schedule is counted from the planting date.
                    </p>
                  </>
                )}
              </div>
            )}

            {formError &&<p className="mt-3 text-sm text-red-600">{formError}</p>}

            <div className="mt-5 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <button
                type="button"
                onClick={() => setEditing(false)}
                className="rounded-lg border border-zinc-300 px-4 py-2 text-sm dark:border-zinc-700"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving}
                className="rounded-lg bg-brand-500 px-4 py-2 text-sm font-medium text-white hover:bg-brand-600 disabled:opacity-60"
              >
                {saving ? "Saving…" : "Save changes"}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
