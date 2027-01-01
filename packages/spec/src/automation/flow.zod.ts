// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import { z } from 'zod';
import { ROUTER_ADDRESSABLE_NAME_MESSAGE, ROUTER_ADDRESSABLE_NAME_PATTERN } from '../kernel/address-grammar';
import { ProtectionSchema } from '../shared/protection.zod';
import { MetadataProtectionFields } from '../kernel/metadata-protection.zod';
import { OverrideDeclarationFields } from '../kernel/override-declaration.zod';
import { EvaluatedExpressionInputSchema } from '../shared/expression.zod';

/**
 * Flow Node Types — **built-in seed set** (ADR-0018).
 *
 * Historically this `z.enum` *gated* `FlowNodeSchema.type`, which made the
 * closed protocol reject any plugin-registered node type — defeating the open
 * runtime registry (`registerNodeExecutor(type: string)`). Per ADR-0018 the
 * gate is removed: `FlowNodeSchema.type` is now a validated `string`, checked
 * against the live action registry at `registerFlow()` time, not frozen here.
 *
 * `FlowNodeAction` is **retained** as the canonical list of built-in type ids
 * (documentation + the seed descriptor set the engine registers at boot). It
 * no longer constrains authored flows — plugins extend the vocabulary.
 */
import { lazySchema } from '../shared/lazy-schema';
import { NON_BLANK_STRING } from '../shared/refinement-projection';
import { retryPolicyShape } from '../shared/retry-policy.zod';
import { strictObject } from '../shared/strict-object';
import { enumWithRetiredValues } from '../shared/retired-key';
import { collectFlowGraphs, parseFlowNodeRegions } from './control-flow.zod';
import { predicateSlotRefusal, resolveFlowNodeExpressions, type FlowNodeSiblingBlocks } from './flow-node-expression-paths';
import { flowNodeConfigRefusals } from './flow-node-config-refusals';
import { apiTriggerSecretRefRefusals } from './api-trigger-secret-ref.zod';
import { apiTriggerSignatureRefusals } from './api-trigger-signature.zod';
import { flowStartConfigRefusals } from './flow-start-config-refusals';
import { saveNoticePlacementRefusals } from './save-notice-placement';
import { concurrentPauseRefusals, sequentialPauseRefusals } from './flow-concurrent-pause';
import {
  FLOW_CONCURRENT_PAUSE_RULE_ID,
  FLOW_SEQUENTIAL_PAUSE_RULE_ID,
  reportAtRestToleratedRule,
} from './at-rest-tolerance';
// [#23543 F3] The loose `config` keys of the two sibling-block node types — one
// table, shared with the two D2 lifts that still run at rehydration.
import { siblingBlockLooseConfigRefusals } from './flow-sibling-block-loose-keys';
// [#23543 F5-http] The retired callout names, reserved inside the open node
// namespace — one table, shared with the D2 rename that still runs at
// rehydration and the engine's registration refusal.
import { FLOW_RESERVED_NODE_TYPES, reservedFlowNodeTypeRefusal } from './flow-reserved-node-types';
import { EndConfigSchema } from './builtin-node-config.zod';
// [#22572] The `$` names are the flow engine's at every binding door — the one
// rule, composed into a declared variable's `name` and judging an `assignment`
// node's targets below rather than re-spelled.
import { flowAssignmentTargets, flowBoundVariableNameRefusal, flowBoundVariableNameSchema } from './flow-bound-variable-name';
import { APPROVAL_NODE_TYPE, APPROVAL_REVISE_NODE_TYPE } from './approval.zod';
export const FlowNodeAction = z.enum([
  'start',              // Trigger
  'end',                // Return/Stop
  'decision',           // If/Else logic
  'assignment',         // Set Variable
  'loop',               // For Each
  'create_record',      // CRUD: Create
  'update_record',      // CRUD: Update
  'delete_record',      // CRUD: Delete
  'get_record',         // CRUD: Get/Query
  'http',               // Outbound HTTP callout (ADR-0018 M3) — canonical; outbox-backed when durable
  'notify',             // Outbound notification (ADR-0012) — dispatched via the messaging service
  'save_notice',        // Tell the person who made the triggering write what the save set in motion (#28251) —
                        //   record-triggered flows only; answered as the create/update `notice`
  'script',             // Custom action: call the registered function named by `config.function`
                        //   (+ `config.inputs`), resolved from `defineStack({ functions })`. The key
                        //   is REQUIRED — a node naming no callable is flagged at build and refused
                        //   at execute (#1870). The `actionType` dispatch branches (logger-backed
                        //   'email'/'slack', inline `config.script`) were retired in 17 (#4343):
                        //   use `notify` / a connector / a registered function instead.
  'screen',             // Screen / User-Input Element
  'wait',               // Delay/Sleep
  'subflow',            // Call another flow
  'map',                // Sequential multi-instance — per-item subflow, each may pause (ADR-0037 A2)
  'connector_action',   // Zapier-style integration action
  'parallel_gateway',   // BPMN Parallel Gateway — AND-split (all outgoing branches execute concurrently)
  'join_gateway',       // BPMN Join Gateway — AND-join (waits for all incoming branches to complete)
  'boundary_event',     // BPMN Boundary Event — attached to a host node for timer/error/signal interrupts
]);
export type FlowNodeAction = z.input<typeof FlowNodeAction>;

/**
 * The built-in node type ids as a plain string array — the seed set the
 * runtime registers descriptors for at boot. Consumers that need to know
 * "which types ship in the box" (vs plugin-contributed) read this.
 */
export const FLOW_BUILTIN_NODE_TYPES: readonly string[] = FlowNodeAction.options;

/**
 * Structural node types the engine handles without a registered executor
 * (the start sentinel and the end terminator). These are always legal
 * regardless of what executors are registered.
 */
export const FLOW_STRUCTURAL_NODE_TYPES: readonly string[] = ['start', 'end'];

/**
 * The node types a structured region body may not contain — the population the
 * `FlowSchema.superRefine` region rule below keys on, and the one its sibling,
 * the concurrent-branch rule (`flow-concurrent-pause.ts`), keys on too: two of
 * these on concurrent branches of one fan-out are refused for the same reason.
 *
 * ⚠️ **Read the contents, not the name.** This is NOT every type that can
 * pause; it is the four that pause UNCONDITIONALLY, on every execution, decided
 * by THIS flow's own text. The name predates that narrowing and is kept
 * deliberately: the identifier is in `api-surface/automation.json`, and
 * `check:api-surface` grades a removed export breaking — trading a whole-stack
 * major for a better name is a ruled decision of its own, ⛔ not a tidy-up to
 * make in passing.
 *
 * ⭐ The unconditional half of the pause-capable population, and that
 * distinction is the whole rule. Six shipped executors declare
 * `supportsPause: true` — read off the
 * `defineActionDescriptor({... supportsPause: true ...})` literals rather than
 * recalled: `screen` / `wait` / `subflow` / `map` in `service-automation`'s
 * builtins and `approval` / `approval_revise` in `plugin-approvals`, the same
 * six the ADR-0044 `resumeAuthority` default-flip migration entry names and
 * `check:resume-authority-declared` scans. Four of them pause from THIS flow's
 * own text, and those four are listed here.
 *
 * ⛔ `subflow` and `map` are deliberately NOT listed. They pause exactly when
 * the child flow their `config.flowName` names pauses — a DIFFERENT metadata
 * record, not in hand while this flow is parsed — so refusing them by type also
 * refuses `loop { map(synchronous child) }`, a shape that runs correctly today.
 * A parse-time rule refuses what is STATICALLY wrong; a region-contained node
 * that actually suspends is a fact only the run holds, and the engine's own
 * refusal is what meets it. Adding either type back here is a ruled decision,
 * not a fix — maintainer ruling, decision batch #153 item 1, letter D.
 *
 * ⚠️ **Not closed, and cannot be.** ADR-0018 made the node-type namespace open
 * — `FlowNodeSchema.type` is a validated `string` and a plugin registers new
 * types, pausing ones included, at run time. A parse has no registry, so a
 * plugin-contributed pausing type inside a region is NOT refused here; the
 * engine's own run-time refusal is what meets it. Extending this list is how a
 * first-party type joins the rule.
 */
export const FLOW_PAUSE_CAPABLE_NODE_TYPES: readonly string[] = [
  'screen',
  'wait',
  APPROVAL_NODE_TYPE,
  APPROVAL_REVISE_NODE_TYPE,
];

/*
 * ── Unknown-key strictness (#4001, ADR-0078) ────────────────────────────────
 *
 * The four AUTHORING schemas in this module (flow / node / edge / variable)
 * are `.strict()`: a key they do not declare is a loud, fixable parse error,
 * not a silent strip. Flows are the most AI-authored surface in the platform,
 * and an AI author + a silently dropped key is the worst combination — the
 * agent gets a success envelope and reports "done" over dead metadata
 * (cloud#688 / #2419 is exactly this class). A node's `config` stays an OPEN
 * record here: it is per-node-type, owned by the registered executor's
 * `configSchema` (#4027/#4040) and the ADR-0087 conversion layer — outer-shell
 * strictness must not close the plugin node-type namespace.
 *
 * Key lists are kept beside the schemas rather than derived from `.shape`
 * (bodies are allocated lazily; `flow.test.ts` drift-guards every entry).
 *
 * **Batch 11 closed the INNER blocks too.** Closing the four outer shells left
 * six nested authoring blocks on default `.strip` — `FlowNode.connectorConfig`
 * / `.position` / `.inputSchema` / `.waitEventConfig` / `.boundaryConfig` and
 * `Flow.errorHandling`. That is the shape this campaign keeps re-finding: a
 * guard put where the author who wrote it was standing. The outer gate rejected
 * `nodee:` at the node level while `connectorConfig: { connectorId, actionId,
 * params: {…} }` parsed clean and dispatched the action with **no inputs at
 * all** — the executor reads `input ?? {}`, so the whole mapped payload became
 * an empty object and the call succeeded against nothing.
 *
 * Note which cases those six were, and were not, hiding: a slip on a REQUIRED
 * key (`connectorID` for `connectorId`, `attachedToRef` for `attachedToNodeId`)
 * was always loud, because the required key then reads as missing. What
 * `.strip` swallowed is the OPTIONAL half — the input map, the retry budget,
 * `interrupting: false`, `required: true` — i.e. exactly the keys an author adds
 * to CONSTRAIN behaviour, dropped back to a permissive default without a word.
 *
 * They use {@link strictObject}, whose candidate list is read from the shape
 * itself, so these six need no drift-guard entry (and adding one would be the
 * second copy of the truth the helper exists to delete).
 *
 * Deliberately still open, both re-confirmed here rather than left to be
 * rediscovered: the node `config` slot (above), and
 * {@link FlowVersionHistorySchema} at the foot of this file (wire — see its own
 * note). One type-specific exception to the open slot (#14945): the structural
 * `end` node has no executor and no descriptor, so the flow parse is the ONLY
 * door its config passes through — {@link parseEndNodeConfig} applies
 * {@link EndConfigSchema} to it. For every other type the `config` SHAPE
 * stays open here (`FlowNodeSchema.config` is a `z.record`) and the executor's
 * contract is what closes it; the flow level reads into it through one judge,
 * `flowNodeConfigRefusals`, in the `FlowSchema` superRefine, and never
 * re-declares a type's shape. A VALUE rule reaches in (#17493): a blank string
 * in a slot the expression ledger declares with the `predicate` role is
 * refused — see the block there for its scope. A PRESENCE rule beside it
 * (#20316): a key the node's executor contract requires, left out, and a
 * `decision` branch list the executor cannot read. A builtin VALUE rule with
 * it (#21898): a value a builtin node's executor contract refuses, where the
 * build can know what the run will parse. And KEY MEMBERSHIP: the declared
 * `approval` and `approval_reassign` contracts are judged whole (#21850), and a key a builtin's executor
 * contract does not declare is refused (#21982) for every builtin
 * `builtinNodeConfigKeysJudged` names — every one, `try_catch` included since
 * its `retry` closed (#22343) — so this parse is the one judge of those keys at
 * every door, and `registerFlow`'s descriptor walk stands aside for them. A
 * plugin type's undeclared key, whose contract the spec does not declare, is
 * judged at `registerFlow` against its descriptor; the flow parse does not
 * judge those keys.
 */

/**
 * Flow Variable Schema
 * Variables available within the flow execution context.
 *
 * `defaultValue` is what makes **declared mean bound** (#4697). Without it a
 * declaration is documentation only: the engine binds an `isInput` variable
 * just when `params[name] !== undefined`, so every path that omits the
 * parameter leaves the name *unbound* — and conditions are strict CEL, where
 * reading an unbound name aborts the whole predicate rather than yielding
 * `false`. Measured on 17.0.0-rc.1 and re-measured on this shape:
 *
 * | expression      | X unbound                 | X = null | X = {f:1} |
 * | --------------- | ------------------------- | -------- | --------- |
 * | `X.f == 1`      | ABORT `Unknown variable`  | ABORT    | `true`    |
 * | `has(X.f)`      | ABORT `Unknown variable`  | `false`  | `true`    |
 * | `has(vars.X)`   | `false`                   | `true`   | `true`    |
 *
 * i.e. the guard an author reaches for first — `has(X.f)` — does not survive
 * the very case it is written for; only the `vars.`-scoped `has(vars.X)` tests
 * bindedness. That is why the answer here is a declared default rather than a
 * guard: a guard encodes "unanswered means no" into the predicate and leaves
 * the graph defect in place, while a default removes the unbound state.
 *
 * Reported from HotCRM (hotcrm#643): a screen collects a checkbox into
 * `createOpportunity`, the runner returns only the fields the user touched, and
 * the untouched path aborted the outgoing edge — a lead conversion that
 * persisted nothing. The workaround was an `assignment` node before every
 * screen, mirroring the screen field's own `defaultValue`.
 *
 * The value is **not** cross-checked against `type` — same posture as every
 * other `defaultValue` on the authoring surface (`mapping`, an action param, a
 * page state slot, a screen field): the declared `type` is itself an open
 * `string`, so there is no closed vocabulary to check against, and inventing
 * one here would be a new validation surface rather than this additive key.
 *
 * ## `objectName` — a start input that is a record id (#29425 ruling A)
 *
 * An input may declare that its value is the id of a record of a named
 * object. Every door that starts the flow by name judges the input as a
 * record, whether or not the definition reads it as one in plain sight: the
 * door loads it from the named object in the caller's own scope before the
 * run exists, refusing an unreadable id `404 RECORD_NOT_FOUND` and a value
 * that is not an id `400` naming the input. The declaration adds that load
 * beside any read the definition makes in plain sight, never in place of one.
 * An input without the declaration keeps the visible-read rule. The reader is
 * `flowDeclaredRecordReads` in `packages/runtime/src/flow-start-admission.ts`;
 * the key is also refused on a non-input (below) and linted
 * (`flow-input-unknown-object`).
 *
 * The spelling is `objectName`, the word the CRUD nodes already use for the
 * object they read, and ⛔ not a `type: 'record'` beside it: `type` already
 * carries `'record'` in the shipped corpus for a variable that holds a WHOLE
 * record (`examples/app-todo` `completedTask`, a `get_record`
 * `outputVariable`), so the same word would name an id on an input and a row
 * on every other variable. `type` stays the data type; the value an input
 * declared this way holds is the id the caller sent.
 *
 * Only an input carries it: nothing a caller sends reaches a variable that is
 * not an input, so a declaration there would load nothing and is refused
 * here rather than shipped as documentation.
 */
