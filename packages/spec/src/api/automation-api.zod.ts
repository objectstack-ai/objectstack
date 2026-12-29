// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import { z } from 'zod';
import { BaseResponseSchema } from './contract.zod';
import { ErrorCode } from './error-code-ledger.zod';
import { FlowSchema } from '../automation/flow.zod';
import { ExecutionLogSchema, ExecutionStatus, FlowRefusedWritesSchema, FlowRunSummarySchema } from '../automation/execution.zod';
import { DroppedFieldsEventSchema } from '../data/data-engine.zod';
import { FieldErrorSchema } from './errors.zod';

/**
 * Automation API Protocol
 *
 * Defines REST CRUD endpoint schemas for managing automation flows,
 * triggering executions, and querying execution history.
 *
 * Base path: /api/v1/automation
 *
 * The wire paths the platform serves: the dispatcher mounts this door at its
 * `prefix` (default `/api/v1`, the one `objectstack serve` uses) plus
 * `/automation`. A drift pin in `@objectstack/runtime`
 * (`automation-api-contract-mounts.test.ts`) holds every `path` in
 * {@link AutomationApiContracts} to that mount table.
 *
 * The flow LIST is not on this door. Flows are metadata (ADR-0106), and the
 * governed read of them is `GET /api/v1/meta/flow` (`client.meta.getItems`);
 * the former `GET /api/v1/automation` list route, its request/response schemas
 * and `client.automation.list` are retired (ADR-0087 semantic entry
 * `automation-flow-list-route-retired`).
 *
 * The toggle door switches PACKAGED flows only: a flow a code package ships.
 * It records the installation's choice in the packaged-metadata activation
 * ledger (ADR-0126 §7.2). A flow authored in the deployment is not switched
 * there. Its switch is its own `status`: `'obsolete'` disarms it and
 * `'active'` arms it, published with the complete definition through
 * `PUT /api/v1/automation/:name`. The toggle door refuses such a flow with
 * 409 `RESOURCE_CONFLICT`, names that switch, and changes nothing. It refuses
 * the same way a switch ON of a packaged flow whose own `status` disables it
 * (`'obsolete'` / `'invalid'`): the ledger row alone would leave the flow off
 * while the caller read it as on, so it answers 409 `RESOURCE_CONFLICT`,
 * names publishing the definition `'active'`, and writes nothing. A switch
 * OFF of such a flow is accepted and records the choice.
 *
 * @example Endpoints
 * ```
 * GET    /api/v1/automation/:name                — Get flow
 * POST   /api/v1/automation                      — Create flow
 * PUT    /api/v1/automation/:name                — Update flow
 * DELETE /api/v1/automation/:name                — Delete flow
 * POST   /api/v1/automation/:name/trigger        — Trigger flow execution
 * POST   /api/v1/automation/:name/toggle         — Enable/disable a packaged flow
 * POST   /api/v1/automation/:name/clone          — Copy a flow, switched off, into a package
 * GET    /api/v1/automation/:name/runs           — List execution runs
 * GET    /api/v1/automation/:name/runs/:runId    — Get single execution run
 * POST   /api/v1/automation/_record-starts       — Flows a proposed record update would start
 * POST   /api/v1/automation/_source-trial        — Test one read of a connector source
 * ```
 */

// ==========================================
// 1. Path Parameters
// ==========================================

/**
 * Path parameters for flow-level operations.
 */
import { lazySchema } from '../shared/lazy-schema';
import { retiredKey } from '../shared/retired-key';
export const AutomationFlowPathParamsSchema = lazySchema(() => z.object({
  name: z.string().describe('Flow machine name (snake_case)'),
}));
export type AutomationFlowPathParams = z.input<typeof AutomationFlowPathParamsSchema>;

/**
 * Path parameters for run-level operations.
 */
export const AutomationRunPathParamsSchema = lazySchema(() => AutomationFlowPathParamsSchema.extend({
  runId: z.string().describe('Execution run ID'),
}));
export type AutomationRunPathParams = z.input<typeof AutomationRunPathParamsSchema>;

// ==========================================
// 2. List Flows — RETIRED (#19543, door ④)
// ==========================================
//
// `ListFlowsRequestSchema`, `ListFlowsResponseSchema` and `FlowSummarySchema`
// were removed with the `GET /api/v1/automation` list route (maintainer
// ruling: 「退役，统一走 /meta/flow」). The route read none of its declared
// request (`status` / `type` / `limit` / `cursor`) and answered bare flow
// names with a literal `hasMore: false` where the response declared
// `FlowSummary[]` and a `nextCursor`, and it had zero callers in this
// repository, objectui and cloud. Flows are metadata (ADR-0106): the list is
// `GET /api/v1/meta/flow`. Registered as whole-def removals in
// `RETIRED_DEFS_BY_MAJOR[18]` and as the D3 semantic entry
// `automation-flow-list-route-retired`. The section number stays vacant so the
// sections below keep the numbers other files cite.

// ==========================================
// 3. Get Flow (GET /api/v1/automation/:name)
// ==========================================

/**
 * Request parameters for getting a single flow.
 */
export const GetFlowRequestSchema = lazySchema(() => AutomationFlowPathParamsSchema);
export type GetFlowRequest = z.input<typeof GetFlowRequestSchema>;

/**
 * Response for the get flow endpoint.
 */
export const GetFlowResponseSchema = lazySchema(() => BaseResponseSchema.extend({
  data: FlowSchema.describe('Full flow definition'),
}));
export type GetFlowResponse = z.input<typeof GetFlowResponseSchema>;
/** Post-parse shape of {@link GetFlowResponse} — defaults applied, transforms run (ADR-0122). */
export type GetFlowResponseParsed = z.infer<typeof GetFlowResponseSchema>;

// ==========================================
// 4. Create Flow — RETIRED (#38174)
// ==========================================
//
// `POST /api/v1/automation` and its `CreateFlowRequestSchema` /
// `CreateFlowResponseSchema` are retired (ruling 7234518908, Q-g C): a new flow
// belongs to a package (ADR-0070 D1), and the kernel refuses a package-less
// create. A flow is created by `PUT /api/v1/meta/flow/:name?package=PKG`,
// which registers and arms it in the same boot.

// ==========================================
// 5. Update Flow (PUT /api/v1/automation/:name)
// ==========================================

/**
 * Request body for updating an existing flow.
 *
 * `definition` is the COMPLETE flow definition (#12206, inherited item ②):
 * the engine's `registerFlow` runs `FlowSchema.parse` on it, so a partial
 * body (e.g. a bare `{ label }`) is a 400 against a real server — the old
 * `.partial()` here declared a partial-update capability nothing implements.
 * A real partial-update capability would be its own feature card.
 *
 * @example PUT /api/v1/automation/approval_flow
 * { name: 'approval_flow', definition: { name: 'approval_flow', label: 'Approval Flow', type: 'autolaunched', nodes: [...], edges: [...] } }
 */
export const UpdateFlowRequestSchema = lazySchema(() => AutomationFlowPathParamsSchema.extend({
  definition: FlowSchema.describe('Complete flow definition to store — the engine requires a full flow; partial update is not implemented'),
}));
export type UpdateFlowRequest = z.input<typeof UpdateFlowRequestSchema>;
/** Post-parse shape of {@link UpdateFlowRequest} — defaults applied, transforms run (ADR-0122). */
export type UpdateFlowRequestParsed = z.infer<typeof UpdateFlowRequestSchema>;

/**
 * Response after updating a flow.
 *
 * `data` is the CANONICALIZED flow the engine stored (#12206, Option A):
 * `FlowSchema.parse` output with schema defaults materialized (`version`,
 * `status`, `runAs`, per-edge `type`/`isDefault`) and `edge.condition`
 * strings lowered to their `{dialect, source}` envelopes — the same shape
 * `GET /api/v1/automation/:name` answers. Unlike the old echo, it always
 * carries `name`.
 */
export const UpdateFlowResponseSchema = lazySchema(() => BaseResponseSchema.extend({
  data: FlowSchema.describe('The updated flow, canonicalized — the parsed shape the engine stored, identical to what a subsequent GET answers'),
}));
export type UpdateFlowResponse = z.input<typeof UpdateFlowResponseSchema>;
/** Post-parse shape of {@link UpdateFlowResponse} — defaults applied, transforms run (ADR-0122). */
export type UpdateFlowResponseParsed = z.infer<typeof UpdateFlowResponseSchema>;

// ==========================================
// 6. Delete Flow (DELETE /api/v1/automation/:name)
// ==========================================

/**
 * Request parameters for deleting a flow.
 */
export const DeleteFlowRequestSchema = lazySchema(() => AutomationFlowPathParamsSchema);
export type DeleteFlowRequest = z.input<typeof DeleteFlowRequestSchema>;

/**
 * Response after deleting a flow.
 */
export const DeleteFlowResponseSchema = lazySchema(() => BaseResponseSchema.extend({
  data: z.object({
    name: z.string().describe('Name of the deleted flow'),
    deleted: z.boolean().describe('Whether the flow was deleted'),
  }),
}));
export type DeleteFlowResponse = z.input<typeof DeleteFlowResponseSchema>;
/** Post-parse shape of {@link DeleteFlowResponse} — defaults applied, transforms run (ADR-0122). */
export type DeleteFlowResponseParsed = z.infer<typeof DeleteFlowResponseSchema>;

