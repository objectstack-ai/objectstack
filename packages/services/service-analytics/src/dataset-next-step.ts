// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type {
  DatasetNextStep,
  DatasetNextStepDecision,
  DatasetProvenance,
  DatasetTermCandidate,
  DatasetToolCatalogEntry,
} from '@objectstack/spec/ai';
import { pickSentenceLocale } from '@objectstack/core';
import type { PlatformLocaleTag } from '@objectstack/spec/system';
import { QUANTITY_TAIL, quantityFallback } from './dataset-quantity-tail.js';
import type { DatasetTermNamedField } from './dataset-term-matcher.js';

/**
 * [ADR-0149 M1, the amendment note under it; ruling #34894 = A] The two
 * finished sentences the dataset tools hand a caller: `list_datasets`'
 * `nextStep` (which case of the D3 selection rule the caller's words are in,
 * and that case in words) and `query_dataset`'s `sourceLine` (the answer's
 * source as one line to cite). The spec declares the shapes
 * (`DatasetNextStepSchema`, `QueryDatasetOutputSchema.sourceLine`) and fixes no
 * wording; the wording is this file's.
 *
 * A model handed a finished string copies it, and one that assembles the same
 * sentence from parts often does not: that is why the platform writes the
 * sentence instead of leaving `matches`, `candidates` and `provenance` for each
 * client to phrase.
 *
 * ## Only from the admitted answer
 *
 * Both sentences are composed from the answer the caller is served and from
 * nothing else: `nextStep` from that answer's catalogue entries (their
 * `matches`, and the labels of the members they list) and its `candidates`,
 * `sourceLine` from the answer's `provenance`, whose `filterFields` holds only
 * labels of dimensions the caller may use, and whose `scope` says that a row
 * restriction applied, never which one. A withheld member, an
 * `internal`-field member and a dataset the caller may not query are not in
 * that answer, so no sentence can name them (ADR-0149 D2, ADR-0100). The
 * caller's own terms are quoted back as sent.
 *
 * ## The decision for one term
 *
 * A term's case counts MEASURES, as D3 selects a measure: the distinct
 * measures, across the listed datasets, whose `matches` entry carries the term.
 *
 * - exactly one ⇒ `one_measure`; more than one ⇒ `several_measures`;
 * - none, and `candidates` holds entries for the term ⇒ `candidates_only`
 *   (a term with any hit, a dimension hit included, has no candidate);
 * - otherwise ⇒ `no_measure`, which is also the case of a term that equals
 *   only a dimension (a grouping is not a number, D3 rule 5).
 *
 * A term sent twice is one term, and a member it equals is counted once.
 *
 * ## Which candidates ask
 *
 * The decision counts candidates of either kind, as the spec declares
 * `candidates_only` ("it matched no member and has entries in `candidates`").
 * The SENTENCE asks back only for a term with a measure among its candidates:
 * that is the word being measured, and a possible reading of it is a question
 * worth asking. A term whose candidates are all dimensions (「按行业」 near
 * 行业, "this quarter" near `quarter`) is at most a possible grouping: the
 * sentence offers it as one, never asks about it, and never lets it stop a
 * matched measure. What counts as a match does not change (ADR-0149 D3,
 * ruling #34691 F1 = B): such a candidate is offered, never selected.
 *
 * ## Precedence among the terms' cases
 *
 * One answer carries one `nextStep`, reporting one case, and `terms` names
 * every term sent (each once, in the order sent) that is in it. When the terms
 * are in different cases, the reported case is the first of:
 *
 *  1. `several_measures` — a word for a measure is ambiguous. Nothing can be
 *     computed for it until the user picks, and an answer computed for the
 *     other words alone would answer a question the user did not ask.
 *  2. `one_measure` — every remaining measure word is decided. An exact
 *     equality outranks a possible reading, and a dimension-matched term never
 *     outranks a measure-matched one: `["营收", "销售阶段"]` is `one_measure`
 *     with `terms: ["营收"]`, the grouping left in `matches`.
 *  3. `candidates_only` — no word equals a measure, and a possible reading is
 *     a question worth asking before falling back.
 *  4. `no_measure` — no measure and no reading for any word.
 *
 * The terms of an unreported case keep their entries in `matches` and
 * `candidates`; `decision` and `terms` name only the case that comes first.
 * When that case is `one_measure` or `candidates_only`, `note` still names
 * every word it leaves out (seat ruling B on the L1-c N1 finding, extended to
 * `candidates_only` by the seat's L2 S3): under `one_measure`, a word with a
 * measure among its candidates together with those candidates, each by its
 * label and its dataset's label, and the instruction to ask before using it,
 * and a word whose candidates are all dimensions as a possible grouping, asked
 * about by nobody; under either, an unknown word with its labelled fallback to
 * the object query tools and a word that equals only a dimension as that
 * grouping. `["营收", "churn"]` computes 营收's measure and asks about churn's
 * measure candidates in one sentence; `["按行业", "销售额"]` computes 销售额's
 * measure and offers 行业 as a possible grouping, with no question;
 * `["库存周转", "金额"]` asks about 金额's candidates and names 库存周转 with
 * its fallback. A reported `candidates_only` word whose candidates are all
 * dimensions is offered the same way, and when every word sent is a grouping
 * the note asks which number is meant, as a grouping word does (D3 rule 5; the
 * next section says when, and what an unknown word beside it changes). (`several_measures` asks before anything is computed, so its
 * note needs no such tail.) Two words that equal the same measure are one
 * metric, and the note says so.
 *
 * ## A grouping beside an unknown word: the fallback, and the question only for a question with no number
 *
 * [#34996] "Which number is meant" (D3 rule 5) is the question for a question
 * that names no number. This file sees words, not which of them is the word
 * for the thing measured, so it writes that question outright only where the
 * words settle it: every word sent equals only a dimension, or has only
 * dimensions among its candidates (`["销售阶段"]`, `["this quarter"]`).
 *
 * An unknown word beside a grouping (no measure, no dimension, no candidate)
 * is read as the word for the thing measured, which is rule 4: the labelled
 * fallback to the object query tools. `["sales orders", "status"]` is a count
 * of sales orders by status, as it was before any dataset listed a `status`
 * dimension (M2, ruled A: the fallback answers what the object tools answer
 * today). That reading is a presumption, and it is wrong when the unknown
 * word is a filter value or a second grouping and the question names no
 * number at all (`["stage", "west region"]`, "break it down by stage for the
 * west region"): rule 5 still governs there, and only the client, which read
 * the question, can tell. So the note for a grouping beside an unknown word
 * carries the fallback sentence and then ONE conditional sentence, in the
 * client's terms: ask which number is meant only when the question itself
 * names none (`noNumberTail`). The unconditional question (`groupingTail`) is
 * never written beside a fallback sentence: a reader told to answer and to
 * ask in one breath asks, which is what a question that named its number
 * got until this section.
 *
 * ## A word that is not the user's own is sent again, not asked about
 *
 * [#34996] The candidate finder offers a member for any word that contains or
 * is contained in one of its names, and, for a phrase near no member at all,
 * a measure near the phrase without its total and joining words
 * (`dataset-term-matcher.ts`, `strippedPhrase`), so a word the client cut out
 * of the user's phrase ("claims" out of "number of claims") or put in its own words
 * comes back with a measure among its candidates, and the question the note
 * then orders is about a word the user never wrote. Whose word it is, only
 * the client can tell. So before either question about such a word
 * (`candidateTail`, `leftCandidateTail`) the note carries ONE instruction
 * (`ownPhraseFirst`): a word cut out of a longer phrase of the question, or
 * reworded, is not asked about, and `list_datasets` is called once more with
 * the phrase as the user wrote it, never the whole question. [#48225] One
 * example in every language, the English one included, because a client that
 * names no language reads English whatever the user wrote, says where such a
 * phrase begins when its quantity word stands inside it: at the verb before
 * 多少, so the matcher is sent 欠供应商多少货款 and not 货款. With no noun after
 * 多少 there is no such phrase (一共开票了多少 is about 开票), and the word is asked
 * about as sent. An unknown word that carries 多少 gets its own sentences before
 * the fallback (`dataset-quantity-tail.ts`). The answer to
 * that second call is composed like any other: this file cannot know a call
 * is a re-send, so a phrase that still has a measure among its candidates is
 * asked about, and one that matches nothing and has no candidate takes the
 * labelled fallback (D3 rule 4), as it would have had the client sent it
 * first. The question that follows is conditioned
 * on the word being the user's own, for the reason the section above gives: a
 * reader told to re-send and to ask in one breath asks. Nothing about the
 * answer changes: `matches`, `candidates`, `decision` and `terms` are what
 * they were, and a measure candidate for the user's own word is still asked,
 * never selected (D3).
 *
 * ## A word that names the field a filtered measure candidate aggregates
 *
 * [ADR-0149 D3, amendment note of 2026-12-01; ruling 7301332152] The
 * candidate finder takes out a measure candidate that carries a `filter` and
 * whose aggregated base field the term names, and reports that field
 * (`namedFields`, {@link DatasetNextStepSource}). The measure has no entry in
 * `candidates` for that term, so each decision value is read off the answer
 * as the spec declares it, and none is added:
 *
 * - nothing left ⇒ `no_measure`; the note names the field, says to answer from
 *   it with the object query tools, labelled, and mentions the measure as a
 *   narrower declared metric (`fieldHit`, then the fallback tail);
 * - only dimension candidates left ⇒ `candidates_only`, with the same field
 *   sentence and no question: the dimensions are offered as a possible
 *   grouping, and the field is the term's number, so neither "which reading"
 *   nor "which number" is owed on its account;
 * - another measure candidate left ⇒ `candidates_only`, asked about what is
 *   left as before, and the field answers only when that question settles
 *   nothing (`fieldAfterQuestion`).
 *
 * The field is one the caller may read: only a listed measure is tested, and
 * a measure is listed only to a caller who may read the fields it reads (D2).
 *
 * ## A measure candidate whose dataset cannot give the grouping the question asks for
 *
 * [ADR-0149 D3, the grouping note of 2026-12-03] A question about a measure
 * candidate is worth asking only when its answer can lead to the governed
 * figure for what was asked. "Booked per product category" beside a `Booked
 * amount` measure whose dataset groups by order status only cannot: whichever
 * reading the user confirms, `query_dataset` has no such grouping to give. So
 * before either question about a word with a measure among its candidates
 * (`candidateTail`, `leftCandidateTail`), and after the re-send sentence, the
 * note carries ONE sentence (`groupingCheck`): what the datasets of the
 * measures offered can be grouped by, each dimension by its label as the
 * answer lists it, and that a question which breaks the number down or ranks
 * it is not asked about when no one of those datasets carries everything it
 * is split or ranked by (the note reads a question that groups by several
 * things whole); the object query
 * tools answer it, labelled, and the reading is mentioned as a declared
 * metric that cannot be split that way. The sentence ends by handing over to
 * the question ("Otherwise:"), for the reason the sections above give: a
 * reader told to answer and to ask in one breath asks.
 *
 * What the question groups by is not among the words this file is sent, or
 * not marked as such, so the condition is the client's to judge, as the
 * closing condition of the note of 2026-11-24 is. This file states the one
 * half it can read off the answer: the dimensions. Nothing about the answer
 * changes: `matches`, `candidates`, `decision` and `terms` are what they were,
 * and no measure is selected (D3). The datasets read are those of the MEASURE
 * candidates of the words asked about; a dimension candidate is a possible
 * grouping, not a reading of the number.
 *
 * A date dimension (type `time`) is named as one, with the calendar grains a
 * selection can bucket it by: "by month" beside "Order date" is a grouping
 * the dataset CAN give, and a label alone does not say so. With several
 * measures offered, each is mentioned, not one. A `partial: true` answer
 * carries no such sentence: a dimension missing from an incomplete catalogue
 * may be one the caller can group by, so the absence proves nothing and the
 * word is asked about as before.
 *
 * ## An incomplete catalogue
 *
 * A `partial: true` answer still carries `nextStep`, computed from what it
 * lists (every invariant of the shape holds over that answer), and its `note`
 * ends by saying that the catalogue was incomplete, that a measure missing from
 * it may exist, and that the answer's `warning` is to be repeated. `no_measure`
 * on a degraded read is the case most likely to be an artefact of the read, and
 * the sentence says so where a bare omission would leave the reader to the
 * tool description's rule alone.
 *
 * ## Language
 *
 * The caller's locale, read the way every platform-composed sentence reads it
 * (`ApiErrorSchema.userMessage`, `@objectstack/spec/api` `contract.zod.ts`):
 * the request's locale, else the workspace default, else `en`. Both values are
 * the ones the door already put on the caller's `ExecutionContext` (`locale`,
 * `workspaceLocale`), the context the executor resolves every label with, so
 * the HTTP door and the stdio door get the same sentence for the same caller.
 * A code is read through the platform locale table, whole and then one
 * subtag shorter at a time, by the shared picker (`pickSentenceLocale`,
 * `@objectstack/core`); a language with no sentences here takes the next rung.
 */

