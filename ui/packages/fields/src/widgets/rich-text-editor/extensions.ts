/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The rich text editor's schema: TipTap's starter kit, cut down to the marks
 * and nodes the read sanitizer keeps (`../sanitizedHtml.tsx`), and a link
 * mark that writes only an `href` the sanitizer keeps.
 *
 * Off, because the sanitizer drops what they write or because they write what
 * a reader never sees:
 *   - `underline` writes `<u>`, which the sanitizer unwraps;
 *   - `trailingNode` appends an empty paragraph after a closing list or quote,
 *     which would change a stored value its owner never touched.
 *
 * `editorMarkup.parity.test.tsx` holds this list and `EDITOR_MARKUP` together.
 */

import type { Extensions } from '@tiptap/react';
import { StarterKit } from '@tiptap/starter-kit';
import { Link } from '@tiptap/extension-link';
import { isKeptHref, LINK_PROTOCOLS } from './editorMarkup.js';

export const RICH_TEXT_EXTENSIONS: Extensions = [
  StarterKit.configure({
    underline: false,
    trailingNode: false,
    // The starter kit's own link is replaced by the one below.
    link: false,
    heading: { levels: [1, 2, 3, 4, 5, 6] },
  }),
  Link.configure({
    openOnClick: false,
    autolink: true,
    linkOnPaste: true,
    defaultProtocol: 'https',
    protocols: LINK_PROTOCOLS.filter((protocol) => protocol !== 'http' && protocol !== 'https'),
    // `target` / `rel` are dropped by the sanitizer; writing them would make
    // the stored bytes differ from what the read face draws.
    HTMLAttributes: { target: null, rel: null, class: null },
    isAllowedUri: (url) => isKeptHref(url ?? ''),
  }),
];
