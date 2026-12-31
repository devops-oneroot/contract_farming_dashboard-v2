"use client";

import { useParams } from "next/navigation";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import {
  Ban,
  CalendarClock,
  Camera,
  ClipboardCheck,
  Footprints,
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
  Satellite,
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
import { fmtDay, money, SaleDetailDialog } from "../../components/sale-detail-dialog";
import { PhotoThumb } from "../../components/lightbox";
import { LoadingBlock } from "../../components/loading";
import { Select } from "../../components/ui";
import { usePerm } from "../../lib/use-perm";
import { isMaskedPhone, MASKED_FIELD_HINT, telHref } from "../../lib/phone";
import { asDecimal, asMobile, asName, asShortText, LIMITS, MOBILE_DIGITS, mobileError, mobileHint, nameError, numberError } from "../../lib/validation";
import { FieldError } from "../../components/field-error";
import { useFieldErrors } from "../../lib/use-field-errors";
import { EMPTY_LOCATION, type FarmLocation, FarmLocationPicker } from "../../components/farm-location-picker";
import { EMPTY_LATLNG, type LatLng, LatLngFields, latLngError, latLngOf, latLngValue } from "../../components/lat-lng-fields";
import {
  blankEnquiry,
  EnquiryFields,
  enquiryChanged,
  enquiryMissing,
  enquiryOf,
  Req,
} from "../../components/enquiry-fields";
import Link from "next/link";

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

/** One headline figure in the profile's strip: icon, label, value, one line of context. */
function Figure({
  icon: Icon,
  label,
  value,
  sub,
  by,
  alert,
}: {
  icon: LucideIcon;
  label: string;
  value: string;
  sub?: string;
  /** The agronomist behind it, on a line of its own. */
  by?: string | null;
  /** Overdue: the figure turns red. */
  alert?: boolean;
}) {
  return (
    <div className="min-w-0 px-4 py-3">
      <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-zinc-500">
        <Icon size={13} className={`shrink-0 ${alert ? "text-red-500" : "text-brand-600 dark:text-brand-400"}`} />
        {label}
      </div>
      <div className={`mt-1 truncate text-lg font-bold leading-tight tabular-nums ${alert ? "text-red-600 dark:text-red-400" : ""}`}>{value}</div>
      {sub ? (
        <div className={`truncate text-[11px] ${alert ? "text-red-500" : "text-zinc-500"}`} title={sub}>
          {sub}
        </div>
      ) : null}
      {by ? (
        <div className="mt-1 inline-flex max-w-full items-center gap-1 rounded-full bg-zinc-100 px-1.5 py-0.5 text-[10px] font-medium text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300" title={by}>
          <UserCog size={10} className="shrink-0" />
          <span className="truncate">{by}</span>
        </div>
      ) : null}
    </div>
  );
}

/** Area of a lat/long polygon in acres (flat-earth shoelace - exact enough for a field). */
function polygonAcres(pts: { latitude: number; longitude: number }[]) {
  if (pts.length < 3) return null;
  const lat0 = (pts.reduce((s, p) => s + p.latitude, 0) / pts.length) * (Math.PI / 180);
  const xy = pts.map((p) => [p.longitude * 111_320 * Math.cos(lat0), p.latitude * 110_540]);
  let twice = 0;
  for (let i = 0; i < xy.length; i += 1) {
    const [x1, y1] = xy[i];
    const [x2, y2] = xy[(i + 1) % xy.length];
    twice += x1 * y2 - x2 * y1;
  }
  return Math.abs(twice) / 2 / 4046.8564224;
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
  const cropGrowth = usePerm("crop_growth");
  const rowLink = useRowLink();

  const [visits, setVisits] = useState<Visit[]>([]);
  const [sales, setSales] = useState<ProductSale[]>([]);
  // The open tab is kept in the address (?tab=visits): the filter bar's Refresh
  // remounts the page, and should not drop you back on Crops. Read once on the
  // client; the first render is the loading block either way.
  const [tab, setTab] = useState<DetailTab>(() => {
    if (typeof window === "undefined") return "crops";
    const t = new URLSearchParams(window.location.search).get("tab");
    return (["crops", "visits", "purchases", "verifications", "photos"] as const).find((x) => x === t) ?? "crops";
  });
  const openTab = (t: DetailTab) => {
    setTab(t);
    const url = new URL(window.location.href);
    if (t === "crops") url.searchParams.delete("tab");
    else url.searchParams.set("tab", t);
    window.history.replaceState(window.history.state, "", url);
  };
  const [openSale, setOpenSale] = useState<ProductSale | null>(null);
  const closeSale = useCallback(() => setOpenSale(null), []);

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
  // Everything Add farmer asks, so a farmer can be completed or corrected here.
  const [editForm, setEditForm] = useState({ name: "", mobile: "", agronomistId: "", visitDate: "" });
  const [mobileBlurred, setMobileBlurred] = useState(false);
  const [editLocation, setEditLocation] = useState<FarmLocation>(EMPTY_LOCATION);
  /** The farm's GPS point - both or neither; clearing both removes it. */
  const [editCoords, setEditCoords] = useState<LatLng>(EMPTY_LATLNG);
  const [editEnquiry, setEditEnquiry] = useState(blankEnquiry());
  const [enquiryError, setEnquiryError] = useState<string | null>(null);

  // Crops are added from the same Edit modal. A farmer can have several.
  const [catalog, setCatalog] = useState<CatalogCrop[]>([]);
  const [cropForm, setCropForm] = useState({ name: "", variety: "", farmingType: "contract", dop: "", area: "" });

  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const { errors, check, clear, set, setErrors } = useFieldErrors<"name" | "mobile" | "dop" | "area" | "coords">();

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

  /** The farmer's address as the location picker holds it. */
  const locationOf = (p: Person): FarmLocation => ({
    state: p.farmAddress?.state ?? "",
    district: p.farmAddress?.district ?? "",
    taluk: p.farmAddress?.taluk ?? "",
    village: p.farmAddress?.village ?? "",
  });

  function openEdit() {
    if (!farmer) return;
    setEditForm({
      name: farmer.name,
      mobile: farmer.mobile,
      agronomistId: farmer.agronomist?._id ?? "",
      visitDate: toInputDate(farmer.visitDate ?? null),
    });
    setEditLocation(locationOf(farmer));
    setEditCoords(latLngOf(farmer.location));
    setEditEnquiry(enquiryOf(farmer.enquiry));
    setEnquiryError(null);
    setCropForm({ name: "", variety: "", farmingType: "contract", dop: "", area: "" });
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
      // Always, the saved number included: a farmer kept on 9000000017 has it
      // corrected before anything else saves (the server refuses too). Not for
      // a masked number ("+91 87*****635"): this role cannot see or change it.
      mobile: farmer && !isMaskedPhone(farmer.mobile) ? mobileError(editForm.mobile) : null,
      area: cropForm.name ? numberError(cropForm.area, { required: false, label: "area (acres)", max: 10000 }) : null,
      // A new crop needs its planting date - the server refuses one without.
      dop: cropForm.name && !cropForm.dop && `Please enter the date of planting (D.O.P) for ${cropForm.name}.`,
      coords: latLngError(editCoords),
    });
    // An enquiry left as it was is not re-saved; a changed one must be complete,
    // as it must be when the app onboards a farmer.
    const enquiryEdited = !!farmer && enquiryChanged(editEnquiry, enquiryOf(farmer.enquiry));
    const enquiryGap = enquiryEdited ? enquiryMissing(editEnquiry) : null;
    setEnquiryError(enquiryGap);
    if (!ok || enquiryGap || !farmer) {
      if (ok && enquiryGap) document.getElementById("edit-farmer-enquiry")?.scrollIntoView({ behavior: "smooth", block: "center" });
      return;
    }
    setSaving(true);
    setFormError(null);
    try {
      // Only what changed is sent, so saving cannot clear what was not touched.
      const body: Parameters<typeof api.updateFarmer>[1] = {};
      if (editForm.name !== farmer.name) body.name = editForm.name;
      if (editForm.mobile !== farmer.mobile) body.mobile = editForm.mobile;
      const before = locationOf(farmer);
      if ((Object.keys(before) as (keyof FarmLocation)[]).some((k) => editLocation[k] !== before[k])) {
        body.farmAddress = editLocation;
      }
      // Compared as numbers, so "11.90" for a saved 11.9 is not a change.
      const pointBefore = latLngValue(latLngOf(farmer.location));
      const pointNow = latLngValue(editCoords);
      if (pointNow.latitude !== pointBefore.latitude || pointNow.longitude !== pointBefore.longitude) {
        body.location = pointNow;
      }
      if (enquiryEdited) body.enquiry = editEnquiry;
      const agronomistChanged = editForm.agronomistId !== (farmer.agronomist?._id ?? "");
      const visitChanged = editForm.visitDate !== toInputDate(farmer.visitDate ?? null);
      // A visit day goes with an agronomist: set with the assignment when that
      // changes, otherwise on its own.
      if (!agronomistChanged && visitChanged && editForm.agronomistId) body.visitDate = editForm.visitDate || null;

      if (Object.keys(body).length) {
        const updated = await api.updateFarmer(id, body);
        setFarmer((f) =>
          f
            ? {
                ...f,
                name: updated.name,
                mobile: updated.mobile,
                farmAddress: updated.farmAddress,
                location: updated.location,
                enquiry: updated.enquiry,
                visitDate: updated.visitDate,
              }
            : f
        );
      }
      if (agronomistChanged) {
        const updated = await api.assignAgronomist(
          id,
          editForm.agronomistId || null,
          editForm.agronomistId ? editForm.visitDate || null : undefined
        );
        setFarmer((f) => (f ? { ...f, agronomist: updated.agronomist, visitDate: updated.visitDate } : f));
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
          farmingType: cropForm.farmingType,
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
  // Who promised the follow-up: the visit that set this date (visits are newest
  // first), else the latest visit that set any follow-up.
  const followUpBy = (() => {
    if (!followUp) return null;
    const exact = visits.find((v) => v.nextFollowUpAt && new Date(v.nextFollowUpAt).getTime() === followUp.getTime());
    const v = exact ?? visits.find((x) => x.nextFollowUpAt);
    return v?.agronomist?.name ?? null;
  })();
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
  // The mapped area of the drawn boundary, beside the recorded acres.
  const boundaryAcres = geofence.length >= 3 ? polygonAcres(geofence) : null;

  const TABS: { value: DetailTab; label: string; count?: number; icon?: LucideIcon }[] = [
    { value: "crops", label: "Crops", count: crops.length },
    { value: "visits", label: "Visits", count: visits.length },
    { value: "purchases", label: "Purchases", count: sales.length + orders.length },
    { value: "verifications", label: "Verifications", count: verifications.length },
    { value: "photos", label: "Photos", count: productPhotos.length },
  ];

  return (
    // Row 1: who the farmer is, beside their farm on the map. Row 2: their
    // work, by tab, the full width. One page that scrolls - and every fact
    // appears once. A grid, not a column, so the screen-fill rule for tables
    // (globals.css) stops here and the Purchases table cannot squash the page.
    <div className="grid gap-4">
      <div className="grid items-stretch gap-4 xl:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)]">
        {/* ---- Profile ---- */}
        <section className="overflow-hidden rounded-2xl border border-zinc-200 bg-white shadow-sm dark:border-zinc-800 dark:bg-zinc-950">
          <div className="relative overflow-hidden bg-gradient-to-br from-brand-500 via-brand-600 to-brand-800 p-4 text-white sm:p-5">
            <div className="pointer-events-none absolute -right-14 -top-16 h-52 w-52 rounded-full border-[26px] border-white/10" aria-hidden />
            <div
              className="pointer-events-none absolute inset-0 opacity-[0.07]"
              style={{ backgroundImage: "radial-gradient(#fff 1px, transparent 1px)", backgroundSize: "14px 14px" }}
              aria-hidden
            />
            <div className="relative flex items-start gap-4">
              {farmer.photoUrl ? (
                <PhotoThumb
                  url={farmer.photoUrl}
                  caption={farmer.name}
                  alt={farmer.name}
                  className="h-20 w-20 shrink-0 rounded-2xl object-cover shadow-lg ring-4 ring-white/25"
                />
              ) : (
                <div className="flex h-20 w-20 shrink-0 items-center justify-center rounded-2xl bg-white/20 text-2xl font-bold shadow-lg ring-4 ring-white/25">
                  {initials(farmer.name)}
                </div>
              )}
              <div className="min-w-0 flex-1">
                <h1 className="truncate text-2xl font-bold leading-tight tracking-tight" title={farmer.name}>
                  {farmer.name}
                </h1>
                <div className="mt-1 flex items-center gap-1 text-sm text-white/85">
                  <MapPin size={14} className="shrink-0" />
                  <span className="truncate" title={[place, addr.state].filter(Boolean).join(", ")}>
                    {[place, addr.state].filter(Boolean).join(", ") || "Village not recorded"}
                  </span>
                </div>
                <div className="mt-2 flex flex-wrap gap-1.5 text-[11px] font-semibold">
                  {crops.length > 0 && (
                    <span className="rounded-full bg-white/20 px-2 py-0.5">{contract ? "Contract farming" : "Regular farming"}</span>
                  )}
                  {[...new Set(crops.map((c) => c.name))].map((c) => (
                    <span key={c} className="inline-flex items-center gap-1 rounded-full bg-white/20 px-2 py-0.5">
                      <Sprout size={11} /> {c}
                    </span>
                  ))}
                  {followUpOverdue && <span className="rounded-full bg-red-500 px-2 py-0.5">Follow-up overdue</span>}
                </div>
              </div>
              {perm.edit && (
                <button
                  onClick={openEdit}
                  className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-white/15 px-2.5 py-1.5 text-xs font-semibold ring-1 ring-white/30 hover:bg-white/25"
                >
                  <Pencil size={13} /> Edit
                </button>
              )}
            </div>

            {/* Actions: the number lives on the Call button, not in a row of its own. */}
            <div className="relative mt-4 grid gap-2 sm:grid-cols-3">
              <a
                href={telHref(farmer.mobile)}
                className="inline-flex items-center justify-center gap-2 rounded-xl bg-white px-3 py-2.5 text-sm font-semibold text-brand-700 shadow-sm hover:bg-brand-50"
              >
                <Phone size={15} /> <span className="tabular-nums">{farmer.mobile}</span>
              </a>
              {mapsUrl ? (
                <a
                  href={mapsUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center justify-center gap-2 rounded-xl bg-white/15 px-3 py-2.5 text-sm font-semibold ring-1 ring-white/30 hover:bg-white/25"
                >
                  <Navigation size={15} /> Directions
                </a>
              ) : (
                <span className="inline-flex cursor-not-allowed items-center justify-center gap-2 rounded-xl bg-white/10 px-3 py-2.5 text-sm text-white/60 ring-1 ring-white/15">
                  <Navigation size={15} /> No location
                </span>
              )}
              {/* Crop Growth is granted on its own (Roles & Access). */}
              {cropGrowth.view && (
                <Link
                  href={`/satellite?farmer=${id}`}
                  className="inline-flex items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-emerald-500 to-teal-600 px-3 py-2.5 text-sm font-semibold shadow-sm ring-1 ring-white/20 hover:brightness-110"
                >
                  <Satellite size={15} /> Crop growth
                </Link>
              )}
            </div>
          </div>

          {/* Figures the tabs do not already show: land, money spent, when last seen, when next due. */}
          <div className="grid grid-cols-2 divide-zinc-100 border-b border-zinc-100 sm:grid-cols-4 sm:divide-x dark:divide-zinc-800 dark:border-zinc-800">
            <Figure icon={Ruler} label="Land" value={acres ? `${+acres.toFixed(2)} ac` : "—"} sub={acres ? "Recorded area" : "No area recorded"} />
            <Figure
              icon={IndianRupee}
              label="Purchases"
              value={sales.length ? money(salesTotal) : "—"}
              sub={sales.length ? `${sales.length} bill${sales.length === 1 ? "" : "s"}` : "Nothing bought yet"}
            />
            <Figure
              icon={Footprints}
              label="Last visit"
              value={lastVisit ? fmtDate(lastVisit) : "—"}
              sub={lastVisit ? (visits.length ? `${visits.length} visit${visits.length === 1 ? "" : "s"} in all` : "Visited") : "Never visited"}
              by={lastVisit ? visits[0]?.agronomist?.name : null}
            />
            <Figure
              icon={CalendarClock}
              label="Next follow-up"
              value={followUp ? fmtDate(farmer.nextFollowUpAt ?? null) : "—"}
              sub={followUp ? farmer.followUpNote || "No reason recorded" : "None planned"}
              by={followUp ? followUpBy : null}
              alert={followUpOverdue}
            />
          </div>

          {/* Who looks after them, and how they came in. */}
          <div className="grid gap-4 p-4 sm:grid-cols-2">
            <div className="min-w-0">
              <div className="mb-2 flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-zinc-500">
                <UserCog size={13} /> Agronomist
              </div>
              {farmer.agronomist ? (
                <div className="flex items-center gap-3">
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-brand-100 text-sm font-bold text-brand-700 dark:bg-brand-950 dark:text-brand-300">
                    {initials(farmer.agronomist.name)}
                  </div>
                  <div className="min-w-0">
                    <div className="truncate font-semibold">{farmer.agronomist.name}</div>
                    <a href={telHref(farmer.agronomist.mobile)} className="text-sm tabular-nums text-zinc-500 hover:text-brand-600">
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
                  className="mt-2.5 w-full rounded-lg border border-zinc-300 bg-transparent px-3 py-2 text-sm disabled:opacity-60 dark:border-zinc-700"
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
            </div>

            <div className="min-w-0">
              <div className="mb-2 flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-zinc-500">
                <ClipboardCheck size={13} /> Record
              </div>
              <dl className="space-y-1.5 text-sm">
                <div className="flex justify-between gap-3">
                  <dt className="text-zinc-500">Registered</dt>
                  <dd className="text-right font-medium">{fmtDate(farmer.createdAt)}</dd>
                </div>
                <div className="flex justify-between gap-3">
                  <dt className="text-zinc-500">Onboarded by</dt>
                  <dd className="truncate text-right font-medium">{farmer.onboardedBy?.name ?? "The office"}</dd>
                </div>
                <div className="flex justify-between gap-3">
                  <dt className="text-zinc-500">FPO</dt>
                  <dd className={`truncate text-right ${farmer.fpo ? "font-medium" : "text-zinc-400"}`}>{farmer.fpo?.name ?? "None"}</dd>
                </div>
              </dl>
              {farmer.skippedAt && (
                <div className="mt-2.5 flex items-start gap-2 rounded-lg bg-amber-50 p-2 text-xs text-amber-800 dark:bg-amber-950/30 dark:text-amber-300">
                  <Ban size={14} className="mt-0.5 shrink-0" />
                  <span>
                    <b>No visit needed</b> · {fmtDate(farmer.skippedAt)} — {farmer.skipReason || "no reason recorded"}
                  </span>
                </div>
              )}
            </div>
          </div>

          {/* The conversation recorded while this farmer was being onboarded. */}
          {farmer.onboardingAudioUrl ? (
            <div className="border-t border-zinc-100 px-4 py-3 dark:border-zinc-800">
              <div className="mb-2 flex flex-wrap items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-zinc-500">
                <Mic size={13} /> Onboarding recording
                <span className="font-normal normal-case text-zinc-400">
                  {farmer.onboardingAudioAt ? fmtDate(farmer.onboardingAudioAt) : "at registration"}
                  {farmer.onboardingAudioSeconds
                    ? ` · ${Math.floor(farmer.onboardingAudioSeconds / 60)}m ${farmer.onboardingAudioSeconds % 60}s`
                    : ""}
                </span>
              </div>
              <AudioPlayer src={farmer.onboardingAudioUrl} fallbackSeconds={farmer.onboardingAudioSeconds ?? 0} title={farmer.name} subtitle="Onboarding recording" transcript={{ kind: "onboarding", id: farmer._id }} />
            </div>
          ) : null}
        </section>

        {/* ---- The farm on the map ---- */}
        <section className="flex min-h-[22rem] flex-col overflow-hidden rounded-2xl border border-zinc-200 bg-white shadow-sm dark:border-zinc-800 dark:bg-zinc-950">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-100 px-4 py-3 dark:border-zinc-800">
            <h3 className="flex items-center gap-2.5 text-[15px] font-semibold">
              <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-gradient-to-br from-emerald-500 to-teal-700 text-white">
                <MapIcon size={16} />
              </span>
              Farm boundary
            </h3>
            <div className="flex flex-wrap gap-1.5 text-[11px] font-semibold">
              {geofence.length >= 3 ? (
                <>
                  <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300">
                    {boundaryAcres != null ? `${boundaryAcres.toFixed(2)} ac mapped` : "Mapped"}
                  </span>
                  <span className="rounded-full bg-zinc-100 px-2 py-0.5 text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300">
                    {geofence.length} corners
                  </span>
                </>
              ) : (
                <span className="rounded-full bg-zinc-100 px-2 py-0.5 text-zinc-500 dark:bg-zinc-800">Not drawn</span>
              )}
            </div>
          </div>
          {geofence.length >= 3 ? (
            <iframe title="Farm boundary" srcDoc={geofenceMapHtml(geofence)} className="block min-h-[18rem] w-full flex-1" sandbox="allow-scripts" />
          ) : (
            <div className="flex flex-1 flex-col items-center justify-center gap-2 bg-zinc-50 px-6 py-10 text-center text-sm text-zinc-500 dark:bg-zinc-900/40">
              <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-white shadow-sm dark:bg-zinc-900">
                <MapIcon size={22} className="text-zinc-400" />
              </span>
              <b className="text-zinc-700 dark:text-zinc-200">No boundary drawn yet</b>
              The field agent draws it in the app by walking the farm&apos;s corners.
            </div>
          )}
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-zinc-100 px-4 py-2.5 text-xs text-zinc-500 dark:border-zinc-800">
            <span className="tabular-nums">
              {hasLoc
                ? `GPS ${farmer.location.latitude!.toFixed(5)}, ${farmer.location.longitude!.toFixed(5)}`
                : geofence.length
                  ? `Centre ${(geofence.reduce((s, p) => s + p.latitude, 0) / geofence.length).toFixed(5)}, ${(geofence.reduce((s, p) => s + p.longitude, 0) / geofence.length).toFixed(5)}`
                  : "No GPS location"}
            </span>
            {mapsUrl ? (
              <a href={mapsUrl} target="_blank" rel="noreferrer" className="font-semibold text-brand-700 hover:underline dark:text-brand-300">
                Open in Google Maps ↗
              </a>
            ) : null}
          </div>
        </section>
      </div>

      {/* ---- Row 2: the farmer's work, by tab, full width ---- */}
      <div className="grid overflow-hidden rounded-2xl border border-zinc-200 bg-white shadow-sm dark:border-zinc-800 dark:bg-zinc-950">
          <div
            role="tablist"
            className="scroll-thin flex gap-1 overflow-x-auto border-b border-zinc-200 bg-white p-2 dark:border-zinc-800 dark:bg-zinc-950"
          >
            {TABS.map((t) => {
              const on = tab === t.value;
              return (
                <button
                  key={t.value}
                  role="tab"
                  aria-selected={on}
                  onClick={() => openTab(t.value)}
                  className={`inline-flex shrink-0 items-center gap-2 whitespace-nowrap rounded-xl px-3.5 py-2 text-sm font-medium transition ${
                    on
                      ? "bg-brand-500 text-white shadow-sm shadow-brand-500/30"
                      : "text-zinc-600 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-900"
                  }`}
                >
                  {t.icon ? <t.icon size={15} className="shrink-0" /> : null}
                  {t.label}
                  {t.count != null ? (
                    <span
                      className={`rounded-full px-1.5 text-[11px] tabular-nums ${
                        on ? "bg-white/25" : "bg-zinc-100 text-zinc-500 dark:bg-zinc-800"
                      }`}
                    >
                      {t.count}
                    </span>
                  ) : null}
                </button>
              );
            })}
          </div>
        <div className="grid gap-4 bg-zinc-50/70 p-3 sm:p-4 dark:bg-zinc-900/30">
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
          <div className="grid gap-4 lg:grid-cols-2 2xl:grid-cols-3">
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
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4 2xl:grid-cols-6">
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
            className="modal-panel border border-zinc-200 p-4 sm:max-w-3xl sm:p-6 dark:border-zinc-800"
          >
            <div className="mb-5 flex items-center justify-between gap-3">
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
              {/* Two columns, laid out like Add farmer. */}
              <div className="grid grid-cols-1 gap-x-4 gap-y-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-sm text-zinc-500">
                    Name <Req />
                  </label>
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

                <div>
                <label className="mb-1 block text-sm text-zinc-500">
                  Mobile number <Req />
                </label>
                <input
                  value={editForm.mobile}
                  // Masked ("+91 87*****635") for roles that may not see it: shown, not editable.
                  readOnly={isMaskedPhone(farmer?.mobile)}
                  title={isMaskedPhone(farmer?.mobile) ? MASKED_FIELD_HINT : undefined}
                  onChange={(e) => {
                    setEditForm((f) => ({ ...f, mobile: asMobile(e.target.value) }));
                    clear("mobile");
                  }}
                  onBlur={() => setMobileBlurred(true)}
                  inputMode="numeric"
                  maxLength={MOBILE_DIGITS}
                  placeholder="10-digit mobile number"
                  aria-invalid={!!errors.mobile}
                  className={"w-full rounded-lg border border-zinc-300 bg-transparent px-3 py-2 text-sm dark:border-zinc-700" + red(errors.mobile || (!isMaskedPhone(farmer?.mobile) && mobileHint(editForm.mobile, mobileBlurred || editForm.mobile === farmer?.mobile)))}
                />
                <FieldError
                  // Shown as soon as the form opens when the saved number is not valid.
                  message={errors.mobile ?? (isMaskedPhone(farmer?.mobile) ? null : mobileHint(editForm.mobile, mobileBlurred || editForm.mobile === farmer?.mobile))}
                />
                <p className="mt-1 text-xs text-amber-600">
                  The mobile number is how this farmer signs into the app — changing it changes their
                  login.
                </p>
                </div>

                <div>
                  <label className="mb-1 block text-sm text-zinc-500">Assign agronomist</label>
                  <Select
                    value={editForm.agronomistId}
                    onChange={(e) =>
                      // No agronomist, no visit to book.
                      setEditForm((f) => ({ ...f, agronomistId: e.target.value, visitDate: e.target.value ? f.visitDate : "" }))
                    }
                    className="w-full rounded-lg border border-zinc-300 bg-transparent px-3 py-2 text-sm dark:border-zinc-700"
                  >
                    <option value="">— Unassigned —</option>
                    {agronomists.map((a) => (
                      <option key={a._id} value={a._id}>
                        {a.name} ({a.mobile})
                      </option>
                    ))}
                  </Select>
                </div>

                {/* Only with an agronomist: a visit day with nobody to visit means nothing. */}
                {editForm.agronomistId ? (
                  <div>
                    <label className="mb-1 block text-sm text-zinc-500">Visit by</label>
                    <input
                      type="date"
                      value={editForm.visitDate}
                      onChange={(e) => setEditForm((f) => ({ ...f, visitDate: e.target.value }))}
                      className="w-full rounded-lg border border-zinc-300 bg-transparent px-3 py-2 text-sm dark:border-zinc-700"
                    />
                    <p className="mt-1 text-xs text-zinc-500">Shows against them in the app under Farm Visits.</p>
                  </div>
                ) : (
                  <div className="hidden sm:block" />
                )}
              </div>

              <div className="mt-5 border-t border-zinc-100 pt-4 dark:border-zinc-800">
                <p className="text-sm font-medium">Farm location</p>
                <p className="mb-3 text-xs text-zinc-500">
                  Saved as a correction: a farm boundary drawn later no longer replaces it.
                </p>
                <FarmLocationPicker value={editLocation} onChange={setEditLocation} />
                <div className="mt-3">
                  <LatLngFields
                    value={editCoords}
                    onChange={(next) => {
                      setEditCoords(next);
                      clear("coords");
                    }}
                    error={errors.coords}
                  />
                </div>
              </div>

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
                    {/* As on Add farmer: a contract crop is worked to a Package
                        of Practices counted from the D.O.P, a regular one is not. */}
                    <label className="mb-1 block text-sm text-zinc-500">Farming type</label>
                    <Select
                      value={cropForm.farmingType}
                      onChange={(e) => setCropForm((f) => ({ ...f, farmingType: e.target.value }))}
                      className="mb-3 w-full rounded-lg border border-zinc-300 bg-transparent px-3 py-2 text-sm dark:border-zinc-700"
                    >
                      <option value="contract">Contract farming</option>
                      <option value="regular">Regular farming</option>
                    </Select>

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
                          Date of planting (D.O.P) <Req />
                        </label>
                        <input
                          type="date"
                          // No upper limit: a planned planting can be booked ahead.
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

            {/* The same questions as Add farmer and the app's onboarding. */}
            {perm.edit && (
              <div id="edit-farmer-enquiry" className="mt-5 border-t border-zinc-100 pt-4 dark:border-zinc-800">
                <p className="text-sm font-medium">
                  Enquiry <Req />
                </p>
                <p className="mb-3 text-xs text-zinc-500">
                  What the farmer is interested in. A changed answer is saved to their enquiry history, and
                  every &quot;Yes&quot; reaches the team handling it on the Enquiries page.
                </p>
                <EnquiryFields
                  value={editEnquiry}
                  onChange={(next) => {
                    setEditEnquiry(next);
                    setEnquiryError(null);
                  }}
                  required
                  error={enquiryError}
                />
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