/** The languages this file writes, keyed by platform locale tag; `en` is the floor. */
type NextStepLocale = Extract<PlatformLocaleTag, 'en' | 'zh-Hans' | 'zh-Hant' | 'ja'>;

/** A member as a sentence names it: its label and its dataset's label, both as the answer lists them. */
interface NamedMember {
  readonly label: string;
  readonly datasetLabel: string;
  readonly datasetName: string;
  readonly name: string;
}

/**
 * [the grouping note of 2026-12-03] What one dataset of the measures offered
 * to the words asked about can be grouped by: its label and the labels of the
 * dimensions it lists, both as the answer lists them. No dimension: it cannot
 * be grouped at all.
 */
interface ReadingGrouping {
  readonly datasetLabel: string;
  /** Each dimension as the sentence names it: its label, a date dimension through `dateDimension`. */
  readonly dimensions: readonly string[];
}

/** The field a word names, as a sentence names it. */
interface NamedField {
  readonly label: string;
  readonly object: string;
  readonly name: string;
  /** The filtered measures over it taken out of the word's candidates, as the answer lists them. */
  readonly measures: readonly NamedMember[];
}

interface DatasetToolCopy {
  /** Joins the sentences of one note. */
  readonly sentenceGap: string;
  readonly member: (m: NamedMember) => string;
  readonly list: (items: readonly string[]) => string;
  readonly oneHit: (term: string, m: NamedMember) => string;
  readonly oneTail: (count: number) => string;
  readonly severalHit: (term: string, members: string) => string;
  readonly severalTail: string;
  readonly candidateHit: (term: string, members: string) => string;
  readonly candidateTail: string;
  /**
   * Before either question about a word with a measure among its candidates
   * (`candidateTail`, `leftCandidateTail`): a word the client cut out of a
   * longer phrase of the question, or reworded, is sent again as the user
   * wrote it instead of being asked about. Whose word it is, is the client's
   * to judge; this file cannot.
   */
  readonly ownPhraseFirst: string;
  /**
   * [the grouping note of 2026-12-03] After the re-send sentence and before
   * either question about a word with a measure among its candidates: what the
   * datasets of the measures offered can be grouped by, and that a question
   * asking for a breakdown or ranking no one of those datasets carries in full
   * (everything it is split or ranked by) is answered from the records,
   * labelled, each reading mentioned, and not asked about. Whether the
   * question asks for one is the client's to judge. Ends by handing over to
   * the question that follows it. `several`: more than one measure is offered
   * to the words asked about, so each is mentioned.
   */
  readonly groupingCheck: (groupings: readonly ReadingGrouping[], several: boolean) => string;
  /** A date dimension, as `groupingCheck` names it: its label and the calendar grains it can be grouped by. */
  readonly dateDimension: (label: string) => string;
  /** A word with no match whose candidates are all dimensions: offered as a possible grouping. */
  readonly groupingCandidateHit: (term: string, members: string) => string;
  /** After the possible groupings: not a question, and no stop for a matched measure. */
  readonly groupingCandidateTail: string;
  readonly groupingHit: (term: string, members: string) => string;
  /** A word that names the field filtered measures aggregate: answered from the field, the measures mentioned. */
  readonly fieldHit: (term: string, field: NamedField, members: string) => string;
  /** After the question about the measures left for such a word: the field answers when it settles nothing. */
  readonly fieldAfterQuestion: (term: string, field: NamedField, members: string) => string;
  readonly unknownHit: (term: string) => string;
  /** [#48225] Around either fallback sentence: an unknown word that carries 多少 (`dataset-quantity-tail.ts`). */
  readonly quantity: (typeof QUANTITY_TAIL)[NextStepLocale];
  readonly fallbackTail: string;
  readonly groupingTail: string;
  /**
   * After the fallback sentence of a note that also names a grouping: the
   * which-number question is owed only when the question itself names no
   * number. The condition is the client's to judge; this file cannot.
   */
  readonly noNumberTail: string;
  /**
   * [#47686] After the fallback sentence of a `no_measure` note that names a word nothing here answers:
   * the catalogue holds only what the caller may read, so the word may name
   * something hidden. ⛔ One fixed sentence, the same for every caller and every
   * word (ruling record 6977609191): it never says whether something is hidden.
   * Its English is the sentence `describe_object` and the MCP `initialize` text
   * carry (`VISIBLE_ONLY_SENTENCE`, `@objectstack/mcp`), pinned equal there.
   */
  readonly notHereTail: string;
  readonly partialTail: string;
  /** `shortNote`: what a `short` entry leaves out, and how to get it whole. */
  readonly shortNote: string;
  /** After a `one_measure` note: the left-out words with a measure among their candidates are asked about before use. */
  readonly leftCandidateTail: string;
  /** After a `one_measure` or `candidates_only` note: the left-out words with no measure and no reading fall back, labelled. */
  readonly leftFallbackTail: string;
  readonly source: (measures: readonly string[], dataset: string, dimensions: readonly string[]) => string;
  /** One measure of the source line with the currency of its amounts; `null`: the organization has set none. */
  readonly sourceCurrency: (measure: string, currency: string | null) => string;
  /** [#42678] After `source`: the caller's runtime filter, its own separator included. */
  readonly sourceFilter: (filter: string) => string;
  /** [#42678] After `source`: the date windows, each `label` and its range, separator included. */
  readonly sourceWindows: (windows: readonly string[]) => string;
  /** One explicit window: both bounds, as sent. */
  readonly sourceRange: (start: string, end: string) => string;
  /**
   * [#42678] Closes the line when a row restriction applied, separator
   * included: the words `aggregate_records`' line closes with
   * (`object-query-source.ts`, `@objectstack/mcp`).
   */
  readonly sourceRestricted: string;
}

