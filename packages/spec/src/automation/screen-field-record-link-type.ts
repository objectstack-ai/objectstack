// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The screen-field `type` of a record link, as a plain value; the screen field
 * shapes that read it are `./builtin-node-config.zod.ts`.
 *
 * Zod-free, so a browser's first load reads it without the schema graph
 * (`@objectstack/spec/browser-safe`, #40029).
 */

/**
 * The read-only record-link member of a screen field's `type` (ruling B on the
 * screen-flow result screen): the field SHOWS a record the run already holds the
 * id of — by its display name (ADR-0079 `nameField`), as a link to the record's
 * page — and submits nothing.
 *
 * Named `record_link`, not `record`: a screen field's `type` borrows the object
 * field vocabulary (`text`, `number`, `lookup`, `file`, …), and `FieldType`
 * already spells `'record'` for a name-keyed map of embedded sub-objects. One
 * word with two meanings across one field vocabulary is the collision the
 * snake_case name avoids, in the shape `master_detail` already has.
 */
export const SCREEN_FIELD_RECORD_LINK_TYPE = 'record_link';
