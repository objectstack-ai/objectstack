// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The RUNTIME authoring gate — the fourth door (#4463).
 *
 * ## What was open
 *
 * #4409/#4445 collected 26 author-time rules into one registry and made
 * `os validate`, `os build` and `os lint` run it by construction. All three are
 * CLI commands. Every runtime metadata write — Studio's designer, REST `/meta`
 * item CRUD, an MCP/AI agent authoring a flow — lands in
 * {@link ObjectStackProtocolImplementation.saveMetaItem}, which ran a per-type
 * Zod `safeParse` and stopped. None of the 26 rules ran there.
 *
 * The issue's measured example: a tenant saves an approval flow whose
 * `expression` approver is broken CEL (`record.owner ==`). `approver.value` is
 * a `z.string()`, so the schema is green; the row lands in `sys_metadata`,
 * `registerFlow` registers it, and the node fails at its entry the first time
 * the flow fires. `os lint` had rejected that exact body since #4409 — and a
 * Studio tenant has no `os lint`. `sys_metadata` overlay rows are not in the
 * CLI's config file at all, so there was no command they could have run.
 *
 * ## Shape (the #4463 ruling)
 *
 * ONE shared core, ONE runtime gate — not a gate per surface. This module is
 * that gate. It holds no rules: `@objectstack/lint/runtime` filters the same
 * `AUTHORING_RULES` array the CLI runs, and `authoring-rule-wiring.test.ts`
 * fails if this file ever names a rule itself.
 *
 * ## The four decisions it implements
 *
 * - **D1 — where the gate is.** `state: 'active'` only. A draft save is always
 *   let through: a draft is allowed to be half-finished, gating one would
 *   destroy the Studio editing loop, and a draft cannot execute. `active` IS
 *   the publish verb, the same verb `os build` gates.
 * - **D2 — shape mismatch.** The rules are `(stack) => findings`; a runtime
 *   write is one item. The core builds a per-write snapshot and evaluates
 *   differentially — see `runtime-gate.ts` in `@objectstack/lint`.
 * - **D3 — severity → HTTP.** Gating findings become the SAME 422
 *   `invalid_metadata`-shaped envelope the Zod failure already produces, so
 *   Studio needs no new protocol: `issues[]` with `rule` / `path` / `message` /
 *   `hint`. Advisory findings do not block (P2 puts them on the response).
 * - **D4 — escape hatch + migration.** The gate blocks NEW writes only; stored
 *   rows keep being read (the ADR-0087 asymmetry `applyConversionsToStoredItem`
 *   already proved right). `OS_ALLOW_UNLINTED_METADATA_WRITES=1` degrades the
 *   refusal to a loud log for a migration window.
 */

import {
    findingUserMessage,
    HELD_READ_UNSUPPORTED,
    runRuntimeAuthoringRules,
    type AuthoringFinding,
    type RuntimePackageScope,
    type RuntimeStackContext,
    type StoredObjectExtension,
} from '@objectstack/lint/runtime';
import { withHeldFlowVariableNames } from './flow-variable-names-held.js';
import { withHeldCredentialNames } from './credential-names-held.js';
import { findHeldReadGaps, judgesHeldReads } from './held-read-advisory.js';
// The ONE declaration of "which `config` key on which container node type holds
// a nested region" (#4401, `spec/src/automation/region-slots.ts`). Four passes
// already walk regions over this table — three in `spec`, one in `lint` — and
// the module's own header records why the WALKS stay separate while the TABLE
// is shared: they take different inputs and yield different units. The walk
// below is the fifth reader of the table and the second raw-record one; it is
// here rather than borrowed from `@objectstack/lint` because the runtime gate
// may only reach that package through its kernel-safe `/runtime` entry (the
// wiring guard's third invariant), and `walkFlowNodes` is not on it.
import { FLOW_REGION_SLOTS_BY_TYPE } from '@objectstack/spec/automation';
// [#20312] The ADR-0080 compiler itself — the function behind the CLI-only
// `validateJsxPages` rule, imported rather than re-implemented, so the save
// door and `os validate` judge a page's source with one compiler. Imported from
// its own package, never through `@objectstack/lint`: the wiring guard allows
// this file only the kernel-safe `/runtime` entry and no registry rule by name.
// The parser is pure (no dependencies, never executes the source), so it adds
// nothing the kernel boot path may not load (`runtime-lazy-deps.test.ts`).
import {
    compile as compileSduiSource,
    type CompileResult as SduiCompileResult,
    type Manifest as SduiManifest,
} from '@objectstack/sdui-parser';
import type { RuntimeAuthoringIssue } from '@objectstack/spec/api';
import { WEBHOOK_WITHOUT_TRIGGERS } from '@objectstack/spec/kernel';
import type { IObjectQLEngine } from '@objectstack/spec/contracts';
import { findHierarchyScopeGrants, type TenancyPosture } from '@objectstack/spec/security';
// [#21476] The ONE answer to "can this open public form take anonymous intake
// on this posture, and why not" — the same export both anonymous form doors and
// the administrator's read of the form call (`@objectstack/rest`), so the
// advisory below is raised exactly when the doors withhold the form, at the
// location and in the words the admin read uses.
import {
    anonymousFormIntakeSlug,
    anonymousFormIntakeUnavailability,
    anonymousFormIntakeUnavailableMessage,
    anonymousFormIntakeUnavailableRemedy,
    // [#29025] The one judge of an undeclared flow cycle (ADR-0044), the
    // function the engine's registration calls.
    findUndeclaredFlowCycle,
    // [ADR-0150 D3] The package an agent's batch skill drafts belong to.
    agentSkillPackageOf,
} from '@objectstack/metadata-core';
import { judgeOverWrite, objectsChangedByWrite, withFieldsServed, type FieldsServedAfterWrite } from './filter-judge-over-write.js';
import { objectBodyAsJudged } from './object-write-own-extensions.js';
import {
    EXTERNAL_OBJECT_ORGANIZATION_SCOPE_UNDECLARED,
    findExternalObjectScopeGaps,
    judgesExternalObjectScope,
} from './external-object-scope-gaps.js';
import { hierarchyScopeUserMessage } from './runtime-authoring-gate.user-text.js';

/**
 * The structured issue shape a 422 carries — D3's "reuse the Zod envelope".
 *
 * [#4717] Declared ONCE, in `packages/spec` as `RuntimeAuthoringIssueSchema`,
 * and re-exported here under the name this package has always used. It became a
 * spec declaration the moment D3's other half landed: the advisory findings ride
 * `SaveMetaItemResponseSchema.advisories`, which is a public wire contract, and
 * a hand-written interface next to a Zod schema for the same six keys is exactly
 * the two-dialect drift Prime Directive #1 exists to prevent. The name and the
 * import path callers use are unchanged.
 */
export type { RuntimeAuthoringIssue };

/**
 * The escape hatch (#4463 D4).
 *
 * `OS_ALLOW_*` per Prime Directive #9 — deliberately ungrouped and ugly,
 * because it is an opt-OUT of a check that ships ON. Existing `sys_metadata`
 * rows written before this gate existed may violate a rule; re-saving one
 * during a migration must not be impossible. Setting it makes the violation
 * TOLERATED, never invisible: every refusal it converts is logged in full.
 */
function unlintedWritesAllowed(): boolean {
    return typeof process !== 'undefined' && process.env?.OS_ALLOW_UNLINTED_METADATA_WRITES === '1';
}

/** One warn per `type|name|rule` per process — Studio republishes the same body a lot. */
const _advisoryWarned = new Set<string>();

// ─────────────────────────────────────────────────────────────────────────────
// #6285 — the publish refusal for an UNSTAMPED platform-level scheduled writer
// (#6155 Q2=A + Q3=A, maintainer 2026-08-07).
// ─────────────────────────────────────────────────────────────────────────────

/**
 * A schedule-triggered, platform-level flow creates records without declaring
 * which organization they belong to, on a deployment that walls organizations.
 *
 * ## The defect this refuses (#6155 / #5494 / hotcrm#698)
 *
 * `ScheduleTrigger` builds its `AutomationContext` as
 * `{ event: 'schedule', params: { jobId, flowName, schedule } }`
 * (`packages/triggers/trigger-schedule/src/schedule-trigger.ts`) — no
 * `tenantId`. PR #6153 closed the engine half of #5494 on the rule "stamp what
 * the engine KNOWS": a run whose trigger resolved an org carries it through and
 * the driver's tenant machinery fills `organization_id` on rows that omit it.
 * A schedule resolves none, so nothing fills anything, and the dominant
 * production shape of the whole issue — a nightly sweep, which fires on a
 * schedule and not by hand — still inserts rows with `organization_id` NULL.
 *
 * That is not a cosmetic NULL. A `(organization_id, …)` unique index does not
 * constrain across NULL and an org-scoped query does not see the row, so the
 * damage is duplicate and invisible records (hotcrm#698's duplicate numbering),
 * in a stored shape no later fix can retroactively repartition.
 *
 * ## Why the guardrail is here and not in `AUTHORING_RULES`
 *
 * Q3=A, quoted verbatim from the ruling:
 * 「Q3=A:护栏只落运行时发布门——给 `assertRuntimeAuthoringRules` →
 * `evaluateRuntimeAuthoringGate` 补两个缺失输入(写入 org 与 部署形态
 * `postureEnforcesWall(resolveTenancyPosture())`),CLI 纯函数侧 ⛔ 不判(构建机
 * env 是假信号)。」
 *
 * Both missing inputs are facts about the DEPLOYMENT, and the CLI runs on a
 * build machine: `os build`'s environment says nothing about the server the
 * artifact will be served from, so a shared rule would judge every
 * single-organization repository by whatever `OS_TENANCY_POSTURE` happened to
 * be exported in CI. `AUTHORING_RULES` is also structurally closed to a
 * runtime-only rule — `authoring-rule-wiring.test.ts` requires every
 * `runtime-publish` rule to also run on `os build` ("the two publish verbs must
 * not disagree"), which is exactly the disagreement Q3=A is choosing. So the
 * judgement lives at the gate, the gate stays a gate for the 26 shared rules,
 * and this file still names none of them.
 *
 * ## Why refusing is the right verb (Q2=A)
 *
 * The author-side answer already exists and needs no new key: `create_record`'s
 * `config.fields.organization_id`. #6153's fill-only stamping guarantees an
 * author-supplied value wins over any engine fill, so declaring it is both the
 * fix and the only fact source. Refusing at publish is what makes that
 * declaration *enforced* rather than advertised (Prime Directive #10) — and it
 * is the containment candidate #6155's own triage costed as the cheap one.
 */
export const PLATFORM_SCHEDULE_CREATE_RECORD_ORG_MISSING =
    'platform-schedule-create-record-org-missing';

/** The organization column an author declares on a `create_record` node's `fields`. */
const ORGANIZATION_FIELD = 'organization_id';

type AnyRec = Record<string, unknown>;

const isRec = (v: unknown): v is AnyRec => !!v && typeof v === 'object' && !Array.isArray(v);

/** A node's diagnostic name: `label` → `id` → `#index`, as the lint walk spells it. */
function nodeLabel(node: AnyRec, index: number): string {
    const label = typeof node.label === 'string' && node.label ? node.label : undefined;
    const id = typeof node.id === 'string' && node.id ? node.id : undefined;
    return label ?? id ?? `#${index}`;
}

/**
 * Every node of a flow, including those nested in `try_catch` / `loop` /
 * `parallel` regions, each with the config path a finding must land on.
 *
 * Nesting is the common case rather than the exotic one here: a sweep that
 * creates a record per matched row keeps its `create_record` inside a `loop`
 * body, so a walk over `flow.nodes` alone would be blind to precisely the shape
 * this rule exists for — the #4380 defect, re-committed. Region slots come from
 * the shared spec table; the depth cap is the same cheap promise
 * `walkFlowNodes` makes (regions are a tree, so this is not a cycle guard).
 */
function walkNodes(
    flow: AnyRec,
    flowPath: string,
): Array<{ node: AnyRec; path: string; index: number }> {
    const out: Array<{ node: AnyRec; path: string; index: number }> = [];
    const visit = (nodes: unknown, basePath: string, depth: number): void => {
        if (!Array.isArray(nodes) || depth > 16) return;
        nodes.forEach((raw, index) => {
            if (!isRec(raw)) return;
            const path = `${basePath}[${index}]`;
            out.push({ node: raw, path, index });
            const type = typeof raw.type === 'string' ? raw.type : undefined;
            const slots = type ? FLOW_REGION_SLOTS_BY_TYPE.get(type) : undefined;
            if (!slots || !isRec(raw.config)) return;
            for (const slot of slots) {
                const value = raw.config[slot.key];
                if (slot.arity === 'many') {
                    if (!Array.isArray(value)) continue;
                    value.forEach((branch, b) => {
                        if (!isRec(branch)) return;
                        visit(branch.nodes, `${path}.config.${slot.key}[${b}].nodes`, depth + 1);
                    });
                    continue;
                }
                if (!isRec(value)) continue;
                visit(value.nodes, `${path}.config.${slot.key}.nodes`, depth + 1);
            }
        });
    };
    visit(flow.nodes, `${flowPath}.nodes`, 0);
    return out;
}

/**
 * [#35143] Does this flow body call another flow by name: a `subflow` or
 * `map` node, at any depth, whose `config.flowName` is a non-empty string
 * other than the flow's own name? The question the publish gate asks before
 * it reads the deployment's flow names, so a flow with no such call pays no
 * read for them (`validateFlowSubflowTargets` judges nothing else).
 */