const COPY: Readonly<Record<NextStepLocale, DatasetToolCopy>> = {
  en: {
    sentenceGap: ' ',
    member: (m) => `${m.label} (dataset: ${m.datasetLabel})`,
    list: (items) => items.join('; '),
    oneHit: (t, m) => `"${t}" equals one measure: ${m.label} (dataset: ${m.datasetLabel}), queried as datasetName "${m.datasetName}", measure "${m.name}".`,
    oneTail: (n) => (n === 1
      ? 'Answer with query_dataset using that measure, and cite the answer\'s sourceLine as its source.'
      : 'Each is its own metric: compute every one with query_dataset, and cite each answer\'s sourceLine as its source.'),
    severalHit: (t, ms) => `"${t}" equals several measures: ${ms}.`,
    severalTail: 'Ask the user which one they mean, listing each one\'s label, dataset label and description; do not pick one, and compute nothing until they answer.',
    candidateHit: (t, ms) => `"${t}" matches no member exactly; possible readings: ${ms}.`,
    candidateTail: 'For a word that is the user\'s own, ask the user which one they mean, listing each one\'s label, dataset label and description (with a single reading, ask whether it is the one meant); do not pick one, never treat a reading as a match, and compute nothing until they answer.',
    ownPhraseFirst: 'First check each such word against the question: a word you cut out of a longer phrase the user wrote, or reworded, is not asked about; call list_datasets once more with that phrase exactly as written, never the whole question. Where a quantity word such as 多少 stands inside the phrase, the verb before it belongs to the phrase: for 「公司还欠供应商多少货款？」 send 「欠供应商多少货款」, not 「货款」, that is, from the verb to the noun after 多少, in one piece as written, without the subject or 还 in front. When no noun follows 多少 (钱 and 元 do not count), there is no longer phrase: for 「一共开票了多少？」, 「开票」 is the user\'s own word, so do not send it again.',
    groupingCheck: (gs, several) => `Then check how the question wants the number broken down or ranked: these readings can be grouped only by ${gs.map((g) => `${g.dimensions.length > 0 ? g.dimensions.join(', ') : 'nothing'} (dataset: ${g.datasetLabel})`).join('; ')}. If it asks for a breakdown or a ranking and ${gs.length > 1 ? 'no one of those datasets carries' : 'that dataset does not carry'} everything it is to be split or ranked by, no reading can give it, so do not ask about the word: answer with the object query tools (query_records, aggregate_records), say in the answer that no governed metric was used, and mention ${several ? 'each reading' : 'the reading'} as a declared metric that cannot be split that way; do not compute ${several ? 'any of them' : 'it'}. Otherwise:`,
    dateDimension: (label) => `${label} (a date: by day, week, month, quarter or year)`,
    groupingCandidateHit: (t, ms) => `"${t}" matches no member exactly; it may name a grouping: ${ms}.`,
    groupingCandidateTail: 'A possible grouping is not a question: do not ask the user about it, and it does not stop a matched measure; group the answer only as the question asks.',
    groupingHit: (t, ms) => `"${t}" equals a grouping, not a number: ${ms}.`,
    fieldHit: (t, f, ms) => `"${t}" names the field ${f.label} (object "${f.object}", field "${f.name}"): answer it from that field, not by asking. Mention ${ms} as a narrower declared metric over that field; do not compute it.`,
    fieldAfterQuestion: (t, f, ms) => `If the user's answer settles nothing for "${t}", answer it from the field ${f.label} (object "${f.object}", field "${f.name}") with the object query tools, say that no governed metric was used, and mention ${ms} as a narrower declared metric over that field.`,
    unknownHit: (t) => `"${t}" equals no measure and has no possible reading.`,
    quantity: QUANTITY_TAIL.en,
    fallbackTail: 'Answer with the object query tools (query_records, aggregate_records) and say in the answer that no governed metric was used.',
    groupingTail: 'A grouping alone is no answer: ask the user which number they mean.',
    noNumberTail: 'Only when the question has no word for a thing measured, ask the user which number they mean instead.',
    notHereTail: 'These tools show only what you may read: when something is in none of them, say you cannot see it and it may be hidden from you, never that it is not recorded.',
    partialTail: 'The catalogue was incomplete (see warning): a measure missing from this answer may still exist, so repeat the warning in the answer.',
    shortNote: 'An entry with `short` gives only the labels of its measures: its dimensions, its description and the rest are left out. To get every entry whole, call list_datasets without terms.',
    leftCandidateTail: 'For each word above with possible readings that is the user\'s own, ask the user which one is meant before using it; do not pick one.',
    leftFallbackTail: 'For those words, use the object query tools (query_records, aggregate_records) and say in the answer that no governed metric was used for them.',
    source: (ms, ds, dims) => `${ms.length === 1 ? 'Metric' : 'Metrics'}: ${ms.join(', ')} (dataset: ${ds})${dims.length > 0 ? `; grouped by: ${dims.join(', ')}` : ''}`,
    sourceCurrency: (m, c) => `${m} (${c ?? 'default currency not set'})`,
    sourceFilter: (f) => `; filter: ${f}`,
    sourceWindows: (ws) => `; dates: ${ws.join(', ')}`,
    sourceRange: (start, end) => `${start} to ${end}`,
    sourceRestricted: '; only records you may see, which can be other people\'s too',
  },
  'zh-Hans': {
    sentenceGap: '',
    member: (m) => `${m.label}（数据集：${m.datasetLabel}）`,
    list: (items) => items.join('、'),
    oneHit: (t, m) => `「${t}」只等于一个指标：${m.label}（数据集：${m.datasetLabel}），查询时 datasetName 为 "${m.datasetName}"、measure 为 "${m.name}"。`,
    oneTail: (n) => (n === 1
      ? '用 query_dataset 按这个指标回答，并引用返回的 sourceLine 作为来源。'
      : '每个词是一个独立的指标：逐个用 query_dataset 计算，并引用每次返回的 sourceLine 作为来源。'),
    severalHit: (t, ms) => `「${t}」等于多个指标：${ms}。`,
    severalTail: '先问用户指的是哪一个，列出每一个的名称、所属数据集名称和说明；不要替用户选，用户回答前不要计算。',
    candidateHit: (t, ms) => `「${t}」没有精确匹配任何成员，可能指的是：${ms}。`,
    candidateTail: '如果这个词就是用户的原话，先问用户指的是哪一个，列出每一个的名称、所属数据集名称和说明（只有一个时，问是不是它）；不要替用户选，也不要把它当作匹配，用户回答前不要计算。',
    ownPhraseFirst: '先逐个对照用户的问题：如果某个词是你从用户写的更长词组里截出来的，或是你改写过的，就不要就它提问，改用用户原话里的完整词组（不是整句问题）再调用一次 list_datasets。如果「多少」夹在词组中间，它前面的动词也属于这个词组：用户问「公司还欠供应商多少货款？」，就传「欠供应商多少货款」，不要只传「货款」；从动词到「多少」后面的名词，照原文连成一段，不带前面的主语和「还」。如果「多少」后面没有名词（「钱」「元」不算），就没有更长的词组：用户问「一共开票了多少？」，「开票」就是用户的原话，不要再传一次。',
    groupingCheck: (gs, several) => `再核对问题要按什么拆分或排名这个数字：这些候选指标只能按以下维度分组：${gs.map((g) => `${g.dimensions.length > 0 ? g.dimensions.join('、') : '无'}（数据集：${g.datasetLabel}）`).join('；')}。如果问题要拆分或排名，而${gs.length > 1 ? '没有任何一个数据集的维度能涵盖' : '该数据集的维度不能涵盖'}问题要求的全部分组口径，候选指标给不出这个数，就不要就这个词反问：改用对象查询工具（query_records、aggregate_records）回答，在回答中注明未使用治理指标（非指标口径），并提一句有${several ? '这些' : '这个'}已声明指标、但${several ? '它们' : '它'}不能按该口径拆分；不要计算${several ? '它们' : '它'}。否则：`,
    dateDimension: (label) => `${label}（日期，可按日、周、月、季度、年分组）`,
    groupingCandidateHit: (t, ms) => `「${t}」没有精确匹配任何成员，可能指分组维度：${ms}。`,
    groupingCandidateTail: '可能的分组维度不需要追问：不要就它问用户，它也不妨碍计算已匹配的指标；只按问题本身的要求分组。',
    groupingHit: (t, ms) => `「${t}」是分组维度，不是数字：${ms}。`,
    fieldHit: (t, f, ms) => `「${t}」指的是字段 ${f.label}（对象 "${f.object}"、字段 "${f.name}"）：按这个字段回答，不要反问。在回答中提一句 ${ms} 是基于该字段、口径更窄的已声明指标；不要计算它。`,
    fieldAfterQuestion: (t, f, ms) => `如果用户的回答没能确定「${t}」，就用对象查询工具按字段 ${f.label}（对象 "${f.object}"、字段 "${f.name}"）回答，注明未使用治理指标（非指标口径），并提一句 ${ms} 是基于该字段、口径更窄的已声明指标。`,
    unknownHit: (t) => `「${t}」没有匹配任何指标，也没有可能的候选。`,
    quantity: QUANTITY_TAIL['zh-Hans'],
    fallbackTail: '改用对象查询工具（query_records、aggregate_records）回答，并在回答中注明未使用治理指标（非指标口径）。',
    groupingTail: '只有分组维度还不能回答：问用户想看哪个数字。',
    noNumberTail: '只有当问题本身没有说要看哪个数字时，才改为问用户想看哪个数字。',
    notHereTail: '这些工具只显示你有权读取的内容：如果某项在哪个工具里都找不到，请说你看不到它、它可能对你隐藏，不要说它没有记录。',
    partialTail: '数据集目录不完整（见 warning）：这里没有列出的指标仍可能存在，请在回答中转述该警告。',
    shortNote: '带 `short` 的数据集只列出其指标的名称，维度、说明等都已省略。不带 terms 调用 list_datasets 可得到每个数据集的完整内容。',
    leftCandidateTail: '上面有候选的词，如果就是用户的原话，先问用户指的是哪一个再使用；不要替用户选。',
    leftFallbackTail: '这些词改用对象查询工具（query_records、aggregate_records），并在回答中注明它们未使用治理指标（非指标口径）。',
    source: (ms, ds, dims) => `指标：${ms.join('、')}（数据集：${ds}）${dims.length > 0 ? `；维度：${dims.join('、')}` : ''}`,
    sourceCurrency: (m, c) => `${m}（${c ?? '未设置默认货币'}）`,
    sourceFilter: (f) => `；筛选条件：${f}`,
    sourceWindows: (ws) => `；日期范围：${ws.join('、')}`,
    sourceRange: (start, end) => `${start} 至 ${end}`,
    sourceRestricted: '；仅含你有权查看的记录，可能包括他人的',
  },
  'zh-Hant': {
    sentenceGap: '',
    member: (m) => `${m.label}（資料集：${m.datasetLabel}）`,
    list: (items) => items.join('、'),
    oneHit: (t, m) => `「${t}」只等於一個指標：${m.label}（資料集：${m.datasetLabel}），查詢時 datasetName 為 "${m.datasetName}"、measure 為 "${m.name}"。`,
    oneTail: (n) => (n === 1
      ? '用 query_dataset 按這個指標回答，並引用回傳的 sourceLine 作為來源。'
      : '每個詞是一個獨立的指標：逐一用 query_dataset 計算，並引用每次回傳的 sourceLine 作為來源。'),
    severalHit: (t, ms) => `「${t}」等於多個指標：${ms}。`,
    severalTail: '先問使用者指的是哪一個，列出每一個的名稱、所屬資料集名稱和說明；不要替使用者選，使用者回答前不要計算。',
    candidateHit: (t, ms) => `「${t}」沒有精確符合任何成員，可能指的是：${ms}。`,
    candidateTail: '如果這個詞就是使用者的原話，先問使用者指的是哪一個，列出每一個的名稱、所屬資料集名稱和說明（只有一個時，問是不是它）；不要替使用者選，也不要把它當作符合，使用者回答前不要計算。',
    ownPhraseFirst: '先逐一對照使用者的問題：如果某個詞是你從使用者寫的更長詞組裡截出來的，或是你改寫過的，就不要就它提問，改用使用者原話裡的完整詞組（不是整句問題）再呼叫一次 list_datasets。如果「多少」夾在詞組中間，它前面的動詞也屬於這個詞組：使用者問「公司還欠供應商多少貨款？」，就傳「欠供應商多少貨款」，不要只傳「貨款」；從動詞到「多少」後面的名詞，照原文連成一段，不帶前面的主詞和「還」。如果「多少」後面沒有名詞（「錢」「元」不算），就沒有更長的詞組：使用者問「一共開票了多少？」，「開票」就是使用者的原話，不要再傳一次。',
    groupingCheck: (gs, several) => `再核對問題要按什麼拆分或排名這個數字：這些候選指標只能按以下維度分組：${gs.map((g) => `${g.dimensions.length > 0 ? g.dimensions.join('、') : '無'}（資料集：${g.datasetLabel}）`).join('；')}。如果問題要拆分或排名，而${gs.length > 1 ? '沒有任何一個資料集的維度能涵蓋' : '該資料集的維度不能涵蓋'}問題要求的全部分組口徑，候選指標給不出這個數，就不要就這個詞反問：改用物件查詢工具（query_records、aggregate_records）回答，在回答中註明未使用治理指標（非指標口徑），並提一句有${several ? '這些' : '這個'}已宣告指標、但${several ? '它們' : '它'}不能按該口徑拆分；不要計算${several ? '它們' : '它'}。否則：`,
    dateDimension: (label) => `${label}（日期，可按日、週、月、季度、年分組）`,
    groupingCandidateHit: (t, ms) => `「${t}」沒有精確符合任何成員，可能指分組維度：${ms}。`,
    groupingCandidateTail: '可能的分組維度不需要追問：不要就它問使用者，它也不妨礙計算已符合的指標；只按問題本身的要求分組。',
    groupingHit: (t, ms) => `「${t}」是分組維度，不是數字：${ms}。`,
    fieldHit: (t, f, ms) => `「${t}」指的是欄位 ${f.label}（物件 "${f.object}"、欄位 "${f.name}"）：按這個欄位回答，不要反問。在回答中提一句 ${ms} 是基於該欄位、口徑更窄的已宣告指標；不要計算它。`,
    fieldAfterQuestion: (t, f, ms) => `如果使用者的回答沒能確定「${t}」，就用物件查詢工具按欄位 ${f.label}（物件 "${f.object}"、欄位 "${f.name}"）回答，註明未使用治理指標（非指標口徑），並提一句 ${ms} 是基於該欄位、口徑更窄的已宣告指標。`,
    unknownHit: (t) => `「${t}」沒有符合任何指標，也沒有可能的候選。`,
    quantity: QUANTITY_TAIL['zh-Hant'],
    fallbackTail: '改用物件查詢工具（query_records、aggregate_records）回答，並在回答中註明未使用治理指標（非指標口徑）。',
    groupingTail: '只有分組維度還不能回答：問使用者想看哪個數字。',
    noNumberTail: '只有當問題本身沒有說要看哪個數字時，才改為問使用者想看哪個數字。',
    notHereTail: '這些工具只顯示你有權讀取的內容：如果某項在哪個工具裡都找不到，請說你看不到它、它可能對你隱藏，不要說它沒有記錄。',
    partialTail: '資料集目錄不完整（見 warning）：這裡沒有列出的指標仍可能存在，請在回答中轉述該警告。',
    shortNote: '帶 `short` 的資料集只列出其指標的名稱，維度、說明等都已省略。不帶 terms 呼叫 list_datasets 可取得每個資料集的完整內容。',
    leftCandidateTail: '上面有候選的詞，如果就是使用者的原話，先問使用者指的是哪一個再使用；不要替使用者選。',
    leftFallbackTail: '這些詞改用物件查詢工具（query_records、aggregate_records），並在回答中註明它們未使用治理指標（非指標口徑）。',
    source: (ms, ds, dims) => `指標：${ms.join('、')}（資料集：${ds}）${dims.length > 0 ? `；維度：${dims.join('、')}` : ''}`,
    sourceCurrency: (m, c) => `${m}（${c ?? '未設定預設貨幣'}）`,
    sourceFilter: (f) => `；篩選條件：${f}`,
    sourceWindows: (ws) => `；日期範圍：${ws.join('、')}`,
    sourceRange: (start, end) => `${start} 至 ${end}`,
    sourceRestricted: '；僅含你有權檢視的記錄，可能包括他人的',
  },
  ja: {
    sentenceGap: '',
    member: (m) => `${m.label}（データセット：${m.datasetLabel}）`,
    list: (items) => items.join('、'),
    oneHit: (t, m) => `「${t}」は一つの指標だけに一致します：${m.label}（データセット：${m.datasetLabel}）。クエリでは datasetName "${m.datasetName}"、measure "${m.name}" です。`,
    oneTail: (n) => (n === 1
      ? 'query_dataset でその指標を使って回答し、回答の sourceLine を出典として引用してください。'
      : 'それぞれが別の指標です：一つずつ query_dataset で計算し、各回答の sourceLine を出典として引用してください。'),
    severalHit: (t, ms) => `「${t}」は複数の指標に一致します：${ms}。`,
    severalTail: 'どれを指しているかユーザーに確認し、それぞれの名前、データセット名、説明を示してください。代わりに選ばず、回答があるまで計算しないでください。',
    candidateHit: (t, ms) => `「${t}」はどのメンバーにも完全には一致しません。候補：${ms}。`,
    candidateTail: 'ユーザー自身が書いた語については、どれを指しているかユーザーに確認し、それぞれの名前、データセット名、説明を示してください（候補が一つなら、それで合っているか確認してください）。代わりに選ばず、候補を一致として扱わず、回答があるまで計算しないでください。',
    ownPhraseFirst: 'まず各語を質問と照らし合わせてください。ユーザーが書いたより長い語句から切り出した語や、言い換えた語については確認せず、ユーザーが書いたとおりの語句（質問文全体ではなく）でもう一度だけ list_datasets を呼び出してください。「多少」のような数量を尋ねる語が語句の途中にあるときは、その前の動詞も語句の一部です。「公司还欠供应商多少货款？」なら、「货款」だけではなく「欠供应商多少货款」を送ってください。動詞から「多少」の後の名詞までを、書かれたとおり一続きにし、前にある主語と「还」は含めません。「多少」の後に名詞がなければ（「钱」「元」は数えません）、それより長い語句はありません。「一共开票了多少？」なら、「开票」はユーザー自身が書いた語なので、送り直さないでください。',
    groupingCheck: (gs, several) => `次に、質問がその数値をどう分けるか、どう順位付けするかを確認してください。これらの候補は次のディメンションでしかグループ分けできません：${gs.map((g) => `${g.dimensions.length > 0 ? g.dimensions.join('、') : 'なし'}（データセット：${g.datasetLabel}）`).join('；')}。質問が内訳や順位を求めていて、${gs.length > 1 ? '求められた切り口のすべてを含むデータセットが一つもない' : 'このデータセットのディメンションが求められた切り口のすべてを含んでいない'}場合、候補では答えられないので、その語については確認しないでください。オブジェクトのクエリツール（query_records、aggregate_records）で回答し、管理された指標を使っていないことを回答に明記し、${several ? 'それぞれの候補' : 'その候補'}はその切り口では分けられない定義済みの指標として触れ、計算はしないでください。それ以外の場合：`,
    dateDimension: (label) => `${label}（日付：日・週・月・四半期・年でグループ分けできます）`,
    groupingCandidateHit: (t, ms) => `「${t}」はどのメンバーにも完全には一致しません。グループ分けの候補：${ms}。`,
    groupingCandidateTail: 'グループ分けの候補は確認の対象ではありません。ユーザーに確認せず、一致した指標の計算も止めないでください。グループ分けは質問が求めるとおりにしてください。',
    groupingHit: (t, ms) => `「${t}」は数値ではなくグループ分けです：${ms}。`,
    fieldHit: (t, f, ms) => `「${t}」はフィールド ${f.label}（オブジェクト "${f.object}"、フィールド "${f.name}"）を指しています：確認せず、このフィールドで回答してください。${ms} はこのフィールドに対するより狭い定義の指標として回答で触れ、計算はしないでください。`,
    fieldAfterQuestion: (t, f, ms) => `ユーザーの回答で「${t}」が決まらない場合は、オブジェクトのクエリツールでフィールド ${f.label}（オブジェクト "${f.object}"、フィールド "${f.name}"）から回答し、管理された指標を使っていないことを明記し、${ms} をこのフィールドに対するより狭い定義の指標として触れてください。`,
    unknownHit: (t) => `「${t}」はどの指標にも一致せず、候補もありません。`,
    quantity: QUANTITY_TAIL.ja,
    fallbackTail: 'オブジェクトのクエリツール（query_records、aggregate_records）で回答し、管理された指標を使っていないことを回答に明記してください。',
    groupingTail: 'グループ分けだけでは回答になりません：どの数値を知りたいかユーザーに確認してください。',
    noNumberTail: '質問そのものがどの数値も指していない場合に限り、代わりにどの数値を知りたいかユーザーに確認してください。',
    notHereTail: 'これらのツールが示すのは、あなたが閲覧できる内容だけです。どれにも見当たらないものは、見えず非表示の可能性があると伝え、記録されていないとは言わないでください。',
    partialTail: 'データセットのカタログは不完全です（warning を参照）：ここにない指標が存在する可能性があるため、回答でその警告を伝えてください。',
    shortNote: '`short` が付いたデータセットは指標の名前だけを示し、ディメンションや説明などは省略しています。terms なしで list_datasets を呼び出すと、すべてのデータセットの全項目が返ります。',
    leftCandidateTail: '候補のある上記の語がユーザー自身の書いた語であれば、使う前にどれを指しているかユーザーに確認してください。代わりに選ばないでください。',
    leftFallbackTail: 'これらの語にはオブジェクトのクエリツール（query_records、aggregate_records）を使い、管理された指標を使っていないことを回答に明記してください。',
    source: (ms, ds, dims) => `指標：${ms.join('、')}（データセット：${ds}）${dims.length > 0 ? `；ディメンション：${dims.join('、')}` : ''}`,
    sourceCurrency: (m, c) => `${m}（${c ?? '既定の通貨は未設定'}）`,
    sourceFilter: (f) => `；条件：${f}`,
    sourceWindows: (ws) => `；期間：${ws.join('、')}`,
    sourceRange: (start, end) => `${start} から ${end} まで`,
    sourceRestricted: '；あなたが閲覧できるレコードのみ（他の人のレコードを含む場合あり）',
  },
};

