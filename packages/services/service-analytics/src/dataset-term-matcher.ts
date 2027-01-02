// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import {
  LIST_DATASETS_MAX_CANDIDATES_PER_TERM,
  type DatasetTermCandidate,
  type DatasetTermMatch,
  type DatasetTermMatchedOn,
} from '@objectstack/spec/ai';
import { normalizeDatasetTerm } from '@objectstack/spec/ui';

/**
 * The ADR-0149 D3 term matcher — the platform half of the selection rule, the
 * reader of a dataset member's `synonyms` (behind `list_datasets.matches`).
 *
 * Rule 1, and only rule 1: a caller's term and a member's match target are
 * compared after {@link normalizeDatasetTerm} — the one normalization the
 * dataset schema's own vocabulary validation uses (NFKC, case-fold, trim,
 * collapse whitespace, `_` and `-` folded to a space) — and EQUALITY is a hit.
 * A term with no such hit in any listed dataset is compared once more, with
 * 多少 and 的 taken off both sides ({@link bareForm}), and equality is again a
 * hit: 欠我多少报销款 is the declared 欠我的报销款. One case is taken out: a term
 * with 多少 asks for a number, so when that comparison reaches only dimensions
 * the term has no hit ({@link hitTest}). A substring, a stem or a near
 * neighbour is not a hit. The match targets are the member's `name`, its
 * `label` in every locale of an inline map, plus the one translation-bundle
 * label resolved for the caller's locale, and each of its `synonyms`; a word
 * in another language hits only as an authored synonym
 * (ADR-0149 D3 rule 1's amendment note, ruled 「A+C 本语言标签+同义词」).
 *
 * This function never reads the bundle: the transport localizes the catalogue
 * before it runs (the HTTP door for the request's locale, stdio for the i18n
 * service's default), and where the bundle answers for a member that value is
 * the `label` handed in, in place of the authored string or inline map. The
 * value is resolved along the resolver's locale chain (the requested locale by
 * the platform locale ladder, variant expansion included, then the
 * deployment's declared fallback locale, skipped when the caller's locale is
 * the authored one); no other bundle value is a target.
 *
 * Rules 2–5 (one hit wins, several hits ask, no hit falls back to the object
 * query labelled 「非指标口径」, a dimension hit alone is no answer) are the
 * caller's: the tool descriptions state them, and `matches` is the input they
 * decide on. This function decides nothing beyond "which words are equal".
 *
 * {@link findDatasetTermCandidates} is the D3 amendment note's half (behind
 * `list_datasets.candidates`): for a term with no hit anywhere, the members
 * offered for a clarifying question. It never changes what a hit is. Which
 * members are near enough to offer is the executor's rule (the note of
 * 2026-11-17): containment of the term on whole words ({@link containsWords};
 * inside a word only in the scripts that do not space their words), as written
 * or without 多少 and 的, and, for a term near nothing, of the same phrase
 * without its total words ("total", 合计), its joining words and what follows
 * "by", "per"…, put to measures only. Nothing else is taken off:
 * a phrase that keeps another word beside its noun ("overdue balance") is
 * never read by that noun alone (the note of 2026-12-03).
 *
 * {@link readDatasetTerms} adds the amendment note of 2026-12-01: a filtered
 * measure candidate whose aggregated field the term NAMES is taken out of the
 * candidates, and the field is reported instead, so the term is answered from
 * that field and not asked about. Naming is a test put to a candidate, never a
 * hit: rule 1 stands.
 */

/** A member's match targets, as the dataset declares them. */
export interface MatchableMember {
  readonly name: string;
  /**
   * A string, or an inline locale map (every locale is a target); a bundle
   * label arrives already resolved for the caller's locale, as a string.
   */
  readonly label?: unknown;
  readonly synonyms?: readonly unknown[];
}

/**
 * The shortest word, in code points after normalization, that takes part in a
 * near comparison, on either side, and the shortest term the second comparison
 * reads. One code point (`a`, `营`) is contained in too many words to say
 * anything about any of them.
 */
export const DATASET_TERM_NEAR_MIN_CODE_POINTS = 2;

const codePoints = (s: string): number => [...s].length;

