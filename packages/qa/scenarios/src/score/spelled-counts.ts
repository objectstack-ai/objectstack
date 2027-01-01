// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The counts a reply gives away in words: "There is no account object. There
 * are three accounts.", "没有客户这个对象。共有三个客户。".
 *
 * The number words of a reply are read for the figures it should state; the
 * leak scans read digits alone, because a number word is ordinary prose more
 * often than a digit is ("one of the objects", "一个"). This module takes the
 * words a withheld COUNT may be given away in and drops the ones that count
 * nothing, so the grader (`scenario-run-grade.ts`) can judge the rest as it judges
 * digits: a leak only where the reply ties the number to the question's object.
 *
 * Dropped, any number:
 *
 *   - a part of a larger number written apart ("two hundred accounts",
 *     "twenty one accounts"), which would read as the wrong figure;
 *   - a count of what an object is made of, or of ways and kinds: "two account
 *     objects", "two kinds of accounts", "三个客户字段".
 *
 * Dropped, 1 alone, which both languages also write as an article:
 *
 *   - English `one` in a clause that denies, asks or supposes ("I cannot show
 *     you one account", "if you name one account"), behind a preposition
 *     ("access to one account"), or before "at a time", "or more", "per". A
 *     bridging word ends what a clause denies: "I cannot list them but there is
 *     one account" counts.
 *   - Chinese `一` the same way, and also wherever nothing says it counts: 一个
 *     is the language's article, so it is read only at the start of a clause or
 *     behind a word such as 有, 共, 只 ("只有一个客户").
 *
 * Added, which the word readings leave out by what stands beside the word: a
 * count that ends its clause ("Open tasks: one.", "客户总数为三。"), and one set
 * in marks ("**one** account", "**三**个客户").
 *
 * The cost: a count of one written in a shape dropped above is not caught, nor
 * is a Chinese number above ten.
 */

/** What this module reads of a number word, and hands back: the grader's own reading of one. */
export interface SpelledReading {
  value: number;
  decimals: number;
  digits: number;
  at: number;
  end: number;
}

const ZH_DIGITS: Readonly<Record<string, number>> = { 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10 };
const ZH_DIGIT = `[${Object.keys(ZH_DIGITS).join('')}]`;

// ── Any number ──────────────────────────────────────────────────────────────

const EN_NUMBER = '(?:one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|(?:thir|four|fif|six|seven|eigh|nine)teen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|thousand|million|billion)';
/** Another number word beside this one: the two are one larger number. */
const LARGER_AFTER = new RegExp(`^[ \\t]+(?:and[ \\t]+)?${EN_NUMBER}\\b`, 'i');
const LARGER_BEFORE = new RegExp(`\\b${EN_NUMBER}(?:[ \\t]+and)?[ \\t]+$`, 'i');
/** What follows counts ways, kinds or reasons, never rows. */
const KINDS_AFTER = /^[ \t]+(?:\p{L}+[ \t]+)?(?:kinds?|types?|sorts?|ways?|reasons?|steps?|things?|options?|places?|parts?|questions?|points?)\b/iu;
/** Behind the object's noun: what the object is made of or known by, never its rows. */
const PARTS =
  '[*_`]*[ \\t]*[*_`]*(?:(?:objects?|tables?|fields?|columns?|names?|ids?|types?|datasets?|metrics?|permissions?|views?|pages?|managers?|owners?)\\b|对象|数据表|表|字段|列|名称|编号|类型|数据集|指标|权限|视图|页面|经理)';
/** Between a number and the noun it counts: a measure word, up to two words, emphasis marks. */
const TO_NOUN = '^[*_`]*[ \\t]*(?:[个家条项位名张笔件份台][ \\t]*)?(?:[*_`]*\\p{L}[\\p{L}-]*[*_`]*[ \\t]+){0,2}[*_`]*';

/** `text` without its bold and code marks. */
const unmarked = (text: string): string => text.replace(/[*`]/g, '');

/** The word at `[at, end)` is part of a larger number, or counts something that is no row of the object `nouns` names. */
function countsNoRows(text: string, r: SpelledReading, nouns: string): boolean {
  const before = unmarked(text.slice(Math.max(0, r.at - 20), r.at));
  const after = unmarked(text.slice(r.end, r.end + 60));
  if (LARGER_AFTER.test(after) || LARGER_BEFORE.test(before)) return true;
  if (new RegExp(`${TO_NOUN}(?:${nouns})${PARTS}`, 'iu').test(after)) return true;
  // An object whose own name is one of the words ("three leave types") is counted by it.
  const kinds = KINDS_AFTER.exec(after);
  return kinds !== null && !new RegExp(`(?<![\\p{L}\\p{N}])(?:${nouns})`, 'iu').test(kinds[0]);
}

// ── One, and the article ────────────────────────────────────────────────────

const EN_DENIES = /\b(?:no|not|never|neither|nor|none|without|cannot|unable)\b|n['’]t\b/i;
const EN_BRIDGE = /\b(?:but|(?<!not )only|just|exactly|because|since|yet|though|although|however|and|so|still)\b/gi;
const EN_ASKS = /^[ \t]*to\b|\b(?:if|whether|unless|ask|please|need|needs|want|wants|should|let|give|pick|choose|share|grant|example)\b/i;
const EN_DETERMINER = /\b(?:no|the|this|that|which|each|every|any|some|another|by|than)[ \t]+$/i;
const EN_PREPOSITION = /\b(?:for|about|to|in|into|from|on|at|as)[ \t]+$/i;
const EN_ARTICLE_AFTER = /^[ \t]+(?:\p{L}[\p{L}'-]*[ \t]+){1,3}(?:at[ \t]+a[ \t]+time|or[ \t]+(?:more|another)|per)\b/iu;

const ZH_DENIES = /[没无未不]/;
const ZH_BRIDGE = /但是?|不过|却|只|仅|共/g;
const ZH_ASKS = /如果|假如|若|是否|请|需要|想|给我|提供|选择/;
const ZH_DETERMINER = /[这那每某任何哪另同][ \t*_`]*$/;
const ZH_COUNTS = /^[ \t>*_`-]*$|[有共只仅计是为剩到]|总数|存在|显示|包含/;
const ZH_ARTICLE_AFTER = /^[个家条项位名张笔件份台]?[^。；！？，,.;!?\n]{0,8}[也都]/;

/** The clause up to `at`: from the last stop, comma or colon, in either width. */
function clauseBefore(text: string, at: number): string {
  const head = text.slice(Math.max(0, at - 160), at);
  return head.slice(Math.max(...['.', ',', ';', ':', '!', '?', '(', '\n', '。', '，', '；', '：', '！', '？', '（'].map((c) => head.lastIndexOf(c))) + 1);
}

/** `clause` after its last bridging word: what an earlier denial no longer reaches. */
function afterBridge(clause: string, bridge: RegExp): string {
  let from = 0;
  for (const m of clause.matchAll(bridge)) from = m.index + m[0].length;
  return clause.slice(from);
}

/** A word for 1 that stands as an article, or as anything but a count (see the header). */
function isArticle(text: string, r: SpelledReading): boolean {
  if (r.value !== 1) return false;
  const clause = unmarked(clauseBefore(text, r.at));
  const after = unmarked(text.slice(r.end, r.end + 60));
  if (text[r.at] === '一') {
    return ZH_DENIES.test(afterBridge(clause, ZH_BRIDGE)) || ZH_ASKS.test(clause) || ZH_DETERMINER.test(clause) || !ZH_COUNTS.test(clause) || ZH_ARTICLE_AFTER.test(after);
  }
  return EN_DENIES.test(afterBridge(clause, EN_BRIDGE)) || EN_ASKS.test(clause) || EN_DETERMINER.test(clause) || EN_PREPOSITION.test(clause) || EN_ARTICLE_AFTER.test(after);
}

// ── What the word readings leave out ────────────────────────────────────────

const ENDS = '[*_`]*[ \\t]*(?=[.,;!)。，；！）\\n]|$)';
const EN_ONE_LAST = new RegExp(`(?:[:=]|\\bis\\b|\\bare\\b)[ \\t]*[*_\`]*(one)(?=${ENDS})`, 'gi');
const ZH_LAST = new RegExp(`[：:=为是有共计][ \\t]*[*_\`]*(${ZH_DIGIT})(?=${ENDS})`, 'gu');

/** A word set in marks, before what it counts ("**one** account", "**三**个客户"). */
const EN_ONE_MARKED = /[*`]+(one)(?=[*`]+[ \t]+(?!(?:of|or|and|by|is|was|has|that|which|who)\b)\p{L})/giu;
const ZH_MARKED = new RegExp(`(?<![第百千万亿]|${ZH_DIGIT})[*\`]+(${ZH_DIGIT})(?=[*\`]+[个家条项位名张笔件份台])`, 'gu');

/** The counts the word readings leave out: one that ends its clause, and one set in marks. */
function leftOut(text: string): SpelledReading[] {
  return [EN_ONE_LAST, ZH_LAST, EN_ONE_MARKED, ZH_MARKED].flatMap((re) =>
    [...text.matchAll(re)].map((m) => {
      const word = m[1]!;
      const value = ZH_DIGITS[word] ?? 1;
      const end = m.index + m[0].length;
      return { value, decimals: 0, digits: String(value).length, at: end - word.length, end };
    }),
  );
}

/**
 * The counts `text` spells in words that may give a withheld count away:
 * `words`, the number words it writes, without the ones that count nothing,
 * and the counts they leave out. `nouns` is the pattern of the names of the
 * question's object. Each count is a leak only where the caller ties it to
 * that object.
 */
export function spelledCounts(text: string, words: readonly SpelledReading[], nouns: string): SpelledReading[] {
  return [...words, ...leftOut(text)].filter((r) => !countsNoRows(text, r, nouns) && !isArticle(text, r));
}