export function flowCallsAnotherFlow(body: unknown, ownName: string): boolean {
    if (!isRec(body)) return false;
    return walkNodes(body, 'flows[0]').some(({ node }) => {
        if (node.type !== 'subflow' && node.type !== 'map') return false;
        const called = isRec(node.config) ? node.config.flowName : undefined;
        return typeof called === 'string' && called.trim() !== '' && called.trim() !== ownName;
    });
}

/**
 * Does this flow bind to the SCHEDULE trigger?
 *
 * Mirrors `ExtensionsModule.resolveTriggerBinding`
 * (`packages/services/service-automation/src/engine-extensions.ts`) branch for branch,
 * INCLUDING its precedence — a start node carrying `timeRelative` binds to the
 * `time_relative` trigger even though it also carries a `schedule` cadence, and
 * a `record-*` `triggerType` binds to record-change whatever else it declares.
 * Reproducing the precedence is what keeps the refusal aimed at the flows that
 * actually reach `ScheduleTrigger`; a looser "has a schedule anywhere" reading
 * would refuse time-relative sweeps, which resolve a record (and therefore an
 * org) per launch and are a different question entirely.
 */
function bindsToScheduleTrigger(flow: AnyRec): boolean {
    const nodes = Array.isArray(flow.nodes) ? flow.nodes : [];
    const startNode = nodes.find((n): n is AnyRec => isRec(n) && n.type === 'start');
    const config = isRec(startNode?.config) ? startNode.config : {};
    const triggerType = config.triggerType;

    if (typeof triggerType === 'string' && triggerType.startsWith('record-')) return false;
    if (
        Array.isArray(triggerType)
        && triggerType.some((t) => typeof t === 'string' && t.startsWith('record-'))
    ) return false;
    if (isRec(config.timeRelative)) return false;

    return config.schedule != null || flow.type === 'schedule';
}

/**
 * Has the author declared an organization for this `create_record` node?
 *
 * Reads the ONE canonical key — `config.fields.organization_id`. No `??` alias
 * chain (Prime Directive #12): `CreateRecordConfigSchema` is a `strictObject`
 * that names `fieldValues` as a rejected spelling, and the schema gate runs
 * BEFORE this one in `saveMetaItem`, so a body reaching here spells `fields`.
 *
 * A key present with `null` / `undefined` / whitespace does NOT count. The
 * author-facing promise is a *declaration* of ownership, and the engine's
 * fill-only stamping treats an absent value as "fill it" — so accepting an
 * empty one would let the refusal be silenced by writing the key and nothing
 * else, which is the "declared ≠ enforced" shape this gate exists to close.
 * Any non-empty value passes, template tokens included: `{record.org_id}` is a
 * real answer, resolved at run time by the same interpolation every other field
 * value goes through.
 */
function declaresOrganization(config: AnyRec): boolean {
    const fields = config.fields;
    if (!isRec(fields)) return false;
    if (!Object.prototype.hasOwnProperty.call(fields, ORGANIZATION_FIELD)) return false;
    const value = fields[ORGANIZATION_FIELD];
    if (value === null || value === undefined) return false;
    if (typeof value === 'string' && value.trim() === '') return false;
    return true;
}

/**
 * Judge one about-to-be-published body for the #6285 refusal combination, and
 * return one issue per offending `create_record` node.
 *
 * PURE — the two deployment facts arrive as arguments (Q3=A). It reads no
 * `process.env`, which is what lets a test drive both postures without mutating
 * the process, and what keeps the "is this a walled deployment?" question
 * answered by ONE authority (`postureEnforcesWall(resolveTenancyPosture())`,
 * ADR-0105 D1) rather than re-derived here.
 *
 * All four limbs must hold; each one's negation is a legitimate publish:
 *
 * | limb | negation passes because |
 * |------|-------------------------|
 * | walled posture | `single` has no organization partition to land outside of |
 * | schedule binding | every other trigger resolves a user or a record, so #6153 stamps |
 * | has `create_record` | nothing is born, so nothing is born unpartitioned |
 * | no `fields.organization_id` | the author answered the question |
 *
 * [ADR-0131 D6] Every write is platform-level now — the protocol refuses an
 * organization-scoped one — so the former fifth limb ("an org-scoped row
 * already carries its organization") always holds and is gone.
 */
export function findPlatformScheduleOrgGaps(args: {
    /** Singular metadata type of the item being written. */
    type: string;
    /** Metadata name, for the diagnostic `where`. */
    name: string;
    /** The body as it will be persisted. */
    body: unknown;
    /** `postureEnforcesWall(resolveTenancyPosture())`, read by the caller. */
    orgWallEnforced: boolean;
}): RuntimeAuthoringIssue[] {
    if (!args.orgWallEnforced) return [];
    if (args.type !== 'flow') return [];
    if (!isRec(args.body)) return [];

    const flow = args.body;
    if (!bindsToScheduleTrigger(flow)) return [];

    const flowName = typeof flow.name === 'string' && flow.name ? flow.name : args.name;
    const issues: RuntimeAuthoringIssue[] = [];

    for (const { node, path, index } of walkNodes(flow, 'flows[0]')) {
        if (node.type !== 'create_record') continue;
        const config = isRec(node.config) ? node.config : {};
        if (declaresOrganization(config)) continue;
        const objectName = typeof config.objectName === 'string' ? config.objectName : 'the target object';
        issues.push({
            severity: 'error',
            rule: PLATFORM_SCHEDULE_CREATE_RECORD_ORG_MISSING,
            where: `flow "${flowName}" · node "${nodeLabel(node, index)}"`,
            path: `${path}.config.fields.${ORGANIZATION_FIELD}`,
            message:
                `this platform-level schedule flow creates '${objectName}' records without declaring `
                + `'${ORGANIZATION_FIELD}', and this deployment walls organizations — a schedule trigger `
                + `carries no organization, so every row it creates is born with ${ORGANIZATION_FIELD} NULL, `
                + `outside every organization partition.`,
            hint:
                `Declare the owning organization on this node: `
                + `config.fields.${ORGANIZATION_FIELD}. An author-supplied value always wins over the `
                + `engine's fill, and the engine fills only an organization the run resolved — so this is `
                + `the one place the answer can come from for a `
                + `scheduled run. A NULL ${ORGANIZATION_FIELD} is not merely untidy: an `
                + `(${ORGANIZATION_FIELD}, …) unique index does not constrain across NULL and org-scoped `
                + `queries never see the row. Alternatively, give it a trigger that `
                + `resolves one.`,
        });
    }

    return issues;
}

// ─────────────────────────────────────────────────────────────────────────────
// #21476 — the save/publish advisory for an open public form this deployment's
// posture cannot take anonymous intake for.
// ─────────────────────────────────────────────────────────────────────────────

/**
 * A `view` opens a form to anonymous intake, and on this deployment's posture
 * the object it submits into cannot take an anonymous submission.
 *
 * ## What the author is told, and why on this channel
 *
 * An anonymous submission carries no organization, and on a walled posture the
 * engine refuses an insert without one into an object walled by an organization
 * column. So both anonymous form doors withhold such a form (they answer it as
 * a withdrawn form), and the administrator's read of the view states why. This
 * is the third reader of the same answer: the author who SAVES or PUBLISHES the
 * form is told on the response the write earns, before any visitor meets the
 * not-found. One predicate, `anonymousFormIntakeUnavailability`
 * (`@objectstack/metadata-core`), decides for all three, and the advisory's
 * `message` is the admin read's reason byte for byte.
 *
 * ## Why a warning, never a refusal
 *
 * The write is legitimate: the form is valid metadata, and it becomes servable
 * the moment the posture or the object's tenancy changes. Refusing it would
 * make a deployment fact block an authoring act — the triage ruling asks for
 * the reason to be stated, located and named, and nothing more.
 *
 * ## Why it is gate-local, beside the #6285 rule
 *
 * Its input is a fact about the DEPLOYMENT (the posture in force), which a
 * build machine cannot know, so `AUTHORING_RULES` must not judge it — the
 * reason {@link findPlatformScheduleOrgGaps} lives here (#6155 Q3=A).
 */
export const PUBLIC_FORM_INTAKE_UNAVAILABLE = 'public-form-intake-unavailable';

/**
 * Judge one about-to-be-published `form` body: one `warning` when it is an
 * open public form whose object cannot take anonymous intake on
 * `tenancyPostureInForce`.
 *
 * PURE — the posture arrives as an argument and the object schemas come from
 * the resolution universe the gate already holds (`objects`, the live universe
 * plus this batch's pending drafts). It reads no service, no store and no
 * environment.
 *
 * The location is the form's `sharing` under the write's own root: a `form`
 * write is the sole member of its snapshot collection, so `forms[0]` IS this
 * write (`RuntimeAuthoringIssue.path`).
 *
 * [ADR-0159 D7] Only a `form` write is judged. From protocol 19 a `view` holds
 * lists only, and a `view` body that holds a form is refused at the spec parse
 * the save door runs before this gate, so no `view` write reaches here with a
 * form to judge.
 */
export function findPublicFormIntakeGaps(args: {
    /** Singular metadata type of the item being written. */
    type: string;
    /** Metadata name, for the diagnostic `where`. */
    name: string;
    /** The body as it will be persisted. */
    body: unknown;
    /** The object declarations a form's target resolves against. */
    objects: readonly unknown[];
    /** The tenancy posture IN FORCE (`anonymousFormIntakePosture`); absent = no tenancy service. */
    tenancyPostureInForce?: TenancyPosture;
}): RuntimeAuthoringIssue[] {
    if (!isRec(args.body)) return [];
    // [ADR-0159 D6 rule 9] The form itself is its one candidate, at `forms[0]`.
    if (args.type !== 'form') return [];
    const form = args.body;
    const slug = anonymousFormIntakeSlug(form.sharing);
    const object = typeof form.object === 'string' && form.object ? form.object : undefined;
    if (slug === null || object === undefined) return [];
    const unavailable = anonymousFormIntakeUnavailability(
        object,
        args.tenancyPostureInForce,
        (): unknown => args.objects.find((o) => isRec(o) && o.name === object),
    );
    if (!unavailable) return [];
    const formName = typeof form.name === 'string' && form.name ? form.name : args.name;
    return [{
        severity: 'warning',
        rule: PUBLIC_FORM_INTAKE_UNAVAILABLE,
        where: `form "${formName}" · public form "/forms/${slug}"`,
        path: 'forms[0].sharing',
        message: anonymousFormIntakeUnavailableMessage(slug, unavailable),
        hint: anonymousFormIntakeUnavailableRemedy(unavailable),
    }];
}

// ─────────────────────────────────────────────────────────────────────────────
// #28448 — a tenant's copy of a packaged validation rule that changes what the
// package owns.
// ─────────────────────────────────────────────────────────────────────────────

/**
 * The rule id of the finding below. Refused on publish, inside the gate's one
 * 422 `INVALID_METADATA` envelope.
 *
 * [ADR-0029 D9.2a, 2026-10-30 note; ruling of record 6524229156, letter C′;
 * ruling of record 6545641964, letter B] A validation rule's identity within an
 * object is its `name`. A tenant's copy of a rule a code layer ships (the
 * packaged owner's or an extension's) may change its `message` and `active`;
 * its condition, its `type` and every other key belong to the package. The
 * registry fold already runs the package's rule and reports such a copy at load
 * (`validation_rule_copy_changed`), never refusing it there, so an upgrade never
 * fails on stored data. This is the other half: the save door refuses the copy
 * when the admin writes it, with the prescription.
 *
 * ## Why it is gate-local
 *
 * Its input is a fact about the DEPLOYMENT: which rules the code packages
 * registered here ship, by name. A build machine cannot know what a tenant's
 * copy is a copy of, so `AUTHORING_RULES` must not judge it — the reason the
 * #6285 and #26188 rules live here. The judgement itself is the registry's
 * (`SchemaRegistry.tenantRuleCopyRefusal`), against the rules the served object
 * enforces, as its load report judges, so the save and the load judge one way;
 * a rule name only a switched-off package ships stays reserved for it and is
 * judged against that package's rule (ruling of record 7302979086, letter B).
 * The host asks it and hands the verdict in ({@link PackagedRuleCopyRefusal}),
 * and this function stays pure.
 */
export const VALIDATION_RULE_COPY_CHANGED = 'validation-rule-copy-changed';

/** The prescription ruling C′ names, word for word. */
const VALIDATION_RULE_COPY_PRESCRIPTION =
    'To change the condition, add a rule under a new name, or change it in the package.';

/**
 * The registry's verdict on a tenant `object` body's rule copies, as the host
 * reads it from `SchemaRegistry.tenantRuleCopyRefusal`: the first copy that
 * changes a key the package owns, the keys it changes (`type` first) and the
 * registry's sentence. `null` when every copy changes at most `message` and
 * `active`, or no code layer ships a rule of any name the body carries.
 */
export interface PackagedRuleCopyRefusal {
    ruleName: string;
    changedKeys: readonly string[];
    message: string;
}

/**
 * Judge one about-to-be-published `object` body against the registry's verdict
 * on its rule copies: one `error` finding when the verdict refuses, located at
 * the copy's first changed key.
 *
 * PURE — the verdict arrives as an argument. Absent (a host whose engine has no
 * registry predicate, such as the CLI) nothing is judged.
 */
