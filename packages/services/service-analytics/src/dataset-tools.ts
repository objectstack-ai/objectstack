// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import {
  LIST_DATASETS_TOOL_NAME,
  ListDatasetsInputSchema,
  QUERY_DATASET_TOOL_NAME,
  QueryDatasetInputSchema,
  getDatasetToolJsonSchemas,
  type DatasetProvenance,
  type DatasetToolCatalogDimension,
  type DatasetToolCatalogEntry,
  type DatasetToolCatalogMeasure,
  type ListDatasetsOutput,
  type QueryDatasetOutput,
} from '@objectstack/spec/ai';
import {
  PackageScopedNameRefusedError,
  packageScopedHolderSource,
  resolvePackageScopedHolders,
  notAnOptionMembers,
  userTextLocalesOf,
} from '@objectstack/core';
import type { AIToolDefinition, AnalyticsResult, DatasetSelection } from '@objectstack/spec/contracts';
import type { ExecutionContext } from '@objectstack/spec/kernel';
import { stripReadDecorations } from '@objectstack/spec/kernel';
import { DatasetSchema, resolveI18nLabel, type Dataset } from '@objectstack/spec/ui';
import { fieldsFromZodIssues } from '@objectstack/types';
import type { AnalyticsService, DatasetCatalogAdmission } from './analytics-service.js';
import { dimensionType } from './dataset-compiler.js';
import { invalidMemberError } from './dataset-refusal.js';
import {
  describeUndeclaredMembers,
  listMemberNames,
  undeclaredSelectionMembers,
  usableDeclaredMembers,
} from './dataset-declared-members.js';
import {
  isNearDatasetTerm,
  matchDatasetTerms,
  readDatasetTerms,
  type AggregatedField,
  type CandidateDataset,
  type CandidateMeasure,
  type DatasetTermNamedField,
} from './dataset-term-matcher.js';
import {
  DATASET_NEXT_STEP_PRECEDENCE,
  composeDatasetNextStep,
  composeDatasetSourceLine,
  datasetShortNote,
  filterFieldNames,
  filterStoredValues,
} from './dataset-next-step.js';
import type { GroupCountRequest } from './dataset-group-count.js';
import type { RowRestrictionRequest } from './dataset-row-restriction.js';
import type { FilterOptionLabelRequest, NotAnOptionRequest } from './dimension-labels.js';

/**
 * The dataset AI tools — `list_datasets` and `query_dataset` — defined once,
 * with one executor (ADR-0149 D2–D4).
 *
 * ## One definition, two transports
 *
 * {@link getDatasetToolDefinitions} is the pair of `AIToolDefinition`s: the
 * names, the descriptions that carry the D3 selection rule to the model, and
 * the JSON Schemas projected from the spec's tool I/O schemas
 * (`@objectstack/spec/ai`, `dataset-tools.zod.ts`). {@link createDatasetTools}
 * binds the executor to a host. The product AI's registry registers the
 * definitions and delegates to `execute`; MCP's bridge members call
 * `listDatasets` / `queryDataset` with the principal they bind. Neither owns
 * a copy of the shape or of the executor.
 *
 * ## No gate added, none bypassed (D4)
 *
 * `query_dataset` reaches data ONLY through `AnalyticsService.queryDataset`
 * with the caller's `ExecutionContext`: no engine, no driver, no SQL here.
 * The catalogue asks `AnalyticsService.admitDatasetCatalogEntry`, which asks
 * the gates every query of the dataset passes, through the service's own
 * methods. The tools REFUSE on a service whose admission hooks are not the
 * plugin-wired set ({@link AnalyticsService.hasPluginWiredAdmission}): built
 * by hand without them, the exposure gate warns once and passes and the read
 * admission returns silently — answers no caller may be served on another's
 * behalf.
 *
 * ## Provenance the model cannot invent (D3)
 *
 * `provenance` is composed here, after the query ran, from the dataset the
 * tool resolved and the selection the service answered. Nothing in it is read
 * from the model's input except the selection's own member names (each one a
 * member the dataset declares, {@link assertDeclaredMembers}, which the service
 * then judged), its `runtimeFilter` and its date windows, echoed as sent. The
 * labels of the filter's fields are the dataset's own ({@link filterFieldLabels}),
 * those of its select values the field's own ({@link withComparedOptions}). Its
 * `scope` is the service's answer (`dataset-row-restriction.ts`). The input is a
 * strict object, so a `provenance` (or any other key) the model puts beside
 * `datasetName` / `selection` is refused, never merged.
 *
 * ## The next step and the source line, as finished sentences (M1 note)
 *
 * [Ruling #34894 = A] `list_datasets` answers `nextStep` whenever terms were
 * sent: the case of the D3 rule the terms are in, the terms it is about and
 * that case in words. `query_dataset` answers `sourceLine`: `provenance` (the
 * caller's `runtimeFilter`, date windows and row scope included) as one line to
 * cite. Both are composed in `dataset-next-step.ts`, in the caller's language,
 * from the answer being served. That file holds the per-term decision, the
 * precedence among mixed cases and the partial-answer rule.
 */

/** `query_dataset`'s row cap when the host sets none — `query_records`' default. */
export const DATASET_TOOL_DEFAULT_MAX_ROWS = 50;

/**
 * The members of an `AnalyticsResult` aligned to `rows` by index (entry i
 * describes row i, per their contract in `spec/contracts`). `query_dataset`
 * serves them to the length it serves `rows`, so a truncated answer holds no
 * drill bucket for the probe row it asked for past the cap. The others are not
 * row-indexed and are served as answered: `fields` (columns), `totals` and
 * `drillRawTotals` / `balanceDrillTotals` (aligned to `totals`), `dimensionFields` and `drillScopes`
 * (keyed by member name), `object`.
 */
const ROW_ALIGNED_ANSWER_MEMBERS = ['drillRawRows', 'drillRanges', 'compareDrillRanges', 'balanceDrillRanges'] as const satisfies readonly (keyof AnalyticsResult)[];

/**
 * [ADR-0149 D3, amendment note of 2026-12-01] The rule for a word that names
 * the field a filtered measure candidate aggregates, in the words both doors
 * carry: `list_datasets`' description and the MCP `initialize` rule
 * (`DATASET_SELECTION_RULE`, `@objectstack/mcp`), pinned equal there.
 */
const DATASET_FIELD_TERM_SENTENCE =
  'A word that names the field a filtered candidate measure aggregates (it equals or is inside that field\'s '
  + 'label or name) is not asked about for that measure: the field answers it through the object query tools, '
  + 'labelled as not from a governed metric, and the measure is mentioned as a narrower declared metric.';

/**
 * [ADR-0149 D3, the grouping note of 2026-12-03] The rule for a word with a
 * measure among its candidates when no one of the datasets of those measures
 * carries everything the question groups by, in the words both doors carry:
 * `list_datasets`' description and the MCP `initialize` rule
 * (`DATASET_SELECTION_RULE`, `@objectstack/mcp`), pinned equal there.
 */
const DATASET_GROUPING_TERM_SENTENCE =
  'A word with a measure among its candidates is not asked about when the question breaks the number down or '
  + 'ranks it and no one of those candidates\' datasets carries all it is split or ranked by: the object query tools answer it, '
  + 'labelled as not from a governed metric, and the candidate is mentioned as a declared metric that cannot be '
  + 'split that way.';

