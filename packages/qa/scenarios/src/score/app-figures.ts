// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The figures of a reply to an app card's question (`app-answer.ts`), read in
 * every usual form and compared with a stated figure: `yes`, `no`, or `maybe`
 * where code cannot tell, which a reader then judges.
 *
 * A number that is no figure is not read: a date, a time, an identifier, an
 * ordinal (`the 42nd`, `第3名`) and the number of a list item or a ranked row.
 */

import { LIST_MARKER } from './scenario-dataset-grade.js';
import { numberWordReadingsIn, readingsIn, type Reading } from './scenario-run-grade.js';

/** One figure as the reply writes it. */
export interface Figure extends Reading {
  /** One of two ways to read it, and the less likely one: `12` of `12%`, `5` of `5m`. */
  second?: true;
  /** Spelled in words. */
  word?: true;
  /** One end of a range, one of two choices, or denied: `7 to 9`, `7 或 8`, `not 7`. */
  unsure?: true;
  /** What stands at the figure: a minus or a fall, or a rise. */
  way?: 'down' | 'up';
}

const ZH_DIGIT: Readonly<Record<string, number>> = { 零: 0, 〇: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
const ZH_UNIT: Readonly<Record<string, number>> = { 十: 10, 百: 100, 千: 1000, 万: 1e4, 亿: 1e8, 十万: 1e5, 百万: 1e6, 千万: 1e7 };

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


/** What a number is multiplied by when this stands after it. */
const AMOUNT_UNIT: Readonly<Record<string, number>> = { 万亿: 1e12, 千亿: 1e11, 百亿: 1e10, 十亿: 1e9, 亿: 1e8, 千万: 1e7, 百万: 1e6, 十万: 1e5, 万: 1e4, 千: 1e3, 百: 100, hundred: 100, k: 1e3, thousand: 1e3, lakh: 1e5, million: 1e6, mn: 1e6, crore: 1e7, billion: 1e9, bn: 1e9, trillion: 1e12 };
/** No unit: 千 of `5 千克`, 百 of `3 百分点`. */
const UNIT = `(?:[万千百十]?亿|万亿|[千百十]?万|千(?![克米瓦卡赫帕])|百(?!分)|(?:hundred|k|thousand|lakh|million|mn|crore|billion|bn|trillion)s?(?![a-z]))`;
const AMOUNT = new RegExp(`(?<![\\d.,])(?:\\d[\\d,]*(?:\\.\\d+)?\\s*${UNIT}\\s*)+(?:\\d{3,4}(?![\\d.,]))?`, 'gi');
const AMOUNT_PART = new RegExp(`(\\d[\\d,]*(?:\\.(\\d+))?)\\s*(${UNIT})?`, 'gi');

const digitsOf = (n: number): number => String(Math.abs(n)).replace(/\D/g, '').replace(/^0+|0+$/g, '').length || 1;

/**
 * The reply without the numbers of its list items: a marker counts as one when
 * it is 1, or when the number before or after it is a marker too. `7. Three
 * are overdue` states 7. A table whose first column counts 1, 2, 3 is a list.
 */
function withoutListNumbers(text: string): string {
  const numbers = new Set((text.match(LIST_MARKER) ?? []).map((m) => Number(/\d+/.exec(m)![0])));
  const marked = withoutInlineNumbers(text)
    .replace(LIST_MARKER, (m) => {
      const n = Number(/\d+/.exec(m)![0]);
      return n === 1 || numbers.has(n - 1) || numbers.has(n + 1) ? '' : m;
    })
    .replace(/^[ \t]*[一二三四五六七八九十]{1,3}、/gm, '');
  const first = /^(\s*\|\s*)(\d{1,2})(?=\s*\|)/;
  let want = 1;
  const lines = marked.split('\n');
  const ranked = lines.map((l, i) => {
    const n = first.exec(l)?.[2];
    if (n === undefined || Number(n) !== want) return ((want = 1), false);
    want++;
    return want > 2 || Number(first.exec(lines[i + 1] ?? '')?.[2]) === 2;
  });
  return lines.map((l, i) => (ranked[i] ? l.replace(first, '$1 ') : l)).join('\n');
}

/** `Four people` or `共四人`, and nothing else: what a list of four may be announced by. Group 1 or 2 is the count. */
const COUNTED = /^(?:(\d{1,2}|two|three|four|five|six|seven|eight|nine|ten)\s+[a-z]+(?:\s+are)?|(?:一?共有?|有)?\s*(\d{1,2}|[两二三四五六七八九十])\s*(?:人|[位名个条项份]\p{L}{0,2}))$/iu;

/**
 * The reply without the numbers of a list written inside a sentence:
 * `(1) Ada, (2) Ben`, `1. Ada; 2. Ben`, `Four people: 1. Ada, 2. Ben`.
 *
 * `Approved: 1. Pending: 2. Rejected: 3.` has the same numbers after labels,
 * and there each is a figure, which a `withheld` check must see. So a number is
 * taken out only where it cannot be one: the list opens its line or sentence or
 * follows a colon or `are`, counts on from 1 in one line, has a name after each
 * number, and sets the later numbers apart by another mark than the first.
 * `1. Ada, 2. Ben` needs more, a count of its items before the colon, because
 * `Approved: 1. Pending, 2.` reads the same. In doubt the number stays.
 */
function withoutInlineNumbers(text: string): string {
  const marker = /(?<=(^|[:：,，;；.。、!?！？]|\p{L})[ \t]*)(?:([(（])(\d{1,2})[)）]|(?<![\d.,(（])(\d{1,2})(?:([)）、])|[.。]))(?=[ \t]*(\p{L}|$|[\s,，;；.。、]))/gmu;
  const all = [...text.matchAll(marker)].map((m) => {
    const word = /\p{L}/u.test(m[1]!) ? (/(?:^|[^\p{L}])(and|are)[ \t]*$|([和及与])[ \t]*$|(分别是|分别为)[ \t]*$/iu.exec(text.slice(0, m.index))?.slice(1).find(Boolean)?.toLowerCase() ?? 'word') : undefined;
    return { at: m.index, end: m.index + m[0].length, n: Number(m[3] ?? m[4]), style: m[2] ? '(' : (m[5] ?? '.'), before: word ?? m[1]!, named: /\p{L}/u.test(m[6]!) };
  });
  const taken: typeof all = [];
  for (let i = 0; i < all.length; i++) {
    const first = all[i]!;
    if (first.n !== 1 || !first.named || !/^(?:|[:：.。!?！？]|are|分别[是为])$/.test(first.before)) continue;
    const run = [first];
    for (let next = all[i + run.length]; next && next.n === run.length + 1 && next.named && next.style === first.style; next = all[i + run.length]) {
      if (/[:：]/.test(next.before) || next.before === first.before || /\n|[.。!?！？]\s+\S/.test(text.slice(run[run.length - 1]!.end, next.at))) break;
      run.push(next);
    }
    const last = run[run.length - 1]!;
    const after = all[i + run.length];
    const label = after && !after.named && !/[:：]/.test(after.before) && !text.slice(last.end, after.at).includes('\n'); // `…, 2. Rejected, 3.`
    if (run.length < 2 || label) continue;
    if (first.style === '.' && !run.slice(1).every((m) => /[;；]/.test(m.before))) {
      const count = COUNTED.exec(/([^:：,，;；.。!?！？\n]*)[:：]\s*$/.exec(text.slice(0, first.at))?.[1]!.trim() ?? '');
      const said = count?.[1] ?? count?.[2];
      if (said === undefined || (/\d/.test(said) ? Number(said) : (zhNumber(said) ?? enNumber(said)!)) < last.n) continue;
    }
    taken.push(...run);
  }
  return taken.reduceRight((t, m) => `${t.slice(0, m.at)} ${t.slice(m.end)}`, text);
}

/** The text with the marks that split a number taken out (markdown emphasis, full-width digits, a space or an apostrophe that groups digits), and without the numbers that state no figure: a list's, an ordinal, a bare month (`2026-03`), a time of day. */
export function plain(reply: string): string {
  return withoutListNumbers(reply.replace(/[\uFF10-\uFF19\uFF05\uFF0E]/g, (c) => c.normalize('NFKC')))
    .replace(/\*\*|__|`/g, '')
    .replace(/\{,\}/g, ',')
    .replace(/(?<![\d-])\d{4}-(?:0[1-9]|1[0-2])(?![\d-])|(?<![\d:])\d{1,2}:\d{2}(?::\d{2})?(?![\d:])/g, ' ')
    .replace(/(?<![\w.,])\d[\d,]*(?:st|nd|rd|th)\b|第\s*\d[\d,]*|(?<![\w&])#\d+|\bNo\.\s*\d+/gi, ' ')
    .replace(/(?<=\d)[\u00A0\u2009\u202F'\u2019](?=\d{3}(?!\d))/g, '')
    .replace(/(?<![\d.,])\d{1,3}(?: \d{3}){2,}(?![\d.,])/g, (m) => m.replace(/ /g, ''))
    .replace(/(?<![\d.,])\d{1,2}(?:,\d{2})+,\d{3}(?![\d,])/g, (m) => m.replace(/,/g, '')); // 1,28,400
}

const FALL_WORD = '(?:down|fell|fall(?:s|en|ing)?|drop(?:s|ped|ping)?|declin(?:e|es|ed|ing)|decreas(?:e|es|ed|ing)|reduc(?:ed|tion)|lost|loss(?:es)?|deficit|minus|negative|lower|fewer|less|shrank|shrunk)';
const RISE_WORD = '(?:up|rose|ris(?:e|es|en|ing)|increas(?:e|es|ed|ing)|grew|grow(?:s|n|th)?|gain(?:s|ed)?|climbed|higher|more|plus)';
const FALL_ZH = '(?:下降|减少|降低|下滑|下跌|跌|缩减|回落|亏损|赤字|负|(?<![多至缺减])少)';
const RISE_ZH = '(?:上升|增加|增长|提高|上涨|涨|(?<!最)多(?!少))';
/** What may stand between the word and its figure: `fell by about CHF 12`, `减少了约 12`. Not `to`, 至 or 到, which name the level reached. */
const LINK = '(?:\\s|by|of|about|around|roughly|approximately|an?|了|约|大约|[~≈:：¥￥$€£]|[A-Z]{3}(?=\\s*$))*$';
const AFTER = '(?:\\s+(?!(?:is|are|was|were|and|or)\\b)[\\p{L}-]+){0,2}\\s+';
const FALL = new RegExp(`\\b${FALL_WORD}\\b|${FALL_ZH}`, 'iu');
const RISE = new RegExp(`\\b${RISE_WORD}\\b|${RISE_ZH}`, 'iu');
const FALL_BEFORE = new RegExp(`(?:\\b${FALL_WORD}|${FALL_ZH})${LINK}`, 'iu');
const RISE_BEFORE = new RegExp(`(?:\\b${RISE_WORD}|${RISE_ZH}|(?<![\\p{L}\\p{N}])\\+)${LINK}`, 'iu');
const FALL_AFTER = new RegExp(`^${AFTER}(?:fewer|less|lower|down)\\b(?!\\s+than\\s+\\d)`, 'iu');
const RISE_AFTER = new RegExp(`^${AFTER}(?:more|higher)\\b(?!\\s+than\\s+\\d)`, 'iu');
/** A minus at the figure (`-12`, `−12`, `-¥12`, `¥-12`), not a bullet, a range or a dash between words. */
const MINUS_BEFORE = /(?:^|[^\p{L}\p{N}.)\]])(?:[-\u2010\u2011\u2013]|\u2212\s?)(?:[¥￥$€£]|[A-Z]{3}\s?)?$/u;

/** Whether the figure at `[at, end)` stands as a fall or as a rise. */
function wayOf(text: string, at: number, end: number): Figure['way'] {
  const before = text.slice(Math.max(0, at - 40), at).replace(/^.*[\n。；;,，]/s, '');
  const after = text.slice(end, end + 40);
  if (MINUS_BEFORE.test(text.slice(Math.max(0, at - 6), at)) || FALL_BEFORE.test(before)) return 'down';
  if (RISE_BEFORE.test(before)) return 'up';
  return FALL_AFTER.test(after) ? 'down' : RISE_AFTER.test(after) ? 'up' : undefined;
}

const RANGE_AFTER = /^\s*(?:个|人|天|元|%)?\s*(?:-|\u2013|~|\uFF5E|到|至|或者?|to\b|or\b)\s*(?:about\s+)?[¥$€£]?\d/iu;
const RANGE_BEFORE = /\d(?:[\d.,]*\d)?\s*(?:个|人|天|元|%)?\s*(?:-|\u2013|~|\uFF5E|到|至|或者?|to|or)\s*[¥$€£]?$/iu;
const BETWEEN = /\bbetween\s+(?:[^\d.;\n]{0,12}[\d.,]+[^\d.;\n]{0,12}\sand\s+)?[^\d.;\n]{0,6}$/i;
const DENIED = /(?:\bnot|n['\u2019]t|\brather than|\binstead of|不是|并非)\s*$/i;

/** {@link Figure.unsure}. `from 52 to 40` is no range: it tells a change, and both are stated. */
function unsure(text: string, at: number, end: number): boolean {
  const before = text.slice(Math.max(0, at - 40), at);
  if (BETWEEN.test(before) || DENIED.test(before)) return true;
  return (RANGE_AFTER.test(text.slice(end, end + 16)) && !/(?:\bfrom|从|由)[^\d]{0,8}$/i.test(before)) || (RANGE_BEFORE.test(before) && !/(?:\bfrom|从|由)[^\d]{0,8}[\d.,]+[^\d]{0,10}$/i.test(before));
}

/**
 * Every figure `reply` states, each once for every way it can be read: with
 * its digit grouping, its currency sign, as its amount when a unit follows
 * (`81.5 万` is 815000 and never 81.5), a percentage as its share (`85.2%` is
 * 0.852), and spelled in Chinese or English words.
 */
export function figuresIn(reply: string): Figure[] {
  const text = plain(reply);
  let out: Figure[] = [...readingsIn(text), ...numberWordReadingsIn(text).map((r) => ({ ...r, word: true as const }))];
  // A lone `m` or `b` may be a unit or none: both stay, the bare number second.
  for (const r of out) if (!r.scaled && out.some((o) => o.scaled && o.at === r.at)) r.second = true;
  for (const m of text.matchAll(AMOUNT)) {
    let value = 0;
    let decimals = 0;
    for (const part of m[0].matchAll(AMOUNT_PART)) {
      const unit = AMOUNT_UNIT[(part[3] ?? '').toLowerCase()] ?? AMOUNT_UNIT[(part[3] ?? '').toLowerCase().replace(/s$/, '')] ?? 1;
      value += Number(part[1]!.replace(/,/g, '')) * unit;
      decimals = (part[2]?.length ?? 0) - Math.round(Math.log10(unit));
    }
    const end = m.index + m[0].trimEnd().length;
    out = out.filter((r) => r.at < m.index || r.at >= end);
    out.push({ value, decimals, digits: digitsOf(value), scaled: true, at: m.index, end });
  }
  for (const m of text.matchAll(EN_NUMBER)) {
    const value = enNumber(m[0]);
    if (value !== undefined) out.push({ value, decimals: 0, digits: digitsOf(value), word: true, at: m.index, end: m.index + m[0].length });
  }
  // `815 000 CHF`: read beside its two halves, which may be two figures after all.
  for (const m of text.matchAll(/(?<![\w.,]|\d )(\d{1,3}) (\d{3})(?![\w.,%]|\.\d| \d)/g)) {
    out.push({ value: Number(m[1]! + m[2]!), decimals: 0, digits: digitsOf(Number(m[1]! + m[2]!)), at: m.index, end: m.index + m[0].length });
  }
  for (const r of [...out]) {
    const share = r.scaled ? null : /^\s*(%|‰|per ?cent\b|pct\b)/i.exec(text.slice(r.end, r.end + 12));
    if (!share) continue;
    r.second = true;
    const { second: _second, ...one } = r;
    out.push({ ...one, value: r.value / (share[1] === '‰' ? 1000 : 100), decimals: r.decimals + (share[1] === '‰' ? 3 : 2), scaled: true });
  }
  for (const m of text.matchAll(/(百分之)?(?<![第零〇一二两三四五六七八九十百千万亿])([零〇一二两三四五六七八九十百千万亿]+)(?![零〇一二两三四五六七八九十百千万亿]|\s*[日号月年季])(?=(\s*(?:天|人|次|周|元|小时|个|名|条|张|笔|家|位|项|份|台|件))?)/g)) {
    // One numeral alone counts only before what it counts: `十分`, `统一` and `一些` state no figure.
    if (!m[1] && m[2]!.length < 2 && m[3] === undefined) continue;
    const value = zhNumber(m[2]!);
    if (value === undefined) continue;
    const one: Figure = { value, decimals: 0, digits: digitsOf(value), word: true, at: m.index, end: m.index + m[0].length };
    out.push(m[1] ? { ...one, value: value / 100, decimals: 2, scaled: true } : one);
  }
  for (const r of out) {
    const way = wayOf(text, r.at, r.end);
    if (way) r.way = way;
    if (unsure(text, r.at, r.end)) r.unsure = true;
  }
  return out;
}

/** Does `r` state the size of `value`? `maybe`: by its {@link Figure.second} reading, as one end of a range, or rounded to two digits. */
export function sizeOf(r: Figure, value: number, tol = 0): Match {
  const off = Math.abs(r.value - Math.abs(value));
  const rounds = off <= 0.5 * 10 ** -r.decimals * (1 + 1e-9);
  const exact = off <= Math.max(1e-9, Math.abs(value) * Math.max(tol, 1e-12));
  if (exact || (rounds && r.digits >= 3)) return r.second || r.unsure ? 'maybe' : 'yes';
  return rounds && r.scaled && r.digits === 2 ? 'maybe' : 'no';
}

export type Match = 'yes' | 'maybe' | 'no';

/**
 * Does `r` state `value`? A figure of the right size that stands the other way
 * round (`up 12` for -12, `down 12` for 12) or that shows no fall for a value
 * below zero is a `maybe`. `ask`, the question, may have asked for the fall
 * itself ("How much did it drop?"): then the bare size answers it.
 */
export function states(r: Figure, value: number, reply: string, ask = '', tol = 0): Match {
  const size = sizeOf(r, value, tol);
  if (size !== 'yes' || value === 0) return size;
  if (r.way !== undefined) return r.way === (value < 0 ? 'down' : 'up') || (value > 0 && FALL.test(ask)) ? 'yes' : 'maybe';
  if (value > 0 || FALL.test(ask)) return 'yes';
  const text = plain(reply); // the text the positions of `r` are in
  const sentence = `${text.slice(0, r.at).split(/[\n。；;!?！？]|\.\s/).pop()!}${text.slice(r.at).split(/[\n。；;!?！？]|\.\s/)[0]!}`;
  return FALL.test(sentence) && !RISE.test(sentence) && !/(?:\bto|至|到|为)\s*$/.test(text.slice(0, r.at)) ? 'yes' : 'maybe';
}

/** A word that may state a zero. */
const NONE = /\b(?:no|none|nobody|nothing)\b|没有|无|未/i;
/** A figure written in a form not read here: a half, tenths or the formal numerals in Chinese, a comma or a point used the other way round. */
const UNREAD = /\b(?:half|dozens?|quarters?|thirds?)\b|半(?!年)|[一二两三四五六七八九\d]成|[三四五十]分之|\d{1,3}(?:\.\d{3})+(?!\d)|\d,\d{1,2}(?!\d)|[½¼¾]|[壹贰叁肆伍陆柒捌玖]/i;

/** Does the reply state `value`: by any of its figures, or perhaps in words or a form this file does not read? */
export function repliesWith(reply: string, figures: readonly Figure[], value: number, ask: string, tol = 0): Match {
  const found = figures.map((r) => states(r, value, reply, ask, tol));
  if (found.includes('yes')) return 'yes';
  return found.includes('maybe') || (value === 0 && NONE.test(reply)) || UNREAD.test(reply) ? 'maybe' : 'no';
}
