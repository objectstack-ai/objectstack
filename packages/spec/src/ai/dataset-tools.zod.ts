// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { z } from 'zod';
import { lazySchema } from '../shared/lazy-schema';
import { strictObject } from '../shared/strict-object';
import { AnalyticsDateRangeSchema, DimensionType } from '../data/analytics.zod';
import { FilterConditionSchema } from '../data/filter.zod';
import { AggregationFunction } from '../data/query.zod';
import { DatasetMeasurePolarity } from '../ui/dataset.zod';
import { AnalyticsResultResponseSchema, DatasetSelectionSchema } from '../api/analytics.zod';
import { ObjectQuerySourceSchema } from './object-query-source.zod';

/**
 * Dataset AI tools — the inputs and outputs of `list_datasets` and
 * `query_dataset` (ADR-0149 D2).
 *
 * The two tools give an AI the business semantic layer a person already reads
 * through dashboards and reports: `list_datasets` returns the catalogue (the
 * datasets the caller may query, their dimensions and measures, each member's
 * business vocabulary, which of the caller's words matched which member, and,
 * for a word that matched nothing, the members offered as `candidates`; with
 * them `nextStep`, which case of the selection rule those words are in, and a
 * `short` entry in place of the members of a dataset the words lead to nothing
 * in),
 * and `query_dataset` runs a `DatasetSelection` against one saved dataset and
 * answers rows plus a `provenance` block naming the dataset and the measures
 * used, with `sourceLine`, that source as one finished line. The shapes are
 * declared here once and projected to the JSON Schema an
 * `AIToolDefinition` carries ({@link getDatasetToolJsonSchemas}), so the MCP
 * registration and the product AI's registration read one definition.
 *
 * `query_dataset`'s `selection` is `DatasetSelectionSchema` BY REFERENCE, the
 * body `POST /api/v1/analytics/dataset/query` takes under the same key: the AI
 * has no private dialect, and the selection's own aliases and guidance apply
 * inside it. Only a saved dataset is addressed, by `datasetName`: there is no
 * inline `dataset` and no `previewDrafts` on this tool, because an AI that could
 * author a dataset inline could author its own 口径.
 *
 * Only the shapes are spec. The executor, the catalogue builder with its
 * admission and member withholding, the term matcher, the rule that finds a
 * zero-match term's candidates and the row cap
 * (`selection.limit` held to the bridge's `maxQueryLimit`) belong to
 * `@objectstack/service-analytics` (card #31589); the MCP registration under
 * `data:read` to `@objectstack/mcp` (card #31590). The tool descriptions, which
 * carry the ADR-0149 D3 selection rule to the model, are written by the
 * executor: AI guidance text does not enter the spec (ADR-0149 M1, ruled A).
 * The two sentences an answer carries, `nextStep.note` and `sourceLine`, are
 * the executor's in the same way (card #34919): the spec declares a string
 * slot for each and fixes no wording (the amendment note under M1).
 */

/** The `list_datasets` tool name, in the `list_objects` family's spelling. */
export const LIST_DATASETS_TOOL_NAME = 'list_datasets';
/** The `query_dataset` tool name, in the `query_records` family's spelling. */
export const QUERY_DATASET_TOOL_NAME = 'query_dataset';

const BORN_CLOSED = 'Declared closed from its first day: an unrecognized key is refused, never dropped.';

// ==========================================
// 1. list_datasets
// ==========================================

/**
 * `list_datasets` input. One optional member: the candidate words the caller
 * lifted from the question. Without it the whole catalogue is returned.
 */
export const ListDatasetsInputSchema = lazySchema(() => strictObject(
  {
    surface: 'the `list_datasets` input',
    history: BORN_CLOSED,
    aliases: {
      query: 'terms',
      q: 'terms',
      keywords: 'terms',
      search: 'terms',
    },
  },
  {
    terms: z.array(z.string().min(1)).optional().describe(
      'Candidate business words lifted from the question (e.g. ["营收", "销售阶段"]). Each is compared, after '
      + 'normalization (`normalizeDatasetTerm`), with every listed member\'s name, label and synonyms, and each hit '
      + 'is reported on its dataset\'s `matches`. Omit it to list the whole catalogue.',
    ),
  },
));

/**
 * Which of a member's words a term matched. `label` covers every locale of an
 * inline label map; `synonym` any of the member's `synonyms`.
 */
export const DatasetTermMatchedOn = z.enum(['name', 'label', 'synonym']);

/**
 * One term that matched one member of a listed dataset. What a match is, both
 * comparisons of it, is stated once: the `matches` describe of
 * {@link DatasetToolCatalogEntrySchema}. "Equals" and "matched", said of a term
 * and a member anywhere in this file, mean that.
 */
export const DatasetTermMatchSchema = lazySchema(() => z.object({
  term: z.string().describe('The caller\'s term, as sent in `terms`'),
  member: z.string().regex(/^(dimensions|measures)\.[a-z][a-z0-9_]*$/).describe(
    'The member the term matched, as `measures.<name>` or `dimensions.<name>`',
  ),
  matchedOn: DatasetTermMatchedOn.describe(
    'Which of the member\'s words the term equals, in either comparison `matches` describes: its `name`, its '
    + '`label` (any locale) or one of its `synonyms`',
  ),
}));

