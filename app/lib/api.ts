import { track } from "./loading";

export const API_URL = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:5000";

// Where the farm is, reverse-geocoded from the centre of the farmer's boundary by the backend.
// Empty strings mean "no boundary drawn yet" or "geocoder couldn't place it".
export type FarmAddress = {
  village?: string;
  taluk?: string;
  district?: string;
  state?: string;
  geocodedAt?: string | null;
};

/**
 * A place found by name in the same geocoder that names a farm when its
 * boundary is drawn, so a picked result is spelled the way a boundary would be.
 */
export type PlaceHit = {
  /** The full name, so the right one is recognisable by its surroundings. */
  label: string;
  latitude: number;
  longitude: number;
  village: string;
  taluk: string;
  district: string;
  state: string;
};

export type Person = {
  _id: string;
  name: string;
  mobile: string;
  /** "agronomist" | "senior_agronomist" | "farmer". Sent on the agronomist list. */
  role?: string;
  /**
   * The taluk an agronomist works out of — it decides how their sales are
   * numbered. Populated on the agronomist list; absent until the office maps
   * them. Agronomists only.
   */
  region?: { _id: string; district: string; taluk: string; code: string } | null;
  location: { latitude: number | null; longitude: number | null };
  geofence?: { latitude: number; longitude: number }[]; // farm-boundary polygon
  farmAddress?: FarmAddress;
  agronomist?: { _id: string; name: string; mobile: string } | null;
  /** The agronomist who registered this farmer. Null = added from the dashboard. */
  onboardedBy?: { _id: string; name: string; mobile: string } | null;
  /**
   * The FPO this farmer belongs to, chosen at onboarding from the FPOs
   * agronomists have registered. Null when none was recorded. Farmers only.
   */
  fpo?: { _id: string; name: string; mobile: string } | null;
  /**
   * The day we want this farmer visited. Shows against them in the app's
   * Dashboard tab under Farm Visits. Null when no date was set. Farmers only.
   */
  visitDate?: string | null;
  /** The latest call to this farmer, by anyone (farmers list). */
  lastCall?: LastCall | null;
  /** The farmer's enquiry answers (Add / Edit farmer, the app's onboarding). Farmers only. */
  enquiry?: Partial<EnquiryAnswers> | null;
  /**
   * What the field agent decided about this farmer on their last visit.
   *
   * `nextFollowUpAt` is when they said they would come back, and is cleared by
   * the next visit — so a date sitting here is work still owed. `skippedAt` is
   * the opposite: the agent looked at the row and decided no trip was needed,
   * and `skipReason` is why. Farmers only.
   */
  nextFollowUpAt?: string | null;
  followUpNote?: string;
  skippedAt?: string | null;
  skipReason?: string;
  /**
   * When a follow-up that was actually owed got done. Only set if a date was
   * pending when the visit was marked, so it means "came back as promised"
   * rather than merely "was visited at some point".
   */
  lastFollowUpDoneAt?: string | null;
  /** When this farmer was last visited, follow-up or not. */
  lastVisitedAt?: string | null;
  createdAt: string;
  /** Corners in the farm boundary; 0 when none drawn yet. Farmers only. */
  geofenceCount?: number;
  /** Crops this farmer has added. Farmers only. */
  cropCount?: number;
  /**
   * Total land across this farmer's crops, in acres. Farmers only.
   *
   * Zero means no area was recorded, which is not the same as having no crops —
   * `cropCount` is what says that.
   */
  acres?: number;
  /** Each crop's name and planting date (D.O.P, null when not set), oldest first. Farmers only. */
  plantings?: { name: string; dop: string | null }[];
  /** Farmers this agronomist registered themselves. Agronomists only. */
  onboardedCount?: number;
  /** Farmers handed to them — added from the dashboard or reassigned. Agronomists only. */
  assignedCount?: number;
  /** Photo taken at onboarding. Empty when none was captured. Farmers only. */
  photoUrl?: string;
  /** The conversation recorded while this farmer was onboarded. Farmers only. */
  onboardingAudioUrl?: string;
  onboardingAudioAt?: string | null;
  onboardingAudioSeconds?: number;
};

/** A farmer is only fully set up once they have an agronomist, a farm boundary
 *  and at least one crop. Returns the human-readable list of what is missing. */
export function missingDetails(p: Person): string[] {
  const missing: string[] = [];
  if (!p.agronomist) missing.push("no agronomist");
  if ((p.geofenceCount ?? 0) < 3) missing.push("no farm boundary");
  if ((p.cropCount ?? 0) < 1) missing.push("no crop");
  return missing;
}

export type PopStep = {
  day: [number, number];
  category: string;
  operation: string;
  details: string;
  products?: string[]; // product IDs used on this step/day
};

export type Practice = {
  _id: string;
  crop: string;
  key: string;
  durationDays: number;
  steps: PopStep[];
};

/**
 * One pack size of a product with its own price — the 500 ml, 1 L and 5 L of
 * the same pesticide. `label` is a name, not a quantity: nothing is computed
 * from it.
 */
export type ProductVariant = { _id: string; label: string; price: number };

export type Product = {
  _id: string;
  name: string;
  description: string;
  /** Price and unit when sold in one size; ignored once `variants` has entries. */
  price: number;
  unit: string;
  /** The pack sizes this product comes in. Empty = sold in one size only. */
  variants: ProductVariant[];
  imageUrl: string;
  /** Whether a field sale of it splits out 5% GST. Off unless the office turns it on. */
  gstEnabled?: boolean;
  crops: string[]; // crop names this product is mapped to; empty = all crops
  dayStart: number | null; // usage window in days from planting
  dayEnd: number | null;
  createdAt: string;
};

/**
 * A dashboard account's role: a key from the Roles page (the server's cf_roles
 * table). Built in: super_admin, admin, sales_manager, sales_support,
 * stock_incharge, telecaller - and any role added since.
 */
export type AdminRole = string;
/** The colours a role's chip can take. */
export type RoleColor = "brand" | "zinc" | "blue" | "teal" | "indigo" | "pink" | "amber" | "emerald" | "violet" | "red";
export type Admin = {
  _id: string;
  name: string;
  mobile: string;
  role?: AdminRole;
  /** The role's name and colour, as set on the Roles page. */
  roleLabel?: string;
  roleColor?: RoleColor;
  /** The modules this account's role may open - sent with the signed-in account only. */
  modules?: string[];
  /** What the role may do in each module - sent with the signed-in account only. */
  permissions?: Permissions;
  createdAt?: string;
};

/** Settings > Daily report on WhatsApp. `time` is HH:MM in India time. */
export type WhatsappReportSettings = {
  enabled: boolean;
  time: string;
  /** The PDF's colour: one of the dashboard accents. Absent on an older backend. */
  accent?: string;
  recipients: { name: string; mobile: string }[];
};

export type WhatsappReportSend = {
  id: string;
  day: string;
  test: boolean;
  to: string;
  name: string;
  status: "pending" | "sending" | "sent" | "failed" | "skipped";
  attempts: number;
  error: string;
  sentAt: string | null;
  createdAt: string;
};

export type WhatsappReportInfo = {
  settings: WhatsappReportSettings;
  recent: WhatsappReportSend[];
  status: { live: boolean; configured: boolean; template: string; testTo: string | null; blocked: string | null };
};

/** What a role may do in a module. */
export type PermAction = "view" | "add" | "edit" | "delete";
/** Module -> the actions allowed in it. A module missing here cannot be opened. */
export type Permissions = Record<string, PermAction[]>;

/** Where a lead or farmer came from (the Source column on the Leads page). */
export type LeadSource = "digital_marketing" | "field_marketing" | "field_sales" | "markhet";
export const LEAD_SOURCES: { value: LeadSource; label: string }[] = [
  { value: "digital_marketing", label: "Digital Marketing" },
  { value: "field_marketing", label: "Field Marketing" },
  { value: "field_sales", label: "Field Sales" },
  { value: "markhet", label: "Markhet" },
];

/**
 * A row of the Leads page: a lead from markhet_leads (kind "lead"), a
 * farmer (kind "farmer", _id is the farmer's id) or a Meta Ads lead (kind
 * "meta", source always Digital Marketing, _id as on the Meta Ads page:
 * "wa:<number>", "ig:<id>", "fb:<id>" or "inbox:<name>").
 */
export type Lead = {
  _id: string;
  kind: "lead" | "farmer" | "meta";
  source: LeadSource;
  village: string;
  taluk: string;
  district: string;
  latitude: number | null;
  longitude: number | null;
  actualLatitude: number | null;
  actualLongitude: number | null;
  verified: boolean;
  userId: string | null;
  createdAt: string;
  importedAt: string;
  /** Who to call (from cf_lead_contacts); blank until a contact is matched. */
  name?: string;
  phone?: string;
  /** True when the server sent the number masked (roles without Phone numbers access). */
  phoneMasked?: boolean;
  /** False for a lead without a number, or with mock (test) data. */
  callable?: boolean;
  lastCall?: LastCall | null;
};

/** The latest call to a lead / farmer, by anyone: shown as "Called by" in the lists. */
export type LastCall = {
  at: string;
  status: TeleCallStatus;
  outcome?: TeleOutcome | null;
  /** Who made it (any telecaller, not only you). */
  by?: string;
  byId?: string | null;
};

export type TeleCallStatus = "initiated" | "ringing" | "in_progress" | "completed" | "no_answer" | "busy" | "failed" | "canceled";
/** The call's status: No issues, Follow-up (call again on a date) or Feedback. */
export type TeleOutcome = "no_issues" | "follow_up" | "feedback";
export type Satisfaction = "satisfied" | "not_satisfied";

/** One telecaller call to a lead, with what the telecaller noted. */
/** A farmer registered at a meetup from the app, as Telecalling lists them. */
export type TeleMeetupFarmer = {
  _id: string;
  name: string;
  /** Masked ("98******10") unless this role may see numbers. */
  mobile: string;
  phoneMasked: boolean;
  village: string;
  taluk: string;
  district: string;
  acres: number | null;
  /** Who from the team has been in touch with them, from the records. */
  touchPoints: TouchPoint[];
  meetup: { _id: string; name: string; meetupDate: string | null };
  /** The field executive who registered them in the app. */
  recordedBy: { _id: string; name: string } | null;
  createdAt: string;
  lastCall: (LastCall & { _id: string; outcome: TeleOutcome | null; followUpAt: string | null }) | null;
};

export type TeleMeetupFarmersPage = {
  items: TeleMeetupFarmer[];
  total: number;
  page: number;
  limit: number;
  /** Meetups that have farmers, for the filter. */
  meetups: { _id: string; name: string; meetupDate: string | null; farmers: number }[];
  calling: { configured: boolean; missing: string[] };
};

export type CallDirection = "inbound" | "outbound";
export type TeleCall = {
  _id: string;
  /**
   * 'enquiry': not a call but a farmer's enquiry at Follow-up, listed in the
   * Follow-up tab with the calls (farmerId, followUpAt/Note, departments set;
   * telecallerName is who asked for it). Absent on an older backend = 'call'.
   */
  kind?: "call" | "enquiry";
  /** inbound: the farmer called our Exotel number (toPhone is still theirs). Absent on an older backend = outbound. */
  direction?: CallDirection;
  /** Enquiry follow-ups: the departments the farmer asked about. */
  departments?: string[];
  leadId: string | null;
  /** Set instead of leadId for a call to a farmer registered at a meetup. */
  meetupFarmerId?: string | null;
  leadName: string;
  toPhone: string;
  telecallerId: string | null;
  telecallerName: string;
  status: TeleCallStatus;
  durationSec: number;
  hasRecording: boolean;
  startedAt: string;
  endedAt: string | null;
  outcome: TeleOutcome | null;
  feedback: string;
  rating: number | null;
  satisfaction: Satisfaction | null;
  followUpAt: string | null;
  followUpNote: string;
  /** The field executive a follow-up was handed to (their app's Farm Visits), and the farmer record. */
  assignedToId?: string | null;
  assignedToName?: string;
  farmerId?: string | null;
  feedbackAt: string | null;
  isMock: boolean;
  /** Exotel's CallSid, and the telecaller's number that was rung. */
  providerCallId: string;
  fromPhone: string;
  village: string | null;
  taluk: string | null;
  district: string | null;
};

export type TeleCallTab = "recent" | "followup" | "feedback";
export type TeleCallsPage = {
  tab: TeleCallTab;
  items: TeleCall[];
  total: number;
  counts: Record<TeleCallTab, number>;
  /** Of the calls in Recent. Missing on an older backend. */
  directions?: { incoming: number; missed: number; outgoing: number };
  followUps: { overdue: number; today: number };
  /** Every district / taluk / village the calls reach, for the filters. */
  places?: LeadPlace[];
  /** Everyone who has made a call, for the Telecaller filter. Missing on an older backend. */
  telecallers?: { _id: string; name: string }[];
  page: number;
  limit: number;
  calling: { configured: boolean; missing: string[] };
};

/** One place a lead sits in (markhet_leads), for location filters. */
export type LeadPlace = { district: string | null; taluk: string | null; village: string | null };

/** The location filter sent with the call / feedback lists. */
export type PlaceFilter = { district?: string; taluk?: string; village?: string };

export type FeedbacksPage = {
  items: TeleCall[];
  total: number;
  page: number;
  limit: number;
  /** Every district / taluk / village the feedback covers, for the filters. */
  places?: LeadPlace[];
  summary: { total: number; avgRating: number | null; satisfied: number; notSatisfied: number };
};

export type TeleFeedbackInput = {
  outcome: TeleOutcome | null;
  feedback: string;
  rating: number | null;
  satisfaction: Satisfaction | null;
  followUpAt: string | null;
  followUpNote: string;
  /**
   * Follow-up only: the field executive to hand it to - assigned in their
   * app's Farm Visits with a push. "" = nobody; left out = unchanged.
   */
  executiveId?: string;
};

