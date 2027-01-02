// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * mcp-http-tools — object CRUD exposed as MCP tools, for EVERY transport.
 *
 * These are the tools an external agent (Claude Desktop / Cursor) drives, over
 * the network or down a local pipe. Every operation MUST run under the caller's
 * resolved principal: we never touch the data engine directly here, all
 * reads/writes go through an injected {@link McpDataBridge} that the host wires
 * to the SAME permission/RLS-enforcing path the REST API uses. This module owns
 * the tool *shape*; the bridge owns *execution + security*.
 *
 * [#8034] The file name says `http` for historical reasons only, and believing
 * it cost this package a transport. Until #8034 {@link registerObjectTools} and
 * {@link registerActionTools} were called from exactly one place —
 * `MCPServerRuntime.handleHttpRequest()`, on the throwaway per-request server —
 * so the LONG-LIVED server behind the stdio transport reached `tools/list` with
 * an empty registry and answered `-32601` while its `initialize` result
 * advertised `capabilities.tools`. {@link wireBridgeTools} is now the one
 * composition both transports call, so a tool added here reaches both by
 * construction and neither can silently serve a different set.
 *
 * The bridge, not the transport, is what varies: the HTTP host binds it to the
 * request's ExecutionContext, the stdio host to the `OS_MCP_STDIO_API_KEY`
 * identity (re-resolved per call, ADR-0101). Both hand the same interface here.
 *
 * SECURITY (zero-tolerance):
 *  - System objects (`sys_*`) are NOT exposed by default — fail-closed guard on
 *    every tool that takes an object name, independent of the bridge. The
 *    action tools yield PER ACTION: a `sys_*` action whose author declared
 *    `ai.exposed: true` (the bridge attests it as `aiExposed`) is listed and
 *    run like any other exposed action (#27681, ADR-0011) — no other key and
 *    no deployment switch opens one. The READ tools (list, describe, query,
 *    get one, aggregate) yield PER OBJECT the same way: a `sys_*` object whose
 *    author declared `enable.aiReadable: true` (the bridge attests it through
 *    `isAiReadExposed`, {@link McpDataBridge.aiReadExposed}) is read like any
 *    other object, under every later gate (#32442). No write tool ever opens a
 *    `sys_*` object.
 *  - The bridge is bound to the caller's principal; tools cannot widen it.
 *  - Errors are returned as tool errors (text), never thrown across the wire,
 *    and never include secrets.
 */

import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { DisplayNameObjectMeta, EngineAggregateOptions } from '@objectstack/spec/data';
// [#28550, #28609] The engine's aggregation entry. Each `aggregate_records`
// entry IS this node, so this door and the REST query door (which parses
// `FindDataRequestSchema`, whose `aggregations` are this node) judge one shape
// with one refusal.
import { AggregationNodeSchema, SEARCH_COMPANION_FIELD } from '@objectstack/spec/data';
// [#35138] ADR-0079's one reading of an object's name field
// (`nameField ?? displayNameField ?? derived`), which names a lookup group.
import { resolveDisplayField } from '@objectstack/spec/data';
// [#36167] Which served fields hold a list, read as the publish gate reads them.
import { isMultiValueField } from '@objectstack/spec/data';
// [#23529] The catalogue's spelling of `PERMISSION_DENIED`, the code whose
// `details` `errorResultFromThrown` withholds. Imported, never hand-spelled.
import { StandardErrorCode, type ErrorCode } from '@objectstack/spec/api';
// The repo's ONE not-found envelope, which the HTTP bridge's `get` throws:
// `get_record` refuses a null read with it, so both doors answer one 404.
import { pickSentenceLocale, recordNotFoundError } from '@objectstack/core';
import type { ObjectQuerySource } from '@objectstack/spec/ai';
import { composeObjectQuerySource, servedLabelsOf, type ExecutedObjectRead } from './object-query-source.js';
import {
  AMOUNT_AGGREGATE_FUNCTIONS,
  aggregateCurrencies,
  pageCurrencies,
  withCurrencies,
  type OrganizationCurrency,
} from './amount-currencies.js';
import {
  declaredFieldNamesOf,
  groupKeyColumnsOf,
  localizedDefinitionOf,
  optionLabelsOf,
  pageWithOptionValueLabels,
  VALUE_LABEL_SUFFIX,
  withNotAnOption,
  withOptionValueLabels,
  type RecordReads,
} from './option-value-labels.js';
import { SystemFieldName } from '@objectstack/spec/system';
import { NAMESPACE_PATTERN } from '@objectstack/spec/kernel';
// [#23701] The one key every door that translates the engine's unique-violation
// envelope asks (the registered code AND the class name, never message text),
// and the one classification whose arm states the wire code for it.
import { actionsDoorAnswerOf, declaredRefusalLines, declaredUserMessage, earnedAnswerOf, isEngineDuplicateRecordEnvelope, isSandboxCrash, isServerFault, logServerFault, mapDataError, resolveQueryReadLimits, resolveThrownHttpError, sandboxBusinessMessage, serverFaultProvenance, staleSummaryAnswerLines, structuredCodeAnswer, type SummaryRecomputeRefusal } from '@objectstack/types';
import {
  MCP_OAUTH_SCOPE_DATA_READ,
  MCP_OAUTH_SCOPE_DATA_WRITE,
  MCP_OAUTH_SCOPE_ACTIONS,
  MCP_OAUTH_SCOPE_METADATA_WRITE,
  // [ADR-0149 D2] The dataset pair's names and its input shapes, declared once
  // in spec. The tool `description` comes from the service-analytics
  // definition the bridge carries; nothing here restates either.
  LIST_DATASETS_TOOL_NAME,
  QUERY_DATASET_TOOL_NAME,
  ListDatasetsInputSchema,
  QueryDatasetInputSchema,
  type ListDatasetsInput,
  type ListDatasetsOutput,
  type QueryDatasetInput,
  type QueryDatasetOutput,
  // [ADR-0160 D4] `get_record_context`'s name and input shape, declared once
  // in spec; the description is the record-context service's definition.
  GET_RECORD_CONTEXT_TOOL_NAME,
  GetRecordContextInputSchema,
} from '@objectstack/spec/ai';
// [#15942 / #16293] The confirmation member the delete tools require. Imported,
// never hand-spelled: the gate that refuses and the client that retries have to
// agree on the spelling. [#34209] `run_action` and `resume_run` REFUSE the same
// spelling at their input, so they key the refusal off this constant too.
import {
  AI_ACTION_CONFIRMATION_MEMBER,
  SINGLE_DELETE_CONFIRMATION_WINDOW,
  type AIActionConfirmation,
  type AIToolDefinition,
  type ActionConfirmationRefusalReason,
  type ActionConfirmationRequiredDetails,
  type ImportObjectOpts,
  type ImportObjectResult,
  type Logger,
  type RecordDeleteTarget,
  type RemoteTable,
} from '@objectstack/spec/contracts';
import {
  validateExpression,
  introspectScope,
  inferExpressionType,
  type ExprFaultOutcome,
  type FieldRole,
} from '@objectstack/formula';
// [#32872] The publish gate's own passes at a validation rule, a formula
// field and (#33147) a flow condition, run over the served definitions (see
// `VALIDATE_SITE_MAP.gatePasses`).
// [#32872] Types only: the entry itself is loaded lazily, in `gatePassFindings`.
import type { AuthoredExpressionSite } from '@objectstack/lint';
// [#16913] The unknown-key error map every `strictToolInput` shape below is
// built with. Imported, never re-implemented: #4001 is this repo's ruling on
// silent key stripping and its explicit instruction is that the parts already
// exist ("这件事需要的零件**已经全在仓库里**"). This is the published factory
// the `packages/spec` campaign standardised on — already carried in
// `api-surface/shared.json`, so reusing it adds nothing to any public surface.
import { strictUnknownKeyError } from '@objectstack/spec/shared';
import { MAX_ECHOED_KEYS, echoedKey } from './argument-echo.js';
// [#27411] The input schemas the save/build gate parses an expression slot
// with. `validate_expression` parses with the SAME schema before it runs the
// formula checks, so a blank source gets the gate's verdict and its published
// sentence, never a second blank rule written here.
import { EvaluatedExpressionInputSchema, TemplateExpressionInputSchema } from '@objectstack/spec/shared';
import { FLOW_TRIGGER_KINDS, type FlowTriggerKind } from '@objectstack/spec/automation';
// [#33176] A flow's declared variable, as the flow declares it: the shape
// `validate_expression`'s `variables` takes at a flow condition, so a flow's
// own `variables` array is handed over as it stands and judged by the spec's
// own refusals, never a second hand-written shape.
import { FlowRefusedWritesSchema, FlowVariableSchema } from '@objectstack/spec/automation';
import {
  METADATA_UNAVAILABLE_CODE,
  metadataPartialListingSentence,
  type DiagnosedObjectListing,
} from './metadata-completeness.js';
// [#30892] The file seam and what `read_file` renders from it.
import { READ_FILE_MAX_BYTES, renderReadFile, type McpFileBridge } from './file-content.js';
import { ReadFileExtractionBusyError } from '@objectstack/core/document-text';
import { actionCallDoorFor, type McpActionCallDoor, type McpActionCallDoorFacts, type McpToolCallExtra } from './action-confirmation-elicitation.js';
// [#48181] Which deletes a person confirms, and how they are asked.
import {
  confirmDelete,
  deleteTargetFields,
  deleteTargets,
  isRecordChanged,
  type DeleteTargetFields,
  type DeleteToConfirm,
  type McpDeleteDoor,
} from './delete-confirmation.js';
import type { McpLatestPer } from './types.js';
// [ADR-0151 D3 rule 3] The delete tools' caller gate: who the call runs as, judged first.
import { DELETE_AI_SERVICE_ACCOUNT_REFUSED, judgeDeleteCaller, type McpCallerPrincipal } from './delete-caller-gate.js';
// [#35145] `expand` and `related`: the relation reads, judged before any read.
import {
  GET_RECORD_MAX_RELATED_LISTS,
  QUERY_EXPAND_MAX_FIELDS,
  RELATED_LIST_MAX_ROWS,
  judgeQueryExpand,
  judgeRelatedLists,
  relatedListWhere,
} from './mcp-relation-reads.js';
// The object-name guard's refusals, coded (ADR-0112): shared by both guards.
import { objectGuardRefusal, type ObjectGuardRefusal } from './mcp-object-guard.js';
import { appActionsFirst, rowsNamed, shortActionRows, SHORT_LIST_NOTE, type ActionRowRequest } from './action-list-answer.js';

export interface McpObjectSummary {
  name: string;
  label?: string;
  /**
   * [#34721] The object's authored `description`, present only where one is
   * authored: what a client reads to pick the object for a question.
   */
  description?: string;
  fieldCount?: number;
}

/**
 * [#35137] What {@link McpDataBridge.fieldVisibilityOf} answers for one
 * object, both halves asked AS the caller:
 *
 * - `served` — the field names the caller's own served schema shows: the
 *   object as `describe_object` serves it to this caller (ADR-0106 D1/D5, the
 *   `/meta` object door's projection), so a field removed from their schema
 *   is not in it;
 * - `readable` — the fields the security service answers this caller may
 *   READ on the object (`ISecurityService.getReadableFields`), the exact
 *   complement of what the read path's field mask deletes from a row.
 */
export interface McpFieldVisibility {
  served: readonly string[];
  readable: readonly string[];
}

/**
 * Data access seam for the HTTP MCP tools. Implemented by the runtime/dispatcher
 * so execution flows through the existing permission + RLS path bound to the
 * caller's ExecutionContext. Every method runs AS the authenticated principal.
 */
export interface McpDataBridge {
  listObjects(): Promise<McpObjectSummary[]>;
  /**
   * [#6504] The same listing, plus whether it can be trusted as COMPLETE.
   *
   * The `list_objects` tool renders its answer as `{ objects, totalCount }`,
   * and `totalCount` is a positive, numeric claim about what this environment
   * declares. During a metadata loader outage that claim is simply false, and
   * nothing in the payload lets a client tell it from a genuinely small
   * environment — the ADR-0110 D3 shape the `objectstack://objects` RESOURCE
   * already closed (PR #7721) and this TOOL did not. The two are the same
   * question asked over two transports, so they now answer it the same way.
   *
   * OPTIONAL, and its optionality is the bridge's own graceful-degradation
   * contract (same as {@link McpDataBridge.aggregate}), stacked on
   * `IMetadataService.listDiagnosed`'s: a bridge that cannot ask its metadata
   * service for a verdict omits this member, the tool behaves exactly as it did
   * before, and nothing anywhere claims completeness it did not establish.
   */
  listObjectsDiagnosed?(): Promise<DiagnosedObjectListing<McpObjectSummary>>;
  describeObject(name: string): Promise<unknown | null>;
  /**
   * [#32442, ruling A] Has the system object `name` opted its records into the
   * AI READ tools? The bridge answers with `isAiReadExposed`
   * (`@objectstack/spec/data`), the ONE reading of `enable.aiReadable`, over
   * the object's whole served definition: the stored-metadata family answers
   * `false` before the key is read, and only the boolean `true` opens.
   *
   * The read tools (`list_objects`, `describe_object`, `query_records`,
   * `get_record`, `aggregate_records`) ask it only for a `sys_*` name their
   * fail-closed guard would otherwise refuse. An attested object is then read
   * exactly like a business object: AS the caller, under the caller's
   * permissions, row-level security, the object's own read gates and field
   * masking. It never opens a write: every write tool keeps refusing `sys_*`.
   *
   * OPTIONAL and fail-closed: a bridge that omits it, or whose answer throws,
   * keeps every system object refused, exactly as before.
   */
  aiReadExposed?(name: string): Promise<boolean>;
  /**
   * [#28715] The fields of `name` that declare options — the fields a
   * formula's `label(record.<field>)` can answer on — or `null` when no such
   * object is served. Read from the same object {@link describeObject} reads,
   * through `@objectstack/formula`'s `declaresOptions`, the predicate the
   * engine builds `label()`'s map with: both bridges read the protocol's
   * served object, where a field bound to a shared `picklist` already carries
   * the list's resolved `options`.
   *
   * `validate_expression` hands it to the shared validator as
   * `ExprSchemaHint.optionFields`, so the tool refuses the `label()` call the
   * object save door refuses, in the same words. It is a member of its own,
   * not a key on {@link describeObject}'s answer: `describe_object` already
   * serves each field's `options`, and this list names the fields that carry
   * them without a second copy of the object.
   *
   * OPTIONAL, like {@link listObjectsDiagnosed}: a bridge that omits it gets
   * no `label()` target check, exactly as before (the validator's opt-in).
   */
  optionFieldsOf?(name: string): Promise<readonly string[] | null>;
  /**
   * [#32872] The object definition of `name` whole, as this caller is served
   * it — the same read {@link describeObject} projects — or `null` when no
   * such object is served. `validate_expression` hands it, with the
   * definitions of the objects the expression reads through, to
   * `@objectstack/lint`'s `judgeAuthoredSiteExpression`, so the tool gives
   * the publish gate's verdict at a `validation` / `formula` site: the passes
   * that judge what a field declares (`required`, `defaultValue`, a
   * `reference`'s target, an external binding) read the definition, which
   * `describeObject`'s projection does not carry. Never rendered to the
   * caller: only the gate's findings are. [#35138] `aggregate_records` reads
   * two facts off it the same way, a group key's declared option order and
   * an amount's fixed currency, and renders those alone.
   *
   * OPTIONAL, like {@link optionFieldsOf}: a bridge that omits it gets the
   * shared validator's verdict alone, exactly as before.
   */
  servedObjectDefinitionOf?(name: string): Promise<Record<string, unknown> | null>;
  /**
   * The object definition of `name` as {@link servedObjectDefinitionOf}
   * serves it, in the caller's locale: the `/meta` object door's translation
   * (`translateMetaList`, the one `describe_object` and the console read),
   * over the locale {@link userTextLocales} leads with on that door. `null`
   * when no such object is served. `query_records` and `aggregate_records`
   * read their labels off it alone: an option value's label beside the value
   * (`<key>__label`) and the object and field labels the `source` line names
   * (`option-value-labels.ts`). Every fact those tools read (an option
   * order, a fixed currency) stays read off {@link servedObjectDefinitionOf}.
   *
   * OPTIONAL: a bridge that omits it, or whose answer throws, labels from
   * {@link servedObjectDefinitionOf}, exactly as before.
   */
  localizedObjectDefinitionOf?(name: string): Promise<Record<string, unknown> | null>;
  query(
    object: string,
    opts: {
      where?: Record<string, unknown>;
      fields?: string[];
      limit?: number;
      offset?: number;
      orderBy?: Array<{ field: string; order: 'asc' | 'desc' }>;
      /**
       * [#35145] Reference fields of `object` to answer with the record each
       * one names (`query_records`' `expand`), one level deep. The tool has
       * judged every name and the read guard every target before it calls; the
       * bridge resolves them through the engine's one expansion path, under
       * each target's own permissions, row and field security.
       */
      expand?: string[];
      /**
       * One row per group (`query_records`' `latestPer`): the bridge hands it
       * to the engine's read as the engine's own read option, never as a query
       * key, and answers `{ object, records, hasMore }` — at most `limit`
       * groups, `hasMore` from a read of one row more, and no `total` (a row
       * count is no group count). A bridge that cannot serve it refuses.
       */
      latestPer?: McpLatestPer;
    },
  ): Promise<unknown>;
  /**
   * [ADR-0090 D10 — maintainer ruling 2026-09-08, #16549] Is a read on `object`
   * NARROWED by the agent ceiling the caller runs under?
   *
   * The transport half of the ruling's consequence (2), and it exists because
   * the deceived consumer on this surface is the **AI itself**: a delegated
   * `query_records` answering `total: 0` with no note is read by the agent as a
   * fact about the data, and it then tells a decision-maker "there are no
   * opportunities this quarter". A narrowed count must arrive WITH the
   * narrowing stated.
   *
   * OPTIONAL, with the same graceful-degradation contract as
   * {@link McpDataBridge.listObjectsDiagnosed} and
   * {@link McpDataBridge.aggregate}: a bridge bound to a principal that cannot
   * be delegated (the stdio API-key host), or wired to a security service
   * predating the probe, omits this member and the tool renders exactly what it
   * rendered before.
   *
   * ⛔ `{ narrowed: false }` and "cannot say" are deliberately the same RENDERED
   * outcome — neither may manufacture a warning. The tool states a narrowing
   * only where one was established.
   */
  diagnoseDelegation?(object: string): Promise<{ narrowed: boolean; statement?: string } | undefined>;
  /**
   * [#35137] The two framework answers `query_records` and `get_record` name
   * the fields field-level security withholds from: both asked AS the caller,
   * neither derived from rows ({@link McpFieldVisibility}). The tool layer
   * names a field only when the first shows it and the second leaves it out
   * (`withheldFieldNames`), so a field the caller's schema does not show is
   * never named.
   *
   * OPTIONAL, with the graceful-degradation contract of
   * {@link McpDataBridge.diagnoseDelegation}: a bridge that omits it, answers
   * `undefined` (no security service, or no answer from it) or throws gets no
   * `withheldFields`, and the tools render exactly what they rendered before.
   * ⛔ The probe never fails the read it annotates.
   */
  fieldVisibilityOf?(object: string): Promise<McpFieldVisibility | undefined>;
  get(object: string, id: string): Promise<unknown>;
  create(object: string, data: Record<string, unknown>): Promise<unknown>;
  update(object: string, id: string, data: Record<string, unknown>): Promise<unknown>;
  /**
   * Delete one record. With `expectedVersion` (the `updated_at` the caller read)
   * the record is deleted only while it still holds it, else `409
   * CONCURRENT_UPDATE`: sent for a delete a person confirmed.
   */
  remove(object: string, id: string, options?: { expectedVersion?: string }): Promise<unknown>;
  /**
   * [#48181] What the delete tools ask the host to know which deletes a person
   * confirms, and to reach that person ({@link McpDeleteDoor}). OPTIONAL, and
   * fail-closed: without it every delete counts as permanent, so each one asks a
   * person in their client, or is refused where the client cannot ask.
   */
  deleteDoor?: McpDeleteDoor;
  /**
   * [ADR-0151 D3 rule 3] Who this bridge runs its calls as, in the two members
   * the delete tools judge ({@link McpCallerPrincipal}): read from the context
   * the HOST admitted the caller as, never from anything a client sent.
   * `undefined` when the bridge holds no principal.
   *
   * `delete_record` and `delete_records` ask it before anything else, and refuse
   * an AI service account acting for itself (`principalKind: 'agent'`, no
   * `onBehalfOf`) whatever the call sends ({@link deleteCallerRefusal}).
   *
   * OPTIONAL in the type, so a bridge written before it still compiles, but the
   * delete tools fail CLOSED without it: a bridge that omits it, or answers
   * `undefined`, has every call to either delete tool refused, and nothing is
   * read or deleted. Every other tool is unaffected.
   */
  callerPrincipal?(): Promise<McpCallerPrincipal | undefined>;
  /**
   * GROUP BY aggregation through the ObjectQL engine's read path (RLS + the
   * FLS aggregate-input gate). OPTIONAL: a runtime that cannot route
   * aggregation through the engine simply omits it and the
   * `aggregate_records` tool is not registered (graceful degradation, same
   * contract as {@link McpActionBridge}).
   *
   * `groupBy` / `aggregations` are the engine's own declarations
   * (`EngineAggregateOptions`, #8032) rather than a hand-mirrored copy: the
   * tool's zod schema below already enforces exactly these shapes at the
   * ingress, and a private restatement is where the two had drifted — this
   * interface used to declare `function: string` against the six-name enum
   * and a `distinct?: boolean` the engine retired (#6815), silently dropping
   * any caller who believed it.
   */
  aggregate?(
    object: string,
    opts: {
      where?: Record<string, unknown>;
      groupBy?: NonNullable<EngineAggregateOptions['groupBy']>;
      aggregations: NonNullable<EngineAggregateOptions['aggregations']>;
      timezone?: string;
    },
  ): Promise<unknown[]>;
  /**
   * `aggregate_records` with an `orderBy` or a `limit`: the groups ORDERED by
   * an aggregated column (an aggregation alias or a group key's projected
   * name), CUT to at most `limit`, and `totalGroups`, how many groups existed
   * before the cut — all three computed by the driver's own statement
   * (`@objectstack/objectql` `aggregate-order-cut.ts`, which the bridge
   * reaches through `engine.aggregate`'s read option). The bridge runs it
   * through every gate {@link aggregate} runs. A driver that cannot order and
   * cut groups in its own statement refuses (`INVALID_QUERY` / 400), and the
   * bridge throws that refusal; it never orders or cuts the groups itself.
   *
   * OPTIONAL, separately from {@link aggregate}: a bridge without it registers
   * `aggregate_records` as before, and the tool refuses an `orderBy` / `limit`
   * rather than cut an unordered list (`NOT_IMPLEMENTED` / 501).
   */
  aggregateGroups?(
    object: string,
    opts: {
      where?: Record<string, unknown>;
      groupBy?: NonNullable<EngineAggregateOptions['groupBy']>;
      aggregations: NonNullable<EngineAggregateOptions['aggregations']>;
      timezone?: string;
      /**
       * A key's `rank` orders a group key by its values' positions in the list
       * (a declared option order read off the served schema), any value it
       * does not list after every listed one — the tool's own, never a caller
       * argument.
       */
      orderBy: Array<{ field: string; order: 'asc' | 'desc'; rank?: ReadonlyArray<string | number> }>;
      limit?: number;
    },
  ): Promise<{ rows: unknown[]; totalGroups: number }>;
  /**
   * [#35138] The caller's locale ladder for a sentence the tools compose into
   * a result (`ifNotRecorded`): the codes in order, the shared picker
   * (`pickSentenceLocale`, `@objectstack/core`) choosing the first language
   * the sentence is written in, `en` below all. The HTTP bridge answers
   * `userTextLocalesOf` over the request's `ExecutionContext`, the ladder the
   * dataset tools' `nextStep` reads on that door; the stdio bridge answers the
   * principal's ladder, then the i18n service's default.
   *
   * OPTIONAL: a bridge that omits it, or whose answer throws, is written to in
   * `en`.
   */
  userTextLocales?(): Promise<readonly string[]>;
  /**
   * [#47750] The default currency of the caller's organization
   * (`localization.currency`), the one an amount with no currency of its own is
   * in: `null` when the organization has set none, `undefined` when that could
   * not be read. `query_records` and `aggregate_records` name it beside such an
   * amount, and ask only when their answer holds one (`amount-currencies.ts`).
   *
   * OPTIONAL: for a bridge that omits it, or whose answer throws, nothing is
   * said about such an amount's currency.
   */
  organizationCurrency?(): Promise<OrganizationCurrency>;
  /**
   * [ADR-0149 D2] `list_datasets`: the governed datasets this caller may
   * query, each with its dimensions and measures, their business vocabulary,
   * and which of `input.terms` matched which member. Runs AS the principal
   * through the service-analytics executor; the tool layer adds and removes
   * nothing.
   *
   * OPTIONAL, under the same graceful-degradation contract as
   * {@link McpDataBridge.aggregate}: a host with no analytics service, or one
   * whose `IAnalyticsService.queryDataset` is absent, omits all three dataset
   * members ({@link listDatasets}, {@link queryDataset},
   * {@link datasetToolDefinitions}) and no dataset tool registers. The pair
   * registers only when all three are present (`registerDatasetTools`).
   */
  listDatasets?(input: ListDatasetsInput): Promise<ListDatasetsOutput>;
  /**
   * [ADR-0149 D2] `query_dataset`: one saved dataset by name and a selection
   * against it, answered with rows and the `provenance` the executor composed
   * from what ran. `maxRows` is the tool's page cap (`maxQueryLimit`, the one
   * `query_records` uses); the executor holds `selection.limit` to it.
   * OPTIONAL — see {@link listDatasets}.
   */
  queryDataset?(input: QueryDatasetInput, opts: { maxRows: number }): Promise<QueryDatasetOutput>;
  /**
   * [ADR-0149 D2] The dataset pair's `AIToolDefinition`s, as the
   * service-analytics executor defines them — the ONE definition the product
   * AI registers too. `registerDatasetTools` takes each tool's `description`
   * (the D3 selection rule the model reads) from here, so `packages/mcp`
   * holds no second copy of it. OPTIONAL — see {@link listDatasets}.
   */
  datasetToolDefinitions?(): ReadonlyArray<Pick<AIToolDefinition, 'name' | 'description'>>;
  /**
   * [#35442] `search_package_docs`: the installed apps' manual pages (their
   * `doc` items) whose title, a heading or text contains one of
   * `input.terms`, ranked and capped at `opts.maxResults`; [#38445] with no
   * hit, the pages the caller may read as `contents`, capped at
   * `opts.maxContents`. Runs AS the
   * principal: the host reads the docs through the ADR-0046 §6.7 docs-audience
   * gate, so a page the caller may not read is never searched. On an OAuth
   * grant the audience is the delegating person's own permission sets.
   *
   * OPTIONAL: a host that cannot read docs for the caller omits both doc
   * members ({@link searchPackageDocs}, {@link readPackageDoc}) and neither
   * doc tool registers. The pair registers only when both are present
   * (`registerPackageDocTools`).
   */
  searchPackageDocs?(
    input: SearchPackageDocsInput,
    opts: { maxResults: number; maxContents: number },
  ): Promise<SearchPackageDocsOutput>;
  /**
   * [#35442] `read_package_doc`: one manual page by name, as this caller may
   * read it, or a coded refusal (a page the caller may not read answers as
   * not found). OPTIONAL — see {@link searchPackageDocs}.
   */
  readPackageDoc?(input: ReadPackageDocInput): Promise<ReadPackageDocOutput>;
  /**
   * [ADR-0149 D2] `search_knowledge`: the passages of the app's knowledge
   * sources that answer `input.query`, from the sources whose `aiExposed` is
   * not `false`. Runs AS the principal through the knowledge service's one
   * executor (`@objectstack/service-knowledge`, `createKnowledgeTools`), which
   * re-checks every object-source hit against the caller's row-level
   * security; the tool layer adds and removes nothing.
   *
   * OPTIONAL: a host with no `knowledge` service, or one whose service carries
   * no `knowledgeTools`, omits both knowledge members ({@link searchKnowledge},
   * {@link knowledgeToolDefinitions}) and the tool does not register.
   */
  searchKnowledge?(input: Record<string, unknown>): Promise<unknown>;
  /**
   * [ADR-0149 D2] The knowledge tool's `AIToolDefinition`, as the knowledge
   * service defines it: `registerKnowledgeTools` registers `search_knowledge`
   * under that definition's description and argument schema, so
   * `packages/mcp` holds no second copy of either. OPTIONAL — see
   * {@link searchKnowledge}.
   */
  knowledgeToolDefinitions?(): ReadonlyArray<Pick<AIToolDefinition, 'name' | 'description' | 'parameters'>>;
  /**
   * [ADR-0160 D4] `get_record_context`: one record through its context pack,
   * read AS the principal by the record-context service's one executor
   * (`@objectstack/service-record-context`, `executeGetRecordContext`). The
   * bridge builds the executor's door from its own read members and the
   * tool layer's read guard (`opts.readGuard`, the system-object refusal and
   * its AI-read attestation, the guard every read tool asks), so the tool
   * adds no gate and skips none. Refuses by throwing an ADR-0112 coded error.
   *
   * OPTIONAL: a host with no `record-context` service omits both members
   * ({@link getRecordContext}, {@link recordContextToolDefinitions}) and the
   * tool does not register.
   */
  getRecordContext?(
    input: Record<string, unknown>,
    opts: { readGuard: (objectName: string) => Promise<string | undefined> },
  ): Promise<unknown>;
  /**
   * [ADR-0160 D4] The tool's `AIToolDefinition`, as the record-context service
   * defines it: the tool registers under that definition's description, so
   * `packages/mcp` holds no second copy. OPTIONAL — see {@link getRecordContext}.
   */
  recordContextToolDefinitions?(): ReadonlyArray<Pick<AIToolDefinition, 'name' | 'description'>>;
  /**
   * [#38363] `get_current_user`: who is signed in on this connection, as the
   * caller may read it about themselves ({@link McpCurrentUser}). Every read
   * behind it runs AS the principal, under the same permissions, row-level
   * security and field masking every other member runs under: a record the
   * caller may not read is left out, never named. It answers nothing about
   * any other user and writes nothing.
   *
   * OPTIONAL: a bridge that cannot resolve its principal's identity (the
   * stdio API-key host) omits it, and the tool does not register.
   */
  currentUser?(): Promise<McpCurrentUser>;
}

/**
 * [#38363] One business unit in {@link McpCurrentUser.businessUnits}: the
 * fields of its `sys_business_unit` row the caller read.
 */
export interface McpBusinessUnitFact {
  id: string;
  name?: string;
  /** The unit's `kind` (company, division, department, …), where it carries one. */
  kind?: string;
}

/**
 * [#38363] What `get_current_user` answers: the caller's own facts, each read
 * with the caller's own permissions. A key is absent when its fact is not
 * recorded or not readable; `businessUnitNote` says which, so an absent unit
 * never reads as "no unit".
 */
export interface McpCurrentUser {
  /** The signed-in user: their id, and their display name where readable. Absent for a connection with no user. */
  user?: { id: string; name?: string };
  /** The active organization: its id, and its name where readable. Absent when the session has none. */
  organization?: { id: string; name?: string };
  /**
   * The primary business unit first, then each parent unit up to the top of
   * the tree, as far as the caller may read them. Absent when no unit is
   * readable or recorded.
   */
  businessUnits?: McpBusinessUnitFact[];
  /** Why the business units end where they do, when they are not the whole chain up to the top. */
  businessUnitNote?: string;
  /**
   * [#40165] Where the caller's business unit is (province and city, as an
   * administrator wrote it), and where the value came from: the caller's own
   * unit, the nearest parent unit that carries one (named), or Company
   * Settings' state and city when no unit on the chain carries one and no
   * company unit sits on it. Absent when none of these answers, including at
   * a company unit with no location, where the resolution stops.
   */
  location?: McpCallerLocation;
}

/** [#40165] {@link McpCurrentUser.location}: the value and its source. */
export interface McpCallerLocation {
  value: string;
  source: 'own_unit' | 'parent_unit' | 'company_settings';
  /** The unit the value was read from, for `own_unit` and `parent_unit`. */
  businessUnit?: { id: string; name?: string };
}

/** [#35442] Where a manual page lives: its name, app, title, manual and the console address to cite. */
export interface McpPackageDocAddress {
  /** The page's name: what `read_package_doc` takes. */
  name: string;
  /** The app (package) that ships the page. */
  package?: string;
  /** The page's title, in the locale it was read or matched in. */
  title: string;
  /** The manual (book) the page opens in. */
  book?: { name: string; label?: string };
  /** The console address of the page (`/_console/apps/PACKAGE/docs/BOOK/NAME`), to cite as the source. */
  url?: string;
}

/** [#35442] One `search_package_docs` hit. */
export interface McpPackageDocHit extends McpPackageDocAddress {
  /** The best place a term was found: the title, a heading, or the text. */
  matchedOn: 'title' | 'heading' | 'text';
  /** The terms this page contains. */
  matchedTerms: string[];
  /** The heading a term was found under or in, when there is one. */
  heading?: string;
  /** A short passage around the first match. */
  excerpt: string;
  /** The translation the match was found in, when it was not the page's base text. */
  locale?: string;
}

/** [#35442] `search_package_docs` input. */
export interface SearchPackageDocsInput {
  terms: string[];
  package?: string;
}

/** [#35442] `search_package_docs` answer. */
export interface SearchPackageDocsOutput {
  terms: string[];
  results: McpPackageDocHit[];
  /** More pages matched than `results` carries. */
  truncated: boolean;
  /**
   * [#38445] Only when `results` is empty: the manual pages this caller may
   * read (within `package` when it was sent), in the order the manuals list
   * them, at most {@link PACKAGE_DOC_CONTENTS_MAX_ENTRIES}, so the model can
   * pick one by its title. Absent when there are hits.
   */
  contents?: McpPackageDocAddress[];
  /** [#38445] Beside `contents`: more readable pages exist than it lists. Absent when there are hits. */
  contentsTruncated?: boolean;
}

/** [#35442] `read_package_doc` input. */
export interface ReadPackageDocInput {
  name: string;
  package?: string;
  locale?: string;
}

/** [#35442] `read_package_doc` answer: the page's Markdown content and where it lives. */
export interface ReadPackageDocOutput extends McpPackageDocAddress {
  description?: string;
  /** The translation served, when it was not the page's base text. */
  locale?: string;
  content: string;
}

export interface RegisterObjectToolsOptions {
  /** Expose `sys_*` system objects too. Default false (fail-closed). */
  allowSystemObjects?: boolean;
  /** Hard cap on `query_records` page size. Default 50. */
  maxQueryLimit?: number;
  /**
   * OAuth 2.1 scopes granted to the caller's access token (#2698).
   * UNDEFINED = not scope-limited (API-key / session provenance) — the full
   * principal-bound tool surface registers, today's behavior. An ARRAY
   * narrows registration to the granted tool families, fail-closed:
   * `data:read` → list/describe/query/get, `data:write` → create/update/
   * delete, `actions:execute` → list_actions/run_action. An empty array
   * registers nothing. Scopes only bound the tool surface — every call
   * still runs under the principal's permissions and RLS.
   */
  grantedScopes?: readonly string[];
  /**
   * [#37666] Where a tool's 5xx fault lines go (`logServerFault`,
   * `@objectstack/types`, and `run_action` / `resume_run`'s operator lines):
   * the host's logger, so they go through its sink and its configured redact
   * list. `MCPServerRuntime` hands its own (the kernel's `ObjectLogger`,
   * through the plugin context). Omitted, the lines fall back to the console.
   * It changes where a line is written, never what the tool answers.
   */
  logger?: Logger;
}

/** One declared input parameter of a business action, LLM-facing. */
export interface McpActionParamSummary {
  name: string;
  /**
   * The JSON type of the value to send, for a declared param and for an input
   * of a flow whose action declares no params alike. Where the word leaves
   * something unsaid that the param's type settles (a list of record ids, an
   * object with lat and lng), `description` ends with it; what any other array
   * or object holds is not described.
   */
  type?: 'string' | 'number' | 'boolean' | 'array' | 'object';
  required?: boolean;
  description?: string;
  /** Allowed values, when the param (or its backing field) is an enum. */
  enum?: string[];
}

/**
 * A business action the caller may invoke: the row {@link McpActionBridge.listActions}
 * hands over, and the full row `list_actions` answers a call that names it.
 * Asked for no action, `list_actions` answers a short row of it
 * (`McpActionShortRow`, `./action-list-answer.ts`).
 * Mirrors {@link McpObjectSummary} for the action surface: enough for an agent
 * to decide whether and how to call `run_action`, nothing engine-internal.
 */
export interface McpActionSummary {
  /** Declarative action name — the identifier passed to `run_action`. */
  name: string;
  /** The object the action operates on (omitted for object-less actions). */
  objectName?: string;
  /**
   * [ADR-0150 D2/D5] The manifest namespace of the package that holds the
   * action, passed to `run_action` as `namespace` to name this one action
   * where two packages hold its name. Absent for an environment-authored
   * action, or one whose package the host cannot place.
   */
  namespace?: string;
  /**
   * [ADR-0150 D6] The action's AI face: `deriveAiFaceName` over its address —
   * `OBJECT-ACTION` for an action bound to an object, `NS-NAME` for a
   * package's object-less action, the bare name for an environment one. The
   * flat name a model provider lists the action under. Left off a row whose
   * face another listed action derives too: `list_actions` then names that
   * face once, under `refusedFaces`, with every action that derives it.
   */
  face?: string;
  /** Human label. */
  label?: string;
  /** What the action does (the authored `ai.description` when present). */
  description?: string;
  /** Dispatch kind: `script` | `flow` | `api`. */
  type?: string;
  /** True when the action acts on a row and so needs a `recordId`. */
  requiresRecord?: boolean;
  /** True when the action is destructive / an author flagged it for confirmation. */
  requiresConfirmation?: boolean;
  /**
   * The conditions the action declares that only hide (`visible`) or grey
   * (`disabled`) its button. `run_action` does not check them, so it runs the
   * action on a record the button would be hidden or greyed for. An agent
   * reads the record and decides, or asks its user, before running the action
   * on such a record. Only the names are listed: a condition can read fields
   * the caller is not shown. Absent when the action declares no such
   * condition; a plain `true` / `false` is not one.
   */
  displayOnlyConditions?: Array<'visible' | 'disabled'>;
  /**
   * True when the action's author opted it into the AI surface
   * (`ai: { exposed: true, description }`, ADR-0011), as the bridge read it off
   * the declaration. With `allowSystemObjects` off, an action on a `sys_*`
   * object is listed and run ONLY when this is `true` (#27681): the tool layer
   * never sees the declaration, so a bridge that does not attest it keeps
   * every system-object action hidden and refused, exactly as before.
   */
  aiExposed?: boolean;
  /**
   * True when a package of the platform's own declares the action, whatever
   * object it is on: an app may declare one on a `sys_*` object, and that one
   * is the app's. `list_actions` puts the app's actions first and may shorten
   * the description of a platform one on its short row; it reads this and does
   * not answer it. A bridge that cannot tell leaves it off, and the action is
   * listed as the app's: whole, among the first.
   */
  platformOwned?: true;
  /** Declared input parameters. */
  params?: McpActionParamSummary[];
  /**
   * Present when `run_action` would refuse this action for THIS caller: an
   * `api` action whose target endpoint does not accept the credential the
   * caller connected with (an OAuth access token is honoured on the MCP
   * endpoint only, so an endpoint outside it cannot read it); an action
   * declaring `ai.requiresConfirmation: true` listed for an AI service
   * account, which never confirms an action for itself (ADR-0151 D3 rule 3);
   * or an `api` action whose target is an organization endpoint the caller's
   * membership role in this organization does not reach (inviting, removing a
   * member, editing the organization or its teams), which that endpoint
   * refuses; or an `operation: 'update'` action on an object the caller has
   * no edit permission on (a refusal that depends on the record is not
   * marked: no record is named yet); or an action this deployment withholds
   * from everyone through the feature gate it declares
   * (`PUBLIC_AUTH_FEATURES`, read by spec's `resolveActionAvailability`: on a
   * cloud-managed environment, the invitation and membership actions the
   * hosting organisation manages). The
   * action is still listed, so an agent can tell its user why it cannot run
   * it; `code` is the error code `run_action` answers with (`UNAUTHENTICATED`
   * for the credential, `ACTION_CONFIRMATION_REQUIRED` for the account,
   * `PERMISSION_DENIED` for the membership role and the edit permission,
   * `RESOURCE_CONFLICT` for the deployment, `ACTION_DISABLED` for an action an
   * administrator turned off), `reason` the sentence that says why, including
   * what would let the action run or where the change is made instead. Absent
   * when the action can be run.
   */
  unavailable?: McpActionUnavailable;
}

/** Why `run_action` would refuse a listed action for this caller ({@link McpActionSummary.unavailable}). */
export interface McpActionUnavailable {
  /** The standard error code `run_action` answers with. */
  code: string;
  /** The refusal sentence `run_action` carries: why, and what would let the action run or where the change is made instead. */
  reason: string;
}

/**
 * Action-execution seam for the HTTP MCP tools. Implemented by the runtime so
 * resolution + dispatch flows through the framework's own action mechanism
 * (`IDataEngine.executeAction` / automation flow runner) bound to the caller's
 * ExecutionContext — the SAME permission + RLS path the REST `/actions/...`
 * endpoint uses. Every method runs AS the authenticated principal.
 *
 * Deliberately decoupled from {@link McpDataBridge}: a runtime that cannot
 * resolve the action mechanism simply does not implement this, and the action
 * tools are then not registered (graceful degradation — see
 * `registerActionTools`). Bridging here is direct framework-contract access; it
 * does NOT depend on `@objectstack/service-ai`.
 */
export interface McpActionBridge {
  /** Actions the caller may run, already filtered by permission + visibility. */
  listActions(): Promise<McpActionSummary[]>;
  /**
   * Invoke an action by its declarative name. Resolves the action (optionally
   * scoped by `objectName` to disambiguate), enforces its `requiredPermissions`
   * as the caller, loads the subject record under RLS when row-context, then
   * dispatches through the framework action runner. Throws on
   * denial / not-found / handler failure so the tool surfaces a tool-error.
   * [#33690] An action declaring `ai.requiresConfirmation: true` is not run:
   * the host hands it to the person and resolves to the contract's
   * `ActionConfirmationPending` (`status: 'pending_confirmation'`), which the
   * tool relays as its successful result; the request's `confirm` is not read.
   * [#33712] When the tool passes `door` (the client advertised
   * `elicitation` on a door that can carry a request to it), the host asks
   * the person through `door.elicitConfirmation` first, once every admission
   * gate has passed: `accept` runs the call, any other answer refuses it, and
   * nothing is handed off. Without `door` the call is handed off as above.
   * [#34325] `facts.elicitsCapableClients`, passed only without `door`, says
   * this door would have asked a client that advertised `elicitation`: the
   * `no_confirmation_service` refusal then names that route too. A bridge
   * that does not read `facts` answers exactly as before.
   */
  runAction(
    name: string,
    input: {
      objectName?: string;
      /**
       * [ADR-0150 D5] The namespace of the package whose action is meant: the
       * exact qualifier. Omitted, the bare name resolves as it always has,
       * and a name two packages hold is refused naming both.
       */
      namespace?: string;
      recordId?: string;
      params?: Record<string, unknown>;
    } & AIActionConfirmation,
    door?: McpActionCallDoor,
    facts?: McpActionCallDoorFacts,
  ): Promise<unknown>;
  /**
   * [#30771] The capability refusal `runAction` would throw for an action on
   * `objectName` that {@link listActions} leaves out because the caller lacks
   * its declared `requiredPermissions` — `{ code, status, message }`, the same
   * values the by-name call throws. `undefined` for anything else (not
   * declared, not exposed to AI), so `run_action`'s scoped `sys_*` pre-screen
   * keeps its system-object refusal there. Runs nothing.
   *
   * OPTIONAL: a bridge without it keeps the system-object refusal for every
   * `sys_*` action its listing leaves out, as before.
   */
  capabilityRefusal?(name: string, objectName: string): Promise<ThrownRefusalEnvelope | undefined>;
  /**
   * [#46717] Throws what {@link runAction} would throw for this address
   * whatever the call carries, and resolves where that depends on the call.
   * Runs nothing. `list_actions` asks it about an action it is asked for by
   * name and does not list at that address for the caller, so the two tools
   * answer alike.
   *
   * OPTIONAL: without it such a request is answered `404`, naming only what
   * the caller sent.
   */
  refuseUnlistedAction?(name: string, input: { objectName?: string; namespace?: string }): Promise<void>;
  /**
   * [#15705] Continue a run that `runAction` answered with `status: 'paused'`
   * and a `screen`, submitting that screen's field values as `values`.
   * `screenNodeId` names the screen they answer (`screen.nodeId`): the host
   * refuses them, and moves nothing, when the run is on another one.
   * `screenVisitId` names the one showing of it (`screen.visitId`), the same way.
   *
   * The host admits the call only where `runAction` would admit starting the
   * same flow on the same record for this caller. That means the run was
   * started by this caller, an AI-exposed flow action the caller may run
   * targets the run's flow, the subject record is still readable by the
   * caller, and the run is parked on a screen. Resolves to `runAction`'s
   * envelope (`{ ok, action, objectName, recordId?, result }`). A run that
   * pauses on its next screen comes back paused again. Throws on refusal, with
   * the ADR-0112 `code` / `status` on the thrown value. [#33690] A resume of a
   * gated action resolves to `ActionConfirmationPending` instead, as
   * {@link runAction} does, and the run stays parked. [#33712] `door` as on
   * {@link runAction}: an elicited `accept` resumes the run, any other
   * answer refuses it and the run stays parked. [#34325] `facts` as on
   * {@link runAction}.
   *
   * OPTIONAL, like {@link McpDataBridge.aggregate}. A host that cannot resume
   * runs omits it, and `resume_run` is then not registered.
   */
  resumeRun?(
    runId: string,
    input: { values?: Record<string, unknown>; screenNodeId?: string; screenVisitId?: string } & AIActionConfirmation,
    door?: McpActionCallDoor,
    facts?: McpActionCallDoorFacts,
  ): Promise<unknown>;
}

/**
 * [#27745] The federation seam: list a federated datasource's remote tables
 * (an OData datasource's entity sets) and import one as a live federated
 * object — the same `IExternalDatasourceService` calls Studio's datasource
 * page makes (`GET …/external/tables`, `POST …/tables/:remote/import`).
 *
 * The host binds both to the caller and refuses as the REST routes refuse:
 * listing needs the federation READ capability, importing the READ capability
 * AND the WRITE one — the import answers with the remote table's structure,
 * which needs the read capability on every door
 * (`FEDERATION_READ_CAPABILITY` / `FEDERATION_WRITE_CAPABILITY`, judged by
 * `federationCapabilityRefusal`, `@objectstack/rest`), thrown with the
 * ADR-0112 `code` / `status`.
 *
 * OPTIONAL as a pair: a bridge without both registers neither tool. The
 * runtime's bridge carries both and answers `503 SERVICE_UNAVAILABLE` per call
 * on a host with no `external-datasource` service, as the REST twin does.
 */
export interface McpFederationBridge {
  listRemoteTables(datasource: string, opts: { schema?: string }): Promise<RemoteTable[]>;
  importObject(
    datasource: string,
    remoteName: string,
    opts: Pick<ImportObjectOpts, 'name' | 'writable' | 'organizationScope' | 'rename'>,
  ): Promise<ImportObjectResult>;
}

export interface RegisterActionToolsOptions {
  /**
   * Expose actions on `sys_*` system objects too. Default false (fail-closed):
   * a `sys_*` action is then listed and run only when the bridge attests its
   * author's AI opt-in ({@link McpActionSummary.aiExposed}). This option opens
   * the TOOL layer's filter only; the runtime bridge still requires the
   * per-action opt-in for every `sys_*` action (#27681).
   */
  allowSystemObjects?: boolean;
  /**
   * OAuth 2.1 scopes granted to the caller's access token (#2698) — same
   * contract as {@link RegisterObjectToolsOptions.grantedScopes}. The action
   * tools require `actions:execute`; undefined = not scope-limited.
   */
  grantedScopes?: readonly string[];
  /** [#37666] `list_actions`', `run_action`'s and `resume_run`'s fault lines, as {@link RegisterObjectToolsOptions.logger}. */
  logger?: Logger;
}

const DEFAULT_MAX_LIMIT = 50;

/** The most partition fields, and the most order keys, one `latestPer` may name (the engine's own bound). */
const LATEST_PER_MAX_KEYS = 3;

/**
 * [latest per group] `query_records`' answer under `latestPer`, from the
 * bridge's `{ object, records, hasMore }`: the records (at most `limit`
 * groups) and `hasMore`, which {@link servedQueryPage} turns into
 * `truncated: true` as for any capped page. No `total`: a row count is no
 * group count. An answer that is not that shape — a bridge that served the
 * read as an ordinary list — is no answer, and is refused.
 */
function latestPerAnswer(
  objectName: string,
  result: unknown,
): { object: unknown; records: unknown[]; hasMore: boolean } {
  const answer = result as { object?: unknown; records?: unknown; hasMore?: unknown; total?: unknown } | null;
  if (!answer || !Array.isArray(answer.records) || typeof answer.hasMore !== 'boolean' || answer.total !== undefined) {
    const err = new Error(
      `query_records on '${objectName}' with latestPer: this host's data bridge did not serve one record per group, `
      + 'so its rows are not the answer and none is returned.',
    ) as Error & { code?: string; status?: number };
    err.code = StandardErrorCode.enum.INTERNAL_ERROR;
    err.status = 500;
    throw err;
  }
  return {
    object: answer.object ?? objectName,
    records: answer.records,
    hasMore: answer.hasMore,
  };
}

/** A `sys_`-prefixed object is a system table — off-limits to external agents. */
function isSystemObject(name: string): boolean {
  return /^sys_/i.test(name);
}

/** `items` kept where `keep` answers true, asked concurrently, in order. */
async function filterAsync<T>(items: readonly T[], keep: (item: T) => Promise<boolean>): Promise<T[]> {
  const verdicts = await Promise.all(items.map(keep));
  return items.filter((_, i) => verdicts[i]);
}

/**
 * [#27681] Whether the action tools may list a summary with `allowSystemObjects`
 * off: any action not on a `sys_*` object, and a `sys_*` one only when the
 * bridge attests its author's `ai.exposed` opt-in. ONE predicate for
 * `list_actions` and `run_action`, so the two cannot disagree about a system
 * object's action.
 */
function isListableAction(action: McpActionSummary): boolean {
  return !action.objectName || !isSystemObject(action.objectName) || action.aiExposed === true;
}

/** The rows `list_actions` may show and `run_action` may read a face from. */
function visibleActions(listed: readonly McpActionSummary[], allowSystem: boolean): readonly McpActionSummary[] {
  return allowSystem ? listed : listed.filter(isListableAction);
}

/**
 * [ADR-0150 D6, Q3] The face list's duplicate refusal on `list_actions`: a face
 * two listed actions derive is named ONCE, with every action that derives it,
 * and left off each of those rows — never one of them picked to carry it, and
 * never a row dropped (each stays addressable by `namespace`, `objectName` and
 * `name`). Rows without a face pass through unchanged.
 */
function faceListOfActions(actions: readonly McpActionSummary[]): {
  actions: McpActionSummary[];
  refusedFaces: Array<{ face: string; reason: string }>;
} {
  const byFace = new Map<string, McpActionSummary[]>();
  for (const action of actions) {
    if (typeof action.face !== 'string') continue;
    const holders = byFace.get(action.face);
    if (holders) holders.push(action);
    else byFace.set(action.face, [action]);
  }
  const refusedFaces: Array<{ face: string; reason: string }> = [];
  for (const [face, holders] of byFace) {
    if (holders.length < 2) continue;
    const named = holders.map((a) =>
      `action "${a.name}"${a.objectName ? ` on "${a.objectName}"` : ''}`
      + (a.namespace ? ` of namespace "${a.namespace}"` : ' authored in this environment'));
    refusedFaces.push({
      face,
      reason: `The face "${face}" is derived for ${holders.length} actions: ${named.join('; ')}. `
        + 'A face names one action, so none of them is listed under it: call each by its name, objectName '
        + 'and namespace.',
    });
  }
  if (refusedFaces.length === 0) return { actions: [...actions], refusedFaces };
  const refused = new Set(refusedFaces.map((r) => r.face));
  return {
    actions: actions.map((a) => {
      if (typeof a.face !== 'string' || !refused.has(a.face)) return a;
      const { face: _face, ...rest } = a;
      return rest;
    }),
    refusedFaces,
  };
}

/**
 * [ADR-0150 D6] Whether `run_action`'s `actionName` is a listed face rather
 * than an action name. No action name admits `-` (`SnakeCaseIdentifierSchema`),
 * and both ruled face forms (`OBJECT-ACTION`, `NS-NAME`, and the hashed long
 * form) carry one, so a `-` names a face and a name never collides with one.
 */
function isActionFace(actionName: string): boolean {
  return actionName.includes('-');
}

/** The address a listed face names: what `run_action` forwards to the bridge. */
interface ResolvedActionFace {
  name: string;
  objectName?: string;
  namespace?: string;
}

/**
 * [ADR-0150 D6] The face resolution of `run_action` and of a `list_actions` call
 * that names an action: a face is read back against `visible`, the caller's OWN
 * listed rows after the listing's visibility filter, with its refused-face
 * rule, so both accept exactly the faces this caller's rows carry. Two actions bound under one name (the
 * platform binds `invite_user` to four objects) list one row each, and each
 * row's face names that one binding, where the bare name is refused as
 * ambiguous.
 *
 * Answers the resolved address, or the tool error: a face no visible row
 * carries is not found, as an unknown name is; a face given with an
 * `objectName` or `namespace` that names another binding is refused, never
 * resolved in favour of either.
 */
function resolveActionFace(
  visible: readonly McpActionSummary[],
  face: string,
  objectName: string | undefined,
  namespace: string | undefined,
): { address: ResolvedActionFace; index: number } | { refusal: ReturnType<typeof codedErrorResult> } {
  const faced = faceListOfActions(visible);
  const index = faced.actions.findIndex((a) => a.face === face);
  const row = faced.actions[index];
  if (!row) {
    const shared = faced.refusedFaces.find((r) => r.face === face);
    return {
      refusal: codedErrorResult({
        code: StandardErrorCode.enum.RESOURCE_NOT_FOUND,
        status: 404,
        message: shared
          ? `Action face "${face}" names no one action: ${shared.reason}`
          : `Action face "${face}" not found: list_actions lists no action under that face for you. `
            + 'Pass a face list_actions lists, or the action\'s name with its objectName and namespace.',
      }),
    };
  }
  const disagrees: string[] = [];
  if (objectName !== undefined && objectName !== row.objectName) {
    disagrees.push(`objectName "${objectName}" (the face's is ${row.objectName ? `"${row.objectName}"` : 'none'})`);
  }
  if (namespace !== undefined && namespace !== row.namespace) {
    disagrees.push(`namespace "${namespace}" (the face's is ${row.namespace ? `"${row.namespace}"` : 'none'})`);
  }
  if (disagrees.length > 0) {
    return {
      refusal: codedErrorResult({
        code: StandardErrorCode.enum.VALIDATION_ERROR,
        status: 400,
        message: `Action face "${face}" names action "${row.name}", but the call also passes ${disagrees.join(' and ')}. `
          + 'Pass the face alone, or the name with its own objectName and namespace.',
      }),
    };
  }
  return { address: { name: row.name, objectName: row.objectName, namespace: row.namespace }, index };
}

/**
 * `run_action`'s refusal of a system object's action its author did not
 * expose to AI: `403 PERMISSION_DENIED` beside the sentence, the answer the
 * runtime's `ai`-posture door, `resume_run` and the record tools' object guard
 * ({@link objectGuardRefusal}) give for the same condition. An authorization
 * verdict, never an argument fault, so an agent stops rather than retrying.
 */
function systemObjectActionRefusal(actionName: string, objectName: string): ObjectGuardRefusal {
  return {
    code: StandardErrorCode.enum.PERMISSION_DENIED,
    status: 403,
    message:
      `Action "${actionName}" on system object "${objectName}" is not exposed via MCP: a system object's action is ` +
      'reachable only when its author exposed it to AI (ai.exposed) and list_actions lists it for you',
  };
}

/**
 * What a call naming an action of a `sys_*` object that is not listed for the
 * caller is answered. [#30771] An exposed action the caller's declared gate
 * refuses is left out of the listing too: it answers that gate's refusal, the
 * one the by-name call gets, not the system-object sentence.
 */
async function unlistedSystemActionRefusal(bridge: McpActionBridge, actionName: string, objectName: string) {
  const refusal = await bridge.capabilityRefusal?.(actionName, objectName);
  if (refusal) return errorResultWithCode(Object.assign(new Error(refusal.message), refusal));
  return codedErrorResult(systemObjectActionRefusal(actionName, objectName));
}

/**
 * [#46717] `list_actions` asked for an action, an object's or a namespace's:
 * the full rows of the visible actions it names. An action asked by name is
 * answered as `run_action` answers the same address: refused where that
 * refuses it, so asking here tells a caller nothing running it would not. An
 * object or a namespace alone gets one `404` whether or not it exists.
 */
async function actionDetails(
  bridge: McpActionBridge,
  allowSystem: boolean,
  visible: readonly McpActionSummary[],
  ask: ActionRowRequest,
  logger: Logger | undefined,
) {
  const { name, objectName, namespace } = ask;
  let indexes: number[];
  if (name !== undefined && isActionFace(name)) {
    const resolved = resolveActionFace(visible, name, objectName, namespace);
    if ('refusal' in resolved) return resolved.refusal;
    indexes = [resolved.index];
  } else {
    indexes = rowsNamed(visible, ask);
  }
  // A row on another object than the one asked for is the namespace's
  // object-less action (`rowsNamed`), which `run_action` runs only where the
  // object has none of that name. The caller may be listed none and the object
  // still have one, so the same refusals are asked before the row is shown.
  const answersTheAddress = indexes.length > 0
    && (objectName === undefined || indexes.every((i) => visible[i].objectName === objectName));
  if (name !== undefined && !answersTheAddress) {
    if (objectName !== undefined && !allowSystem && isSystemObject(objectName)) {
      return unlistedSystemActionRefusal(bridge, name, objectName);
    }
    try {
      await bridge.refuseUnlistedAction?.(name, {
        ...(objectName !== undefined ? { objectName } : {}),
        ...(namespace !== undefined ? { namespace } : {}),
      });
    } catch (err) {
      return errorResultFromThrown(err, `list_actions ${name}`, objectName, logger);
    }
  }
  if (indexes.length > 0) {
    const faced = faceListOfActions(visible);
    const actions = indexes.map((i) => {
      const { platformOwned: _platformOwned, ...row } = faced.actions[i];
      return row;
    });
    const refusedFaces = faced.refusedFaces.filter((r) => indexes.some((i) => visible[i].face === r.face));
    return textResult({ actions, totalCount: actions.length, ...(refusedFaces.length > 0 ? { refusedFaces } : {}) });
  }
  const where = (objectName !== undefined ? ` on object "${objectName}"` : '')
    + (namespace !== undefined ? ` in namespace "${namespace}"` : '');
  return codedErrorResult({
    code: StandardErrorCode.enum.RESOURCE_NOT_FOUND,
    status: 404,
    message: `list_actions lists no action${name !== undefined ? ` named "${name}"` : ''}${where} for you. `
      + 'Call it with no arguments for every action you may run.',
  });
}

function textResult(value: unknown) {
  return { content: [{ type: 'text' as const, text: jsonText(value) }] };
}

function errorResult(message: string) {
  return { content: [{ type: 'text' as const, text: message }], isError: true as const };
}

/**
 * [#35138] The object `objectName` as this caller is served it
 * ({@link McpDataBridge.servedObjectDefinitionOf}), or `undefined` when the
 * bridge cannot say (no member, no object, or a throw). `aggregate_records`
 * reads a group key's declared options and an amount's fixed currency off its
 * field map ({@link fieldMapOf}), and the read tools' `source` line the labels
 * it names fields by. A field the caller's view removed is not in it, so
 * nothing read from it names a field the caller cannot see. ⛔ This read never
 * fails the answer it annotates: without it the tool renders what it rendered
 * before, and the line names the caller's own names.
 */
async function servedDefinitionOf(
  bridge: McpDataBridge,
  objectName: string,
): Promise<Record<string, unknown> | undefined> {
  if (typeof bridge.servedObjectDefinitionOf !== 'function') return undefined;
  try {
    return (await bridge.servedObjectDefinitionOf(objectName)) ?? undefined;
  } catch {
    return undefined;
  }
}

/** A served definition's name-keyed field map, or `undefined` when it carries none. */
function fieldMapOf(def: Record<string, unknown> | undefined): Record<string, unknown> | undefined {
  const fields = def?.fields;
  return fields !== null && typeof fields === 'object' && !Array.isArray(fields)
    ? (fields as Record<string, unknown>)
    : undefined;
}

/** The served field `name`, or `undefined` when the caller's view has no such field. */
function servedFieldOf(fields: Record<string, unknown>, name: unknown): Record<string, unknown> | undefined {
  if (typeof name !== 'string' || !Object.prototype.hasOwnProperty.call(fields, name)) return undefined;
  const def = fields[name];
  return def !== null && typeof def === 'object' ? (def as Record<string, unknown>) : undefined;
}

/**
 * [#36167] The fields of the served definition `def` that hold a list, read
 * through `isMultiValueField` (`@objectstack/spec/data`), the predicate the
 * publish gate reads them with, among the field names the tool judges with;
 * `undefined` when there is no definition.
 */
function multiValueFieldsOfServed(
  def: Record<string, unknown> | null,
  judged: readonly string[],
): string[] | undefined {
  const map = fieldMapOf(def ?? undefined);
  if (!map) return undefined;
  return judged.filter((name) => {
    const field = servedFieldOf(map, name);
    return typeof field?.type === 'string' && isMultiValueField({ type: field.type, multiple: field.multiple === true });
  });
}

/**
 * [#35138] The field types whose group value is ONE declared option, so the
 * groups have the order the author declared the options in. A `multiselect`
 * groups by a combination of options, which has no declared order.
 */
const OPTION_ORDERED_GROUP_TYPES: ReadonlySet<string> = new Set(['select', 'radio']);

/**
 * Each declared option value of `def` with its position, or `undefined` when
 * the served field is not a single-option field declaring options.
 */
function declaredOptionRank(def: Record<string, unknown> | undefined): Map<unknown, number> | undefined {
  if (!def || typeof def.type !== 'string' || !OPTION_ORDERED_GROUP_TYPES.has(def.type)) return undefined;
  if (!Array.isArray(def.options)) return undefined;
  const rank = new Map<unknown, number>();
  for (const option of def.options) {
    if (option === null || typeof option !== 'object' || !('value' in option)) continue;
    const value = (option as { value: unknown }).value;
    if (!rank.has(value)) rank.set(value, rank.size);
  }
  return rank.size > 0 ? rank : undefined;
}

/**
 * [#35138] The leading group keys whose groups follow a declared option order,
 * each with its {@link declaredOptionRank}: read in `groupBy` order while each
 * key is a single-option field ({@link OPTION_ORDERED_GROUP_TYPES}) the served
 * schema declares options for; the first key that is not one ends the reading.
 * Both paths of `aggregate_records` take the rule from here: the uncut path
 * sorts by it ({@link inDeclaredOptionOrder}), the order-and-cut path hands it
 * to the database ({@link declaredOptionOrderBy}).
 */
function declaredOptionOrderKeys(
  groupBy: NonNullable<EngineAggregateOptions['groupBy']> | undefined,
  fields: Record<string, unknown>,
): Array<{ column: string; rank: Map<unknown, number> }> {
  const keys: Array<{ column: string; rank: Map<unknown, number> }> = [];
  for (const entry of groupBy ?? []) {
    const item = typeof entry === 'string' ? { field: entry } : (entry as { field?: unknown; alias?: unknown; dateGranularity?: unknown });
    // A bucketed key is a period, not a declared option.
    if (item.dateGranularity !== undefined) break;
    const rank = declaredOptionRank(servedFieldOf(fields, item.field));
    if (!rank) break;
    const column = typeof item.alias === 'string' ? item.alias : (item.field as string);
    keys.push({ column, rank });
  }
  return keys;
}

/**
 * The most values one order key's `rank` may list: `@objectstack/objectql`'s
 * `AGGREGATE_ORDER_RANK_MAX` (a declared option list, not a data set), which
 * this package does not import at runtime. A longer declared list ends the
 * reading at its key rather than send a rank the engine refuses.
 */
const ORDER_RANK_MAX = 500;

/**
 * [aggregate order and cut] The declared option order of
 * {@link declaredOptionOrderKeys} as the order-and-cut path's `orderBy`, for a
 * call with a `limit` and no `orderBy` of its own: each leading option-ordered
 * key ascending by its `rank`, so the database orders the groups, and a value
 * no option declares (a NULL among them) after every declared one, before the
 * cut. The engine orders the group keys after these ascending. Empty when no
 * leading key has a declared order.
 */
function declaredOptionOrderBy(
  groupBy: NonNullable<EngineAggregateOptions['groupBy']> | undefined,
  fields: Record<string, unknown>,
): Array<{ field: string; order: 'asc'; rank: Array<string | number> }> {
  const orderBy: Array<{ field: string; order: 'asc'; rank: Array<string | number> }> = [];
  for (const { column, rank } of declaredOptionOrderKeys(groupBy, fields)) {
    const values = [...rank.keys()];
    if (values.length > ORDER_RANK_MAX || !values.every((v) => typeof v === 'string' || typeof v === 'number')) break;
    orderBy.push({ field: column, order: 'asc', rank: values as Array<string | number> });
  }
  return orderBy;
}

/**
 * [#35138] `aggregate_records`' groups in the option order the caller's
 * served schema declares, for a call that states no order of its own.
 *
 * The group keys are read in `groupBy` order while each one is a
 * single-option field ({@link OPTION_ORDERED_GROUP_TYPES}) the served schema
 * declares options for; the first key that is not one ends the reading, so
 * the groups under it keep the order the driver answered. A value no option
 * declares (a null, a value stored before an option was removed) sorts after
 * every declared one. The sort is stable: groups the declared order does not
 * tell apart keep the driver's order. With no such leading key, `rows` comes
 * back as it is.
 *
 * Run over every group, BEFORE the tool's cap, so the groups the cap keeps
 * are the first in the declared order. Reordering a list the driver already
 * answered whole runs no second query.
 */
function inDeclaredOptionOrder(
  rows: unknown[],
  groupBy: NonNullable<EngineAggregateOptions['groupBy']> | undefined,
  fields: Record<string, unknown>,
): unknown[] {
  const keys = declaredOptionOrderKeys(groupBy, fields);
  if (keys.length === 0) return rows;
  const position = (row: unknown, key: { column: string; rank: Map<unknown, number> }): number => {
    const value = row !== null && typeof row === 'object' ? (row as Record<string, unknown>)[key.column] : undefined;
    return key.rank.get(value) ?? key.rank.size;
  };
  return [...rows].sort((a, b) => {
    for (const key of keys) {
      const by = position(a, key) - position(b, key);
      if (by !== 0) return by;
    }
    return 0;
  });
}

/**
 * [#35138] The field types whose group value is the id of a record of another
 * object, the field's `reference`.
 */
const LOOKUP_GROUP_TYPES: ReadonlySet<string> = new Set(['lookup', 'master_detail']);

/** [#35138] The member beside a lookup group key that names its record: `<key>__label`. */
const LOOKUP_LABEL_SUFFIX = VALUE_LABEL_SUFFIX;

/**
 * [#35138] `aggregate_records`' groups with each lookup key's record named
 * beside it, in `<key>__label`, where `<key>` is the group column (the key's
 * alias when it has one).
 *
 * A group key is a lookup key when the caller's served schema shows it as a
 * `lookup` or `master_detail` field with a `reference`. The name is the
 * referenced record's value of the referenced object's name field (ADR-0079,
 * {@link resolveDisplayField}), read AS THE CALLER: one `bridge.query` per
 * referenced object, for the ids of the groups served, through the same
 * bridge and context as the aggregate. Nothing is read with other rights, so
 * the caller's object, field and record permissions apply as to any read the
 * caller makes.
 *
 * A label is set only for a key whose record that read returns with a
 * non-blank name. Every other key carries no label, and nothing else in the
 * answer changes, so the answer says nothing about why a key has none.
 * No label at all is added, and the rows come back as they are, when the
 * referenced object is not one this tool reads (`admitsRead`), when the
 * caller is not served it or its name field, or when the read fails.
 * ⛔ This read never fails the aggregate it annotates.
 */
async function withLookupGroupLabels(
  bridge: McpDataBridge,
  rows: unknown[],
  groupBy: NonNullable<EngineAggregateOptions['groupBy']> | undefined,
  fields: Record<string, unknown>,
  admitsRead: (objectName: string) => Promise<boolean>,
): Promise<unknown[]> {
  const keysByTarget = new Map<string, string[]>();
  for (const entry of groupBy ?? []) {
    const item = typeof entry === 'string' ? { field: entry } : (entry as { field?: unknown; alias?: unknown; dateGranularity?: unknown });
    if (item.dateGranularity !== undefined) continue;
    const def = servedFieldOf(fields, item.field);
    if (!def || typeof def.type !== 'string' || !LOOKUP_GROUP_TYPES.has(def.type)) continue;
    if (typeof def.reference !== 'string' || def.reference === '') continue;
    const column = typeof item.alias === 'string' ? item.alias : (item.field as string);
    keysByTarget.set(def.reference, [...(keysByTarget.get(def.reference) ?? []), column]);
  }
  if (keysByTarget.size === 0) return rows;

  const namesByColumn = new Map<string, Map<string, string>>();
  for (const [target, columns] of keysByTarget) {
    const ids = new Set<string>();
    for (const row of rows) {
      if (row === null || typeof row !== 'object') continue;
      for (const column of columns) {
        const id = (row as Record<string, unknown>)[column];
        if (typeof id === 'string' && id !== '') ids.add(id);
      }
    }
    if (ids.size === 0) continue;
    const names = await recordNamesAsCaller(bridge, target, [...ids], admitsRead);
    if (!names || names.size === 0) continue;
    for (const column of columns) namesByColumn.set(column, names);
  }
  if (namesByColumn.size === 0) return rows;

  return rows.map((row) => {
    if (row === null || typeof row !== 'object' || Array.isArray(row)) return row;
    const source = row as Record<string, unknown>;
    const labelled: Record<string, unknown> = {};
    for (const [member, value] of Object.entries(source)) {
      labelled[member] = value;
      const names = namesByColumn.get(member);
      const name = names && typeof value === 'string' ? names.get(value) : undefined;
      const labelMember = `${member}${LOOKUP_LABEL_SUFFIX}`;
      // A column the aggregate itself answers under that name is never overwritten.
      if (name !== undefined && !Object.prototype.hasOwnProperty.call(source, labelMember)) labelled[labelMember] = name;
    }
    return labelled;
  });
}

/**
 * [#35138] The name of each of `ids` in `target` that the caller's own read
 * returns with a non-blank name, by id. `undefined` when no name can be read
 * at all: the object is not one this tool reads, the caller is not served it
 * or its name field, or the read fails.
 */
async function recordNamesAsCaller(
  bridge: McpDataBridge,
  target: string,
  ids: string[],
  admitsRead: (objectName: string) => Promise<boolean>,
): Promise<Map<string, string> | undefined> {
  try {
    if (!(await admitsRead(target))) return undefined;
    const def = await servedDefinitionOf(bridge, target);
    const targetFields = fieldMapOf(def);
    if (!def || !targetFields) return undefined;
    const nameField = resolveDisplayField(def as DisplayNameObjectMeta);
    if (!nameField || !servedFieldOf(targetFields, nameField)) return undefined;
    const answer = await bridge.query(target, { where: { id: { $in: ids } }, fields: ['id', nameField], limit: ids.length });
    const records = (answer as { records?: unknown } | null | undefined)?.records;
    if (!Array.isArray(records)) return undefined;
    const asked = new Set(ids);
    const names = new Map<string, string>();
    for (const record of records) {
      if (record === null || typeof record !== 'object') continue;
      const id = idOfRow(record as Record<string, unknown>);
      const name = (record as Record<string, unknown>)[nameField];
      if (id === undefined || !asked.has(id)) continue;
      if (typeof name === 'string' && name.trim() !== '') names.set(id, name);
      else if (typeof name === 'number' && Number.isFinite(name)) names.set(id, String(name));
    }
    return names;
  } catch {
    return undefined;
  }
}

/**
 * A tool error that PRESERVES an ADR-0112 envelope when the thrown value
 * carries one.
 *
 * [#15942] `errorResult` above flattens a throw to its message, which is right
 * for the plain `Error`s most bridge failures are. It is wrong for a refusal
 * whose whole point is machine-readability: the confirmation gate answers
 * `ACTION_CONFIRMATION_REQUIRED` with `details` naming the action and the exact
 * member to set, precisely so a refused agent can rebuild the retry WITHOUT
 * re-parsing prose. Flattened to a sentence, that contract is delivered to
 * nobody and the agent is back to guessing the member's spelling from
 * documentation.
 *
 * `run_action` and `resume_run` only. The other catches render through
 * {@link errorResultWithCode}, which serves the same envelope WITHOUT `details`;
 * that function says why.
 *
 * [#23529] ⛔ A `PERMISSION_DENIED` is the exception: it renders through
 * {@link errorResultWithCode}, so its `details` are WITHHELD here too. The
 * security gate puts the caller's `positions` and `permissionSets` in those
 * `details`; the ruling on #7450 keeps them off the wire, and the runtime
 * dispatcher and the REST actions door both drop them. These two tools are
 * reachable by that refusal: a declarative update action writes as the caller,
 * so a caller who may read the row but not update it meets the gate's
 * write-side refusal, and a host script handler can rethrow one. The answer is
 * a tool result inside a JSON-RPC 200, which the dispatcher's withholding never
 * sees, so it is withheld at this renderer.
 *
 * The question is asked on the DECLARED code, spelled from the spec's standard
 * catalogue rather than restated, and answered with the data tools' own
 * function rather than a second filter of `details`. Every `PermissionDeniedError`
 * declares this code (it is a class constant), and a throw with no code never
 * reaches the `details` read at all. Every other coded refusal keeps its
 * `details` as before, so #15942's confirmation contract and `resume_run`'s
 * REST-built `details` are unchanged.
 *
 * [#31271] The answer is the `/api/v1/actions` door's, read off that door's own
 * reader, `actionsDoorAnswerOf` (`@objectstack/types`), never a copy of its
 * arms: a code-less sandboxed body abort answers `400 HOOK_ABORTED` with the
 * body's sentence (it answered the runner's `KIND 'NAME' threw: …` wrapper
 * naming the body), a plain `Error` the door's `400 VALIDATION_ERROR`
 * rejection, a sandboxed or in-process crash the door's `500` fault with no
 * native text (it names the action only when that action's own body crashed),
 * and an unregistered code is demoted to `declaredCode` beside the closed
 * `code`, as the door serves it. The lines the door prints for the operator
 * (the full wrapper, the fault line) are printed here under `request`. A
 * thrown `details` rides on a refusal (a status below 500) as before, and
 * never on a fault, whose answer is the door's sanitised one; the context the
 * door adds (`fields`, `issues`, the unique arm's `object` / `field`) is not
 * served, as on every other tool ({@link errorResultWithCode} says why).
 *
 * [#31317] A driver string code (`SQLITE_BUSY`) answers what `/actions`
 * answers, which is the `/api/v1/data` door's fault: `500 DATABASE_ERROR`.
 */
function errorResultFromThrown(err: unknown, request: string, objectName: string | undefined, logger: Logger | undefined) {
  const answer = actionsDoorAnswerOf(err, objectName);
  // [#37666] The host's logger when one is handed ({@link RegisterActionToolsOptions.logger}), else the console.
  for (const line of answer.operatorLines) {
    if (logger) logger.error(`[MCP] ${request}: ${line}`);
    else console.error(`[MCP] ${request}: ${line}`);
  }
  const envelope = {
    code: answer.code,
    message: answer.message,
    status: answer.status,
    ...(answer.declaredCode !== undefined ? { declaredCode: answer.declaredCode } : {}),
    ...(answer.userMessage !== undefined ? { userMessage: answer.userMessage } : {}),
  };
  // [#37512] Its `details` stay withheld; a listed refusal an app declared at
  // 403 still names its lines ({@link withRefusalReasonsRelay} says which).
  if (answer.code === StandardErrorCode.enum.PERMISSION_DENIED) {
    return withRefusalReasonsRelay(codedErrorResult(envelope), err, envelope);
  }
  // A fault (5xx) carries nothing but the door's sanitised answer: a thrown
  // `details` rides only on a refusal, as `/actions` serves no producer
  // context on a fault.
  const details = answer.status < 500 ? (err as { details?: unknown } | null | undefined)?.details : undefined;
  const result = codedErrorResult({ ...envelope, ...(details !== undefined ? { details } : {}) });
  // [#32757] Read, never stamped: `FLOW_FAILED` (a flow that RAN and failed)
  // is the one arm whose `details` are the run's artefacts; `satisfies` keeps
  // the spelling checked against the registered vocabulary.
  const relay = answer.code === ('FLOW_FAILED' satisfies ErrorCode) ? flowFailureRelaySentence(details, answer.userMessage) : undefined;
  const flowed = relay === undefined
    ? result
    : { ...result, content: [...result.content, { type: 'text' as const, text: `${FLOW_FAILURE_RELAY_LEAD}${relay}` }] };
  // [#37416] A declared refusal thrown as a `reasons` list names each line.
  return withRefusalReasonsRelay(flowed, err, envelope);
}

/**
 * [#37416] The lead of the plain text a refusal thrown as a declared `reasons`
 * list carries beside its envelope ({@link withRefusalReasonsRelay}). Exported
 * for the pin; not on the package entry.
 */
export const REFUSAL_REASONS_RELAY_LEAD =
  'Tell the user every line below, whole and in this order, in place of userMessage:\n';

/**
 * [#37416] A refusal thrown as a declared `reasons` list (#36877, ruling
 * 7178348458 term 3) names every line to the agent, whole, in order, with the
 * refusal's closing line last — as a second text block, the
 * {@link flowFailureRelaySentence} pattern: `content[0]` stays the door's
 * envelope byte for byte, and the lines ride beside it as plain text.
 *
 * ## Why
 *
 * The runtime's refusal catalogue renders each listed reason in the caller's
 * locale and answers them as `userMessage`, the lines joined by a line break
 * with the code's own `message` closing them. The `/data` door bounds that
 * `userMessage` at 500 characters (#5423), and the record data tools serve the
 * door's value, so on a long list an agent read a cut sentence with its
 * closing line lost. The doors carry the lines structured as
 * `details.refusals`, unbounded; the closing line is on no list.
 *
 * ## How it is read
 *
 * - The lines through `declaredRefusalLines` (`@objectstack/types`), the one
 *   recogniser every door reads `details.refusals` with: a non-empty list of
 *   `{ reason, message }` on an error that also carries a declared
 *   `userMessage`. ⛔ Never a second reading of the shape here. A thrown value
 *   it does not recognise — a single-reason refusal among them — gets no block,
 *   so it reads exactly as before.
 * - The closing line from the thrown value's own declared `userMessage`
 *   (`declaredUserMessage`, unbounded: the bound is the `/data` door's, applied
 *   when it builds its answer), the part after the listed lines. When that
 *   text does not begin with the listed lines, no closing line is invented and
 *   the block carries the lines alone.
 *
 * ## When it is withheld
 *
 * - [#37512] The security gate's own refusal gets no block: a served
 *   `PERMISSION_DENIED` with no `declaredCode` (the ruling on #7450,
 *   {@link errorResultFromThrown}). A refusal an app's catalogue declared at
 *   `403` under its own code is served as `PERMISSION_DENIED` too, the doors'
 *   demotion of an unregistered code, with that code in `declaredCode`; it
 *   gets the block. It is not the gate's refusal, and both REST doors serve
 *   its lines whole to the same caller as `details.refusals` (`mapDataError`,
 *   `thrownAnswerOf`). The relay never reads `details`, so the gate's
 *   `positions` and `permissionSets` reach it on no path, and the `details`
 *   withholding in {@link errorResultFromThrown} is unchanged.
 * - An answer that serves no `userMessage` gets none: there is no sentence for
 *   the lines to stand in for.
 * - A fault (5xx) gets none. The block's lines are a refusal's reasons, and a
 *   refusal catalogue declares only a 4xx (`declaredRefusalEntrySchema`,
 *   `@objectstack/spec`), so a listed throw at a 5xx is no catalogue refusal.
 *   The doors still serve its `userMessage` (and `/data` its
 *   `details.refusals`); this tool serves the `userMessage` in the envelope,
 *   and serves a fault no `details`.
 */
function withRefusalReasonsRelay<R extends { content: Array<{ type: 'text'; text: string }> }>(
  result: R,
  err: unknown,
  served: { code?: string; status?: number; declaredCode?: string; userMessage?: string },
): R {
  if (served.code === StandardErrorCode.enum.PERMISSION_DENIED && served.declaredCode === undefined) return result;
  if (served.userMessage === undefined) return result;
  if (served.status !== undefined && isServerFault(served.status)) return result;
  const text = refusalReasonsRelayText(err);
  return text === undefined
    ? result
    : { ...result, content: [...result.content, { type: 'text' as const, text: `${REFUSAL_REASONS_RELAY_LEAD}${text}` }] };
}

/** [#37416] The listed lines, then the closing line when the declared `userMessage` carries it after them. */
function refusalReasonsRelayText(err: unknown): string | undefined {
  const lines = declaredRefusalLines(err);
  if (lines === undefined) return undefined;
  const listed = lines.map((line) => line.message);
  const joined = listed.join('\n');
  const whole = declaredUserMessage(err);
  const closing = whole !== undefined && whole.startsWith(`${joined}\n`) ? whole.slice(joined.length + 1) : '';
  return [...listed, ...(closing.trim() !== '' ? [closing] : [])].join('\n');
}

/**
 * [#32757] The lead of the plain sentence a failed flow run's tool error
 * carries beside its envelope. Exported for the pin; not on the package entry.
 */
export const FLOW_FAILURE_RELAY_LEAD =
  'Tell the user this reason, not the flow and node chain in the error message: ';

/**
 * [#32757] What a failed flow run tells its END USER, chosen by the console's
 * own read order (`flowFailureMessage` in `ui/packages/app-shell/src/utils/
 * flowResponse.ts`): the flow author's `errorMessage`, then the producer-marked
 * `userMessage`, then the message of the refusal the run's write node met
 * (`innerRefusal`, served without the node and operation prefixes). The run's
 * own `message` is the console's last rung and is not repeated: a failure that
 * carries none of the three gets no sentence, so this never invents one.
 *
 * ## Why a second content block, and not a promoted code
 *
 * Measured on the HTTP `/mcp` face: a flow action whose `update_record` met a
 * `requiredWhen` refusal answered `FLOW_FAILED` with the message
 * `Flow 'F' failed: Node 'N' failed: update_record(OBJECT) failed: …`, and an
 * agent relayed that chain to the employee while the console's toast read the
 * field's own sentence. The wire may not lead with the inner refusal instead:
 * `FlowInnerRefusalSchema` (`@objectstack/spec/api`, ruling B′) keeps it a
 * NESTED member, never promoted over `code` or `message`, and this tool answers
 * what `/api/v1/actions` answers ({@link errorResultFromThrown}). So the
 * envelope in `content[0]` stays byte for byte the door's, and the sentence
 * rides as `content[1]`, plain text, read by the same order as the console —
 * the maintainer's ruling on the card (options B and D together; the tool
 * descriptions teach the same order).
 *
 * The details are read as the spec declares them (`FlowFailureDetailsSchema`):
 * strings only, and an `innerRefusal` only when its `code` is a string, as the
 * console reads it. ⛔ The permission and delegated-scope rungs the console
 * substitutes are its own localized lines; here the refusal's sentence stands,
 * and its language is the caller's locale's, decided upstream.
 */
function flowFailureRelaySentence(details: unknown, userMessage: string | undefined): string | undefined {
  const run = details && typeof details === 'object' && !Array.isArray(details)
    ? (details as { errorMessage?: unknown; innerRefusal?: unknown })
    : {};
  const usable = (text: unknown): string | undefined =>
    typeof text === 'string' && text.trim() !== '' ? text : undefined;
  const inner = run.innerRefusal as { code?: unknown; message?: unknown } | null | undefined;
  return usable(run.errorMessage)
    ?? usable(userMessage)
    ?? (inner && typeof inner === 'object' && typeof inner.code === 'string' ? usable(inner.message) : undefined);
}

/**
 * The lead of the plain sentence a flow run's answer carries when the run
 * succeeded and records its steps were given were refused. Exported for the
 * pin; not on the package entry.
 */
export const REFUSED_WRITES_RELAY_LEAD =
  'Tell the user this: the action ran, but not every record was saved. ';

/**
 * `run_action`'s and `resume_run`'s answer: the bridge's value as JSON, and,
 * where the flow run in it reports refused records
 * (`AutomationResult.refusedWrites`), a second text block that says so.
 *
 * The run succeeded, so `ok` and `success` are true and a model that reads no
 * further tells the user it is done. `content[0]` stays the value byte for
 * byte, as for a failed run ({@link flowFailureRelaySentence}). One line per
 * object; the reason is the text marked for the user where there is one, else
 * the refusal's own, and it stands last because it is data. An entry off the
 * declared shape adds no line, so an action's own return value under this name
 * is not read as one. The lead says what to do with it, so the tool
 * descriptions, whose size is bounded, do not.
 */
function actionResult(value: unknown) {
  const answer = textResult(value);
  const run = (value as { result?: { refusedWrites?: unknown } | null } | null | undefined)?.result;
  const entries = run && typeof run === 'object' && Array.isArray(run.refusedWrites) ? run.refusedWrites : [];
  const lines = entries.flatMap((raw) => {
    const parsed = FlowRefusedWritesSchema.safeParse(raw);
    if (!parsed.success) return [];
    const { object, total, refused, first } = parsed.data;
    const reason = first && [first.userMessage, first.message].find((text) => text !== undefined && text.trim() !== '');
    return [`${object}: ${refused} of ${total} refused.${reason ? ` ${refused === 1 ? 'Reason' : 'First reason'}: ${reason}` : ''}`];
  });
  return lines.length === 0
    ? answer
    : { content: [...answer.content, { type: 'text' as const, text: `${REFUSED_WRITES_RELAY_LEAD}${lines.join('\n')}` }] };
}

/**
 * [#23509] `delete_records`' tool error, the coded half of the record data
 * tools' ({@link dataDoorErrorResult}), and the refusal half of the metadata
 * tools' and `list_actions`' ({@link metaDoorErrorResult}, #31272):
 * a thrown coded refusal renders its `code` and `status` beside the message, in
 * {@link errorResultFromThrown}'s shape. A throw with no code renders here as
 * `errorResult(messageOf(err))`, byte-identical to what these catches answered
 * before; the record data tools classify it as the `/data` door does instead
 * (#31218).
 *
 * These catches used to answer the message alone, so a client never read the
 * code it is meant to branch on. The affected refusals: a key whose owner is
 * held (`MFA_REQUIRED`, which ruling C′ item 1 says is refused "with the same
 * code" at every seam), `RECORD_NOT_FOUND`, the exposure and permission
 * refusals, and `INVALID_FIELD`.
 *
 * ⛔ `details` is WITHHELD here, deliberately. What a refusal's `details` may
 * disclose is decided per error class at the HTTP boundary, and this package
 * holds no copy of that policy. Measured on `/mcp`: a `PERMISSION_DENIED`
 * thrown by the security gate carries the caller's `positions` and
 * `permissionSets` (and, on a cascade, an object the caller never addressed).
 * The runtime dispatcher drops those `details` from the wire, so serving them
 * here would disclose on MCP what REST withholds. `code`, `message` and
 * `status` are what every boundary serves.
 *
 * [#31605] Exported for the tool-call interceptor, which answers a throw from
 * a host's interceptor as the tools' own catches answer one; not on the
 * package entry.
 */
export function errorResultWithCode(err: unknown) {
  const envelope = thrownRefusalEnvelope(err);
  return envelope ? codedErrorResult({ ...envelope }) : errorResult(messageOf(err));
}

/**
 * The tools whose throw the `/api/v1/data` door classifies: the record reads
 * and writes, each the MCP face of one `/data` route. {@link dataDoorErrorResult}
 * renders their catches.
 */
type DataDoorTool =
  | 'query_records'
  | 'aggregate_records'
  | 'get_record'
  | 'get_record_context'
  | 'create_record'
  | 'update_record'
  | 'delete_record';

/** What the `/data` door answers a thrown value with, read off {@link mapDataError}. */
interface DataDoorAnswer {
  code?: string;
  message: string;
  status: number;
  /** [#31373] The producer's unregistered spelling the door demoted, when it serves one. */
  declaredCode?: string;
  /** [#31373] The producer's marked end-user sentence the door rides onto its answer, when it serves one. */
  userMessage?: string;
}

/**
 * The `/api/v1/data` door's answer to a thrown value: `mapDataError`
 * (`@objectstack/types`), the classifier that door answers with, read as the
 * `code`, sentence and status it would put on the wire. ⛔ Never a second
 * classification: this file asks the door's own function, so the two doors
 * cannot drift apart on a throw.
 *
 * The sentence is the door's `error` text, which is the caller-addressed one:
 * a sandboxed hook body's inner sentence without the `<kind> '<name>' threw:`
 * wrapper, and `Internal server error` for a fault. `object`, `field` and the
 * other context keys the door adds are not read, as `details` is not
 * ({@link errorResultWithCode}).
 *
 * [#31373] `declaredCode` and `userMessage` are read as the door serves them,
 * each omitted when it serves none: an unregistered code the door demoted to
 * its closed code (`{ code: 'VENDOR_DOWN', status: 503 }` answers
 * `SERVICE_UNAVAILABLE` with `declaredCode: 'VENDOR_DOWN'`), and a producer's
 * marked end-user sentence, which the door rides onto any answer, a fault's
 * included. ⛔ Read off the door's body, never a second demotion rule. The
 * record data faces render them in `run_action`'s order ({@link
 * errorResultFromThrown}); the metadata tools do not ({@link metaDoorErrorResult}).
 *
 * [#31270] Exported for the record resource (`MCPServerRuntime.bridgeResources`),
 * which answers a code-less throw with the same read; not on the package entry.
 */
export function dataDoorAnswerOf(err: unknown, objectName?: string): DataDoorAnswer {
  const door = mapDataError(err, objectName);
  const code = typeof door.body.code === 'string' && door.body.code !== '' ? door.body.code : undefined;
  const message = typeof door.body.error === 'string' && door.body.error !== '' ? door.body.error : messageOf(err);
  const { declaredCode, userMessage } = door.body;
  return {
    ...(code !== undefined ? { code } : {}),
    message,
    status: door.status,
    ...(typeof declaredCode === 'string' && declaredCode !== '' ? { declaredCode } : {}),
    ...(typeof userMessage === 'string' && userMessage !== '' ? { userMessage } : {}),
  };
}

/**
 * [#31273, #31341] {@link thrownRefusalEnvelope} for a face the `/api/v1/data`
 * door serves: the coded refusal, unless the door answers the throw as a
 * server fault. Then the face answers the door's fault instead
 * ({@link dataDoorAnswerOf}), logged once, which is {@link rowRefusalOf}'s
 * line drawn with the same reader.
 *
 * Two kinds of coded throw are faults at the door:
 *
 * - a driver's own errno on `.code` (`SQLITE_BUSY`, `ECONNRESET`, `40P01`),
 *   with no declared status (#31273). `SQLITE_BUSY` answers `500
 *   DATABASE_ERROR` `Internal data error`, the errno and driver text withheld.
 *   It used to reach the agent as `{ code: 'SQLITE_BUSY', message: <driver
 *   text> }` with no status. The ruling of 2026-08-27 on #12509 says why the
 *   code goes: the discriminator is the status channel, never the code's
 *   spelling, so a producer that spells a code and declares no status loses
 *   it on a 5xx, here as at the door;
 * - a code with a DECLARED 5xx (#31341), such as `{ code:
 *   'SERVICE_UNAVAILABLE', status: 503 }`. The door keeps the code and status
 *   and withholds the producer's sentence (`Internal server error`) unless
 *   the throw marks itself `refusal: true` (`declaredRefusalMessage`,
 *   `@objectstack/types`). It used to reach the agent with its own sentence.
 *   An unregistered code is demoted there to the status's closed code, with
 *   the producer's spelling in `declaredCode`; the face answers both (#31373,
 *   {@link dataDoorAnswerOf}).
 *
 * ⛔ One reader, never a copy of the withhold rule: the door's answer is
 * `mapDataError`'s, through {@link dataDoorAnswerOf}, and the fault line is
 * the doors' own `isServerFault`. The question is asked only of a throw whose
 * status is a 5xx or undeclared (`serverFaultProvenance`, `@objectstack/types`,
 * answers `'declared'` or `'undeclared'`): a producer that DECLARED a refusal
 * status (below 500) keeps its coded answer, as #31246 pins it, and so does
 * a code the door refuses (`PERMISSION_DENIED` with no status answers 403
 * there).
 *
 * [#31407] …with what the door serves beside that refusal
 * ({@link refusalAsTheDoorServesIt}): an app's own unregistered code is the
 * door's closed code with `declaredCode`, and a producer's `userMessage`
 * rides it. A registered code with no `userMessage`, a coded sandboxed
 * refusal and the engine's unique violation are unchanged byte for byte.
 *
 * Read by the six record data tools ({@link dataDoorErrorResult}),
 * `delete_records`' selection read and the record resource
 * (`MCPServerRuntime.bridgeResources`). ⛔ Not by `run_action` / `resume_run`
 * or the metadata tools, whose doors are not `/data`.
 */
export function dataDoorRefusalEnvelope(err: unknown, objectName: string): DataDoorRefusalEnvelope | undefined {
  const envelope = thrownRefusalEnvelope(err);
  if (envelope === undefined) return undefined;
  const door = dataDoorAnswerOf(err, objectName);
  if (serverFaultProvenance(resolveThrownHttpError(err)) !== undefined && isServerFault(door.status)) return undefined;
  return refusalAsTheDoorServesIt(envelope, door);
}

/** [#31407] A coded refusal on a `/data` face, with the members the door serves beside it. */
export interface DataDoorRefusalEnvelope extends ThrownRefusalEnvelope {
  declaredCode?: string;
  userMessage?: string;
}

/**
 * [#31407] A coded refusal on a `/data` face, read against the door's answer
 * to the same throw ({@link dataDoorAnswerOf}, `mapDataError`):
 *
 * - when the door DEMOTED the code (it serves `declaredCode`: an app's own
 *   unregistered code, `{ code: 'LEAVE_EXHAUSTED', status: 409 }`), the face
 *   answers the door's refusal: the closed code
 *   (`RESOURCE_CONFLICT`), its sentence, its status and `declaredCode`. It
 *   used to answer `code: 'LEAVE_EXHAUSTED'`, outside the registered
 *   vocabulary, with no `declaredCode`;
 * - otherwise the coded envelope stands, and the door's `userMessage` joins
 *   it when the door serves one (`PERMISSION_DENIED` + `userMessage` answers
 *   403 with it there). It used to be dropped.
 *
 * ⛔ No second demotion rule: whether a code is demoted is the door's
 * `declaredCode`, never a vocabulary check here. Members render in
 * `run_action`'s order ({@link errorResultFromThrown}), each omitted when the
 * door serves none. Only a refusal reaches here ({@link
 * dataDoorRefusalEnvelope}); a declared 4xx the door answers as a fault (the
 * sandbox's own fault) serves no `declaredCode` there, so it keeps the
 * envelope, as #31246 pins it.
 */
function refusalAsTheDoorServesIt(envelope: ThrownRefusalEnvelope, door: DataDoorAnswer): DataDoorRefusalEnvelope {
  if (door.declaredCode !== undefined && door.code !== undefined) {
    return {
      code: door.code,
      message: door.message,
      status: door.status,
      declaredCode: door.declaredCode,
      ...(door.userMessage !== undefined ? { userMessage: door.userMessage } : {}),
    };
  }
  return door.userMessage !== undefined ? { ...envelope, userMessage: door.userMessage } : envelope;
}

/**
 * [#31218] The record data tools' tool error: a CODED throw renders exactly as
 * {@link errorResultWithCode} renders it, and a throw with NO code renders the
 * answer the `/api/v1/data` door gives the same throw ({@link dataDoorAnswerOf}),
 * as `{ error: { code, message, status } }` with `isError`.
 *
 * Those catches used to answer a code-less throw as its bare message. Measured
 * on `MCPServerRuntime`: a sandboxed hook body's `throw new Error('…')` (the
 * QuickJS runner's `SandboxError`, which carries no `code`) reached the agent
 * as `hook '<name>' threw: Error: …`, the debug wrapper with the hook's name and
 * no code, where `/data` answers `400 HOOK_ABORTED` with the inner sentence. The
 * family is answered the same way, each as the door answers it:
 *
 * - an undeclared sandboxed abort: `HOOK_ABORTED`, the door's 4xx, the inner
 *   sentence only;
 * - a code hook's bare `throw new Error`, a driver error: `500 INTERNAL_ERROR`,
 *   `Internal server error`. The thrown message is WITHHELD, as the door
 *   withholds it, and reaches the operator instead, through the one 5xx log
 *   line every door prints (`logServerFault`);
 * - a throw that declared a status and no code (the runtime's
 *   `{ statusCode: 503, message }` when no data service is registered): the
 *   status, and no code, since the door invents none. A declared 5xx's prose is
 *   withheld there too.
 *
 * [#31373] The door's `declaredCode` and `userMessage` ride after `status`
 * when it serves them, as `run_action` renders `/actions`' ({@link
 * errorResultFromThrown}): `{ error: { code, message, status, declaredCode?,
 * userMessage? } }`.
 *
 * ⛔ The coded path is read FIRST and is unchanged: a thrown `code` keeps
 * {@link thrownRefusalEnvelope}'s rendering byte for byte, its unique-violation
 * spelling included. [#31273, #31341] Except where the door answers the coded
 * throw as a server fault (a driver's own code, a declared 5xx): see
 * {@link dataDoorRefusalEnvelope}.
 *
 * Only these six tools. `delete_records` groups its rows through the same door
 * ({@link rowRefusalOf}); its outer catch also renders this file's own
 * code-less sentences, which the door's message heuristics would misread, so
 * it keeps {@link errorResultWithCode}.
 */
function dataDoorErrorResult(
  err: unknown,
  tool: DataDoorTool | typeof DELETE_RECORDS_TOOL,
  objectName: string,
  logger: Logger | undefined,
  beside?: RecordReadRefusalMembers,
  notice?: string,
) {
  // [#43026] A record read's notice follows the refusal's own sentence, in the same `message`.
  const noticed = <R extends { message: string }>(refusal: R): R =>
    notice === undefined ? refusal : { ...refusal, message: `${refusal.message.replace(/\.$/, '')}. ${notice}` };
  const envelope = dataDoorRefusalEnvelope(err, objectName);
  // [#37416] The door may cut `userMessage` at 500; a listed refusal's lines ride whole beside it.
  if (envelope) return withRefusalReasonsRelay(codedErrorResult(noticed({ ...envelope }), beside), err, envelope);
  const door = dataDoorAnswerOf(err, objectName);
  if (isServerFault(door.status)) {
    logServerFault({
      status: door.status,
      error: err,
      ...(door.code !== undefined ? { code: door.code } : {}),
      request: { method: 'tools/call', path: `${tool} ${objectName}` },
    }, logger);
  }
  return isServerFault(door.status) ? codedErrorResult(door) : codedErrorResult(noticed(door), beside);
}

/**
 * [#35138] What a record read's refusal says about data the caller's schema
 * does not show: `notRecorded` names it, as the caller sent it, and
 * `ifNotRecorded` tells the model, in the caller's language, to say that the
 * user cannot see it here and it may be hidden ([#47686]: the schema cannot
 * tell hidden from absent, so nobody is told it is not recorded) rather than
 * answer around a bare not-found. Rendered beside the coded refusal
 * (`{ error, notRecorded, ifNotRecorded }`), whose `error` is unchanged.
 *
 * - `{ object }`: the caller's schema shows no object by the name they sent,
 *   and no object by that name with a package prefix ([#43026], else
 *   {@link prefixedObjectNoticeOf} answers instead);
 * - `{ object, fields }`: it shows the object, and not these names the call
 *   sent (in the order first sent).
 */
export interface NotRecordedMembers {
  notRecorded: { object: string; fields?: string[] };
  ifNotRecorded: string;
}

/** The languages {@link NOT_RECORDED_SENTENCE} is written in; `en` is the floor. */
const NOT_RECORDED_LOCALES = ['en', 'zh-Hans', 'zh-Hant', 'ja'] as const;

/**
 * [#35138, ADR-0149 M1] The `ifNotRecorded` sentence, one per language, in
 * the executor: the spec fixes no wording. ⛔ One sentence for every case the
 * member is served on, naming nothing: the names are the
 * `notRecorded` member's, built from the caller's own words.
 */
const NOT_RECORDED_SENTENCE: Readonly<Record<(typeof NOT_RECORDED_LOCALES)[number], string>> = {
  en:
    'You cannot see what notRecorded names here, so nothing was read: tell the user you cannot see this data and it may '
    + 'be hidden from you, never that it is not recorded. Never report 0 or an empty result for it, and do not answer '
    + 'with another object or field in its place.',
  'zh-Hans': '你在这里看不到 notRecorded 所列的内容，因此没有读取任何数据：请告诉用户你看不到这项数据、它可能对你隐藏，不要说它没有记录，也不要为它报告 0 或空结果，也不要用其他对象或字段代替回答。',
  'zh-Hant': '你在這裡看不到 notRecorded 所列的內容，因此沒有讀取任何資料：請告訴使用者你看不到這項資料、它可能對你隱藏，不要說它沒有記錄，也不要為它回報 0 或空結果，也不要用其他物件或欄位代替回答。',
  ja: 'notRecorded に挙げたものはここでは見えないため、何も読み取っていません：このデータは見えず非表示の可能性があるとユーザーに伝え、記録されていないとは言わず、0 や空の結果を報告せず、別のオブジェクトやフィールドで代わりに答えないでください。',
};

/**
 * The columns every object answers whatever its schema lists: the primary key
 * and the two audit timestamps the engine's read and write doors admit on any
 * object (`PLATFORM_PROVISIONED_COLUMNS`, `@objectstack/objectql`). A schema
 * need not list them, so their absence there never makes them not recorded.
 */
const ALWAYS_ADDRESSABLE_COLUMNS: ReadonlySet<string> = new Set([
  SystemFieldName.ID,
  SystemFieldName.CREATED_AT,
  SystemFieldName.UPDATED_AT,
]);

/** The logical operators whose operands are themselves conditions on the object's fields. */
const WHERE_LOGICAL_OPERATORS: ReadonlySet<string> = new Set(['$and', '$or', '$nor', '$not']);

/**
 * The name a sent field name addresses on the object itself: its first path
 * segment. A dotted name (`owner.name`) reaches a relation's field through its
 * head, and the head is what the object's schema lists; the rest is the
 * related object's business. Every channel's names are read this way.
 */
function sentFieldHead(name: string): string {
  return name.split('.')[0];
}

/**
 * The field names a `where` the caller sent addresses, in order: each
 * condition key, through the logical operators. Other `$` keys are operators,
 * never names. Nor is the search companion key (`SEARCH_COMPANION_FIELD`): it
 * is the engine's own column, present only where search provisions it and in
 * no schema's field list, so a `where` refused for another reason never names
 * it as not recorded.
 */
function whereFieldNames(where: unknown, into: string[]): string[] {
  if (Array.isArray(where)) {
    for (const branch of where) whereFieldNames(branch, into);
    return into;
  }
  if (!where || typeof where !== 'object') return into;
  for (const [key, value] of Object.entries(where as Record<string, unknown>)) {
    if (key.startsWith('$')) {
      if (WHERE_LOGICAL_OPERATORS.has(key)) whereFieldNames(value, into);
      continue;
    }
    if (key === SEARCH_COMPANION_FIELD) continue;
    into.push(key);
  }
  return into;
}

/** The field names a `query_records` call sent: `where`, `fields`, `orderBy`. */
function queryRecordsSentFields(args: {
  where?: Record<string, unknown>;
  fields?: string[];
  orderBy?: Array<{ field: string }>;
}): string[] {
  return [
    ...whereFieldNames(args.where, []),
    ...(args.fields ?? []),
    ...(args.orderBy ?? []).map((o) => o.field),
  ];
}

/** The field names an `aggregate_records` call sent: `where`, `groupBy`, each aggregation's `field` and `filter`. */
function aggregateRecordsSentFields(args: {
  where?: Record<string, unknown>;
  groupBy?: Array<string | { field: string }>;
  aggregations: Array<{ field?: string; filter?: unknown }>;
}): string[] {
  const names = whereFieldNames(args.where, []);
  for (const g of args.groupBy ?? []) names.push(typeof g === 'string' ? g : g.field);
  for (const a of args.aggregations) {
    if (typeof a.field === 'string' && a.field !== '') names.push(a.field);
    whereFieldNames(a.filter, names);
  }
  return names;
}

/**
 * [#35138] {@link NotRecordedMembers} for a refused record read, or
 * `undefined`. Decided from two things only: the names the caller sent, and
 * the object as the caller's own schema shows it (`describeObject`, the
 * `describe_object` answer). ⛔ So an object or a field the caller's schema
 * does not show is answered exactly as one that does not exist, whatever
 * refusal beside it the door answered (a forbidden one is never asked here,
 * {@link recordReadRefusalMembersOf}), and nothing the schema shows is ever named or
 * counted. Each sent name is read by its head ({@link sentFieldHead}) on
 * every channel, so a dotted name whose head the schema shows is never named. A schema read that throws, or one with no field list, establishes
 * nothing: no member.
 */
async function notRecordedMembersOf(
  bridge: McpDataBridge,
  objectName: string,
  sentFields: readonly string[],
): Promise<NotRecordedMembers | undefined> {
  let served: unknown;
  try {
    served = await bridge.describeObject(objectName);
  } catch {
    return undefined;
  }
  let notRecorded: NotRecordedMembers['notRecorded'];
  if (served == null) {
    notRecorded = { object: objectName };
  } else {
    const fields = (served as { fields?: unknown }).fields;
    if (!Array.isArray(fields)) return undefined;
    const shown = new Set<string>(ALWAYS_ADDRESSABLE_COLUMNS);
    for (const f of fields) {
      const name = (f as { name?: unknown } | null)?.name;
      if (typeof name === 'string') shown.add(name);
    }
    const heads = sentFields.map(sentFieldHead).filter((head) => head !== '');
    const absent = [...new Set(heads)].filter((name) => !shown.has(name));
    if (absent.length === 0) return undefined;
    notRecorded = { object: objectName, fields: absent };
  }
  const locales = await sentenceLocalesOf(bridge);
  return { notRecorded, ifNotRecorded: NOT_RECORDED_SENTENCE[pickSentenceLocale(locales, NOT_RECORDED_LOCALES)] };
}

/**
 * [#42105] What a FORBIDDEN record read (the door answers `403`) says about
 * the fields it named that the caller may not read: `withheldFields`, the
 * read path's member (#35137), and {@link WITHHELD_FIELDS_REFUSAL_NOTE}.
 */
interface WithheldRefusalMembers {
  withheldFields: string[];
  withheldFieldsNote: string;
}

/** The members a refused record read may carry beside its coded refusal. */
type RecordReadRefusalMembers = Partial<NotRecordedMembers> & Partial<WithheldRefusalMembers>;

/**
 * [#42105] The sentence served beside `withheldFields` on a refusal: the read
 * path's {@link WITHHELD_FIELDS_NOTE}, for an answer that serves no records.
 * It names no field: the list beside it does the naming. It never says those
 * fields caused the refusal: the list is every sent field the caller's schema
 * shows and field-level security withholds, whatever the `403` was for.
 */
const WITHHELD_FIELDS_REFUSAL_NOTE =
  'The fields in withheldFields exist on this object, and field-level security withholds them from you. '
  + 'This call was refused and nothing was read. Say they are not visible to you; never say they are not recorded, '
  + 'and never report 0 or an empty result for them.';

/**
 * [#42105] The members beside a refused record read, or `undefined`.
 *
 * - A FORBIDDEN refusal (the door answers `403`: the caller may not, which
 *   says nothing about what is recorded) never carries {@link NotRecordedMembers}:
 *   telling the model "not recorded" beside a permission refusal is false for
 *   every field the refusal is about. It carries `withheldFields` for the
 *   fields the call named that the caller's served schema shows and the
 *   security service does not answer readable ({@link withheldFieldsFor},
 *   the read path's own bound, ruling record 6977609191): a field removed
 *   from the caller's schema is never named, here or anywhere.
 * - Any other refusal carries {@link notRecordedMembersOf}'s answer, as before.
 */
async function recordReadRefusalMembersOf(
  bridge: McpDataBridge,
  objectName: string,
  sentFields: readonly string[],
  status: number,
): Promise<RecordReadRefusalMembers | undefined> {
  if (status !== 403) return notRecordedMembersOf(bridge, objectName, sentFields);
  const heads = [...new Set(sentFields.map(sentFieldHead).filter((head) => head !== ''))];
  if (heads.length === 0) return undefined;
  const withheld = await withheldFieldsFor(bridge, objectName, heads);
  return withheld.length > 0 ? { withheldFields: withheld, withheldFieldsNote: WITHHELD_FIELDS_REFUSAL_NOTE } : undefined;
}

/**
 * [#43026] The names `list_objects` lists to the caller, less those `wanted`
 * turns down: the caller's own listing, under that tool's system-object rule.
 * ⛔ Never a registry read, so a hidden object is no name here.
 */
type ListedObjectNames = (wanted: (name: string) => boolean) => Promise<string[]>;

/** [#43026] How many objects a {@link prefixedObjectNoticeOf} names before it points at `list_objects`. */
const PREFIXED_OBJECTS_NAMED_MAX = 5;

/**
 * [#43026] The sentence served in place of `ifNotRecorded` when the caller can
 * see an object whose name is the sent one with a package prefix, one per
 * language {@link NOT_RECORDED_SENTENCE} is written in. `names` are those
 * objects; `more` says the caller's listing holds others past the bound.
 */
const PREFIXED_OBJECT_SENTENCE: Readonly<Record<
  (typeof NOT_RECORDED_LOCALES)[number],
  (names: readonly string[], more: boolean) => string
>> = {
  en: (names, more) =>
    `Nothing was read. Objects you can see whose name is the sent one with a prefix: ${names.join(', ')}`
    + `${more ? ', and more (call list_objects)' : ''}. If one holds what the user asked for, call again with its full `
    + 'name. If none does, tell the user you cannot see this data and it may be hidden from you, never that it is not '
    + 'recorded, and never report 0 or an empty result for it.',
  'zh-Hans': (names, more) =>
    `没有读取任何数据。你能看到的对象中，名称为所发名称加前缀的有：${names.join('、')}`
    + `${more ? '，还有更多（请调用 list_objects）' : ''}。如果其中有用户要的数据，请用完整名称重新调用；`
    + '如果都不是，请告诉用户你看不到这项数据、它可能对你隐藏，不要说它没有记录，也不要为它报告 0 或空结果。',
  'zh-Hant': (names, more) =>
    `沒有讀取任何資料。你能看到的物件中，名稱為所送名稱加前綴的有：${names.join('、')}`
    + `${more ? '，還有更多（請呼叫 list_objects）' : ''}。如果其中有使用者要的資料，請用完整名稱重新呼叫；`
    + '如果都不是，請告訴使用者你看不到這項資料、它可能對你隱藏，不要說它沒有記錄，也不要為它回報 0 或空結果。',
  ja: (names, more) =>
    `何も読み取っていません。あなたに見えるオブジェクトのうち、送信された名前に接頭辞を付けた名前のもの：${names.join('、')}`
    + `${more ? '（ほかにもあります。list_objects を呼び出してください）' : ''}。ユーザーが求めるデータがその中にあれば、完全な名前で呼び出し直してください。`
    + 'どれも違う場合は、このデータは見えず非表示の可能性があるとユーザーに伝え、記録されていないとは言わず、0 や空の結果を報告しないでください。',
};

/**
 * [#43026] What a record read of an object the caller's schema does not show
 * says when the name sent only lacks its package prefix (`invoice` for
 * `billing_invoice`), or `undefined`: that data is recorded, so "not recorded"
 * would be false. Every object name is `NAMESPACE_NAME` (ADR-0129), a
 * namespace may itself carry underscores, and the listing names no package, so
 * any prefix {@link NAMESPACE_PATTERN} admits counts; the shortest are named
 * first, up to {@link PREFIXED_OBJECTS_NAMED_MAX}.
 *
 * ⛔ Only names the caller's own listing holds ({@link ListedObjectNames}). A
 * hidden object of that shape is not in it, so the answer is the one a name
 * with no match gets, byte for byte. A listing that throws establishes no
 * match, and that answer stands too.
 */
async function prefixedObjectNoticeOf(
  bridge: McpDataBridge,
  objectName: string,
  listedNames: ListedObjectNames,
): Promise<string | undefined> {
  const suffix = `_${objectName}`;
  let names: string[];
  try {
    names = await listedNames((name) => name.endsWith(suffix) && NAMESPACE_PATTERN.test(name.slice(0, -suffix.length)));
  } catch {
    return undefined;
  }
  if (names.length === 0) return undefined;
  const ordered = [...new Set(names)].sort((a, b) => a.length - b.length || (a < b ? -1 : 1));
  const locale = pickSentenceLocale(await sentenceLocalesOf(bridge), NOT_RECORDED_LOCALES);
  return PREFIXED_OBJECT_SENTENCE[locale](
    ordered.slice(0, PREFIXED_OBJECTS_NAMED_MAX),
    ordered.length > PREFIXED_OBJECTS_NAMED_MAX,
  );
}

/**
 * [#35138] A record read tool's answer to a throw ({@link dataDoorErrorResult}),
 * with the members {@link recordReadRefusalMembersOf} composes beside the
 * refusal. A server fault is not a refusal and carries none.
 *
 * [#43026] An object the caller's schema does not show, whose name with a
 * package prefix is an object the caller can see, is answered with
 * {@link prefixedObjectNoticeOf}'s sentence on the refusal's `message` and no
 * `notRecorded` / `ifNotRecorded`; the code and status are unchanged. Asked
 * only on that miss, so no other refusal pays for the listing.
 */
async function recordReadErrorResult(
  bridge: McpDataBridge,
  err: unknown,
  tool: 'query_records' | 'aggregate_records' | 'get_record' | 'get_record_context',
  objectName: string,
  sentFields: readonly string[],
  logger: Logger | undefined,
  listedNames: ListedObjectNames,
) {
  const door = dataDoorAnswerOf(err, objectName);
  const refusal = dataDoorRefusalEnvelope(err, objectName) !== undefined || !isServerFault(door.status);
  const beside = refusal ? await recordReadRefusalMembersOf(bridge, objectName, sentFields, door.status) : undefined;
  if (beside?.notRecorded !== undefined && beside.notRecorded.fields === undefined) {
    const notice = await prefixedObjectNoticeOf(bridge, objectName, listedNames);
    if (notice !== undefined) return dataDoorErrorResult(err, tool, objectName, logger, undefined, notice);
  }
  return dataDoorErrorResult(err, tool, objectName, logger, beside);
}

/**
 * The tools whose throw the `/meta` read doors would answer: the object-schema
 * reads and `list_actions`. {@link metaDoorErrorResult} renders their catches.
 */
type MetaDoorTool = 'list_objects' | 'describe_object' | 'validate_expression' | 'list_actions';

/**
 * [#31272] The metadata tools' and `list_actions`' tool error: a throw the
 * `/meta` door answers as a server fault renders that door's answer, logged
 * once for the operator; every other throw renders through
 * {@link errorResultWithCode}, byte for byte as before.
 *
 * Those catches rendered every throw through {@link errorResultWithCode}, so a
 * bridge member that FAULTED handed the agent its raw text (`socket hang up`)
 * or, for a driver's own string code, `{ code: SQLITE_BUSY, message: <driver
 * text> }` as if a rule had refused. The `/meta` read doors answer the same
 * throws `500 INTERNAL_ERROR 'Internal server error'` and `500 DATABASE_ERROR
 * 'Internal data error'`: they call `handleRouteError` (`@objectstack/rest`)
 * with no object, which answers a fault with `mapDataError`'s classification
 * (`@objectstack/types`). ⛔ So this asks that reader, through
 * {@link dataDoorAnswerOf} with no object, and decides with the doors' own
 * `isServerFault`; it holds no copy of either. The thrown text reaches the
 * operator through `logServerFault`, never the agent.
 *
 * A declared 5xx is a fault there too: the object-schema reads' own
 * `FIELD_VISIBILITY_UNRESOLVED` / 503 keeps its code and status and has its
 * prose withheld, as the `/meta` object read answers it
 * (`sendFieldVisibilityFault`).
 *
 * ⛔ A refusal (the door answers 4xx) is not reclassified: its code, sentence
 * and status render as {@link errorResultWithCode} renders them, and a
 * code-less 4xx keeps its bare message. This is {@link rowRefusalOf}'s line,
 * drawn with the same reader.
 */
function metaDoorErrorResult(err: unknown, tool: MetaDoorTool, objectName: string | undefined, logger: Logger | undefined) {
  const door = dataDoorAnswerOf(err);
  if (!isServerFault(door.status)) return errorResultWithCode(err);
  logServerFault({
    status: door.status,
    error: err,
    ...(door.code !== undefined ? { code: door.code } : {}),
    request: { method: 'tools/call', path: objectName !== undefined ? `${tool} ${objectName}` : tool },
  }, logger);
  // [#31373] The `/data` door's `declaredCode` / `userMessage` are the record
  // data faces' members; this answer is unchanged by them.
  return codedErrorResult({ ...(door.code !== undefined ? { code: door.code } : {}), message: door.message, status: door.status });
}

/**
 * [#28782, #28844, #28856] A write tool's answer to a throw: a write the engine
 * stored but whose parent roll-up it could not recompute (`ERR_SUMMARY_RECOMPUTE`,
 * "the triggering records WERE written") answers the write it is, read off
 * #28781's carrier the bridge attached, with the stale column logged once at
 * `error`. An agent that read an error would apply the write again. Any other
 * throw, including every refusal raised before the write, renders through
 * `otherwise`: {@link dataDoorErrorResult} for the data tools,
 * {@link errorResultFromThrown} for `run_action`, whose answer the runtime
 * composed and attached.
 */
function landedWriteResultOrError(
  err: unknown,
  objectName: string | undefined,
  otherwise: (err: unknown) => ReturnType<typeof errorResultWithCode>,
) {
  const earned = earnedAnswerOf(err);
  if (earned === undefined) return otherwise(err);
  for (const line of staleSummaryAnswerLines(err as SummaryRecomputeRefusal, objectName)) console.error(`[MCP] ${line}`);
  return textResult(earned);
}

/**
 * The coded-refusal envelope every MCP tool error with a code answers with:
 * `isError: true`, text `{ "error": { code, message, status, … } }`.
 * [#31605] Exported for the tool-call interceptor's refusal
 * (`tool-call-interceptor.ts`), so a host's deny reaches the client in the
 * envelope the tools' own refusals use; not on the package entry.
 */
export function codedErrorResult(
  error: {
    code?: string;
    message: string;
    status?: number;
    declaredCode?: string;
    userMessage?: string;
    details?: unknown;
  },
  beside?: RecordReadRefusalMembers,
) {
  return {
    content: [{ type: 'text' as const, text: jsonText(beside ? { error, ...beside } : { error }) }],
    isError: true as const,
  };
}

/**
 * The code and status the confirmation gate answers with, on `run_action`'s
 * door (the runtime's `actionConfirmationRefusal`) and on `delete_record`'s
 * (below). Typed as the registered vocabulary, so a misspelling fails to
 * compile instead of reaching a client as a code nobody branches on.
 */
const ACTION_CONFIRMATION_REQUIRED: ErrorCode = 'ACTION_CONFIRMATION_REQUIRED';
const ACTION_CONFIRMATION_REQUIRED_HTTP_STATUS = 428;

/** The `details.actionName` a `delete_record` refusal names: the tool the refused call addressed. */
const DELETE_RECORD_TOOL = 'delete_record';

/**
 * The confirmation gate on the MCP `delete_record` tool: `run_action`'s gate,
 * widened by the maintainer's decision to this one tool, for every object.
 *
 * A delete over MCP is destructive: a business record goes to the recycle
 * bin (a person restores it from there until the retention ends), and a
 * platform object's record, or any record on a host with no bin, is gone for
 * good ({@link DELETE_RECYCLE_BIN_FACT}). And the bridge's checks say whether
 * the caller MAY delete, never whether a human asked for it. So a call that does
 * not carry the confirmation member as the boolean `true` is refused with the
 * refusal `run_action` answers an author-gated action with: the same code,
 * status, envelope keys and `details` shape (`ActionConfirmationRequiredDetails`),
 * rendered by the same {@link codedErrorResult}. A client that already handles
 * that refusal retries this call unchanged but for the member. The message
 * says when (maintainer ruling 「点名单条就算确认」, the rule of
 * {@link DELETE_NAMED_RECORD_IS_APPROVAL}): a request that named exactly this
 * one record is the approval, so retry with the member; an ambiguous name
 * asks the human first.
 *
 * With the member, this gate is passed and the call goes on: a record the
 * recycle bin keeps is deleted, and any other delete is one a person confirms
 * (`delete-confirmation.ts`).
 *
 * The runtime's builder is out of reach (`@objectstack/runtime` and this
 * package do not depend on each other), so the contract types and the shared
 * renderer are what hold the two refusals to one shape; the dogfood suite
 * serves both side by side to one caller.
 *
 * What it is NOT: `confirm: true` is an unverifiable caller claim. The gate
 * makes forgetting loud; it does not prove a human. So an AI service account acting for itself, which no human stands behind,
 * never reaches this gate: {@link deleteCallerRefusal} refuses it first,
 * whatever it sends (ADR-0151 D3 rule 3).
 *
 * REST `DELETE /api/v1/data/...` (the human path) and `update_record` stay
 * outside it, and no object is exempt.
 *
 * Returns `undefined` when the call may proceed.
 */
function recordDeleteConfirmationRefusal(
  objectName: string,
  recordId: string,
  request: AIActionConfirmation,
): DeleteConfirmationRefusal | undefined {
  if (isDeleteConfirmed(request)) return undefined;
  return deleteConfirmationRefusal(
    DELETE_RECORD_TOOL,
    objectName,
    `delete_record on '${objectName}' record '${recordId}' carries no confirmation — nothing was deleted. `
      + `${DELETE_IS_DESTRUCTIVE}. When the human's request named exactly this one record, that request is the `
      + `approval: retry this call with '${AI_ACTION_CONFIRMATION_MEMBER}': true on the request. When the name `
      + 'matched more than one record, or the request is a bulk delete, ask the human first, then retry.',
  );
}

/**
 * What a delete over MCP does with the record, as measured on a booted stack
 * over both transports and both delete tools: every by-id delete of a
 * business object is kept in the recycle bin (`sys_recycle_bin`, ADR-0148)
 * for the deployment's retention (`OS_RECYCLE_BIN_RETENTION_DAYS` or the
 * host's resolver, else 30 days), restorable through the REST door and the
 * console's recycle-bin page by a holder of `manageRecycleBin`, or by the
 * deleter under `allowRestoreOwnDeleted` (ADR-0148 D5); no MCP tool
 * restores. The engine keeps nothing for a platform object (`sys_`, `cloud_`,
 * `ai_`) or on a composition that registers no bin, and both delete tools
 * always delete by id, so those are the only permanent deletes here. There is no per-object switch. The answer
 * is the per-call fact: `recycleBinEntryId` (the spec's `DeleteDataResponse`
 * key) present means kept, absent means permanent. One sentence for both
 * tools' descriptions, so the one-row and many-row text cannot disagree.
 */
const DELETE_RECYCLE_BIN_FACT =
  'A business record goes to the recycle bin (no MCP tool restores it); a platform object\'s record '
  + '(sys_, cloud_, ai_), or any on a deployment with no bin, is deleted permanently.';

/**
 * When the human's request IS the approval of a `delete_record` (maintainer
 * ruling 「点名单条就算确认」): a request naming one record, with exactly one
 * match, approves that delete; anything less specific is a question first.
 * Exported so the served skill (`skill-md.ts`) interpolates these two
 * sentences instead of restating them: the tool text and the skill an agent
 * installs from the same server cannot disagree. `delete_records` (bulk) does
 * not take this rule; a person confirms every call of it.
 */
export const DELETE_NAMED_RECORD_IS_APPROVAL =
  'A request in which the human names the record to delete, with exactly one record matching, is the '
  + 'human\'s approval of that delete: send confirm: true on that call, without asking again.';
export const DELETE_AMBIGUOUS_ASKS_FIRST =
  'When the name matches more than one record, or the request does not identify one record, do not delete '
  + 'yet: list the candidates, ask the human which one, and send confirm: true only after the answer.';

/**
 * [#48181] Which single deletes a person confirms, and where: the rest of the
 * rule {@link DELETE_NAMED_RECORD_IS_APPROVAL} starts. Exported for the served
 * skill, as the two sentences above.
 */
export const DELETE_RECORD_ASKS_PERSON =
  `A permanent delete, or one past ${SINGLE_DELETE_CONFIRMATION_WINDOW.deletes} in ${SINGLE_DELETE_CONFIRMATION_WINDOW.minutes} minutes, `
  + 'then asks a person, in your client or in the app (status "pending_confirmation": do not resend).';

/** The clause both delete refusals open their instruction with: true whether or not the bin keeps the record. */
const DELETE_IS_DESTRUCTIVE = 'Deleting is destructive even where the recycle bin keeps the record';

/** The refusal both delete tools answer an unconfirmed call with: `run_action`'s, addressed to the tool. */
type DeleteConfirmationRefusal = ThrownRefusalEnvelope & { details: ActionConfirmationRequiredDetails };

/**
 * Only the boolean `true` attests; absent, `false` and a truthy string do not.
 * One predicate for `delete_record` and `delete_records`, so the one-row and
 * the many-row delete cannot disagree about what a confirmation is.
 */
function isDeleteConfirmed(request: AIActionConfirmation): boolean {
  return request[AI_ACTION_CONFIRMATION_MEMBER] === true;
}

/**
 * The ONE builder of the delete tools' confirmation refusal: the code, status
 * and `details` shape (`ActionConfirmationRequiredDetails`) `run_action`'s gate
 * answers, with `details.actionName` naming the tool the refused call
 * addressed. `delete_record` and `delete_records` differ only in the sentence;
 * an AI service account's refusal, and one for a delete a person had to confirm,
 * add `details.reason`.
 */
function deleteConfirmationRefusal(
  actionName: string,
  objectName: string,
  message: string,
  reason?: ActionConfirmationRefusalReason,
): DeleteConfirmationRefusal {
  return {
    code: ACTION_CONFIRMATION_REQUIRED,
    message,
    status: ACTION_CONFIRMATION_REQUIRED_HTTP_STATUS,
    details: {
      actionName,
      objectName,
      confirmationMember: AI_ACTION_CONFIRMATION_MEMBER,
      // Set on the AI service account's refusal ({@link deleteCallerRefusal}) and
      // on a delete a person had to confirm and did not, as `run_action` sets
      // it: a refusal without it is the member gate's.
      ...(reason !== undefined ? { reason } : {}),
    },
  };
}

/**
 * [ADR-0151 D3 rule 3] The caller gate `delete_record` and `delete_records` ask
 * FIRST, before their confirmation gate and before anything is read or
 * deleted ({@link judgeDeleteCaller} holds the rule): an AI service account
 * acting for itself is answered `run_action`'s refusal for such an account
 * (`428 ACTION_CONFIRMATION_REQUIRED`, `details.reason: 'service_account'`),
 * whatever the call sends; a bridge that cannot say who the call runs as is
 * answered `501 NOT_IMPLEMENTED`. Returns `undefined` when the call may go on.
 */
async function deleteCallerRefusal(
  bridge: McpDataBridge,
  toolName: string,
  objectName: string,
  subject: string,
): Promise<ThrownRefusalEnvelope | undefined> {
  const verdict = await judgeDeleteCaller(bridge, toolName, objectName, subject);
  if (verdict.kind === 'proceed') return undefined;
  if (verdict.kind === 'unknown') return verdict.refusal;
  return deleteConfirmationRefusal(toolName, objectName, verdict.message, 'service_account');
}

// ── delete_records: many rows of one object in one confirmed call (#30891) ──

/** The `details.actionName` a `delete_records` refusal names: the tool the refused call addressed. */
const DELETE_RECORDS_TOOL = 'delete_records';

/**
 * [#30891] The most records one `delete_records` call deletes.
 *
 * This door's own bound. The platform's other many-row delete door, REST
 * `POST /data/:object/deleteMany`, is bounded by
 * `RestServerConfig.batch.maxBatchSize`, whose default is higher (501, sized
 * for a record saved with its lines). Like that route, this tool deletes ONE
 * ROW AT A TIME (each row its own engine delete, so each row meets its own
 * delete rules and cascade), so the cap also bounds the length of one call. A
 * selection that matches more answers how many remain, and the next call
 * continues.
 */
export const DELETE_RECORDS_MAX_PER_CALL = 200;

/**
 * The cap one `delete_records` call runs under: {@link DELETE_RECORDS_MAX_PER_CALL},
 * or the deployment's read window when that is smaller.
 *
 * The selection is READ before anything is deleted, and the data door's read
 * window refuses (never clamps) a read asking for more rows than
 * `OS_DATA_MAX_PAGE_SIZE` or walking past `OS_DATA_QUERY_ROW_BUDGET`
 * (`@objectstack/types`' `query-read-limits.ts`). A cap above either would
 * make every filter selection a refusal on that host, and the caller has no
 * `limit` to lower. So the cap follows the window down, and the answer's
 * `cap` names the number used.
 */
export function deleteRecordsCap(env?: Record<string, string | undefined>): number {
  const { maxPageSize, rowBudget } = resolveQueryReadLimits(env);
  return Math.min(DELETE_RECORDS_MAX_PER_CALL, maxPageSize ?? Infinity, rowBudget ?? Infinity);
}

/** How many ids of the selection a preview names. */
const DELETE_RECORDS_SAMPLE_SIZE = 10;

/** The alias the selection's count is read under. */
const DELETE_RECORDS_COUNT_ALIAS = 'matched';

/** What one `delete_records` call selects: a filter, or an id list. Exactly one. */
interface DeleteRecordsSelection {
  where?: Record<string, unknown>;
  recordIds?: string[];
}

/** The selection, resolved under the caller's permissions and row-level security. */
interface ResolvedDeleteSelection {
  /** The cap this call runs under ({@link deleteRecordsCap}). */
  cap: number;
  /** The ids a confirmed call attempts NOW, at most the cap: by id for a filter, the caller's order for a list. */
  attempt: string[];
  /** How many records the selection matches for this caller, when that is known. */
  matched?: number;
  /** True when more records match than one call attempts, whether or not `matched` is known. */
  moreThanCap: boolean;
  /** The listed ids that name no record this caller can read (an id-list selection only). */
  notFound: string[];
  /** The rows behind `attempt`, by id, with the fields the selection was read with. */
  rows: ReadonlyMap<string, Record<string, unknown>>;
}

/** One group of refused rows: the same code, status and reason, as the delete answered each row. */
interface DeleteRefusalGroup {
  code?: string;
  status?: number;
  reason: string;
  count: number;
  recordIds: string[];
}

/** The rows a bridge's `query` answered, read off the protocol's `{ records }` shape. */
function queriedRows(result: unknown, objectName: string): Array<Record<string, unknown>> {
  const records = (result as { records?: unknown } | null | undefined)?.records;
  if (!Array.isArray(records)) {
    // Loud, never "nothing matched": an answer this tool cannot read is not a
    // selection of zero rows, and a delete planned from it would be a guess.
    throw new Error(`delete_records could not read the records the query on '${objectName}' answered — nothing was deleted.`);
  }
  return records as Array<Record<string, unknown>>;
}

function idOfRow(row: Record<string, unknown>): string | undefined {
  const id = row?.id;
  return typeof id === 'string' && id.length > 0 ? id : typeof id === 'number' ? String(id) : undefined;
}

/**
 * Resolve a `delete_records` selection to the ids one call attempts, through
 * the bridge's `query` (and `aggregate`, for the count), so the read runs as
 * the caller: a record the caller cannot read is never selected, and so never
 * deleted by this tool.
 *
 * A filter is read in id order, at most the cap. Whether more match than one
 * call attempts is then the count's answer, asked of `aggregate` only when the
 * read came back full. ⛔ Not a read of one row past the cap: the data door's
 * read window REFUSES a read over the host's page size or row budget
 * (`OS_DATA_MAX_PAGE_SIZE` / `OS_DATA_QUERY_ROW_BUDGET`, "refuse, never
 * clamp"), so a 201-row probe would refuse every filter on a host that sets
 * either at 200. A bridge without `aggregate` (or whose count cannot be read)
 * keeps the probe, the one way it has to tell "exactly the cap" from "more".
 * An id list is at most the cap long (the handler refuses a longer one before
 * reading), so one read of those ids answers both which exist and how many.
 *
 * `fields` is what a confirmed call reads of each row beside the id, so the
 * records a person is asked about are the ones this read returned.
 */
async function resolveDeleteSelection(
  bridge: McpDataBridge,
  objectName: string,
  selection: DeleteRecordsSelection,
  cap: number,
  fields: string[] = ['id'],
): Promise<ResolvedDeleteSelection> {
  const rows = new Map<string, Record<string, unknown>>();
  const idsOf = (read: unknown): string[] =>
    queriedRows(read, objectName).flatMap((row) => {
      const id = idOfRow(row);
      if (id !== undefined) rows.set(id, row);
      return id !== undefined ? [id] : [];
    });
  if (selection.recordIds) {
    const listed = [...new Set(selection.recordIds)];
    const found = new Set(idsOf(await bridge.query(objectName, { where: { id: { $in: listed } }, fields, limit: listed.length })));
    const attempt = listed.filter((id) => found.has(id));
    return { cap, attempt, matched: attempt.length, moreThanCap: false, notFound: listed.filter((id) => !found.has(id)), rows };
  }
  const where = selection.where ?? {};
  const readIds = async (limit: number): Promise<string[]> =>
    idsOf(await bridge.query(objectName, { where, fields, orderBy: [{ field: 'id', order: 'asc' }], limit }));

  if (typeof bridge.aggregate === 'function') {
    const ids = await readIds(cap);
    if (ids.length < cap) return { cap, attempt: ids, matched: ids.length, moreThanCap: false, notFound: [], rows };
    const count = await countSelection(bridge, objectName, where);
    if (count !== undefined) {
      // A count below the rows just read is a write landing between the two
      // reads; the read is the floor.
      const matched = Math.max(count, ids.length);
      return { cap, attempt: ids, matched, moreThanCap: matched > cap, notFound: [], rows };
    }
  }
  const probed = await readIds(cap + 1);
  const moreThanCap = probed.length > cap;
  return {
    cap,
    attempt: probed.slice(0, cap),
    ...(moreThanCap ? {} : { matched: probed.length }),
    moreThanCap,
    notFound: [],
    rows,
  };
}

/** The selection's count under the caller's row-level security, or `undefined` when the bridge cannot say. */
async function countSelection(
  bridge: McpDataBridge,
  objectName: string,
  where: Record<string, unknown>,
): Promise<number | undefined> {
  if (typeof bridge.aggregate !== 'function') return undefined;
  const rows = await bridge.aggregate(objectName, {
    where,
    aggregations: [{ function: 'count', alias: DELETE_RECORDS_COUNT_ALIAS }],
  });
  const value = (rows?.[0] as Record<string, unknown> | undefined)?.[DELETE_RECORDS_COUNT_ALIAS];
  if (typeof value === 'bigint') return Number(value);
  // A SQL driver may answer a COUNT as a decimal string (a 64-bit integer).
  if (typeof value === 'string' && /^\d+$/.test(value)) return Number(value);
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

/** A row the delete stopped at: a fault, not a delete rule's refusal. */
interface DeleteFault {
  recordId: string;
  code?: string;
  status?: number;
  message: string;
}

/** A deleted row the recycle bin kept, and the entry a person restores it from. */
interface RecycledRecord {
  recordId: string;
  recycleBinEntryId: string;
}

/**
 * The recycle-bin entry a `remove` answer names, or `undefined` when the
 * delete wrote none: the answer's `recycleBinEntryId`, the spec's
 * `DeleteDataResponse` key both bridges answer with.
 */
function recycleBinEntryIdOf(answer: unknown): string | undefined {
  const entryId = (answer as { recycleBinEntryId?: unknown } | null | undefined)?.recycleBinEntryId;
  return typeof entryId === 'string' && entryId !== '' ? entryId : undefined;
}

/** What {@link deleteEach} did with the attempt set, in order. */
interface DeleteEachOutcome {
  /** Rows the bridge was asked to delete: every row before a fault, and the faulted one. */
  attempted: number;
  deleted: number;
  /** The deleted rows the recycle bin kept, in delete order: each row's answered `recycleBinEntryId`. */
  recycled: RecycledRecord[];
  refusals: DeleteRefusalGroup[];
  /** Rows that changed since the person was asked about them: not deleted. */
  changed: string[];
  notRemoved: string[];
  /** Set when a fault stopped the walk; the rows after it were not attempted. */
  fault?: DeleteFault;
  notAttempted: number;
}

/**
 * A refused row's group key, or `undefined` when the throw is a FAULT.
 *
 * The line is the one the platform's data door already draws, read with its
 * own classifier so the two doors cannot disagree on a row: `mapDataError`
 * (`@objectstack/types`), the REST `/data` door's table, which the bulk-import
 * runner adopts per row too. A 4xx verdict is a refusal; a 5xx verdict is a
 * fault. That covers the coded and the uncoded throw alike:
 *
 * - a delete rule's coded refusal (`RECORD_LOCKED` / 409, `PERMISSION_DENIED`
 *   / 403, a package's own code at 422) is a 4xx refusal, grouped under the
 *   code and message {@link thrownRefusalEnvelope} reads, the spelling
 *   `delete_record` answers;
 * - a sandboxed hook body's deliberate throw carries no code; the door
 *   answers it `400 HOOK_ABORTED` with the body's own sentence, and so is it
 *   grouped here;
 * - a code hook's bare `throw new Error`, a lost connection, a driver error
 *   are faults, and so is a driver's OWN string code (`ECONNREFUSED`, a SQL
 *   state such as `57P01`, `SQLITE_BUSY`): a `code` is not a rule's verdict
 *   by being a string, and the door answers each of those `500`.
 *
 * Measured on a booted stack: REST `DELETE` answers the sandboxed refusal
 * `400 HOOK_ABORTED` and the code hook's bare throw `500 INTERNAL_ERROR`.
 *
 * [#37512] A refusal thrown as a declared `reasons` list needs no relay block
 * here ({@link withRefusalReasonsRelay}). It is coded, so its `reason` is the
 * thrown value's own sentence, never the door's 500-character cut: the
 * runtime's refusal catalogue sets that sentence to the same text as
 * `userMessage`, every listed line whole and in order, its closing line last.
 * So the group already names each line as ruling 7178348458 term 3 asks.
 */
function rowRefusalOf(err: unknown, objectName: string): Omit<DeleteRefusalGroup, 'count' | 'recordIds'> | undefined {
  const door = dataDoorAnswerOf(err, objectName);
  if (isServerFault(door.status)) return undefined;
  const envelope = thrownRefusalEnvelope(err);
  if (envelope) return { code: envelope.code, status: envelope.status ?? door.status, reason: envelope.message };
  return { ...(door.code !== undefined ? { code: door.code } : {}), status: door.status, reason: door.message };
}

/**
 * Delete each record of a confirmed call through the bridge's `remove`, the member
 * `delete_record` deletes with, so each row passes exactly the checks a
 * one-row delete passes: the object's exposure, the caller's permissions and
 * row-level security, and the package's delete rules (`beforeDelete` hooks,
 * restricted relations). No row is deleted any other way, so no rule is
 * bypassed, for an administrator either (the maintainer's ruling on the card).
 *
 * A record that changed since it was read for the question stays, and is
 * answered as `changed`: the person approved the record they were shown.
 *
 * A refused row stays, and its refusal is grouped: rows refused with the same
 * code, status and reason are one group ({@link rowRefusalOf}; a refusal's
 * `details` is never read, as the one-row tool renders a throw). A delete
 * that landed under a parent roll-up the engine could not recompute counts as
 * deleted, as `delete_record` answers it, with the stale column logged.
 *
 * ⛔ A FAULT stops the walk. A driver error or a crash is not a rule's verdict
 * on that row: grouped as a "refusal" it would read as the rules' answer, and
 * the rows after it would meet the same broken store. So the first fault ends
 * the call, and the answer names it, the row it stopped at, and what was
 * already deleted (those deletes stay deleted).
 */
async function deleteEach(
  bridge: McpDataBridge,
  objectName: string,
  records: readonly RecordDeleteTarget[],
): Promise<DeleteEachOutcome> {
  let deleted = 0;
  let attempted = 0;
  const recycled: RecycledRecord[] = [];
  const kept = (id: string, answer: unknown) => {
    const recycleBinEntryId = recycleBinEntryIdOf(answer);
    if (recycleBinEntryId !== undefined) recycled.push({ recordId: id, recycleBinEntryId });
  };
  const notRemoved: string[] = [];
  const changed: string[] = [];
  const groups = new Map<string, DeleteRefusalGroup>();
  let fault: DeleteFault | undefined;
  for (const { id, version } of records) {
    attempted++;
    try {
      const answer = await removeAt(bridge, objectName, id, version);
      // `success: false` is the protocol's "matched, and deliberately NOT
      // removed" (a reset, not a delete); anything else is a deletion.
      if ((answer as { success?: unknown } | null | undefined)?.success === false) notRemoved.push(id);
      else {
        deleted++;
        kept(id, answer);
      }
    } catch (err) {
      const earned = earnedAnswerOf(err);
      if (earned !== undefined) {
        for (const line of staleSummaryAnswerLines(err as SummaryRecomputeRefusal, objectName)) console.error(`[MCP] ${line}`);
        deleted++;
        kept(id, earned);
        continue;
      }
      if (isRecordChanged(err)) {
        changed.push(id);
        continue;
      }
      const refusal = rowRefusalOf(err, objectName);
      if (!refusal) {
        const envelope = thrownRefusalEnvelope(err);
        fault = {
          recordId: id,
          ...(envelope ? { code: envelope.code } : {}),
          ...(envelope?.status !== undefined ? { status: envelope.status } : {}),
          message: envelope?.message ?? messageOf(err),
        };
        break;
      }
      const key = JSON.stringify([refusal.code ?? null, refusal.status ?? null, refusal.reason]);
      const group = groups.get(key) ?? { ...refusal, count: 0, recordIds: [] };
      group.count++;
      group.recordIds.push(id);
      groups.set(key, group);
    }
  }
  // Largest group first; a tie keeps the order the rows were refused in.
  const refusals = [...groups.values()].sort((a, b) => b.count - a.count);
  return { attempted, deleted, recycled, refusals, changed, notRemoved, ...(fault ? { fault } : {}), notAttempted: records.length - attempted };
}

/** One delete through the bridge, at the version the person was asked about when there is one. */
function removeAt(bridge: McpDataBridge, objectName: string, id: string, version: string | undefined): Promise<unknown> {
  return version === undefined ? bridge.remove(objectName, id) : bridge.remove(objectName, id, { expectedVersion: version });
}

/**
 * The one record of a `delete_record` a person is asked about, read as the
 * caller: its version, and its title. A record that is not there answers the
 * data door's `404`; an object this caller's reads are refused on (one exposing
 * deletes only) is asked about by id alone.
 */
async function readDeleteTarget(bridge: McpDataBridge, objectName: string, recordId: string): Promise<RecordDeleteTarget> {
  const plan: DeleteTargetFields = deleteTargetFields(await servedDefinitionOf(bridge, objectName), objectName);
  let selection: ResolvedDeleteSelection;
  try {
    selection = await resolveDeleteSelection(bridge, objectName, { recordIds: [recordId] }, 1, plan.fields);
  } catch (err) {
    if (rowRefusalOf(err, objectName) === undefined) throw err;
    return { id: recordId };
  }
  const [target] = deleteTargets(selection.attempt, selection.rows, plan);
  if (!target) throw recordNotFoundError(objectName, recordId);
  return target;
}

/** How many records one call names: the exact count, or that more than the cap match. */
function selectionCount(resolved: ResolvedDeleteSelection): { matched: number } | { matchedMoreThan: number } {
  return resolved.matched !== undefined ? { matched: resolved.matched } : { matchedMoreThan: resolved.cap };
}

function deleteRecordsPreview(objectName: string, resolved: ResolvedDeleteSelection) {
  return {
    object: objectName,
    ...selectionCount(resolved),
    wouldAttempt: resolved.attempt.length,
    cap: resolved.cap,
    sampleRecordIds: resolved.attempt.slice(0, DELETE_RECORDS_SAMPLE_SIZE),
    ...(resolved.notFound.length > 0 ? { notFound: resolved.notFound } : {}),
    note:
      'Nothing was deleted. The object\'s delete rules (locks, restricted relations, permissions) are judged per '
      + 'record when the delete runs: a confirmed call deletes the records they allow and answers the rest grouped '
      + 'by reason, with their ids.',
  };
}

/** The unconfirmed `delete_records` call's refusal sentence. */
function deleteRecordsRefusalMessage(objectName: string, resolved: ResolvedDeleteSelection): string {
  const count = resolved.matched !== undefined
    ? `${resolved.matched} record(s)`
    : `more than ${resolved.cap} records`;
  return (
    `delete_records on '${objectName}' carries no confirmation — nothing was deleted. The selection matches ${count}; `
    + `a confirmed call deletes up to ${resolved.cap} of them. ${DELETE_IS_DESTRUCTIVE}: show the preview to the human in the `
    + `loop, then retry this call with '${AI_ACTION_CONFIRMATION_MEMBER}': true on the request, which asks a person to confirm it `
    + 'in this client or in the app.'
  );
}

/** What a confirmed `delete_records` call answers: the outcome per row, counted and grouped. */
function deleteRecordsOutcome(objectName: string, resolved: ResolvedDeleteSelection, done: DeleteEachOutcome) {
  const refused = done.refusals.reduce((n, g) => n + g.count, 0);
  // Of the records the selection matched when this call began, how many still
  // match: the refused, the not removed, the faulted, the not attempted and
  // the ones past the cap.
  const remaining = resolved.matched !== undefined ? resolved.matched - done.deleted : undefined;
  const beyondCap = resolved.matched !== undefined ? resolved.matched - resolved.attempt.length : undefined;
  const next: string[] = [];
  if (resolved.moreThanCap && !done.fault) {
    next.push(
      `${beyondCap !== undefined ? beyondCap : 'More'} matching record(s) were past this call's cap of `
        + `${resolved.cap}: call again with the same selection and confirm: true to continue, and the person is asked again.`,
    );
  }
  if (refused > 0 && resolved.moreThanCap && !done.fault) {
    next.push(
      'Refused records still match the selection and are attempted again first; to move past them, exclude their ids '
        + '(for example {"id": {"$nin": [...]}} in where).',
    );
  }
  if (done.changed.length > 0) {
    next.push('The records in changed changed since the person was asked, and stay: read them again before asking to delete them.');
  }
  return {
    object: objectName,
    ...selectionCount(resolved),
    attempted: done.attempted,
    deleted: done.deleted,
    // The deleted records the recycle bin kept, with the entry each is
    // restored from; a deleted record not listed was deleted permanently.
    ...(done.recycled.length > 0 ? { recycleBinEntries: done.recycled } : {}),
    refused,
    refusals: done.refusals,
    ...(done.changed.length > 0 ? { changed: done.changed } : {}),
    ...(done.notRemoved.length > 0 ? { notRemoved: done.notRemoved } : {}),
    ...(resolved.notFound.length > 0 ? { notFound: resolved.notFound } : {}),
    ...(done.fault ? { stoppedAt: done.fault.recordId, notAttempted: done.notAttempted } : {}),
    ...(remaining !== undefined ? { remaining } : {}),
    cap: resolved.cap,
    ...(next.length > 0 ? { next: next.join(' ') } : {}),
  };
}

/**
 * The tool error a fault answers: the fault itself (its code and status when
 * it declared them), the row it stopped at, and the call's progress, since
 * the records deleted before it stay deleted and an agent that read a bare
 * error would retry them as if nothing had happened.
 */
function deleteRecordsFaultMessage(objectName: string, done: DeleteEachOutcome & { fault: DeleteFault }): string {
  return (
    `delete_records on '${objectName}' stopped at record '${done.fault.recordId}': ${done.fault.message} `
    + 'This is a fault, not a delete rule\'s refusal, so no record after it was attempted. '
    + `${done.deleted} record(s) were deleted before it and stay deleted; ${done.notAttempted} were not attempted. `
    + (done.recycled.length > 0 ? 'progress.recycleBinEntries names the deleted records the recycle bin kept. ' : '')
    + 'Retry the same call once the fault is resolved: it selects what still matches.'
  );
}

/** What {@link thrownRefusalEnvelope} reads off a thrown coded refusal. */
export interface ThrownRefusalEnvelope {
  code: string;
  message: string;
  status?: number;
}

/**
 * Read the ADR-0112 `code`, message and `status` off a thrown value, or
 * `undefined` when it carries no non-empty string `code`.
 *
 * The one reader both MCP surfaces use, so the tools and the record resource
 * (`MCPServerRuntime.bridgeResources`) agree on what counts as a coded
 * refusal. `undefined` tells the caller to keep its own message-only
 * rendering: nothing is invented for a throw that never had a code. `details`
 * is not read here; {@link errorResultWithCode} says why.
 *
 * ## One wire spelling for a unique-constraint refusal (#23701)
 *
 * Maintainer ruling (2026-09-03, recorded in commit 65846bc46): one wire
 * spelling on every route, `UNIQUE_VIOLATION`; the row reports it too.
 *
 * The engine's `DuplicateRecordError` declares its in-process identity,
 * `DUPLICATE_RECORD`, which an in-process caller (a hook, a flow node)
 * branches on and which is ⛔ not renamed. This reader used to relay that
 * code verbatim, so a tool call that repeated a unique value
 * (`create_record`, `update_record`, a `run_action` body's write) answered
 * `DUPLICATE_RECORD`, while `RestServer`'s arm, the batch and import rows, both
 * Hono doors and the runtime dispatcher answer the same throw as
 * `UNIQUE_VIOLATION`. An MCP client is out of process, so it gets the wire
 * spelling.
 *
 * The code is decided here, before it is written, keyed as those doors key it
 * ({@link isEngineDuplicateRecordEnvelope}, `@objectstack/types`). A producer
 * that merely SPEAKS `DUPLICATE_RECORD` (a hook or an action handler throwing
 * the registered code without being the engine's class) keeps its own code.
 * `message` (the engine's sentence) and `status` (409) are unchanged.
 *
 * ⛔ Only the code moves. The other doors also carry the REST arm's context
 * (`developerMessage`, `object`, `field`) in their envelope's context slot;
 * this envelope has none. It is `code`, `message` and `status`, and the data
 * tools withhold `details` by design ({@link errorResultWithCode}).
 *
 * ## The caller-addressed sentence of a sandboxed refusal (#31246)
 *
 * A QuickJS hook or action body that throws with a declared `code` and
 * `status` leaves the runner as a `SandboxError` whose `.message` is the
 * `<kind> '<name>' threw: Error: …` debug wrapper, naming the hook, and whose
 * `.innerMessage` is the sentence the author addressed to the caller. The
 * `message` here is `sandboxBusinessMessage` (`@objectstack/types`), the read
 * the `/api/v1/data` door makes for the same throw, and `.message` only when
 * that read declines: not a sandbox refusal, or a body that crashed. ⛔ One
 * reader, never a copy of its logic here, and never a strip of the wrapper's
 * prose: a non-sandbox refusal keeps its own message byte for byte. The code
 * and status are unchanged.
 *
 * ## A sandboxed body that crashed is not a coded refusal (#31269)
 *
 * A body that CRASHED while declaring a code (`throw Object.assign(new
 * TypeError('boom'), { code, status })`) is a fault: the doors ask
 * `isSandboxCrash` (`@objectstack/types`) before any code-gated arm and answer
 * `500 INTERNAL_ERROR`, because a declared code is the author's statement
 * about a failure mode they handled, and a crash is not one. This reader asks
 * the same predicate and answers `undefined`, so every face renders the crash
 * as it renders the same crash with no code: the record data tools answer the
 * `/data` door's fault ({@link dataDoorErrorResult}), and no face serves the
 * declared code, its business status or the runner's wrapper as a refusal.
 * ⛔ One predicate, never a copy of the crash read here.
 */
export function thrownRefusalEnvelope(err: unknown): ThrownRefusalEnvelope | undefined {
  const thrownCode = (err as { code?: unknown } | null | undefined)?.code;
  if (typeof thrownCode !== 'string' || thrownCode.length === 0) return undefined;
  if (isSandboxCrash(err)) return undefined;
  const status = (err as { status?: unknown }).status;
  return {
    code: wireCodeOf(err, thrownCode),
    message: sandboxBusinessMessage(err) ?? messageOf(err),
    ...(typeof status === 'number' ? { status } : {}),
  };
}

/**
 * [#23701] The code a thrown refusal crosses to an MCP client with: the
 * thrown one, except for the engine's `DuplicateRecordError`, whose wire code
 * is read off the shared classification's arm for that class
 * (`structuredCodeAnswer`, `@objectstack/types`, the arm `RestServer`
 * answers with). So this package spells no copy of the wire code of its own:
 * it relays the classification's answer, as the REST door does, and the
 * pins in `mcp-unique-violation-wire-code.test.ts` hold what that answer is.
 */
function wireCodeOf(err: unknown, thrownCode: string): string {
  if (!isEngineDuplicateRecordEnvelope(err)) return thrownCode;
  const armCode = structuredCodeAnswer(err)?.body.code;
  return typeof armCode === 'string' ? armCode : thrownCode;
}

/**
 * [#35138] May `query_records` read one row past its page, to learn whether
 * the page was capped?
 *
 * The data door's read window REFUSES, never clamps, a read asking for more
 * rows than `OS_DATA_MAX_PAGE_SIZE` or walking past `OS_DATA_QUERY_ROW_BUDGET`
 * (`@objectstack/types`' `query-read-limits.ts`). A probe row that crosses
 * either would turn a page the caller may read into a refusal, so there the
 * page is read exactly as asked and the door's counted `hasMore` decides
 * ({@link servedQueryPage}).
 */
function queryPageProbeFits(page: number, offset: number | undefined): boolean {
  const { maxPageSize, rowBudget } = resolveQueryReadLimits();
  if (maxPageSize !== undefined && page + 1 > maxPageSize) return false;
  if (rowBudget !== undefined && (offset ?? 0) + page + 1 > rowBudget) return false;
  return true;
}

/**
 * [#35138] Serve one `query_records` page, and say when it was capped.
 *
 * A page read with a probe (`probed`: the bridge was asked for `page + 1`
 * rows) is capped when the probe row came back: the extra row is dropped and
 * the answer carries `truncated: true`. A page read without one is capped
 * when the door's own counted `hasMore` says so. `truncated` is present only
 * when true, so an answer whose page holds every matching row (exactly
 * `page` rows included) is unchanged. `hasMore`, where the bridge answers it,
 * states the same fact: it was counted against the probe-widened read, so it
 * is restated from the probe rather than left one row out.
 *
 * Anything that is not a `{ records: [...] }` object is served as it came —
 * the {@link withDelegationNotice} posture: no wrapper is invented to carry a
 * flag about a shape this tool cannot read.
 */
function servedQueryPage(result: unknown, page: number, probed: boolean): unknown {
  if (result === null || typeof result !== 'object' || Array.isArray(result)) return result;
  const answer = result as Record<string, unknown>;
  const records = answer.records;
  if (!Array.isArray(records)) return result;
  const truncated = probed ? records.length > page : answer.hasMore === true;
  return {
    ...answer,
    records: probed ? records.slice(0, page) : records,
    ...(probed && typeof answer.hasMore === 'boolean' ? { hasMore: truncated } : {}),
    ...(truncated ? { truncated: true as const } : {}),
  };
}

/**
 * [ADR-0090 D10 — ruling 2026-09-08, consequence 2] Attach the D10 narrowing
 * notice to a query result WITHOUT reshaping it.
 *
 * The bridge's `query` is typed `Promise<unknown>`, and the shape that ships is
 * the protocol's `{ object, records, total }` — so the object case adds two
 * keys beside the existing ones, mirroring `list_objects`' `partial` / `warning`
 * pair so a client branches on the same vocabulary on both tools. Anything that
 * is NOT a plain object (a bare array from some future bridge) keeps its own
 * shape and carries the notice alongside: inventing a `records` wrapper there
 * would break a caller to deliver a warning about breaking callers.
 */
function withDelegationNotice(value: unknown, statement: string): unknown {
  const notice = { delegationNarrowed: true as const, warning: statement };
  if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
    return { ...(value as Record<string, unknown>), ...notice };
  }
  return { result: value, ...notice };
}

/**
 * [#35137] The sentence served beside `withheldFields`. It names no field and
 * no value: the list beside it does the naming.
 */
const WITHHELD_FIELDS_NOTE =
  'The fields in withheldFields exist on this object, but field-level security does not let you read them, '
  + 'so they are left out of these records. Say they are not visible to you; never say they are empty or blank.';

/**
 * [#35137] The one line `query_records` and `get_record` describe the member
 * with, and [#42284] `aggregate_records`, whose forbidden refusal carries it.
 */
const WITHHELD_FIELDS_DESCRIPTION =
  'A field named in withheldFields is hidden from you, not empty.';

/**
 * [#35138] What the object read tools tell the model about the `source`
 * block beside a successful answer ({@link composeObjectQuerySource}): it is
 * how the figures were computed, and `source.line` is that source already
 * written in the caller's language, to quote as the answer's source.
 */
const OBJECT_QUERY_SOURCE_DESCRIPTION =
  'Quote the answer\'s source.line as the source of any figure you give from it.';

/**
 * [#47686] What a schema, a catalogue or a refusal that lacks something means:
 * it holds what the caller may read, so what is missing may be hidden, and
 * nobody is told that the app does not record it. Carried by
 * `describe_object`'s description and the open server's `initialize` text; the
 * `no_measure` note of `list_datasets` closes with it (`notHereTail`,
 * `dataset-next-step.ts`, `@objectstack/service-analytics`), pinned equal.
 * ⛔ One fixed sentence for every caller and every object (ruling record
 * 6977609191): it never says whether anything is hidden.
 */
export const VISIBLE_ONLY_SENTENCE =
  'These tools show only what you may read: when something is in none of them, say you cannot see it and it '
  + 'may be hidden from you, never that it is not recorded.';

/**
 * [#47771] The two object query tools' line on a question about the asker's own
 * records; `query_dataset` and the `initialize` rule say it for a selection.
 */
const OWN_RECORDS_DESCRIPTION =
  'You may read other people\'s records too: for "my" or "me", filter the field that holds the person as a user, '
  + '{"person":"{current_user_id}"}, or {"employee":{"user":"{current_user_id}"}} through a related record. ';

/**
 * [#35138] The one line `query_records`, `aggregate_records` and `get_record`
 * describe the `notRecorded` / `ifNotRecorded` members with
 * ({@link NotRecordedMembers}): read up front, so a refusal that carries them
 * is never read as an empty answer. It names nothing; the members do.
 */
const NOT_RECORDED_DESCRIPTION =
  'A refusal that carries notRecorded means you cannot see what it names here: '
  + 'follow its ifNotRecorded, and never report 0 or empty for it.';

/**
 * [#35138] The caller's locale ladder for a sentence the tools compose into a
 * result ({@link McpDataBridge.userTextLocales}): `[]`, which the shared
 * picker writes in `en`, when the bridge has no member or its answer throws.
 */
async function sentenceLocalesOf(bridge: McpDataBridge): Promise<readonly string[]> {
  try {
    return (await bridge.userTextLocales?.()) ?? [];
  } catch {
    return [];
  }
}

/**
 * [#35138] The `source` block for a read the tool executed, composed from
 * that read, the caller's served definition in their locale (labels only,
 * {@link localizedDefinitionOf}) and the caller's locale ladder; `undefined`
 * when the composer cannot state it ({@link composeObjectQuerySource}).
 * ⛔ Its reads never fail the answer it annotates: a definition or ladder the
 * bridge cannot give leaves machine names and `en`.
 */
async function objectQuerySourceOf(
  bridge: McpDataBridge,
  read: ExecutedObjectRead,
  served: Record<string, unknown> | undefined,
): Promise<ObjectQuerySource | undefined> {
  return composeObjectQuerySource(read, servedLabelsOf(served), await sentenceLocalesOf(bridge));
}

/**
 * [#35138] `value` with its `source` block as a top-level key, as the
 * schema places it. Anything that is not a plain object is served as it
 * came, the {@link withDelegationNotice} posture: no wrapper is invented to
 * carry a block about a shape this tool cannot read.
 */
function withObjectQuerySource(value: unknown, source: ObjectQuerySource | undefined): unknown {
  if (source === undefined || value === null || typeof value !== 'object' || Array.isArray(value)) return value;
  return { ...(value as Record<string, unknown>), source };
}

/** A page answer's counted `total`, the records a page read covers; `undefined` when the door counted none. */
function countedTotalOf(answer: unknown): number | undefined {
  if (answer === null || typeof answer !== 'object' || Array.isArray(answer)) return undefined;
  const total = (answer as { total?: unknown }).total;
  return typeof total === 'number' && Number.isInteger(total) && total >= 0 ? total : undefined;
}

/**
 * The records an uncut aggregate covers: its bare `count` (no field, no
 * filter) summed over every group, or `undefined` when the call asked none or
 * a group's value is not a count. Never guessed.
 */
function aggregateRecordsOf(
  rows: readonly unknown[],
  aggregations: ReadonlyArray<{ function: string; field?: string; alias: string; filter?: unknown }>,
): number | undefined {
  const bare = aggregations.find((a) => a.function === 'count' && (a.field === undefined || a.field === '') && a.filter === undefined);
  if (bare === undefined) return undefined;
  let sum = 0;
  for (const row of rows) {
    const value = row !== null && typeof row === 'object' ? (row as Record<string, unknown>)[bare.alias] : undefined;
    if (typeof value !== 'number' || !Number.isInteger(value) || value < 0) return undefined;
    sum += value;
  }
  return sum;
}

/**
 * [#35137] Which fields `query_records` / `get_record` name as withheld: of
 * the fields the call asked for (or, asking none, every field the caller's
 * served schema shows), those the caller's served schema shows AND the
 * security service does not answer readable. ⛔ A field the served schema does
 * not show is never named, whatever the readable answer says: that is the
 * card's bound, and the `served.has` test below is what holds it.
 */
function withheldFieldNames(visibility: McpFieldVisibility, asked: readonly string[] | undefined): string[] {
  const served = new Set(visibility.served);
  const readable = new Set(visibility.readable);
  const candidates = asked !== undefined && asked.length > 0 ? asked : visibility.served;
  const named: string[] = [];
  for (const name of candidates) {
    if (!served.has(name)) continue;
    if (readable.has(name) || named.includes(name)) continue;
    named.push(name);
  }
  return named;
}

/**
 * [#35137] The withheld names for one read, or `[]` when the bridge cannot
 * say. ⛔ Never fails the read it annotates: no member, `undefined` and a
 * throw all answer `[]`, which renders exactly what the tool rendered before.
 */
async function withheldFieldsFor(
  bridge: McpDataBridge,
  objectName: string,
  asked: readonly string[] | undefined,
): Promise<string[]> {
  if (typeof bridge.fieldVisibilityOf !== 'function') return [];
  try {
    const visibility = await bridge.fieldVisibilityOf(objectName);
    return visibility ? withheldFieldNames(visibility, asked) : [];
  } catch {
    return [];
  }
}

/**
 * [#35137] `value` with the withheld names and {@link WITHHELD_FIELDS_NOTE}
 * beside it, or `value` itself when nothing is withheld, so an unrestricted
 * caller's answer is byte-identical to before. A record's own keys cannot
 * collide: field names are snake_case, these members camelCase.
 */
function withWithheldFields(value: unknown, withheld: readonly string[]): unknown {
  if (withheld.length === 0) return value;
  const member = { withheldFields: [...withheld], withheldFieldsNote: WITHHELD_FIELDS_NOTE };
  if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
    return { ...(value as Record<string, unknown>), ...member };
  }
  return { result: value, ...member };
}

/** A tool answer's text: JSON with no indentation, which a client would pay for and no reader needs. */
function jsonText(value: unknown): string {
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

/**
 * Authoring site → the `(role, scope)` the shared validator uses. A `formula`
 * field is a `value` expression bound to the `record` namespace; a `validation`
 * rule is a `record`-scoped `predicate`; a `flow_condition` is a `predicate`
 * whose fields are flattened to top level; a `template` is a text template.
 * Exposing a single friendly `site` keeps the tool aligned with how an author
 * thinks about *where* the expression goes.
 *
 * `slot` is the spec input schema the save/build gate parses that site's slot
 * with: an evaluated CEL slot (`EvaluatedExpressionInputSchema` — the formula
 * `expression`, validation and flow-edge conditions) or a `{{ }}` template slot
 * (`TemplateExpressionInputSchema`). The tool parses with it first, so whatever
 * the gate refuses at the envelope level — today a source that is blank after
 * trimming — the tool refuses too, with the gate's own issue.
 *
 * [#28715] `optionLabels`: the site where the gate judges what a `label()`
 * call names (`ExprSchemaHint.optionFields`). `@objectstack/lint`'s formula
 * pass hands the validator the object's option-bearing fields on a formula
 * field's `expression` and nowhere else, so the tool asks the bridge for them
 * on the `formula` site only and answers every other site as the gate does.
 *
 * [#32640] `traversalHydration`: the sites where the gate runs the shared
 * validator with `ExprSchemaHint.traversalHydration` — a validation rule's
 * condition and a formula field's `expression`, the two seams the engine
 * hydrates one relationship hop for (`@objectstack/lint`'s rule pass and
 * `judgeFieldFormula`). There the validator refuses a reference read both
 * through the relationship and as a plain value, and a second hop, in the
 * gate's words; nothing hydrates a flow condition or a template, so the gate
 * does not ask there and neither does the tool.
 *
 * [#32872] `gatePasses`: the sites where the gate judges with passes of its
 * own beyond the shared validator — the null-guard gate, the hop to a field
 * the target does not declare, the hop into a stored-metadata table, a rule
 * reading `parent`, the unprovisioned-anchor warning — each private to
 * `@objectstack/lint`'s walk. There the tool asks the gate itself
 * (`judgeAuthoredSiteExpression`) over the served definitions
 * (`McpDataBridge.servedObjectDefinitionOf`) and adds its findings to the
 * validator's. A template is not judged by this.
 *
 * [#33147] A flow condition is judged too, as the runtime publish gate judges
 * a flow write (the door an MCP or Studio write of the flow meets): the
 * null-guard gate on a record-triggered flow's `record.` / `previous.` reads
 * and the unprovisioned-anchor warning. A bare name's null guard and a root
 * the run does not bind are `os validate`'s whole-flow judgments, over the
 * flow's variables, node ids and entrances; that door does not give them, and
 * neither does the tool. The door also warns on a bare read of a name a flow
 * variable shares with a field; [#33176] the tool gives that warning when it
 * is handed the flow's `variables`.
 *
 * [#46630] The save runs more rules beside that walk, and some judge the
 * expression: a choice field compared with an option's label is refused, a
 * date-equality start condition is warned about. The same entry asks every
 * rule the save runs for that write, from the save's own registry, so the
 * tool names none of them here.
 */
const VALIDATE_SITE_MAP: Record<
  string,
  {
    role: FieldRole;
    scope: 'record' | 'flattened';
    slot: z.ZodType;
    optionLabels?: true;
    traversalHydration?: true;
    gatePasses?: AuthoredExpressionSite;
    /**
     * [#29904, #29926, #29959] What the gate's runtime does on a fault at this
     * site, from the caller's optional `severity` / `triggerKind` — the two
     * facts `@objectstack/lint`'s `faultOutcomeOf` ledger reads off the rule
     * and the flow — and (#30026) `sweepsTypedObject`, the ledger's third: a
     * time-relative sweep's object is `objectName` (no `sweepObject`, or the
     * same one). Absent: the site declares none.
     */
    faultOutcome?: (inputs: {
      severity: ValidationSeverity;
      triggerKind: FlowTriggerOrNone;
      sweepsTypedObject: boolean;
    }) => ExprFaultOutcome | undefined;
  }
> = {
  formula: {
    role: 'value', scope: 'record', slot: EvaluatedExpressionInputSchema, optionLabels: true, traversalHydration: true,
    gatePasses: 'formula',
  },
  // [#29904, #29926] A `severity: 'error'` rule (the default) fails closed: a
  // fault refuses the write. An advisory rule (`warning` / `info`) fails open:
  // the rule is skipped and the write proceeds. The gate grades a
  // text-vs-number comparison an error worded for each; the tool answers what
  // the gate will for the severity it is told.
  validation: {
    role: 'predicate', scope: 'record', slot: EvaluatedExpressionInputSchema, traversalHydration: true,
    gatePasses: 'validation',
    faultOutcome: ({ severity }) => (severity === 'warning' || severity === 'info' ? 'fail-open' : 'fail-closed'),
  },
  // [#29926, #29959] A record-triggered flow's start, edge or `decision`
  // branch condition (the default `triggerKind`): the trigger record is
  // flattened into the run's variables, a fault fails the run while the write
  // that fired it lands, and the gate grades a text-vs-number comparison an
  // error worded so. A time-relative sweep launches each run with a row of
  // the swept object as its record, so a sweep of `objectName` is graded the
  // same; a sweep of another object (`sweepObject`, #30026) binds a row of
  // THAT object, and like any other trigger kind declares no outcome: the
  // gate's `type-mismatch-run-may-fail` warning.
  flow_condition: {
    role: 'predicate', scope: 'flattened', slot: EvaluatedExpressionInputSchema,
    gatePasses: 'flow_condition',
    faultOutcome: ({ triggerKind, sweepsTypedObject }) =>
      (triggerKind === 'record_change' || (triggerKind === 'time_relative' && sweepsTypedObject) ? 'run-fails' : undefined),
  },
  template: { role: 'template', scope: 'record', slot: TemplateExpressionInputSchema },
};

/**
 * [#32872] A gate pass's finding, as the tool answers it: the source it reads
 * and the gate's sentence, and [#46630] as `code` the rule id the save reports
 * it under, where it has one of its own.
 */
interface GatePassFinding {
  source: string;
  message: string;
  code?: string;
}

const NO_GATE_PASS_FINDINGS: { errors: GatePassFinding[]; warnings: GatePassFinding[] } = { errors: [], warnings: [] };

/**
 * [#33147] What the caller says about where the expression sits, beyond the
 * site: the field being authored (formula), and how the flow is started and
 * what its start condition proves (flow condition). Each is handed to the
 * gate as given; the handler refuses one on a site it does not describe.
 */
interface GatePassContext {
  severity?: ValidationSeverity;
  field?: string;
  triggerKind?: FlowTriggerOrNone;
  sweepObject?: string;
  startCondition?: string;
  /** [#33176] The flow's declared variables, as the flow declares them (flow condition). */
  variables?: readonly Record<string, unknown>[];
}

/**
 * [#32872] The publish gate's findings at a `validation` / `formula` /
 * (#33147) `flow_condition` site beyond the shared validator's, judged by
 * `@objectstack/lint`'s `judgeAuthoredSiteExpression` over the definitions
 * the caller is served: the subject's, and at a rule or formula each object
 * the expression reads through (nothing hydrates a hop at a flow condition,
 * so no target is read there). A bridge without `servedObjectDefinitionOf`,
 * or an object it does not serve, adds none; a target it does not serve is
 * not judged, as at the gate.
 *
 * [#36167] The subject's definition is read once, by the handler, which also
 * hands its list-valued fields to the shared validator; `subject` is that read
 * (`null` when the bridge serves none).
 *
 * [#33147] The field being authored resolves through the same served
 * definition, and nothing else: a field the caller is not served reads as
 * one the object does not declare, so the answer never says whether it
 * exists.
 *
 * A hop target follows the same system-object fence as `describe_object`:
 * `exposed` is the tool's object-name guard, and a target it refuses is
 * neither read nor judged, so a hop into a system object is judged only
 * where the server exposes system objects (`allowSystemObjects`).
 *
 * `@objectstack/lint`'s root entry is loaded here, on the first call that
 * needs it, never at module load: the boot path reaches lint only through
 * its `/runtime` entry, as every other server-side consumer does.
 */
async function gatePassFindings(
  bridge: McpDataBridge,
  exposed: (objectName: string) => boolean,
  site: AuthoredExpressionSite,
  objectName: string,
  expression: string,
  subject: Record<string, unknown> | null,
  context: GatePassContext,
): Promise<{ errors: GatePassFinding[]; warnings: GatePassFinding[] }> {
  if (!bridge.servedObjectDefinitionOf || !subject) return NO_GATE_PASS_FINDINGS;
  const { authoredExpressionHopTargets, judgeAuthoredSiteExpression } = await import('@objectstack/lint');
  const targets: Array<Record<string, unknown>> = [];
  const hops = site === 'flow_condition' ? [] : authoredExpressionHopTargets(subject, expression);
  for (const target of hops) {
    if (target === objectName || !exposed(target)) continue;
    const def = await bridge.servedObjectDefinitionOf(target);
    if (def) targets.push(def);
  }
  const { severity, field, triggerKind, sweepObject, startCondition, variables } = context;
  const findings = judgeAuthoredSiteExpression({
    site,
    objectName,
    expression,
    ...(severity ? { severity } : {}),
    ...(field !== undefined ? { field } : {}),
    ...(triggerKind ? { triggerKind } : {}),
    ...(sweepObject !== undefined ? { sweepObject } : {}),
    ...(startCondition !== undefined ? { startCondition } : {}),
    // [#33176] The probe declares them, so the gate's shadowed-read warning can fire.
    ...(variables !== undefined ? { variables } : {}),
    objects: [subject, ...targets],
  });
  const errors: GatePassFinding[] = [];
  const warnings: GatePassFinding[] = [];
  for (const { severity: level, source, message, rule } of findings) {
    (level === 'warning' ? warnings : errors).push({ source, message, ...(rule ? { code: rule } : {}) });
  }
  return { errors, warnings };
}

/** [#29959] A validation rule's `severity`, as `ValidationRuleSchema` spells it. */
type ValidationSeverity = 'error' | 'warning' | 'info';
const VALIDATION_SEVERITIES = ['error', 'warning', 'info'] as const satisfies readonly ValidationSeverity[];
/**
 * [#29959] A flow's trigger kind, as `resolveFlowTriggerKind` answers it, or
 * `none` for a flow with no auto-launch trigger (a screen flow, an
 * autolaunched flow started by hand, an action or a parent flow).
 */
type FlowTriggerOrNone = FlowTriggerKind | 'none';
const FLOW_TRIGGER_INPUTS: [FlowTriggerOrNone, ...FlowTriggerOrNone[]] = ['none', ...FLOW_TRIGGER_KINDS];

// ── Tool arguments: an undeclared key is REFUSED, not stripped (#16913) ──────

/**
 * [#30126 row 15] The refusal says which key is wrong and what to send
 * instead, and stops there: no sentence on why the key used to be dropped.
 *
 * `strictUnknownKeyError` (`@objectstack/spec/shared`) closes every message
 * with its surface's `history` sentence. On an authorable metadata schema that
 * sentence tells an author why a file that used to load is now refused; here
 * the reader is an agent mid-call, and the history of #16913 (a mis-guessed
 * name used to be stripped by the SDK, so the call succeeded with a different
 * answer) tells it nothing it can act on. So the factory is handed an empty
 * history and the separator it leaves is trimmed: the message ends at its last
 * fix channel. The prose that explains the posture stays in this file, beside
 * {@link strictToolInput}, where the readers who need it look.
 */
function withoutHistorySentence(map: z.core.$ZodErrorMap): z.core.$ZodErrorMap {
  return (issue) => {
    const answer = map(issue);
    return typeof answer === 'string' ? answer.trimEnd() : answer;
  };
}

/**
 * [#37411] Name a rejected object's unknown keys bounded and sanitised
 * (`argument-echo.ts`): the factory is handed at most `MAX_ECHOED_KEYS` of
 * them, each through {@link echoedKey}, and the rest are counted in one
 * closing sentence. The keys the factory sees are the ones it renders AND the
 * ones it looks up in the alias table, so a plain misspelling (`sort`) still
 * gets its rename advice: {@link echoedKey} hands such a key back unchanged.
 * Only the rendering is bounded; the issue's own `keys` are not edited.
 */
function withBoundedKeyEcho(map: z.core.$ZodErrorMap): z.core.$ZodErrorMap {
  return (issue) => {
    if (issue.code !== 'unrecognized_keys') return map(issue);
    const keys: readonly string[] = issue.keys ?? [];
    const shown = keys.slice(0, MAX_ECHOED_KEYS).map(echoedKey);
    const answer = map({ ...issue, keys: shown });
    const notShown = keys.length - shown.length;
    if (typeof answer !== 'string' || notShown <= 0) return answer;
    return `${answer} ${notShown} more unrecognized key(s) not shown.`;
  };
}

/**
 * Close an MCP tool's argument shape against keys it does not declare.
 *
 * ## Why the shape has to become a real schema
 *
 * `McpServer.registerTool` takes `inputSchema` as `ZodRawShapeCompat |
 * AnySchema` (measured against `@modelcontextprotocol/sdk` 1.30.0 — the same
 * reading `toolInputSchema()` in `mcp-server-runtime.ts` already records). Hand
 * it a RAW SHAPE, as every tool here did until #16913, and the SDK wraps it with
 * `objectFromShape()`, whose zod default is `.strip`: `validateToolInput()`
 * parses the arguments against that wrap and the handler is invoked with a
 * payload the undeclared keys have already been deleted from. The handler
 * cannot report what it never received — this is not a handler bug, and no
 * amount of care inside one can fix it. `run_action`'s confirmation member
 * carried the same finding from the other side ("Under zod an undeclared key is
 * DROPPED, not rejected"), and had to be *declared* for exactly this reason
 * until its retirement (#34209) made the closed shape refuse it instead.
 *
 * Handing `registerTool` a built `.strict()` object instead moves the decision
 * one frame up, to the only place that can still see the key: the SDK refuses
 * before dispatch, the bridge is never called, and the client receives a tool
 * error. Two consequences worth naming because they are the deliverable:
 *
 *  - the refusal arrives as a TOOL ERROR (`isError: true`, text content), not
 *    as an exception across the wire — the SDK's `CallTool` handler converts
 *    its own `McpError` through `createToolError()`, so this file's standing
 *    promise ("errors are returned as tool errors, never thrown across the
 *    wire") survives intact;
 *  - `tools/list` renders the closed shape as `additionalProperties: false`,
 *    so an agent reads the narrowing off the schema rather than discovering it
 *    by being refused. Triage asked for the narrowing to be DECLARED; that is
 *    where it is declared.
 *
 * ## Why refusing, and not tolerating
 *
 * The consumer of these tools is an AI agent, and a silently dropped argument
 * produces a plausible, confident, wrong answer: a dropped `orderBy` answers a
 * differently ORDERED set ("the top 3 by amount" that is really the first 3 in
 * seed order), a dropped `where` a WIDER one (all 16 rows reported as the
 * filtered ones). Both were reported from real spikes against 17.3.0. Nothing
 * in either payload — status, header or field — distinguishes them from a real
 * answer, which is the asymmetry #4001 named: **静默失效比硬报错更坏,因为它制造
 * 虚假的完成**.
 *
 * ⛔ The direction is refusal only. Adding `sort` or `filters` as accepted
 * aliases would be the loosening triage explicitly ruled out — these keys are
 * *named in the message* so the caller can fix the call, and are never parsed.
 *
 * ## Why the message, and not just `.strict()`
 *
 * #4001: 「**strict 必须配可修的错误信息,不能只是「大声」。** 光报
 * "unrecognized key" 只是把静默失效换成了困惑」. Bare zod answers
 * `Unrecognized key: "sort"`, which tells an agent it was wrong and not what to
 * write. {@link strictUnknownKeyError} adds both channels the campaign
 * standardised: an explicit alias table for semantic near-misses, then a
 * length-relative edit-distance fallback for slips. `sort → orderBy` and
 * `filters → where` are alias-table entries, not typos — they are the spellings
 * a caller who knows other query APIs reaches for, the same species as #3746's
 * `visibleWhen → visible`.
 *
 * `knownKeys` is read from `shape` rather than transcribed beside it, which is
 * what `packages/spec`'s own `strictObject()` does and for the same reason: a
 * hand-written key array is a second copy of the truth that can drift from the
 * shape it describes. That helper is internal to `packages/spec` (not exported
 * from `@objectstack/spec`), so this is the same two lines over the published
 * factory rather than a second implementation of it.
 */
function strictToolInput<T extends z.ZodRawShape>(
  options: {
    surface: string;
    aliases?: Readonly<Record<string, string>>;
    /**
     * [#34209] Exact-key prescriptions for a member this tool RETIRED: the
     * factory's `guidance` channel, so a retired member is refused by the same
     * unknown-key refusal as any other undeclared key, with the prescription
     * in place of a rename guess. No code of its own is minted.
     */
    retired?: Readonly<Record<string, string>>;
  },
  shape: T,
) {
  return z
    .object(shape, {
      error: withBoundedKeyEcho(withoutHistorySentence(strictUnknownKeyError({
        surface: options.surface,
        knownKeys: Object.keys(shape),
        aliases: options.aliases,
        guidance: options.retired,
        history: '',
        // These argument shapes are not protocol metadata and never carried a
        // retirement kit, so the upgrade-guide pointer would send an agent to
        // a page unrelated to its mistake. A member a tool retires carries its
        // prescription inline instead (`retired` above). Only the tools closed
        // HERE opt out; the dataset pair takes spec `strictObject` schemas and
        // keeps the spec refusal.
        retiredKeyUpgradeGuide: false,
      }))),
    })
    .strict();
}

/**
 * [#34209] The prescription `run_action` and `resume_run` refuse the retired
 * confirmation member with (maintainer ruling 6909355256): the caller's
 * `confirm` never confirmed a declared-gated action after the hand-off, so a
 * stale client is refused loudly rather than silently ignored, on EVERY action,
 * gated or not. The refusal is the closed input's unknown-key refusal, so it
 * arrives before the bridge is called and nothing runs. The delete tools are
 * outside the ruling and keep the member.
 */
const RETIRED_CONFIRMATION_MEMBER: Readonly<Record<string, string>> = {
  [AI_ACTION_CONFIRMATION_MEMBER]:
    `\`${AI_ACTION_CONFIRMATION_MEMBER}\` is not accepted here: you cannot confirm an action for the person. `
    + 'Confirmation happens in the app, by the person you act for, or in your client when it supports '
    + 'elicitation and this connection can carry the question: an action its author declared '
    + 'ai.requiresConfirmation: true is asked of them there, or handed to them and answered status '
    + '"pending_confirmation" (or, where the server cannot hand it off, refused ACTION_CONFIRMATION_REQUIRED and '
    + 'performed in the app), and every other '
    + `action runs without it. Resend this call without \`${AI_ACTION_CONFIRMATION_MEMBER}\`.`,
};

/**
 * The spellings every object-scoped tool shares, split out because they are the
 * same guess wherever an object name is taken.
 */
const OBJECT_NAME_ALIASES = { object: 'objectName', table: 'objectName' } as const;

/** The spellings every record-scoped tool shares. */
const RECORD_ID_ALIASES = { id: 'recordId', record_id: 'recordId' } as const;

/**
 * What every `recordId` argument holds, said where an agent reads it: the
 * record-scoped tools take the id under the name `recordId`, while the answers
 * it comes from (`create_record`'s `{ object, id, record }`, a `query_records`
 * row unless a `fields` projection drops it) carry it as `id` — the data protocol's own spelling
 * (`CreateDataResponseSchema`). The two names stay as they are: an `id` alias
 * and a `recordId` → `id` rename were both refused on this surface, so the
 * hand-off is stated rather than accepted under a second spelling.
 */
const RECORD_ID_DESCRIPTION = 'The record\'s `id`, as create_record and query_records answer it.';

/**
 * Wire the FULL tool surface a bridge can serve onto one {@link McpServer} —
 * the single composition both transports call (#8034).
 *
 * Object CRUD always; the business-action pair only when the bridge implements
 * `listActions` + `runAction` (graceful degradation — a host with no action
 * mechanism keeps serving object tools unchanged), and `resume_run` beside
 * them when it also implements `resumeRun` (#15705). Whoever owns the server
 * decides nothing else: the tool set is a function of the BRIDGE, so the same
 * bridge yields the same tools on stdio and over HTTP, which is the property
 * `transport-parity` pins.
 *
 * @returns the names actually registered, so a host can report its surface
 *   honestly instead of asserting a count that can drift from the code above.
 */
export function wireBridgeTools(
  server: McpServer,
  bridge: McpDataBridge & Partial<McpActionBridge> & Partial<McpFederationBridge> & McpFileBridge,
  options: RegisterObjectToolsOptions & RegisterActionToolsOptions = {},
): string[] {
  const registered = registerObjectTools(server, bridge, options);
  // [#30892] `read_file` / `create_upload_link`, each only where the bridge
  // implements its member.
  registered.push(...registerFileTools(server, bridge, options));
  if (typeof bridge.listActions === 'function' && typeof bridge.runAction === 'function') {
    registered.push(...registerActionTools(server, bridge as McpActionBridge, options));
  }
  if (typeof bridge.listRemoteTables === 'function' && typeof bridge.importObject === 'function') {
    registered.push(...registerFederationTools(server, bridge as McpFederationBridge, options));
  }
  // [ADR-0149 D2] `list_datasets` / `query_dataset`, only where the bridge
  // carries all three dataset members and the grant admits `data:read`.
  registered.push(...registerDatasetTools(server, bridge, options));
  // [#35442] `search_package_docs` / `read_package_doc`, only where the bridge
  // carries both doc members and the grant admits `data:read`.
  registered.push(...registerPackageDocTools(server, bridge, options));
  // [ADR-0149 D2] `search_knowledge`, only where the bridge carries both
  // knowledge members and the grant admits `data:read`.
  registered.push(...registerKnowledgeTools(server, bridge, options));
  // [#38363] `get_current_user`, only where the bridge resolves its caller
  // and the grant admits `data:read`.
  registered.push(...registerCurrentUserTool(server, bridge, options));
  return registered;
}

/** The dataset members together: the pair registers only on a bridge that carries all three. */
type McpDatasetBridge = Required<Pick<McpDataBridge, 'listDatasets' | 'queryDataset' | 'datasetToolDefinitions'>>;

/** Whether `bridge` carries every dataset member ({@link McpDataBridge.listDatasets}). */
export function hasDatasetTools(bridge: Partial<McpDataBridge>): bridge is McpDataBridge & McpDatasetBridge {
  return (
    typeof bridge.listDatasets === 'function'
    && typeof bridge.queryDataset === 'function'
    && typeof bridge.datasetToolDefinitions === 'function'
  );
}

/**
 * [ADR-0149 D2] The dataset tools {@link registerDatasetTools} registers for
 * this bridge and grant, by name, each with the description it registers
 * under; empty when neither registers. A bridge missing a dataset member, a
 * grant without `data:read`, and a tool the bridge defines no description for
 * are all absent here.
 *
 * [#34686] It is the one gate for the pair: `registerDatasetTools` registers
 * from it, and `handleHttpRequest` reads it to decide whether the `initialize`
 * instructions carry the selection rule ({@link datasetToolsServed}), so the
 * rule is sent exactly where `tools/list` lists both tools.
 */
export function datasetToolDescriptions(
  bridge: Partial<McpDataBridge>,
  options: RegisterObjectToolsOptions = {},
): Map<string, string> {
  const descriptions = new Map<string, string>();
  if (!hasDatasetTools(bridge)) return descriptions;
  // Read family, exactly as `aggregate_records`: undefined grant (API key,
  // session) keeps the pair, a scope list without `data:read` registers neither.
  const scopes = options.grantedScopes;
  if (scopes && !scopes.includes(MCP_OAUTH_SCOPE_DATA_READ)) return descriptions;
  const definitions = bridge.datasetToolDefinitions();
  for (const name of [LIST_DATASETS_TOOL_NAME, QUERY_DATASET_TOOL_NAME]) {
    const description = definitions.find((d) => d.name === name)?.description;
    if (description) descriptions.set(name, description);
  }
  return descriptions;
}

/**
 * [#34686] Whether this bridge and grant register BOTH dataset tools — the
 * condition under which the selection rule ("look for a governed metric
 * first", ADR-0149 D3) can be followed, since it names both.
 */
export function datasetToolsServed(
  bridge: Partial<McpDataBridge> | undefined,
  options: RegisterObjectToolsOptions = {},
): boolean {
  if (!bridge) return false;
  const descriptions = datasetToolDescriptions(bridge, options);
  return descriptions.has(LIST_DATASETS_TOOL_NAME) && descriptions.has(QUERY_DATASET_TOOL_NAME);
}

/**
 * [ADR-0149 D2] Register the dataset pair, `list_datasets` and
 * `query_dataset`, over the bridge's dataset members.
 *
 * - **Read family.** Both register under `data:read` exactly as
 *   `aggregate_records` does: `grantedScopes` undefined (an API key, a
 *   session) keeps them, a scope list without `data:read` registers neither,
 *   and the SDK then answers a call as an unknown tool — the refusal every
 *   other read tool gives outside its grant.
 * - **Optional.** A bridge missing any of the three members registers
 *   neither tool, and nothing else on the surface changes (D2: "a bridge that
 *   omits them registers no dataset tools").
 * - **One definition.** Each tool's `description` — the D3 selection rule the
 *   model reads — is the service-analytics definition the bridge hands over
 *   ({@link McpDataBridge.datasetToolDefinitions}); a tool the bridge defines
 *   no description for is not registered. The input schema is the spec
 *   declaration that definition's `parameters` is projected from
 *   (`ListDatasetsInputSchema` / `QueryDatasetInputSchema`), taken whole the
 *   way `aggregate_records` takes `AggregationNodeSchema`: the SDK then
 *   refuses an undeclared key before dispatch with the spec's own
 *   prescription (`dataset` → `datasetName`, a selection member put beside
 *   `selection`), which a JSON Schema round-trip would reduce to a bare
 *   "Unrecognized key".
 * - **No second gate, none bypassed (D4).** Every call goes to the bridge
 *   member, which runs the service-analytics executor AS the principal; a
 *   refusal comes back in its ADR-0112 envelope ({@link errorResultWithCode}).
 */
export function registerDatasetTools(
  server: McpServer,
  bridge: Partial<McpDataBridge>,
  options: RegisterObjectToolsOptions = {},
): string[] {
  const registered: string[] = [];
  if (!hasDatasetTools(bridge)) return registered;
  const descriptions = datasetToolDescriptions(bridge, options);
  const maxRows = options.maxQueryLimit ?? DEFAULT_MAX_LIMIT;

  const listDescription = descriptions.get(LIST_DATASETS_TOOL_NAME);
  if (listDescription) {
    registered.push(LIST_DATASETS_TOOL_NAME);
    server.registerTool(
      LIST_DATASETS_TOOL_NAME,
      {
        description: listDescription,
        inputSchema: ListDatasetsInputSchema,
        annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
      },
      async (args: ListDatasetsInput) => {
        try {
          return textResult(await bridge.listDatasets(args));
        } catch (err) {
          return errorResultWithCode(err);
        }
      },
    );
  }

  const queryDescription = descriptions.get(QUERY_DATASET_TOOL_NAME);
  if (queryDescription) {
    registered.push(QUERY_DATASET_TOOL_NAME);
    server.registerTool(
      QUERY_DATASET_TOOL_NAME,
      {
        description: queryDescription,
        inputSchema: QueryDatasetInputSchema,
        annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
      },
      async (args: QueryDatasetInput) => {
        try {
          return textResult(await bridge.queryDataset(args, { maxRows }));
        } catch (err) {
          return errorResultWithCode(err);
        }
      },
    );
  }

  return registered;
}

/** [#35442] The app-docs search tool's name, the one the cloud `service-ai` registry already holds. */
export const SEARCH_PACKAGE_DOCS_TOOL_NAME = 'search_package_docs';

/** [#35442] The app-docs read tool's name, the one the cloud `service-ai` registry already holds. */
export const READ_PACKAGE_DOC_TOOL_NAME = 'read_package_doc';

/**
 * [#39778] What counts as a question about the installed apps besides one that
 * names them, in the words both the answer-order rule (`packageDocAnswerRule`,
 * `mcp-server-runtime.ts`) and the `search_package_docs` lead sentence use:
 * how work is done, named by its business areas. Eval-run #38830 measured an
 * agent that answered questions phrased as general business advice ("how do I
 * chase a late payment") from general knowledge, with no tool call, although
 * the rule was in the instructions it received: it did not read them as
 * questions about the installed apps. The description carries it too because
 * some clients drop server instructions, and a client that defers tools finds
 * one by its description's words. One constant, so the two cannot drift.
 */
export const PACKAGE_DOC_QUESTION_SCOPE =
  'how work is done (customers, sales, approvals, collections, projects, tickets, budgets, who does what, what '
  + 'happens when)';

/** [#35442] The most pages one `search_package_docs` answer lists; its description states it. */
export const PACKAGE_DOC_SEARCH_MAX_RESULTS = 10;

/**
 * [#38445] The most pages the `contents` of a `search_package_docs` answer
 * with no hit lists; its description states it, and `contentsTruncated` says
 * when more exist.
 */
export const PACKAGE_DOC_CONTENTS_MAX_ENTRIES = 50;

/**
 * [#35442] The most characters of a page `read_package_doc` returns. A longer
 * page answers its first part and says it was cut, rather than an answer no
 * client can hold.
 */
export const READ_PACKAGE_DOC_MAX_CHARS = 60_000;

/**
 * [#35442] Whether this bridge and grant register BOTH doc tools: the bridge
 * carries both doc members and the grant is the read family's
 * (`aggregate_records`'s: an undefined grant keeps them, a scope list without
 * `data:read` registers neither). The one gate: `registerPackageDocTools`
 * registers from it, and `handleHttpRequest` reads it to decide whether the
 * `initialize` instructions carry the answer-order rule, so the rule is sent
 * exactly where `tools/list` lists both tools.
 */
export function packageDocToolsServed(
  bridge: Partial<McpDataBridge> | undefined,
  options: RegisterObjectToolsOptions = {},
): boolean {
  if (!bridge) return false;
  if (typeof bridge.searchPackageDocs !== 'function' || typeof bridge.readPackageDoc !== 'function') return false;
  const scopes = options.grantedScopes;
  return !scopes || scopes.includes(MCP_OAUTH_SCOPE_DATA_READ);
}

/**
 * [#35442] Register the app-docs pair over the bridge's doc members:
 * `search_package_docs` finds the installed apps' manual pages that contain a
 * business word, and `read_package_doc` reads one page.
 *
 * - **No second gate.** Neither tool judges what the caller may read: the
 *   host's members read the `doc` items through the `/meta/doc` docs-audience
 *   gate (ADR-0046 §6.7) as the principal, so a page the caller may not read
 *   is neither found nor read, and reads as not found. On an OAuth grant that
 *   reaches these tools (the gate above), the docs audience is the delegating
 *   person's own permission sets, never wider (ADR-0090 D10); both
 *   descriptions say so.
 * - **The search is a substring match**, stated in the description: no
 *   server-side doc search exists, so the honest search is a term found in a
 *   page's title, a heading or its text (case aside). Pages that contain more
 *   of the terms come first, then by the sum of where each is found (title
 *   over heading over text), then by title, capped at
 *   {@link PACKAGE_DOC_SEARCH_MAX_RESULTS}.
 * - **An answer carries the page's console address** where the page has one
 *   (a page with no package has none), so the client can cite a source the
 *   user can open.
 * - [#38445] **An answer with no hit carries `contents`**: the pages the
 *   caller may read, as addresses, capped at
 *   {@link PACKAGE_DOC_CONTENTS_MAX_ENTRIES}, so a paraphrase of a word the
 *   manual uses can still reach its page by title. The member builds it from
 *   the same gated read, so it adds no second gate either.
 */
export function registerPackageDocTools(
  server: McpServer,
  bridge: Partial<McpDataBridge>,
  options: RegisterObjectToolsOptions = {},
): string[] {
  if (!packageDocToolsServed(bridge, options)) return [];
  const search = bridge.searchPackageDocs!.bind(bridge);
  const read = bridge.readPackageDoc!.bind(bridge);

  server.registerTool(
    SEARCH_PACKAGE_DOCS_TOOL_NAME,
    {
      description:
        'Find pages in the manuals of the apps installed here that contain business words, before you answer what '
        + `a term means, how a process works or ${PACKAGE_DOC_QUESTION_SCOPE}, even when the question is phrased `
        + 'as general business advice. Send each term as the user wrote it, without question words '
        + '("回款", not "什么是回款"). A page matches when its title, a heading or its text contains a term, case '
        + 'aside. Pages that contain more of the terms come first, then pages where the terms sit higher (title, '
        + `then heading, then text), then by title; at most ${PACKAGE_DOC_SEARCH_MAX_RESULTS}, each with an excerpt `
        + 'and, where the page has one, the url to cite. Only pages this connection may read are searched; on an '
        + 'OAuth connection, those the person\'s own permission sets open, never more. '
        + `Read a page with ${READ_PACKAGE_DOC_TOOL_NAME}. When no page matches, the answer also carries contents: `
        + 'the pages this connection may read (only that app\'s when package is sent), each with its name and title '
        + `and, where the page has them, its manual and url, in the order the manuals list them, at most ${PACKAGE_DOC_CONTENTS_MAX_ENTRIES}; `
        + 'contentsTruncated: true means more pages exist, so search again with package to narrow. Pick the page '
        + `whose title fits the question and read it with ${READ_PACKAGE_DOC_TOOL_NAME}; when no title fits, the `
        + 'manuals do not cover it.',
      inputSchema: strictToolInput(
        {
          surface: `this ${SEARCH_PACKAGE_DOCS_TOOL_NAME} call`,
          aliases: { query: 'terms', q: 'terms', keywords: 'terms', term: 'terms', packageId: 'package', app: 'package' },
        },
        {
          terms: z.array(z.string().trim().min(1)).min(1).max(5)
            .describe('One to five business words or short phrases, as the user wrote them'),
          package: z.string().optional().describe('Only this app\'s manuals'),
        },
      ),
      annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
    },
    async ({ terms, package: pkg }) => {
      try {
        return textResult(await search(
          { terms, ...(pkg !== undefined ? { package: pkg } : {}) },
          { maxResults: PACKAGE_DOC_SEARCH_MAX_RESULTS, maxContents: PACKAGE_DOC_CONTENTS_MAX_ENTRIES },
        ));
      } catch (err) {
        return errorResultWithCode(err);
      }
    },
  );

  server.registerTool(
    READ_PACKAGE_DOC_TOOL_NAME,
    {
      description:
        'Read one page of an installed app\'s manual by its name (the name search_package_docs answers): its '
        + 'title, its manual, its Markdown content and, where the page has one, its url to cite. Send package when '
        + 'two apps ship a page of that name. A page this connection may not read answers as not found; on an OAuth '
        + 'connection, the person\'s own permission sets decide, never more.',
      inputSchema: strictToolInput(
        {
          surface: `this ${READ_PACKAGE_DOC_TOOL_NAME} call`,
          aliases: { doc: 'name', docName: 'name', doc_name: 'name', packageId: 'package', app: 'package' },
        },
        {
          name: z.string().trim().min(1).describe('The page\'s name'),
          package: z.string().optional().describe('The app that ships the page, when two apps ship that name'),
          locale: z.string().optional().describe('A translation of the page to read, e.g. zh-CN; the base text when it has none'),
        },
      ),
      annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
    },
    async ({ name, package: pkg, locale }) => {
      try {
        const page = await read({
          name,
          ...(pkg !== undefined ? { package: pkg } : {}),
          ...(locale !== undefined ? { locale } : {}),
        });
        if (typeof page?.content === 'string' && page.content.length > READ_PACKAGE_DOC_MAX_CHARS) {
          return textResult({
            ...page,
            content: page.content.slice(0, READ_PACKAGE_DOC_MAX_CHARS),
            truncated: `The page is ${page.content.length} characters; this answer carries the first ${READ_PACKAGE_DOC_MAX_CHARS}. Open its url for the rest.`,
          });
        }
        return textResult(page);
      } catch (err) {
        return errorResultWithCode(err);
      }
    },
  );

  return [SEARCH_PACKAGE_DOCS_TOOL_NAME, READ_PACKAGE_DOC_TOOL_NAME];
}

/** [ADR-0149 D2] The knowledge search tool's name, the one the cloud `service-ai` registry already holds. */
export const SEARCH_KNOWLEDGE_TOOL_NAME = 'search_knowledge';

/**
 * [ADR-0149 D2] The `search_knowledge` definition this bridge and grant
 * register, or `undefined` when the tool does not register: a bridge missing
 * a knowledge member, a grant without `data:read` (the read family's gate,
 * `aggregate_records`'s: an undefined grant keeps it), and a bridge that
 * defines no `search_knowledge` are all `undefined`. The one gate:
 * {@link registerKnowledgeTools} registers from it.
 */
export function knowledgeToolDefinition(
  bridge: Partial<McpDataBridge> | undefined,
  options: RegisterObjectToolsOptions = {},
): Pick<AIToolDefinition, 'name' | 'description' | 'parameters'> | undefined {
  if (!bridge) return undefined;
  if (typeof bridge.searchKnowledge !== 'function' || typeof bridge.knowledgeToolDefinitions !== 'function') return undefined;
  const scopes = options.grantedScopes;
  if (scopes && !scopes.includes(MCP_OAUTH_SCOPE_DATA_READ)) return undefined;
  const definition = bridge.knowledgeToolDefinitions().find((d) => d.name === SEARCH_KNOWLEDGE_TOOL_NAME);
  return definition?.description ? definition : undefined;
}

/**
 * [ADR-0160 D4] The `get_record_context` definition this bridge registers, or
 * `undefined`: a bridge missing either record-context member, or one whose
 * service defines no such tool, registers nothing. The grant's gate is the
 * read family's (`data:read`), applied where the tool registers.
 */
export function recordContextToolDefinition(
  bridge: Partial<McpDataBridge> | undefined,
): Pick<AIToolDefinition, 'name' | 'description'> | undefined {
  if (!bridge) return undefined;
  if (typeof bridge.getRecordContext !== 'function' || typeof bridge.recordContextToolDefinitions !== 'function') {
    return undefined;
  }
  const definition = bridge.recordContextToolDefinitions().find((d) => d.name === GET_RECORD_CONTEXT_TOOL_NAME);
  return definition?.description ? definition : undefined;
}

/**
 * [ADR-0149 D2] Register `search_knowledge` over the bridge's knowledge
 * members: the app's knowledge sources, searched by meaning.
 *
 * - **Read family.** Registers under `data:read` exactly as
 *   `aggregate_records` and the dataset pair do; outside that grant the SDK
 *   answers a call as an unknown tool.
 * - **Optional.** A bridge without both knowledge members (no `knowledge`
 *   service on the host) registers nothing, and nothing else on the surface
 *   changes.
 * - **One definition.** The description and the argument schema are the
 *   knowledge service's definition ({@link McpDataBridge.knowledgeToolDefinitions}),
 *   its JSON Schema taken through zod's `fromJSONSchema` the way a bridged
 *   registry tool's is, so a client is listed the shape the definition
 *   declares and an undeclared argument is refused before dispatch.
 * - **No second gate, none bypassed.** Every call goes to the bridge member,
 *   which runs the knowledge service's executor AS the principal: only the
 *   sources whose `aiExposed` is not `false` are searched, every object-source
 *   hit is re-checked against the caller's row-level security, and a refusal
 *   comes back in its ADR-0112 envelope ({@link errorResultWithCode}).
 */
export function registerKnowledgeTools(
  server: McpServer,
  bridge: Partial<McpDataBridge>,
  options: RegisterObjectToolsOptions = {},
): string[] {
  const definition = knowledgeToolDefinition(bridge, options);
  if (!definition) return [];
  let inputSchema: unknown;
  try {
    inputSchema = z.fromJSONSchema(definition.parameters as never);
  } catch {
    inputSchema = undefined;
  }
  // The definition is the knowledge service's own and declares an object; one
  // that does not convert to an object schema is not registered rather than
  // registered taking no arguments, which would drop every `query`.
  if (!(inputSchema instanceof z.ZodObject)) return [];
  const search = bridge.searchKnowledge!.bind(bridge);
  server.registerTool(
    SEARCH_KNOWLEDGE_TOOL_NAME,
    {
      description: definition.description,
      inputSchema: inputSchema as z.ZodObject,
      annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
    },
    async (args: Record<string, unknown>) => {
      try {
        return textResult(await search(args));
      } catch (err) {
        return errorResultWithCode(err);
      }
    },
  );
  return [SEARCH_KNOWLEDGE_TOOL_NAME];
}

/** [#38363] The tool that says who is signed in on this connection. */
export const GET_CURRENT_USER_TOOL_NAME = 'get_current_user';

/**
 * [#38363] Whether this bridge and grant register `get_current_user`: the
 * bridge resolves its caller ({@link McpDataBridge.currentUser}) and the grant
 * is the read family's (an undefined grant keeps it, a scope list without
 * `data:read` does not). The one gate: {@link registerCurrentUserTool}
 * registers from it, and `handleHttpRequest` reads it to decide whether the
 * `initialize` instructions point to the tool.
 */
export function currentUserToolServed(
  bridge: Partial<McpDataBridge> | undefined,
  options: RegisterObjectToolsOptions = {},
): boolean {
  if (!bridge || typeof bridge.currentUser !== 'function') return false;
  const scopes = options.grantedScopes;
  return !scopes || scopes.includes(MCP_OAUTH_SCOPE_DATA_READ);
}

/**
 * [#38363] Register `get_current_user` over {@link McpDataBridge.currentUser}.
 *
 * - **The caller's own facts, nothing else.** The member reads the caller's
 *   user row, active organization and primary business unit with its parents
 *   AS the caller; a unit the caller may not read is left out and the chain
 *   ends below it. It takes no argument, so it can answer about no one else.
 * - **A tool, not an `initialize` paragraph.** It is served on every host
 *   whose bridge resolves the caller, including the ones whose host or
 *   operator writes the whole `initialize` text; it costs one row of
 *   `tools/list`, and no read runs until it is called.
 */
export function registerCurrentUserTool(
  server: McpServer,
  bridge: Partial<McpDataBridge>,
  options: RegisterObjectToolsOptions = {},
): string[] {
  if (!currentUserToolServed(bridge, options)) return [];
  const resolve = bridge.currentUser!.bind(bridge);
  server.registerTool(
    GET_CURRENT_USER_TOOL_NAME,
    {
      description:
        'Who is signed in here: your user id and name, active organization, primary business unit then each '
        + 'parent up to the top (businessUnits), and where that unit is (location, with its source). Read as you: '
        + 'a unit you may not read is left out; businessUnitNote says why the chain stops. Call it instead of '
        + 'asking the user who they are or which company or unit they are in.',
      inputSchema: strictToolInput({ surface: `this ${GET_CURRENT_USER_TOOL_NAME} call` }, {}),
      annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
    },
    async () => {
      try {
        return textResult(await resolve());
      } catch (err) {
        return errorResultWithCode(err);
      }
    },
  );
  return [GET_CURRENT_USER_TOOL_NAME];
}

/**
 * [#27745] Register the federation pair, `list_remote_tables` and
 * `import_object`, over {@link McpFederationBridge}.
 *
 * Gated as the AUTHORING family is ({@link grantsAuthoringTools}): an import
 * lands object metadata, so both register only for a token whose scopes name
 * `metadata:write`, and a key or a session gets neither. The listing rides
 * with the import because it is the import's discovery step, and it reads a
 * live remote schema, which the REST twin gates as an administrator read.
 * Unlike the authoring family, the import does not land a draft: it saves a
 * live, read-only (unless `writable`) federated object, exactly as Studio's
 * "Import as Object" does — the description says so.
 */
export function registerFederationTools(
  server: McpServer,
  bridge: McpFederationBridge,
  options: { grantedScopes?: readonly string[] } = {},
): string[] {
  const registered: string[] = [];
  const note = (name: string): string => {
    registered.push(name);
    return name;
  };
  if (!grantsAuthoringTools(options.grantedScopes)) return registered;

  server.registerTool(
    note('list_remote_tables'),
    {
      description:
        'List the remote tables of a federated datasource — for an OData datasource, the entity sets its ' +
        '$metadata declares — with their column counts. Use import_object to turn one into an object. ' +
        'organizationColumn, when a table has it, is its own organization column: tell the user before you ' +
        'import that table with organizationScope "shared", which lets every organization read all its rows. ' +
        'Reads the live remote schema; requires the federation read capability.',
      inputSchema: strictToolInput(
        { surface: 'this list_remote_tables call', aliases: { name: 'datasource', datasourceName: 'datasource' } },
        {
          datasource: z.string().describe('The federated datasource name (schemaMode external or validate-only).'),
          schema: z.string().optional().describe('Restrict the listing to one remote schema.'),
        },
      ),
      annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: true },
    },
    async (args: { datasource: string; schema?: string }) => {
      try {
        const tables = await bridge.listRemoteTables(args.datasource, args.schema ? { schema: args.schema } : {});
        return textResult({ tables, totalCount: tables.length });
      } catch (err) {
        return errorResultWithCode(err);
      }
    },
  );

  server.registerTool(
    note('import_object'),
    {
      description:
        'Import one remote table of a federated datasource (an OData entity set) as a live federated object, ' +
        'the same import Studio\'s datasource page performs. The object is saved at once (not as a draft), is ' +
        'read-only unless writable is true (which also needs the datasource to allow writes), and maps the ' +
        'remote types to field types. A navigation becomes a lookup only when its target is already imported, ' +
        'so import targets first; the result\'s review lists lossy columns, navigations left out, columns whose ' +
        'digits a field cannot declare, and the digits an import over an existing object narrows. The table\'s ' +
        'key column is saved as the field id; the review says so where the column has another name, or why ' +
        'no column could be and what to do: where it names a rename, import again with that rename and, if an ' +
        'object of the table is already saved, a new name. Where it says to delete the object and import the ' +
        'table again, which no tool here does, a new name works too. The first object stays, so tell the user ' +
        'that two objects now read one table. ' +
        'Requires the federation read and write capabilities.',
      inputSchema: strictToolInput(
        {
          surface: 'this import_object call',
          aliases: {
            datasourceName: 'datasource',
            table: 'remoteName',
            remoteTable: 'remoteName',
            entitySet: 'remoteName',
            objectName: 'name',
          },
        },
        {
          datasource: z.string().describe('The federated datasource name.'),
          remoteName: z.string().describe('The remote table / entity set, as list_remote_tables names it.'),
          name: z
            .string()
            .optional()
            .describe('Override the derived object name (snake_case, package namespace prefix included).'),
          writable: z
            .boolean()
            .optional()
            .describe('Opt the object into writes. Default false: federated objects are read-only.'),
          organizationScope: z
            .union([z.literal('shared'), z.strictObject({ column: z.string().min(1) })])
            .optional()
            .describe(
              'Whose rows the table holds. "shared": every organization reads the same rows. { column }: the ' +
                'remote column that holds each row\'s organization id, so members read only their own ' +
                'organization\'s rows. State one when the deployment keeps its organizations apart; do not ' +
                'guess it, ask the user which one is true of the table.',
            ),
          rename: z
            .record(z.string().min(1), z.string().min(1))
            .optional()
            .describe(
              'Remote column to field name, for the columns to name yourself: { "order_no": "id" } saves column ' +
                'order_no as the field a record is opened by. Use it when the review asks for it, with every ' +
                'entry it prints: a column that is called id itself needs another name too. A name you give away ' +
                'is not given twice: a later column of that name gets a number, and the review says so. A ' +
                'column the table does not have is refused.',
            ),
        },
      ),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    },
    async (
      args: { datasource: string; remoteName: string } & Pick<ImportObjectOpts, 'name' | 'writable' | 'organizationScope' | 'rename'>,
    ) => {
      try {
        const result = await bridge.importObject(args.datasource, args.remoteName, {
          ...(args.name !== undefined ? { name: args.name } : {}),
          ...(args.writable !== undefined ? { writable: args.writable } : {}),
          ...(args.organizationScope !== undefined ? { organizationScope: args.organizationScope } : {}),
          ...(args.rename !== undefined ? { rename: args.rename } : {}),
        });
        return textResult({ object: result });
      } catch (err) {
        return errorResultWithCode(err);
      }
    },
  );

  return registered;
}

/**
 * [#26464] Whether a grant admits the AUTHORING family — the host-injected
 * authoring `ToolRegistry` the HTTP runtime bridges (`registerAuthoringTools`
 * in `mcp-server-runtime.ts`) and the skill section that names those tools
 * (`skill-md.ts`). One predicate for both, so the skill never teaches a tool
 * the server would refuse.
 *
 * The refusal shape is the one the three native families already use: a tool
 * outside the grant is NOT registered, so `tools/list` omits it and the SDK
 * answers `tools/call` on it as an unknown tool — the same answer
 * `create_record` gets without `data:write`.
 *
 * Deliberately stricter than the native families' rule on the UNDEFINED side.
 * For data and action tools `grantedScopes: undefined` (API-key / session
 * provenance) means "not scope-limited" and keeps the full surface, because
 * every one of those calls is bounded by the caller's own permissions and RLS.
 * Authoring lands metadata, and the ruling that opens it over MCP (cloud
 * ADR-0112, the maintainer's 2026-10-27 ruling) opens it to a developer whose
 * TOKEN carries the consent — so the family registers only when a scope list
 * is present AND names `metadata:write`. A key or a session, having consented
 * to nothing, is served no authoring tool; widening that to the headless track
 * is a decision for its own card, not a default this predicate takes.
 */
export function grantsAuthoringTools(grantedScopes: readonly string[] | undefined): boolean {
  return Array.isArray(grantedScopes) && grantedScopes.includes(MCP_OAUTH_SCOPE_METADATA_WRITE);
}

/**
 * Register the object-CRUD tool set on an {@link McpServer} — the throwaway
 * per-request one on HTTP, the long-lived one behind stdio. All execution is
 * delegated to `bridge`, which the host binds to the caller's principal.
 *
 * @returns the names registered on this call (the set varies with
 *   `grantedScopes` and with whether the bridge implements `aggregate`).
 */
export function registerObjectTools(
  server: McpServer,
  bridge: McpDataBridge,
  options: RegisterObjectToolsOptions = {},
): string[] {
  // Recorded AT the registration site (`note('…')` below) rather than as a
  // second list here: a literal list would be a parallel spelling of the same
  // fact, and the first tool added without updating it would make every
  // caller's report of this surface wrong while every test stayed green.
  const registered: string[] = [];
  const note = (name: string): string => {
    registered.push(name);
    return name;
  };
  const allowSystem = options.allowSystemObjects === true;
  const maxLimit = options.maxQueryLimit ?? DEFAULT_MAX_LIMIT;
  // [#37666] The host's logger for the tools' 5xx fault lines; undefined = the console fallback.
  const faultLogger = options.logger;
  // OAuth tool-family gating (#2698). undefined = not scope-limited.
  // A tool outside the grant is NOT registered at all — the SDK then
  // rejects it as unknown, which doubles as dispatch-time enforcement.
  const scopes = options.grantedScopes;
  const canRead = !scopes || scopes.includes(MCP_OAUTH_SCOPE_DATA_READ);
  const canWrite = !scopes || scopes.includes(MCP_OAUTH_SCOPE_DATA_WRITE);

  /**
   * Fail-closed object-name guard shared by every object-scoped tool, answered
   * as a coded refusal ({@link objectGuardRefusal}).
   */
  const guard = (objectName: string): ObjectGuardRefusal | undefined =>
    objectGuardRefusal(objectName, allowSystem, isSystemObject);
  /**
   * [#32442] Does the bridge attest this system object's read opt-in
   * ({@link McpDataBridge.aiReadExposed})? Fail-closed: no member, or a throw,
   * is `false`.
   */
  const attestsAiRead = async (objectName: string): Promise<boolean> => {
    if (typeof bridge.aiReadExposed !== 'function') return false;
    try {
      return (await bridge.aiReadExposed(objectName)) === true;
    } catch {
      return false;
    }
  };
  /**
   * [#32442] The guard of the READ tools only (`describe_object`,
   * `query_records`, `get_record`, `aggregate_records`): {@link guard}, except
   * that a `sys_*` object the bridge attests as AI-readable is admitted. Every
   * write tool keeps {@link guard}, so no declaration opens a system write.
   */
  const readGuardRefusal = async (objectName: string): Promise<ObjectGuardRefusal | undefined> => {
    const bad = guard(objectName);
    if (bad === undefined || !isSystemObject(objectName)) return bad;
    return (await attestsAiRead(objectName)) ? undefined : bad;
  };
  /**
   * {@link readGuardRefusal} as the sentence the relation reads and the
   * record-context door take (`McpReadGuard`): each renders a refusal of
   * its own around it.
   */
  const readGuard = async (objectName: string): Promise<string | undefined> =>
    (await readGuardRefusal(objectName))?.message;
  /** [#47902] The reads behind the note on a lookup filtered by a name: this door's, behind {@link readGuard}. */
  const recordReads: RecordReads = {
    bridge,
    admitsRead: async (objectName) => (await readGuard(objectName)) === undefined,
    warn: (line) => (faultLogger ?? console).warn(`[MCP] ${line}`),
  };
  /**
   * [#32442] The listed objects this surface serves: a system object is listed
   * only where the bridge attests its read opt-in, the same admission
   * `readGuard` makes.
   */
  const servedListing = async (objects: readonly McpObjectSummary[]): Promise<McpObjectSummary[]> =>
    allowSystem
      ? [...objects]
      : filterAsync(objects, async (o) => !isSystemObject(o.name) || await attestsAiRead(o.name));
  /** [#43026] `list_objects`' names for the record reads' miss, the wanted ones picked before any system object is asked about. */
  const listedNames: ListedObjectNames = async (wanted) =>
    (await servedListing((await bridge.listObjects()).filter((o) => wanted(o.name)))).map((o) => o.name);

  if (canRead) {
    server.registerTool(
      note('list_objects'),
      {
        description:
          'List the data objects (tables) available in this app. Returns each object\'s name, label, description '
          + '(where the author wrote one) and field count.',
        inputSchema: strictToolInput({ surface: 'this list_objects call' }, {}),
        annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
      },
      // [#6504] This tool MIS-DESCRIBES during a metadata loader outage, which
      // is why it changes while most consumers in that sweep correctly do not:
      // it publishes `totalCount`, and a count is the strongest positive claim
      // a read can make. The fix withholds the CLAIM, not the data — the same
      // treatment, in the same words, the `objectstack://objects` resource got
      // in PR #7721.
      //
      //  - healthy   → `{ objects, totalCount }`, byte-identical to before. A
      //                count from a complete read is a fact this tool was
      //                always right to state.
      //  - degraded  → the same `objects` (the reachable set is still the most
      //                useful true thing here), `totalCount` ABSENT, and in its
      //                place `partial` / `returnedCount` / `warning` plus the
      //                503 envelope so a client can branch structurally.
      //
      // Dropping the key rather than reporting a smaller number is the point: a
      // client reading `totalCount` gets `undefined` — which fails, or renders
      // as nothing — where a plausible-looking integer would have been believed.
      //
      // `returnedCount` counts what this tool actually SERVES, i.e. after the
      // system-object filter, not what the bridge handed over. The two differ
      // whenever `allowSystemObjects` is false, and naming the pre-filter number
      // here would restate the same over-claim one field along.
      async () => {
        try {
          const diagnosed = bridge.listObjectsDiagnosed
            ? await bridge.listObjectsDiagnosed()
            : { objects: await bridge.listObjects(), degraded: false, errors: [] };
          const visible = await servedListing(diagnosed.objects);
          // [#35707] A translation fault: the labels are untranslated, and the answer says why.
          const untranslated = typeof diagnosed.translationWarning === 'string' && diagnosed.translationWarning.length > 0
            ? { translationWarning: diagnosed.translationWarning }
            : {};
          if (!diagnosed.degraded) {
            return textResult({ objects: visible, totalCount: visible.length, ...untranslated });
          }
          return textResult({
            objects: visible,
            partial: true,
            returnedCount: visible.length,
            warning: metadataPartialListingSentence('objects', visible.length),
            code: METADATA_UNAVAILABLE_CODE,
            status: 503,
            ...untranslated,
          });
        } catch (err) {
          return metaDoorErrorResult(err, 'list_objects', undefined, faultLogger);
        }
      },
    );

    // #36806, #37448: the uiReadonly clause names the console as a whole — the
    // hand lock binds every console surface and the in-app assistant acting for
    // a person alike (the AI service judges it with fieldReadOnlyByHand).
    server.registerTool(
      note('describe_object'),
      {
        description:
          'Get the schema of a data object as you may read it, with what a write needs: name, label, description; '
          + 'each field\'s name, type, label, description (where set: the author\'s, or the platform\'s on a column '
          + 'it injects), required, readonly (leave it out of a write), uiReadonly / uiReadonlyWhen where set '
          + '(neither a person on any console surface nor the in-app assistant acting for a person may edit the field; '
          + 'your write may still set it, judged by the validations), system, '
          + 'options (send the value) and defaultValue (omit the field to get it; never copy the value); the active '
          + 'validations; the enabled features; the object\'s uiReadonlyWhen where set (while true no person edits '
          + 'the record at the console, but a field listing its own uiReadonly / uiReadonlyWhen is judged by that, '
          + 'which may lock it too; use an action; your write may still set every field). '
          + 'readonly is the schema\'s, not your edit permission. '
          + VISIBLE_ONLY_SENTENCE,
        inputSchema: strictToolInput(
          { surface: 'this describe_object call', aliases: { ...OBJECT_NAME_ALIASES, name: 'objectName' } },
          { objectName: z.string().describe('The object/table name, e.g. "task"') },
        ),
        annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
      },
      async ({ objectName }) => {
        const bad = await readGuardRefusal(objectName);
        if (bad) return codedErrorResult(bad);
        try {
          const def = await bridge.describeObject(objectName);
          if (!def) return errorResult(`Object "${objectName}" not found`);
          return textResult(def);
        } catch (err) {
          return metaDoorErrorResult(err, 'describe_object', objectName, faultLogger);
        }
      },
    );

    // Validate a CEL expression against a real object schema BEFORE it is
    // authored into metadata — the same checks `objectstack build` runs, so an
    // agent gets a build-accurate verdict plus the fields/functions in scope to
    // self-correct, instead of shipping a formula that silently evaluates to
    // `null` (#1928). Read-only (schema introspection); no data is touched.
    server.registerTool(
      note('validate_expression'),
      {
        description:
          'Validate a CEL expression against an object\'s schema before authoring it into metadata. Returns the ' +
          'errors and warnings the publish gate gives the expression at its `site` (formula, validation, ' +
          'flow_condition or template; read fields as `record.<field>`), plus the fields and stdlib functions in scope ' +
          'so you can self-correct. Pass what the gate reads off the rule or flow so the verdict is the one it gives: ' +
          '`severity` (validation); `triggerKind`, `startCondition` and `variables` (flow_condition); `field` ' +
          '(formula). For a time-relative flow, objectName is the object its sweep scans. The served SKILL.md lists ' +
          'every check by site.',
        inputSchema: strictToolInput(
          {
            surface: 'this validate_expression call',
            aliases: {
              ...OBJECT_NAME_ALIASES,
              formula: 'expression',
              expr: 'expression',
              cel: 'expression',
              context: 'site',
            },
          },
          {
            objectName: z.string().describe('The object/table the expression is authored against, e.g. "task"'),
            expression: z.string().describe('The CEL expression to validate, e.g. "record.amount / 100"'),
            site: z
              .enum(['formula', 'validation', 'flow_condition', 'template'])
              .optional()
              .describe(
                'Where the expression will live. Default: formula.',
              ),
            severity: z
              .enum(VALIDATION_SEVERITIES)
              .optional()
              .describe(
                'site validation only: the rule\'s `severity`; a `warning` / `info` rule is advisory. Default: error.',
              ),
            triggerKind: z
              .enum(FLOW_TRIGGER_INPUTS)
              .optional()
              .describe(
                'site flow_condition only: how the flow is started — record_change (start triggerType record-*), ' +
                'time_relative, schedule, api, or none (by hand, an action or a parent flow). Default: record_change.',
              ),
            sweepObject: z
              .string()
              .optional()
              .describe(
                'site flow_condition with triggerKind time_relative only: the flow\'s `timeRelative.object`, which is ' +
                'objectName too. Default: objectName.',
              ),
            // [#33147] The two facts the gate reads off the item the expression
            // sits on that `site` does not carry.
            startCondition: z
              .string()
              .optional()
              .describe(
                'site flow_condition only: for an edge or `decision` condition, the flow\'s start condition (`\'true\'` ' +
                'if none). Omitted: judged as the start condition and as one after it.',
              ),
            // [#33176] The third fact the gate reads off the flow.
            variables: z
              .array(FlowVariableSchema)
              .optional()
              .describe(
                'site flow_condition only: the flow\'s declared `variables`, as the flow declares them. A bare read ' +
                'of one is the variable, not the field; the shadowed-read warning needs them.',
              ),
            field: z
              .string()
              .regex(/^[a-z_][a-z0-9_]*$/, 'a field name is snake_case, e.g. "due_in_days"')
              .optional()
              .describe(
                'site formula only: the field the expression is authored on, judged as declared; any other name as a ' +
                'new formula field.',
              ),
          },
        ),
        annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
      },
      async ({ objectName, expression, site, severity, triggerKind, sweepObject, startCondition, field, variables }) => {
        const bad = guard(objectName);
        if (bad) return codedErrorResult(bad);
        // [#29959] Each input describes one site; on another it would be
        // silently meaningless, so it is refused instead.
        if (severity !== undefined && site !== 'validation') {
          return errorResult(`\`severity\` describes a validation rule; it applies only with site "validation", not "${site ?? 'formula'}".`);
        }
        if (triggerKind !== undefined && site !== 'flow_condition') {
          return errorResult(`\`triggerKind\` describes a flow; it applies only with site "flow_condition", not "${site ?? 'formula'}".`);
        }
        // [#30026] The swept object describes a time-relative flow alone.
        if (sweepObject !== undefined && (site !== 'flow_condition' || triggerKind !== 'time_relative')) {
          return errorResult(
            `\`sweepObject\` describes a time-relative sweep; it applies only with site "flow_condition" and triggerKind ` +
              `"time_relative", not site "${site ?? 'formula'}" with triggerKind "${triggerKind ?? 'record_change'}".`,
          );
        }
        // [#33147] The flow's start condition describes a flow; the field, a formula's.
        if (startCondition !== undefined && site !== 'flow_condition') {
          return errorResult(`\`startCondition\` describes a flow; it applies only with site "flow_condition", not "${site ?? 'formula'}".`);
        }
        // [#33176] …and so do its declared variables.
        if (variables !== undefined && site !== 'flow_condition') {
          return errorResult(`\`variables\` describes a flow; it applies only with site "flow_condition", not "${site ?? 'formula'}".`);
        }
        if (field !== undefined && (site ?? 'formula') !== 'formula') {
          return errorResult(`\`field\` names the field a formula is authored on; it applies only with site "formula", not "${site}".`);
        }
        try {
          const def = (await bridge.describeObject(objectName)) as { fields?: unknown } | null;
          if (!def) return errorResult(`Object "${objectName}" not found`);
          const fieldDefs = Array.isArray(def.fields) ? (def.fields as Array<Record<string, unknown>>) : [];
          const fields: string[] = [];
          const fieldTypes: Record<string, string> = {};
          // The hidden search companion is served beside the declared fields
          // (the registry stamps it where pinyin search is on), but no
          // expression may read it: every read strips it, and `os validate`
          // judges against the declared and injected columns, which never
          // include it. Left in, it is listed in `inScope.fields` and a read
          // of it answers ok here while the gate refuses it. The name is the
          // protocol's one constant, the same one the engine provisions under.
          for (const f of fieldDefs) {
            if (typeof f?.name !== 'string') continue;
            if (f.name === SEARCH_COMPANION_FIELD) continue;
            fields.push(f.name);
            if (typeof f?.type === 'string') fieldTypes[f.name] = f.type;
          }
          const { role, scope, slot, optionLabels, traversalHydration, gatePasses, faultOutcome: outcomeOf } =
            VALIDATE_SITE_MAP[site ?? 'formula'];
          // The gate's envelope verdict first: `validateExpression` treats a
          // blank source as "not authored" and answers ok, while the save gate
          // refuses it. Each issue is the spec schema's own (code and message),
          // so the tool and the gate cannot drift apart on this rule.
          const slotParse = slot.safeParse(expression);
          // [#32872, #36167] The subject as this caller is served it, read once
          // where the gate judges the site with passes of its own: those passes
          // read it, and so does the list-valued field set below.
          const subject = slotParse.success && gatePasses && bridge.servedObjectDefinitionOf
            ? await bridge.servedObjectDefinitionOf(objectName)
            : null;
          // [#36167] The object's list-valued fields, which the publish gate
          // hands the shared validator (`ExprSchemaHint.multiValueFields`), so
          // `record.<list> == <scalar>` is refused here as `list-equality` in
          // the gate's words. `describeObject`'s projection carries no
          // `multiple`; the served definition does. Absent, as before.
          const multiValueFields = multiValueFieldsOfServed(subject, fields);
          const faultOutcome = outcomeOf?.({
            severity: severity ?? 'error',
            triggerKind: triggerKind ?? 'record_change',
            sweepsTypedObject: sweepObject === undefined || sweepObject === objectName,
          });
          // [#28715] The object's option-bearing fields, where the gate reads
          // them: `label(record.<field>)` on a declared field outside this list
          // is refused as `label-field-no-options` by the one validator.
          const optionFields = optionLabels && bridge.optionFieldsOf
            ? await bridge.optionFieldsOf(objectName)
            : null;
          const hint = {
            objectName,
            fields,
            fieldTypes,
            scope,
            ...(optionFields ? { optionFields } : {}),
            ...(multiValueFields ? { multiValueFields } : {}),
            // [#32640] The gate's relationship-traversal checks, where it runs them.
            ...(traversalHydration ? { traversalHydration } : {}),
            ...(faultOutcome ? { faultOutcome } : {}),
            // [#30250] A time-relative sweep's run is fired by no write: the
            // gate's run-fails sentence there names none, and so does this one.
            ...(site === 'flow_condition' && triggerKind === 'time_relative' ? { timeRelativeSweep: true } : {}),
            // [#33176] The flow's declared variables, which its run binds
            // before it flattens the record's fields: a bare read of one holds
            // the variable, so the shared validator does not type it as the
            // field (`ExprSchemaHint.flowVariables`, the key the gate hands it
            // on the same flow). Absent, the hint is byte for byte as before.
            ...(variables !== undefined ? { flowVariables: variables.map((v) => v.name) } : {}),
          } as const;
          const result = slotParse.success
            ? validateExpression(role, expression, hint)
            : {
                ok: false,
                errors: slotParse.error.issues.map((issue) => ({
                  source: expression,
                  message: issue.message,
                  code: issue.code,
                })),
                warnings: [],
              };
          // [#32872] …and, at a validation rule, a formula field or (#33147) a
          // flow condition, every other pass the gate runs there, in the
          // gate's own words.
          const gate = slotParse.success && gatePasses
            ? await gatePassFindings(bridge, (name) => guard(name) === undefined, gatePasses, objectName, expression, subject, {
                severity,
                field,
                triggerKind,
                sweepObject,
                startCondition,
                variables,
              })
            : NO_GATE_PASS_FINDINGS;
          const inScope = introspectScope(role, hint);
          const inferredType =
            slotParse.success && role === 'value' ? inferExpressionType(expression, hint) : undefined;
          return textResult({
            ok: result.ok && gate.errors.length === 0,
            errors: [...result.errors, ...gate.errors],
            warnings: [...result.warnings, ...gate.warnings],
            ...(inferredType ? { inferredType } : {}),
            inScope: {
              dialect: inScope.dialect,
              roots: inScope.roots,
              fields: inScope.fields,
              functions: inScope.functions,
            },
          });
        } catch (err) {
          return metaDoorErrorResult(err, 'validate_expression', objectName, faultLogger);
        }
      },
    );

    server.registerTool(
      note('query_records'),
      {
        description:
          'Query records from an object with optional filter, field selection, sorting and pagination, under the ' +
          'caller\'s permissions. The answer is one page of at most limit rows; "truncated": true means more ' +
          'matched, so do not sum, count or rank the rows as if whole: read on with offset, or use aggregate_records ' +
          'where offered. ' +
          'Name an option value by its <field>__label. ' +
          OBJECT_QUERY_SOURCE_DESCRIPTION + ' ' +
          NOT_RECORDED_DESCRIPTION + ' ' +
          OWN_RECORDS_DESCRIPTION +
          'Approvals waiting on you: objectName ' +
          '"sys_approval_request", where {"status":"pending","pending_approvers":{"$contains":"{current_user_id}"}}. ' +
          // [ruling B] A person field holds a user id; names repeat, so email.
          'A person field takes a user id: find it on objectName "sys_user", where {"email":"..."}. ' +
          `expand returns up to ${QUERY_EXPAND_MAX_FIELDS} lookup fields as the records they name, one level, under ` +
          'your permissions; one you may not read keeps its id. ' +
          WITHHELD_FIELDS_DESCRIPTION,
        inputSchema: strictToolInput(
          {
            surface: 'this query_records call',
            // The three spellings both #16913 repro reports actually sent, plus
            // the neighbours of each. None is a typo: they are what a caller who
            // knows another query API reaches for, which is why edit distance
            // cannot find them and an explicit table must.
            aliases: {
              ...OBJECT_NAME_ALIASES,
              sort: 'orderBy',
              sortBy: 'orderBy',
              order: 'orderBy',
              order_by: 'orderBy',
              filters: 'where',
              filter: 'where',
              conditions: 'where',
              criteria: 'where',
              select: 'fields',
              columns: 'fields',
              projection: 'fields',
              pageSize: 'limit',
              top: 'limit',
              take: 'limit',
              skip: 'offset',
              start: 'offset',
            },
          },
          {
            objectName: z.string().describe('The object/table name'),
            where: z
              .record(z.string(), z.unknown())
              .optional()
              .describe('Filter conditions, e.g. {"status":"open"}'),
            fields: z.array(z.string()).optional().describe('Field names to return (defaults to all)'),
            limit: z.number().int().positive().max(maxLimit).optional().describe(`Max rows (≤ ${maxLimit})`),
            offset: z.number().int().nonnegative().optional().describe('Rows to skip'),
            orderBy: z
              .array(z.object({ field: z.string(), order: z.enum(['asc', 'desc']) }))
              .optional()
              .describe('Sort order'),
            expand: z
              .array(z.string().min(1))
              .min(1)
              .max(QUERY_EXPAND_MAX_FIELDS)
              .optional()
              .describe(
                `Up to ${QUERY_EXPAND_MAX_FIELDS} lookup / master-detail fields of this object to return as the record `
                  + 'each one names, one level deep, e.g. ["account","owner_id"]',
              ),
            latestPer: z
              .object({
                by: z.array(z.string().min(1)).min(1).max(LATEST_PER_MAX_KEYS)
                  .describe('The fields that form a group, e.g. ["account"] or ["owner_id"]'),
                orderBy: z
                  .array(z.object({ field: z.string().min(1), order: z.enum(['asc', 'desc']) }).strict())
                  .min(1)
                  .max(LATEST_PER_MAX_KEYS)
                  .describe('The order whose first record is each group\'s answer, e.g. [{"field":"close_date","order":"desc"}]'),
              })
              .strict()
              .optional()
              .describe('One record per group: each group\'s first record in orderBy, ties broken by id. limit counts groups.'),
          },
        ),
        annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
      },
      async ({ objectName, where, fields, limit, offset, orderBy, latestPer, expand }) => {
        const bad = await readGuardRefusal(objectName);
        if (bad) return codedErrorResult(bad);
        try {
          // [#35145] Every expanded field's target is judged by the read guard
          // as `objectName` was, before anything is read; a refused one
          // refuses the call (`judgeQueryExpand`).
          const expanded = expand !== undefined ? await judgeQueryExpand(bridge, readGuard, objectName, expand) : undefined;
          // [#35138] A capped page says so: one row past the page is asked
          // for, and its coming back is the cap (`servedQueryPage`).
          const page = Math.min(limit ?? maxLimit, maxLimit);
          // [latest per group] One record per group: the door reads its own
          // probe group and answers `hasMore`, so the page is served unprobed
          // here and `truncated` is the same key, set the same way.
          const probed = latestPer === undefined && queryPageProbeFits(page, offset);
          const result = latestPer !== undefined
            ? servedQueryPage(
              latestPerAnswer(objectName, await bridge.query(objectName, {
                where, fields, limit: page, offset, orderBy, latestPer,
                ...(expanded !== undefined ? { expand: expanded } : {}),
              })),
              page,
              false,
            )
            : servedQueryPage(
              await bridge.query(objectName, {
                where,
                fields,
                limit: probed ? page + 1 : page,
                offset,
                orderBy,
                ...(expanded !== undefined ? { expand: expanded } : {}),
              }),
              page,
              probed,
            );
          // [ADR-0090 D10 — ruling 2026-09-08, consequence 2] A delegated read
          // the agent ceiling NARROWED is served with the narrowing stated. The
          // rows are still served — a partial answer is the most useful true
          // thing here, exactly as in `list_objects` above; what is withheld is
          // the implicit claim that this count describes the object.
          //
          // ⛔ The probe may never fail the query it annotates: it is caught
          // into "no statement", which is byte-for-byte the pre-#16549 render.
          const diagnosed = typeof bridge.diagnoseDelegation === 'function'
            ? await bridge.diagnoseDelegation(objectName).catch(() => undefined)
            : undefined;
          // Each option value labelled beside it in the caller's language
          // (`<field>__label`, read off the object in their locale), the
          // value itself left where it was for a filter to match.
          const servedDef = await servedDefinitionOf(bridge, objectName);
          const labelDef = await localizedDefinitionOf(bridge, objectName, servedDef);
          const labelled = pageWithOptionValueLabels(result, optionLabelsOf(labelDef), declaredFieldNamesOf(servedDef));
          // [#35137] …and the fields field-level security withheld from these
          // rows named beside them, so a left-out field is not read as blank.
          const withheld = withWithheldFields(labelled, await withheldFieldsFor(bridge, objectName, fields));
          // [#35138] …and the source of the page, composed from the read
          // that ran: object, filter, order, cut, expanded lookups, the
          // one-per-group reading, and the door's counted total.
          // [#47750] …with the currency of the amounts on the page, beside the
          // records and in the line.
          const { currencies, stated } = await pageCurrencies(
            withheld, fieldMapOf(servedDef), expanded !== undefined, async () => bridge.organizationCurrency?.(),
          );
          const sourced = withObjectQuerySource(withCurrencies(withheld, currencies), await objectQuerySourceOf(bridge, {
            object: objectName,
            where,
            amounts: stated,
            orderBy,
            limit: page,
            ...(expanded !== undefined ? { related: expanded } : {}),
            ...(latestPer !== undefined ? { latestPer: { by: latestPer.by, orderBy: latestPer.orderBy } } : {}),
            records: countedTotalOf(result),
          }, labelDef));
          // [#45413] …and the filter's values that are none of their field's options, [#47902] or no record.
          const answer = await withNotAnOption(sourced, [where], labelDef, () => sentenceLocalesOf(bridge), recordReads);
          if (!diagnosed?.narrowed || !diagnosed.statement) return textResult(answer);
          return textResult(withDelegationNotice(answer, diagnosed.statement));
        } catch (err) {
          // [#35138] …with what the call named that the caller's schema does not show.
          return recordReadErrorResult(bridge, err, 'query_records', objectName, queryRecordsSentFields({ where, fields, orderBy }), faultLogger, listedNames);
        }
      },
    );

    if (typeof bridge.aggregate === 'function') {
      const aggregateFn = bridge.aggregate.bind(bridge);
      server.registerTool(
        note('aggregate_records'),
        {
          description:
            // [#42284] The date buckets are not listed here: the input schema
            // serves them (groupBy's dateGranularity enum), and the bytes pay
            // for the withheldFields sentence under the tools/list ceiling.
            'Aggregate records with GROUP BY: count/sum/avg/min/max/count_distinct, optionally grouped ' +
            'by fields. Use it instead of paging query_records for ' +
            'totals and breakdowns. An amount whose records each carry their own currency is answered only grouped by ' +
            'its currency code field. Name a lookup or option group by its <key>__label, never by the id or stored value. ' +
            OBJECT_QUERY_SOURCE_DESCRIPTION + ' ' +
            NOT_RECORDED_DESCRIPTION + ' ' +
            OWN_RECORDS_DESCRIPTION +
            // [#42284] A forbidden refusal may name withheldFields (#42105).
            WITHHELD_FIELDS_DESCRIPTION + ' ' +
            // [aggregate order and cut] A ranking question ("the top five
            // customers by revenue") is answered by the database: ordered,
            // cut, and the number of groups before the cut stated.
            'For a ranking (top or bottom N), set orderBy to an aggregation alias or a group key and limit to N: ' +
            'the database orders and cuts the groups, and totalGroups says how many groups existed before the cut. ' +
            // The database ranks a per-record-currency amount by its bare
            // numbers, whatever each group's currency; the caller keeps the
            // ranking to one currency.
            'Ranking an amount whose records each carry their own currency compares bare numbers across currencies: ' +
            'rank it inside one currency by filtering where on its currency code field. ' +
            `At most ${maxLimit} groups come back; truncated: true says more existed.`,
          inputSchema: strictToolInput(
            {
              surface: 'this aggregate_records call',
              aliases: {
                ...OBJECT_NAME_ALIASES,
                filters: 'where',
                filter: 'where',
                conditions: 'where',
                group_by: 'groupBy',
                metrics: 'aggregations',
                aggregates: 'aggregations',
                aggs: 'aggregations',
                tz: 'timezone',
                timeZone: 'timezone',
                sort: 'orderBy',
                sortBy: 'orderBy',
                order: 'orderBy',
                order_by: 'orderBy',
                top: 'limit',
                take: 'limit',
                pageSize: 'limit',
              },
            },
            {
            objectName: z.string().describe('The object/table name'),
            aggregations: z
              // [#28550 → #28609] One entry is the engine's own node, taken whole:
              // `AggregationNodeSchema` is closed at the producer, so an
              // undeclared entry key is refused here in the words the REST
              // query door prints for the same body (`aliases` and the retired
              // `distinct`'s tombstone included), and `filter` reaches the
              // bridge unchanged for `engine.aggregate` to apply. ⛔ No local
              // copy of the entry: the copy this tool closed by itself (#28550)
              // was a second key list, which this node now is.
              .array(AggregationNodeSchema)
              .min(1)
              .describe(
                'Metrics to compute, e.g. [{"function":"sum","field":"amount","alias":"total"},'
                  + '{"function":"count","alias":"open_count","filter":{"status":"open"}}]',
              ),
            groupBy: z
              .array(
                z.union([
                  z.string(),
                  z.object({
                    field: z.string().describe('Field to group by'),
                    dateGranularity: z
                      .enum(['day', 'week', 'month', 'quarter', 'year'])
                      .optional()
                      .describe('Bucket a date field into uniform periods'),
                    alias: z.string().optional().describe('Alias for the projected group value'),
                  }),
                ]),
              )
              .optional()
              .describe('Grouping fields; omit for a single overall row'),
            where: z
              .record(z.string(), z.unknown())
              .optional()
              .describe('Filter conditions applied before aggregation, e.g. {"status":"open"}'),
            timezone: z
              .string()
              .optional()
              .describe('IANA timezone for date bucketing (defaults to UTC)'),
            orderBy: z
              .array(z.object({ field: z.string(), order: z.enum(['asc', 'desc']) }))
              .max(8)
              .optional()
              .describe(
                'Order of the groups, by an aggregation alias or a group key (its alias when it has one), '
                  + 'e.g. [{"field":"total","order":"desc"}]; computed by the database',
              ),
            limit: z
              .number()
              .int()
              .positive()
              .max(maxLimit)
              .optional()
              .describe(`Most groups to return (≤ ${maxLimit}); the cut is taken by the database, after orderBy`),
            },
          ),
          annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
        },
        async ({ objectName, aggregations, groupBy, where, timezone, orderBy, limit }) => {
          const bad = await readGuardRefusal(objectName);
          if (bad) return codedErrorResult(bad);
          try {
            // [#35138] Read off the object as the caller is served it: the
            // declared option order of a select group key, and the
            // currency of an amount. Only when the call has a
            // group key or an amount column to read it for.
            // [#35138] The definition itself is read on every call, for the
            // labels the `source` line names fields by; the facts above are
            // still read off it only for a call with a key or an amount.
            const readsFacts = (groupBy?.length ?? 0) > 0
              || aggregations.some((a) => AMOUNT_AGGREGATE_FUNCTIONS.has(a.function) && typeof a.field === 'string');
            let servedDef: Record<string, unknown> | undefined;
            // The same object in the caller's locale, read for labels alone:
            // the `source` line's object and field labels and each option
            // group's label ({@link localizedDefinitionOf}).
            let labelDef: Record<string, unknown> | undefined;
            const readServedFields = async () => {
              servedDef = await servedDefinitionOf(bridge, objectName);
              labelDef = await localizedDefinitionOf(bridge, objectName, servedDef);
              return readsFacts ? fieldMapOf(servedDef) : undefined;
            };
            // [#35138] The source of the figures, composed from the aggregate
            // that ran: object, filter, measures, grouping, the caller's own
            // order and the cut beside it, and the records the groups cover.
            const sourceOf = (read: Pick<ExecutedObjectRead, 'orderBy' | 'limit' | 'records' | 'currencies'>) => objectQuerySourceOf(bridge, {
              object: objectName,
              where,
              groupBy,
              aggregations,
              ...read,
            }, labelDef);
            // [#45413] The answer with the values of its filters that are none
            // of their field's options, [#47902] or no record, noted beside it.
            const noted = (answer: unknown) => withNotAnOption(
              answer, [where, ...aggregations.map((a) => a.filter)], labelDef, () => sentenceLocalesOf(bridge), recordReads,
            );
            // [#35138] Each lookup key's record named beside it, read as the
            // caller, for the groups served only: one rule for both paths,
            // applied after the cap or the cut.
            // Each option key's value labelled beside it the same way, in the
            // caller's language, the stored value left for a filter to match.
            const labelServed = async (served: unknown[], fields: Record<string, unknown> | undefined) => withOptionValueLabels(
              fields
                ? await withLookupGroupLabels(bridge, served, groupBy, fields, async (name) => (await readGuard(name)) === undefined)
                : served,
              groupKeyColumnsOf(groupBy),
              optionLabelsOf(labelDef),
              declaredFieldNamesOf(servedDef),
            );
            if (orderBy !== undefined || limit !== undefined) {
              // [aggregate order and cut] Ordered, cut and counted by the
              // driver's own statement, through the bridge's member for it;
              // one group past the cap is asked for, so `truncated` is a fact
              // (the capped-list key every read tool shares), and `totalGroups`
              // is the statement's own count of the groups before the cut.
              // ⛔ Never sorted or sliced from an uncut list here.
              if (typeof bridge.aggregateGroups !== 'function') {
                return codedErrorResult({
                  code: StandardErrorCode.enum.NOT_IMPLEMENTED,
                  status: 501,
                  message:
                    `aggregate_records on '${objectName}': this server cannot order or cut groups in the database, `
                    + 'and never orders or cuts them in the application instead. Ask without orderBy and limit.',
                });
              }
              const cap = Math.min(limit ?? maxLimit, maxLimit);
              const fields = await readServedFields();
              const answer = await bridge.aggregateGroups(objectName, {
                where,
                groupBy,
                aggregations,
                timezone,
                // [#35138] A call that states no order of its own gets the
                // declared option order, taken by the database before the cut.
                // ⛔ An `orderBy` the caller sent is never changed.
                orderBy: orderBy ?? (fields ? declaredOptionOrderBy(groupBy, fields) : []),
                limit: cap + 1,
              });
              const groups = Array.isArray(answer?.rows) ? answer.rows : [];
              const cut = groups.length > cap;
              const currencies = await aggregateCurrencies(aggregations, fields, async () => bridge.organizationCurrency?.());
              // The groups after the cut are not all of them, so the records
              // they cover are not stated; the cut is, beside the caller's
              // own order (an order the tool supplied is not the caller's).
              const source = await sourceOf({ orderBy, limit: cap, currencies });
              return textResult(await noted(withObjectQuerySource({
                rows: await labelServed(cut ? groups.slice(0, cap) : groups, fields),
                totalGroups: answer.totalGroups,
                ...(cut ? { truncated: true } : {}),
                ...(Object.keys(currencies).length > 0 ? { currencies } : {}),
              }, source)));
            }
            const rows = (await aggregateFn(objectName, {
              where,
              groupBy,
              aggregations,
              timezone,
            })) ?? [];
            const fields = await readServedFields();
            const groups = fields ? inDeclaredOptionOrder(rows, groupBy, fields) : rows;
            const currencies = await aggregateCurrencies(aggregations, fields, async () => bridge.organizationCurrency?.());
            // Group count is unbounded (a high-cardinality groupBy can return
            // thousands of rows) — cap the tool output like query_records does.
            const truncated = groups.length > maxLimit;
            const servedGroups = truncated ? groups.slice(0, maxLimit) : groups;
            // Every group came back, so a bare count summed over them is the
            // records the figures cover, the groups past the cap included.
            const source = await sourceOf({ records: aggregateRecordsOf(rows, aggregations), currencies });
            return textResult(await noted(withObjectQuerySource({
              rows: await labelServed(servedGroups, fields),
              totalGroups: rows.length,
              ...(truncated ? { truncated: true } : {}),
              ...(Object.keys(currencies).length > 0 ? { currencies } : {}),
            }, source)));
          } catch (err) {
            // [#35138] …with what the call named that the caller's schema does not show.
            return recordReadErrorResult(
              bridge, err, 'aggregate_records', objectName, aggregateRecordsSentFields({ where, groupBy, aggregations }), faultLogger, listedNames,
            );
          }
        },
      );
    }

    // [#35145] A related list's row cap: never above the door's own page cap.
    const relatedMaxRows = Math.min(RELATED_LIST_MAX_ROWS, maxLimit);
    server.registerTool(
      note('get_record'),
      {
        description:
          'Fetch a single record by id. ' +
          // [#35145] A parent with its children in one call.
          `To read it with the records that point at it, pass related: up to ${GET_RECORD_MAX_RELATED_LISTS} child ` +
          `objects, e.g. [{"object":"crm_opportunity"}], each list at most ${relatedMaxRows} rows; the answer is then ` +
          '{ record, related: [...] }. ' +
          // [#35138] get_record sends no field names, so its notRecorded only ever names an object.
          NOT_RECORDED_DESCRIPTION + ' ' +
          WITHHELD_FIELDS_DESCRIPTION,
        inputSchema: strictToolInput(
          { surface: 'this get_record call', aliases: { ...OBJECT_NAME_ALIASES, ...RECORD_ID_ALIASES } },
          {
            objectName: z.string().describe('The object/table name'),
            recordId: z.string().describe(RECORD_ID_DESCRIPTION),
            related: z
              .array(
                z
                  .object({
                    object: z.string().min(1).describe('A child object that points at this record'),
                    field: z
                      .string()
                      .min(1)
                      .optional()
                      .describe('Its field that points at this record; needed only when it has several'),
                    fields: z.array(z.string()).optional().describe('Field names to return (defaults to all)'),
                    orderBy: z
                      .array(z.object({ field: z.string(), order: z.enum(['asc', 'desc']) }).strict())
                      .optional()
                      .describe('Sort order'),
                    limit: z
                      .number()
                      .int()
                      .positive()
                      .max(relatedMaxRows)
                      .optional()
                      .describe(`Max rows in this list (≤ ${relatedMaxRows}, the default)`),
                  })
                  .strict(),
              )
              .min(1)
              .max(GET_RECORD_MAX_RELATED_LISTS)
              .optional()
              .describe(`Up to ${GET_RECORD_MAX_RELATED_LISTS} lists of child records that point at this record`),
          },
        ),
        annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
      },
      async ({ objectName, recordId, related }) => {
        const bad = await readGuardRefusal(objectName);
        if (bad) return codedErrorResult(bad);
        // A related list's refusal is the whole call's, rendered against the
        // child object it was read on.
        let refusedOn: string | undefined;
        try {
          // [#35145] Every related object is judged by the read guard as
          // `objectName` was, and each link field against the child as the
          // caller is served it, before any record is read.
          const plans = related !== undefined
            ? await judgeRelatedLists(bridge, readGuard, objectName, related, relatedMaxRows)
            : undefined;
          const record = await bridge.get(objectName, recordId);
          // A bridge that answers a miss with `null` (the stdio bridge, by
          // design) is refused with the repo's ONE not-found envelope, thrown
          // into the catch below: the HTTP bridge's `get` throws that same
          // value (`protocol.getData`, through `callData`), so both doors
          // render one throw through one renderer and answer one coded
          // `RECORD_NOT_FOUND` / 404. A missing id and an id the caller may not
          // read reach here as the same empty read, so they answer alike.
          if (record == null) throw recordNotFoundError(objectName, recordId);
          // [#35137] …with the fields field-level security withheld from it named.
          const served = withWithheldFields(record, await withheldFieldsFor(bridge, objectName, undefined));
          if (plans === undefined) return textResult(served);
          // [#35145] Each list is one `query_records` read of the child as the
          // caller, filtered by the link to the record just read (so no list
          // is read for a record the caller cannot see), capped the way a
          // `query_records` page is: a probe row past the cap is `truncated`.
          const parentId = (record as { id?: unknown }).id;
          const linkId = typeof parentId === 'string' || typeof parentId === 'number' ? String(parentId) : recordId;
          const lists = await Promise.all(plans.map(async (plan) => {
            const probed = queryPageProbeFits(plan.limit, undefined);
            let read: unknown;
            try {
              read = await bridge.query(plan.object, {
                where: relatedListWhere(plan, linkId),
                ...(plan.fields !== undefined ? { fields: plan.fields } : {}),
                ...(plan.orderBy !== undefined ? { orderBy: plan.orderBy } : {}),
                limit: probed ? plan.limit + 1 : plan.limit,
              });
            } catch (err) {
              refusedOn ??= plan.object;
              throw err;
            }
            const page = servedQueryPage(read, plan.limit, probed);
            const answer = page !== null && typeof page === 'object' && !Array.isArray(page)
              ? (page as Record<string, unknown>)
              : { records: page };
            // [#35137] …each list naming the fields withheld from its own rows.
            const list = withWithheldFields(
              { ...answer, object: plan.object, field: plan.field },
              await withheldFieldsFor(bridge, plan.object, plan.fields),
            );
            // [ADR-0090 D10] …and, as `query_records` states it, a list the
            // agent ceiling narrowed carries the narrowing beside its `total`.
            // ⛔ The probe never fails the list it annotates.
            const diagnosed = typeof bridge.diagnoseDelegation === 'function'
              ? await bridge.diagnoseDelegation(plan.object).catch(() => undefined)
              : undefined;
            return diagnosed?.narrowed && diagnosed.statement ? withDelegationNotice(list, diagnosed.statement) : list;
          }));
          return textResult({ record: served, related: lists });
        } catch (err) {
          // [#35138] …and an object the caller's schema does not show is named in `notRecorded`.
          return recordReadErrorResult(bridge, err, 'get_record', refusedOn ?? objectName, [], faultLogger, listedNames);
        }
      },
    );
    // [ADR-0160 D4] `get_record_context`, beside `get_record`, where the
    // bridge carries the record-context members and defines the tool.
    const contextDefinition = recordContextToolDefinition(bridge);
    if (contextDefinition) {
      const readContext = bridge.getRecordContext!.bind(bridge);
      server.registerTool(
        note(GET_RECORD_CONTEXT_TOOL_NAME),
        {
          description: contextDefinition.description,
          inputSchema: GetRecordContextInputSchema,
          annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
        },
        async (args: { objectName: string; recordId: string; context?: string; anchor?: string }) => {
          // The root's read guard first, as `get_record` asks it: a caller it
          // refuses gets `get_record`'s answer, whether or not a pack exists.
          const bad = await readGuardRefusal(args.objectName);
          if (bad) return codedErrorResult(bad);
          try {
            return textResult(await readContext(args, { readGuard }));
          } catch (err) {
            // The record tools' renderer: a root the caller is not served is
            // answered as `get_record` answers it, and every coded refusal of
            // the executor keeps its code, sentence and status.
            return recordReadErrorResult(bridge, err, GET_RECORD_CONTEXT_TOOL_NAME, args.objectName, [], faultLogger, listedNames);
          }
        },
      );
    }
  } // end canRead (data:read)

  if (canWrite) {
    server.registerTool(
      note('create_record'),
      {
        description: 'Create a new record. Runs under the caller\'s permissions and validations.',
        inputSchema: strictToolInput(
          {
            surface: 'this create_record call',
            aliases: { ...OBJECT_NAME_ALIASES, record: 'data', values: 'data', fields: 'data' },
          },
          {
            objectName: z.string().describe('The object/table name'),
            data: z.record(z.string(), z.unknown()).describe('Field values for the new record'),
          },
        ),
        annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
      },
      async ({ objectName, data }) => {
        const bad = guard(objectName);
        if (bad) return codedErrorResult(bad);
        try {
          return textResult(await bridge.create(objectName, data));
        } catch (err) {
          return landedWriteResultOrError(err, objectName, (e) => dataDoorErrorResult(e, 'create_record', objectName, faultLogger));
        }
      },
    );

    server.registerTool(
      note('update_record'),
      {
        description: 'Update fields on an existing record by id.',
        inputSchema: strictToolInput(
          {
            surface: 'this update_record call',
            aliases: {
              ...OBJECT_NAME_ALIASES,
              ...RECORD_ID_ALIASES,
              record: 'data',
              values: 'data',
              fields: 'data',
            },
          },
          {
            objectName: z.string().describe('The object/table name'),
            recordId: z.string().describe(RECORD_ID_DESCRIPTION),
            data: z.record(z.string(), z.unknown()).describe('Field values to change'),
          },
        ),
        annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
      },
      async ({ objectName, recordId, data }) => {
        const bad = guard(objectName);
        if (bad) return codedErrorResult(bad);
        try {
          return textResult(await bridge.update(objectName, recordId, data));
        } catch (err) {
          return landedWriteResultOrError(err, objectName, (e) => dataDoorErrorResult(e, 'update_record', objectName, faultLogger));
        }
      },
    );

    /**
     * [#48181] Ask the person about a delete. `undefined` when they accepted in
     * their client, and the delete goes on; else the tool's answer: waiting on
     * them in the app, or refused.
     */
    const confirmedByPerson = async (asked: DeleteToConfirm, extra: McpToolCallExtra | undefined) => {
      const door = bridge.deleteDoor;
      const outcome = await confirmDelete(asked, { server, extra, door, showNames: canRead, offersBulkDelete: canRead });
      if (outcome.kind === 'pending') return textResult(outcome.pending);
      if (outcome.kind === 'refused') {
        return codedErrorResult(deleteConfirmationRefusal(asked.toolName, asked.objectName, outcome.message, outcome.reason));
      }
      // They were told that the recycle bin keeps the records.
      if (!asked.permanent && await door?.permanent(asked.objectName)) {
        return codedErrorResult({
          code: StandardErrorCode.enum.RESOURCE_CONFLICT,
          message: `${asked.toolName} on '${asked.objectName}': nothing was deleted. The person was told that the recycle bin keeps `
            + 'the records, and now a delete would be for good. Ask again.',
          status: 409,
        });
      }
      return undefined;
    };

    // The two DELETE_* rule sentences ride on the tool description AND the
    // confirm member, so a client that shows only one of them still reads the
    // rule. The gate below is unchanged: a call without confirm: true is
    // still refused. [ADR-0151 D3 rule 3] Ahead of it, an AI service account
    // acting for itself is refused whatever it sends.
    server.registerTool(
      note('delete_record'),
      {
        description:
          'Delete a record by id. Destructive. A call is REFUSED unless it also sends confirm: true. ' +
          `${DELETE_NAMED_RECORD_IS_APPROVAL} ${DELETE_AMBIGUOUS_ASKS_FIRST} ${DELETE_RECORD_ASKS_PERSON} ` +
          `${DELETE_AI_SERVICE_ACCOUNT_REFUSED} ${DELETE_RECYCLE_BIN_FACT} No recycleBinEntryId in the answer: permanent.`,
        inputSchema: strictToolInput(
          { surface: 'this delete_record call', aliases: { ...OBJECT_NAME_ALIASES, ...RECORD_ID_ALIASES } },
          {
            objectName: z.string().describe('The object/table name'),
            recordId: z.string().describe(RECORD_ID_DESCRIPTION),
            // The confirmation member, keyed off the contract's constant as
            // `run_action` declares it. OPTIONAL in the schema on purpose: a
            // required member would refuse an unconfirmed call as a bare input
            // validation error, with no code and no retry details, before the
            // handler could answer the gate's refusal.
            [AI_ACTION_CONFIRMATION_MEMBER]: z
              .boolean()
              .optional()
              .describe(
                'Set to true only when the human in the loop has approved deleting THIS record. '
                + `${DELETE_NAMED_RECORD_IS_APPROVAL} ${DELETE_AMBIGUOUS_ASKS_FIRST} `
                + 'Without it nothing is deleted.',
              ),
          },
        ),
        annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: false },
      },
      async (args, extra) => {
        const { objectName, recordId } = args;
        const bad = guard(objectName);
        if (bad) return codedErrorResult(bad);
        try {
          // [ADR-0151 D3 rule 3] Who the call runs as, first: an AI service
          // account acting for itself is refused whatever it sends, and a
          // bridge that cannot say fails closed ({@link deleteCallerRefusal}).
          const account = await deleteCallerRefusal(bridge, 'delete_record', objectName, 'this record');
          if (account) return codedErrorResult(account);
          // The confirmation gate, before the bridge's delete: a refused call
          // reaches no bridge member that reads or deletes a record, so
          // nothing is read or deleted whichever bridge serves this server.
          const unconfirmed = recordDeleteConfirmationRefusal(objectName, recordId, args);
          if (unconfirmed) return codedErrorResult(unconfirmed);
          // [#48181] One named record the recycle bin keeps: the call is the
          // approval, within the person's allowance of single deletes.
          const door = bridge.deleteDoor;
          const permanent = door ? await door.permanent(objectName) : true;
          const release = permanent ? undefined : await door?.takeSingleDelete();
          if (release) {
            let deleted = false;
            try {
              const answer = await bridge.remove(objectName, recordId);
              deleted = (answer as { success?: unknown } | null | undefined)?.success !== false;
              return textResult(answer);
            } catch (err) {
              deleted = earnedAnswerOf(err) !== undefined;
              throw err;
            } finally {
              if (!deleted) await release();
            }
          }
          // Any other delete is one a person confirms.
          const record = await readDeleteTarget(bridge, objectName, recordId);
          await door?.admit(objectName, [recordId]);
          const answered = await confirmedByPerson({
            toolName: DELETE_RECORD_TOOL,
            objectName,
            records: [record],
            permanent,
            cause: permanent ? 'permanent' : 'repeated',
          }, extra);
          return answered ?? textResult(await removeAt(bridge, objectName, recordId, record.version));
        } catch (err) {
          return landedWriteResultOrError(err, objectName, (e) => dataDoorErrorResult(e, 'delete_record', objectName, faultLogger));
        }
      },
    );

    // [#30891] Registered under BOTH data scopes. Its unconfirmed call reads
    // the selection (ids and a count) through `query` / `aggregate`, a
    // list-class read; under `data:write` alone that read would serve ids a
    // token granted no `data:read` cannot list (seat decision on the review).
    if (canRead) {
      // [#30891] Many records of one object in one confirmed call, where the
      // agent used to plan one `delete_record` per row. It composes the bridge
      // members the other data tools call — `query` (and `aggregate`) to select,
      // `remove` to delete each row — so it adds no execution path: each row is
      // deleted exactly as `delete_record` deletes it, under the caller's
      // permissions, row-level security and the package's delete rules, and a
      // rule's refusal holds for every caller, an administrator included
      // (maintainer's ruling on the card: no bypass).
      //
      // The confirmation is `delete_record`'s, by the decision that gated it: an
      // unconfirmed call is refused with the same code, status and `details`
      // shape. What the refusal adds is a `preview` beside `error` — the count
      // and a sample of what a confirmed call would delete — because a human
      // asked to approve a bulk delete has to see its size. Reading the
      // selection is the one thing an unconfirmed call does; it deletes nothing.
      //
      // ⛔ The preview names no per-record refusal, and claims none: the engine
      // has no delete dry run (`BatchOptions.validateOnly` was retired for
      // promising one), and running the delete inside a rolled-back transaction
      // would still fire `afterDelete` hooks, which do not wait for a commit.
      // So the delete rules are judged when the delete runs, and the confirmed
      // call answers them grouped by reason.
      server.registerTool(
        note(DELETE_RECORDS_TOOL),
        {
          description:
            'Delete many records of ONE object in one call: those a filter (where) matches, or an id list (recordIds). '
            + 'Destructive. Without confirm: true it is REFUSED with a `preview` (how many match, sample ids) for the human. '
            + `confirm: true asks a person, in your client or in the app (status "pending_confirmation": do not resend), and `
            + `deletes only what they accept: at most ${DELETE_RECORDS_MAX_PER_CALL} records per call (the answer's cap), each under `
            + 'your permissions and the object\'s delete rules; refused records stay. '
            + `${DELETE_AI_SERVICE_ACCOUNT_REFUSED} `
            + `${DELETE_RECYCLE_BIN_FACT} A deleted record not in recycleBinEntries: permanent.`,
          inputSchema: strictToolInput(
            {
              surface: 'this delete_records call',
              aliases: {
                ...OBJECT_NAME_ALIASES,
                filters: 'where',
                filter: 'where',
                conditions: 'where',
                criteria: 'where',
                ids: 'recordIds',
                record_ids: 'recordIds',
                recordId: 'recordIds',
              },
            },
            {
              objectName: z.string().describe('The object/table name'),
              where: z
                .record(z.string(), z.unknown())
                .optional()
                .describe(
                  'Filter conditions selecting the records to delete, as query_records takes them, e.g. '
                    + '{"status":"closed"}. {} selects every record you can see. Send this or recordIds, not both.',
                ),
              recordIds: z
                .array(z.string().min(1))
                .min(1)
                .max(DELETE_RECORDS_MAX_PER_CALL)
                .optional()
                .describe(
                  `The ids of the records to delete (at most ${DELETE_RECORDS_MAX_PER_CALL}). Send this or where, not both.`,
                ),
              // The confirmation member, as `delete_record` declares it: optional
              // in the schema so an unconfirmed call reaches the handler and is
              // answered with the gate's refusal and the preview.
              [AI_ACTION_CONFIRMATION_MEMBER]: z
                .boolean()
                .optional()
                .describe(
                  'true asks a person to confirm the records this selection matches. Without it the call answers '
                    + 'a preview. Neither deletes before they accept.',
                ),
            },
          ),
          annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: false },
        },
        async (args, extra) => {
          const { objectName, where, recordIds } = args;
          const bad = guard(objectName);
          if (bad) return codedErrorResult(bad);
          if ((where === undefined) === (recordIds === undefined)) {
            return errorResult(
              where === undefined
                ? 'delete_records needs a selection: send where (a filter, {} for every record) or recordIds (an id list).'
                : 'delete_records takes one selection: send where or recordIds, not both.',
            );
          }
          try {
            // [ADR-0151 D3 rule 3] Who the call runs as, before the selection
            // is read: an AI service account acting for itself is refused
            // whatever it sends, with no preview, and a bridge that cannot say
            // fails closed ({@link deleteCallerRefusal}).
            const account = await deleteCallerRefusal(bridge, DELETE_RECORDS_TOOL, objectName, 'these records');
            if (account) return codedErrorResult(account);
            const cap = deleteRecordsCap();
            if (recordIds !== undefined && new Set(recordIds).size > cap) {
              // Before any read: the read of a longer list would be the read
              // window's own refusal, naming a `limit` this caller never sent.
              return errorResult(
                `delete_records takes at most ${cap} ids per call on this deployment (its read page size or row `
                  + `budget is ${cap}) — nothing was deleted. Send the list in parts of at most ${cap} ids.`,
              );
            }
            const confirmed = isDeleteConfirmed(args);
            const plan = confirmed ? deleteTargetFields(await servedDefinitionOf(bridge, objectName), objectName) : undefined;
            const resolved = await resolveDeleteSelection(bridge, objectName, { where, recordIds }, cap, plan?.fields);
            // [ADR-0090 D10] A count a delegated read narrowed is served with the
            // narrowing stated, as `query_records` serves its rows. ⛔ The probe
            // never fails the call it annotates.
            const narrowing = typeof bridge.diagnoseDelegation === 'function'
              ? await bridge.diagnoseDelegation(objectName).catch(() => undefined)
              : undefined;
            const stated = (value: Record<string, unknown>): unknown =>
              narrowing?.narrowed && narrowing.statement ? withDelegationNotice(value, narrowing.statement) : value;
            if (!plan) {
              const refusal = deleteConfirmationRefusal(
                DELETE_RECORDS_TOOL,
                objectName,
                deleteRecordsRefusalMessage(objectName, resolved),
              );
              // [#45413] A label in `where` selects other records than the
              // person means, so the preview says so. [#47902] So does a
              // record's name on a reference field: negated, it matches every
              // record. The confirmed call reads no definition and no record
              // for it, and carries no note.
              const preview = where === undefined
                ? deleteRecordsPreview(objectName, resolved)
                : await withNotAnOption(
                  deleteRecordsPreview(objectName, resolved),
                  [where],
                  (await localizedDefinitionOf(bridge, objectName, undefined)) ?? (await servedDefinitionOf(bridge, objectName)),
                  () => sentenceLocalesOf(bridge),
                  recordReads,
                );
              return {
                content: [{
                  type: 'text' as const,
                  text: jsonText({ error: refusal, preview: stated(preview as Record<string, unknown>) }),
                }],
                isError: true as const,
              };
            }
            // [#48181] A bulk delete is one a person confirms; a selection that
            // matches nothing asks nobody.
            const admission = await bridge.deleteDoor?.admit(objectName, resolved.attempt);
            const deletable = new Set(admission?.recordIds ?? resolved.attempt);
            const leftOut = resolved.attempt.filter((id) => !deletable.has(id));
            const records = deleteTargets(resolved.attempt.filter((id) => deletable.has(id)), resolved.rows, plan);
            const answered = records.length === 0 ? undefined : await confirmedByPerson({
              toolName: DELETE_RECORDS_TOOL,
              objectName,
              records,
              more: resolved.moreThanCap || leftOut.length > 0,
              leftOut,
              ...(resolved.matched !== undefined ? { matched: resolved.matched } : {}),
              permanent: bridge.deleteDoor ? await bridge.deleteDoor.permanent(objectName) : true,
              cause: 'bulk',
            }, extra);
            if (answered) return answered;
            const done = await deleteEach(bridge, objectName, records);
            if (leftOut.length > 0) {
              const refusal = rowRefusalOf(admission?.refusal, objectName) ?? { reason: messageOf(admission?.refusal) };
              done.refusals.push({ ...refusal, count: leftOut.length, recordIds: leftOut });
            }
            const outcome = stated(deleteRecordsOutcome(objectName, resolved, done));
            if (done.fault) {
              const { fault } = done;
              const error = {
                ...(fault.code !== undefined ? { code: fault.code } : {}),
                message: deleteRecordsFaultMessage(objectName, { ...done, fault }),
                ...(fault.status !== undefined ? { status: fault.status } : {}),
              };
              return {
                content: [{ type: 'text' as const, text: jsonText({ error, progress: outcome }) }],
                isError: true as const,
              };
            }
            return textResult(outcome);
          } catch (err) {
            // [#31273, #31341, #31407] A coded throw from the selection read
            // answers as the record data tools answer it: the door's fault
            // when the door answers one (a driver's own code, a declared 5xx),
            // else the coded refusal with what the door serves beside it
            // (`declaredCode`, `userMessage`). A code-less throw keeps this
            // catch's rendering (#31218 says why).
            if (thrownRefusalEnvelope(err) !== undefined) {
              return dataDoorErrorResult(err, DELETE_RECORDS_TOOL, objectName, faultLogger);
            }
            return errorResultWithCode(err);
          }
        },
      );
    }
  } // end canWrite (data:write)

  return registered;
}

