"use client";

import { useAuth } from "./auth";
import { canDo } from "./rbac";

/**
 * Whether this account may place calls: the "Call button" switch on Roles &
 * Access (module `calling`). Every Call button and the dialer ask this, and
 * the server applies the same rule, so a hidden button cannot be worked around.
 */
export function useMayCall() {
  const { admin } = useAuth();
  return canDo(admin, "calling", "view");
}
