/**
 * Phone numbers on the dashboard. Only Super admin and Admin see them in full;
 * the server sends every other role "+91 87*****635" in place of each number
 * (backend src/middleware/maskPhones.js), so the real one never reaches them.
 */

/** Dashboard roles that see full phone numbers. */
export const PHONE_ROLES = new Set(["super_admin", "admin"]);

/** Whether this role sees full numbers. */
export const canSeePhone = (role?: string | null) => PHONE_ROLES.has(role ?? "");

/** A number the server masked ("+91 87*****635"). */
export const isMaskedPhone = (p?: string | null) => !!p && p.includes("*");

/** A tel: link for a full number; undefined for a masked or empty one (nothing to dial). */
export const telHref = (p?: string | null) => (p && !isMaskedPhone(p) ? `tel:${p}` : undefined);