/**
 * Register the business-action tool set (`list_actions`, `run_action`, and
 * `resume_run` when the bridge implements `resumeRun`) on an
 * {@link McpServer}. This is the action analogue of
 * {@link registerObjectTools}: it owns the tool *shape* and delegates all
 * resolution + dispatch + security to `bridge`, which the runtime binds to the
 * caller's principal.
 *
 * Symmetry with the object tools is deliberate — like `list_objects`/CRUD, the
 * action surface exposes the *mechanism* and delegates enforcement to the
 * bridge, with `sys_*`-scoped actions held back fail-closed by default.
 *
 * SECURITY (#2849): unlike object CRUD — where every call is RLS/FLS-bounded —
 * an action's body executes as TRUSTED app code once invoked. The bridge
 * therefore gates at invoke time: `ai.exposed` (the author's explicit AI
 * opt-in, ADR-0011) + the ADR-0066 D4 capability gate. The earlier design
 * ("no separate AI opt-in flag; rely on permission + RLS enforcement") was
 * revised, because there is no data-layer backstop inside an action body.
 */
export function registerActionTools(
  server: McpServer,
  bridge: McpActionBridge,
  options: RegisterActionToolsOptions = {},
): string[] {
  const registered: string[] = [];
  const note = (name: string): string => {
    registered.push(name);
    return name;
  };
  const allowSystem = options.allowSystemObjects === true;
  // [#37666] `list_actions`' fault line goes to the host's logger when one is handed.
  const faultLogger = options.logger;
  // OAuth tool-family gating (#2698): the whole action surface requires
  // `actions:execute`. Not registered = unknown tool = fail-closed.
  if (options.grantedScopes && !options.grantedScopes.includes(MCP_OAUTH_SCOPE_ACTIONS)) {
    return registered;
  }
  // [#15705] `resume_run` is registered only when the bridge can resume. The
  // same test decides whether `run_action`'s description mentions it.
  const canResume = typeof bridge.resumeRun === 'function';

  server.registerTool(
    note('list_actions'),
    {
      // An action's `visible` / `disabled` condition is display-only: no door
      // that runs the action reads it, so an agent must not take a hidden
      // button for a refusal (the lint advisory `action-visible-only-guard`
      // tells the author the same). `displayOnlyConditions` says it on the full
      // row of an action that declares one. The object's validations and hooks,
      // or the action's own body, are what refuse a call on a record's state.
      description:
        'List the actions you may run, briefly. Before run_action, ask by name or face for the full row: ' +
        'param types, displayOnlyConditions, unavailable.reason. One marked unavailable is refused: tell the user ' +
        'why. A visible / disabled condition only hides or greys its button; run_action does not check it: ' +
        'read the record. Validations (describe_object), hooks or the action itself refuse a record\'s state.',
      inputSchema: strictToolInput(
        {
          surface: 'this list_actions call',
          aliases: { ...OBJECT_NAME_ALIASES, action: 'actionName', name: 'actionName', action_name: 'actionName' },
        },
        {
          actionName: z.string().optional(),
          objectName: z.string().optional(),
          namespace: z.string().optional(),
        },
      ),
      annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
    },
    async (args) => {
      try {
        const visible = appActionsFirst(visibleActions(await bridge.listActions(), allowSystem));
        // Read as `run_action` reads them: an empty name or object names
        // nothing, an empty namespace is a namespace no package has.
        const ask: ActionRowRequest = {
          name: args.actionName || undefined,
          objectName: args.objectName || undefined,
          namespace: args.namespace,
        };
        if (ask.name !== undefined || ask.objectName !== undefined || ask.namespace !== undefined) {
          return await actionDetails(bridge, allowSystem, visible, ask, faultLogger);
        }
        // [ADR-0150 D6, Q3] A face two listed actions derive is refused once.
        const faced = faceListOfActions(visible);
        return textResult({
          ...(faced.actions.length > 0 ? { note: SHORT_LIST_NOTE } : {}),
          actions: shortActionRows(faced.actions),
          totalCount: faced.actions.length,
          ...(faced.refusedFaces.length > 0 ? { refusedFaces: faced.refusedFaces } : {}),
        });
      } catch (err) {
        return metaDoorErrorResult(err, 'list_actions', undefined, faultLogger);
      }
    },
  );

  server.registerTool(
    note('run_action'),
    {
      description:
        'Invoke a business action by name (see list_actions); when list_actions lists the name on several rows, ' +
        'pass the row\'s face as actionName (or the name with its objectName and namespace). Supply recordId for a ' +
        'record-scoped action and params for its declared inputs. The action runs the app\'s business logic as ' +
        'trusted code and can mutate data or trigger flows. ' +
        // [#33690] The amended confirmation contract: the caller's `confirm`
        // never counts on an action whose author declared
        // `ai.requiresConfirmation: true`; the person is asked in the app.
        // [#33712] A client that supports elicitation is asked in place.
        'An action its author declared ai.requiresConfirmation: true runs only once the person you act for ' +
        'approves it: in your client where it supports elicitation (accept runs it once), or else in the app, and ' +
        'you are answered status "pending_confirmation" with a pendingId: do not retry, tell the user to approve ' +
        'it. A refusal ACTION_CONFIRMATION_REQUIRED (declined, cancelled, timed out, or no confirmation service) ' +
        'means nothing ran; do not retry unless the user asks. ' +
        // [#35778] The no-service reason's next step, door-neutral: true
        // whether or not the client could have confirmed in place.
        'On details.reason "no_confirmation_service" a person performs it in the app: do not make the same change ' +
        'with another tool. ' +
        // [ADR-0151 D3 rule 3] An AI service account is refused, never handed off.
        'Under an AI service account\'s own key the call is refused whatever it sends: hand the action to a ' +
        'person, or its author declares ai.requiresConfirmation: false when it is safe unattended. ' +
        // [#32757] The answer's second text block carries the reason.
        'A flow action that fails answers FLOW_FAILED: tell the user the reason in the second text block, never ' +
        'the flow and node chain.' +
        // [#15705] Named only where `resume_run` is actually registered below,
        // so this description never points an agent at a tool it cannot call.
        (canResume
          ? ' A result.status "paused" with a screen waits for a form: resume_run submits its values.'
          : ''),
      inputSchema: strictToolInput(
        {
          surface: 'this run_action call',
          retired: RETIRED_CONFIRMATION_MEMBER,
          aliases: {
            ...OBJECT_NAME_ALIASES,
            ...RECORD_ID_ALIASES,
            action: 'actionName',
            name: 'actionName',
            action_name: 'actionName',
            args: 'params',
            input: 'params',
            arguments: 'params',
            parameters: 'params',
          },
        },
        {
        actionName: z
          .string()
          .describe(
            'The action name from list_actions, or a listed row\'s face when the name is on several rows.',
          ),
        objectName: z
          .string()
          .optional()
          .describe('The object the action belongs to. Optional; required only to disambiguate a name shared by multiple objects.'),
        // [ADR-0150 D5] The exact qualifier: the package (by its namespace)
        // whose action is meant. Optional: a name one package holds needs none.
        namespace: z
          .string()
          .optional()
          .describe(
            'The package namespace from list_actions; needed only when two packages hold an action of this name.',
          ),
        recordId: z
          .string()
          .optional()
          .describe(`For a record-scoped action, the record to act on. ${RECORD_ID_DESCRIPTION}`),
        params: z
          .record(z.string(), z.unknown())
          .optional()
          .describe('Input parameters declared by the action.'),
        // [#34209] No confirmation member. It was declared here (#15942) while
        // the caller's `confirm: true` was the confirmation; since the
        // hand-off (#33690) it confirmed nothing, and the maintainer retired
        // it (ruling 6909355256). Undeclared, the closed shape refuses it with
        // `RETIRED_CONFIRMATION_MEMBER`'s prescription, before the bridge is
        // called, on every action — `tools/list` shows it absent.
        },
      ),
      // Actions execute app-defined business logic with side effects (writes,
      // flows, outbound calls), so we mark the tool destructive + open-world:
      // MCP clients should confirm before invoking. Per-action destructiveness
      // is further surfaced via `requiresConfirmation` in list_actions.
      annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: true },
    },
    async (args, extra) => {
      const { recordId, params } = args;
      let { actionName, objectName, namespace } = args;
      if (!actionName || typeof actionName !== 'string') {
        return errorResult('actionName is required');
      }
      try {
        // [ADR-0150 D6] A listed face names one binding: read it back against
        // this caller's listing and run that binding by its address. A name
        // (no `-`) takes the path below exactly as before.
        if (isActionFace(actionName)) {
          const resolved = resolveActionFace(visibleActions(await bridge.listActions(), allowSystem), actionName, objectName, namespace);
          if ('refusal' in resolved) return resolved.refusal;
          ({ name: actionName, objectName, namespace } = resolved.address);
        }
        // [#27681] A `sys_*` action runs only where `list_actions` would list
        // it: the bridge's own listing is what attests the author's
        // `ai.exposed` (see `isListableAction`). A name with no `objectName`
        // is resolved by the bridge, whose runtime applies the same per-action
        // rule to the object it resolves.
        if (objectName && !allowSystem && isSystemObject(objectName)) {
          const listed = await bridge.listActions();
          const admitted = listed.some(
            (a) => a.name === actionName && a.objectName === objectName
              && (namespace === undefined || a.namespace === namespace) && isListableAction(a),
          );
          if (!admitted) {
            return await unlistedSystemActionRefusal(bridge, actionName, objectName);
          }
        }
        const request = {
          objectName,
          // [ADR-0150 D5] Forwarded only when given: a call that names no
          // namespace reaches the bridge exactly as before.
          ...(namespace !== undefined ? { namespace } : {}),
          recordId,
          params,
          // [#34209] No confirmation member: the closed input refuses it, so
          // none reaches here to forward. Elicitation asks the person through
          // the door below and never read the caller's member.
        };
        // [#33712] Step 1 of the amended confirmation contract: a client that
        // advertised `elicitation` on a server that read its `initialize` (the
        // stdio door) is asked in place. Otherwise the bridge hands a gated
        // call off. [#34325] On that door a client without the capability is
        // named to the bridge (`facts.elicitsCapableClients`), so a no-service
        // refusal names the client route; the per-request HTTP server calls
        // the bridge exactly as before.
        const { door, facts } = actionCallDoorFor(server, extra);
        const result = door
          ? await bridge.runAction(actionName, request, door)
          : facts
            ? await bridge.runAction(actionName, request, undefined, facts)
            : await bridge.runAction(actionName, request);
        return actionResult(result);
      } catch (err) {
        return landedWriteResultOrError(
          err,
          objectName,
          (thrown) => errorResultFromThrown(thrown, `run_action ${actionName}`, objectName, faultLogger),
        );
      }
    },
  );

  // [#15705] `resume_run`: the other half of a screen flow. `run_action` on a
  // flow whose screen still needs input answers `status: 'paused'` with a
  // `runId` and the `screen` to fill in. Before this tool, nothing on this
  // surface could submit that screen, so the run stayed parked and the agent
  // could start the action but never finish it.
  //
  // This tool owns the SHAPE only, like `run_action`. The bridge decides
  // whether the call is allowed, and it applies `run_action`'s own gates to the
  // run (see `McpActionBridge.resumeRun`). Registered in this family on
  // purpose: the same `actions:execute` scope grants both, and both transports
  // get it through `wireBridgeTools`, as they get `run_action`.
  if (canResume) {
    const resumeRun = bridge.resumeRun!.bind(bridge);
    server.registerTool(
      note('resume_run'),
      {
        description:
          'Continue a flow run that run_action (or an earlier resume_run) answered with result.status ' +
          '"paused" and a screen: submit the screen\'s field values, keyed by each screen.fields[].name, and its screenNodeId and screenVisitId. The result ' +
          'has run_action\'s shape: the run completes, or pauses on its next screen. Only the user whose call ' +
          'started the run can resume it, gated as run_action is: for an action declared ' +
          'ai.requiresConfirmation: true the person is asked (you are answered status "pending_confirmation") and ' +
          'the run stays paused until they approve. Under an AI service account\'s own key the call is refused ' +
          'whatever it sends and the run stays paused. A run that fails: tell the user the reason in the second ' +
          'text block, never the flow and node chain.',
        inputSchema: strictToolInput(
          {
            surface: 'this resume_run call',
            retired: RETIRED_CONFIRMATION_MEMBER,
            // The spellings a caller who knows the REST resume door (`inputs`
            // / `variables`) or the other tools (`params`, `data`) reaches
            // for. Each is named in the refusal so the caller can resend with
            // `values`; none is accepted.
            aliases: {
              id: 'runId',
              run_id: 'runId',
              run: 'runId',
              inputs: 'values',
              variables: 'values',
              params: 'values',
              data: 'values',
              fields: 'values',
              answers: 'values',
              screen: 'screenNodeId',
              screenId: 'screenNodeId',
              nodeId: 'screenNodeId',
              visitId: 'screenVisitId',
            },
          },
          {
            runId: z
              .string()
              .describe('The runId from a result whose status is "paused" and that carries a screen.'),
            values: z
              .record(z.string(), z.unknown())
              .optional()
              .describe(
                'The screen\'s field values, keyed by field name (the names in screen.fields). Omit only when '
                + 'every field on the screen is optional.',
              ),
            screenNodeId: z
              .string()
              .min(1)
              .optional()
              .describe(
                'The screen.nodeId of the screen the values answer. Always send it: once the run is on another '
                + 'screen the call is refused and nothing is submitted. Without it the values go to whichever '
                + 'screen the run is on.',
              ),
            screenVisitId: z
              .string()
              .min(1)
              .optional()
              .describe('The screen.visitId of that screen, when it has one. Always send it too: two screens can share a nodeId.'),
            // [#34209] No confirmation member, as on `run_action`: a call
            // carrying it is refused with the same prescription.
          },
        ),
        // The rest of the flow runs here, so this carries the same annotations
        // as `run_action`: the client should confirm before calling it.
        annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: true },
      },
      async (args, extra) => {
        const { runId, values, screenNodeId, screenVisitId } = args;
        if (!runId || typeof runId !== 'string') {
          return errorResult('runId is required');
        }
        try {
          // [#34209] `values` and the screen they answer: the retired confirmation member is refused
          // at the closed input, as on `run_action`.
          const request = {
            values,
            ...(screenNodeId !== undefined ? { screenNodeId } : {}),
            ...(screenVisitId !== undefined ? { screenVisitId } : {}),
          };
          // [#33712] As `run_action`: asked in place where the client can be.
          // [#34325] And the same door facts for a no-service refusal.
          const { door, facts } = actionCallDoorFor(server, extra);
          const result = door
            ? await resumeRun(runId, request, door)
            : facts
              ? await resumeRun(runId, request, undefined, facts)
              : await resumeRun(runId, request);
          return actionResult(result);
        } catch (err) {
          return errorResultFromThrown(err, `resume_run ${runId}`, undefined, faultLogger);
        }
      },
    );
  }

  return registered;
}

