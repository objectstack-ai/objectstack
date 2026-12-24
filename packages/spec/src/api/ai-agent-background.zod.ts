// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { z } from 'zod';
import { lazySchema } from '../shared/lazy-schema';
import { requiredOneOf } from '../shared/refinement-projection';
import { ApiErrorSchema } from './contract.zod';
import { StandardErrorCode } from './errors.zod';
import { DispatcherErrorCode } from './dispatcher.zod';
import { AiAgentRunStatusSchema } from './ai-agent-run.zod';

/**
 * The background routes of a customer-built agent (ADR-0165 D3, D4 and D6,
 * card objectstack#40917): which AI service account a background run runs as,
 * the agent's background switch, and why the agent is not running in the
 * background, read and written from the agent's page in Studio.
 *
 * | Method | Path | Request | `data` on success |
 * |:--|:--|:--|:--|
 * | GET | `/api/v1/ai/agents/:agentName/background` | none | {@link AiAgentBackgroundSchema} |
 * | PUT | `/api/v1/ai/agents/:agentName/background` | {@link AiAgentBackgroundUpdateRequestSchema} | {@link AiAgentBackgroundSchema} |
 *
 * Both also take the run route's query, `AiAgentRunQuerySchema`.
 *
 * Like the run routes (`./ai-agent-run.zod.ts`), these describe the wire and
 * not a protocol this repository serves. The producer is cloud's AI service,
 * the host of the agent-run dispatcher (`AGENT_RUN_DISPATCHER_SERVICE`), which
 * keeps the binding and the switch: the binding is runtime data, never part of
 * the agent's definition (D4, "Which account is runtime data, not metadata").
 * Every success body is the platform envelope `{ success: true, data }`, and
 * each response schema here is the `data` payload. A failure body is
 * `{ success: false, error }` with `error` an {@link AiAgentBackgroundErrorSchema}.
 *
 * The framework door answers ahead of any handler, with no `details`
 * (`packages/runtime` `domains/ai.ts`): 401 UNAUTHENTICATED for a caller with
 * no session, 501 NOT_IMPLEMENTED when the deployment serves no AI, and 503
 * SERVICE_UNAVAILABLE before the AI routes are published. A deployment whose
 * AI service predates these routes answers 404 ROUTE_NOT_FOUND (the
 * dispatcher's code). The open edition registers no dispatcher and runs no
 * agent in the background (D3), so a client reads 501 and 404
 * ROUTE_NOT_FOUND as {@link AiAgentBackgroundNotRunningReasonSchema}'s
 * `not_configured`: the trigger saves and publishes, and nothing runs.
 *
 * **Who may call.** `GET` admits the callers the run routes admit (ADR-0164
 * D3: the `manage_metadata` capability); anyone else is refused 403
 * PERMISSION_DENIED. `PUT` admits an administrator of the agent's
 * organization only (D4: the binding is an organization administrator's
 * write), judged by the host on every call; anyone else, an author included,
 * is refused 403 PERMISSION_DENIED. `GET` answers `canChange`, the host's own
 * answer to whether this caller may `PUT`, so a client draws a read-only face
 * from it and derives no administrator predicate of its own.
 *
 * **Which agent a name means.** An agent's name is unique inside its package,
 * not across packages (ADR-0150 D3/D4), so both routes take the run routes'
 * optional `package`. The set is closed: another key, or an empty `package`, is
 * 400 VALIDATION_ERROR. Given, the name means the agent that package holds,
 * published or saved as a draft only: an unknown package, or one that holds no
 * agent of the name, is 404 RESOURCE_NOT_FOUND. Absent, the bare name resolves,
 * and a name two packages hold is refused 409 RESOURCE_CONFLICT with no
 * `details`, so the caller retries with `package`. The message names the holders
 * only to a caller who may author metadata, so a client shows it as it stands
 * and never matches on it.
 *
 * **One account and one switch for each agent name.** The host keeps one binding
 * and one switch for the agent's NAME, whichever package holds it. When two
 * packages hold an agent of the name, both agents share that one state:
 * `account` and `switch` read the same through either package, and a `PUT`
 * through one changes both, so a client that shows one of the two agents says
 * that a change applies to both. An agent that takes a name already held, as a
 * copied app's does, starts with the account and the switch the name has. The
 * rest of the answer is the addressed agent's own: `notRunningReason` reads its
 * trigger, its `active` and its activation switch, `writeBackAccess` its
 * `writeBack`, and `lastRun`, `runsLast24Hours` and `lastRefusal` its runs, as
 * its runs list does.
 *
 * **A binding grants nothing.** Binding an account adds no grant to it: a
 * background run reads and writes with the account's own grants (D4, "The
 * platform adds no grant").
 */

