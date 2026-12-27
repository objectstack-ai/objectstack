// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * view-schema.ts — the SINGLE source of truth for View authoring metadata,
 * sourced directly from `@objectstack/spec` (the protocol) rather than
 * hand-written field lists.
 *
 * Why: the View inspector must render the CORRECT config fields for EVERY
 * view type (grid / kanban / calendar / gallery / gantt / timeline / chart)
 * without hardcoding them. The spec already describes this:
 *
 *   • `viewForm`     — the canonical authoring FormView: sections with
 *                      type-conditional `visibleWhen` CEL predicates
 *                      (`data.type == 'kanban'`, …). One section per view
 *                      type, plus shared basics / filters / navigation.
 *   • `ViewSchema`   — the zod schema for the whole (nested) View document.
 *                      `properties.list` is the JSONSchema for a single
 *                      list view. A view holds lists only since
 *                      `@objectstack/spec` 19 (ADR-0159 D7): its `form` slot
 *                      is a tombstone, which derives no object schema.
 *   • `ListColumnSchema` — per-column property schema (width / align /
 *                      pinned / summary / …).
 *
 * We convert the zod schemas to JSONSchema once (memoised) via zod 4's
 * native `z.toJSONSchema`, and feed `{ form, schema }` straight into the
 * existing {@link SchemaForm}. Adding a new view type or config prop to the
 * spec therefore flows through automatically — zero code changes here.
 *
 * {@link writeViewBody} sits here too, for the inspector and the Details form:
 * which settings belong to which view type, and whether they are finished, is
 * read off the same schemas.
 */

import { z } from 'zod';
import {
  ViewSchema,
  ListViewSchema,
  ListColumnSchema,
  viewForm as specViewForm,
} from '@objectstack/spec/ui';
import type { FormViewSpec } from './SchemaForm.js';
import type { SupportedLocale } from './i18n.js';
import { localizeMetadataForm } from './metadata-form-i18n.js';

type JsonSchema = Record<string, any>;

const TO_JSON_OPTS = { io: 'input', unrepresentable: 'any' } as const;

/** Fields the curated inspector owns directly, pruned from the spec form. */
const FORM_FIELDS_OWNED_ELSEWHERE = new Set([
  'columns', // managed by the live column canvas + per-column inspector
  'data', // object binding rendered as a dedicated control
  'name', // record identity — not user-editable here
]);

/**
 * No `try`/`catch` around the spec derivations in this file (objectui#13459).
 * Their only input is the bundled `@objectstack/spec`, so a derivation that
 * fails is a build-time fact: the tests beside this file go red, and at runtime
 * the throw reaches the route's error boundary. It used to be caught, warned
 * about in the console and turned into `undefined`, which rendered a designer
 * form silently missing fields that the author could then save past.
 */
let _viewDocSchema: JsonSchema | undefined;

function viewDocSchema(): JsonSchema {
  _viewDocSchema ??= z.toJSONSchema(ViewSchema, TO_JSON_OPTS) as JsonSchema;
  return _viewDocSchema;
}

/** JSONSchema for a single LIST-family view (grid/kanban/calendar/…). */
export function getListVariantSchema(): JsonSchema | undefined {
  return viewDocSchema().properties?.list;
}

/**
 * The body key that holds view type `type`'s own settings (`timeline` on a
 * timeline view), or `undefined` for a type that keeps none of its own
 * (`grid`). Read off the spec: a list type's settings sit under the key named
 * for it, so a type the spec adds is covered with no edit here.
 */
export function viewTypeSettingsKey(type: string): string | undefined {
  const props = getListVariantSchema()?.properties as Record<string, JsonSchema> | undefined;
  const types = props?.type?.enum;
  return Array.isArray(types) && types.includes(type) && props?.[type] ? type : undefined;
}

/**
 * Whether the settings under `key` are finished: the spec's own schema for
 * that key takes them. Nothing about a type's settings is restated here.
 */
export function isViewTypeSettingsComplete(key: string, settings: unknown): boolean {
  const shape = ListViewSchema.shape as unknown as Record<string, z.ZodType | undefined>;
  return shape[key]?.safeParse(settings).success ?? true;
}

let _listColumnSchema: JsonSchema | undefined;

/** JSONSchema for a single list column (ListColumn). */
export function getListColumnSchema(): JsonSchema {
  _listColumnSchema ??= z.toJSONSchema(ListColumnSchema, TO_JSON_OPTS) as JsonSchema;
  return _listColumnSchema;
}

let _viewForm: FormViewSpec | undefined;

/**
 * The canonical authoring FormView, with the fields the curated inspector
 * owns directly (columns / data / name) pruned from every section so they
 * are not double-rendered. Everything else — including the type-conditional
 * per-view-type sections — flows through verbatim from the spec.
 */
