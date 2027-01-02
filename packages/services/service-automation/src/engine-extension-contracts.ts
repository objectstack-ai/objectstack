// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

// [#38667] The trigger, connector and flow-function extension contracts and the
// resolvers a host attaches: `FlowTriggerBinding`, `FlowTrigger`, the connector
// action and hold shapes, `FlowFunction*` and the `Flow*Resolver` types:
// top-level declarations of `engine.ts`, moved out of it whole.
//
// A MOVE, not a redesign: each declaration below is the text it had in
// `engine.ts`, in the same order, comments and docblocks included, unedited
// but for an `export` on a declaration another module now reads. `engine.ts`
// re-exports every name it exported before, so `index.ts` and every module
// that imports `./engine.js` read what they read.

import type { FlowFunctionEffect } from '@objectstack/spec/automation';
import type { AutomationContext, Logger } from '@objectstack/spec/contracts';
import type { Connector, ConnectorOrigin, ConnectorState } from '@objectstack/spec/integration';
import type { RunDataContext, SeededRunContext } from './runtime-identity.js';

// ─── Trigger Interface (Plugin Extension Point) ─────────────────────

/**
 * A normalized description of *what* fires a flow, derived by the engine from
 * the flow's `start` node and handed to the matching {@link FlowTrigger} when a
 * flow is activated. Concrete triggers (record-change, schedule, …) read the
 * fields they care about and ignore the rest.
 *
 * The engine — not the trigger — owns parsing the start node, so trigger
 * plugins stay decoupled from flow-definition internals (mirrors how
 * `connector_action` keeps connectors decoupled from node config).
 */
export interface FlowTriggerBinding {
    /** Flow this binding activates. */
    readonly flowName: string;
    /** record-change: the object whose mutations fire the flow. */
    readonly object?: string;
    /** record-change: the start node's `triggerType` (e.g. 'record-after-update'). */
    readonly event?: string;
    /**
     * Optional trigger predicate copied from the start node's `condition`. The
     * engine evaluates it before running the flow; triggers may ignore it.
     */
    readonly condition?: string | { dialect?: string; source?: string; ast?: unknown };
    /** schedule: cron/interval descriptor (parsed but not yet acted on here). */
    readonly schedule?: unknown;
    /**
     * [commit ecdfc9411] schedule / time_relative: the ACTING ORGANIZATION the flow
     * declares on its start node (`config.organization`), resolved through
     * `@objectstack/spec`'s {@link resolveScheduleOrganization} so authoring,
     * this lift and the triggers cannot disagree about what counts as declared.
     *
     * Populated only for the two time-triggered kinds. `record_change` and
     * `api` bindings leave it `undefined` BY CONSTRUCTION rather than by
     * omission: both are fired by a caller who already carries an organization,
     * and lifting a declared one onto them would let a flow overrule the tenant
     * of the very write that triggered it.
     *
     * `undefined` here is a REFUSAL condition for the trigger that receives it,
     * never a default to be filled in downstream: the time triggers THROW from
     * `start()` on it, so `ExtensionsModule#activateFlowTrigger`'s catch records the flow
     * as unbound and {@link getTriggerBindingAudit} lists it — see the schedule
     * trigger's `refuseMissingOrganization`.
     */
    readonly organization?: string;
    /** The raw start-node `config`, for trigger-specific fields not modeled above. */
    readonly config?: Record<string, unknown>;
    /**
     * [#20790] api: the inbound hook's secret, read at VERIFICATION time —
     * present whenever the flow has one, whether its definition carries it as
     * a literal (a packaged flow), names it by `config.secretRef` (the
     * deployment fills the name; read through the credential resolver), or the
     * write-only credential channel holds it (every flow stored through the
     * metadata save door; `config` then carries none). The channel's row wins
     * over a literal where one exists. Never cached: a rotation applies to the
     * next post. Rejects when a held secret does not come back, or a named one
     * resolves to nothing — the trigger answers that post as unavailable,
     * never as verified.
     */
    readonly resolveSecret?: () => Promise<string | undefined>;
    /**
     * record_change: asked ahead of a write that would start this flow, before
     * anything is stored. A returned reason means the write must be refused
     * with it (the run would be past the record-change chain limit);
     * `undefined` means it may go on. A trigger that does not ask lets the
     * write stand, and the engine refuses the run alone.
     */
    readonly refuseWrite?: () => string | undefined;
}