/** Who a follow-up's Field executive dropdown starts on, and why. */
export type ExecutiveSuggestion = {
  executiveId: string;
  /** "assigned" (given before), "onboarded" (who onboarded the farmer), "agronomist" (their current one), "" (none). */
  reason: "assigned" | "onboarded" | "agronomist" | "";
  /** Our farmer with the lead's phone, if there is one. */
  farmer: {
    _id: string;
    name: string;
    deleted: boolean;
    onboardedBy: { _id: string; name: string } | null;
    agronomist: { _id: string; name: string } | null;
  } | null;
  /** The phone belongs to staff, not a farmer: cannot be assigned. */
  blocked: boolean;
};

export type LeadsPage = {
  /** False where markhet_leads does not exist (the dev database). */
  available: boolean;
  items: Lead[];
  total: number;
  page: number;
  limit: number;
  /** Every district with its taluks and lead count, for the filters. */
  places: { district: string; taluks: string[]; n: number }[];
  /** Villages within the chosen district / taluk, with lead counts. */
  villages?: { village: string; n: number }[];
  /** Every row, whatever the filters: for the cards. */
  totals: { all: number; leads: number; farmers: number; meta?: number; verified: number; bySource: Record<LeadSource, number> };
};

/** One role on the Roles page. */
export type Role = {
  key: AdminRole;
  label: string;
  description?: string;
  color?: RoleColor;
  modules: string[];
  permissions?: Permissions;
  /** Built in and relied on by the server: cannot be deleted. */
  system?: boolean;
  /** Super admin: always everything, its access cannot be edited. */
  locked?: boolean;
  /** Older name for `locked`. */
  fixed: boolean;
  /** How many dashboard accounts have this role. */
  users?: number;
  createdAt?: string;
};

/** Every role, its label and what it may do (GET /api/admin/roles). */
export type RolesConfig = {
  modules: string[];
  /** Absent on a backend older than per-action access. */
  actions?: PermAction[];
  /** The actions each module offers (view-only modules offer just "view"). */
  moduleActions?: Record<string, PermAction[]>;
  colors?: RoleColor[];
  roles: Role[];
};

export type RoleInput = {
  label?: string;
  description?: string;
  color?: RoleColor;
  permissions?: Permissions;
  /** On create: start with this role's access. */
  copyFrom?: AdminRole;
};

export type CatalogCrop = {
  _id: string;
  name: string;
  imageUrl: string;
  varieties: string[];
  createdAt: string;
};

export type CropProgress = {
  stepIndex: number;
  done: boolean;
  imageUrl: string;
  completedAt: string;
};

export type CropProductProgress = {
  productId: string;
  imageUrl: string;
  completedAt: string;
};

export type CropVerification = {
  day: number;
  dayEnd: number | null;
  kind?: "operation" | "product";
  operation: string;
  status: "done" | "not_done";
  imageUrl: string;
  note: string;
  agronomist: string | null;
  verifiedAt: string;
};

export type Crop = {
  _id: string;
  user: string;
  name: string;
  variety: string;
  /** Only contract crops follow a Package of Practices; a regular crop's dop is just a record. */
  farmingType?: "contract" | "regular";
  dop: string | null;
  quantity: number | null;
  unit: string;
  notes: string;
  progress: CropProgress[];
  productProgress?: CropProductProgress[];
  verifications?: CropVerification[];
  createdAt: string;
};

export type PackageOfPractices = {
  crop: string;
  durationDays: number;
  steps: PopStep[];
};

export type OrderItem = {
  product: string;
  name: string;
  price: number;
  unit: string;
  imageUrl: string;
  qty: number;
};

export type OrderStatus = "pending" | "confirmed" | "delivered" | "cancelled";

export type Order = {
  _id: string;
  user: string;
  farmerName: string;
  farmerMobile: string;
  items: OrderItem[];
  total: number;
  status: OrderStatus;
  createdAt: string;
};

const TOKEN_KEY = "oneroot_admin_token";

export function getToken(): string | null {
  if (typeof window === "undefined") return null;
  return window.localStorage.getItem(TOKEN_KEY);
}
export function setToken(token: string) {
  window.localStorage.setItem(TOKEN_KEY, token);
}
export function clearToken() {
  window.localStorage.removeItem(TOKEN_KEY);
}

// Attach the admin bearer token to every request (backend ignores it on public GETs).
function authHeaders(): Record<string, string> {
  const t = getToken();
  return t ? { Authorization: `Bearer ${t}` } : {};
}

// Every request counts itself into the global loader bar (lib/loading).
function json<T>(path: string, options?: RequestInit): Promise<T> {
  return track(jsonRequest<T>(path, options));
}

async function jsonRequest<T>(path: string, options?: RequestInit): Promise<T> {
  const res = await fetch(`${API_URL}${path}`, {
    headers: { "Content-Type": "application/json", ...authHeaders() },
    cache: "no-store",
    ...options,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error((data as { message?: string })?.message || `Request failed (${res.status})`);
  return onThisBackend(data) as T;
}

/**
 * Points every stored file URL (`<some host>/api/media/<key>`) at the backend
 * this dashboard talks to.
 *
 * A record keeps whatever host saved it: a photo uploaded while the backend ran
 * on a laptop can carry the Render address even though the file sits in the
 * dev bucket, and the other way round. The file is always served by the
 * backend in API_URL - live on Render, local on a laptop, where the backend
 * hands anything not in the dev bucket on to production.
 */
const MEDIA_URL = /^https?:\/\/[^/]+\/api\/media\//;
function onThisBackend(value: unknown): unknown {
  if (typeof value === "string") {
    return MEDIA_URL.test(value) ? value.replace(MEDIA_URL, `${API_URL}/api/media/`) : value;
  }
  if (Array.isArray(value)) return value.map(onThisBackend);
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) out[k] = onThisBackend(v);
    return out;
  }
  return value;
}

// multipart (for image uploads) — do NOT set Content-Type, the browser adds the boundary.
function form<T>(path: string, method: string, body: FormData): Promise<T> {
  return track(formRequest<T>(path, method, body));
}

