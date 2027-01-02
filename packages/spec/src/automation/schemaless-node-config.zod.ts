// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * @module automation/schemaless-node-config
 *
 * Config contracts for the **descriptor-schemaless** builtins whose designer
 * form lives ONLY in objectui's hand-written `FLOW_NODE_CONFIG` table —
 * `script`, `subflow` and `decision` (#4278).
 *
 * ## Why these nodes publish no descriptor `configSchema` — and still need this
 *
 * `config-schemas.test.ts` in `service-automation` pins the schemaless class
 * with each member's reason: `decision`'s virtual Target column is derived from
 * the out-edges, `subflow` carries a top-level `timeoutMs` — a published
 * partial schema would DROP those editors (the #4210 `connector_action`
 * incident). So the Studio form for these types is objectui's hand-written
 * group, and until #4278 **nothing reconciled that hand-written table against
 * the executors**: `script`'s form offered an `outputVariables` key nothing
 * reads, two `actionType` options that fail every run, a no-op default — and
 * could not author the `function`/`inputs`/`outputVariable` path that works.
 *
 * `script`'s own reason for staying schemaless was that its form switched on
 * `actionType`. #4343 retired that switch, so the node is now three flat keys
 * and could graduate to a published descriptor `configSchema` the way `map`
 * did — a follow-up, deliberately not folded into the retirement.
 *
 * These schemas are the machine-readable half of that reconciliation. They are
 * **written from the executors** (`service-automation/builtin/screen-nodes.ts`
 * for `script`, `subflow-node.ts`, `logic-nodes.ts` for `decision`), not from
 * any form, and objectui's `flow-node-config` reconciliation test compares its
 * hand-written key sets against them — the same bidirectional ledger the
 * descriptor-schema'd builtins get from `builtin-node-form-zod-ledger.test.ts`,
 * carried across the repo seam by the `@objectstack/spec` dependency objectui
 * already has.
 *
 * `wait` and `connector_action` — the other two schemaless members — need no
 * entry here: their contracts are the spec-structured sibling blocks on
 * {@link FlowNodeSchema} (`waitEventConfig` / `connectorConfig`), which the
 * same objectui test reconciles directly.
 *
 * ## What these schemas are wired to
 *
 * `script` and `subflow` are **parsed at execute time** since #4343, through
 * the same `parseNodeConfig()` seam #4277 gave the flat builtins
 * (`service-automation`'s `parse-config.ts`): a config that fails its contract
 * refuses the node as a GUARD — wrong metadata, so a rerun cannot help and no
 * `fault` edge may route it (#3863).
 *
 * `script` could not be parsed while its legal key set depended on
 * `actionType`; #4343 removed that dependence instead of modelling it.
 * Converging the node to its one real path — call a registered function — left
 * a flat three-key contract a flat parse fits exactly, and the five keys the
 * other branches read became {@link retiredKey} tombstones. #47329 added a
 * fourth key, `body`: the script itself, where there is no code to name.
 *
 * The two halves reach different audiences, which is why they shipped together:
 *
 *  - the **tombstones** teach whoever authors the key — `tsc` types it `never`,
 *    and a direct parse raises the prescription. They do NOT reach a stored
 *    flow: `FlowNodeSchema.config` is `z.record(z.unknown())`, so no load-path
 *    parse ever descends into a node's config;
 *  - the **execute-time parse** is what a stored flow meets. `registerFlow`
 *    canonicalizes data at rest through the retired conversion too (#3903), so
 *    a stored `actionType: 'email'` node arrives here stripped of the keys
 *    nothing read — and then refuses, naming the `function` it does not have,
 *    instead of logging a line and reporting success as it used to.
 *
 * `decision` is parsed at **registration**, for one key (#15429): the
 * automation engine's `registerFlow` runs every decision node's config through
 * {@link DecisionConfigSchema} and refuses the flow on any issue rooted at
 * `mode` — a value outside the closed pair, or a `mode` beside a non-empty
 * `conditions` list — with this schema's own sentence, and `os validate`
 * reports the same issues as `flow-decision-mode-invalid`, so the two doors
 * cannot disagree. A decision may carry no `conditions` at all when it
 * branches purely on edge predicates; its executor reads `conditions` and
 * nothing else, and the engine's traversal reads `mode`. Its strictness
 * (unknown keys) still binds at authoring, in the published JSON Schema and in
 * the objectui reconciliation test, which is what #4278 was actually about (a
 * form authoring keys nothing reads).
 *
 * Undeclared aliases are NOT part of these contracts: `subflow`'s historical
 * `flow` spelling graduated into the ADR-0087 D2 conversion
 * `flow-node-subflow-flow-alias` (the `map.flow` path), which left the load
 * path at 18 (#23487) and rewrites only stored flows, so an authored `flow`
 * meets {@link SUBFLOW_KEY_GUIDANCE} and the executor only ever sees
 * `flowName`.
 *
 * ## Unknown keys — closed as of #4001 批 9, and this class had NO other door
 *
 * The descriptor-schema'd builtins have a registration-time key gate:
 * `registerFlow()` walks each node's `config` against the descriptor's
 * `configSchema` and hard-rejects what it does not declare (#4277). **These
 * three node types are exempt from that walk** — by construction, since it
 * derives the declared set from a `configSchema` they publish none of
 * (`validateNodeConfigKeys`' schemaless exemption). So until now the entire
 * `script` / `subflow` / `decision` config surface had exactly zero unknown-key
 * enforcement at any layer: the execute-time parse #4343 added checks types and
 * requiredness, and Zod's default `.strip` deleted everything else in silence.
 *
 * That is the #4001 asymmetry in its purest form — a guard was written for the
 * door in front of its author, and the class it structurally could not cover is
 * precisely the class with no second door. Closing these shapes is therefore
 * not a duplicate check for `script` and `subflow`; it is their first one.
 *
 * `decision`'s strictness binds at authoring (`tsc`), in the published JSON
 * Schema, and in objectui's reconciliation — not at run time, where the
 * registration reader judges `mode` alone (#15429). It is closed anyway,
 * because the campaign's whole finding
 * is that a shape left open accretes a test, a form and a fixture that assert
 * the openness, and then closing it is a migration instead of an edit.
 */

import { z } from 'zod';
import { lazySchema } from '../shared/lazy-schema';
import { retiredKey } from '../shared/retired-key';
import { strictObject } from '../shared/strict-object';
import { HookBodyCapability, ScriptBodySchema } from '../data/hook-body.zod';
// [#22502] The `$` names are the flow engine's at the binding keys too — the
// one rule, composed into both `outputVariable` keys below.
import { flowBoundVariableNameSchema } from './flow-bound-variable-name';
import {
  AssignmentConfigSchema,
  CreateRecordConfigSchema,
  DeleteRecordConfigSchema,
  FlowValueSlotSchema,
  GetRecordConfigSchema,
  MapConfigSchema,
  ScreenConfigSchema,
  UpdateRecordConfigSchema,
} from './builtin-node-config.zod';
import { HttpConfigSchema, NotifyConfigSchema } from './io-node-config.zod';
import { ApprovalReassignNodeConfigSchema } from './approval-reassign.zod';

/**
 * What a rejected key on these contracts silently did before #4001 批 9 — and
 * for `script` / `subflow` / `decision`, what NOTHING else was catching.
 */
const SCHEMALESS_NODE_CONFIG_HISTORY =
  'Until this shape was closed, an undeclared key here was dropped in silence at every layer: these node types publish no '
  + "descriptor `configSchema`, so `registerFlow()`'s undeclared-key rejection structurally skips them, "
  + 'and the execute-time parse checked only types and requiredness.';

/**
 * `script` prescriptions for the two ADR-0087 D2 aliases (#3796).
 *
 * `functionName` and `input` are retired SPELLINGS. Their conversion,
 * `flow-node-script-config-aliases`, left the load path at 18 (#23487), so —
 * like the notify family — each prescription is the upgrade prescription,
 * naming the release, for an author; a stored flow reaches this parse after
 * the rehydration seam replayed the conversion, and still carries one only
 * beside a canonical key holding a DIFFERENT value (#4923; an identical twin
 * is deleted by the conversion). `input` earns its entry
 * twice over: edit distance would suggest `inputs` without ever saying that
 * `input` is *canonical* on `connector_action`'s `connectorConfig`, which is
 * where the spelling leaked in from and where it must NOT be changed.
 *
 * The five `actionType`-branch keys need no entry here: `retiredKey()` puts the
 * prescription in the shape itself, which is strictly stronger (it also types
 * them `never`), and `strictObject` already keeps such keys out of the
 * did-you-mean candidate list.
 */
const SCRIPT_KEY_GUIDANCE: Readonly<Record<string, string>> = {
  functionName:
    'The `script` node config key `functionName` was removed in @objectstack/spec 18 (ADR-0087 D2) — it was the '
    + 'AI/template-emitted alias the loader rewrote to `function` until this release. Use `function`. Rename the '
    + 'key; the value (the callable reference) is unchanged. If `function` is also present, the two name DIFFERENT '
    + 'callables — decide which one runs, put it on `function`, and delete `functionName`. '
    + 'Run `os migrate meta --from 16` to list the mechanical edits for existing sources; `--write` applies the ones it can prove, and you apply the rest by hand.',
  input:
    'The `script` node config key `input` was removed in @objectstack/spec 18 (ADR-0087 D2) — the singular '
    + "spelling leaked in from `connector_action`, where `connectorConfig.input` is a DIFFERENT and canonical "
    + 'surface (do not "fix" that one), and the loader rewrote it to `inputs` until this release. Use `inputs`. '
    + 'Rename the key; the value (the input map) is unchanged. If `inputs` is also present with DIFFERENT values, '
    + 'reconcile them onto `inputs`. '
    + 'Run `os migrate meta --from 16` to list the mechanical edits for existing sources; `--write` applies the ones it can prove, and you apply the rest by hand.',
};

/**
 * The capabilities a `script` step's `body` may name (#47329). The step
 * computes and returns a value, like the function it may name instead
 * (`handlerContract: 'pure'`): the flow's own steps read, write and send, so a
 * run counts every effect and the step needs no identity of its own.
 */
export const FLOW_SCRIPT_CAPABILITIES = ['log', 'crypto.uuid'] as const satisfies readonly HookBodyCapability[];

/** Which step of the flow does what a refused capability would have done. */
const FLOW_STEP_INSTEAD: Readonly<Record<string, string>> = {
  'api.read': 'Read the record with a `get_record` step before this one and pass its value in `inputs`.',
  'api.write':
    'Return the value, name it in `outputVariable`, and write it with a `create_record` or `update_record` step.',
  'api.transaction': 'Return the values, and write them with `create_record` or `update_record` steps.',
  'email.send': 'Send the message with a `notify` step.',
  'notification.send': 'Send it with a `notify` step.',
  'activity.append': 'Return the text, and store or send it with a step of the flow.',
  'calendar.read':
    'For one date, give the record a field whose formula calls `addWorkingDays` or `workingDaysBetween`, and pass its '
    + 'value in `inputs`. To plan many dates, read the working days in an action or a job.',
  'settings.read':
    'Read the settings in a hook, an action or a job that runs before the flow needs the value, and store the value in a '
    + 'field the flow reads.',
};

/** The refusal for a capability that a `script` step's `body` may not name. */
export function flowScriptCapabilityRefusal(capability: string): string {
  return `A flow's script step computes a value and cannot use \`${capability}\`. `
    + (FLOW_STEP_INSTEAD[capability] ?? `It may use ${FLOW_SCRIPT_CAPABILITIES.map((c) => `\`${c}\``).join(' and ')}.`);
}

const SCRIPT_RUNS_NOTHING =
  'A script step needs something to run: write the script in `body` (`{ language: "js", source: "…" }`), or name '
  + 'a function that the app\'s own code registers in `function` (`defineStack({ functions })`).';

const SCRIPT_RUNS_TWO_THINGS =
  'A script step runs either its own `body` or the registered `function` it names, not both. Delete the one that '
  + 'should not run.';

/** `subflow` prescriptions — one retired spelling, one wrong layer. */
const SUBFLOW_KEY_GUIDANCE: Readonly<Record<string, string>> = {
  flow:
    'The `subflow` node config key `flow` was removed in @objectstack/spec 18 (ADR-0087 D2) — it was an undeclared '
    + 'executor fallback no schema or form ever described, which the loader rewrote to `flowName` until this '
    + 'release. Use `flowName`. Rename the key; the value (the invoked flow\'s name) is unchanged. If `flowName` '
    + 'is also present, the two name DIFFERENT flows — decide which one this step invokes, put it on `flowName`, '
    + 'and delete `flow`. '
    + 'Run `os migrate meta --from 16` to list the mechanical edits for existing sources; `--write` applies the ones it can prove, and you apply the rest by hand.',
  timeoutMs:
    "A subflow step's timeout is the engine's per-node guard, so it belongs on the NODE, not in its config: "
    + '`{ id, type: "subflow", timeoutMs: 30000, config: { … } }`. `FlowNodeSchema.timeoutMs` is the declared key.',
};

/**
 * `decision` prescriptions for the legacy singular `config.condition` (#4414).
 *
 * This is the entry that could not be left to edit distance. `condition` →
 * `conditions` is one character, so the suggester would confidently propose it
 * — and taking that advice is the *worse* outcome: a decision that declares
 * `conditions` here **and** carries per-edge `condition`s picks a branch and
 * then lets that branch's edge re-decide, which is the double-declaration
 * behind #4414 itself. Finding 7's shape ("this campaign's own helper
 * signposting the way into the failure it exists to kill") applies exactly, so
 * the rename is suppressed and the mechanism is named instead.
 *
 * The claim is measured, not assumed: `config.condition` is READ only on a
 * `start` node (the trigger gate) and is inert on all nineteen other builtins —
 * that is what `lint-flow-patterns`' `flow-inert-node-condition` advisory
 * already says, and this table is where the same prose becomes a rejection.
 */
const DECISION_KEY_GUIDANCE: Readonly<Record<string, string>> = {
  condition:
    'Nothing reads `config.condition` on a `decision`: the key is the trigger gate on a `start` node and is inert '
    + 'on every other node type, so a predicate written here never gates anything — it is still '
    + 'parse-validated at registration, which is why a malformed one is caught and an INERT one was not. Branching '
    + 'lives on the OUT-EDGES: give each branch its own `condition` and mark the fallback `isDefault: true`. Do not '
    + 'reach for the plural `conditions` here on the strength of the spelling — declaring branches here AND on the '
    + 'edges is the double-declaration this guidance exists to stop. If the edges already carry the predicate, delete this key.',
};

/**
 * The refusal for a `decision` `config.mode` outside the closed pair (#15429).
 *
 * One message for EVERY wrong value, instead of zod's bare list of members or
 * a did-you-mean: the likely wrong values are not typos an edit distance can
 * reach — `'all'`, `'first'`, `'first_match'`, `'parallel'`, `true` — they are
 * the concept spelled the way another engine spells it (n8n's switch is a
 * boolean toggle). So the prescription says what each legal member MEANS, not
 * only how it is spelled, and what leaving the key out means.
 */
function decisionModePrescription(input: unknown): string {
  const received = typeof input === 'string' ? `'${input}'` : String(JSON.stringify(input) ?? input);
  return `\`mode: ${received}\` is not a decision mode. \`mode\` is the closed pair 'exclusive' | 'inclusive'. `
    + "'exclusive' declares that only the FIRST out-edge whose condition holds is taken, in the order the edges "
    + "are declared (the BPMN exclusive gateway), and is what an omitted `mode` means. 'inclusive' declares that "
    + 'EVERY out-edge whose condition holds is taken (the BPMN inclusive gateway). Write one of the two, or omit '
    + 'the key for exclusive.';
}

/**
 * The refusal for a legal `mode` on a `decision` that also declares a
 * NON-EMPTY `conditions` list (ruling 5856786357 on #20168, letter A).
 *
 * The two keys speak about different mechanisms. `mode` declares how many
 * OUT-EDGES an edge-branched decision takes; a `conditions` list is ordered
 * first-match on its own — the executor returns the first entry whose
 * expression holds and traversal narrows to the out-edge carrying its label —
 * so nothing would ever read a `mode` written beside one. Accepting it would
 * be the declared-not-enforced shape AGENTS.md Prime Directive #10 forbids,
 * and `mode: 'inclusive'` there reads as "take every branch that holds" while
 * the run takes one. So the pair is refused, with the two ruled ways out, and
 * the value is echoed the way {@link decisionModePrescription} echoes one:
 * both members are refused alike, because the key is what has no reader here,
 * not the value.
 */
function decisionModeWithConditionsRefusal(mode: unknown): string {
  const received = typeof mode === 'string' ? `'${mode}'` : String(JSON.stringify(mode) ?? mode);
  return `\`mode: ${received}\` is not valid on a decision that declares a \`conditions\` list — \`mode\` `
    + 'belongs to the edge-branched decision alone. A `conditions` list is first-match on its own: the FIRST '
    + 'entry whose `expression` holds wins and the run follows the out-edge carrying its `label`, so a `mode` '
    + 'beside it would be accepted and never read. Either delete `mode` and keep the list, or move the branches '
    + 'onto the out-edges (a `condition` on each branch edge, `isDefault: true` on the fallback), delete '
    + '`conditions`, and keep `mode`.';
}

// ─── script ──────────────────────────────────────────────────────────

/**
 * `script` node config — what the executor reads (screen-nodes.ts).
 *
 * A `script` node names a registered function (`defineStack({ functions })`),
 * passes it `inputs`, and binds its return value to `outputVariable` (#4343).
 * Where there is no code to name — a flow made in Studio, a package that is
 * only data — it carries the script itself in `body` (#47329), and `inputs`
 * and `outputVariable` mean the same. Exactly one of the two is there: a
 * script node with neither has nothing to run, and the execute-time parse
 * refuses it rather than letting the run discover that halfway through.
 *
 * The invoked function is contractually PURE — it returns its result and the
 * flow graph persists it (`FlowFunctionEffectSchema`, #4396). The descriptor
 * publishes that as `handlerContract: 'pure'`, and it is what lets the node
 * report no record metrics without guessing. A function that legitimately
 * writes declares `effect: 'writes'` where it is registered, so the run reports
 * an effect it cannot count instead of reporting none.
 *
 * ## What the four other shapes were, and why they are gone
 *
 * Until #4343 the legal key set depended on `actionType`, which is why this
 * contract could not be parsed at all (see the module header). Of the four
 * dispatch branches only the function path ran real logic:
 *
 *  - `actionType: 'email' | 'slack'` were **logger-backed stubs**. They wrote a
 *    line to the log, reported success, and delivered nothing under any
 *    configuration — `template` / `recipients` / `variables` fed a message no
 *    channel ever sent. `notify` (real delivery, via the messaging service) and
 *    `connector_action` were already the live mechanisms.
 *  - `script` (inline JS) was **recognized but never executed**: the built-in
 *    runtime had no server-side JS sandbox, so the node warned and no-op'd.
 *    What runs now is `body`, the shape hooks, actions and jobs carry; the old
 *    key stays refused.
 *  - any other `actionType` was **shorthand for a function name** — a second
 *    spelling of `function`, and the `invoke_function` marker named nothing on
 *    its own.
 *
 * All five keys are refused below as strict unknown keys: their tombstones
 * were a ≤16.x retirement kit and aged out on #25767 (ADR-0087 D2 = A), together
 * with the `flow-node-script-branch-keys-removed` conversion that rewrote stored
 * metadata rows (moving a shorthand `actionType` into `function`, where that is
 * what it meant). A stored row still carrying one of them is canonicalized on a
 * release that carries the step (`os migrate meta --stored --apply` on 18.1 or
 * earlier); the refusal's trailing sentence names the protocol upgrade guide.
 */
export const ScriptConfigSchema = lazySchema(() => strictObject({
  surface: 'this script node config',
  history: SCHEMALESS_NODE_CONFIG_HISTORY,
  guidance: SCRIPT_KEY_GUIDANCE,
}, {
  /**
   * Registered function to call (`defineStack({ functions })`). Required
   * unless the step carries its script in `body`.
   *
   * Contractually pure: it takes `inputs`, RETURNS a value, and does no data
   * I/O of its own. A function that legitimately writes declares
   * `effect: 'writes'` where it is registered, so the run reports an effect it
   * cannot count instead of reporting none (#4396).
   */
  function: z.string().min(1).optional()
    .describe('Registered function to call (defineStack({ functions })). Contractually pure — it returns a value a later declarative node persists. A step has either this or `body`'),
  /**
   * The script itself, where no code registers a function: the body shape of
   * hooks, actions and jobs, run in the same sandbox (#47329). It reads the
   * values of `inputs` as `ctx.input`, returns a value, and may use the
   * capabilities in {@link FLOW_SCRIPT_CAPABILITIES} only.
   */
  body: ScriptBodySchema.extend({
    capabilities: z.array(HookBodyCapability.extract([...FLOW_SCRIPT_CAPABILITIES], {
      error: (issue) => (typeof issue.input === 'string' ? flowScriptCapabilityRefusal(issue.input) : undefined),
    })).default([]).describe('Granted capability tokens: `log` and `crypto.uuid` only, because the step computes and does no data I/O'),
  }).optional()
    .describe(
      'The script of the step, as a sandboxed JS body (`{ language: "js", source, capabilities }`), where no code registers a function. '
      + 'It reads the values of `inputs` as `ctx.input` and returns a value; it computes only, so `capabilities` may name `log` and `crypto.uuid`, '
      + 'and the records are read and written by the other steps of the flow. A step has either this or `function`',
    ),
  /**
   * Inputs passed to the function as its `input` — a `value` slot per key
   * (#19939): a CEL value envelope evaluated against the live flow variables
   * (so a function can consume a prior node's output with its type kept), or a
   * literal; a `{token}` template is refused ({@link FlowValueSlotSchema}).
   */
  inputs: z.record(z.string(), FlowValueSlotSchema).optional()
    .describe(
      'Inputs passed to the function, or to the `body` as `ctx.input`: each value a CEL value envelope `{ dialect: \'cel\', source }` evaluated '
      + 'against the live flow variables, or a literal written as it is — a `{…}` template token is refused',
    ),
  /**
   * Flow variable the function's RETURN value is bound to (pure-function
   * pattern — data I/O stays on the graph) — never a `$` name: those are the
   * engine's (#22502).
   */
  outputVariable: flowBoundVariableNameSchema('outputVariable').optional()
    .describe("Flow variable the return value of the function or the `body` is bound to — a name without a leading `$` (the `$` names are the flow engine's own), read as `{{ name }}`"),
}).superRefine((config, ctx) => {
  const message = config.body === undefined
    ? (config.function === undefined ? SCRIPT_RUNS_NOTHING : undefined)
    : (config.function === undefined ? undefined : SCRIPT_RUNS_TWO_THINGS);
  if (message) ctx.addIssue({ code: 'custom', path: ['function'], message });
  // Also beside a key's own refusal: it reads presence alone. Not `requiredOneOf`,
  // whose `anyOf` the walkers of this contract's JSON Schema do not read.
}, { when: () => true }));

export type ScriptConfig = z.input<typeof ScriptConfigSchema>;
export type ScriptConfigParsed = z.infer<typeof ScriptConfigSchema>;

// ─── subflow ─────────────────────────────────────────────────────────

/**
 * `subflow` node config — what the executor reads (subflow-node.ts).
 *
 * `flowName` is execute-time required: since #4343 the executor parses this
 * contract before it runs, so a missing or empty name refuses the node as a
 * guard (wrong metadata — a rerun cannot supply it) instead of failing through
 * a hand-written check. The historical undeclared `flow` alias is NOT part of
 * this contract: the
 * ADR-0087 D2 conversion `flow-node-subflow-flow-alias` rewrote it at load for
 * protocol 17's window (#4278 — the `map.flow` graduation path) and, retired
 * from the load path at 18 (#23487), rewrites only stored flows, so the
 * executor only ever sees `flowName`. The node-level `timeoutMs` lives on {@link FlowNodeSchema}, not
 * here — a subflow step's timeout is the engine's per-node guard.
 */
export const SubflowConfigSchema = lazySchema(() => strictObject({
  surface: 'this subflow node config',
  history: SCHEMALESS_NODE_CONFIG_HISTORY,
  guidance: SUBFLOW_KEY_GUIDANCE,
}, {
  /** The flow to invoke (execute-time required). */
  flowName: z.string().min(1).describe('Flow invoked as this step (it may pause — approval / screen / wait)'),
  /**
   * Values passed to the child's input variables — a `value` slot per key
   * (#19939): a CEL value envelope evaluated in the parent's scope, or a
   * literal; a `{token}` template is refused ({@link FlowValueSlotSchema}). A
   * value handed over is SUPPLIED, `null` included, so it wins over the child
   * variable's `defaultValue`; a key left out lets the default apply.
   */
  input: z.record(z.string(), FlowValueSlotSchema).optional()
    .describe(
      "Values passed to the subflow's input variables: each value a CEL value envelope `{ dialect: 'cel', source }` "
      + "evaluated in the parent's scope, or a literal written as it is — a `{…}` template token is refused. A "
      + "value handed over, null included, wins over the child variable's defaultValue",
    ),
  /** Parent flow variable the child's output is bound to — never a `$` name: those are the engine's (#22502). */
  outputVariable: flowBoundVariableNameSchema('outputVariable').optional()
    .describe("Parent flow variable the subflow's output is bound to — a name without a leading `$` (the `$` names are the flow engine's own), read as `{{ name }}`"),
}));

export type SubflowConfig = z.input<typeof SubflowConfigSchema>;
export type SubflowConfigParsed = z.infer<typeof SubflowConfigSchema>;

// ─── decision ────────────────────────────────────────────────────────

/**
 * One `decision` branch — what the executor reads per condition
 * (logic-nodes.ts): the first branch whose bare-CEL `expression` evaluates
 * true wins, and the run continues down the out-edge labelled `label`. When no
 * branch matches, the run takes the declared fallback — the out-edge marked
 * `isDefault: true`, or one literally labelled `default`.
 *
 * `label` must match an out-edge's `label` **exactly**. A label nothing claims
 * cannot route: traversal logs a warning and falls back to considering every
 * out-edge, and `os validate` reports it as `flow-branch-label-unmatched`
 * (#4414 — every decision label in the repo used to miss, silently).
 *
 * The designer's branch rows also show a **Target** column — that is a
 * VIRTUAL column projected from the node's out-edges by the designer
 * (objectui `flow-decision-edges`), never stored on the branch, so it is
 * deliberately absent here.
 */
export const DecisionConditionSchema = lazySchema(() => strictObject({
  surface: 'this decision branch',
  history: SCHEMALESS_NODE_CONFIG_HISTORY,
  // `condition` is the EDGE's spelling of the same intent one layer out
  // (`FlowEdgeSchema` declares it, and already aliases `expression`/`when`/
  // `guard` TO it). The two surfaces spell one concept with two words, so the
  // confusion is symmetric and the mirror alias belongs here — this is the
  // `visibleWhen → visible` category, not a typo edit distance would reach.
  aliases: { condition: 'expression' },
  guidance: {
    target:
      'The designer\'s branch rows show a **Target** column, but it is VIRTUAL — objectui\'s `flow-decision-edges` '
      + "projects it from the node's out-edges and applies edits back to them; it is never stored on the branch. "
      + "Route by making this branch's `label` match an out-edge's `label` exactly (a label nothing claims cannot "
      + 'route: traversal falls back to considering every out-edge, and `os validate` reports it as '
      + '`flow-branch-label-unmatched`).',
  },
}, {
  /** Branch label — must match an out-edge's `label` to route anywhere. */
  label: z.string().describe("Branch label; the winning branch resumes down the out-edge with this label (no match → the out-edge marked isDefault, or one labelled 'default')"),
  /**
   * Bare-CEL predicate (ADR-0032) — `{…}` template braces are the #1491 trap.
   *
   * `xExpression: 'expression'` is what carries that from a comment into the
   * machine-readable contract (#4439): it rides the `.meta()` → JSON-Schema
   * channel (the channel every spec Zod contract's markers ride), so the
   * expression ledger can claim this slot even though `decision` publishes no
   * descriptor `configSchema`, and `registerFlow` / `objectstack validate` then
   * check it as the bare CEL it is. Before that the declaration was prose only:
   * both validators walked a hardcoded list this key was not on, so a
   * brace-in-CEL predicate passed the build and was only caught at run time.
   */
  expression: z.string().meta({
    description: 'Bare CEL predicate deciding this branch',
    xExpression: 'expression',
  }),
}));

export type DecisionCondition = z.input<typeof DecisionConditionSchema>;

/**
 * `decision` node config — what the executor reads, plus the branch `mode`
 * declared ahead of the engine change that will read it.
 *
 * A decision routes one of two ways (logic-nodes.ts, #4414):
 *
 *  - it DECLARES `conditions` → the executor takes the first entry whose
 *    expression holds, and traversal narrows to the out-edge carrying that
 *    entry's `label`;
 *  - it declares none → it routes purely on its OUT-EDGES (`edge.condition`
 *    per branch + `isDefault` on the fallback, evaluated by the engine's
 *    traversal) — the shape every bundled example uses. A node that declares
 *    no `conditions` reports no branch at all, so nothing competes with the
 *    edges.
 *
 * Pick **one** mechanism per decision. Declaring `conditions` here *and*
 * per-edge `condition`s means the node picks a branch and then that branch's
 * edge re-decides — the double-declaration behind #4414.
 *
 * ## `mode` — one out-edge, or every out-edge whose condition holds
 *
 * `mode` is the author's declaration of what an edge-branched decision takes
 * when more than one out-edge condition holds (the #15429 ruling, item 2):
 *
 *  - `'exclusive'` — only the FIRST, in the order the edges are declared, and
 *    what an omitted `mode` means: the BPMN exclusive gateway, Salesforce
 *    Flow's Decision, n8n Switch's default;
 *  - `'inclusive'` — EVERY one that holds: the BPMN inclusive gateway, n8n
 *    Switch's "send to all matching outputs".
 *
 * Taking every matching branch is the one an author must write down, so a
 * decision whose author never considered overlapping conditions takes one
 * branch. `mode` has no `.default()` on purpose: the parsed output stays the
 * authored shape, and "omitted means exclusive" lives in this contract's
 * prose and in the reader that honours it. It speaks about the out-edges — the
 * shape the ruling addresses. A `conditions` list is ordered first-match on
 * its own, and the ruling leaves it so.
 *
 * ## `mode` beside a `conditions` list — refused (ruling 5856786357 on #20168)
 *
 * `mode` belongs to the edge-branched decision alone. A decision that declares
 * a NON-EMPTY `conditions` list and `mode` together is refused at `mode`,
 * whichever member it names, with the two ruled ways out: delete `mode` (the
 * list is first-match on its own), or move the branches onto the out-edges,
 * delete `conditions`, and keep `mode`. Accepted and ignored, `mode:
 * 'inclusive'` there would promise every matching branch while the run takes
 * one — the BPMN reading the ruling rests on keeps exclusive and inclusive as
 * two different gateways, never one gateway carrying a list and a mode.
 *
 * Reach, deliberately: `mode` on an EMPTY list or with `conditions` absent is
 * untouched, because an empty list declares no branch and the executor then
 * routes on the out-edges exactly as it does with no list at all. The rule is
 * a refinement, so the published JSON Schema cannot state it — no arm of the
 * closed projection list (`shared/refinement-projection.ts`) fits "this key
 * forbids that one when the list is non-empty" — and the site is declared in
 * `dropped-refinements.baseline.json` and on the artifact as
 * `x-dropped-refinements`. Like the rest of this contract it binds wherever
 * `DecisionConfigSchema` is parsed: a direct parse, the automation engine's
 * registration reader (`registerFlow` refuses the flow with this sentence),
 * and `os validate` (`flow-decision-mode-invalid`, a gating finding).
 *
 * ## Where `mode` is honoured — the traversal, and the migration that keeps old flows whole
 *
 * The engine's traversal reads it (#15429): on a `decision` with no
 * `conditions` list, the conditioned out-edges are evaluated in the order the
 * flow's `edges` array declares them and the FIRST one whose condition holds
 * is the branch; the siblings after it are not evaluated and record the same
 * `skipped` step a closed gate does. With `mode: 'inclusive'` every out-edge
 * whose condition holds runs, one after another. When none holds, the
 * `isDefault` edge runs either way. `os validate` reports
 * `flow-decision-inclusive-overlap` on an inclusive decision with two or more
 * conditioned out-edges, because that is the shape in which more than one
 * branch can run for one record.
 *
 * Authored sources written while every true branch ran keep their behaviour
 * through the ADR-0087 D2 conversion `flow-decision-mode-inclusive-explicit`:
 * `os migrate meta --from 17` writes `mode: 'inclusive'` onto every
 * edge-branched decision with two or more conditioned out-edges, and the author
 * deletes it where the branches partition. It is a default flip, so no load
 * seam replays it — the authoring funnel is where a source written against THIS
 * contract arrives, and the flow rehydration seam cannot date a body — which is
 * why the key has to be written into the source, once, by the operator's own
 * command. A flow STORED in `sys_metadata` is not rewritten at all (maintainer
 * ruling letter C on #15429): it takes the first-match meaning on upgrade, and
 * `os migrate meta --stored` lists each such decision for review.
 *
 * The legacy singular `config.condition` is a structural surface the engine
 * parse-validates on every node at registration but the decision executor never
 * reads; branching predicates live in `conditions[]` or on the edges.
 */
export const DecisionConfigSchema = lazySchema(() => strictObject({
  surface: 'this decision node config',
  history: SCHEMALESS_NODE_CONFIG_HISTORY,
  guidance: DECISION_KEY_GUIDANCE,
}, {
  /** Ordered branches; first true expression wins, else the declared default edge. */
  conditions: z.array(DecisionConditionSchema).optional()
    .describe('Ordered decision branches (first true expression wins; omit to branch purely on edge conditions)'),
  /**
   * How many out-edges an edge-branched decision takes when more than one
   * condition holds: `'exclusive'` is the first, in declaration order, and is
   * the reading an absent key gets — the narrower one, a single branch;
   * `'inclusive'` is all of them. Read by the engine's
   * traversal: see "Where `mode` is honoured" above. Any other value is
   * refused with {@link decisionModePrescription}; either member beside a
   * non-empty `conditions` list is refused by the `.superRefine` below, with
   * {@link decisionModeWithConditionsRefusal} — at a direct parse, at
   * registration and by `os validate` alike.
   */
  mode: z.enum(['exclusive', 'inclusive'], {
    error: (issue) => (issue.code === 'invalid_value' ? decisionModePrescription(issue.input) : undefined),
  }).optional()
    .describe(
      'Declares how many out-edges an edge-branched decision takes when more than one out-edge condition holds: '
      + "'exclusive' = only the first, in the order the edges are declared (what an omitted mode means; the "
      + "siblings after it are not evaluated and record a skipped step); 'inclusive' = every one that holds, one "
      + 'after another. When none holds the isDefault edge runs either way. Refused beside a non-empty conditions '
      + 'list, which is first-match on its own: delete mode there, or move the branches onto the out-edges, delete '
      + 'conditions, and keep mode. Authored sources written while every true branch ran keep that behaviour '
      + 'through the os migrate meta --from 17 conversion, which writes mode: inclusive onto every edge-branched '
      + 'decision with two or more conditioned out-edges; a flow stored in sys_metadata is not rewritten and takes '
      + 'the first-match reading on upgrade (os migrate meta --stored lists those decisions).',
    ),
}).superRefine((config, ctx) => {
  // Ruling 5856786357 on #20168 (letter A): `mode` belongs to the
  // edge-branched decision alone. A NON-EMPTY `conditions` list is first-match
  // on its own and nothing reads `mode` beside it, so the pair is refused at
  // `mode` — either member, since the key has no reader here. An empty list
  // declares no branch (the executor then routes on the out-edges), so it is
  // left alone, as is an absent one. `mode` has no `.default()`, so
  // `undefined` here always means "not authored" and `parse(parse(x))` stays
  // stable. ⛔ No alias and no conversion: `mode` reached no release before
  // this refusal (npm `@objectstack/spec` 17.4.0 publishes no `mode`), so no
  // published flow carries the pair.
  if (config.mode !== undefined && Array.isArray(config.conditions) && config.conditions.length > 0) {
    ctx.addIssue({ code: 'custom', path: ['mode'], message: decisionModeWithConditionsRefusal(config.mode) });
  }
}));

export type DecisionConfig = z.input<typeof DecisionConfigSchema>;
export type DecisionConfigParsed = z.infer<typeof DecisionConfigSchema>;

// ─── registry ────────────────────────────────────────────────────────

/**
 * Every schemaless builtin's config contract, keyed by `node.type` (#4439).
 *
 * The descriptor-schema'd builtins can be enumerated at run time — the engine's
 * registry hands out their `configSchema`s — but these three publish none by
 * design, so anything that wants to reason about *all* node config contracts
 * had to name them one by one. That is how the expression ledger's
 * reconciliation ratchet ended up structurally unable to cover them: it derives
 * its expectation from descriptor `configSchema`s, and a node that has none
 * could never own a ledger entry, no matter what its contract declared.
 *
 * With this map the ratchet reads BOTH channels — descriptor `xExpression`
 * markers and these schemas' `.meta({ xExpression })` markers — so a declared
 * expression slot is covered wherever it is declared, and a stale ledger entry
 * still fails from either side.
 *
 * Additive: objectui's `flow-node-config` reconciliation imports each schema by
 * name and is unaffected.
 */
export const SCHEMALESS_NODE_CONFIG_SCHEMAS = {
  script: ScriptConfigSchema,
  subflow: SubflowConfigSchema,
  decision: DecisionConfigSchema,
} as const satisfies Record<string, z.ZodType>;

/** Node types whose config contract lives in this module rather than a descriptor. */
export type SchemalessNodeType = keyof typeof SCHEMALESS_NODE_CONFIG_SCHEMAS;

/**
 * Node types that DO publish a descriptor `configSchema` and still declare an
 * expression slot through a spec Zod, because the descriptor cannot carry the
 * marker (#14149; the CRUD pair since #19938; `map`, `screen`, `notify` and
 * `http` since #19939, and the other two CRUD nodes, `get_record` and
 * `delete_record`, since #19939's filter operands).
 *
 * Each of these descriptors declares its map as `additionalProperties: true`
 * — `assignment`'s `assignments`, `create_record` / `update_record`'s
 * `fields`, `map`'s `input`, `screen`'s `defaults` — and that openness IS the
 * descriptor's contract, pinned by the form↔Zod ledger, so there is no
 * descriptor property to mark. The value contract lives on the spec Zod's map
 * value (`.meta({ xExpression: 'value' })` — `AssignmentValueSchema` and
 * `FlowValueSlotSchema`, `builtin-node-config.zod.ts`), and the expression
 * ledger's reconciliation ratchet reads it from the JSON projection below,
 * walking the map's `additionalProperties` as the `*` segment the ledger paths
 * `assignments.*`, `fields.*`, `input.*` and `defaults.*` spell. `screen`'s
 * other two value slots, a field's `defaultValue` and `recordId`, are single
 * values its descriptor offers as unmarked inputs (the Studio form renders
 * them as it always did), so their markers ride `ScreenConfigSchema` too.
 * `notify`'s value slots — `recipients`, `templateData.*`, `sourceId` — are
 * offered by its descriptor with no marker (the Studio form keeps its
 * recipients picker and text inputs), so their markers ride
 * `NotifyConfigSchema`. `http`'s one value slot, `body`, is offered by its
 * descriptor as an untyped input with no marker, so its marker rides
 * `HttpConfigSchema`. The three CRUD nodes that match rows —
 * `get_record`, `update_record`, `delete_record` — offer `filter` as an open
 * map (`additionalProperties: true`) with no marker, so the marker on its
 * operands rides the contract's `filter` itself (one ledger entry each, whose
 * `filterOperands` flag makes the walks emit each operand).
 * `map`'s other expression slot, `collection`, keeps arriving through its
 * descriptor (`xExpression: 'value'` since #19939 made it a value slot; it
 * was `'template'`), and so does `screen`'s
 * `fields[].visibleWhen` (`xExpression: 'expression'`): the spec Zod carries no
 * marker there, so the two channels never declare one slot twice. Kept apart
 * from {@link SCHEMALESS_NODE_CONFIG_SCHEMAS} on purpose: that map means
 * "publishes no descriptor", its other readers (`metadata-protocol`'s
 * reference-site attribution) walk it for that reason, and none of these
 * ten is a member of that class. `approval_reassign` is a plugin's type: its
 * descriptor (`plugin-approvals`) offers its value slots as unmarked texts, so
 * their markers ride the contract the spec declares.
 */
export const LEDGER_DECLARED_NODE_CONFIG_SCHEMAS = {
  assignment: AssignmentConfigSchema,
  create_record: CreateRecordConfigSchema,
  update_record: UpdateRecordConfigSchema,
  map: MapConfigSchema,
  screen: ScreenConfigSchema,
  notify: NotifyConfigSchema,
  http: HttpConfigSchema,
  get_record: GetRecordConfigSchema,
  delete_record: DeleteRecordConfigSchema,
  approval_reassign: ApprovalReassignNodeConfigSchema,
} as const satisfies Record<string, z.ZodType>;

/** Node types whose expression slots reach the ledger through {@link LEDGER_DECLARED_NODE_CONFIG_SCHEMAS}. */
export type LedgerDeclaredNodeType = keyof typeof LEDGER_DECLARED_NODE_CONFIG_SCHEMAS;

/** Every node type the reconciliation JSON map below carries. */
export type ReconciledNodeConfigType = SchemalessNodeType | LedgerDeclaredNodeType;

/**
 * {@link SCHEMALESS_NODE_CONFIG_SCHEMAS} and
 * {@link LEDGER_DECLARED_NODE_CONFIG_SCHEMAS} as JSON Schema, memoized — the
 * same shape a descriptor's `configSchema` is, so a consumer can read both
 * channels with one walk instead of two notions of "a declared config
 * property" (#4439).
 *
 * Derived in `input` mode like {@link getApprovalNodeConfigJsonSchema}, which
 * is what carries `.meta({ xExpression })` markers through verbatim — on a
 * property, and (since #14149) on a map's `additionalProperties`.
 *
 * These are **not** published on a descriptor — that is the whole point of the
 * schemaless class (see this module's header), and the ledger-declared types'
 * descriptors publish their maps without the marker — so nothing here reaches the Studio
 * property form. It exists so validation ledgers and reconciliation ratchets
 * can see these contracts at all.
 */
let cachedSchemalessNodeConfigJsonSchemas: Readonly<Record<ReconciledNodeConfigType, unknown>> | undefined;
export function getSchemalessNodeConfigJsonSchemas(): Readonly<Record<ReconciledNodeConfigType, unknown>> {
  if (cachedSchemalessNodeConfigJsonSchemas === undefined) {
    const out = {} as Record<ReconciledNodeConfigType, unknown>;
    const sources: ReadonlyArray<readonly [ReconciledNodeConfigType, z.ZodType]> = [
      ...(Object.entries(SCHEMALESS_NODE_CONFIG_SCHEMAS) as ReadonlyArray<readonly [SchemalessNodeType, z.ZodType]>),
      ...(Object.entries(LEDGER_DECLARED_NODE_CONFIG_SCHEMAS) as ReadonlyArray<readonly [LedgerDeclaredNodeType, z.ZodType]>),
    ];
    for (const [nodeType, schema] of sources) {
      out[nodeType] = z.toJSONSchema(schema, {
        target: 'draft-2020-12',
        io: 'input',
        unrepresentable: 'any',
      });
    }
    cachedSchemalessNodeConfigJsonSchemas = out;
  }
  return cachedSchemalessNodeConfigJsonSchemas;
}