/**
 * How many candidates `list_datasets` lists for one term, at most
 * ({@link ListDatasetsOutputSchema}'s `candidates`).
 *
 * Exported so the executor that fills the list and a client that reads it use
 * the one number. Declared ahead of the schema on purpose: under
 * `OS_EAGER_SCHEMAS=1` (`gen:schema`) the factory runs at module evaluation.
 */
export const LIST_DATASETS_MAX_CANDIDATES_PER_TERM = 5;

/**
 * One member offered as a possible reading of a term that matched nothing: an
 * entry of {@link ListDatasetsOutputSchema}'s `candidates` (ADR-0149 D3, the
 * amendment note under its rules).
 *
 * A candidate is NOT a match. A match ({@link DatasetTermMatchSchema}) says
 * the term equals one of the member's words, in one of the two comparisons the
 * `matches` describe states, and D3 rule 2 lets one match win. A candidate
 * says only that the platform offers the member as a possible reading; what
 * counts as a match is unchanged, and a term has candidates only when it has
 * no match anywhere in the answer.
 *
 * What a term's candidates are offered for is read from all of them together
 * (ADR-0149 D3, the amendment note of 2026-11-19). A term with a measure
 * among its candidates is offered them for a clarifying question. A term
 * whose candidates are all dimensions is offered them as a possible grouping,
 * not for a question, and does not stop a matched measure. Both are the same
 * shape: the kind is the `measures.` or `dimensions.` prefix of `member`.
 *
 * A measure that carries a `filter` and whose aggregated field the term names
 * (the term equals, or is inside, that field's label or its name, as written
 * or with 多少 and 的 left out of both) is not offered for the term
 * (ADR-0149 D3, the amendment note of 2026-12-01): the field answers the term
 * under rule 4's labelled fallback, the measure is mentioned as a narrower
 * declared metric, and `nextStep.note` names the field. Its dataset's entry still lists it. Which labels are tested, and the
 * cases the note leaves to today's question, are the executor's account.
 *
 * A term with a measure among its candidates is owed no question when the
 * question groups its number and no one of those measures' datasets carries
 * everything it groups by (ADR-0149 D3, the grouping note of 2026-12-03): the records
 * answer under rule 4's labelled fallback, and each such measure is mentioned
 * as a declared metric that cannot be split that way. The term's candidates
 * are listed as before. Whether the condition holds is the client's to judge,
 * on a complete answer: there `nextStep.note` names the dimensions it is
 * judged on, before the question it writes about such a term. On a
 * `partial: true` answer a dimension may be missing from the listing, the
 * note names none, and the term is asked about as before.
 *
 * The entry is a pointer, `{ term, dataset, member }`, and carries no
 * `matchedOn`: that key states a match, which a candidate is not. It
 * carries no word the term was found near either. D3 rule 1 lets a substring,
 * a stem or an embedding neighbour be offered, an embedding neighbour is near
 * no single word of the member, and the rule that finds candidates is the
 * executor's, so the shape does not presume it. The label, dataset label and
 * description a clarifying question lists (D3 rule 3) are read from the
 * `datasets` entry the pointer names, in the same answer.
 *
 * `member` is {@link DatasetTermMatchSchema}'s `member` BY REFERENCE under its
 * own description: one member-reference format, declared once.
 */
export const DatasetTermCandidateSchema = lazySchema(() => z.object({
  term: z.string().describe(
    'The caller\'s term, as sent in `terms`: one that matched no member of any listed dataset',
  ),
  dataset: z.string().describe(
    'The dataset the offered member belongs to, by name: an entry of `datasets` in the same answer, and what '
    + '`query_dataset` takes as `datasetName`',
  ),
  member: DatasetTermMatchSchema.shape.member.describe(
    'The member offered, as `measures.<name>` or `dimensions.<name>`: a member that dataset\'s entry lists. The '
    + 'term does not match it, as `matches` describes a match',
  ),
}));

/**
 * Which case of the ADR-0149 D3 selection rule a term is in: the `decision`
 * of {@link DatasetNextStepSchema}.
 *
 * D3 selects a MEASURE, so the values count measures. A term that equals a
 * dimension and no measure is in `no_measure`: a grouping is not a number
 * (rule 5). "Equals" is a match in either comparison the `matches` describe of
 * {@link DatasetToolCatalogEntrySchema} states.
 *
 * - `one_measure`: the term equals exactly one measure (rule 2).
 * - `several_measures`: it equals more than one measure, in one dataset or in
 *   several (rule 3).
 * - `candidates_only`: it matched no member and has entries in `candidates`
 *   (the amendment note under the rules).
 * - `no_measure`: it equals no measure and has no entry in `candidates`
 *   (rule 4).
 *
 * The set is closed: a value outside it does not parse, and a fifth case is a
 * change to this enum, never a free string.
 *
 * Each value names what the platform FOUND, in the words of the members it
 * found it in, and none names what a reader then does. What follows from a
 * case is D3's to say, and the text that carries it to a model is the
 * executor's (M1). Were the rule for a case re-ruled (M2 names its own
 * revisits), the four findings would still be these four.
 */
