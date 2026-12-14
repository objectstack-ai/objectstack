// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Platform objects a full deployment registers, each reduced to its title, for
 * suites that boot ObjectQL and the audit writer alone.
 *
 * An activity text about a record can name a record it references by title,
 * and a query over that text is answered only for a reader served every title
 * it can name (`parent-field-query-guard.ts`, "A referenced record's title").
 * A reference into an object that is not registered serves no title to
 * anyone. These suites register the targets their objects' references name,
 * so that a reader is judged as on a deployment that registers them.
 */

const titled = (name: string, label: string) =>
  Object.freeze({
    name,
    label,
    nameField: 'name',
    fields: { name: { name: 'name', label: 'Name', type: 'text' as const } },
  });

/** `sys_user`: the target of the `owner_id` lookup every object carries. */
export const USER_STAND_IN = titled('sys_user', 'User');

/** `sys_package_version`: the target of a lookup `sys_metadata` declares. */
export const PACKAGE_VERSION_STAND_IN = titled('sys_package_version', 'Package Version');

/** `sys_environment`: the target of lookups the metadata objects declare. */
export const ENVIRONMENT_STAND_IN = titled('sys_environment', 'Environment');

/** Every target a suite booting ObjectQL and the audit writer alone leaves unregistered. */
export const PLATFORM_TARGET_STAND_INS = Object.freeze([USER_STAND_IN, PACKAGE_VERSION_STAND_IN, ENVIRONMENT_STAND_IN]);