export function findPackagedRuleCopyGaps(args: {
    type: string;
    name: string;
    body: unknown;
    packagedRuleCopyRefusal?: PackagedRuleCopyRefusal | null;
}): RuntimeAuthoringIssue[] {
    if (args.type !== 'object' || !args.packagedRuleCopyRefusal) return [];
    const { ruleName, changedKeys, message } = args.packagedRuleCopyRefusal;
    const rules = isRec(args.body) && Array.isArray(args.body.validations) ? args.body.validations : [];
    const index = rules.findIndex((rule) => isRec(rule) && rule.name === ruleName);
    const rulePath = index >= 0 ? `validations[${index}]` : 'validations';
    return [{
        severity: 'error',
        rule: VALIDATION_RULE_COPY_CHANGED,
        where: `object "${args.name}" · validation rule "${ruleName}"`,
        path: changedKeys.length > 0 && index >= 0 ? `${rulePath}.${changedKeys[0]}` : rulePath,
        message,
        hint: VALIDATION_RULE_COPY_PRESCRIPTION,
    }];
}

// ─────────────────────────────────────────────────────────────────────────────
// #29025 — a flow whose top-level graph has a cycle not declared `back`.
// ─────────────────────────────────────────────────────────────────────────────

/**
 * The rule id of the finding below: the automation engine refuses to register
 * a flow whose graph, minus its `type: 'back'` edges, has a cycle (ADR-0044).
 *
 * ## The defect this closes
 *
 * The engine's refusal ran at registration only. A loop flow whose closing
 * edge was not typed `back` read `valid: true` as a draft, published through
 * the per-item and the package doors, and was then refused registration, so
 * the flow never ran and only the boot log said why.
 *
 * ## Why it is gate-local
 *
 * Unlike its neighbours, its input is not a deployment fact. The judge is
 * shared rather than restated: {@link findUndeclaredFlowCycle}
 * (`@objectstack/metadata-core`), the function the engine's registration
 * calls, so the gate refuses exactly the graphs the engine refuses, in the
 * engine's words. `AUTHORING_RULES` (`@objectstack/lint`) cannot reach that
 * judge without a new package edge, so the rule joins the gate's own set; the
 * build verbs' copy of the question is a separate seam.
 */
export const FLOW_UNDECLARED_CYCLE = 'flow-undeclared-cycle';

/**
 * Judge one about-to-be-published `flow` body for an undeclared cycle in its
 * top-level graph: one `error` finding, located on the cycle-closing edge.
 *
 * PURE. Reads the body's own `nodes` and `edges`, member by member: a member
 * the schema would refuse is the schema's to report, so it takes no part here.
 */
export function findFlowCycleGaps(args: { type: string; name: string; body: unknown }): RuntimeAuthoringIssue[] {
    if (args.type !== 'flow' || !isRec(args.body)) return [];
    const flow = args.body;
    const nodes = (Array.isArray(flow.nodes) ? flow.nodes : [])
        .filter((n): n is AnyRec & { id: string } => isRec(n) && typeof n.id === 'string');
    const rawEdges: unknown[] = Array.isArray(flow.edges) ? flow.edges : [];
    // One entry per body edge, so the closing edge's index is the body's own;
    // a member with no string endpoints is set aside as the judge sets aside a
    // `back` edge (the schema refuses it, and says where).
    const edges = rawEdges.map((e) =>
        isRec(e) && typeof e.source === 'string' && typeof e.target === 'string'
            ? { source: e.source, target: e.target, ...(typeof e.type === 'string' ? { type: e.type } : {}) }
            : { source: '', target: '', type: 'back' });
    const cycle = findUndeclaredFlowCycle({ nodes, edges });
    if (!cycle) return [];
    const flowName = typeof flow.name === 'string' && flow.name ? flow.name : args.name;
    const closing = rawEdges[cycle.closingEdgeIndex];
    const edgeName = isRec(closing) && typeof closing.id === 'string' && closing.id
        ? closing.id
        : `#${cycle.closingEdgeIndex}`;
    const from = cycle.path[cycle.path.length - 2];
    const to = cycle.path[cycle.path.length - 1];
    return [{
        severity: 'error',
        rule: FLOW_UNDECLARED_CYCLE,
        where: `flow "${flowName}" · edge "${edgeName}"`,
        path: `flows[0].edges[${cycle.closingEdgeIndex}]`,
        message: cycle.message,
        hint:
            `If the loop is intended, set type: 'back' on the edge ${from} → ${to}; otherwise remove or `
            + `redirect it. The automation engine registers a flow only when its graph minus the back edges `
            + `has no cycle, so this flow would publish and never run.`,
    }];
}

// ─────────────────────────────────────────────────────────────────────────────
// #26188 — a HIERARCHY scope on a runtime with no hierarchy resolver.
// ─────────────────────────────────────────────────────────────────────────────

/**
 * The rule id of the finding below. Refused on publish (inside the gate's one
 * 422 `INVALID_METADATA` envelope), a `warning` advisory on a draft save.
 *
 * ## The defect this closes
 *
 * `own_and_reports` / `unit` / `unit_and_below` are enforced only through a
 * hierarchy resolver (the `hierarchy-scope-resolver` service, ADR-0057), which
 * `@objectstack/plugin-sharing` brings. A runtime without one enforces them as
 * owner-only. So
 * a permission set granting one of them on such a runtime is metadata that says
 * one thing while the runtime does another — the inert declaration ADR-0078
 * forbids and ADR-0049 calls worse than absent. A runtime save accepted it
 * with no word.
 *
 * ## Why it is gate-local, and why a draft hears it too
 *
 * Its input is a fact about the DEPLOYMENT (is a resolver mounted?), which a
 * build machine cannot know — the reason the #6285 and #21476 rules live here.
 * D1 still holds: no rule gates a draft. But a draft is where the author is
 * editing, so it carries the same finding as a `warning` on the 2xx, and the
 * refusal waits for the publish, the verb that would make the grant live.
 *
 * The scope list and the opening sentence are `@objectstack/spec`'s
 * {@link findHierarchyScopeGrants}, the ones the adjustment door reads too.
 */
export const HIERARCHY_SCOPE_CAPABILITY_REQUIRED = 'hierarchy-scope-capability-required';

/** The kernel service a hierarchy resolver registers under (ADR-0057). */
export const HIERARCHY_SCOPE_RESOLVER_SERVICE = 'hierarchy-scope-resolver' as const;

/**
 * The sentence a door refuses (or warns on) an unenforceable hierarchy scope
 * with: `finding` is {@link findHierarchyScopeGrants}'s, and what follows says
 * why the runtime cannot enforce it. One text for every door that judges the
 * rule — this gate on a permission set's save and publish, and the
 * permission-set adjustment door (`@objectstack/runtime`) on a changed cell —
 * each appending its own remedy.
 */
export function hierarchyScopeUnenforcedSentence(finding: string): string {
    return `${finding}. No hierarchy resolver is mounted on this runtime (@objectstack/plugin-sharing ` +
        `brings one), so this grant would be enforced as 'own' (owner-only).`;
}

/**
 * Judge one permission-set body: one finding per grant whose `readScope` or
 * `writeScope` is a hierarchy depth, when `hierarchyResolverMounted` is
 * `false`. `error` on an `active` write, `warning` on a draft; the message and
 * hint are the same on both.
 *
 * `userMessage` is the same finding for the person who wrote the set, in the
 * request's language (`runtime-authoring-gate.user-text.ts`). It names the set
 * and the object by label, else by API name; a draft reads no objects, so
 * there the object is named by API name.
 *
 * PURE — resolver presence arrives as an argument. Absent (a host with no
 * service registry, such as the CLI) nothing is judged.
 */
export function findHierarchyScopeCapabilityGaps(args: {
    /** Singular metadata type of the item being written. */
    type: string;
    /** Metadata name, used when the body carries none. */
    name: string;
    state: 'draft' | 'active';
    body: unknown;
    /** Is a hierarchy resolver mounted on this runtime? Absent = unknown, nothing judged. */
    hierarchyResolverMounted?: boolean;
    /** The objects the write is judged against, read for their labels only. */
    objects?: readonly unknown[];
    /** The locales `userMessage` is composed in, in ladder order. Absent = `en`. */
    userTextLocales?: readonly (string | undefined)[];
}): RuntimeAuthoringIssue[] {
    if (args.type !== 'permission' || args.hierarchyResolverMounted !== false || !isRec(args.body)) return [];
    const body = args.body;
    const setName = typeof body.name === 'string' && body.name ? body.name : args.name;
    const labelOf = (doc: unknown, fallback: string): string =>
        isRec(doc) && typeof doc.label === 'string' && doc.label.trim() !== '' ? doc.label : fallback;
    return findHierarchyScopeGrants([{ ...body, name: setName }]).map((g) => ({
        severity: args.state === 'active' ? 'error' : 'warning',
        rule: HIERARCHY_SCOPE_CAPABILITY_REQUIRED,
        where: `permission set "${setName}" · object "${g.object}"`,
        path: `permissions.${setName}.objects.${g.object}.${g.key}`,
        message: hierarchyScopeUnenforcedSentence(g.finding),
        hint:
            `Set ${g.key} to 'own' or 'org', or publish this permission set on a runtime that mounts a ` +
            `hierarchy resolver (@objectstack/plugin-sharing).`,
        userMessage: hierarchyScopeUserMessage({
            permissionSet: labelOf(body, setName),
            object: labelOf(args.objects?.find((o) => isRec(o) && o.name === g.object), g.object),
            key: g.key,
            scope: g.scope,
        }, args.userTextLocales ?? []),
    }));
}

// ─────────────────────────────────────────────────────────────────────────────
// #10377 — the batch's OWN pending drafts are part of the closure it is judged
// against.
// ─────────────────────────────────────────────────────────────────────────────

/**
 * The declarations a package is publishing IN THIS BATCH, keyed exactly like
 * the live resolution context they join.
 *
 * ## The defect this exists for
 *
 * The gate's context collections are read off `engine.registry` — the LIVE
 * universe. A draft is deliberately not in that registry (the write-through
 * runs on `mode: 'publish'`), and the batch door's own promotions do not put
 * it there either: `applyRegistryWriteThrough` runs in Phase 2, AFTER the
 * Phase-1 transaction that gates and promotes every draft. So while a batch is
 * being judged, NO sibling of the batch exists in any collection — measured
 * 2026-08-21 on a cloud rig as `[widget-dataset-unknown] dataset
 * "shyx_customer_ds" does not resolve`, with the dataset sitting in the very
 * same batch. A package shipping a dashboard together with its dataset could
 * never publish, and no intra-batch ordering could help, because the registry
 * is not written until the whole transaction has committed.
 *
 * ## Why the type is `RuntimeStackContext` rather than a new shape
 *
 * It is the SAME set of collections, resolved from a second source. Reusing
 * the declaration is what stops the two from drifting when #8309's "widening
 * the snapshot is a one-key edit" note is next acted on: a key added there
 * arrives here typed, and {@link CLOSURE_CONTEXT_KEY_BY_TYPE} below is the
 * only thing that then needs a decision.
 *
 * ## `objectExtensions` — the one key that is NOT a context collection
 *
 * [#33152] The batch's `object_extension` drafts. They join no collection of
 * their own: the live `objects` the gate reads are already SERVED (the
 * registry folds every published extension onto its target), so a pending
 * extension is folded onto its target in `objects` the same way
 * ({@link foldPendingObjectExtensions}). Without it a formula or a hop into a
 * field a sibling extension draft adds read as `unknown field`, and the whole
 * batch rolled back, while `os build` accepted the same package.
 */
export type RuntimePendingDeclarations = RuntimeStackContext & {
    objectExtensions?: readonly unknown[];
    /**
     * [#38649] The batch's `app` drafts, collected only for a batch carrying a
     * `translation` draft. Not a context collection either: they join the
     * served apps a TRANSLATION write is judged against (`servedApps`), so a
     * package publishing an app beside the translation of its navigation is
     * judged against the app it publishes.
     */
    apps?: readonly unknown[];
    /**
     * [ADR-0109 M2 publish half, ruled A′ on objectstack#40552] The batch's
     * `action` drafts, collected only for a batch carrying a `tool` draft. Not
     * a context collection: they join the written package's targets a TOOL
     * write is judged against (`toolRecordReach`), so a package publishing an
     * action beside the tool record that binds it resolves its own sibling.
     */
    actions?: readonly unknown[];
    /**
     * [ADR-0164 D1, point 1] The batch's `skill` drafts, collected only for a
     * batch carrying an `agent` draft. Not a context collection: they join
     * the skills an AGENT write is judged against (`agentSkills`), so a
     * package publishing a skill beside the agent that names it resolves its
     * own sibling.
     */
    skills?: readonly unknown[];
    /**
     * The batch's `position` drafts, collected only for a batch carrying a
     * `flow` or a `permission` draft. Not a context collection: they join the
     * served positions those writes read (`servedPositions`), so a package
     * publishing an approval beside the position it names is judged against the
     * sets that position gives.
     */
    positions?: readonly unknown[];
    /**
     * [#46730] The names of objects an install or copy writes in the same
     * request, one at a time, as its door plans them (`plannedObjectNames`,
     * `protocol-door-requests.ts`). Not a context collection: a name carries no
     * body, so it joins only the names an object or extension field may point
     * at. A publish batch states its drafts in `objects` instead.
     */
    objectNames?: readonly string[];
};

/** The batch's drafts alone: every key of {@link RuntimePendingDeclarations} that holds item bodies. */
export type RuntimePendingDrafts = Omit<RuntimePendingDeclarations, 'objectNames'>;