// ==========================================
// 7. Trigger Flow (POST /api/v1/automation/:name/trigger)
// ==========================================

/**
 * Request body for triggering a flow execution.
 *
 * @example POST /api/v1/automation/approval_flow/trigger
 * { record: { id: 'rec-1' }, object: 'account', event: 'on_create' }
 */
export const TriggerFlowRequestSchema = lazySchema(() => AutomationFlowPathParamsSchema.extend({
  record: z.record(z.string(), z.unknown()).optional()
    .describe('Record that triggered the automation'),
  object: z.string().optional()
    .describe('Object name the record belongs to'),
  event: z.string().optional()
    .describe('Trigger event type'),
  userId: z.string().optional()
    .describe('User who triggered the automation'),
  params: z.record(z.string(), z.unknown()).optional()
    .describe('Additional contextual data'),
}));
export type TriggerFlowRequest = z.input<typeof TriggerFlowRequestSchema>;

/**
 * One input field rendered by a paused `screen` node, as the trigger route
 * serves it — the wire spelling of `ScreenFieldSpec`
 * (`contracts/automation-service.ts`), which is THE name for this shape: a
 * second exported name here would be the permanent synonym ADR-0122 D3
 * forbids and a new dual-source export, so this stays module-local (the
 * `cubeMetaMemberShape` treatment, `analytics.zod.ts`).
 * `automation-api.zod.test.ts` binds the two at compile time.
 */
const screenFieldSpecShape = () => z.object({
  name: z.string(),
  label: z.string().optional(),
  type: z.string().optional()
    .describe('Widget hint (text/select/boolean/number/date/...); the client maps it to a field widget'),
  required: z.boolean().optional(),
  options: z.array(z.object({
    value: z.unknown(),
    label: z.string(),
  })).optional().describe('Closed-enum options for select-style fields'),
  defaultValue: z.unknown().optional(),
  placeholder: z.string().optional(),
  min: z.number().optional()
    .describe('Minimum accepted value (numeric fields). Applied by the client at the input and enforced server-side on resume'),
  max: z.number().optional()
    .describe('Maximum accepted value (numeric fields). Applied by the client at the input and enforced server-side on resume'),
  inlineHelpText: z.string().optional()
    .describe('Help text rendered under the input. Unlike `placeholder`, it survives the user typing'),
  reference: z.string().optional()
    .describe("Object whose records a `type: 'lookup'` field picks from. Absent = no picker target to resolve"),
  visibleWhen: z.string().optional().describe(
    'Conditional-visibility predicate, evaluated by the CLIENT against the '
    + 'screen\'s live collected values - bare CEL over the screen\'s own field '
    + 'names. Omit = always visible. A hidden field is not collected, so its '
    + '`required` never fires.',
  ),
});

/**
 * The wire spelling of `ScreenProgressSpec` (`contracts/automation-service.ts`,
 * #26657), module-local for the reason on {@link screenFieldSpecShape}.
 */
const screenProgressSpecShape = () => z.object({
  nextScreen: z.enum(['none', 'possible', 'certain']).describe(
    'Whether another screen can follow this one: `none` = no path reaches one (the last step, '
    + '"Submit"); `certain` = every path pauses on one first ("Next"); `possible` = a branch, a '
    + 'pause that serves no screen or a subflow decides, and the engine does not guess ("Next")',
  ),
  step: z.number().int().min(1).optional().describe(
    '1-based position among the run\'s screens; present only when every path from the start '
    + 'pauses on the same number of screens before this one',
  ),
  stepCount: z.number().int().min(1).optional().describe(
    'Screens the run pauses on in all, this one included; present only alongside `step`, when '
    + 'every path through this screen has the same count. A runner draws a counter only from it',
  ),
});

/**
 * The screen a paused `screen` node wants the client to render — the wire
 * spelling of `ScreenSpec` (`contracts/automation-service.ts`), module-local
 * for the reason on {@link screenFieldSpecShape}.
 */
const screenSpecShape = () => z.object({
  nodeId: z.string()
    .describe('The screen node\'s id (correlates the resume back to this pause point)'),
  visitId: z.string().optional().describe(
    'This one showing of the screen: two screens with the same `nodeId` differ in it. Send it back '
    + 'as `screenVisitId` with the answer. Absent on a run paused before the engine made one',
  ),
  title: z.string().optional(),
  description: z.string().optional(),
  fields: z.array(screenFieldSpecShape()),
  kind: z.enum(['fields', 'object-form']).optional().describe(
    'Rendering kind. `fields` (default) renders the flat field list; '
    + '`object-form` renders an object\'s full create/edit form.',
  ),
  objectName: z.string().optional().describe('Object whose form to render (object-form screens)'),
  mode: z.enum(['create', 'edit']).optional()
    .describe('Form mode for an object-form screen - defaults to `create`'),
  recordId: z.string().optional().describe('Record id to edit (object-form screens in `edit` mode)'),
  defaults: z.record(z.string(), z.unknown()).optional()
    .describe('Prefilled field values for the object form (already interpolated)'),
  idVariable: z.string().optional().describe(
    'Flow variable that receives the saved record\'s id when the client '
    + 'resumes the run, so a later step can reference it',
  ),
  progress: screenProgressSpecShape().optional().describe(
    'Where this screen sits among the screens of its run, read by the engine off the flow graph. '
    + 'Absent = the engine cannot answer (a server that predates it, or a screen in a child run '
    + 'whose own graph shows no further screen); a runner then keeps its previous label',
  ),
  timezone: z.string().optional().describe(
    'IANA time zone whose calendar day `today()`, `daysFromNow()` and `daysAgo()` name in the '
    + 'fields\' `visibleWhen`. The submit is judged in it, so a client evaluates the predicates in '
    + 'it too. Absent = UTC',
  ),
});

// ==========================================
// 7a. Inner refusal (AutomationResult.innerRefusal, and every door's 400 FLOW_FAILED details)
// ==========================================

/**
 * The refusal a flow node met INSIDE the run (a data node's read or write, a
 * `script` node's function resolution, or a `subflow` or `map` step's child
 * flow start refused against the child's `requiredPermissions`) — the
 * structured answer the data layer (the function resolver, or the start
 * admission) gave the node, carried to the caller beside
 * the run's own failure instead of being flattened into it (ruling B′ on
 * #24914, the maintainer's 「同意」, decision batch #379 item 5; filed as
 * #24996).
 *
 * ## The problem it solves
 *
 * A record save that the platform refuses (a duplicate, a validation rule, a
 * permission) reaches a record form as a structured envelope — `code`,
 * `message`, and the producer-marked `userMessage` — and the form renders it
 * by one rule. The same refusal met by a flow's write node reached the caller
 * as one string: the node's catch kept the message, the engine prefixed the
 * node id, and each flow door served that string as the `FLOW_FAILED`
 * `message`. Nothing structured survived, so a flow runner had nothing to
 * render but developer prose naming node ids and object API names. This
 * member is the declared carrier for what was dropped.
 *
 * ## Semantics
 *
 *  - **`code` takes the WIRE spelling** — the ADR-0112 vocabulary member a
 *    record save of the same write answers in `error.code`, not the driver's
 *    or the engine's internal spelling: a unique refusal is
 *    `UNIQUE_VIOLATION`, the spelling every route answers since the
 *    2026-09-03 unique-violation ruling. It is the same closed set
 *    `ApiErrorSchema` (`api/contract.zod.ts`)'s `code` parses against, so an unregistered
 *    spelling fails parse here exactly as it does there.
 *  - **`message` is the inner refusal's own diagnostic text**, verbatim —
 *    without the node and operation prefixes the run's failure text adds.
 *  - **It is a NESTED member, never a replacement.** The run's failure keeps
 *    its own channels unchanged: `AutomationResult.error` and the door's
 *    `error.message` keep their wording byte for byte, and the door's
 *    `error.code` stays `FLOW_FAILED`. `AutomationResult.code` stays the
 *    closed union the #9378 ruling settled — the inner code rides HERE, so no
 *    new ledger code is minted for it.
 *  - **Present only when a refusal was met.** Absent on every other failure
 *    (a script that threw, an unreachable connector) and on every success:
 *    a producer never synthesises one from the message text.
 *
 * The producer-marked end-user text of the same refusal does not ride here:
 * it is `userMessage` — on `AutomationResult`, and at the top level of the
 * door's error envelope, where `ApiErrorSchema` (`api/contract.zod.ts`) already declares it.
 */
export const FlowInnerRefusalSchema = lazySchema(() => z.object({
  code: ErrorCode.describe(
    'The inner refusal\'s code in its WIRE spelling - the ADR-0112 member a record save of '
    + 'the same write answers in `error.code` (e.g. `UNIQUE_VIOLATION`); the closed set '
    + '`ApiErrorSchema.code` parses against',
  ),
  message: z.string().describe(
    'The inner refusal\'s own diagnostic text, verbatim, without the node and operation '
    + 'prefixes the run\'s failure text adds',
  ),
}));
export type FlowInnerRefusal = z.input<typeof FlowInnerRefusalSchema>;
/** Post-parse shape of {@link FlowInnerRefusal} — defaults applied, transforms run (ADR-0122). */
export type FlowInnerRefusalParsed = z.infer<typeof FlowInnerRefusalSchema>;

