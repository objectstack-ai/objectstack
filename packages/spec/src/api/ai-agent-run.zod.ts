// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { z } from 'zod';
import { lazySchema } from '../shared/lazy-schema';
import { ApiErrorSchema } from './contract.zod';
import { StandardErrorCode } from './errors.zod';
import { DispatcherErrorCode } from './dispatcher.zod';

/**
 * The run routes of a customer-built agent (ADR-0164 D4 and D6, card #40905):
 * an administrator runs the agent on one record from the test panel on the
 * agent's page in Studio, and reads the agent's past runs beside it.
 *
 * | Method | Path | Request | `data` on success |
 * |:--|:--|:--|:--|
 * | POST | `/api/v1/ai/agents/:agentName/run`  | {@link AiAgentRunQuerySchema} (query), {@link AiAgentRunRequestSchema} (body) | {@link AiAgentRunResponseSchema} |
 * | GET  | `/api/v1/ai/agents/:agentName/runs` | {@link AiAgentRunsQuerySchema} (query) | {@link AiAgentRunsResponseSchema} |
 * | GET  | `/api/v1/ai/agents/:agentName/web-search` | none | {@link AiAgentWebSearchAvailabilitySchema} |
 *
 * Like the other `/api/v1/ai/**` shapes, these describe the wire and not a
 * protocol this repository serves. The producer is cloud's AI service
 * (cloud#5687 for the run, cloud#5688 for the write-back and the run store).
 * Every success body is the platform envelope `{ success: true, data }`, and
 * each response schema here is the `data` payload. A failure body is
 * `{ success: false, error }` with `error` an {@link AiAgentRunErrorSchema}, or,
 * on a host that meters AI by a weekly allowance, its allowance refusal
 * ({@link makeAiAgentRunErrorSchema}: 429, the host's registered code).
 *
 * The framework door answers ahead of any handler, with no `details`
 * (`packages/runtime` `domains/ai.ts`): 401 UNAUTHENTICATED for a caller with
 * no session, 501 NOT_IMPLEMENTED when the deployment serves no AI (the open
 * edition's default; the test panel says so in words, ADR-0078), and 503
 * SERVICE_UNAVAILABLE before the AI routes are published. A deployment whose
 * AI service predates these routes answers 404 ROUTE_NOT_FOUND (the
 * dispatcher's code), which the panel reads the same way as 501.
 *
 * **Who may call.** All three routes are for the people who may author the agent
 * (ADR-0164 D3: the `manage_metadata` capability). Anyone else is refused 403
 * PERMISSION_DENIED. A run acts as the person who called it (ADR-0164 D5): their
 * grants decide every read and the write, and the agent holds none of its own.
 *
 * **One answer for every run that started.** A run that reached the model is
 * answered 200 with its record, {@link AiAgentRunSchema}, whether it succeeded
 * or failed; a refused write is a failed run (ADR-0164 D6). A request refused
 * before the model was called is answered with an error, and with a named
 * reason where {@link AiAgentRunRefusalReasonSchema} names one; it costs nothing.
 *
 * **Which agent a name means.** An agent's name is unique inside its package,
 * not across packages (ADR-0150 D3/D4), so the run and runs routes take an
 * optional `package` query parameter, the package id, as the other ADR-0150
 * doors do (`agent/:name?package=PKG` on the activation door). Given, the
 * name resolves inside that package only: an unknown package, or a package
 * that holds no agent of the name, is 404. Absent, the bare name resolves as
 * before, and a name two packages hold is refused 409, so the caller retries
 * with `package` (objectstack#42502; the producer side is cloud#5793).
 */

/**
 * The `package` query parameter of the run and runs routes (ADR-0150 D3/D4).
 * Shared by {@link AiAgentRunQuerySchema} and {@link AiAgentRunsQuerySchema}
 * so the two routes resolve a name the same way.
 */
const agentPackageParam = () => z.string().min(1).optional().describe(
  'Id of the package that holds the agent. Given, the name resolves inside that package only: an unknown '
  + 'package, or one that holds no agent of the name, is 404. Absent, the bare name resolves, and a name two '
  + 'packages hold is refused 409 RESOURCE_CONFLICT; retry with package',
);

// ── Which definition a run executes ───────────────────────────────────────

/**
 * Which definition of the agent a run executes (ADR-0164 point 2, ruling
 * 7636681861: a draft can be tried, preview only). That a draft run reads the
 * saved draft and never a definition sent in the request (F1), and that the
 * record marks which one ran (F4), follow the decision thread's reading
 * 7643814747 on card #40905.
 *
 * - `published`: the definition last published. The only one a run that writes
 *   executes, so every write points at a definition History holds.
 * - `draft`: the draft the metadata door holds for this agent, as last saved.
 *   The route reads it from the server; a request never carries a definition of
 *   its own, so what was run is what the draft store holds, and unsaved edits in
 *   a form are not part of it. A draft run is always preview only.
 */
export const AiAgentRunVersionSchema = lazySchema(() => z.enum(['published', 'draft']));

// ── POST /api/v1/ai/agents/:agentName/run ─────────────────────────────────

/**
 * The message a draft run with `dryRun: false` is refused with (400
 * VALIDATION_ERROR, no `details.reason`). Exported so the producer and the
 * panel name the rule in the same words: the union's top-level issue does not
 * carry it, so a producer sends this const rather than the parse issue's text.
 */
export const AGENT_DRAFT_RUN_WRITES_MESSAGE =
  'A draft run is preview only: set dryRun to true, or publish the draft and run the published version to write';

