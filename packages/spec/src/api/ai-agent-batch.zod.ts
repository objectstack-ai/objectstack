// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { z } from 'zod';
import { lazySchema } from '../shared/lazy-schema';
import { ApiErrorSchema } from './contract.zod';
import { StandardErrorCode } from './errors.zod';
import { DispatcherErrorCode } from './dispatcher.zod';
import {
  AiAgentRunFailureReasonSchema,
  AiAgentRunQuerySchema,
  AiAgentRunSkipReasonSchema,
  AiAgentRunStatusSchema,
} from './ai-agent-run.zod';
import { AiAgentBackgroundNotRunningReasonSchema } from './ai-agent-background.zod';

/**
 * The batch routes of a customer-built agent (objectstack#42990): an
 * administrator runs the agent over records that already exist, a picked set of
 * up to 500, one background run for each.
 *
 * | Method | Path | Request body | `data` on success |
 * |:--|:--|:--|:--|
 * | POST | `/api/v1/ai/agents/:agentName/batches/preview` | `AiAgentBatchRequestSchema` | {@link AiAgentBatchPreviewSchema} |
 * | POST | `/api/v1/ai/agents/:agentName/batches` | `AiAgentBatchRequestSchema` | {@link AiAgentBatchSchema} |
 * | GET  | `/api/v1/ai/agents/:agentName/batches` | none | {@link AiAgentBatchesResponseSchema} |
 * | GET  | `/api/v1/ai/agents/:agentName/batches/:batchId` | none | {@link AiAgentBatchSchema} |
 * | POST | `/api/v1/ai/agents/:agentName/batches/:batchId/stop` | none | {@link AiAgentBatchSchema} |
 *
 * Each of the five also takes the query `AiAgentBatchQuerySchema`.
 *
 * Like the run and background routes (`./ai-agent-run.zod.ts`,
 * `./ai-agent-background.zod.ts`), these describe the wire and not a protocol
 * this repository serves. The producer is cloud's AI service (cloud#6049, and
 * cloud#6146 for the `package` parameter).
 * Every success body is the platform envelope `{ success: true, data }`, and
 * each response schema here is the `data` payload. A failure body is
 * `{ success: false, error }` with `error` an {@link AiAgentBatchErrorSchema}.
 *
 * The framework door answers ahead of any handler, with no `details`
 * (`packages/runtime` `domains/ai.ts`): 401 UNAUTHENTICATED for a caller with
 * no session, 501 NOT_IMPLEMENTED when the deployment serves no AI, and 503
 * SERVICE_UNAVAILABLE before the AI routes are published. A deployment without
 * background runs, or whose AI service predates these routes, answers 404
 * ROUTE_NOT_FOUND (the dispatcher's code). A client offers no batch on either
 * answer, 501 or 404 ROUTE_NOT_FOUND.
 *
 * **Who may call.** An administrator of the agent's organization, on every one
 * of the five routes, judged by the host on every call; anyone else is refused
 * 403 PERMISSION_DENIED.
 *
 * **Which agent a name means.** An agent's name is unique inside its package,
 * not across packages (ADR-0150 D3/D4), so every one of the five routes takes
 * the run routes' optional `package`. Given, the preview, the start and the list
 * mean the agent that package holds: an unknown package, or one that holds no
 * agent of the name, is 404 RESOURCE_NOT_FOUND. The list, the read and the stop
 * then answer the batches started for that package's agent only, so a batch of
 * another package's agent is 404. Absent, the bare name resolves, and the
 * preview, the start and the list of a name two packages hold are refused 409
 * RESOURCE_CONFLICT with no `details`, so the caller retries with `package`. A
 * batch names its package in `packageId`.
 *
 * **One batch at a time for each agent name.** The holders of one name share its
 * account and its switch (`./ai-agent-background.zod.ts`), and their batches do
 * not overlap either: a start is refused `batch_running` while a batch of the
 * other package's agent runs, and that batch is not in this package's list.
 *
 * **A preview starts nothing.** It counts the picked records and estimates the
 * time, for the administrator to confirm.
 *
 * **A stop is not an undo.** It keeps the records not started yet from being
 * run. The run in flight makes no further model call, but an answer it already
 * has is still written, so one more record may be written after the stop, and the
 * counts of a stopped batch may change that once. What was written stays written.
 */

