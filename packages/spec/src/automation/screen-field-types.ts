// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * @module automation/screen-field-types
 *
 * **The types a `screen` field can render** — the closed set
 * `ScreenFieldConfigSchema.type` is built from, the `screen` descriptor's
 * designer form publishes, and the Studio offers in the Type column.
 *
 * The key was an open string, so an author typed it by hand and any word
 * published: `文本`, `textt` and `rating` all parsed, and each drew a plain text
 * box with nothing said. The set is what the console's one screen renderer
 * (`ScreenView`) gives a control of its own, plus `url` and `phone`, which draw
 * a text input and are value domains the resume enforces. It is deliberately
 * smaller than the object field vocabulary (`FIELD_TYPES`): a `rating` or a
 * `multiselect` screen field has no control behind it, so naming one would
 * promise what no screen draws. A member joins when the renderer draws it.
 *
 * Zod-free, so `@objectstack/spec/browser-safe` serves the same arrays.
 */

/** Every value a screen field's `type` accepts. An omitted `type` is a `text` field. */
export const SCREEN_FIELD_TYPES = [
  // Text — a JSON string on resume.
  'text', 'textarea', 'email', 'url', 'phone',
  // Numbers — a finite JSON number on resume.
  'number', 'currency', 'percent',
  // Date and time
  'date', 'datetime',
  // Choice
  'boolean', 'select',
  // A record picker over the `reference` object
  'lookup',
  // An upload — the resume carries the uploaded file's id
  'file',
  // Shows a record as a link and takes no input
  'record_link',
  // Second spellings, see SCREEN_FIELD_TYPE_SYNONYMS
  'checkbox', 'markdown',
] as const;

/** One value a screen field's `type` accepts. */
export type ScreenFieldType = (typeof SCREEN_FIELD_TYPES)[number];

/**
 * The members that parse and render but are not offered to an author: each
 * draws the very control another member draws (`checkbox` is `boolean`'s,
 * `markdown` is `textarea`'s plain box), so a picker listing both would ask the
 * author to choose between two names for one thing. Published to designers as
 * `xEnumDeprecated`, the one key every picker derived from an enum drops
 * members by.
 */
export const SCREEN_FIELD_TYPE_SYNONYMS = ['checkbox', 'markdown'] as const satisfies readonly ScreenFieldType[];