/**
 * `POST /api/v1/ai/agents/:agentName/run`. Runs the agent once, synchronously,
 * on one record of the object its `writeBack` names; the call returns when the
 * run has ended.
 *
 * `dryRun` is required, not defaulted: whether a run writes to a real record is
 * never left to a default (ADR-0164, Consequences: the switch's state has to be
 * hard to miss). The body is one of two shapes, so the rule that a draft run
 * never writes is in the published JSON Schema too, not only in the parse:
 * a run of the published definition takes either value of `dryRun`; a run of
 * the draft takes `dryRun: true` and nothing else.
 */
export const AiAgentRunRequestSchema = lazySchema(() => z.union([
  z.object({
    recordId: z.string().min(1).describe(
      'Id of the record to run on: a record of the object the agent\'s writeBack names, read as the caller',
    ),
    dryRun: z.boolean().describe(
      'true: preview only. The model is called and the reply returned; nothing is written. false: the reply is '
      + 'written into the writeBack field of the record',
    ),
    version: z.literal('published').optional().describe('Run the published definition (absent reads as published)'),
  }),
  z.object({
    recordId: z.string().min(1).describe(
      'Id of the record to run on: a record of the object the agent\'s writeBack names, read as the caller',
    ),
    dryRun: z.literal(true, { error: AGENT_DRAFT_RUN_WRITES_MESSAGE }).describe(
      'Always true: a draft run is preview only',
    ),
    version: z.literal('draft').describe('Run the saved draft, preview only'),
  }),
]));

/**
 * `POST /api/v1/ai/agents/:agentName/run` query. The parameter set is closed:
 * the schema is strict, so a name outside it fails the parse and the producer
 * answers 400 VALIDATION_ERROR rather than dropping it. `package` picks the
 * agent when two packages hold its name (see the module's notes on which
 * agent a name means); the body ({@link AiAgentRunRequestSchema}) is unchanged.
 */
export const AiAgentRunQuerySchema = lazySchema(() => z.strictObject({
  package: agentPackageParam(),
}));

// ── The run record ────────────────────────────────────────────────────────

/**
 * How a run ended. `skipped` is a background run the host recorded and never
 * started (ADR-0165 D3 and D6): its record met the trigger or is one of a
 * batch, a check said no, and the model was not called;
 * {@link AiAgentRunSkipReasonSchema} says which check.
 */
export const AiAgentRunStatusSchema = lazySchema(() => z.enum(['running', 'succeeded', 'failed', 'skipped']).describe(
  'running: not ended yet (a list read while it runs); succeeded: the model answered and, unless preview only, '
  + 'the reply was written; failed: the model call or the write failed, see error; skipped: a background run '
  + 'a check stopped before the model was called, see skipReason',
));

/**
 * What started a run (ADR-0165, objectstack#40917, objectstack#42990).
 *
 * - `test_panel`: a person, from the test panel on the agent's page (ADR-0164
 *   D4). The only kind a producer that predates background runs records, so an
 *   absent `trigger` on a run is a test-panel run.
 * - `record_create` / `record_update`: the agent's `trigger` (ADR-0165 D1),
 *   after a record of its write-back object was created or updated. The save
 *   the dispatch message reports (`AgentRunDispatchEvent`), never `write`.
 *   These two are the runs a record save starts.
 * - `batch`: an administrator, over existing records (the batch routes,
 *   `./ai-agent-batch.zod.ts`): one run for each record of the batch. A
 *   background run like the two above, and no save started it.
 */
export const AiAgentRunTriggerSchema = lazySchema(() => z.enum(['test_panel', 'record_create', 'record_update', 'batch']));

/**
 * Why a background run was skipped (ADR-0165 D3, "The cases a skipped run can
 * name"; the list and its spelling are this contract's). A skipped run called
 * no model and costs nothing. The host records one at the start of a run when
 * a check it owes says no, in place of a run when the record-change trigger
 * hands it a refusal (`IAgentRunDispatcher.refuse`), and for each record left
 * when it ends a batch early.
 *
 * The cases the decision names:
 *
 * - `no_account`: no AI service account is bound to the agent (D4).
 * - `account_suspended`: the bound account's ban is in force (ADR-0151 D6).
 * - `account_retired`: the bound account has no membership (ADR-0151 D6).
 * - `agent_disabled`: the disable switch for every customer agent is off
 *   (ADR-0164 point 4); it stops every entry.
 * - `agent_inactive`: the published definition says `active: false`.
 * - `agent_changed`: the agent is gone, or, on a run a save started, its
 *   published definition no longer has that trigger.
 * - `paused`: the agent's background switch is off (D3, "Two switches"); the
 *   test panel still runs. A save made while it was off is not replayed.
 * - `record_not_readable`: the record is gone, or the account may not read it.
 *
 * Checks a host MAY make when a queued run starts (objectstack#41708). They
 * are not in D3's start-of-run list, which D2's single judgment of the
 * condition in the hook leaves complete; only a host that makes one records
 * its word:
 *
 * - `condition_not_met`: the trigger's `condition` no longer holds on the
 *   record when the run starts (the record changed after the save that handed
 *   it over, or the published condition changed). Judged again only when the
 *   condition does not read `previous`: a run that starts later has no
 *   `previous`, so a condition that reads it is not judged again.
 * - `field_locked`: the write-back field is read-only on that record when the
 *   run starts (`readonly`, or `readonlyWhen`: a lock, a closed record), so the
 *   write would be refused; the model is not called.
 * - `expired`: the run was not started within the host's window after its
 *   save, or after its batch started (a queue backlog, a host restart or a
 *   sleep). The window is the host's.
 *   An agent republished without the trigger is `agent_changed`, not this.
 *
 * The three bounds of D6, as `AgentRunRefusalBound` spells the first two:
 *
 * - `same_agent`: the write's chain names this agent as its nearest run (bound 1).
 * - `chain_cap`: the write's chain already holds `AGENT_CHAIN_MAX_RUNS` runs (bound 2).
 * - `rate`: this agent's runs on this record reached the rate (bound 3, the host's).
 *
 * The host's own (only a host that has the plan, seat, budget, limit, cap or search
 * service in question records them):
 *
 * - `free_plan`: the organization's plan runs no agent in the background.
 * - `no_seat`: the bound account holds no seat.
 * - `budget_exhausted`: the organization's AI budget is spent.
 * - `agent_credit_limit`: this agent has used the credits an administrator
 *   allows it in the current billing period. Not `budget_exhausted`, which is
 *   the organization's, nor `agent_run_cap`, which counts runs.
 * - `agent_run_cap`: the host's cap on one agent's background runs across
 *   records, in a window, is reached. The window and the number are the
 *   host's. Not `rate`, which is D6's bound 3 on one record.
 * - `web_search_unavailable`: the agent asks for web search and the host
 *   cannot provide it for this run. Why (no provider, a setting off, a model
 *   without it) is the host's. The background-run spelling of the same
 *   condition the run route refuses a test-panel run with
 *   (`AiAgentRunRefusalReasonSchema`, objectstack#41736).
 * - `check_unavailable`: a store or a quota the host must read could not be
 *   read, so the host failed closed (D3).
 * - `not_configured`: the deployment does not serve this agent's background
 *   runs. The word `AiAgentBackgroundNotRunningReasonSchema` has for the same
 *   cause, and the one a batch it ends early carries as its `endReason`.
 */