/**
 * A normalized string without 多少 and 的, the two words a Chinese question
 * puts inside a phrase without changing what it names: 欠我多少报销款 and
 * 欠我的报销款 are both 欠我报销款. A closed list of two (ruling record
 * 8300029900): 几 is not in it, because it needs a measure word after it
 * (欠我几笔报销款) and says which ones in 前几名. Both can also sit inside another
 * word (目的地), so a hit compares the form with the same form of the other
 * side, never with a word as written. Only the candidate reading is wider: the
 * phrase {@link strippedPhrase} cuts from it is put to a target as written too.
 * Repeated until nothing comes off: 多的少 is not left as 多少.
 */
function bareForm(normalized: string): string {
  let bare = normalized;
  for (let before = ''; before !== bare;) {
    before = bare;
    bare = bare.replace(/多少|的/g, '');
  }
  return bare.replace(/\s+/g, ' ').trim();
}

/** A word as one comparison reads it: normalized, and without 多少 and 的 for the second. */
type WordForm = (word: string) => string;
const bareWord: WordForm = (word) => bareForm(normalizeDatasetTerm(word));

/**
 * Which of `member`'s words `term` equals, each read in `form`, or `undefined`.
 * One member answers once: `name` before `label` before `synonym`, so a word that
 * is both the member's name and one of its synonyms is reported as `name`.
 */
function matchedOn(term: string, member: MatchableMember, form: WordForm): DatasetTermMatchedOn | undefined {
  if (form(member.name) === term) return 'name';
  for (const label of labelTargets(member.label)) {
    if (form(label) === term) return 'label';
  }
  for (const synonym of member.synonyms ?? []) {
    if (typeof synonym === 'string' && form(synonym) === term) return 'synonym';
  }
  return undefined;
}

/** Every string a label carries: itself, or each locale's value of a map. */
function labelTargets(label: unknown): string[] {
  if (typeof label === 'string') return [label];
  if (label && typeof label === 'object' && !Array.isArray(label)) {
    return Object.values(label as Record<string, unknown>).filter((v): v is string => typeof v === 'string');
  }
  return [];
}

/** The members of one dataset a term is matched against, in declaration order. */
export interface MatchableMembers {
  readonly dimensions: readonly MatchableMember[];
  readonly measures: readonly MatchableMember[];
}

/**
 * The comparison that decides `term`'s hits over every dataset given, or
 * `undefined` when it has none: equality as written and, only when no member
 * of any of them is equal, equality of the {@link bareForm}s, for a term of
 * which at least {@link DATASET_TERM_NEAR_MIN_CODE_POINTS} code points stay. A
 * term that carries neither word is compared the second time too, because the
 * declared word may: 欠员工报销款 is the declared 欠员工的报销款.
 *
 * A term that carries 多少 asks for a number, and a dimension is none: when the
 * second comparison reaches no measure in any dataset, such a term has no hit
 * and goes on to the candidate reading ({@link readDatasetTerms}). 多少客户 is
 * then offered the measure 客户数 beside the dimension 客户, and is not called a
 * grouping. When it reaches a measure, every member it reaches is a hit. 的
 * says nothing of a number: 报销的状态 is the dimension 报销状态.
 */
function hitTest(
  term: string,
  datasets: readonly MatchableMembers[],
): ((member: MatchableMember) => DatasetTermMatchedOn | undefined) | undefined {
  const normalized = normalizeDatasetTerm(term);
  if (normalized === '') return undefined;
  const hitsAny = (test: (member: MatchableMember) => unknown): boolean =>
    datasets.some((d) => d.dimensions.some(test) || d.measures.some(test));
  const exact = (member: MatchableMember) => matchedOn(normalized, member, normalizeDatasetTerm);
  if (hitsAny(exact)) return exact;
  const bare = bareForm(normalized);
  if (codePoints(bare) < DATASET_TERM_NEAR_MIN_CODE_POINTS) return undefined;
  const second = (member: MatchableMember) => matchedOn(bare, member, bareWord);
  const reached = normalized.includes('多少') ? datasets.some((d) => d.measures.some(second)) : hitsAny(second);
  return reached ? second : undefined;
}

/**
 * Every (term, member) hit, one list per dataset given, in the order given:
 * the datasets one answer lists, all of them, because which comparison a term
 * is decided by is settled over all of them ({@link hitTest}). Only the
 * members the caller was ADMITTED to see are passed in, never a withheld one
 * (matching a withheld member would disclose it). Each list holds the terms in
 * the caller's order, then dimensions before measures in declaration order. A
 * term that normalizes to nothing matches nothing.
 */
