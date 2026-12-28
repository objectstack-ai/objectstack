// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The registration-time checks of {@link AutomationEngine}: what `registerFlow`
 * judges a canonical flow by once the parse has accepted it, the same checks
 * the stored pass (`canonicalizeStoredFlow`) previews, and the cycle walk
 * `canonicalizeFlow` runs.
 *
 * [#25222] Slice 1 of the `engine.ts` split, move-only. Each function here is
 * the body of the `AutomationEngine` method of the same name, moved unedited.
 * The class keeps that method (its name, docblock and position are in the
 * published `.d.ts`) and calls the body with a {@link RegistrationCheckHost}
 * literal holding exactly the members the body reads. The module-level
 * declarations below moved with the bodies because nothing else reads them.
 */

import type { FlowGraph, FlowNodeParsed, FlowParsed } from '@objectstack/spec/automation';
import { DecisionConfigSchema, FLOW_REGION_SLOTS_BY_TYPE, collectFlowGraphs } from '@objectstack/spec/automation';
import { predicateSlotRefusal, resolveFlowNodeExpressions, structuralConditionRefusal } from '@objectstack/spec/automation';
// [#19939] The `{…}` template dialect retired from the value slots — the one
// judge, shared with `objectstack validate` (`@objectstack/lint` calls the same
// function on the same config), so build and registration give one verdict.
import { flowNodeValueTemplateRefusals } from '@objectstack/spec/automation';
// [#22110] The flow TEXT slots read ADR-0032 §3's `{{ }}` holes — the one judge
// of the single-brace tokens they may still carry, and the one list of where
// those slots are, both shared with `objectstack validate`.
import { flowNodeTextSlotSources, flowTextSlotSources, textSlotTemplateRefusal } from '@objectstack/spec/automation';
import { TEXT_SLOT_TEMPLATE_REFUSAL } from '@objectstack/spec/automation';
// [#21982] Which node types the spec judges an undeclared config key for — the
// ONE judge of a builtin's undeclared key, met here through `FlowSchema.parse`.
// `validateNodeConfigKeys` asks it and stands aside for every type it names,
// so no node type has two judges.
import { builtinNodeConfigKeysJudged } from '@objectstack/spec/automation';
// [#17322] The EVALUATED-slot rule, IMPORTED rather than re-derived. It is the
// rule `FlowEdgeSchema.condition` already composes since #15807, so a node's
// `config.condition` — which no schema stands in front of — is held to the same
// notion of "blank" and answers the same published sentence. A second,
// hand-written `trim()` here is exactly the drift the #15662 campaign built the
// shared refusal to prevent. See `checkStructuralCondition` in `registerFlow`.
import { EvaluatedExpressionInputSchema, EVALUATED_EXPRESSION_SOURCE_REQUIRED } from '@objectstack/spec';
import { nearestName } from '@objectstack/formula';
import type { ExprValidationCode } from '@objectstack/formula';
// [#29025] The one judge of an undeclared top-level cycle (ADR-0044), shared
// with the runtime authoring gate (`@objectstack/metadata-protocol`) that the
// metadata draft verdict and every publish door run, so a flow this engine
// refuses to register is refused at publish, in the same words.
import { findUndeclaredFlowCycle } from '@objectstack/metadata-core';
import { expressionJudge, type StoredExpression } from './expression-verdicts.js';
import type { AutomationEngine } from './engine.js';
import type { FlowCatalogModule } from './engine-flow-catalog.js';
import type { ExtensionsModule } from './engine-extensions.js';
import type { FlowEvaluation } from './engine-evaluation.js';
import type { EngineCollaborators } from './engine-collaborators.js';
import { RESERVED_VARIABLE_KEY_REFUSAL, hasReservedVariableKeySegment } from './scope-key-segments.js';
import type { FlowSlotsModule } from './engine-flow-slots.js';

/**
 * The slice of a descriptor's JSON-Schema `configSchema` that the undeclared-key
 * walk reads (#4045). Structural only — no validation semantics.
 */
export interface ConfigSchemaNode {
    type?: string;
    properties?: Record<string, ConfigSchemaNode>;
    items?: ConfigSchemaNode;
    additionalProperties?: unknown;
}

/**
 * Known-confusable flow-node config keys → precise authoring guidance,
 * appended to the undeclared-key rejection (#4277). The `UNKNOWN_KEY_GUIDANCE`
 * pattern from `object.zod.ts`, scoped per node type so a key name that is
 * wrong on one node but real on another never misfires.
 *
 * Entries are seeded only from documented incidents — a tombstone with no
 * history is noise. The generic rejection already carries the path, the
 * did-you-mean and the declared set; an entry here adds the *mechanism* the
 * author was reaching for.
 *
 * ⚠️ [#21982] UNREAD today: every type keyed below (`create_record`,
 * `update_record`, `delete_record`, `screen`) is one the spec judges
 * ({@link builtinNodeConfigKeysJudged}), so
 * `ExtensionsModule#validateNodeConfigKeys` stands aside for it and never
 * reaches this table. Each entry's prescription is carried by that type's
 * executor contract (`builtin-node-config.zod.ts`, its strictObject
 * `guidance`), which is what an author now meets, at every door. Kept only
 * until the comments in that spec module stop naming this table; a plugin
 * node type would add its own entry here.
 */
/**
 * The bulk-intent spellings, shared by `update_record` and `delete_record`
 * (#5393) — the same curation `builtin-node-config.zod.ts` carries at the
 * execute-time parse, copied here because this is the FIRST door an author
 * hits (registration, at boot) and #4001's finding is that detection
 * generalizes for free while prose does not.
 *
 * All four were measured against a real `safeParse` while #5225 was diagnosed,
 * back when no spelling of bulk intent — `multi` included — existed on either
 * node. Edit distance reaches `multi` from none of them.
 */
const BULK_INTENT_GUIDANCE: Record<string, string> = {
    bulk: 'Bulk intent is `multi: true` — the data engine\'s own word for it (`options.multi`), so the concept ' +
        'keeps one name from node config to driver call. Without it the write must name one row by ' +
        'scalar `id`; a predicate write is refused by the engine rather than silently widened.',
    all: 'Bulk intent is `multi: true` — the data engine\'s own word for it (`options.multi`), so the concept ' +
        'keeps one name from node config to driver call. Without it the write must name one row by ' +
        'scalar `id`; a predicate write is refused by the engine rather than silently widened.',
    multiple: 'Bulk intent is `multi: true` — the data engine\'s own word for it (`options.multi`), so the ' +
        'concept keeps one name from node config to driver call. Without it the write must name one row ' +
        'by scalar `id`; a predicate write is refused by the engine rather than silently widened.',
    options: 'This is the NODE config, not the data engine\'s options bag — declare `multi: true` at the top ' +
        'level of `config`, never `options: { multi: true }`. Translating that declaration into `options.multi` ' +
        'on the engine call is the executor\'s job.',
};

const FLOW_NODE_UNKNOWN_KEY_GUIDANCE: Record<string, Record<string, string>> = {
    create_record: {
        fieldValues:
            'The write map is `fields` — `fieldValues` was an AI-authoring dialect that never had a ' +
            'runtime reader; the fix is the authoring source + this rejection. A runtime alias for it was ' +
            'rejected by design: the node keeps one strict `fields` key rather than two spellings.',
    },
    update_record: {
        fieldValues:
            'The write map is `fields` — `fieldValues` was an AI-authoring dialect that never had a ' +
            'runtime reader, and a runtime alias for it was rejected by design: the node keeps one strict ' +
            '`fields` key rather than two spellings.',
        ...BULK_INTENT_GUIDANCE,
    },
    delete_record: BULK_INTENT_GUIDANCE,
    screen: {
        visibleIf:
            'The visibility predicate is `visibleWhen` (bare CEL, re-evaluated client-side as the ' +
            'user types). A predicate under any other key is never read, so the field always shows — and a ' +
            '`required` field meant to stay hidden then blocks the screen from ever being submitted.',
    },
};

/**
 * One site a registration check refuses (#23317): where it is, the shape
 * found there, and the check's own words for it.
 *
 * A check does not throw: it returns a {@link RegistrationCheckRefusal}, which
 * {@link AutomationEngine.registerFlow} throws and
 * {@link AutomationEngine.canonicalizeStoredFlow} lists site by site. So the
 * stored pass (`os migrate meta --stored`) previews exactly what registration
 * refuses, through the same checks, and a check added to registration is
 * previewed with no second change.
 */
export interface RegistrationCheckSite {
    /**
     * The site's path in the stack the stored pass wraps one flow in —
     * `flows[0].nodes[2].config.title`, `flows[0].edges[1].condition` — the
     * spelling `applyConversionsToFlow` gives a TODO's path, so a site a
     * conversion TODO already names is recognised as the same site.
     */
    readonly path: string;
    /** The shape found at the site, serialized: a source text, a key, a declared value. */
    readonly from: string;
    /** The site's refusal on one line: where it is, then the check's message. */
    readonly detail: string;
}

/**
 * What one registration check refuses in a flow: the error `registerFlow`
 * throws, byte for byte, and every site it names.
 */
export interface RegistrationCheckRefusal {
    readonly message: string;
    readonly sites: readonly RegistrationCheckSite[];
}

/**
 * One key the undeclared-config-key walk finds: the key, its path from the
 * node (`config.fields[0].visibleIf`), and the line its refusal prints.
 */
export interface UndeclaredConfigKey {
    readonly key: string;
    readonly at: string;
    readonly line: string;
}

/** The flow's own path in the stack the stored pass wraps it in: `{ flows: [flow] }`. */
const STORED_FLOW_PATH = 'flows[0]';

/**
 * The stored-pass path of one graph's container — `flows[0]` for the flow's
 * own, `flows[0].nodes[1].config.body` for a loop body — built from
 * {@link FlowGraph.path}, so a nested node is named where the conversion walk
 * (`mapFlowNodeList`) names it.
 */
function storedGraphPath(graph: FlowGraph): string {
    let out = STORED_FLOW_PATH;
    for (const segment of graph.path) out += typeof segment === 'number' ? `[${segment}]` : `.${segment}`;
    return out;
}

/** The stored-pass path of one region-scoped list member, by its index in the graph. */
function storedGraphMemberPath(graph: FlowGraph, list: 'nodes' | 'edges', index: number): string {
    return `${storedGraphPath(graph)}.${list}[${index}]`;
}

/**
 * The members the moved bodies read, each typed as the member itself, so a
 * renamed or respelled member is a compile error. A member of the engine is
 * typed off `AutomationEngine`; `validateNodeConfigKeys` and the descriptor
 * map it reads are the node-type registry's (#38905 item 3) and are typed off
 * `ExtensionsModule`, which calls that body with its own state, and so is
 * `deriveTriggerBinding`, which that module owns with the trigger bindings
 * (#38905 item 3b). Each function
 * takes the `Pick` of the members its own body reads, and its caller passes
 * exactly those: fields by value (each is read inside one synchronous call),
 * methods as late-bound closures, so a spy or test double set on the instance
 * is still the one called.
 */
export interface RegistrationCheckHost {
    readonly validateNodeConfigKeys: ExtensionsModule['validateNodeConfigKeys'];
    readonly validateDecisionModes: FlowCatalogModule['validateDecisionModes'];
    readonly validateFlowExpressions: FlowCatalogModule['validateFlowExpressions'];
    readonly validateApiTriggerSecret: FlowCatalogModule['validateApiTriggerSecret'];
    readonly refuseUnpackagedDefaultActive: FlowSlotsModule['refuseUnpackagedDefaultActive'];
    readonly registrationChecks: FlowCatalogModule['registrationChecks'];
    readonly actionDescriptors: ExtensionsModule['actionDescriptors'];
    readonly collectUndeclaredConfigKeys: FlowCatalogModule['collectUndeclaredConfigKeys'];
    readonly deriveTriggerBinding: ExtensionsModule['deriveTriggerBinding'];
    readonly logger: EngineCollaborators['logger'];
    readonly objectSchemaResolver: EngineCollaborators['objectSchemaResolver'];
    readonly valueEnvelopeRefusals: FlowEvaluation['valueEnvelopeRefusals'];
}

/** The body of {@link FlowCatalogModule.registrationChecks}, moved unedited; that method's docblock is its contract. */
export function registrationChecks(
    this: Pick<RegistrationCheckHost, 'validateNodeConfigKeys' | 'validateDecisionModes' | 'validateFlowExpressions' | 'validateApiTriggerSecret' | 'refuseUnpackagedDefaultActive'>,
    { advisory }: { advisory: boolean },
): ReadonlyArray<(flowName: string, flow: FlowParsed) => RegistrationCheckRefusal | undefined> {
    return [
        // A flow whose top-level graph holds no `start` node can never run:
        // `execute()` begins at that node, so every trigger and every explicit
        // run would be refused with FLOW_NO_START_NODE. Refused here, first,
        // so the author learns at the save rather than at the first trigger.
        // A plain function, not an engine member: it reads no engine state.
        (flowName, flow) => validateStartNode(flowName, flow),
        // No variable key the flow names — declared, assigned or bound by a
        // node — has a reserved segment (`./scope-key-segments.ts`). A plain
        // function: it reads no engine state.
        (flowName, flow) => validateVariableKeySegments(flowName, flow),
        // #4277 — config keys the node's descriptor does not declare (the
        // tightened #4059 warning; a `visibleIf` typo used to register in
        // silence), with per-key prescriptions: see validateNodeConfigKeys
        // for why the #4045 reconciliation made this safe, and for the
        // deliberate exemptions (`assignment`, schemaless types, keyValue
        // maps). [#21982] Only for the types the spec does not judge —
        // plugin node types (#22343: `try_catch` was the last builtin here);
        // every builtin's undeclared key was refused by `FlowSchema.parse`.
        (flowName, flow) => this.validateNodeConfigKeys(flowName, flow),
        // #15429 — every `decision` node's config against the spec's
        // `DecisionConfigSchema`, refused on an invalid `mode` with the
        // schema's own sentence — the same answer `os validate` gives.
        (flowName, flow) => this.validateDecisionModes(flowName, flow),
        // ADR-0032 §Decision 1a — every predicate parse-validated, so a
        // malformed condition (e.g. the #1491 `{record.x}` template-brace-in-
        // CEL mistake) is a LOUD registration error with the offending
        // source, not a silent runtime `false`: a broken predicate is never
        // safe to run.
        (flowName, flow) => this.validateFlowExpressions(flowName, flow, { advisory }),
        // ADR-0041 — an `api` flow's inbound hook requires a per-flow
        // secret, refused at the publish seam so the author learns before
        // deploying; `trigger-api`'s own `start()` refuses the same binding
        // for a host that binds without this engine.
        (flowName, flow) => this.validateApiTriggerSecret(flowName, flow),
        // A flow that runs after a record change holds the record's save
        // until it returns, so an outbound call it retries inline holds the
        // save for the whole backoff ladder. Refused here, naming the node
        // and the background path. A plain function: it reads no engine state.
        (flowName, flow) => validateAfterSaveInlineRetry(flowName, flow),
        // [#34655, ADR-0126 §4] `defaultActive` is the default of the
        // packaged-flow switch, so a flow no package ships may not declare
        // it: its switch is its own `status`. Judged by name against the
        // loader's set, the question the toggle door asks.
        (flowName, flow) => this.refuseUnpackagedDefaultActive(flowName, flow),
    ];
}

/** The body of {@link FlowCatalogModule.registrationCheckRefusals}, moved unedited; that method's docblock is its contract. */
export function registrationCheckRefusals(this: Pick<RegistrationCheckHost, 'registrationChecks'>, flowName: string, flow: FlowParsed): RegistrationCheckRefusal[] {
    const refusals: RegistrationCheckRefusal[] = [];
    for (const check of this.registrationChecks({ advisory: false })) {
        let refusal: RegistrationCheckRefusal | undefined;
        try {
            refusal = check(flowName, flow);
        } catch (e) {
            const message = e instanceof Error ? e.message : String(e);
            refusal = { message, sites: [{ path: STORED_FLOW_PATH, from: JSON.stringify(flowName), detail: message }] };
        }
        if (refusal) refusals.push(refusal);
    }
    return refusals;
}

/**
 * REFUSE a flow whose top-level `nodes` hold no `start` node — the one shape
 * that can never run. `AutomationEngine.execute()` begins a run at the flow's
 * first `start` node and follows edges from there; nothing else schedules a
 * top-level node, so without one every trigger and every explicit run answers
 * `FLOW_NO_START_NODE` (422 at the trigger doors). `FlowSchema` requires no
 * such member, so the parse accepts the shape and this is the first door that
 * can say so.
 *
 * Status-agnostic, as every other check in {@link registrationChecks} is: a
 * `draft` flow is enabled in this engine (only `obsolete` / `invalid` are
 * disabled), so a start-less draft fails its first run exactly as an `active`
 * one does. The metadata save door does not run these checks at the save, so a
 * draft kept there mid-edit still saves; the engine refuses to register it and
 * records the refusal, which the metadata read serves beside the stored flow.
 *
 * Only the flow's own graph: a region body (`loop`, `parallel`, `try_catch`)
 * is entered at its single entry node, not at a `start` node, and
 * `validateControlFlow` judges it. More than one `start` node is not refused
 * here: a run starts at the first, and `os lint`'s unreachable-node rule names
 * the extra one.
 */
export function validateStartNode(flowName: string, flow: FlowParsed): RegistrationCheckRefusal | undefined {
    if (flow.nodes.some((node) => node.type === 'start')) return undefined;
    const types = flow.nodes.map((node) => node.type);
    const found = types.length === 0
        ? 'the list is empty'
        : `found ${types.length} node(s), of type ${[...new Set(types)].map((t) => `\`${t}\``).join(', ')}`;
    const why =
        `the flow's top-level \`nodes\` hold no \`start\` node (${found}). A run begins at the start node and ` +
        `follows edges from there, so this flow could never run: every trigger and every explicit run would be ` +
        `refused with FLOW_NO_START_NODE. Add a node with \`type: 'start'\` to the top-level \`nodes\` and an edge ` +
        `from it to the first step; a record-change or schedule flow declares its trigger in that node's \`config\`.`;
    return {
        message: `Flow '${flowName}' rejected: ${why}`,
        sites: [{
            path: `${STORED_FLOW_PATH}.nodes`,
            from: JSON.stringify(types),
            detail: `the flow at nodes: ${why}`,
        }],
    };
}