export const AiAgentRunSkipReasonSchema = lazySchema(() => z.enum([
  'no_account',
  'account_suspended',
  'account_retired',
  'agent_disabled',
  'agent_inactive',
  'agent_changed',
  'paused',
  'record_not_readable',
  'condition_not_met',
  'field_locked',
  'expired',
  'same_agent',
  'chain_cap',
  'rate',
  'free_plan',
  'no_seat',
  'budget_exhausted',
  'agent_credit_limit',
  'agent_run_cap',
  'web_search_unavailable',
  'check_unavailable',
  'not_configured',
]));

/**
 * Why a run failed, as one closed word (objectstack#42135). The panel shows a
 * failed run's reason in the reader's language from this word, the way it
 * shows a skip word ({@link AiAgentRunSkipReasonSchema}); `error.message`
 * stays the English sentence, and is what a reader shows when the word is
 * absent (a producer that predates it) or unknown to it (a newer host).
 *
 * `error.code` cannot be that key: a producer writes one code for several
 * sentences (`PERMISSION_DENIED`, `SERVICE_UNAVAILABLE`), and a write-back
 * refusal passes the engine's own code through. One word per sentence the
 * hosted producer writes today (read on cloud main `d83fbaf`, objectstack#41619
 * comment 7879941165).
 *
 * The run stopped before the agent answered:
 *
 * - `limit_exceeded`: the run reached its time or token limit.
 * - `rounds_exhausted`: the run used all its rounds.
 * - `tool_repeat`: the run kept repeating the same tool call.
 * - `no_progress`: the run stopped making progress.
 * - `output_truncated`: the model's output was cut off.
 * - `guardrail_refused`: one of the agent's guardrails stopped the run.
 * - `credit_exhausted`: the AI allowance ran out during the run.
 * - `stopped`: the run was stopped before it finished.
 * - `empty_reply`: the model answered with no text.
 * - `write_back_answer_invalid`: the model's final answer was not one JSON
 *   object or did not fit the agent's `writeBack` target (its keys, a value's
 *   type, a number's bounds, a select's options or the `allowedValues` it
 *   lists), so nothing was written (`writeBack` is `none`). Which value, and why, is only in `error.message`.
 * - `not_answered`: the run ended without the agent's answer, for a reason the
 *   host does not name.
 * - `skill_unresolved`: a skill the agent uses could not be used, so the run did
 *   not start. Which skill, and why, is only in `error.message`.
 *
 * The model call. The four words that say how the model provider answered
 * (objectstack#42608) name what a customer who brings their own model key can
 * act on; they are declared ahead of the hosted producer that writes them
 * (cloud#6039), and a producer that cannot tell a failure apart writes
 * `model_failed`:
 *
 * - `allowance_uncounted`: the AI allowance could not be counted, so the model
 *   was not called.
 * - `model_key_invalid`: the model provider refused the key (401, 403): the
 *   key is invalid, expired or revoked, or it has no permission for the model.
 * - `model_rate_limited`: the model provider refused the call for its rate
 *   limit or its quota (429). Providers answer both with the one status, so the
 *   word covers a call made too fast and a quota that is used up.
 * - `model_payment_required`: the model provider refused the call until the
 *   account behind the key is paid for (402).
 * - `model_unavailable`: the model service could not be reached or did not
 *   answer (5xx, a dropped connection, a timeout).
 * - `model_failed`: the model call failed for a reason none of the words above
 *   names; the fallback for a model failure.
 *
 * The write of the reply (`writeBack` is `refused`):
 *
 * - `record_changed`: the record changed while the agent ran; the reply was not
 *   written over the newer edit.
 * - `record_gone`: the record could no longer be found.
 * - `field_read_only`: the field is read-only on the record (a lock, a closed
 *   record).
 * - `no_edit_permission`: the person who ran it may not edit the field on the
 *   record (a test-panel run).
 * - `account_no_edit_permission`: the agent's AI service account may not edit
 *   the field on the record (a background run).
 * - `validation_refused`: a validation rule of the record refused the reply.
 * - `write_refused`: the record refused the write for another reason.
 *
 * A background run, checked again before its write or closed by the host:
 *
 * - `account_lost`: the AI service account was suspended or retired while the
 *   run ran.
 * - `account_unreadable`: the AI service account could not be checked again.
 * - `turned_off`: the agent or its background runs were turned off while the
 *   run ran.
 * - `gate_unreadable`: whether the agent may still run in the background could
 *   not be read.
 * - `run_unrecorded`: the run could not record how it ended, so it was closed as
 *   failed.
 * - `interrupted_twice`: a restart of its environment interrupted the run a
 *   second time, so it was not run again.
 * - `not_resumed`: the run was interrupted and could not be queued again in
 *   time.
 */