export function matchListedDatasetTerms(
  terms: readonly string[],
  datasets: readonly MatchableMembers[],
): DatasetTermMatch[][] {
  const matches: DatasetTermMatch[][] = datasets.map(() => []);
  for (const term of terms) {
    const test = hitTest(term, datasets);
    if (test === undefined) continue;
    datasets.forEach((dataset, i) => {
      for (const kind of ['dimensions', 'measures'] as const) {
        for (const member of dataset[kind]) {
          const on = test(member);
          if (on) matches[i].push({ term, member: `${kind}.${member.name}`, matchedOn: on });
        }
      }
    });
  }
  return matches;
}

/** {@link matchListedDatasetTerms} over ONE dataset. Several are never matched one by one: pass them together. */
export function matchDatasetTerms(terms: readonly string[], members: MatchableMembers): DatasetTermMatch[] {
  return matchListedDatasetTerms(terms, [members])[0];
}

/**
 * A listed dataset as {@link findDatasetTermCandidates} reads it: its name and
 * the members the caller was ADMITTED to see, in the order its catalogue entry
 * lists them.
 */
export interface CandidateDataset {
  readonly name: string;
  readonly dimensions: readonly MatchableMember[];
  readonly measures: readonly CandidateMeasure[];
}

/**
 * [ADR-0149 D3, amendment note of 2026-12-01] The field a measure aggregates,
 * as the term-names-field test reads it: a BASE field of the dataset's object
 * (never a relationship path, never `*`), its name, and the labels the host
 * read for it.
 */
export interface AggregatedField {
  /** The dataset's base object, which declares the field. */
  readonly object: string;
  /** The field's name, the measure's `field`. */
  readonly name: string;
  /**
   * The field's labels: its authored label and the translation-bundle label
   * resolved for the answer's locale, each one plain string (a field's label
   * is a string, `FieldSchema`; there is no inline locale map to read).
   * Empty when the host reads no label: the name alone is then tested.
   */
  readonly labels: readonly string[];
  /** The label a sentence names the field by, in the answer's locale; the name when absent. */
  readonly displayLabel?: string;
}

/** A listed measure: its match targets, and the base field it aggregates when it aggregates one. */
export interface CandidateMeasure extends MatchableMember {
  readonly aggregatedField?: AggregatedField;
  /**
   * The measure's own `filter`, as the dataset declares it. Only a measure
   * that carries one is a narrower slice of its field, so only such a measure
   * is taken out ({@link readDatasetTerms}); an unfiltered measure over the
   * named field is the governed number for that field and stays offered.
   */
  readonly filter?: unknown;
}

/** Whether a measure carries a `filter`: present, and not an empty object or list. */
function carriesFilter(measure: CandidateMeasure): boolean {
  const filter = measure.filter;
  if (filter == null) return false;
  if (Array.isArray(filter)) return filter.length > 0;
  if (typeof filter === 'object') return Object.keys(filter as object).length > 0;
  return true;
}

/**
 * [ADR-0149 D3, amendment note of 2026-12-01] A term answered by the field the
 * measures it names aggregate: the measures taken out of its candidates, each
 * a `{ dataset, member }` pointer to a measure the same answer lists, and the
 * one field they aggregate.
 */
export interface DatasetTermNamedField {
  readonly term: string;
  readonly object: string;
  readonly field: string;
  /** The label the sentence names the field by; the field's name when absent. */
  readonly label?: string;
  readonly measures: readonly { readonly dataset: string; readonly member: string }[];
}

/** Every match target a member carries: its name, each label locale, each string synonym. */
function targetsOf(member: MatchableMember): string[] {
  return [
    member.name,
    ...labelTargets(member.label),
    ...(member.synonyms ?? []).filter((s): s is string => typeof s === 'string'),
  ];
}

/**
 * The scripts whose words are found INSIDE a run of letters: Chinese,
 * Japanese, Thai, Lao, Khmer and Burmese put no space between words. Korean
 * does, but it writes compounds and particles closed up (금액 in 계약금액, 매출 in
 * 매출은), so a whole-word test would lose what 金额 in 合同金额 keeps; it is read
 * as the unspaced scripts are.
 */
