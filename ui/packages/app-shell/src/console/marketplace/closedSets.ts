// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The permission sets an update leaves granting nothing, read from the
 * `advisories` of an install-local answer, or of its access refusal's
 * `details`: the elements whose `rule` is {@link CLOSED_SET_RULE}. The door
 * decides which they are and who counts as a holder; ⛔ nothing here does.
 */

/** The door's rule id (`marketplace-install-local-closed-sets.ts`, `@objectstack/cloud-connection`). */
export const CLOSED_SET_RULE = 'access-adjustment-set-grants-nothing';

export interface ClosedPermissionSet {
  permissionSet: string;
  /** The app's label for the set, else its machine name. */
  label: string;
  packageId: string;
  /** Why the adjustment cannot be applied, in the schema's own words. */
  reason?: string;
  /** People holding it in the reader's organization; `null`: the server could not read it. */
  holderCount: number | null;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** The closed sets `source` (an install answer, or a refusal's `details`) carries; `[]` for none. */
export function closedSetsOf(source: unknown): ClosedPermissionSet[] {
  const advisories = isRecord(source) && Array.isArray(source.advisories) ? source.advisories : [];
  const out: ClosedPermissionSet[] = [];
  for (const a of advisories) {
    if (!isRecord(a) || a.rule !== CLOSED_SET_RULE || typeof a.permissionSet !== 'string') continue;
    out.push({
      permissionSet: a.permissionSet,
      label: typeof a.label === 'string' && a.label ? a.label : a.permissionSet,
      packageId: typeof a.packageId === 'string' ? a.packageId : '',
      ...(typeof a.reason === 'string' && a.reason ? { reason: a.reason } : {}),
      holderCount: typeof a.holderCount === 'number' ? a.holderCount : null,
    });
  }
  return out;
}