export const AiAgentRunFailureReasonSchema = lazySchema(() => z.enum([
  'limit_exceeded',
  'rounds_exhausted',
  'tool_repeat',
  'no_progress',
  'output_truncated',
  'guardrail_refused',
  'credit_exhausted',
  'stopped',
  'empty_reply',
  'write_back_answer_invalid',
  'not_answered',
  'skill_unresolved',
  'allowance_uncounted',
  'model_key_invalid',
  'model_rate_limited',
  'model_payment_required',
  'model_unavailable',
  'model_failed',
  'record_changed',
  'record_gone',
  'field_read_only',
  'no_edit_permission',
  'account_no_edit_permission',
  'validation_refused',
  'write_refused',
  'account_lost',
  'account_unreadable',
  'turned_off',
  'gate_unreadable',
  'run_unrecorded',
  'interrupted_twice',
  'not_resumed',
]));

/**
 * What a run did to the record (ADR-0164 D6 and its Note of 2026-12-16: a run
 * writes the declared fields of one record in one write, or nothing).
 *
 * - `written`: the answer was written into the `writeBack` fields.
 * - `preview`: preview only (`dryRun: true`); nothing was meant to be written.
 * - `refused`: the write was refused (field permission, validation, a hook);
 *   the record is unchanged and the run is `failed`.
 * - `none`: the run ended before a write was tried (the model call failed, or
 *   the run was skipped).
 */
export const AiAgentRunWriteOutcomeSchema = lazySchema(() => z.enum(['written', 'preview', 'refused', 'none']));

/**
 * One run of an agent, as the run route answers it and as the runs list holds
 * it (ADR-0164 D6: every run is recorded, a preview included).
 *
 * It names who ran which agent on which record, when, how it ended and whether
 * it wrote. It carries **no reply and no record content** (ADR-0164 point 7: a
 * run record is not a second read path); the reply is read in the field it was
 * written to, under that field's permissions, and only the run route's own
 * answer hands it to the person who ran it.
 *
 * A background run (ADR-0165) is recorded the same way: `trigger` says which
 * save started it, or that a batch did, `startedBy` is the agent's AI service account (D4), and a
 * run a check stopped is `skipped` with its `skipReason`. `chainRootRunId`
 * names the first run of the agent chain the run belongs to (D6), so a reader
 * can open the chain a refusal by a bound belongs to.
 */