/**
 * [#30892] Register the file pair over {@link McpFileBridge}: `read_file`
 * (with `data:read`) reads a file a record carries, and `create_upload_link`
 * (with `data:write`) mints a single-use link through which the user uploads
 * a file onto a record. Each registers only where the bridge implements its
 * member, so a host that cannot reach a record's files serves neither.
 *
 * Neither tool judges access itself. The bridge reads the record as the
 * caller first (the `get_record` door), so a record the caller cannot read is
 * refused here with the code `get_record` answers; the storage service then
 * asks the download door's own verdict for the file, and the attach rule's
 * for a link. `sys_*` objects are refused as every object tool refuses them.
 */
export function registerFileTools(
  server: McpServer,
  bridge: McpFileBridge,
  options: RegisterObjectToolsOptions = {},
): string[] {
  const registered: string[] = [];
  const note = (name: string): string => {
    registered.push(name);
    return name;
  };
  const allowSystem = options.allowSystemObjects === true;
  const scopes = options.grantedScopes;
  const canRead = !scopes || scopes.includes(MCP_OAUTH_SCOPE_DATA_READ);
  const canWrite = !scopes || scopes.includes(MCP_OAUTH_SCOPE_DATA_WRITE);
  const guard = (objectName: string): ObjectGuardRefusal | undefined =>
    objectGuardRefusal(objectName, allowSystem, isSystemObject);

  if (canRead && typeof bridge.readRecordFile === 'function') {
    const readFn = bridge.readRecordFile.bind(bridge);
    const listFn = typeof bridge.listRecordFiles === 'function' ? bridge.listRecordFiles.bind(bridge) : undefined;
    server.registerTool(
      note('read_file'),
      {
        description:
          'Read a file a record carries: one held by a file field (field, plus fileId when the field holds several) ' +
          'or one of its attachments (attachmentId). Answers the file\'s facts and a short-lived download link, then ' +
          `the text of a text file, PDF or Word document, or the image itself, up to ${READ_FILE_MAX_BYTES} bytes. ` +
          (listFn
            ? 'Name neither field nor attachmentId to list the files on the record you can read, with their ids. '
            : '') +
          'A record you cannot read answers as not found.',
        inputSchema: strictToolInput(
          {
            surface: 'this read_file call',
            aliases: {
              ...OBJECT_NAME_ALIASES,
              ...RECORD_ID_ALIASES,
              fieldName: 'field',
              field_name: 'field',
              file_id: 'fileId',
              attachment_id: 'attachmentId',
              attachment: 'attachmentId',
            },
          },
          {
            objectName: z.string().describe('The object/table name'),
            recordId: z.string().describe(RECORD_ID_DESCRIPTION),
            field: z.string().optional().describe('A file or image field of the record'),
            fileId: z
              .string()
              .optional()
              .describe('Which file, when the field holds several (a multi-file field); with field only'),
            attachmentId: z.string().optional().describe('One of the record\'s attachments, by its id'),
          },
        ),
        annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
      },
      async ({ objectName, recordId, field, fileId, attachmentId }) => {
        const bad = guard(objectName);
        if (bad) return codedErrorResult(bad);
        if (field !== undefined && attachmentId !== undefined) {
          return errorResult('Name one file: either field (with fileId for a multi-file field) or attachmentId, not both.');
        }
        if (fileId !== undefined && field === undefined) {
          return errorResult('fileId names a file within a field: send field with it.');
        }
        try {
          if (field === undefined && attachmentId === undefined) {
            if (!listFn) return errorResult('Name the file to read: field (a file field of the record) or attachmentId.');
            return textResult({ files: await listFn(objectName, recordId) });
          }
          const target = attachmentId !== undefined ? { attachmentId } : { field: field as string, ...(fileId !== undefined ? { fileId } : {}) };
          const file = await readFn(objectName, recordId, target, { maxBytes: READ_FILE_MAX_BYTES });
          return { content: await renderReadFile(file) };
        } catch (err) {
          // [#31826] Over the process-wide extraction cap: the coded refusal,
          // with the seconds to wait in `details` (the slot the rate limiter's
          // 429 carries them in), since a tool result has no Retry-After header.
          if (err instanceof ReadFileExtractionBusyError) {
            return codedErrorResult({
              code: err.code,
              message: err.message,
              status: err.status,
              details: { retryAfterSeconds: err.retryAfterSeconds },
            });
          }
          return errorResultWithCode(err);
        }
      },
    );
  }

  if (canWrite && typeof bridge.createUploadLink === 'function') {
    const linkFn = bridge.createUploadLink.bind(bridge);
    // [#32686] Ruling A: a link for a file field of a record not yet created,
    // where the bridge serves it.
    const newRecordLinkFn =
      typeof bridge.createUploadLinkForNewRecord === 'function' ? bridge.createUploadLinkForNewRecord.bind(bridge) : undefined;
    // `recordId` is optional exactly where a link can name no record, so the
    // listed schema says what the handler takes; the handler reads it as
    // possibly absent either way.
    const uploadLinkRecordId: z.ZodType<string | undefined> = newRecordLinkFn
      ? z.string().optional().describe(`${RECORD_ID_DESCRIPTION} Omit it for a record not yet created (with field).`)
      : z.string().describe(RECORD_ID_DESCRIPTION);
    server.registerTool(
      note('create_upload_link'),
      {
        description:
          'Create a link through which the user uploads a file onto a record: into a file field (field) or ' +
          'as an attachment (attachments: true). A link for a multi-file field takes several files, up to 10, ' +
          'picked and sent together; one file the field does not take refuses the whole send. Give the link to the ' +
          'user to open where they are signed in to this deployment: it works only for them, once, for this record ' +
          'and field, until expiresAt. The upload is stored as the user, so they must be able to edit the record ' +
          '(and, for a field link, write the field).' +
          (newRecordLinkFn
            ? ' For a record you have not created yet, omit recordId and name the field (count for several files, ' +
              'up to 10): once the user has uploaded, create the record within an hour with the field set to ' +
              'fileIds[0] (the array fileIds, for a multi-file field).'
            : ''),
        inputSchema: strictToolInput(
          {
            surface: 'this create_upload_link call',
            aliases: {
              ...OBJECT_NAME_ALIASES,
              ...RECORD_ID_ALIASES,
              fieldName: 'field',
              field_name: 'field',
              attachment: 'attachments',
            },
          },
          {
            objectName: z.string().describe('The object/table name'),
            recordId: uploadLinkRecordId,
            field: z.string().optional().describe('A file or image field of the record the upload fills'),
            attachments: z
              .literal(true)
              .optional()
              .describe('true to attach the upload to the record instead of filling a field'),
            ...(newRecordLinkFn
              ? {
                  // 10 is the storage door's UPLOAD_LINK_MAX_FILES; the mint refuses more.
                  count: z
                    .number()
                    .int()
                    .min(1)
                    .max(10)
                    .optional()
                    .describe(
                      'For a record not yet created (no recordId), with a multi-file field: how many files the user ' +
                        'will upload, up to 10 (default 1). The answer carries that many fileIds.',
                    ),
                }
              : {}),
          },
        ),
        annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
      },
      async ({ objectName, recordId, field, attachments, ...rest }) => {
        // [#32747] Listed only where a link can name no record; validated by the listed schema.
        const count = (rest as { count?: number }).count;
        const bad = guard(objectName);
        if (bad) return codedErrorResult(bad);
        if ((field === undefined) === (attachments === undefined)) {
          return errorResult('Say where the upload lands: either field (a file field of the record) or attachments: true.');
        }
        // [#32747] count names the ids a link for a record not yet created answers.
        if (count !== undefined && recordId !== undefined) {
          return errorResult(
            'count is for a record not yet created (no recordId), whose file ids are answered up front. A link for ' +
              'an existing record\'s multi-file field takes up to 10 files without it.',
          );
        }
        if (recordId === undefined) {
          // [#32686] No record yet: a file field only, where the bridge serves it.
          if (field === undefined) {
            return errorResult(
              'An attachment needs its record: create the record first, then ask for a link with its recordId. ' +
                'For a file field of a record not yet created, name the field instead.',
            );
          }
          if (!newRecordLinkFn) return errorResult('recordId is required: name the record the upload lands on.');
          try {
            const link = await newRecordLinkFn(objectName, { field, ...(count !== undefined ? { count } : {}) });
            const several = link.fileIds.length > 1;
            return textResult({
              url: link.url,
              expiresAt: link.expiresAt,
              singleUse: true,
              objectName,
              field,
              fileIds: link.fileIds,
              instructions:
                'Give this link to the user to open in a browser where they are signed in to this deployment, and ' +
                (several
                  ? `pick all ${link.fileIds.length} files and send them together. `
                  : 'pick the file. ') +
                'It works only for them, once, until expiresAt. Once they have uploaded, create the ' +
                (several
                  ? `record with ${field} set to fileIds (all ${link.fileIds.length}). `
                  : `record with ${field} set to fileIds[0] (the array, for a multi-file field). `) +
                'Before the upload, that create is refused as an upload that never completed.',
            });
          } catch (err) {
            return errorResultWithCode(err);
          }
        }
        try {
          const target = field !== undefined ? { field } : { attachments: true as const };
          const link = await linkFn(objectName, recordId, target);
          return textResult({
            url: link.url,
            expiresAt: link.expiresAt,
            singleUse: true,
            objectName,
            recordId,
            ...(field !== undefined ? { field } : { attachments: true }),
            instructions:
              'Give this link to the user to open in a browser where they are signed in to this deployment, and ' +
              'pick the file (for a multi-file field, up to 10 files, sent together). It works only for them, ' +
              'once, until expiresAt.',
          });
        } catch (err) {
          return errorResultWithCode(err);
        }
      },
    );
  }

  return registered;
}

function messageOf(err: unknown): string {
  if (err instanceof Error) return err.message;
  if (err && typeof err === 'object' && 'message' in err) return String((err as any).message);
  return String(err);
}
