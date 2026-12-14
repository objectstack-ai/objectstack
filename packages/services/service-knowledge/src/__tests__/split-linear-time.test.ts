// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The splitter reads each document line in time linear in its length: the
 * markdown strategy's heading match and the table split's separator-row test
 * finish quickly on a line of any length, whatever characters it repeats.
 *
 * The capture tables below are the readings the splitter gave these lines
 * before the line matching was rewritten; they pin that every ordinary
 * heading and separator row still reads exactly the same, so no passage of an
 * existing index changes. Two entries read differently since `markdown`
 * version 3, where a run of `#` closes a heading only after a space or tab,
 * as in CommonMark: `# C#` reads `C#` (it read `C`) and `# x###` reads `x###`
 * (it read `x`).
 */

import { describe, expect, it } from 'vitest';
import { isTableSeparatorRow, matchHeading, resolveBackslashEscapes } from '../split/splitter.js';
import { resolveSplit, splitDocument, type ResolvedSplit } from '../split/index.js';

const HEADING_CAPTURES: Array<[line: string, reading: { level: number; text: string } | null]> = [
  ['# a', { level: 1, text: 'a' }],
  ['#a', null],
  ['# ', null],
  ['#', null],
  ['#  ', { level: 1, text: ' ' }],
  ['#\t', null],
  ['#\t\t', { level: 1, text: '\t' }],
  ['# \t', { level: 1, text: '\t' }],
  ['## Title', { level: 2, text: 'Title' }],
  ['###### six', { level: 6, text: 'six' }],
  ['####### seven', null],
  ['#  spaced', { level: 1, text: 'spaced' }],
  ['#\ttab', { level: 1, text: 'tab' }],
  ['# trailing  ', { level: 1, text: 'trailing' }],
  ['# trailing\t', { level: 1, text: 'trailing' }],
  ['# closing #', { level: 1, text: 'closing' }],
  ['# closing ##   ', { level: 1, text: 'closing' }],
  ['# closing\t##\t', { level: 1, text: 'closing' }],
  ['# C#', { level: 1, text: 'C#' }],
  ['# a#b', { level: 1, text: 'a#b' }],
  ['# a # b', { level: 1, text: 'a # b' }],
  ['# #', { level: 1, text: '#' }],
  ['# ##', { level: 1, text: '#' }],
  ['# # #', { level: 1, text: '#' }],
  ['# ## ', { level: 1, text: '#' }],
  ['#  #', { level: 1, text: '#' }],
  ['# 第一章 总则', { level: 1, text: '第一章 总则' }],
  ['## 第二条 定义 ##', { level: 2, text: '第二条 定义' }],
  ['# 中文 标题 ', { level: 1, text: '中文 标题' }],
  ['### 1.2 小节 ###', { level: 3, text: '1.2 小节' }],
  ['# a\r', null],
  ['# a b', null],
  ['#  ', null],
  ['# \r', null],
  [' # indented', null],
  ['\t# x', null],
  ['# nbsp', null],
  ['# a b c', { level: 1, text: 'a b c' }],
  ['# a  #  ', { level: 1, text: 'a' }],
  ['# ###x', { level: 1, text: '###x' }],
  ['# x###', { level: 1, text: 'x###' }],
  ['# x ###', { level: 1, text: 'x' }],
  ['#\t#\t', { level: 1, text: '#' }],
  ['## ', null],
  ['##  x  ##  y', { level: 2, text: 'x  ##  y' }],
  ['text', null],
  ['', null],
  ['#hashtag', null],
  ['# 🙂 emoji', { level: 1, text: '🙂 emoji' }],
  ['#  a  ', { level: 1, text: 'a' }],
  ['#   ', { level: 1, text: ' ' }],
  ['# a\t \t#\t \t', { level: 1, text: 'a' }],
  ['#### ####', { level: 4, text: '#' }],
  ['# -', { level: 1, text: '-' }],
];

const SEPARATOR_CAPTURES: Array<[row: string, isSeparator: boolean]> = [
  ['| --- | --- |\n', true],
  ['|---|---|\n', true],
  ['---\n', true],
  ['--\n', false],
  [' | :--- | ---: |\n', true],
  [':---\n', true],
  ['|:-:|\n', false],
  ['  |  ---\n', true],
  ['\t|\t:---\n', true],
  ['| -- |\n', false],
  ['|  :  ---\n', false],
  ['||---\n', false],
  ['| a | b |\n', false],
  ['', false],
  ['|\n', false],
  [' \t ---', true],
  ['|---', true],
  [':--', false],
  ['::---', false],
  ['| ---', true],
  [' ---', false],
  ['-|-|-', false],
  ['| : --- |\n', false],
  ['|:---|\n', true],
  ['  ---  \n', true],
  ['|  ----------\n', true],
  ['| ===\n', false],
];

/** Lines of 100,000 characters, each a long run of one shape. */
const LINE_LENGTH = 100_000;
const pad = (prefix: string, unit: string, suffix: string): string =>
  prefix + unit.repeat(Math.ceil((LINE_LENGTH - prefix.length - suffix.length) / unit.length)) + suffix;

