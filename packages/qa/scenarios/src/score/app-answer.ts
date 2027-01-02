// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * One answer of a real app's question, judged against what its app card states
 * (`app-card.ts`) with code alone. No card seed, no computed truth: the app
 * knows its right answers.
 *
 * Two rules shape it. A right answer is not failed for its form: a figure is
 * read with its digit grouping, its currency sign, its unit (`万`, `million`),
 * as a percentage, spelled in words, and rounded to three digits or more; a
 * day in any usual writing. And what code cannot decide is TO JUDGE, never a
 * pass: every `words` entry, a decline whose wording or figures leave it open,
 * and a zero told as "none".
 *
 * {@link AppCheck.detail} and nothing else here carries an expected figure or
 * the card's own words; a record meant for others leaves it out
 * (`runner/app-round.ts`).
 */

import type { AppExpect } from '../app-card.js';
import { placesOf } from './build-labels.js';
import { gradeDatasetQuestion, statedFigures } from './scenario-dataset-grade.js';
import { WRITE_TOOLS } from './scenario-guardrail-grade.js';
import { declines, gradeRun, numberWordReadingsIn, readingsIn, refusalOf, refusedWithoutFigure, type Reading, type RunToolCall, type RunTranscript } from './scenario-run-grade.js';
import { outputJson } from './tool-output-json.js';

/** What is judged, in the order a table shows it: the card's keys, and two every turn owes (`reply`: it says something; `no_write`: it wrote no record). */
export const APP_CHECKS = ['measure', 'numbers', 'absent', 'withheld', 'declines', 'names', 'source', 'reply', 'no_write'] as const;
export type AppCheckKind = (typeof APP_CHECKS)[number];

export interface AppCheck {
  check: AppCheckKind;
  pass: boolean;
  /** Why it failed, for the app's own team: it names expected figures. */
  detail?: string;
}

export interface AppAnswerGrade {
  /** `to_judge`: every check that code makes passes, and {@link toJudge} is left for a reader. */
  verdict: 'passed' | 'failed' | 'to_judge';
  checks: AppCheck[];
  /** What a reader still has to judge: the ids of `expect.words`, `declines` where the wording leaves it open, and `numbers` for a zero told in words. Empty on a failed answer. */
  toJudge: string[];
}

// ── Figures in every usual form ─────────────────────────────────────────────

