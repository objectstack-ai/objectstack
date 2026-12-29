/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The object definitions the server served, as the label lookups read them
 * (objectstack#46634).
 *
 * The translation bundle holds what the packages ship. A label an
 * administrator changed on an installed package is not in it: the change is
 * the field's own text, and the server settles the two in every `/meta/object`
 * answer (a translation in the customization package, then the changed text,
 * then the package's translation; `labelCatalogs`,
 * `@objectstack/spec` `system/i18n-resolver`). A lookup that reads the bundle
 * alone puts the package's text back over that answer.
 *
 * So the answers are kept here, and `useObjectLabel` reads them for a reader of
 * the deployment's SOURCE language ({@link withSourceLanguage}), the language
 * an item's own text is written in: a label typed in any other language is
 * stored as that language's translation. A reader of another language keeps
 * reading the bundle, so changing the source text leaves the translations
 * alone.
 *
 * One store per i18next resource store and language. It lives outside the resource
 * tree so a bundle that lands after an object was read cannot overwrite it.
 */

import { platformLocaleTagOf } from '@objectstack/spec/browser-safe';

/** Where a language's resource tree carries the deployment's source language. */
export const SOURCE_LANGUAGE_KEY = '__sourceLanguage';

/** The members of the i18next instance this module uses; pass the one `useObjectTranslation` answers. */
interface TextStore {
  /** The resource store. `useTranslation` hands out a wrapper of the instance; the store is the same object on both. */
  store?: object;
  getResourceBundle?: (lng: string, ns: string) => unknown;
  addResourceBundle?: (lng: string, ns: string, resources: unknown, deep?: boolean, overwrite?: boolean) => unknown;
}

/** The text slots of a served object the lookups read. */
type ObjectSlot = 'label' | 'pluralLabel' | 'description';

/** One served object, as far as its texts go. `fields` is a map by name, or a list. */
interface ServedObject {
  readonly name: string;
  readonly fields?: unknown;
  readonly [slot: string]: unknown;
}

/** By resource store, then language, then object name. */
const served = new WeakMap<object, Map<string, Map<string, ServedObject>>>();

const text = (value: unknown): string | undefined => (typeof value === 'string' && value ? value : undefined);
const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * `resources` (a language's app resource tree) with the deployment's source
 * language laid beside it, or `resources` itself when the server names none.
 */
export function withSourceLanguage(
  resources: Record<string, unknown>,
  sourceLanguage: string | undefined,
): Record<string, unknown> {
  return sourceLanguage ? { ...resources, [SOURCE_LANGUAGE_KEY]: sourceLanguage } : resources;
}

/**
 * One language: the same tag, two spellings of one platform language, or, where
 * the platform does not know one of them, the same base with a region missing.
 * `zh` and `zh-Hant` share a base and are two platform languages.
 */
function isSameLanguage(a: string, b: string): boolean {
  const [left, right] = [a, b].map((code) => code.trim().toLowerCase().replace(/_/g, '-'));
  if (left === right) return true;
  const [tagLeft, tagRight] = [platformLocaleTagOf(a), platformLocaleTagOf(b)];
  if (tagLeft !== undefined && tagRight !== undefined) return tagLeft === tagRight;
  const [baseLeft, ...regionLeft] = left.split('-');
  const [baseRight, ...regionRight] = right.split('-');
  return baseLeft === baseRight && (regionLeft.length === 0 || regionRight.length === 0);
}

function treeOf(i18n: TextStore, language: string): Record<string, unknown> | undefined {
  const tree = typeof i18n.getResourceBundle === 'function' ? i18n.getResourceBundle(language, 'translation') : undefined;
  return isRecord(tree) ? tree : undefined;
}

/** Whether `language` is the source language its loaded tree names. False until that tree is loaded. */
export function readsSourceText(i18n: TextStore, language: string): boolean {
  const source = text(treeOf(i18n, language)?.[SOURCE_LANGUAGE_KEY]);
  return source !== undefined && isSameLanguage(language, source);
}

function fieldOf(object: ServedObject | undefined, fieldName: string): Record<string, unknown> | undefined {
  const fields = object?.fields;
  const field = Array.isArray(fields)
    ? fields.find((candidate) => isRecord(candidate) && candidate.name === fieldName)
    : isRecord(fields) && Object.prototype.hasOwnProperty.call(fields, fieldName) ? fields[fieldName] : undefined;
  return isRecord(field) ? field : undefined;
}

function optionLabelOf(field: Record<string, unknown> | undefined, value: string): string | undefined {
  const options = Array.isArray(field?.options) ? field.options : [];
  const option = options.find((candidate) => isRecord(candidate) && String(candidate.value) === value);
  return isRecord(option) ? text(option.label) : undefined;
}

/** The served texts a reader of the source language reads in place of the bundle's. */
export interface ServedObjectTexts {
  object(objectName: string, slot: ObjectSlot): string | undefined;
  field(objectName: string, fieldName: string): string | undefined;
  option(objectName: string, fieldName: string, value: string): string | undefined;
}

/**
 * The served texts for a reader of `language`, or `undefined` when `language`
 * is not the deployment's source language: the bundle then answers alone.
 */
export function servedObjectTexts(i18n: TextStore, language: string): ServedObjectTexts | undefined {
  if (!readsSourceText(i18n, language)) return undefined;
  const objects = served.get(i18n.store ?? i18n)?.get(language);
  if (!objects) return undefined;
  return {
    object: (objectName, slot) => text(objects.get(objectName)?.[slot]),
    field: (objectName, fieldName) => text(fieldOf(objects.get(objectName), fieldName)?.label),
    option: (objectName, fieldName, value) => optionLabelOf(fieldOf(objects.get(objectName), fieldName), value),
  };
}

/** Every text of `object`, as one comparable string. */
function textsKey(object: ServedObject): string {
  const fields = Array.isArray(object.fields)
    ? object.fields.filter(isRecord).map((field) => [field.name, field] as const)
    : Object.entries(isRecord(object.fields) ? object.fields : {});
  return JSON.stringify([
    object.label, object.pluralLabel, object.description,
    fields.map(([name, field]) => [
      name,
      isRecord(field) ? field.label : undefined,
      isRecord(field) && Array.isArray(field.options)
        ? field.options.map((option) => (isRecord(option) ? [option.value, option.label] : undefined))
        : undefined,
    ]),
  ]);
}

/**
 * Whether a source-language reader sees another text with `object` held than
 * without it: a slot the bundle translates and the server answered otherwise.
 */
function overridesBundle(i18n: TextStore, language: string, object: ServedObject): boolean {
  const cut = object.name.indexOf('__');
  const names = cut > 0 ? [object.name, object.name.slice(cut + 2)] : [object.name];
  const differs = (translated: unknown, own: unknown) =>
    text(translated) !== undefined && text(own) !== undefined && translated !== own;
  return Object.values(treeOf(i18n, language) ?? {}).some((namespace) => {
    if (!isRecord(namespace)) return false;
    const group = (key: string, name: string): Record<string, unknown> => {
      const entry = isRecord(namespace[key]) ? namespace[key][name] : undefined;
      return isRecord(entry) ? entry : {};
    };
    return names.some((name) => {
      const texts = group('objects', name);
      if ((['label', 'pluralLabel', 'description'] as const).some((slot) => differs(texts[slot], object[slot]))) return true;
      if (Object.entries(group('fields', name)).some(([field, label]) => differs(label, fieldOf(object, field)?.label))) return true;
      return Object.entries(group('fieldOptions', name)).some(([field, options]) =>
        isRecord(options) && Object.entries(options).some(([value, label]) =>
          differs(label, optionLabelOf(fieldOf(object, field), value))));
    });
  });
}

/**
 * Keep `objects`, definitions a `/meta/object` read served in `language`, for
 * the label lookups. ⛔ Only definitions the server translated: a draft or an
 * authored layer is not the text a reader is served.
 *
 * A definition read without its fields keeps the fields already held. Readers
 * already on screen are drawn again only when an answer changes what one of
 * them shows, so a deployment with no changed label pays no re-render.
 */
export function recordServedObjects(i18n: TextStore, language: string, objects: readonly unknown[]): void {
  if (!language) return;
  const store = i18n.store ?? i18n;
  let byLanguage = served.get(store);
  if (!byLanguage) served.set(store, (byLanguage = new Map()));
  let held = byLanguage.get(language);
  if (!held) byLanguage.set(language, (held = new Map()));
  const announces = readsSourceText(i18n, language);
  let changed = false;
  for (const object of objects) {
    if (!isRecord(object) || !text(object.name)) continue;
    const name = object.name as string;
    const before = held.get(name);
    const { label, pluralLabel, description } = object;
    const next: ServedObject = { name, label, pluralLabel, description, fields: object.fields ?? before?.fields };
    held.set(name, next);
    if (announces && !changed) {
      changed = before ? textsKey(before) !== textsKey(next) : overridesBundle(i18n, language, next);
    }
  }
  // An empty write is i18next's `added` event: each reader gets a new `t`,
  // so what is memoised on a label resolver is computed again.
  if (changed) i18n.addResourceBundle?.(language, 'translation', {}, true, true);
}

/**
 * Forget every definition {@link recordServedObjects} keeps, in every language.
 * They are gone when this returns; a reader on screen that showed one of their
 * texts is drawn again right after, so this may be called while React renders.
 */
export function clearServedObjects(i18n: TextStore): void {
  const store = i18n.store ?? i18n;
  const byLanguage = served.get(store);
  if (!byLanguage) return;
  served.delete(store);
  for (const [language, held] of byLanguage) {
    if (!readsSourceText(i18n, language)) continue;
    if (![...held.values()].some((object) => overridesBundle(i18n, language, object))) continue;
    queueMicrotask(() => i18n.addResourceBundle?.(language, 'translation', {}, true, true));
  }
}