export const FlowVariableSchema = lazySchema(() => strictObject(
  {
    surface: 'this flow variable',
    aliases: {
      input: 'isInput',
      output: 'isOutput',
      default: 'defaultValue',
      initialValue: 'defaultValue',
      // The two in-repo words for "the object a reference points at": a
      // lookup field's `reference` and a time-relative trigger's `object`.
      reference: 'objectName',
      object: 'objectName',
    },
    history:
      'Until this shape was closed, these were dropped silently — the variable still parsed, so a ' +
      'mis-declared input/output contract shipped without a diagnostic.',
  },
  {
  // [#22572] A declared variable is a binding: never a `$` name, which is the
  // engine's — a declared `$record` is overwritten when the engine seeds its own
  // variables at run start, and a text slot refuses to read any other.
  name: flowBoundVariableNameSchema('variableName')
    .describe('Variable name — a name without a leading `$` (the `$` names are the flow engine\'s own), read as `{{ name }}`')
    .meta({ title: 'Name' }),
  type: z.string().describe('Data type (text, number, boolean, object, list)').meta({ title: 'Type' }),
  isInput: z.boolean().default(false).describe('Is input parameter').meta({ title: 'Input' }),
  isOutput: z.boolean().default(false).describe('Is output parameter').meta({ title: 'Output' }),
  defaultValue: z.unknown().optional()
    .describe(
      'Value bound at run start when no parameter supplies one — this is what makes a ' +
      'declared variable always bound. An explicitly supplied param wins, including ' +
      '`false` and `null`; the boundary is `params[name] !== undefined`.',
    )
    .meta({ title: 'Default Value' }),
  objectName: z.string().regex(/^[a-z_][a-z0-9_]*$/).optional()
    .describe(
      'Declares this input a record reference: its value is the id of one record of the named object ' +
      '(the object\'s snake_case name, e.g. `crm_account`). Only on an input (`isInput: true`). The contract: ' +
      'every door that starts the flow by name (the trigger route, an action of type flow over REST and MCP ' +
      'run_action, a declared endpoint of type flow) loads a declared input from this object in the caller\'s ' +
      'own scope before the run exists; an id the caller cannot read there is refused 404 RECORD_NOT_FOUND, and ' +
      'a value that is not an id is refused 400 naming the input. The load is added beside any read the ' +
      'flow\'s own definition makes of the input, never in place of one. An input without this declaration ' +
      'is judged as a record only where the flow\'s own definition reads it as a ' +
      'record id. `type` stays the data type: the variable holds the id the caller sent.',
    )
    .meta({ title: 'Record Object' }),
}).superRefine((variable, ctx) => {
  if (variable.objectName !== undefined && variable.isInput !== true) {
    ctx.addIssue({
      code: 'custom',
      path: ['objectName'],
      message:
        `\`objectName\` declares a start input a record reference, and \`${variable.name}\` is not an ` +
        'input: no value a caller sends reaches it, so nothing would load it from ' +
        `\`${variable.objectName}\`. Set \`isInput: true\` on it, or remove \`objectName\`.`,
    });
  }
}));

/**
 * Flow Node Schema
 * A single step in the visual logic graph.
 * 
 * @example Decision Node
 * {
 *   id: "dec_1",
 *   type: "decision",
 *   label: "Is High Value?",
 *   config: {
 *     // Bare CEL — braces are the #1491 trap and fail at registration.
 *     // Each `label` must match an out-edge's `label` to route anywhere;
 *     // when nothing matches, the `isDefault` out-edge is the fallback.
 *     conditions: [
 *       { label: "Yes", expression: "amount > 10000" },
 *       { label: "No", expression: "true" }   // catch-all, NOT the default path
 *     ]
 *   },
 *   position: { x: 300, y: 200 }
 * }
 */
/**
 * A flow node — **including** whatever ADR-0031 region its `config` holds (#4415).
 *
 * The `.transform()` is the point of this schema, not decoration. `config` is a
 * deliberately open `z.record` (ADR-0018), so a container's nested sub-graph —
 * `loop.config.body`, `parallel.config.branches[]`, `try_catch.config.try` /
 * `.catch` — used to sail through the parse untouched: the *same* bare-string
 * predicate came back as the canonical `{ dialect: 'cel', source }` envelope on a
 * top-level edge and stayed a raw string one level down, a stored shape that
 * depended on graph depth. #4381 closed that with a post-parse pass every caller
 * had to remember to run (`normalizeControlFlowRegions`), which is an unwritten
 * rule — exactly the #4347 defect generator: a new consumer takes `FlowParsed`
 * and uses it, half-parsed and looking finished.
 *
 * Now the schema does it, so "parsed" means parsed at every depth (Prime
 * Directive #1). Nesting needs no manual recursion: a region's `nodes` are
 * `z.array(FlowNodeSchema)`, so Zod re-enters this transform on the way down.
 *
 * ## Two mechanical traps this shape carries — read before editing
 *
 * **1. It is a `ZodPipe`, not a `ZodObject`.** `.strict().transform(…)` is the
 * ADR-0089 D3a shape that once crashed `z.toJSONSchema`'s `seen` table, and
 * `FlowNodeSchema` is reached lazily from three directions (`FlowSchema.nodes`,
 * `FlowRegionSchema.nodes`, `ParallelBranchSchema.nodes`). It works because
 * `lazy-schema.ts`'s `_zod` facade aliases the Proxy's `seen` entry onto the real
 * instance, and because the generators read a pipe's **authorable side** —
 * `pipeAuthorableSide` in `scripts/lib/zod-graph.ts` returns `def.in` for an
 * `a.transform(fn)` pipe. Measured on this schema (#4415): `gen:schema` emits
 * `automation/FlowNode.json (input shape)` with the same key set as before.
 * There is no `.shape` on this export any more — reach for {@link flowNodeObject}
 * if you need the object half.
 *
 * **2. `control-flow.zod.ts` and this module are a deliberate import CYCLE.**
 * The recursion is genuinely mutual (a node holds a region, a region holds
 * nodes), so the region schemas back-reference `FlowNodeSchema`/`FlowEdgeSchema`
 * through `z.lazy(() => …)`, and the object half below is a **hoisted `function`
 * declaration**. Both are load-bearing under `OS_EAGER_SCHEMAS=1` (which
 * `gen:schema` sets, bypassing the `lazySchema` Proxy): without them module
 * evaluation reads a `const` still in its TDZ and dies with
 * `ReferenceError: Cannot access 'FlowNodeSchema' before initialization` before
 * any test runs. `flow-region-cycle.test.ts` pins both import orders in eager
 * mode so that failure can never come back silently.
 */
export const FlowNodeSchema = lazySchema(() => flowNodeObject().transform(
  (node, ctx) => parseEndNodeConfig(requireTypeScopedConfig(parseFlowNodeRegions(node), ctx), ctx),
));

/**
 * Refuse a `wait` / `boundary_event` node that carries **no configuration block
 * at all** — the third half of the node transform above.
 *
 * ## The document this closes
 *
 * `eventType` has always been REQUIRED *inside* each block, so
 * `waitEventConfig: {}` was already a loud parse error. The BLOCK itself was
 * optional, which made "omit the key" and "omit the block" two documents with
 * two verdicts — and the accepted one was the silent one. That is the state a
 * freshly created node is in, so it is a document an author could really save:
 * measured end to end (PR #17937's `absent-config-node-characterization.test.ts`),
 * `engine.execute()` on a block-less `wait` node answered
 * `{ success: true, suspend: true }`, scheduled no job **though a job service was
 * answering**, wrote no `waitUntil`, and emitted not one log line at any level.
 * The run parked forever and reported success. The control — the same node with
 * `{ eventType: 'timer', timerDuration: 'PT1H' }` — armed the job and persisted
 * the deadline, so the zeros were a reading of this path and not of a dead
 * harness.
 *
 * ## Why refusal, and why no default
 *
 * Maintainer ruling, decision batch #127 item 5, verbatim and untranslated:
 * 「16678 具体解释，计划用哪个字段判断经理。其他同意」 — carrying option C′ as
 * presented: the protocol is the source of truth; a designer never invents a
 * default the protocol does not apply; a default the protocol *should* have is
 * declared by the protocol; **a required key has no "unset behaves as"**. So
 * `eventType` gets no `.default('timer')` here and none on the designer side
 * (objectui#9354 deletes those declarations): a wait node says what it waits
 * for, or it does not parse. A deliberate indefinite park, if one is ever
 * wanted, is its own declared `eventType` — never the absence of configuration.
 *
 * The alternative considered and NOT taken (triage's reading on the closed
 * duplicate #17939) was to warn and keep parsing. A warning on the authoring
 * path an AI agent drives is read by nobody: the agent gets a success envelope
 * and reports "done" over a flow that hangs.
 *
 * ## Where the refusal lands
 *
 * On the NODE contract, next to {@link parseEndNodeConfig} because both answer
 * the same question — "this node type owes a block the outer shape cannot
 * demand". Issues are raised under the block's own key, so a flow-level parse
 * reports a TOP-LEVEL node at `nodes[i].waitEventConfig`, the address
 * `formatZodError` prints for any other node key.
 *
 * ⚠️ A node nested in an ADR-0031 REGION BODY is refused at a different door, at
 * a different time — ⛔ it is NOT "checked exactly like a top-level one", and
 * saying so on a published surface would be false. {@link parseFlowNodeRegions}
 * parses each region slot with `safeParse` and, on a refusal, leaves that region
 * RAW and continues (its own comment says so: a refused region is left for
 * `validateControlFlow` to name). That policy predates this change and is not
 * specific to `waitEventConfig`. What refuses the nested node is the REGION contract —
 * `LoopConfigSchema` / `ParallelConfigSchema` / `TryCatchConfigSchema` — at
 * `body.nodes[i].waitEventConfig`, which is the same contract the container
 * node's executor parses its config through at execute time, so the nested shape
 * still cannot RUN; it is refused one door later and by node id. Both halves are
 * pinned in `flow.test.ts` ("nested in a region: the flow parse refuses the
 * `wait` node itself, and the REGION contract still refuses the missing block by
 * path"), and the ADR-0087 entry's `acceptanceCriteria` states the same thing
 * for whoever migrates a stack.
 *
 * ⚠️ Since #15646 a `wait` nested in a region body meets an EARLIER refusal than
 * either of those, and it is not about this block: a region body cannot durably
 * pause, so {@link FLOW_PAUSE_CAPABLE_NODE_TYPES} may not appear in one at all
 * and the flow parse says so on the node's `type`. ⛔ Do not read the paragraph
 * above as "a nested block-less `wait` parses" — it no longer does, for a
 * different reason. The two-door reading it describes still governs every node
 * type the region rule leaves alone.
 *
 * ⚠️ `boundary_event` gets the contract half ONLY: the platform registers no
 * executor for that type at all (`NO_EXECUTOR` plus a startup `warn`, measured
 * in the same characterization run), so unlike `wait` there is no silent
 * executor branch to retire behind this.
 *
 * ⚠️ The third sibling block, `connector_action`'s `connectorConfig`, is
 * required at the FLOW level instead — {@link connectorActionConfigRefusals},
 * walked by the `FlowSchema` superRefine — precisely because of the region
 * caveat above: a refusal here leaves a region-nested node admitted by the
 * flow parse. Read the reason there.
 */
function requireTypeScopedConfig<T extends {
  id?: unknown;
  type: string;
  waitEventConfig?: unknown;
  boundaryConfig?: unknown;
}>(node: T, ctx: z.RefinementCtx): T {
  if (node.type === 'wait' && node.waitEventConfig === undefined) {
    ctx.addIssue({
      code: 'custom',
      path: ['waitEventConfig'],
      message:
        "a `wait` node requires a `waitEventConfig` block saying what resumes it — the block is what "
        + 'the executor reads, and a node without one used to park the run forever while reporting '
        + 'success. Declare the resume condition, e.g. '
        + "`waitEventConfig: { eventType: 'timer', timerDuration: 'PT1H' }` for a delay (QUOTE the "
        + "number: a bare numeric string is read as milliseconds, so '60000' is a 60s wait), or "
        + "`waitEventConfig: { eventType: 'signal', signalName: 'order_paid' }` for an external "
        + "producer to resume. `eventType` is one of 'timer' | 'signal' | 'webhook' | 'manual' | "
        + "'condition' and has no default — an indefinite park is a declared `eventType`, never an "
        + 'absent block.',
    });
  }
  if (node.type === 'boundary_event' && node.boundaryConfig === undefined) {
    ctx.addIssue({
      code: 'custom',
      path: ['boundaryConfig'],
      message:
        'a `boundary_event` node requires a `boundaryConfig` block naming the host activity it '
        + 'watches and what fires it — without one the node declares nothing at all. Declare it, '
        + "e.g. `boundaryConfig: { attachedToNodeId: 'api_call', eventType: 'error', errorCode: "
        + "'TIMEOUT' }`. `eventType` is one of 'error' | 'timer' | 'signal' | 'cancel' and has no "
        + 'default. ⚠️ This node type is a BPMN interop representation: the runtime registers no '
        + 'executor for it, so a flow that reaches one at run time fails with NO_EXECUTOR — use a '
        + '`try_catch` region (ADR-0031) for native error handling.',
    });
  }
  return node;
}

/** The two `connectorConfig` keys the `connector_action` executor dispatches by. */
const CONNECTOR_DISPATCH_KEYS = ['connectorId', 'actionId'] as const;

/**
 * Every reason a `connector_action` node's `connectorConfig` cannot dispatch —
 * judged by the `FlowSchema` superRefine for every node the
 * `collectFlowGraphs` walk reaches (#20418). Each refusal carries its path
 * relative to the node.
 *
 * ## The document this closes
 *
 * The block is the node's whole contract: the executor
 * (`service-automation/builtin/connector-nodes.ts`) reads nothing else, and its
 * first act is `if (!cfg?.connectorId || !cfg?.actionId)` → a guard refusal.
 * The inner shape already required both keys as strings once the block was
 * written, so what the build doors still admitted was exactly the rest of that
 * read — measured on `FlowSchema.parse`, `AutomationEngine.registerFlow` and
 * `objectstack validate`, each answering "valid" and each followed by a run that
 * failed at the node every time:
 *
 *  - **the block absent** — `{ type: 'connector_action' }`, the shape of a node
 *    authored without its configuration, or with the keys left under `config`
 *    (since 18 each such key is refused on its own as well,
 *    `siblingBlockLooseConfigRefusals`; a stored row's lift completes the pair
 *    when it can);
 *  - **an id present and blank** — `connectorConfig: { connectorId: '',
 *    actionId: '' }` is the Studio designer's seed for a freshly added node, so
 *    a node added and saved before it is configured is this shape.
 *
 * ## Why blank is refused, not only absence
 *
 * The same rule the flow parse applies to a `decision` branch `label`
 * (`flowNodeConfigRefusals`' decision arm): where an executor reads a value raw,
 * the refusal states what that read needs, and a string that is blank after
 * trimming (`NON_BLANK_STRING`, the spec's one notion of blank) is refused with
 * the absent one. Refusing absence alone would leave the designer's seed —
 * which fails every run identically — admitted. A whitespace-only id is refused
 * too: the executor's `!value` lets it through, but a connector `name` is a
 * snake_case identifier, so it names nothing any dispatch can reach.
 *
 * ## Why at the flow level and not beside `requireTypeScopedConfig`
 *
 * Measured: a node-level refusal (the `wait` / `boundary_event` block rule) does
 * NOT reach a node nested in an ADR-0031 region body at this parse —
 * `parseFlowNodeRegions` leaves the refused region raw and `FlowSchema.safeParse`
 * of the flow answers `true` (the control: a block-less `boundary_event` in a
 * `loop` body). Judged in the flow walk, a nested node is refused at all three
 * doors, anchored where the author wrote it — the reach `flowNodeConfigRefusals`
 * has. And `FlowNodeSchema` stays the structural contract a designer seed is
 * held to on its own, while the flow the seed is saved into is refused.
 *
 * Only strings are judged: a block that is not an object, or an id that is not
 * a string, is refused by the node's own shape first, so it is never reported
 * twice.
 */