const LIST_DATASETS_DESCRIPTION =
  'List the governed business datasets this caller may query: each dataset\'s dimensions (what an answer can be '
  + 'grouped by) and measures (the numbers it can answer), with their business definitions and synonyms. Pass '
  + '`terms` — the question\'s business phrases, each copied whole as the user wrote it ("number of deals", not '
  + '"deals" or a word of your own) — and each dataset reports which of them equal a '
  + 'member\'s name, label or synonym (`matches`). Selection rule: a word for a thing measured that matches exactly '
  + 'one measure wins, so answer through `query_dataset` with that dataset and measure, and cite the answer\'s '
  + '`provenance` as its source; two such words are two metrics, so compute both. One word matching several '
  + 'measures (in one dataset or two): ask the user which one is meant, listing each candidate\'s label, dataset '
  + 'label and description; never pick one. A word that matched nothing may have `candidates`, members offered as '
  + 'possible readings. A word with a measure among its candidates: ask the same way, listing each one\'s label, '
  + 'dataset label and description; never pick one, and never treat a candidate as a match. Only the user\'s own '
  + 'word is asked about: one you cut out of a longer phrase of the question, or reworded, is sent to '
  + '`list_datasets` once more as the user wrote it instead, never the whole question. '
  + DATASET_GROUPING_TERM_SENTENCE + ' A word whose candidates '
  + 'are all dimensions is at most a possible grouping: never ask about it, and it never stops a matched measure. '
  + DATASET_FIELD_TERM_SENTENCE + ' A host that reads no field labels tests the field name only. '
  + 'No match and no candidates: fall back to the object query tools and '
  + 'say in the answer that no governed metric was used (非指标口径); when the object you fall back to is a listed '
  + 'dataset\'s `object`, add one line naming that dataset and its measures. A dimension match picks a '
  + 'grouping, not a number: when the question has no word for a thing measured, ask which number is meant; beside '
  + 'a word for a thing measured that falls back, ask nothing and take the fallback. `membersWithheld` means some '
  + 'members exist that this '
  + 'caller may not see. When `terms` were sent the answer carries `nextStep`: the case of this rule your words are '
  + 'in (`decision`), the words it is about (`terms`) and what to do, already written (`note`); follow `note`, which '
  + 'with one_measure also names the words left out with their candidates or possible groupings, and with '
  + 'candidates_only names the unknown and grouping-only words left out. When '
  + `the words are in different cases it reports the first of ${DATASET_NEXT_STEP_PRECEDENCE.join(', ')}, so a word `
  + 'matching only a dimension never outranks a measure match.';

/**
 * [#47771] What a question about the asker's own records needs, where a client
 * reads how to fill `selection.runtimeFilter`. The placeholder matches a field
 * that holds a user: on a base field, a dimension or, nested, a field of a
 * related record. On a lookup to another object (an employee) it matches no
 * row and answers 0, so the sentence says which field and where to find it.
 */
const DATASET_OWN_RECORDS_SENTENCE =
  'You may read other people\'s records too: for "my" or "me", filter `selection.runtimeFilter` on the field that '
  + 'holds the person as a user, {"person":"{current_user_id}"}, or {"employee":{"user":"{current_user_id}"}} through '
  + 'a related record. describe_object on the dataset\'s `object` shows its fields; with no such field use the object '
  + 'query tools, never the unfiltered figure.';

const QUERY_DATASET_DESCRIPTION =
  'Run a selection (measures, optional dimensions, filter, time window, order, limit) against one saved business '
  + 'dataset, by the name `list_datasets` lists, under the caller\'s permissions. Measures and dimensions are the '
  + 'member names `list_datasets` lists for that dataset; any other name (a raw field, `count`) is refused '
  + 'INVALID_FIELD, naming the members you may use. Answers the rows plus '
  + '`provenance` naming the dataset and the measures used — render the answer\'s source from `provenance` '
  + '(e.g. 「指标：营收（数据集：销售分析）」); `sourceLine` is that source already written in the caller\'s language, '
  + 'so cite it as given. Explain a number with its measure\'s description. '
  + DATASET_OWN_RECORDS_SENTENCE + ' A dataset that '
  + 'does not exist and one this caller may not query both answer NOT_FOUND. Rows are capped; `truncated` says '
  + 'more existed.';

let cachedDefinitions: readonly AIToolDefinition[] | undefined;

/**
 * The two dataset tools' `AIToolDefinition`s — `list_datasets` first, then
 * `query_dataset`. Static: they depend on no host, so a registry may list
 * them before any executor is bound. Built on first call and memoized.
 */
export function getDatasetToolDefinitions(): readonly AIToolDefinition[] {
  if (cachedDefinitions === undefined) {
    const schemas = getDatasetToolJsonSchemas();
    cachedDefinitions = Object.freeze([
      Object.freeze({
        name: LIST_DATASETS_TOOL_NAME,
        label: 'List datasets',
        description: LIST_DATASETS_DESCRIPTION,
        parameters: schemas[LIST_DATASETS_TOOL_NAME].parameters,
        outputSchema: schemas[LIST_DATASETS_TOOL_NAME].outputSchema,
      }),
      Object.freeze({
        name: QUERY_DATASET_TOOL_NAME,
        label: 'Query dataset',
        description: QUERY_DATASET_DESCRIPTION,
        parameters: schemas[QUERY_DATASET_TOOL_NAME].parameters,
        outputSchema: schemas[QUERY_DATASET_TOOL_NAME].outputSchema,
      }),
    ]);
  }
  return cachedDefinitions;
}

/**
 * The saved datasets of the caller's environment, as the host read them.
 *
 * The array form is a complete read. The object form carries `partial: true`
 * and a `warning` when the read was degraded (the `list_objects` shape), and
 * the tools say so instead of presenting a short list as the whole catalogue.
 * [#34993] A `warning` without `partial` is a whole read the host says
 * something about (a translation fault: every row, its text untranslated):
 * `list_datasets` says it, and `query_dataset` still answers.
 * [#35707] `translationWarning` is that translation fault named as one: the
 * rows are whole, their text untranslated. `list_datasets` says it as it says
 * `warning`, and `query_dataset` serves it as its answer's
 * `translationWarning`.
 */
export type DatasetToolSource =
  | readonly unknown[]
  | {
    readonly items: readonly unknown[];
    readonly partial?: true;
    readonly warning?: string;
    readonly translationWarning?: string;
  };

/** The ADR-0090 D10 narrowing probe, in `McpDataBridge.diagnoseDelegation`'s shape. */
export type DatasetToolDelegationProbe = (
  object: string,
  context: ExecutionContext | undefined,
) => Promise<{ narrowed: boolean; statement?: string } | undefined>;