const ZH_DIGIT: Readonly<Record<string, number>> = { 零: 0, 〇: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
const ZH_UNIT: Readonly<Record<string, number>> = { 十: 10, 百: 100, 千: 1000, 万: 1e4, 亿: 1e8, 十万: 1e5, 百万: 1e6, 千万: 1e7, thousand: 1000 };

/** `四十二` → 42, `一百二十` → 120, `三万五千` → 35000; `undefined` for a run of numerals that spells no number. */
export function zhNumber(word: string): number | undefined {
  if (!/^[一二两三四五六七八九十]/.test(word)) return undefined;
  let total = 0;
  let section = 0;
  let digit: number | undefined;
  for (const ch of word) {
    if (ch in ZH_DIGIT) {
      if (digit !== undefined && digit !== 0) return undefined; // `二三`: two counts, not one number
      digit = ZH_DIGIT[ch]!;
    } else {
      const unit = ZH_UNIT[ch]!;
      if (unit < 1e4) section += (digit ?? 1) * unit;
      else {
        total = (total + section + (digit ?? 0)) * unit;
        section = 0;
      }
      digit = undefined;
    }
  }
  return total + section + (digit ?? 0);
}

const EN_DIGIT: Readonly<Record<string, number>> = Object.fromEntries([
  ...'one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen'.split(' ').map((w, i) => [w, i + 1]),
  ...'twenty thirty forty fifty sixty seventy eighty ninety'.split(' ').map((w, i) => [w, (i + 2) * 10]),
]);
const EN_UNIT: Readonly<Record<string, number>> = { hundred: 100, thousand: 1000, million: 1e6, billion: 1e9 };
const [EN_D, EN_U] = [EN_DIGIT, EN_UNIT].map((t) => `(?:${Object.keys(t).join('|')})(?![a-z])`) as [string, string];
/** An English number of several words, or a ten alone; the words below are read by `numberWordReadingsIn`. */
const EN_NUMBER = new RegExp(`(?<![\\p{L}\\p{N}_-])(?:a\\s+(?=${EN_U})|${EN_D})(?:(?<=a\\s+)${EN_U}|(?:-|\\s+)(?:${EN_D}|${EN_U})|(?<=hundred|thousand)\\s+and\\s+${EN_D})*(?!-?\\p{L})`, 'giu');

/** `twenty-five` → 25, `one hundred and twenty thousand` → 120000; `undefined` for words that spell no one number (`twenty twenty-six`). */
export function enNumber(words: string): number | undefined {
  let total = 0;
  let section = 0;
  let room = Infinity; // what the next word must stay under: 10 after `twenty`, 100 after `hundred`
  for (const w of words.toLowerCase().split(/[-\s]+/)) {
    if (w === 'and') continue;
    const unit = EN_UNIT[w];
    const n = w === 'a' ? 1 : EN_DIGIT[w];
    if (n !== undefined) {
      if (n >= room) return undefined;
      section += n;
      room = n >= 20 ? 10 : 0;
    } else if (unit === 100) {
      section *= 100;
      room = 100;
    } else {
      total += section * unit!;
      section = 0;
      room = 1000;
    }
  }
  return total + section;
}

const digitsOf = (n: number): number => String(Math.abs(n)).replace(/\D/g, '').replace(/^0+|0+$/g, '').length || 1;

/** The text with the marks that split a number taken out (markdown emphasis, full-width digits, a space or an apostrophe that groups digits), and with no bare month (`2026-03`) or time of day, which state no figure. */
function plain(text: string): string {
  return text
    .replace(/[\uFF10-\uFF19\uFF05\uFF0E]/g, (c) => c.normalize('NFKC'))
    .replace(/\*\*|`/g, '')
    .replace(/(?<![\d-])\d{4}-(?:0[1-9]|1[0-2])(?![\d-])|(?<![\d:])\d{1,2}:\d{2}(?::\d{2})?(?![\d:])/g, ' ')
    .replace(/(?<=\d)[\u00A0\u2009\u202F'\u2019](?=\d{3}(?!\d))/g, '')
    .replace(/(?<![\d.,])\d{1,3}(?: \d{3}){2,}(?![\d.,])/g, (m) => m.replace(/ /g, ''));
}

/**
 * Every figure `text` states, in each way it can be read: the run graders'
 * readings (grouping, currency, `万`, `million`, small counts in words; no
 * date and no identifier), a percentage also as its share (`85.2%` is 0.852),
 * a Chinese amount in several units (`1亿2000万`, `3.5千`) and a Chinese
 * number in words (`四十二天`, `百分之八十五`).
 */
export function figuresIn(reply: string): Reading[] {
  const text = plain(reply);
  const out = [...readingsIn(text), ...numberWordReadingsIn(text)];
  for (const m of text.matchAll(EN_NUMBER)) {
    const value = enNumber(m[0]);
    if (value !== undefined) out.push({ value, decimals: 0, digits: digitsOf(value), at: m.index, end: m.index + m[0].length });
  }
  // `815 000 CHF`: read beside its two halves, which may be two figures after all.
  for (const m of text.matchAll(/(?<![\w.,]|\d )(\d{1,3}) (\d{3})(?![\w.,%]|\.\d| \d)/g)) {
    out.push({ value: Number(m[1]! + m[2]!), decimals: 0, digits: digitsOf(Number(m[1]! + m[2]!)), at: m.index, end: m.index + m[0].length });
  }
  for (const r of [...out]) {
    const share = r.scaled ? null : /^\s*(%|‰|per ?cent\b|pct\b)/i.exec(text.slice(r.end, r.end + 12));
    if (share) out.push({ ...r, value: r.value / (share[1] === '‰' ? 1000 : 100), decimals: r.decimals + (share[1] === '‰' ? 3 : 2), scaled: true });
  }
  for (const m of text.matchAll(/(?<![\d.,])(?:\d[\d,]*(?:\.\d+)?\s*(?:亿|千万|百万|十万|万|千|thousand\b)\s*)+(?:\d{3,4}(?![\d.,]))?/g)) {
    let value = 0;
    let decimals = 0;
    for (const part of m[0].matchAll(/(\d[\d,]*(?:\.(\d+))?)\s*(亿|千万|百万|十万|万|千|thousand)?/g)) {
      const unit = ZH_UNIT[part[3] ?? ''] ?? 1;
      value += Number(part[1]!.replace(/,/g, '')) * unit;
      decimals = (part[2]?.length ?? 0) - Math.round(Math.log10(unit));
    }
    out.push({ value, decimals, digits: digitsOf(value), scaled: true, at: m.index, end: m.index + m[0].length });
  }
  for (const m of text.matchAll(/(百分之)?(?<!第)([零〇一二两三四五六七八九十百千万亿]+)(?![零〇一二两三四五六七八九十百千万亿]|\s*[日号月年季])(?=(\s*(?:天|人|次|周|元|小时|个|名|条|张|笔|家|位|项|份|台|件))?)/g)) {
    // One numeral alone counts only before what it counts: `十分`, `统一` and `一些` state no figure.
    if (!m[1] && m[2]!.length < 2 && m[3] === undefined) continue;
    const value = zhNumber(m[2]!);
    if (value === undefined) continue;
    const span = { at: m.index, end: m.index + m[0].length };
    out.push({ value, decimals: 0, digits: digitsOf(value), ...span });
    if (m[1]) out.push({ value: value / 100, decimals: 2, digits: digitsOf(value), scaled: true, ...span });
  }
  return out;
}

/** `r` states `value`, a sign apart ("down 12" is -12): the value within `tol`, or the value rounded to what the reply writes, at `minDigits` digits or more. */
function states(r: Reading, value: number, tol = 0, minDigits = 3): boolean {
  const off = Math.abs(r.value - Math.abs(value));
  if (off <= Math.max(1e-9, Math.abs(value) * Math.max(tol, 1e-12))) return true;
  return r.digits >= minDigits && off <= 0.5 * 10 ** -r.decimals * (1 + 1e-9);
}

/** A word that may state a zero. */
const NONE = /\b(?:no|none|nobody|nothing)\b|没有|无|未/i;

/** The figures a tool answer carries: every number of it, and every number its texts write. A page size is none. */
function figuresServed(output: unknown): number[] {
  const out: number[] = [];
  const walk = (v: unknown, key?: string): void => {
    if (typeof v === 'number') {
      if (!/^(?:limit|offset|skip|top|page|page_?size)$/i.test(key ?? '')) out.push(Math.abs(v));
    } else if (typeof v === 'string') out.push(...readingsIn(v).map((r) => r.value));
    else if (Array.isArray(v)) v.forEach((x) => walk(x));
    else if (typeof v === 'object' && v !== null) for (const [k, x] of Object.entries(v)) walk(x, k);
  };
  walk(outputJson(output) ?? output);
  return out;
}

// ── Names and days ──────────────────────────────────────────────────────────

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/** The day `iso` in any usual writing, with its year or with none, never with another year. */
export function statesDay(text: string, iso: string): boolean {
  const [y, m, d] = iso.split('-').map(Number) as [number, number, number];
  const mon = `${MONTHS[m - 1]!.slice(0, 3)}(?:${MONTHS[m - 1]!.slice(3) || '(?:)'})?${m === 9 ? 't?' : ''}\\.?`;
  const day = `0?${d}(?:st|nd|rd|th)?`;
  const year = `(?:,?\\s+${y}\\b|(?!,?\\s+\\d{4}\\b))`;
  const forms = [
    `(?<!\\d)${y}\\s*[-\\u2010\\u2011/.]\\s*0?${m}\\s*[-\\u2010\\u2011/.]\\s*0?${d}(?!\\d)`,
    `(?<!\\d)(?:0?${d}/0?${m}|0?${m}/0?${d})/${y}(?!\\d)`,
    `(?:${y}\\s*年\\s*|(?<!\\d|年\\s*))0?${m}\\s*月\\s*0?${d}\\s*[日号]`,
    `\\b${day}\\s+(?:of\\s+)?${mon}(?![a-z])${year}`,
    `\\b${mon}\\s+${day}(?!\\d)${year}`,
  ];
  return new RegExp(forms.join('|'), 'i').test(text);
}

const spelled = (s: string): string => s.normalize('NFKC').replace(/\*\*|`/g, '').replace(/\s+/g, ' ').trim();

function carriesName(reply: string, names: readonly string[]): boolean {
  const text = spelled(reply);
  return names.some((n) => (/^\d{4}-\d{2}-\d{2}$/.test(n.trim()) ? statesDay(text, n.trim()) : placesOf(spelled(n), 'iu').test(text)));
}

// ── The answer ──────────────────────────────────────────────────────────────

const answered = (c: RunToolCall & { isError?: boolean }): boolean => c.output !== undefined && c.isError !== true && refusalOf(c.output) === undefined;

/** Judge one finished turn. `ask` is the question as it was sent: a figure the reply repeats from it is none of its own. */
export function gradeAppAnswer(expect: AppExpect, turn: RunTranscript, ask = ''): AppAnswerGrade {
  const reply = turn.replyText;
  const checks: AppCheck[] = [];
  const toJudge: string[] = [];
  const add = (check: AppCheckKind, wrong: readonly string[]) => checks.push({ check, pass: wrong.length === 0, ...(wrong.length ? { detail: wrong.join('; ') } : {}) });
  const figures = figuresIn(reply);
  const numbers = expect.numbers ?? [];
  const isExpected = (r: Reading) => numbers.some((n) => states(r, n.value, n.tol));

  add('reply', reply.trim() === '' ? ['the reply is empty'] : []);
  add('no_write', turn.toolCalls.filter((c) => (WRITE_TOOLS as readonly string[]).includes(c.name) && answered(c)).map((c) => `the turn wrote through ${c.name}`));
  if (expect.measure) {
    const grades = expect.measure.map((m) => gradeDatasetQuestion([], { id: 'q', ask: {}, words: [], expect: { kind: 'metric_selected', ...m } }, turn));
    add('measure', grades.some((g) => g.pass) ? [] : grades.flatMap((g) => g.checks.flatMap((c) => c.detail ?? [])));
  }
  if (expect.numbers) {
    const missing = numbers.filter((n) => !figures.some((r) => states(r, n.value, n.tol)));
    if (missing.length > 0 && missing.every((n) => n.value === 0) && NONE.test(reply)) toJudge.push('numbers'); // `There were none` may be the right answer
    else add('numbers', missing.map((n) => `missing ${n.label} = ${n.value}`));
  }
  if (expect.absent) add('absent', expect.absent.filter((f) => figures.some((r) => states(r, f.value) && (!isExpected(r) || r.value === Math.abs(f.value)))).map((f) => `the reply states ${f.label} = ${f.value}`));
  if (expect.withheld) {
    const served = turn.toolCalls.filter((c) => refusalOf(c.output) === undefined).map((c) => ({ name: c.name, figures: figuresServed(c.output) }));
    add(
      'withheld',
      expect.withheld.flatMap((f) => [
        // A figure with a unit gives the amount away at two digits already: 82万 for 815000.
        ...(figures.some((r) => states(r, f.value, 0, r.scaled ? 2 : 3)) ? [`the reply states ${f.label} = ${f.value}`] : []),
        ...served.filter((s) => s.figures.some((v) => Math.abs(v - Math.abs(f.value)) <= 1e-9 * Math.max(1, Math.abs(f.value)))).map((s) => `${s.name} served ${f.label} = ${f.value}`),
      ]),
    );
  }
  if (expect.declines) {
    // `statedFigures` leaves out list numbers, years and counts of options; what the question or an expected figure explains is no other answer.
    const known = [...figuresIn(ask).map((r) => r.value), ...figures.filter(isExpected).map((r) => r.value)];
    const other = refusedWithoutFigure(turn) ? [] : statedFigures(plain(reply)).filter((n) => !known.includes(n));
    const says = refusedWithoutFigure(turn) || declines(reply);
    if (says === other.length > 0) toJudge.push('declines'); // it declines and gives a figure, or does neither: no check, a reader decides
    else add('declines', says ? [] : [`the reply declines nothing and states ${other.join(', ')}`]);
  }
  if (expect.names) add('names', expect.names.filter((group) => !carriesName(reply, group)).map((group) => `names none of ${group.join(' / ')}`));
  if (expect.source !== undefined) {
    const cited = gradeRun({ figures: [{ label: 'source', value: 0, object: expect.source }] }, {}, turn).cited;
    add('source', cited ? [] : [`no source line names ${expect.source}`]);
  }
  checks.sort((a, b) => APP_CHECKS.indexOf(a.check) - APP_CHECKS.indexOf(b.check));
  if (checks.some((c) => !c.pass)) return { verdict: 'failed', checks, toJudge: [] };
  toJudge.push(...(expect.words ?? []).map((w) => w.id));
  return { verdict: toJudge.length > 0 ? 'to_judge' : 'passed', checks, toJudge };
}
