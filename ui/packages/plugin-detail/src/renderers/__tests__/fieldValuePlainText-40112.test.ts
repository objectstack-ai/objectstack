/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The plain-text face of a rich-content change side (objectstack#40112): the
 * reading the record page's 动态 tab and the workbench home feed draw a
 * `markdown`, `html` or `richtext` change through, instead of the stored markup.
 */

import { describe, expect, it } from 'vitest';
import { HtmlCellRenderer, MarkdownCellRenderer, RICH_TEXT_FIELD_TYPES, getCellRenderer } from '@object-ui/fields';
import {
  PLAIN_TEXT_READING_OF_TYPE,
  fieldValuePlainText,
  htmlToPlainText,
  markdownToPlainText,
} from '../fieldValuePlainText';

describe('fieldValuePlainText: which reading a field type takes (objectstack#40112)', () => {
  it('a richtext side as the toolbar editor stores it reads as its words, line breaks kept', () => {
    const stored = '<p>回电要点：<strong>报价</strong></p><ul><li><p>确认交期</p></li></ul>';
    expect(fieldValuePlainText(stored, 'richtext')).toBe('回电要点：报价\n• 确认交期');
    expect(fieldValuePlainText(stored, 'html')).toBe('回电要点：报价\n• 确认交期');
  });

  it('a markdown side reads as its words, one line per block', () => {
    const stored = '# 欢迎\n\n这是**加粗**文字。\n\n- 第一项\n- 第二项';
    expect(fieldValuePlainText(stored, 'markdown')).toBe('欢迎\n这是加粗文字。\n• 第一项\n• 第二项');
  });

  it('CONTROL: a side of any other type is its served text, markup-shaped or not', () => {
    expect(fieldValuePlainText('<b>x</b> **y**', 'text')).toBe('<b>x</b> **y**');
    expect(fieldValuePlainText('<b>x</b>', 'textarea')).toBe('<b>x</b>');
    expect(fieldValuePlainText('<b>x</b>', undefined)).toBe('<b>x</b>');
  });

  it("the table is the field read face's: the same three types, each through the same pipeline", () => {
    expect(Object.keys(PLAIN_TEXT_READING_OF_TYPE).sort()).toEqual([...RICH_TEXT_FIELD_TYPES].sort());
    for (const type of RICH_TEXT_FIELD_TYPES) {
      const face = getCellRenderer(type);
      const pipeline = face === MarkdownCellRenderer ? 'markdown' : face === HtmlCellRenderer ? 'html' : undefined;
      expect(PLAIN_TEXT_READING_OF_TYPE[type], type).toBe(pipeline);
    }
  });
});

describe('htmlToPlainText: text extraction, never rendering', () => {
  it('drops a script, a style and their content; an event attribute goes with its tag', () => {
    const stored =
      '<p>before</p><script>window.__pwned = 1</script><style>p{color:red}</style>' +
      '<img src="x" onerror="window.__pwned = 2"><p>after</p>';
    expect(htmlToPlainText(stored)).toBe('before\nafter');
  });

  it('an unclosed script drops everything after it', () => {
    expect(htmlToPlainText('<p>safe</p><script>alert(1)')).toBe('safe');
  });

  it('decodes character references into text, which is drawn as text', () => {
    expect(htmlToPlainText('<p>a &amp; b &lt;script&gt; &#x4E2D;&#25991;&nbsp;!</p>')).toBe('a & b <script> 中文 !');
  });

  it('keeps line breaks, numbers an ordered list and indents a nested one', () => {
    expect(htmlToPlainText('<p>one<br>two</p><ol><li>first</li><li>second<ul><li>inner</li></ul></li></ol>')).toBe(
      'one\ntwo\n1. first\n2. second\n  • inner',
    );
  });

  it('an item with no text of its own draws no bullet', () => {
    expect(htmlToPlainText('<ul><li></li><li><ul><li>inner</li></ul></li><li><p>last</p></li></ul>')).toBe(
      '  • inner\n• last',
    );
  });

  it("collapses source whitespace as the browser does, a pre block's excepted", () => {
    expect(htmlToPlainText('<p>\n  a\n   b  </p>\n<pre>x  y\n  z</pre>')).toBe('a b\nx  y\n  z');
  });

  it('an attribute value holding `>` does not end its tag', () => {
    expect(htmlToPlainText('<a title="1 > 0" href="/x">link</a> text')).toBe('link text');
  });

  it("a side the writer cut inside a tag drops the tag's fragment and keeps the cut mark", () => {
    expect(htmlToPlainText('<p>long text <stro…')).toBe('long text…');
  });

  it('a bare less-than sign is text', () => {
    expect(htmlToPlainText('<p>1 < 2</p>')).toBe('1 < 2');
  });

  it('an image reads as its alt text, and empty paragraphs leave no blank line', () => {
    expect(htmlToPlainText('<p>see</p><p></p><p><img alt="chart" src="c.png"></p>')).toBe('see\nchart');
  });
});

describe('markdownToPlainText', () => {
  it('reads links, images, code and emphasis as their words', () => {
    expect(markdownToPlainText('See [the guide](https://x.test/a_(b)) and ![logo](l.png), run `npm i` *now* or __later__.')).toBe(
      'See the guide and logo, run npm i now or later.',
    );
  });

  it('keeps an underscore inside a word and an escaped asterisk', () => {
    expect(markdownToPlainText('set snake_case_name to \\*not bold\\*')).toBe('set snake_case_name to *not bold*');
  });

  it("keeps a fenced block's lines verbatim and drops its fences", () => {
    expect(markdownToPlainText('intro\n```js\nconst a = **b**;\n```\nend')).toBe('intro\nconst a = **b**;\nend');
  });

  it('reads quotes, ordered items, rules, tables and tags', () => {
    expect(markdownToPlainText('> quoted\n\n1. one\n2) two\n\n---\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\n<b>tag</b> ~~gone~~')).toBe(
      'quoted\n1. one\n2. two\na · b\n1 · 2\ntag gone',
    );
  });
});
