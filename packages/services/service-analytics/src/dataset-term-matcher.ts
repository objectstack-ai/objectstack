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
 * A substring, a stem or a near neighbour is not a hit. The match targets are
 * the member's `name`, its `label` in every locale of an inline map, plus the
 * one translation-bundle label resolved for the caller's locale, and each of
 * its `synonyms`; a word in another language hits only as an authored synonym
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
 * 2026-11-17): containment of the term, and, for a term near nothing, of one
 * of its words that is not a generic word such as "total" or 合计.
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
 * Which of `member`'s words `normalizedTerm` equals, or `undefined`. One
 * member answers once: `name` before `label` before `synonym`, so a word that
 * is both the member's name and one of its synonyms is reported as `name`.
 */
function matchedOn(normalizedTerm: string, member: MatchableMember): DatasetTermMatchedOn | undefined {
  if (normalizeDatasetTerm(member.name) === normalizedTerm) return 'name';
  for (const label of labelTargets(member.label)) {
    if (normalizeDatasetTerm(label) === normalizedTerm) return 'label';
  }
  for (const synonym of member.synonyms ?? []) {
    if (typeof synonym === 'string' && normalizeDatasetTerm(synonym) === normalizedTerm) return 'synonym';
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

/**
 * Every (term, member) hit over the members given — the members the caller
 * was ADMITTED to see, never a withheld one (matching a withheld member would
 * disclose it). Terms in the caller's order, then dimensions before measures
 * in declaration order. A term that normalizes to nothing matches nothing.
 */
export function matchDatasetTerms(
  terms: readonly string[],
  members: { readonly dimensions: readonly MatchableMember[]; readonly measures: readonly MatchableMember[] },
): DatasetTermMatch[] {
  const matches: DatasetTermMatch[] = [];
  for (const term of terms) {
    const normalized = normalizeDatasetTerm(term);
    if (normalized === '') continue;
    for (const [kind, list] of [['dimensions', members.dimensions], ['measures', members.measures]] as const) {
      for (const member of list) {
        const on = matchedOn(normalized, member);
        if (on) matches.push({ term, member: `${kind}.${member.name}`, matchedOn: on });
      }
    }
  }
  return matches;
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

/**
 * The shortest word, in code points after normalization, that takes part in a
 * near comparison, on either side. One code point (`a`, `营`) is contained in
 * too many words to say anything about any of them.
 */
export const DATASET_TERM_NEAR_MIN_CODE_POINTS = 2;

const codePoints = (s: string): number => [...s].length;

/** Every match target a member carries: its name, each label locale, each string synonym. */
function targetsOf(member: MatchableMember): string[] {
  return [
    member.name,
    ...labelTargets(member.label),
    ...(member.synonyms ?? []).filter((s): s is string => typeof s === 'string'),
  ];
}

/**
 * Whether `member` is NEAR `normalizedTerm`: after the one normalization, one
 * of its match targets contains the term, or the term contains the target,
 * both at least {@link DATASET_TERM_NEAR_MIN_CODE_POINTS} code points long.
 * `金额` is near `合同金额` and `合同金额` is near `金额`. No edit distance, stem or
 * embedding: a containment test is a string comparison a unit test can pin
 * (ADR-0149 D3), and every consumer gets the same answer.
 */
function isNear(normalizedTerm: string, member: MatchableMember): boolean {
  for (const target of targetsOf(member)) {
    const t = normalizeDatasetTerm(target);
    if (codePoints(t) < DATASET_TERM_NEAR_MIN_CODE_POINTS) continue;
    if (t.includes(normalizedTerm) || normalizedTerm.includes(t)) return true;
  }
  return false;
}

/**
 * The words of a phrase that say how a number is totalled or counted, or that
 * join the phrase, and not WHICH number: never a word {@link phraseWords}
 * offers on its own. "booking total" carries its meaning in "booking"; on its
 * own, "total" is inside the name of every summed member. A closed list, so
 * the answer is the same in every consumer and a unit test can pin it. The
 * words are compared after the one normalization (the list is written in
 * that form).
 */
const GENERIC_PHRASE_WORDS: ReadonlySet<string> = new Set([
  // How a number is totalled or counted.
  'total', 'totals', 'sum', 'sums', 'amount', 'amounts', 'count', 'counts', 'number', 'numbers',
  'value', 'values', 'quantity', 'quantities', 'figure', 'figures', 'overall', 'grand',
  // Words that join a phrase, short enough to sit inside unrelated names.
  'of', 'the', 'an', 'by', 'in', 'on', 'at', 'to', 'for', 'per', 'and', 'or', 'vs',
  'our', 'my', 'all', 'this', 'that', 'is', 'are', 'so', 'far', 'what', 'how', 'much', 'many',
]);

/**
 * The same, in scripts written without spaces between words (Chinese,
 * Japanese): a phrase there is one token, so each of these is also stripped
 * once from the start or the end of a token, and what remains is a word of
 * the phrase: `成交合计` gives `成交`, `报销金额` gives `报销`.
 */
const UNSPACED_GENERIC_PHRASE_WORDS: readonly string[] = [
  '合计', '合計', '总计', '總計', '総計', '总额', '總額', '総額', '总数', '總數', '総数',
  '金额', '金額', '数量', '數量', '件数',
];

/**
 * The words of a phrase that may each name what it measures: its
 * space-separated tokens, and what an unspaced generic word leaves of a
 * token, each at least {@link DATASET_TERM_NEAR_MIN_CODE_POINTS} code points
 * and not a generic word itself. The whole term is not one of them: it is
 * tested first, by itself. Any such word counts, not only the first or the
 * last: the head of an English noun phrase is its last word, and in "booking
 * total" that is the generic one; the word that says which number is meant
 * stands anywhere ("total bookings", "booking total"), and a Chinese phrase
 * has no spaces to count from.
 */
function phraseWords(normalizedTerm: string): string[] {
  const words = new Set<string>();
  const offer = (word: string): void => {
    if (codePoints(word) < DATASET_TERM_NEAR_MIN_CODE_POINTS) return;
    if (GENERIC_PHRASE_WORDS.has(word) || UNSPACED_GENERIC_PHRASE_WORDS.includes(word)) return;
    words.add(word);
  };
  for (const token of normalizedTerm.split(' ')) {
    offer(token);
    for (const generic of UNSPACED_GENERIC_PHRASE_WORDS) {
      if (token.startsWith(generic)) offer(token.slice(generic.length));
      if (token.endsWith(generic)) offer(token.slice(0, token.length - generic.length));
    }
  }
  words.delete(normalizedTerm);
  return [...words];
}

/**
 * Whether `member` is near one of `words` ({@link isNear}, word by word): the
 * second reading of a term, put to it only when the term itself is near no
 * member at all ({@link readDatasetTerms}). "booking total" is near no target
 * of the order book's `Booked amount`; its word "booking" is inside that
 * measure's synonym "bookings", so the measure is offered for the phrase. A
 * candidate, never a hit: rule 1 is untouched.
 */
function isNearByWord(words: readonly string[], member: MatchableMember): boolean {
  return words.some((word) => isNear(word, member));
}

/**
 * Whether `member` may be near `term`, the term normalized here: what a
 * host-side read is narrowed to before {@link readDatasetTerms} runs (a
 * measure near no term sent is never a candidate, so its field is never
 * tested). It answers for the term and for each of its words
 * ({@link phraseWords}), because which of the two readings a term takes is
 * decided over every member listed, which one member cannot see: a measure
 * near a word only is read and may then go unoffered, and no measure that is
 * offered goes unread.
 */
export function isNearDatasetTerm(term: string, member: MatchableMember): boolean {
  const normalized = normalizeDatasetTerm(term);
  if (codePoints(normalized) < DATASET_TERM_NEAR_MIN_CODE_POINTS) return false;
  return isNear(normalized, member) || isNearByWord(phraseWords(normalized), member);
}

/**
 * [ADR-0149 D3, amendment note of 2026-12-01] Whether `normalizedTerm` NAMES
 * `field`: it equals, or is contained in, one of the field's labels given
 * (the authored one and the bundle one for the answer's locale), or its name, both sides normalized as rule 1 normalizes. The
 * containment runs one way, the term inside the label or the name. A test put
 * to a candidate, never a hit.
 */
function namesField(normalizedTerm: string, field: AggregatedField): boolean {
  const targets = [field.name, ...field.labels];
  return targets.some((target) => normalizeDatasetTerm(target).includes(normalizedTerm));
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
 * - Only for a term with NO hit in any dataset given, judged by the same
 *   equality {@link matchDatasetTerms} reports as `matches`: a candidate is
 *   never a hit, and a term with a hit anywhere has no candidate.
 * - Near is {@link isNear}: containment either way after normalization, both
 *   sides at least two code points. A term near no member of any dataset
 *   given is read a second time, word by word ({@link phraseWords},
 *   {@link isNearByWord}): a member near one of its words is near the term.
 *   The second reading never adds to the first: a term near any member by
 *   itself keeps exactly those members.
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
    const hit = datasets.some((d) =>
      [...d.dimensions, ...d.measures].some((m) => matchedOn(normalized, m) !== undefined));
    if (hit) continue;
    // The whole near set, in listing order, uncapped: near the term itself,
    // or, when the term is near no member at all, near one of its words.
    const nearSet = (test: (member: MatchableMember) => boolean) => {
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
        for (const member of dataset.dimensions) {
          if (!test(member)) continue;
          near.push({ candidate: { term, dataset: dataset.name, member: `dimensions.${member.name}` } });
        }
      }
      return near;
    };
    let near = nearSet((member) => isNear(normalized, member));
    if (near.length === 0) {
      const words = phraseWords(normalized);
      if (words.length > 0) near = nearSet((member) => isNearByWord(words, member));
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