/**
 * Response after triggering a flow execution.
 *
 * `data` IS the producer's declared return: `POST /automation/:name/trigger`
 * (and the legacy `POST /automation/trigger/:name`) end
 * `deps.success(result)` where `result` is `IAutomationService.execute`'s
 * `AutomationResult` (`contracts/automation-service.ts`), relayed verbatim —
 * member for member. #13078 restored the parity: this schema used to declare
 * only `success` / `output?` / `error?` / `durationMs?`, a strict subset of
 * what the route relays. The missing members were not decoration:
 * `status: 'paused'` + `runId` + `screen` is the whole third state of the
 * #9378 / #9510 trigger contract — the payload a caller resumes a screen
 * flow with — and the SDK's own docblock on `automation.trigger` tells
 * callers to read exactly those.
 *
 * The reasoning is #6442's (recorded on `AnalyticsMetadataResponseSchema`,
 * `analytics.zod.ts`): when the TS contract and the runtime already agree,
 * the schema is the lone outlier and the SCHEMA moves. Zero runtime change:
 * only the declaration moves.
 *
 * Drift guard: `automation-api.zod.test.ts` binds
 * `TriggerFlowResponse['data']` to `AutomationResult` at compile time —
 * narrow either side alone and it goes red. Keep new `AutomationResult`
 * members mirrored here (and vice versa).
 */
export const TriggerFlowResponseSchema = lazySchema(() => BaseResponseSchema.extend({
  data: z.object({
    success: z.boolean().describe('Whether the automation completed successfully'),
    output: z.unknown().optional().describe('Output data from the automation'),
    error: z.string().optional().describe('Error message if execution failed'),
    durationMs: z.number().optional().describe('Execution duration in milliseconds'),
    code: z.enum([
      'PERMISSION_DENIED',
      'INVALID_SIGNAL',
      'RUN_NOT_FOUND',
      'STORE_UNAVAILABLE',
      'RESUME_IN_PROGRESS',
      'RESUME_CHILD_PENDING',
      'INVALID_SCREEN_INPUT',
      'FLOW_DISABLED',
      'FLOW_NO_START_NODE',
      'FLOW_INPUT_SCHEMA_INVALID',
    ]).optional().describe(
      'Machine-readable failure classification, set alongside `error` when the '
      + 'caller must distinguish WHY it failed. A closed union - the members and '
      + 'their transport mappings are documented on the contract '
      + '(`AutomationResult.code`, contracts/automation-service.ts).',
    ),
    // #37526 — mirrors `AutomationResult.fields`; the element IS the error
    // envelope's `FieldErrorSchema`, the entries `VALIDATION_FAILED` serves.
    fields: z.array(FieldErrorSchema).optional().describe(
      'The field-addressed findings behind an `INVALID_SCREEN_INPUT` refusal, one entry per '
      + 'finding: the screen field\'s `name`, the field-level code it broke and the engine\'s '
      + 'English line. One field can carry more than one entry (for instance, a value above a '
      + 'field\'s `max` but below its larger `min` breaks both bounds). For `unknown_field`, '
      + '`field` is the key the caller sent, not a declared screen field name. '
      + 'Set with that code only. A transport serves it as `error.details.fields`',
    ),
    // `stranded` is the contract half of the #13937 shape-4 ruling (#14384);
    // the condition is #13909's. Mirrors `AutomationResult.status` member for
    // member — the pin is `contracts/automation-result-status.pin.test.ts`.
    // `refused` (#14945) mirrors the same way: the run reached an `end` node
    // declaring `outcome: 'refused'` — terminal, never resumed, distinct from
    // `failed`; its rendered text rides on `refusalMessage` below.
    status: z.enum(['completed', 'paused', 'failed', 'stranded', 'refused']).optional().describe(
      'Lifecycle status. `paused` means the run suspended at a node and can be '
      + 'continued with the resume route. Absent or `completed`/`failed`/`stranded`/`refused` '
      + 'means the run reached a terminal state. `refused` is a first-class refusal: the '
      + 'flow reached an `end` node declaring `outcome: \'refused\'` — a successful evaluation '
      + 'that said no, so `success` is true, `successMessage` is absent and the per-record '
      + 'reason is on `refusalMessage`; a runner shows it with Close only. `stranded` is the '
      + 'terminally-failed-but-repairable run: a resume consumed the suspension '
      + 'and a downstream node threw, so the run is recorded as failed and can be '
      + 're-armed only by an explicit operator verb - never by the resume route, '
      + 'which answers RUN_NOT_FOUND for it.',
    ),
    runId: z.string().optional()
      .describe('Run id - set when `status` is `paused`, so callers can resume it'),
    screen: screenSpecShape().optional().describe(
      'The screen to render - set when the run paused at a `screen` node '
      + 'awaiting user input. The client collects values for `screen.fields` '
      + 'and resumes the run with them.',
    ),
    successMessage: z.string().optional().describe(
      'Friendly terminal message rendered from the flow definition on terminal '
      + 'success (its `{{ }}` holes filled over the run\'s variables, in the run\'s locale), '
      + 'so a screen-flow runner can show a meaningful toast',
    ),
    errorMessage: z.string().optional().describe(
      'Friendly terminal message rendered from the flow definition on failure (its `{{ }}` '
      + 'holes filled over the variables at the failure point, in the run\'s locale)',
    ),
    userMessage: z.string().optional().describe(
      'Producer-marked user-facing refusal text, verbatim, of the refusal a node met inside '
      + 'the run - present exactly when that refusal\'s producer opted in at throw time '
      + '(`ApiErrorSchema.userMessage` semantics). Never replaces `error`',
    ),
    innerRefusal: FlowInnerRefusalSchema.optional().describe(
      'The refusal a node met inside the run (a data node\'s read or write, a `script` '
      + 'node\'s function resolution, or a `subflow` or `map` step\'s child flow start '
      + 'refused against the child\'s `requiredPermissions`), structured: `{ code, message }`, `code` '
      + 'in its wire spelling. Set on a failed run only when a refusal was met; `code` above '
      + 'and `error` are unchanged by it',
    ),
    flowLabel: z.string().optional().describe(
      'The flow definition\'s authored `label`, copied verbatim so a runner can name the flow '
      + '(header, completion toast) and translate it against `flows.<flow>.label`. Set on every '
      + 'result of an evaluation of a registered flow (paused and terminal alike); absent on a '
      + 'refusal carrying `code`. For a subflow chain it is the addressed (parent) run\'s flow. '
      + 'Never defaulted to the API name',
    ),
    refusalMessage: z.string().optional().describe(
      'Rendered refusal, set when `status` is `refused` - the `end` node\'s `message` '
      + 'template interpolated against the run\'s variables, so it names the record. '
      + 'Authored per-record text (not a flow-level copy like the two above); absent on '
      + 'every other status. A runner shows it with Close only',
    ),
    summary: FlowRunSummarySchema.optional().describe(
      'What the run did - records selected / acted on, gate skips, per-node '
      + 'status. Set on a TERMINAL result (a paused run has not finished doing '
      + 'it yet).',
    ),
    // #32861 — mirrors `AutomationResult.droppedFields`; the element IS the
    // data engine's `DroppedFieldsEventSchema`, so no new vocabulary. #33019
    // rolled up the paused-child and `map`-item legs; the failed child and
    // the operator-cancelled paused `map` item (#27971) are what remains.
    droppedFields: z.array(DroppedFieldsEventSchema).optional().describe(
      'Caller-supplied field values a write step of the run did not store (e.g. a `readonly` '
      + 'field an `update_record` step wrote): the data engine\'s own drop events, one per object '
      + 'and reason in first-seen order; a field named means at least one write dropped it, not every '
      + 'write. The steps still succeeded and the run\'s outcome is unchanged - this tells '
      + 'the caller which values never landed. Set on a terminal success only (a run that ended '
      + '`refused` included), and only when a field was dropped. Delegated writes roll up here too: a `subflow` child\'s run and each '
      + '`map` item\'s run, whether it completed without pausing or paused and resumed. A child run '
      + 'that failed answers no drops, so where a `try_catch` or `fault` edge contains that failure '
      + 'an absent member is not proof the failed child dropped nothing. A `map` item whose paused run '
      + 'an operator cancelled answers none either (its slot in `results` holds the cancelled marker).',
    ),
    // Mirrors `AutomationResult.refusedWrites`.
    refusedWrites: z.array(FlowRefusedWritesSchema).optional().describe(
      'Records the run\'s steps were given and the platform refused to store, one entry per object with the '
      + 'counts and the first refusal\'s reason. A `create_record` step with a list goes on past a refused record, '
      + 'so the run can succeed with none of its records stored: read this beside `success`. Set on a terminal '
      + 'success only (a run that ended `refused` included), and only when such a record was refused; the run\'s '
      + 'outcome is unchanged. It covers the whole run, the steps before a pause included, so whoever resumes a '
      + 'run can read a refusal met before the pause. A `subflow` child\'s run and each `map` item\'s run roll up '
      + 'here as `droppedFields` does. An absent member is not proof that no write was refused: a refusal that '
      + 'failed its step and that the flow handled (a `fault` edge, `try_catch`, `continue_on_error`) is counted '
      + 'in `summary.failed`, and a child run that failed hands none up',
    ),
    // Mirrors `AutomationResult.unusedAnswer`.
    unusedAnswer: z.object({
      variables: z.array(z.string()).optional().describe('Names sent as `inputs` that were not used'),
      output: z.array(z.string()).optional().describe('Names sent under `output` that were not used'),
      branchLabel: z.string().optional().describe('The branch the resume named, when it was not followed'),
    }).optional().describe(
      'What a resume sent and the run did not use, by name and never by value. A run that waits for a '
      + 'called flow or a batch item that has ended goes on with the result it holds, or without one, '
      + 'and takes nothing from the resume. Set on a successful resume only, and only when something '
      + 'was sent',
    ),
  }),
}));
export type TriggerFlowResponse = z.input<typeof TriggerFlowResponseSchema>;
/** Post-parse shape of {@link TriggerFlowResponse} — defaults applied, transforms run (ADR-0122). */
export type TriggerFlowResponseParsed = z.infer<typeof TriggerFlowResponseSchema>;