export const DatasetNextStepDecision = z.enum(['one_measure', 'several_measures', 'candidates_only', 'no_measure']);

/**
 * `list_datasets`' reading of the caller's terms under the ADR-0149 D3
 * selection rule: {@link ListDatasetsOutputSchema}'s `nextStep` (ADR-0149 M1,
 * the amendment note under it).
 *
 * Three members: the case (`decision`), the terms it is about (`terms`) and
 * the case in words (`note`).
 *
 * It holds NO member list. The members a decision rests on are already in the
 * answer: a match is an entry of a dataset's `matches`
 * ({@link DatasetTermMatchSchema}), a candidate is an entry of `candidates`
 * ({@link DatasetTermCandidateSchema}), and both carry the caller's `term`.
 * `terms` is that same key, so the reference is by term and no
 * `{ dataset, member }` pointer is declared a second time: an answer has one
 * list of candidates, and `nextStep` holds no second one that could disagree
 * with it.
 *
 * The caller's terms can be in different cases (one equals a measure, another
 * has only candidates). An answer still carries one `nextStep`, and it reports
 * one case. Which case is reported when the terms are in several, the
 * precedence among the cases, is the executor's: card #34919 fixes and
 * documents it, and the spec declares no order. `terms` says which of the
 * terms sent the reported case covers.
 *
 * What a schema cannot refuse is the executor's to hold, as it is for
 * `candidates`: that `decision` is the case the named terms are in, and that
 * every term named was sent.
 */
export const DatasetNextStepSchema = lazySchema(() => z.object({
  decision: DatasetNextStepDecision.describe(
    'Which case of the ADR-0149 D3 selection rule each term in `terms` is in, computed by the platform from this '
    + 'answer\'s `matches` and `candidates`. `one_measure`: the term equals exactly one measure. '
    + '`several_measures`: it equals more than one measure, in one dataset or in several. `candidates_only`: it '
    + 'matched no member and has entries in `candidates`. `no_measure`: it equals no measure and has no entry in '
    + '`candidates`. A term equals a member when `matches` lists it there. '
    + 'A dimension the term equals is not counted',
  ),
  terms: z.array(z.string()).min(1).describe(
    'The caller\'s terms the decision is about, each as sent in the tool\'s `terms` input. This is the reference to '
    + 'the members the decision rests on, which `nextStep` does not list: they are the entries carrying one of '
    + 'these terms in the same answer, in a dataset\'s `matches` (those whose `member` is a measure) for '
    + '`one_measure` and `several_measures`, and in `candidates` for `candidates_only`. `no_measure` rests on no '
    + 'member',
  ),
  note: z.string().min(1).describe(
    'The decision in words: finished text in the caller\'s locale, composed by the tool from this answer and never '
    + 'typed by the model. Besides this answer\'s members it may name, for a term, the field that term names '
    + 'which a filtered measure listed here aggregates and which answers it (ADR-0149 D3, the note of 2026-12-01). '
    + 'On a complete answer, before the question it writes about a term with a measure among its candidates, it names '
    + 'the dimensions of those measures\' datasets, each a dimension this answer lists; on a `partial: true` answer it '
    + 'names none (ADR-0149 D3, the grouping note of 2026-12-03). The '
    + 'wording is the executor\'s; the schema declares the slot and fixes no text (ADR-0149 M1)',
  ),
}));

/**
 * A dimension as the catalogue lists it.
 *
 * The three catalogue schemas carry `Tool` in their names because
 * `@object-ui/app-shell` already declares its own `DatasetCatalogEntry`, the
 * Studio designer's picker list, which is a different shape (`ui`'s
 * `check:spec-symbols` refuses a spec export under that name).
 */
export const DatasetToolCatalogDimensionSchema = lazySchema(() => z.object({
  name: z.string().describe('Dimension name — what `selection.dimensions` takes'),
  label: z.string().describe(
    'Display label at the caller\'s locale — the text the query answer\'s `fields[].label` carries for this '
    + 'dimension',
  ),
  description: z.string().optional().describe(
    'The dimension\'s business definition at the caller\'s locale; absent when the dataset declares none',
  ),
  type: DimensionType.describe(
    'Column type in the `DimensionType` vocabulary — the word the query answer\'s `fields[].type` carries for '
    + 'this dimension (a date dimension is `time`)',
  ),
  synonyms: z.array(z.string()).optional().describe(
    'The words a person uses for this dimension in a question, as the dataset declares them; matched, never '
    + 'rendered',
  ),
}));

