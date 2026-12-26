// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The capability half of the effective object-permission map: an object's own
 * `requiredPermissions` (ADR-0066 D3/⑤), judged for the capabilities one caller
 * holds and applied to that caller's map
 * (`buildEffectiveObjectPermissions`, `./effective-object-permissions.ts`).
 *
 * The data door asks `requiredPermissions` BEFORE it reads any grant
 * (`security-plugin-authz-middleware.ts` step 1.5, `@objectstack/plugin-security`):
 * a caller missing a required capability is refused `403 PERMISSION_DENIED`
 * however permissive its permission sets are. A map built from the grants alone
 * therefore told a caller it may read an object whose every read is refused.
 *
 * The judgement mirrors the door's `requiredCapsForOperation`, which lives in a
 * package this one must not depend on. The two are held together by the parity
 * test in plugin-security's `get-effective-object-permissions.test.ts`.
 */

import type { ApiOperation } from '@objectstack/spec/data';
import {
  objectPermissionGrants,
  type EffectiveObjectPermission,
  type ObjectPermissionVerbTarget,
} from '@objectstack/spec/security';

/** The operation classes a `requiredPermissions` map is keyed on (ADR-0066 ⑤). */
export type CapabilityClass = 'read' | 'create' | 'update' | 'delete';

const CLASSES: readonly CapabilityClass[] = ['read', 'create', 'update', 'delete'];

/**
 * The class that gates each grant bit. Export is a bulk read
 * (`export ⊆ list`), so the read class gates it. `manageRecycleBin` is a grant
 * of its own (ADR-0148 D5), bounded by read as `objectPermissionGrants` bounds
 * it, so only a refused read takes it off the map.
 */
const CLASS_OF_GRANT: Readonly<Record<ObjectPermissionVerbTarget, CapabilityClass>> = {
  allowRead: 'read',
  allowExport: 'read',
  allowCreate: 'create',
  allowEdit: 'update',
  allowTransfer: 'update',
  allowRestoreOwnDeleted: 'update',
  allowDelete: 'delete',
  allowDeleteOwn: 'delete',
  manageRecycleBin: 'read',
};
const GRANTS = Object.keys(CLASS_OF_GRANT) as ObjectPermissionVerbTarget[];

/** Whether an API operation is still served beside the refused classes. */
const OPERATION_ADMITTED: Readonly<Record<ApiOperation, (admits: (c: CapabilityClass) => boolean) => boolean>> = {
  get: (admits) => admits('read'),
  list: (admits) => admits('read'),
  aggregate: (admits) => admits('read'),
  history: (admits) => admits('read'),
  search: (admits) => admits('read'),
  export: (admits) => admits('read'),
  create: (admits) => admits('create'),
  update: (admits) => admits('update'),
  delete: (admits) => admits('delete'),
  restore: (admits) => admits('update'),
  purge: (admits) => admits('delete'),
  // Composed as `API_METHOD_DERIVATION` composes them: an upsert may do
  // either, an import and a batch are served while one of their writes is.
  upsert: (admits) => admits('create') && admits('update'),
  import: (admits) => admits('create') || admits('update'),
  bulk: (admits) => admits('create') || admits('update') || admits('delete'),
};

const NONE_REFUSED: ReadonlySet<CapabilityClass> = new Set();

/**
 * The operation classes the data door refuses a caller holding `held` on an
 * object declaring `requiredPermissions`: a list gates every class, a map only
 * the classes it names, and every capability a class lists must be held.
 *
 * A refused read also refuses update and delete: the door does not let a
 * caller change a record it may not read. A create names no stored record, so
 * only its own class gates it.
 */
export function refusedCapabilityClasses(
  requiredPermissions: unknown,
  held: ReadonlySet<string>,
): ReadonlySet<CapabilityClass> {
  if (!requiredPermissions || typeof requiredPermissions !== 'object') return NONE_REFUSED;
  const missing = (required: unknown): boolean =>
    Array.isArray(required) && required.some((capability) => !held.has(String(capability)));
  if (Array.isArray(requiredPermissions)) {
    return missing(requiredPermissions) ? new Set(CLASSES) : NONE_REFUSED;
  }
  const byClass = requiredPermissions as Record<string, unknown>;
  const refused = new Set(CLASSES.filter((c) => missing(byClass[c])));
  if (refused.has('read')) refused.add('update').add('delete');
  return refused;
}

/** Whether `operation` is refused where the classes in `refused` are. */
export function capabilityRefusesOperation(refused: ReadonlySet<CapabilityClass>, operation: ApiOperation): boolean {
  return refused.size > 0 && !OPERATION_ADMITTED[operation]((c) => !refused.has(c));
}

/**
 * Take every grant in a refused class off one map entry, in place, within the
 * limit stated below. The entry itself stays: an object the map does not
 * mention falls back to the `'*'` entry in the console, which would offer the
 * object again.
 *
 * `modifyAllRecords` and `viewAllRecords` grant verbs on their own (the spec's
 * `objectPermissionGrants`), so an `allow*: false` beside them takes nothing
 * away. Where one grants a refused verb it is lowered, and what it still
 * grants is carried over as plain bits.
 *
 * The limit: unless the read is refused, `manageRecycleBin` is kept whole, and
 * `objectPermissionGrants` still reads `allowRestoreOwnDeleted` off it, also
 * where `update` is refused. The map's `apiOperations` leaves out an operation
 * the capability refuses ({@link capabilityRefusesOperation}): `restore` where
 * `update` is refused, `purge` where `delete` is.
 */
export function withholdCapabilityRefusals(
  entry: Record<string, unknown>,
  refused: ReadonlySet<CapabilityClass>,
): void {
  if (refused.size === 0) return;
  const readRefused = refused.has('read');
  if (entry.modifyAllRecords === true && (refused.has('update') || refused.has('delete'))) {
    const kept = GRANTS.filter((grant) =>
      !refused.has(CLASS_OF_GRANT[grant]) && objectPermissionGrants(entry as EffectiveObjectPermission, grant));
    entry.modifyAllRecords = false;
    if (!readRefused) entry.viewAllRecords = true;
    for (const grant of kept) entry[grant] = true;
  }
  if (readRefused && entry.viewAllRecords === true) entry.viewAllRecords = false;
  for (const grant of GRANTS) {
    if (refused.has(CLASS_OF_GRANT[grant]) && entry[grant] === true) entry[grant] = false;
  }
}
