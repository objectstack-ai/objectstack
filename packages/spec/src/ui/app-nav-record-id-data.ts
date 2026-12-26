// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#43544] The two rules that keep `{data}` in a navigation entry's `recordId`
 * unambiguous: an entry that writes it declares the `dataSource` it reads, and
 * no context selector is named `data`.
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

/** The template variable an entry's own `dataSource` fills in its `recordId`. */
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