function connectorActionConfigRefusals(node: unknown): Array<{ path: PropertyKey[]; message: string }> {
  if (node === null || typeof node !== 'object') return [];
  const { type, connectorConfig } = node as { type?: unknown; connectorConfig?: unknown };
  if (type !== 'connector_action') return [];
  if (connectorConfig === undefined) {
    return [{
      path: ['connectorConfig'],
      message:
        'a `connector_action` node requires a `connectorConfig` block naming the connector and the action it '
        + 'dispatches — the block is the only thing its executor reads, and a node without one used to register '
        + 'and then fail every run that reached it. Declare it, e.g. `connectorConfig: { connectorId: \'slack\', '
        + 'actionId: \'chat.postMessage\', input: { channel: \'C0WINS000\', text: \'Done\' } }` — `connectorId` is '
        + 'the registered connector\'s `name`, `actionId` one of the action keys that connector declares, and '
        + '`input` (optional) the action\'s mapped inputs. Keys written under the node\'s `config` are not read: '
        + 'move `connectorId` / `actionId` / `input` from `config` into the block.',
    }];
  }
  if (connectorConfig === null || typeof connectorConfig !== 'object' || Array.isArray(connectorConfig)) return [];
  const block = connectorConfig as Record<string, unknown>;
  const out: Array<{ path: PropertyKey[]; message: string }> = [];
  for (const key of CONNECTOR_DISPATCH_KEYS) {
    const value = block[key];
    if (typeof value !== 'string' || NON_BLANK_STRING(value)) continue;
    const write = key === 'connectorId'
      ? 'the registered connector\'s `name` (e.g. `connectorId: \'slack\'`)'
      : 'one of the action keys that connector declares (e.g. `actionId: \'chat.postMessage\'`)';
    out.push({
      path: ['connectorConfig', key],
      message:
        `\`connectorConfig.${key}\` holds a string that is blank after trimming, so this \`connector_action\` `
        + 'node names nothing to dispatch to. Its executor refuses a node whose `connectorId` or `actionId` is '
        + 'empty — and a whitespace-only one matches no connector — so a flow carrying it used to register and '
        + `then fail every run that reached the node. Write ${write}, or delete the node until it is configured.`,
    });
  }
  return out;
}

/**
 * Parse a structural `end` node's `config` against {@link EndConfigSchema}
 * (#14945), the second half of the node transform above.
 *
 * Why here and not at an executor: `end` is in `FLOW_STRUCTURAL_NODE_TYPES` —
 * the engine terminates the run on reaching it without dispatching to any
 * executor, so neither of the two doors every other builtin's config passes
 * through exists for it (no descriptor `configSchema` at `registerFlow()`, no
 * execute-time `parse()`). Without this pass an `end` node carrying
 * `{ outcome: 'refused' }` and no `message`, or a `message` no outcome would
 * ever render, parsed clean and ran as a plain completion. Applied on the NODE
 * contract, and the parsed (defaulted) config is written back — `parsed` means
 * parsed, as for regions. A node with no `config` is left without one: the
 * default `outcome` is `completed` either way, and materialising a config
 * block on every plain terminal would be a shape change nobody asked for.
 *
 * Issues are re-raised under `['config', …]`, so a flow-level parse reports a
 * TOP-LEVEL node at `nodes[i].config.message` — the same address
 * `formatZodError` prints for any other node key. A hoisted `function` for the
 * same reason {@link flowNodeObject} is one (trap 2 above).
 *
 * ⚠️ This docblock used to say the pass ran "at the NODE level so an `end`
 * nested in a region is checked exactly like a top-level one". It does not, for
 * the same reason spelled out under {@link requireTypeScopedConfig} — read it
 * there rather than here, so the two cannot drift. Measured on this file:
 * `FlowNodeSchema.safeParse` of a top-level `end` carrying
 * `{ outcome: 'refused' }` and no `message` answers `false`, while
 * `FlowSchema.safeParse` of a flow whose `loop` body holds that identical node
 * answers `true` and only `LoopConfigSchema` refuses it, at
 * `body.nodes.0.config.message`. The refusal is real either way — the container
 * node's executor parses its config through that same region contract — but it
 * is a different door at a different time, so ⛔ do not read this pass as a
 * flow-level guarantee about region bodies.
 */
function parseEndNodeConfig<T extends { type: string; config?: unknown }>(node: T, ctx: z.RefinementCtx): T {
  if (node.type !== 'end' || node.config === undefined) return node;
  const parsed = EndConfigSchema.safeParse(node.config);
  if (!parsed.success) {
    for (const issue of parsed.error.issues) {
      ctx.addIssue({ ...issue, path: ['config', ...issue.path] });
    }
    return node;
  }
  return { ...node, config: parsed.data };
}

/**
 * The plain `ZodObject` half of {@link FlowNodeSchema} — its declared keys,
 * before the region transform turns the export into a `ZodPipe`.
 *
 * A hoisted `function` on purpose (see trap 2 above): under `OS_EAGER_SCHEMAS=1`
 * the `lazySchema` factory runs at module-evaluation time, and a `const` arrow
 * declared after it would still be in its temporal dead zone.
 */
function flowNodeObject() { return strictObject(
  {
    surface: 'this flow node',
    aliases: {
      configuration: 'config',
      settings: 'config',
      properties: 'config',
      options: 'config',
      params: 'config',
      parameters: 'config',
    },
    guidance: {
      inputs:
        '`inputs` is not a FlowNode key — a node\'s runtime inputs live under `config` ' +
        '(e.g. `config.inputs` for script/function nodes); `inputSchema` declares their types.',
    },
    history:
      'Until this shape was closed, these were dropped silently — the node still parsed, so a mis-placed ' +
      'config shipped as a step that quietly ignored it.',
  },
  {
  id: z.string().describe('Node unique ID').meta({ title: 'ID' }),
  // An open namespace (ADR-0018), with one closed exception: the retired
  // callout names are reserved and refused by name, naming `http` (#23543
  // F5-http). A `pattern` per name, like `DriverType`'s retired spellings, so
  // the refusal survives the JSON Schema projection. This reaches a top-level
  // node; a node in a region body is judged by the `FlowSchema` superRefine.
  type: Object.keys(FLOW_RESERVED_NODE_TYPES)
    .reduce(
      (schema, name) => schema.regex(new RegExp(`^(?!${name}$)`), reservedFlowNodeTypeRefusal(name)!),
      z.string().min(1),
    )
    .describe(
      'Action type — a built-in FlowNodeAction id or a plugin-registered node type. ' +
      'Validated against the live action registry at registerFlow() (ADR-0018), not by a closed enum. ' +
      "The retired callout names 'http_request', 'http_call' and 'webhook' are reserved and refused: use 'http'.",
    ).meta({ title: 'Node Type' }),
  label: z.string().describe('Node label').meta({ title: 'Label' }),
  
  /** Node Configuration Options (Specific to type) */
  config: z.record(z.string(), z.unknown()).optional().describe('Node configuration').meta({ title: 'Configuration' }),
  
  /**
   * Connector Action Configuration
   * Used when type is 'connector_action'
   *
   * This block — not `config` — IS the `connector_action` contract: the
   * executor reads nothing else (connector-nodes.ts, #4045). `input` is
   * optional to match what the executor and the designer actually do: the
   * executor dispatches with `input ?? {}`, and the Studio inspector's
   * keyValue editor omits an empty map entirely — so a required `input`
   * declared here turned a no-input action into a load failure nothing
   * downstream asked for.
   */
  connectorConfig: strictObject(
    {
      surface: "this connector_action node's `connectorConfig`",
      // The aliases are the four words the neighbouring surfaces use for the
      // same thing: `config.inputs` on a script node, `input` on the connector
      // ACTION descriptor, `params`/`parameters` in every integration product
      // an author (or an AI) imports vocabulary from. `inputs` is left to the
      // distance fallback — it is one edit away and gets there for free.
      aliases: {
        params: 'input',
        parameters: 'input',
        arguments: 'input',
        payload: 'input',
      },
      history:
        'Until this shape was closed, these were dropped silently — the block still parsed, so a whole ' +
        'mapped input map written under another word vanished and the executor ' +
        'dispatched the action with `input ?? {}`: a successful call carrying nothing.',
    },
    {
      connectorId: z.string().describe('Registered connector name'),
      actionId: z.string().describe('Action key declared by the connector'),
      // Served as authored, like every open map in a flow definition — an
      // outbound credential belongs in the connector's own `auth.credentialRef`
      // (ADR-0097 §3), never here. `@objectstack/lint`'s
      // `flow-credential-literal` advisory names a literal that reads as one.
      //
      // [#27968] Every value is a value slot of the expression ledger
      // (`FLOW_NODE_EXPRESSION_PATHS`' `connector_action` entry, rooted in this
      // block): the marker below declares it, the executor evaluates a CEL
      // envelope there before dispatch, and `registerFlow` and
      // `objectstack validate` judge it — a malformed envelope, and a `{…}`
      // template token in a string, are refused there. The value stays
      // `z.unknown()`: like every value slot in a node's open `config`, the
      // flow parse does not judge it.
      input: z.record(z.string(), z.unknown().meta({ xExpression: 'value' })).optional().describe(
        'Mapped inputs for the action. Each value is a literal, handed to the action as written, or a CEL value '
          + 'envelope `{ dialect: \'cel\', source }` evaluated in the run\'s scope before dispatch; a `{…}` template '
          + 'token in a string is refused when the flow is registered or validated. The flow definition, this map included, is served to every member who can '
          + 'read flows, so never put a credential here: the connector authenticates through its own '
          + '`auth.credentialRef`.',
      ),
    },
  ).optional().meta({ title: 'Connector Action' }),

  /**
   * UI Position (for the canvas).
   *
   * No alias table on purpose: `{ x, y }` is the same two keys React Flow (the
   * Studio canvas) and BPMN DI both use, so there is no neighbouring vocabulary
   * to import from — and the campaign's rule is that an alias entry is an
   * empirical claim, not a precaution. The distance fallback covers `X` / `Y`.
   */
  position: strictObject(
    {
      surface: "this node's canvas `position`",
      history:
        'Until this shape was closed, these were dropped silently — the block still parsed, so a canvas ' +
        'hint written beside x/y (a size, a third coordinate, a designer marker) was ' +
        'discarded, and the round-trip back through the designer could not tell it had ' +
        'ever been written.',
    },
    { x: z.number(), y: z.number() },
  ).optional().meta({ title: 'Canvas Position' }),

  /** Node-level execution timeout */
  timeoutMs: z.number().int().min(0).optional().describe('Maximum execution time for this node in milliseconds')
    .meta({ title: 'Timeout (ms)' }),

  /** Node input schema declaration for Studio form generation and runtime validation */
  inputSchema: z.record(z.string(), strictObject(
    {
      surface: "this node input parameter's declaration",
      guidance: {
        // A rename would be actively wrong here: `optional: true` and
        // `required: true` are opposite claims, so pointing an author at
        // `required` without saying to flip the value is the "confidently
        // wrong prescription" this campaign has shipped before. Say the flip.
        optional:
          'There is no `optional` on an input parameter — the polarity is the other way ' +
          'round. Write `required: false` (which is also the default, so the key can just ' +
          'be dropped); `optional: true` is `required: false`, and `optional: false` is ' +
          '`required: true`.',
      },
      history:
        'Until this shape was closed, these were dropped silently — the declaration still parsed, so a ' +
        'parameter constrained under a word we do not declare (`optional: false`) came ' +
        'back UNconstrained: `required` fell to its `false` default, and the engine\'s ' +
        'pre-execution check (`validateNodeInputSchemas`) then had nothing to require.',
    },
    {
      type: z.enum(['string', 'number', 'boolean', 'object', 'array']).describe('Parameter type'),
      required: z.boolean().default(false).describe('Whether the parameter is required'),
      description: z.string().optional().describe('Parameter description'),
    },
  )).optional().describe('Input parameter schema for this node').meta({ title: 'Input Schema' }),

  /**
   * Wait Event Configuration (for 'wait' nodes)
   * Defines what external event or condition should resume the paused execution.
   * Industry alignment: BPMN Intermediate Catch Events, Temporal Signals.
   */
  waitEventConfig: strictObject({
    surface: "this wait node's `waitEventConfig`",
    aliases: {
      // Different WORD, same intent — none of these is within edit distance of
      // the key it means. `duration`/`delay` are what the two neighbouring
      // retry/timer shapes in this repo call a millisecond span.
      event: 'eventType',
      signal: 'signalName',
      duration: 'timerDuration',
      delay: 'timerDuration',
    },
    guidance: {
      // Deliberately NOT an alias to `timeoutMs`: that key is a tombstone
      // (below) and pointing a typo at a removed key is how the campaign's own
      // helper once told an author to write something that gets rejected next.
      timeout:
        '`wait` has no timeout — nothing has ever failed or resumed a wait on a deadline ' +
        '(retired the two keys that claimed one). Use `timerDuration`, and QUOTE the ' +
        'number: the key is a string, and a bare numeric string is read as milliseconds, so ' +
        "`timerDuration: '60000'` is a 60s wait (`timerDuration: 'PT1M'` says the same in ISO 8601).",
    },
    history:
      'Until this shape was closed, these were dropped silently — the block still parsed, so a wait node ' +
      'whose resume condition the author spelled slightly wrong waited on nothing.',
  }, {
    /** Type of event to wait for */
    eventType: z.enum(['timer', 'signal', 'webhook', 'manual', 'condition'])
      .describe('What kind of event resumes the execution'),
    /** Duration to wait (ISO 8601 duration or milliseconds) — for timer events */
    timerDuration: z.string().optional().describe('ISO 8601 duration (e.g., "PT1H") or wait time for timer events'),
    /** Signal name to listen for — for signal/webhook events */
    signalName: z.string().optional().describe('Named signal or webhook event to wait for'),

  }).superRefine((wec, ctx) => {
    // A timer with nothing to count is the forever-hang in its second
    // spelling. `parseIsoDuration` is the executor's only source for the wake
    // deadline and it reads exactly this key: with no value it computes no
    // deadline, so no one-shot job is scheduled, no `waitUntil` is persisted
    // for a later boot's re-arm pass to find, and the node still answers
    // `{ success: true, suspend: true }` — a run parked until something
    // external calls `resume(runId)`, on a node whose author asked for a delay.
    // Refused at authoring instead, with the key named, for the same reason
    // `errorHandling.strategy: 'retry'` refuses `maxRetries: 0` above: a
    // declared capability the runtime does not deliver (PD #10) is a defect at
    // the contract, not a runtime degradation to log.
    //
    // Blank is absent. The value is a string and the executor's parse of `''`
    // (or of any whitespace) yields no duration at all, so accepting it here
    // would leave one byte of difference between the shape this refuses and a
    // shape that hangs identically.
    //
    // ⚠️ SCOPE: this refinement lives on the BLOCK, so it is NOT gated on
    // `type: 'wait'` — any node type carrying a `waitEventConfig` is held to it,
    // and a `start` node spelled `waitEventConfig: { eventType: 'timer' }`
    // parsed before this change and is refused after it. That is deliberate and
    // it only ever narrows; ⛔ do not "fix" it by gating on the node type, which
    // would re-admit the duration-less timer wherever the key is spelled.
    if (wec.eventType === 'timer' && (wec.timerDuration ?? '').trim() === '') {
      ctx.addIssue({
        code: 'custom',
        path: ['timerDuration'],
        message:
          "`waitEventConfig.eventType: 'timer'` requires a `timerDuration` — a timer wait with no "
          + 'duration computes no deadline, schedules no wake-up job and parks the run forever while '
          + "reporting success. State the wait, e.g. `timerDuration: 'PT1H'` (ISO 8601), and QUOTE a "
          + "bare number: the key is a string and a numeric string is read as milliseconds, so "
          + "`timerDuration: '60000'` is the same 60s wait as `'PT1M'`. For a pause with no deadline "
          + "use an `eventType` that names its resumer instead ('signal' / 'webhook' / 'manual' / "
          + "'condition') — `wait` has no timeout, so nothing ever fails or resumes a wait on a "
          + 'deadline it did not ask for.',
      });
    }
  }).optional().describe("Configuration for wait node event resumption. REQUIRED on a `type: 'wait'` node — the block is the whole contract, and a wait node without one parses into a run that parks forever reporting success. Under `eventType: 'timer'` a `timerDuration` is required too.").meta({ title: 'Wait Event' }),

  /**
   * Boundary Event Configuration (for 'boundary_event' nodes)
   * Attaches an event handler to a host activity node (BPMN Boundary Event pattern).
   * Industry alignment: BPMN Boundary Error/Timer/Signal Events.
   */
  boundaryConfig: strictObject({
    surface: "this boundary event's `boundaryConfig`",
    aliases: {
      // This block's own doc claims BPMN alignment, and `bpmn-interop.zod.ts`
      // exists so a third-party definition can be imported — so BPMN's OWN
      // attribute names are exactly the words an author arrives with.
      // `attachedToRef` and `cancelActivity` are verbatim BPMN 2.0 spellings
      // of the two keys below, and neither is within edit distance of it.
      attachedToRef: 'attachedToNodeId',
      attachedTo: 'attachedToNodeId',
      hostNodeId: 'attachedToNodeId',
      cancelActivity: 'interrupting',
      event: 'eventType',
      signal: 'signalName',
      duration: 'timerDuration',
    },
    history:
      'Until this shape was closed, these were dropped silently — the block still parsed, so BPMN\'s ' +
      '`cancelActivity: false` was discarded and `interrupting` fell to its `true` ' +
      'default: an event the author declared NON-interrupting cancelled the host ' +
      'activity anyway.',
  }, {
    /** ID of the host node this boundary event is attached to */
    attachedToNodeId: z.string().describe('Host node ID this boundary event monitors'),
    /** Type of boundary event */
    eventType: z.enum(['error', 'timer', 'signal', 'cancel'])
      .describe('Boundary event trigger type'),
    /** Whether the boundary event interrupts the host activity */
    interrupting: z.boolean().default(true)
      .describe('If true, the host activity is cancelled when this event fires'),
    /** Error code filter — only for error boundary events */
    errorCode: z.string().optional().describe('Specific error code to catch (empty = catch all errors)'),
    /** Timer duration — only for timer boundary events */
    timerDuration: z.string().optional().describe('ISO 8601 duration for timer boundary events'),
    /** Signal name — only for signal boundary events */
    signalName: z.string().optional().describe('Named signal to catch'),
  }).optional().describe("Configuration for boundary events attached to host nodes. REQUIRED on a `type: 'boundary_event'` node — without it the node names neither the activity it watches nor what fires it.").meta({ title: 'Boundary Event' }),
}); }