/** What {@link createDatasetTools} binds the executor to. */
export interface DatasetToolsDeps {
  /**
   * The analytics service the host registered as `'analytics'`. The tools
   * serve only from an {@link AnalyticsService} whose admission hooks are the
   * plugin-wired set ({@link AnalyticsService.datasetTools} binds it to
   * itself); anything else (absent, another implementation, a
   * hand-built service without the hooks) is refused at every call. Read per
   * call, so a getter resolving the kernel's service lazily is fine.
   */
  readonly analytics: unknown | (() => unknown);
  /**
   * The saved `dataset` items of the caller's environment — the
   * `getMetaItems({ type: 'dataset' })` list read, each row carrying the
   * `_packageId` of the package that holds it — localized at the metadata
   * boundary for the caller's locale, as the REST door localizes a saved
   * dataset. `list_datasets` lists these rows, and `query_dataset` resolves a
   * name over their holders ({@link resolveAdmittedDataset}); the REST door no
   * longer reads this list for a `datasetName` (it reads by name, #32072). Read decorations
   * (`_diagnostics`, …) may be left on; the tools strip them. A throw is a
   * degraded read: `list_datasets` answers `partial`, `query_dataset` 503.
   */
  readonly loadDatasets: (context: ExecutionContext | undefined) => Promise<DatasetToolSource>;
  /**
   * The same rows as written, before the translation `loadDatasets` applies.
   * Read only when a translated row fails its parse, at most once per tool
   * call, to say in the server log whether the translation is what refuses it.
   * Optional: absent or throwing, the log reports the dataset as refused for
   * every caller.
   */
  readonly loadDatasetsAsWritten?: (context: ExecutionContext | undefined) => Promise<readonly unknown[]>;
  /**
   * [#35083] The locale `loadDatasets` translated the rows for. Labels are
   * read, and sentences (`nextStep`, `sourceLine`) composed, in it first, so
   * one answer speaks one language. Optional: absent, answering `undefined` or
   * throwing, the caller's locale ladder alone (`userTextLocalesOf`).
   */
  readonly translationLocale?: (context: ExecutionContext | undefined) => Promise<string | undefined>;
  /**
   * [#47780] Read the texts of `query_dataset`'s rows and columns (option
   * labels and the order a label sort gives, standard unit names, headers, the
   * no-value label) in the answer's locale ({@link translationLocale}) too. For
   * a host whose answer may be in another language than the context names: the
   * HTTP MCP door. Absent, they are read in the context's locale.
   */
  readonly rowsInAnswerLocale?: boolean;
  /**
   * [ADR-0149 D3, amendment note of 2026-12-01] The label of `field` on
   * `object`, read where `describe_object` reads it for this caller: the
   * authored label (`authored`) and the translation-bundle label resolved for
   * the answer's locale ({@link translationLocale}, `translated`). The
   * term-names-field test reads both. Optional: absent, answering `undefined`
   * or throwing, the field's NAME alone is tested, and the tool description
   * says so. Asked only for a base field a measure near a sent term aggregates.
   *
   * [#45369, #45539] `query_dataset` reads it too, for a field of the caller's
   * filter that no dimension of the dataset reads. `options` are the select
   * options of the same served field, labelled for the same locale: a host that
   * answers them has the filter's values named from what this caller is served.
   */
  readonly readFieldLabel?: (
    object: string,
    field: string,
    context: ExecutionContext | undefined,
  ) => Promise<{
    readonly authored?: unknown;
    readonly translated?: unknown;
    readonly options?: ReadonlyArray<{ readonly value?: unknown; readonly label?: unknown }>;
  } | undefined>;
  /** `query_dataset`'s row cap — the bridge's `maxQueryLimit`. Default {@link DATASET_TOOL_DEFAULT_MAX_ROWS}. */
  readonly maxQueryLimit?: number;
  /**
   * [#47750] The organization's default currency (`localization.currency`):
   * its code, `null` when the organization has set none, `undefined` when that
   * could not be read. Asked only for a measure that is an amount in it and
   * whose column carries no `currency`, so `sourceLine` can say that none is
   * set. Optional: absent, answering `undefined` or throwing, the line says
   * nothing about that measure's currency.
   */
  readonly organizationCurrency?: (context: ExecutionContext | undefined) => Promise<string | null | undefined>;
  /**
   * The bridge's ADR-0090 D10 probe for the dataset's base object. Optional:
   * without it the answer carries no narrowing statement, as `query_records`
   * on a bridge that omits it. A throw is read as "cannot say".
   *
   * Asked too of each object that refuses this caller behind a dataset it may
   * not query. A `statement` there is the whole answer in place of "not
   * found", so a host gives one only where the person an assistant acts for
   * could read that object, and the assistant's ceiling alone closes it. Any
   * other answer keeps "not found", the answer of a made-up name.
   */
  readonly diagnoseDelegation?: DatasetToolDelegationProbe;
  /**
   * [#35707] Where a failure the answer says in a fixed sentence is logged
   * with its own text: the caller is told the catalogue or the dataset could
   * not be read, never why. {@link AnalyticsService.datasetTools} binds the service's
   * logger; absent, the text is not logged.
   */
  readonly logger?: { warn(message: string): void };
}

/** A tool call in the `ToolCallPart` shape's two members the executor reads. */
export interface DatasetToolCall {
  readonly toolName: string;
  readonly input: unknown;
}

/** The bound executor. Every method refuses by THROWING an ADR-0112-shaped error (`code` + `status`). */
export interface DatasetTools {
  /** {@link getDatasetToolDefinitions}. */
  readonly definitions: readonly AIToolDefinition[];
  /** Dispatch a call by `toolName` — the registry face. An unknown name is refused `NOT_FOUND` / 404. */
  execute(call: DatasetToolCall, context?: ExecutionContext): Promise<ListDatasetsOutput | QueryDatasetOutput>;
  /** `list_datasets`. */
  listDatasets(input: unknown, context?: ExecutionContext): Promise<ListDatasetsOutput>;
  /** `query_dataset`. */
  queryDataset(input: unknown, context?: ExecutionContext): Promise<QueryDatasetOutput>;
}

type ToolRefusal = Error & { code: string; status: number; details?: unknown };

function refusal(code: string, status: number, message: string, details?: unknown): ToolRefusal {
  const err = new Error(message) as ToolRefusal;
  err.code = code;
  err.status = status;
  if (details !== undefined) err.details = details;
  return err;
}

/**
 * The sentence `query_dataset` refuses a selection naming no measure with: the
 * REST door's answer to the same selection (`POST /analytics/dataset/query`,
 * `answerDatasetQuery` in `@objectstack/rest`), with its code and status. The
 * spec selection accepts `measures: []`, and a query with nothing to project
 * reached the SQL driver as a SELECT with an empty projection (500
 * `DATABASE_ERROR`, the driver's own text) or, with dimensions, served group
 * rows carrying no measure. Neither package depends on the other, so the
 * dogfood suite holds the two doors to one answer for one caller.
 */
const SELECTION_MEASURES_REQUIRED = 'body.selection.measures must be a non-empty array of measure names.';

/**
 * [ADR-0149 D4] The plugin-wired service, or the refusal. `SERVICE_UNAVAILABLE`
 * / 503: nothing about the caller's request is wrong — the deployment cannot
 * serve this tool with every gate live, and saying so is the honest answer.
 */
function wiredService(analytics: DatasetToolsDeps['analytics']): AnalyticsService {
  const service = (typeof analytics === 'function' ? (analytics as () => unknown)() : analytics) as
    | Partial<AnalyticsService>
    | null
    | undefined;
  if (
    typeof service?.hasPluginWiredAdmission === 'function'
    && typeof service.admitDatasetCatalogEntry === 'function'
    && typeof service.queryDataset === 'function'
    && service.hasPluginWiredAdmission()
  ) {
    return service as AnalyticsService;
  }
  throw refusal(
    'SERVICE_UNAVAILABLE',
    503,
    'The dataset tools are not available on this deployment: they serve only from the analytics service '
      + 'AnalyticsServicePlugin registers, whose exposure, object-read and field-read gates are all wired. '
      + 'Register AnalyticsServicePlugin rather than a hand-built AnalyticsService.',
  );
}

function inputRefusal(tool: string, issues: unknown, input: unknown): ToolRefusal {
  const fields = fieldsFromZodIssues(
    issues as Array<{ path: Array<string | number | symbol>; code: string; message: string }>,
    input,
  ).map((f) => (f.field === '(body)' ? { ...f, field: '(input)' } : f));
  const message = `Invalid ${tool} input: ${fields.map((f) => `${f.field}: ${f.message}`).join('; ')}`;
  return refusal('VALIDATION_FAILED', 400, message, { fields });
}

interface LoadedDatasets {
  readonly datasets: Dataset[];
  /**
   * [#32072] Every saved item read, as `(holder, name, dataset)`: the package
   * its `_packageId` names, `null` for the environment's own item, and the
   * parsed dataset, `undefined` for an item the parse left out. `query_dataset`
   * resolves a name over these ({@link savedHoldersOf}, {@link resolveAdmittedDataset}).
   */
  readonly holdings: ReadonlyArray<{ readonly packageId: string | null; readonly name: unknown; readonly dataset?: Dataset }>;
  readonly partial: boolean;
  readonly warning?: string;
  /** [#35707] The host's translation-fault sentence ({@link DatasetToolSource}). */
  readonly translationWarning?: string;
}

/**
 * [#32072] The package a listed item is bound to: its `_packageId`, unless that
 * is absent, empty or the `'sys_metadata'` sentinel a package-less row carries,
 * which is the environment's own item (`null`).
 */
function listedHolder(item: unknown): string | null {
  const packageId = (item as { _packageId?: unknown } | null | undefined)?._packageId;
  return typeof packageId === 'string' && packageId !== '' && packageId !== 'sys_metadata' ? packageId : null;
}

