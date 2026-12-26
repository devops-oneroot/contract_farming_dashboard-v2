import type { Admin, AdminRole, PermAction, RoleColor } from "./api";

/**
 * The dashboard's modules, as the server knows them (backend src/utils/rbac.js),
 * with the pages each one owns. A signed-in account carries the modules its
 * role may open; the menu, the home page and every page check against them.
 * The server enforces the same list - hiding things here is for tidiness.
 */
/**
 * One module per left-menu item, in the menu's order, so each is granted on
 * its own. `group` is the menu section, shown on the Roles page.
 */
export const MODULE_INFO: Record<string, { label: string; hrefs: string[]; group: string; hint?: string }> = {
  dashboard: { label: "Dashboard", hrefs: ["/"], group: "Dashboard" },
  leads: {
    label: "Leads",
    hrefs: ["/leads"],
    group: "Telecalling",
    hint: "View = leads and farmers list · Edit = change Source",
  },
  feedbacks: {
    label: "Feedbacks",
    hrefs: ["/feedbacks"],
    group: "Telecalling",
    hint: "View = feedback list · Edit = change a call's feedback",
  },
  telecalls: { label: "Calls (Telecalling)", hrefs: ["/tele-calls"], group: "Telecalling" },
  // Not a page: whether this role may place calls (the dialer and every Call button).
  calling: {
    label: "Call button",
    hrefs: [],
    group: "Telecalling",
    hint: "On = the dialer and every Call button · off = no calling",
  },
  meetup_farmers: { label: "Meetup Farmers", hrefs: ["/meetup-farmers"], group: "Telecalling" },
  enquiries: { label: "Enquiries", hrefs: ["/enquiries"], group: "Telecalling" },
  meta_ads: {
    label: "Meta Ads",
    hrefs: ["/meta-ads"],
    group: "Telecalling",
    hint: "View = ad spend and leads from Meta · Edit = save follow-ups",
  },
  farmers: { label: "Farmers", hrefs: ["/farmers"], group: "People" },
  fpos: { label: "FPOs", hrefs: ["/fpos"], group: "People" },
  agronomists: { label: "Agronomists", hrefs: ["/agronomists"], group: "People" },
  land: { label: "Land Under Cultivation", hrefs: ["/land"], group: "People" },
  crops: { label: "Crops", hrefs: ["/crops"], group: "Inventory" },
  products: { label: "Products", hrefs: ["/products"], group: "Inventory" },
  field_sales: { label: "Field Sales", hrefs: ["/field-sales"], group: "Sales & Stock" },
  stock: { label: "Stock", hrefs: ["/stock"], group: "Sales & Stock" },
  analysis: { label: "Sales Analysis", hrefs: ["/analysis"], group: "Sales & Stock" },
  calls: { label: "Calls (Field)", hrefs: ["/calls"], group: "Field Operations" },
  visits: { label: "Farm Visits", hrefs: ["/visits"], group: "Field Operations" },
  tracking: { label: "Tracking", hrefs: ["/tracking"], group: "Field Operations" },
  crop_growth: { label: "Crop Growth", hrefs: ["/satellite"], group: "Field Operations" },
  disease_reports: { label: "Disease Reports", hrefs: ["/disease-reports"], group: "Field Operations" },
  daily_reports: { label: "Daily Reports", hrefs: ["/reports"], group: "Field Operations" },
  recordings: { label: "Recordings", hrefs: ["/recordings"], group: "Field Operations" },
  field_users: { label: "App Users", hrefs: ["/field-users"], group: "Field Operations" },
  users: { label: "Users", hrefs: ["/account"], group: "Others" },
  // Before Daily report: the old /settings/roles link belongs to Roles.
  roles: { label: "Roles & Access", hrefs: ["/roles", "/settings/roles"], group: "Others" },
  whatsapp_report: { label: "Daily report (WhatsApp)", hrefs: ["/settings"], group: "Others" },
  jobs: { label: "OneRoot Website Jobs", hrefs: ["/jobs"], group: "Others" },
  farmer_meetups: { label: "Farmer Meetup", hrefs: ["/farmer-meetups"], group: "Others" },
  // Not in the menu: a farmer's orders.
  orders: { label: "Orders", hrefs: ["/orders"], group: "Not in the menu" },
  // Not a page: whether this role sees full phone numbers on every screen.
  phone_numbers: {
    label: "Phone numbers",
    hrefs: [],
    group: "Privacy",
    hint: "View = full numbers everywhere · off = hidden as +91 87*****635",
  },
};

/** The built-in roles' names - used only until the role list (with any renames) has loaded. */
export const ROLE_LABELS: Record<string, string> = {
  super_admin: "Super admin",
  admin: "Admin",
  sales_manager: "Sales Manager",
  sales_support: "Sales Support",
  stock_incharge: "Stock in-charge",
  telecaller: "Telecaller",
};