/**
 * [#27968] Every property of a flow node OTHER than `config` — the sibling
 * blocks `connectorConfig`, `waitEventConfig`, `boundaryConfig` and the rest —
 * as JSON Schema, keyed by the property name, memoized.
 *
 * The third channel the expression ledger's reconciliation ratchet reads
 * (`config-expression-ledger.test.ts` in `service-automation`), beside a
 * descriptor's `configSchema` and `getSchemalessNodeConfigJsonSchemas()`: a
 * `.meta({ xExpression })` marker inside a block declares a slot the ledger
 * roots in that block (`FlowNodeExpressionPath.block`), and the ratchet maps
 * the block to its node type through `FLOW_NODE_SIBLING_EXPRESSION_BLOCKS` —
 * every block is handed over, not only the listed ones, so a marker on a block
 * the ledger cannot address fails it instead of going unseen.
 *
 * Derived in `input` mode, like the schemaless channel, which is what carries
 * the markers through verbatim.
 */
let cachedFlowNodeSiblingBlockJsonSchemas: Readonly<Record<string, unknown>> | undefined;
export function getFlowNodeSiblingBlockJsonSchemas(): Readonly<Record<string, unknown>> {
  if (cachedFlowNodeSiblingBlockJsonSchemas === undefined) {
    const json = z.toJSONSchema(flowNodeObject(), {
      target: 'draft-2020-12',
      io: 'input',
      unrepresentable: 'any',
    }) as { properties?: Record<string, unknown> };
    const out: Record<string, unknown> = {};
    for (const [key, schema] of Object.entries(json.properties ?? {})) {
      if (key !== 'config') out[key] = schema;
    }
    cachedFlowNodeSiblingBlockJsonSchemas = out;
  }
  return cachedFlowNodeSiblingBlockJsonSchemas;
}

/**
 * Flow Edge Schema
 * Connections between nodes.
 */
export const FlowEdgeSchema = lazySchema(() => strictObject(
  {
    surface: 'this flow edge',
    aliases: {
      // n8n / mermaid / BPMN-tool vocabulary an author (or AI) imports wholesale.
      from: 'source',
      to: 'target',
      sourceid: 'source',
      targetid: 'target',
      expression: 'condition',
      when: 'condition',
      guard: 'condition',
    },
    history:
      'Until this shape was closed, these were dropped silently — the edge still parsed, so a branch ' +
      'predicate or endpoint the author wrote was quietly ignored.',
  },
  {
  id: z.string().describe('Edge unique ID').meta({ title: 'ID' }),
  source: z.string().describe('Source Node ID').meta({ title: 'From Node' }),
  target: z.string().describe('Target Node ID').meta({ title: 'To Node' }),
  
  /**
   * Condition for this path (only for decision/branch nodes).
   *
   * An EVALUATED slot (#15807): `AutomationEngine.evaluateCondition` runs it
   * at every traversal, reading `source` and nothing else, so it composes
   * `EvaluatedExpressionInputSchema` rather than `ExpressionInputSchema` —
   * the bare-string shorthand still normalizes to `{ dialect: 'cel', source }`,
   * but the string must be non-blank after trimming and an envelope must carry
   * a non-blank `source`. Under the persistence contract an `ast`-only
   * envelope, and a whitespace-only `source`, both parsed here, registered,
   * passed `objectstack validate`, and then landed in the evaluator's
   * empty-source arm and answered a SILENT `false`: a branch that quietly
   * never fired. Both are refused at authoring now, with
   * `EVALUATED_EXPRESSION_SOURCE_REQUIRED`.
   */
  condition: EvaluatedExpressionInputSchema.optional().describe(
    'Predicate (CEL) returning boolean used for branching. An evaluated slot: a bare non-blank CEL string, or an '
    + 'envelope carrying a non-blank `source` — an `ast`-only envelope, and a `source` that is blank after '
    + 'trimming, are refused at authoring because the engine evaluates `source` alone and would otherwise answer '
    + 'a silent `false`.',
  ).meta({ title: 'Condition' }),
  
  type: z.enum(['default', 'fault', 'conditional', 'back'])
    .default('default')
    .describe(
      'Connection type: default (normal flow), fault (error path), conditional (expression-guarded), '
      + 'or back (ADR-0044 declared back-edge — traversed normally at run time, but excluded from DAG '
      + 'cycle validation so a revise/rework loop can re-enter an earlier node)',
    )
    .meta({ title: 'Connection Type' }),
  label: z.string().optional().describe('Label on the connector').meta({ title: 'Label' }),

  /**
   * Default Sequence Flow marker (BPMN Default Flow semantics).
   *
   * When true, this edge is traversed only when NO sibling conditional edge of
   * the same source node matched — the "otherwise" branch. A default edge is
   * therefore not part of the unconditional parallel fan-out; when a conditional
   * sibling wins, this edge's target records a `skipped` step instead.
   *
   * Enforced by the engine's edge traversal since #4414 (now
   * `RunModule.traverseNext`). It had promised exactly this since it was
   * declared and had **zero readers** for as long: an
   * author who marked the fallback edge got an ordinary unconditional edge that
   * ran on every pass, alongside whichever branch actually matched. Combining it
   * with `condition` on the same edge is self-contradictory (BPMN forbids a
   * conditional default flow) and is flagged by the `os build` / `os validate`
   * flow linter, as is a second default edge out of the same node.
   */
  isDefault: z.boolean().default(false)
    .describe(
      'BPMN default flow: traverse this edge only when no sibling conditional edge of the same '
      + 'source node matched. Mutually exclusive with `condition`; at most one per source node.',
    )
    .meta({ title: 'Default Path' }),
}));

/**
 * What `errorHandling.strategy: 'continue'` is answered with. The conversion
 * `flow-error-strategy-continue-removed` writes `'fail'`, what the word always
 * did; the replacement is the author's choice, so the message offers both.
 */
const FLOW_ERROR_STRATEGY_CONTINUE_RETIRED =
  "`flow.errorHandling.strategy: 'continue'` was removed in @objectstack/spec 19.1.0 (ADR-0049) — it never had an "
  + "effect: such a flow stopped at the failed node, as `'fail'` does. Write `strategy: 'continue_on_error'` for a flow "
  + "that goes on past a failed node, or `strategy: 'fail'` for one that stops there. "
  + 'Coming from 18.x, start from 18 instead of 19.0. Run `os migrate meta --from 19.0` to list the mechanical edits for existing sources; `--write` applies the ones it can prove, and you apply the rest by hand.';

/**
 * Flow Schema
 * Visual Business Logic Orchestration.
 * 
 * @example Simple Approval Logic
 * {
 *   name: "approve_order_flow",
 *   label: "Approve Large Orders",
 *   type: "record_change",
 *   status: "active",
 *   nodes: [
 *     { id: "start", type: "start", label: "Start", position: {x: 0, y: 0},
 *       // Launch only on the transition into "submitted": without a start condition the
 *       // auto-approve write is itself an update and would launch the flow again.
 *       config: { objectName: "order", triggerType: "record-after-update",
 *         condition: "record.status == 'submitted' && previous.status != 'submitted'" } },
 *     { id: "check_amount", type: "decision", label: "Check Amount", position: {x: 0, y: 100} },
 *     { id: "auto_approve", type: "update_record", label: "Auto Approve", position: {x: -100, y: 200},
 *       config: { objectName: "order", filter: { id: { dialect: "cel", source: "record.id" } }, fields: { status: "approved" } } },
 *     // Each `connectorConfig.input` value is a literal, handed to the action as
 *     // written, or a CEL value envelope evaluated in the run's scope before
 *     // dispatch, e.g. `{ amount: { dialect: "cel", source: "record.amount" } }`.
 *     { id: "submit_for_approval", type: "connector_action", label: "Submit", position: {x: 100, y: 200},
 *       connectorConfig: { connectorId: "approvals_desk", actionId: "submit", input: { queue: "large_orders" } } }
 *   ],
 *   edges: [
 *     { id: "e1", source: "start", target: "check_amount" },
 *     // Conditions are bare CEL (ADR-0032). Reference fields directly —
 *     // `record.amount`, `previous.status`, `<var>.field` — and DO NOT wrap them
 *     // in `{…}` template braces: `{amount}` parses as a CEL map literal and fails.
 *     // On a record-triggered flow an optional field reads `null` when unset, and
 *     // `<` on null aborts the condition: test `!= null` first — `has()` does not.
 *     // e3 is the default edge: it takes every order e2 does not, so an order
 *     // with no amount goes to review instead of being auto-approved.
 *     { id: "e2", source: "check_amount", target: "auto_approve", condition: "record.amount != null && record.amount < 500" },
 *     { id: "e3", source: "check_amount", target: "submit_for_approval", isDefault: true }
 *   ]
 * }
 */
