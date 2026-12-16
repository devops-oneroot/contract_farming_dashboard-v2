import type { Admin } from "./api";
import { canDo } from "./rbac";

/**
 * Phone numbers on the dashboard. A role sees them in full when it has "Phone
 * numbers" on Roles & Access (the Super admin always does); the server sends
 * every other role "+91 87*****635" in place of each number (backend
 * src/middleware/maskPhones.js), so the real one never reaches them.
 */

/** Whether this account sees full numbers. */
export const canSeePhone = (admin: Admin | null | undefined) => canDo(admin, "phone_numbers", "view");

/** Why a masked mobile field cannot be changed, for its tooltip. */
export const MASKED_FIELD_HINT = "Your role can't see or change mobile numbers (Phone numbers on Roles & Access)";

/** A number the server masked ("+91 87*****635"). */
export const isMaskedPhone = (p?: string | null) => !!p && p.includes("*");

/** A tel: link for a full number; undefined for a masked or empty one (nothing to dial). */
export const telHref = (p?: string | null) => (p && !isMaskedPhone(p) ? `tel:${p}` : undefined);