/** The languages {@link COPY} writes, in its key order. */
const NEXT_STEP_LOCALES = Object.keys(COPY) as NextStepLocale[];

/**
 * The language a sentence is written in for an ordered list of candidate codes
 * (the request's locale, then the workspace default): the first that names a
 * language this file writes, else `en`. The shared picker
 * (`pickSentenceLocale`, `@objectstack/core`), so every sentence in a tool's
 * result reads the caller's locale the same way.
 */
export function datasetToolSentenceLocale(locales: readonly (string | undefined)[]): NextStepLocale {
  return pickSentenceLocale(locales, NEXT_STEP_LOCALES);
}

/**
 * The decisions in reporting order: the first a term is in is the case
 * `nextStep` reports (the precedence above). `list_datasets`' description names
 * this order from this constant, and the MCP `initialize` rule is pinned to it,
 * so the order a client is told is the order the executor applies.
 */
export const DATASET_NEXT_STEP_PRECEDENCE: readonly DatasetNextStepDecision[] = Object.freeze([
  'several_measures',
  'one_measure',
  'candidates_only',
  'no_measure',
]);

interface TermReading {
  readonly term: string;
  readonly decision: DatasetNextStepDecision;
  readonly measures: readonly NamedMember[];
  readonly dimensions: readonly NamedMember[];
  readonly candidates: readonly NamedMember[];
  /** [the grouping note of 2026-12-03] The measures among `candidates`: the readings of the number. */
  readonly measureCandidates: readonly NamedMember[];
  /**
   * A `candidates_only` reading whose candidates are all dimensions: a
   * possible grouping, offered and never asked about. `false` for any other
   * decision, and for a term with a measure among its candidates.
   */
  readonly groupingOnly: boolean;
  /** A `candidates_only` reading with a measure among its candidates: the word is asked about. */
  readonly asks: boolean;
  /**
   * [ADR-0149 D3, note of 2026-12-01] The field the word names, through the
   * filtered measures taken out of its candidates; `undefined` for any other
   * word.
   */
  readonly field?: NamedField;
}