/** The most records one batch takes. */
const BATCH_MAX_RECORDS = 500;

// ── The query of the five routes ──────────────────────────────────────────

/**
 * The query of every batch route. The set is closed, as on the run route: the
 * schema is strict, so a name outside it, or an empty `package`, fails the parse
 * and the producer answers 400 VALIDATION_ERROR rather than dropping it.
 *
 * `package` is the run routes' parameter ({@link AiAgentRunQuerySchema}).
 */
export const AiAgentBatchQuerySchema = lazySchema(() => z.strictObject({
  package: AiAgentRunQuerySchema.shape.package.describe(
    'Id of the package that holds the agent. Given, the name resolves inside that package only, and an unknown '
    + 'package, or one that holds no agent of the name, is 404. Absent, the bare name resolves, and the preview, the '
    + 'start and the list of a name two packages hold are refused 409 RESOURCE_CONFLICT; retry with package',
  ),
}));

// ── POST …/batches/preview and POST …/batches ─────────────────────────────

/**
 * The body of `POST …/batches/preview` and of `POST …/batches`: the same
 * records are previewed and then started. The body is strict, so a name outside
 * it fails the parse and the producer answers 400 VALIDATION_ERROR rather than
 * dropping it.
 *
 * `object` is required although the agent's `writeBack` names it too: the
 * records were picked from an object, and a definition published since with
 * another one is refused (`object_mismatch`) instead of being run on ids that
 * mean something else.
 */
export const AiAgentBatchRequestSchema = lazySchema(() => z.strictObject({
  object: z.string().min(1).describe('Object the records were picked from: the object the agent\'s writeBack names'),
  recordIds: z.array(z.string().min(1)).min(1).max(BATCH_MAX_RECORDS).describe(
    'Ids of the records to run the agent on, 1 to 500 as sent; an id sent twice is one record',
  ),
}));

/**
 * `POST …/batches/preview`: the `data` payload. What a batch over these records
 * would do, for the administrator to confirm before it starts.
 *
 * `averageCreditsPerRun` is a measured average of past runs, not a quote. It is
 * absent when the host has none to give, which is never zero credits.
 */
export const AiAgentBatchPreviewSchema = lazySchema(() => z.object({
  object: z.string().describe('Object of the records'),
  total: z.number().int().nonnegative().describe('How many records, each id counted once'),
  notReadable: z.number().int().nonnegative().describe('How many of the records cannot be read'),
  fields: z.array(z.string()).min(1).describe('The writeBack fields a run writes'),
  overwrites: z.number().int().nonnegative().describe(
    'How many of the records already hold a value that would be replaced',
  ),
  timeEstimate: z.object({
    minSeconds: z.number().nonnegative().describe('Lower end of the estimate, in seconds'),
    maxSeconds: z.number().nonnegative().describe('Upper end of the estimate, in seconds'),
    sampledRuns: z.number().int().nonnegative().describe('How many past runs the estimate was measured on'),
  }).describe(
    'How long the runs would take. Records run one at a time for each agent and runs started by a record save go '
    + 'first, so a client shows it as a lower bound',
  ),
  averageCreditsPerRun: z.number().nonnegative().optional().describe(
    'AI credits a past run of this agent cost on average, a measurement and not a quote; absent when the host has none',
  ),
  expiresAfterSeconds: z.number().int().positive().describe(
    'How long after its start a batch keeps starting runs, in seconds; a record not started by then is skipped',
  ),
}));

// ── The batch ─────────────────────────────────────────────────────────────

/**
 * Where a batch is.
 *
 * - `running`: it has not ended.
 * - `completed`: every record has a run that ended, whatever its result. A batch
 *   the host ended early is here too, with `endReason`: the records left were
 *   written as skipped runs, so `remaining` is 0. Time running out is one such
 *   cause (`expired`).
 * - `stopped`: an administrator stopped it. The records not started have no run
 *   and stay in `remaining`.
 */
export const AiAgentBatchStatusSchema = lazySchema(() => z.enum(['running', 'completed', 'stopped']));