export const AiAgentRunSchema = lazySchema(() => z.object({
  id: z.string().describe('Run id: the performedBy.runId its write carries'),
  agentName: z.string().describe('The agent that ran'),
  version: AiAgentRunVersionSchema.describe('Which definition ran: the published one, or the saved draft'),
  definitionVersion: z.string().optional().describe(
    'Which published definition ran, as the history of the agent numbers it; absent for a draft run',
  ),
  object: z.string().describe('Object of the record the run was given (the writeBack object at run time)'),
  recordId: z.string().describe('The record the run was given'),
  field: z.string().describe(
    'The writeBack field at run time: where a write goes, or went; the first of fields when the target names '
    + 'several. Every run has one: an agent that declares no writeBack is refused before it runs '
    + '(agent_has_no_write_back)',
  ),
  fields: z.array(z.string()).min(1).optional().describe(
    'Every writeBack field at run time, in the order the definition names them (agentWriteBackTargets); field is '
    + 'the first. Absent on a run recorded before several fields, and on a producer that does not stamp it: read '
    + 'it as [field] then',
  ),
  trigger: AiAgentRunTriggerSchema.optional().describe(
    'What started the run: test_panel (a person, from the test panel), record_create or record_update (the '
    + 'agent\'s trigger, in the background), batch (an administrator over existing records, in the background). '
    + 'Absent reads as test_panel: a producer that predates background runs records no other kind',
  ),
  startedBy: z.object({
    id: z.string().describe(
      'User id of the run\'s subject, the subject of every read and of the write: the person who ran it from the '
      + 'test panel, or the agent\'s AI service account for a background run',
    ),
    name: z.string().optional().describe('Display name, when the store resolved one'),
  }).optional().describe(
    'Who ran it. Absent until the account was entered: a queued run (listed as running), and a run skipped '
    + 'before the entrance (no_account among them)',
  ),
  startedAt: z.string().describe('Start time (ISO 8601)'),
  endedAt: z.string().optional().describe('End time (ISO 8601); absent while running'),
  durationMs: z.number().int().nonnegative().optional().describe('Wall time of the run in milliseconds'),
  status: AiAgentRunStatusSchema,
  dryRun: z.boolean().describe('Whether the run was preview only'),
  writeBack: AiAgentRunWriteOutcomeSchema.describe('What the run did to the record'),
  error: z.object({
    code: z.string().describe('Error code of the failure, as the failing step answered it'),
    message: z.string().max(500).describe(
      'Why the run failed, in words the panel shows. A sentence that holds no field value and no reply text '
      + '(ADR-0164 point 7): a failing step\'s own message can quote record content, so it is never copied here '
      + 'verbatim. At most 500 characters',
    ),
    reason: AiAgentRunFailureReasonSchema.optional().describe(
      'Why the run failed, as one closed word a reader shows in its own language. Absent on a run recorded '
      + 'before the word, and on a producer that does not stamp one; a reader shows message then, and also for '
      + 'a word it does not know',
    ),
  }).optional().describe('Present when status is failed'),
  skipReason: AiAgentRunSkipReasonSchema.optional().describe('Why the run was skipped; present when status is skipped'),
  chainRootRunId: z.string().optional().describe(
    'Id of the first run of the agent chain this run belongs to (ADR-0165 D6); its own id on a run that started '
    + 'a chain. Absent on a run recorded before chains, and on a test-panel run whose producer does not stamp one',
  ),
  webSearches: z.number().int().nonnegative().optional().describe(
    'How many web searches the model provider ran for this run (the agent\'s webSearch). A count only: the '
    + 'queries and the results are never recorded (ADR-0164 point 7). Absent on a run recorded before the count, '
    + 'and on a producer that does not stamp one',
  ),
  promptTokens: z.number().int().nonnegative().optional().describe(
    'Prompt tokens the run consumed, summed over every model call of the run; stamped by the producer (the AI '
    + 'service) when the run ends. Absent means not recorded (a run recorded before the count, a producer that '
    + 'does not stamp one, or a provider that reported no usage), never zero: a reader shows it as not measured',
  ),
  completionTokens: z.number().int().nonnegative().optional().describe(
    'Completion tokens the run generated, summed over every model call of the run; stamped by the producer (the '
    + 'AI service) when the run ends. Absent means not recorded, never zero: a reader shows it as not measured',
  ),
  totalTokens: z.number().int().nonnegative().optional().describe(
    'Total tokens of the run (prompt plus completion), summed over every model call of the run; stamped by the '
    + 'producer (the AI service) when the run ends. Absent means not recorded, never zero: a reader shows it as '
    + 'not measured',
  ),
  creditsUsed: z.number().nonnegative().optional().describe(
    'AI credits the run cost, in the credit unit the usage reading serves (credits.usedThisMonth: 1 credit = '
    + '$0.001, to three decimals; a unit of account, not a token count); stamped by the producer (the AI service) '
    + 'when the run ends. Absent means not recorded (a run recorded before the cost, or a producer that does not '
    + 'stamp one), never zero: a reader shows it as not measured',
  ),
}));

/**
 * One value a run answered for one write-back field: text for a `text`,
 * `textarea` or `markdown` field and for a select (the option's stored
 * value), a number for a `number` field, `true` or `false` for a `boolean`.
 */
export const AiAgentRunFieldValueSchema = lazySchema(() => z.union([z.string(), z.number(), z.boolean()]));

/**
 * `POST /api/v1/ai/agents/:agentName/run` — the `data` payload of a run that
 * started. `reply` is the model's answer and `values` the value it gave each
 * write-back field (ADR-0164 D6, the Note of 2026-12-16), both returned to the
 * person who ran it and to nobody else: the runs list never carries them, and
 * the run store keeps neither (ADR-0164 point 7).
 */
export const AiAgentRunResponseSchema = lazySchema(() => z.object({
  run: AiAgentRunSchema.describe('The run, as recorded'),
  reply: z.string().optional().describe('The model\'s reply; absent when the model call failed'),
  values: z.record(z.string(), AiAgentRunFieldValueSchema).optional().describe(
    'The value the model gave each write-back field, by field name: what a run that writes writes, and what a '
    + 'preview would have written. Returned to the person who ran it only, and never stored. Absent when the model '
    + 'call failed, and on a producer that answers reply only',
  ),
}));

// ── GET /api/v1/ai/agents/:agentName/runs ─────────────────────────────────

/**
 * Which runs the `trigger` filter of the runs list keeps: `background` the
 * runs the agent's trigger started (`record_create` and `record_update`),
 * `test_panel` the runs a person started from the test panel (an absent
 * `trigger` included), `batch` the runs of a batch (`batch`). The three keep
 * no run in common: `background` leaves a batch's runs out although they run
 * in the background too, so its meaning is the one it had before `batch`.
 */
export const AiAgentRunsTriggerFilterSchema = lazySchema(() => z.enum(['background', 'test_panel', 'batch']));

/**
 * `GET /api/v1/ai/agents/:agentName/runs` query. Newest first. The parameter
 * set is closed: the schema is strict, so a name outside it fails the parse
 * and the producer answers 400 VALIDATION_ERROR rather than dropping it.
 *
 * The filters are the producer's, applied before paging, so a page is the
 * newest runs that match and `nextCursor` pages through matches only: a filter
 * never narrows only the rows a client has already loaded. Filters combine
 * with AND.
 *
 * `package` is not a filter: it picks which agent the path's name means when
 * two packages hold it, and the list is that agent's runs only.
 */
export const AiAgentRunsQuerySchema = lazySchema(() => z.strictObject({
  package: agentPackageParam(),
  limit: z.coerce.number().int().min(1).max(100).optional().describe('Page size, 1 to 100 (the producer\'s default when absent)'),
  cursor: z.string().optional().describe('The nextCursor of the previous page'),
  trigger: AiAgentRunsTriggerFilterSchema.optional().describe(
    'Keep the runs a record save started (background: record_create, record_update), test-panel runs, or batch runs only',
  ),
  status: AiAgentRunStatusSchema.optional().describe('Keep runs with this status only (e.g. skipped, failed)'),
  writeBack: AiAgentRunWriteOutcomeSchema.optional().describe('Keep runs with this write outcome only (e.g. written)'),
  chainRootRunId: z.string().min(1).optional().describe(
    'Keep this agent\'s runs in the agent chain this run started (ADR-0165 D6): the runs whose chainRootRunId is it',
  ),
}));