/**
 * [#32072] Each holder of `datasetName` among the listed items, with its item:
 * the package its `_packageId` names, or `null` for the environment's own
 * item; the parsed dataset, `undefined` for an item the parse left out.
 *
 * One holder, several rows: a list read can return two rows of one name
 * stamped with one `_packageId` (the stdio fallback lists a bare-slot overlay
 * beside the composite). They are one holder's item, never two holders, so
 * they collapse to that holder's first row that parsed (else its first row):
 * the row the `find` that stood here answered, so a one-holder answer is
 * unchanged. Handed to `packageScopedHolderSource` as two rows, they threw its
 * `TypeError` ("names … twice"), an undeclared throw with no `code`/`status`.
 */
function savedHoldersOf(loaded: LoadedDatasets, datasetName: string): Map<string | null, Dataset | undefined> {
  const byHolder = new Map<string | null, Dataset | undefined>();
  for (const h of loaded.holdings) {
    if (h.name !== datasetName) continue;
    if (!byHolder.has(h.packageId) || (byHolder.get(h.packageId) === undefined && h.dataset !== undefined)) {
      byHolder.set(h.packageId, h.dataset);
    }
  }
  return byHolder;
}

/**
 * [#32072, ADR-0150 D3 after ADR-0149 D2] The saved dataset `query_dataset`
 * names, by the ONE package-scoped rule (`resolvePackageScopedHolders`,
 * `@objectstack/core`) over the holders THIS CALLER IS ADMITTED TO — the same
 * rule the REST door's by-name read applies. Admission comes first (epic
 * ruling 6766102988 on #32098): a holder the caller may not query does not
 * exist for it (D2), so it is never a candidate and never named. The caller is
 * one with no package: the tools' only callers are the MCP bridges, whose
 * clients belong to no package, and the input carries none. So, over the
 * admitted holders: the environment's own item, else the one package holder;
 * two or more admitted package holders are refused naming only those
 * (`PackageScopedNameRefusedError`, `409 RESOURCE_CONFLICT`). It never takes
 * the first listed, which is what the `find` that stood here did.
 *
 * `undefined` when no holder is admitted: the caller's answer is then the one
 * a missing name gets.
 *
 * @throws {PackageScopedNameRefusedError} when the rule refuses.
 */
function resolveAdmittedDataset(admitted: ReadonlyMap<string | null, Dataset>, datasetName: string): Dataset | undefined {
  const resolution = resolvePackageScopedHolders<Dataset>(
    { type: 'dataset', name: datasetName, callerPackageId: null },
    packageScopedHolderSource<Dataset>(admitted.entries()),
    // A caller with no package reads no dependency closure.
    () => new Set<string>(),
  );
  if (resolution.status === 'refused') throw new PackageScopedNameRefusedError(resolution);
  return resolution.status === 'resolved' ? resolution.item : undefined;
}

/** A label at the caller's locale; `fallback` when it resolves to nothing. */
function text(label: unknown, locale: string | undefined, fallback: string): string;
function text(label: unknown, locale: string | undefined): string | undefined;
function text(label: unknown, locale: string | undefined, fallback?: string): string | undefined {
  if (label == null) return fallback;
  try {
    return resolveI18nLabel(label as Parameters<typeof resolveI18nLabel>[0], locale) ?? fallback;
  } catch {
    return fallback;
  }
}

/** Create the dataset tools' executor over a host's service and metadata. */
/** [#35707] What `list_datasets` says when the catalogue read throws. */
const DATASET_CATALOGUE_UNREADABLE_WARNING = 'The dataset catalogue could not be read, so no dataset is listed.';