/** Tailwind classes for each chip colour a role can take (spelt out so Tailwind keeps them). */
export const COLOR_STYLE: Record<RoleColor, string> = {
  brand: "bg-brand-100 text-brand-800 dark:bg-brand-500/15 dark:text-brand-300",
  zinc: "bg-zinc-100 text-zinc-700 dark:bg-zinc-900 dark:text-zinc-300",
  blue: "bg-blue-50 text-blue-700 dark:bg-blue-950/50 dark:text-blue-300",
  teal: "bg-teal-50 text-teal-700 dark:bg-teal-950/50 dark:text-teal-300",
  indigo: "bg-indigo-50 text-indigo-700 dark:bg-indigo-950/50 dark:text-indigo-300",
  pink: "bg-pink-50 text-pink-700 dark:bg-pink-950/50 dark:text-pink-300",
  amber: "bg-amber-50 text-amber-800 dark:bg-amber-950/50 dark:text-amber-300",
  emerald: "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300",
  violet: "bg-violet-50 text-violet-700 dark:bg-violet-950/50 dark:text-violet-300",
  red: "bg-red-50 text-red-700 dark:bg-red-950/50 dark:text-red-300",
};

/** A swatch for each colour, for the colour picker. */
export const COLOR_DOT: Record<RoleColor, string> = {
  brand: "bg-brand-500",
  zinc: "bg-zinc-500",
  blue: "bg-blue-500",
  teal: "bg-teal-500",
  indigo: "bg-indigo-500",
  pink: "bg-pink-500",
  amber: "bg-amber-500",
  emerald: "bg-emerald-500",
  violet: "bg-violet-500",
  red: "bg-red-500",
};

/** The built-in roles' colours, for a backend that does not send them. */
const DEFAULT_COLOR: Record<string, RoleColor> = {
  super_admin: "brand",
  admin: "zinc",
  sales_manager: "blue",
  sales_support: "teal",
  stock_incharge: "indigo",
  telecaller: "pink",
};

/** The chip classes for a role (or an account): its colour, else the built-in one, else grey. */
export function roleStyle(r?: { key?: string; role?: string; color?: RoleColor; roleColor?: RoleColor } | string) {
  if (typeof r === "string" || !r) return COLOR_STYLE[DEFAULT_COLOR[r ?? "admin"] ?? "zinc"];
  const color = r.color ?? r.roleColor ?? DEFAULT_COLOR[r.key ?? r.role ?? "admin"] ?? "zinc";
  return COLOR_STYLE[color] ?? COLOR_STYLE.zinc;
}

/** "field_officer" -> "Field officer": a readable name for a role key with no label to hand. */
const fromKey = (k: string) => (k.charAt(0).toUpperCase() + k.slice(1)).replace(/_/g, " ");

/** A role's name: the label sent with it, else the built-in name, else made from the key. */
export const roleLabel = (r?: AdminRole, label?: string) =>
  label || ROLE_LABELS[r ?? "admin"] || fromKey(r ?? "admin");

/** The module a page belongs to (detail pages take their section's), or null for none. */
export function moduleForPath(pathname: string): string | null {
  for (const [key, m] of Object.entries(MODULE_INFO)) {
    for (const h of m.hrefs) {
      if (h === "/" ? pathname === "/" : pathname === h || pathname.startsWith(h + "/")) return key;
    }
  }
  return null;
}

/**
 * Whether this account may open a module.
 *
 * A signed-in account with no module list at all comes from a backend older
 * than role-based access: it treated every account as a full admin, so show
 * everything rather than an empty dashboard. (The server still decides.)
 */
export const can = (admin: Admin | null | undefined, module: string) =>
  !!admin && (!Array.isArray(admin.modules) || admin.modules.includes(module));

/**
 * Whether this account may take an action in a module: "view", "add", "edit"
 * or "delete". An account sent without per-action permissions (an older
 * backend) may do whatever its modules allow, as before.
 */
export function canDo(admin: Admin | null | undefined, module: string, action: PermAction) {
  if (!admin) return false;
  if (admin.role === "super_admin") return true;
  if (!admin.permissions) return can(admin, module);
  return (admin.permissions[module] ?? []).includes(action);
}

/** Whether this account may open a page. Pages outside every module (login) are open. */
export function canPath(admin: Admin | null | undefined, pathname: string) {
  const m = moduleForPath(pathname);
  return m === null || can(admin, m);
}

/** The first page this account may open - where to send them when a page is off limits. */
export function homeFor(admin: Admin | null | undefined) {
  // A setting with no page (Phone numbers) is never somewhere to land.
  const first = Object.entries(MODULE_INFO).find(([key, m]) => m.hrefs.length > 0 && can(admin, key));
  return first ? first[1].hrefs[0] : null;
}