/** A measure as the catalogue lists it. */
export const DatasetToolCatalogMeasureSchema = lazySchema(() => z.object({
  name: z.string().describe('Measure name — what `selection.measures` takes'),
  label: z.string().describe(
    'Display label at the caller\'s locale — the text the query answer\'s `fields[].label` carries for this '
    + 'measure',
  ),
  description: z.string().optional().describe(
    'The measure\'s business definition at the caller\'s locale: what the number includes and when to use '
    + 'it. Absent when the dataset declares none',
  ),
  aggregate: AggregationFunction.optional().describe(
    'The measure\'s aggregate; absent on a derived measure, which has no single aggregate',
  ),
  balance: z.enum(['start', 'end']).optional().describe(
    'Set on a measure that is a balance: `start` takes in every record before the first day of the asked period, '
    + '`end` every record through its last day. Absent on a measure that takes in the records of the period',
  ),
  reverseSign: z.literal(true).optional().describe(
    'Set on a sum answered with the opposite sign of the stored values: records that add up to -9 are answered as 9',
  ),
  format: z.string().optional().describe('Display format hint, as the measure declares it (e.g. "$0,0", "0.0%")'),
  polarity: DatasetMeasurePolarity.optional().describe(
    'Which direction of change is good news, as the measure declares it; absent means a rise is good',
  ),
  synonyms: z.array(z.string()).optional().describe(
    'The words a person uses for this measure in a question, as the dataset declares them; matched, never '
    + 'rendered',
  ),
}));

/**
 * One dataset the caller may query, with the members the caller may read.
 *
 * When `terms` were sent (an empty list counts as none), a dataset with no
 * match, no entry in the answer's `candidates` and no measure left out of
 * `candidates` because a term names the field it aggregates comes back SHORT:
 * an entry with `short`. `candidates` counts as served, so a dataset whose
 * possible reading fell past the cap of candidates per term is short too. It
 * has to stay in the answer, because a client names it, its base object and its
 * measures when it falls back to the records of that object (ADR-0149 D3 rule
 * 4), and reads it to see what else the catalogue holds. Its member lists do
 * not have to, and every question pays for them. They are empty there, and
 * `short` is what keeps an empty list, or an absent `description`, from saying
 * that the dataset has none.
 */
export const DatasetToolCatalogEntrySchema = lazySchema(() => z.object({
  name: z.string().describe('Dataset name — what `query_dataset` takes as `datasetName`'),
  label: z.string().describe('Dataset label at the caller\'s locale'),
  description: z.string().optional().describe(
    'Dataset description at the caller\'s locale; absent when the dataset declares none, and on a `short` entry',
  ),
  object: z.string().describe('The dataset\'s base object, by machine name'),
  membersWithheld: z.literal(true).optional().describe(
    'Present, and `true`, when a member was left out because this caller cannot read a field it reads: the '
    + 'narrowing is stated, so an answer can say a measure exists that this caller may not see (ADR-0090 D10). '
    + 'Absent when every member the dataset publishes is listed',
  ),
  short: z.object({
    measures: z.array(z.string()).describe('The label of each measure this caller may read, at the caller\'s locale'),
  }).optional().describe(
    'Present when the entry is cut short: `terms` were sent (an empty list counts as none), and this '
    + 'dataset has no match, no entry in the answer\'s `candidates` and no measure left out of `candidates` '
    + 'because a term names the field it aggregates. A possible reading past the cap of candidates per term does not keep an entry whole. `dimensions` and '
    + '`measures` are then empty because they are left out, not because the dataset has none, and `description` is left out too. '
    + '`list_datasets` without `terms` lists every entry whole. Absent on a whole entry',
  ),
  dimensions: z.array(DatasetToolCatalogDimensionSchema).describe(
    'The dimensions this caller may group by; empty on a `short` entry, whatever the dataset has',
  ),
  measures: z.array(DatasetToolCatalogMeasureSchema).describe(
    'The measures this caller may read; empty on a `short` entry, whose `short.measures` holds their labels',
  ),
  matches: z.array(DatasetTermMatchSchema).optional().describe(
    'Each of the caller\'s `terms` that matched a member of this dataset, computed by the platform. A term matches '
    + 'a member when it equals one of its words (name, label or synonym) under the same normalization the dataset\'s '
    + 'own validation uses. A term that equals no word of any listed dataset that way is compared once more with 多少 '
    + 'and 的 left out of both sides, provided at least two characters of the term stay: 欠供应商多少货款 matches the '
    + 'declared 欠供应商的货款. A term equal to several members then matches them all, but one with 多少 that is '
    + 'then equal only to dimensions, in every listed dataset, matches none of them: it asks for a number. '
    + 'No other word is left out, and a term that only contains a declared word, or is contained in one, is not a match. Absent when no '
    + '`terms` were sent',
  ),
}));