const UNSPACED_LETTER =
  '[\\p{scx=Han}\\p{scx=Hiragana}\\p{scx=Katakana}\\p{scx=Hangul}'
  + '\\p{scx=Thai}\\p{scx=Lao}\\p{scx=Khmer}\\p{scx=Myanmar}]';
/** A letter, digit or combining mark of any other script: what its words are made of. */
const SPACED_LETTER = `(?!${UNSPACED_LETTER})[\\p{L}\\p{N}\\p{M}]`;
const ENDS_IN_SPACED_LETTER = new RegExp(`${SPACED_LETTER}$`, 'u');
const STARTS_WITH_SPACED_LETTER = new RegExp(`^${SPACED_LETTER}`, 'u');

/** Whether a word of a spaced script runs on across the place where `left` meets `right`. */
function insideWord(left: string, right: string): boolean {
  return ENDS_IN_SPACED_LETTER.test(left) && STARTS_WITH_SPACED_LETTER.test(right);
}

/**
 * Whether `rest`, what follows `words` in a text, only finishes the last word
 * as its plain English plural: "s" ("booking" in "bookings"; not after an "s",
 * "acces" in "access"), or "es" after s, x, z, ch, sh or o ("box" in "boxes";
 * not "not" in "notes").
 */
function endsPlural(words: string, rest: string): boolean {
  if (rest.startsWith('s') && !words.endsWith('s') && !insideWord('s', rest.slice(1))) return true;
  return rest.startsWith('es') && /(?:[sxzo]|[cs]h)$/.test(words) && !insideWord('s', rest.slice(2));
}

/**
 * Whether `text` contains `words`, both normalized, without cutting a word of
 * a spaced script: "orders" is in "sales orders", "counts" is not in "accounts
 * receivable" and "still" is not in "standstills". Judged at each end of each
 * place found, by the two characters that meet there and not by the phrase, so
 * a mixed text keeps its matches: "vip" and `客户` are both in "vip客户", `金额` in
 * "q3 合同金额".
 *
 * One ending is allowed after the last of `words`: the plain plural
 * ({@link endsPlural}), so "booking" is in "bookings" and "contract amount" in
 * "contract amounts". Not covered: a plural in the text's favour ("bookings"
 * is not in "booking count"), "-y/-ies" ("category" in "categories") and
 * irregular plurals, none of which plain containment found either; and, which
 * plain containment did find, other word forms ("claim" in "claimed", "bill"
 * in "billing") and closed compounds of a spaced script (German "umsatz" in
 * "gesamtumsatz", an Arabic article). An app that wants one of these declares a `synonym`. So
 * this is never wider than `text.includes(words)`.
 */
function containsWords(text: string, words: string): boolean {
  for (let at = text.indexOf(words); at !== -1; at = text.indexOf(words, at + 1)) {
    const rest = text.slice(at + words.length);
    if (!insideWord(text.slice(0, at), words) && (!insideWord(words, rest) || endsPlural(words, rest))) return true;
  }
  return false;
}

/**
 * Whether `member` is NEAR `normalizedTerm`, as both are written or with 多少
 * and 的 taken off both ({@link bareForm}), so 多少报销款 is offered what 报销款
 * is. Near: after the one normalization, one of its match targets contains the
 * term, or the term contains the target, on whole words
 * ({@link containsWords}), both at least
 * {@link DATASET_TERM_NEAR_MIN_CODE_POINTS} code points long. `金额` is near
 * `合同金额` and `合同金额` is near `金额`. No edit distance, stem or embedding: a
 * containment test is a string comparison a unit test can pin (ADR-0149 D3),
 * and every consumer gets the same answer.
 */
function isNear(normalizedTerm: string, member: MatchableMember): boolean {
  const bareTerm = bareForm(normalizedTerm);
  return targetsOf(member).some((target) => {
    const t = normalizeDatasetTerm(target);
    return holds(t, normalizedTerm) || holds(normalizedTerm, t)
      || holds(bareForm(t), bareTerm) || holds(bareTerm, bareForm(t));
  });
}

/** Whether `text` contains `words` ({@link containsWords}), both long enough for a near comparison. */
function holds(text: string, words: string): boolean {
  return codePoints(text) >= DATASET_TERM_NEAR_MIN_CODE_POINTS
    && codePoints(words) >= DATASET_TERM_NEAR_MIN_CODE_POINTS
    && containsWords(text, words);
}