export const FlowSchema = lazySchema(() => strictObject(
  {
    surface: 'this flow',
    aliases: {
      steps: 'nodes',
      connections: 'edges',
      transitions: 'edges',
      links: 'edges',
      title: 'label',
    },
    guidance: {
      // `trigger` / `triggerType` were ALIASES pointing at `type` until an
      // author took the advice: `type` is the flow KIND
      // (`z.enum(['autolaunched', 'record_change', …])`), so the rename lands
      // on `Invalid option: expected one of "autolaunched"|…` one round later,
      // with the binding still nowhere — the `inputSchema.optional` case this
      // file already names, where a rename would be actively wrong. The trigger
      // does not move to `type`; it moves to the START node's `config`, which
      // is where `resolveFlowTriggerKind` (`automation/flow-trigger-kind.ts`)
      // and the engine's `ExtensionsModule.resolveTriggerBinding` read it from.
      trigger:
        '`trigger` is not a Flow field — a record-change flow binds its trigger on the ' +
        'START node\'s `config` (`{ objectName, triggerType, condition }`, where `triggerType` ' +
        'is a `record-*` token such as `record-after-create`), not at the flow top level; the ' +
        'flow-level `type` names the flow kind (`record_change`), not the binding.',
      triggerType:
        '`triggerType` is not a Flow field — it belongs on the START node\'s `config` ' +
        '(`{ objectName, triggerType, condition }`), where a `record-*` token such as ' +
        '`record-after-create` binds the lifecycle event; the flow-level `type` names the ' +
        'flow kind (`record_change`), not an event token.',
      object:
        '`object` is not a Flow field — a record-change flow binds its object on the ' +
        'START node\'s `config` (`{ objectName, triggerType, condition }`), not at the ' +
        'flow top level.',
      objectName:
        '`objectName` is not a Flow field — it belongs on the START node\'s `config` ' +
        '(`{ objectName, triggerType, condition }`), not at the flow top level.',
      schedule:
        '`schedule` is not a Flow field — a schedule flow declares its cron/interval as ' +
        '`config.schedule` on the START node, not at the flow top level.',
    },
    history:
      'Until this shape was closed, these were dropped silently — the flow still parsed, so a trigger ' +
      'binding or config the author wrote was quietly ignored.',
  },
  {
  /** Identity */
  name: z.string().regex(ROUTER_ADDRESSABLE_NAME_PATTERN, { message: ROUTER_ADDRESSABLE_NAME_MESSAGE }).describe('Machine name'),
  label: z.string().describe('Flow label'),
  description: z.string().optional(),

  /**
   * Terminal messages for the flow. Since #9414, carried on EVERY terminal
   * run — `execute()`'s exit, both `retryExecution()` exits, and the resume
   * exit — not only on `screen`-flow runs. The pair is set on the terminal
   * {@link AutomationResult} (`successMessage` on success, `errorMessage` on
   * failure) returned by any trigger route (e.g.
   * `POST /api/v1/automation/:name/trigger`), whether or not a UI is
   * listening; a `screen`-flow run additionally has the UI flow-runner show
   * `successMessage` as a toast instead of a generic "Done", and
   * `errorMessage` instead of the raw error. Reading this pair as
   * screen-flow-only was the alternative considered and rejected at #9414's
   * triage — narrowing the text would delete a declared, documented,
   * console-consumed capability to make a bug disappear — so treat the
   * screen-flow toast as one consumer, not the whole contract.
   *
   * Both are flow TEXT slots (#28054, `FLOW_TEXT_SLOTS` in
   * `flow-text-slot-template.ts`): `{{ }}` holes over the run's variables
   * (`'{{ enrolledCount }} contacts enrolled'`), rendered by the engine at the
   * terminal exit exactly like a refusing `end` node's `message` —
   * `successMessage` over the variables the run finished with, `errorMessage`
   * over the variables at the failure point — after it picks the translated
   * template (`flows.<flow>.successMessage` / `.errorMessage`) in the run's
   * locale. A hole over a variable the run never bound renders nothing, as in
   * every text slot. The doors judge them as they judge a node's text slot:
   * `registerFlow` and `objectstack validate` refuse a single-brace `{var}`
   * token (no placeholder, it would be sent as literal text) with its `{{ }}`
   * spelling, and a hole that does not compile.
   */
  successMessage: z.string().optional().describe('Text for a terminal success, carried on AutomationResult for every terminal run (not only screen flows); the screen-flow UI shows it as a toast instead of a generic "Done". A `{{ }}` template over the run\'s variables (`{{ enrolledCount }} contacts enrolled`), rendered when the run completes.'),
  errorMessage: z.string().optional().describe('Text for a terminal failure, carried on AutomationResult for every terminal run (not only screen flows); the screen-flow UI shows it as a toast instead of the raw error. A `{{ }}` template over the run\'s variables, rendered over the variables at the failure point.'),

  /** Metadata & Versioning */
  version: z.number().int().default(1).describe('Version number'),
  status: z.enum(['draft', 'active', 'obsolete', 'invalid']).default('draft').describe('Deployment status'),
  /**
   * [#34655, ADR-0126 §4] Whether a flow a PACKAGE ships starts switched on
   * where it is installed. `false` ships it switched OFF: on an installation
   * whose administrator has never switched it, it is not armed and does not
   * run, and an administrator turns it on with the packaged-flow switch
   * (`POST /api/v1/automation/:name/toggle`, Studio's Enabled switch on a
   * read-only package's flow). Absent or `true`: on, as every packaged flow
   * has always been.
   *
   * This is the default of the installation's switch, not a second switch.
   * The switch's state is the activation ledger (`sys_metadata_activation`):
   * a row there is an administrator's choice and wins over this key, so a
   * flow an administrator turned on stays on across a restart, an upgrade
   * and a reinstall, and one turned off stays off. (An "on" row counts only
   * when it names the package that holds the flow now; a legacy row naming no
   * package, or one naming a package that no longer holds it, leaves a flow
   * shipped off switched off.) With no row the flow follows this key, so a
   * later version of the package that changes it moves an installation
   * nobody switched.
   *
   * The default is the PACKAGE's: the key is read off the package's own body.
   * A declared `.custom` override armed in the package's place does not
   * change it in either direction, whatever the override declares; it is
   * switched by the same switch.
   *
   * `status` stays the AUTHOR's: `obsolete` / `invalid` disarm the flow for
   * every installation, and no switch overrides that. Ship a flow an
   * administrator may turn on as `status: 'active', defaultActive: false`.
   *
   * Only a flow a package ships has that switch. A flow authored in the
   * environment is switched by its `status`: registering one that declares
   * `defaultActive` is refused, a dry run of one is refused, and the stored
   * pass lists a stored one. A clone of a packaged flow drops the key, and an
   * unmanaged install copies `defaultActive: false` as `status: 'obsolete'`.
   */
  defaultActive: z.boolean().optional().describe('Packaged flows only: `false` ships the flow switched off, so it is not armed on an installation until an administrator turns it on with the packaged-flow switch (the activation ledger); the administrator\'s choice, once made, wins over this default across restarts and upgrades. Absent or `true`: switched on. `status` stays the author\'s switch: `obsolete`/`invalid` disarm the flow everywhere. A flow authored in the environment is switched by `status` and may not declare this key.'),

  /** Trigger Type */
  type: z.enum(['autolaunched', 'record_change', 'schedule', 'screen', 'api']).describe('Flow type'),
  
  /** Configuration Variables */
  variables: z.array(FlowVariableSchema).optional().describe('Flow variables'),
  
  /** Graph Definition */
  nodes: z.array(FlowNodeSchema).describe('Flow nodes'),
  edges: z.array(FlowEdgeSchema).describe('Flow connections'),
  
  // ADR-0049 / #1888 — ENFORCED. The service-automation engine establishes the
  // declared identity for the run's data operations and restores the caller's
  // context afterward: `system` runs elevated (a full-access, RLS-bypassing
  // system principal); `user` (default) runs as the human whose act is running
  // the current segment, so CRUD nodes' ObjectQL reads/writes respect that
  // user's row-level security.
  //
  // That human is the trigger user until a human decision, and the decider
  // after it: when an approval decision (approve or reject) resumes the run,
  // the nodes after it run with the decider's identity and permissions
  // together — their positions, permission sets and organisation peers,
  // resolved the way the decider's own request resolves them — while the nodes
  // before it keep the trigger user's. So a post-decision write is attributed
  // to the decider (`updated_by`, the audit log), and a post-decision node the
  // decider may not perform is refused, loudly, and the run reports it; a flow
  // whose approval must write what the approver may not declares `system`.
  // `system` flows keep system privileges; after the decision their attribution
  // user is the decider (`{ isSystem: true, userId: DECIDER }`, the shape the
  // approvals verdict mirror writes with), so their post-decision writes, and
  // `ctx.user` in the hooks those writes fire, name the decider too. A flow
  // with no human decision node runs as its trigger user throughout.
  //
  // [#25251, ruling 6354966423 letter B] …except identity assignment. The data
  // middleware refuses, ahead of its `isSystem` bypass, a governed write
  // (insert, update, delete, transfer, restore, purge) to `sys_user_position`,
  // `sys_user_permission_set`, `sys_invitation` or `sys_member` from a context
  // that carries `isSystem` AND a `flowRunId`, which is the context a `system`
  // run's data nodes write under. The answer is `PERMISSION_DENIED` (403) and
  // nothing is written. Reads of the four, and writes to every other object,
  // are unchanged. The remedy for position holdings and permission-set grants
  // is `runAs: 'user'`, so the ADR-0090 D12 delegated-administration gate
  // judges the user the run acts for; invitations and memberships change
  // through the organization endpoints. A platform writer whose system context
  // carries no flow run is unchanged.
  //
  // [Ruling record 6787890900] …nor a ledger. The same middleware, by the same
  // predicate, refuses an update, transfer, delete, purge or restore of an
  // object declared `managedBy: 'append-only'` (the audit log, the activity
  // feed and their siblings, read off the live registry) from a `system` run's
  // context, with `PERMISSION_DENIED`, and [ruling record 8013726162] an insert
  // unless the package that ships the flow, or the environment that stores it,
  // owns the object; reads are unchanged. A delete of a record a ledger row
  // references is refused whole, because the engine's clean-up of that
  // reference changes the ledger row under the run's context (seat decision on
  // the contract review).
  // A ledger's rows are written by its owner: for the platform's, a service whose
  // own system context carries no flow run.
  //
  // A run under `user` that resolves NO trigger user has nothing to scope to, so
  // its data operations are REFUSED (#3760). This is NOT a schedule-only case —
  // it is any run whose trigger supplied no user, and the commonest by far is a
  // record-change flow fired by a write that carried none (any `isSystem`
  // plugin/service write; `isSystem` does not suppress trigger dispatch, only
  // `skipTriggers` does). Declare `system` to make the elevation explicit.
  //
  // [ADR-0138 D2b] …except behind an anonymous door. The prescription above
  // used to cover "api triggers" without a word about WHICH api door, so an
  // author (an AI most of all) who followed it behind an `authRequired: false`
  // endpoint of `type: 'flow'` opened an anonymous, system-level entry point.
  // Publish now refuses that pair in both directions
  // (`api/endpoint-publish-gate.ts`, section (f)), and the text names the
  // exception and what serves that caller, so the describe and the refusal say
  // one thing.
  //
  // [ADR-0138 D2b, the step] A sub-flow declared `system` and started from a
  // parent's `subflow` or `map` step is refused (`PERMISSION_DENIED`) for a
  // run that began for a guest, for a run that names no user and carries no
  // system mark (`AutomationContext.startedBySystem`; a record-change run
  // never carries it), for a run acting for an AI service account (ADR-0151
  // D3), and for a run whose user's kind cannot be read. A run for a
  // signed-in person, or one carrying the system mark, starts it
  // (`service-automation/src/child-flow-start-admission.ts`).
  runAs: z
    .enum(['system', 'user'])
    .default('user')
    .describe(
      'Execution identity for the run: system = elevated (bypasses RLS) — system flows keep system privileges; after ' +
        'an approval decision their attribution user is the decider; user = the human whose act is running ' +
        'this segment: the trigger user until a human decision, the decider after it (RLS-respecting; the nodes ' +
        "after an approval decision run with the decider's identity and permissions, so a node the decider may " +
        "not perform is refused; a decision made through an OAuth-delegated agent runs them on the agent's " +
        "consented scope intersected with the decider's permissions). " +
        "Elevation does not reach identity assignment: a system run's governed writes (insert, update, delete, " +
        'transfer, restore, purge) to sys_user_position, sys_user_permission_set, sys_invitation and sys_member ' +
        "are refused with PERMISSION_DENIED; declare user for position holdings and permission-set grants (the " +
        'ADR-0090 D12 delegated-administration gate then judges the user the run acts for), and change invitations ' +
        'and memberships through the organization endpoints. ' +
        "Nor does it reach a ledger: a system run's update, transfer, delete, purge or restore of an object declared " +
        "managedBy: 'append-only' (the audit log, the activity feed and their siblings) is refused with " +
        'PERMISSION_DENIED, and so is its delete of a record such a ledger row references, because that delete ' +
        'would change the ledger row; its insert into one is refused too, unless the app that owns the flow owns the ' +
        'object. ' +
        "Nor does it lift the organization wall: a system run for a user has its reads and writes judged by that " +
        "user's organization wall. A write whose own data names an organization outside it, or empties a record's " +
        'organization, is refused with PERMISSION_DENIED. Where the wall denies the user (no active organization under isolated, no ' +
        "membership under group), its reads of an organization's records return none, its deletes remove none, and " +
        'its other writes are refused with PERMISSION_DENIED. A run that began for no caller is not judged by it, ' +
        'after an approval decision too. ' +
        "A record-change run fired by a guest's write (a public form submission, a write through an anonymous door) " +
        "keeps that guest origin and has its reads and writes judged by the guest's organization wall, as an " +
        'elevated hook under the same write is, after an approval decision too: the decider is its attribution ' +
        "user and never widens that boundary, and a run that a write of its decided segment starts keeps the same boundary. " +
        'A segment that runs as its decider (user after a decision, or a user sub-flow started after one) writes as ' +
        'the decider, and a run that write starts begins for the decider. ' +
        'A run with no trigger user has no identity to scope to, so under user its data operations are REFUSED — ' +
        'declare system to make the elevation explicit. This covers schedule/time-relative/api triggers AND any ' +
        'record-change flow fired by a write that carried no user. Except behind an anonymous door: publish refuses ' +
        'system on a flow that an authRequired: false endpoint of type flow triggers (ADR-0138 D2b); serve that caller ' +
        "through an authenticated endpoint, the flow's signed inbound hook, or a public form. " +
        "A sub-flow declared system and started from a parent's subflow or map step is refused with " +
        'PERMISSION_DENIED for a run that began for a guest, for a run that names no user and carries no system ' +
        'mark (a record-change run never carries it, whatever wrote the record), for a run acting for an AI ' +
        "service account, and for a run whose user's kind cannot be read; a run for a signed-in person or with the " +
        'system mark starts it. Put the elevated steps in the entry flow itself (a record-change flow declared ' +
        'system runs them), or start them from an entry a signed-in user or a schedule reaches. ' +
        'For a run that began for a guest or names no user, a sub-flow declared user does the work only after a ' +
        'human decision, when it runs as the decider: before one the run still names no user, and its data steps ' +
        'are refused. A run that names a user (an AI service account, a user whose kind cannot be read) can ' +
        'declare the sub-flow user. ' +
        'Under either value, a signed-in person who starts the flow by name is a member of an organization: one who ' +
        'is a member of none is refused with PERMISSION_DENIED until they are given a membership. An endpoint that ' +
        'needs no sign-in (authRequired: false) serves them as a guest, for a flow declared user only: the run names ' +
        'no user, so its data steps are refused before a human decision.',
    ),

  /**
   * Who may START this flow — the flow-level twin of an action's
   * `requiredPermissions` (ADR-0066 D4), same value shape, same check
   * (ruling record 6377848497, letter A).
   *
   * Checked by every door that starts a flow by name — the trigger route
   * (`POST /automation/:name/trigger`), an action of `type: 'flow'` (REST
   * `/actions` and the MCP `run_action` bridge) and a declared endpoint of
   * `type: 'flow'` — in the one shared start check
   * (`packages/runtime/src/flow-start-admission.ts`). A caller that is not the
   * system principal must hold EVERY named capability, or the door answers
   * `403 PERMISSION_DENIED` (ADR-0112) and nothing runs.
   *
   * The action door INHERITS it: an action that starts this flow is gated by
   * this list even when the action declares none, so the app states it once,
   * on the thing it protects. An action that declares its own list keeps it,
   * and a caller at that door needs both.
   *
   * A child flow started from a parent's `subflow` step, or from a `map` step
   * for one of its items, admits the acting user against this list too, with
   * the same capability check (#33684 comment 7450613672, which supersedes the
   * subflow pass-through clause of 6377848497; the rest of 6377848497 still
   * stands for the entry doors): the user the run acts for must hold every named
   * capability, whatever the parent's `runAs`, or the step fails with the
   * same `PERMISSION_DENIED` refusal and the child never starts. A run that
   * names a user is judged as that user, whatever else it carries. A run that
   * names no user starts it as the system principal does only when it carries
   * the system mark (`AutomationContext.startedBySystem`) and did not begin
   * for a guest; only the server's own system producers set the mark: a
   * schedule, a time-relative sweep, and a door the system principal itself
   * calls. A record-change run never carries it, whatever wrote the record.
   * Every other run that names no user (a signed inbound hook, every
   * record-change run, a public form's submission) holds no capability there:
   * a child that names any capability fails the step with the same refusal.
   * Grants that cannot be read admit no capability.
   *
   * This is the platform's answer to "who may start an elevated `screen` /
   * `api` flow" — gate on it rather than on `current_user.positions` inside
   * the flow, which is not an authorization input.
   */
  requiredPermissions: z
    .array(z.string())
    .optional()
    .describe(
      '[ADR-0066 D4] Capabilities required to START this flow, the flow-level twin of an action\'s ' +
        'requiredPermissions. Checked at every door that starts a flow by name (the trigger route, an action of ' +
        'type flow over REST and MCP run_action, a declared endpoint of type flow): a caller that is not the system ' +
        'principal must hold every named capability, or the door answers 403 PERMISSION_DENIED and nothing runs. ' +
        'An action that starts this flow inherits the list even when it declares none; one that declares its own ' +
        "needs both. A child flow started from a parent's subflow step, or from a map step for an item, is " +
        'held to the same capability check against the user the run acts for, whatever the parent runAs: a user missing a ' +
        'capability fails the step with the same PERMISSION_DENIED refusal and the child never starts; a run that ' +
        'names a user is judged as that user; a run with no user starts it as the system principal only with the ' +
        'system mark (startedBySystem) and only when it did not begin for a guest; only the server sets the mark ' +
        '(a schedule, a time-relative sweep, a door the system principal calls), and a record-change run never ' +
        'carries it, whatever wrote the record; every other run with no user (a signed inbound hook, every ' +
        'record-change run, a public form submission) holds no capability, so a child that names any capability ' +
        'fails the step with the same refusal. Grants that cannot be read admit no ' +
        'capability. Use this, not ' +
        'current_user.positions inside the flow, to say who may start an elevated (runAs: system) screen or api flow.',
    ),

  /**
   * Error Handling Strategy.
   *
   * The retry knobs are the converged `RetryPolicySchema` contract, shared with
   * `job.retryPolicy` and a `try_catch` node's `retry` (#4661 + #4964 — see
   * `shared/retry-policy.zod.ts`; `ETLPipeline.retry` did the same until #6414
   * retired the L2 ETL layer). Until 17 this block spelled the base delay
   * `retryDelayMs` while the converged policy spelled it `backoffMs`, so an
   * author who read the newer file and brought the word here had it silently
   * stripped (pre-批 11) or rejected (post-批 11) — being punished for learning
   * the canonical spelling. `strategy` stays here: it selects *whether* the
   * policy runs, it is not part of the policy.
   *
   * **These defaults are the only defaults** (#4247). The engine reads the
   * parsed block field-by-field with no fallback of its own — `retryExecution`
   * used to carry `errorHandling.maxRetries ?? 3` beside a schema that said
   * `.default(0)`, so "how many times does an under-specified flow retry?" had
   * two answers and the winner depended on whether that flow had been through
   * `FlowSchema` (0) or hand-built and fed to the engine directly (3). One
   * contract, one number: whatever this block parses to is what runs.
   *
   * The retry knobs are read **only** under `strategy: 'retry'`; `'fail'` and
   * `'continue_on_error'` ignore them (a fully spelled-out block under `'fail'`
   * is common and stays legal).
   *
   * **`'continue_on_error'` passes over a failed node.** The node is recorded
   * as failed and the run goes on down its ordinary out-edges, inside `loop`
   * and `parallel` bodies too; the `try` region of a `try_catch` is the
   * exception, because its `catch` is the handling the author drew. What still
   * ends the run: a node that decides the way and could not (a `decision`, an
   * edge condition, an approval, screen or wait that did not open), a guard or
   * schema refusal, a refusing `end`, and a failure inside an open transaction.
   * A later node that reads what the failed node would have written fails too,
   * so no blank value is sent. The run completes, and `summary.failed` counts
   * the failed nodes. The rule lives in
   * `packages/services/service-automation/src/continue-on-error.ts`.
   *
   * **A durable pause ENDS the retry-governed segment** — ruled deliberate,
   * not an omission. `strategy: 'retry'` describes ONE synchronous dispatch;
   * when a run parks on an `approval`, `screen` or `wait` node (ADR-0019) the
   * continuation is a new segment outside it, and a failure after the resume
   * gets exactly one attempt. Measured, both directions: `SuspendedRun`
   * carries no attempt state (nothing to inherit across the pause) and the
   * resume path never consults this block (nothing would read it if it did).
   * The alternative — resume inherits the remaining budget — is the recorded
   * revisit path, not the contract: it would need a field on the persisted
   * snapshot plus an answer for a flow republished mid-pause with a different
   * `maxRetries`, and no deployment has asked for it. It is also what the
   * knobs can honestly promise: `backoffMs`/`backoffMultiplier`/`jitter`
   * model an in-process loop, which a pause of arbitrary duration is not.
   *
   * The authoring consequence is the part that belongs to the author, so it
   * is stated on the block's own `.describe()` too: to protect the half of a
   * flow that runs AFTER the pause, give that half its own failure handling
   * in the flow — a `try_catch` node with its own `retry` around the
   * post-resume work, or per-node `fault` edges to a handler. The pin for
   * this behaviour is
   * `packages/services/service-automation/src/retry-attempt-pause.test.ts`;
   * changing it is a contract change, not a test fix.
   */
  errorHandling: strictObject({
    surface: "this flow's `errorHandling` block",
    aliases: {
      // Every one of these is a real, in-repo spelling of the same knob on a
      // NEIGHBOURING retry surface — which is what makes this table an
      // empirical claim rather than a guess about typos:
      //   `integration/connector.zod.ts` RetryConfig → `initialDelayMs`,
      //     `maxDelayMs`.
      // `retries`/`attempts` are the plain-English forms; `onError` is n8n's
      // word for the strategy switch.
      //
      // `backoffMs` was HERE until #4964, pointing at `retryDelayMs` — i.e.
      // this table used to punish an author for having read the newer file
      // (`shared/retry-policy.zod.ts` tombstoned `retryDelayMs` as "the
      // automation-side spelling" in #4661, and then this surface still
      // demanded it). The alias is gone because the divergence is gone: the
      // block now builds from `retryPolicyShape()`, `backoffMs` IS the key,
      // and `retryDelayMs` is the tombstone that arrives with it.
      initialDelayMs: 'backoffMs',
      maxDelayMs: 'maxRetryDelayMs',
      retries: 'maxRetries',
      attempts: 'maxRetries',
      onError: 'strategy',
    },
    guidance: {
      // NOT an alias. `maxAttempts` (connector RetryConfig) counts the FIRST
      // attempt; `maxRetries` counts the ones after it. A bare rename would
      // silently change the number's meaning by one — the exact shape of the
      // four wrong prescriptions this campaign shipped and had to withdraw.
      maxAttempts:
        '`maxAttempts` is the connector/RetryConfig spelling and INCLUDES the first attempt; ' +
        'flow `errorHandling` counts retries AFTER it. Write `maxRetries: <maxAttempts - 1>` ' +
        '— renaming the key alone would quietly run one attempt more than you asked for.',
      fallback:
        'There is no fallback node on `errorHandling` (`fallbackNodeId` was removed in 17 — ' +
        'the engine never read it). Draw a per-node FAULT EDGE from the failing node ' +
        'to the handler node instead.',
      fallbackNode:
        'There is no fallback node on `errorHandling` (`fallbackNodeId` was removed in 17 — ' +
        'the engine never read it). Draw a per-node FAULT EDGE from the failing node ' +
        'to the handler node instead.',
    },
    history:
      'Until this shape was closed, these were dropped silently — the block still parsed, so a retry budget ' +
      'or backoff the author configured was replaced by this block\'s defaults without a word. ' +
      'The retry keys are now the converged `RetryPolicySchema` contract, so a spelling ' +
      'learned on `job.retryPolicy` or a `try_catch` node\'s `retry` is correct here too.',
  }, {
    // `'continue'` was accepted and never read until protocol 19: such a flow
    // stopped at the failed step, as `'fail'` does. The working value carries a
    // NEW word because the old one is converted to `'fail'` at every load of a
    // stored flow, so it must never gain a second meaning.
    strategy: enumWithRetiredValues(['fail', 'retry', 'continue_on_error'], { continue: FLOW_ERROR_STRATEGY_CONTINUE_RETIRED })
      .default('fail')
      .describe("How to handle node execution errors. 'fail' ends the run at the failed node. 'retry' starts the whole flow over, and governs ONE synchronous dispatch: a durable pause (approval/screen/wait) ends the retry-governed segment, so a failure after the run resumes is not retried. 'continue_on_error' records the failed node and goes on down its ordinary out-edges; a `fault` edge on the node is taken first, and a node that decides the way (a decision, an approval, a screen, a wait), a refusal and an open transaction still end the run."),

    // ── The retry policy itself: ONE declaration (#4964) ────────────────
    // `maxRetries` / `backoffMs` / `backoffMultiplier` / `maxRetryDelayMs` /
    // `jitter`, plus the `retryDelayMs` tombstone, all arrive from
    // `shared/retry-policy.zod.ts`. Before #4964 they were hand-copied here,
    // and the copy had drifted in exactly one word — this block spelled the
    // base delay `retryDelayMs` where the converged policy spells it
    // `backoffMs`. Every other key, bound and default already matched, which
    // is what made the divergence so durable: it looked reviewed.
    //
    // The spread is what keeps that from happening again. A key added to the
    // policy lands on all three surfaces at once, instead of on the ones
    // whoever added it happened to grep for.
    ...retryPolicyShape(),

    // The ONE site-specific override, and it is prose only — same type, same
    // bounds, same default, all still single-sourced above. `.describe()`
    // lands in `content/docs/references/`, and the flow surface has a reading
    // the other two do not: the count is read only under `strategy:
    // 'retry'`, where the `superRefine` below then requires >= 1 (#4247).
    // Default 0 = "no retries" is the right reading for the two strategies
    // that never retry; under `'retry'` it would mean "retry, zero times",
    // refused below rather than defaulted to some count, because a retry
    // re-runs the WHOLE flow (CRUD side effects and all) and nobody should
    // have that number picked for them.
    maxRetries: retryPolicyShape().maxRetries
      .describe("Retry attempts after the initial one. Read only under strategy: 'retry', which requires >= 1; 0 (the default) means no retry."),

  }).superRefine((eh, ctx) => {
    // `strategy: 'retry'` with 0 attempts is `strategy: 'fail'` wearing a
    // different label — the flow runs once and stops. That is a declared
    // capability the runtime does not deliver (AGENTS.md Prime Directive #10
    // corollary), and omitting `maxRetries` produced exactly it. Refuse the
    // combination in both spellings — written 0 and defaulted 0 — so the
    // attempt count is stated wherever retrying is asked for.
    if (eh.strategy === 'retry' && eh.maxRetries < 1) {
      ctx.addIssue({
        code: 'custom',
        path: ['maxRetries'],
        message:
          "`errorHandling.strategy: 'retry'` requires `maxRetries` >= 1 — retrying zero " +
          "times is exactly `strategy: 'fail'`, so a flow that omits the count (it " +
          'defaults to 0) or writes 0 never retries. State the attempts explicitly ' +
          "(e.g. `maxRetries: 3`), or use `strategy: 'fail'` if no retry is wanted. " +
          'Note a retry re-runs the WHOLE flow, so side-effecting nodes run again.',
      });
    }
  }).optional().describe("Flow-level error handling configuration. A durable pause ends the retry-governed segment: strategy: 'retry' describes one synchronous dispatch, so a run that parks on an approval/screen/wait node and later resumes gets one attempt for anything that fails after the pause. Protect the post-pause half with its own failure handling in the flow — a try_catch node's retry around the post-resume work, or fault edges to a handler node."),
  /**
   * ADR-0010 §3.7 — Package-level protection envelope. Package
   * authors declare lock policy here, in a code package's source;
   * the loader translates it into the private `_lock` envelope at
   * registration time and strips this block. The metadata API's
   * save door does not translate it and refuses it (`400
   * VALIDATION_ERROR`), so that door never stores it. See
   * `shared/protection.zod.ts`.
   */
  protection: ProtectionSchema.optional().describe(
    'Package author protection block — lock policy for this flow.',
  ),

  // ADR-0010 — runtime protection envelope (internal — set by loader).
  ...MetadataProtectionFields,
  // ADR-0146 D2 — the override declaration (authored; travels with the item).
  ...OverrideDeclarationFields,

}).superRefine((flow, ctx) => {
  // Two hand-authored id spaces, one rule each, one shape — a later occurrence
  // of an already-declared id raises one `custom` issue anchored on the LATER
  // element and naming BOTH positions, so the formatted error points at the
  // one to rename.
  //
  // Nodes (#15713, one space at every depth since #16134): every edge's
  // `source` / `target` names a node by id and the engine picks out-edges by
  // `source`, so two nodes sharing an id make every edge from that id ambiguous
  // — whichever node wins is decided by array order, silently. A flow has ONE
  // node-id space: its top-level `nodes[]` and every ADR-0031 region body
  // (`loop` / `try_catch` / `parallel`, at every depth) share it, so the walk
  // is `collectFlowGraphs` — the top-level graph first, then each region in
  // document order, depth first — and "already declared by" is the earlier
  // position in that walk, named as a top-level index (`nodes[1]`) or a region
  // path (`loop 'sweep' body → nodes[0]`). This is the one refusal an author
  // meets at every depth the walk reaches: `collectFlowGraphs` stops at
  // `MAX_REGION_DEPTH` (the ceiling `parseFlowNodeRegions` shares), so a region
  // nested beyond it is left raw and stays `validateControlFlow`'s — there
  // `analyzeRegion`'s own `duplicate node id` line is the only refusal of a
  // within-region duplicate (a cross-region collision past the ceiling is not
  // judged), and it also guards `bpmn-mapping`'s raw-region caller. Kept.
  const firstNodeLocationById = new Map<string, string>();
  for (const graph of collectFlowGraphs(flow)) {
    graph.nodes.forEach((node, index) => {
      // A region its own schema refused stays raw (`parseFlowNodeRegions`), so
      // an element here may carry no string id at all; the region refusal in
      // `validateControlFlow` owns that shape, and this rule judges only the ids
      // an author actually wrote.
      const id: unknown = (node as { id?: unknown } | null)?.id;
      if (typeof id !== 'string') return;
      const location = graph.scope ? `${graph.scope} → nodes[${index}]` : `nodes[${index}]`;
      const first = firstNodeLocationById.get(id);
      if (first === undefined) {
        firstNodeLocationById.set(id, location);
        return;
      }
      ctx.addIssue({
        code: 'custom',
        path: [...graph.path, 'nodes', index, 'id'],
        message:
          `Duplicate node id \`${id}\` — \`${location}\` reuses the id already declared by ` +
          `\`${first}\`; every node id in a flow must be unique. Rename one of them: a ` +
          "node id is the handle every edge's `source`/`target` resolves and a designer, a BPMN " +
          'export or a flow diff keys on, so a collision routes edges by array order silently ' +
          'rather than failing loudly. The id space is one across the whole flow — the ' +
          'top-level `nodes[]` and every region body (`loop` / `try_catch` / `parallel`, at ' +
          'every depth) share it — so a region node may not reuse an id declared outside its ' +
          'region either.',
      });
    });
  }

  // What a structured region body may NOT contain (#15646, absorbing #18112).
  //
  // Two refusals, one rule family, because they are one limit read twice: an
  // ADR-0031 region body (`loop` / `try_catch` / `parallel`, at every depth the
  // walk above reaches) runs SYNCHRONOUSLY inside the enclosing run — it can
  // neither park that run on a durable pause nor end it. #3267 ruled that limit
  // 禁 rather than a gap to be filled, so this is its authoring-time
  // enforcement, ⛔ not an interim.
  //
  //   PAUSE — the engine converts a suspension raised inside a region into an
  //   error at the region boundary, but the executor has already written its
  //   progress state into the ENCLOSING scope by then. Contain that error in a
  //   `try_catch` and the residue is read back as progress by the next entry to
  //   the same node: measured on `loop { try_catch { map(pausing child) } }`,
  //   iteration 3 read `started === collection.length`, ran nothing, and
  //   returned SUCCESS with `summary.failed = 0`. A sweep that reports green
  //   having done nothing is the worst available failure.
  //
  //   ⛔ Read that measurement for the MECHANISM, not for this rule's reach:
  //   the shape it was taken on is a `map`, and a `map` is not judged here (see
  //   below). What the parse removes is the half it can see — the node types
  //   that pause whatever any other record says. The measured shape itself is
  //   still declarable, and is met at RUN time; making that run-time refusal
  //   loud instead of silent is the `domain:services` half of the same ruling.
  //
  //   END — an `end` inside a region is a no-op today whatever its `outcome`,
  //   and a refusing one is converted into a region error at exactly the
  //   boundary above (#15788). Neither is what the author wrote, so the shape
  //   has never once been honoured.
  //
  // Judged on the node TYPE, and the population is the UNCONDITIONAL one —
  // {@link FLOW_PAUSE_CAPABLE_NODE_TYPES}. `map` and `subflow` are
  // pause-capable but are ⛔ NOT judged here: whether they pause is decided by
  // a DIFFERENT metadata record, so refusing them by type would also refuse
  // `loop { map(synchronous child) }`, a shape that runs correctly. Three
  // boundaries, declared rather than discovered — a region-contained node that
  // durably suspends at RUN time (the `map` / `subflow` case, met by the
  // engine at the region boundary), a plugin-registered pausing type (invisible to
  // a parse, ADR-0018's open namespace), and a region nested past
  // `MAX_REGION_DEPTH`, where this walk stops.
  for (const graph of collectFlowGraphs(flow)) {
    // The flow's own graph is the one place both are legal — that is the whole
    // prescription both messages give, so it must stay true.
    if (graph.path.length === 0) continue;
    graph.nodes.forEach((node, index) => {
      const type: unknown = (node as { type?: unknown } | null)?.type;
      if (typeof type !== 'string') return;
      const id: unknown = (node as { id?: unknown } | null)?.id;
      const named = typeof id === 'string' ? `\`${id}\`` : `at index ${index}`;
      if (type === 'end') {
        ctx.addIssue({
          code: 'custom',
          path: [...graph.path, 'nodes', index, 'type'],
          message:
            `An \`end\` node may not sit inside a structured region — \`${graph.scope}\` is a region ` +
            `body and the \`end\` node ${named} is inside it. A region body cannot END the run: it runs ` +
            'synchronously inside the enclosing run, so an `end` here is a no-op whatever its `outcome`, ' +
            'and a refusing one is converted into a region error rather than terminating anything. Put ' +
            "the `end` on the top-level graph and route the region's exit to it.",
        });
        return;
      }
      if (FLOW_PAUSE_CAPABLE_NODE_TYPES.includes(type)) {
        ctx.addIssue({
          code: 'custom',
          path: [...graph.path, 'nodes', index, 'type'],
          message:
            `A \`${type}\` node may not sit inside a structured region — \`${graph.scope}\` is a region ` +
            `body and the \`${type}\` node ${named} is inside it. A region body runs synchronously and ` +
            'cannot durably pause, while `' + type + '` parks the run on EVERY execution ' +
            '(`screen` / `wait` / `approval` / `approval_revise`). The engine ' +
            'refuses such a pause at the region boundary AFTER the node has written its progress state ' +
            'into the enclosing scope, so a contained refusal leaves residue a later entry reads back as ' +
            'progress — the run then reports success having processed nothing. Move the `' + type + '` ' +
            "node onto the top-level graph and route the region's exit to it; when the work must repeat " +
            'per item, make the top-level graph the repeating construct rather than nesting the pause.',
        });
      }
    });
  }

  // The same limit on the TOP-LEVEL graph (#38838): two durable pauses on
  // concurrent branches of one fan-out. A node's unconditional out-edges run
  // together, and a run parks at one place, so the second branch's pause is
  // dropped — an approval opened there stays pending and its decision never
  // moves the run. Refused when two or more concurrent branches may reach a
  // node of the same population as the region rule above, by the same ruling
  // (#3267 禁; the engine is not made to serialise the branches). What counts
  // as concurrent, what "reach" means, the measured shapes and the boundaries
  // (`subflow` / `map`, plugin types) are `flow-concurrent-pause.ts`'s header.
  //
  // [#39282] Reported through the at-rest helper: a body already published or
  // stored is LOADED past it with a finding (`parseAtRest`), while every other
  // parse — save, publish, `os validate`, `defineFlow` — refuses as before.
  for (const refusal of concurrentPauseRefusals(flow, FLOW_PAUSE_CAPABLE_NODE_TYPES)) {
    reportAtRestToleratedRule(ctx, FLOW_CONCURRENT_PAUSE_RULE_ID, refusal);
  }

  // Its sequential twin (#38875): a node takes its conditioned out-edges one
  // after another, then its default edge, then its unconditional ones, and a
  // run that parks inside an earlier branch resumes from where it parked,
  // never back at the node — so the edges after a branch that may pause are
  // silently never taken. Same population, same "any path" reading; the
  // shapes and the boundaries are `flow-concurrent-pause.ts`'s header.
  // [#39282] Loaded past at rest with a finding, refused everywhere else, as
  // the concurrent rule above.
  for (const refusal of sequentialPauseRefusals(flow, FLOW_PAUSE_CAPABLE_NODE_TYPES)) {
    reportAtRestToleratedRule(ctx, FLOW_SEQUENTIAL_PAUSE_RULE_ID, refusal);
  }

  // A blank string in a ledger `predicate` slot (#17493, ruling A) —
  // `decision`'s `config.conditions[].expression` and `screen`'s
  // `config.fields[].visibleWhen`, the slots `FLOW_NODE_EXPRESSION_PATHS`
  // declares with the `predicate` role. The flow parse is the first of the
  // three doors that refuse it; `AutomationEngine.registerFlow` (which parses
  // first) and `objectstack validate` are the other two, and all three answer
  // with `predicateSlotRefusal` — the spec's one notion of an unauthorable
  // predicate — so the doors cannot grow two sentences or two notions of
  // "blank". A blank predicate is an author who meant to write a rule: the
  // resolver used to skip it and `evaluateCondition` answered it `false`, so a
  // `decision` branch carrying it was never taken, and the two sides agreeing
  // was ruled no defence.
  //
  // #19961 carries the same refusal to the ABSENT value of a REQUIRED slot —
  // a `decision` branch with no `expression` key, or `expression: null`. The
  // resolver emits it only where the ledger entry is `required` (an absent
  // `visibleWhen` is still "not authored"), and `predicateSlotRefusal` answers
  // it under the same lead sentence, with the prescription the blank carries
  // minus the run it kept: an absent branch predicate never evaluated, the
  // executor refused it at run time, so there was no run to keep. Triage's
  // direction on that card named all three doors, this one included.
  //
  // Scoped on purpose, three ways:
  //  - STRINGS, plus the absent / `null` value of a `required` slot. Any other
  //    non-string there (the `{ dialect, source }` envelope above all) is
  //    refused at the other two doors by the same function (#15572) and was
  //    never ruled at this one; refusing it here would narrow the flow parse's
  //    accept set past the ruling.
  //  - The ledger's `predicate` role only. A `flow-template` slot's blank is
  //    untouched (no validator implements that dialect), and so is the
  //    structural `config.condition`, which the ledger does not list — its
  //    blank is refused at `registerFlow` and `objectstack validate` (#17322,
  //    #17495), and a node's open `config` still carries no parse door for it.
  //  - A VALUE rule, never a key-set closure: the node `config` stays the open
  //    record the header of this module describes. The absent value of a
  //    `required` slot is the one "missing key" it reads, and only on an
  //    element that exists — no other key is required, none is refused.
  //
  // Walked with `collectFlowGraphs`, like the two refusals above, so a
  // `decision` inside an ADR-0031 region body is refused here too, anchored at
  // the path the author wrote (`nodes.1.config.body.nodes.0.config…`).
  for (const graph of collectFlowGraphs(flow)) {
    graph.nodes.forEach((node, index) => {
      const type: unknown = (node as { type?: unknown } | null)?.type;
      if (typeof type !== 'string') return;
      for (const found of resolveFlowNodeExpressions(
        type,
        (node as { config?: unknown }).config,
        node as FlowNodeSiblingBlocks,
      )) {
        if (found.entry.role !== 'predicate') continue;
        if (typeof found.value !== 'string' && !(found.entry.required && found.value == null)) continue;
        const refusal = predicateSlotRefusal(found.value);
        if (!refusal) continue;
        ctx.addIssue({
          code: 'custom',
          path: [...graph.path, 'nodes', index, found.block, ...ledgerPathSegments(found.path)],
          message: refusal.message,
        });
      }
    });
  }

  // What a node's executor needs its `config` to carry (#20316) — the ONE
  // judge `flowNodeConfigRefusals`, shared with `objectstack validate`'s
  // expression pass, and met at `AutomationEngine.registerFlow` through this
  // parse (it parses first). Two arms, both stated where they are judged:
  //
  //  - a key the node's EXECUTOR CONTRACT requires, left out — the contract
  //    being the very schema the executor's `parseNodeConfig` call refuses the
  //    node against at run time, so a flow carrying one used to register and
  //    then fail every run that reached the node (`loop` with a `body` and no
  //    `collection`, `map` with no `collection`, a CRUD node with no
  //    `objectName`, …). For a builtin (#21898) a present VALUE its contract
  //    refuses is refused too (`create_record` `outputVariable: 42`, a screen
  //    field `min: '1'`), where the build can know what the run parses — a
  //    value carrying a `{token}` included since #23260 (`get_record`
  //    `limit: '{x}'`), never a region slot, a ledger predicate or value slot,
  //    a value or text slot whose own judge refuses its token, or `http`'s
  //    run-resolved `signingSecret`. (#23320) This parse runs neither slot
  //    judge itself, but for an `end` node's `message` through its contract:
  //    the doors that do, and the measured reasons the parse is not one, are
  //    in `flow-value-slot-template.ts` ("The doors that run it"). A KEY its
  //    contract does not declare is refused too (#21982), for every builtin
  //    `builtinNodeConfigKeysJudged` names (every one, `try_catch` included
  //    since #22343), a body-less legacy `loop` included. The plugin node contracts the spec declares, `approval`
  //    (#21850) and `approval_reassign`, are judged WHOLE — their executors
  //    refuse the node on any contract finding — so undeclared keys are refused here too;
  //  - a `decision` branch list the executor cannot read — `conditions` not an
  //    array, a branch that is not an object, and a branch whose `label` is
  //    absent, blank or not text. The last one never failed a run at all: the
  //    matched branch reported no label, and traversal took EVERY out-edge.
  //
  // The node `config` stays the open record the header of this module
  // describes: the executor contracts close its key set through this one
  // judge, never a re-declared shape here. Walked with
  // `collectFlowGraphs`, so a node inside an ADR-0031 region body is judged at
  // the path the author wrote; a container's own judgement skips its regions'
  // insides, which this same walk reaches as graphs of their own.
  for (const graph of collectFlowGraphs(flow)) {
    graph.nodes.forEach((node, index) => {
      const type: unknown = (node as { type?: unknown } | null)?.type;
      if (typeof type !== 'string') return;
      for (const refusal of flowNodeConfigRefusals(type, (node as { config?: unknown }).config)) {
        const path = [...graph.path, 'nodes', index, 'config', ...ledgerPathSegments(refusal.path)];
        // A flow already published or stored loads past a tolerated rule with a
        // finding; every other parse refuses it, as it refuses the rest.
        if (refusal.atRestRule) reportAtRestToleratedRule(ctx, refusal.atRestRule, { path, message: refusal.message });
        else ctx.addIssue({ code: 'custom', path, message: refusal.message });
      }
    });
  }

  // An inbound `api` hook's secret named by reference (`config.secretRef`)
  // instead of carried as a literal — so an app package can ship an `api` flow
  // without publishing its credential. A start node is top-level only, so the
  // flow's own `nodes` is the whole walk; the three refusals and why each
  // exists are `api-trigger-secret-ref.zod.ts`'s header.
  for (const refusal of apiTriggerSecretRefRefusals(flow)) {
    ctx.addIssue({ code: 'custom', path: [...refusal.path], message: refusal.message });
  }

  // A third-party sender's signature scheme (`config.signature`), declared
  // beside `config.secretRef`, which names its key. Declared, it replaces the
  // `x-objectstack-signature` check for that hook; the five refusals and why
  // each exists are `api-trigger-signature.zod.ts`'s header.
  for (const refusal of apiTriggerSignatureRefusals(flow)) {
    ctx.addIssue({ code: 'custom', path: [...refusal.path], message: refusal.message });
  }

  // [#31224 B1] Two start-node `config` shapes that parse and then do nothing:
  // a `filter` beside `timeRelative` (the sweep reads `timeRelative.filter`),
  // and a `schedule` the schedule readers cannot use. Why each, and why the
  // untyped aliases the reader accepts stay accepted, is
  // `flow-start-config-refusals.ts`'s header.
  for (const refusal of flowStartConfigRefusals(flow)) {
    ctx.addIssue({ code: 'custom', path: [...refusal.path], message: refusal.message });
  }

  // [#28251] A `save_notice` node answers the write that fired the run, so it
  // stands only in a flow a create or update record trigger starts — anywhere
  // else no write waits on the run. Refused at each such node, at any region
  // depth; the reasons are `save-notice-placement.ts`'s header. [#28806] Also
  // refused where a node that always suspends the run reaches it. A notice
  // after a `subflow` / `map` whose child can suspend is not refused here: the
  // engine's arming gate declines that flow (#28840,
  // `notice_after_suspending_subflow`), and the run-time refusal by name is the
  // residue.
  for (const refusal of saveNoticePlacementRefusals(flow, FLOW_PAUSE_CAPABLE_NODE_TYPES)) {
    ctx.addIssue({ code: 'custom', path: [...refusal.path], message: refusal.message });
  }

  // An `assignment` node's targets are bindings (#22572), and the `$` names are
  // the flow engine's at every binding door — `assignments: { $record: … }`
  // would overwrite the trigger record for the rest of the run. No executor
  // contract parses an `assignment` config (its executor reads three
  // read-compatible shapes), so `flowNodeConfigRefusals` cannot reach them:
  // this arm reads the names the executor binds, in every shape
  // (`flowAssignmentTargets`), and refuses each `$` name with the one rule's
  // own sentence, anchored where the author wrote it — a region body's node
  // included, through `collectFlowGraphs`.
  for (const graph of collectFlowGraphs(flow)) {
    graph.nodes.forEach((node, index) => {
      if ((node as { type?: unknown } | null)?.type !== 'assignment') return;
      for (const target of flowAssignmentTargets((node as { config?: unknown }).config)) {
        const message = flowBoundVariableNameRefusal('assignmentTarget', target.name);
        if (message === undefined) continue;
        ctx.addIssue({ code: 'custom', path: [...graph.path, 'nodes', index, 'config', ...target.path], message });
      }
    });
  }

  // What a `connector_action` node's executor needs its SIBLING block to carry
  // (#20418) — `connectorConfig` present, `connectorId` and `actionId` not
  // blank — the rest of the read the executor refuses the node on. Beside the
  // `config` judge above rather than in it (the block is not `config`), and in
  // this walk rather than in the node transform so a node inside an ADR-0031
  // region body is refused here too; the reason is measured under
  // {@link connectorActionConfigRefusals}.
  for (const graph of collectFlowGraphs(flow)) {
    graph.nodes.forEach((node, index) => {
      for (const refusal of connectorActionConfigRefusals(node)) {
        ctx.addIssue({ code: 'custom', path: [...graph.path, 'nodes', index, ...refusal.path], message: refusal.message });
      }
    });
  }

  // [#23543 F3] A `wait` / `connector_action` node's settings live in its
  // sibling block only, and the loader no longer lifts the named loose
  // `config` keys into it (both D2 lifts left the load path at 18). Each such
  // key is refused where it is written, naming the block key it belongs on —
  // in this walk, like the rule above, so a region-body node is reached too.
  for (const graph of collectFlowGraphs(flow)) {
    graph.nodes.forEach((node, index) => {
      for (const refusal of siblingBlockLooseConfigRefusals(node)) {
        ctx.addIssue({ code: 'custom', path: [...graph.path, 'nodes', index, ...refusal.path], message: refusal.message });
      }
    });
  }

  // [#23543 F5-http] A reserved callout name as a node `type`, refused naming
  // `http`. A top-level node meets the same refusal at its `type` field (the
  // `pattern` above); a region-body node's region parse is left raw on a
  // refusal (`parseFlowNodeRegions`), so this walk is what reaches it — top-level
  // graphs are skipped so each site is reported once.
  for (const graph of collectFlowGraphs(flow)) {
    if (graph.path.length === 0) continue;
    graph.nodes.forEach((node, index) => {
      const message = reservedFlowNodeTypeRefusal((node as { type?: unknown } | null)?.type);
      if (message === undefined) return;
      ctx.addIssue({ code: 'custom', path: [...graph.path, 'nodes', index, 'type'], message });
    });
  }

  // Edges (#14964): every reader of `edges[].id` assumes the ids are unique —
  // a designer, a BPMN export, a flow diff, any traversal that dedupes by id —
  // while nothing enforced it: two edges carrying one id parsed, shipped
  // through green CI twice, and were inert only because the engine keys
  // out-edges by `source`. The id space is hand-authored, so the next author
  // picking a "free" id from the sequence cannot tell it is taken.
  const firstIndexById = new Map<string, number>();
  flow.edges.forEach((edge, index) => {
    const first = firstIndexById.get(edge.id);
    if (first === undefined) {
      firstIndexById.set(edge.id, index);
      return;
    }
    ctx.addIssue({
      code: 'custom',
      path: ['edges', index, 'id'],
      message:
        `Duplicate edge id \`${edge.id}\` — \`edges[${index}]\` reuses the id already declared by ` +
        `\`edges[${first}]\`; every edge id in a flow must be unique. Renumber one of them: an ` +
        'edge id is the handle a designer, a BPMN export or a flow diff keys on, so a collision ' +
        'is silently wrong there rather than loudly broken.',
    });
  });

  // An edge resolves inside the graph that declares it, and is followed once
  // (#22088). Two refusals over one walk, both anchored on the edge to fix:
  //
  //  - ENDPOINTS. `source` and `target` name nodes of the graph the edge is
  //    declared in — the flow's own `nodes[]` for a top-level edge, the region
  //    body's for an edge inside an ADR-0031 region. The engine resolves both
  //    there and nowhere else: traversal looks the target up in the graph it is
  //    walking, and a region runs against a view of its own nodes and edges.
  //    So an endpoint naming no node of that graph — a typo, a node since
  //    removed, a node of another region — carries the run nowhere, silently.
  //    `analyzeRegion` refused the region half at `registerFlow`; the top-level
  //    half had no refusal anywhere, and a draft holding `start → node_1` with
  //    no `node_1` published 200 with `_diagnostics.valid: true`. The node-id
  //    space is ONE for uniqueness (above) but not for resolution, so a
  //    top-level edge into a region node is refused here as well.
  //
  //  - REPEATED EDGES. The engine runs a target once per out-edge it selects
  //    (`traverseNext`), so two edges it cannot tell apart run the target
  //    twice — measured: three `start → node_1` edges ran one `create_record`
  //    three times per trigger. "Cannot tell apart" is the key the engine
  //    selects on, and nothing wider: the same `source` and `target`, the same
  //    `type` (a `fault` edge is followed only on failure), the same
  //    `condition` (its dialect and source, the two parts the evaluator reads)
  //    and the same branch `label` (a `decision` or `approval` narrows its
  //    out-edges to the label it selected, so `approve` and `reject` may both
  //    reach one node). The later copy is refused, naming the earlier one.
  //
  // Judged per graph at every depth `collectFlowGraphs` reaches; past
  // `MAX_REGION_DEPTH` a region stays `validateControlFlow`'s, whose
  // `analyzeRegion` still refuses an endpoint there (a repeat there is not
  // judged). A repeat is judged only between edges whose endpoints both
  // resolve: the endpoint refusal already names a dangling edge, and "runs the
  // target again" is false for an edge that runs nothing. Indexed over the
  // AUTHORED edge list, never `graph.edges`, which drops a non-record member
  // of a raw region and would shift the anchor.
  const graphs = collectFlowGraphs(flow);
  const scopeByNodeId = new Map<string, string>();
  for (const graph of graphs) {
    for (const node of graph.nodes) {
      const id: unknown = (node as { id?: unknown }).id;
      if (typeof id === 'string' && !scopeByNodeId.has(id)) scopeByNodeId.set(id, graph.scope);
    }
  }
  for (const graph of graphs) {
    const nodeIds = new Set<string>();
    for (const node of graph.nodes) {
      const id: unknown = (node as { id?: unknown }).id;
      if (typeof id === 'string') nodeIds.add(id);
    }
    const graphName = graph.scope ? `\`${graph.scope}\`` : "the flow's top-level graph";
    const at = (index: number) => (graph.scope ? `${graph.scope} → edges[${index}]` : `edges[${index}]`);
    const firstIndexBySelection = new Map<string, number>();
    const edges = authoredEdgesAt(flow, graph.path);
    const idAt = (index: number): string => {
      const id: unknown = (edges[index] as { id?: unknown }).id;
      return typeof id === 'string' ? ` \`${id}\`` : '';
    };
    edges.forEach((edge, index) => {
      if (typeof edge !== 'object' || edge === null || Array.isArray(edge)) return;
      const { id, source, target, type, condition, label } = edge as Record<string, unknown>;
      const named = typeof id === 'string' ? `Edge \`${id}\`` : 'An edge';
      let resolves = true;
      for (const [endpoint, value] of [['source', source], ['target', target]] as const) {
        if (typeof value !== 'string') {
          resolves = false;
          continue;
        }
        if (nodeIds.has(value)) continue;
        resolves = false;
        const elsewhere = scopeByNodeId.get(value);
        ctx.addIssue({
          code: 'custom',
          path: [...graph.path, 'edges', index, endpoint],
          message:
            `${named} (\`${at(index)}\`) has \`${endpoint}: '${value}'\`, which is not a node of ${graphName}. ` +
            'An edge connects two nodes of the graph that declares it — a top-level edge two top-level ' +
            'nodes, a region edge two nodes of that region body — and the engine resolves the endpoint ' +
            'there alone, so this edge carries the run nowhere, silently. ' +
            (elsewhere === undefined
              ? `No node in this flow has the id \`${value}\`. `
              : `\`${value}\` is a node of ${elsewhere ? `\`${elsewhere}\`` : "the flow's top-level graph"}, ` +
                'a different graph: a node inside a region is reached through its container node, never by ' +
                'an edge from outside it. ') +
            `Point \`${endpoint}\` at a node declared in that graph, or delete the edge — removing a node ` +
            'removes the edges that name it.',
        });
      }
      if (!resolves) return;
      const selection = JSON.stringify([source, target, type ?? 'default', edgeConditionKey(condition), label ?? null]);
      const first = firstIndexBySelection.get(selection);
      if (first === undefined) {
        firstIndexBySelection.set(selection, index);
        return;
      }
      ctx.addIssue({
        code: 'custom',
        path: [...graph.path, 'edges', index],
        message:
          `Repeated edge${idAt(index)} — \`${at(index)}\` connects \`${String(source)}\` → \`${String(target)}\` ` +
          `exactly as \`${at(first)}\`${idAt(first)} does, with the same \`type\`, \`condition\` and \`label\`. ` +
          'The engine follows every out-edge it selects, so the copy runs ' +
          `\`${String(target)}\` a second time — a node that writes a record writes it once per copy — or, ` +
          'where only one out-edge may be taken, the copy is never taken at all. Delete the repeated edge; ' +
          'an edge meant to take its own route needs its own `condition` or branch `label`.',
      });
    });
  }
}));