export function createDatasetTools(deps: DatasetToolsDeps): DatasetTools {
  const maxRows = typeof deps.maxQueryLimit === 'number' && deps.maxQueryLimit > 0
    ? Math.floor(deps.maxQueryLimit)
    : DATASET_TOOL_DEFAULT_MAX_ROWS;

  /** [#35083] The answer's locale ({@link DatasetToolsDeps.translationLocale}), and its sentence ladder. */
  async function answerLocales(context: ExecutionContext | undefined): Promise<{ locale?: string; sentence: string[] }> {
    const translated = await Promise.resolve()
      .then(() => deps.translationLocale?.(context))
      .catch(() => undefined);
    const ladder = sentenceLocales(context);
    if (typeof translated !== 'string' || translated === '') return { locale: context?.locale, sentence: ladder };
    return { locale: translated, sentence: [translated, ...ladder.filter((l) => l !== translated)] };
  }

  /**
   * The saved datasets that parse as written, and the language `loadDatasets`
   * translated them for: one that fails only as loaded is refused by its
   * translation. No rows where the host cannot say either.
   */
  async function validAsWritten(context: ExecutionContext | undefined): Promise<{ rows: readonly unknown[]; locale?: string }> {
    try {
      const locale = await deps.translationLocale?.(context);
      if (!locale || !deps.loadDatasetsAsWritten) return { rows: [] };
      const rows = await deps.loadDatasetsAsWritten(context);
      return { rows: rows.filter((row) => DatasetSchema.safeParse(stripReadDecorations(row)).success), locale };
    } catch {
      return { rows: [] };
    }
  }

  /**
   * The saved datasets, each stripped of read decorations and parsed as the
   * REST door parses a saved dataset; one that fails the parse is left out (a
   * query of it would be refused) and the service log says so, naming the
   * language where only the translation is refused ({@link validAsWritten}).
   */
  async function load(service: AnalyticsService, context: ExecutionContext | undefined): Promise<LoadedDatasets> {
    const source = await deps.loadDatasets(context);
    const items = Array.isArray(source) ? source : (source as { items?: readonly unknown[] }).items ?? [];
    const degraded = !Array.isArray(source) && (source as { partial?: unknown }).partial === true;
    const said = Array.isArray(source) ? undefined : (source as { warning?: unknown }).warning;
    const untranslated = Array.isArray(source) ? undefined : (source as { translationWarning?: unknown }).translationWarning;
    const datasets: Dataset[] = [];
    const holdings: Array<LoadedDatasets['holdings'][number]> = [];
    let asWritten: ReturnType<typeof validAsWritten> | undefined;
    for (const item of items) {
      const parsed = DatasetSchema.safeParse(stripReadDecorations(item));
      const name = (item as { name?: unknown } | null | undefined)?.name;
      if (parsed.success) {
        datasets.push(parsed.data as Dataset);
        holdings.push({ packageId: listedHolder(item), name, dataset: parsed.data as Dataset });
      } else {
        asWritten ??= validAsWritten(context);
        const written = await asWritten;
        const locale = written.rows.some((row) => datasetItemName(row) === datasetItemName(item) && listedHolder(row) === listedHolder(item))
          ? written.locale
          : undefined;
        service.reportDatasetCatalogDefect(datasetItemName(item), parsed.error.message, locale);
        holdings.push({ packageId: listedHolder(item), name });
      }
    }
    return {
      datasets,
      holdings,
      partial: degraded,
      ...(degraded ? { warning: String(said ?? 'The dataset read was degraded.') } : typeof said === 'string' ? { warning: said } : {}),
      ...(typeof untranslated === 'string' && untranslated.length > 0 ? { translationWarning: untranslated } : {}),
    };
  }

  /**
   * [ADR-0149 D3, amendment note of 2026-12-01] A listed measure as the
   * candidate finder reads it: with the BASE field it aggregates and that
   * field's labels ({@link DatasetToolsDeps.readFieldLabel}), only when it is
   * near a sent term (a measure near none is never a candidate, so its field
   * is never tested). A relationship path, `*` or no field: no field, never
   * taken out. A read that fails tests the field's name alone.
   */
  type FieldLabelRead = { readonly authored?: unknown; readonly translated?: unknown } | undefined;

  async function candidateMeasure(
    measure: Dataset['measures'][number],
    object: string,
    terms: readonly string[],
    locale: string | undefined,
    context: ExecutionContext | undefined,
    reads: Map<string, Promise<FieldLabelRead>>,
  ): Promise<CandidateMeasure> {
    const field = measure.field;
    if (typeof field !== 'string' || field === '*' || field.includes('.')) return measure;
    if (!terms.some((t) => isNearDatasetTerm(t, measure))) return measure;
    // One read per field per answer, however many measures aggregate it.
    const key = `${object}.${field}`;
    let pending = reads.get(key);
    if (pending === undefined) {
      pending = Promise.resolve()
        .then(() => deps.readFieldLabel?.(object, field, context))
        .catch((e: unknown) => {
          deps.logger?.warn(`[Analytics] list_datasets: the label of ${key} could not be read; its name alone is tested: ${e instanceof Error ? e.message : String(e)}`);
          return undefined;
        });
      reads.set(key, pending);
    }
    const read = await pending;
    // A field label is one plain string (FieldSchema): anything else is no label.
    const labels = [read?.authored, read?.translated].filter((l): l is string => typeof l === 'string' && l !== '');
    const aggregatedField: AggregatedField = {
      object,
      name: field,
      labels,
      displayLabel: text(read?.translated ?? read?.authored, locale, field),
    };
    return { ...measure, aggregatedField };
  }

  /**
   * [#45369, #45539] What a filter key no dimension reads is shown by: its own
   * label and, for a select field, its option labels, both as this caller's
   * `describe_object` shows them ({@link DatasetToolsDeps.readFieldLabel}). A
   * relationship path is its fields' labels joined by the dot, as the
   * in-product chat writes one. `undefined`, so the key and its values stay as
   * sent, for a field this caller is not served and on a fault, which is logged.
   *
   * A host that reads no label, or whose read leaves the options out, has them
   * from `declared`, the service's own reading. The service gives neither
   * `steps` nor `declared` for a field this caller may not be told of.
   */
  async function ownFieldNaming(
    steps: ReadonlyArray<{ readonly object: string; readonly field: string }>,
    declared: ReadonlyMap<unknown, string> | undefined,
    locale: string | undefined,
    context: ExecutionContext | undefined,
  ): Promise<{ label: string; options?: ReadonlyMap<unknown, string> } | undefined> {
    const path = steps.map((s) => s.field).join('.');
    if (!deps.readFieldLabel) return declared && { label: path, options: declared };
    try {
      const reads = await Promise.all(steps.map(({ object, field }) => deps.readFieldLabel!(object, field, context)));
      const labels = reads.map((read) => text(read?.translated ?? read?.authored, locale));
      const served = reads[reads.length - 1]?.options;
      if (!served && labels[labels.length - 1] === undefined) return undefined;
      const options = served
        ? new Map(served.flatMap((o) => (typeof o?.label === 'string' ? [[o.value, o.label] as const] : [])))
        : declared;
      return { label: steps.map(({ field }, i) => labels[i] || field).join('.'), ...(options ? { options } : {}) };
    } catch (e) {
      deps.logger?.warn(`[Analytics] query_dataset: the label of ${steps[0].object}.${path} could not be read, so a filter on it is shown as sent: ${e instanceof Error ? e.message : String(e)}`);
      return undefined;
    }
  }

  /**
   * [#47750] The currency of each selected measure that is an amount, as its
   * result column carries it, for `sourceLine` to state: a client that reads
   * nothing but the line then names it too. `null` for an amount in the
   * organization's default currency when none is set. A measure that is no
   * amount, one whose currency is each row's (`currencyField`) and one whose
   * currency is not known have no entry.
   */
  async function measureCurrencies(
    service: AnalyticsService,
    dataset: Dataset,
    selection: DatasetSelection,
    answer: AnalyticsResult,
    context: ExecutionContext | undefined,
  ): Promise<Map<string, string | null>> {
    const named = new Map<string, string | null>(
      (answer.fields ?? []).flatMap((f) => (f.currency ? [[f.name, f.currency] as const] : [])),
    );
    const unnamed = service.measuresInOrganizationCurrency(dataset, selection).filter((name) => !named.has(name));
    if (unnamed.length === 0) return named;
    const organization = await Promise.resolve()
      .then(() => deps.organizationCurrency?.(context))
      .catch(() => undefined);
    if (organization !== undefined) for (const name of unnamed) named.set(name, organization);
    return named;
  }

  async function listDatasets(input: unknown, context?: ExecutionContext): Promise<ListDatasetsOutput> {
    const service = wiredService(deps.analytics);
    const parsed = ListDatasetsInputSchema.safeParse(input ?? {});
    if (!parsed.success) throw inputRefusal(LIST_DATASETS_TOOL_NAME, parsed.error.issues, input);
    const terms = parsed.data.terms;
    const { locale, sentence } = await answerLocales(context);

    let loaded: LoadedDatasets;
    try {
      loaded = await load(service, context);
    } catch (e) {
      // The #6504 shape: never a count that is not a fact.
      const nextStep = terms !== undefined
        ? composeDatasetNextStep({ terms, datasets: [], candidates: [], partial: true, locales: sentence })
        : undefined;
      // [#35707] The platform's client-facing failure text: a fixed sentence,
      // the caught error's own text to the server log alone.
      deps.logger?.warn(`[Analytics] list_datasets: the dataset catalogue could not be read: ${e instanceof Error ? e.message : String(e)}`);
      return {
        datasets: [],
        partial: true,
        warning: DATASET_CATALOGUE_UNREADABLE_WARNING,
        ...(nextStep ? { nextStep } : {}),
      };
    }

    const entries: DatasetToolCatalogEntry[] = [];
    // The admitted members of each listed dataset, in its entry's order: the
    // only members a candidate may name (ADR-0149 D3 amendment note).
    const listed: CandidateDataset[] = [];
    const fieldLabelReads = new Map<string, Promise<FieldLabelRead>>();
    let unresolved = false;
    for (const dataset of loaded.datasets) {
      const admission = await service.admitDatasetCatalogEntry(dataset, context);
      if (admission.unresolved) unresolved = true;
      if (!admission.admitted) continue;
      const dimensions = (dataset.dimensions ?? []).filter((d) => admission.dimensions.has(d.name));
      const measures = (dataset.measures ?? []).filter((m) => admission.measures.has(m.name));
      const entry: DatasetToolCatalogEntry = {
        name: dataset.name,
        label: text(dataset.label, locale, dataset.name),
        ...optional('description', text(dataset.description, locale)),
        object: dataset.object,
        ...(admission.withheld ? { membersWithheld: true as const } : {}),
        dimensions: dimensions.map((d): DatasetToolCatalogDimension => ({
          name: d.name,
          label: text(d.label, locale, d.name),
          ...optional('description', text(d.description, locale)),
          type: dimensionType(d),
          ...(d.synonyms && d.synonyms.length > 0 ? { synonyms: [...d.synonyms] } : {}),
        } as DatasetToolCatalogDimension)),
        measures: measures.map((m): DatasetToolCatalogMeasure => ({
          name: m.name,
          label: text(m.label, locale, m.name),
          ...optional('description', text(m.description, locale)),
          ...(m.derived || !m.aggregate ? {} : { aggregate: m.aggregate }),
          ...optional('balance', m.balance?.at),
          ...(m.reverseSign ? { reverseSign: true as const } : {}),
          ...optional('format', typeof m.format === 'string' ? m.format : undefined),
          ...optional('polarity', m.polarity),
          ...(m.synonyms && m.synonyms.length > 0 ? { synonyms: [...m.synonyms] } : {}),
        } as DatasetToolCatalogMeasure)),
      };
      if (terms !== undefined) entry.matches = matchDatasetTerms(terms, { dimensions, measures });
      entries.push(entry);
      listed.push({
        name: dataset.name,
        dimensions,
        measures: terms !== undefined
          ? await Promise.all(measures.map((m) => candidateMeasure(m, dataset.object, terms, locale, context, fieldLabelReads)))
          : measures,
      });
    }
    // Terms with no hit in any listed entry get the near members, or nothing:
    // the key is absent rather than an empty list. [ADR-0149 D3, note of
    // 2026-12-01] A filtered measure whose field the term names is taken out,
    // and the field is handed to the sentence instead.
    const { candidates, namedFields } = terms !== undefined
      ? readDatasetTerms(terms, listed)
      : { candidates: [], namedFields: [] };

    const warnings: string[] = [];
    if (loaded.warning) warnings.push(loaded.warning);
    if (loaded.translationWarning) warnings.push(loaded.translationWarning);
    if (unresolved) {
      warnings.push('Some datasets or members could not be checked against this caller\'s permissions and are left out.');
    }
    // [ADR-0149 M1 note] Composed last, from this answer: the entries and
    // candidates above are the admitted members. [ADR-0149 D3, note of
    // 2026-12-01] `namedFields` is read too: the field a term names, in no
    // entry, aggregated by a filtered measure the answer lists.
    const nextStep = terms !== undefined
      ? composeDatasetNextStep({ terms, datasets: entries, candidates, namedFields, partial: warnings.length > 0, locales: sentence })
      : undefined;
    // `nextStep` reads the whole entries; every member it names is in one that is served whole.
    const datasets = nextStep ? shortenUnreached(entries, candidates, namedFields) : entries;
    return {
      datasets,
      ...(warnings.length > 0 ? { partial: true as const, warning: warnings.join(' ') } : {}),
      ...(datasets.some((d) => d.short) ? { shortNote: datasetShortNote(sentence) } : {}),
      ...(candidates.length > 0 ? { candidates } : {}),
      ...(nextStep ? { nextStep } : {}),
    };
  }

  /**
   * The sentence a dataset that exists may be answered with in place of "not
   * found": the one the host's {@link DatasetToolsDeps.diagnoseDelegation}
   * gives for EVERY object behind it that refuses this caller. The host gives
   * one only where the person behind an assistant could read the object and the
   * assistant's ceiling alone closes it, so a dataset with one object the
   * person may not read stays "not found", as a made-up name is.
   */
  async function closedToAssistant(
    service: AnalyticsService,
    hidden: readonly Dataset[],
    context: ExecutionContext | undefined,
  ): Promise<string | undefined> {
    const probe = deps.diagnoseDelegation;
    if (!probe) return undefined;
    for (const dataset of hidden) {
      const refused = await service.readRefusedObjectsOf(dataset, context);
      const answers = await Promise.all(refused.map((object) => probe(object, context).catch(() => undefined)));
      const statements = answers.flatMap((answer) => (answer?.narrowed && answer.statement ? [answer.statement] : []));
      if (statements.length > 0 && statements.length === refused.length) return statements[0];
    }
    return undefined;
  }

  async function queryDataset(input: unknown, context?: ExecutionContext): Promise<QueryDatasetOutput> {
    const service = wiredService(deps.analytics);
    const parsed = QueryDatasetInputSchema.safeParse(input);
    if (!parsed.success) throw inputRefusal(QUERY_DATASET_TOOL_NAME, parsed.error.issues, input);
    // Validation only, as the REST door: what reaches the service is the
    // caller's own selection, never a parse output.
    const raw = input as { datasetName: string; selection: DatasetSelection };
    const datasetName = raw.datasetName;
    // Judged before anything is read, as the REST door judges it before it
    // resolves the dataset: a missing dataset with no measure is this 400 on
    // both doors, never a 404 on one of them.
    if (raw.selection.measures.length === 0) throw refusal('VALIDATION_FAILED', 400, SELECTION_MEASURES_REQUIRED);

    let loaded: LoadedDatasets;
    try {
      loaded = await load(service, context);
    } catch (e) {
      // [#35707] The platform's client-facing failure text: a fixed sentence
      // (the REST door's own for the same fault), the caught error on `cause`
      // and in the server log alone.
      deps.logger?.warn(`[Analytics] query_dataset: the dataset read failed for "${datasetName}": ${e instanceof Error ? e.message : String(e)}`);
      const refused = refusal(
        'SERVICE_UNAVAILABLE',
        503,
        `The dataset "${datasetName}" could not be resolved: the dataset read failed. `
          + 'This is a server-side fault, not a missing dataset.',
      );
      (refused as { cause?: unknown }).cause = e;
      throw refused;
    }
    const notFound = () => refusal('NOT_FOUND', 404, `Dataset "${datasetName}" not found.`);
    // Admitted exactly as `list_datasets` lists it, holder by holder, BEFORE
    // the name is resolved: a dataset the caller may not query is absent, one
    // answer for missing and hidden (ADR-0149 D2), so a hidden holder is no
    // candidate and is never named. An item the parse left out is refused for
    // every caller, so it is admitted to none.
    const admitted = new Map<string | null, Dataset>();
    const admissions = new Map<Dataset, Extract<DatasetCatalogAdmission, { admitted: true }>>();
    const notAdmitted: Dataset[] = [];
    let unresolved = false;
    for (const [holder, candidate] of savedHoldersOf(loaded, datasetName)) {
      if (candidate === undefined) continue;
      const admission = await service.admitDatasetCatalogEntry(candidate, context);
      if (admission.admitted) {
        admitted.set(holder, candidate);
        admissions.set(candidate, admission);
      } else if (admission.unresolved) unresolved = true;
      else notAdmitted.push(candidate);
    }
    // A holder whose admission could not be judged may be one the caller can
    // query: with fewer than two admitted, whether the answer is that holder,
    // the other or a refusal is not known, so nothing runs (fail closed).
    if (unresolved && admitted.size < 2) {
      throw refusal(
        'SERVICE_UNAVAILABLE',
        503,
        `Read access to the dataset "${datasetName}" could not be determined, so the query was not run. `
          + 'This is a server-side fault, not a permission denial.',
      );
    }
    // A degraded read (`partial: true`) may have left a holder out: with fewer
    // than two admitted, "not found" or "the one holder" would be a guess over
    // rows the read did not return, so nothing runs (fail closed). Two or more
    // admitted are refused below whatever else the read missed.
    if (loaded.partial && admitted.size < 2) {
      throw refusal(
        'SERVICE_UNAVAILABLE',
        503,
        `The dataset "${datasetName}" could not be resolved: the dataset read was degraded `
          + `(${loaded.warning ?? 'partial'}). This is a server-side fault, not a missing dataset.`,
      );
    }
    const dataset = resolveAdmittedDataset(admitted, datasetName);
    if (!dataset) {
      const reason = await closedToAssistant(service, notAdmitted, context);
      throw reason === undefined ? notFound() : refusal('NOT_FOUND', 404, reason);
    }
    // [ADR-0149] Judged against the dataset it resolved, before anything is
    // read: a member it does not declare is refused, never minted.
    assertDeclaredMembers(dataset, raw.selection, admissions.get(dataset));

    // The row cap: the caller's own `limit` when it is within the cap, the cap
    // otherwise; one row past it is asked for, so `truncated` is a fact.
    const cap = typeof raw.selection.limit === 'number' && raw.selection.limit >= 0 && raw.selection.limit < maxRows
      ? raw.selection.limit
      : maxRows;
    const selection: DatasetSelection = { ...raw.selection, limit: cap + 1 };
    // [query_dataset totalGroups] The groups before the cut, counted by the
    // statement that grouped and cut them, or as the length of a whole grid
    // windowed in memory (`dataset-group-count.ts`); an answer neither covers
    // leaves the slot empty and the member out.
    const groupCount: GroupCountRequest = {};
    // [#42678] Whether a row-level restriction kept anything back from the
    // figures, or may have, from the scopes the service ran the query under.
    const rowRestriction: RowRestrictionRequest = {};
    // [#45042] A request for the option labels of the filter's fields that a
    // dimension labels and, [#45369, #45539], of those no dimension reads. A
    // field whose dimension is withheld from this caller is not asked about, so
    // neither it nor an option of it is named to them (ADR-0149 D2, ADR-0100).
    const { locale, sentence } = await answerLocales(context);
    const fieldLabels = filterFieldLabels(dataset, admissions.get(dataset), locale);
    const dimensionFields = new Set((dataset.dimensions ?? []).map((d) => d.field));
    const filterOptionLabels: FilterOptionLabelRequest = {
      fields: [...new Set(filterFieldNames(raw.selection.runtimeFilter))].filter((name) => fieldLabels.has(name) || !dimensionFields.has(name)),
      locale,
    };
    // [#45413, #47764] The filter's values that are none of their field's options, or no
    // record this caller can read, noted on the answer.
    const notAnOption: NotAnOptionRequest = { filter: raw.selection.runtimeFilter, locale };
    const answer: AnalyticsResult = await service.queryDataset(dataset, selection, context, {
      groupCount, rowRestriction, filterOptionLabels, notAnOption,
      ...(deps.rowsInAnswerLocale && locale !== undefined ? { labelLocale: locale } : {}),
    });
    const totalGroups = groupCount.outcome?.groupCount;

    const rows = Array.isArray(answer.rows) ? answer.rows : [];
    const truncated = rows.length > cap;
    const served = truncated ? rows.slice(0, cap) : rows;
    const { sql: _sql, ...rest } = answer as AnalyticsResult & { sql?: unknown };
    if (truncated) {
      for (const member of ROW_ALIGNED_ANSWER_MEMBERS) {
        const aligned = rest[member];
        if (Array.isArray(aligned)) (rest as Record<string, unknown>)[member] = aligned.slice(0, cap);
      }
    }

    let narrowing: { narrowed: boolean; statement?: string } | undefined;
    if (deps.diagnoseDelegation) {
      narrowing = await deps.diagnoseDelegation(dataset.object, context).catch(() => undefined);
    }

    // Composed last, so nothing the answer carries can stand in for them.
    // [#45539] A field no dimension reads is named by its own label.
    const optionLabels = new Map(filterOptionLabels.labels);
    const own = new Map((await Promise.all([...(filterOptionLabels.steps ?? [])]
      .filter(([name]) => !fieldLabels.has(name))
      .map(async ([name, steps]) => [name, await ownFieldNaming(steps, optionLabels.get(name), locale, context)] as const)))
      .flatMap(([name, naming]) => (naming ? [[name, naming] as const] : [])));
    const reading = (name: string) => fieldLabels.get(name) ?? own.get(name)?.label ?? name;
    const names = [...new Set(filterFieldNames(raw.selection.runtimeFilter))];
    // One that would read as another field of the filter keeps its name, so it
    // takes no label from the other.
    const distinct = [...own].filter(([name, { label }]) => names.every((other) => other === name || reading(other) !== label));
    for (const [name, { label, options }] of distinct) {
      fieldLabels.set(name, label);
      if (options) optionLabels.set(name, options);
    }
    const filterFields = withComparedOptions(
      labelledFilterFields(raw.selection.runtimeFilter, fieldLabels),
      filterStoredValues(raw.selection.runtimeFilter, filterOptionLabels.multiValue),
      optionLabels,
    );
    const provenance = composeProvenance(dataset, raw.selection, answer, rowRestriction, filterFields, locale);
    return {
      ...rest,
      rows: served,
      provenance,
      // [ADR-0149 M1 note] The same source as one line, from `provenance`.
      sourceLine: composeDatasetSourceLine(provenance, sentence, await measureCurrencies(service, dataset, raw.selection, answer, context)),
      ...notAnOptionMembers(notAnOption.entries, sentence),
      rowCount: served.length,
      truncated,
      ...(totalGroups !== undefined ? { totalGroups } : {}),
      ...(narrowing?.narrowed && narrowing.statement
        ? { delegationNarrowed: true as const, warning: narrowing.statement }
        : {}),
      // [#35707] The labels above were read through translations that failed: say so.
      ...(loaded.translationWarning ? { translationWarning: loaded.translationWarning } : {}),
    } as QueryDatasetOutput;
  }

  return {
    definitions: getDatasetToolDefinitions(),
    async execute(call, context) {
      if (call.toolName === LIST_DATASETS_TOOL_NAME) return listDatasets(call.input, context);
      if (call.toolName === QUERY_DATASET_TOOL_NAME) return queryDataset(call.input, context);
      throw refusal('NOT_FOUND', 404, `Unknown dataset tool "${call.toolName}".`);
    },
    listDatasets,
    queryDataset,
  };
}