function bundledViewForm(): FormViewSpec | undefined {
  if (_viewForm) return _viewForm;
  if (!specViewForm || typeof specViewForm !== 'object') return undefined;
  const clone = JSON.parse(JSON.stringify(specViewForm)) as FormViewSpec;
  for (const section of clone.sections ?? []) {
    section.fields = (section.fields ?? []).filter((f: any) => {
      const name = typeof f === 'string' ? f : f?.field;
      return !FORM_FIELDS_OWNED_ELSEWHERE.has(name);
    });
  }
  // Drop now-empty sections so we don't render bare headers.
  clone.sections = (clone.sections ?? []).filter(
    (s: any) => (s.fields ?? []).length > 0,
  );
  _viewForm = clone;
  return _viewForm;
}

/** One localized copy per locale, for the reason `getDashboardForm`'s cache is keyed. */
const _localizedViewForm = new Map<string, FormViewSpec | undefined>();

/**
 * The pruned authoring form with the active locale's `metadataForms.view`
 * strings overlaid (`localizeMetadataForm`, objectui#7254), so the panel
 * speaks the language of the Studio around it. A locale the overlay does not
 * carry gets the spec's English, the same object as before.
 */
export function getViewForm(locale?: SupportedLocale | string): FormViewSpec | undefined {
  const cacheKey = String(locale ?? '');
  if (_localizedViewForm.has(cacheKey)) return _localizedViewForm.get(cacheKey);
  const localized = localizeMetadataForm(
    bundledViewForm() as unknown as Record<string, unknown> | undefined,
    'view',
    locale,
  ) as unknown as FormViewSpec | undefined;
  _localizedViewForm.set(cacheKey, localized);
  return localized;
}

/**
 * What the editor remembers about a view body's per-type settings while the
 * author tries types. Both maps are keyed by the settings' body key.
 */
interface ViewTypeSettingsMemory {
  /** The settings to leave in the body: as the edit found them, or as they last were when complete. */
  readonly kept: Record<string, unknown>;
  /** Half-filled settings of a type the view left, given back when it returns to that type. */
  readonly setAside: Record<string, unknown>;
}

/**
 * A symbol key, so the memory travels with the draft through every spread and
 * is dropped with it (Cancel, a reload, another item), and is never part of
 * the document: JSON, `Object.keys` and the spec's schemas do not see it.
 */
const TYPE_SETTINGS_MEMORY: unique symbol = Symbol('viewTypeSettingsMemory');

type ViewBody = Record<string, unknown> & { [TYPE_SETTINGS_MEMORY]?: ViewTypeSettingsMemory };

function settingsKeyOf(body: ViewBody): string | undefined {
  // A body with no type is a grid, which keeps no settings block of its own.
  return typeof body.type === 'string' ? viewTypeSettingsKey(body.type) : undefined;
}

function sameJson(a: unknown, b: unknown): boolean {
  return a === b || JSON.stringify(a) === JSON.stringify(b);
}

/**
 * The view body after an edit took it from `prev` to `next`.
 *
 * When the edit changes the view's type, the settings of the type it leaves
 * stay in the body if the author did not touch them or finished them: a view
 * may offer other types to its readers, and those settings are what they draw
 * from. Half-filled ones are set aside in the editor and the body gets back
 * what it held before, because the server refuses a body with an unfinished
 * block even for a type the view does not use, where no row is left to finish
 * it. Returning to the type puts them back.
 */
export function writeViewBody(
  prev: Record<string, unknown>,
  next: Record<string, unknown>,
): Record<string, unknown> {
  const before = prev as ViewBody;
  const body: ViewBody = { ...next };
  const kept = { ...before[TYPE_SETTINGS_MEMORY]?.kept };
  const setAside = { ...before[TYPE_SETTINGS_MEMORY]?.setAside };

  // Untouched or finished settings are `kept` as they stand, so on leaving a
  // type only half-filled ones differ from what is kept.
  const from = settingsKeyOf(before);
  if (from && (!(from in kept) || isViewTypeSettingsComplete(from, before[from]))) kept[from] = before[from];

  const to = settingsKeyOf(body);
  if (from !== to) {
    if (from && body[from] !== undefined && !sameJson(body[from], kept[from])) {
      setAside[from] = body[from];
      // Named even when there was nothing: a host that mirrors the edit key by
      // key then hears that the settings are gone.
      body[from] = kept[from];
    }
    if (to && to in setAside) {
      // What the body held for `to` is what leaving it again must restore.
      kept[to] = body[to];
      body[to] = setAside[to];
      delete setAside[to];
    }
  }

  if (Object.keys(kept).length + Object.keys(setAside).length > 0) body[TYPE_SETTINGS_MEMORY] = { kept, setAside };
  return body;
}