/**
 * The edge list a `FlowGraph` was read from, as the author wrote it —
 * `graph.path` is the key path from the flow root to the object holding it.
 * `FlowGraph.edges` drops a non-record member of a raw region, so its indices
 * can differ from the author's, and a Zod issue is anchored at the author's
 * index (#22088). A hoisted `function` for the same reason
 * {@link ledgerPathSegments} is one.
 */
function authoredEdgesAt(flow: unknown, path: readonly (string | number)[]): readonly unknown[] {
  let holder: unknown = flow;
  for (const key of path) {
    if (typeof holder !== 'object' || holder === null) return [];
    holder = (holder as Record<string | number, unknown>)[key];
  }
  const edges = typeof holder === 'object' && holder !== null ? (holder as { edges?: unknown }).edges : undefined;
  return Array.isArray(edges) ? edges : [];
}

/**
 * The part of an edge `condition` the engine's evaluator reads — its dialect
 * and its `source` — so two edges are told apart exactly where traversal tells
 * them apart (#22088). A parsed condition is already the envelope; a raw
 * region's bare string is the `cel` shorthand it would have normalized to.
 */
function edgeConditionKey(condition: unknown): unknown {
  if (condition == null) return null;
  if (typeof condition === 'string') return ['cel', condition];
  if (typeof condition !== 'object') return condition;
  const { dialect, source } = condition as { dialect?: unknown; source?: unknown };
  return [dialect ?? null, source ?? null];
}