/**
 * Why a record of a batch failed or was skipped: the word the runs list uses,
 * {@link AiAgentRunSkipReasonSchema} for a skipped run and
 * {@link AiAgentRunFailureReasonSchema} for a failed one. Built from those two
 * sets, so a word added to either is a word here.
 */
export const AiAgentBatchProblemReasonSchema = lazySchema(() => z.enum([
  ...AiAgentRunSkipReasonSchema.options,
  ...AiAgentRunFailureReasonSchema.options,
]));

/** One record of a batch that failed or was skipped. Its run is in the runs list of the agent. */
export const AiAgentBatchProblemSchema = lazySchema(() => z.object({
  runId: z.string().describe('Id of the record\'s run, as the runs list holds it'),
  recordId: z.string().describe('The record'),
  status: AiAgentRunStatusSchema.extract(['failed', 'skipped']).describe('How its run ended'),
  reason: AiAgentBatchProblemReasonSchema.optional().describe(
    'Why, as one closed word a client shows in its own language; absent when the run recorded no word. The set grows '
    + 'with the run reasons, so a client drops a word it does not know and still shows the record',
  ),
}));

/**
 * One batch: the answer of the start, of the read and of the stop. A stop of a
 * batch that already ended answers it unchanged.
 *
 * The counts are records, one run each: `done + failed + skipped + remaining`
 * is `total`, and `running` is a part of `remaining`, not a fifth count.
 */
export const AiAgentBatchSchema = lazySchema(() => z.object({
  id: z.string().describe('Batch id: the :batchId of the read and stop routes'),
  agentName: z.string().describe('The agent that runs'),
  packageId: z.string().optional().describe(
    'Id of the package that holds the agent the batch was started for; absent when the agent is bound to no package, '
    + 'and on a batch started before the host recorded it',
  ),
  object: z.string().describe('Object of the records'),
  fields: z.array(z.string()).min(1).describe('The writeBack fields the runs write'),
  status: AiAgentBatchStatusSchema.describe('running, completed or stopped'),
  endReason: z.string().optional().describe(
    'The one cause for which the host ended a completed batch early, skipping every record left: a word of the skip '
    + 'reasons (not_configured, paused, no_account, budget_exhausted, agent_changed; expired when its time ran out). '
    + 'Absent on a batch that ran every record and on one a person stopped, which has stoppedBy. A client that does '
    + 'not know the word shows status alone',
  ),
  startedBy: z.object({
    id: z.string().describe('User id of the administrator who started it'),
    name: z.string().optional().describe('Display name, when the store resolved one'),
  }).optional().describe('Who started the batch; absent when the host has no starter on record'),
  startedAt: z.string().describe('Start time (ISO 8601)'),
  expiresAt: z.string().describe(
    'When the batch stops starting runs (ISO 8601); a record not started by then is skipped, unless an administrator '
    + 'stopped the batch before',
  ),
  endedAt: z.string().optional().describe('End time (ISO 8601); absent while running'),
  stoppedBy: z.object({
    id: z.string().describe('User id of the administrator who stopped it'),
    name: z.string().optional().describe('Display name, when the store resolved one'),
  }).optional().describe('Who stopped the batch; absent when no one did'),
  total: z.number().int().nonnegative().describe(
    'How many records the batch holds, each id counted once; the sum of done, failed, skipped and remaining',
  ),
  done: z.number().int().nonnegative().describe('How many records the agent ran on with success'),
  failed: z.number().int().nonnegative().describe('How many records\' runs failed'),
  skipped: z.number().int().nonnegative().describe(
    'How many records were skipped: a check said no before the model was called, or the host ended the batch before '
    + 'their turn',
  ),
  remaining: z.number().int().nonnegative().describe(
    'How many records have no ended run, the running one among them; after a stop, the ones not started, which never '
    + 'will be, and the one that was running until it ends',
  ),
  running: z.number().int().nonnegative().describe(
    'How many of the remaining records are being run now; may stay above 0 for a moment after a stop',
  ),
  problems: z.array(AiAgentBatchProblemSchema).optional().describe(
    'The records that failed or were skipped, each with its reason; never on a batch of the list',
  ),
}));

/**
 * `GET …/batches`: the `data` payload. The latest batches of the agent, at most
 * 20, each without its `problems`; the read of one batch carries them. The number
 * is not enforced here: a host that lists more must not fail an older client.
 */