/**
 * The catalogue for a caller who sent terms: the datasets the terms lead to
 * whole, the others short. Led to means a match, a candidate, or a measure left
 * out of `candidates` because a term names the field it aggregates.
 *
 * A client reads this answer out of its own context for every question, and the
 * other datasets were nearly all of it. What a short entry keeps is what a
 * client still uses it for: `object`, and the name of the dataset and of its
 * measures, for the line the fallback adds (D3 rule 4) and to see what else
 * there is; and `membersWithheld`, which a client must be able to say. No
 * description: it adds a quarter to a short entry, and the labels say the same.
 *
 * The labels are not a way to ask again. A label sent as a term equals its
 * measure and reads as `one_measure`, for a word the person never used (D3 rule
 * 1), so `shortNote` names the call without terms instead.
 */
function shortenUnreached(
  entries: readonly DatasetToolCatalogEntry[],
  candidates: readonly { readonly dataset: string }[],
  namedFields: readonly DatasetTermNamedField[],
): DatasetToolCatalogEntry[] {
  const reached = new Set([...candidates, ...namedFields.flatMap((f) => f.measures)].map((m) => m.dataset));
  return entries.map((entry) => (entry.matches?.length || reached.has(entry.name) ? entry : {
    name: entry.name,
    label: entry.label,
    object: entry.object,
    ...(entry.membersWithheld ? { membersWithheld: true as const } : {}),
    short: { measures: entry.measures.map((m) => m.label) },
    dimensions: [],
    measures: [],
    matches: [],
  }));
}