/**
 * The positions at which {@link validateVariableKeySegments} judges a variable
 * key: the spec's binding positions (`FLOW_BINDING_KEYS` in
 * `@objectstack/spec`'s `flow-bound-variable-name.ts`, held equal by
 * `variable-key-reserved-segments.test.ts`) plus `nodeId`, because a node's id
 * heads every key its output is stored under.
 */
export const VARIABLE_KEY_POSITIONS = [
    'nodeId',
    'variableName',
    'outputVariable',
    'errorVariable',
    'iteratorVariable',
    'indexVariable',
    'idVariable',
    'screenFieldName',
    'assignmentTarget',
] as const;

export type VariableKeyPosition = (typeof VARIABLE_KEY_POSITIONS)[number];

/** The node config keys whose value names a variable the node binds, with the position each is. */
const NODE_BINDING_CONFIG_KEYS: ReadonlyArray<[string, VariableKeyPosition]> = [
    ['outputVariable', 'outputVariable'],
    ['errorVariable', 'errorVariable'],
    ['iteratorVariable', 'iteratorVariable'],
    ['indexVariable', 'indexVariable'],
    ['idVariable', 'idVariable'],
];

/** Hands `judge` the key at every {@link VARIABLE_KEY_POSITIONS} position of every graph `flow` holds, as written. */
export function eachVariableKey(flow: FlowParsed, judge: (key: unknown, path: string, position: VariableKeyPosition) => void): void {
    const declared = (flow as { variables?: unknown }).variables;
    if (Array.isArray(declared)) {
        declared.forEach((v, i) => {
            if (v && typeof v === 'object') judge((v as { name?: unknown }).name, `${STORED_FLOW_PATH}.variables[${i}].name`, 'variableName');
        });
    }
    for (const graph of collectFlowGraphs(flow)) {
        graph.nodes.forEach((node, index) => {
            if (!node || typeof node !== 'object') return;
            const nodePath = storedGraphMemberPath(graph, 'nodes', index);
            judge(node.id, `${nodePath}.id`, 'nodeId');
            const config = node.config;
            if (!config || typeof config !== 'object' || Array.isArray(config)) return;
            const cfg = config as Record<string, unknown>;
            const at = `${nodePath}.config`;
            for (const [key, position] of NODE_BINDING_CONFIG_KEYS) judge(cfg[key], `${at}.${key}`, position);
            if (node.type === 'assignment') {
                const raw = cfg.assignments;
                if (Array.isArray(raw)) {
                    raw.forEach((item, i) => {
                        if (!item || typeof item !== 'object') return;
                        const entry = item as Record<string, unknown>;
                        const nameKey = ASSIGNMENT_ENTRY_NAME_KEYS.find((k) => typeof entry[k] === 'string' && entry[k]);
                        if (nameKey) judge(entry[nameKey], `${at}.assignments[${i}].${nameKey}`, 'assignmentTarget');
                    });
                } else if (raw && typeof raw === 'object') {
                    for (const key of Object.keys(raw)) judge(key, `${at}.assignments[${JSON.stringify(key)}]`, 'assignmentTarget');
                } else {
                    for (const key of Object.keys(cfg)) judge(key, `${at}[${JSON.stringify(key)}]`, 'assignmentTarget');
                }
            }
            if (node.type === 'screen' && Array.isArray(cfg.fields)) {
                cfg.fields.forEach((field, i) => {
                    if (field && typeof field === 'object') judge((field as { name?: unknown }).name, `${at}.fields[${i}].name`, 'screenFieldName');
                });
            }
        });
    }
}