/**
 * An unknown word: it equals no measure and no dimension and has no candidate,
 * so it takes the labelled fallback to the object query tools (D3 rule 4). A
 * word left with no candidate by the field take-out is one, its fallback
 * reading the field it names.
 */
const fallsBack = (r: TermReading): boolean => r.decision === 'no_measure' && r.dimensions.length === 0;

/**
 * [note of 2026-12-01] A `candidates_only` word whose field answers it and
 * whose candidates left are all dimensions: answered from the field, its
 * dimensions offered as a possible grouping, nothing asked.
 */
const fieldWithGroupings = (r: TermReading): boolean => r.decision === 'candidates_only' && !r.asks && r.field !== undefined;

/** The member a `kind.name` pointer names in `entry`, as the entry lists it, or `undefined`. */
function memberOf(entry: DatasetToolCatalogEntry, pointer: string): (NamedMember & { kind: string }) | undefined {
  const dot = pointer.indexOf('.');
  const kind = pointer.slice(0, dot);
  const name = pointer.slice(dot + 1);
  const list = kind === 'measures' ? entry.measures : kind === 'dimensions' ? entry.dimensions : undefined;
  const member = list?.find((m) => m.name === name);
  if (!member) return undefined;
  return { kind, label: member.label, datasetLabel: entry.label, datasetName: entry.name, name: member.name };
}

