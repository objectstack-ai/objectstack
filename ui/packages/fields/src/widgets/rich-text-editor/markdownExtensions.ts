/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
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

export const MARKDOWN_EDITOR_EXTENSIONS: Extensions = [
  ...RICH_TEXT_EXTENSIONS,
  TableKit.configure({ table: { resizable: false } }),
  ListTightness,
];