/**
 * What the callback a trigger was handed at {@link FlowTrigger.start} answers
 * when the run it fired failed: the run ran and failed, or was refused before
 * it started for a reason nobody chose. A run that completed, paused, refused
 * by its own `end` node or was skipped by its start condition answers nothing,
 * and so does a flow that is switched off.
 *
 * It is RETURNED, never thrown, and the engine has already logged the failure.
 * A trigger whose event source keeps a record of its own (a job run) reads it;
 * any other trigger may ignore it.
 */
export interface FlowTriggerRunFailure {
    readonly outcome: 'failed';
    /** The error the run failed, or was refused, with. */
    readonly error: string;
}

/**
 * What a trigger may hand the callback beside the context: the keys it claimed
 * for this run ({@link AutomationEngine.claim}). With them, the engine keeps
 * those claims from the run's first pause until the run ends, and answers a
 * {@link FlowTriggerRunPause} for a run that paused.
 */
export interface FlowTriggerDispatch {
    readonly claimKeys: readonly string[];
}

/**
 * What the callback answers when the run paused and the engine keeps its
 * claims ({@link FlowTriggerDispatch}): the trigger does not settle them. Never
 * answered to a trigger that handed over no keys.
 */
export interface FlowTriggerRunPause {
    readonly outcome: 'waiting';
    readonly runId: string;
}

/**
 * Trigger interface. Schedule/Event/API triggers are registered via plugins.
 *
 * The engine completes the wiring: when a flow whose start node maps to this
 * trigger's {@link type} is registered (or when this trigger is registered
 * after such flows already exist), the engine calls {@link start} with the
 * parsed {@link FlowTriggerBinding} and a `callback` that runs the flow. The
 * trigger subscribes to its event source (e.g. an ObjectQL lifecycle hook) and
 * invokes `callback(ctx)` when it fires, which answers a
 * {@link FlowTriggerRunFailure} when the run failed. {@link stop} tears that
 * subscription down when the flow is unregistered/disabled or the trigger is
 * removed.
 */
export interface FlowTrigger {
    readonly type: string;
    start(
        binding: FlowTriggerBinding,
        callback: (ctx: AutomationContext, dispatch?: FlowTriggerDispatch) => Promise<void | FlowTriggerRunFailure | FlowTriggerRunPause>,
    ): void;
    stop(flowName: string): void;
    /**
     * [#25235] Optional. Called when the engine refuses to arm `flowName` ON
     * PURPOSE before ever reaching {@link start} — the scheduled-work policy is
     * off — so a trigger that keeps arming state outside this process can
     * disarm what an earlier kernel left armed, whether or not this one bound
     * it. {@link stop} says something else: the flow is withdrawn, disabled or
     * no longer asks for this trigger. The engine calls it for a flow it
     * released too, although this process never started that one.
     *
     * The schedule trigger is the one that needs it: its `sys_job` row is how
     * the next kernel tells "the kernel stopped ticking" from "the flow was
     * refused", and a refusal that left no mark there would read as a silence
     * and record every due time of it as `missed`. The row may be shared with a
     * server that runs the flow, so the mark does not switch the job off.
     */
    release?(flowName: string): void;
    /**
     * Optional. Is the flow armed right now, as this trigger's own state has
     * it: `true` only while whatever {@link start} arms is in place, or on its
     * way there. The engine asks it before it leaves an unchanged flow armed
     * across a metadata reload; `false`, or no such method, re-arms the flow
     * through {@link stop} and {@link start}.
     *
     * A trigger whose `start()` returns before its event source has answered
     * must answer `false` once that source refused: the reload is what retries
     * it, and the engine cannot see the refusal.
     */
    isArmed?(flowName: string): boolean;
}

// ─── Connector Registry (Plugin Extension Point) ────────────────────

/**
 * Context handed to a connector action handler. Carries the live flow variable
 * map and the trigger context so a handler can read prior-node output, plus a
 * logger. The platform ships the registry + the `connector_action` dispatch
 * node (baseline, ADR-0018 §Addendum); *concrete* connectors — `connector-rest`,
 * `connector-slack`, … — are plugins that register handlers here.
 */
