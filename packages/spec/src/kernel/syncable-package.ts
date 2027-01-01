// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { MetadataType } from './metadata-plugin.zod';

/**
 * [ADR-0171 D2] The metadata types a syncable package holds: the ones
 * `os pull` and `os push` carry between its files and the environment.
 *
 * A package that declares `syncable: true` and holds an item of any other type
 * is still a working package; the two commands stop on it, and name the item.
 * No door refuses the item. The served row of such a package lists these
 * types (`syncedTypes`), which is how Studio tells a person before they add
 * one. A client reads the row, ⛔ never this constant.
 */
export const SYNCABLE_PACKAGE_METADATA_TYPES = Object.freeze(
  ['object', 'hook', 'flow', 'form', 'action', 'view', 'dataset', 'report', 'dashboard', 'page', 'app', 'permission', 'position', 'translation'] as const satisfies readonly MetadataType[],
);