/**
 * Refuse a flow that names a variable key with a reserved segment — the
 * authoring door of {@link RESERVED_VARIABLE_KEY_SEGMENTS}
 * (`./scope-key-segments.ts`). Judged at every {@link VARIABLE_KEY_POSITIONS}
 * position, in every graph the flow holds (region graphs included): each
 * node's `id`; each declared variable's `name`; each `assignment` node's
 * targets, in the shape the executor binds (the `assignments` map's keys, the
 * legacy array's `variable` / `name` / `key`, or, with no `assignments`, the
 * config's own keys); each node's `outputVariable` / `errorVariable` /
 * `iteratorVariable` / `indexVariable` / `idVariable`; and each `screen`
 * field's `name`. A name is judged TRIMMED, because executors trim some of
 * them before binding (`script`'s `outputVariable`, `screen`'s `idVariable`).
 * Every site is listed, so one save names them all.
 */
export function validateVariableKeySegments(flowName: string, flow: FlowParsed): RegistrationCheckRefusal | undefined {
    const sites: RegistrationCheckSite[] = [];
    eachVariableKey(flow, (key, path, position) => {
        if (typeof key !== 'string' || !hasReservedVariableKeySegment(key.trim())) return;
        sites.push({ path, from: JSON.stringify(key), detail: `the variable key \`${key}\` (${position}) at ${path}` });
    });
    if (sites.length === 0) return undefined;
    const why =
        `${RESERVED_VARIABLE_KEY_REFUSAL} Found: ${sites.map((s) => s.detail).join('; ')}. ` +
        'Rename each one (for example `constructor` to `constructor_name`); a name that only contains one of the three words is fine.';
    return {
        message: `Flow '${flowName}' rejected: ${why}`,
        sites: sites.map((site) => ({ ...site, detail: `${RESERVED_VARIABLE_KEY_REFUSAL} Rename ${site.detail}.` })),
    };
}

/**
 * The start-node `triggerType` tokens that run a flow AFTER a record change:
 * the record-change trigger's own grammar (`triggerTypeToHookEvents` in
 * `@objectstack/trigger-record-change`), after-phase only. The save waits for
 * the run, so the save that fired it answers only when the run returns.
 */
const AFTER_RECORD_CHANGE_TRIGGER = /^record-after-(create|insert|update|delete|write)$/;

/**
 * The builtin node types that call a system outside the platform from inside
 * the run, and the fix each one's refusal names. Measured over the builtin
 * executors: `http` fetches inline unless `config.durable: true` hands the
 * request to the messaging HTTP outbox; `connector_action` runs the
 * connector's handler inline and has no background path. `notify` is not
 * here: it hands its deliveries to the messaging service, which queues them
 * on its own outbox, and the node carries no switch an author could set.
 */
const INLINE_CALLOUT_FIX: ReadonlyMap<string, string> = new Map([
    ['http', 'Set `durable: true` on the node. Where a messaging HTTP outbox is wired, the request is queued there and retried in the background, so the save does not wait for it; where none is wired, a run on the save path sends it once in the background, unretried, and does not wait for it either.'],
    ['connector_action', 'Remove the retry around it, or run the flow on demand or on a schedule instead of after the save: a connector action has no background delivery path. An `http` node with `durable: true` fits only a call that needs no credential, because a credential must not go in the url or headers of an `http` node.'],
]);

/** How many times a `try_catch` node re-runs its `try` region on failure: `retry.maxRetries`, 0 when absent. */
function retryOfTryRegion(node: FlowNodeParsed): number {
    const retry = (node.config as { retry?: { maxRetries?: unknown } } | undefined)?.retry;
    return typeof retry?.maxRetries === 'number' ? retry.maxRetries : 0;
}

/**
 * Is `triggerType` (a start node's `config.triggerType`) one that runs the flow
 * after a record change, holding the save until the run returns? Trimmed as
 * the record-change trigger trims it (`triggerTypeToHookEvents`): a token it
 * binds is judged.
 */
export function afterRecordChangeTrigger(flow: FlowParsed): string | undefined {
    const start = flow.nodes.find((node) => node.type === 'start');
    const rawTrigger = (start?.config as { triggerType?: unknown } | undefined)?.triggerType;
    const triggerType = typeof rawTrigger === 'string' ? rawTrigger.trim() : undefined;
    return triggerType !== undefined && AFTER_RECORD_CHANGE_TRIGGER.test(triggerType) ? triggerType : undefined;
}