/** `GET /api/v1/ai/agents/:agentName/runs` — the `data` payload. */
export const AiAgentRunsResponseSchema = lazySchema(() => z.object({
  runs: z.array(AiAgentRunSchema).describe('Runs of this agent, newest first'),
  nextCursor: z.string().optional().describe('Cursor of the next page; absent on the last page'),
}));

// ── GET /api/v1/ai/agents/:agentName/web-search ───────────────────────────

/**
 * Why a run of the agent cannot search the web in this environment: the
 * `cause` of {@link AiAgentWebSearchAvailabilitySchema} when it is not
 * available. The refusal of a run that asks for web search here names no cause
 * (its reason is always `web_search_unavailable`); this read is where the
 * cause is told, so the test panel can say which fix applies before the run.
 *
 * - `setting_off`: web search is switched off in this environment's AI
 *   settings. The fix is the Setup switch.
 * - `setting_unreadable`: whether this environment allows web search could
 *   not be read, so the host answers as if it does not (fail closed). Trying
 *   again may answer differently.
 * - `provider_unsupported`: the model a run of this agent would use belongs
 *   to a provider that offers no web search here, or to no model this
 *   environment can call. The fix is another model.
 *
 * The set is closed: a cause outside it fails the parse, so a host that adds
 * one is a change every reader sees.
 */
export const AiAgentWebSearchUnavailableCauseSchema = lazySchema(() => z.enum([
  'setting_off',
  'setting_unreadable',
  'provider_unsupported',
]));

/**
 * `GET /api/v1/ai/agents/:agentName/web-search` — the `data` payload: whether
 * a run of this agent can search the web in this environment, and why not. A
 * read only: it runs nothing and spends nothing. The producer is cloud's AI
 * service (objectstack-ai/cloud#5791); the open edition does not serve it, and
 * a client reads its 501 or 404 ROUTE_NOT_FOUND answer as AI not configured
 * here, the same as the run routes'.
 *
 * `asks` and `available` are separate answers. `asks` is whether the agent's
 * published definition sets `webSearch`. It is false whenever there is no
 * published definition to read that from: the agent was never published, its
 * published record no longer parses, or no agent has that name (answered 200,
 * not 404). `available` is this environment's answer for the model a run of
 * the agent would use, whether or not the agent asks, so a client can also say
 * what turning web search on would do. A run of an agent that asks while it is
 * not available is refused before the model is called
 * (`AiAgentRunRefusalReasonSchema`'s `web_search_unavailable`).
 *
 * The body is one of two shapes. The host answers nothing else when available,
 * and both `cause` and `message` when not. The published JSON Schema states
 * this exactly (each shape closes its keys). Parsing here enforces the second
 * half and the shape of every answered key; like the other response schemas in
 * this file it does not refuse an unknown key, it drops it. The answer names
 * no model.
 *
 * `message` is the host's English sentence for the cause, written for a run
 * that was refused ("…so the run was refused"). That wording is wrong before a
 * run and when `asks` is false, which is when the test panel reads this. So the
 * panel words its own line from `cause`, and `message` is for logs and as a
 * fallback.
 *
 * Who may call: the callers the run routes admit (ADR-0164 D3: the
 * `manage_metadata` capability); anyone else is refused 403 PERMISSION_DENIED.
 * A platform agent (`ask`, `build`) answers 404 RESOURCE_NOT_FOUND. Failures
 * use the run routes' `error` ({@link AiAgentRunErrorSchema}).
 */
export const AiAgentWebSearchAvailabilitySchema = lazySchema(() => z.union([
  z.object({
    asks: z.boolean().describe(
      'Whether the agent\'s published definition sets webSearch; false when there is none to read: never published, a published record that no longer parses, or no agent of that name',
    ),
    available: z.literal(true).describe('A run of this agent can search the web in this environment'),
  }),
  z.object({
    asks: z.boolean().describe(
      'Whether the agent\'s published definition sets webSearch; false when there is none to read: never published, a published record that no longer parses, or no agent of that name',
    ),
    available: z.literal(false).describe('A run of this agent cannot search the web in this environment'),
    cause: AiAgentWebSearchUnavailableCauseSchema.describe('Why not: which fix applies'),
    message: z.string().min(1).describe(
      'The host\'s English sentence for the cause, worded for a refused run; for logs and as a fallback. A client words its own line from cause instead. It names no model',
    ),
  }),
]));

// ── Refusals ──────────────────────────────────────────────────────────────

/**
 * The `error.code` vocabulary of the run routes: the handler's codes and the
 * framework door's (UNAUTHENTICATED, NOT_IMPLEMENTED, SERVICE_UNAVAILABLE, and
 * the dispatcher's ROUTE_NOT_FOUND for a service that predates the routes). No
 * code is registered for these routes; a refusal is told apart by
 * `details.reason`. A limiter or gateway in front of the service can still
 * answer a code outside this set (RATE_LIMIT_EXCEEDED, TIMEOUT); a client
 * shows any code it does not know as a generic failure rather than refusing
 * the body. A host's allowance refusal carries a code from the host's own
 * ledger, outside this set: {@link makeAiAgentRunErrorSchema} reads it.
 */
