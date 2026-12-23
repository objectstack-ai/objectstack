// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import { z } from 'zod';
import { retiredKey } from './retired-key';

/**
 * @module shared/mapping
 *
 * Base Field Mapping Protocol
 *
 * Shared by: Connector
 *
 * This module provides the canonical field mapping schema used across
 * ObjectStack for data synchronization.
 *
 * **Use Cases:**
 * - Integration connectors (integration/connector.zod.ts)
 * - (`data/external-lookup.zod.ts`'s `ExternalFieldMappingSchema` extended
 *   this base too, until the whole external-lookup family was retired in
 *   #8075 — ADR-0049, zero consumers.)
 *
 * @example Basic field mapping
 * ```typescript
 * const mapping: FieldMapping = {
 *   source: 'external_user_id',
 *   target: 'user_id',
 * };
 * ```
 *
 * @example With a fallback for missing source values
 * ```typescript
 * const mapping: FieldMapping = {
 *   source: 'user_name',
 *   target: 'name',
 *   defaultValue: 'Unknown'
 * };
 * ```
 *
 * ## What is NOT here any more: `transform` (#5552, protocol 17)
 *
 * This schema used to carry a `transform` key typed by a five-member
 * discriminated union — `constant` / `cast` / `lookup` / `javascript` / `map`.
 * No runtime ever executed one of the five, so the whole union was retired
 * under ADR-0049 enforce-or-remove; the tombstone below carries the
 * prescription, and the measurement behind it is written up on the
 * `field-mapping-transform-removed` conversion in `src/conversions/registry.ts`.
 *
 * **Where transforms actually run:** `data/mapping.zod.ts`'s
 * `ImportFieldMappingSchema.transform` — a flat string enum steering a `params`
 * bag, applied row by row by the REST import path and recorded live, key by
 * key, in `packages/spec/liveness/mapping.json`. Same word, opposite
 * disposition: that one runs, and rejects its own `javascript` value with a 400
 * rather than pretending to.
 */

import { lazySchema } from './lazy-schema';

/**
 * Field Mapping Schema
 *
 * Base schema for mapping fields between source and target systems.
 *
 * **NAMING CONVENTION:**
 * - source: Field name in the source system
 * - target: Field name in the target system (should be snake_case for ObjectStack)
 *
 * @example
 * ```typescript
 * {
 *   source: 'FirstName',
 *   target: 'first_name',
 *   defaultValue: ''
 * }
 * ```
 */
export const FieldMappingSchema = lazySchema(() => z.object({
  /**
   * Source field name
   */
  source: z.string().describe('Source field name'),

  /**
   * Target field name (should be snake_case for ObjectStack)
   */
  target: z.string().describe('Target field name'),

  /**
   * REMOVED at protocol 17 (#5552, ADR-0049). See the module TSDoc above for
   * the measurement. Tombstoned rather than deleted because this schema and
   * both of its extenders are plain `z.object`s: a plain delete would strip the
   * key silently, replacing one silent no-op with another.
   */
  transform: retiredKey(
    '`FieldMapping.transform` — authored as `connector.fieldMappings[].transform` and '
    + '`externalLookup.fieldMappings[].transform` — was removed in @objectstack/spec 17.0.0 '
    + '(ADR-0049), and the whole `FieldMappingTransform` union went with it '
    + '(`constant` / `cast` / `lookup` / `javascript` / `map`) — no runtime ever executed '
    + 'any of the five, and the `javascript` member advertised `dialect: "js"`, a dialect '
    + 'retired. Delete the key. The transform pipeline that IS enforced is the '
    + "import mapping's: `mapping.fieldMapping[].transform` (a string enum — "
    + '`none`/`constant`/`map`/`split`/`join`/`trim`/`uppercase`/`lowercase`/`lookup` — with its settings in `params`), '
    + 'applied by the REST import path, which rejects `javascript` with a 400 rather than '
    + 'pretending to run it. '
    + 'This edit left `os migrate meta` with the protocol-16.x conversions: apply it by hand, or run the tool on a release that still carries the conversion — https://objectstack.ai/docs/protocol-upgrade.',
  ),

  /**
   * Default value if source is null/undefined
   */
  defaultValue: z.unknown().optional().describe('Default if source is null/undefined'),
}));

export type FieldMapping = z.input<typeof FieldMappingSchema>;