/** The flow's own whole-run retry, as the after-save sentences name it, or `undefined` without one. */
export function flowRunRetry(flow: FlowParsed): string | undefined {
    const flowRetry = flow.errorHandling?.strategy === 'retry' ? flow.errorHandling.maxRetries : 0;
    return flowRetry >= 1 ? `the flow's \`errorHandling\` (\`strategy: 'retry'\`, \`maxRetries: ${flowRetry}\`)` : undefined;
}

/**
 * Walk every node of `flow`, at any region depth, with what retries it inline:
 * `retriedBy` from the outside (a whole-run retry, or a retry around the
 * `subflow` / `map` node that called this flow), else the innermost-first
 * `try_catch` whose `retry.maxRetries` is at least 1 and whose `try` region
 * holds the node. `undefined` when nothing retries it. The one walk the
 * after-save judge and the arming gate's subflow-retry half share.
 */
export function walkRetriedNodes(
    flow: FlowParsed,
    retriedBy: string | undefined,
    visit: (node: FlowNodeParsed, nodePath: string, retriedBy: string | undefined) => void,
): void {
    const walk = (nodes: readonly FlowNodeParsed[], path: string, by: string | undefined): void => {
        nodes.forEach((node, index) => {
            if (!node || typeof node !== 'object') return;
            const nodePath = `${path}.nodes[${index}]`;
            visit(node, nodePath, by);
            for (const slot of FLOW_REGION_SLOTS_BY_TYPE.get(node.type) ?? []) {
                const value = (node.config as Record<string, unknown> | undefined)?.[slot.key];
                const regions = slot.arity === 'many' ? (Array.isArray(value) ? value : []) : [value];
                regions.forEach((region, regionIndex) => {
                    if (!region || typeof region !== 'object') return;
                    const regionNodes = (region as { nodes?: unknown }).nodes;
                    if (!Array.isArray(regionNodes)) return;
                    const tryRetries = node.type === 'try_catch' && slot.key === 'try' ? retryOfTryRegion(node) : 0;
                    const inner = by
                        ?? (tryRetries >= 1 ? `\`try_catch\` '${node.id}' (\`retry.maxRetries: ${tryRetries}\`)` : undefined);
                    const slotPath = `${nodePath}.config.${slot.key}${slot.arity === 'many' ? `[${regionIndex}]` : ''}`;
                    walk(regionNodes as FlowNodeParsed[], slotPath, inner);
                });
            }
        });
    };
    walk(flow.nodes, STORED_FLOW_PATH, retriedBy);
}

/**
 * The fix an inline outbound call's after-save refusal names, or `undefined`
 * when `node` is not one: an `http` node with `durable: true` hands its
 * request to the messaging HTTP outbox (or, where none is wired, sends it in
 * the background on the save path), so the run does not wait for it.
 */
export function inlineCalloutFix(node: FlowNodeParsed): string | undefined {
    const fix = INLINE_CALLOUT_FIX.get(node.type);
    if (!fix) return undefined;
    const durable = node.type === 'http' && (node.config as { durable?: unknown } | undefined)?.durable === true;
    return durable ? undefined : fix;
}

/**
 * REFUSE an inline outbound call that is retried inside a flow run after a
 * record change (ruling 6810500711, letter D).
 *
 * An after-trigger run starts once the save's unit of work has committed
 * (#42804) and the save waits for it, so the save answers only when the run
 * returns. An inline outbound
 * call that fails and is retried keeps the save waiting through the whole
 * backoff ladder: the measured case held a save for 8.8 s. Two things retry a
 * node inline: a `try_catch` whose `retry.maxRetries` is at least 1 re-runs its
 * `try` region, and `errorHandling.strategy: 'retry'` re-runs the whole flow
 * (`retryExecution`). Both are judged, at any region depth.
 *
 * Only the after-phase is judged. A before-trigger, a schedule, an API or a
 * manual flow with the same node is unaffected: the before-phase is part of the
 * save's own validation, and the others have no save waiting on them. An
 * inline call that is NOT retried is unaffected too; this check does not
 * change what a save means, only refuses the retry ladder on its path.
 *
 * A subflow node's callee is not walked here: it is another flow, registered
 * on its own, and judging it here would read a registry that may still be
 * filling. The arming gate judges it instead, once both flows are held
 * (`subflowRetriedCallout` in `subflow-retry-guard.ts`).
 */
export function validateAfterSaveInlineRetry(flowName: string, flow: FlowParsed): RegistrationCheckRefusal | undefined {
    const triggerType = afterRecordChangeTrigger(flow);
    if (triggerType === undefined) return undefined;

    const violations: string[] = [];
    const sites: RegistrationCheckSite[] = [];
    walkRetriedNodes(flow, flowRunRetry(flow), (node, nodePath, retriedBy) => {
        const fix = inlineCalloutFix(node);
        if (!fix || !retriedBy) return;
        const line =
            `node '${node.id}' (\`${node.type}\`) calls an outside system inline and is retried by ${retriedBy}. ` +
            `The flow runs after a record change (\`${triggerType}\`), and the save waits for the run, so a ` +
            `failing call holds the user's save for every attempt and every backoff delay. ${fix}`;
        violations.push(line);
        sites.push({ path: nodePath, from: JSON.stringify(node.type), detail: `the flow at ${nodePath}: ${line}` });
    });

    if (violations.length === 0) return undefined;
    return {
        message:
            `Flow '${flowName}' rejected: ${violations.length} inline outbound call(s) retried on the save path:\n` +
            violations.map((v) => `  - ${v}`).join('\n'),
        sites,
    };
}

/** The body of {@link ExtensionsModule.validateNodeConfigKeys}, moved unedited; that method's docblock is its contract. */
export function validateNodeConfigKeys(this: Pick<RegistrationCheckHost, 'actionDescriptors' | 'collectUndeclaredConfigKeys'>, flowName: string, flow: FlowParsed): RegistrationCheckRefusal | undefined {
    const violations: string[] = [];
    const sites: RegistrationCheckSite[] = [];
    // #4389 — every graph, not just the flow's own. `visibleIf` is the typo
    // this check exists to catch, and moving the node into a `loop` body
    // used to restore the silence #4277 closed. No double-reporting from the
    // container side: all three container descriptors declare their region
    // slot as a bare `nodes: { type: 'array' }` with no `items`, so the
    // schema-lockstep walk stops there rather than descending twice.
    for (const graph of collectFlowGraphs(flow)) {
        graph.nodes.forEach((node, index) => {
            // `assignment` config keys are the author's variable names — see the
            // exemption note above.
            if (node.type === 'assignment') return;
            // [#21982] The spec judged this type's keys in `FlowSchema.parse`:
            // one judge per type, never two.
            if (builtinNodeConfigKeysJudged(node.type)) return;
            const schema = this.actionDescriptors.get(node.type)?.configSchema as ConfigSchemaNode | undefined;
            if (!schema) return;
            const found: UndeclaredConfigKey[] = [];
            this.collectUndeclaredConfigKeys(node, schema, node.config, 'config', found);
            for (const key of found) {
                const v = graph.scope ? `${graph.scope} · ${key.line}` : key.line;
                violations.push(v);
                sites.push({
                    path: `${storedGraphMemberPath(graph, 'nodes', index)}.${key.at}`,
                    from: JSON.stringify(key.key),
                    detail: v,
                });
            }
        });
    }
    if (violations.length === 0) return undefined;
    return {
        sites,
        message:
            `Flow '${flowName}' rejected: ${violations.length} undeclared config key(s).\n` +
            violations.map((v) => `  - ${v}`).join('\n') +
            `\nAn undeclared key is never read, so it can only be a typo or dead config — fix the ` +
            `flow's metadata (rename or remove the key). If an executor genuinely reads this key, ` +
            `declare it on the node type's descriptor configSchema instead: the built-in node types were ` +
            `reconciled so every key their executors read is declared, and a read-but-undeclared key is ` +
            `exactly the drift that reconciliation removed.`,
    };
}

