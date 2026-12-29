/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * What the rich text editor can hold, read off a stored `richtext` value
 * BEFORE the editor sees it (objectstack#40012).
 *
 * The editor writes a fixed set of elements. A stored value can carry more:
 * a table, an image, a `<span style>` someone typed into the old source box.
 * Seeding the editor with such a value would quietly normalise it away, and
 * the first save would write the loss back. So a value opens in the editor
 * only when every element and attribute in it is one the editor keeps
 * ({@link EDITOR_MARKUP}); anything else opens in the source editor, and
 * nothing is dropped by opening and saving.
 *
 * The set is a SUBSET of what the read sanitizer (`../sanitizedHtml.tsx`)
 * keeps, so what the editor writes renders identically on the read face.
 * `editorMarkup.parity.test.tsx` holds both directions: every element here
 * survives the sanitizer unchanged, and every element the sanitizer keeps is
 * either here or sends the value to source mode.
 *
 * Pure DOM reads, no editor import: this module is cheap to load and test.
 */

/**
 * Element → the attributes the editor keeps on it. The editor's schema
 * (`./extensions.ts`) parses each of these elements and writes the
 * canonical one back (`b` → `strong`, `i` → `em`, `del` / `strike` → `s`).
 */
export const EDITOR_MARKUP: Readonly<Record<string, readonly string[]>> = Object.freeze({
  p: [],
  br: [],
  h1: [],
  h2: [],
  h3: [],
  h4: [],
  h5: [],
  h6: [],
  strong: [],
  b: [],
  em: [],
  i: [],
  s: [],
  del: [],
  strike: [],
  // `class` only as a code block's `language-…`, checked in `attributeKept`.
  code: ['class'],
  pre: [],
  a: ['href'],
  ul: [],
  ol: ['start'],
  li: [],
  blockquote: [],
  hr: [],
});

/** The elements the editor WRITES; the rest of {@link EDITOR_MARKUP} it only reads. */
export const EDITOR_WRITTEN_ELEMENTS: readonly string[] = Object.freeze([
  'p', 'br', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'strong', 'em', 's', 'code', 'pre', 'a', 'ul', 'ol', 'li', 'blockquote', 'hr',
]);

/**
 * The link protocols the read sanitizer keeps on `href` (rehype-sanitize's
 * default schema). A link the sanitizer would strip the `href` from is a link
 * the read face shows as plain text, so the editor neither opens nor writes one.
 */
export const LINK_PROTOCOLS: readonly string[] = Object.freeze(['http', 'https', 'irc', 'ircs', 'mailto', 'xmpp']);

/**
 * Whether `href` survives the read sanitizer: a relative URL, or one whose
 * scheme is in {@link LINK_PROTOCOLS}. The same reading the sanitizer makes:
 * a scheme is whatever precedes the first `:` that comes before any `/`, `?`
 * or `#`.
 */
export function isKeptHref(href: string): boolean {
  const value = href.trim();
  if (value === '') return false;
  const colon = value.indexOf(':');
  if (colon === -1) return true;
  const firstDelimiter = value.search(/[/?#]/);
  if (firstDelimiter !== -1 && firstDelimiter < colon) return true;
  return LINK_PROTOCOLS.includes(value.slice(0, colon).toLowerCase());
}

function attributeKept(element: Element, name: string, value: string): boolean {
  const tag = element.localName;
  if (!(EDITOR_MARKUP[tag] ?? []).includes(name)) return false;
  if (tag === 'a') return isKeptHref(value);
  if (tag === 'code') {
    return element.parentElement?.localName === 'pre' && /^language-[\w-]+$/.test(value);
  }
  if (tag === 'ol') return /^\d+$/.test(value.trim());
  return true;
}

/** The first node the editor would not keep, described for a test or a log; `null` when there is none. */
function firstUnkept(parent: ParentNode): string | null {
  for (const node of Array.from(parent.childNodes)) {
    if (node.nodeType === 3) continue;
    if (node.nodeType !== 1) return `node type ${node.nodeType}`;
    const element = node as Element;
    const tag = element.localName;
    if (!Object.prototype.hasOwnProperty.call(EDITOR_MARKUP, tag)) return `<${tag}>`;
    for (const attribute of Array.from(element.attributes)) {
      if (!attributeKept(element, attribute.name, attribute.value)) return `<${tag} ${attribute.name}>`;
    }
    if (tag === 'a' && !element.hasAttribute('href')) return '<a> without href';
    const inner = firstUnkept(element);
    if (inner) return inner;
  }
  return null;
}

function parseBody(html: string): HTMLElement | null {
  if (typeof DOMParser === 'undefined') return null;
  return new DOMParser().parseFromString(html, 'text/html').body;
}

/**
 * The first element or attribute in `html` the editor would drop, or `null`
 * when the editor keeps all of it. A comment counts as dropped: the editor
 * cannot hold one, so a value with one opens as source too.
 */
export function unrepresentableMarkup(html: string): string | null {
  // Read off the source too: not every DOM implementation keeps a comment in
  // the parsed body.
  if (html.includes('<!--')) return 'a comment';
  const body = parseBody(html);
  if (!body) return 'no DOM parser';
  return firstUnkept(body);
}

const CANONICAL_TAG: Readonly<Record<string, string>> = Object.freeze({ b: 'strong', i: 'em', del: 's', strike: 's' });

/**
 * What a reader sees in `html`, reduced to a comparable string: every
 * element except the paragraph wrappers the editor adds and removes freely
 * (`<li>text</li>` holds as `<li><p>text</p></li>`), counted under its
 * canonical name, plus the text with whitespace removed.
 *
 * The editor's load step is checked against it: a value whose signature
 * changes on the way in (a mark the schema will not nest, say, `<code>`
 * inside `<strong>`) opens in the source editor, as a value with a foreign
 * element does.
 */
export function markupSignature(html: string): string {
  const body = parseBody(html);
  if (!body) return html;
  const counts = new Map<string, number>();
  const walk = (parent: ParentNode) => {
    for (const node of Array.from(parent.childNodes)) {
      if (node.nodeType !== 1) continue;
      const element = node as Element;
      const tag = CANONICAL_TAG[element.localName] ?? element.localName;
      if (tag !== 'p') {
        const key = tag === 'a' ? `a[${element.getAttribute('href') ?? ''}]` : tag;
        counts.set(key, (counts.get(key) ?? 0) + 1);
      }
      walk(element);
    }
  };
  walk(body);
  const elements = [...counts.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([tag, n]) => `${tag}:${n}`);
  return `${elements.join(',')}|${(body.textContent ?? '').replace(/\s+/g, '')}`;
}
