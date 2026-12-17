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
 * NAME (#10492).
 *
 * ## Why the key is constrained rather than left as `z.string()`
 *
 * A bare `z.record(z.string(), z.string())` would re-admit the **retired**
 * `I18nObjectSchema` dialect through the front door: `{ key: 'views.x.label',
 * defaultValue: 'Task List' }` is, structurally, a map of strings to strings.
 * It would parse clean and then reach objectui's `pickLocalized`, whose last
 * resort is "the first string value in the object" — so the *i18n key itself*
 * renders as the visible label, in every locale. That is the silent-strip
 * failure class `i18n.zod.ts`'s header exists to record, arriving through the
 * one shape #5055 deliberately removed.
 *
 * Constraining the key keeps both halves of the #5728 ruling true at once: the
 * inline locale map the resolver really honours is authorized, and the dead
 * key-reference dialect stays rejected — declared = enforced in both
 * directions, which is exactly the #4667 consistency the ruling asks for.
 * Every inline map authored in this repo (across three platform pages) uses
 * `en` / `zh-CN` / `ja-JP` / `es-ES`, so the constraint costs no real
 * authoring surface.
 *
 * The two retired spellings are rejected BY NAME, in any combination
 * (#10492). An earlier revision of this comment argued the opposite — that the
 * key-reference form "always carried `defaultValue`" and a lone three-letter
 * `key` was indistinguishable from a language subtag — and that reasoning left
 * an enforcement hole in the #5055 retirement: `{ key: 'common.save' }` alone
 * parsed as a "language `key` locale map" and then rendered the raw dotted key
 * on screen (the resolvers' last resort is the first string value — see the
 * refusal message on `InlineLocaleMapSchema`), while the emitted type had already made the same spelling a
 * compile error (#9925's `key?: never` limb). Runtime and type axis now refuse
 * the same two names. This is not a deny-list of English words that "look
 * like" tags — it is exactly the two spellings #5055 retired, nothing else:
 * `deu`, `fra`, or any other real three-letter subtag still parses.
 */
export const INLINE_LOCALE_KEY = /^(?!(?:key|defaultValue)$)(default|[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})*)$/;

/**
 * The object test `InlineLocaleMapSchema`'s `z.record` applies before it reads
 * a key, restated so the predicate answers what the schema answers on every
 * value (zod's `util.isPlainObject`): it goes by the value's `constructor`, not
 * by prototype identity, so an object one prototype hop from `Object.prototype`
 * or a plain object from another realm passes, and an object whose own
 * `constructor` is a class does not. Named apart from the data entry's public
 * `isPlainRecord`, which is a different test.
 */
function passesRecordObjectTest(value: unknown): value is Record<PropertyKey, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const ctor: unknown = (value as { constructor?: unknown }).constructor;
  if (ctor === undefined || typeof ctor !== 'function') return true;
  const proto: unknown = (ctor as { prototype?: unknown }).prototype;
  if (typeof proto !== 'object' || proto === null || Array.isArray(proto)) return false;
  return Object.prototype.hasOwnProperty.call(proto, 'isPrototypeOf');
}

/**
 * Does `InlineLocaleMapSchema` accept this value? The same verdict, without
 * the schema: an object that passes the record's object test (above) whose every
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
  if (!passesRecordObjectTest(value)) return false;
  for (const key of Reflect.ownKeys(value)) {
    if (key === '__proto__') continue;
    if (!Object.prototype.propertyIsEnumerable.call(value, key)) continue;
    if (typeof key !== 'string' || !INLINE_LOCALE_KEY.test(key)) return false;
    if (typeof value[key] !== 'string') return false;
  }
  return true;
}