/** The body of {@link FlowCatalogModule.validateDecisionModes}, moved unedited; that method's docblock is its contract. */
export function validateDecisionModes(flowName: string, flow: FlowParsed): RegistrationCheckRefusal | undefined {
    const failures: string[] = [];
    const sites: RegistrationCheckSite[] = [];
    for (const graph of collectFlowGraphs(flow)) {
        const at = graph.scope ? `${graph.scope}: ` : '';
        graph.nodes.forEach((node, index) => {
            if (node.type !== 'decision') return;
            const verdict = DecisionConfigSchema.safeParse(node.config ?? {});
            if (verdict.success) return;
            for (const issue of verdict.error.issues) {
                if (issue.path[0] !== 'mode') continue;
                const detail = `${at}node '${node.id}' (decision) at config.mode: ${issue.message}`;
                failures.push(`  • ${detail}`);
                sites.push({
                    path: `${storedGraphMemberPath(graph, 'nodes', index)}.config.mode`,
                    from: JSON.stringify((node.config as Record<string, unknown> | undefined)?.mode ?? null),
                    detail,
                });
            }
        });
    }
    if (failures.length === 0) return undefined;
    return {
        sites,
        message:
            `Flow '${flowName}' rejected: ${failures.length} invalid decision \`mode\` ` +
            `declaration${failures.length > 1 ? 's' : ''}. The config is metadata, so re-registering ` +
            `changes nothing; fix the node in the flow definition:\n${failures.join('\n')}`,
    };
}

/** The body of {@link FlowCatalogModule.validateApiTriggerSecret}, moved unedited; that method's docblock is its contract. */
export function validateApiTriggerSecret(this: Pick<RegistrationCheckHost, 'deriveTriggerBinding'>, flowName: string, flow: FlowParsed): RegistrationCheckRefusal | undefined {
    const resolved = this.deriveTriggerBinding(flowName, flow);
    if (resolved?.triggerType !== 'api') return undefined;
    const config = (resolved.binding.config ?? {}) as Record<string, unknown>;
    if (typeof config.secret === 'string' && config.secret.trim() !== '') return undefined;
    // [#20790] …or the write-only credential channel holds it: a flow stored
    // through the metadata save door keeps no secret in its definition, and
    // its binding carries the reader instead. Only for the WITHHELD form —
    // `hookSecretResolver` yields no reader for a start node that writes
    // `secret: ''` (cleared), so that one is refused below whatever the
    // channel still holds.
    if (resolved.binding.resolveSecret) return undefined;
    const asks = [
        flow.type === 'api' ? "`type: 'api'`" : undefined,
        config.triggerType === 'api' ? "start-node `config.triggerType: 'api'`" : undefined,
    ].filter((s): s is string => s !== undefined);
    const why =
        `it binds the inbound \`api\` trigger (${asks.join(' and ')}) but its ` +
        `start node declares no \`config.secret\`. An inbound hook is armed only with a per-flow secret that ` +
        `every post is HMAC-verified against (ADR-0041), so this flow could never be armed. Name the secret in ` +
        `the start node's \`config.secretRef\` (the deployment fills that name; the engine reads it at every ` +
        `post), or set a non-blank \`config.secret\`. A flow that is only ever started explicitly and never receives ` +
        `inbound posts is \`type: 'autolaunched'\`, with no \`triggerType: 'api'\` on its start node.`;
    // The site is the start node's `config.secret`, the key the author sets
    // (the flow itself when it has no start node). What was found there is
    // shown only as a blank string or `null`: a secret that is set clears
    // this check, so nothing this prints can be one.
    const startIndex = flow.nodes.findIndex((n) => n.type === 'start');
    const found = typeof config.secret === 'string' ? config.secret : null;
    return {
        message: `Flow '${flowName}' rejected: ${why}`,
        sites: [{
            path: startIndex < 0 ? STORED_FLOW_PATH : `${STORED_FLOW_PATH}.nodes[${startIndex}].config.secret`,
            from: JSON.stringify(found),
            detail: `${startIndex < 0 ? 'the flow' : `node '${flow.nodes[startIndex]!.id}' (start) at config.secret`}: ${why}`,
        }],
    };
}

/** The body of {@link FlowCatalogModule.collectUndeclaredConfigKeys}, moved unedited; that method's docblock is its contract. */
export function collectUndeclaredConfigKeys(
    this: Pick<RegistrationCheckHost, 'collectUndeclaredConfigKeys'>,
    node: FlowNodeParsed,
    schema: ConfigSchemaNode,
    value: unknown,
    path: string,
    violations: UndeclaredConfigKey[],
): void {
    if (schema.type === 'array' && schema.items) {
        if (!Array.isArray(value)) return;
        value.forEach((element, index) => {
            this.collectUndeclaredConfigKeys(node, schema.items!, element, `${path}[${index}]`, violations);
        });
        return;
    }

    // A free-form map declares no properties — its keys are author data.
    if (!schema.properties || schema.additionalProperties === true) return;
    if (value == null || typeof value !== 'object' || Array.isArray(value)) return;

    const declared = Object.keys(schema.properties);
    for (const key of Object.keys(value as Record<string, unknown>)) {
        const child = schema.properties[key];
        if (child) {
            this.collectUndeclaredConfigKeys(node, child, (value as Record<string, unknown>)[key], `${path}.${key}`, violations);
            continue;
        }
        // The declared set is printed ALWAYS, not only as a fallback when the
        // edit-distance heuristic misses. It misses more than you would
        // expect: `visibleIf` → `visibleWhen` is distance 4 against a
        // threshold of 3, so the very typo this check exists to catch gets no
        // suggestion. Loosening `nearestName` is the wrong fix — it is shared
        // with the unknown-field and unknown-role diagnostics, where a looser
        // threshold means confidently wrong suggestions over hundreds of
        // candidates. A config object declares at most a dozen keys, so simply
        // listing them is both cheap and complete, and the suggestion becomes
        // a bonus for the cases it does catch.
        const suggestion = nearestName(key, declared);
        const guidance = FLOW_NODE_UNKNOWN_KEY_GUIDANCE[node.type]?.[key];
        violations.push({
            key,
            at: `${path}.${key}`,
            line:
                `node '${node.id}' (${node.type}): unknown config key \`${key}\` at ${path}.${key}` +
                (suggestion ? ` — did you mean \`${suggestion}\`?` : '') +
                ` It is not declared by this node type's configSchema, so nothing reads it.` +
                ` Declared here: ${declared.join(', ')}.` +
                (guidance ? ` ${guidance}` : ''),
        });
    }
}

/** The config keys whose value names a variable the node binds (`@objectstack/lint`'s `VARIABLE_NAME_CONFIG_KEYS`). */
const VARIABLE_NAME_CONFIG_KEYS = ['iteratorVariable', 'indexVariable', 'errorVariable', 'outputVariable'] as const;
/** The keys an `assignments` array entry names its target with, in `logic-nodes.ts`'s precedence. */
const ASSIGNMENT_ENTRY_NAME_KEYS = ['variable', 'name', 'key'] as const;

/**
 * [#34451] The names the flow's NODES bind into the run's variable map, in any
 * graph: a node id, a node's `outputVariable` / iterator / index / error
 * variable, and an `assignment` target in any of its three shapes. These are
 * rows 2-8 of `@objectstack/lint`'s `collectFlowVariableNames` (that package
 * is not a dependency of this one, and the two doors must stand down on the
 * same flows); row 1, `flow.variables`, is read by the caller, because
 * `seedRunVariables` sets `previous` over a declared variable of that name and
 * so only a node can rebind it.
 */
function flowNodeBoundNames(flow: FlowParsed): ReadonlySet<string> {
    const names = new Set<string>();
    for (const graph of collectFlowGraphs(flow)) {
        for (const node of graph.nodes) {
            if (!node || typeof node !== 'object') continue;
            if (typeof node.id === 'string' && node.id) names.add(node.id);
            const config = node.config;
            if (!config || typeof config !== 'object' || Array.isArray(config)) continue;
            const cfg = config as Record<string, unknown>;
            for (const key of VARIABLE_NAME_CONFIG_KEYS) {
                if (typeof cfg[key] === 'string' && cfg[key]) names.add(cfg[key] as string);
            }
            if (node.type !== 'assignment') continue;
            const raw = cfg.assignments;
            if (Array.isArray(raw)) {
                // Shape 2: [{ variable | name | key, value }, …], the first name key present wins.
                for (const item of raw) {
                    if (!item || typeof item !== 'object') continue;
                    const entry = item as Record<string, unknown>;
                    const nameKey = ASSIGNMENT_ENTRY_NAME_KEYS.find((k) => typeof entry[k] === 'string' && entry[k]);
                    if (nameKey) names.add(entry[nameKey] as string);
                }
            } else if (raw && typeof raw === 'object') {
                // Shape 1: { <var>: <value>, … }.
                for (const key of Object.keys(raw)) names.add(key);
            } else {
                // Shape 3: no wrapper — the config's own keys are the variable names.
                for (const key of Object.keys(cfg)) names.add(key);
            }
        }
    }
    return names;
}

/**
 * [#34451] Whether the flow itself rebinds a root the value-envelope typing
 * reads — `record` by any row (a declared variable too, as ruled, though the
 * seed sets `record` over it on a record-change or sweep entrance), `previous`
 * by a node row only (the seed sets it over a declared one unconditionally).
 * `celScope` spreads the run's variables over the scope an envelope reads, so
 * a rebound root is what the envelope reads, not the bound row.
 */
