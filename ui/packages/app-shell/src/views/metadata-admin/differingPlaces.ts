// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0171 D5] Where two versions of one definition differ, in the words of
 * its editor: a field, a step or a card by its label, and a property by the
 * label that the form of the type gives it (`formKeyLabel`), else by its key.
 */

import { pickLocalized } from '@object-ui/i18n';
import { formKeyLabel } from '../../preview/changeKeyLabels.js';
import { t } from './i18n.js';
import { translateSchemaFieldLabel } from './schema-field-label.js';

type ItemDocument = Record<string, unknown>;

/** One place, and what each version says there; `undefined` where it has nothing. */
export interface DifferingPlace {
  where: string;
  a: unknown;
  b: unknown;
}

const isDoc = (v: unknown): v is ItemDocument => v !== null && typeof v === 'object' && !Array.isArray(v);

/** A value as text, the same whatever order its keys are written in. */
const textOf = (value: unknown) => JSON.stringify(value, (_key, v) => (isDoc(v) ? Object.fromEntries(Object.entries(v).sort(([p], [q]) => (p < q ? -1 : 1))) : v));

/** The keys that an element of a list is named by, as the merge names them. */
const NAMED_BY = ['id', 'name', 'field', 'value'];

/** What a record or a list holds, by name; `null` for a value with no parts, and for a list whose elements have no names. */
function partsOf(value: unknown): Map<string, unknown> | null {
  if (isDoc(value)) return new Map(Object.entries(value));
  if (!Array.isArray(value) || !value.every(isDoc)) return null;
  for (const by of NAMED_BY) {
    const named = new Map(value.map((el) => [el[by], el]));
    if (named.size === value.length && [...named.keys()].every((name) => typeof name === 'string')) return named as Map<string, unknown>;
  }
  return null;
}

const labelOf = (part: unknown, locale: string): string | undefined => (isDoc(part) ? pickLocalized(part.label ?? part.title, locale).trim() || undefined : undefined);

export function differingPlaces(type: string, a: ItemDocument, b: ItemDocument, locale: string): DifferingPlace[] {
  const places: DifferingPlace[] = [];
  /** `form` and `keys` say which row of which form names a property here. */
  const walk = (x: unknown, y: unknown, words: readonly string[], form: string, keys: readonly string[]): void => {
    if (JSON.stringify(x) === JSON.stringify(y)) return;
    const [m, n] = [partsOf(x), partsOf(y)];
    if (!m || !n || Array.isArray(x) !== Array.isArray(y)) {
      if (textOf(x) !== textOf(y)) places.push({ where: words.join(' · '), a: x, b: y });
      return;
    }
    // The fields of an object and the elements of a list have names of their own.
    const fields = form === 'object' && keys.join('.') === 'fields';
    const named = fields || Array.isArray(x);
    // Their order is seen, as is that of an object's list views; the order of other keys says nothing.
    const ordered = named || (words.length === 1 && keys[0] === 'listViews');
    const before = places.length;
    for (const key of new Set([...m.keys(), ...n.keys()])) {
      const [was, is] = [m.get(key), n.get(key)];
      if (named) walk(was, is, [...words, labelOf(is ?? was, locale) ?? key], fields ? 'field' : form, fields ? [] : keys);
      else walk(was, is, [...words, formKeyLabel(form, [...keys, key].join('.'), locale) ?? translateSchemaFieldLabel(key, key, locale) ?? key], form, [...keys, key]);
    }
    const [a, b] = [[...m.keys()], [...n.keys()]];
    if (ordered && places.length === before && a.join('\n') !== b.join('\n')) places.push({ where: [...words, t('engine.liveMerge.order', locale)].join(' · '), a, b });
  };
  walk(a, b, [], type, []);
  return places;
}