/**
 * The words the second reading takes off a phrase: words that say a number is
 * TOTALLED ("booking total", "total revenue") and short joining words. On its
 * own, "total" is inside the name of every summed member and says nothing
 * about which one. Words that say what KIND of number ("amount", "value",
 * "count", "number") are not here: "deal value" and "deal count" are
 * different numbers, so such a word stays in the phrase. Neither is any word
 * that says WHICH records ("overdue", "paid", "sales"): it stays too, and the
 * phrase is then tested with it. A closed list, so the answer is the same in
 * every consumer and a unit test can pin it, written in the form the one
 * normalization gives.
 */
const STRIPPED_WORDS: ReadonlySet<string> = new Set([
  'total', 'totals', 'subtotal', 'sum', 'sums', 'overall', 'grand', 'so', 'far',
  'of', 'the', 'an', 'and', 'or', 'our', 'my', 'all', 'this', 'that', 'these', 'those',
  'is', 'are', 'what', 'how', 'much', 'many',
]);

/**
 * Words that end the phrase the second reading keeps: what follows them
 * qualifies the number ("booking total by status", "revenue per region",
 * "bookings to date") and is not the thing measured.
 */
const PHRASE_ENDING_WORDS: ReadonlySet<string> = new Set([
  'by', 'per', 'for', 'in', 'at', 'on', 'from', 'to', 'during', 'over', 'across', 'vs', 'versus',
]);

/**
 * Words that name no thing measured: a phrase of which only these are left
 * has no second reading. "still to deliver" is cut at "to", where the thing
 * asked for comes after it, and "still" alone would offer every measure that
 * stands still. "bookings to date" is cut at the same word and keeps its
 * noun, so the cut alone cannot tell the two apart, and the list does. Such a
 * word beside another stays ("still open" is tested as those two words). A
 * closed list, held to the adverbs that open such a phrase ("left to bill",
 * "currently on order").
 */
const FILLER_WORDS: ReadonlySet<string> = new Set(['still', 'yet', 'already', 'now', 'currently', 'left']);

/**
 * The total words of {@link STRIPPED_WORDS}, in scripts written without
 * spaces between words (Chinese, Japanese): a phrase there is one token, so
 * such a word is cut once from the end of the phrase, or else from its start,
 * and what remains is read: `成交合计` gives `成交`. 金额 and 数量 say what kind
 * of number, as "amount" does, and are not here.
 */
const UNSPACED_TOTAL_WORDS: readonly string[] = [
  '合计', '合計', '总计', '總計', '総計', '总额', '總額', '総額',
];

/**
 * [ADR-0149 D3, amendment note of 2026-12-03] The phrase the second reading
 * tests: the term cut at the first {@link PHRASE_ENDING_WORDS} word, without
 * its {@link STRIPPED_WORDS}, and with one unspaced total word
 * ({@link UNSPACED_TOTAL_WORDS}) cut from its end or else its start.
 * `undefined` when what remains is shorter than
 * {@link DATASET_TERM_NEAR_MIN_CODE_POINTS}, is only {@link FILLER_WORDS}, or
 * is the whole term (nothing was taken off, and the term was tested first, by
 * itself).
 *
 * Only those words are taken off, and what remains is tested WHOLE, never by
 * its last word. "booking total" gives "booking" and "claimed so far" gives
 * "claimed". "overdue balance", "sales orders" and "paid claims" lose nothing,
 * so they have no second reading: "overdue" says which balance is meant, and
 * a measure near "balance" alone is a wider number than the one asked for.
 * "overdue balance by owner" gives "overdue balance", which is tested as
 * those two words. A spaced phrase is read as an unspaced one already was:
 * `逾期余额` was never read as `余额`, and `未结发票合计` gives `未结发票` as
 * "open invoice total" gives "open invoice".
 */
function strippedPhrase(normalizedTerm: string): string | undefined {
  const words = normalizedTerm.split(' ');
  const cut = words.findIndex((word) => PHRASE_ENDING_WORDS.has(word));
  const kept = (cut === -1 ? words : words.slice(0, cut))
    .filter((word) => !STRIPPED_WORDS.has(word) && !UNSPACED_TOTAL_WORDS.includes(word));
  if (kept.every((word) => FILLER_WORDS.has(word))) return undefined;
  const last = kept.length - 1;
  for (const total of UNSPACED_TOTAL_WORDS) {
    if (kept[last].endsWith(total)) { kept[last] = kept[last].slice(0, kept[last].length - total.length); break; }
    if (kept[0].startsWith(total)) { kept[0] = kept[0].slice(total.length); break; }
  }
  const stripped = kept.filter((word) => word !== '').join(' ');
  if (codePoints(stripped) < DATASET_TERM_NEAR_MIN_CODE_POINTS || stripped === normalizedTerm) return undefined;
  return stripped;
}

