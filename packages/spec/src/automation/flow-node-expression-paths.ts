// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * @module automation/flow-node-expression-paths
 *
 * **Ledger of expression-bearing flow-node config paths** (#4027).
 *
 * A flow node's `config` is `z.record(z.unknown())` — deliberately open, because
 * node types are extensible and each owns its own config shape. The consequence
 * is that the *only* machine-readable description of a node's config is the
 * designer `configSchema` its executor publishes, and nothing connected that to
 * validation. Two separate validators — the engine's `registerFlow` pass and the
 * author-time `@objectstack/lint` pass — each hardcoded the list of config keys
 * that hold expressions (`config.condition`, `edge.condition`) rather than
 * asking the descriptor. A declared expression key outside that hardcoded list
 * was therefore never validated by anyone.
 *
 * That is exactly how #3528 shipped. `screen.fields[].visibleWhen` is declared
 * bare CEL (`xExpression: 'expression'` on the `screen` descriptor since #3304),
 * but neither validator traversed it, so an app authored the predicate in the
 * *other* dialect — `'{createOpportunity} == true'`, the `{var}` template form
 * used correctly by sibling config keys — and it passed `tsc`, passed
 * `objectstack validate`, passed registration, and dead-ended the flow's screen
 * at run time with no diagnostic anywhere.
 *
 * This ledger is the declared source both validators now read, mirroring the
 * dispatcher↔client route ledger of #3569: one list, two consumers, plus a
 * reconciliation test that fails when a declared `xExpression` property this
 * ledger does not carry appears anywhere
 * (`config-expression-ledger.test.ts` in `service-automation`). A new expression
 * key can no longer be added to a designer form and silently go unvalidated.
 *
 * ## The two channels a slot can be declared through
 *
 * A node type declares its config contract one of two ways, and the ratchet
 * reads both (#4439):
 *
 *  - **descriptor `configSchema`** — the JSON-Schema literal an executor
 *    publishes. Its `xExpression` properties are enumerable from the live
 *    registry.
 *  - **`schemaless-node-config.zod.ts`** — `script` / `subflow` / `decision`
 *    publish NO descriptor `configSchema` on purpose (a published partial
 *    schema would drop the editors their hand-written forms need — the #4210
 *    incident), so their contract is a Zod schema in that module and the marker
 *    rides `.meta({ xExpression })` through `z.toJSONSchema`, the channel every
 *    spec Zod contract's markers ride.
 *
 * Until #4439 only the first channel was read, and because the ratchet also
 * fails on a ledger entry no channel declares, a schemaless node's expression
 * slot could not be entered here even deliberately. `decision`'s
 * `conditions[].expression` sat in exactly that hole: declared bare CEL by its
 * own schema and its own comments, walked by neither validator, so a `{…}`
 * predicate passed `objectstack validate` and surfaced only when the flow ran
 * (#4414 made that run-time failure loud; this makes it a build failure).
 *
 * ## Why the dialect must be recorded, not assumed
 *
 * `xExpression` takes two values that mean **opposite** things about braces, and
 * there are in fact *three* dialects in play across the platform:
 *
 *  - `'expression'` → **bare CEL**. `{…}` is the #1491 brace-trap and a hard error.
 *  - `'template'` → **single-brace `{var}` flow interpolation**, the dialect
 *    `interpolate()` implements for flow node config. It marked a `loop`'s and
 *    a `map`'s `collection` until #19939 made both value slots; no slot
 *    declares it since, and the ledger has no role for it — the reconciliation
 *    ratchet refuses the marker as unknown, so a single-brace slot cannot be
 *    declared back in.
 *  - The **double-brace `{{ }}` text template** of ADR-0032 §3, which is what
 *    `validateExpression`'s `'template'` role enforces — a different dialect from
 *    the one above, and not the one flow config uses.
 *
 * A dialect-blind check would be worse than none: it would have refused every
 * correct `{tasks}` collection while still passing every wrong `visibleWhen`.
 * Each entry therefore records the dialect, and only those with a validator
 * that actually implements that dialect are checked.
 */

// The repo's one notion of "blank" (`source.trim()`), shared with the evaluated
// slots — never a second hand-written one here.
import { NON_BLANK_STRING } from '../shared/refinement-projection';
import type { AtRestToleratedRuleId } from './at-rest-tolerance';

/**
 * The dialect a declared expression slot takes — and therefore what, if
 * anything, can validate it today.
 */
export type FlowNodeExpressionRole =
  /**
   * Bare CEL — a boolean predicate. `{…}` braces are the #1491 brace-trap.
   * Validated by `validateExpression('predicate', …)` at both registration and
   * `objectstack validate`.
   */
  | 'predicate'
  /**
   * A CEL **value** expression — evaluated by the expression engine to the
   * value the variable takes (`validateExpression`'s `'value'` role: parses as
   * CEL, any result type). Not a predicate (no boolean expected) and not a
   * template (no `{token}` holes): the slot's *shape* decides which dialect it
   * is in. A `value` slot is a config position whose authored value is EITHER
   * a literal (a plain string is the text it spells) OR an
   * `{ dialect: 'cel', source }` expression envelope (`ExpressionSchema` in
   * `shared/expression.zod.ts`) evaluated to a value. Only the envelope form is
   * an expression to check, so {@link resolveFlowNodeExpressions} emits
   * envelope-shaped objects — never strings — for this role (#14149). Until
   * #19939 a plain string here was the `{token}` flow interpolation every node
   * string gets; that dialect is retired from value slots, and a string still
   * carrying a `{…}` token is refused by `flowNodeValueTemplateRefusals`
   * (`flow-value-slot-template.ts`), which walks every value this role holds
   * through {@link resolveFlowNodeValueSlots}.
   *
   * Declared for the `assignment` node's `assignments` map (maintainer ruling
   * 2026-09-02, #14149): that is the one slot whose whole job is to compute a
   * value into a variable, and until then CEL was reachable only where the
   * answer had to be a boolean — so the declared stdlib (`joinNonEmpty` and the
   * rest of `CEL_STDLIB_FUNCTIONS`) was unreachable from metadata. Validated at
   * `registerFlow` and `objectstack validate` by the executor-side half
   * (`service-automation` / `lint` consumers call
   * `validateExpression('value', …)` on what this ledger resolves, after
   * `FlowValueSlotSchema` has judged the envelope's shape); the same half
   * evaluates the envelope at run time. That half LANDED in #15137: the
   * built-in `assignment` executor evaluates a declared envelope and assigns
   * the result. Comment-only correction — before #15137 this paragraph closed
   * by saying the executor still wrote the envelope object into the variable
   * verbatim, which the landing made false.
   *
   * Declared since #19938 for the `create_record` / `update_record` `fields`
   * map too (#11182 ruling D: CEL usable in every value slot in 17.x) — where
   * most authored value expressions live — declared and evaluated in the same
   * change, so the slot was never declared without its executor half.
   *
   * Declared since #19939 for the three maps a node hands to a CALLEE as its
   * inputs — a `subflow`'s `input` (the child flow's input variables), a
   * `map`'s `input` (each item's child flow, evaluated per item with the item
   * variable bound) and a `script`'s `inputs` (the registered function's
   * `input`) — again declared and evaluated in the same change: the three
   * executors resolve the map through the one per-key resolver the CRUD
   * `fields` map uses (`service-automation`'s `resolveValueSlotMap`).
   *
   * And for a `screen`'s three positions that hand a value to the client — an
   * object form's `defaults` map, a field's `defaultValue` and an object
   * form's `recordId` — again declared and evaluated in the same change: the
   * `screen` executor evaluates each before the screen goes on the wire,
   * through the same resolver.
   *
   * And for the list a `loop` (with a `body`) and a `map` iterate — their
   * `collection` — again declared and evaluated in the same change. Its
   * literal is narrower than the other value slots': an inline array, iterated
   * as written; a string is no list, and is refused (`FlowCollectionSlotSchema`).
   *
   * And for a `notify` node's computed values — its `recipients` (each entry
   * of a list, or the whole value), its `templateData` map and its
   * `sourceId` — again declared and evaluated in the same change, before the
   * notification is handed to the messaging service. Its `sourceObject`,
   * `actorId` and `payload` are literals, read as written: no flow computed
   * them, so no slot is built there, and a `{…}` token in one is refused by
   * the contract (`NotifyConfigSchema`).
   *
   * And for an `http` node's `body` — the payload it sends, evaluated before
   * either mode (the inline call and the durable outbox send the same one).
   * Its `url` and `headers` values are text slots
   * (`flow-text-slot-template.ts`), and its `method`, `durable`, `timeoutMs`
   * and `signingSecret` are literals, read as written, whose `{…}` token the
   * contract refuses (`HttpConfigSchema`).
   *
   * And for each OPERAND of a `get_record`, `update_record` or `delete_record`
   * node's `filter` — a field's value, an operator's comparand, each element
   * of a list comparand ({@link FlowNodeExpressionPath.filterOperands}) —
   * evaluated before the query. The filter's keys, operators, combinators and
   * nested-relation conditions are its structure, never a value. A query
   * placeholder (`{current_user_id}`, `{today}`) at an operand is the query
   * engine's own vocabulary, handed to it untouched (ADR-0032 puts the
   * query-filter surface out of its scope).
   */
  | 'value';

/**
 * [#27968] The SIBLING blocks of a node's `config` a ledger path can be rooted
 * in, each with the one node type whose executor reads it.
 *
 * Two node types keep their contract in a declared block of `FlowNodeSchema`
 * beside `config` rather than in `config` (`flow-sibling-block-loose-keys.ts`):
 * `wait` (`waitEventConfig`) and `connector_action` (`connectorConfig`). Only
 * the second holds a value slot — `connectorConfig.input`, evaluated by the
 * `connector_action` executor through the same per-key resolver as every other
 * value map — so it is the one listed. `waitEventConfig` holds literals only.
 *
 * The marker that declares a slot here rides `FlowNodeSchema` itself (the
 * block's own Zod, `.meta({ xExpression })`), and the reconciliation ratchet
 * (`config-expression-ledger.test.ts` in `service-automation`) reads it from
 * there, mapping each block to its node type through this table — so a marker
 * on a block this table does not name fails it, and so does an entry rooted in
 * a block no marker declares.
 */
export const FLOW_NODE_SIBLING_EXPRESSION_BLOCKS = {
  connectorConfig: 'connector_action',
} as const satisfies Readonly<Record<string, string>>;

/** A sibling block of `config` a ledger path can be rooted in ({@link FLOW_NODE_SIBLING_EXPRESSION_BLOCKS}). */
export type FlowNodeSiblingExpressionBlock = keyof typeof FLOW_NODE_SIBLING_EXPRESSION_BLOCKS;

/** The node block a ledger path is rooted in: `config`, or a declared sibling block. */
export type FlowNodeExpressionBlock = 'config' | FlowNodeSiblingExpressionBlock;

/**
 * [#27968] The sibling blocks of one node, as the resolvers read them — the
 * node itself satisfies it. A caller that hands none is answered for the
 * `config`-rooted entries only.
 */
export type FlowNodeSiblingBlocks = { readonly [Block in FlowNodeSiblingExpressionBlock]?: unknown };

/** One expression-bearing config slot on a builtin flow node type. */
export interface FlowNodeExpressionPath {
  /** Registry node type the path belongs to (`node.type`). */
  readonly nodeType: string;
  /**
   * [#27968] The node block the path is rooted in, when it is not `config`: a
   * declared sibling block ({@link FLOW_NODE_SIBLING_EXPRESSION_BLOCKS}) —
   * today `connectorConfig`, for a `connector_action` node's `input` map.
   * Absent means `config`, which every entry before #27968 is.
   */
  readonly block?: FlowNodeSiblingExpressionBlock;
  /**
   * Dot path into the node's {@link FlowNodeExpressionPath.block} — `config`
   * unless the entry names another — using `[]` for "every element of this
   * array" and a `*` segment for "every key of this object" (#14149).
   * `'fields[].visibleWhen'` reads `config.fields[i].visibleWhen` for each `i`;
   * `'assignments.*'` reads `config.assignments[k]` for each authored key `k`
   * — the spelling for a map whose keys are the author's own names (variable
   * names, field names) and so cannot be enumerated by the ledger.
   */
  readonly path: string;
  /** Which dialect this slot takes — decides what counts as malformed. */
  readonly role: FlowNodeExpressionRole;
  /** Author-facing label for diagnostics, e.g. `screen field visibleWhen`. */
  readonly label: string;
  /**
   * The declaring channel REQUIRES this slot on every element the path reaches
   * (#19961) — its schema lists the key in `required`, so leaving it out, or
   * writing `null`, is not "not authored" but a declared slot left empty.
   *
   * Only meaningful for a `predicate` slot, and it changes one thing: an absent
   * or `null` value on an element that exists is EMITTED by
   * {@link resolveFlowNodeExpressions} (for the consumer to refuse through
   * {@link predicateSlotRefusal}) instead of skipped. The element itself must
   * exist — a `decision` with no `conditions` declares no branch, and nothing
   * here says it must.
   *
   * Reconciled against the channel's own `required` list by the ratchet that
   * reconciles the markers (`config-expression-ledger.test.ts` in
   * `service-automation`), in both directions over the `predicate` role, so
   * this flag cannot claim a requirement the contract does not make, nor miss
   * one it does. Never set on another role: the channels require
   * `loop.collection` / `map.collection` too, and since #20316 all three doors
   * refuse their absence — but through `flowNodeConfigRefusals`
   * (`flow-node-config-refusals.ts`), which
   * judges every key an executor contract requires, not through this flag,
   * which only decides what the expression walk emits.
   */
  readonly required?: true;
  /**
   * [#19939] The executor reads this slot only on a config that carries this
   * key, present and not `null` — today `body`, on `loop`'s `collection`. A
   * `loop` with no `body` is the legacy flat-graph form, which its executor
   * neither parses nor evaluates: it reads `collection` as a bare variable
   * name and sets `$loopItems` / `$loopIndex` (`loop-node.ts`). Both walks
   * ({@link resolveFlowNodeExpressions}, {@link resolveFlowNodeValueSlots})
   * skip the entry on such a config, so no door judges the slot in a dialect
   * that form never reads. It is the ledger's statement of the contract map's
   * `parsedWhen` for `loop` (`flow-node-config-refusals.ts`), held equal to it
   * by a test.
   */
  readonly onlyWithKey?: string;
  /**
   * [#19939] The slot holds ONE value or a LIST of them, each a value slot of
   * its own — today `notify`'s `recipients`: a recipient, a list of
   * recipients each written as a string or a CEL value envelope, or one
   * envelope evaluating to a recipient or a list. On an array, both walks
   * ({@link resolveFlowNodeExpressions}, {@link resolveFlowNodeValueSlots})
   * emit each ELEMENT at its own index (`recipients[1]`), so an envelope entry
   * is validated and evaluated where it sits and a `{…}` token in a string
   * entry is refused with the envelope that replaces it there; any other value
   * is emitted at the slot's own path. ⛔ Not the `[]` path segment, which
   * reads only arrays and so would never reach a single value.
   */
  readonly eachElement?: true;
  /**
   * [#19939] The slot is a query FILTER — a `FilterCondition` tree — and each
   * of its OPERANDS is a value slot of its own: today the `filter` of
   * `get_record`, `update_record` and `delete_record`. Both walks
   * ({@link resolveFlowNodeExpressions}, {@link resolveFlowNodeValueSlots})
   * emit each operand at its own path ({@link flowFilterOperands}:
   * `filter.owner`, `filter.amount.$gt`, `filter.id.$in[0]`,
   * `filter.$or[1].status`), so an envelope operand is validated and
   * evaluated where it sits and a `{…}` token in a string operand is refused
   * with the envelope that replaces it there, while the filter's keys,
   * operators, combinators and nested-relation conditions stay its structure.
   * ⛔ Not a `*` path segment: a filter is a tree, and its operands sit at
   * every depth.
   */
  readonly filterOperands?: true;
  /**
   * The slot ALSO takes a text envelope, `{ dialect: 'template', source }` —
   * a sentence for people to read that the executor writes as text, picking
   * its translation in the organization's language before it fills the
   * `{{ }}` holes (ruling 6913660232 on objectstack#34062, letter B). Today
   * the `create_record` / `update_record` `fields` map, and only it
   * (parameter 4: the author marks the text, and only those two maps).
   *
   * Changes one thing: {@link resolveFlowNodeExpressions} does not emit such
   * an envelope ({@link isFlowTextEnvelopeShaped}), because it is no CEL value
   * to check — its judge is the text-slot judge, which reaches it through the
   * text-slot list (`FLOW_NODE_TEXT_SLOTS`, `flow-text-slot-template.ts`). Every
   * other dialect is emitted as on any value slot, and refused there.
   */
  readonly textEnvelope?: true;
}

/**
 * Every expression slot declared by a builtin node's `configSchema`.
 *
 * Kept in sync with the live descriptors by the reconciliation test — add an
 * `xExpression` property to a builtin `configSchema` without adding it here and
 * CI fails, which is the regression guard #3528 lacked.
 *
 * Not listed here (deliberately): `config.condition` and `edge.condition`. Those
 * are *structural* predicate surfaces on every node and edge rather than
 * declared config properties, and both validators already walk them.
 *
 * Also deliberately absent: the TEXT slots, which render `{{ }}`
 * holes since #22110 (a notify `title` / `message` and, since #19939, its
 * `actionUrl` and an http node's `url` and `headers` values, a screen
 * `title` / `description`, an `end` `message`; their one judge and list is
 * `flow-text-slot-template.ts`). Those are text-with-holes,
 * the shape essentially every node config string has, already covered
 * generically (`validate-flow-template-paths`, the CLI flow linter's
 * `collectTemplateStrings`). The #4439 sweep of the schemaless class found
 * exactly one genuinely declared expression slot —
 * `decision.conditions[].expression` — and `script.template` is a template
 * **id**, not a template body.
 *
 * A `value` entry (#14149) is listed for a third reason, not either of those:
 * the slot's authored value may be an expression *envelope* — `{ dialect:
 * 'cel', source }`, a shape no `{token}` interpolation ever produced — and only
 * that form is resolved. Six maps are such slots: the `assignment` node's
 * `assignments` (#14149), the `create_record` / `update_record` `fields`
 * (#19938), and — since #19939 — the three maps a node hands to a callee as
 * its inputs: `subflow.input`, `map.input` and `script.inputs`. So are, since
 * #19939, a `screen`'s three positions that hand a value to the client: the
 * object form's `defaults` map, a field's `defaultValue` and the object form's
 * `recordId` (a single value each, not a map: `fields[].defaultValue`,
 * `recordId`). Their strings
 * are NOT the generic text-with-holes case above: since #19939 a `{token}` in
 * a value slot is refused (`flow-value-slot-template.ts`), and a token-free
 * string is a literal. Each is declared through the spec Zod channel — the
 * value is `FlowValueSlotSchema` (or `AssignmentValueSchema`, the same rule;
 * `recordId` takes it with a string literal), whose
 * `.meta({ xExpression: 'value' })` the ratchet reads. For
 * `subflow` and `script`, which publish no descriptor `configSchema`, that is
 * their contract in `SCHEMALESS_NODE_CONFIG_SCHEMAS`. For the other five it is
 * `LEDGER_DECLARED_NODE_CONFIG_SCHEMAS` (`AssignmentConfigSchema`,
 * `CreateRecordConfigSchema`, `UpdateRecordConfigSchema`, `MapConfigSchema`,
 * `ScreenConfigSchema`), because each of those nodes' descriptors declares the
 * position with no marker — a map as `additionalProperties: true`; the
 * ratchet walks an object-valued `additionalProperties` as the `*` segment and
 * maps the `value` marker to this role.
 *
 * So is, since #19939, the list a `loop` and a `map` iterate, their
 * `collection` — the one value slot whose marker rides the DESCRIPTOR channel:
 * the two descriptors publish `collection` with `xExpression: 'value'` (it was
 * `'template'`, the single-brace slot both were), and its contract,
 * `FlowCollectionSlotSchema`, carries no marker, so neither channel declares
 * it twice. Its literal is an inline array, iterated as written — the walk
 * reads no string inside one — and a string there is refused, a `{token}` by
 * the value-slot judge and a bare variable name by the contract. `loop`'s
 * entry carries {@link FlowNodeExpressionPath.onlyWithKey} (`body`): a
 * body-less `loop` is the legacy flat-graph form, which reads `collection`
 * as a bare name and is judged nowhere.
 *
 * So are, since #19939, a `notify` node's computed values: `recipients`,
 * `templateData.*` and `sourceId`, declared through the spec Zod channel (`NotifyConfigSchema` in
 * `LEDGER_DECLARED_NODE_CONFIG_SCHEMAS`; the descriptor offers them with no
 * marker). `recipients` carries {@link FlowNodeExpressionPath.eachElement}:
 * it is one value or a list of them, and each element of a list is a value
 * slot of its own.
 *
 * So is, since #19939, an `http` node's `body` — one value, the whole payload
 * (a CEL map literal builds an object), declared through the spec Zod channel
 * (`HttpConfigSchema` in `LEDGER_DECLARED_NODE_CONFIG_SCHEMAS`; the
 * descriptor offers `body` with no marker).
 *
 * So are, since #19939, the operands of a `get_record`, `update_record` and
 * `delete_record` node's `filter` — each declared ONCE, on the `filter` key,
 * through the spec Zod channel (`GetRecordConfigSchema`,
 * `UpdateRecordConfigSchema`, `DeleteRecordConfigSchema` in
 * `LEDGER_DECLARED_NODE_CONFIG_SCHEMAS`; the descriptors offer `filter` as an
 * open map with no marker). The entry carries
 * {@link FlowNodeExpressionPath.filterOperands}: the walks emit each operand
 * at its own path, never the filter itself.
 *
 * So is, since #27968, a `connector_action` node's `input` map — the one entry
 * rooted outside `config` ({@link FlowNodeExpressionPath.block}): the node's
 * contract is its `connectorConfig` sibling block, and the executor hands each
 * value of `connectorConfig.input` to the action through the per-key resolver
 * the callee maps use. Declared on `FlowNodeSchema.connectorConfig`'s `input`
 * map value (`.meta({ xExpression: 'value' })`).
 */
export const FLOW_NODE_EXPRESSION_PATHS: readonly FlowNodeExpressionPath[] = [
  {
    nodeType: 'screen',
    path: 'fields[].visibleWhen',
    role: 'predicate',
    label: 'screen field visibleWhen',
  },
  {
    // Declared through the schemaless channel — `decision` publishes no
    // descriptor `configSchema`, so the marker lives on
    // `DecisionConditionSchema.expression`'s `.meta()` (#4439).
    //
    // `required` (#19961): `DecisionConditionSchema` declares `expression`
    // `z.string()`, not optional, and the executor evaluates every branch it
    // reaches — a branch with no `expression` hands `evaluateCondition` an
    // envelope with no `source`, which it refuses, failing the run AT that
    // branch. Nothing parses a node's open `config` against that schema, so
    // this flag is how the requirement reaches the three doors.
    nodeType: 'decision',
    path: 'conditions[].expression',
    role: 'predicate',
    label: 'decision branch expression',
    required: true,
  },
  {
    // [#19939] The list a structured `loop` iterates (#11182 ruling D;
    // ADR-0032 Decision 2): a CEL value envelope the executor evaluates in the
    // run's scope, or an inline array. Declared on the `loop` descriptor's
    // `collection` (`xExpression: 'value'`). Read only with a `body`: a
    // body-less `loop` is the legacy flat-graph form, which reads `collection`
    // as a bare variable name and is parsed by nothing (`parsedWhen`).
    nodeType: 'loop',
    path: 'collection',
    role: 'value',
    label: 'loop collection',
    onlyWithKey: 'body',
  },
  {
    // The same slot on the `map` node: the list it runs a child flow per item
    // of. Declared on the `map` descriptor's `collection`.
    nodeType: 'map',
    path: 'collection',
    role: 'value',
    label: 'map collection',
  },
  {
    // The `assignment` node's canonical config is the `assignments` map its
    // descriptor and the Studio keyValue editor declare — `{ <variable>:
    // <value> }`, keys authored by the flow author — so the slot is spelled
    // with the `*` wildcard: every value of that map is a `value` slot
    // (#14149). Declared through the spec Zod channel
    // (`AssignmentConfigSchema` in `builtin-node-config.zod.ts`, whose map
    // value carries `.meta({ xExpression: 'value' })`, reaching the
    // reconciliation ratchet through `LEDGER_DECLARED_NODE_CONFIG_SCHEMAS`):
    // the descriptor's own `assignments` is `additionalProperties: true` and
    // carries no marker, and objectui's inspector reads `xExpression` on
    // string properties only, so the marker does not reach the Studio form.
    //
    // Deliberately NOT declared: the two legacy shapes the executor still reads
    // (`logic-nodes.ts` — the bare `{ <variable>: <value> }` config with no
    // wrapper, and the `assignments: [{ variable, value }]` array). Neither is
    // declared by the descriptor or offered for new authoring, and their
    // values are literals (an envelope-shaped object there is a literal
    // object, as it always was). Since #19939 a `{token}` in one is refused
    // like in this map — `flowNodeValueTemplateRefusals` walks both shapes —
    // so neither is a way around the retirement.
    nodeType: 'assignment',
    path: 'assignments.*',
    role: 'value',
    label: 'assignment value',
  },
  {
    // The CRUD write map (#19938, the contract half of #11182 ruling D): every
    // value of `fields` — `{ <field>: <value> }`, keys authored by the flow
    // author — is a `value` slot, the same shape and dialect rules as
    // `assignments.*`. Since #19939 a plain string there is a literal and a
    // `{token}` in it is refused; the envelope is the expression form. Declared
    // through the spec Zod channel (`CreateRecordConfigSchema`'s map value,
    // `FlowValueSlotSchema`): the descriptor's own `fields` is
    // `additionalProperties: true` and carries no marker, exactly like the
    // `assignment` map above. Only the TOP-LEVEL value of each field is
    // judged — an envelope-shaped object nested inside a JSON value is data.
    nodeType: 'create_record',
    path: 'fields.*',
    role: 'value',
    label: 'create_record field value',
    // A field value may be marked as text the record keeps for people to
    // read (ruling 6913660232): the text-slot judge's, not this walk's.
    textEnvelope: true,
  },
  {
    // The same map on the update node (`UpdateRecordConfigSchema`). Its
    // `filter` is a match condition, not a value to compute — but each of its
    // OPERANDS is one (the `filter` entries below).
    nodeType: 'update_record',
    path: 'fields.*',
    role: 'value',
    label: 'update_record field value',
    textEnvelope: true,
  },
  {
    // [#19939] The maps a node hands to a CALLEE as its inputs (#11182
    // ruling D; ADR-0032 Decision 2, a computed value is whole-field CEL).
    // Every value of `input` — `{ <child input variable>: <value> }`, keys
    // authored by the flow author — is a `value` slot, evaluated in the
    // PARENT's scope and handed to the child flow as its params. Declared
    // through the schemaless channel: `subflow` publishes no descriptor
    // `configSchema`, so the marker rides `SubflowConfigSchema.input`'s map
    // value (`FlowValueSlotSchema`).
    nodeType: 'subflow',
    path: 'input.*',
    role: 'value',
    label: 'subflow input value',
  },
  {
    // The same map on the `map` node, evaluated once per item with the item
    // (and index) variable bound, and handed to that item's child flow.
    // Declared through `MapConfigSchema.input` (`LEDGER_DECLARED_NODE_CONFIG_SCHEMAS`):
    // the descriptor's own `input` is `additionalProperties: true` with no
    // marker, exactly like the `fields` maps above. `map.collection` keeps its
    // marker on the descriptor channel (its entry above).
    nodeType: 'map',
    path: 'input.*',
    role: 'value',
    label: 'map item input value',
  },
  {
    // A `script` node's `inputs` — the registered function's `input`.
    // Declared through `ScriptConfigSchema.inputs` (the schemaless channel).
    nodeType: 'script',
    path: 'inputs.*',
    role: 'value',
    label: 'script input value',
  },
  {
    // [#19939] A `screen`'s three positions that hand a VALUE to the client
    // (#11182 ruling D; ADR-0032 Decision 2). Each is evaluated by the
    // executor in the run's scope BEFORE the screen goes on the wire, so the
    // client receives the value, never the envelope. Declared through the
    // spec Zod channel (`ScreenConfigSchema`, carried to the ratchet by
    // `LEDGER_DECLARED_NODE_CONFIG_SCHEMAS`): the descriptor declares
    // `defaults` as `additionalProperties: true` and the other two with no
    // marker, the shape its Studio form renders.
    //
    // An object form's prefill, keyed by the object's field names.
    nodeType: 'screen',
    path: 'defaults.*',
    role: 'value',
    label: 'screen form default',
  },
  {
    // A flat screen field's prefill.
    nodeType: 'screen',
    path: 'fields[].defaultValue',
    role: 'value',
    label: 'screen field default value',
  },
  {
    // The record an object form's `edit` mode opens. Its literal is narrower
    // than the other value slots': a string, the id itself, and an envelope
    // must evaluate to one (`ScreenConfigSchema.recordId`).
    nodeType: 'screen',
    path: 'recordId',
    role: 'value',
    label: 'screen record id',
  },
  {
    // [#19939] A `notify` node's computed values (#11182 ruling D; ADR-0032
    // Decision 2), each evaluated by the executor in the run's scope before
    // the notification is handed to the messaging service. Declared through
    // the spec Zod channel (`NotifyConfigSchema`, carried to the ratchet by
    // `LEDGER_DECLARED_NODE_CONFIG_SCHEMAS`): the descriptor offers these keys
    // with no marker, the shape its Studio form renders. Its `actionUrl` is a
    // TEXT slot, not one of these (`flow-text-slot-template.ts`), and its
    // `sourceObject`, `actorId` and `payload` are literals.
    //
    // Who the notification goes to: a recipient, or a list of them, each a
    // string or an envelope (`eachElement`), or one envelope evaluating to a
    // recipient or a list. An entry that evaluates to a list adds each of its
    // recipients.
    nodeType: 'notify',
    path: 'recipients',
    role: 'value',
    label: 'notify recipient',
    eachElement: true,
  },
  {
    // The render context of a `template` reference, keyed by the template's
    // own `{{ }}` hole names.
    nodeType: 'notify',
    path: 'templateData.*',
    role: 'value',
    label: 'notify templateData value',
  },
  {
    // The click-through target's record id. It must evaluate to a string;
    // `null` drops the pair, as a half-specified target is dropped. Its
    // object, `sourceObject`, is a literal, like `actorId` and `payload`: no
    // flow computed them, so no slot is built there (#19939).
    nodeType: 'notify',
    path: 'sourceId',
    role: 'value',
    label: 'notify sourceId',
  },
  {
    // [#19939] An `http` node's request body (#11182 ruling D; ADR-0032
    // Decision 2): ONE value, the whole payload — a CEL value envelope the
    // executor evaluates in the run's scope (a CEL map literal builds an
    // object), or a literal sent as written. Evaluated once, before either
    // mode, so the inline call and the durable outbox send the same payload.
    // Declared through the spec Zod channel (`HttpConfigSchema`, carried to
    // the ratchet by `LEDGER_DECLARED_NODE_CONFIG_SCHEMAS`): the descriptor
    // offers `body` with no marker. Its `url` and `headers` values are TEXT
    // slots (`flow-text-slot-template.ts`), and its `method`, `durable`,
    // `timeoutMs` and `signingSecret` are literals.
    nodeType: 'http',
    path: 'body',
    role: 'value',
    label: 'http body',
  },
  {
    // [#19939] The operands of a CRUD node's `filter` (Fork R17 → A; ADR-0032
    // Decision 2: "Computed value (`dueDate`, filter values)" serialises as a
    // CEL envelope). Each operand — a field's value, an operator's comparand,
    // each element of a list comparand — is a CEL value envelope the executor
    // evaluates in the run's scope BEFORE the query, or a literal handed to
    // the query as written; a query placeholder (`{current_user_id}`,
    // `{today}`) is a literal of the query engine's own vocabulary, which it
    // resolves. An operand that evaluates to `null` refuses the node: an
    // absent condition widens the query (#3810). Declared on `filter` through
    // the spec Zod channel (`GetRecordConfigSchema`, carried to the ratchet by
    // `LEDGER_DECLARED_NODE_CONFIG_SCHEMAS`); the descriptor offers `filter`
    // as an open map with no marker.
    nodeType: 'get_record',
    path: 'filter',
    role: 'value',
    label: 'get_record filter operand',
    filterOperands: true,
  },
  {
    // The same operands on the update node (`UpdateRecordConfigSchema`).
    nodeType: 'update_record',
    path: 'filter',
    role: 'value',
    label: 'update_record filter operand',
    filterOperands: true,
  },
  {
    // And on the delete node (`DeleteRecordConfigSchema`), where an absent
    // condition costs the most.
    nodeType: 'delete_record',
    path: 'filter',
    role: 'value',
    label: 'delete_record filter operand',
    filterOperands: true,
  },
  {
    // [#27968] The input map a `connector_action` node hands to the action —
    // `{ <action input>: <value> }`, keys named by the connector's action —
    // evaluated in the run's scope before dispatch, through the one per-key
    // resolver the callee maps above use (`resolveValueSlotMap`). Rooted in the
    // node's `connectorConfig` sibling block, not `config`: that block is the
    // node's whole contract, and the executor reads nothing else. Declared
    // through the block's own Zod (`FlowNodeSchema.connectorConfig`'s `input`
    // map value carries `.meta({ xExpression: 'value' })`).
    nodeType: 'connector_action',
    block: 'connectorConfig',
    path: 'input.*',
    role: 'value',
    label: 'connector_action input value',
  },
  {
    // The `loop` and `map` slot on `create_record`: the list it creates one record per item
    // of. Declared on the `create_record` descriptor's `collection`.
    nodeType: 'create_record',
    path: 'collection',
    role: 'value',
    label: 'create_record collection',
  },
  {
    // [#47724] The values of an `approval_reassign` step (a plugin's node type
    // whose contract the spec declares, `ApprovalReassignNodeConfigSchema`):
    // who takes over, whose place, which record, and the note. Each is
    // evaluated by the executor in the run's scope and must give a text. Its
    // `objectName` is a literal.
    nodeType: 'approval_reassign',
    path: 'to',
    role: 'value',
    label: 'approval_reassign to',
  },
  {
    nodeType: 'approval_reassign',
    path: 'from',
    role: 'value',
    label: 'approval_reassign from',
  },
  {
    nodeType: 'approval_reassign',
    path: 'recordId',
    role: 'value',
    label: 'approval_reassign recordId',
  },
  {
    nodeType: 'approval_reassign',
    path: 'comment',
    role: 'value',
    label: 'approval_reassign comment',
  },
];

/** The block `entry`'s path is rooted in. */
export function flowNodeExpressionBlock(entry: FlowNodeExpressionPath): FlowNodeExpressionBlock {
  return entry.block ?? 'config';
}

/**
 * The value `entry`'s path is walked from on one node: its `config`, or — for
 * an entry rooted in a sibling block — that block, read off `siblings`
 * (`undefined` when the caller handed none).
 */
function entryRoot(entry: FlowNodeExpressionPath, config: unknown, siblings: FlowNodeSiblingBlocks | undefined): unknown {
  return entry.block === undefined ? config : siblings?.[entry.block];
}

/** One operand of a flow node's query filter ({@link flowFilterOperands}). */
export interface FlowFilterOperand {
  /**
   * Where the operand sits inside the filter — `['owner']`,
   * `['amount', '$gt']`, `['id', '$in', 0]`, `['$or', 1, 'status']`,
   * `['account', 'industry']` (a nested-relation condition).
   */
  readonly path: readonly (string | number)[];
  /** The authored operand: an envelope, a string, any other literal. */
  readonly value: unknown;
}

/** A plain object — not an array, not `null`, not a class instance such as a `Date`. */
function isPlainFilterObject(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

/**
 * **Every OPERAND of a flow node's query filter** (#19939) — the positions a
 * value sits at, as opposed to the filter's structure — read the way the
 * filter grammar reads a `FilterCondition` (`data/filter.zod.ts`):
 *
 *  - `$and` / `$or` hold a list of conditions and `$not` one condition: each
 *    is walked as a condition, never an operand;
 *  - any other key names a field, and its value is
 *     - an **envelope** (an object naming a string `dialect`,
 *       {@link isExpressionEnvelopeShaped}) — an operand, the implicit
 *       equality's computed comparand;
 *     - an **operator map** (an object with a `$` key) — each entry's value is
 *       an operand (`$gt`, `$in`, `$between`, …);
 *     - any other **object** — a nested-relation condition (the filter
 *       grammar's form 4), walked as a condition;
 *     - anything else — an operand, the implicit equality's literal;
 *  - an operand that is a LIST (`$in: [a, b]`, `$between: [lo, hi]`) is a
 *    list of operands, each at its own index; one that is an envelope is ONE
 *    operand, which may evaluate to a list.
 *
 * So an envelope is told apart from every literal object a filter holds by
 * position and shape: at an operator's comparand or a list element a plain
 * object is no literal the query takes (a `{ $field }` reference names a `$`
 * key, not a `dialect`), and at a field's value an object without a `$` key is
 * a nested-relation condition — one whose first level names a string
 * `dialect` is read as an envelope, so a related field named `dialect` is
 * matched as `{ dialect: { $eq: '…' } }`, an operator map. The top-level
 * filter is a condition, never an operand.
 *
 * Whatever sits where a combinator wants a condition and is none — a value
 * that is no plain object (`$and: 'x'`, `$and: [42]`), or an envelope
 * (`$not: { dialect: 'cel', … }`) — is handed over as an operand, so every
 * string the filter carries is reached and an envelope anywhere is evaluated
 * (what it evaluates to is the query engine's to judge, as any operand's is).
 * Cycle-safe: a flow built in code may hold a self-reference. Pure — no
 * judgement about what an operand says.
 */
export function flowFilterOperands(filter: unknown): FlowFilterOperand[] {
  const out: FlowFilterOperand[] = [];
  const seen = new Set<object>();
  const operand = (value: unknown, path: readonly (string | number)[]): void => {
    if (Array.isArray(value)) {
      value.forEach((element, index) => out.push({ path: [...path, index], value: element }));
      return;
    }
    out.push({ path, value });
  };
  const conditionKeys = (node: Record<string, unknown>, path: readonly (string | number)[]): void => {
    if (seen.has(node)) return;
    seen.add(node);
    for (const [key, value] of Object.entries(node)) {
      const here = [...path, key];
      if ((key === '$and' || key === '$or') && Array.isArray(value)) {
        value.forEach((member, index) => condition(member, [...here, index]));
        continue;
      }
      if (key === '$not') {
        condition(value, here);
        continue;
      }
      if (isPlainFilterObject(value) && !isExpressionEnvelopeShaped(value)) {
        if (Object.keys(value).some((k) => k.startsWith('$'))) {
          for (const [op, comparand] of Object.entries(value)) operand(comparand, [...here, op]);
        } else {
          conditionKeys(value, here);
        }
        continue;
      }
      operand(value, here);
    }
  };
  // A combinator's member: a condition, unless it is no plain object or is an
  // envelope — then it is handed over as an operand.
  const condition = (node: unknown, path: readonly (string | number)[]): void => {
    if (!isPlainFilterObject(node) || isExpressionEnvelopeShaped(node)) operand(node, path);
    else conditionKeys(node, path);
  };
  if (isPlainFilterObject(filter)) conditionKeys(filter, []);
  return out;
}

/** An operand's path appended to a ledger path, in the ledger's spelling (`filter.id.$in[0]`). */
function operandPath(prefix: string, path: readonly (string | number)[]): string {
  let out = prefix;
  for (const segment of path) out += typeof segment === 'number' ? `[${segment}]` : (out ? `.${segment}` : segment);
  return out;
}

/** One resolved expression value found in a node's config. */
export interface ResolvedFlowNodeExpression {
  /** The ledger entry that matched. */
  readonly entry: FlowNodeExpressionPath;
  /**
   * [#27968] The node block {@link ResolvedFlowNodeExpression.path} is inside
   * — `config`, or the entry's sibling block — so a consumer locates the value
   * as `<block>.<path>` (`config.fields[1].visibleWhen`,
   * `connectorConfig.input.ticket`).
   */
  readonly block: FlowNodeExpressionBlock;
  /** Concrete location inside {@link ResolvedFlowNodeExpression.block}, with array indices filled in (`fields[1].visibleWhen`). */
  readonly path: string;
  /** The authored value sitting at that location. */
  readonly value: unknown;
}

/**
 * Is `value` shaped like an expression envelope — a plain object carrying a
 * string `dialect`?
 *
 * The recognizer a `value` slot discriminates on (#14149): a plain string in
 * such a slot is literal text (its `{token}` interpolation retired in #19939),
 * a plain object is a literal, and
 * an object that names a `dialect` is an expression envelope
 * (`ExpressionSchema`) — the one form the expression engine evaluates. It is
 * deliberately looser than "a VALID envelope": `{ dialect: 'cel' }` with no
 * `source` is envelope-shaped, so a malformed envelope reaches the validator
 * and is refused there instead of being silently stored as a literal object.
 * Same test the engine's `edge.condition` dispatch and the lint's page-envelope
 * audit apply (`'dialect' in expression`), stated once so the ledger, the
 * `assignment` config contract and the executor half all draw the line in the
 * same place.
 */
export function isExpressionEnvelopeShaped(value: unknown): value is { dialect: string } {
  return (
    typeof value === 'object'
    && value !== null
    && !Array.isArray(value)
    && typeof (value as { dialect?: unknown }).dialect === 'string'
  );
}

/**
 * A TEXT envelope — `{ dialect: 'template', … }` — on a value slot that takes
 * one ({@link FlowNodeExpressionPath.textEnvelope}): text for people to read,
 * written in the organization's language, never a CEL value. Shape only, like
 * {@link isExpressionEnvelopeShaped}; whether it is a valid one is the
 * slot contract's and the text-slot judge's question.
 */
export function isFlowTextEnvelopeShaped(value: unknown): value is { dialect: 'template' } {
  return isExpressionEnvelopeShaped(value) && value.dialect === 'template';
}

/**
 * Resolve every expression slot the ledger declares for `nodeType` against a
 * concrete `config`, filling in array indices and wildcard keys.
 *
 * Pure path resolution — no validation, no I/O. Both the engine and the lint
 * pass call this and then apply their own severity policy (the engine throws on
 * a malformed predicate at `registerFlow`; the lint pass reports it as a located
 * `objectstack validate` finding), so neither has to know the path shapes.
 *
 * What counts as "an authored expression" depends on the role:
 *
 *  - `predicate`: the slot IS the expression, so every string is emitted —
 *    including one that is blank after trimming (#17493). Absent and `null`
 *    are skipped: "not authored" is not a malformed expression — UNLESS the
 *    entry is {@link FlowNodeExpressionPath.required} (#19961), where an
 *    element that exists without its slot is a declared rule left out, and is
 *    emitted (as `undefined` or `null`, whichever was there) for the consumer
 *    to refuse through {@link predicateSlotRefusal}, the same way as a blank.
 *    Only the element's OWN slot is judged: an element that is not an object
 *    carries no slot, and the walk does not reach it — an ARRAY element
 *    included, since #20316 (the walk used to read an array element as an
 *    object missing its slot); `flowNodeConfigRefusals` refuses such an
 *    element as what it is. A **non-string**
 *    is emitted too (#15572), for the consumer to refuse through
 *    {@link predicateSlotRefusal}: it used to be skipped as "a type violation
 *    for the schema pass to report", and for a schemaless node type there is no
 *    schema pass — `decision` publishes no descriptor `configSchema`, and
 *    `DecisionConditionSchema` is never parsed against a node's open
 *    `z.record` config — so nothing reported it and the value ran anyway.
 *
 *    ⚠️ The blank string used to be SKIPPED here as "not authored", on the
 *    ground that both validators and the evaluator treated it the same way.
 *    That ground was true and was ruled insufficient (#17493, ruling A): a
 *    blank predicate is an author who meant to write a rule, and a parser and
 *    an evaluator agreeing to ignore it only proves the platform did not crash.
 *    It is now emitted so the consumer can refuse it, by the same
 *    {@link predicateSlotRefusal} every other unauthorable value meets.
 *  - `value`: the slot holds a VALUE that may be spelled as an expression, so
 *    only envelope-shaped objects ({@link isExpressionEnvelopeShaped}) are
 *    emitted. A string there is a literal, not an expression to parse (a
 *    `{token}` in it is refused by `flowNodeValueTemplateRefusals`, #19939),
 *    and every other literal is data.
 *    Existing entries resolve byte-identically: no ledger path before #14149
 *    carries a `*` segment or the `value` role.
 *
 * An entry with {@link FlowNodeExpressionPath.onlyWithKey} is skipped on a
 * config that does not carry that key (#19939): its executor never reads the
 * slot there. An entry with {@link FlowNodeExpressionPath.eachElement} reads
 * each element of an array as a value of its own, at its index (#19939). An
 * entry with {@link FlowNodeExpressionPath.filterOperands} reads each operand
 * of the filter as a value of its own, at its path (#19939).
 *
 * [#27968] An entry rooted in a sibling block ({@link FlowNodeExpressionPath.block})
 * is walked from that block, read off `siblings` — pass the node itself — and
 * each result names the block it is in ({@link ResolvedFlowNodeExpression.block}).
 * A caller that hands no `siblings` is answered for the `config`-rooted entries
 * only: every door that judges a whole node (`FlowSchema.parse`,
 * `AutomationEngine.registerFlow`, `objectstack validate`) hands the node.
 */
export function resolveFlowNodeExpressions(
  nodeType: string,
  config: unknown,
  siblings?: FlowNodeSiblingBlocks,
): ResolvedFlowNodeExpression[] {
  const out: ResolvedFlowNodeExpression[] = [];
  for (const entry of FLOW_NODE_EXPRESSION_PATHS) {
    if (entry.nodeType !== nodeType) continue;
    const root = entryRoot(entry, config, siblings);
    if (root == null || typeof root !== 'object' || !readOn(entry, root)) continue;
    const block = flowNodeExpressionBlock(entry);
    walk(root, entry.path.split('.'), '', slotEmitter(entry, (path, value) => {
      if (entry.role === 'value') {
        // A text envelope is no CEL value: the text-slot judge reads it.
        if (entry.textEnvelope && isFlowTextEnvelopeShaped(value)) return;
        if (isExpressionEnvelopeShaped(value)) out.push({ entry, block, path, value });
      } else if (typeof value === 'string') {
        // #17493 — every string in a `predicate` slot is emitted, a BLANK one
        // included, for the consumer to refuse (see `predicateSlotRefusal`).
        out.push({ entry, block, path, value });
      } else if (value != null || entry.required) {
        // #15572 — a non-string in a predicate slot. Emitted so a consumer can
        // REFUSE it (see `predicateSlotRefusal`), never so it can be parsed.
        // #19961 — on a REQUIRED slot, absent and `null` are emitted too: the
        // walk hands over `undefined` for a key an existing element lacks.
        out.push({ entry, block, path, value });
      }
    }));
  }
  return out;
}

/**
 * Every authored value sitting in a `value`-role slot for `nodeType` — strings
 * and literals included, not only envelopes (#19938).
 *
 * {@link resolveFlowNodeExpressions} emits only the envelope form for this
 * role, because only an envelope is an expression to CHECK. The judge of the
 * other form such a slot holds — `flowNodeValueTemplateRefusals`, which
 * refuses a `{…}` token of the retired template dialect in a literal (#19939,
 * the C half of #11182 ruling D) — needs the strings too, located by the SAME
 * path walk, so it can never disagree with the ledger about which positions
 * are value slots.
 * An absent (`undefined`) value is skipped; everything else is handed over
 * verbatim, with its concrete path — on an {@link FlowNodeExpressionPath.eachElement}
 * entry holding an array, each element at its own index, and on a
 * {@link FlowNodeExpressionPath.filterOperands} entry each operand of the
 * filter at its own path.
 *
 * Pure path resolution, like its sibling — no judgement about what a value
 * says. Reads a sibling-block entry off `siblings` exactly as its sibling does
 * (#27968).
 */
export function resolveFlowNodeValueSlots(
  nodeType: string,
  config: unknown,
  siblings?: FlowNodeSiblingBlocks,
): ResolvedFlowNodeExpression[] {
  const out: ResolvedFlowNodeExpression[] = [];
  for (const entry of FLOW_NODE_EXPRESSION_PATHS) {
    if (entry.nodeType !== nodeType || entry.role !== 'value') continue;
    const root = entryRoot(entry, config, siblings);
    if (root == null || typeof root !== 'object' || !readOn(entry, root)) continue;
    const block = flowNodeExpressionBlock(entry);
    walk(root, entry.path.split('.'), '', slotEmitter(entry, (path, value) => {
      if (value !== undefined) out.push({ entry, block, path, value });
    }));
  }
  return out;
}

/**
 * The emitter a walk hands each value the entry's path reaches — `emit` itself,
 * or for an {@link FlowNodeExpressionPath.eachElement} entry one that hands
 * over each element of an array at its own index (`recipients[1]`) and any
 * other value at the slot's own path, or for a
 * {@link FlowNodeExpressionPath.filterOperands} entry one that hands over each
 * operand of the filter at its own path (`filter.amount.$gt`) and never the
 * filter itself.
 */
function slotEmitter(
  entry: FlowNodeExpressionPath,
  emit: (path: string, value: unknown) => void,
): (path: string, value: unknown) => void {
  if (entry.filterOperands) {
    return (path, value) => {
      for (const found of flowFilterOperands(value)) emit(operandPath(path, found.path), found.value);
    };
  }
  if (!entry.eachElement) return emit;
  return (path, value) => {
    if (!Array.isArray(value)) {
      emit(path, value);
      return;
    }
    value.forEach((element, index) => emit(`${path}[${index}]`, element));
  };
}

/**
 * Does the executor read `entry`'s slot on this `config` at all — false only
 * for an entry with {@link FlowNodeExpressionPath.onlyWithKey} on a config
 * that does not carry that key (present and not `null`).
 */
function readOn(entry: FlowNodeExpressionPath, config: object): boolean {
  return entry.onlyWithKey === undefined || (config as Record<string, unknown>)[entry.onlyWithKey] != null;
}

/**
 * The one sentence a refused `predicate` slot leads with (#15572) — the same
 * words however the value is wrong, so an author (or an agent reading the
 * failure) learns the rule before the detail. Mirrors
 * `VALUE_ENVELOPE_REFUSAL`, the `value` role's equivalent.
 *
 * #17493 widened the sentence rather than adding a second one: a string that is
 * blank after trimming is refused by the same rule, so the sentence names it.
 * Every refusal of a `predicate` slot — at `FlowSchema.parse`,
 * `AutomationEngine.registerFlow` and `objectstack validate` — leads with it.
 */
export const PREDICATE_SLOT_STRING_REFUSAL =
  'A predicate slot holds BARE CEL TEXT that states a rule — it is declared `z.string()` — so an expression '
  + 'envelope, any other non-string, or a string that is blank after trimming is not authorable there.';

/**
 * What a non-text value in a predicate slot was, as a token. The message
 * renders it as a phrase (`an expression envelope (…)`, `an array`, `a number`).
 */
export type PredicateSlotValueKind =
  | 'envelope'
  | 'array'
  | 'object'
  | 'number'
  | 'boolean'
  | 'bigint'
  | 'symbol'
  | 'function';

/**
 * What a value in a structural condition slot was, when it is neither text nor
 * an envelope carrying a string `source`, as a token. The message renders it as
 * a phrase: `ast-without-source` is an object carrying an `ast` but no string
 * `source`, `object-without-source` any other object carrying no string
 * `source`, and the rest read `an array`, `a number`, and so on.
 */
export type StructuralConditionValueKind =
  | 'array'
  | 'ast-without-source'
  | 'object-without-source'
  | 'number'
  | 'boolean'
  | 'bigint'
  | 'symbol'
  | 'function';

/**
 * What a value sitting where a node's `config` wants another shape was, as a
 * token — for `flowNodeConfigRefusals` (`flow-node-config-refusals.ts`).
 * `null` is spelled out on the
 * codes that can meet it; the message renders the token as a phrase (`a
 * string`, `an array`, `an object`).
 */
export type NodeConfigValueKind =
  | 'string'
  | 'number'
  | 'boolean'
  | 'bigint'
  | 'symbol'
  | 'function'
  | 'array'
  | 'object';

/**
 * Refusal code → the params its message interpolates, for the three flow slot
 * refusal producers — this file's {@link predicateSlotRefusal} and
 * {@link structuralConditionRefusal}, and (#20316) `flowNodeConfigRefusals`
 * in `flow-node-config-refusals.ts`, kept in its own module because it reads
 * the executor contracts, whose modules import this one. The keys ARE the
 * closed set, for all three.
 *
 * A consumer that renders its own words — a localized designer — keys its
 * catalogue row to the `code` and fills it from the `params`; the English
 * `message` beside them is unchanged. Codes are kebab-case and never change
 * once published: a new refusal is a new code, a reworded message keeps its
 * code. ⛔ Not an ADR-0112 error code — an authoring diagnostic returned as a
 * value, never a failing request's `error.code`.
 */
export interface FlowSlotRefusalParams {
  /** No value where a predicate slot is required: the key is absent, or holds `null`. */
  'predicate-slot-missing': { readonly found: 'absent' | 'null' };
  /** A predicate slot holding a string that is blank after trimming. */
  'predicate-slot-blank': Readonly<Record<string, never>>;
  /** A predicate slot holding a value that is not text — an expression envelope, or any other non-string. */
  'predicate-slot-not-text': { readonly found: PredicateSlotValueKind };
  /** A structural condition holding neither text nor an envelope carrying a string `source`. */
  'structural-condition-shape': { readonly found: StructuralConditionValueKind };
  /** A `decision` node's `conditions` present, not `null`, and not an array. */
  'decision-conditions-not-array': { readonly found: Exclude<NodeConfigValueKind, 'array'> };
  /** An element of a `decision` node's `conditions` that is not an object (`null` and arrays included). */
  'decision-branch-not-object': { readonly index: number; readonly found: Exclude<NodeConfigValueKind, 'object'> | 'null' };
  /** A `decision` branch whose `label` is absent, `null`, blank after trimming, or not a string. */
  'decision-branch-label-missing': {
    readonly index: number;
    readonly found: 'absent' | 'null' | 'blank' | Exclude<NodeConfigValueKind, 'string'>;
  };
  /** A key the node's executor contract requires, absent from the node's `config`. */
  'node-config-key-missing': { readonly nodeType: string; readonly key: string };
  /**
   * A key the node's executor contract requires IN THIS CONFIGURATION — by a
   * rule of the contract's own, whose message is the refusal's — absent from
   * the node's `config`.
   */
  'node-config-key-required-by-rule': { readonly nodeType: string; readonly key: string };
  /**
   * (#21654) A `create_record` / `update_record` / `delete_record` node whose
   * `config.objectName` is a static string naming a stored-metadata table
   * (`isStoredMetadataBodyObject`) — a table a flow may not write directly.
   */
  'write-node-stored-metadata-target': {
    readonly nodeType: 'create_record' | 'update_record' | 'delete_record';
    readonly objectName: string;
  };
  /**
   * A node's executor contract refuses what the author wrote, at the key they
   * wrote it: (#21850) a key the WHOLE-judged `approval` contract — the one
   * plugin node contract the spec declares — does not declare, or a value it
   * refuses; (#21898) a value a builtin node's executor contract refuses; and
   * (#21982) a key a `script` or `subflow` executor contract does not declare.
   * Its message is the contract's own sentence, inside one naming the node type
   * and the key.
   */
  'node-config-refused-by-contract': { readonly nodeType: string; readonly key: string };
}

/** Every refusal code the three flow slot refusal producers emit. */
export type FlowSlotRefusalCode = keyof FlowSlotRefusalParams;

/** The codes {@link predicateSlotRefusal} emits. */
export type PredicateSlotRefusalCode = 'predicate-slot-missing' | 'predicate-slot-blank' | 'predicate-slot-not-text';

/** The codes {@link structuralConditionRefusal} emits. */
export type StructuralConditionRefusalCode = 'structural-condition-shape';

/** The codes `flowNodeConfigRefusals` (`flow-node-config-refusals.ts`) emits. */
export type FlowNodeConfigRefusalCode =
  | 'decision-conditions-not-array'
  | 'decision-branch-not-object'
  | 'decision-branch-label-missing'
  | 'node-config-key-missing'
  | 'node-config-key-required-by-rule'
  | 'write-node-stored-metadata-target'
  | 'node-config-refused-by-contract';

/** One refusal's `code` and `params`, correlated: narrowing on `code` narrows `params`. */
type FlowSlotRefusalOf<Codes extends FlowSlotRefusalCode> = { message: string; source: string } & {
  [Code in Codes]: { readonly code: Code; readonly params: FlowSlotRefusalParams[Code] };
}[Codes];

/**
 * Why a predicate slot's value is not authorable: the English `message`, the
 * `source` to attribute it to, and the same refusal as a `code` with its
 * `params` — narrowing on `code` narrows `params`.
 */
export type PredicateSlotRefusal = FlowSlotRefusalOf<PredicateSlotRefusalCode>;

/**
 * Why a structural condition's value is not authorable: the English `message`,
 * the `source` to attribute it to, and the same refusal as a `code` with its
 * `params`.
 */
export type StructuralConditionRefusal = FlowSlotRefusalOf<StructuralConditionRefusalCode>;

/**
 * One reason a node's `config` is refused on SHAPE or PRESENCE: the English
 * `message`, the `source` to attribute it to (always `''` — none of these
 * holds CEL text), the `code` with its `params`, and the `path` inside
 * `config` it is anchored at, in the ledger's spelling (`conditions[0].label`,
 * `fields[1].options[0].value`, `collection`).
 */
export type FlowNodeConfigRefusal = FlowSlotRefusalOf<FlowNodeConfigRefusalCode> & {
  readonly path: string;
  /** The rule of `AT_REST_TOLERATED_RULES` this refusal falls under, when it is one. */
  readonly atRestRule?: AtRestToleratedRuleId;
};

/**
 * Keyed by code so the compiler holds {@link FLOW_SLOT_REFUSAL_CODES} equal to
 * {@link FlowSlotRefusalParams}.
 */
const FLOW_SLOT_REFUSAL_CODE_TABLE = {
  'predicate-slot-missing': true,
  'predicate-slot-blank': true,
  'predicate-slot-not-text': true,
  'structural-condition-shape': true,
  'decision-conditions-not-array': true,
  'decision-branch-not-object': true,
  'decision-branch-label-missing': true,
  'node-config-key-missing': true,
  'node-config-key-required-by-rule': true,
  'write-node-stored-metadata-target': true,
  'node-config-refused-by-contract': true,
} as const satisfies Record<FlowSlotRefusalCode, true>;

/**
 * The closed set of the flow slot refusal codes, as a value — for a consumer
 * that must prove it has a catalogue row for every code.
 */
export const FLOW_SLOT_REFUSAL_CODES: readonly FlowSlotRefusalCode[] = Object.freeze(
  Object.keys(FLOW_SLOT_REFUSAL_CODE_TABLE) as FlowSlotRefusalCode[],
);

/** A non-string, non-nullish slot value's kind. */
function predicateSlotValueKind(value: object | number | boolean | bigint | symbol): PredicateSlotValueKind {
  if (isExpressionEnvelopeShaped(value)) return 'envelope';
  if (Array.isArray(value)) return 'array';
  return typeof value as PredicateSlotValueKind;
}

/**
 * Why a value sitting in a `predicate`-role slot is not authorable at all —
 * the SINGLE notion every door applies, derived once (#15572, #17493).
 *
 * `undefined` for every NON-BLANK string: what such a string *says* is judged
 * by `validateExpression('predicate', …)`, unchanged.
 *
 * ## The blank string — refused since #17493
 *
 * A string that is blank after trimming (`''`, `'   '`, `'\t\n'`) is refused
 * here, with the sentence above. This function used to return `undefined` for
 * it too, and its docblock called that deliberate: the resolver skipped the
 * blank as "not authored" and the evaluator answered it the same way, so the
 * two sides agreed and neither was ruled a defect. #17493's ruling A
 * (5651023407) superseded that ground — self-consistency between parser and
 * evaluator is not a defence when the author's intent is silently dropped:
 * a `decision` branch whose `expression` is blank is never taken, and nothing
 * said so at any layer. The ruling is the third of one rule, after #17322 (the
 * structural `config.condition`) and #15811 (the evaluated `source`), so the
 * blank is refused by the SAME notion of blank those use (`NON_BLANK_STRING`,
 * i.e. `trim()`), under this slot's own sentence.
 *
 * ## Why this is a refusal and not a parse
 *
 * The `{ dialect, source }` envelope is the `value` role's spelling
 * (`assignment.assignments.*`, the 2026-09-02 ruling on #14149; the CRUD
 * `fields.*` since #19938). In a predicate
 * slot it was a shape NOBODY could see: the slot is declared `z.string()`, but
 * a node's `config` is an open `z.record(z.unknown())` that no Zod schema is
 * parsed against, the unknown-key walk exempts the schemaless node types
 * (`decision` publishes no descriptor `configSchema` on purpose), and this
 * resolver skipped every non-string as "a type violation for the schema pass to
 * report" — a schema pass that, for those types, does not exist. The evaluator
 * accepted it regardless, so the one layer with an opinion was the last one.
 *
 * Refusing it here is the producer-side half of that: the flow does not
 * register and `objectstack validate` locates it, instead of the flow running
 * on a predicate no validator ever read.
 *
 * ## No value at all — refused since #19961, where the slot is required
 *
 * `undefined` and `null` get their own detail sentence, under the same lead.
 * Whether an absent value is a finding at all is the RESOLVER's question, not
 * this function's: {@link resolveFlowNodeExpressions} emits one only for a
 * {@link FlowNodeExpressionPath.required} slot — today a `decision` branch's
 * `expression` — and skips it everywhere else (an absent `visibleWhen` shows
 * the field). So every door refuses the absent branch predicate through this
 * one call, with one prescription, exactly as it refuses the blank one.
 *
 * The prescription is the blank's, minus the half that does not carry over.
 * A blank predicate evaluated to `false`, so `expression: 'false'` KEPT its run;
 * an absent one did not evaluate at all — the executor handed
 * `evaluateCondition` an envelope with no `source`, which it refuses — so a
 * run that reached the branch failed there, and there is no run to keep. What
 * does carry over is the warning: dropping a decision's ONLY branch turns the
 * node into a plain gateway, releasing the out-edge that branch labelled.
 *
 * ⚠️ The sentence is worded for the one required slot there is. A second
 * `required` entry must re-word it — `flow-node-expression-paths.test.ts` pins
 * the required set to that one entry so the second cannot arrive silently.
 *
 * @returns the refusal and the source to attribute it to, or `undefined` when
 *   the value is a non-blank string and therefore this function's business is
 *   done.
 */
export function predicateSlotRefusal(value: unknown): PredicateSlotRefusal | undefined {
  if (value === undefined || value === null) {
    return {
      code: 'predicate-slot-missing',
      params: { found: value === null ? 'null' : 'absent' },
      message:
        `${PREDICATE_SLOT_STRING_REFUSAL} Found ${value === null ? '`null`' : 'nothing — the key is absent'} `
        + 'where the slot is required: a decision branch is `{ label, expression }` and its `expression` is not '
        + 'optional, so a branch without one states no rule. Write the predicate the branch was meant to test '
        + '(e.g. `record.rating >= 4`); a predicate written under another key — `condition` is the edge\'s '
        + 'spelling — belongs in `expression`. There is no run to keep: the executor evaluates every branch it '
        + 'reaches, and a branch with no `expression` failed the run there. To keep the branch and its label but '
        + 'never take it, write `expression: \'false\'`. Not by dropping a decision\'s only branch: the node then '
        + 'routes by its out-edges alone, and the out-edge that branch labelled is no longer held back.',
      source: '',
    };
  }
  if (typeof value === 'string') {
    if (NON_BLANK_STRING(value)) return undefined;
    return {
      code: 'predicate-slot-blank',
      params: {},
      message:
        `${PREDICATE_SLOT_STRING_REFUSAL} Found a string that is blank after trimming, which states no rule. `
        + 'Write the predicate the branch or field was meant to test (e.g. `record.rating >= 4`), or keep what '
        + 'the blank did: on a screen field, drop the `visibleWhen` key; on a decision branch, write '
        + '`expression: \'false\'`, the value the blank evaluated to. Not by dropping a decision\'s only branch: '
        + 'the node then routes by its out-edges alone, and the out-edge that branch labelled is no longer held back.',
      source: value,
    };
  }
  // `value` is neither nullish (the first arm) nor a string (the second), so
  // its kind is one of the non-text tokens; the phrase is rendered from it.
  const kind = predicateSlotValueKind(value as object | number | boolean | bigint | symbol);
  const found = kind === 'envelope'
    ? 'an expression envelope (an object naming a `dialect`)'
    : kind === 'array'
      ? 'an array'
      : kind === 'object'
        ? 'an object'
        : `a ${kind}`;
  // The envelope's own `source`, when it has one, so the finding still points
  // at the text the author wrote rather than at an empty string.
  const rawSource = (value as { source?: unknown } | null | undefined)?.source;
  return {
    code: 'predicate-slot-not-text',
    params: { found: kind },
    message:
      `${PREDICATE_SLOT_STRING_REFUSAL} Found ${found}. Write the predicate as bare CEL text `
      + '(e.g. `record.rating >= 4`); the `{ dialect, source }` envelope is the `value`-role spelling '
      + '(the `assignment` node\'s `assignments` map, a `create_record` / `update_record` node\'s `fields` map), '
      + 'and in a predicate slot it is read by the evaluator but by neither validator.',
    source: typeof rawSource === 'string' ? rawSource : '',
  };
}

/**
 * The one sentence a refused **structural** condition leads with (#15662) —
 * `config.condition` on any node and `edge.condition`, the two predicate
 * surfaces every flow has whether or not any ledger entry names them.
 *
 * ⚠️ Deliberately NOT {@link PREDICATE_SLOT_STRING_REFUSAL}. That one says
 * "bare text, an envelope is not authorable" because a ledger `predicate` slot
 * is *declared* `z.string()`. Neither structural slot is:
 *
 *  - `FlowEdgeSchema.condition` is `EvaluatedExpressionInputSchema` (#15807;
 *    `ExpressionInputSchema` before that), whose string arm **transforms
 *    into** `{ dialect: 'cel', source }` — so after `FlowSchema.parse` EVERY
 *    authored edge condition is an envelope, and the ledger arm's rule applied
 *    here would refuse every conditional edge in every flow.
 *  - `FlowNodeSchema.config` is an open `z.record`, so an envelope written at
 *    `config.condition` is passed through by the parse verbatim and evaluated
 *    correctly by `evaluateCondition` (both spellings, by #4336's ruling).
 *
 * Both shapes are therefore legitimate here and this refusal admits them. What
 * it refuses is the population no layer ever admitted on purpose: a value that
 * is neither text nor an envelope the engine can evaluate — and since #15807
 * an envelope the engine can evaluate is one carrying a string `source`; an
 * `ast` alone is not one (see {@link structuralConditionRefusal}).
 */
export const STRUCTURAL_CONDITION_SHAPE_REFUSAL =
  'A structural condition (`config.condition` on a node, `edge.condition`) holds either BARE CEL TEXT or an '
  + 'expression envelope carrying a string `source`. No other shape is authorable there: the engine evaluates '
  + '`source`, so an envelope carrying only an `ast` is not evaluable.';

/**
 * Why a value sitting in a structural condition slot is not authorable at all —
 * the SINGLE notion both consumers apply, derived once (#15662).
 *
 * `undefined` — admitted — for:
 *
 *  - every **string**, including a whitespace-only one — on the SHAPE question,
 *    which is the only question this function answers. What a non-empty string
 *    *says* stays `validateExpression('predicate', …)`'s verdict.
 *
 *    ⚠️ The whitespace-only string is still admitted here, but NOT for the
 *    reason #15662 gave. That reason was that such a condition, meaning `false`,
 *    "is consistent on both sides and is ruled correct, not a defect" — and
 *    #15807 removed the ground under it, by making `FlowEdgeSchema.condition`
 *    compose `EvaluatedExpressionInputSchema`, which refuses a blank `source` at
 *    `FlowSchema.parse`. #17322 then ruled on the disagreement that left
 *    (一个操作两个实现且行为不一致 ⇒ 带治理的一侧胜出,另一侧改绑) and rebound the node
 *    door at `AutomationEngine.registerFlow`; #17495 followed at
 *    `objectstack validate`. A blank structural condition is a defect today:
 *    on an edge it is refused at `FlowSchema.parse` (and so at the two doors
 *    that parse first), and on a node at `registerFlow` and
 *    `objectstack validate`. ⚠️ Not at `FlowSchema.parse` on a node — its
 *    `config` is an open record the flow parse passes a blank
 *    `config.condition` through, which is why this sentence used to read "all
 *    three doors" and no longer does (#17493 measured it while giving the
 *    sibling `predicate` slots below a flow-parse refusal of their own).
 *
 *    It is refused there by the EVALUATED-SLOT rule, not by this one. Both
 *    consumers ask `EvaluatedExpressionInputSchema` — the edge door's own
 *    schema, imported rather than restated — in a second gate sitting behind
 *    this shape refusal and in front of the CEL pass, answering
 *    `EVALUATED_EXPRESSION_SOURCE_REQUIRED` and not
 *    {@link STRUCTURAL_CONDITION_SHAPE_REFUSAL}. Keeping the two distinct is
 *    deliberate: a string IS a well-shaped structural condition, and a second
 *    hand-written notion of "blank" per door is exactly the drift #15662 built
 *    this one shared refusal to prevent. ⛔ Do not move the blank rule in here.
 *  - absent / `null`. "Not authored" is not a malformed predicate; both callers
 *    already return early on it, and this agrees rather than disagreeing.
 *  - an **expression envelope the engine can evaluate**: an object carrying a
 *    string `source` (an `ast` beside it is fine). That is the evaluated-slot
 *    rule (`EvaluatedExpressionSchema`, #15430), and it is the shape
 *    `FlowEdgeSchema` produces for every parsed edge condition since #15807.
 *    `dialect` is not required: an envelope without one is CEL, which is what
 *    `evaluateCondition` already does with it.
 *
 * ## The `ast`-only envelope — admitted until #15807, refused since
 *
 * This refusal first read `ExpressionSchema`'s own rule (`source` OR `ast`) and
 * admitted an envelope carrying only an `ast`, on purpose: the spec still
 * admitted that shape at `edge.condition`, and refusing it here would have
 * decided #15430's question from the consumer side. #15807 closed that
 * question at the producer — `FlowEdgeSchema.condition` now composes the
 * evaluated input form, so an `ast`-only edge condition can no longer be
 * authored — and this admission went with it: `evaluateCondition` reads
 * `source` and never `ast` (`cel-engine.ts` refuses AST-only evaluation), so an
 * `ast`-only envelope in either structural slot is exactly the silent-`false`
 * population this refusal exists for. Keeping the admission would have left the
 * refusal deliberately holed for a shape the schema no longer admits on one
 * surface and the engine cannot run on either. When AST-only evaluation lands,
 * `EvaluatedExpressionSchema` is the one place to relax, and this clause
 * follows it.
 *
 * ## The sibling `predicate` slots — ruled, and refused by THEIR rule, not this one
 *
 * The blank rule first reached the two STRUCTURAL slots only. The ledger
 * `predicate` slots — `config.conditions[].expression`, a `decision` node's
 * branch list, and `screen.fields[].visibleWhen` — are judged by
 * {@link predicateSlotRefusal}, not by this function, and they went on
 * admitting a blank string after #17322: registration took it, and a `decision`
 * branch carrying it was never taken — the same silent dead branch #17322
 * closed one slot over.
 *
 * This paragraph used to record that as an OPEN question, and said why it was
 * not fixed here: it was a RULING and not a refactor, because #15572 had pinned
 * that admission as correct on the ground that the blank was treated the same
 * way on both sides (the resolver skipped it, the evaluator answered it), so
 * narrowing those slots re-judged a pin and moved a published accept set.
 * #17493 carried the question — does the ledger predicate slot follow the
 * structural one? — and its ruling A (5651023407) answered YES, on a ground
 * wider than this card: self-consistency between parser and evaluator is not a
 * defence when the author's intent is silently dropped. What changed this
 * paragraph is that ruling, not a new measurement — the two sides still agree
 * with each other, and that agreement no longer suffices.
 *
 * So both slots now REFUSE a blank string, at `FlowSchema.parse`,
 * `AutomationEngine.registerFlow` and `objectstack validate`, leading with
 * {@link PREDICATE_SLOT_STRING_REFUSAL}. ⛔ Still not by widening THIS
 * refusal: those slots do not pass through this door, a string is still a
 * well-shaped structural condition, and ONE notion of "blank" — the shared
 * `NON_BLANK_STRING`, which the evaluated-slot rule refusing the structural
 * blank also composes — is what keeps the doors from drifting.
 *
 * ## What it refuses, and what that was doing before
 *
 * A number, a boolean, an array, or an object carrying no string `source` —
 * `{ source: 1 }`, `{ dialect: 'cel' }` with no source and no ast, `{}`, and
 * `{ dialect: 'cel', ast }`. `evaluateCondition` reads the source as
 * `expression?.source ?? ''` and the empty-source arm returns **`false`**: the
 * "an unauthored branch must not open" rule, applied to a value that was very
 * much authored. Measured: `42`, `true` and `['a']` at a node's
 * `config.condition` each registered clean, executed `success: true`, and said
 * nothing anywhere — on the same key the **start node's trigger gate** is read
 * from, so a flow could be silently gated shut forever; `{ dialect: 'cel', ast:
 * { kind: 'const', value: true } }` through `evaluateCondition` answered `false`
 * (#15430's seat, on #15662's measurement). `{ source: 1 }` did not even get
 * that far: it reached `exprStr.trim()` and threw a bare `TypeError` out of the
 * validator.
 *
 * Refusing at the producer is the contract-first half: the flow does not
 * register and `objectstack validate` locates it, rather than the reject set of
 * registration and the reject set of evaluation being two different sets.
 *
 * @returns the refusal and the source to attribute it to, or `undefined` when
 *   the value is authorable and therefore this function's business is done.
 */
export function structuralConditionRefusal(
  value: unknown,
): StructuralConditionRefusal | undefined {
  if (value == null) return undefined;
  if (typeof value === 'string') return undefined;
  if (typeof value === 'object' && !Array.isArray(value)) {
    const rec = value as { source?: unknown };
    if (typeof rec.source === 'string') return undefined;
  }
  // The kind is decided first and the phrase rendered from it, so the code's
  // params and the message cannot name two different things.
  const kind: StructuralConditionValueKind = Array.isArray(value)
    ? 'array'
    : typeof value === 'object'
      ? (value as { ast?: unknown }).ast !== undefined
        ? 'ast-without-source'
        : 'object-without-source'
      : (typeof value as StructuralConditionValueKind);
  const found = kind === 'array'
    ? 'an array'
    : kind === 'ast-without-source'
      ? 'an object carrying an `ast` but no string `source` — the engine evaluates `source`, never `ast`'
      : kind === 'object-without-source'
        ? 'an object carrying no string `source`'
        : `a ${kind}`;
  // The envelope's own `source`, when it has one, so the finding still points at
  // the text the author wrote rather than at an empty string. A non-string
  // `source` (the `{ source: 1 }` case) is exactly what is being refused, so it
  // cannot be the attribution.
  const rawSource = (value as { source?: unknown }).source;
  return {
    code: 'structural-condition-shape',
    params: { found: kind },
    message:
      `${STRUCTURAL_CONDITION_SHAPE_REFUSAL} Found ${found}. Write the condition as bare CEL text `
      + '(e.g. `record.rating >= 4`), or as an expression envelope (`{ dialect: \'cel\', source: \'…\' }`). '
      + 'A value that is neither is read by the evaluator as an EMPTY condition, which answers `false` '
      + 'without saying anything — and on a start node that is the trigger gate.',
    source: typeof rawSource === 'string' ? rawSource : '',
  };
}

/**
 * Descend `segments` through `node`, expanding a `key[]` segment over every
 * element of that array and a `*` segment over every own key of that object,
 * and hand each terminal value to `emit` with its concrete path.
 */
function walk(
  node: unknown,
  segments: readonly string[],
  prefix: string,
  emit: (path: string, value: unknown) => void,
): void {
  if (node == null || typeof node !== 'object') return;
  const [head, ...rest] = segments;
  if (head === undefined) return;
  // A named key is read off an OBJECT (#20316). An array element where the
  // path expects an object carries no slot at all — it is a malformed element,
  // refused as such by `flowNodeConfigRefusals` (`decision-branch-not-object`)
  // — so it must not be read as an object whose required slot is absent and
  // refused a second time, for the wrong reason.
  if (Array.isArray(node) && head !== '*' && !head.endsWith('[]')) return;

  if (head === '*') {
    // Every own key of a plain object (#14149). An array here is not "a map
    // with authored keys" — its shape is `[]`'s, and a wildcard authored
    // against the wrong container must not invent index paths.
    if (Array.isArray(node)) return;
    for (const [key, value] of Object.entries(node as Record<string, unknown>)) {
      const here = prefix ? `${prefix}.${key}` : key;
      if (rest.length === 0) emit(here, value);
      else walk(value, rest, here, emit);
    }
    return;
  }

  const isArraySegment = head.endsWith('[]');
  const key = isArraySegment ? head.slice(0, -2) : head;
  const value = (node as Record<string, unknown>)[key];
  const here = prefix ? `${prefix}.${key}` : key;

  if (isArraySegment) {
    if (!Array.isArray(value)) return;
    value.forEach((element, index) => {
      const indexed = `${here}[${index}]`;
      if (rest.length === 0) emit(indexed, element);
      else walk(element, rest, indexed, emit);
    });
    return;
  }

  if (rest.length === 0) emit(here, value);
  else walk(value, rest, here, emit);
}