async function formRequest<T>(path: string, method: string, body: FormData): Promise<T> {
  const res = await fetch(`${API_URL}${path}`, {
    method,
    body,
    headers: authHeaders(),
    cache: "no-store",
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error((data as { message?: string })?.message || `Request failed (${res.status})`);
  return onThisBackend(data) as T;
}

export type CallLog = {
  _id: string;
  agronomist: { _id: string; name: string; mobile: string } | null;
  agronomistMobile?: string;
  farmer: string | null;
  farmerName: string;
  farmerMobile: string;
  provider?: string;
  callUUID?: string;
  status?: string;
  duration?: number;
  recordingUrl?: string;
  calledAt: string;
  createdAt: string;
};

/** One row of a day's work — a farmer registered, met, visited or sold to. */
export type DayReportRow = {
  id: string;
  name: string;
  mobile: string;
  /** The farmer's whole recorded holding, not the area worked that day. */
  acres: number;
  crops: number;
  cropNames: string[];
  at: string | null;
  place?: string;
  notes?: string;
  source?: string;
  cropName?: string;
  total?: number;
  products?: string[];
};

/** A day's work in full: the counts, and the records behind them. */
/** A day's attendance from My Day START / END. */
export type DayAttendance = {
  kind: "tracked" | "no_field";
  reason: string;
  startAt: string;
  endAt: string | null;
  /** Null while the day is still running. */
  workedMinutes: number | null;
  /** Hours needed to count as present. */
  minHours: number;
};

export type DayReport = {
  agent: { name: string; mobile: string; role: string } | null;
  attendance?: DayAttendance | null;
  date: string;
  /** Null until the agent has submitted their report for that day. */
  report: {
    dailyReport: string;
    dailyExpenses: string;
    foodExpense?: number;
    /** ₹ in hand at the end of the day; null before it was asked. */
    cashInHand?: number | null;
    /** Stock held at the end of the day (products and quantities) and its photos; empty before it was asked. */
    stockInHand?: string;
    stockPhotos?: string[];
    meterStart?: number;
    meterEnd?: number;
    totalKm?: number;
    foodBills?: string[];
    expenseBills?: string[];
    expectedExpensesTomorrow: string;
    planOfActionTomorrow: string;
    at: string;
  } | null;
  stats: {
    distanceKm: number;
    trackedMinutes: number;
    sessions: number;
    newFarmers: number;
    oldFarmers: number;
    visits: number;
    sales: number;
    salesTotal: number;
  };
  onboarded: DayReportRow[];
  /**
   * Farmers met today who were NOT registered today — deduplicated, so
   * visiting someone and selling to them is one person met, not two.
   */
  metExisting: DayReportRow[];
  visits: DayReportRow[];
  sales: DayReportRow[];
};

export type DailyReport = {
  _id: string;
  /** That day's attendance; null when none was recorded. */
  attendance?: DayAttendance | null;
  user: { _id: string; name: string; mobile: string } | null;
  userName: string;
  role: string;
  dailyReport: string;
  dailyExpenses: string;
  foodExpense?: number;
  /** ₹ in hand at the end of the day (required in the app); null on older reports. */
  cashInHand?: number | null;
  /** Stock held at the end of the day (required in the app) and its photos; empty on older reports. */
  stockInHand?: string;
  stockPhotos?: string[];
  meterStart?: number;
  meterEnd?: number;
  totalKm?: number;
  foodBills?: string[];
  expenseBills?: string[];
  expectedExpensesTomorrow: string;
  planOfActionTomorrow: string;
  /** Measured at submission — absent on reports filed before tracking existed. */
  stats?: {
    distanceKm: number;
    trackedMinutes: number;
    sessions: number;
    newFarmers: number;
    oldFarmers: number;
    visits: number;
    sales: number;
    salesTotal: number;
  };
  /** The day's audio, START to END, in segments. Admin reads only. */
  sessionAudio?: {
    count: number;
    seconds: number;
    segments: SessionAudioSegment[];
  };
  date: string;
  createdAt: string;
};

/** One segment of a tracked day's audio recording. */
export type SessionAudioSegment = {
  _id: string;
  trackingSession: string;
  seq: number;
  startedAt: string;
  endedAt: string | null;
  seconds: number;
  sizeBytes: number;
  audioUrl: string;
  /** rotate | pause | end | interrupted | recovered */
  endReason: string;
};

export type Visit = {
  _id: string;
  agronomist: { _id: string; name: string; mobile: string } | null;
  /**
   * The farmer, carrying what is currently owed to them.
   *
   * Read from the farmer rather than the visit: the visit records what was
   * promised on the day, but a later visit changes what is actually still due.
   */
  farmer: {
    _id: string;
    name: string;
    mobile: string;
    /** The day the office asked for a visit. Shows under To visit in the app. */
    visitDate?: string | null;
    /** The day the AGENT promised. Shows under Follow up in the app. */
    nextFollowUpAt?: string | null;
    followUpNote?: string;
    lastVisitedAt?: string | null;
    /** Set when someone decided this farmer needs no visit, and why. */
    skippedAt?: string | null;
    skipReason?: string;
  } | null;
  farmerName: string;
  /** Every visit to this farmer's farm, by any agronomist, ever (absent on a random visit). */
  farmerTotalVisits?: number;
  /** How many different agronomists have ever visited this farmer. */
  farmerTotalAgronomists?: number;
  farmPhotoUrl: string;
  farmerPhotoUrl: string;
  location: { latitude: number | null; longitude: number | null };
  notes: string;
  /** What the agent promised at THIS visit, as written on the day. */
  followUpNote?: string;
  nextFollowUpAt?: string | null;
  visitedAt: string;
  createdAt: string;
};

/** GET /api/visits/by-farmer: one farmer's visits in the window, counted on the server. */
export type FarmerVisitSummary = {
  farmer: {
    _id: string;
    name: string;
    mobile: string;
    photoUrl: string;
    village: string;
    taluk: string;
    visitDate?: string | null;
    nextFollowUpAt?: string | null;
    followUpNote?: string;
    skippedAt?: string | null;
    skipReason?: string;
    lastVisitedAt?: string | null;
  };
  /** Visits in the window, by the agronomists picked. */
  visits: number;
  /** Every visit to this farmer's farm, by any agronomist, ever - ignores the filters. */
  totalVisits: number;
  /** How many different agronomists have ever visited this farmer. */
  totalAgronomists: number;
  /** The farmer's next visit date (promised or asked for) has passed. */
  nextOverdue: boolean;
  firstVisit: string;
  lastVisit: string;
  /** Whole days from the last visit in the window to now. */
  daysSinceLast: number;
  last30Days: number;
  withPhotos: number;
  agronomists: { _id: string; name: string }[];
  lastAgronomist: { _id: string; name: string } | null;
  lastNotes: string;
  lastFollowUpNote: string;
  lastFarmPhotoUrl: string;
  lastFarmerPhotoUrl: string;
};

/** GET /api/visits/by-agronomist: one agronomist's field work in the window. */
export type AgronomistVisitSummary = {
  agronomist: { _id: string; name: string; mobile: string } | null;
  visits: number;
  farmers: number;
  /** Visits to a farmer they had already visited in the window. */
  repeatVisits: number;
  randomVisits: number;
  /** Visits to a farmer that left no return date. */
  noReturnDate: number;
  withBothPhotos: number;
  activeDays: number;
  firstVisit: string;
  lastVisit: string;
};

/** One product line in a field sale, with its own before/after crop photos. */
export type ProductSaleItem = {
  product: string;
  /** Which pack size, when the product has them; the label is in `unit`. */
  variant?: string | null;
  name: string;
  unit: string;
  imageUrl: string;
  qty: number;
  /**
   * The catalog price per unit at the time of sale. Equal to `unitPrice` on an
   * ordinary sale; lower `unitPrice` means a farmer/FPO rate was agreed on the
   * field. Absent on sales recorded before this was kept.
   */
  listPrice?: number | null;
  unitPrice: number;
  /** The discount on this product as the agronomist entered it. */
  discount?: number;
  discountType?: "rs" | "pct";
  /** The rupees that actually came off this line. */
  discountAmount?: number;
  /**
   * Whether this line carried 5% GST, snapshot from the product at sale time.
   * Absent on older sales, which were all billed with GST.
   */
  gst?: boolean | null;
  /** qty x unitPrice, less `discountAmount`. */
  lineTotal: number;
  /** Taken at handover. */
  beforePhotoUrl: string;
  /** Taken on the follow-up visit a week later; empty until then. */
  afterPhotoUrl: string;
  afterPhotoAt: string | null;
};

/**
 * Who a sale went to, whichever kind of buyer it was.
 *
 * A sale belongs to a farmer OR an FPO, and every view that shows one has to
 * make the same choice about which name and number to use. Doing it in one
 * place means an FPO sale can never be rendered as a farmer with a blank name.
 */
export function saleBuyer(s: ProductSale): {
  kind: "farmer" | "fpo";
  /** Null only when the buyer's record was since deleted. */
  id: string | null;
  name: string;
  mobile: string;
} {
  // The FPO fields decide it: a farmer sale never has them, and a sale saved
  // before FPOs could buy has neither, so it falls through to the farmer.
  if (s.fpo || s.fpoName) {
    return {
      kind: "fpo",
      id: s.fpo?._id ?? null,
      // The snapshot leads: it is what was true at the time of the sale.
      name: s.fpoName || s.fpo?.name || "FPO",
      mobile: s.fpoMobile || s.fpo?.mobile || "",
    };
  }
  return {
    kind: "farmer",
    id: s.farmer?._id ?? null,
    name: s.farmerName || s.farmer?.name || "Farmer",
    mobile: s.farmerMobile || s.farmer?.mobile || "",
  };
}

/** A basket of products an agronomist sold to a farmer out on the farm. */
/**
 * A taluk the company sells in, and the code its bills carry: ENP-CHM-01 out of
 * Chamarajanagar. `seq` is how many have been issued there.
 */
export type Region = {
  _id: string;
  district: string;
  taluk: string;
  code: string;
  seq: number;
  /** How many agronomists work out of it — a region in use cannot be deleted. */
  agronomists?: number;
};

/** A row of cf_users, as Field Operations > Users manages it. */
export type FieldUserRole = "farmer" | "agronomist" | "senior_agronomist" | "attendance_staff";
export type FieldUser = Omit<Person, "role" | "agronomist"> & {
  role: FieldUserRole;
  agronomist?: { _id: string; name: string; mobile: string; role?: string } | null;
  /** Set when deleted (soft delete); null when live. */
  deletedAt?: string | null;
  updatedAt?: string;
};
export type FieldUserInput = {
  name?: string;
  mobile?: string;
  role?: FieldUserRole;
  /** Farmers only. "" unassigns. */
  agronomistId?: string;
  /** Agronomists only. "" unmaps. */
  regionId?: string;
  farmAddress?: { village?: string; taluk?: string; district?: string; state?: string };
  /** Optional. Blank keeps the current one (new users get Oneroot@<mobile>). */
  password?: string;
};
export type FieldUsersPage = Paged<FieldUser> & { counts: Partial<Record<FieldUserRole, number>> };

export type ProductSale = {
  _id: string;
  /** How the buyer paid; null on sales recorded before the app asked. */
  paymentMethod?: "cash" | "upi" | null;
  /** Proof of payment the agent attached after the sale (UPI screenshot / receipt); '' until then. */
  paymentProofUrl?: string;
  paymentProofAt?: string | null;
  agronomist: { _id: string; name: string; mobile: string } | null;
  agronomistName: string;
  /**
   * The buyer, populated by the list endpoint so a sale can say where it
   * happened. The name and number are also snapshot on the sale itself, which
   * is what keeps an old sale readable after a rename.
   */
  farmer: { _id: string; name: string; mobile: string; farmAddress?: FarmAddress } | null;
  farmerName: string;
  farmerMobile: string;
  /** Set instead of `farmer` when an FPO bought. Snapshots, like the farmer's. */
  fpo?: { _id: string; name: string; mobile: string; address?: FarmAddress } | null;
  fpoName?: string;
  fpoMobile?: string;
  /**
   * The buyer's whole recorded holding, in acres — sent only when asked for.
   * Null on an FPO sale: an FPO has no crops of its own, and a nought would drag
   * a per-acre average down as if it farmed nothing.
   */
  farmerAcres?: number | null;
  crop: string | null;
  cropName: string;
  items: ProductSaleItem[];
  /**
   * A discount on the basket as a whole, taken off after the per-product ones.
   * Absent on sales recorded before discounts existed.
   */
  discount?: number;
  discountType?: "rs" | "pct";
  discountAmount?: number;
  /** Courier / packaging / other charges on top, GST-inclusive. Absent on older sales. */
  otherCharges?: number;
  /** What the farmer paid, GST included. */
  total: number;
  location: { latitude: number | null; longitude: number | null };
  notes: string;
  soldAt: string;
  /** When the follow-up after-photos become collectable. */
  afterDueAt: string | null;
  createdAt: string;
  /** The bill's own number, e.g. ENP-CHM01. Blank on older sales. */
  invoiceNo?: string;
  /** Corrections made from the office, newest last. */
  edits?: {
    at: string;
    by: string;
    wasTotal: number;
    nowTotal: number;
    /** Only set when the bill's number itself was changed. */
    wasInvoiceNo?: string;
    nowInvoiceNo?: string;
    reason?: string;
  }[];
};

/** A senior agronomist's answer to a disease report. */
export type DiseaseReply = {
  senior: string;
  seniorName: string;
  advice: string;
  at: string;
};

/** A crop a field agent photographed and sent up for advice. */
/**
 * A Farmer Producer Organisation onboarded by a field agent.
 *
 * `agronomist` is the id only — the backend does not populate it here, so the
 * page resolves names against the agronomist list it already loads.
 */
export type Fpo = {
  _id: string;
  name: string;
  mobile: string;
  role: string;
  photoUrl: string;
  /** Other people at the same FPO. Empty when only one contact was taken. */
  members?: { name: string; mobile: string; designation: string }[];
  crops: string[];
  /** As stated by the FPO on the day. A claim, not a figure we can verify. */
  farmerCount: number;
  location: { latitude: number | null; longitude: number | null };
  /**
   * Whether the pin is where the agent stood ("gps") or a place they searched
   * for ("search"). Only a GPS pin is evidence of where the agent was.
   */
  locationSource?: "gps" | "search" | "";
  /** Reverse-geocoded from `location`, never typed — so it groups reliably. */
  address?: FarmAddress;
  agronomist: string | null;
  createdAt: string;
};

/**
 * One page of FPOs. `total` and `totals` describe the whole filtered set, so
 * the footer figures do not grow as the user pages through.
 */
/**
 * One page of anything. `total` covers everything the filters match, not just
 * `items`, so a footer count does not grow as the user pages through.
 */
export type Paged<T> = {
  items: T[];
  total: number;
  page: number;
  limit: number;
  hasMore: boolean;
  /**
   * Figures for everything the filter matches, not just this page — sent by
   * the endpoints that can work them out without a second round trip.
   */
  totals?: { acres?: number; crops?: number };
};

export type FpoPage = {
  items: Fpo[];
  total: number;
  totals: { farmers: number };
  page: number;
  limit: number;
  hasMore: boolean;
};

/** Land under each farming type, in acres. Counted from crops, not farmers. */
export type AcreageSlice = {
  acres: number;
  crops: number;
  /** Crops with no area recorded — real land missing from `acres`. */
  missingArea: number;
};

export type Acreage = {
  total: AcreageSlice;
  contract: AcreageSlice;
  regular: AcreageSlice;
  byCrop: { name: string; contract: AcreageSlice; regular: AcreageSlice; acres: number }[];
};

export type DiseaseReport = {
  _id: string;
  reporter: { _id: string; name: string; mobile: string; role: string } | null;
  reporterName: string;
  farmer: string | null;
  farmerName: string;
  farmerMobile: string;
  crop: string | null;
  cropName: string;
  photos: string[];
  note: string;
  voiceNoteUrl?: string;
  voiceNoteSeconds?: number;
  location: { latitude: number | null; longitude: number | null };
  status: "open" | "answered";
  replies: DiseaseReply[];
  answeredAt: string | null;
  createdAt: string;
};

/** One GPS fix along a tracked route. */
/** A tracking route snapped to roads (GET /api/tracking/:id/road-route). Coordinates are [lat, lng]. */
export type RoadRoute = {
  source: "mapbox" | "osrm" | "none";
  reason?: string;
  lines: { coords: [number, number][]; matched: boolean }[];
  /** No location for 20+ min. `coords` is the likely road path between the ends, when one was found. */
  gaps: { from: [number, number]; to: [number, number]; coords?: [number, number][] | null; minutes: number; fromAt: string; toAt: string }[];
  /** Epoch ms of the last fix the lines cover; later fixes are not snapped yet. */
  coveredUntil?: number | null;
  computedAt?: string;
};

export type TrackPoint = {
  latitude: number;
  longitude: number;
  at: string;
  accuracy?: number | null;
};

/**
 * A stretch the agent stepped out of the working day — lunch, an errand, a
 * breakdown. Recording stops, and the distance covered in between is left out
 * of the day's total, so each one carries a reason and a photo.
 *
 * `resumedAt` is null while the pause is still running.
 */
export type TrackingPause = {
  pausedAt: string;
  resumedAt: string | null;
  reason: string;
  photoUrl?: string;
};

/** A tracked work day: START to END, with the route walked in between. */
export type TrackingSession = {
  _id: string;
  user: { _id: string; name: string; mobile: string; role: string } | null;
  userName: string;
  role: string;
  /** 'no_field' is a declared day in, with a reason instead of a route. */
  kind: "tracked" | "no_field";
  reason: string;
  startAt: string;
  endAt: string | null;
  startPhotoUrl: string;
  endPhotoUrl: string;
  /** Stretches the agent stepped out of the day. Absent on older sessions. */
  pauses?: TrackingPause[];
  /** Only the single-session fetch carries the route; the list omits it. */
  points?: TrackPoint[];
  distanceKm: number;
  /**
   * Km from the agent's daily report for that day (meter end - start) — the
   * figure the dashboard shows as Distance. Null when no report was filed.
   * Only on the paged list.
   */
  reportKm?: number | null;
  meterStart?: number | null;
  meterEnd?: number | null;
  createdAt: string;
};

/** An agent who has not started their day (single-day tracking view). */
export type NotStartedAgent = { _id: string; name: string; mobile: string; role: string };

/** One agent's day on Field Operations > Map. `route` is [lat, lng, epochMs], thinned by the server. */
export type LiveMapSession = {
  _id: string;
  user: { _id: string; name: string; mobile: string; role: string };
  startAt: string;
  endAt: string | null;
  /** Tracking started and not yet ended. */
  live: boolean;
  paused: boolean;
  /** Live, but no location for over 15 minutes - the phone may be off. */
  stale: boolean;
  lastAt: string | null;
  distanceKm: number;
  pointCount: number;
  startPhotoUrl: string;
  endPhotoUrl: string;
  pauses: TrackingPause[];
  route: [number, number, number][];
  /** The route along roads, as last snapped; null until the first snap is done. */
  road: RoadRoute | null;
  /** The day's audio uploaded so far; the parts are fetched with trackingRecordings. */
  audio?: { count: number; seconds: number; lastAt: string | null };
};

export type LiveMap = {
  date: string;
  generatedAt: string;
  sessions: LiveMapSession[];
  notStarted: NotStartedAgent[];
  /** Staff hidden from the Tracking page (left out of everything above). */
  hidden?: NotStartedAgent[];
  /** Sessions whose road route is being (re)computed; the next poll has them. */
  roadPending?: number;
};


/**
 * A farmer found near a point on an agent's route.
 *
 * `fromGeofence` means the pin is the centre of their drawn boundary rather
 * than a point they stood on — the middle of a field, not a doorstep.
 */
export type NearbyFarmer = {
  _id: string;
  name: string;
  mobile: string;
  latitude: number;
  longitude: number;
  distanceKm: number;
  fromGeofence: boolean;
  /**
   * Nothing but the village is known yet - added from the dashboard, not yet
   * visited - so the pin is the village centre, not the farm.
   */
  approx?: boolean;
  village: string;
  taluk: string;
  district: string;
  agronomist: string;
  /** Assigned to the agent whose day this is. */
  isOwn: boolean;
};

/** Where an agent was, named, plus whose farms surround that spot. */
export type NearbyResult = {
  anchor: { latitude: number; longitude: number; at: string | null } | null;
  address: { village: string; taluk: string; district: string; state: string } | null;
  radiusKm: number;
  farmers: NearbyFarmer[];
};

/** A day's work, measured from what was recorded rather than typed. */
export type DayStats = {
  distanceKm: number;
  trackedMinutes: number;
  sessions: number;
  newFarmers: number;
  oldFarmers: number;
  visits: number;
  sales: number;
  salesTotal: number;
};


/** One agronomist's row on the stock screen. */
export type StockSummaryRow = {
  _id: string;
  name: string;
  mobile: string;
  role: string;
  region: string;
  /** Their first stock entry; sales before it are not counted. Null = not started. */
  since: string | null;
  /** Products (per pack size) they hold any of. */
  products: number;
  units: number;
  /** In-hand units at today's catalog price, in ₹. */
  value: number;
  /** Lines below zero: sold more than they were given. */
  short: number;
  /** Units given to them, net of returns and corrections. */
  allocated: number;
  /** Units they sold. */
  sold: number;
  /** What those sales came to, in ₹. */
  soldAmount: number;
};

/** What a transcript was made from; the id beside it is that record's (a farmer's, for onboarding). */
export type TranscriptKind = "tele_call" | "call_log" | "recording" | "onboarding" | "disease_report";
/** What a list shows of a transcript. */
export type TranscriptBrief = { summary: string; result: string };
/** A recording as English text, split by speaker, with a summary. */
export type Transcript = TranscriptBrief & {
  text: string;
  /** Empty when the recording was too long to split, or nobody spoke. */
  turns: { speaker: "staff" | "farmer"; text: string }[];
  details: { label: string; value: string }[];
  nextStep: string;
  language: string;
  staffName: string;
  farmerName: string;
  createdAt: string;
  updatedAt: string;
};
type TranscriptAnswer = { transcript: Transcript | null; configured: boolean };

/** A voice recording made in the app (Quick actions > Recording). */
export type FieldRecording = {
  _id: string;
  /** Who recorded it. */
  user: { _id: string; name: string; mobile: string; role?: string } | null;
  farmer: { _id: string; name: string; mobile: string } | null;
  reason: string;
  note: string;
  audioUrl: string;
  /** When recording started. */
  audioAt: string;
  audioSeconds: number;
  createdAt: string;
};

export type FieldRecordingPage = {
  items: FieldRecording[];
  total: number;
  page: number;
  limit: number;
  hasMore: boolean;
  /** Per reason, over the same filters except the reason. */
  counts: Record<string, number>;
  reasons: { key: string; label: string }[];
};

/** What the job form sends. `location` is comma-separated: "Chamarajanagar, Gokak". */
export type WebsiteJobInput = {
  title: string;
  department: string;
  location: string;
  experience: string;
  employmentType: string;
  openings: number;
  salary: string;
  description: string;
  responsibilities: string;
  requirements: string;
  applyLink: string;
  isActive: boolean;
  sortOrder: number;
};

/** An open role on the website's careers page. */
export type WebsiteJob = Omit<WebsiteJobInput, "location"> & {
  _id: string;
  locations: string[];
  /** The same list, comma-separated. */
  location: string;
  createdAt: string;
  updatedAt: string;
};

/** One product line across field staff: given, sold, in hand, and who has it. */
export type ProductStockRow = {
  product: string;
  variant: string | null;
  name: string;
  unit: string;
  price: number;
  allocated: number;
  sold: number;
  soldAmount: number;
  inHand: number;
  value: number;
  holders: {
    _id: string;
    name: string;
    mobile: string;
    allocated: number;
    sold: number;
    soldAmount: number;
    /** Below zero = sold more than they were given. */
    inHand: number;
    value: number;
  }[];
};

export type StockEntryType = "opening" | "issue" | "return" | "adjust";

/** One product and size a staff member holds, and how the figure is made up. */
export type StockLine = {
  product: string;
  variant: string | null;
  name: string;
  unit: string;
  opening: number;
  issued: number;
  returned: number;
  adjusted: number;
  sold: number;
  /** opening + issued - returned + adjusted: allocated - sold = inHand. */
  allocated: number;
  inHand: number;
  /** What the units sold came to, in ₹ (line totals). */
  soldAmount: number;
  price: number;
  value: number;
};

/** main: the central store (Gokak). distribution: nearest the field staff (Chamarajanagar). Both receive and allocate. */
export type WarehouseKind = "main" | "distribution";

/** What a warehouse (or all of them) took in, sent out and holds. */
export type WarehouseTotals = {
  products: number;
  units: number;
  value: number;
  received: number;
  adjusted: number;
  transferIn: number;
  transferOut: number;
  issued: number;
  returned: number;
  /** Lines with 20% or less of what came in left. */
  low: number;
  out: number;
};

export type Warehouse = {
  _id: string;
  name: string;
  code: string;
  kind: WarehouseKind;
  district: string;
  address: string;
  active: boolean;
  sort: number;
  /** Its first entry; null while nothing has moved through it. */
  since: string | null;
  totals: WarehouseTotals;
};

export type StockStatus = "ok" | "low" | "out";

/** One product line in a warehouse, or across all of them. */
export type StoreLine = {
  product: string;
  variant: string | null;
  name: string;
  unit: string;
  /** From suppliers. */
  received: number;
  adjusted: number;
  /** From / to other warehouses (cancel out across all of them). */
  transferIn: number;
  transferOut: number;
  /** Allocated to field staff. */
  issued: number;
  /** Handed back by field staff. */
  returned: number;
  /** received + adjusted + transferIn - transferOut - issued + returned. */
  inStore: number;
  price: number;
  value: number;
  status: StockStatus;
  /** How much sits in each warehouse, by warehouse id. */
  at: Record<string, number>;
};

export type StoreEntryType = "receive" | "adjust";

export type StoreMovement = {
  _id: string;
  type: StoreEntryType | "transfer_out" | "transfer_in";
  warehouse?: string;
  warehouseName?: string;
  otherWarehouseName?: string;
  product: string;
  variant: string | null;
  productName: string;
  unit: string;
  qty: number;
  note: string;
  by: string;
  at: string;
};

/** One kind of stock movement in the history. */
export type StockHistoryKind = "receive" | "transfer" | "store_adjust" | "opening" | "issue" | "return" | "adjust" | "sale";

/** One entry in the stock history: who, what, how many, and who recorded it. */
export type StockHistoryEntry = {
  id: string;
  kind: StockHistoryKind;
  at: string;
  /** The salesperson it concerns; null for warehouse entries. */
  staff: { _id: string; name: string; mobile: string } | null;
  /** The warehouse it happened at: received into, corrected in, allocated from, returned to - a transfer's source. */
  warehouse: { _id: string; name: string; kind: WarehouseKind } | null;
  /** A transfer's destination. */
  toWarehouse: { _id: string; name: string; kind: WarehouseKind } | null;
  product: string;
  variant: string | null;
  name: string;
  unit: string;
  qty: number;
  /** Sales only: what the line came to, in ₹. */
  amount: number | null;
  /** Sales only: who bought. */
  buyer: string;
  invoiceNo: string;
  note: string;
  /** The dashboard account that recorded it; null for sales (recorded in the app). */
  by: { mobile: string; name: string } | null;
};

export type StockHistory = {
  items: StockHistoryEntry[];
  total: number;
  page: number;
  limit: number;
  pages: number;
  /** Per kind, over every entry the filters match. */
  totals: Partial<Record<StockHistoryKind, { entries: number; qty: number; amount: number }>>;
};

export type StoreStock = {
  /** The first entry in scope; null until stock is first received. */
  since: string | null;
  /** The warehouse asked for, or null for all of them combined. */
  warehouse: string | null;
  warehouses: Warehouse[];
  lines: StoreLine[];
  history: StoreMovement[];
  totals: WarehouseTotals;
};

export type StockMovement = {
  _id: string;
  type: StockEntryType;
  warehouse?: string | null;
  product: string;
  variant: string | null;
  productName: string;
  unit: string;
  qty: number;
  note: string;
  by: string;
  at: string;
};

export type StaffStock = {
  staff: { _id: string; name: string; mobile: string; role: string };
  since: string | null;
  lines: StockLine[];
  history: StockMovement[];
};

/** A farmer's enquiry answers. `null` = not asked. */
export type EnquiryAnswers = {
  tractorImplements: boolean | null;
  implements: string[];
  dripIrrigation: boolean | null;
  dripParts: string[];
  insurance: boolean | null;
  kccLowCost: boolean | null;
  chemicals: boolean | null;
  bananaTissueCulture: boolean | null;
};

/** The enquiry departments. */
export type EnquiryCategory = "tractor" | "drip" | "insurance" | "kcc" | "chemicals" | "banana";

/** A user (or, from earlier setups, a role) who handles an enquiry department. */
export type EnquiryAssignee = { type: "role" | "user"; id: string; label: string };

/** A dashboard notification for this account, e.g. a new enquiry in a department it handles. */
export type AdminNotification = {
  _id: string;
  kind: string;
  title: string;
  body: string;
  /** Where clicking it goes, e.g. /enquiries?farmer=<id>. */
  link: string;
  farmerId: string | null;
  read: boolean;
  createdAt: string;
};
export type MyNotifications = { unread: number; items: AdminNotification[] };

/** Others > Farmer Meetup. `createdBy` is the dashboard account that added it. */
export type FarmerMeetup = {
  _id: string;
  name: string;
  description: string;
  /** The day it happens, 'YYYY-MM-DD'; null on a meetup saved before dates. */
  meetupDate: string | null;
  /** Where it is held, picked from the meetup areas' place list. */
  village: string;
  taluk: string;
  district: string;
  expectedFarmers: number | null;
  /** The products to show: "• " points, one per line, or a paragraph. */
  products: string;
  /** The app user organising it. */
  organizer: { _id: string; name: string; mobile: string } | null;
  /** How many farmers actually came; filled in afterwards, optional. */
  visitedFarmers: number | null;
  createdBy: { _id: string; name: string } | null;
  /** Farmers registered for it from the app. */
  farmerCount: number;
  createdAt: string;
  updatedAt: string;
};

/** What the Add / Edit meetup form sends. */
export type FarmerMeetupInput = {
  name: string;
  description: string;
  meetupDate: string;
  village: string;
  taluk: string;
  district: string;
  expectedFarmers: number;
  products: string;
  organizerId: string;
  /** Optional: left empty until the meetup has happened. */
  visitedFarmers: number | null;
};

/**
 * A touch point: someone from OneRoot who has been in contact with a farmer,
 * worked out by the server from the records (never typed in) - one per kind
 * and person, with how many times and when last.
 */
export type TouchPoint = {
  type: "field_visit" | "field_call" | "telecall" | "sale" | "onboarded" | "meetup";
  by: string;
  count: number;
  lastAt: string | null;
};
export const TOUCH_LABEL: Record<TouchPoint["type"], string> = {
  field_visit: "Farm visit",
  field_call: "Field call",
  telecall: "Telecaller call",
  sale: "Sale",
  onboarded: "Onboarded",
  meetup: "Meetup registration",
};

/** A farmer registered for a meetup from the app. */
export type MeetupFarmer = {
  _id: string;
  name: string;
  mobile: string;
  village: string;
  taluk: string;
  district: string;
  /** Land in acres; null before it was asked. */
  acres: number | null;
  touchPoints: TouchPoint[];
  recordedBy: { _id: string; name: string } | null;
  createdAt: string;
};

/** One farmer on the Enquiries page. */
export type EnquiryRow = {
  _id: string;
  name: string;
  mobile: string;
  village: string;
  taluk: string;
  district: string;
  onboardedByName: string;
  createdAt: string;
  enquiry: EnquiryAnswers;
  /** The app user who last recorded this farmer's enquiry, and when. Empty before history was kept. */
  enquiryByName: string;
  enquiryAt: string | null;
  /** What the farmer grows. From detailed crops, else the older crop-name list; `[]` if none. */
  crops: EnquiryCrop[];
  /** How many crops are recorded for this farmer. */
  cropCount: number;
  /** Total recorded land across the farmer's crops, in acres; null when no area was recorded. */
  acres: number | null;
  /** Who handles this farmer's enquiry: the users assigned to each department they said yes to. */
  assignedTo: { type: "role" | "user"; id: string; label: string; categories: EnquiryCategory[] }[];
  /** Where the enquiry stands; a follow-up has a date and reason, and shows for telecallers. */
  status: EnquiryStatus;
  followUpAt: string | null;
  followUpReason: string;
  /** The reason behind the status: a follow-up's, or why it is Not genuine. Missing on an older backend. */
  statusReason?: string;
  /** Who last changed the status, and when. */
  statusAt: string | null;
  statusBy: string;
  /** The latest Exotel call to this farmer (from Enquiries or Telecalling). Missing on an older backend. */
  lastCall?: {
    _id: string;
    at: string;
    status: TeleCallStatus;
    durationSec: number;
    hasRecording: boolean;
    by: string;
    byId?: string | null;
  } | null;
  /** How many calls this farmer has had. */
  callCount?: number;
  /** The banks this enquiry went to, oldest first, each with its Ref. ID and remarks. Missing on an older backend. */
  banks?: EnquiryBankEntry[];
};

/** A bank an enquiry can go to (Enquiries page > Bank). */
export type EnquiryBank = { _id: string; name: string };

/** Where a bank's application stands: Applied -> In process -> Sanctioned -> Disbursed, or Rejected. */
export type EnquiryBankStatus = "applied" | "in_process" | "sanctioned" | "rejected" | "disbursed";

/** One bank a farmer's enquiry went to. Each bank appears at most once per farmer. */
export type EnquiryBankEntry = {
  _id: string;
  bankId: string;
  bankName: string;
  bankRef: string;
  notes: string;
  status: EnquiryBankStatus;
  /** Who moved it to this status, and when. */
  statusAt: string;
  statusBy: string;
  /** Rupees, and the day ('YYYY-MM-DD'); null when not recorded. */
  sanctionedAmount: number | null;
  sanctionedOn: string | null;
  disbursedAmount: number | null;
  disbursedOn: string | null;
  createdBy: string;
  updatedBy: string;
  createdAt: string;
  updatedAt: string;
};

/** A bank entry's fields. An add needs bankId; an edit may send only what changes. `note` goes in the history only. */
export type EnquiryBankEntryInput = {
  bankId?: string;
  status?: EnquiryBankStatus;
  bankRef?: string;
  notes?: string;
  sanctionedAmount?: number | null;
  sanctionedOn?: string | null;
  disbursedAmount?: number | null;
  disbursedOn?: string | null;
  note?: string;
};

/** One change to a farmer's bank entries: added, updated (status move and { field: [from, to] }) or removed. */
export type EnquiryBankEvent = {
  _id: string;
  entryId: string;
  bankName: string;
  kind: "added" | "updated" | "removed";
  fromStatus: EnquiryBankStatus | null;
  toStatus: EnquiryBankStatus | null;
  changes: Record<string, [unknown, unknown]>;
  note: string;
  byName: string;
  createdAt: string;
};

/** A farmer's bank entries and their history, newest event first. */
export type EnquiryBankState = { items: EnquiryBankEntry[]; events: EnquiryBankEvent[] };

/**
 * In progress (new) -> Follow-up (date + reason, listed for telecallers) ->
 * Completed; or Not genuine (reason) when the farmer never really enquired.
 */
export type EnquiryStatus = "in_progress" | "follow_up" | "completed" | "not_genuine";
export type EnquiryStatusInput =
  | { status: "in_progress" | "completed" }
  | { status: "follow_up"; followUpAt: string; reason: string }
  | { status: "not_genuine"; reason: string };
export type EnquiryStatusSaved = {
  _id: string;
  status: EnquiryStatus;
  followUpAt: string | null;
  followUpReason: string;
  statusReason?: string;
  statusAt: string | null;
  statusBy: string;
};

/** One crop on an enquiry row. `area` is acres, null when not recorded. */
export type EnquiryCrop = {
  name: string;
  variety: string;
  area: number | null;
  farmingType: string;
  /** Planting date; null when not set, missing from an older backend. */
  dop?: string | null;
};

// ---- Crop Pulse (farmer page): weather, soil, satellite and disease risk for a farm.

/** Where the readings are taken: the drawn boundary, else a small square around the GPS point. */
export type InsightFarm = {
  source: "boundary" | "gps";
  centre: { latitude: number; longitude: number };
  polygon: { latitude: number; longitude: number }[];
  areaAcres: number | null;
};

/** Each section answers 200 with a status, so one failing service never blanks the tab. */
export type InsightMissing = { status: "no_location" | "error"; message: string };

export type SoilMoistureKey =
  | "soil_moisture_0_to_1cm"
  | "soil_moisture_3_to_9cm"
  | "soil_moisture_9_to_27cm"
  | "soil_moisture_27_to_81cm";

export type WeatherDay = {
  date: string;
  forecast: boolean;
  today: boolean;
  tMax: number | null;
  tMin: number | null;
  tMean: number | null;
  rain: number;
  rainChance: number | null;
  rhMax: number | null;
  rhMin: number | null;
  rhMean: number | null;
  et0: number | null;
  windMax: number | null;
  /** WMO weather code. */
  code: number | null;
  wetHours: number;
  humidHours: number;
  /** Modelled soil moisture, m³/m³, day mean per depth. */
  soil: Record<SoilMoistureKey, number | null>;
  soilTemp: number | null;
};

export type RiskLevel = "low" | "medium" | "high";
export type RiskItem = {
  crop: string;
  group: string;
  id: string;
  name: string;
  kind: "disease" | "pest";
  /** What to look for in the field. */
  look: string;
  level: RiskLevel;
  past: { level: RiskLevel; reason: string; days: string[] };
  next: { level: RiskLevel; reason: string; days: string[] };
  reason: string;
  when: string;
};

export type FarmWeather = {
  status: "ok";
  farm: InsightFarm;
  crops: string[];
  provider: string;
  elevation: number | null;
  current: { time: string; temp: number | null; humidity: number | null; rain: number | null; wind: number | null; code: number | null } | null;
  today: string;
  /** The day everything is shown as of: today, or the date picked. */
  asOf: string;
  /** "history" when the date is older than the live 30-day window. */
  mode: "live" | "history";
  days: WeatherDay[];
  soilNow: { depth: string; key: SoilMoistureKey; value: number | null }[];
  risk: {
    items: RiskItem[];
    summary: Record<RiskLevel, number>;
    windows: { past: [string, string] | null; next: [string, string] | null };
  };
  fetchedAt: string;
};

export type SoilProp = { unit: string; byDepth: Record<string, number | null>; topsoil: number | null };
export type FarmSoil = {
  status: "ok";
  available: boolean;
  provider?: string;
  depths: string[];
  props: Partial<Record<"phh2o" | "soc" | "nitrogen" | "clay" | "sand" | "silt" | "cec" | "bdod", SoilProp>>;
  texture: string | null;
  /** Typical field capacity / wilting point for the texture, m³/m³. */
  water: { fc: number; wp: number } | null;
  fetchedAt: string;
};

export type SatelliteScene = {
  item: string;
  date: string;
  tileCloud: number;
  ndvi: number | null;
  ndmi: number | null;
  ndre: number | null;
  ndviMin?: number | null;
  ndviMax?: number | null;
  /** Share of the field under cloud or shadow, 0-1. */
  cloud: number | null;
  pixels: number;
  usable: boolean;
  error?: string;
};
export type FarmSatellite = {
  status: "ok";
  farm: InsightFarm;
  provider: string;
  historyDays: number;
  maxCloud: number;
  /** The picture's extent, [minLon, minLat, maxLon, maxLat]. */
  bbox: [number, number, number, number];
  scenes: SatelliteScene[];
  pending: number;
  fetchedAt: string;
};

/** A lab soil test. N, P, K kg/ha; EC dS/m; organic carbon %. */
export type SoilTest = {
  _id: string;
  sampledAt: string;
  lab: string;
  nitrogen: number | null;
  phosphorus: number | null;
  potassium: number | null;
  ph: number | null;
  ec: number | null;
  organicCarbon: number | null;
  notes: string;
  createdByName: string;
  createdAt: string;
};
export type SoilTestInput = {
  sampledAt: string;
  lab?: string;
  nitrogen?: string;
  phosphorus?: string;
  potassium?: string;
  ph?: string;
  ec?: string;
  organicCarbon?: string;
  notes?: string;
};

export const api = {
  // Admin auth. There is no register/sign-up: admins are created from the Account tab.
  login: (mobile: string, password: string) =>
    json<{ token: string; admin: Admin }>("/api/admin/login", {
      method: "POST",
      body: JSON.stringify({ mobile, password }),
    }),
  me: () => json<{ admin: Admin }>("/api/admin/me"),

  // Admin management (Account tab)
  listAdmins: () => json<Admin[]>("/api/admin"),
  createAdmin: (name: string, mobile: string, password: string, role: AdminRole = "admin") =>
    json<{ admin: Admin }>("/api/admin", {
      method: "POST",
      body: JSON.stringify({ name, mobile, password, role }),
    }),
  deleteAdmin: (id: string) => json<{ _id: string }>(`/api/admin/${id}`, { method: "DELETE" }),
  resetAdminPassword: (id: string, password: string) =>
    json<{ admin: Admin }>(`/api/admin/${id}/password`, {
      method: "PATCH",
      body: JSON.stringify({ password }),
    }),
  /** Edit an account: only the fields given change; a blank password keeps the current one. */
  updateAdmin: (id: string, body: { name?: string; mobile?: string; role?: AdminRole; password?: string }) =>
    json<{ admin: Admin }>(`/api/admin/${id}`, { method: "PATCH", body: JSON.stringify(body) }),
  setAdminRole: (id: string, role: AdminRole) =>
    json<{ admin: Admin }>(`/api/admin/${id}/role`, { method: "PATCH", body: JSON.stringify({ role }) }),
  getRoles: () => json<RolesConfig>("/api/admin/roles"),
  /** Farmers who said yes to a department this account handles; `categories` = those departments. */
  listEnquiries: (params: { search?: string } = {}) => {
    const q = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) if (v) q.set(k, String(v));
    return json<{
      items: EnquiryRow[];
      total: number;
      categories: EnquiryCategory[];
      /** Whether Exotel calling is set up on the server. Missing on an older backend. */
      calling?: { configured: boolean; missing: string[] };
    }>(`/api/enquiries?${q.toString()}`);
  },
  /** Call a farmer from the Enquiries page: Exotel rings this account's mobile, then the farmer (recorded). */
  callEnquiryFarmer: (farmerId: string) =>
    json<{ call: TeleCall }>(`/api/enquiries/${farmerId}/call`, { method: "POST" }),
  /** Every call to this farmer, newest first, with recordings. */
  enquiryFarmerCalls: (farmerId: string) =>
    json<{ items: TeleCall[]; calling: { configured: boolean; missing: string[] } }>(`/api/enquiries/${farmerId}/calls`),
  /** One call to this farmer now; the server asks Exotel while it is live. */
  getEnquiryFarmerCall: (farmerId: string, callId: string) =>
    json<{ call: TeleCall }>(`/api/enquiries/${farmerId}/calls/${callId}`),
  /** Who handles each department, leads per department, and the users that can be picked. */
  getEnquiryRoutes: () =>
    json<{
      /** Leads per department: farmers who said yes to it. */
      counts: Record<EnquiryCategory, number>;
      routes: Record<EnquiryCategory, EnquiryAssignee[]>;
      users: { id: string; label: string; role: string }[];
    }>("/api/enquiries/routes"),
  /** Every enquiry saved for one farmer in the app, newest first, and their answers now. */
  /** Banks an enquiry can go to, by name. */
  listEnquiryBanks: () => json<{ items: EnquiryBank[] }>("/api/enquiries/banks"),
  /** Add a bank (Edit on Enquiries). */
  createEnquiryBank: (name: string) =>
    json<{ bank: EnquiryBank; items: EnquiryBank[] }>("/api/enquiries/banks", {
      method: "POST",
      body: JSON.stringify({ name }),
    }),
  /** Rename a bank (Edit on Enquiries). Farmers keep it under the new name. */
  renameEnquiryBank: (id: string, name: string) =>
    json<{ bank: EnquiryBank; items: EnquiryBank[] }>(`/api/enquiries/banks/${id}`, {
      method: "PUT",
      body: JSON.stringify({ name }),
    }),
  /** A farmer's bank entries and their history. Each call below returns the same after its change. */
  getEnquiryBankEntries: (farmerId: string) => json<EnquiryBankState>(`/api/enquiries/${farmerId}/banks`),
  /** Add a bank to a farmer's enquiry (Applied unless a status is given). */
  addEnquiryBankEntry: (farmerId: string, body: EnquiryBankEntryInput) =>
    json<EnquiryBankState>(`/api/enquiries/${farmerId}/banks`, { method: "POST", body: JSON.stringify(body) }),
  /** Change one bank entry: status, bank, Ref. ID, remarks, amounts, dates; with an optional note for the history. */
  updateEnquiryBankEntry: (farmerId: string, entryId: string, body: EnquiryBankEntryInput) =>
    json<EnquiryBankState>(`/api/enquiries/${farmerId}/banks/${entryId}`, {
      method: "PUT",
      body: JSON.stringify(body),
    }),
  /** Take a bank off a farmer's enquiry (it stays in the history). */
  removeEnquiryBankEntry: (farmerId: string, entryId: string) =>
    json<EnquiryBankState>(`/api/enquiries/${farmerId}/banks/${entryId}`, { method: "DELETE" }),
  /** Set a farmer's enquiry status (Enquiries page). A follow-up needs a date and reason. */
  setEnquiryStatus: (farmerId: string, body: EnquiryStatusInput) =>
    json<EnquiryStatusSaved>(`/api/enquiries/${farmerId}/status`, { method: "PUT", body: JSON.stringify(body) }),
  /** A telecaller finishes an enquiry follow-up: Completed, or another date + reason. */
  updateEnquiryFollowUp: (farmerId: string, body: EnquiryStatusInput) =>
    json<EnquiryStatusSaved>(`/api/tele-calls/enquiry/${farmerId}`, { method: "PATCH", body: JSON.stringify(body) }),
  /** Ring the telecaller's mobile, then a registered farmer (an enquiry follow-up). */
  placeFarmerTeleCall: (farmerId: string) =>
    json<{ call: TeleCall }>("/api/tele-calls", { method: "POST", body: JSON.stringify({ farmerId }) }),
  getEnquiryHistory: (farmerId: string) =>
    json<{
      farmer: { _id: string; name: string; mobile: string; enquiry: EnquiryAnswers };
      categories: EnquiryCategory[];
      history: { _id: string; enquiry: EnquiryAnswers; recordedByName: string; createdAt: string }[];
    }>(`/api/enquiries/${farmerId}/history`),
  /** This account's dashboard notifications (new enquiries in departments it handles). */
  getMyNotifications: () => json<MyNotifications>("/api/enquiries/notifications"),
  /** Others > Farmer Meetup: every meetup, newest first. */
  listFarmerMeetups: (search?: string) =>
    json<{ items: FarmerMeetup[] }>(`/api/farmer-meetups${search ? `?search=${encodeURIComponent(search)}` : ""}`),
  /** Add a meetup; the server records the signed-in account as its creator. */
  createFarmerMeetup: (body: FarmerMeetupInput) =>
    json<{ meetup: FarmerMeetup }>("/api/farmer-meetups", { method: "POST", body: JSON.stringify(body) }),
  /** Change a meetup (the same fields as adding one). */
  updateFarmerMeetup: (id: string, body: FarmerMeetupInput) =>
    json<{ meetup: FarmerMeetup }>(`/api/farmer-meetups/${id}`, { method: "PATCH", body: JSON.stringify(body) }),
  /** Villages in the meetup areas matching what was typed - the same list the app suggests. */
  searchMeetupPlaces: (q: string) =>
    json<{ places: { village: string; taluk: string; district: string }[] }>(`/api/farmer-meetups/places?q=${encodeURIComponent(q)}`),
  /** Every app user who can organise a meetup (agronomists, senior agronomists, attendance staff). */
  listMeetupOrganizers: () =>
    json<{ items: { _id: string; name: string; mobile: string; role: string }[] }>("/api/farmer-meetups/organizers"),
  /** Farmers registered for one meetup from the app, newest first. */
  listMeetupFarmers: (meetupId: string) => json<{ items: MeetupFarmer[] }>(`/api/farmer-meetups/${meetupId}/farmers`),
  /** Mark notifications read: the given ids, or all of them. */
  markNotificationsRead: (ids?: string[]) =>
    json<MyNotifications>("/api/enquiries/notifications/read", { method: "POST", body: JSON.stringify({ ids }) }),
  /** Replace one department's assignees. */
  saveEnquiryRoute: (category: EnquiryCategory, assignees: { type: "role" | "user"; id: string }[]) =>
    json<{ routes: Record<EnquiryCategory, EnquiryAssignee[]> }>("/api/enquiries/routes", {
      method: "PUT",
      body: JSON.stringify({ category, assignees }),
    }),
  saveRoles: (roleModules: Partial<Record<AdminRole, string[]>>) =>
    json<RolesConfig>("/api/admin/roles", { method: "PUT", body: JSON.stringify({ roleModules }) }),
  /** The team's daily report on WhatsApp: settings, where sends go from this server, recent sends. */
  getWhatsappReport: () => json<WhatsappReportInfo>("/api/admin/whatsapp-report"),
  saveWhatsappReport: (settings: WhatsappReportSettings) =>
    json<{ settings: WhatsappReportSettings }>("/api/admin/whatsapp-report", { method: "PUT", body: JSON.stringify(settings) }),
  /** Sends a day's report now (`day` YYYY-MM-DD, today or earlier; default today so far): to `mobile`, or to every saved number. */
  testWhatsappReport: (body: { mobile?: string; day?: string } = {}) =>
    json<{ day: string; testMode: string | null; results: { to_number: string; to_name: string; status: string; last_error: string }[] }>(
      "/api/admin/whatsapp-report/test",
      { method: "POST", body: JSON.stringify(body) }
    ),
  /** What each role can view, add, edit and delete in each module. */
  saveRolePermissions: (rolePermissions: Partial<Record<AdminRole, Permissions>>) =>
    json<RolesConfig>("/api/admin/roles", { method: "PUT", body: JSON.stringify({ rolePermissions }) }),
  /** Leads (markhet_leads), farmers and Meta Ads leads, one page at a time. */
  listLeads: (params: { search?: string; type?: "lead" | "farmer" | "meta"; source?: LeadSource; district?: string; taluk?: string; village?: string; verified?: "yes" | "no"; from?: string; to?: string; page?: number; limit?: number }) => {
    const q = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== "") q.set(k, String(v));
    return json<LeadsPage>(`/api/leads?${q.toString()}`);
  },
  /** Set where a lead or farmer came from (needs Edit on Leads). */
  setLeadSource: (kind: "lead" | "farmer", id: string, source: LeadSource) =>
    json<{ kind: string; id: string; source: LeadSource }>("/api/leads/source", {
      method: "PATCH",
      body: JSON.stringify({ kind, id, source }),
    }),
  /** Telecalling: ring the telecaller's mobile, then the lead (Exotel, recorded). */
  placeTeleCall: (leadId: string) =>
    json<{ call: TeleCall }>("/api/tele-calls", { method: "POST", body: JSON.stringify({ leadId }) }),
  /** A Meta Ads lead on the Leads page, by its id (the server looks up the number). */
  placeMetaLeadTeleCall: (metaLeadId: string) =>
    json<{ call: TeleCall }>("/api/tele-calls", { method: "POST", body: JSON.stringify({ metaLeadId }) }),
  /** The top bar's dialer: a typed number, through Exotel like every other call. */
  placeDialedCall: (phone: string) =>
    json<{ call: TeleCall }>("/api/tele-calls", { method: "POST", body: JSON.stringify({ phone }) }),
  /** End a call still ringing or on. Fails with "hang up on your phone" when Exotel will not. */
  hangupTeleCall: (id: string) => json<{ call: TeleCall }>(`/api/tele-calls/${id}/hangup`, { method: "POST" }),
  /** The call now - the server asks Exotel while it is still live. */
  getTeleCall: (id: string) => json<{ call: TeleCall }>(`/api/tele-calls/${id}`),
  saveTeleFeedback: (id: string, body: TeleFeedbackInput) =>
    json<{
      call: TeleCall;
      /** Set when a follow-up was handed to a field executive; `notified` false on a repeat save. */
      assignment: { executive: { _id: string; name: string }; farmer: { _id: string; name: string }; notified: boolean } | null;
    }>(`/api/tele-calls/${id}`, { method: "PATCH", body: JSON.stringify(body) }),
  /** Who a follow-up's Field executive dropdown starts on: who onboarded the farmer, by default. */
  teleCallExecutive: (id: string) => json<ExecutiveSuggestion>(`/api/tele-calls/${id}/executive`),
  listTeleCalls: (params: { tab: TeleCallTab; search?: string; status?: TeleCallStatus; telecaller?: string; direction?: CallDirection; from?: string; to?: string; page?: number; limit?: number } & PlaceFilter) => {
    const q = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== "") q.set(k, String(v));
    return json<TeleCallsPage>(`/api/tele-calls?${q.toString()}`);
  },
  leadCallHistory: (leadId: string) => json<{ items: TeleCall[] }>(`/api/tele-calls/lead/${leadId}`),
  /** Telecalling > Meetup Farmers: farmers the field team registered at meetups, one page at a time. */
  listTeleMeetupFarmers: (params: { meetupId?: string; search?: string; page?: number; limit?: number }) => {
    const q = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== "") q.set(k, String(v));
    return json<TeleMeetupFarmersPage>(`/api/tele-calls/meetup-farmers?${q.toString()}`);
  },
  /** Ring the telecaller's mobile, then the meetup farmer - the same call flow as a lead. */
  placeMeetupFarmerCall: (meetupFarmerId: string) =>
    json<{ call: TeleCall }>("/api/tele-calls", { method: "POST", body: JSON.stringify({ meetupFarmerId }) }),
  /** A meetup farmer's earlier calls, newest first. */
  meetupFarmerCallHistory: (id: string) => json<{ items: TeleCall[] }>(`/api/tele-calls/meetup-farmer/${id}`),
  listFeedbacks: (params: { satisfaction?: Satisfaction; rating?: number; outcome?: TeleOutcome; search?: string; from?: string; to?: string; page?: number; limit?: number } & PlaceFilter) => {
    const q = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== "") q.set(k, String(v));
    return json<FeedbacksPage>(`/api/feedbacks?${q.toString()}`);
  },
  // Transcripts show their own progress, so they skip the page's loader bar (jsonRequest, not json).
  /** Which of these recordings have a transcript, for lists. */
  transcriptBriefs: (kind: TranscriptKind, ids: string[]) =>
    jsonRequest<{ items: Record<string, TranscriptBrief> }>(`/api/transcripts?kind=${kind}&ids=${ids.join(",")}`),
  /** The saved transcript, or null when it has not been made. */
  getTranscript: (kind: TranscriptKind, id: string) => jsonRequest<TranscriptAnswer>(`/api/transcripts/${kind}/${id}`),
  /** Transcribe now (up to a minute or two); `force` redoes a saved one. */
  createTranscript: (kind: TranscriptKind, id: string, force = false) =>
    jsonRequest<TranscriptAnswer>(`/api/transcripts/${kind}/${id}${force ? "?force=1" : ""}`, { method: "POST" }),
  /** Plays in an <audio> tag; streamed through the backend from Exotel. */
  teleCallRecordingUrl: (id: string) => `${API_URL}/api/exotel/recording/${id}`,
  /** Roles page: add, edit (name, description, colour, access) and delete a role. */
  createRole: (body: RoleInput) =>
    json<{ role: Role }>("/api/admin/roles", { method: "POST", body: JSON.stringify(body) }),
  updateRole: (key: AdminRole, body: RoleInput) =>
    json<{ role: Role }>(`/api/admin/roles/${encodeURIComponent(key)}`, { method: "PATCH", body: JSON.stringify(body) }),
  deleteRole: (key: AdminRole) =>
    json<{ key: string; message: string }>(`/api/admin/roles/${encodeURIComponent(key)}`, { method: "DELETE" }),

  // Users
  /**
   * Farmers, filtered server-side.
   *
   * `agronomist` ('none' for unassigned) is who looks after them now;
   * `onboardedBy` ('none' for added from the dashboard) is who registered them
   * in the field. `from`/`to` are yyyy-mm-dd on the registration date.
   */
  listFarmers: (opts?: {
    agronomist?: string;
    onboardedBy?: string;
    from?: string;
    to?: string;
  }) => {
    const q = new URLSearchParams();
    if (opts?.agronomist) q.set("agronomist", opts.agronomist);
    // "none" means nobody registered them in the field — added from here.
    if (opts?.onboardedBy) q.set("onboardedBy", opts.onboardedBy);
    if (opts?.from) q.set("from", opts.from);
    if (opts?.to) q.set("to", opts.to);
    const qs = q.toString();
    return json<Person[]>(`/api/users/farmers${qs ? `?${qs}` : ""}`);
  },
  /** Farmers a page at a time. Search and filters all applied server-side. */
  listFarmersPage: (params: {
    agronomist?: string;
    onboardedBy?: string;
    search?: string;
    /** Farmers holding at least one crop of this kind. */
    farmingType?: string;
    /** Where the farm is. Exact values, taken from `farmerPlaces` below. */
    district?: string;
    taluk?: string;
    village?: string;
    from?: string;
    to?: string;
    page?: number;
    limit?: number;
  }) => {
    const q = new URLSearchParams();
    if (params.agronomist) q.set("agronomist", params.agronomist);
    if (params.onboardedBy) q.set("onboardedBy", params.onboardedBy);
    if (params.search) q.set("search", params.search);
    if (params.farmingType) q.set("farmingType", params.farmingType);
    if (params.district) q.set("district", params.district);
    if (params.taluk) q.set("taluk", params.taluk);
    if (params.village) q.set("village", params.village);
    if (params.from) q.set("from", params.from);
    if (params.to) q.set("to", params.to);
    q.set("page", String(params.page ?? 1));
    q.set("limit", String(params.limit ?? 20));
    return json<Paged<Person>>(`/api/users/farmers?${q.toString()}`);
  },
  /**
   * Every farmer matching the same filters, not one page - for the Excel
   * download. Without `page` the server returns the whole list.
   */
  listFarmersAll: (params: {
    onboardedBy?: string;
    search?: string;
    farmingType?: string;
    district?: string;
    taluk?: string;
    village?: string;
    from?: string;
    to?: string;
  }) => {
    const q = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) if (v) q.set(k, v);
    return json<Person[]>(`/api/users/farmers?${q.toString()}`);
  },

  /**
   * The places farmers actually sit in, for the location dropdowns.
   *
   * Narrows as it goes: pass the chosen district to get only its taluks, and
   * the chosen taluk to get only its villages, so the dropdowns cannot offer a
   * combination that matches nothing.
   */
  farmerPlaces: (params: { state?: string; district?: string; taluk?: string } = {}) => {
    const q = new URLSearchParams();
    if (params.state) q.set("state", params.state);
    if (params.district) q.set("district", params.district);
    if (params.taluk) q.set("taluk", params.taluk);
    return json<{ states?: string[]; districts: string[]; taluks: string[]; villages: string[] }>(
      `/api/users/farmers/places?${q.toString()}`
    );
  },

  /**
   * EVERY district, taluk and village in a state - not only where farmers are.
   * For registering a farmer somewhere nobody has been yet. Spelled the way the
   * geocoder spells a drawn boundary, so a pick here never starts a duplicate.
   */
  places: (params: { state?: string; district?: string; taluk?: string } = {}) => {
    const q = new URLSearchParams();
    if (params.state) q.set("state", params.state);
    if (params.district) q.set("district", params.district);
    if (params.taluk) q.set("taluk", params.taluk);
    return json<{ states: string[]; districts: string[]; taluks: string[]; villages: string[] }>(
      `/api/places?${q.toString()}`
    );
  },

  /**
   * Find a village by name, for one no farmer is registered in yet. Empty list
   * on any failure - the geocoder is a third party and a slow one.
   */
  searchPlaces: (query: string) =>
    json<{ places: PlaceHit[] }>(`/api/fpos/area/search?q=${encodeURIComponent(query)}`),

  /** Agronomists a page at a time. The farmer counts cover the given window. */
  listAgronomistsPage: (params: {
    search?: string;
    from?: string;
    to?: string;
    page?: number;
    limit?: number;
  }) => {
    const q = new URLSearchParams();
    if (params.search) q.set("search", params.search);
    if (params.from) q.set("from", params.from);
    if (params.to) q.set("to", params.to);
    q.set("page", String(params.page ?? 1));
    q.set("limit", String(params.limit ?? 20));
    return json<Paged<Person>>(`/api/users/agronomists?${q.toString()}`);
  },

  createFarmer: (body: {
    name: string;
    mobile: string;
    agronomistId?: string | null;
    /** The crops they grow, if known. Each needs its planting date (`dop`). */
    crops?: {
      name: string;
      variety?: string;
      /**
       * "contract" or "regular". Anything else is read as contract by the
       * server, matching the crop schema's own default.
       */
      farmingType?: string;
      dop: string;
      /** In acres. */
      area?: number | null;
    }[];
    /** yyyy-mm-dd — the day the assigned agronomist should visit. */
    visitDate?: string | null;
    /**
     * Where the farm is. The server files each part under the spelling already
     * in use, and the geocoder replaces it once a boundary is drawn.
     */
    farmAddress?: { state?: string; district?: string; taluk?: string; village?: string };
    /** The farm's GPS point, both or neither. With no place picked, the place is named from it. */
    location?: { latitude: number | null; longitude: number | null };
    /** The same enquiry questions the app asks at onboarding. */
    enquiry?: EnquiryAnswers;
    /** The dialer call this farmer was onboarded on: its recording becomes their onboarding audio. */
    callId?: string;
  }) => json<Person>("/api/users/farmers", { method: "POST", body: JSON.stringify(body) }),
  /**
   * Edit a farmer. Every field is optional and only what is sent is touched, so
   * renaming someone cannot clear the follow-up they are owed.
   *
   * `nextFollowUpAt` is an ISO instant, or null to clear it.
   */
  updateFarmer: (
    id: string,
    body: {
      name?: string;
      mobile?: string;
      nextFollowUpAt?: string | null;
      followUpNote?: string;
      /** The day the office wants them visited. Shows under To visit in the app. */
      visitDate?: string | null;
      /**
       * "No visit needed". `skipReason` is required when setting it, and
       * setting it clears any date owed. `false` lifts the skip.
       */
      skipped?: boolean;
      skipReason?: string;
      /** Corrects where the farm is; the next boundary drawn no longer replaces it. */
      farmAddress?: { state?: string; district?: string; taluk?: string; village?: string };
      /**
       * The farm's GPS point; both null clears it. Saved without a farmAddress
       * in the same edit, the place is named from it.
       */
      location?: { latitude: number | null; longitude: number | null };
      /** The farmer's enquiry; saved into its history like one from the app. */
      enquiry?: EnquiryAnswers;
    }
  ) =>
    json<Person>(`/api/users/farmers/${id}`, { method: "PATCH", body: JSON.stringify(body) }),
  // `from`/`to` (yyyy-mm-dd) narrow the onboarded/assigned counts to farmers
  // registered in that window.
  /** `includeAttendance` adds attendance staff - for tracking pickers, never for assigning farmers. */
  listAgronomists: (range?: { from?: string; to?: string; includeAttendance?: boolean }) => {
    const q = new URLSearchParams();
    if (range?.from) q.set("from", range.from);
    if (range?.to) q.set("to", range.to);
    if (range?.includeAttendance) q.set("include", "attendance");
    const qs = q.toString();
    return json<Person[]>(`/api/users/agronomists${qs ? `?${qs}` : ""}`);
  },
  getUser: (id: string) => json<Person & { role: string }>(`/api/users/${id}`),
  /**
   * Assign (or unassign, with null) a farmer's agronomist.
   *
   * `visitDate` is only sent when given: omitting it leaves any date already on
   * the farmer alone, whereas passing "" clears it. Unassigning clears it
   * server-side regardless — a visit day with nobody to do it means nothing.
   */
  assignAgronomist: (farmerId: string, agronomistId: string | null, visitDate?: string | null) =>
    json<Person>(`/api/users/${farmerId}/agronomist`, {
      method: "PATCH",
      body: JSON.stringify(visitDate === undefined ? { agronomistId } : { agronomistId, visitDate }),
    }),
  listUserCrops: (userId: string) => json<Crop[]>(`/api/users/${userId}/crops`),

  // Crop Pulse. `refresh` skips the stored reading and asks the source again.
  /**
   * As of `date` (yyyy-mm-dd, the end of the date filter) when given: that day,
   * its neighbours, and the risk around it. `from` (the filter's start) pulls
   * in every day back to it.
   */
  getFarmWeather: (id: string, refresh = false, date?: string, from?: string) => {
    const q = new URLSearchParams();
    if (refresh) q.set("refresh", "1");
    if (date) q.set("date", date);
    if (from) q.set("from", from);
    const qs = q.toString();
    return json<FarmWeather | InsightMissing>(`/api/users/${id}/insights/weather${qs ? `?${qs}` : ""}`);
  },
  getFarmSoil: (id: string, refresh = false) =>
    json<FarmSoil | InsightMissing>(`/api/users/${id}/insights/soil${refresh ? "?refresh=1" : ""}`),
  getFarmSatellite: (id: string, refresh = false) =>
    json<FarmSatellite | InsightMissing>(`/api/users/${id}/insights/satellite${refresh ? "?refresh=1" : ""}`),
  /**
   * One satellite pass over the farm as a PNG, fetched with the sign-in token
   * and handed back as an object URL. The caller revokes it.
   */
  /** One pass as a picture; kind "photo" (item "") is the sharp, undated Esri photo of the same box. */
  farmSatelliteImage: async (id: string, item: string, kind: "tc" | "ndvi" | "ndmi" | "photo", size: 256 | 512 = 512) => {
    const q = new URLSearchParams({ item, kind, size: String(size) });
    const res = await fetch(`${API_URL}/api/users/${id}/insights/satellite/image?${q}`, { headers: authHeaders() });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      throw new Error((data as { message?: string })?.message || `Picture failed (${res.status})`);
    }
    return URL.createObjectURL(await res.blob());
  },
  listSoilTests: (id: string) => json<SoilTest[]>(`/api/users/${id}/soil-tests`),
  addSoilTest: (id: string, body: SoilTestInput) =>
    json<SoilTest>(`/api/users/${id}/soil-tests`, { method: "POST", body: JSON.stringify(body) }),
  deleteSoilTest: (id: string, testId: string) =>
    json<{ ok: true }>(`/api/users/${id}/soil-tests/${testId}`, { method: "DELETE" }),
  /** Disease reports field staff raised for this farmer. */
  listFarmerDiseaseReports: (farmerId: string) =>
    json<DiseaseReport[]>(`/api/disease-reports?farmer=${encodeURIComponent(farmerId)}`),
  addUserCrop: (
    userId: string,
    body: { name: string; variety?: string; farmingType?: string; dop?: string | null; area?: number | null }
  ) => json<Crop>(`/api/users/${userId}/crops`, { method: "POST", body: JSON.stringify(body) }),
  // Fill in or correct details on an existing crop — usually a missing D.O.P,
  // which the whole Package of Practices schedule is counted from.
  updateCrop: (
    cropId: string,
    body: { variety?: string; dop?: string | null; area?: number | null }
  ) => json<Crop>(`/api/crops/${cropId}`, { method: "PATCH", body: JSON.stringify(body) }),
  deleteCrop: (cropId: string) =>
    json<{ message?: string }>(`/api/crops/${cropId}`, { method: "DELETE" }),
  getPractices: (crop: string) =>
    json<PackageOfPractices>(`/api/practices/${encodeURIComponent(crop)}`),
  listUserOrders: (userId: string) => json<Order[]>(`/api/orders/user/${userId}`),

  // Package of Practices
  listPractices: () => json<Practice[]>("/api/practices"),
  createPractice: (body: { crop: string; durationDays: number; steps: PopStep[] }) =>
    json<Practice>("/api/practices", { method: "POST", body: JSON.stringify(body) }),
  updatePractice: (crop: string, body: { crop?: string; durationDays: number; steps: PopStep[] }) =>
    json<Practice>(`/api/practices/${encodeURIComponent(crop)}`, {
      method: "PUT",
      body: JSON.stringify(body),
    }),
  deletePractice: (crop: string) =>
    json<{ message: string }>(`/api/practices/${encodeURIComponent(crop)}`, { method: "DELETE" }),

  // Orders
  listOrders: (status?: string) =>
    json<Order[]>(`/api/orders${status ? `?status=${status}` : ""}`),
  updateOrderStatus: (id: string, status: OrderStatus) =>
    json<Order>(`/api/orders/${id}/status`, {
      method: "PATCH",
      body: JSON.stringify({ status }),
    }),

  // Products
  listProducts: () => json<Product[]>("/api/products"),

  /**
   * Products a page at a time, searched on the server.
   *
   * Separate from `listProducts` above because several screens still want the
   * whole catalogue for a dropdown, and sending `page` changes the shape.
   */
  listProductsPage: (params: { search?: string; page?: number; limit?: number }) => {
    const q = new URLSearchParams();
    if (params.search) q.set("search", params.search);
    q.set("page", String(params.page ?? 1));
    q.set("limit", String(params.limit ?? 20));
    return json<Paged<Product>>(`/api/products?${q.toString()}`);
  },
  createProduct: (data: FormData) => form<Product>("/api/products", "POST", data),
  updateProduct: (id: string, data: FormData) => form<Product>(`/api/products/${id}`, "PUT", data),
  deleteProduct: (id: string) =>
    json<{ message: string }>(`/api/products/${id}`, { method: "DELETE" }),

  // Call logs (agronomist -> farmer, recorded via Plivo)
  listCallLogs: () => json<CallLog[]>("/api/call-logs"),

  // Daily reports submitted by field agents
  /** `from` / `to` are YYYY-MM-DD days; omit both for every report. */
  listDailyReports: (params: { from?: string; to?: string; user?: string } = {}) => {
    const q = new URLSearchParams();
    if (params.from) q.set("from", params.from);
    if (params.to) q.set("to", params.to);
    if (params.user) q.set("user", params.user);
    const s = q.toString();
    return json<DailyReport[]>(`/api/daily-reports${s ? `?${s}` : ""}`);
  },

  /**
   * Download the Daily Reports PDF for the page's filters: one salesperson's
   * report for the range, or the whole team's for a single day. Fetched with
   * the sign-in token (it is not a public link) and saved as a file.
   */
  downloadDailyReportsPdf: async (params: { from: string; to: string; user?: string }) => {
    const q = new URLSearchParams({ from: params.from, to: params.to });
    if (params.user) q.set("user", params.user);
    const accent = typeof document !== "undefined" ? document.documentElement.getAttribute("data-accent") : null;
    if (accent) q.set("accent", accent);
    const res = await fetch(`${API_URL}/api/daily-reports.pdf?${q.toString()}`, { headers: authHeaders(), cache: "no-store" });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      throw new Error((data as { message?: string })?.message || `Download failed (${res.status})`);
    }
    const name = /filename="([^"]+)"/.exec(res.headers.get("Content-Disposition") || "")?.[1] || "daily-report.pdf";
    const url = URL.createObjectURL(await res.blob());
    const a = document.createElement("a");
    a.href = url;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  },

  // ---- Field Operations > Users: CRUD over cf_users (farmers and agronomists).
  listFieldUsers: (params: { role?: string; status?: "live" | "deleted"; search?: string; page?: number; limit?: number }) => {
    const q = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== "") q.set(k, String(v));
    return json<FieldUsersPage>(`/api/field-users?${q}`);
  },
  createFieldUser: (body: FieldUserInput) =>
    json<FieldUser>("/api/field-users", { method: "POST", body: JSON.stringify(body) }),
  updateFieldUser: (id: string, body: FieldUserInput) =>
    json<FieldUser>(`/api/field-users/${id}`, { method: "PATCH", body: JSON.stringify(body) }),
  deleteFieldUser: (id: string) => json<FieldUser>(`/api/field-users/${id}`, { method: "DELETE" }),
  restoreFieldUser: (id: string) => json<FieldUser>(`/api/field-users/${id}/restore`, { method: "POST" }),

  // ---- Website: open roles on the careers page (Management > Jobs)
  // ---- Field Operations > Recordings (made in the app)
  listRecordings: (params: { reason?: string; user?: string; from?: string; to?: string; page?: number; limit?: number }) => {
    const q = new URLSearchParams(
      Object.entries({ ...params, page: String(params.page ?? 1), limit: String(params.limit ?? 20) }).filter(
        ([, v]) => v != null && v !== ""
      ) as [string, string][]
    ).toString();
    return json<FieldRecordingPage>(`/api/recordings?${q}`);
  },

  listJobs: (params: { search?: string; department?: string; active?: "true" | "false" } = {}) => {
    const q = new URLSearchParams(Object.entries(params).filter(([, v]) => v) as [string, string][]).toString();
    return json<{ items: WebsiteJob[]; departments: string[]; employmentTypes: string[] }>(
      `/api/website/admin/jobs${q ? `?${q}` : ""}`
    );
  },
  createJob: (body: WebsiteJobInput) =>
    json<WebsiteJob>("/api/website/admin/jobs", { method: "POST", body: JSON.stringify(body) }),
  updateJob: (id: string, body: Partial<WebsiteJobInput>) =>
    json<WebsiteJob>(`/api/website/admin/jobs/${id}`, { method: "PATCH", body: JSON.stringify(body) }),
  deleteJob: (id: string) => json<{ message: string }>(`/api/website/admin/jobs/${id}`, { method: "DELETE" }),

  // ---- Regions: which taluk an agronomist works out of, and so which series
  // numbers their bills.
  listRegions: () => json<Region[]>("/api/regions"),
  createRegion: (body: { district: string; taluk: string; code: string }) =>
    json<Region>("/api/regions", { method: "POST", body: JSON.stringify(body) }),
  updateRegion: (id: string, body: { district?: string; taluk?: string; code?: string }) =>
    json<Region>(`/api/regions/${id}`, { method: "PUT", body: JSON.stringify(body) }),
  deleteRegion: (id: string) =>
    json<{ message: string; id: string }>(`/api/regions/${id}`, { method: "DELETE" }),
  /** Send no id to unmap: their sales fall back to the year-based numbering. */
  setAgronomistRegion: (agronomistId: string, regionId: string | null) =>
    json<Person>(`/api/regions/agronomists/${agronomistId}`, {
      method: "PUT",
      body: JSON.stringify({ regionId }),
    }),

  /**
   * Correct a sale that was already recorded.
   *
   * Sends what was ENTERED — quantities, prices, and a discount as a number
   * plus what it means — never the totals. The server recomputes the money, so
   * the edit screen cannot become a way around the arithmetic every other
   * route obeys. Omitted fields are left as they are.
   */
  updateProductSale: (
    id: string,
    body: {
      items: {
        productId: string;
        variantId?: string | null;
        qty: number;
        unitPrice: number;
        discount?: number;
        discountType?: "rs" | "pct";
      }[];
      discount?: number;
      discountType?: "rs" | "pct";
      /** Courier / other charges. Omit to leave the stored figure alone. */
      otherCharges?: number;
      /** One buyer, never both. Send neither to leave the sale where it is. */
      farmerId?: string | null;
      fpoId?: string | null;
      agronomistId?: string;
      cropName?: string;
      notes?: string;
      /** The bill's own number. Must be unique across every sale. */
      invoiceNo?: string;
      /** A full instant, not a bare date — a bare one is read as UTC midnight. */
      soldAt?: string;
      editedBy?: string;
      reason?: string;
    }
  ) =>
    json<ProductSale>(`/api/product-sales/${id}`, {
      method: "PUT",
      body: JSON.stringify(body),
    }),

  /**
   * Remove a sale entered by mistake or twice. Admin only (the server checks).
   * Permanent: the sale and its bill are gone, and the products return to the
   * agronomist's stock, which is worked out from the sales that remain.
   */
  deleteProductSale: (id: string) =>
    json<{ deleted: boolean; _id: string }>(`/api/product-sales/${id}`, { method: "DELETE" }),

  /** The bill for one field sale, as a PDF — the same one the app hands over. */
  saleInvoicePdfUrl: (saleId: string) => `${API_URL}/api/product-sales/${saleId}/pdf`,

  /**
   * One agent's whole day: the records behind the counts on a report.
   *
   * The same endpoint the app's "View my day in full" uses, so the dashboard
   * and the agent's own phone can never show a different day.
   */
  getDayReport: (userId: string, date?: string) => {
    const q = new URLSearchParams({ user: userId });
    if (date) q.set("date", date);
    return json<DayReport>(`/api/day-report?${q.toString()}`);
  },

  /** The same day as a PDF, generated server-side. */
  dayReportPdfUrl: (userId: string, date?: string) => {
    const q = new URLSearchParams({ user: userId });
    if (date) q.set("date", date);
    // The PDF takes the dashboard's accent colour.
    const accent = typeof document !== "undefined" ? document.documentElement.getAttribute("data-accent") : null;
    if (accent) q.set("accent", accent);
    return `${API_URL}/api/day-report.pdf?${q.toString()}`;
  },

  // Farm visits logged by agronomists
  listVisits: (params: { agronomist?: string; from?: string; to?: string; farmer?: string } = {}) => {
    const q = new URLSearchParams();
    if (params.agronomist) q.set("agronomist", params.agronomist);
    if (params.from) q.set("from", params.from);
    if (params.to) q.set("to", params.to);
    if (params.farmer) q.set("farmer", params.farmer);
    return json<Visit[]>(`/api/visits?${q.toString()}`);
  },
  /** One row per farmer visited, counted over every visit in the window (no 500 cap). */
  visitsByFarmer: (params: { agronomist?: string; from?: string; to?: string } = {}) => {
    const q = new URLSearchParams();
    if (params.agronomist) q.set("agronomist", params.agronomist);
    if (params.from) q.set("from", params.from);
    if (params.to) q.set("to", params.to);
    return json<FarmerVisitSummary[]>(`/api/visits/by-farmer?${q.toString()}`);
  },
  /** One row per agronomist: visits, farmers covered, repeat visits, days in the field. */
  visitsByAgronomist: (params: { agronomist?: string; from?: string; to?: string } = {}) => {
    const q = new URLSearchParams();
    if (params.agronomist) q.set("agronomist", params.agronomist);
    if (params.from) q.set("from", params.from);
    if (params.to) q.set("to", params.to);
    return json<AgronomistVisitSummary[]>(`/api/visits/by-agronomist?${q.toString()}`);
  },

  // Crops reported as diseased, and the advice sent back.
  /** Acreage split by contract vs regular farming, with a per-crop breakdown. */
  getAcreage: () => json<Acreage>("/api/crops/acreage"),

  listDiseaseReports: (status?: "open" | "answered") =>
    json<DiseaseReport[]>(`/api/disease-reports${status ? `?status=${status}` : ""}`),

  // FPOs onboarded by field agents. `search` covers only the names and numbers
  // of everyone on the record; role, crop and area are separate filters.
  listFpos: (params?: {
    search?: string;
    role?: string;
    crop?: string;
    agronomist?: string;
    district?: string;
    taluk?: string;
  }) => {
    const q = new URLSearchParams();
    if (params?.search) q.set("search", params.search);
    if (params?.role) q.set("role", params.role);
    if (params?.crop) q.set("crop", params.crop);
    if (params?.agronomist) q.set("agronomist", params.agronomist);
    if (params?.district) q.set("district", params.district);
    if (params?.taluk) q.set("taluk", params.taluk);
    const qs = q.toString();
    return json<Fpo[]>(`/api/fpos${qs ? `?${qs}` : ""}`);
  },

  /**
   * The same list, a page at a time. `total` and `totals` cover everything the
   * filters match, not just the page, so the footer can state real figures
   * without the dashboard holding every row.
   */
  listFposPage: (params: {
    search?: string;
    role?: string;
    crop?: string;
    agronomist?: string;
    district?: string;
    taluk?: string;
    from?: string;
    to?: string;
    page?: number;
    limit?: number;
  }) => {
    const q = new URLSearchParams();
    if (params.search) q.set("search", params.search);
    if (params.role) q.set("role", params.role);
    if (params.crop) q.set("crop", params.crop);
    if (params.agronomist) q.set("agronomist", params.agronomist);
    if (params.district) q.set("district", params.district);
    if (params.taluk) q.set("taluk", params.taluk);
    if (params.from) q.set("from", params.from);
    if (params.to) q.set("to", params.to);
    q.set("page", String(params.page ?? 1));
    q.set("limit", String(params.limit ?? 12));
    return json<FpoPage>(`/api/fpos?${q.toString()}`);
  },

  // Tracked work days. The list omits routes — they are thousands of points each.
  listTracking: (params?: { userId?: string; from?: string; to?: string }) => {
    const q = new URLSearchParams();
    if (params?.userId) q.set("user", params.userId);
    if (params?.from) q.set("from", params.from);
    if (params?.to) q.set("to", params.to);
    const qs = q.toString();
    return json<TrackingSession[]>(`/api/tracking${qs ? `?${qs}` : ""}`);
  },
  /**
   * Tracking a page at a time. `totals` covers every session the filters
   * match, not just the page — distance and hours describe a period, and a
   * figure that grew while paging would describe nothing at all.
   */
  listTrackingPage: (params: {
    userId?: string;
    search?: string;
    from?: string;
    to?: string;
    page?: number;
    limit?: number;
  }) => {
    const q = new URLSearchParams();
    if (params.userId) q.set("user", params.userId);
    if (params.search) q.set("search", params.search);
    if (params.from) q.set("from", params.from);
    if (params.to) q.set("to", params.to);
    q.set("page", String(params.page ?? 1));
    q.set("limit", String(params.limit ?? 20));
    return json<
      Paged<TrackingSession> & {
        /** Agents with no session that day — only when from === to. */
        notStarted?: NotStartedAgent[];
        totals: { km: number; hours: number; tracked: number; live: number; off: number };
      }
    >(`/api/tracking?${q.toString()}`);
  },

  /** Field Operations > Map: every agent's route on one day (YYYY-MM-DD; default today). */
  trackingLiveMap: (date?: string) =>
    json<LiveMap>(`/api/tracking/live-map${date ? `?date=${encodeURIComponent(date)}` : ""}`),
  /** Hide a staff member from the Tracking page, or show them again. Their app keeps tracking. */
  setTrackingHidden: (userId: string, hidden: boolean) =>
    json<{ _id: string; name: string; hidden: boolean }>(`/api/tracking/visibility/${userId}`, {
      method: "PATCH",
      body: JSON.stringify({ hidden }),
    }),
  /** One session WITH its route, for the map. */
  getTrackingSession: (id: string) => json<TrackingSession>(`/api/tracking/${id}`),
  /** The session's route snapped to the roads driven; source "none" when unavailable. */
  trackingRoadRoute: (id: string) => json<RoadRoute>(`/api/tracking/${id}/road-route`),
  /** The day's audio (START to END) uploaded so far, oldest part first. Admin only. */
  trackingRecordings: (id: string) => json<SessionAudioSegment[]>(`/api/tracking/${id}/recordings`),

  /**
   * The place a route point sits in, and the farmers around it.
   *
   * Defaults to the session's last fix; pass `lat`/`lng` to ask about a
   * different dot on the map.
   */
  getTrackingNearby: (
    id: string,
    params?: { lat?: number; lng?: number; radiusKm?: number }
  ) => {
    const q = new URLSearchParams();
    if (params?.lat != null) q.set("lat", String(params.lat));
    if (params?.lng != null) q.set("lng", String(params.lng));
    if (params?.radiusKm != null) q.set("radiusKm", String(params.radiusKm));
    const qs = q.toString();
    return json<NearbyResult>(`/api/tracking/${id}/nearby${qs ? `?${qs}` : ""}`);
  },
  /** Farmers around any point (a visit's location); `agronomist` marks their own farmers. */
  getNearbyPoint: (params: { lat: number; lng: number; radiusKm?: number; agronomist?: string }) => {
    const q = new URLSearchParams({ lat: String(params.lat), lng: String(params.lng) });
    if (params.radiusKm != null) q.set("radiusKm", String(params.radiusKm));
    if (params.agronomist) q.set("agronomist", params.agronomist);
    return json<NearbyResult>(`/api/tracking/nearby?${q.toString()}`);
  },

  /** A single agent's measured numbers for one day. `date` is yyyy-mm-dd. */
  getDayStats: (userId: string, date?: string) => {
    const q = new URLSearchParams({ user: userId });
    if (date) q.set("date", date);
    return json<DayStats>(`/api/day-stats?${q.toString()}`);
  },

  // Products sold to farmers on the field. Optional filters narrow the list.
  listProductSales: (params?: {
    agronomistId?: string;
    farmerId?: string;
    since?: string;
    /**
     * A closed window, as yyyy-mm-dd. Converted to local-midnight instants
     * here: sent bare, they are read as UTC — 05:30 in IST — so a sale made
     * early on the first morning would fall outside its own day.
     */
    from?: string;
    to?: string;
    /**
     * Attach each buyer's recorded acreage. Costs an extra aggregate, so it is
     * asked for only where it is shown.
     */
    withAcres?: boolean;
  }) => {
    const q = new URLSearchParams();
    if (params?.agronomistId) q.set("agronomist", params.agronomistId);
    if (params?.withAcres) q.set("withAcres", "1");
    if (params?.farmerId) q.set("farmer", params.farmerId);
    if (params?.since) q.set("since", params.since);
    if (params?.from) q.set("from", new Date(`${params.from}T00:00:00`).toISOString());
    if (params?.to) q.set("to", new Date(`${params.to}T23:59:59.999`).toISOString());
    const qs = q.toString();
    return json<ProductSale[]>(`/api/product-sales${qs ? `?${qs}` : ""}`);
  },

  // Crop catalog (crops a farmer can pick from in the app)
  listCropCatalog: () => json<CatalogCrop[]>("/api/crop-catalog"),
  createCropCatalog: (data: FormData) => form<CatalogCrop>("/api/crop-catalog", "POST", data),
  updateCropCatalog: (id: string, data: FormData) =>
    form<CatalogCrop>(`/api/crop-catalog/${id}`, "PUT", data),
  deleteCropCatalog: (id: string) =>
    json<{ message: string }>(`/api/crop-catalog/${id}`, { method: "DELETE" }),

  stockSummary: () => json<StockSummaryRow[]>("/api/stock"),
  stockByProduct: () => json<ProductStockRow[]>("/api/stock/products"),
  staffStock: (id: string) => json<StaffStock>(`/api/stock/staff/${id}`),
  /** Split central stock across several salespeople in one go. */
  distributeStock: (body: {
    /** The distribution warehouse it comes out of. */
    warehouse: string;
    allocations: { staff: string; items: { product: string; variant?: string | null; qty: number }[] }[];
    note?: string;
    at?: string;
  }) => json<{ people: number; entries: number }>("/api/stock/distribute", { method: "POST", body: JSON.stringify(body) }),
  /** Every stock movement, newest first: received, issued to whom, returned, sold. */
  stockHistory: (params: {
    kind?: StockHistoryKind[];
    staff?: string;
    warehouse?: string;
    product?: string;
    from?: string;
    to?: string;
    page?: number;
    limit?: number;
  } = {}) => {
    const q = new URLSearchParams();
    if (params.kind?.length) q.set("kind", params.kind.join(","));
    if (params.staff) q.set("staff", params.staff);
    if (params.warehouse) q.set("warehouse", params.warehouse);
    if (params.product) q.set("product", params.product);
    if (params.from) q.set("from", params.from);
    if (params.to) q.set("to", params.to);
    q.set("page", String(params.page ?? 1));
    q.set("limit", String(params.limit ?? 50));
    return json<StockHistory>(`/api/stock/history?${q.toString()}`);
  },
  /** The warehouses: all combined, or one (with `warehouse`). */
  storeStock: (warehouse?: string) =>
    json<StoreStock>(`/api/stock/store${warehouse ? `?warehouse=${encodeURIComponent(warehouse)}` : ""}`),
  listWarehouses: () => json<Warehouse[]>("/api/stock/warehouses"),
  createWarehouse: (body: { name: string; code: string; kind: WarehouseKind; district?: string; address?: string }) =>
    json<Warehouse>("/api/stock/warehouses", { method: "POST", body: JSON.stringify(body) }),
  updateWarehouse: (
    id: string,
    body: Partial<{ name: string; kind: WarehouseKind; district: string; address: string; active: boolean; sort: number }>
  ) => json<Warehouse>(`/api/stock/warehouses/${id}`, { method: "PATCH", body: JSON.stringify(body) }),
  /** Move stock between warehouses (Gokak → Chamarajanagar). */
  transferStock: (body: {
    from: string;
    to: string;
    items: { product: string; variant?: string | null; qty: number }[];
    note?: string;
    at?: string;
  }) =>
    json<{ transferId: string; from: string; to: string; lines: number; units: number }>("/api/stock/transfer", {
      method: "POST",
      body: JSON.stringify(body),
    }),
  addStoreStock: (body: {
    warehouse: string;
    type: StoreEntryType;
    items: { product: string; variant?: string | null; qty: number }[];
    note?: string;
    at?: string;
  }) => json<StoreMovement[]>("/api/stock/store/movements", { method: "POST", body: JSON.stringify(body) }),
  addStock: (body: {
    staff: string;
    type: StockEntryType;
    /** Issue / return: the distribution warehouse. */
    warehouse?: string;
    items: { product: string; variant?: string | null; qty: number }[];
    note?: string;
    at?: string;
  }) => json<StockMovement[]>("/api/stock/movements", { method: "POST", body: JSON.stringify(body) }),
};