/**
 * A ledger path as the resolver fills it in (`conditions[0].expression`,
 * `fields[2].visibleWhen`) → the Zod issue path segments it names
 * (`['conditions', 0, 'expression']`), so a flow-parse refusal of a ledger
 * slot (#17493) is anchored where the author wrote the value, the address
 * `formatZodError` prints for any other node key. A hoisted `function` for the
 * same reason {@link flowNodeObject} is one.
 */
function ledgerPathSegments(path: string): (string | number)[] {
  const segments: (string | number)[] = [];
  for (const part of path.split('.')) {
    const bracket = part.indexOf('[');
    segments.push(bracket === -1 ? part : part.slice(0, bracket));
    if (bracket === -1) continue;
    for (const index of part.slice(bracket).matchAll(/\[(\d+)\]/g)) segments.push(Number(index[1]));
  }
  return segments;
}

/**
 * Type-safe factory for creating flow definitions.
 *
 * Validates the config at creation time using Zod `.parse()`.
 *
 * @example
 * ```ts
 * const onCreateFlow = defineFlow({
 *   name: 'on_task_create',
 *   label: 'On Task Create',
 *   type: 'record_change',
 *   nodes: [
 *     { id: 'start', type: 'start', label: 'Start' },
 *     { id: 'end', type: 'end', label: 'End' },
 *   ],
 *   edges: [{ id: 'e1', source: 'start', target: 'end' }],
 * });
 * ```
 */
