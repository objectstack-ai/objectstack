// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#43544] The rules that keep `{data}` in a navigation entry unambiguous: an
 * entry that writes it in `recordId` declares the `dataSource` it reads, and no
 * context selector is named `data`. [#46060] adds the keys that read no `{data}`
 * at all (`filters`, a page's `params`) and the two session variable names a
 * context selector cannot take.
 *
 * `{data}` is the value an entry's OWN `dataSource` selects. Without one, the
 * console read `{data}` as the value of a context selector with that id, found
 * none in every app that declares none, and opened the object's list: the entry
 * stood for one record and showed all of them, with the author told nothing.
 *
 * The entry rule needs only the entry, because the second rule leaves `{data}`
 * no other meaning. An exception for "an app that declares a selector named
 * `data`" could not be judged where a package contributes entries
 * (`navigationContributions[].items`): the target app, and so its selectors,
 * belongs to another package.
 *
 * Its own module, re-exported from `ui/index.ts` like
 * `app-nav-group-renamed-from.ts`, so a mirror of the navigation item chains
 * this function instead of restating the rule.
 */

import { z } from 'zod';

/** The template variable an entry's own `dataSource` fills in its `recordId`, and nowhere else. */
const NAV_ENTRY_DATA_VARIABLE = '{data}';

/**
 * An `object` navigation entry whose `recordId` reads `{data}` must declare
 * `dataSource`. The sibling of `navItemVisibleDataNeedsDataSource`, which
 * refuses the same omission in `visible`.
 *
 * Mounted once, on `NavigationItemSchema`, so it reaches every navigation door:
 * `app.navigation`, `app.areas[].navigation`, every `children` array at any
 * depth, and a navigation contribution's `items`. Its migration record is the
 * ADR-0087 D3 semantic entry `nav-item-record-id-data-needs-data-source`.
 *
 * The match is the console's own (`navRecordIdReadsData`): the literal `{data}`
 * anywhere in the string. `{data.id}` is not a template variable and is not
 * judged here.
 */
export function navItemRecordIdDataNeedsDataSource(item: unknown, ctx: z.RefinementCtx): void {
  if (!item || typeof item !== 'object') return;
  const entry = item as { type?: unknown; recordId?: unknown; dataSource?: unknown };
  if (entry.type !== 'object' || entry.dataSource !== undefined) return;
  if (typeof entry.recordId !== 'string' || !entry.recordId.includes(NAV_ENTRY_DATA_VARIABLE)) return;
  ctx.addIssue({
    code: z.ZodIssueCode.custom,
    path: ['recordId'],
    message:
      'This navigation entry\'s `recordId` reads `{data}`, but the entry declares no `dataSource`, so there is no '
      + 'record to open: `{data}` is the value an entry\'s own `dataSource` selects, and a group\'s `dataSource` is '
      + 'not shared with its children. Declare `dataSource` on this entry (`{ provider: \'api\', read: { url }, '
      + 'path }`, with `path` pointing at the record\'s id), or remove `recordId` to open the object\'s list.',
  });
}

/**
 * [#46060] `{data}` in an `object` entry's `filters` value, or in a `page`
 * entry's top-level string `params` value, is refused at that value's key.
 *
 * It never resolves there, with or without a `dataSource` on the entry: the
 * console fills those values from the session and the context selectors only, and
 * {@link CONTEXT_SELECTOR_ID_NOT_DATA} leaves no selector of that name. The
 * console drops what it cannot fill, so the entry opened the object's whole
 * list, or the page without the parameter.
 *
 * Not judged: a value nested inside a `params` object, and the params of
 * `component` and `action` entries. Those reach their target as written, where
 * the text may be meant.
 *
 * Mounted once, on `NavigationItemSchema`. Its migration record is the ADR-0087
 * D3 semantic entry `nav-item-filters-params-data-refused`.
 */
export function navItemFiltersParamsReadNoData(item: unknown, ctx: z.RefinementCtx): void {
  if (!item || typeof item !== 'object') return;
  const entry = item as { type?: unknown; filters?: unknown; params?: unknown };
  const key = entry.type === 'object' ? 'filters' : entry.type === 'page' ? 'params' : undefined;
  if (key === undefined) return;
  const values = entry[key];
  if (!values || typeof values !== 'object' || Array.isArray(values)) return;
  const dropped = key === 'filters'
    ? 'the condition is dropped and the entry opens the object\'s whole list'
    : 'the parameter is dropped and the page opens without it';
  for (const [name, value] of Object.entries(values)) {
    if (typeof value !== 'string' || !value.includes(NAV_ENTRY_DATA_VARIABLE)) continue;
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: [key, name],
      message:
        `This navigation entry's \`${key}\` value reads \`{data}\`, which never has a value there, so ${dropped}. `
        + 'Only `recordId` reads `{data}`. Write a literal value, `{current_user_id}`, `{current_org_id}`, or the id '
        + `of one of the app's context selectors in braces, or remove this key from \`${key}\`.`,
    });
  }
}

/**
 * Every context selector id but `data`. A pattern, not a refinement, so the
 * published JSON Schema carries it too. Its migration record is the ADR-0087 D3
 * semantic entry `app-context-selector-id-data-reserved`.
 */
export const CONTEXT_SELECTOR_ID_NOT_DATA = /^(?!data$)/;

/** The refusal of a context selector whose `id` is `data`. */
export const CONTEXT_SELECTOR_ID_DATA_RESERVED =
  'A context selector cannot have the id `data`: in a navigation entry, `{data}` is the value the entry\'s own '
  + '`dataSource` selects. Give the selector another id (for example `active_data`), and write that id wherever a '
  + 'navigation entry reads this selector\'s value.';

/**
 * [#46060] Every context selector id but the two session variables. The console
 * fills `{current_user_id}` and `{current_org_id}` from the session before it
 * asks a selector, so a selector of that name was shown and its choice never
 * read by a navigation entry. Its migration record is the ADR-0087 D3 semantic
 * entry `app-context-selector-id-session-variable-reserved`.
 */
export const CONTEXT_SELECTOR_ID_NOT_SESSION_VARIABLE = /^(?!current_(?:user|org)_id$)/;

/** The refusal of a context selector whose `id` is a session variable's name. */
export const CONTEXT_SELECTOR_ID_SESSION_VARIABLE_RESERVED =
  'A context selector cannot have the id `current_user_id` or `current_org_id`: in a navigation entry, those names are '
  + 'the signed-in user and the active organization, so the selector\'s choice would never be read. Give the selector '
  + 'another id (for example `active_user` or `active_org`), and write that id wherever a navigation entry reads this '
  + 'selector\'s value.';