// ==========================================
// 7b. Resume failure details (POST /api/v1/automation/:name/runs/:runId/resume, 400 FLOW_FAILED)
// ==========================================

/**
 * The machine-readable half of a resume failure, as it reaches the caller
 * (#15221; the #16472 family ruling, maintainer 2026-09-07, option A).
 *
 * `POST /api/v1/automation/:name/runs/:runId/resume` answers a run that consumed
 * its pause and then failed with `400 FLOW_FAILED` (#8684), and the
 * `error.details` of that answer carried the run's two artefacts only — the
 * author's `errorMessage` and the per-node `summary`. The engine's own verdict
 * was not forwarded: `AutomationResult.status: 'stranded'` (#14384, the
 * #13937 shape-4 ruling) names the terminally-failed-but-REPAIRABLE run — the
 * pause a durable decision was waiting on is gone with the failure, and only
 * an explicit operator verb can re-arm it — and it is distinct from a plain
 * terminal failure on purpose. Both exits reached the wire as one and the same
 * `400 FLOW_FAILED`, so an HTTP-only caller could not tell "this run is beyond
 * reach" from "this run has a repair waiting", and a console that treats
 * `400 FLOW_FAILED` as terminal closed on both. `data.status: 'stranded'`,
 * declared on `TriggerFlowResponseSchema` above and parity-pinned to the
 * contract, could not appear on the wire through any door.
 *
 * The ruling (option A): the resume door's `400 FLOW_FAILED` details carry the
 * verdict in a shape a client can branch on WITHOUT a message regex — the
 * registered error code, the `runId` of the run that is actually stranded, and
 * `repairable`. ⛔ No `FLOW_STRANDED` sibling code is minted under it: a new
 * code is a ledger event, and if a client needs a distinct code to branch,
 * that is its own card. This schema is the structure the ruling asks to be
 * declared ONCE in `packages/spec` and reused by the other carriers it names
 * (the approvals decision and recall results, #15556 / #15970) — declared here
 * ahead of them, so they spell the same members rather than their own.
 *
 * On the wire it rides INSIDE the same `error.details` object as
 * `errorMessage` / `summary` (both stay optional and unchanged); a client
 * parses `details` with this schema and branches on `repairable`. Present on
 * the resume door's `400 FLOW_FAILED` arm and on no other door: the trigger
 * door and `/actions` never resume, so "repairable" has no referent there and
 * their `details` are unchanged — ABSENT there means "not a resume", never
 * "not repairable".
 */
export const ResumeFailureDetailsSchema = lazySchema(() => z.object({
  runId: z.string().describe(
    'The run the resume was addressed to - the run that failed, and on the '
    + '`stranded` arm the run an operator verb can re-arm. Named so a caller '
    + 'acts on an identifier instead of parsing one out of the message',
  ),
  status: z.enum(['failed', 'stranded']).optional().describe(
    'The engine\'s own lifecycle verdict for the run, forwarded verbatim when '
    + 'the producer stamped one and never synthesised by the door - absent when '
    + 'the engine reported no status (a subflow child that failed terminally, '
    + 'an engine that predates the discriminator). `stranded` is the '
    + 'terminally-failed-but-repairable run of `AutomationResult.status`; '
    + '`failed` says the run ran and was rejected. These two terminal-failure '
    + 'members of that union are the only ones that can reach a 400',
  ),
  repairable: z.boolean().describe(
    'Whether the engine says this run can still be re-armed by an operator '
    + 'verb. Answered from the engine, two ways, and never from the message '
    + 'text: where the engine stamped a `status`, that word decides '
    + '(`stranded` is the run whose OWN pause a resume consumed before a '
    + 'downstream node threw); where it stamped none, the door asks the '
    + 'engine\'s read-only inspection '
    + '(`IAutomationService.inspectConsumedSuspension`) and relays its '
    + 'verdict. The second half is not a fallback but the honest answer for a '
    + 'real exit: a subflow DELEGATION failure carries no status, because '
    + 'nothing re-arms an ancestor by resuming it, and yet the ancestor\'s '
    + 'consumed pause is journalled and the restore verb re-arms that chain as '
    + 'one unit. Always present on this arm: an absent member would be '
    + 'indistinguishable from a server that predates this field. Every way of '
    + 'not getting an answer is fail-closed - a service that declares no '
    + 'inspection member, and a store the inspection could not read - because '
    + 'promising a repair verb that will refuse is worse than promising nothing',
  ),
}));
export type ResumeFailureDetails = z.input<typeof ResumeFailureDetailsSchema>;
/** Post-parse shape of {@link ResumeFailureDetails} — defaults applied, transforms run (ADR-0122). */
export type ResumeFailureDetailsParsed = z.infer<typeof ResumeFailureDetailsSchema>;

// ==========================================
// 7c. Flow failure details (every door's 400 FLOW_FAILED: trigger, resume, /actions, endpoint)
// ==========================================

/**
 * The `error.details` every flow door answers on its `400 FLOW_FAILED` arm —
 * declared ONCE, so the four doors (`POST /api/v1/automation/:name/trigger`,
 * the resume route, `/actions` and a flow-backed endpoint) emit one shape
 * rather than four that drift (ruling B′ on #24914, decision batch #379
 * item 5; filed as #24996).
 *
 * ## The keys, and the ceiling this relaxes
 *
 * The run's two artefacts — the flow author's `errorMessage` and the
 * per-node `summary` — rode these details first at the trigger door, and the
 * #9585 ruling (2026-08-19, Option B) brought `/actions` level with it under a
 * ceiling: that door carries EXACTLY those two keys into `error.details`, and
 * no new schema key. Ruling B′ relaxes that ceiling by one key and names it:
 * {@link FlowInnerRefusalSchema}, the refusal a node met inside the run (a
 * data node's read or write, or a `script` node's function resolution), as
 * `innerRefusal`. The ceiling is therefore these three keys, at every
 * door; a fourth is a contract widening neither ruling covers.
 *
 * The resume door's verdict (`runId` / `status` / `repairable`,
 * {@link ResumeFailureDetailsSchema}) rides beside these keys in the same
 * object on that door alone — a client parses the one `details` object with
 * both schemas. Like that schema this one is a plain (non-strict) object for
 * exactly that reason: each describes its own members and leaves the other's
 * alone.
 *
 * ## What it does not move
 *
 *  - `error.message` keeps each door's wording byte for byte, and
 *    `error.code` stays `FLOW_FAILED`; the inner refusal is NESTED here, never
 *    promoted over either.
 *  - The producer-marked end-user text of the inner refusal is NOT a details
 *    key: it is the envelope's own top-level `userMessage`
 *    (`ApiErrorSchema` in `api/contract.zod.ts`), the channel a record save's
 *    refusal already uses, so a client reads one channel for both.
 *  - Every key is optional and present only when the run produced it — an
 *    author who wrote no `errorMessage`, an engine that measured no
 *    `summary`, a failure that met no refusal: absent means absent, never an
 *    invented empty. A never-dispatched refusal (`FLOW_DISABLED`,
 *    `FLOW_NO_START_NODE`, `FLOW_INPUT_SCHEMA_INVALID`) carries none of them.
 */
export const FlowFailureDetailsSchema = lazySchema(() => z.object({
  errorMessage: z.string().optional().describe(
    'The flow author\'s own failure text (`flow.errorMessage`, rendered by the engine), copied '
    + 'verbatim from `AutomationResult.errorMessage`; absent when the author wrote none',
  ),
  summary: FlowRunSummarySchema.optional().describe(
    'The run\'s per-node accounting (`AutomationResult.summary`) - which node failed; '
    + 'absent when the engine measured none',
  ),
  innerRefusal: FlowInnerRefusalSchema.optional().describe(
    'The refusal a node met inside the run (a data node\'s read or write, a `script` '
    + 'node\'s function resolution, or a `subflow` or `map` step\'s child flow start '
    + 'refused against the child\'s `requiredPermissions`; `AutomationResult.innerRefusal`): '
    + '`{ code, message }`, `code` in its wire spelling (e.g. `UNIQUE_VIOLATION`). Absent '
    + 'when the failure met no refusal',
  ),
}));
export type FlowFailureDetails = z.input<typeof FlowFailureDetailsSchema>;
/** Post-parse shape of {@link FlowFailureDetails} — defaults applied, transforms run (ADR-0122). */
export type FlowFailureDetailsParsed = z.infer<typeof FlowFailureDetailsSchema>;