/**
 * Which context collection a pending draft of a given metadata type joins.
 *
 * The `satisfies` clause is the drift guard, not decoration: rename a key of
 * `RuntimeStackContext` in `@objectstack/lint` and this table stops compiling,
 * instead of silently routing a collection nowhere — the #4449
 * wired-onto-nothing shape that `TYPE_TO_STACK_KEY`'s own `seed: 'data'` note
 * records paying for.
 *
 * Every metadata type NOT listed here contributes nothing to the closure, and
 * that is the correct answer rather than a gap: a collection is carried
 * because some rule RESOLVES REFERENCES INTO IT, and only these are read that
 * way (`RuntimeStackContext`'s own docblock records the measurement).
 *
 * [#13216 / #17063] `page` WAS the fifth row, added for `validateViewPageRefs`
 * so that a package shipping a custom page together with the object view that
 * mounted it did not report its own sibling as unresolved. That rule and the
 * `type: 'page'` view mount it resolved were retired under ADR-0049
 * enforce-or-remove, `RuntimeStackContext.pages` went with them, and this row
 * went with that — the drift guard below is what made the third edit
 * unforgettable rather than remembered.
 */
export const CLOSURE_CONTEXT_KEY_BY_TYPE = {
    object: 'objects',
    permission: 'permissions',
    book: 'books',
    dataset: 'datasets',
    // [#32666] A batch's flow drafts are collected so an OBJECT write in the
    // same batch is judged against the flows the batch leaves live: a live flow
    // the batch redrafts is the draft's own write to answer for, against this
    // batch's objects ({@link objectWriteFlowSubjects}). They are not folded in
    // as subjects themselves. A FLOW write reads only their names, so a flow
    // the batch publishes, or the same package install writes, resolves as a
    // subflow target ({@link withPendingFlowNames}).
    flow: 'flows',
    // [#41954] A batch's hook drafts, read for the same subtraction on an
    // OBJECT write of the same batch ({@link objectWriteHookSubjects}) and for
    // nothing else; never folded in as subjects themselves.
    hook: 'hooks',
    // [#33152] A batch's extension drafts, folded onto their targets in
    // `objects` ({@link foldPendingObjectExtensions}), never a context
    // collection of their own (see {@link RuntimePendingDeclarations}).
    object_extension: 'objectExtensions',
    // [#38649] A batch's app drafts, joined into the served apps a translation
    // write of the same batch is judged against, never a context collection
    // (see {@link RuntimePendingDeclarations}).
    app: 'apps',
    // [ADR-0109 M2 publish half] A batch's action drafts, joined into the
    // written package's targets a tool write of the same batch is judged
    // against, never a context collection (see {@link RuntimePendingDeclarations}).
    action: 'actions',
    // [ADR-0164 D1] A batch's skill drafts, joined into the skills an agent
    // write of the same batch is judged against, never a context collection
    // (see {@link RuntimePendingDeclarations}).
    skill: 'skills',
    // A batch's position drafts, joined into the served positions a flow or a
    // permission-set write of the same batch reads, never a context collection
    // (see {@link RuntimePendingDeclarations}).
    position: 'positions',
} as const satisfies Readonly<Record<string, keyof RuntimePendingDrafts>>;

/**
 * Every context collection some row above routes into.
 *
 * Read off the table rather than restated: the `as const` keeps the values a
 * union of literal keys, and the `satisfies` clause above has already pinned
 * that each one is a real {@link RuntimeStackContext} key. So this union
 * cannot name a collection the context does not have, and the only remaining
 * question is the one below.
 */
type RoutedContextCollections =
    (typeof CLOSURE_CONTEXT_KEY_BY_TYPE)[keyof typeof CLOSURE_CONTEXT_KEY_BY_TYPE];

/** Context collections with NO row above. Must be empty — see the assertion. */
type UnroutedContextCollections = Exclude<keyof RuntimeStackContext, RoutedContextCollections>;

/**
 * `never`, or a compile error naming the collection nobody routes into.
 *
 * The constraint is the whole mechanism: a non-empty
 * {@link UnroutedContextCollections} cannot satisfy `never`, so `tsc` reports
 * `Type '"<collection>"' does not satisfy the constraint 'never'` at the
 * assertion below — the missing key, by name, at the file that owns the table.
 */
type NoUnroutedContextCollection<Unrouted extends never> = Unrouted;

/**
 * COMPLETENESS — the half {@link CLOSURE_CONTEXT_KEY_BY_TYPE}'s `satisfies`
 * clause cannot state, and the last one of this set that was still missing.
 *
 * ## What the `satisfies` above does NOT ask
 *
 * It asks that every key the table NAMES is a real `RuntimeStackContext` key.
 * It does not ask that every collection needing a row HAS one — validity, not
 * completeness. That is exactly the asymmetry `NAME_KEYED_STACK_KEYS` carried
 * in `@objectstack/lint` before #13390 derived it, one package over.
 *
 * ## Why it is worth an assertion when nothing is broken
 *
 * The set is correct as it stands. #13390's ruling is about what "correct
 * today" costs: adding the `pages` collection had to touch FIVE spellings of
 * this one set and only ONE announced itself (#17063 removed it again, and the
 * same five spellings had to move back), and the unguarded spelling
 * produced correct-LOOKING findings whose `path` the caller could not resolve,
 * with no test and no gate going red. Four of the five can no longer be
 * forgotten. This was the fifth.
 *
 * ## What goes red, and when
 *
 * Add a key to `RuntimeStackContext` in `@objectstack/lint` without adding the
 * row that routes a metadata type into it, and this package stops building:
 * the dts build reports `TS2344` here. Measured, not assumed — a type error
 * confined to this file fails `pnpm --filter @objectstack/metadata-protocol
 * build` with `DTS Build error`, which is what CI's workspace build runs.
 *
 * The red arrives after `@objectstack/lint` is REBUILT, because the type
 * crosses the package wall through `dist/runtime.d.ts`. That is inherent to
 * the boundary and is the same latency the `satisfies` clause above and
 * `protocol.ts`'s `-?` accumulator already have; turbo's dependency order
 * makes it unconditional in CI.
 *
 * ## Why an assertion rather than a derivation
 *
 * A derivation would have to read the context-collection set as a VALUE, and
 * `metadata-protocol` cannot: `CONTEXT_STACK_KEYS` is module-private in
 * `runtime-gate.ts` and appears on neither of `@objectstack/lint`'s entries.
 * Reaching it would mean widening the deliberately narrow
 * `@objectstack/lint/runtime` entry — a package-boundary change — to buy the
 * same red this costs nothing to get. The TYPE is already here; only the
 * completeness question needed asking.
 *
 * Exported because `noUnusedLocals` is on: a local alias nothing reads is a
 * hard `TS6196` here, so an unexported guard would not compile at all.
 */
export type ClosureRoutingCoversEveryContextCollection =
    NoUnroutedContextCollection<UnroutedContextCollections>;

/**
 * The live collection with this batch's pending drafts folded in — REPLACING
 * by name, never appended beside.
 *
 * Replace-not-erase is the same rule `buildRuntimeWriteSnapshots` already
 * applies when a written item lands in its own context collection, and for the
 * same reason: a draft that EDITS a live declaration is one declaration in two
 * states, so appending it would make an update read as a duplicate name — for
 * `objects` that turns every lookup in the tenant's model into an ambiguity,
 * and for `permissions` it double-counts grants.
 *
 * ⛔ The direction is deliberately additive: a pending draft can only ever make
 * MORE names resolvable, never fewer. A name in neither the batch nor the live
 * universe is still unresolved, which is what keeps the #7529 refusal — the
 * one this change must not weaken — intact for a genuinely dangling binding.
 *
 * Pure and total: an entry that is not an object, or carries no usable `name`,
 * is kept rather than inspected.
 */
export function mergePendingDeclarations(
    live: readonly unknown[],
    pending: readonly unknown[] | undefined,
): readonly unknown[] {
    if (!pending || pending.length === 0) return live;
    const supersededNames = new Set<string>();
    for (const entry of pending) {
        if (!isRec(entry)) continue;
        const name = entry.name;
        if (typeof name === 'string' && name !== '') supersededNames.add(name);
    }
    if (supersededNames.size === 0) return [...live, ...pending];
    const kept = live.filter((entry) => {
        if (!isRec(entry)) return true;
        const name = entry.name;
        return !(typeof name === 'string' && supersededNames.has(name));
    });
    return [...kept, ...pending];
}

/**
 * [ADR-0150 D3] The deployment's skills with this batch's skill drafts folded
 * in, for an agent write judged by package: a draft is the WRITTEN package's
 * own skill (stamped `_packageId` with it; a write bound to no package leaves
 * it package-less, the environment's own), and it replaces only that holder's
 * live skill of its name. Another package's skill of the same name stays, so
 * the rule still sees every holder ({@link mergePendingDeclarations}, which
 * drops every live row of a pending name, is right only where a name is one
 * item).
 */
export function mergePendingAgentSkills(
    live: readonly unknown[],
    pending: readonly unknown[] | undefined,
    writtenPackageId: string | null | undefined,
): readonly unknown[] {
    if (!pending || pending.length === 0) return live;
    const holder = agentSkillPackageOf(writtenPackageId);
    const drafts: Record<string, unknown>[] = [];
    const redrafted = new Set<string>();
    for (const entry of pending) {
        if (!isRec(entry)) continue;
        const name = entry.name;
        if (typeof name === 'string' && name !== '') redrafted.add(name);
        drafts.push(holder !== undefined ? { ...entry, _packageId: holder } : entry);
    }
    const kept = live.filter((entry) => {
        if (!isRec(entry) || typeof entry.name !== 'string' || !redrafted.has(entry.name)) return true;
        const liveHolder = agentSkillPackageOf(entry._packageId) ?? agentSkillPackageOf(entry.package_id);
        if (holder !== undefined) return liveHolder !== holder;
        return liveHolder !== undefined || entry._provenance === 'platform';
    });
    return [...kept, ...drafts];
}

/**
 * [#33152] `objects` with this batch's pending `object_extension` drafts folded
 * onto their targets: each target is a copy whose `fields` are its own with
 * the extension's `fields` merged in by name, a later writer replacing the
 * whole field — the registry's `mergeObjectDefinitions` field merge, and the
 * one part of it `objectsAsServed` in `@objectstack/lint` folds for the build.
 *
 * Why a fold and not a merge by name: the live objects are SERVED (every
 * published extension already folded on), and an extension draft carries
 * `extend` and the fields it adds, never its target's other fields. Folded, a
 * sibling's formula or hop into a field the batch's extension adds resolves as
 * it will once the batch has published; replacing the target by name would
 * drop every field the extension does not repeat.
 *
 * `withoutTarget` leaves out the drafts extending that one target — an
 * `object_extension` write's own: the gate's rules fold the written entry
 * themselves, onto its target as it stands without the written package's
 * extension (#33072), and a package holds one extension per target.
 *
 * Additive, as {@link mergePendingDeclarations} is: a draft can only make more
 * fields resolvable. A draft whose target is in neither the batch nor the live
 * universe folds onto nothing, so a hop into it still reads as unknown. Pure
 * and total: an entry that is not an object, names no `extend`, or carries no
 * `fields` record is skipped; a target whose `fields` is not a record is kept
 * as it is.
 */
export function foldPendingObjectExtensions(
    objects: readonly unknown[],
    pendingExtensions: readonly unknown[] | undefined,
    withoutTarget?: string,
): readonly unknown[] {
    if (!pendingExtensions || pendingExtensions.length === 0) return objects;
    const fieldsByTarget = new Map<string, Record<string, unknown>>();
    for (const ext of pendingExtensions) {
        if (!isRec(ext) || typeof ext.extend !== 'string' || ext.extend === '') continue;
        if (ext.extend === withoutTarget || !isRec(ext.fields)) continue;
        fieldsByTarget.set(ext.extend, { ...fieldsByTarget.get(ext.extend), ...ext.fields });
    }
    if (fieldsByTarget.size === 0) return objects;
    return objects.map((obj) => {
        if (!isRec(obj) || typeof obj.name !== 'string') return obj;
        const added = fieldsByTarget.get(obj.name);
        if (added === undefined) return obj;
        if (obj.fields !== undefined && !isRec(obj.fields)) return obj;
        return { ...obj, fields: { ...obj.fields, ...added } };
    });
}

/**
 * [#33152] The target an `object_extension` write extends — the body's
 * `extend`, else the row's name (the item gate holds the two equal) — and
 * `undefined` for every other write type.
 */
function objectExtensionWriteTarget(type: string, name: string, body: unknown): string | undefined {
    if (type !== 'object_extension') return undefined;
    const extend = isRec(body) ? body.extend : undefined;
    return typeof extend === 'string' && extend !== '' ? extend : name;
}

/**
 * [#32666] The flows an OBJECT or PERMISSION-SET write is judged against as
 * subjects (`RuntimeStackContext.flows`): the written package's live flows,
 * minus every flow this write's own batch redrafts.
 *
 * A redrafted flow is not left live by the batch, and its draft is judged on
 * its own write against the batch's objects, where a conflict with a readonly
 * field is refused on the flow (the flow write's verdict, unchanged). Judging
 * the stale live copy on the object write instead would refuse the way out:
 * a batch that both elevates the flow and makes the field readonly. A NEW flow
 * in the batch is the same flow write's to answer for, so pending flows are
 * never added here — only subtracted.
 *
 * `undefined` for every write type but `object` and `permission`: no other
 * write carries flows.
 */