export const AiAgentRunErrorCodeSchema = lazySchema(() => z.union([StandardErrorCode.extract([
  'UNAUTHENTICATED',
  'PERMISSION_DENIED',
  'VALIDATION_ERROR',
  'RESOURCE_NOT_FOUND',
  'RECORD_NOT_FOUND',
  'RESOURCE_CONFLICT',
  'QUOTA_EXCEEDED',
  'INTERNAL_ERROR',
  'NOT_IMPLEMENTED',
  'SERVICE_UNAVAILABLE',
]), DispatcherErrorCode.extract(['ROUTE_NOT_FOUND'])]));

/**
 * `error.details.reason` on a run refused before the model was called. The
 * draft reasons answer the questions ADR-0164 point 2 leaves to this contract
 * (the decision thread's reading 7643814747 on card #40905: `draft_not_found`
 * follows from F1, the other two are F2 and F3);
 * `agent_disabled` is point 4's switch and `record_not_of_write_back_object` is
 * D6's target.
 *
 * - `agent_disabled` (409 RESOURCE_CONFLICT): the agent is switched off
 *   (ADR-0164 point 4, card #41034). Refused from every entry.
 * - `draft_not_found` (404 RESOURCE_NOT_FOUND): `version: 'draft'` and the agent
 *   has no saved draft.
 * - `draft_skill_unresolved` (422 VALIDATION_ERROR): the draft names a skill the
 *   runtime cannot resolve; `details.skills` lists them. The model is not called
 *   with a partial skill set (ADR-0078).
 * - `draft_outside_bounds` (422 VALIDATION_ERROR): the draft declares what
 *   publish refuses on a customer agent (ADR-0164 D1: a reserved name,
 *   `surface: 'build'`, a skill that is not an `ask`-surface skill);
 *   `details.violations` says which, in the publish door's words. The retired
 *   `access` / `permissions` are no bounds: the agent schema refuses them.
 *   A draft run is held to every bound a published agent is
 *   (F3 of reading 7643814747: by the purpose of ruling 7637148428, not its
 *   letter, since a draft run is none of the three doors it names).
 * - `agent_has_no_write_back` (409 RESOURCE_CONFLICT): the definition the run
 *   executes (the published one, or the saved draft) declares no `writeBack`.
 *   Refused for a preview-only run too: a test run is always of the whole
 *   agent, and the panel asks the administrator to set a write-back field first
 *   (F6 of card #40905, ruling 7652931504).
 * - `record_not_of_write_back_object` (422 VALIDATION_ERROR): the record is not
 *   a record of the `writeBack` object.
 * - `web_search_unavailable` (409 RESOURCE_CONFLICT): the definition the run
 *   executes sets `webSearch`, and this environment cannot give the run a web
 *   search: the deployment's AI settings do not allow it, or the model resolves
 *   to a provider without one (objectstack-ai/cloud#5791). Refused rather than
 *   run without search, which would write an answer that was never checked
 *   against the web.
 *
 * A record the caller cannot read answers 404 RECORD_NOT_FOUND, with no reason,
 * the same as a record that does not exist. A `published` run of an agent never
 * published answers 404 RESOURCE_NOT_FOUND with no reason, as an unknown agent
 * does. When more than one refusal holds, the first in this list's order is
 * answered.
 */
export const AiAgentRunRefusalReasonSchema = lazySchema(() => z.enum([
  'agent_disabled',
  'draft_not_found',
  'draft_skill_unresolved',
  'draft_outside_bounds',
  'agent_has_no_write_back',
  'record_not_of_write_back_object',
  'web_search_unavailable',
]));

/** The `error` of a run route failure. */
export const AiAgentRunErrorSchema = lazySchema(() => ApiErrorSchema.extend({
  code: AiAgentRunErrorCodeSchema.describe('Error code'),
  details: z.object({
    reason: AiAgentRunRefusalReasonSchema.describe('The named refusal'),
    skills: z.array(z.string()).optional().describe('On draft_skill_unresolved: the skill names that did not resolve'),
    violations: z.array(z.string()).optional().describe('On draft_outside_bounds: each bound the draft breaks, in the publish door\'s words'),
  }).optional().describe('Present on a refusal with a named reason'),
}));

/**
 * `error.details` of a run refused because the caller's AI allowance for the
 * week is spent (objectstack#41765): the same details the host's chat answers
 * for the same reading, so a person hears one refusal for one spent week
 * whether they asked in chat or ran an agent from the test panel. The answer is
 * 429 with a code the host registers in its own error-code ledger
 * ({@link makeAiAgentRunErrorSchema}), and `error.message` is the host's
 * sentence in the host's language.
 *
 * - `messageEn`: the same sentence in English.
 * - `upgrade`: the next step is upgrading the plan.
 * - `topUp`: a credit pack lifts the week, so buying one continues now.
 * - `resetsTonight`: whether the allowance resets at tonight's calendar
 *   boundary. Kept for chat's readers; a weekly window says when in `resetsAt`.
 * - `resetsAt`: the moment the allowance frees up by itself (ISO 8601, UTC,
 *   `Z`). Buying a credit pack (`topUp`) or upgrading (`upgrade`) can free it
 *   sooner; a refusal with neither has waiting as its only exit.
 *
 * No `reason`: the code names the refusal, and a `details` that carries neither
 * a named reason nor these fields is refused by every run error schema.
 */
