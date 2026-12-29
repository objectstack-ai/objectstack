/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The `markdown` field's visual editor schema (objectstack#40474): the rich
 * text editor's schema (`./extensions.ts`) plus GFM tables and a `tight`
 * attribute on both list nodes, so a loose list (items apart by a blank line)
 * opens and is written back loose.
 *
 * Shared with the `richtext` editor on purpose, the code mark included: it
 * takes no other mark, so bold around inline code opens in source mode
 * (`markdownCodec.ts` refuses it before the editor sees it).
 */

import { Extension, type Extensions } from '@tiptap/react';
import { TableKit } from '@tiptap/extension-table';
import { RICH_TEXT_EXTENSIONS } from './extensions.js';

/** `tight` on both list nodes: `true` for a list the editor creates, read off the source for a parsed one. */
const ListTightness = Extension.create({
  name: 'markdownListTightness',
  addGlobalAttributes() {
    return [{ types: ['bulletList', 'orderedList'], attributes: { tight: { default: true, rendered: false } } }];
  },
});

/**
 * How the visual editor draws a table: the way the read-only display of the
 * same value draws it (`MarkdownContent.tsx`, the document face), so the
 * table looks the same before and after Edit.
 *
 * The read-only display draws the header row in a `thead`; the editor's
 * table node has none, its header row is a row of `th` cells in the `tbody`.
 * The typography scale styles `thead th` and `tbody td`, so without these a
 * header cell had no padding (「Owner」 sat 12 px left of its column's cells),
 * the browser's bold instead of semibold, and the lighter body-row rule under
 * it. Each cell's content is a paragraph here, so its margins are taken off,
 * or every row is drawn a paragraph's margins taller than in the display.
 * The 6em column floor is the display's (`DOCUMENT_TABLE_SCROLL_CLASS`).
 *
 * Literal classes, so the stylesheet build finds them.
 */
export const MARKDOWN_EDITOR_TABLE_CLASS =
  '[&_td>p]:m-0 [&_th>p]:m-0 [&_td]:min-w-[6em] [&_th]:min-w-[6em] ' +
  '[&_th]:ps-[1em] [&_th]:pe-[1em] [&_th]:pt-0 [&_th]:pb-[0.6666667em] [&_th:first-child]:ps-0 [&_th:last-child]:pe-0 ' +
  '[&_th]:align-bottom [&_th]:font-semibold [&_th]:text-[var(--tw-prose-headings)] ' +
  '[&_tr:has(>th)]:border-b-[var(--tw-prose-th-borders)]';

export const MARKDOWN_EDITOR_EXTENSIONS: Extensions = [
  ...RICH_TEXT_EXTENSIONS,
  TableKit.configure({ table: { resizable: false } }),
  ListTightness,
];