export interface ConnectorActionContext {
    readonly variables: Map<string, unknown>;
    readonly automation: AutomationContext;
    readonly logger: Logger;
}

/**
 * A handler for one connector action. Receives the (already-resolved) input
 * mapped from the flow node and returns the action's output, which the
 * `connector_action` node writes back into flow variables.
 */
export type ConnectorActionHandler = (
    input: Record<string, unknown>,
    ctx: ConnectorActionContext,
) => Promise<Record<string, unknown>>;

// `ConnectorOrigin` / `ConnectorState` / `ConnectorDescriptor` /
// `ConnectorActionDescriptor` are declared in `@objectstack/spec/integration`
// (imported above, re-exported from this package's index). [#4127] They used to
// be declared HERE — which put the return type of `IAutomationService`'s
// `getConnectorDescriptors` inside one implementation of that contract, so the
// contract could not name the method and the dispatcher route serving it had to
// duck-type it. Same reason the provider contract lives in the spec: a
// connector plugin or a designer client speaks about registered connectors
// without importing this engine.

/**
 * A connector registered on the engine: its validated {@link Connector}
 * definition plus the handler for each action it declares.
 */
export interface RegisteredConnector {
    readonly def: Connector;
    readonly handlers: Record<string, ConnectorActionHandler>;
    /** How this connector was registered (ADR-0097 §4). Defaults to `plugin`. */
    readonly origin: ConnectorOrigin;
    /** Dispatchability (#3017). `registerConnector` always yields `ready`. */
    readonly state: ConnectorState;
    /** Why the connector is degraded — set only when `state` is `degraded`. */
    readonly degradedReason?: string;
    /**
     * [#28016] Set only on a degraded connector the platform does NOT retry:
     * what re-attempts it instead. Absent on an instance on the #3017 backoff.
     */
    readonly degradedHold?: ConnectorHold;
}

/**
 * [#28016] What re-attempts a **held** degraded instance — one neither the
 * retry timer nor an unchanged reload re-attempts (a restart always does):
 *
 *  - `declaration`: an edit of its declaration — a configuration fault met on
 *    a retry (#27992), or a credential written into the declaration that the
 *    upstream refused (#27237);
 *  - `credential`: setting the stored credential `ref` again — a value stored
 *    through the credential door that the upstream refused (#27237).
 *  - `connection`: an administrator connecting the instance — an
 *    `authorization_code` instance never authorized, or whose grant the
 *    authorization server refused (ADR-0143 D4).
 */
export type ConnectorHold =
    | { readonly kind: 'declaration' }
    | { readonly kind: 'credential'; readonly ref: string }
    // ADR-0143 D4 — an `authorization_code` instance with no working connection.
    | { readonly kind: 'connection' };

// The connector **provider** contract (ADR-0097) — ConnectorProviderFactory,
// ConnectorProviderContext, ConnectorMaterialization — lives in
// `@objectstack/spec/integration` so a connector plugin can implement a factory
// depending only on the spec, with no runtime coupling to this engine. Imported
// above; re-exported from this package's index for convenience.

/**
 * Context handed to a named handler function invoked from a `script` node
 * (#1870). Mirrors {@link ConnectorActionContext} but carries the node's mapped
 * `input` so the function reads its arguments without reaching into the raw
 * variable map. The function's return value becomes the node output.
 *
 * Note what is NOT here: any handle on the data engine. A flow function is a
 * pure compute step (`ActionDescriptor.handlerContract: 'pure'`, #4396) — it
 * returns a value and a later declarative node persists it — so the context
 * gives it nothing to write with. That is as far as the runtime can go: a
 * function is ordinary host code and may close over a client at module scope,
 * which is why one that legitimately writes DECLARES it
 * (`FlowFunctionEffect`) instead of being detected.
 */
export interface FlowFunctionContext {
    /** Inputs mapped from the node's `config.inputs` (already in scope). */
    readonly input: Record<string, unknown>;
    /** Live flow variable map — read prior-node output / write results. */
    readonly variables: Map<string, unknown>;
    /** The flow execution / trigger context. */
    readonly automation: AutomationContext;
    readonly logger: Logger;
}

/**
 * A named handler function callable from a `script` node. Returns the node's
 * output (any JSON-serializable value); returning `undefined` yields an empty
 * output. Authored packages contribute these via `defineStack({ functions })`,
 * which the host bridges in through {@link AutomationEngine.setFunctionResolver}.
 */