// ==========================================
// 8. Toggle Flow (POST /api/v1/automation/:name/toggle)
// ==========================================

/**
 * Request body for enabling/disabling a flow.
 *
 * @example POST /api/v1/automation/approval_flow/toggle
 * { enabled: true }
 */
export const ToggleFlowRequestSchema = lazySchema(() => AutomationFlowPathParamsSchema.extend({
  enabled: z.boolean().describe('Whether to enable (true) or disable (false) the flow'),
}));
export type ToggleFlowRequest = z.input<typeof ToggleFlowRequestSchema>;

/**
 * Response after toggling a flow.
 */
export const ToggleFlowResponseSchema = lazySchema(() => BaseResponseSchema.extend({
  data: z.object({
    name: z.string().describe('Flow name'),
    enabled: z.boolean().describe('New enabled state'),
  }),
}));
export type ToggleFlowResponse = z.input<typeof ToggleFlowResponseSchema>;
/** Post-parse shape of {@link ToggleFlowResponse} — defaults applied, transforms run (ADR-0122). */
export type ToggleFlowResponseParsed = z.infer<typeof ToggleFlowResponseSchema>;

// ==========================================
// 8a. Clone Flow (POST /api/v1/automation/:name/clone)
// ==========================================

/**
 * [#28149, ADR-0146 D4] Request body of the flow clone door — "new similar":
 * a whole-definition copy of the flow at `:name`, under a NEW machine name,
 * written into a writable package and switched off.
 *
 * Closed: the door refuses a key not declared here (400 `VALIDATION_FAILED`,
 * located on the key), so a caller who meant to choose the copy's `status`
 * or its envelope learns that nothing was read. The path's `:name` is the
 * SOURCE; this body's `name` is the copy's.
 *
 * `package` names where the copy lands. Omitted, the copy lands in the
 * source's paired customization package `<base>.custom` (ADR-0146 D3),
 * created on the customer's first customization through the protocol's
 * ensure door, the one creation path of the pair. A source that no read-only
 * package ships has no pair, so its copy needs `package`. ⛔ The copy is
 * never written without a package (ADR-0070 D5/D6).
 *
 * @example POST /api/v1/automation/crm_lead_followup/clone
 * { name: 'acme_lead_followup', label: 'Lead Follow-up (ACME)' }
 */
export const CloneFlowRequestSchema = lazySchema(() => z.object({
  name: z.string().min(1).describe(
    'The copy\'s machine name — mandatory, and a name no flow uses (ADR-0126 §7.1): the automation '
    + 'engine keys flows by bare name, so a taken name is refused 409 `RESOURCE_CONFLICT`.',
  ),
  label: z.string().min(1).describe(
    'The copy\'s display name — mandatory, so the copy and its source are told apart in every list.',
  ),
  package: z.string().min(1).optional().describe(
    'Id of the package the copy lands in. Given, it must be an installed, writable package whose '
    + 'dependency closure holds the source\'s package: an unknown or read-only one is refused 422 '
    + '`WRITABLE_PACKAGE_REQUIRED`, one that declares no dependency path to the source\'s package 409 '
    + '`RESOURCE_CONFLICT`, and nothing is written. Omitted, the copy lands in the source\'s paired '
    + 'customization package `<base>.custom`, created on first use; a source no read-only package ships '
    + 'has no pair, and the request is refused 400 `VALIDATION_FAILED` located on this member.',
  ),
}).strict());
export type CloneFlowRequest = z.input<typeof CloneFlowRequestSchema>;
export type CloneFlowRequestParsed = z.infer<typeof CloneFlowRequestSchema>;

/**
 * Response of the flow clone door.
 *
 * `data.flow` is the copy as stored: the source's whole definition, renamed,
 * relabelled and switched off (`status: 'obsolete'`), with no package
 * envelope and no reference to the source (ADR-0126 §9: no clone lineage).
 * `data.packageId` is the package the copy landed in, so a console opens the
 * copy where it lives. `data.notice` is the server's English sentence;
 * `data.noticeCode`, when present, names that sentence by a stable code so a
 * console can show its own translation, falling back to `notice` for a code it
 * does not know or when the code is absent.
 */
export const CloneFlowResponseSchema = lazySchema(() => BaseResponseSchema.extend({
  data: z.object({
    flow: FlowSchema.describe('The copy as stored: switched off, in `packageId`, with no lineage.'),
    packageId: z.string().describe(
      'The package the copy landed in: the one the request named, else the source\'s paired '
      + 'customization package `<base>.custom`.',
    ),
    notice: z.string().describe(
      'One line for the administrator, in the server\'s words: the copy is switched off until '
      + 'someone switches it on, and its references are not re-pointed.',
    ),
    noticeCode: z.string().optional().describe(
      'A stable code naming the `notice` sentence beside it, so a client can show that sentence in '
      + 'its own language: a client maps a code it knows to its own translated sentence, and falls '
      + 'back to `notice` verbatim for a code it does not know or when this key is absent (an older '
      + 'server sends none). The values are the server\'s; `notice` stays the English fallback.',
    ),
  }),
}));
export type CloneFlowResponse = z.input<typeof CloneFlowResponseSchema>;
/** Post-parse shape of {@link CloneFlowResponse} — defaults applied, transforms run (ADR-0122). */
export type CloneFlowResponseParsed = z.infer<typeof CloneFlowResponseSchema>;

// ==========================================
// 9. List Runs (GET /api/v1/automation/:name/runs)
// ==========================================

/**
 * `cursor` retires alone — `limit` is NOT part of this retirement (#19543).
 *
 * Tombstoned rather than deleted for the ADR-0104 reason these request schemas
 * keep paying for: this object is not `.strict()`, so a bare deletion makes Zod
 * SILENTLY STRIP whatever a generated client keeps sending — a clean parse and
 * a parameter that never takes effect, which is this card's own defect moved
 * one layer down. `retiredKey()` types the key as `never` (so `tsc` refuses it
 * at the authoring site) and raises this text at parse time.
 */
const RUNS_LIST_CURSOR_REMOVED =
  '`cursor` was removed from GET /api/v1/automation/:name/runs in @objectstack/spec 17.5.0 '
  + '(ADR-0049 enforce-or-remove) — it was VALIDATED at the boundary and then read by nothing: '
  + 'the option reached the service and the engine never looked at it, no emit site has ever '
  + 'written the response half `nextCursor`, and the only ordering this door has is a required '
  + 'but non-unique `startedAt` timestamp that nothing ever minted a resume point from — so a '
  + 'caller looping "until the cursor runs out" re-read the first and only window forever, with '
  + 'no error. Delete the key. `limit` is the real window '
  + 'and STAYS: it is read end to end (boundary to service to store) and bounded to 1..100, so '
  + 'ask for a wider window instead of a next page. Read the response `hasMore` to learn whether '
  + 'the window was short — it is now COMPUTED from the engine rather than the constant `false` '
  + 'it used to be.';

/**
 * Query parameters for listing execution runs.
 *
 * ⭐ The contract this declaration is being held to: every key here is one the
 * serving door — `handleAutomationRequest`'s `parts[1] === 'runs'` GET branch
 * in `packages/runtime/src/domains/automation.ts` — actually reads, and every
 * key that door reads is here. `status` (#7359) and `limit` (#7300 / #8054)
 * are both read end to end; `cursor` was the one that never was, and #19543
 * retires it (maintainer ruling, decision batch #204 item 2, letter C).
 *
 * ⛔ `limit` is NOT a retirement candidate on this door and its `.default(20)`
 * stays with it. It is read at the boundary (`parseIntegerParam`, bounds taken
 * off this very declaration), forwarded to `IAutomationService`, and spent by
 * the engine as the store's history window — the opposite of the `/packages`
 * door, whose `limit` was decorative and retired with its `cursor` (#17667).
 * The two doors looked identical and measured differently; ⛔ do not transfer
 * that ruling here.
 *
 * ⛔ Never add a key here that the door does not read. A declared-and-ignored
 * query parameter fails undetectably: the caller is answered `200` with the
 * unfiltered set and nothing in the status, headers or body distinguishes that
 * from a request served as asked.
 *
 * @example GET /api/v1/automation/approval_flow/runs?status=completed&limit=10
 */
export const ListRunsRequestSchema = lazySchema(() => AutomationFlowPathParamsSchema.extend({
  // [#7359] The canonical `ExecutionStatus`, not a copy of its members. The
  // runtime boundary that now enforces this filter reads its accepted set from
  // the same enum, so the set the wire DECLARES and the set the boundary
  // ACCEPTS cannot drift — a member added to `ExecutionStatus` cannot end up
  // advertised here and refused with a 400 there. (The members were previously
  // re-listed inline; the two lists were identical, so this is not a wire
  // change.)
  status: ExecutionStatus.optional()
    .describe('Filter by execution status'),
  limit: z.number().int().min(1).max(100).default(20)
    .describe('Maximum number of runs to return'),
  cursor: retiredKey(RUNS_LIST_CURSOR_REMOVED),
}));
export type ListRunsRequest = z.input<typeof ListRunsRequestSchema>;
/** Post-parse shape of {@link ListRunsRequest} — defaults applied, transforms run (ADR-0122). */
export type ListRunsRequestParsed = z.infer<typeof ListRunsRequestSchema>;