/** `list_datasets` output. */
export const ListDatasetsOutputSchema = lazySchema(() => z.object({
  datasets: z.array(DatasetToolCatalogEntrySchema).describe(
    'The datasets this caller may query. A dataset the caller may not query is absent, the same answer as one '
    + 'that does not exist',
  ),
  partial: z.literal(true).optional().describe(
    'Present, and `true`, when the dataset read was degraded and `datasets` may be incomplete; `warning` says '
    + 'why. Absent on a complete answer',
  ),
  warning: z.string().optional().describe('Why the answer is partial; present exactly when `partial` is'),
  shortNote: z.string().optional().describe(
    'How to read the `short` entries and how to get them whole, in the caller\'s locale; present exactly when '
    + '`datasets` holds one. The wording is the executor\'s',
  ),
  candidates: z.array(DatasetTermCandidateSchema).min(1).optional().describe(
    'Members offered as possible readings of a term that matched no member of any listed dataset: for a '
    + 'clarifying question when a measure is among the term\'s candidates. A term whose candidates are all '
    + 'dimensions is offered them as a possible grouping, not for a question, and does not stop a matched '
    + 'measure. A measure that carries a filter and whose aggregated field the term names (the term equals, or is '
    + 'inside, that field\'s label or name, as written or with 多少 and 的 left out of both) is not offered for that term: '
    + 'the field answers it, labelled as not from a governed metric, and `nextStep.note` names the field and mentions the measure as a narrower declared '
    + 'metric; its dataset\'s entry still lists it. Such a measure is still offered when the term names different '
    + 'fields through different candidates, and a measure with no filter is offered as before; with another measure '
    + 'candidate left for the term, that one is asked about first and the field answers only if the question settles '
    + 'nothing. A term with a measure among its candidates is owed no question when the question breaks the number '
    + 'down or ranks it and no one of those measures\' datasets carries all it is split or ranked by: the records answer it, '
    + 'labelled as not from a governed metric, each such measure is mentioned as a declared metric that cannot be split '
    + 'that way, and the term\'s candidates are listed as before. On a `partial: true` answer the term is asked about '
    + 'as before. '
    + 'A candidate is not a match: its term has no entry in any dataset\'s `matches`. The '
    + 'platform selects none: the list carries no score, and its order is the listing order stated here, not a '
    + 'ranking. Every candidate is a member this caller may read, listed in `datasets`. Terms in the order sent; '
    + 'for one term, datasets in the order listed, and each dataset\'s measures before its dimensions, as its '
    + `entry lists them; at most ${LIST_DATASETS_MAX_CANDIDATES_PER_TERM} per term, the first in that order. `
    + 'Present only when `terms` were sent and a term that matched nothing has a candidate; absent otherwise, '
    + 'never an empty list. A term with a match has no candidate',
  ),
  nextStep: DatasetNextStepSchema.optional().describe(
    'Which case of the ADR-0149 D3 selection rule the caller\'s `terms` are in, as the platform computed it from '
    + 'this answer\'s own `matches` and `candidates`: the case, the terms it is about and the case in words. It adds '
    + 'no match and no candidate and lists no member: the members it rests on are read from `matches` and '
    + '`candidates` under its `terms`. Present only when `terms` were sent',
  ),
}));

// ==========================================
// 2. query_dataset
// ==========================================

/**
 * Selection members an AI may put beside `selection` instead of inside it.
 * One prescription for the family.
 */
const SELECTION_MEMBERS_AT_TOP_LEVEL = {
  name: 'SELECTION_MEMBERS_AT_TOP_LEVEL',
  keys: [
    'measures', 'dimensions', 'runtimeFilter', 'where', 'filter', 'filters', 'timeDimensions',
    'dateGranularity', 'order', 'orderBy', 'limit', 'offset', 'compareTo', 'totals', 'hideZeroRowsBy',
    'timezone',
  ],
  prescription: 'Selection members go inside `selection`, not beside it: '
    + '`{ datasetName, selection: { measures: [...], dimensions: [...] } }`. A filter is '
    + '`selection.runtimeFilter`.',
} as const;

/**
 * `query_dataset` input: one saved dataset by name, and a selection against it.
 */
export const QueryDatasetInputSchema = lazySchema(() => strictObject(
  {
    surface: 'the `query_dataset` input',
    history: BORN_CLOSED,
    aliases: {
      dataset: 'datasetName',
      name: 'datasetName',
    },
    guidance: {
      cube: '`query_dataset` addresses a dataset, not a cube: `datasetName`, as `list_datasets` lists it.',
      previewDrafts: '`query_dataset` reads saved datasets only and takes no `previewDrafts` flag (ADR-0149 D2).',
    },
    guidanceSets: [SELECTION_MEMBERS_AT_TOP_LEVEL],
  },
  {
    datasetName: z.string().min(1).describe(
      'The saved dataset to query, by name, as `list_datasets` lists it. A dataset that does not exist and one '
      + 'this caller may not query get the same `NOT_FOUND` answer',
    ),
    selection: DatasetSelectionSchema,
  },
));

/**
 * The source of a `query_dataset` answer, composed by the tool from the dataset
 * it resolved — never typed by the model. An answer renders its source from
 * this block (ADR-0149 D3).
 *
 * The dataset's intrinsic `filter` is deliberately NOT echoed: it can name
 * fields the caller was never admitted to read, and the 口径 it encodes is what
 * the dataset's and the measures' `description` state in words.
 *
 * Two members state what the figures cover beside that: `scope`, whose records,
 * and `dateRanges`, which date windows. Both are facts for a reader to draw in
 * its own words; no sentence is declared here (ADR-0149 M1). Each is LEFT OUT
 * when it does not apply, never `null`, and an answer stored before they existed
 * still parses. `dateRanges` takes the name of the selection key it echoes
 * (`timeDimensions[].dateRange`), in the plural: `timeDimensions` would name
 * grouping entries too, and a "window" is also what `offset` and `limit` cut.
 *
 * `runtimeFilter` is keyed by field names, and `filterFields` says by which
 * label each of them may be shown: `runtimeFilter` stays the caller's own words,
 * and a reader draws the label beside it. A select field's entry says the same of
 * the option values the filter compares it with (`options`). Both follow the same
 * rule, left out when they have nothing to say.
 */