/** How one term reads in this answer ({@link composeDatasetNextStep}). */
function readTerm(
  term: string,
  datasets: readonly DatasetToolCatalogEntry[],
  candidates: readonly DatasetTermCandidate[],
  namedFields: readonly DatasetTermNamedField[],
): TermReading {
  const measures: NamedMember[] = [];
  const dimensions: NamedMember[] = [];
  datasets.forEach((entry) => {
    // A term sent twice repeats its entries in `matches`: one member counts once.
    const seen = new Set<string>();
    for (const match of entry.matches ?? []) {
      if (match.term !== term || seen.has(match.member)) continue;
      seen.add(match.member);
      const member = memberOf(entry, match.member);
      if (member?.kind === 'measures') measures.push(member);
      else if (member?.kind === 'dimensions') dimensions.push(member);
    }
  });
  const offered: (NamedMember & { kind: string })[] = [];
  for (const candidate of candidates) {
    if (candidate.term !== term) continue;
    // A candidate points at a member the same answer lists (the shape's invariant).
    for (const entry of datasets) {
      if (entry.name !== candidate.dataset) continue;
      const member = memberOf(entry, candidate.member);
      if (member) {
        offered.push(member);
        break;
      }
    }
  }
  const decision: DatasetNextStepDecision = measures.length === 1
    ? 'one_measure'
    : measures.length > 1
      ? 'several_measures'
      : offered.length > 0
        ? 'candidates_only'
        : 'no_measure';
  const named = namedFields.find((f) => f.term === term);
  const field = named === undefined ? undefined : namedFieldOf(named, datasets);
  const allDimensions = offered.every((m) => m.kind === 'dimensions');
  const groupingOnly = decision === 'candidates_only' && allDimensions && field === undefined;
  const asks = decision === 'candidates_only' && !allDimensions;
  const measureCandidates = offered.filter((m) => m.kind === 'measures');
  return { term, decision, measures, dimensions, candidates: offered, measureCandidates, groupingOnly, asks, ...(field ? { field } : {}) };
}

/**
 * The field a word names, with the measures taken out as the answer lists
 * them; `undefined` when none of them is listed (the finder only takes out a
 * listed measure, so that is never the case on a served answer).
 */
function namedFieldOf(named: DatasetTermNamedField, datasets: readonly DatasetToolCatalogEntry[]): NamedField | undefined {
  const measures: NamedMember[] = [];
  for (const pointer of named.measures) {
    const entry = datasets.find((d) => d.name === pointer.dataset);
    const member = entry ? memberOf(entry, pointer.member) : undefined;
    if (member) measures.push(member);
  }
  if (measures.length === 0) return undefined;
  return { label: named.label ?? named.field, object: named.object, name: named.field, measures };
}

/**
 * [ADR-0149 D3, the grouping note of 2026-12-03] The sentence that says what
 * the measures offered to the words asked about can be grouped by, or none.
 * One entry per dataset of a measure candidate of `asked`, datasets in
 * listing order, each with the dimensions its entry lists: a label, and a
 * date dimension with its calendar grains. Read off the served answer alone,
 * so a dimension the caller was not admitted to is never named. A `partial`
 * answer gets no sentence: its catalogue may be missing a dimension the
 * caller can group by.
 */
function groupingSentences(
  asked: readonly TermReading[],
  datasets: readonly DatasetToolCatalogEntry[],
  partial: boolean,
  copy: DatasetToolCopy,
): string[] {
  if (partial) return [];
  const offered = new Set(asked.flatMap((r) => r.measureCandidates.map((m) => `${m.datasetName}\u0000${m.name}`)));
  const offeredIn = new Set(asked.flatMap((r) => r.measureCandidates.map((m) => m.datasetName)));
  const groupings = datasets
    .filter((entry) => offeredIn.has(entry.name))
    .map((entry) => ({
      datasetLabel: entry.label,
      dimensions: entry.dimensions.map((d) => (d.type === 'time' ? copy.dateDimension(d.label) : d.label)),
    }));
  return [copy.groupingCheck(groupings, offered.size > 1)];
}

/**
 * The words among `readings` whose candidates are all dimensions, each offered
 * as a possible grouping, then the one sentence saying that is no question and
 * no stop for a matched measure; nothing when there is none.
 */
function groupingCandidateSentences(
  readings: readonly TermReading[],
  copy: DatasetToolCopy,
  members: (ms: readonly NamedMember[]) => string,
): string[] {
  // [note of 2026-12-01] A word answered by its field offers its dimensions the same way.
  const groupings = readings.filter((r) => r.groupingOnly || fieldWithGroupings(r));
  if (groupings.length === 0) return [];
  return [...groupings.map((r) => copy.groupingCandidateHit(r.term, members(r.candidates))), copy.groupingCandidateTail];
}