/**
 * [ADR-0149] `query_dataset` answers only the members the dataset declares.
 *
 * The dataset is the one declared definition (D1): a selection member it does
 * not declare is outside it. Through this tool an answer over one (`count`, a
 * raw field read as its `sum`, an `<field>_sum` suffix spelling, a raw field
 * named as a dimension) would be cited in `provenance` as a governed metric,
 * which is exactly what D3's fallback rule keeps apart (非指标口径). So the
 * tool refuses it here, before anything is read. `AnalyticsService.queryDataset`
 * — the REST door, the dashboard and the report — refuses the same members by
 * the same rule ({@link undeclaredSelectionMembers}); the tool judges first so
 * its refusal carries the AI caller's fallback, which the service's does not.
 *
 * Declared means one of the dataset's own `measures[].name` /
 * `dimensions[].name`, spelled as `list_datasets` lists it: a
 * `<dataset>.`-qualified spelling is not a listed name and is refused too.
 * Judged against every declared member, so a declared member the caller may
 * not read still reaches the service's own field gate (403), unchanged. The
 * refusal names only the members THIS caller may use (the catalogue's
 * admission): a withheld member, or one over an `internal` field, is never
 * named (ADR-0100). `selection.totals.groupings` and `order` keys are judged
 * downstream against the selected members, so they need no second check here.
 *
 * `INVALID_FIELD` / 400, the code the service's member-level refusals answer
 * (`invalidMemberError`, `member` / `param` / `cube`): the tool invents no code.
 */