function flowRebindsRunRowRoots(flow: FlowParsed): boolean {
    const declared = (flow as { variables?: unknown }).variables;
    if (Array.isArray(declared) && declared.some((v) => !!v && typeof v === 'object' && (v as { name?: unknown }).name === 'record')) {
        return true;
    }
    const nodeBound = flowNodeBoundNames(flow);
    return nodeBound.has('record') || nodeBound.has('previous');
}

/**
 * [#35369] The expression-judge refusal codes the braces rule of
 * {@link validateFlowExpressions}' header speaks to: a `{…}` brace in a CEL
 * slot, a single-brace token in a template, and an envelope naming the wrong
 * dialect for its slot. The header names that rule only when a listed refusal
 * is one of these (or the retired `{…}` token in a value or text slot, judged
 * at its own call site); any other refusal — a date-text verdict, an unknown
 * function, a malformed shape — is listed under a neutral header, so the
 * author is never first told about a mistake they did not make.
 */
const BRACE_RULE_REFUSAL_CODES: ReadonlySet<ExprValidationCode> = new Set<ExprValidationCode>([
    'cel-template-brace',
    'template-single-brace',
    'cel-dialect-mismatch',
    'template-dialect-mismatch',
]);

/**
 * [ruling 7023700548] The codes of the date-text verdict a value envelope gets
 * only when typed (`valueEnvelopeFieldTypes`): the family whose refusal names
 * {@link SHARED_STEPS_REWRITE}.
 */
const TYPED_VALUE_ENVELOPE_CODES: ReadonlySet<ExprValidationCode> = new Set<ExprValidationCode>([
    'date-text-call-value-run-may-fail',
    'date-text-arithmetic-value-run-may-fail',
]);

/**
 * [ruling 7023700548] The rewrite the typed date-text refusal names, appended
 * after the verdict's own fix — the sentence `@objectstack/lint`'s
 * `validate-expressions.ts` appends at `objectstack validate` (that package is
 * not a dependency of this one, so each door spells it, and each door's test
 * pins it).
 */
const SHARED_STEPS_REWRITE =
    'This flow has its own record trigger or time-relative sweep, which hands it a row of that object on every '
    + 'run it starts, so this stands even where another flow also starts it through a `subflow` or `map` node. '
    + 'To share these steps with such a flow, move them into a child flow with no trigger of its own, which is '
    + 'judged untyped because its `record` is whatever each caller hands it, and start that child from both flows.';

/** Whether an expression-judge refusal is one the braces rule speaks to. */
function isBraceRuleCode(code: ExprValidationCode | undefined): boolean {
    return code !== undefined && BRACE_RULE_REFUSAL_CODES.has(code);
}

