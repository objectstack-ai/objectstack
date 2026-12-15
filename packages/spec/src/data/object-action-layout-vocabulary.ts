// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The plain vocabulary of `ObjectSchema.actionLayout` (objectstack#36366): the
 * pinned limit, the scopes and each scope's built-ins. The shape and what it
 * refuses are documented on `OBJECT_ACTION_LAYOUT_SCHEMA`
 * (`./object-action-layout`), which is built from these.
 *
 * Zod-free on purpose: the console's first load reads these values, and
 * reaching them through the schema module would put the schema graph on every
 * page load (`@objectstack/spec/browser-safe`, #40029).
 */

/** The most actions one arm pins as buttons. */
export const OBJECT_ACTION_LAYOUT_PINNED_LIMIT = 3;

/** The action scopes an object's actions are arranged in. */
export const OBJECT_ACTION_LAYOUT_SCOPES = ['list', 'record', 'selection'] as const;
export type ObjectActionLayoutScope = (typeof OBJECT_ACTION_LAYOUT_SCOPES)[number];

/**
 * The built-in buttons an arm may name beside the object's actions, per scope.
 * The list page's import and export are the console's own buttons, not object
 * actions; the record and selection scopes have none.
 */
export const OBJECT_ACTION_LAYOUT_BUILTINS: Readonly<Record<ObjectActionLayoutScope, readonly string[]>> = {
  list: ['$import', '$export'],
  record: [],
  selection: [],
};
