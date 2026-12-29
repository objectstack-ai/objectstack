/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The rich text editor and the read sanitizer agree (objectstack#40012).
 *
 *   - WRITE side: every element the editor's schema can write survives the
 *     sanitizer unchanged, so what is saved is what the read face draws.
 *   - READ side: every element the sanitizer keeps either opens in the editor
 *     and comes back out, or sends the value to the source editor. None is
 *     quietly dropped on load.
 *   - Byte stability: a value the editor wrote reads back byte for byte.
 */

import { describe, expect, it } from 'vitest';
import { generateHTML, generateJSON, getSchema } from '@tiptap/react';
import { RICH_TEXT_SANITIZE_SCHEMA, sanitizeHtml } from '../sanitizedHtml';
import { EDITOR_MARKUP, EDITOR_WRITTEN_ELEMENTS, isKeptHref, markupSignature, unrepresentableMarkup } from './editorMarkup';
import { RICH_TEXT_EXTENSIONS } from './extensions';
import { linkHref, readEditorValue } from './RichTextEditor';

const SANITIZER_TAGS = new Set(RICH_TEXT_SANITIZE_SCHEMA.tagNames ?? []);
const VOID = new Set(['br', 'hr', 'img', 'input', 'source']);

function roundTrip(html: string): string {
  return generateHTML(generateJSON(html, RICH_TEXT_EXTENSIONS), RICH_TEXT_EXTENSIONS);
}

/** A value holding one `tag`, shaped so the HTML parser keeps it where it was written. */
function sampleWith(tag: string): string {
  if (VOID.has(tag)) return `<p>a<${tag}>b</p>`;
  if (tag === 'li') return `<ul><li>a</li></ul>`;
  if (['tbody', 'thead', 'tfoot'].includes(tag)) return `<table><${tag}><tr><td>a</td></tr></${tag}></table>`;
  if (tag === 'tr') return `<table><tbody><tr><td>a</td></tr></tbody></table>`;
  if (tag === 'td' || tag === 'th') return `<table><tbody><tr><${tag}>a</${tag}></tr></tbody></table>`;
  if (tag === 'dt' || tag === 'dd') return `<dl><${tag}>a</${tag}></dl>`;
  if (tag === 'rp' || tag === 'rt') return `<ruby>a<${tag}>b</${tag}></ruby>`;
  if (tag === 'a') return `<p><a href="https://example.com">a</a></p>`;
  if (tag === 'pre') return `<pre><code>a</code></pre>`;
  if (['p', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'blockquote', 'ul', 'ol', 'div', 'section', 'details', 'dl', 'table', 'picture'].includes(tag)) {
    return tag === 'ul' || tag === 'ol' ? `<${tag}><li>a</li></${tag}>` : `<${tag}>a</${tag}>`;
  }
  return `<p><${tag}>a</${tag}></p>`;
}

/** Every element name in `html`. */
function tagsIn(html: string): Set<string> {
  const body = new DOMParser().parseFromString(html, 'text/html').body;
  return new Set(Array.from(body.querySelectorAll('*')).map((element) => element.localName));
}

describe('rich text editor ⇄ read sanitizer parity (objectstack#40012)', () => {
  it('every element the editor reads or writes is one the sanitizer keeps', () => {
    for (const tag of [...Object.keys(EDITOR_MARKUP), ...EDITOR_WRITTEN_ELEMENTS]) {
      expect(SANITIZER_TAGS.has(tag), `<${tag}> is kept by the read sanitizer`).toBe(true);
    }
  });

  it("the editor's schema is exactly the node and mark set this module accounts for", () => {
    const schema = getSchema(RICH_TEXT_EXTENSIONS);
    expect(Object.keys(schema.nodes).sort()).toEqual(
      ['blockquote', 'bulletList', 'codeBlock', 'doc', 'hardBreak', 'heading', 'horizontalRule', 'listItem', 'orderedList', 'paragraph', 'text'].sort(),
    );
    expect(Object.keys(schema.marks).sort()).toEqual(['bold', 'code', 'italic', 'link', 'strike'].sort());
  });

  it('a document using every node and mark is written with only the elements the editor declares, and survives the sanitizer byte for byte', () => {
    const everything =
      '<h1>a</h1><h2>b</h2><h3>c</h3><h4>d</h4><h5>e</h5><h6>f</h6>' +
      '<p><strong>b</strong> <em>i</em> <s>s</s> <code>c</code> <a href="https://example.com">l</a> x<br>y</p>' +
      '<ul><li><p>one</p></li></ul><ol start="3"><li><p>three</p></li></ol>' +
      '<blockquote><p>q</p></blockquote><pre><code class="language-ts">const a = 1;</code></pre><hr>';
    const written = roundTrip(everything);
    for (const tag of tagsIn(written)) {
      expect(EDITOR_WRITTEN_ELEMENTS, `the editor writes <${tag}>`).toContain(tag);
    }
    expect(written).toBe(everything);
    expect(sanitizeHtml(written)).toBe(written);
    expect(readEditorValue(written)).toEqual({ mode: 'rich', content: written });
  });

  it('every element the sanitizer keeps either opens in the editor and comes back out, or opens as source', () => {
    for (const tag of SANITIZER_TAGS) {
      const sample = sampleWith(tag);
      const reading = readEditorValue(sample);
      if (Object.prototype.hasOwnProperty.call(EDITOR_MARKUP, tag)) {
        expect(reading.mode, `${sample} opens in the editor`).toBe('rich');
        expect(markupSignature(roundTrip(sanitizeHtml(sample))), `${sample} keeps what a reader sees`).toBe(markupSignature(sample));
      } else {
        expect(reading.mode, `${sample} opens as source`).toBe('source');
      }
    }
  });

  it.each([
    ['a table', '<p>a</p><table><tbody><tr><td>1</td></tr></tbody></table>'],
    ['an image', '<p><img src="https://example.com/a.png" alt="a"></p>'],
    ['a styled span', '<p><span style="color:red">red</span></p>'],
    ['an underline', '<p><u>u</u></p>'],
    ['an attribute the editor drops', '<p title="t">a</p>'],
    ['a link with a target', '<p><a href="https://example.com" target="_blank">a</a></p>'],
    ['a script link', '<p><a href="javascript:alert(1)">a</a></p>'],
    ['a comment', '<p>a</p><!-- note -->'],
    ['a script', '<p>a</p><script>alert(1)</script>'],
  ])('a value with %s opens as source', (_label, html) => {
    expect(readEditorValue(html).mode).toBe('source');
  });

  it('a value the schema would change on load opens as source even when every element is kept (inline code takes no other mark)', () => {
    const html = '<p><strong><code>x</code></strong></p>';
    expect(unrepresentableMarkup(html)).toBeNull();
    expect(readEditorValue(html)).toEqual({ mode: 'source', reason: 'the editor would change it on load' });
  });

  it.each([
    ['legacy spellings', '<p><b>b</b> <i>i</i> <del>d</del> <strike>s</strike></p>'],
    ['bare text', 'plain words'],
    ['a list item without a paragraph', '<ul><li>a</li><li>b</li></ul>'],
  ])('%s open in the editor and keep what a reader sees', (_label, html) => {
    const reading = readEditorValue(html);
    expect(reading.mode).toBe('rich');
    expect(markupSignature(roundTrip((reading as { content: string }).content))).toBe(markupSignature(html));
  });

  it('a link address is kept only where the sanitizer keeps it', () => {
    expect(isKeptHref('https://example.com')).toBe(true);
    expect(isKeptHref('mailto:a@example.com')).toBe(true);
    expect(isKeptHref('/relative/path')).toBe(true);
    expect(isKeptHref('javascript:alert(1)')).toBe(false);
    expect(isKeptHref('data:text/html,x')).toBe(false);
    expect(linkHref('example.com')).toBe('https://example.com');
    expect(linkHref('javascript:alert(1)')).toBeNull();
    expect(linkHref('  ')).toBeNull();
  });
});