export type FlowFunctionHandler = (ctx: FlowFunctionContext) => unknown | Promise<unknown>;

/**
 * A resolved function: the callable plus what it DECLARED about itself at
 * registration (#4396).
 *
 * The effect is what keeps the run summary honest for the one case the purity
 * contract does not cover. A `script` step normally reports no record metrics —
 * accurate, because a pure function's writes are downstream declarative nodes
 * that count themselves — but a function declared `'writes'` gets its step
 * marked `unmeasuredEffect`, so the run says "an effect I cannot count"
 * rather than claiming it wrote nothing.
 */
export interface FlowFunctionRegistration {
    readonly handler: FlowFunctionHandler;
    /** Declared data effect. Absent ⇒ `'pure'`, the contract's default. */
    readonly effect?: FlowFunctionEffect;
}

/**
 * Resolves a function name to its handler. Injected by the host (the automation
 * plugin bridges it to ObjectQL's function registry, fed by `bundle.functions`),
 * so the engine stays decoupled from any specific function registry. Returns
 * `undefined` for an unknown name, letting the `script` node fail the step
 * loudly instead of silently no-op'ing (#1870).
 *
 * A resolver may return the bare handler — which IS the declaration
 * `effect: 'pure'`, written the short way — or a {@link FlowFunctionRegistration}
 * carrying what the function declared.
 *
 * [ADR-0150 D3/D4] `callerPackageId` is the package the calling flow's armed
 * body comes from ({@link AutomationEngine.armedFlowPackage}), or `null` for a
 * caller with no package: an environment-authored flow, an environment
 * override of a packaged flow, a call outside a run. A function is resolved in
 * the package of the flow that names it, so a resolver over a registry that
 * holds one function per package answers that package's own, else the one
 * holder its declared closure (plus `sys` and the platform) reaches. Where the
 * name means no single function for that caller, the resolver THROWS the
 * package-scoped refusal (`PackageScopedNameRefusedError`, `409
 * RESOURCE_CONFLICT`, naming every candidate) rather than answering one of
 * them or `undefined`. A resolver that holds one function per name may ignore
 * the argument.
 */
export type FlowFunctionResolver = (
    name: string,
    callerPackageId: string | null,
) => FlowFunctionHandler | FlowFunctionRegistration | undefined;

/**
 * Resolves the schema of the object a flow's conditions bind against — its field
 * names and (spec) types — so `registerFlow` can run the same schema-aware
 * expression checks as `objectstack build` (ADR-0032 tiers 2–4): unknown
 * `record.<field>` refs, likely bare-field typos, and text/boolean fields
 * misused in arithmetic (#1928). Injected by the host (bridged to the object
 * registry), so the engine stays decoupled from any metadata store. Returns
 * `undefined` for an unknown object. When unwired, registration validation is
 * unchanged (syntax + bare-ref only). What it surfaces on a CONDITION is
 * advisory (logged as a warning, never thrown). One verdict is not: on a flow
 * VALUE envelope it adds the date-text family's refusal (#34451,
 * `FlowEvaluation#valueEnvelopeRefusals`), an expression that faults on
 * every run, so a flow carrying one stops registering once a resolver is wired —
 * on a record-triggered flow or a time-relative sweep of the typed object that
 * rebinds neither `record` nor `previous` itself, the flows whose `record` is
 * that row.
 */
export type FlowObjectSchemaResolver = (
  objectName: string,
) => {
    fields?: readonly string[];
    fieldTypes?: Record<string, string>;
    /** [#36167] The list-valued fields (`ExprSchemaHint.multiValueFields`, `@objectstack/formula`). */
    multiValueFields?: readonly string[];
} | undefined;

/**
 * The authorization envelope a `runAs:'user'` run needs to enforce its data
 * ops as the triggering user (#3356): the user's resolved position names and
 * permission-set names (the two lists the data security middleware keys on),
 * plus their tenant and their fellow-organization peers. Built by
 * {@link FlowUserGrantsResolver}.
 */