/**
 * Whether `member` may be near `term`, the term normalized here: what a
 * host-side read is narrowed to before {@link readDatasetTerms} runs (a
 * measure near no term sent is never a candidate, so its field is never
 * tested). It answers for the term and for its stripped phrase
 * ({@link strippedPhrase}, of the term without 多少 and 的), because which of
 * the two readings a term takes is decided over every member listed, which one
 * member cannot see: a measure near the stripped phrase only is read and may
 * then go unoffered, and no measure that is offered goes unread.
 */
export function isNearDatasetTerm(term: string, member: MatchableMember): boolean {
  const normalized = normalizeDatasetTerm(term);
  if (codePoints(normalized) < DATASET_TERM_NEAR_MIN_CODE_POINTS) return false;
  if (isNear(normalized, member)) return true;
  const stripped = strippedPhrase(bareForm(normalized));
  return stripped !== undefined && isNear(stripped, member);
}

/**
 * [ADR-0149 D3, amendment note of 2026-12-01] Whether `normalizedTerm` NAMES
 * `field`: it equals, or is contained in, one of the field's labels given
 * (the authored one and the bundle one for the answer's locale), or its name,
 * both sides normalized as rule 1 normalizes. The containment runs one way,
 * the term inside the label or the name, on whole words as near is
 * ({@link containsWords}): "count" does not name the field "account". Read as
 * written and without 多少 and 的, as near is. A test put to a candidate, never
 * a hit.
 */
function namesField(normalizedTerm: string, field: AggregatedField): boolean {
  const targets = [field.name, ...field.labels];
  const bareTerm = bareForm(normalizedTerm);
  return targets.some((target) => {
    const t = normalizeDatasetTerm(target);
    return holds(t, normalizedTerm) || holds(bareForm(t), bareTerm);
  });
}

/** What {@link readDatasetTerms} answers: the candidates, and the terms answered by a named field. */
export interface DatasetTermReading {
  readonly candidates: DatasetTermCandidate[];
  readonly namedFields: DatasetTermNamedField[];
}

/**
 * [ADR-0149 D3, amendment note] The members `list_datasets` offers as possible
 * readings of each term that matched nothing: `ListDatasetsOutputSchema`'s
 * `candidates`, to its shape, order and cap.
 *
 * - Only over the members given, which are the members the caller was
 *   admitted to see in the datasets the caller may query: a withheld member,
 *   an `internal`-field member or an unadmitted dataset is never passed in,
 *   so it is never offered and every pointer names a member the same answer
 *   lists.
 * - Only for a term with NO hit in any dataset given, judged by the same two
 *   comparisons {@link matchListedDatasetTerms} reports as `matches`
 *   ({@link hitTest}): a candidate is never a hit, and a term with a hit
 *   anywhere has no candidate.
 * - Near is {@link isNear}: containment either way after normalization, on
 *   whole words, both sides at least two code points, as written or without
 *   多少 and 的. A term near no member of any dataset given is read a second
 *   time, as its stripped phrase ({@link strippedPhrase}): a MEASURE near that
 *   phrase is near the term. The phrase names the thing measured, so the
 *   second reading offers no dimension: a phrase near no measure leaves the
 *   term with no candidate (rule 4). "booking total" is near no target of a
 *   `Booked amount` measure; without its total word it is "booking", inside
 *   that measure's synonym "bookings", so the measure is offered. A phrase
 *   from which nothing is taken off has no second reading: "overdue balance"
 *   is not read as "balance", has no candidate and is rule 4's (the note of
 *   2026-12-03). The second reading never adds to the first: a term near any
 *   member by itself keeps exactly those members.
 * - Order is the listing order, never a ranking: terms as sent (a term sent
 *   twice is offered once), then datasets as given, then each dataset's
 *   measures before its dimensions (a dimension alone is no answer, D3 rule
 *   5), each in the order given. At most
 *   `LIST_DATASETS_MAX_CANDIDATES_PER_TERM` per term, the first in that order;
 *   nothing marks the cut.
 * - [amendment note of 2026-12-01] A measure candidate that carries a
 *   `filter` and whose aggregated base field the term names
 *   ({@link namesField}) is taken out, and the field is reported in
 *   `namedFields` with every measure taken out. The take-out runs over the
 *   whole near set, BEFORE the cap, so a measure taken out spends no slot and
 *   the cap applies to what is left. Not covered by the note, so today's
 *   candidates are kept: a measure with no `filter` over the named field (it
 *   is the governed number for that field, not a narrower one), and a term
 *   naming DIFFERENT fields through different candidates (two objects, or two
 *   fields of one object), which takes nothing out. A measure over a
 *   relationship path, `*` or no field carries no `aggregatedField` and is
 *   never taken out.
 *
 * Empty arrays when there is nothing to offer: the caller omits the key.
 */