/** The body of {@link FlowCatalogModule.validateFlowExpressions}, moved unedited; that method's docblock is its contract. */
export function validateFlowExpressions(
    this: Pick<RegistrationCheckHost, 'logger' | 'objectSchemaResolver' | 'valueEnvelopeRefusals' | 'deriveTriggerBinding'>,
    flowName: string,
    flow: FlowParsed,
    { advisory }: { advisory: boolean },
): RegistrationCheckRefusal | undefined {
    const failures: string[] = [];
    const sites: RegistrationCheckSite[] = [];
    /** Whether any listed refusal is one the header's braces rule speaks to ({@link BRACE_RULE_REFUSAL_CODES}). */
    let braceRuleRefused = false;
    /**
     * One failure: its line in the thrown message, and its site for the stored
     * pass. `braces` says whether it is a refusal the header's braces rule
     * speaks to — decided where the refusal is made, never read back out of
     * its sentence.
     */
    const refuse = (path: string, where: string, message: string, source: unknown, braces: boolean): void => {
        failures.push(`  • ${where}: ${message}\n      source: \`${source}\``);
        sites.push({ path, from: JSON.stringify(String(source)), detail: `${where}: ${message}` });
        if (braces) braceRuleRefused = true;
    };

    // Resolve the object whose row each run binds as its record, so
    // `record.*`/bare field refs can be checked against the real schema: the
    // start node's `config.objectName`, except on a time-relative flow, whose
    // run binds the object its sweep scans (#30396). That answer is read off
    // the trigger binding itself (`deriveTriggerBinding`: `timeRelative.object`
    // when it is a string, `config.objectName` only otherwise), not restated
    // here — the readiness rule `flow-time-relative-object-mismatch` refuses a
    // start naming another object at publish, but a flow stored before it
    // still registers, and its advisory must speak of the scanned object.
    // Absent resolver / no object → the hint is undefined and only the fatal
    // syntax/bare-ref pass runs (unchanged). The stored pass (`advisory:
    // false`) never reads the advisory hint, but it does type the value
    // envelopes below (#34451) — a refusal it must preview — so it derives the
    // same binding.
    const startNode = flow.nodes.find((n) => n.type === 'start');
    const bound = this.objectSchemaResolver ? this.deriveTriggerBinding(flowName, flow) : undefined;
    const objectName = bound?.triggerType === 'time_relative'
        ? bound.binding.object
        : ((startNode?.config ?? {}) as Record<string, unknown>).objectName;
    const startCfg = (startNode?.config ?? {}) as Record<string, unknown>;
    const sweep = (startCfg.timeRelative ?? {}) as Record<string, unknown>;
    const runBindsTypedRow = bound?.triggerType === 'record_change'
        // The array form routes here only to be refused at bind: it never fires.
        ? typeof startCfg.triggerType === 'string'
        : bound?.triggerType === 'time_relative'
            && typeof sweep.object === 'string'
            && (typeof startCfg.objectName !== 'string' || startCfg.objectName === sweep.object);
    const schemaHint = typeof objectName === 'string'
        ? (() => {
            const s = this.objectSchemaResolver?.(objectName);
            return s
                ? {
                    objectName,
                    fields: s.fields,
                    fieldTypes: s.fieldTypes,
                    // [#36167] A list compared with a scalar is reported (`list-equality`).
                    ...(s.multiValueFields ? { multiValueFields: s.multiValueFields } : {}),
                    // [#36167] The run binds a row of the typed object (the flows
                    // `@objectstack/lint` declares `run-fails` on), so a flattened
                    // list read is proven to be the field: the one signal the
                    // list-equality verdict reads at a flattened site.
                    ...(runBindsTypedRow ? { faultOutcome: 'run-fails' as const } : {}),
                    scope: 'flattened' as const,
                }
                : undefined;
        })()
        : undefined;

    // [#34451] The value-envelope typing below holds only where the run's
    // `record` IS a row of the typed object: a record-change trigger on it,
    // or a time-relative sweep of it — the two kinds `@objectstack/lint`
    // declares a proven outcome for on a flow condition — and only while the
    // flow rebinds neither root the typing reads, `record` or `previous`
    // ({@link flowRebindsRunRowRoots}: `celScope` resolves both through the
    // variable spread, so an assigned or output one is what the envelope
    // reads). Anywhere else (an inbound hook, a schedule, a flow with no
    // trigger of its own that a parent's `subflow` / `map` or a caller
    // starts) the name holds what the entrance handed the run, and no verdict
    // is given. A flow with its own record trigger or sweep is typed even when
    // a parent also starts it — its own entrance hands it the typed row on
    // every run it starts — and its refusal names the rewrite
    // ({@link SHARED_STEPS_REWRITE}; ruling 7023700548). `objectstack
    // validate` judges the same set.
    const valueEnvelopeFieldTypes = runBindsTypedRow && !flowRebindsRunRowRoots(flow)
        ? schemaHint?.fieldTypes
        : undefined;

    // [#46073] Answered from what this process already judged; what is done with
    // an answer below runs on every registration.
    const judge = expressionJudge();
    const judgeTyped = schemaHint ? expressionJudge(schemaHint) : undefined;

    const check = (path: string, where: string, raw: unknown, useSchemaHint = true): void => {
        if (raw == null) return;
        // Fatal pass — syntax, brace-in-CEL, unknown-function (ADR-0032 §5).
        // Unchanged: matches the CLI build's fatal set exactly.
        const result = judge('predicate', raw as StoredExpression);
        for (const e of result.errors) {
            refuse(path, where, e.message, e.source, isBraceRuleCode(e.code));
        }
        // Advisory schema-aware pass — only when the source is syntactically
        // valid (else it would just re-report the fatal error). Everything it
        // finds (field-existence, tier-3 typo, tier-4 type mismatch) is LOGGED,
        // never thrown, so registration behaviour is strictly additive (#1928).
        if (advisory && useSchemaHint && result.errors.length === 0 && judgeTyped) {
            const schemaPass = judgeTyped('predicate', raw as StoredExpression);
            for (const issue of [...schemaPass.errors, ...schemaPass.warnings]) {
                // #6499's separately-argued 14th site — the OPPOSITE cause
                // of the thrown-text seams: no foreign thrown value is
                // involved; this message simply AUTHORED a second physical
                // line (`\n      source: …`) into a one-record-per-call
                // logger, and `issue.source` is the flow AUTHOR's
                // expression text, whose line count is theirs (CEL is
                // newline-tolerant). Same downstream damage as the family
                // (see `forgetSuspendedRun`'s catch, #6299), same fix
                // shape: the message stays one line (`issue.message`
                // embeds at most identifier names, which cannot carry
                // newlines), the source moves to the structured slot.
                //
                // #4632 verdict: FUNCTIONAL — stays `warn` BY CONTRACT:
                // #1928 defines this advisory schema pass as logged-never-
                // thrown and strictly additive to registration; a finding
                // here must not fail or alarm a flow that registers
                // cleanly.
                this.logger.warn(`[flow '${flowName}'] ${where}: ${issue.message}`, { source: issue.source });
            }
        }
    };

    /**
     * [#15662] The STRUCTURAL condition surfaces — `config.condition` on any
     * node and `edge.condition` — refused on SHAPE before anything tries to
     * read a source out of them.
     *
     * ⚠️ Not `predicateSlotRefusal`, the ledger arm's rule, and the
     * difference is measured rather than assumed: `FlowEdgeSchema.condition`
     * is `EvaluatedExpressionInputSchema` (#15807), whose string arm
     * transforms into `{ dialect: 'cel', source }`, so after
     * `FlowSchema.parse` EVERY authored edge condition is an envelope — the
     * ledger rule here would refuse every conditional edge in every flow.
     * An envelope written at a node's `config.condition` is likewise passed
     * through verbatim by the open `z.record` and evaluated correctly
     * (#4336). Both are legitimate; `structuralConditionRefusal` admits them
     * — an envelope carrying a string `source`, that is. Since #15807 an
     * `ast`-only envelope is NOT admitted on either slot: the edge schema
     * refuses it one step earlier at `FlowSchema.parse`, and on
     * `config.condition` (an open record, so no schema stands in front) this
     * pass is the producer-side gate, refusing what `evaluateCondition`
     * would otherwise read as an empty condition.
     *
     * What it refuses is the value that is neither text nor an expression.
     * `evaluateCondition` reads `expression?.source ?? ''` and the
     * empty-source arm answers `false` — "an unauthored branch must not
     * open", applied to a value that was authored — so `42` / `true` /
     * `['a']` registered clean and ran silently, on the same key the start
     * node's trigger gate is read from. Same severity as a malformed
     * predicate (this throws): the reject set of registration and the reject
     * set of evaluation must be one set.
     *
     * [#17322] SECOND gate, after the shape one and before the CEL one: the
     * source must be non-blank. `structuralConditionRefusal` admits every
     * string by design, so a whitespace-only `config.condition` passed here
     * and landed on `evaluateCondition`'s empty-source arm — a SILENT
     * `false`, i.e. a branch that never runs, forever, under a comment that
     * names that arm as being for an UNAUTHORED condition. `'   '` was
     * authored, and on a `start` node that key is the trigger gate. Since
     * #15807 the EDGE door refuses exactly this value at
     * `FlowSchema.parse`, and 带治理的一侧胜出,另一侧改绑: the node door,
     * which has no schema in front of it, aligns to the governed side HERE,
     * at the producer.
     */
    const evaluatedSourceRefusal = (raw: unknown): { message: string; source: string } | undefined => {
        // Reached only after `structuralConditionRefusal` cleared the value,
        // so `raw` is bare text or an envelope carrying a string `source`.
        const source = typeof raw === 'string' ? raw : (raw as { source?: unknown }).source;
        if (typeof source !== 'string') return undefined;
        // The rule and its sentence both come from the edge door's own
        // schema. Applied to the SOURCE rather than to the whole value on
        // purpose: the union would also refuse an envelope with no
        // `dialect` or a dialect outside its enum, both of which this slot
        // admits (`structuralConditionRefusal`'s docblock, and #4336) — and
        // refusing them would widen this narrowing past what was ruled.
        const verdict = EvaluatedExpressionInputSchema.safeParse(source);
        if (verdict.success) return undefined;
        return { message: verdict.error.issues[0]?.message ?? EVALUATED_EXPRESSION_SOURCE_REQUIRED, source };
    };

    const checkStructuralCondition = (path: string, where: string, raw: unknown): void => {
        if (raw == null) return;
        const shapeRefusal = structuralConditionRefusal(raw);
        if (shapeRefusal) {
            refuse(path, where, shapeRefusal.message, shapeRefusal.source, false);
            return;
        }
        const blankRefusal = evaluatedSourceRefusal(raw);
        if (blankRefusal) {
            refuse(path, where, blankRefusal.message, blankRefusal.source, false);
            return;
        }
        check(path, where, raw);
    };

    // [#28054] The flow's OWN text slots — `successMessage` / `errorMessage`,
    // rendered at the run's terminal exit — judged in the same two steps as a
    // node's text slots below, with the same judge and the same compile, so a
    // hole the engine would refuse to render stops the flow here.
    for (const slot of flowTextSlotSources(flow)) {
        // The label already names the key (`flow successMessage`), and a flow-level
        // slot's path IS that key, so no `at …` clause follows it (a node slot's
        // `at config.…` names a path its label does not).
        const slotWhere = slot.label;
        const tokenRefusal = textSlotTemplateRefusal(slot.source);
        if (tokenRefusal !== undefined) {
            refuse(slot.path, slotWhere, tokenRefusal, slot.source, textSlotRefusalIsSingleBrace(tokenRefusal));
            continue;
        }
        for (const e of judge('template', slot.source).errors) {
            refuse(slot.path, slotWhere, e.message, slot.source, isBraceRuleCode(e.code));
        }
    }

    // #4347 — every graph in the flow, not just the top-level arrays. An
    // ADR-0031 container keeps a whole sub-graph in its `config`, so
    // iterating `flow.nodes`/`flow.edges` checked PART of the flow while
    // reporting on all of it: the `{record.x}` brace-trap this pass exists
    // to catch registered in silence one level in, and the flow then failed
    // at run time with the loud diagnostic suppressed. `scope` names the
    // region so a nested finding says where it is.
    for (const graph of collectFlowGraphs(flow)) {
        const at = graph.scope ? `${graph.scope}: ` : '';
        for (const [index, node] of graph.nodes.entries()) {
            const nodePath = storedGraphMemberPath(graph, 'nodes', index);
            const cfg = (node.config ?? {}) as Record<string, unknown>;
            // start-node trigger gate + decision/branch predicates live in config.condition
            checkStructuralCondition(`${nodePath}.config.condition`, `${at}node '${node.id}' (${node.type}) condition`, cfg.condition);

            // [#19939] The value slots' OTHER form — a literal — refused where
            // it still spells the retired `{…}` template dialect (the C half
            // of #11182 ruling D). Every value the ledger's `value` role holds
            // is walked (`resolveFlowNodeValueSlots`, inside the judge), plus
            // the two legacy `assignment` shapes the executor still reads, so
            // neither shape is a way around the refusal. The executors refuse
            // the same set at run time — `parseNodeConfig` through
            // `FlowValueSlotSchema` on the CRUD nodes, the same call on the
            // `assignment` node — so a flow that registers is never refused
            // there, and vice versa.
            //
            // [#27968] The node is handed for its sibling blocks: a
            // `connector_action` node's `connectorConfig.input` is a value slot
            // the ledger roots in that block, located as `connectorConfig.…`.
            for (const refusal of flowNodeValueTemplateRefusals(node.type, node.config, node)) {
                refuse(
                    `${nodePath}.${refusal.block}.${refusal.path}`,
                    `${at}node '${node.id}' (${node.type}) ${refusal.label} at ${refusal.block}.${refusal.path}`,
                    refusal.message,
                    refusal.source,
                    // Every one is a retired `{…}` token in a value slot.
                    true,
                );
            }

            // [#22110] The TEXT slots (a notify `title` / `message`, a screen
            // `title` / `description`, an `end` `message`) render ADR-0032
            // §3's `{{ }}` holes. A single-brace token left from the 17.x
            // dialect is refused with its hole spelling (the spec's one
            // judge — the node contracts refuse the same set at parse), and
            // a slot carrying none is compiled as the template it is, so a
            // hole holding logic or an unknown formatter stops the flow here
            // instead of throwing at the node mid-run.
            for (const slot of flowNodeTextSlotSources(node.type, node.config)) {
                const slotPath = `${nodePath}.config.${slot.path}`;
                const slotWhere = `${at}node '${node.id}' (${node.type}) ${slot.label} at config.${slot.path}`;
                const tokenRefusal = textSlotTemplateRefusal(slot.source);
                if (tokenRefusal !== undefined) {
                    refuse(slotPath, slotWhere, tokenRefusal, slot.source, textSlotRefusalIsSingleBrace(tokenRefusal));
                    continue;
                }
                for (const e of judge('template', slot.source).errors) {
                    refuse(slotPath, slotWhere, e.message, slot.source, isBraceRuleCode(e.code));
                }
            }

            // Descriptor-declared expression slots (#4027). The ledger names them
            // per node type and carries the dialect each one takes, so a declared
            // key like `screen.fields[].visibleWhen` is checked as the bare CEL it
            // is — the traversal gap that let #3528 ship a `{var}` predicate.
            //
            // A `predicate` slot is checked as bare CEL, and a `value` slot's
            // envelope as a CEL value (#15137) — the two roles the ledger has
            // since #19939 retired the single-brace one with the `loop` / `map`
            // `collection` it recorded.
            //
            // [#27968] Handed the node, the ledger reaches a slot rooted in a
            // sibling block too — a `connector_action` node's
            // `connectorConfig.input` — and names the block it is in.
            for (const found of resolveFlowNodeExpressions(node.type, node.config, node)) {
                const slotPath = `${nodePath}.${found.block}.${found.path}`;
                const slotWhere =
                    `${at}node '${node.id}' (${node.type}) ${found.entry.label} at ${found.block}.${found.path}`;
                // [#15137] `value` slots — the ruled `assignment.assignments.*`
                // and, since #19938, `create_record` / `update_record`
                // `fields.*`. The resolver emits ONLY envelope-shaped objects
                // for this role (a plain string there is literal text, whose
                // `{token}` the value-slot judge above refuses, and every other
                // literal is data), so everything
                // that arrives here is an author saying "this is an
                // expression" and must be a valid one. Same severity as a
                // predicate — a malformed envelope stops the flow registering
                // — because the alternative is what these cards replaced: the
                // envelope stored verbatim (a variable `notify` rendered as
                // JSON, a record column holding the envelope object), with
                // nothing said at any layer.
                //
                // [#34451] Typed with the bound object's field types where the
                // run's `record` is that object's row (`valueEnvelopeFieldTypes`
                // above), so the date-text family reaches the envelope — the
                // same set `objectstack validate` refuses, less what its
                // write door alone adds (logged below). Thrown, in both
                // modes: the envelope faults on every run.
                if (found.entry.role === 'value') {
                    const envelopeRefusals = this.valueEnvelopeRefusals(found.value, valueEnvelopeFieldTypes);
                    // [#39107] Ruling 7340768551, option B: the write door
                    // (`objectstack validate`, the publish gate) refuses a
                    // date-text fault beside a macro over a date read
                    // (`flowValueEnvelopeWriteDoor`); a flow stored with one
                    // keeps loading, and that verdict is LOGGED here so the
                    // stored flows a later refusal would stop are counted.
                    // FUNCTIONAL — `warn`: the flow registers and runs as it
                    // did; the value faults on the rows it always faulted on.
                    if (advisory && valueEnvelopeFieldTypes && envelopeRefusals.length === 0) {
                        const atWrite = expressionJudge({
                            fieldTypes: valueEnvelopeFieldTypes, flowValueEnvelope: true, flowValueEnvelopeWriteDoor: true,
                        })('value', found.value as StoredExpression);
                        for (const e of atWrite.errors) {
                            const rewrite = TYPED_VALUE_ENVELOPE_CODES.has(e.code) ? ` ${SHARED_STEPS_REWRITE}` : '';
                            this.logger.warn(
                                `[flow '${flowName}'] ${slotWhere}: loaded as stored, but \`objectstack validate\` and a `
                                + `publish of this flow refuse this value: ${e.message}${rewrite}`,
                                { source: e.source, code: e.code },
                            );
                        }
                    }
                    for (const refusal of envelopeRefusals) {
                        // A shape refusal carries no code: of those, only an
                        // envelope naming a dialect other than `cel` is one the
                        // braces rule speaks to (a computed value is a CEL
                        // envelope); a missing or blank `source` is not.
                        const braces = refusal.code !== undefined
                            ? isBraceRuleCode(refusal.code)
                            : envelopeNamesNonCelDialect(found.value);
                        // [ruling 7023700548] The typed verdict names the rewrite.
                        const rewrite = refusal.code !== undefined && TYPED_VALUE_ENVELOPE_CODES.has(refusal.code)
                            ? ` ${SHARED_STEPS_REWRITE}`
                            : '';
                        refuse(slotPath, slotWhere, `${refusal.message}${rewrite}`, refusal.source, braces);
                    }
                    continue;
                }
                if (found.entry.role !== 'predicate') continue;
                // [#15572] A predicate slot is declared bare CEL TEXT
                // (`z.string()`), and until now a NON-string there was seen
                // by nobody: the resolver skipped it for "the schema pass"
                // to report, `validateNodeConfigKeys` exempts the schemaless
                // types that own two of these slots, and `evaluateCondition`
                // accepted the `{ dialect, source }` envelope regardless —
                // so a `decision` branch predicate written as an envelope
                // registered clean and only the evaluator ever read it.
                // Same severity as a malformed predicate (this throw): the
                // reject set of registration and the reject set of
                // evaluation must be one set, and the refusal itself is the
                // spec's, shared with `objectstack validate` so build and
                // author time cannot disagree about the shape.
                //
                // [#17493] The same call now refuses a BLANK string too: the
                // resolver emits it for this role, and `predicateSlotRefusal`
                // refuses it under the same sentence. ⚠️ For that value this
                // is the second line, not the first — `FlowSchema.parse`
                // (in `canonicalizeStoredFlow`, above) refuses it before
                // this pass runs, the same way it meets a blank
                // `edge.condition` before `checkStructuralCondition` does.
                const shapeRefusal = predicateSlotRefusal(found.value);
                if (shapeRefusal) {
                    refuse(slotPath, slotWhere, shapeRefusal.message, shapeRefusal.source, false);
                    continue;
                }
                // No schema hint: a screen's `visibleWhen` binds the screen's OWN
                // collected values, not the trigger record's fields, so the
                // field-existence pass would report every field name as unknown.
                check(slotPath, slotWhere, found.value, false);
            }
        }
        for (const [index, edge] of graph.edges.entries()) {
            checkStructuralCondition(
                `${storedGraphMemberPath(graph, 'edges', index)}.condition`,
                `${at}edge '${edge.id}' (${edge.source}→${edge.target}) condition`,
                edge.condition as unknown,
            );
        }
    }

    if (failures.length === 0) return undefined;
    const count = `Flow '${flowName}' has ${failures.length} invalid expression${failures.length > 1 ? 's' : ''}`;
    // [#35369] The braces rule is named only over a list that holds a refusal
    // it speaks to; any other list gets the neutral count header, each line
    // under it carrying its own reason.
    const header = braceRuleRefused
        ? `${count} (ADR-0032 §1a). ` +
            `Predicates — conditions and declared bare-CEL slots such as a screen field's \`visibleWhen\` — ` +
            `must not wrap references in \`{…}\` template braces, and neither may a value slot (a computed ` +
            `value is a CEL envelope, the list a \`loop\` or \`map\` iterates included):`
        : `${count}; each is refused for the reason given with it, and the flow does not register until ` +
            `every one is fixed:`;
    return { sites, message: `${header}\n${failures.join('\n')}` };
}