/**
 * Response for the list runs endpoint.
 */
export const ListRunsResponseSchema = lazySchema(() => BaseResponseSchema.extend({
  data: z.object({
    runs: z.array(ExecutionLogSchema).describe('Execution run logs'),
    total: z.number().int().optional().describe('Total matching runs'),
    // Never emitted, and since #19543 retired the request half that is true by
    // construction rather than merely unimplemented: with no `cursor` to send,
    // nothing can ask for a page, so there is no next one to name. The key
    // stays declared and OPTIONAL, which is honest — an absent optional key
    // promises nothing. ⛔ Do not start minting one without a request-side way
    // to spend it; that is letter A of the #19543 ruling, explicitly not taken.
    nextCursor: z.string().optional().describe('Cursor for the next page'),
    // [#19543] COMPUTED, never hard-coded. The door asks the engine for the
    // page rather than the rows, and the engine answers whether its merged
    // candidate set overflowed the caller's `limit`. It used to be a literal
    // `false` shipped beside a list that had been truncated — a caller asking
    // for one row was handed one row and told that was all of them.
    hasMore: z.boolean().describe(
      'Whether more runs matched than this response carries — widen `limit` to see them. '
      + 'Under `status`, `false` means no further match within the scanned window rather than '
      + 'none at all: the window is taken before the filter is applied.',
    ),
  }),
}));
export type ListRunsResponse = z.input<typeof ListRunsResponseSchema>;
/** Post-parse shape of {@link ListRunsResponse} — defaults applied, transforms run (ADR-0122). */
export type ListRunsResponseParsed = z.infer<typeof ListRunsResponseSchema>;

// ==========================================
// 10. Get Run (GET /api/v1/automation/:name/runs/:runId)
// ==========================================

/**
 * Request parameters for getting a single execution run.
 */
export const GetRunRequestSchema = lazySchema(() => AutomationRunPathParamsSchema);
export type GetRunRequest = z.input<typeof GetRunRequestSchema>;

/**
 * Response for the get run endpoint.
 */
export const GetRunResponseSchema = lazySchema(() => BaseResponseSchema.extend({
  data: ExecutionLogSchema.describe('Full execution log with step details'),
}));
export type GetRunResponse = z.input<typeof GetRunResponseSchema>;
/** Post-parse shape of {@link GetRunResponse} — defaults applied, transforms run (ADR-0122). */
export type GetRunResponseParsed = z.infer<typeof GetRunResponseSchema>;

// ==========================================
// 10a. Record Update Starts (POST /api/v1/automation/_record-starts)
// ==========================================

/**
 * Request of the record-update preview: which flows a proposed update of ONE
 * record would start (#35928, ruling record 7073655354).
 *
 * Read by the stage-change confirms (the list cell's and the record page's),
 * which show the reader the flows their save will start before they confirm
 * it. `changes` is the proposed write as the confirm would send it — the
 * fields it sets and their new values; the record's other fields are read as
 * stored. Nothing is written and no flow runs.
 *
 * Answered to a caller who can read the record: the record is read AS THE
 * CALLER, and one the caller cannot read answers `404 RECORD_NOT_FOUND`, the
 * same answer as a record id that does not exist. Every `changes` key must be
 * a declared field of `object`; any other key is refused
 * `400 VALIDATION_FAILED` and the engine is not asked.
 *
 * What the preview binds of the caller: their user id and tenant only. A live
 * run also binds the writer's positions, request params and expand, so a
 * start condition that reads those is judged without them here, and the
 * preview can differ from the save in either direction (it never runs a flow).
 *
 * @example POST /api/v1/automation/_record-starts
 * { object: 'showcase_project', recordId: 'p_1', changes: { status: 'completed' } }
 */
export const RecordUpdateStartsRequestSchema = lazySchema(() => z.object({
  object: z.string().min(1).describe('Machine name of the record\'s object.'),
  recordId: z.string().min(1).describe('Id of the record the update would write.'),
  changes: z.record(
    z.string().regex(/^[a-z_][a-z0-9_]*$/, {
      message: 'A change key is a field machine name (snake_case, the field-name grammar of `data/field.zod.ts`).',
    }),
    z.unknown(),
  ).describe(
    'The proposed update: each field it sets and its new value, keyed by the field\'s machine name. Every key must be a declared field of `object`; the door refuses any other key `400 VALIDATION_FAILED` before the engine is asked. The record\'s other fields are read as stored.',
  ),
}).strict());
export type RecordUpdateStartsRequest = z.input<typeof RecordUpdateStartsRequestSchema>;
export type RecordUpdateStartsRequestParsed = z.infer<typeof RecordUpdateStartsRequestSchema>;

/**
 * One flow the proposed update would start, as an ordinary reader may see it:
 * the flow's machine name and display label, and whether it starts an
 * approval (the flow holds an approval node, ADR-0019). No description,
 * condition or node is served (ruling record 7073655354). Hooks are never
 * listed: they are not the business-facing tier (ADR-0077 §2).
 */
export const RecordUpdateStartSchema = lazySchema(() => z.object({
  name: z.string().describe('The flow\'s machine name — the key a client translates its label by (`flows.<name>.label`).'),
  label: z.string().describe('The flow\'s display label as authored (a client translates it by `name`).'),
  startsApproval: z.boolean().describe('Whether the flow contains an approval node, so the update starts an approval.'),
}));
export type RecordUpdateStart = z.input<typeof RecordUpdateStartSchema>;
export type RecordUpdateStartParsed = z.infer<typeof RecordUpdateStartSchema>;

/**
 * Response of the record-update preview.
 *
 * `data.flows` lists the ENABLED flows, armed on a record-update trigger of
 * the record's object, whose start condition holds for the record with
 * `changes` applied (`record`) against the record as read (`previous`) —
 * evaluated by the engine's own start-condition gate, the one a live run
 * passes. A flow whose condition cannot be evaluated against that record is
 * not listed. Empty when the update starts nothing.
 */
export const RecordUpdateStartsResponseSchema = lazySchema(() => BaseResponseSchema.extend({
  data: z.object({
    flows: z.array(RecordUpdateStartSchema).describe('The flows the update would start, in no promised order.'),
  }),
}));
export type RecordUpdateStartsResponse = z.input<typeof RecordUpdateStartsResponseSchema>;
/** Post-parse shape of {@link RecordUpdateStartsResponse} — defaults applied, transforms run (ADR-0122). */
export type RecordUpdateStartsResponseParsed = z.infer<typeof RecordUpdateStartsResponseSchema>;

/**
 * Request body for purging the rows one mapping wrote into a `synced` object
 * (ADR-0153 D4), in the caller's current organization.
 *
 * `mapping` with exactly one of `package` and `withoutPackage`, or `withoutSource`
 * alone for the rows that name no mapping. The body names no organization: a
 * key that would is refused like any other unknown key. Needs the
 * `setup.write` capability, held by the person asking; a caller acting for
 * someone else is refused.
 *
 * ⚠️ The rows are removed for good. No recycle bin holds a copy and nothing
 * undoes a purge; the next pull of the mapping writes the source's rows again.
 *
 * @example POST /api/v1/automation/_sync-purge
 * { object: 'erp_order', mapping: 'orders_pull', package: 'com.example.erp' }
 */
export const PurgeSyncedRowsRequestSchema = lazySchema(() => z.union([
  z.object({
    object: z.string().min(1).describe('Machine name of the `synced` object the rows are in.'),
    mapping: z.string().min(1).describe('Name of the mapping whose rows are removed, as the rows\' `_sync_source` column holds it. The mapping need not exist any more.'),
    package: z.string({
      error: 'Name the package that holds the mapping, or `_env` for a mapping the environment holds. For the rows that name no package, send `withoutPackage: true` instead.',
    }).min(1).describe(
      'The package that holds the mapping, as the rows\' `_sync_source_package` column names it: a package id, or `_env` for a mapping the environment holds. The package need not be installed any more.',
    ),
  }).strict(),
  z.object({
    object: z.string().min(1).describe('Machine name of the `synced` object the rows are in.'),
    mapping: z.string().min(1).describe('Name of the mapping, as the rows\' `_sync_source` column holds it.'),
    withoutPackage: z.literal(true).describe(
      'Removes every row of the mapping\'s name whose `_sync_source_package` is empty, whichever package\'s mapping wrote it. Only rows last written before that column existed have it empty.',
    ),
  }).strict(),
  z.object({
    object: z.string().min(1).describe('Machine name of the `synced` object the rows are in.'),
    withoutSource: z.literal(true).describe(
      'Removes every row whose `_sync_source` is empty, so it belongs to no mapping: a row pulled before the platform stamped rows, or one a script or another system write created. A pull brings back only what its source still sends.',
    ),
  }).strict(),
]));
export type PurgeSyncedRowsRequest = z.input<typeof PurgeSyncedRowsRequestSchema>;
export type PurgeSyncedRowsRequestParsed = z.infer<typeof PurgeSyncedRowsRequestSchema>;

/**
 * Response of the purge: `202`, the purge has started and removes the rows in
 * the background. Its progress and its end are the `sys_sync_run` record
 * `data.runId`. A purge that cannot start answers an error and removed nothing.
 */