function assertDeclaredMembers(
  dataset: Dataset,
  selection: DatasetSelection,
  admission: Extract<DatasetCatalogAdmission, { admitted: true }> | undefined,
): void {
  // The one rule every face of a dataset query reads (`dataset-declared-members.ts`);
  // this face words its own refusal, because an AI caller's next step differs.
  const undeclared = undeclaredSelectionMembers(dataset, selection);
  if (undeclared.length === 0) return;

  const first = undeclared[0];
  throw invalidMemberError(
    `The dataset "${dataset.name}" does not declare the ${describeUndeclaredMembers(undeclared)}. query_dataset answers only the members a dataset `
      + `declares, by the names list_datasets lists. Measures you may use: ${listMemberNames(usableDeclaredMembers(dataset.measures, admission?.measures))}. `
      + `Dimensions you may use: ${listMemberNames(usableDeclaredMembers(dataset.dimensions, admission?.dimensions))}. Pick one of these; when none `
      + 'fits the question, answer with the object query tools and say that no governed metric was used (非指标口径).',
    { member: first.member, param: first.param, cube: dataset.name },
  );
}

/**
 * [ADR-0149 D3] The answer's source, from the dataset the tool resolved and
 * the selection the service answered: the dataset's name and label, each
 * selected measure's name, label and description, each dimension the answer is
 * grouped by (the `dimensions` list, then a `timeDimensions` entry's dimension
 * not already named), the caller's `runtimeFilter` as sent, the label each field
 * it names may be shown by ({@link labelledFilterFields}, with the options of
 * {@link withComparedOptions}), each `timeDimensions`
 * entry's `dateRange` as sent, and the row scope. The dataset's own `filter` is
 * never echoed.
 *
 * [#42678] A `timeDimensions` entry with no `granularity`, on a dimension the
 * selection does not list, removes rows and groups nothing
 * (`DatasetExecutor.buildQuery`), so it is a window and no dimension of the
 * figures. The answer settles it: a grouped dimension is one of its columns.
 *
 * `scope` is `all_records` only where the service answered that no row
 * restriction kept anything back: none applied, or one applied only to a
 * related object that names the groups, and the read showed it hid none of them.
 * An unset slot is not known, so it reads restricted
 * (`dataset-row-restriction.ts`).
 */
function composeProvenance(
  dataset: Dataset,
  selection: DatasetSelection,
  answer: AnalyticsResult,
  rowRestriction: RowRestrictionRequest,
  filterFields: FilterFields,
  locale: string | undefined,
): DatasetProvenance {
  const measureByName = new Map((dataset.measures ?? []).map((m) => [m.name, m]));
  const dimensionByName = new Map((dataset.dimensions ?? []).map((d) => [d.name, d]));
  const dimensionNames: string[] = [];
  for (const name of selection.dimensions ?? []) {
    if (typeof name === 'string' && !dimensionNames.includes(name)) dimensionNames.push(name);
  }
  const columns = new Set((answer.fields ?? []).map((f) => f.name));
  for (const { dimension: name, granularity } of selection.timeDimensions ?? []) {
    const groups = granularity !== undefined || columns.has(name);
    if (groups && dimensionByName.has(name) && !dimensionNames.includes(name)) dimensionNames.push(name);
  }
  const named = (name: string) => ({ name, label: text(dimensionByName.get(name)?.label, locale, name) });
  const dateRanges = (selection.timeDimensions ?? []).flatMap(({ dimension, dateRange }) => (
    dateRange == null ? [] : [{ ...named(dimension), dateRange }]
  ));
  return {
    kind: 'dataset',
    dataset: { name: dataset.name, label: text(dataset.label, locale, dataset.name) },
    measures: (selection.measures ?? []).map((name) => {
      const m = measureByName.get(name);
      return {
        name,
        label: text(m?.label, locale, name),
        ...optional('description', text(m?.description, locale)),
      };
    }),
    dimensions: dimensionNames.map(named),
    ...(selection.runtimeFilter !== undefined ? { runtimeFilter: selection.runtimeFilter } : {}),
    ...(filterFields.length > 0 ? { filterFields } : {}),
    ...(dateRanges.length > 0 ? { dateRanges } : {}),
    scope: rowRestriction.restricted === false ? 'all_records' : 'visible_to_you',
  } as DatasetProvenance;
}

/**
 * [#42678] The label each field a `runtimeFilter` may name is shown by, from
 * the dataset's own dimensions, so nothing is read for it.
 *
 * A filter key names a FIELD of the dataset's object (`dataset-filter-field-binding.ts`),
 * so a dimension labels the field it reads (`field`), never a field that only
 * shares its name: the dimension named for the field when there is one, else
 * the one dimension over it, unless that one groups the date into periods
 * ("Issue month" is not the name of the date). Only a dimension this caller is
 * admitted to gives its label (ADR-0100). A field no dimension reads is named by
 * its own label instead ([#45539], `ownFieldNaming`); one whose dimensions give
 * it none keeps the name the caller sent.
 */
function filterFieldLabels(
  dataset: Dataset,
  admission: Extract<DatasetCatalogAdmission, { admitted: true }> | undefined,
  locale: string | undefined,
): Map<string, string> {
  const usable = new Set(usableDeclaredMembers(dataset.dimensions, admission?.dimensions));
  const byField = new Map<string, Dataset['dimensions']>();
  for (const d of dataset.dimensions ?? []) {
    if (usable.has(d.name)) byField.set(d.field, [...(byField.get(d.field) ?? []), d]);
  }
  const labels = new Map<string, string>();
  for (const [field, dimensions] of byField) {
    const only = dimensions.length === 1 && dimensions[0].dateGranularity === undefined ? dimensions[0] : undefined;
    const label = text((dimensions.find((d) => d.name === field) ?? only)?.label, locale);
    if (label) labels.set(field, label);
  }
  return labels;
}

type FilterFields = NonNullable<DatasetProvenance['filterFields']>;

/**
 * The fields `filter` names that have a label, for `provenance.filterFields`:
 * none when two of the fields it names would read the same, so no reader
 * merges two conditions into one. A label of a field the filter does not name
 * is not told.
 */
function labelledFilterFields(filter: unknown, labels: ReadonlyMap<string, string>): FilterFields {
  const names = [...new Set(filterFieldNames(filter))];
  if (new Set(names.map((name) => labels.get(name) ?? name)).size !== names.length) return [];
  return names.flatMap((name) => {
    const label = labels.get(name);
    return label === undefined ? [] : [{ name, label }];
  });
}

/**
 * [#45042] `fields` with, on each select field, the options the filter compares
 * it with (`options`), each by its label. `compared` holds the values by field,
 * and an option the filter does not name is not told.
 *
 * A value keeps its own spelling, and is not listed, where its label would make
 * two values of the field read the same: the label of another option too, or
 * the stored value of one, or another value the filter compares.
 */
function withComparedOptions(
  fields: FilterFields,
  compared: ReadonlyMap<string, ReadonlySet<unknown>>,
  labelsOf: FilterOptionLabelRequest['labels'],
): FilterFields {
  return fields.map((field) => {
    const values = compared.get(field.name);
    const labels = labelsOf?.get(field.name);
    if (!values || !labels) return field;
    const options = [...values].flatMap((value) => {
      const label = labels.get(value);
      if (typeof value !== 'string' || !label) return [];
      const ambiguous = [...values, ...labels.keys()].some((other) => (
        other !== value && (other === label || labels.get(other) === label)
      ));
      return ambiguous ? [] : [{ value, label }];
    });
    return options.length > 0 ? { ...field, options } : field;
  });
}

/**
 * The locales a sentence the tools compose is written for: the caller's locale,
 * then the workspace default, as the door put them on the context. The user-text
 * ladder every platform-composed sentence reads (`userTextLocalesOf`), never a
 * second reading; `en` below both.
 */
function sentenceLocales(context: ExecutionContext | undefined): string[] {
  return userTextLocalesOf(context);
}

/** A saved item's `name` for the server log, or a placeholder. */
function datasetItemName(item: unknown): string {
  const name = (item as { name?: unknown } | null | undefined)?.name;
  return typeof name === 'string' && name !== '' ? name : '(unnamed dataset)';
}

function optional<K extends string, V>(key: K, value: V | undefined): { [P in K]?: V } {
  return (value === undefined ? {} : { [key]: value }) as { [P in K]?: V };
}