// ── The bound account ─────────────────────────────────────────────────────

/**
 * Whether the bound AI service account can run the agent now.
 *
 * - `ok`: it can.
 * - `suspended`: its ban is in force (ADR-0151 D6: suspension is the ban). The
 *   owner's membership ending suspends it too.
 * - `retired`: it has no membership (ADR-0151 D6). Terminal.
 * - `no_seat`: it holds no seat in the organization's plan. Host-only: a host
 *   without seats never answers it.
 */
export const AiAgentBackgroundAccountStateSchema = lazySchema(() => z.enum(['ok', 'suspended', 'retired', 'no_seat']));

/** The AI service account bound to the agent: the subject of its background runs (ADR-0165 D4). */
export const AiAgentBackgroundAccountSchema = lazySchema(() => z.object({
  id: z.string().describe('User id of the account (a sys_user row of kind agent, ADR-0151 D1)'),
  name: z.string().describe('The account\'s display name'),
  email: z.string().optional().describe('The account\'s address, when it has one a person would recognise'),
  owner: z.object({
    id: z.string().describe('User id of the accountable owner (ADR-0151 D1)'),
    name: z.string().optional().describe('Display name, when the store resolved one'),
  }).describe('The person accountable for the account. Accountability, not authority: the owner\'s grants never reach it'),
  permissionSets: z.array(z.object({
    name: z.string().describe('Permission set name'),
    label: z.string().optional().describe('Display label, when it has one'),
  })).describe('The permission sets assigned to the account, directly: what a background run may read and write'),
  state: AiAgentBackgroundAccountStateSchema.describe('Whether the account can run the agent now'),
}));

// ── The background switch ─────────────────────────────────────────────────

/**
 * The agent's background switch (ADR-0165 D3, "Two switches"). It stops
 * background runs only; the test panel runs either way, and slice 1's disable
 * switch, which stops every entry, is a separate stored value that neither
 * writes the other. A save made while it is off is not run later. A switch
 * that has never been changed is off (`enabled: false`, no `changedBy`): an
 * agent starts running in the background only when an administrator turns it
 * on.
 */
export const AiAgentBackgroundSwitchSchema = lazySchema(() => z.object({
  enabled: z.boolean().describe('true: background runs start when the trigger fires; false: none start'),
  changedBy: z.object({
    id: z.string().describe('User id of the administrator who last changed it'),
    name: z.string().optional().describe('Display name, when the store resolved one'),
  }).optional().describe('Who last changed it; absent while it has never been changed'),
  changedAt: z.string().optional().describe('When it was last changed (ISO 8601); absent while it has never been changed'),
}));

// ── Why it is not running ─────────────────────────────────────────────────

/**
 * Why the agent is not running in the background now: one reason, the first
 * that holds in this list's order. The order is the order in which an
 * administrator removes them: a reason earlier in the list is one that must be
 * fixed before a later one matters. Absent from the answer when the agent runs
 * in the background.
 *
 * - `not_configured`: the deployment registers no agent-run dispatcher, so no
 *   trigger is bound (D3). A client reads a 501 or 404 ROUTE_NOT_FOUND answer
 *   from these routes the same way.
 * - `free_plan`: the organization's plan runs no agent in the background.
 *   Host-only.
 * - `agent_disabled`: the disable switch for every customer agent is off
 *   (ADR-0164 point 4).
 * - `agent_inactive`: the published definition says `active: false` (D2).
 * - `no_trigger`: the published definition has no `trigger`, or the agent was
 *   never published (D1, D2: only a published definition's trigger is bound).
 * - `no_account`: no AI service account is bound (D4).
 * - `account_suspended`: the bound account is suspended.
 * - `account_retired`: the bound account is retired.
 * - `no_seat`: the bound account holds no seat. Host-only.
 * - `paused`: the background switch is off.
 *
 * Where a reason is also a skip reason (`AiAgentRunSkipReasonSchema`) it is
 * spelled the same way.
 */
