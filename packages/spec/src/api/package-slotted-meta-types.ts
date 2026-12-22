// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The metadata types stored per `(package, name)`, and the predicate a client
 * asks before it names a package on the history and rollback doors; the
 * request shapes those doors parse are `./protocol.zod.ts`.
 *
 * Zod-free, so a browser's first load reads them without the schema graph
 * (`@objectstack/spec/browser-safe`, #40029).
 */

import { canonicalMetaUrlType } from '../meta-spelling/metadata-url-spelling';

/**
 * [ADR-0150 D3/D4, #32905] The metadata types stored per `(package, name)`:
 * one row per package for a name, so a name can have several holders. These
 * are the types whose history and rollback doors take `?package=` (see
 * `HistoryMetaItemRequestSchema.packageId`, `./protocol.zod.ts`); on every other type the
 * doors refuse it `400`. The one list: `@objectstack/metadata`'s
 * `PACKAGE_SLOTTED_STORE_TYPES` is built from it, and a client names a
 * package on those doors only for a type it holds
 * ({@link isPackageSlottedMetaType}).
 */
export const PACKAGE_SLOTTED_METADATA_TYPES: readonly string[] = Object.freeze([
  'api', 'agent', 'skill', 'action', 'email_template', 'permission', 'flow', 'picklist', 'mapping', 'dataset',
  'webhook', 'tool', 'connector',
  // [ADR-0150 addendum 2026-11-25] the context pack, one slot per (package, name).
  'ai_context',
  // [ADR-0150 addendum 2026-11-25] the knowledge source, one slot per (package, name).
  'knowledge_source',
  // [ADR-0153 D11] a pull job saved at runtime, one per (package, name).
  'job',
]);

/**
 * Whether `type`, in any `/meta/:type` spelling (`flows` folds to `flow`), is
 * stored per `(package, name)` ({@link PACKAGE_SLOTTED_METADATA_TYPES}).
 */
export function isPackageSlottedMetaType(type: string): boolean {
  return PACKAGE_SLOTTED_METADATA_TYPES.includes(canonicalMetaUrlType(type));
}