/**
 * The sentences naming the words the reported case leaves out (seat ruling B,
 * extended to `candidates_only`): under `one_measure` a word with a measure
 * among its candidates with those candidates and the ask-first instruction,
 * and a word whose candidates are all dimensions as a possible grouping, never
 * asked about; under `one_measure` and `candidates_only` an unknown word with
 * its labelled fallback, and a word that equals only a dimension as that
 * grouping. A `no_measure` word is never the reported case here, so every
 * `no_measure` reading is a left-out word.
 */
function leftOutSentences(
  decision: DatasetNextStepDecision,
  readings: readonly TermReading[],
  datasets: readonly DatasetToolCatalogEntry[],
  partial: boolean,
  copy: DatasetToolCopy,
  members: (ms: readonly NamedMember[]) => string,
): string[] {
  const sentences: string[] = [];
  const leftOut = readings.filter((r) => r.decision === 'candidates_only' && r.decision !== decision);
  const asked = leftOut.filter((r) => r.asks);
  for (const r of asked) sentences.push(copy.candidateHit(r.term, members(r.candidates)));
  if (asked.length > 0) sentences.push(copy.ownPhraseFirst, ...groupingSentences(asked, datasets, partial, copy), copy.leftCandidateTail);
  for (const r of asked) if (r.field) sentences.push(copy.fieldAfterQuestion(r.term, r.field, members(r.field.measures)));
  sentences.push(...groupingCandidateSentences(leftOut, copy, members));
  // An unknown word, and [note of 2026-12-01] a word its field answers: the labelled fallback.
  const unknown = readings.filter((r) => fallsBack(r) || (leftOut.includes(r) && fieldWithGroupings(r)));
  for (const r of unknown) sentences.push(r.field ? copy.fieldHit(r.term, r.field, members(r.field.measures)) : copy.unknownHit(r.term));
  if (unknown.length > 0) sentences.push(...quantityFallback(copy.quantity, unknown.filter((r) => !r.field).map((r) => r.term), copy.leftFallbackTail));
  for (const r of readings) {
    if (r.decision === 'no_measure' && r.dimensions.length > 0) sentences.push(copy.groupingHit(r.term, members(r.dimensions)));
  }
  return sentences;
}

/** What {@link composeDatasetNextStep} reads: the answer `list_datasets` is about to serve, and the caller's locales. */
export interface DatasetNextStepSource {
  /** The caller's terms, as sent. */
  readonly terms: readonly string[];
  /** The answer's catalogue entries, each with its `matches`. */
  readonly datasets: readonly DatasetToolCatalogEntry[];
  /** The answer's `candidates`. */
  readonly candidates: readonly DatasetTermCandidate[];
  /**
   * [ADR-0149 D3, note of 2026-12-01] The terms answered by the field the
   * filtered measures taken out of their candidates aggregate, as the
   * candidate finder reported them. Absent: none.
   */
  readonly namedFields?: readonly DatasetTermNamedField[];
  /** The answer is `partial: true`. */
  readonly partial: boolean;
  /** The request's locale, then the workspace default. */
  readonly locales: readonly (string | undefined)[];
}

/**
 * [ADR-0149 M1 note] `list_datasets`' `nextStep` for the answer it is about to
 * serve: the case the precedence above reports, every term sent that is in it,
 * and the sentence. `undefined` when no term was sent. Reads nothing but
 * `source`: the served answer, and [ADR-0149 D3, note of 2026-12-01] the
 * `namedFields` the candidate finder reported for it (a field a term names is
 * in no entry of the answer; the measures taken out are).
 */
export function composeDatasetNextStep(source: DatasetNextStepSource): DatasetNextStep | undefined {
  const unique = [...new Set(source.terms)];
  if (unique.length === 0) return undefined;
  const readings = unique.map((term) => readTerm(term, source.datasets, source.candidates, source.namedFields ?? []));
  // [note of 2026-12-01] A word answered by its field is a word for the thing
  // measured: the unconditional "which number is meant" (rule 5,
  // `groupingTail`) is not written on its account. The conditional sentence
  // of the note of 2026-11-24 (`noNumberTail`) is: that note applies beside it
  // as written, and the client, which read the question, judges it.
  const numberNamed = readings.some((r) => r.field !== undefined && !r.asks);
  const decision = DATASET_NEXT_STEP_PRECEDENCE.find((d) => readings.some((r) => r.decision === d))!;
  const reported = readings.filter((r) => r.decision === decision);
  const copy = COPY[datasetToolSentenceLocale(source.locales)];
  const members = (ms: readonly NamedMember[]) => copy.list(ms.map(copy.member));

  const sentences: string[] = [];
  switch (decision) {
    case 'one_measure': {
      for (const r of reported) sentences.push(copy.oneHit(r.term, r.measures[0]));
      // Two words that equal the same measure are one metric, not two.
      const metrics = new Set(reported.map((r) => `${r.measures[0].datasetName}.${r.measures[0].name}`));
      sentences.push(copy.oneTail(metrics.size));
      sentences.push(...leftOutSentences(decision, readings, source.datasets, source.partial, copy, members));
      break;
    }
    case 'several_measures':
      for (const r of reported) sentences.push(copy.severalHit(r.term, members(r.measures)));
      sentences.push(copy.severalTail);
      break;
    case 'candidates_only': {
      // A word with a measure among its candidates is asked about; a word
      // whose candidates are all dimensions is offered as a grouping, and
      // when every word sent is a grouping the note asks which number is
      // meant, as a grouping word does (D3 rule 5). An unknown word beside
      // it falls back instead (rule 4), and the question is left to the one
      // case the client can see: a question that names no number.
      const asked = reported.filter((r) => r.asks);
      const beside = readings.some(fallsBack);
      for (const r of asked) sentences.push(copy.candidateHit(r.term, members(r.candidates)));
      // [the grouping note of 2026-12-03] Before the question: what the readings can be grouped by.
      if (asked.length > 0) sentences.push(copy.ownPhraseFirst, ...groupingSentences(asked, source.datasets, source.partial, copy), copy.candidateTail);
      for (const r of asked) if (r.field) sentences.push(copy.fieldAfterQuestion(r.term, r.field, members(r.field.measures)));
      // [note of 2026-12-01] A word its field answers, its dimensions left: the field, labelled, then the groupings.
      const fielded = reported.filter(fieldWithGroupings);
      for (const r of fielded) sentences.push(copy.fieldHit(r.term, r.field!, members(r.field!.measures)));
      if (fielded.length > 0) sentences.push(copy.fallbackTail);
      sentences.push(...groupingCandidateSentences(reported, copy, members));
      if (asked.length === 0 && !beside && !numberNamed) sentences.push(copy.groupingTail);
      sentences.push(...leftOutSentences(decision, readings, source.datasets, source.partial, copy, members));
      if (asked.length === 0 && beside) sentences.push(copy.noNumberTail);
      break;
    }
    case 'no_measure': {
      for (const r of reported) {
        sentences.push(r.dimensions.length > 0
          ? copy.groupingHit(r.term, members(r.dimensions))
          // [note of 2026-12-01] The field the word names, and the measures mentioned.
          : r.field ? copy.fieldHit(r.term, r.field, members(r.field.measures)) : copy.unknownHit(r.term));
      }
      // An unknown word falls back (D3 rule 4), grouping word beside it or
      // not; only when every word is a grouping does the note ask outright
      // which number is meant (rule 5). Beside a grouping, the fallback is
      // followed by that question as a condition the client judges.
      if (!reported.some(fallsBack)) sentences.push(copy.groupingTail);
      else {
        sentences.push(...quantityFallback(copy.quantity, reported.filter((r) => fallsBack(r) && !r.field).map((r) => r.term), copy.fallbackTail));
        if (reported.some((r) => fallsBack(r) && !r.field)) sentences.push(copy.notHereTail);
        if (reported.some((r) => r.dimensions.length > 0)) sentences.push(copy.noNumberTail);
      }
      break;
    }
  }
  if (source.partial) sentences.push(copy.partialTail);
  return { decision, terms: reported.map((r) => r.term), note: sentences.join(copy.sentenceGap) };
}