export const AiAgentBackgroundNotRunningReasonSchema = lazySchema(() => z.enum([
  'not_configured',
  'free_plan',
  'agent_disabled',
  'agent_inactive',
  'no_trigger',
  'no_account',
  'account_suspended',
  'account_retired',
  'no_seat',
  'paused',
]));

/**
 * The most recent background run a bound of ADR-0165 D6 refused by the
 * chain's cap (`chain_cap`) or by the rate (`rate`). A refusal by bound 1
 * (`same_agent`) is never shown here: it is the guard at its ordinary work,
 * and it would hold the line for good (D6, "a refusal is shown in two
 * places"). Each refusal is also a `skipped` row in the runs list.
 */
export const AiAgentBackgroundRefusalSchema = lazySchema(() => z.object({
  bound: z.enum(['chain_cap', 'rate']).describe('chain_cap: the chain held the cap\'s number of runs; rate: the record\'s rate was reached'),
  at: z.string().describe('When it was refused (ISO 8601)'),
  runId: z.string().describe('Id of the skipped run the refusal is recorded as'),
  recordId: z.string().describe('The record whose save was refused'),
  chainRootRunId: z.string().optional().describe(
    'Id of the first run of the chain the save belonged to; present on chain_cap, and on rate when the save carried a chain',
  ),
}));

/**
 * Whether the bound account's own grants let a background run do the agent's
 * write-back: the host's check of the bound account against the object and
 * field of the published definition's `writeBack` (ADR-0165 D4, "The platform
 * adds no grant"). The platform grants nothing on a bind, so an account bound
 * without the grants would run, call the model, and fail every write-back;
 * this says so before the first run does. The reading is given whenever an
 * account is bound and the published definition has a `writeBack`, whether or
 * not it has a `trigger` yet: the grants can be fixed before the trigger is
 * published.
 *
 * - `ok`: the account holds the object-level read grant on the object and the
 *   edit grants on the object and the field.
 * - `cannot_read_object`: the account holds no read grant on the write-back
 *   object, so a run cannot read the record it was started for either.
 * - `cannot_edit_field`: the account can read the object but cannot edit the
 *   field, whether the object's edit grant or the field's is the one missing.
 *
 * The reading covers object and field grants only, never record-level access:
 * under `ok`, a record the account's sharing or row rules hide is still
 * skipped as `record_not_readable`, and a record it may read but not edit
 * still fails its write-back. It is a reading of the grants when the answer
 * was made, not a promise about a later run: a run still meets the grants it
 * finds, and a refused write-back is still a failed run in the runs list.
 *
 * The set is closed, so adding a value is a change a client sees: a console
 * that predates the value receives a reading it does not know. The console
 * ignores such a reading (it draws nothing) rather than refusing the answer.
 */
export const AiAgentBackgroundWriteBackAccessSchema = lazySchema(() => z.enum([
  'ok',
  'cannot_read_object',
  'cannot_edit_field',
]));

/** The latest background run of the agent, as the runs list records it. */
export const AiAgentBackgroundLastRunSchema = lazySchema(() => z.object({
  id: z.string().describe('Run id'),
  startedAt: z.string().describe('Start time (ISO 8601)'),
  status: AiAgentRunStatusSchema.describe('How it ended'),
}));

/**
 * Where the host's own pages for the things only it has live: the plan and
 * the seats. A client draws the button a `free_plan` or `no_seat` reason
 * offers only when its link is present.
 */
export const AiAgentBackgroundLinksSchema = lazySchema(() => z.object({
  plan: z.string().min(1).optional().describe('URL of the page where the organization\'s plan is seen and changed'),
  seats: z.string().min(1).optional().describe('URL of the page where the organization\'s seats are managed'),
}));