/**
 * Whether a text slot's refusal ({@link textSlotTemplateRefusal}) refuses a
 * single-brace `{…}` token. Its single-brace half always leads with
 * {@link TEXT_SLOT_TEMPLATE_REFUSAL} — the spec's published lead sentence —
 * and comes first when the text carries both; its other half, a `{{ }}` hole
 * over a `$` name the engine does not bind, is no brace refusal.
 */
function textSlotRefusalIsSingleBrace(refusal: string): boolean {
    return refusal.startsWith(TEXT_SLOT_TEMPLATE_REFUSAL);
}

/** Whether a value-role slot's envelope names a dialect other than `cel` — the dialect mismatch of a value slot. */
function envelopeNamesNonCelDialect(value: unknown): boolean {
    if (!value || typeof value !== 'object') return false;
    const dialect = (value as { dialect?: unknown }).dialect;
    return dialect !== undefined && dialect !== 'cel';
}

/**
 * The body of {@link FlowCatalogModule.detectCycles}; that method's docblock is
 * its contract. [#29025] The walk itself moved to `findUndeclaredFlowCycle`
 * (`@objectstack/metadata-core`), the judge the publish gate asks too: this
 * throws its sentence, unchanged.
 */
export function detectCycles(flow: FlowParsed): void {
    const cycle = findUndeclaredFlowCycle(flow);
    if (cycle) throw new Error(cycle.message);
}
