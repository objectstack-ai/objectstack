// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * ADR-0092 D2 Amendment: the fields a developer or an administrator adds to
 * Users and Organizations.
 *
 * An installed code package may add fields to `sys_user` and
 * `sys_organization` through `objectExtensions`, and an administrator adds them
 * in the interface, as an `object_extension` stored in the organization
 * customization package (ADR-0146 D3, #44451). Those fields are theirs, not
 * better-auth's and not the platform's, so the identity write guard leaves them
 * to the standard permissions. This module is the one answer to "which fields
 * are they", shared by every door that writes the two tables.
 *
 * The answer is read from the registry's contributors on every call. ⛔ Never
 * from the merged object: an extension that declares `email` again changes the
 * merged field, and the column stays the platform's. ⛔ Never cached: a package
 * can be installed, disabled or uninstalled while the server runs.
 */

import { FIELD_GROUP_SYSTEM_FIELDS, isExtensionFieldName } from '@objectstack/spec/data';
import { ORGANIZATION_CUSTOMIZATION_PACKAGE_ID } from '@objectstack/spec/kernel';
import { PLATFORM_SYSTEM_FIELD_NAMES, isExtensibleIdentityObject } from '@objectstack/spec/system';

/**
 * The platform's own column names. The registry injects none of them on a
 * better-auth-managed object, so an extension could declare `organization_id`
 * or `owner_id` there and own the name; it stays the platform's column.
 * Derived from the spec's two declarations, so no name is listed here.
 */
const PLATFORM_COLUMN_NAMES: ReadonlySet<string> = new Set<string>([
  ...FIELD_GROUP_SYSTEM_FIELDS,
  ...PLATFORM_SYSTEM_FIELD_NAMES,
]);

interface ObjectFieldsLike {
  fields?: Record<string, unknown>;
}

/** The slice of the ObjectQL engine this reader uses. */
interface PackagedObjectSource {
  registry?: {
    getPackagedObjectOwner?(name: string): { definition?: ObjectFieldsLike } | undefined;
    getPackagedObjectBase?(name: string): ObjectFieldsLike | undefined;
    getObjectContributors?(name: string): ReadonlyArray<{ packageId: string; ownership: string; definition?: ObjectFieldsLike }>;
  };
}

/**
 * The names of the fields that installed code packages, and the organization
 * customization package, add to `object` and its owner does not declare. Empty for every object but `sys_user` and
 * `sys_organization`, and on an engine without a registry.
 *
 * Not in the answer: a field of a disabled package, a stored extension's field
 * in any other package (no door stores one now; a row from an earlier version
 * is served as it stands), a field the owner declares even when an extension
 * declares it again, a platform column name, and an administrator's field
 * without the `__c` suffix.
 *
 * It says whose the field is, not who may write it: `readonly` and field
 * permissions are judged where they are on any other object.
 */
export function packageAddedFields(engine: unknown, object: string): ReadonlySet<string> {
  const added = new Set<string>();
  if (!isExtensibleIdentityObject(object)) return added;

  const registry = (engine as PackagedObjectSource | undefined)?.registry;
  const ownerFields = registry?.getPackagedObjectOwner?.(object)?.definition?.fields;
  if (!ownerFields) return added;

  // The organization customization package is never disabled, so its stored
  // extension is in force whenever the registry holds it. The save admits only
  // names that end in `__c`, which no identity column does; asked again here, so
  // a row that no save judged opens nothing else.
  const administrators = (registry?.getObjectContributors?.(object) ?? [])
    .filter((c) => c.ownership === 'extend' && c.packageId === ORGANIZATION_CUSTOMIZATION_PACKAGE_ID)
    .flatMap((c) => Object.keys(c.definition?.fields ?? {}).filter(isExtensionFieldName));
  for (const name of [...Object.keys(registry?.getPackagedObjectBase?.(object)?.fields ?? {}), ...administrators]) {
    if (Object.prototype.hasOwnProperty.call(ownerFields, name) || PLATFORM_COLUMN_NAMES.has(name)) continue;
    added.add(name);
  }
  return added;
}