export const DatasetProvenanceSchema = lazySchema(() => z.object({
  kind: z.literal('dataset').describe('The answer was computed from a governed dataset'),
  dataset: z.object({
    name: z.string().describe('Dataset name'),
    label: z.string().describe('Dataset label at the caller\'s locale'),
  }).describe('The dataset the answer was computed from'),
  measures: z.array(z.object({
    name: z.string().describe('Measure name'),
    label: z.string().describe('Measure label at the caller\'s locale'),
    description: z.string().optional().describe(
      'The measure\'s business definition at the caller\'s locale — the sentence that explains what the number '
      + 'includes. Absent when the measure declares none',
    ),
  })).describe('The selected measures, in selection order'),
  dimensions: z.array(z.object({
    name: z.string().describe('Dimension name'),
    label: z.string().describe('Dimension label at the caller\'s locale'),
  })).describe(
    'The dimensions the figures are grouped by, in selection order. A dimension that only bounds the figures by a '
    + 'date window is listed in `dateRanges` and not here; one that does both is in both',
  ),
  runtimeFilter: FilterConditionSchema.optional().describe(
    'The caller\'s `selection.runtimeFilter`, echoed as sent; absent when none was sent. The dataset\'s own '
    + '`filter` is never echoed',
  ),
  filterFields: z.array(z.object({
    name: z.string().describe('Field name, as `runtimeFilter` spells the key'),
    label: z.string().describe('The label the field may be shown by, at the caller\'s locale'),
    options: z.array(z.object({
      value: z.string().describe('Stored value, as `runtimeFilter` spells it'),
      label: z.string().describe('The option\'s label at the caller\'s locale'),
    })).min(1).optional().describe(
      'The options of a select field that `runtimeFilter` compares it with, each with the label a reader shows the '
      + 'value by, in the order the filter first names them. Only a whole stored value is an option: one compared '
      + 'by equality or by a list (`$eq`, `$ne`, `$in`, `$nin`), or, on a field that stores several values, the member '
      + 'a `$contains` or `$notContains` names; never the text either looks for on any other field, nor a bound. A '
      + 'listed value reads by its label under each of these operators. A value '
      + 'that is not listed is shown as sent: it is no option of the field, or the filter also looks for it as text, '
      + 'or its label would make two values read '
      + 'the same. Absent when none is listed, never an empty list',
    ),
  })).min(1).optional().describe(
    'The fields `runtimeFilter` names, each with the label a reader shows it by, in the order the filter first '
    + 'names them. A name is a condition\'s own key, at any depth of `$and` / `$or` / `$not`; a condition nested on '
    + 'a related record is listed by its outer key, and the keys inside it are not in the list. A field is '
    + 'listed only when a dimension this caller may use labels it, or when no dimension of the dataset reads it and '
    + 'this caller may read it and filter on it: then by its own label, as the caller is served it (for a field of a '
    + 'related record, the labels of the path joined by a dot), or by its name when it is a select field with options '
    + 'to show and no label. One that is not listed is shown by its name. '
    + 'Absent when none is listed, never an empty list: no filter was sent, or it names no such field, '
    + 'or two of its fields would read the same',
  ),
  dateRanges: z.array(z.object({
    name: z.string().describe('Dimension name'),
    label: z.string().describe('Dimension label at the caller\'s locale'),
    dateRange: AnalyticsDateRangeSchema.describe(
      'The entry\'s `dateRange` as sent: a date-range preset name, or the two bounds, each an ISO date or a '
      + '{date-macro} token. Never resolved to the dates the query read',
    ),
  })).min(1).optional().describe(
    'The date windows the figures are bounded by: one entry per `selection.timeDimensions[]` entry that carries a '
    + '`dateRange`, in selection order. Absent when none does, never an empty list',
  ),
  scope: ObjectQuerySourceSchema.shape.scope.optional().describe(
    'The row scope the figures cover, in the words an object query\'s `source` states it. `visible_to_you`: '
    + 'row-level rules for this caller kept something back, or may have: records left out of the '
    + 'figures, or the related record that gives a group its value, so that a group is hidden. `all_records`: stated '
    + 'only when nothing was kept back. Either no such rule applied to an object the query read, or one applied only to '
    + 'a related object that supplies nothing but the values the figures are grouped by, and the query met no related '
    + 'record that was kept from the caller. It never says which rule applied nor how many records it left '
    + 'out. Absent when the producer does not judge it, so absence claims neither',
  ),
}));

/**
 * One field a filter compares with a value it is not known to hold: a choice
 * field and a value that is none of its options, or a reference field and a
 * value that is the id of no record the caller can read, such as the record's
 * name (card #47764). An entry of `notAnOption`, the member `query_dataset`
 * answers and the object tools (`query_records`, `aggregate_records`, a
 * `delete_records` preview) answer in the same shape for choice fields (card
 * #45413).
 *
 * A note, not a refusal and not a verdict on the figure: a stored row may hold
 * a value its field no longer offers, or the id of a record the caller cannot
 * read, and a filter on it is right. ⛔ An entry never says which: a record
 * hidden from the caller and no record at all are told alike.
 */
