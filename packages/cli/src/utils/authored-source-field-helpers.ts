// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `os migrate meta --write` — the `Field.*` helpers of `@objectstack/spec` the
 * source walk of `authored-source-codemod.ts` follows into their config.
 *
 * ## Which ones, and what following one proves
 *
 * A helper that returns `{ type, …, ...config }` spreads its config last, so
 * each key of the config is that key of the built field, and the walk may
 * follow it, held to the loaded value like any literal. The helpers that write
 * a key over the config (`autonumber`, `user`) or rebuild its options
 * (`select`) are not here and stay a `helper`.
 *
 * ## The one edit it does not prove: a removal
 *
 * The keys such a helper writes AHEAD of the spread are hidden while the config
 * writes them too. `Field.rating(5, { max: 10 })` builds `max: 10`; without the
 * config's `max` it builds `max: 5`, not a field with no `max`. So a key of
 * {@link FIELD_HELPER_KEYS} is never removed from a followed config, on its own
 * or as the old key of a rename. A new value for it is written: the config
 * still wins.
 *
 * `authored-source-codemod-42736.test.ts` holds both tables to the installed
 * `Field`.
 */

/** The followed helpers, by the index of their `config` argument. */
export const FIELD_CONFIG_ARGUMENT: ReadonlyMap<string, number> = new Map([
  ...['text', 'textarea', 'number', 'boolean', 'date', 'datetime', 'time', 'currency', 'percent', 'url', 'email',
    'phone', 'image', 'file', 'avatar', 'formula', 'summary', 'markdown', 'html', 'password', 'secret', 'location',
    'address', 'richtext', 'color', 'signature', 'slider', 'qrcode', 'json'].map((name) => [name, 0] as const),
  ...['lookup', 'masterDetail', 'code', 'rating', 'vector'].map((name) => [name, 1] as const),
]);

/** What a followed helper writes from its other argument, beside `type`. */
const KEYS_BESIDE_TYPE: Readonly<Record<string, readonly string[]>> = {
  lookup: ['reference'],
  masterDetail: ['reference'],
  code: ['language'],
  rating: ['max'],
  vector: ['dimensions'],
};

/** The keys each followed helper writes itself, ahead of the config it spreads. */
export const FIELD_HELPER_KEYS: ReadonlyMap<string, readonly string[]> = new Map(
  [...FIELD_CONFIG_ARGUMENT.keys()].map((name) => [name, ['type', ...(KEYS_BESIDE_TYPE[name] ?? [])]] as const),
);