/** `list_datasets`' `shortNote`, in the language its `nextStep` is written in. */
export function datasetShortNote(locales: readonly (string | undefined)[]): string {
  return COPY[datasetToolSentenceLocale(locales)].shortNote;
}

/**
 * [#42678] The longest `sourceLine` a filter may bring it to, the object
 * tools' budget for the same line (`SOURCE_LINE_MAX`, `@objectstack/mcp`). Only
 * the filter is shortened to keep to it; everything else the line states is
 * written whole, as it is without a filter.
 */
const FILTERED_SOURCE_LINE_MAX = 280;

/**
 * [ADR-0149 M1 note] `query_dataset`'s `sourceLine`: the answer's
 * `provenance` as one line to cite — each measure's label and the dataset's
 * label, then each grouping's label, then the date windows, then the caller's
 * own runtime filter, then the row restriction — in the caller's language.
 * Composed after the query ran, from `provenance` alone, which names only the
 * members the selection asked for and the service answered, and the labels the
 * fields of the runtime filter may be shown by (`filterFields`).
 *
 * [#42678] The filter is the caller's own condition as compact JSON, the form
 * the object tools' source line writes: operators, numbers and relative-date
 * tokens exactly as sent. A field name is shown by its label in `filterFields`
 * and, [#45042], a select value by its label in that entry's `options`, both in
 * the caller's language. No filter, or an empty one, leaves the line as it was.
 * A filter too long for the line is cut and ends in `…`;
 * `provenance.runtimeFilter` carries it whole, as sent.
 *
 * [#42678] A window is written by its dimension's label and its bounds, preset
 * name or date tokens as sent, like the filter's. The row restriction is stated
 * when one applied to this caller's answer or cannot be ruled out
 * (`dataset-row-restriction.ts`): two callers with different totals are then
 * cited by two lines, and a caller known to be unrestricted is not told the
 * figure is partial. Both, and the filter's labels, are read off `provenance`,
 * the block the in-product chat draws, so the line and the block state one thing.
 *
 * [#47750] `currencies` holds the currency of each measure that is an amount,
 * by the measure's name, written beside its label; `null` there says that the
 * organization has set no default currency. A measure it does not hold (a
 * count, a percentage) is written by its label alone.
 */
export function composeDatasetSourceLine(
  provenance: DatasetProvenance,
  locales: readonly (string | undefined)[],
  currencies: ReadonlyMap<string, string | null> = new Map(),
): string {
  const copy = COPY[datasetToolSentenceLocale(locales)];
  const windows = (provenance.dateRanges ?? []).map(({ label, dateRange }) => (
    `${label} ${typeof dateRange === 'string' ? dateRange : copy.sourceRange(dateRange[0], dateRange[1])}`
  ));
  const line = copy.source(
    provenance.measures.map(({ name, label }) => {
      const currency = currencies.get(name);
      return currency === undefined ? label : copy.sourceCurrency(label, currency);
    }),
    provenance.dataset.label,
    (provenance.dimensions ?? []).map((d) => d.label),
  ) + (windows.length > 0 ? copy.sourceWindows(windows) : '');
  const close = provenance.scope === 'visible_to_you' ? copy.sourceRestricted : '';
  const filter = provenance.runtimeFilter;
  if (!isPlainRecord(filter) || Object.keys(filter).length === 0) return line + close;
  const fields = new Map((provenance.filterFields ?? []).map((field) => [field.name, field]));
  const text = JSON.stringify(withFilterLabels(filter, fields));
  const room = FILTERED_SOURCE_LINE_MAX - Array.from(line + copy.sourceFilter('') + close).length;
  return line + copy.sourceFilter(cutText(text, room)) + close;
}

/** `text` in at most `max` code points, a cut one ending in `…`; never less than that mark. */
function cutText(text: string, max: number): string {
  const chars = Array.from(text);
  return chars.length <= max ? text : `${chars.slice(0, Math.max(0, max - 1)).join('')}…`;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/** The field names a filter's conditions are keyed by, through `$and` / `$or` / `$not`. */
export function filterFieldNames(filter: unknown): string[] {
  if (Array.isArray(filter)) return filter.flatMap(filterFieldNames);
  if (!isPlainRecord(filter)) return [];
  return Object.entries(filter).flatMap(([key, value]) => (key.startsWith('$') ? filterFieldNames(value) : [key]));
}

/**
 * [#45042] The operators whose comparand is a whole stored value, or a list of
 * them, on every field: the ones an option's value can stand in. The bound of a
 * range is no option. The in-product chat labels a value under the same
 * operators, these and {@link MEMBER_OPERATORS} (`AnswerSource.tsx`,
 * `@object-ui/plugin-chatbot`).
 */
const STORED_VALUE_OPERATORS: ReadonlySet<string> = new Set(['$eq', '$ne', '$in', '$nin']);

/**
 * [#45369] The operators that ask for one member of the list on a field that
 * stores several values, so their comparand is a whole stored value there. On
 * any other field it is a piece of text, and no option.
 */
const MEMBER_OPERATORS: ReadonlySet<string> = new Set(['$contains', '$notContains']);

/**
 * [#45042] The stored values `filter` compares each field with, by the field's
 * key, through `$and` / `$or` / `$not`. A condition nested on a related record
 * compares fields of that record, so it gives its outer key none.
 *
 * [#45369] `multiValue` names the fields that store a list of values: the one
 * place that decides what a {@link MEMBER_OPERATORS} comparand is. On any other
 * field it is text, and a value the filter also looks for as text there is left
 * out: a reader of `provenance` is told the value and not under which operator,
 * and would show the text by the option's label.
 */
export function filterStoredValues(filter: unknown, multiValue: ReadonlySet<string> = new Set()): Map<string, Set<unknown>> {
  const found = new Map<string, Set<unknown>>();
  const texts: Array<readonly [string, unknown]> = [];
  const walk = (node: unknown): void => {
    if (Array.isArray(node)) node.forEach(walk);
    if (!isPlainRecord(node)) return;
    for (const [key, comparand] of Object.entries(node)) {
      if (key.startsWith('$')) {
        walk(comparand);
        continue;
      }
      const values = isPlainRecord(comparand)
        ? Object.entries(comparand).flatMap(([op, value]) => {
          if (MEMBER_OPERATORS.has(op) && !multiValue.has(key)) texts.push([key, value]);
          else if (STORED_VALUE_OPERATORS.has(op) || MEMBER_OPERATORS.has(op)) return value;
          return [];
        })
        : [comparand];
      found.set(key, new Set([...(found.get(key) ?? []), ...values]));
    }
  };
  walk(filter);
  const isText = (key: string, value: unknown): boolean => texts.some(([field, text]) => field === key && text === value);
  return new Map([...found].map(([key, values]) => [key, new Set([...values].filter((value) => !isText(key, value)))]));
}

type FilterField = NonNullable<DatasetProvenance['filterFields']>[number];

/**
 * `filter` with each condition's field written by its label and, [#45042], each
 * select value by its option's. Any other value is left as sent.
 */
function withFilterLabels(filter: unknown, fields: ReadonlyMap<string, FilterField>): unknown {
  if (Array.isArray(filter)) return filter.map((item) => withFilterLabels(item, fields));
  if (!isPlainRecord(filter)) return filter;
  return Object.fromEntries(Object.entries(filter).map(([key, value]) => {
    if (key.startsWith('$')) return [key, withFilterLabels(value, fields)];
    const field = fields.get(key);
    return field ? [field.label, withOptionLabels(value, field)] : [key, value];
  }));
}

/**
 * One condition's comparand with each stored value written by its option's
 * label. A listed option is a stored value wherever the filter names it, under
 * {@link MEMBER_OPERATORS} too ({@link filterStoredValues}).
 */
function withOptionLabels(comparand: unknown, { options }: FilterField): unknown {
  if (options === undefined) return comparand;
  const show = (value: unknown): unknown => options.find((o) => o.value === value)?.label ?? value;
  if (!isPlainRecord(comparand)) return show(comparand);
  return Object.fromEntries(Object.entries(comparand).map(([op, value]) => {
    if (!STORED_VALUE_OPERATORS.has(op) && !MEMBER_OPERATORS.has(op)) return [op, value];
    return [op, Array.isArray(value) ? value.map(show) : show(value)];
  }));
}