export const NotAnOptionSchema = lazySchema(() => z.object({
  field: z.string().describe('The field, as the filter spells the key'),
  values: z.array(z.object({
    value: z.union([z.string(), z.number(), z.boolean()]).describe('The value, as the filter sent it'),
    storedValue: z.string().optional().describe(
      'The stored value of the one option the value names: by its label at the caller\'s locale, or by its label or '
      + 'stored value with letter case, character width, spaces, `_` and `-` aside. Absent when it names no option, or more than one. '
      + 'On a reference field, the id of the one record, of those the caller can read, that has the value as its exact name. Absent when none has it, '
      + 'or more than one, when the caller may not read the name or the name is computed, and when the object\'s `enable` block does not serve '
      + '`list`: its records are then not looked for by name',
    ),
  })).min(1).describe(
    'The values that are none of the field\'s options or, on a reference field, the id of no record the caller can read, in the order the filter first names them',
  ),
  options: z.array(z.object({
    value: z.string().describe('Stored value: what a filter compares'),
    label: z.string().describe('The option\'s label at the caller\'s locale'),
  })).min(1).optional().describe(
    'The field\'s options in declared order, from the first, up to the tool\'s cap. Present exactly when one of '
    + '`values` has no `storedValue`. Never on a reference field',
  ),
  truncated: z.literal(true).optional().describe('Present, and `true`, when the field has more options than `options` lists'),
  reference: z.string().optional().describe(
    'On a reference field, the object its records are of: where to find the record by its name. Absent on a choice field, '
    + 'and when the caller may not read that object at all or this door does not serve it',
  ),
}));

/**
 * `query_dataset` output: the dataset answer the REST door serves, without the
 * executed SQL, plus `provenance`, `rowCount`, `truncated` and, where the
 * groups were counted without a read, `totalGroups`.
 *
 * The answer's members are taken BY REFERENCE from
 * `AnalyticsResultResponseSchema`'s `data`, so a column property the REST door
 * gains reaches the tool without a second edit. `sql` is left out: the AI is
 * given no raw SQL (ADR-0021).
 *
 * `sourceLine` is declared in the `.extend` below, beside `provenance`: a
 * member of the tool's answer only. `AnalyticsResultResponseSchema` is not
 * edited, so the REST door's answer and every other reader of it are what
 * they were.
 */
export const QueryDatasetOutputSchema = lazySchema(() => AnalyticsResultResponseSchema.shape.data
  .omit({ sql: true })
  .extend({
    provenance: DatasetProvenanceSchema.describe('The dataset and members the answer was computed from'),
    sourceLine: z.string().min(1).optional().describe(
      'The answer\'s source as one finished line, in the caller\'s locale: composed by the tool after the query '
      + 'ran, never typed by the model. It states `provenance` in words: the `runtimeFilter`, with each field and '
      + 'select value `filterFields` labels shown by its label, each of `dateRanges` as sent, and, for a `scope` of '
      + '`visible_to_you`, that the figures cover only the records the caller may see. '
      + 'The wording is the executor\'s; the schema declares the slot and fixes no text (ADR-0149 M1). Absent when '
      + 'the tool composed none, never an empty string',
    ),
    notAnOption: z.array(NotAnOptionSchema).min(1).optional().describe(
      'The choice fields `selection.runtimeFilter` compares with a value that is none of their options, such as an '
      + 'option\'s label in place of its stored value, then the reference fields it compares with a value that is the id '
      + 'of no record the caller can read, such as a record\'s name. Read from a plain value, `$eq`, `$ne`, `$in` and `$nin`, and '
      + 'from `$contains` and `$notContains` on a field that stores a list, at any depth of `$and` / `$or` / `$not`; on a '
      + 'reference field from `$contains`, `$notContains`, `$icontains`, `$startsWith` and `$endsWith` too. '
      + 'The records are read as the caller, up to 500 values an object; a read that fails is no entry. '
      + 'A condition nested on a related record is not read. The query ran on the filter as sent. Absent when there is '
      + 'none, never an empty list',
    ),
    ifNotAnOption: z.string().min(1).optional().describe(
      'What to do about `notAnOption`, as one finished text in the caller\'s locale. The wording is the executor\'s; '
      + 'the schema declares the slot and fixes no text (ADR-0149 M1). Present exactly when `notAnOption` is',
    ),
    rowCount: z.number().int().nonnegative().describe('How many rows `rows` holds'),
    truncated: z.boolean().describe(
      '`true` when more rows existed past the row cap the tool applied and were not returned',
    ),
    totalGroups: z.number().int().nonnegative().optional().describe(
      'How many groups the selection formed before `offset` and `limit` cut them: the rows the same selection '
      + 'answers with no window. With `hideZeroRowsBy` the groups it leaves out are not counted. The same name and meaning as `aggregate_records`\' `totalGroups`. Never paid for '
      + 'with a read. Where the window is pushed into the one SQL statement that grouped the answer, the database '
      + 'counts the groups with a window count in that statement. Where the window is applied in memory, it is the '
      + 'length of the grid before the window: an order by a display label (the tool\'s own order when none is sent '
      + 'sorts every selected dimension, so any select or reference dimension brings it in; an order by measures '
      + 'alone does not), a grid assembled from several queries (a measure with its own filter, a derived measure, '
      + '`compareTo`), a selection with `hideZeroRowsBy`, and a query the engine\'s aggregate serves, such as a date bucket, a field-to-field filter, an '
      + 'external object or a driver with no raw SQL. That grid is counted only when every read that built it came '
      + 'back whole: a grid that any cap or row guard cut before the window answers no count. Equals `rowCount` when '
      + 'the answer was not cut. Absent otherwise, which is when: the window was pushed down and the SQL dialect is '
      + 'not one the tool knows, or a selected member is itself named `__os_group_count`, or the page came back '
      + 'empty after an `offset`; a read was served by a strategy that does not vouch for its grid, such as one a '
      + 'host adds, or was cut by a cap under it; or the dataset\'s object is missing and the answer is the empty '
      + 'one served for it',
    ),
    delegationNarrowed: z.literal(true).optional().describe(
      'Present, and `true`, when the caller acts as an agent whose authority narrows what it may read on the '
      + 'dataset\'s object; `warning` states the narrowing (ADR-0090 D10)',
    ),
    warning: z.string().optional().describe('The narrowing statement; present exactly when `delegationNarrowed` is'),
    translationWarning: z.string().min(1).optional().describe(
      'Present only when the translations this answer is labelled with could not be read (the deployment\'s '
      + 'i18n service failed while they were read): the dataset, member and option labels are then served as '
      + 'authored, untranslated, and this is the server\'s sentence saying why. Absent on every answer whose '
      + 'translations were read, including one that found no translation for the caller\'s locale. Independent '
      + 'of `warning`, which states a delegation narrowing only',
    ),
  }));

