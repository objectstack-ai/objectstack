// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The key grammar of an inline locale map, and the zod-free test of one; the
 * map's schema is `InlineLocaleMapSchema` in `./i18n.zod.ts`, which is built
 * from {@link INLINE_LOCALE_KEY} here (one declaration of the grammar).
 *
 * Zod-free, so a browser's first load reads it without the schema graph
 * (`@objectstack/spec/browser-safe`, #40029): a renderer that asks "is this
 * prop value an inline locale map?" on every render cannot wait for the schema
 * to load, and must not answer differently from it.
 */

/**
 * The key face of an inline locale map: a BCP-47-shaped language tag (`en`,
 * `zh`, `zh-CN`, `pt-BR`, `zh-Hans-CN`), plus the literal `default`, which the
 * renderer's `pickLocalized` reads as the untagged fallback entry. The two
 * retired key-reference spellings, `key` and `defaultValue`, are refused BY
 * NAME (#10492); why the key is constrained at all is told on
 * `InlineLocaleMapSchema`.
 */
export const INLINE_LOCALE_KEY = /^(?!(?:key|defaultValue)$)(default|[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})*)$/;

function isPlainRecord(value: unknown): value is Record<PropertyKey, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const proto: unknown = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

/**
 * Does `InlineLocaleMapSchema` accept this value? The same verdict, without
 * the schema: a plain object (prototype `Object.prototype` or none) whose every
 * own enumerable key is a string matching {@link INLINE_LOCALE_KEY} and whose
 * every value under such a key is a string. An empty object is a map with no
 * locales, as it is for the schema. A key named `__proto__` is passed over, as
 * the schema passes it over.
 *
 * The verdict is the schema's, pinned against it member by member over a
 * corpus that covers every arm (`inline-locale-map.test.ts`); this function
 * carries no issue reporting, so an author-facing refusal still comes from the
 * schema.
 */
export function matchesInlineLocaleMap(value: unknown): value is Record<string, string> {
  if (!isPlainRecord(value)) return false;
  for (const key of Reflect.ownKeys(value)) {
    if (key === '__proto__') continue;
    if (!Object.prototype.propertyIsEnumerable.call(value, key)) continue;
    if (typeof key !== 'string' || !INLINE_LOCALE_KEY.test(key)) return false;
    if (typeof value[key] !== 'string') return false;
  }
  return true;
}