export function readDatasetTerms(
  terms: readonly string[],
  datasets: readonly CandidateDataset[],
): DatasetTermReading {
  const candidates: DatasetTermCandidate[] = [];
  const namedFields: DatasetTermNamedField[] = [];
  const seen = new Set<string>();
  for (const term of terms) {
    if (seen.has(term)) continue;
    seen.add(term);
    const normalized = normalizeDatasetTerm(term);
    if (codePoints(normalized) < DATASET_TERM_NEAR_MIN_CODE_POINTS) continue;
    if (hitTest(term, datasets) !== undefined) continue;
    // The whole near set, in listing order, uncapped: near the term itself,
    // or, when the term is near no member at all, the MEASURES near its
    // stripped phrase. That phrase names the thing measured, so a dimension
    // near it is no reading of the term: a stripped phrase near no measure,
    // like a term from which nothing is stripped, leaves the term with no
    // candidate, rule 4's labelled fallback.
    const nearSet = (test: (member: MatchableMember) => boolean, dimensions: boolean) => {
      const near: Array<{ candidate: DatasetTermCandidate; field?: AggregatedField; filtered?: boolean }> = [];
      for (const dataset of datasets) {
        for (const member of dataset.measures) {
          if (!test(member)) continue;
          near.push({
            candidate: { term, dataset: dataset.name, member: `measures.${member.name}` },
            field: member.aggregatedField,
            filtered: carriesFilter(member),
          });
        }
        if (!dimensions) continue;
        for (const member of dataset.dimensions) {
          if (!test(member)) continue;
          near.push({ candidate: { term, dataset: dataset.name, member: `dimensions.${member.name}` } });
        }
      }
      return near;
    };
    let near = nearSet((member) => isNear(normalized, member), true);
    if (near.length === 0) {
      const stripped = strippedPhrase(bareForm(normalized));
      if (stripped !== undefined) near = nearSet((member) => isNear(stripped, member), false);
    }
    // The take-out, over the uncapped set: only when every field the term
    // names, through any measure candidate, filtered or not, is ONE field; and
    // then only the measures that carry a `filter`.
    const named = near.filter((n) => n.field !== undefined && namesField(normalized, n.field));
    const fields = new Set(named.map((n) => `${n.field!.object}.${n.field!.name}`));
    const takenOut = new Set(fields.size === 1 ? named.filter((n) => n.filtered) : []);
    if (takenOut.size > 0) {
      const out = [...takenOut];
      const field = out[0].field!;
      namedFields.push({
        term,
        object: field.object,
        field: field.name,
        ...(field.displayLabel !== undefined ? { label: field.displayLabel } : {}),
        measures: out.map((n) => ({ dataset: n.candidate.dataset, member: n.candidate.member })),
      });
    }
    // The cap, over what is left.
    let offered = 0;
    for (const n of near) {
      if (takenOut.has(n)) continue;
      candidates.push(n.candidate);
      if (++offered >= LIST_DATASETS_MAX_CANDIDATES_PER_TERM) break;
    }
  }
  return { candidates, namedFields };
}

/**
 * {@link readDatasetTerms}' candidates alone: the members offered for each
 * term that matched nothing, a measure whose aggregated field the term names
 * already taken out.
 */
export function findDatasetTermCandidates(
  terms: readonly string[],
  datasets: readonly CandidateDataset[],
): DatasetTermCandidate[] {
  return readDatasetTerms(terms, datasets).candidates;
}
