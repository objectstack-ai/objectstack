// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The words of the console's own CREATE forms, in the reader's language
 * (objectstack#39710).
 *
 * ## The gap
 *
 * A type that registers a `createSchema` (`./anchors.ts`: `hook`, `webhook`,
 * `page`, `view`, `action`) renders its new-item form from that flat schema, with no
 * form layout. Its field titles, help lines and select options were English
 * literals in the schema, so a zh admin opening Studio → 页面 → 新建 read
 * "Object", "Kind", "Human-readable page title." and the raw page types
 * `list` / `record` / `home` — while the same page's EDIT form, which the
 * server localizes, read 类型 「应用页」.
 *
 * ## Where the words live
 *
 * The strings are Studio strings, so they live in the `studio` namespace of
 * `@object-ui/i18n` (ruling 6431032267), under
 *
 *   engine.createForm.<type>.<field>.label          the field's name
 *   engine.createForm.<type>.<field>.help           its help line
 *   engine.createForm.<type>.<field>.option.<value> a select option's name
 *
 * — except a select whose values another surface already names, which reads
 * THAT name, so the two cannot disagree ({@link SHARED_OPTION_NAMES}): the page
 * type reads the page EDIT form's own option names (`getPageForm`, the spec's
 * `pageForm` under this console's zh overlay), and a view's list layout reads
 * the view-type names every view control shares (`viewTypeLabel`). A webhook's
 * HTTP method is a protocol word, so its value is its name in every language.
 *
 * in `en` AND `zh`: the console owns these words, so English is a catalogue
 * row like any other, and the schema in `./anchors.ts` keeps only the shape
 * (types, enum values, pattern, widget). One English, in one place.
 *
 * ## How they reach the form
 *
 * {@link localizeCreateSchema} hands back a copy of the schema whose every
 * property carries:
 *
 *  - `title` / `description` — the ENGLISH words, so a reader of the raw
 *    schema (the issue banner's field names, the machine-name hint) sees what
 *    it saw before;
 *  - `formField` — the row's presentation in the reader's language: `label`,
 *    `helpText`, and `options` for an enum or an array of one. `SchemaForm`'s flat rows read it
 *    through `./flat-row-field-spec.ts`, as they read the property's `widget`.
 *    Its source label is stamped with the English title
 *    (`./field-source-label.ts`), so the machine-name hint is judged on the
 *    same words in every language.
 *
 * A property whose keys are missing is left as the schema wrote it, and
 * `create-form-locale.test.tsx` pins that every create form's every field has
 * its rows in both languages.
 */

import * as React from 'react';
import { isStudioCatalogueLoaded } from '@object-ui/i18n/namespaces/studio';
import { tOptional } from './i18n.js';
import { stampSourceLabel } from './field-source-label.js';
import { getPageForm } from './page-schema.js';
import { viewTypeLabel } from './viewTypeLabels.js';

type JsonProp = Record<string, unknown>;

/** The name the edit form's `field` row gives option `value`, in `locale`. */
function pageFormOptionName(field: string, value: string, locale: string | undefined): string | undefined {
  for (const section of getPageForm(locale)?.sections ?? []) {
    for (const f of section.fields ?? []) {
      if (typeof f === 'string' || f.field !== field) continue;
      const option = (f.options ?? []).find((o) => o.value === value);
      return typeof option?.label === 'string' ? option.label : undefined;
    }
  }
  return undefined;
}

/**
 * The create-form selects whose options another surface already names, keyed
 * `<type>.<field>`: the create form reads that name rather than a copy of it.
 */
export const SHARED_OPTION_NAMES: Readonly<
  Record<string, (value: string, locale: string | undefined) => string | undefined>
> = {
  'page.type': (value, locale) => pageFormOptionName('type', value, locale),
  'view.kind': (value, locale) => viewTypeLabel(value, locale),
  'webhook.method': (value) => value,
};

/** The catalogue key of one create-form string. */
export function createFormKey(type: string, field: string, leaf: 'label' | 'help' | `option.${string}`): string {
  return `engine.createForm.${type}.${field}.${leaf}`;
}

/** The values `prop` offers: a select's own `enum`, or a multi-select's `items.enum`. */
export function createFormOptionValues(prop: JsonProp): string[] {
  const own = prop.enum ?? (prop.items as JsonProp | undefined)?.enum;
  return Array.isArray(own) ? own.map(String) : [];
}

/** One property, localized: English in `title`/`description`, the reader's words in `formField`. */
function localizeProperty(type: string, field: string, prop: JsonProp, locale: string | undefined): JsonProp {
  const sourceLabel = tOptional(createFormKey(type, field, 'label'), 'en') ?? (prop.title as string | undefined);
  const sourceHelp = tOptional(createFormKey(type, field, 'help'), 'en') ?? (prop.description as string | undefined);
  const label = tOptional(createFormKey(type, field, 'label'), locale) ?? sourceLabel;
  const helpText = tOptional(createFormKey(type, field, 'help'), locale) ?? sourceHelp;
  const values = createFormOptionValues(prop);
  const shared = SHARED_OPTION_NAMES[`${type}.${field}`];
  const named = values.map((value) => ({
    value,
    label: shared ? shared(value, locale) : tOptional(createFormKey(type, field, `option.${value}`), locale),
  }));
  const options = named.some((o) => o.label !== undefined)
    ? named.map((o) => ({ value: o.value, label: o.label ?? o.value }))
    : undefined;
  if (label === undefined && helpText === undefined && options === undefined) return prop;
  const formField: Record<string, unknown> = {
    ...(label !== undefined ? { label } : {}),
    ...(helpText !== undefined ? { helpText } : {}),
    ...(options ? { options } : {}),
  };
  stampSourceLabel(formField, sourceLabel);
  return {
    ...prop,
    ...(sourceLabel !== undefined ? { title: sourceLabel } : {}),
    ...(sourceHelp !== undefined ? { description: sourceHelp } : {}),
    formField,
  };
}

/** A copy of `schema` whose properties carry their create-form words (see the file header). */
export function localizeCreateSchema(
  type: string,
  schema: Record<string, unknown>,
  locale: string | undefined,
): Record<string, unknown> {
  const props = schema.properties as Record<string, JsonProp> | undefined;
  if (!props || typeof props !== 'object') return schema;
  const localized: Record<string, JsonProp> = {};
  for (const [field, prop] of Object.entries(props)) {
    localized[field] = prop && typeof prop === 'object' ? localizeProperty(type, field, prop, locale) : prop;
  }
  return { ...schema, properties: localized };
}

/**
 * {@link localizeCreateSchema}, memoised for a render: recomputed when the
 * schema, the locale, or the residency of the locale's Studio catalogue
 * changes (its `zh` rows arrive after the first render).
 */
export function useLocalizedCreateSchema(
  type: string,
  schema: Record<string, unknown> | undefined,
  locale: string | undefined,
): Record<string, unknown> | undefined {
  const resident = isStudioCatalogueLoaded(locale);
  return React.useMemo(
    () => (schema ? localizeCreateSchema(type, schema, locale) : undefined),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the residency flag is the dependency: the copy reads the catalogue through `tOptional`
    [type, schema, locale, resident],
  );
}