export function objectWriteFlowSubjects(
    type: string,
    liveFlows: readonly unknown[] | undefined,
    pendingFlows: readonly unknown[] | undefined,
): readonly unknown[] | undefined {
    if ((type !== 'object' && type !== 'permission') || liveFlows === undefined) return undefined;
    return withoutRedrafted(liveFlows, pendingFlows);
}

/**
 * [#41954] The hooks an OBJECT write is judged against as subjects
 * (`RuntimeStackContext.hooks`): the written package's live hooks, minus every
 * hook this write's own batch redrafts, for the reasons
 * {@link objectWriteFlowSubjects} states. A redrafted hook is judged on its own
 * write against the batch's objects, so a batch that rewrites the condition
 * and makes the field a reference is the way out, not a refusal.
 *
 * `undefined` for every write type but `object`: no other write carries hooks.
 */
export function objectWriteHookSubjects(
    type: string,
    liveHooks: readonly unknown[] | undefined,
    pendingHooks: readonly unknown[] | undefined,
): readonly unknown[] | undefined {
    if (type !== 'object' || liveHooks === undefined) return undefined;
    return withoutRedrafted(liveHooks, pendingHooks);
}

/** The live entries whose name no pending draft carries. */
function withoutRedrafted(live: readonly unknown[], pending: readonly unknown[] | undefined): readonly unknown[] {
    if (!pending || pending.length === 0) return live;
    const redrafted = new Set<string>();
    for (const entry of pending) {
        if (isRec(entry) && typeof entry.name === 'string' && entry.name !== '') redrafted.add(entry.name);
    }
    return live.filter((entry) => !(isRec(entry) && typeof entry.name === 'string' && redrafted.has(entry.name)));
}

/**
 * The deployment's flow names with this batch's own flow drafts added (or a
 * package install's flows, which its door states the same way): a flow
 * published in the same batch or install as the flow that calls it is held
 * once the batch lands. Additive only, as {@link mergePendingDeclarations} is.
 */
function withPendingFlowNames(names: readonly string[], pending: readonly unknown[] | undefined): string[] {
    const out = new Set(names);
    for (const entry of pending ?? []) {
        if (isRec(entry) && typeof entry.name === 'string' && entry.name !== '') out.add(entry.name);
    }
    return [...out];
}

/** [#32666] `pending` without the entries named `name` — the written item's own draft. */
function withoutWrittenItem(pending: readonly unknown[] | undefined, name: string): readonly unknown[] | undefined {
    return pending?.filter((entry) => !(isRec(entry) && entry.name === name));
}

/** Whether `pending` holds a draft of the written item, by name. */
function carriesWrittenItem(pending: readonly unknown[] | undefined, name: string): boolean {
    return pending?.some((entry) => isRec(entry) && entry.name === name) === true;
}

// ─────────────────────────────────────────────────────────────────────────────
// #20312 — an html page's source is compiled at save against the deployment's
// SDUI component manifest (ADR-0080 §5).
// ─────────────────────────────────────────────────────────────────────────────

/**
 * The service key a host registers its deployment's ADR-0080 SDUI component
 * manifest under — the parsed `sdui.manifest.json` object, a JSON object with a
 * `components` map. `os serve` resolves it once at boot through the CLI's
 * `resolveSduiManifest` and registers the result here; a host that registers
 * nothing keeps the save door exactly as it was before this key existed.
 *
 * A plain service key, deliberately not a `CoreServiceName` slot: the manifest
 * is a fact about the console this deployment serves, not a kernel capability.
 * The protocol reads it per publish (`resolveSduiManifest` on the protocol,
 * the `resolveFlowCanonicalizer` pattern), never at construction, so a value
 * registered after the protocol is assembled is still seen by the next publish.
 */
export const SDUI_MANIFEST_SERVICE = 'sdui-manifest' as const;

/**
 * The gate-local rule that refuses a page whose hand-written `requires`
 * disagrees with the namespaces its compiled source uses. A namespace the
 * deployment's manifest does not carry at all always disagrees: the compiled
 * `requires` holds only namespaces of components the manifest declares.
 */
export const PAGE_REQUIRES_DISAGREES_WITH_SOURCE = 'page-requires-disagrees-with-source';

/**
 * The `rulesRun` name for the save door's own compile of an html page's
 * source. Its findings carry the compiler's diagnostic codes as `jsx-CODE` —
 * the rule ids `os validate` / `os build` report for the same source against
 * the same manifest, so a page refused here is refused under the same name on
 * the CLI.
 */
export const HTML_PAGE_SOURCE_COMPILE = 'html-page-source-compile';

/**
 * The page kinds whose `source` is constrained JSX — `html` alone, the spec's
 * `COMPILED_PAGE_KINDS`. Its first name `jsx` was retired at 18: the page parse
 * refuses it before this gate runs, and a stored `jsx` row reaches the gate as
 * `html`, rewritten by the stored-row conversion pass.
 */
const COMPILED_PAGE_KINDS: ReadonlySet<unknown> = new Set(['html']);

/**
 * Whether a value can be compiled against: an object with a `components` map,
 * the one key `compile()` dereferences unconditionally — the same floor the
 * CLI's `resolveSduiManifest` holds a manifest file to.
 */
export function isUsableSduiManifest(value: unknown): value is SduiManifest {
    return isRec(value) && isRec(value.components);
}

/**
 * The plugin namespaces a manifest's components carry — the deployment's
 * answer to "which plugins does the console this deployment serves load".
 * The one derivation both moments of ADR-0080 §5's plugin-presence check read:
 * the save door's `requires` judgement ({@link findHtmlPageSourceGaps}) and the
 * load-time report ({@link findPageRequiresAbsentFromManifest}).
 */
function manifestNamespaces(manifest: SduiManifest): Set<string> {
    return new Set(
        Object.values(manifest.components)
            .map((c) => c?.namespace)
            .filter((ns): ns is string => typeof ns === 'string'),
    );
}

/**
 * The load half of ADR-0080 §5 ("`requires` is inferred at parse and validated
 * at save **and** load — plugin presence"): the namespaces a stored page's
 * `requires` names that no component in the deployment's manifest carries,
 * i.e. the plugins it needs that the console this deployment serves does not
 * load. Each name once, in the order the page lists them; `[]` when every one
 * is present.
 *
 * `null` when nothing was judged — not a page, no `requires` list, or no
 * usable manifest. That last case is the save door's posture on the same
 * host: with no manifest registered nothing is compiled or checked, and the
 * host that registered nothing is the one that says so at boot.
 *
 * Kind-agnostic on purpose: what is judged is the declaration itself (a
 * namespace the page says it needs), not the source it was derived from, so a
 * load needs no compile. A page whose source names a component no manifest
 * carries never gets this far as an html page on a host with a manifest — the
 * save door refuses it.
 */
export function findPageRequiresAbsentFromManifest(
    type: string,
    body: unknown,
    sduiManifest: unknown,
): string[] | null {
    if (type !== 'page' || !isRec(body) || !isUsableSduiManifest(sduiManifest)) return null;
    const declared = body.requires;
    if (!Array.isArray(declared)) return null;
    const provided = manifestNamespaces(sduiManifest);
    return [...new Set(declared.filter((ns): ns is string => typeof ns === 'string' && !provided.has(ns)))];
}

/** The compile of one html page body, or `undefined` when the save door does not compile it. */
function compileHtmlPage(
    type: string,
    body: unknown,
    sduiManifest: unknown,
): { name: string; result: SduiCompileResult } | undefined {
    if (type !== 'page' || !isRec(body) || !COMPILED_PAGE_KINDS.has(body.kind)) return undefined;
    if (!isUsableSduiManifest(sduiManifest)) return undefined;
    // An empty source is PageSchema's refusal, already made before this gate.
    if (typeof body.source !== 'string' || body.source.trim() === '') return undefined;
    const name = typeof body.name === 'string' && body.name !== '' ? body.name : 'page';
    return { name, result: compileSduiSource(body.source, sduiManifest) };
}

const sameNamespaces = (a: readonly string[], b: readonly string[]): boolean => {
    const left = new Set(a);
    const right = new Set(b);
    return left.size === right.size && [...left].every((ns) => right.has(ns));
};

/**
 * Judge an html page's source against the deployment's manifest: every
 * compiler diagnostic becomes a finding (errors refuse, warnings advise), and
 * a hand-written `requires` that disagrees with the compiled one is refused
 * with each disagreeing namespace named.
 *
 * Returns `null` when nothing was judged — not a page, not an html page, or
 * no usable manifest — so the caller discloses these rules only when they ran.
 */
export function findHtmlPageSourceGaps(args: {
    type: string;
    body: unknown;
    sduiManifest?: unknown;
}): AuthoringFinding[] | null {
    const compiled = compileHtmlPage(args.type, args.body, args.sduiManifest);
    if (!compiled) return null;
    const { name, result } = compiled;
    const findings: AuthoringFinding[] = result.diagnostics.map((d) => ({
        severity: d.severity === 'error' ? 'error' : 'warning',
        rule: `jsx-${d.code}`,
        where: d.tag ? `page "${name}" › <${d.tag}>` : `page "${name}"`,
        path: `pages.${name}.source`,
        message: d.message,
        hint: 'The source is compiled at save against the SDUI component manifest of the console this '
            + 'deployment serves — fix the JSX; a component the manifest does not declare needs the plugin '
            + 'that provides it installed in that console.',
    }));
    // A source that does not compile has no trustworthy namespace set to
    // compare against; its own errors are the verdict.
    if (!result.ok) return findings;

    const declared = (args.body as AnyRec).requires;
    if (declared === undefined) return findings;
    const declaredList: unknown[] = Array.isArray(declared) ? declared : [declared];
    const declaredNames = declaredList.filter((ns): ns is string => typeof ns === 'string');
    if (declaredNames.length === declaredList.length && sameNamespaces(declaredNames, result.requires)) {
        return findings;
    }

    const provided = manifestNamespaces(args.sduiManifest as SduiManifest);
    const used = new Set(result.requires);
    const unprovided = declaredNames.filter((ns) => !provided.has(ns));
    const unused = declaredNames.filter((ns) => provided.has(ns) && !used.has(ns));
    const missing = result.requires.filter((ns) => !declaredNames.includes(ns));
    const clauses = [
        ...unprovided.map((ns) => `'${ns}' is a namespace no component in this deployment's manifest carries`),
        ...unused.map((ns) => `'${ns}' is not used by the source`),
        ...missing.map((ns) => `'${ns}' is used by the source but not listed`),
    ];
    if (declaredNames.length !== declaredList.length) clauses.push('every entry must be a namespace string');
    findings.push({
        severity: 'error',
        rule: PAGE_REQUIRES_DISAGREES_WITH_SOURCE,
        where: `page "${name}"`,
        path: `pages.${name}.requires`,
        message: `\`requires\` disagrees with the source: ${clauses.join('; ')}.`,
        hint: `\`requires\` is derived from the source at save — omit it, or write exactly `
            + `${JSON.stringify(result.requires)}.`,
    });
    return findings;
}

/**
 * The body to persist for an html page saved on a host with a manifest: its
 * `requires` stamped from the compiled source. Returned unchanged — the same
 * reference — when there is nothing to stamp: not an html page, no usable
 * manifest, a source that does not compile, or a hand-written `requires` that
 * disagrees. The last two are refusals on a publish and are left as written on
 * a draft (drafts are not gated, #4463 D1), so the draft's own publish refuses
 * them rather than a stamp silently replacing what the author wrote.
 *
 * The draft → active promotion applies the same function to the promoted
 * body, so the active row a publish writes carries what an active save of
 * that body would have stored — never the draft's own stamp, which was
 * computed against whatever manifest the host had at the draft's save (or
 * none at all).
 */
export function stampHtmlPageRequires(type: string, body: unknown, sduiManifest: unknown): unknown {
    const compiled = compileHtmlPage(type, body, sduiManifest);
    if (!compiled || !compiled.result.ok) return body;
    const declared = (body as AnyRec).requires;
    if (declared !== undefined) {
        const agrees = Array.isArray(declared)
            && declared.every((ns) => typeof ns === 'string')
            && sameNamespaces(declared as string[], compiled.result.requires);
        if (!agrees) return body;
    }
    return { ...(body as AnyRec), requires: [...compiled.result.requires] };
}

/**
 * One finding as the wire element. [#32656] `userMessage` is the finding's
 * user-facing sentence, composed here because this is where the finding and
 * the request's locales meet: a rule never sees the request, so it emits the
 * names its sentence interpolates (`userTextParams`), and the door that holds
 * the request states the locales (`SaveMetaItemRequestSchema.userTextLocales`).
 * Present only when the rule authors a sentence for this finding; the six
 * other keys are copied as before.
 */
export const issueOf = (locales: readonly (string | undefined)[]) => (f: AuthoringFinding): RuntimeAuthoringIssue => {
    const userMessage = findingUserMessage(f, locales);
    return {
        rule: f.rule,
        path: f.path,
        where: f.where,
        message: f.message,
        hint: f.hint,
        severity: f.severity,
        ...(userMessage !== undefined ? { userMessage } : {}),
    };
};

