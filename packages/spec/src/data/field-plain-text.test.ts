// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The plain-text face of a rich-content value (objectstack#40112, moved here by
 * objectstack#40138): the reading objectui's change line and plugin-audit's
 * activity summary writer both take for a `markdown`, `html` or `richtext`
 * side, instead of the stored markup. The table's parity with the field read
 * face is held on the objectui side (`fieldValuePlainText-40112.test.ts`),
 * which can reach `@object-ui/fields`.
 */

import { describe, expect, it } from 'vitest';
import {
  PLAIN_TEXT_READING_OF_TYPE,
  fieldValuePlainText,
  htmlToPlainText,
  markdownToPlainText,
} from './field-plain-text';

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

  it('reads exactly the three rich-content types', () => {
    expect(PLAIN_TEXT_READING_OF_TYPE).toEqual({ markdown: 'markdown', html: 'html', richtext: 'html' });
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

  it('a line that opens with a code span of three backticks is text, not a fence', () => {
    expect(markdownToPlainText('```npm i``` installs it\n**then** run')).toBe('npm i installs it\nthen run');
    expect(markdownToPlainText('```\n```a` b\n**c**\n```\nend')).toBe('```a` b\n**c**\nend');
  });

  it('a code span closes at the next run of backticks of its own length', () => {
    expect(markdownToPlainText('run ``a`b`` or `c`')).toBe('run a`b or c');
    expect(markdownToPlainText('x ``a` y')).toBe('x `a y');
    expect(markdownToPlainText('x `a`` y')).toBe('x `a`` y');
  });

  it('a table rule draws nothing, with or without its outer pipes; a cell of words draws', () => {
    expect(markdownToPlainText('a | b\n  :--- | ---:  \n1 | 2')).toBe('a | b\n1 | 2');
    expect(markdownToPlainText('| --- | b |')).toBe('--- · b');
  });

  it('reads quotes, ordered items, rules, tables and tags', () => {
    expect(markdownToPlainText('> quoted\n\n1. one\n2) two\n\n---\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\n<b>tag</b> ~~gone~~')).toBe(
      'quoted\n1. one\n2. two\na · b\n1 · 2\ntag gone',
    );
  });

  it('tag-shaped prose goes as the read face drops it; a less-than sign with a space stays', () => {
    // CommonMark reads `<b and c>` as an inline tag, and the markdown read face
    // (react-markdown, no rehype-raw) draws no raw HTML: the record page shows `ad`.
    expect(markdownToPlainText('a<b and c>d')).toBe('ad');
    expect(markdownToPlainText('a < b and c > d')).toBe('a < b and c > d');
  });

  it('a construct that never closes stays as written', () => {
    expect(markdownToPlainText('**open, [link](x, <a "b, ~~c, __d, <!-- e')).toBe('**open, [link](x, <a "b, ~~c, __d, <!-- e');
    expect(htmlToPlainText('<p>a</p>b <a "c d')).toBe('a\nb');
  });
});

/**
 * A change side reaches these readings as served: the audit rows on the record
 * page and the field history card pass it uncut, so a value may be long or
 * written to be slow. Each shape below is one a reading that searched from every
 * opener to a missing closer took quadratic time on (a 300,000-character value
 * took 2 to 25 seconds); read linearly it takes tens of milliseconds. The
 * bound is generous so a loaded CI box does not trip it; the quadratic reading
 * misses it many times over.
 */
describe('a long or hostile value reads in time linear in its length (objectstack#40112)', () => {
  const SIZE = 300_000;
  const BUDGET_MS = 1_000;
  const repeat = (unit: string) => unit.repeat(Math.ceil(SIZE / unit.length));
  const SHAPES: Array<[string, (text: string) => string, string]> = [
    ['html: many paragraphs', htmlToPlainText, repeat('<p>x</p>')],
    ['html: many line breaks', htmlToPlainText, repeat('x<br>')],
    ['html: tags that never close', htmlToPlainText, repeat('<a ')],
    ['html: quoted attributes that never close', htmlToPlainText, repeat('<a "')],
    ['html: doctypes and instructions that never close', htmlToPlainText, repeat('<!x <?y ')],
    ['markdown: emphasis that never closes', markdownToPlainText, repeat('**a ~~b ')],
    ['markdown: underscores that never close', markdownToPlainText, repeat(' __a')],
    ['markdown: links and images that never close', markdownToPlainText, repeat('[a](![b](')],
    ['markdown: tags that never close', markdownToPlainText, repeat('<a "')],
    ['markdown: comments that never close', markdownToPlainText, repeat('<!-- ')],
    ['markdown: autolinks that never close', markdownToPlainText, repeat('<http:')],
    ['markdown: an address with many dots', markdownToPlainText, `<a@${repeat('.a')}`],
    ['markdown: a long run of spaces inside a heading', markdownToPlainText, `# a${' '.repeat(SIZE)}b`],
  ];

  it.each(SHAPES)('%s', (_name, read, text) => {
    const started = performance.now();
    read(text);
    expect(performance.now() - started).toBeLessThan(BUDGET_MS);
  }, 120_000);
});

/**
 * The same rule for one long line. The size is smaller than above so that a
 * reading that misses the bound still ends; the bound leaves a loaded CI box room.
 */
describe('a reading takes time linear in the length of the text', () => {
  const SIZE = 100_000;
  const BUDGET_MS = 1_000;
  const spaces = ' '.repeat(SIZE);
  const growingRuns = Array.from({ length: Math.floor(Math.sqrt(2 * SIZE)) }, (_, i) => `${'`'.repeat(i + 1)}a`).join('');

  it.each<[string, string[]]>([
    ['a markdown line is told apart by its block in time linear in its length', [`${spaces}x`, `${'\t'.repeat(SIZE)}x`, `---${spaces}x`, spaces, `${spaces}|a|${spaces}x`]],
    ['the code spans of a markdown line are found in time linear in its length', [`a${'`'.repeat(SIZE)}a`, growingRuns]],
  ])('%s', (_name, texts) => {
    for (const text of texts) {
      const started = performance.now();
      markdownToPlainText(text);
      expect(performance.now() - started).toBeLessThan(BUDGET_MS);
    }
  }, 120_000);

  it('the indent of a nested html list stops at level 16', () => {
    const nested = (levels: number) => htmlToPlainText('<ul><li>x'.repeat(levels)).split('\n');
    expect(nested(4)).toEqual(['• x', '  • x', '    • x', '      • x']);
    expect(nested(19).map((line) => line.indexOf('•') / 2)).toEqual([...Array.from({ length: 17 }, (_, i) => i), 16, 16]);
    const html = '<ul><li>x'.repeat(5_000);
    expect(htmlToPlainText(html).length).toBeLessThan(10 * html.length);
  });
});