export const AiAgentRunAllowanceDetailsSchema = lazySchema(() => z.object({
  messageEn: z.string().min(1).describe('The refusal sentence in English (error.message is the host\'s own language)'),
  upgrade: z.boolean().optional().describe('true: the next step is upgrading the plan'),
  topUp: z.boolean().optional().describe('true: a credit pack lifts the week, so buying one continues now'),
  resetsTonight: z.boolean().optional().describe(
    'Whether the allowance resets at tonight\'s calendar boundary; a weekly window says when in resetsAt',
  ),
  resetsAt: z.string().datetime().describe(
    'The moment the allowance frees up by itself (ISO 8601, UTC, Z); topUp or upgrade can free it sooner',
  ),
}));

/**
 * The run routes' `error` with a host's allowance refusal beside the named
 * ones: {@link AiAgentRunErrorSchema}, or a failure whose `code` is one of
 * `allowanceCodes` and whose `details` is {@link AiAgentRunAllowanceDetailsSchema}.
 *
 * ```ts
 * const HostRunError = makeAiAgentRunErrorSchema(['ACME_ALLOWANCE_EXHAUSTED'] as const);
 * HostRunError.safeParse(body.error);   // the run contract plus the host's allowance refusal, one verdict
 * ```
 *
 * Why a factory and not the host's codes written here: the allowance codes are
 * the host's, registered in the host's own ledger (`makeApiErrorSchema`'s
 * federated ledger, ADR-0112), and the host's commercial vocabulary does not
 * belong in this contract. The set stays closed: the caller names its codes, a
 * code neither in {@link AiAgentRunErrorCodeSchema} nor named here still fails
 * the parse, and a named code is accepted only with the allowance details. The
 * allowance codes are not synonyms of `QUOTA_EXCEEDED`, whose next step is to
 * try later (ADR-0112); pass only codes the host's ledger registers.
 *
 * A caller code that is empty, not SCREAMING_SNAKE_CASE, already a run-contract
 * code ({@link AiAgentRunErrorCodeSchema}) or a `StandardErrorCode` throws here,
 * at construction: such a code would let the allowance details ride on a code
 * that already means something else (`QUOTA_EXCEEDED`, ADR-0112).
 *
 * `AiAgentRunErrorSchema` itself is unchanged: this is additive.
 */
export function makeAiAgentRunErrorSchema<const TCodes extends readonly [string, ...string[]]>(allowanceCodes: TCodes) {
  const codes = [...allowanceCodes] as [string, ...string[]];
  for (const code of codes) {
    if (!/^[A-Z][A-Z0-9_]*$/.test(code)) {
      throw new TypeError(`makeAiAgentRunErrorSchema: allowance code ${JSON.stringify(code)} is not SCREAMING_SNAKE_CASE`);
    }
    if (AiAgentRunErrorCodeSchema.safeParse(code).success || StandardErrorCode.safeParse(code).success) {
      throw new TypeError(
        `makeAiAgentRunErrorSchema: allowance code ${code} is already a run-contract or standard error code; pass the host's own ledger code`,
      );
    }
  }
  return z.union([
    AiAgentRunErrorSchema,
    ApiErrorSchema.extend({
      code: (z.enum(codes) as unknown as z.ZodType<TCodes[number], TCodes[number]>)
        .describe('The host\'s allowance code, as its error-code ledger registers it'),
      details: AiAgentRunAllowanceDetailsSchema.describe('The allowance refusal: the host\'s chat details for a spent week'),
    }),
  ]);
}

// ── Types ─────────────────────────────────────────────────────────────────

export type AiAgentRunVersion = z.input<typeof AiAgentRunVersionSchema>;
export type AiAgentRunQuery = z.input<typeof AiAgentRunQuerySchema>;
export type AiAgentRunRequest = z.input<typeof AiAgentRunRequestSchema>;
export type AiAgentRunStatus = z.input<typeof AiAgentRunStatusSchema>;
export type AiAgentRunTrigger = z.input<typeof AiAgentRunTriggerSchema>;
export type AiAgentRunSkipReason = z.input<typeof AiAgentRunSkipReasonSchema>;
export type AiAgentRunFailureReason = z.input<typeof AiAgentRunFailureReasonSchema>;
export type AiAgentRunsTriggerFilter = z.input<typeof AiAgentRunsTriggerFilterSchema>;
export type AiAgentRunWriteOutcome = z.input<typeof AiAgentRunWriteOutcomeSchema>;
export type AiAgentRun = z.input<typeof AiAgentRunSchema>;
export type AiAgentRunFieldValue = z.input<typeof AiAgentRunFieldValueSchema>;
export type AiAgentRunResponse = z.input<typeof AiAgentRunResponseSchema>;
export type AiAgentRunsQuery = z.input<typeof AiAgentRunsQuerySchema>;
export type AiAgentRunsQueryParsed = z.infer<typeof AiAgentRunsQuerySchema>;
export type AiAgentRunsResponse = z.input<typeof AiAgentRunsResponseSchema>;
export type AiAgentRunErrorCode = z.input<typeof AiAgentRunErrorCodeSchema>;
export type AiAgentRunRefusalReason = z.input<typeof AiAgentRunRefusalReasonSchema>;
export type AiAgentRunError = z.input<typeof AiAgentRunErrorSchema>;
export type AiAgentRunAllowanceDetails = z.input<typeof AiAgentRunAllowanceDetailsSchema>;
export type AiAgentWebSearchUnavailableCause = z.input<typeof AiAgentWebSearchUnavailableCauseSchema>;
export type AiAgentWebSearchAvailability = z.input<typeof AiAgentWebSearchAvailabilitySchema>;
/** A host's allowance refusal of a run: the allowance arm of {@link makeAiAgentRunErrorSchema}. */
export type AiAgentRunAllowanceError<TCode extends string = string> =
  Omit<z.input<typeof ApiErrorSchema>, 'code' | 'details'> & { code: TCode; details: AiAgentRunAllowanceDetails };