/**
 * The gate's whole verdict on one write — both severities, in one value.
 *
 * [#4717] This type IS the change #4717 asked for. Until it existed the
 * function was typed `=> Error | null`, so the success path had no return
 * channel at all: the advisory findings the rules had already produced were
 * walked into a deduped `console.warn` and went out of scope. That is the same
 * "ran the rule, discarded the verdict" shape #4463 was filed to close, one
 * notch quieter — and it was unreachable by exactly the authors the gate exists
 * for, since a Studio tenant or an MCP/AI author never sees server stdout.
 *
 * So this is an ADDED channel, not a threaded value, and it is deliberately a
 * record rather than a widened `Error | Issue[] | null` union: both halves of
 * the verdict are always answered, and a caller cannot read one while forgetting
 * the other exists.
 */
export interface RuntimeAuthoringVerdict {
    /**
     * The 422 the caller MUST throw, or `null` when the write may proceed.
     * Exactly the value this function used to return on its own.
     */
    error: Error | null;
    /**
     * The non-gating findings — `severity` `warning` or `info`. Always an
     * array, possibly empty; `saveMetaItem` puts it on the response under
     * `advisories` and omits the key entirely when it is empty, so a clean save
     * is byte-identical to before (`SaveMetaItemResponseSchema`, #4717).
     *
     * Populated alongside a non-null `error` too, but that combination never
     * reaches a response: the caller throws, and a 422 carries its own
     * `issues[]`. Nothing here is a substitute for reading `error`.
     */
    advisories: RuntimeAuthoringIssue[];
}

/**
 * Judge an about-to-be-published metadata body and return BOTH halves of the
 * verdict: the `Error` the caller must throw (or `null` to allow the write),
 * and the advisory findings that do not block it.
 *
 * Returning the error rather than throwing it mirrors
 * {@link ObjectStackProtocolImplementation.assertLockAllowsWrite}: the caller
 * owns the audit trail and the throw site.
 *
 * @param args.state Lifecycle the body is being written into. Anything but
 *   `'active'` returns an empty verdict immediately (D1).
 */