export interface FlowUserGrants {
  positions: string[];
  permissions: string[];
  /**
   * [ADR-0150 D3] The `(package, name)` address of each set in
   * {@link permissions} (`resolveUserAuthzGrants`' own field). Run setup seeds
   * it beside them ({@link SeededRunContext.permissionSetAddresses}). A
   * resolver that omits it leaves the names to resolve caller-less.
   */
  permissionSetAddresses?: SeededRunContext['permissionSetAddresses'];
  tenantId?: string;
  /**
   * The user's peers in the organization the resolver was asked about, the
   * user included: the value RLS reads as `current_user.org_user_ids`
   * (`resolveUserAuthzGrants`' own field, under its own name). Run setup seeds
   * it on the run context ({@link SeededRunContext}). A resolver that omits it
   * leaves the run without one, so every policy that reads it drops out: the
   * run sees less, never more.
   */
  org_user_ids?: string[];
  /**
   * [ADR-0093 D8.1, as amended] Every organization the user holds a current
   * membership in (`resolveUserAuthzGrants`' own field, under its own name):
   * what the organization wall reads, under every posture. Run setup seeds it
   * on the run context ({@link SeededRunContext.accessible_org_ids}); a
   * resolution that throws seeds an empty one. A resolver that answers but
   * omits it leaves the run without one, and the wall then judges the run as
   * it judges any context that carries none.
   */
  accessible_org_ids?: string[];
  /**
   * The user's unique email, the value RLS reads as `current_user.email`
   * (`resolveUserAuthzGrants`' own field, under its own name). Run setup
   * seeds it on the run context as {@link AutomationContext.email}. A
   * resolver that omits it leaves the run without one, so every policy that
   * reads it drops out: the run sees less, never more.
   */
  email?: string;
  /**
   * The user's posture rung, derived from the grants above by the resolver a
   * request's envelope is built through (`resolveUserAuthzGrants`' own field,
   * under its own name). Run setup seeds it beside the positions and
   * permission sets ({@link SeededRunContext.posture}). A resolver that omits
   * it leaves the run without one, so every reader of the rung answers as for
   * a principal below it: the run sees less, never more.
   */
  posture?: SeededRunContext['posture'];
  /**
   * [ADR-0151 D3] `'agent'` when the user is an AI service account
   * (`resolveUserAuthzGrants`' own field, under its own name). Run setup seeds
   * it beside the grants ({@link SeededRunContext.principalKind}).
   */
  principalKind?: 'agent';
  /**
   * The capabilities the user's permission sets grant
   * (`resolveUserAuthzGrants`' own field, under its own name; an AI service
   * account's is empty there). Read by the two admissions that judge a
   * flow's `requiredPermissions`: a dry run's ({@link AutomationEngine.dryRun})
   * and a running flow's `subflow` or `map` step starting a child flow for the
   * run's user (`child-flow-start-admission.ts`). Run setup does not seed it on
   * a run context. A resolver that omits it admits no declared capability.
   */
  systemPermissions?: string[];
}

/**
 * Resolves the authorization grants a named user holds. Injected by the host —
 * the automation plugin bridges it to `@objectstack/core`'s
 * `resolveUserAuthzGrants`, which reads `sys_member` / `sys_user_position` /
 * `sys_*_permission_set` — so the engine stays decoupled from the identity
 * store. Returns `undefined` (or throws, tolerated) when grants can't be
 * resolved. Three readers:
 *
 *  - **Run setup of a `runAs:'user'` run** reads the triggering user's grants
 *    so its data nodes enforce RLS exactly as that user rather than the bare
 *    member/everyone fallback (#3356, follow-up to #1888). Unread grants leave
 *    the run with whatever identity the trigger already carried (see
 *    `FlowEvaluation#resolveRunContext`); when unwired, the
 *    trigger-supplied context is used verbatim.
 *  - **A dry run's admission** reads `systemPermissions` to judge the draft's
 *    `requiredPermissions` ({@link AutomationEngine.dryRun}).
 *  - **A `subflow` or `map` step's child start** reads the run's user's
 *    `systemPermissions` to judge the child flow's `requiredPermissions`, and
 *    the user's `principalKind` to judge a child declared `runAs: 'system'`
 *    (`child-flow-start-admission.ts`). This read fails closed: unread grants
 *    — no resolver wired, one that throws or answers nothing — admit no
 *    declared capability and start no child that runs as the system, so an
 *    engine with no resolver wired refuses, for a run that names a user,
 *    every child that names a capability or runs as the system.
 */