export const PurgeSyncedRowsResponseSchema = lazySchema(() => BaseResponseSchema.extend({
  data: z.object({
    runId: z.string().describe('Id of the `sys_sync_run` record that says how the purge goes: `status`, `purged_count` and, when it stopped, `failure`.'),
    object: z.string().describe('The object the rows are removed from.'),
    mapping: z.string().nullable().describe('The mapping whose rows are removed; null when the rows that name no mapping are.'),
    package: z.string().nullable().describe('The package that holds it, or `_env` for the environment; null when the rows with no package or no source are removed.'),
    rows: z.number().int().describe('Rows found to remove.'),
    left: z.number().int().describe('Rows that stay because they name the mapping but no package, and no run record says which one wrote them.'),
    withoutSource: z.number().int().describe('Rows of the object that stay because they name no mapping; `withoutSource: true` removes them. 0 when that was asked for.'),
    jobs: z.array(z.object({
      name: z.string().describe('The job\'s machine name.'),
      packageId: z.string().optional().describe('The package that declares the job.'),
    })).describe('Jobs that still pull the mapping, and so write its rows again at their next run.'),
    sharedWith: z.array(z.object({
      name: z.string().describe('The job\'s machine name.'),
      packageId: z.string().optional().describe('The package that declares the job.'),
      mapping: z.string().describe('The mapping it pulls.'),
      mappingPackage: z.string().optional().describe('The package that holds that mapping; absent for one the environment holds.'),
    })).optional().describe(
      'Enabled jobs that write the same records through another mapping. Records of theirs can be among the removed '
      + 'rows. The purge drops their read position too, so their next pull reads from the start and brings back those '
      + 'its source still sends. Absent when there is none, and when no row is removed.',
    ),
    message: z.string().describe('What was started, in words: that it cannot be undone, and, when rows stay, how to remove them.'),
  }),
}));
export type PurgeSyncedRowsResponse = z.input<typeof PurgeSyncedRowsResponseSchema>;
/** Post-parse shape of {@link PurgeSyncedRowsResponse} — defaults applied, transforms run (ADR-0122). */
export type PurgeSyncedRowsResponseParsed = z.infer<typeof PurgeSyncedRowsResponseSchema>;

/**
 * Request body for starting one pull job now (ADR-0153 D7), outside its
 * schedule. The job is addressed by its package and its name; what it pulls and
 * the organization it runs in are the job's own, so a key that would name
 * either is refused like any other unknown key. Needs the `setup.write`
 * capability, held by the person asking, in the organization the job runs in.
 *
 * @example POST /api/v1/automation/_sync-run
 * { package: 'com.example.erp', job: 'orders_pull_hourly' }
 */
export const RunPullJobRequestSchema = lazySchema(() => z.object({
  package: z.string({
    error: 'Name the package that holds the job, or `_env` for a job the environment holds.',
  }).min(1).describe('The package that holds the job: a package id, or `_env` for a job the environment holds.'),
  job: z.string().min(1).describe('Machine name of a job that declares a `pull`.'),
}).strict());
export type RunPullJobRequest = z.input<typeof RunPullJobRequestSchema>;
export type RunPullJobRequestParsed = z.infer<typeof RunPullJobRequestSchema>;

/**
 * Response of a started pull: `202`. Every check that comes before the first
 * read of the source has passed, and the pull goes on in the background. How it
 * goes and how it ends is the `sys_sync_run` record `data.runId`. A pull that
 * cannot start answers an error: nothing was read from the source and no synced
 * row was written. A refusal that comes after the run was opened, such as a
 * mapping that is gone or a connector that is not registered, leaves a `failed`
 * run record; one that comes before it, such as a refused caller or job, leaves
 * none. A `409` for a pull or a purge in the way can be either.
 */
export const RunPullJobResponseSchema = lazySchema(() => BaseResponseSchema.extend({
  data: z.object({
    runId: z.string().describe('Id of the `sys_sync_run` record that says how the pull goes: `status`, the counts and, when it failed, `failure`.'),
    package: z.string().describe('The package that holds the job, or `_env` for the environment.'),
    job: z.string().describe('The job that was started.'),
    mapping: z.string().describe('The mapping it pulls.'),
    scheduled: z.boolean().describe('Whether this deployment also runs jobs on their schedule. When false, this job runs only when somebody starts it.'),
    message: z.string().describe('What was started, in words, and that nothing runs on a schedule here when that is so.'),
  }),
}));
export type RunPullJobResponse = z.input<typeof RunPullJobResponseSchema>;
/** Post-parse shape of {@link RunPullJobResponse} — defaults applied, transforms run (ADR-0122). */
export type RunPullJobResponseParsed = z.infer<typeof RunPullJobResponseSchema>;

/** One fixed value sent to a source: what a path or query parameter can carry. */
const SourceTrialValue = z.union([z.string(), z.number(), z.boolean()]);

/**
 * Request body for one test read of a connector source (ADR-0153): what a
 * builder asks before a mapping's `connectorSource` is written. It names the
 * members of that block the read needs, so what was tested is what is saved.
 *
 * Only a read is sent: a `rest` connector is asked with `GET`, and an `openapi`
 * action must be an operation declared a read (`GET` or `HEAD`). There is no member for a method, a header
 * or a body, and one that is sent is refused like any other unknown key. Needs
 * `manage_metadata` and `setup.write`, held by the person asking; a caller
 * acting for someone else is refused.
 *
 * @example POST /api/v1/automation/_source-trial
 * { package: 'com.example.erp', connector: 'erp_api', action: 'request', path: '/orders' }
 */
export const ConnectorSourceTrialRequestSchema = lazySchema(() => z.object({
  package: z.string({
    error: 'Name the package the sync is built in, or `_env` for the environment.',
  }).min(1).describe(
    'The package the mapping would belong to: a package id, or `_env` for the environment. The connector name is resolved from it, as the mapping\'s pull resolves it.',
  ),
  connector: z.string().min(1).describe('Name of a declared `rest` or `openapi` connector instance.'),
  action: z.string().min(1).describe('The action that reads the records: `request` on a `rest` connector, the key of an operation declared a read (`GET` or `HEAD`) on an `openapi` one.'),
  path: z.union([z.string(), z.record(z.string(), SourceTrialValue)]).optional().describe(
    'On a `rest` connector, the path appended to its base URL. On an `openapi` one, the values of the operation\'s path parameters, by name.',
  ),
  query: z.record(z.string(), z.union([SourceTrialValue, z.array(SourceTrialValue)])).optional().describe('Fixed query parameters, by name.'),
  recordsPath: z.string().min(1).optional().describe(
    'Dot path to the list of records in the action\'s result, such as `body.results`. Omitted, the first of the lists the answer holds is read.',
  ),
  paging: z.object({
    style: z.enum(['page', 'cursor', 'offset', 'none']).describe('As `connectorSource.paging.style`. `none` states that one answer is everything, and no second page is asked for.'),
    param: z.string().min(1).optional().describe('The query parameter that receives the page, offset or cursor. Required for every style but `none`.'),
    nextPath: z.string().min(1).optional().describe('Dot path to the next cursor, or to the marker that says there are more pages. Required for `cursor`.'),
  }).strict().optional().describe('How the source pages. Omitted, the test looks for it in the first answer and tries what it finds.'),
  watermark: z.object({
    field: z.string().min(1).describe('The field that holds when a record was last changed.'),
    param: z.string().min(1).describe('The query parameter that asks for the records changed since a time.'),
    from: z.string().datetime().describe('The time to ask from: the `testFrom` an earlier test answered for this field.'),
  }).strict().optional().describe('Test the "changed since" parameter instead of the paging: one call, and the answer says whether the source kept to it.'),
}).strict());
export type ConnectorSourceTrialRequest = z.input<typeof ConnectorSourceTrialRequestSchema>;
export type ConnectorSourceTrialRequestParsed = z.infer<typeof ConnectorSourceTrialRequestSchema>;

/**
 * What one test read found. The source was asked, so this is a `200` whatever
 * it answered: `outcome` says how it went. An error status means that it was
 * not asked, and `error.details.reason` says why.
 */