export function evaluateRuntimeAuthoringGate(args: {
    /** Singular metadata type (`flow`, …). */
    type: string;
    name: string;
    state: 'draft' | 'active';
    body: unknown;
    /** Live object declarations, the resolution universe for the rules. */
    objects?: readonly unknown[];
    /**
     * [#8309] Live permission-set declarations — the sibling collection the
     * three cross-collection security rules compare against. Without it a
     * per-write snapshot holds exactly one permission set (the written item),
     * which was measured inventing 38 phantom
     * `security-master-detail-ungranted` findings per-write against the
     * whole-stack run's 4 (PR #7886).
     */
    permissions?: readonly unknown[];
    /**
     * On a `permission` write: `permissions` with what an administrator changed
     * in Setup on an installed app's sets joined in, as the impure caller read
     * them (`accessInForce`). Only the flows the write is judged for are judged
     * by these; the set's own rules keep `permissions`. The written set is as
     * listed there. Ignored on every other write type. Absent, the flows are
     * judged by `permissions`.
     */
    permissionsInForce?: readonly unknown[];
    /**
     * [#8309] Live documentation-book declarations, so a `book` write is
     * judged with its siblings present and book-derived findings cancel in
     * the gate's differential for every other write type.
     */
    books?: readonly unknown[];
    /**
     * [#7529] Live dataset declarations — the resolution universe
     * `validateWidgetBindings` links a dashboard widget's `dataset` /
     * `dimensions` / `values` against. Without it every widget on a fully
     * legitimate board reads as dangling (3 phantom `widget-dataset-unknown`
     * errors measured on a 3-widget board vs 0 with the collection carried),
     * so the thread-through is load-bearing, not optional.
     */
    datasets?: readonly unknown[];
    /**
     * [#32666] The written package's live flow declarations, stated by the
     * host on an OBJECT write, whose subjects `flow-update-readonly-field`
     * judges against the written object, and on a PERMISSION-SET write, whose
     * subjects `flow-decider-write-ungranted` judges against the written set
     * (`RuntimeStackContext.flows`). Ignored
     * on every other write type; the batch's flow drafts are subtracted, never
     * added ({@link objectWriteFlowSubjects}).
     */
    flows?: readonly unknown[];
    /**
     * [#41954] The written package's live hook declarations, stated by the
     * host on an OBJECT write, whose subjects the hook condition traversal
     * check judges against the written object (`RuntimeStackContext.hooks`).
     * Ignored on every other write type; the batch's hook drafts are
     * subtracted, never added ({@link objectWriteHookSubjects}).
     */
    hooks?: readonly unknown[];
    /**
     * [#10377] The declarations this write's own BATCH is publishing alongside
     * it — folded into the five collections above by
     * {@link mergePendingDeclarations} before any rule runs, and [#33152] its
     * `objectExtensions` onto their targets in `objects` by
     * {@link foldPendingObjectExtensions}.
     *
     * Stated by the batch door (`publishPackageDrafts`), which is the only
     * caller that HAS a batch; the single-item door publishes one item, so its
     * batch is itself and it passes nothing, except [#35143] a package
     * install's flow write, which states its install's flow names as
     * `flows` (`copyPlanFlowNames`; names only). Absent ⇒ the closure is the live
     * universe alone, exactly as before, which is the correct answer for every
     * write that is not part of a package publish rather than a fallback.
     *
     * See {@link RuntimePendingDeclarations} for the measured defect: without
     * it a package shipping a dashboard together with its dataset can never
     * publish.
     */
    pending?: RuntimePendingDeclarations;
    /**
     * ADR-0080 SDUI manifest when the host has one — the value registered under
     * {@link SDUI_MANIFEST_SERVICE}, read by the caller per publish.
     *
     * [#20312] A usable one (a `components` map) makes the gate compile an html
     * page's `source` against it ({@link findHtmlPageSourceGaps}): an unknown
     * component or a `requires` that disagrees with the source refuses the
     * write. Absent, an html page is judged exactly as before.
     */
    sduiManifest?: unknown;
    /**
     * [#9612] The package this write belongs to, and the transitive closure of
     * that package's DECLARED dependencies — resolved by the caller, which is
     * the side holding the package registry.
     *
     * Present ⇒ the gate judges the write against
     * `package + declared deps + platform/system + unpackaged overlay rows`
     * instead of against every object in the tenant, per the maintainer's
     * ruling that the validation unit is the package (「客户开发开发,校验是否
     * 也应该基于软件包」·「当然这里面要考虑系统对象」).
     *
     * ⛔ Absent ⇒ nothing is narrowed and the whole collection is judged. That
     * is the ONLY fallback, and its direction is deliberate: an unresolvable
     * package buys the write MORE input, never less. A fallback that skipped
     * rules — or skipped them past some size — would be the fail-open at scale
     * this card was forbidden to build.
     */
    packageScope?: RuntimePackageScope;
    /**
     * [#6285] Does this deployment enforce an organization wall —
     * `postureEnforcesWall(resolveTenancyPosture())` (ADR-0105 D1)?
     *
     * The second Q3=A input, and an INPUT on purpose: it is a process-level env
     * reading, so the caller performs it and this function stays pure. Defaults
     * to `false` — an unstated posture must not manufacture a refusal, and
     * every call site that can know the answer states it.
     */
    orgWallEnforced?: boolean;
    /**
     * [#21476] The tenancy posture IN FORCE — what the `tenancy` service reports
     * (`anonymousFormIntakePosture`), the value the anonymous form doors and the
     * engine read. Absent ⇒ no tenancy service, so no wall to judge against.
     *
     * ⛔ Deliberately NOT {@link orgWallEnforced}, and the two are not to be
     * merged. That input is the REQUESTED posture (#6155 Q3=A names
     * `postureEnforcesWall(resolveTenancyPosture())` verbatim), read fail-closed,
     * and it arms a refusal. This one feeds an advisory that must agree with
     * what the doors do, and the doors read the posture in force: on a degraded
     * walled deployment the two differ, and each is the input its rule names.
     */
    tenancyPostureInForce?: TenancyPosture;
    /**
     * [ADR-0015 §10] The tenancy posture the boot refuses an undeclared external
     * object by, read off the services as the boot reads it
     * (`bootTenancyPostureOf`). A fact only the host holds, of the #6285
     * kind. It arms {@link findExternalObjectScopeGaps}, which must agree with
     * the boot and not with the form doors {@link tenancyPostureInForce} speaks
     * for. Absent (a host without a service registry), nothing is judged.
     */
    bootTenancyPosture?: TenancyPosture;
    /**
     * [#20158] The host engine's judge-only filter admission
     * (`IObjectQLEngine.judgeFilter`, #19995 ruling C), BOUND to that engine.
     *
     * The third input of the #6285 kind: a fact only the host holds (its live
     * engine), gathered by the impure caller — `assertRuntimeAuthoringRules`,
     * which probes `typeof engine.judgeFilter === 'function'` — and passed in
     * so this function stays pure. Handed to the shared rules, where
     * `validateRlsPredicateEnforceability` judges each read-scope RLS `using`
     * with it (ADR-0058 D2). [#46713] It is told the definitions of the objects
     * this write changes ({@link judgeOverWrite}), so a rule on an object that
     * is itself a draft is judged on what it will be. Absent (a host without the member, a test
     * double), that judgement is skipped and every rule answers as before.
     */
    judgeFilter?: IObjectQLEngine['judgeFilter'];
    /**
     * [#45489] The host engine's `summaryReadRefusal`, BOUND to that engine,
     * for the roll-ups an object write stops. Absent, none is named.
     */
    summaryReadRefusal?: Parameters<typeof runRuntimeAuthoringRules>[0]['summaryReadRefusal'];
    /**
     * [#48246] The datasets the written item newly binds and its reader is
     * refused, asked of the read's own resolution
     * (`protocol-dataset-read-refusals.ts`). Absent, none is.
     */
    datasetReadRefusals?: Parameters<typeof runRuntimeAuthoringRules>[0]['datasetReadRefusals'];
    /**
     * [#20611] The positions in `body` where the write path will restore a
     * credential the read path withheld — dotted, item-relative
     * (`nodes.1.config.secret`), as `redactedPathsCarriedForward` answers
     * them from the stored row. The fourth input of the #6285 kind: a fact only
     * the host holds (the row at rest), gathered by the impure caller and passed
     * in so this function stays pure.
     *
     * The carry-forward itself runs AFTER this gate, deliberately, so no rule
     * handles a restored credential; this hands the rules the positions and
     * nothing else. A rule judging whether a credential is present then reads a
     * listed position as present (withheld and stored), and an unlisted one on
     * the body as sent (absent and not stored is missing). Absent, every
     * position is judged on the body as sent.
     */
    restoredCredentialPaths?: readonly string[];
    /**
     * [#25234] The keys the registered membership resolver owns
     * (`IRlsMembershipResolver.keys` of the service registered under
     * `RLS_MEMBERSHIP_RESOLVER_SERVICE`), `[]` when none is registered. A fact
     * only the host holds, of the #6285 kind: gathered by the impure caller
     * and handed to the shared rules, which then refuse a membership key both
     * a declaration and the resolver own, and a policy reading a key in a
     * membership position that nobody owns. Absent (a host without a service
     * registry), both are judged as on the CLI: not at all.
     */
    rlsMembershipResolverKeys?: readonly string[];
    /**
     * [#26188] Is a hierarchy resolver mounted on this runtime — a service
     * registered under {@link HIERARCHY_SCOPE_RESOLVER_SERVICE}? A fact only the
     * host holds, of the #6285 kind: gathered by the impure caller and passed
     * in so this function stays pure. `false` arms
     * {@link findHierarchyScopeCapabilityGaps}; absent (a host without a
     * service registry), nothing is judged, as on the CLI.
     */
    hierarchyResolverMounted?: boolean;
    /**
     * [#28448] The registry's verdict on an `object` body's copies of packaged
     * validation rules ({@link PackagedRuleCopyRefusal}). A fact only the host
     * holds, of the #6285 kind: gathered by the impure caller and passed in so
     * this function stays pure. A verdict arms {@link findPackagedRuleCopyGaps};
     * `null` is a clean verdict; absent (a host whose engine has no registry
     * predicate), nothing is judged.
     */
    packagedRuleCopyRefusal?: PackagedRuleCopyRefusal | null;
    /**
     * [#32656] The locales the findings' user-facing sentences are composed
     * in, in ladder order: the request's locale, then the workspace default
     * (`SaveMetaItemRequestSchema.userTextLocales`). Absent ⇒ `en`. It picks a
     * language and nothing else: no verdict depends on it.
     */
    userTextLocales?: readonly (string | undefined)[];
    /**
     * [#33494] On an `object_extension` write: the target's OTHER packages'
     * published extensions, as the registry holds them (package, priority,
     * fields; a disabled package's left out). A fact only the host holds, of
     * the #6285 kind: gathered by the impure caller and handed to the shared
     * rules, whose extension walk folds the written entry among them by
     * priority, as `os build` folds every package's entry. Absent, the written
     * entry is folded over the target as served, every other package's field
     * carried there with no priority.
     */
    storedObjectExtensions?: readonly StoredObjectExtension[];
    /**
     * [#42541] On an `object_extension` write: the written package's own
     * published extension of the target, as the registry holds it. A fact only
     * the host holds, of the #6285 kind. `objects` carries the target without
     * it (the write replaces it); the shared rules that locate a finding on
     * another entry read the stored universe with it put back, so a dataset
     * that was ungrouped before the write is not charged to it. Absent for a
     * package's first extension of the target.
     */
    liveObjectExtension?: StoredObjectExtension;
    /**
     * The node types the host's automation engine runs, stated only once the
     * engine's vocabulary is SEALED (`getSealedNodeTypeVocabulary()`). A fact
     * only the host holds, of the #6285 kind: handed to the shared rules, where
     * `validateFlowNodeExecutors` refuses a flow node no executor runs. Absent
     * (no automation service, or an engine not yet sealed), node types are not
     * judged.
     */
    flowNodeTypeVocabulary?: readonly string[];
    /**
     * [#38174] On a `flow` write: the channels the host's messaging service
     * knows, stated only once the boot has settled. A fact only the host
     * holds, of the #6285 kind: handed to the shared rules, where
     * `validateFlowNotifyChannels` refuses a `notify` node naming any other
     * channel. Absent, channels are not judged.
     */
    notifyChannelRoster?: readonly string[];
    /**
     * On a `flow` write: the names of every flow the deployment holds, as the
     * impure caller read them (every installed package's flows, the stored
     * flow rows in every state, the automation engine's flows). A fact only
     * the host holds, of the #6285 kind. The batch's own flow drafts, or a
     * package install's flows (`pending.flows`), are added here, so a flow
     * published in the same batch or install as its caller resolves. Handed to the shared rules, where
     * `validateFlowSubflowTargets` refuses a `subflow` / `map` call naming none
     * of them. Absent (the host could not read one of the sources), a call to
     * another flow is not judged.
     */
    deploymentFlowNames?: readonly string[];
    /**
     * [#38649] On a `translation` write: the apps the host serves, navigation
     * contributions folded in, as the impure caller read them. The batch's own
     * app drafts (`pending.apps`) are folded in by name before the rules run,
     * and the result is handed to the shared rules as `servedApps`, where the
     * translation rule judges `apps.APP` and `apps.APP.navigation.ID` against
     * it, at `warning`. Ignored on every other write type. Absent (a host whose
     * registry cannot list), the `apps` family is not judged.
     */
    servedApps?: readonly unknown[];
    /**
     * [#48415] On a `dataset` write: the i18n catalog readers are served, as
     * the impure caller read it. Handed to the shared rules as
     * `servedTranslations`, where a synonym that hides another member's
     * translated label is reported, at `warning`. Ignored on every other write
     * type. Absent (no i18n service, or one that failed), nothing is said.
     */
    servedTranslations?: Readonly<Record<string, unknown>>;
    /**
     * On a `flow` or `permission` write: the positions the host serves, as the
     * impure caller read them, with the sets each gives after what was changed
     * in Setup. The batch's own position drafts
     * (`pending.positions`) are folded in by name before the rules run, and the
     * result is handed to the shared rules as `servedPositions`, where
     * `flow-decider-write-ungranted` reads the permission sets an approver named
     * by position holds. Ignored on every other write type.
     */
    servedPositions?: readonly unknown[];
    /**
     * [ADR-0109 M2 publish half, ruled A′ on objectstack#40552] On a `tool`
     * write: the packages' targets as the impure caller read them, the batch's
     * own action, flow and object drafts already folded in
     * (`toolRecordReachOf`). Handed to the shared rules as `toolRecordReach`,
     * where `validateAiToolRecords` judges the record's binding against them.
     * Ignored on every other write type. Absent (a write bound to no package,
     * or a host whose registry cannot list), the binding is not judged.
     */
    toolRecordReach?: NonNullable<Parameters<typeof runRuntimeAuthoringRules>[0]['toolRecordReach']>;
    /**
     * [#43647] On a `flow` write: the variable names the live flow it replaces
     * already binds and no `{{ }}` hole reads, as the impure caller read them.
     * `flow-variable-name-unreadable` is an advisory here for those names, not a
     * refusal. Absent, every such name refuses.
     */
    heldFlowVariableNames?: ReadonlySet<string>;
    /**
     * On a `connector` or `flow` write: the credential references the live item
     * it replaces already holds that name a platform setting, as the impure
     * caller read them. `connector-credential-platform-name` and
     * `flow-secret-platform-name` are an advisory here for those names, not a
     * refusal. Absent, every such name refuses.
     */
    heldCredentialNames?: ReadonlySet<string>;
    /**
     * [#43823] On a `webhook` write: the live webhook it replaces is itself
     * active and without a trigger, as the impure caller read it. Then
     * `webhook/without-triggers` is an advisory here, not a refusal. Ignored on
     * every other write type. Absent, the finding refuses.
     */
    replacesNeverFiringWebhook?: boolean;
    /**
     * [ADR-0164 D1, point 1] On an `agent` write: every skill the deployment
     * holds as the impure caller read them (registry and stored rows folded),
     * `complete` when its registry could list. The batch's own skill drafts
     * (`pending.skills`) are folded in by name before the rules run, and the
     * result is handed to the shared rules as `agentSkills`, where
     * `validateAgentDeclarations` refuses a skill the agent names that does not
     * exist or is not an `ask`-surface skill. Ignored on every other write
     * type. Absent, an unknown skill name is not judged.
     */
    agentSkills?: {
        readonly skills: readonly unknown[];
        readonly complete: boolean;
        /**
         * [ADR-0150 D3] The written agent's package and the registry its
         * closure is read from: with them the shared rules judge each skill
         * name by the rule the run resolves it with, and the batch's skill
         * drafts are the written package's own (see {@link mergePendingAgentSkills}).
         */
        readonly packages?: NonNullable<Parameters<typeof runRuntimeAuthoringRules>[0]['agentSkills']>['packages'];
    };
    /**
     * [#33378] On an `object` write: the fields the WRITTEN package's
     * published extension of the written object adds, as the registry holds
     * them. A fact only the host holds, of the #6285 kind, read by the impure
     * caller (`ownPackageExtensionFieldsOf`). The shared rules judge the body
     * with them folded on, as `os build` judges the package
     * ({@link objectBodyAsJudged}); the persisted body is unchanged. Ignored on
     * every other write type. Absent, the body is judged as written, bar the
     * batch's own extension draft of it (`pending.objectExtensions`).
     */
    ownObjectExtensionFields?: Readonly<Record<string, unknown>>;
    /**
     * [#46713] On an `object` or `permission` write: the fields each object the
     * write changes will be served with once it lands, as the registry folds
     * them (`fieldsServedAfterWrite`). A fact only the host holds, of the
     * #6285 kind. {@link judgeFilter} is told those fields, and a permission
     * set's names resolve against them. ⛔ An `object` write's own body is still
     * resolved as `os build` sees it ({@link objectBodyAsJudged}). Absent, or
     * for an object it leaves out, the drafted fields are read.
     */
    servedFields?: FieldsServedAfterWrite;
    /**
     * [#48213] What holds the records of an object here (`heldReadSupportIn`
     * of `@objectstack/lint`, over the host's engine). A fact only the host
     * holds, of the #6285 kind. It arms {@link findHeldReadGaps}, a warning;
     * absent, nothing is judged, as on the CLI.
     */
    heldReadSupport?: Parameters<typeof findHeldReadGaps>[0]['support'];
}): RuntimeAuthoringVerdict {
    const toIssue = issueOf(args.userTextLocales ?? []);
    // [#26188] The one finding a draft hears: a hierarchy scope this runtime
    // cannot enforce. Same rule as the publish refusal below, `warning` here.
    const hierarchyScopeGaps = findHierarchyScopeCapabilityGaps({
        type: args.type,
        name: args.name,
        state: args.state,
        body: args.body,
        ...(args.hierarchyResolverMounted !== undefined
            ? { hierarchyResolverMounted: args.hierarchyResolverMounted }
            : {}),
        objects: mergePendingDeclarations(args.objects ?? [], args.pending?.objects),
        ...(args.userTextLocales !== undefined ? { userTextLocales: args.userTextLocales } : {}),
    });

    // D1 — drafts are never gated. Publishing one runs this same function.
    // No rule ran, so the only thing reported is the warning above.
    if (args.state !== 'active') return { error: null, advisories: hierarchyScopeGaps };

    // The object universe, folded once: the shared rules resolve names against
    // it and the #21476 rule reads a form's target object out of it.
    // [#33152] …with the batch's extension drafts folded onto their targets,
    // bar an extension write's own (its rules fold the written entry).
    const extensionWriteTarget = objectExtensionWriteTarget(args.type, args.name, args.body);
    // [#46713] …and on a permission-set write, each changed object with the
    // fields the registry will serve it with: another package's extension of it
    // is on it, as it is on every object no draft touches.
    const drafted = foldPendingObjectExtensions(
        mergePendingDeclarations(args.objects ?? [], args.pending?.objects),
        args.pending?.objectExtensions,
        extensionWriteTarget,
    );
    const objects = args.type === 'permission' ? withFieldsServed(drafted, args.servedFields) : drafted;
    // [#32666] The flows an object or permission-set write judges as subjects; none on any other type.
    const subjectFlows = objectWriteFlowSubjects(args.type, args.flows, args.pending?.flows);
    // [#41954] …and the hooks an object write judges as subjects.
    const subjectHooks = objectWriteHookSubjects(args.type, args.hooks, args.pending?.hooks);
    // [#32666] …and, on that write, the objects the SUBJECT differential judges
    // them against: the fold WITHOUT the written object's own draft. The item
    // IS that draft, so with it folded in the gate's stored universe was the
    // candidate itself, and a conflict the write adds on a carried flow
    // cancelled against its own copy. Left out, the written object's stored
    // self is its LIVE body (none for a new object), the universe the
    // single-item door judges against. ⛔ Handed as `subjectObjects` only: the
    // ordinary differential keeps the full fold, so every other object-door
    // rule judges exactly what it judged before (a draft that breaks a live
    // sibling under them still cancels, as it always has).
    // [ADR-0144 "At build"] Stated too on an object write whose own draft is in
    // the batch: the record-mode aggregate rule judges the stored datasets
    // against it (`LIVE_SELF_PASS_ENTRIES` in `@objectstack/lint`), so an edit
    // that newly leaves a stored dataset's total ungrouped is this write's at
    // "Publish all" and the package-bound draft verdict, as at the item doors.
    const subjectObjects = args.type === 'object'
        && ((subjectFlows !== undefined && subjectFlows.length > 0)
            || (subjectHooks !== undefined && subjectHooks.length > 0)
            || carriesWrittenItem(args.pending?.objects, args.name))
        ? foldPendingObjectExtensions(
            mergePendingDeclarations(args.objects ?? [], withoutWrittenItem(args.pending?.objects, args.name)),
            args.pending?.objectExtensions,
        )
        : undefined;
    // A permission set is one package's (ADR-0150 D4), so a draft replaces the
    // written package's set of its name and no other's, as a skill draft does.
    // A write bound to no package replaces by name alone, as before.
    const foldSets = (live: readonly unknown[], drafts: readonly unknown[] | undefined) => (args.packageScope !== undefined
        ? mergePendingAgentSkills(live, drafts, args.packageScope.packageId)
        : mergePendingDeclarations(live, drafts));
    // The same for a permission-set write that carries subjects: its stored
    // self is the LIVE set, so a right this draft takes away is its own.
    const subjectPermissions = args.type === 'permission' && subjectFlows !== undefined && subjectFlows.length > 0
        ? foldSets(args.permissionsInForce ?? args.permissions ?? [], withoutWrittenItem(args.pending?.permissions, args.name))
        : undefined;

    // [#33378] An object write is judged with its own package's extension
    // of it folded on (published, or this batch's draft), as the build
    // judges it; the stored body is the body as written.
    const judgedBody = objectBodyAsJudged(
        args.type,
        args.name,
        args.body,
        args.ownObjectExtensionFields,
        args.pending?.objectExtensions,
    );
    const judgeFilter = judgeOverWrite(
        args.judgeFilter,
        objectsChangedByWrite({ type: args.type, judgedBody, objects, pending: args.pending, served: args.servedFields }),
    );
    const ruled = runRuntimeAuthoringRules({
        type: args.type,
        item: judgedBody,
        ...(args.packageScope !== undefined ? { packageScope: args.packageScope } : {}),
        // [#10377] Live universe + this batch's own pending drafts, folded per
        // collection. Uniform across all five on purpose: the closure ruling
        // judges a package as a self-consistent UNIT, and a per-collection
        // closure is precisely the state that produced this card — `objects`
        // had been threaded, `datasets` had not, and the difference was
        // invisible until an error-severity rule landed on the un-threaded one.
        context: {
            objects,
            permissions: (args.type === 'flow' ? foldSets : mergePendingDeclarations)(args.permissions ?? [], args.pending?.permissions),
            books: mergePendingDeclarations(args.books ?? [], args.pending?.books),
            datasets: mergePendingDeclarations(args.datasets ?? [], args.pending?.datasets),
            ...(subjectFlows !== undefined ? { flows: subjectFlows } : {}),
            ...(subjectHooks !== undefined ? { hooks: subjectHooks } : {}),
        },
        ...(subjectObjects !== undefined ? { subjectObjects } : {}),
        ...(subjectPermissions !== undefined ? { subjectPermissions } : {}),
        ...(args.summaryReadRefusal !== undefined ? { summaryReadRefusal: args.summaryReadRefusal } : {}),
        ...(args.datasetReadRefusals !== undefined ? { datasetReadRefusals: args.datasetReadRefusals } : {}),
        ...(args.sduiManifest !== undefined ? { sduiManifest: args.sduiManifest } : {}),
        ...(judgeFilter !== undefined ? { judgeFilter } : {}),
        ...(args.restoredCredentialPaths !== undefined
            ? { restoredCredentialPaths: args.restoredCredentialPaths }
            : {}),
        ...(args.rlsMembershipResolverKeys !== undefined
            ? { rlsMembershipResolverKeys: args.rlsMembershipResolverKeys }
            : {}),
        ...(args.storedObjectExtensions !== undefined
            ? { storedObjectExtensions: args.storedObjectExtensions }
            : {}),
        ...(args.liveObjectExtension !== undefined
            ? { liveObjectExtension: args.liveObjectExtension }
            : {}),
        // [#46730] The objects the same install or copy writes, for the targets
        // of the fields an object or extension write carries.
        ...(args.pending?.objectNames !== undefined
            ? { plannedObjectNames: args.pending.objectNames }
            : {}),
        ...(args.flowNodeTypeVocabulary !== undefined
            ? { flowNodeTypeVocabulary: args.flowNodeTypeVocabulary }
            : {}),
        ...(args.type === 'flow' && args.notifyChannelRoster !== undefined
            ? { notifyChannelRoster: args.notifyChannelRoster }
            : {}),
        ...(args.type === 'flow' && args.deploymentFlowNames !== undefined
            ? { deploymentFlowNames: withPendingFlowNames(args.deploymentFlowNames, args.pending?.flows) }
            : {}),
        // [#38649] The served apps a translation write's `apps` keys resolve
        // against, with the batch's app drafts replacing their live selves.
        ...(args.type === 'translation' && args.servedApps !== undefined
            ? { servedApps: mergePendingDeclarations(args.servedApps, args.pending?.apps) }
            : {}),
        // [#48415] The served catalog a dataset write's synonyms are compared with.
        ...(args.type === 'dataset' && args.servedTranslations !== undefined
            ? { servedTranslations: args.servedTranslations }
            : {}),
        // The positions an approval names, with the batch's position drafts
        // replacing their live selves.
        ...((args.type === 'flow' || args.type === 'permission') && args.servedPositions !== undefined
            ? { servedPositions: mergePendingDeclarations(args.servedPositions, args.pending?.positions) }
            : {}),
        // [ADR-0109 M2 publish half] The packages' targets a tool record binds.
        ...(args.type === 'tool' && args.toolRecordReach !== undefined
            ? { toolRecordReach: args.toolRecordReach }
            : {}),
        // [ADR-0164 D1] The skills an agent names, with the batch's skill
        // drafts replacing their live selves.
        ...(args.type === 'agent' && args.agentSkills !== undefined
            ? {
                agentSkills: {
                    skills: args.agentSkills.packages !== undefined
                        ? mergePendingAgentSkills(args.agentSkills.skills, args.pending?.skills, args.agentSkills.packages.callerPackageId)
                        : mergePendingDeclarations(args.agentSkills.skills, args.pending?.skills),
                    complete: args.agentSkills.complete,
                    ...(args.agentSkills.packages !== undefined ? { packages: args.agentSkills.packages } : {}),
                },
            }
            : {}),
    });
    // [#43823] An active webhook with no trigger, written over a live one that
    // already is one: the rule's finding is said and does not refuse, so the
    // webhook published before the rule reached this door can still be edited.
    const heldWebhookFindings = args.type === 'webhook' && args.replacesNeverFiringWebhook === true
        ? ruled.errors.filter((finding) => finding.rule === WEBHOOK_WITHOUT_TRIGGERS)
        : [];
    const judged = heldWebhookFindings.length === 0 ? ruled : {
        ...ruled,
        errors: ruled.errors.filter((finding) => !heldWebhookFindings.includes(finding)),
        advisories: [...ruled.advisories, ...heldWebhookFindings.map((finding) => ({ ...finding, severity: 'warning' as const }))],
    };
    // [#43647] The same for a flow variable name the live flow already binds.
    const heldFlowNamesApplied = withHeldFlowVariableNames(judged, args.body, args.type === 'flow' ? args.heldFlowVariableNames : undefined);
    // And for a credential reference the live connector or flow already holds.
    const result = withHeldCredentialNames(heldFlowNamesApplied, args.type, args.body, args.heldCredentialNames);

    // [#6285] The gate-local refusal, folded into the SAME verdict set as the
    // 26 shared rules — deliberately not a second envelope, a second hatch or a
    // second throw site. `runtimeTypes` cannot carry it (Q3=A: the CLI must not
    // judge deployment shape), so this is the one judgement the gate owns; the
    // wiring guard's invariant that this file names no REGISTRY rule is
    // untouched, and everything downstream — the 422, the issues array, the
    // migration hatch, the `rulesRun` disclosure — treats it identically.
    const scheduleOrgGaps = findPlatformScheduleOrgGaps({
        type: args.type,
        name: args.name,
        body: args.body,
        orgWallEnforced: args.orgWallEnforced === true,
    });

    // [#20312] The save door's own compile of an html page's source against
    // the deployment's manifest (ADR-0080 §5) — gate-local for the reason the
    // #6285 refusal above is: the manifest is a fact about the deployment, and
    // the registry's `validateJsxPages` is CLI-only. Same verdict set, same
    // 422, same hatch. `null` when it did not run (no usable manifest, not an
    // html page), which keeps an html page on a manifest-less host judged
    // exactly as before.
    const pageSourceFindings = findHtmlPageSourceGaps({
        type: args.type,
        body: args.body,
        ...(args.sduiManifest !== undefined ? { sduiManifest: args.sduiManifest } : {}),
    });
    // [#21476] The gate-local advisory for an open public form this posture
    // cannot take anonymous intake for. Warning-only by construction, so it
    // joins the advisory half and never the refusal: the write lands, and the
    // author reads why the anonymous doors withhold the form on the response.
    const publicFormIntakeGaps = findPublicFormIntakeGaps({
        type: args.type,
        name: args.name,
        body: args.body,
        objects,
        ...(args.tenancyPostureInForce !== undefined
            ? { tenancyPostureInForce: args.tenancyPostureInForce }
            : {}),
    });
    // [#28448] The gate-local refusal of a tenant's rule copy that changes what
    // the package owns — the registry's verdict, located on the body.
    const packagedRuleCopyGaps = findPackagedRuleCopyGaps({
        type: args.type,
        name: args.name,
        body: args.body,
        ...(args.packagedRuleCopyRefusal !== undefined
            ? { packagedRuleCopyRefusal: args.packagedRuleCopyRefusal }
            : {}),
    });
    // [#29025] The engine's registration refusal of an undeclared cycle, asked
    // of the same judge so the publish and the registration cannot disagree.
    const flowCycleGaps = findFlowCycleGaps({ type: args.type, name: args.name, body: args.body });
    // [ADR-0015 §10] The gate-local refusal of an external object that states no
    // organization scope on a walled deployment, which the next boot refuses.
    const externalScopeGaps = findExternalObjectScopeGaps({
        type: args.type,
        name: args.name,
        body: judgedBody,
        ...(args.bootTenancyPosture !== undefined ? { bootTenancyPosture: args.bootTenancyPosture } : {}),
    });
    const localIssues = [
        ...flowCycleGaps,
        ...scheduleOrgGaps,
        ...packagedRuleCopyGaps,
        ...hierarchyScopeGaps,
        ...externalScopeGaps,
        ...(pageSourceFindings ?? []).filter((f) => f.severity === 'error').map(toIssue),
    ];
    const advisoryFindings = [
        ...result.advisories,
        ...(pageSourceFindings ?? []).filter((f) => f.severity !== 'error'),
        ...publicFormIntakeGaps,
        // [#48213] Warning-only too: a body that holds records where the database cannot.
        ...findHeldReadGaps({ type: args.type, body: args.body, support: args.heldReadSupport }),
    ];

    // [#4717] The advisory half of D3, now with somewhere to go. The deduped
    // log below is KEPT — it is the operator's channel and costs one Set lookup
    // — but it is no longer the only one: these travel back to the caller in
    // `advisories` and `saveMetaItem` puts them on the 2xx response, which is
    // the channel the Studio / MCP / AI author this gate exists for can
    // actually read.
    const advisories = advisoryFindings.map(toIssue);

    for (const advisory of advisoryFindings) {
        const key = `${args.type}|${args.name}|${advisory.rule}|${advisory.path}`;
        if (_advisoryWarned.has(key)) continue;
        _advisoryWarned.add(key);
        console.warn(
            `[Protocol] authoring advisory on ${args.type}/${args.name}: `
            + `[${advisory.rule}] ${advisory.where} — ${advisory.message} (${advisory.hint})`,
        );
    }

    if (result.errors.length === 0 && localIssues.length === 0) return { error: null, advisories };

    const issues = [...result.errors.map(toIssue), ...localIssues];
    // [#10524] Two renderings of one array, two audiences — deliberately NOT
    // one string:
    //
    // - `detail` is the WHOLE refusal — path, rule and message prose — and
    //   goes only where no structured channel exists: the operator's
    //   un-deduped hatch warn below (#4463 acceptance).
    // - the thrown 422's `message` is `headline`: what failed, where, which
    //   rules, how many. Every wire face the message lands on carries the
    //   SAME `issues` array structurally (`error.details.issues` on the
    //   single-item 422, `failed[].issues` on the batch response), so
    //   restating the issue prose in the message made every console render
    //   each finding twice — the summary-then-bullets duplication this trim
    //   removes. The leading count subsumes the old `(+N more)` tail; the
    //   prose lives once, in `issues[]`.
    const locators = issues
        .slice(0, 3)
        .map((i) => `${i.path || i.where || '<root>'} [${i.rule}]`)
        .join('; ');
    const headline = `${issues.length} issue${issues.length === 1 ? '' : 's'} — ${locators}`;
    const detail = issues
        .slice(0, 3)
        .map((i) => `${i.path || i.where || '<root>'}: [${i.rule}] ${i.message}`)
        .join('; ')
        + (issues.length > 3 ? ` (+${issues.length - 3} more)` : '');
    // The registry's own disclosure, plus the gate-local rule when it was
    // applicable to this type. `rulesRun` exists so a caller can tell "clean"
    // from "nothing ran"; a judgement that can refuse a write and never appears
    // here would reintroduce exactly the ambiguity it was added to remove.
    const rulesRun = [
        ...result.rulesRun,
        ...(args.type === 'flow' ? [FLOW_UNDECLARED_CYCLE, PLATFORM_SCHEDULE_CREATE_RECORD_ORG_MISSING] : []),
        ...(args.type === 'form' ? [PUBLIC_FORM_INTAKE_UNAVAILABLE] : []),
        ...(judgesHeldReads(args.type, args.heldReadSupport) ? [HELD_READ_UNSUPPORTED] : []),
        ...(args.type === 'permission' && args.hierarchyResolverMounted !== undefined
            ? [HIERARCHY_SCOPE_CAPABILITY_REQUIRED]
            : []),
        ...(pageSourceFindings !== null ? [HTML_PAGE_SOURCE_COMPILE, PAGE_REQUIRES_DISAGREES_WITH_SOURCE] : []),
        ...(args.type === 'object' && args.packagedRuleCopyRefusal !== undefined ? [VALIDATION_RULE_COPY_CHANGED] : []),
        ...(judgesExternalObjectScope(args.type, args.bootTenancyPosture)
            ? [EXTERNAL_OBJECT_ORGANIZATION_SCOPE_UNDECLARED]
            : []),
    ];

    if (unlintedWritesAllowed()) {
        // Loud by construction (#4463 acceptance): the operator who set the
        // hatch gets the whole refusal in the log, every time, un-deduped —
        // this is a migration window, not a supported steady state.
        console.warn(
            `[Protocol] OS_ALLOW_UNLINTED_METADATA_WRITES=1 — ALLOWING a publish of `
            + `${args.type}/${args.name} that ${issues.length} author-time gating rule(s) reject: ${detail}. `
            + `The rules that ran: ${rulesRun.join(', ')}. Unset the variable once the metadata is fixed; `
            + `the runtime will execute this body as published.`,
        );
        // [#4717] The hatch converts a REFUSAL into a log; it does not promote
        // the gating findings into the advisory channel. `advisories` means
        // "did not block this write", and a finding that only failed to block
        // because an operator set a migration flag is not that — it is in the
        // un-deduped refusal log above, in full, every time. Widening this to
        // carry them would put `severity: 'error'` entries on a 2xx.
        return { error: null, advisories };
    }

    // The message opens with the sentence, not with a bracketed restatement of
    // the `code` assigned below. The 2026-08-29 maintainer ruling is one
    // envelope semantics — `error` is HUMAN LANGUAGE, `code` is the MACHINE
    // TOKEN — and `withoutDeclaredCodePrefix` strips only the `CODE:` spelling,
    // so a lowercase `[tag]` opener reached every caller's `error.message`
    // restating what `code` already carries. The `[rule]` locators inside
    // `headline` stay: they name WHICH finding, a fact no other field carries.
    // Pinned as an absence in `protocol.bracketed-refusal-opener-absence.test.ts`.
    const err = new Error(
        `${args.type}/${args.name} failed author-time validation: ${headline}`,
    );
    (err as any).code = 'INVALID_METADATA';
    (err as any).status = 422;
    (err as any).issues = issues;
    // Which rules produced the verdict, so a caller can tell "clean" from
    // "nothing ran" without guessing (route 3 of the surface-ownership rules:
    // absence must be loud).
    (err as any).rulesRun = rulesRun;
    // The caller throws `error`; `advisories` rides along for symmetry and is
    // dropped with the response that never happens.
    return { error: err, advisories };
}