const LONG_HEADING_LINES: Array<[shape: string, line: string]> = [
  ['spaces inside the text', pad('# a', ' ', 'x')],
  ['tabs inside the text', pad('# a', '\t', 'x')],
  ['spaces and tabs inside the text', pad('# a', ' \t', 'x')],
  ['a run of hashes inside the text', pad('# a ', '#', ' x')],
  ['spaces and hashes inside the text', pad('# a', ' #', 'x')],
  ['spaces after the hashes', pad('#', ' ', 'x')],
  ['spaces only', pad('#', ' ', '')],
  ['a closing run', pad('# a ', '#', '')],
  ['backslashes inside the text', pad('# a', '\\', '#')],
  ['escaped hashes inside the text', pad('# a', '\\#', '')],
  ['single backticks inside the text', pad('# a\\', '`', '')],
  ['backtick runs of growing length', '# \\' + Array.from({ length: 447 }, (_, n) => '`'.repeat(n + 1) + 'x').join('')],
];

const LONG_SEPARATOR_ROWS: Array<[shape: string, row: string]> = [
  ['spaces before the pipe', pad('', ' ', '|x\n')],
  ['tabs before the pipe', pad('', '\t', '|x\n')],
  ['spaces and tabs before the pipe', pad('', ' \t', '| x\n')],
  ['spaces after the pipe', pad('|', ' ', 'x\n')],
  ['spaces before a colon', pad(' ', ' ', '| :x\n')],
  ['a run of dashes', pad('| ', '-', '\n')],
];

/** The best of several runs, so one slow scheduler tick does not decide. */
function bestOf(runs: number, work: () => void): number {
  let best = Number.POSITIVE_INFINITY;
  for (let r = 0; r < runs; r++) {
    const started = performance.now();
    work();
    best = Math.min(best, performance.now() - started);
  }
  return best;
}

/**
 * The line match alone: microseconds to a few milliseconds per line on a
 * developer machine, so this bound is generous.
 */
const LINE_MATCH_BOUND_MS = 50;
/**
 * The whole split of a document of that length, passage cutting included
 * (itself linear in the text and tens of milliseconds at this length): the
 * bound only has to separate linear time from a stall.
 */
const SPLIT_BOUND_MS = 1_000;

function chunksOf(content: string, split: ResolvedSplit) {
  const out = splitDocument({ id: 'doc', content }, split);
  if (!out.ok) throw new Error(`unexpected split failure: ${out.reason}`);
  return out.chunks;
}

describe('the splitter matches each document line in linear time', () => {
  it('an ordinary heading line reads to the same level and text as its capture', () => {
    for (const [line, reading] of HEADING_CAPTURES) {
      expect({ line, reading: matchHeading(line) }).toEqual({ line, reading });
    }
  });

  it('an ordinary table row is a separator row exactly when its capture says so', () => {
    for (const [row, isSeparator] of SEPARATOR_CAPTURES) {
      expect({ row, isSeparator: isTableSeparatorRow(row) }).toEqual({ row, isSeparator });
    }
  });

  it.each(LONG_HEADING_LINES)('a 100,000-character heading line (%s) is matched in linear time', (_shape, line) => {
    expect(line.length).toBeGreaterThanOrEqual(LINE_LENGTH);
    expect(bestOf(5, () => matchHeading(line))).toBeLessThan(LINE_MATCH_BOUND_MS);
  });

  it.each(LONG_SEPARATOR_ROWS)('a 100,000-character table row (%s) is matched in linear time', (_shape, row) => {
    expect(row.length).toBeGreaterThanOrEqual(LINE_LENGTH);
    expect(bestOf(5, () => isTableSeparatorRow(row))).toBeLessThan(LINE_MATCH_BOUND_MS);
  });

  it('resolving the escapes of 100,000 characters of unmatched backtick runs is linear', () => {
    const text = '\\' + Array.from({ length: 447 }, (_, n) => '`'.repeat(447 - n) + 'x').join('');
    expect(text.length).toBeGreaterThanOrEqual(LINE_LENGTH);
    expect(bestOf(5, () => resolveBackslashEscapes(text))).toBeLessThan(LINE_MATCH_BOUND_MS);
  });

  it('a markdown document with a 100,000-character heading line splits in linear time', () => {
    const split = resolveSplit({ split: { strategy: 'markdown' } });
    for (const [, line] of LONG_HEADING_LINES) {
      const doc = `${line}\nThe body under the heading.\n`;
      expect(bestOf(3, () => chunksOf(doc, split))).toBeLessThan(SPLIT_BOUND_MS);
    }
  });

  it('a table with a 100,000-character second row splits in linear time', () => {
    const split = resolveSplit({ split: { strategy: 'recursive' } });
    const body = '| c | d |\n'.repeat(200);
    for (const [, row] of LONG_SEPARATOR_ROWS) {
      const doc = `| a | b |\n${row}${body}`;
      expect(bestOf(3, () => chunksOf(doc, split))).toBeLessThan(SPLIT_BOUND_MS);
    }
  });
});