export const AiAgentBatchesResponseSchema = lazySchema(() => z.object({
  batches: z.array(AiAgentBatchSchema.omit({ problems: true })).describe(
    'The latest batches of this agent, at most 20, without problems',
  ),
}));

// ── Refusals ──────────────────────────────────────────────────────────────

/**
 * The `error.code` vocabulary of the batch routes: the handler's codes and the
 * framework door's (UNAUTHENTICATED, NOT_IMPLEMENTED, SERVICE_UNAVAILABLE, and
 * the dispatcher's ROUTE_NOT_FOUND). No code is registered for these routes; a
 * refusal of the agent's state is told apart by `details.reason`. An unknown
 * agent, package or batch answers 404 RESOURCE_NOT_FOUND. A failure outside
 * the handler's own refusals (INTERNAL_ERROR), or of a limiter or gateway in
 * front of the service (RATE_LIMIT_EXCEEDED, TIMEOUT), carries a code outside
 * this set; a client shows any code it does not know as a generic failure
 * rather than refusing the body.
 */
export const AiAgentBatchErrorCodeSchema = lazySchema(() => z.union([StandardErrorCode.extract([
  'VALIDATION_ERROR',
  'UNAUTHENTICATED',
  'PERMISSION_DENIED',
  'RESOURCE_NOT_FOUND',
  'RESOURCE_CONFLICT',
  'NOT_IMPLEMENTED',
  'SERVICE_UNAVAILABLE',
]), DispatcherErrorCode.extract(['ROUTE_NOT_FOUND'])]));

/**
 * `error.details.reason` on a 409 RESOURCE_CONFLICT: the agent cannot run a
 * batch as it is now.
 *
 * - `not_published`: the agent has no published definition, the only one a
 *   background run executes.
 * - `no_write_back`: the published definition declares no `writeBack`.
 * - `object_mismatch`: the `object` of the request is not the object the
 *   published definition's `writeBack` names.
 * - `batch_running`: a batch of an agent of this name is still running, this
 *   package's or another's.
 *
 * The other words are {@link AiAgentBackgroundNotRunningReasonSchema}'s, why the
 * agent does not run in the background at all, less `no_trigger`: a batch needs
 * no `trigger`, so an agent without one can still run a batch. Built from that
 * set, so a word added there is a word here.
 */
export const AiAgentBatchRefusalReasonSchema = lazySchema(() => z.enum([
  'not_published',
  'no_write_back',
  'object_mismatch',
  'batch_running',
  ...AiAgentBackgroundNotRunningReasonSchema.exclude(['no_trigger']).options,
]));

/** The `error` of a batch route failure. */
export const AiAgentBatchErrorSchema = lazySchema(() => ApiErrorSchema.extend({
  code: AiAgentBatchErrorCodeSchema.describe('Error code'),
  details: z.object({
    reason: AiAgentBatchRefusalReasonSchema.describe('The named refusal'),
  }).optional().describe('Present on a refusal with a named reason'),
}));

// ── Types ─────────────────────────────────────────────────────────────────

export type AiAgentBatchQuery = z.input<typeof AiAgentBatchQuerySchema>;
export type AiAgentBatchRequest = z.input<typeof AiAgentBatchRequestSchema>;
export type AiAgentBatchPreview = z.input<typeof AiAgentBatchPreviewSchema>;
export type AiAgentBatchStatus = z.input<typeof AiAgentBatchStatusSchema>;
export type AiAgentBatchProblemReason = z.input<typeof AiAgentBatchProblemReasonSchema>;
export type AiAgentBatchProblem = z.input<typeof AiAgentBatchProblemSchema>;
export type AiAgentBatch = z.input<typeof AiAgentBatchSchema>;
export type AiAgentBatchesResponse = z.input<typeof AiAgentBatchesResponseSchema>;
export type AiAgentBatchErrorCode = z.input<typeof AiAgentBatchErrorCodeSchema>;
export type AiAgentBatchRefusalReason = z.input<typeof AiAgentBatchRefusalReasonSchema>;
export type AiAgentBatchError = z.input<typeof AiAgentBatchErrorSchema>;
