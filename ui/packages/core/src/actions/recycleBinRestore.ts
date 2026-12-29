/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * A recycle-bin restore (ADR-0148 D2): whether the console may offer it
 * ({@link recycleBinRestoreOf}), and why one was refused, in the user's
 * language ({@link recycleBinRestoreRefusalText}).
 *
 * A restore refuses with a reason and never forces a write. The restore door
 * (`POST {data}/:object/recycle-bin/:entryId/restore`) answers each reason as
 * its own code in the ADR-0112 envelope, with the rows it names in
 * `details`; this module turns that code into one sentence. Every code the
 * door answers has its own pack key under `recycleBin.refusal`, so a refusal
 * never reads as a generic failure. A code it does not know answers
 * `undefined`, and the caller keeps its generic failure copy.
 *
 * One reader for every surface that restores: the Undo action on a delete
 * toast and the admin recycle-bin page both call it. The host's translator is
 * injected, so `@object-ui/core` takes no i18n dependency; so are the label
 * resolvers, since only the host holds the object definitions.
 */

import { objectPermissionGrants } from '@objectstack/spec/browser-safe';
import type { EffectiveObjectPermission } from '@objectstack/spec/security';

/** Translate a key — the host's `t`. */
type Translate = (key: string, options?: Record<string, unknown>) => string;

/** Labels the host can resolve; each falls back to the machine name. */
export interface RecycleBinRefusalLabels {
  /** The label of an object, by name. */
  objectLabel?: (object: string) => string | undefined;
  /** The label of a field of an object. */
  fieldLabel?: (object: string, field: string) => string | undefined;
}

/**
 * Each code the restore door answers → its `recycleBin.refusal.*` key. The
 * 409s are the spec's `RECYCLE_BIN_RESTORE_REFUSAL_CODES`; the rest are the
 * door's own answers (the entry is gone, the caller may not restore it, the
 * deployment has no recycle bin).
 */
export const RECYCLE_BIN_RESTORE_REFUSAL_KEYS: Readonly<Record<string, string>> = Object.freeze({
  RESTORE_UNIQUE_VALUE_TAKEN: 'recycleBin.refusal.uniqueValueTaken',
  RESTORE_PARENT_PURGED: 'recycleBin.refusal.parentPurged',
  RESTORE_PACKAGE_UNINSTALLED: 'recycleBin.refusal.packageUninstalled',
  RESTORE_PARENT_IN_RECYCLE_BIN: 'recycleBin.refusal.parentInRecycleBin',
  RESTORE_APPROVAL_CANCELLED: 'recycleBin.refusal.approvalCancelled',
  RECORD_NOT_FOUND: 'recycleBin.refusal.notFound',
  PERMISSION_DENIED: 'recycleBin.refusal.permissionDenied',
  NOT_IMPLEMENTED: 'recycleBin.refusal.notAvailable',
});

function text(value: unknown): string | undefined {
  return typeof value === 'string' && value !== '' ? value : undefined;
}

/**
 * The sentence for a refused restore, or `undefined` when `error` carries no
 * code this module knows (the caller then shows its generic failure).
 *
 * The code is read from `error.code`, where the SDK puts the envelope's
 * `error.code`; the rows the refusal names from `error.details`.
 */
export function recycleBinRestoreRefusalText(
  t: Translate,
  error: unknown,
  labels: RecycleBinRefusalLabels = {},
): string | undefined {
  if (!error || typeof error !== 'object') return undefined;
  const code = text((error as { code?: unknown }).code);
  const key = code ? RECYCLE_BIN_RESTORE_REFUSAL_KEYS[code] : undefined;
  if (!key) return undefined;
  const details = ((error as { details?: unknown }).details ?? {}) as Record<string, unknown>;
  const objectName = text(details.object);
  const parentName = text(details.parentObject);
  const fieldName = text(details.field);
  const objectLabelOf = (name: string | undefined) => (name ? labels.objectLabel?.(name) || name : '');
  return t(key, {
    object: objectLabelOf(objectName),
    parent: objectLabelOf(parentName),
    field: fieldName ? (objectName && labels.fieldLabel?.(objectName, fieldName)) || fieldName : '',
  });
}

/** The caller's effective object map (`/auth/me/permissions`, `usePermissions().effectiveObjects`). */
type EffectiveObjects = Readonly<Record<string, Readonly<Record<string, unknown>>>> | undefined;

/** A data source that may be able to restore a recycle-bin entry. */
interface RestoringDataSource {
  restoreRecycleBinEntry?: (resource: string, entryId: string) => Promise<unknown>;
}

/**
 * Whether the caller may restore the entries it deleted on `objectName`: the
 * grant, and the operation.
 *
 * - The grant is `allowRestoreOwnDeleted`, read through the spec's own fold
 *   (`objectPermissionGrants`, which `manageRecycleBin` and `modifyAllRecords`
 *   imply).
 * - The operation is `restore` in the entry's `apiOperations`, the operations
 *   the server serves this caller. An object's `requiredPermissions` can
 *   refuse a restore to someone whose grant still reads yes, because
 *   `manageRecycleBin` stays on the map for the list. An entry without
 *   `apiOperations` is served every operation.
 *
 * The map is read as `MePermissionsProvider` reads it: the lowercase key, the
 * key as given, then the `'*'` row. No map (permissions not loaded) is no.
 */
export function canRestoreOwnDeletes(effectiveObjects: EffectiveObjects, objectName: string | undefined): boolean {
  if (!effectiveObjects || !objectName) return false;
  const perm =
    effectiveObjects[objectName.toLowerCase()] ?? effectiveObjects[objectName] ?? effectiveObjects['*'];
  const operations = perm?.apiOperations;
  if (Array.isArray(operations) && !operations.includes('restore')) return false;
  return objectPermissionGrants(perm as EffectiveObjectPermission | undefined, 'allowRestoreOwnDeleted');
}

/**
 * The `restore` a delete host hands `recordDelete`: the data source's restore
 * bound to the object, or `undefined` when the caller may not restore its
 * deletes there ({@link canRestoreOwnDeletes}) or the data source has no
 * recycle bin. Every host reads this one, so no toast or page offers a restore
 * the door would refuse.
 */
export function recycleBinRestoreOf(
  dataSource: RestoringDataSource | null | undefined,
  objectName: string | undefined,
  effectiveObjects: EffectiveObjects,
): ((entryId: string) => Promise<unknown>) | undefined {
  const restoreEntry = dataSource?.restoreRecycleBinEntry;
  if (typeof restoreEntry !== 'function' || !objectName || !canRestoreOwnDeletes(effectiveObjects, objectName)) {
    return undefined;
  }
  return (entryId: string) => restoreEntry.call(dataSource, objectName, entryId);
}