// ==========================================
// 3. JSON Schema projection
// ==========================================

/** The JSON Schemas one dataset tool's `AIToolDefinition` carries. */
export interface DatasetToolJsonSchema {
  /** `AIToolDefinition.parameters` — the input, as an author writes it. */
  readonly parameters: Record<string, unknown>;
  /** `AIToolDefinition.outputSchema` — the output, as the tool answers it. */
  readonly outputSchema: Record<string, unknown>;
}

let cachedDatasetToolJsonSchemas:
  | Readonly<Record<typeof LIST_DATASETS_TOOL_NAME | typeof QUERY_DATASET_TOOL_NAME, DatasetToolJsonSchema>>
  | undefined;

const toJsonSchema = (schema: z.ZodType, io: 'input' | 'output'): Record<string, unknown> =>
  z.toJSONSchema(schema, {
    target: 'draft-2020-12',
    io,
    // Neither tool has an unrepresentable construct today; a future one must
    // not throw at tool registration.
    unrepresentable: 'any',
  }) as Record<string, unknown>;

/**
 * The two dataset tools' JSON Schemas, keyed by tool name: `parameters`
 * projected from the input schema, `outputSchema` from the output schema.
 * Built on first call and memoized, so a host that never registers the tools
 * never pays for the projection.
 */
export function getDatasetToolJsonSchemas(): Readonly<
  Record<typeof LIST_DATASETS_TOOL_NAME | typeof QUERY_DATASET_TOOL_NAME, DatasetToolJsonSchema>
> {
  if (cachedDatasetToolJsonSchemas === undefined) {
    cachedDatasetToolJsonSchemas = {
      [LIST_DATASETS_TOOL_NAME]: {
        parameters: toJsonSchema(ListDatasetsInputSchema, 'input'),
        outputSchema: toJsonSchema(ListDatasetsOutputSchema, 'output'),
      },
      [QUERY_DATASET_TOOL_NAME]: {
        parameters: toJsonSchema(QueryDatasetInputSchema, 'input'),
        outputSchema: toJsonSchema(QueryDatasetOutputSchema, 'output'),
      },
    };
  }
  return cachedDatasetToolJsonSchemas;
}

export type ListDatasetsInput = z.input<typeof ListDatasetsInputSchema>;
export type DatasetTermMatchedOn = z.input<typeof DatasetTermMatchedOn>;
export type DatasetTermMatch = z.input<typeof DatasetTermMatchSchema>;
export type DatasetTermCandidate = z.input<typeof DatasetTermCandidateSchema>;
export type DatasetNextStepDecision = z.input<typeof DatasetNextStepDecision>;
export type DatasetNextStep = z.input<typeof DatasetNextStepSchema>;
export type DatasetToolCatalogDimension = z.input<typeof DatasetToolCatalogDimensionSchema>;
export type DatasetToolCatalogMeasure = z.input<typeof DatasetToolCatalogMeasureSchema>;
export type DatasetToolCatalogEntry = z.input<typeof DatasetToolCatalogEntrySchema>;
export type ListDatasetsOutput = z.input<typeof ListDatasetsOutputSchema>;
export type QueryDatasetInput = z.input<typeof QueryDatasetInputSchema>;
export type DatasetProvenance = z.input<typeof DatasetProvenanceSchema>;
export type NotAnOption = z.input<typeof NotAnOptionSchema>;
export type QueryDatasetOutput = z.input<typeof QueryDatasetOutputSchema>;