export function defineFlow(config: z.input<typeof FlowSchema>): FlowParsed {
  return FlowSchema.parse(config);
}

export type Flow = z.input<typeof FlowSchema>;
export type FlowParsed = z.infer<typeof FlowSchema>;
export type FlowNode = z.input<typeof FlowNodeSchema>;
export type FlowNodeParsed = z.infer<typeof FlowNodeSchema>;
export type FlowEdge = z.input<typeof FlowEdgeSchema>;
export type FlowEdgeParsed = z.infer<typeof FlowEdgeSchema>;

/**
 * Flow Version History Schema
 * Tracks historical versions of flow definitions for rollback support.
 *
 * Industry alignment: Salesforce Flow Versions, n8n Workflow History.
 *
 * ## Deliberately NOT `.strict()` — stop here (#4001 batch 11)
 *
 * Every other object site in this module is closed, so the next sweep will read
 * this one as the last hold-out and reach for `strictObject`. It is not a
 * hold-out: it is the only WIRE shape in the file, and the strictness ledger's
 * `automation/flow.zod.ts` row has exempted it since the row was written.
 *
 * Nobody authors a version-history record. The engine/Studio EMIT one when a
 * flow is published — `flowName` / `version` / `createdAt` / `createdBy` are
 * stamped by the writer, not typed by a person — so the asymmetry that makes
 * strictness right everywhere else (author writes it, a dropped key is a silent
 * defect they own) does not hold: here an added field is *our* enrichment, and
 * closing this shape would turn a future emitter-side addition into a parse
 * failure for anyone reading history they were handed. Same reasoning, and the
 * same verdict, as `HookContextSchema` and the `execution.zod.ts` run-state
 * envelopes.
 *
 * `definition` is the authored half, and it is already strict — it references
 * {@link FlowSchema}, so the flow inside a history record is validated by the
 * gate above, exactly where the author's keys are.
 */
export const FlowVersionHistorySchema = lazySchema(() => z.object({
  flowName: z.string().describe('Flow machine name'),
  version: z.number().int().min(1).describe('Version number'),
  definition: FlowSchema.describe('Complete flow definition snapshot'),
  createdAt: z.string().datetime().describe('When this version was created'),
  createdBy: z.string().optional().describe('User who created this version'),
  changeNote: z.string().optional().describe('Description of what changed in this version'),
}));

export type FlowVersionHistory = z.input<typeof FlowVersionHistorySchema>;
export type FlowVersionHistoryParsed = z.infer<typeof FlowVersionHistorySchema>;
