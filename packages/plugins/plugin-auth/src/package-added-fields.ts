// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * ADR-0092 D2 Amendment: the developer's fields on Users and Organizations.
 *
 * An installed code package may add fields to `sys_user` and
 * `sys_organization` through `objectExtensions`. Those fields are the
 * developer's, not better-auth's and not the platform's, so the identity write
 * guard leaves them to the standard permissions. This module is the one answer
 * to "which fields are they", shared by every door that writes the two tables.
 *
 * The answer is read from the registry's contributors on every call. ⛔ Never
 * from the merged object: an extension that declares `email` again changes the
 * merged field, and the column stays the platform's. ⛔ Never cached: a package
 * can be installed, disabled or uninstalled while the server runs.
 */

import { FIELD_GROUP_SYSTEM_FIELDS } from '@objectstack/spec/data';
import { SystemFieldName, SystemObjectName } from '@objectstack/spec/system';

/** The better-auth-managed objects whose added fields open to standard permissions. */
const EXTENSIBLE_IDENTITY_OBJECTS: ReadonlySet<string> = new Set<string>([
  SystemObjectName.USER,
  SystemObjectName.ORGANIZATION,
]);

/**
 * The platform's own column names. The registry injects none of them on a
 * better-auth-managed object, so an extension could declare `organization_id`
 * or `owner_id` there and own the name; it stays the platform's column.
 * Derived from the spec's two declarations, so no name is listed here.
 */
const PLATFORM_COLUMN_NAMES: ReadonlySet<string> = new Set<string>([
  ...FIELD_GROUP_SYSTEM_FIELDS,
  ...Object.values(SystemFieldName),
]);

interface ObjectFieldsLike {
  fields?: Record<string, unknown>;
}

/** The slice of the ObjectQL engine this reader uses. */
interface PackagedObjectSource {
  registry?: {
    getPackagedObjectOwner?(name: string): { definition?: ObjectFieldsLike } | undefined;
    getPackagedObjectBase?(name: string): ObjectFieldsLike | undefined;
  };
}

/**
 * The names of the fields that installed code packages add to `object` and its
 * owner does not declare. Empty for every object but `sys_user` and
 * `sys_organization`, and on an engine without a registry.
 *
 * Not in the answer: a field of a disabled package, a field added through the
 * interface (a stored extension), a field the owner declares even when an
 * extension declares it again, and a platform column name.
 *
 * It says whose the field is, not who may write it: `readonly` and field
 * permissions are judged where they are on any other object.
 */
export function packageAddedFields(engine: unknown, object: string): ReadonlySet<string> {
  const added = new Set<string>();
  if (!EXTENSIBLE_IDENTITY_OBJECTS.has(object)) return added;

  const registry = (engine as PackagedObjectSource | undefined)?.registry;
  const ownerFields = registry?.getPackagedObjectOwner?.(object)?.definition?.fields;
  if (!ownerFields) return added;

  for (const name of Object.keys(registry?.getPackagedObjectBase?.(object)?.fields ?? {})) {
    if (Object.prototype.hasOwnProperty.call(ownerFields, name) || PLATFORM_COLUMN_NAMES.has(name)) continue;
    added.add(name);
  }
  return added;
}