// ── GET / PUT /api/v1/ai/agents/:agentName/background ─────────────────────

/**
 * `GET /api/v1/ai/agents/:agentName/background`, and the answer to a `PUT`
 * that succeeded: the agent's background state as the host keeps it now.
 */
export const AiAgentBackgroundSchema = lazySchema(() => z.object({
  agentName: z.string().describe('The agent'),
  account: AiAgentBackgroundAccountSchema.nullable().describe('The bound AI service account; null while none is bound'),
  switch: AiAgentBackgroundSwitchSchema.describe('The background switch'),
  notRunningReason: AiAgentBackgroundNotRunningReasonSchema.optional().describe(
    'Why the agent is not running in the background now; absent when it is',
  ),
  lastRun: AiAgentBackgroundLastRunSchema.optional().describe('The latest background run; absent before the first'),
  runsLast24Hours: z.number().int().nonnegative().optional().describe(
    'How many background runs started in the last 24 hours, skipped runs not counted',
  ),
  lastRefusal: AiAgentBackgroundRefusalSchema.optional().describe(
    'The most recent refusal by the chain\'s cap or the rate; absent when there was none',
  ),
  writeBackAccess: AiAgentBackgroundWriteBackAccessSchema.optional().describe(
    'Whether the bound account\'s object and field grants let it read the object and edit the field of the published definition\'s writeBack (grants only, never record-level access); given whether or not a trigger is published; absent when the host did not check: no account is bound, the published definition has no writeBack, or the host predates the check',
  ),
  canChange: z.boolean().describe(
    'Whether this caller may PUT: the host\'s answer (an administrator of the agent\'s organization, ADR-0165 D4)',
  ),
  links: AiAgentBackgroundLinksSchema.optional().describe('The host\'s pages for its plan and seats, where it has them'),
}));

/**
 * `PUT /api/v1/ai/agents/:agentName/background`: bind an account, turn the
 * switch, or both, in one write. At least one member is required; the body is
 * strict, so a name outside it fails the parse and the producer answers 400
 * VALIDATION_ERROR. There is no unbind: a binding is replaced, and background
 * runs are stopped with the switch.
 */
export const AiAgentBackgroundUpdateRequestSchema = lazySchema(() => z.strictObject({
  accountId: z.string().min(1).optional().describe(
    'User id of the AI service account to bind: an account of kind agent in the agent\'s organization (ADR-0165 D4)',
  ),
  enabled: z.boolean().optional().describe('Turn the background switch on (true) or off (false)'),
}).refine(requiredOneOf(['accountId', 'enabled']), {
  message: 'at least one of accountId or enabled is required',
}));

// ── Refusals ──────────────────────────────────────────────────────────────

/**
 * The `error.code` vocabulary of the background routes: the handler's codes
 * and the framework door's (UNAUTHENTICATED, NOT_IMPLEMENTED,
 * SERVICE_UNAVAILABLE, and the dispatcher's ROUTE_NOT_FOUND for a service
 * that predates the routes). No code is registered for these routes; a
 * refusal is told apart by `details.reason`. An unknown agent or package, and a
 * platform agent (`ask`, `build`), answer 404 RESOURCE_NOT_FOUND with no reason,
 * and a name two packages hold, sent with no `package`, 409 RESOURCE_CONFLICT
 * with none. A limiter or gateway in front of the service can still answer a code outside
 * this set (RATE_LIMIT_EXCEEDED, TIMEOUT); a client shows any code it does not
 * know as a generic failure rather than refusing the body.
 */
export const AiAgentBackgroundErrorCodeSchema = lazySchema(() => z.union([StandardErrorCode.extract([
  'UNAUTHENTICATED',
  'PERMISSION_DENIED',
  'VALIDATION_ERROR',
  'RESOURCE_NOT_FOUND',
  'RESOURCE_CONFLICT',
  'INTERNAL_ERROR',
  'NOT_IMPLEMENTED',
  'SERVICE_UNAVAILABLE',
]), DispatcherErrorCode.extract(['ROUTE_NOT_FOUND'])]));