export const ConnectorSourceTrialReportSchema = lazySchema(() => z.object({
  outcome: z.enum([
    'records', 'no_records', 'no_list', 'not_json', 'unauthorized', 'not_found', 'rejected', 'rate_limited', 'source_error', 'unreachable', 'timed_out',
  ]).describe(
    'How the first page went. `records`: read. `no_records`: a list with nothing in it. `no_list`: the answer holds no list of records, or none at `recordsPath`. '
    + '`not_json`: the answer is not JSON. `unauthorized`: the source refused the connector\'s credential, or there is none to send. `not_found`: it knows no such address. '
    + '`rejected`: it refused the request for another reason. `rate_limited`: it asks for fewer calls. `source_error`: it failed itself. '
    + '`unreachable`: no answer came back. `timed_out`: no answer came back in time.',
  ),
  sourceStatus: z.number().int().optional().describe('The HTTP status the source answered the first page with, when it answered.'),
  calls: z.number().int().describe('How often the connector was called: at most 3. The connector itself may send one call again after an error or a rate limit.'),
  durationMs: z.number().int().describe('How long the test took, in milliseconds.'),
  lists: z.array(z.object({
    path: z.string().describe('Dot path to the list, as `connectorSource.recordsPath` takes it.'),
    records: z.number().int().describe('How many records the list holds on this page.'),
  })).describe('The lists of records the first answer holds, the likeliest first.'),
  recordsPath: z.string().optional().describe('The list that was read.'),
  records: z.number().int().describe('Records on the first page. `fields` counts over all of them.'),
  fields: z.array(z.object({
    name: z.string().describe('The key in the record. With `parent`, the key inside that object.'),
    parent: z.string().optional().describe('The key of the object this one is inside.'),
    type: z.enum(['text', 'integer', 'number', 'boolean', 'date', 'datetime', 'odata_date', 'object', 'list', 'mixed', 'unknown']).describe(
      'What the values are. `odata_date` is the text form `/Date(…)/`. `unknown`: no record of the page holds a value.',
    ),
    filled: z.number().int().describe('Records of the page that hold a value here.'),
    problem: z.enum(['nested', 'object', 'list', 'odata_date', 'inexact', 'undeclared']).optional().describe(
      'Why a sync cannot copy the field. `nested`: it is inside an object, and a sync copies top-level fields. `object`, `list`: the value is not one value. '
      + '`odata_date`: a date field refuses this form. `inexact`: whole numbers too large to arrive with every digit. '
      + '`undeclared`: the connector\'s OpenAPI document does not declare it, so the sync is refused.',
    ),
  })).describe('The fields of the records, in the order they first appear.'),
  fieldsLeftOut: z.number().int().describe('Fields found beyond the ones listed.'),
  sample: z.array(z.record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.null()]))).describe(
    'At most 20 records, top-level fields only. A long text is cut, and an object or a list is its JSON text, cut.',
  ),
  keys: z.array(z.string()).describe('Fields that can tell one record from another, the likeliest first: filled in every record of the page and different in each.'),
  changeTimes: z.array(z.object({
    field: z.string().describe('A date and time that every record of the page holds.'),
    testFrom: z.string().datetime().optional().describe('The time to send as `watermark.from` to test a "changed since" parameter. Absent when the page holds too few different times to tell.'),
  })).describe('Fields that can say when a record was last changed, the likeliest first.'),
  paging: z.object({
    state: z.enum(['proven', 'complete', 'repeated', 'unknown', 'marker_missing', 'marker_is_link', 'zero_based', 'second_page_empty', 'second_page_failed', 'not_tried']).describe(
      '`proven`: the second page held new records, by the first of `keys` (but see `repeated`), and a sync could go on from it. `complete`: the source says, or an empty second page shows, that the first page is everything. '
      + '`repeated`: the second page held nothing new, or the same records by all their other fields where the first of `keys` is not named as an id, or named the cursor it was sent, so the source does not page by this parameter. `unknown`: the first answer does not say how to ask for more, or names a parameter that a sync cannot send or cannot start by. '
      + '`marker_missing`: the first answer holds nothing at `nextPath`, or no next page there while it says elsewhere that there is more; a sync would read no further than this page. '
      + '`marker_is_link`: the next page is named by a link only, which a sync cannot follow. `zero_based`: the source counts its pages from 0 and a sync from 1, as its answer says or as page 1 shows, which does not hold the first records. '
      + '`second_page_empty`: the second page held no records though the source says that there is more; it may count its pages from 0, or take another parameter. '
      + '`second_page_failed`: the source did not answer the second page, or the first one asked for by the parameter, with a list, or a sync could not go on from it; or the call that compares page 1 with an answer to no page ended in a timeout, no answer, a rate limit or an error on the way, which the next test may not meet. '
      + '`not_tried`: the test brought no records (any `outcome` but `records`), or the request asked for no second page (`paging` with style `none`, or a `watermark` test).',
    ),
    style: z.enum(['page', 'cursor', 'offset', 'none']).optional().describe('The convention that was tried; at `complete` with nothing to try, the one the answer suggests. With `param` and `nextPath` it is a `connectorSource.paging` block.'),
    param: z.string().optional(),
    nextPath: z.string().optional().describe('Where the next cursor, the "more pages" marker or the link was found or looked for.'),
    sourceStatus: z.number().int().optional().describe('The HTTP status the source answered with, at `second_page_failed`.'),
    startUnchecked: z.boolean().optional().describe(
      '`true` at a `second_page_failed` where every page the test asked for beyond the first was read as a sync needs it, and only the call that checks where the source starts ended in a timeout, no answer, a rate limit or an error on the way. '
      + 'The paging stands but for its start: where the source counts its pages from 0, a sync by it leaves out the first page. Absent, the pages themselves are not proven.',
    ),
  }).describe('Whether every page can be read. Only `proven` and `complete` say so.'),
  watermark: z.object({
    state: z.enum(['kept', 'ignored', 'unproven']).describe(
      '`kept`: every record is from that time on, and some are later. `ignored`: the source sent a record from before it, or one with no time. `unproven`: no later record came back, so the test cannot tell.',
    ),
  }).optional().describe('The answer to a `watermark` test; absent when none was asked or the source did not answer with a list.'),
}));
export type ConnectorSourceTrialReport = z.input<typeof ConnectorSourceTrialReportSchema>;
/** Post-parse shape of {@link ConnectorSourceTrialReport} — defaults applied, transforms run (ADR-0122). */
export type ConnectorSourceTrialReportParsed = z.infer<typeof ConnectorSourceTrialReportSchema>;

/** Response of a test read: `200` with the {@link ConnectorSourceTrialReportSchema} report. */
export const ConnectorSourceTrialResponseSchema = lazySchema(() => BaseResponseSchema.extend({
  data: ConnectorSourceTrialReportSchema,
}));
export type ConnectorSourceTrialResponse = z.input<typeof ConnectorSourceTrialResponseSchema>;
/** Post-parse shape of {@link ConnectorSourceTrialResponse} — defaults applied, transforms run (ADR-0122). */
export type ConnectorSourceTrialResponseParsed = z.infer<typeof ConnectorSourceTrialResponseSchema>;

// ==========================================
// 11. Automation API Error Codes
// ==========================================

/**
 * Error codes specific to Automation operations.
 */
export const AutomationApiErrorCode = z.enum([
  'flow_not_found',
  'flow_already_exists',
  'flow_validation_failed',
  'flow_disabled',
  'execution_not_found',
  'execution_failed',
  'execution_timeout',
  'node_executor_not_found',
  'concurrent_execution_limit',
]);
export type AutomationApiErrorCode = z.input<typeof AutomationApiErrorCode>;

// ==========================================
// 12. Automation API Contract Registry
// ==========================================

/**
 * Standard Automation API contracts map.
 * Used for generating SDKs, documentation, and route registration.
 */
export const AutomationApiContracts = {
  // No `listFlows` entry: the list route is retired (#19543) — flows are read
  // through `GET /api/v1/meta/flow`. No `createFlow` entry either: the create
  // door is retired (#38174) — a flow is created by
  // `PUT /api/v1/meta/flow/:name?package=PKG`.
  getFlow: {
    method: 'GET' as const,
    path: '/api/v1/automation/:name',
    input: GetFlowRequestSchema,
    output: GetFlowResponseSchema,
  },
  updateFlow: {
    method: 'PUT' as const,
    path: '/api/v1/automation/:name',
    input: UpdateFlowRequestSchema,
    output: UpdateFlowResponseSchema,
  },
  deleteFlow: {
    method: 'DELETE' as const,
    path: '/api/v1/automation/:name',
    input: DeleteFlowRequestSchema,
    output: DeleteFlowResponseSchema,
  },
  triggerFlow: {
    method: 'POST' as const,
    path: '/api/v1/automation/:name/trigger',
    input: TriggerFlowRequestSchema,
    output: TriggerFlowResponseSchema,
  },
  toggleFlow: {
    method: 'POST' as const,
    path: '/api/v1/automation/:name/toggle',
    input: ToggleFlowRequestSchema,
    output: ToggleFlowResponseSchema,
  },
  cloneFlow: {
    method: 'POST' as const,
    path: '/api/v1/automation/:name/clone',
    input: CloneFlowRequestSchema,
    output: CloneFlowResponseSchema,
  },
  listRecordUpdateStarts: {
    method: 'POST' as const,
    path: '/api/v1/automation/_record-starts',
    input: RecordUpdateStartsRequestSchema,
    output: RecordUpdateStartsResponseSchema,
  },
  purgeSyncedRows: {
    method: 'POST' as const,
    path: '/api/v1/automation/_sync-purge',
    input: PurgeSyncedRowsRequestSchema,
    output: PurgeSyncedRowsResponseSchema,
  },
  runPullJob: {
    method: 'POST' as const,
    path: '/api/v1/automation/_sync-run',
    input: RunPullJobRequestSchema,
    output: RunPullJobResponseSchema,
  },
  trialConnectorSource: {
    method: 'POST' as const,
    path: '/api/v1/automation/_source-trial',
    input: ConnectorSourceTrialRequestSchema,
    output: ConnectorSourceTrialResponseSchema,
  },
  listRuns: {
    method: 'GET' as const,
    path: '/api/v1/automation/:name/runs',
    input: ListRunsRequestSchema,
    output: ListRunsResponseSchema,
  },
  getRun: {
    method: 'GET' as const,
    path: '/api/v1/automation/:name/runs/:runId',
    input: GetRunRequestSchema,
    output: GetRunResponseSchema,
  },
};