export type FlowUserGrantsResolver = (
  userId: string,
  tenantId: string | undefined,
) => Promise<FlowUserGrants | undefined> | FlowUserGrants | undefined;

/**
 * Resolves the tenant default currency (ISO 4217, the `localization.currency`
 * setting) of a run's organization, so a flow text slot's
 * `{{ amount | currency }}` hole with no argument formats in it. Injected by
 * the host — the automation plugin bridges it to `@objectstack/core`'s
 * `resolveLocalizationContext`, the read a request resolves
 * `ExecutionContext.currency` with. Returns `undefined` when the read succeeded
 * and the organization has none; run setup then leaves
 * {@link AutomationContext.currency} unset, and such a hole refuses the node by
 * name, a guard refusal. When unwired, the same: nothing is guessed.
 *
 * [#28056] Rejects when the read FAILED: it learned nothing, so it is never
 * read as `undefined`. Run setup leaves `currency` unset and notes the failure
 * for that run, and a hole that then refuses for want of a default fails its
 * node as a runtime failure instead: a `fault` edge routes it, and the run can
 * succeed once the read does (`gradeAfterTenantCurrencyReadFault`).
 */
export type FlowTenantCurrencyResolver = (
  tenantId: string | undefined,
) => Promise<string | undefined> | string | undefined;

/**
 * Resolves the time zone a run's CEL names days in
 * ({@link AutomationContext.timezone}), from the organization and the user the
 * run names; a run may name neither. Injected by the host: the automation
 * plugin bridges it to the data engine's own step for a context with no zone
 * (ADR-0053 D-D1 item 16), so `today()` and a filter of the same run name one
 * day. `undefined` is UTC. When unwired, a run keeps the zone its caller
 * handed, else UTC.
 */
export type FlowTimezoneResolver = (
  run: { readonly tenantId?: string; readonly userId?: string },
) => Promise<string | undefined> | string | undefined;

/**
 * Resolves the language of a run's ORGANIZATION — the language a sentence the
 * flow writes into a record is picked in (ruling 6913660232 on
 * objectstack#34062, letter B): the organization's Localization setting when
 * somebody set it, else the app's declared `i18n.defaultLocale`. Injected by
 * the host — the automation plugin bridges it to `@objectstack/core`'s
 * `resolveOrganizationLocale`, the one reader of that ladder. Returns
 * `undefined` when neither answers; the text is then written as authored.
 * Rejects when the read FAILED: it learned nothing, so the record node fails
 * rather than writing another language over the organization's choice.
 * When unwired, nothing is picked: marked text is written as authored.
 */
export type FlowOrganizationLocaleResolver = (
  tenantId: string | undefined,
) => Promise<string | undefined> | string | undefined;

/**
 * Re-reads the specified single-hop lookup relations of a record-change flow's
 * triggering record so `{record.<lookup>.<field>}` templates can traverse them
 * (#3475). Injected by the host — the automation plugin bridges it to a
 * data-engine `findOne(..., { expand, context })` scoped by the run's identity
 * ({@link resolveRunDataContext}), so the referenced object's RLS/FLS are
 * enforced as the RUN (never system-elevated for a `runAs:'user'` run). Returns
 * the re-read record (with the requested relations expanded to objects) or
 * `undefined`; only the declared relation keys are grafted onto the run record.
 * When unwired, lookup traversal stays unresolved (the pre-#3475 behavior).
 */
export type FlowRecordExpander = (
  objectName: string,
  id: unknown,
  expandFields: readonly string[],
  runContext: AutomationContext,
) => Promise<Record<string, unknown> | undefined> | Record<string, unknown> | undefined;

/**
 * Reads the rows a `map` step's items name, in the scope of one supplier of the
 * run's values (`map-item-records.ts`). Injected by the host: the automation
 * plugin bridges it to the data engine the CRUD nodes use. When unwired, a
 * step whose items are records a person named starts none of them.
 */
export interface FlowItemRecordReader {
  /** The rows of `ids` that `scope` is delivered, in any order; a hidden or absent one is left out. */
  read(object: string, ids: readonly string[], scope: RunDataContext): Promise<ReadonlyArray<Record<string, unknown>>>;
  /** Whether the account `userId` exists and no ban holds. */
  accountIsOpen(userId: string): Promise<boolean>;
}