/**
 * `error.details.reason` on a `PUT` the host refused. Nothing is written when
 * a `PUT` is refused, neither half of a body that carried both.
 *
 * - `account_not_found` (404 RESOURCE_NOT_FOUND): no account with that id in
 *   the agent's organization. An account of another organization answers the
 *   same.
 * - `account_not_agent` (422 VALIDATION_ERROR): the id names a person, not an
 *   AI service account. A background run is an AI service account and only
 *   that (D4): no person is ever bound.
 * - `account_suspended` (409 RESOURCE_CONFLICT): the account is suspended.
 * - `account_retired` (409 RESOURCE_CONFLICT): the account is retired.
 * - `account_bound_elsewhere` (409 RESOURCE_CONFLICT): the account already
 *   serves another agent, on a host that holds each account to one agent (on
 *   cloud, the maintainer's ruling 「一个 agent 一个账号」, cloud ruling record
 *   7625466001). Binding the account this agent already has is not refused.
 *   `details.boundAgent` names the other agent only when the caller may read
 *   it: when this same caller would be admitted by `GET` on that agent's own
 *   background route (ADR-0164 D3), judged in the scope that agent lives in,
 *   not the scope of the agent being bound. Otherwise `boundAgent` is absent,
 *   and the host names the other agent nowhere else in the answer either:
 *   not in `message`, which a client may show as it stands. Host-only.
 * - `free_plan` (409 RESOURCE_CONFLICT): `enabled: true` on a plan that runs
 *   no agent in the background. Host-only.
 *
 * When more than one refusal holds, the first in this list's order is answered.
 */
export const AiAgentBackgroundRefusalReasonSchema = lazySchema(() => z.enum([
  'account_not_found',
  'account_not_agent',
  'account_suspended',
  'account_retired',
  'account_bound_elsewhere',
  'free_plan',
]));

/** The `error` of a background route failure. */
export const AiAgentBackgroundErrorSchema = lazySchema(() => ApiErrorSchema.extend({
  code: AiAgentBackgroundErrorCodeSchema.describe('Error code'),
  details: z.object({
    reason: AiAgentBackgroundRefusalReasonSchema.describe('The named refusal'),
    boundAgent: z.object({
      name: z.string().describe('The agent\'s machine name'),
      label: z.string().optional().describe('The agent\'s display label, when it has one'),
    }).optional().describe(
      'On account_bound_elsewhere: the agent the account already serves, present only when this caller would be admitted by GET on that agent\'s own background route, in the scope that agent lives in. When absent, the host names that agent nowhere in the answer, message included. Absent on every other reason',
    ),
  }).optional().describe('Present on a refusal with a named reason'),
}));

// ── Types ─────────────────────────────────────────────────────────────────

export type AiAgentBackgroundAccountState = z.input<typeof AiAgentBackgroundAccountStateSchema>;
export type AiAgentBackgroundAccount = z.input<typeof AiAgentBackgroundAccountSchema>;
export type AiAgentBackgroundSwitch = z.input<typeof AiAgentBackgroundSwitchSchema>;
export type AiAgentBackgroundNotRunningReason = z.input<typeof AiAgentBackgroundNotRunningReasonSchema>;
export type AiAgentBackgroundRefusal = z.input<typeof AiAgentBackgroundRefusalSchema>;
export type AiAgentBackgroundWriteBackAccess = z.input<typeof AiAgentBackgroundWriteBackAccessSchema>;
export type AiAgentBackgroundLastRun = z.input<typeof AiAgentBackgroundLastRunSchema>;
export type AiAgentBackgroundLinks = z.input<typeof AiAgentBackgroundLinksSchema>;
export type AiAgentBackground = z.input<typeof AiAgentBackgroundSchema>;
export type AiAgentBackgroundUpdateRequest = z.input<typeof AiAgentBackgroundUpdateRequestSchema>;
export type AiAgentBackgroundErrorCode = z.input<typeof AiAgentBackgroundErrorCodeSchema>;
export type AiAgentBackgroundRefusalReason = z.input<typeof AiAgentBackgroundRefusalReasonSchema>;
export type AiAgentBackgroundError = z.input<typeof AiAgentBackgroundErrorSchema>;
