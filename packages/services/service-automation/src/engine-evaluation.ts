// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#38905 item 6] Flow evaluation for `AutomationEngine`: the bodies that are
 * a function of a flow, a run's variables and context, and the readers the
 * host attaches late — and of nothing else the engine holds. Building a run's
 * context (its identity, grants, currency and expanded lookups) and the
 * context a decision's segment resumes with; seeding a run's variables;
 * the CEL scope, a condition, a `value` envelope and the one notion of a
 * malformed envelope; a flow's text slots, terminal message and translated
 * template; a named function for a `script` node; and the setters of the
 * late-set readers.
 *
 * {@link FlowEvaluation} owns no state of its own. The readers live in the
 * engine's {@link EngineCollaborators} holder (./engine-collaborators.ts),
 * handed here by reference; the setters write it, and every body reads it at
 * call time. The engine builds one module in its constructor and keeps it in
 * a private field; each public member of the engine over these bodies is a
 * one-line delegation to the method of the same name here, and the method's
 * docblock on the engine is its contract. A private member's docblock moved
 * here with its body. The module reads what it does not own through a
 * forwarding arrow the engine hands its constructor, called at call time: the
 * package of the flow a run calls from (`flowCallerPackage`) and a slot key's
 * flow name (`flowSlotName`), both still the engine's.
 *
 * The other modules reach these bodies here, except `evaluateCondition`, which
 * they reach back through the engine: tests in this package,
 * `trigger-record-change` and `verify` set an instance spy on the engine's
 * `evaluateCondition` and count the calls a run makes, so the engine's member
 * must stay the one called.
 *
 * The module imports `engine.ts` for types only. `index.ts` re-exports nothing
 * from this module.
 */

import type { FlowParsed } from '@objectstack/spec/automation';
import type { AutomationContext, Logger, ResumeSignal } from '@objectstack/spec/contracts';
import type { FlowTerminalMessageKey } from '@objectstack/spec/system';
import {
    celScope,
    valueEnvelopeRefusals,
    evaluateValueEnvelope,
    evaluateCondition,
    seedDeclaredVariables,
    seedRunVariables,
    type ValueEnvelopeRefusal,
} from './dag-traversal.js';
import {
    resolveRunContext,
    seedRunGrants,
    resolveDecisionSegmentContext,
    expandDeclaredLookups,
} from './run-resume.js';
import { resolveFunction } from './flow-definitions.js';
import {
    renderFlowTerminalMessage,
    renderFlowTextSlot,
    translatedFlowTemplate,
} from './node-text-rendering.js';
import type {
    FlowFunctionRegistration,
    FlowFunctionResolver,
    FlowObjectSchemaResolver,
    FlowUserGrantsResolver,
    FlowTenantCurrencyResolver,
    FlowTimezoneResolver,
    FlowOrganizationLocaleResolver,
    FlowRecordExpander,
    FlowItemRecordReader,
} from './engine-extension-contracts.js';
import { describeThrownForLog } from './thrown-cause-diagnostics.js';
import type { RefusalI18nService, FlowTextSlotTranslation } from './engine-signals.js';
import type { SuspendedRun } from './engine-resume.js';
import type { EngineCollaborators } from './engine-collaborators.js';
import type { FlowCatalogModule } from './engine-flow-catalog.js';
import type { FlowSlotsModule } from './engine-flow-slots.js';

/** Flow evaluation for one `AutomationEngine`, over its collaborators holder. */
export class FlowEvaluation {
    /**
     * @param collaborators the engine's holder of its logger and late-set readers, read at call time.
     * The others are the engine members the bodies call and do not own, each a
     * forwarding arrow, called at call time.
     */
    constructor(
        private readonly collaborators: EngineCollaborators,
        private readonly flowCallerPackage: FlowSlotsModule['flowCallerPackage'],
        private readonly flowSlotName: FlowSlotsModule['flowSlotName'],
        private readonly getRunFlow: FlowCatalogModule['getRunFlow'],
    ) {}

    /** The engine's logger, off the holder. */
    private get logger(): Logger { return this.collaborators.logger; }

    /** `AutomationEngine#setFunctionResolver`; the method's docblock there is its contract. */
    setFunctionResolver(resolver: FlowFunctionResolver | null): void {
        this.collaborators.functionResolver = resolver;
    }

    /** `AutomationEngine#setObjectSchemaResolver`; the method's docblock there is its contract. */
    setObjectSchemaResolver(resolver: FlowObjectSchemaResolver | null): void {
        this.collaborators.objectSchemaResolver = resolver;
    }

    /** `AutomationEngine#setUserGrantsResolver`; the method's docblock there is its contract. */
    setUserGrantsResolver(resolver: FlowUserGrantsResolver | null): void {
        this.collaborators.userGrantsResolver = resolver;
    }

    /** `AutomationEngine#setTenantCurrencyResolver`; the method's docblock there is its contract. */
    setTenantCurrencyResolver(resolver: FlowTenantCurrencyResolver | null): void {
        this.collaborators.tenantCurrencyResolver = resolver;
    }

    /**
     * `AutomationEngine#setTimezoneResolver`. Wire the host's reading of a
     * run's time zone, which seeds {@link AutomationContext.timezone} at run
     * setup and on each resumed segment: the calendar `today()` reads in the
     * run's CEL. The automation plugin bridges it to the data engine's own
     * step. `null` detaches it: a run then keeps the zone its caller handed,
     * else UTC.
     */
    setTimezoneResolver(resolver: FlowTimezoneResolver | null): void {
        this.collaborators.timezoneResolver = resolver;
    }

    /**
     * `AutomationEngine#setOpenTransactionProbe`. Wire the host's answer to
     * "does the code that runs now stand in a transaction the data engine has
     * open". Asked when a step fails in a flow that goes on after a failed step
     * (`errorHandling.strategy: 'continue_on_error'`): there the run stops, for
     * a database may accept nothing more in that transaction. The automation
     * plugin bridges it to `openTransactionKind`. `null` detaches it: no
     * transaction is then assumed.
     */
    setOpenTransactionProbe(probe: (() => boolean) | null): void {
        this.collaborators.openTransactionProbe = probe;
    }

    /**
     * Set {@link AutomationContext.timezone} on `context`, the run's own
     * object, to the zone the wired resolver names. Written in place: a failed
     * currency read is noted against the context OBJECT
     * (`noteTenantCurrencyReadFault`), and a copy would lose the note. A read
     * that throws is UTC, as it is for a filter, and the log says so.
     */
    private async seedTimezone(context: AutomationContext): Promise<AutomationContext> {
        const resolver = this.collaborators.timezoneResolver;
        if (!resolver) return context;
        let timezone: string | undefined;
        try {
            timezone = await resolver({ tenantId: context.tenantId, userId: context.userId });
        } catch (err) {
            this.logger.warn(
                `[automation] flow '${context.flowName}' could not read its organization's time zone — ` +
                `today() names the UTC day in this run. The read's failure is in this record's meta.`,
                describeThrownForLog(err),
            );
        }
        if (timezone) context.timezone = timezone;
        else delete context.timezone;
        return context;
    }

    /** `AutomationEngine#setOrganizationLocaleResolver`; the method's docblock there is its contract. */
    setOrganizationLocaleResolver(resolver: FlowOrganizationLocaleResolver | null): void {
        this.collaborators.organizationLocaleResolver = resolver;
    }

    /** `AutomationEngine#setRecordExpander`; the method's docblock there is its contract. */
    setRecordExpander(expander: FlowRecordExpander | null): void {
        this.collaborators.recordExpander = expander;
    }

    /**
     * `AutomationEngine#setItemRecordReader`. Wire the host's read of the rows
     * a `map` step's items name ({@link FlowItemRecordReader}). `null` detaches
     * it: such a step then starts no item a person's values name.
     */
    setItemRecordReader(reader: FlowItemRecordReader | null): void {
        this.collaborators.itemRecordReader = reader;
    }

    /** `AutomationEngine#setI18nServiceSource`; the method's docblock there is its contract. */
    setI18nServiceSource(source: (() => RefusalI18nService | undefined) | undefined): void {
        this.collaborators.i18nServiceSource = source;
    }

    /** `AutomationEngine#resolveFunction`; the method's docblock there is its contract. */
    resolveFunction(name: string, context?: AutomationContext): FlowFunctionRegistration | undefined {
        // The body lives in ./flow-definitions.ts (#25222).
        const collaborators = this.collaborators;
        const host: ThisParameterType<typeof resolveFunction> = {
            get functionResolver() { return collaborators.functionResolver; },
        };
        return resolveFunction.call(host, name, this.flowCallerPackage(context));
    }

    /**
     * Build the run's effective {@link AutomationContext} from `flow.runAs` — a
     * COPY, never mutating the caller's context, so the elevation is scoped to
     * this run and the caller's identity is restored when the run returns
     * (ADR-0049 / #1888). The single construction point shared by `execute()` and
     * `executeWithoutRetry()`.
     *
     * Also warns about the user-less case (#1888 follow-up, closed by #3760): a
     * flow whose effective `runAs` is `'user'` but whose trigger resolved no user
     * has no identity to scope to, so its data nodes used to run UNSCOPED (the
     * data security middleware skipped a context with no identity; since
     * ADR-0096 D5 it refuses one). Those data ops are now
     * REFUSED at `resolveRunDataContext`; the warning here fires at run SETUP,
     * before any node executes, so the refusal is diagnosable rather than a
     * surprise mid-flow. Authors declare `runAs:'system'` to make the elevation
     * explicit (the build-time lint `flow-runas-unscoped` rejects the
     * statically-decidable shapes earlier — but NOT the record-change shape, which
     * is only knowable at run time).
     *
     * Also seeds {@link AutomationContext.currency} — the organization's
     * default currency — through {@link setTenantCurrencyResolver} when the
     * context carries none, so a text slot's `{{ amount | currency }}` hole
     * with no argument formats in it; with none it stays unset and such a hole
     * refuses by name. And {@link AutomationContext.timezone}, always, through
     * {@link setTimezoneResolver}: the calendar `today()` reads.
     */
    async resolveRunContext(flow: FlowParsed, context?: AutomationContext, runId?: string): Promise<AutomationContext> {
        // The body lives in ./run-resume.ts (#25222).
        const host: ThisParameterType<typeof resolveRunContext> = {
            seedRunGrants: (...a) => this.seedRunGrants(...a),
            logger: this.logger,
            expandDeclaredLookups: (...a) => this.expandDeclaredLookups(...a),
            tenantCurrencyResolver: this.collaborators.tenantCurrencyResolver,
        };
        return this.seedTimezone(await resolveRunContext.call(host, flow, context, runId));
    }

    /**
     * Seed a `runAs:'user'` run context's authorization facts — `positions`,
     * `permissions` with the posture rung derived from them, the peer list
     * `org_user_ids` and the user's `email` — for its `userId`, through the wired
     * grants resolver: the one resolver the request path seeds a request's envelope
     * through (`resolveUserAuthzGrants`, bridged by the automation plugin). Mutates
     * `runContext`; a fact it already carries is kept verbatim, so only the missing
     * ones are resolved (see the setup comment in {@link resolveRunContext} for why
     * carried positions and permissions are never re-broadened).
     *
     * Two callers, one resolution: run setup for the TRIGGER user
     * ({@link resolveRunContext}), and the decision switch for the DECIDER
     * ({@link resolveDecisionSegmentContext}), which hands this a context whose
     * trigger-user facts it has already removed — so the decider's segment carries
     * the decider's own positions, permission sets, peers and email, resolved exactly
     * as the decider's own request resolves them, and never a copy of anybody else's.
     *
     * A `runAs:'system'` run, a user-less run, a context carrying every fact, and an
     * engine with no resolver wired resolve nothing. A `runAs:'system'` run
     * therefore keeps the `principalKind` its launch door forwarded: no resolution
     * here would re-seed it (ADR-0151 Non-goals). [ADR-0090 D10] A run carrying
     * `onBehalfOf` is the agent principal on the ceiling its launch door forwarded
     * as `permissions`: it is never resolved from the person's grants, and a
     * delegated run whose door forwarded no ceiling runs on an empty one.
     */
    seedRunGrants(
        flowName: string,
        runContext: AutomationContext,
        whose: 'triggering' | 'deciding',
    ): Promise<void> {
        // The body lives in ./run-resume.ts (#25222).
        const collaborators = this.collaborators;
        const host: ThisParameterType<typeof seedRunGrants> = {
            get userGrantsResolver() { return collaborators.userGrantsResolver; },
            logger: this.logger,
        };
        return seedRunGrants.call(host, flowName, runContext, whose);
    }

    /**
     * The context the nodes after a resumed pause run with (ruling A on
     * `FlowSchema.runAs`: 「the human whose act is running this segment: the
     * trigger user until a human decision, the decider after it」).
     *
     * When the signal names the decider of an approval
     * ({@link ResumeSignal.resumedBy}) AND carries the owning service's
     * {@link RESUME_AUTHORITY_SERVICE} marker, a `runAs:'user'` run continues
     * as that decider — identity and permissions together. The answer is a
     * COPY of the persisted context with the trigger user's authorization facts
     * REMOVED, `userId` set to the decider, and the decider's own positions,
     * permission sets, peers and email resolved by {@link seedRunGrants}, the
     * trigger setup's own resolver. Nothing of the trigger user's survives into the
     * segment: copying the decision request's envelope by hand, or keeping the
     * submitter's grants under the decider's name, would be two identities in
     * one context — the reading ruling A rejected.
     *
     * The trigger is not forgotten: {@link SeededRunContext.triggerUserId}
     * records who started the run (`null` when its trigger resolved no user),
     * set on the first switch and kept by every later one, so the run's
     * history still names its trigger (`buildRunTrigger`,
     * ./engine-run-trigger.ts). The switched context is what a later pause in the same run persists, so a second
     * decision, a cold resume or a repair replay continues from the decider's
     * segment and never falls back to the submitter.
     *
     * A `runAs:'system'` run moves its ATTRIBUTION user and nothing else (ruling
     * 6267719791 Q1 A: 「`'system'` flows keep system privileges; after the
     * decision their attribution user is the decider」). Its nodes after the
     * decision run as `{ isSystem: true, userId: DECIDER }` — the shape the
     * approvals verdict mirror already writes with — so `updated_by`, the audit
     * row and `ctx.user` in the hooks those writes fire name the decider, while
     * elevation is untouched and no grant is resolved for the run. Its data
     * context carries no positions or permission sets
     * ({@link resolveRunDataContext}'s system arm), so a `runAs:'user'` hook a
     * post-decision write fires resolves the decider's own grants. The
     * trigger user's positions, permission sets, peers and email are removed
     * here too, so `current_user` in the segment is the decider and never the
     * decider's id over the submitter's grants.
     *
     * Unchanged:
     *  - a signal with no decider — an SLA auto-decision, a screen, a wait
     *    timer, every engine-built continuation (a subflow parent's own nodes
     *    included: the parent declares no decision node of its own);
     *  - a decider the signal names WITHOUT the service marker: only the
     *    service that authenticated and recorded the decision may name its
     *    decider, and an HTTP body cannot carry the symbol;
     *  - a decider who is already the run's acting user, but for the
     *    impersonation stamp below.
     *
     * Whoever decides, the decider's segment carries exactly the decision's
     * own {@link ResumeSignal.impersonatedBy} as its
     * {@link AutomationContext.impersonatedBy} — the administrator who decided
     * while impersonating the decider, as the owning service read it off the
     * decision request's session — and none when the decider acted in their
     * own name. The stamp of the write that started the run never survives
     * into a human decider's segment. Attribution only, like the stamp it
     * replaces.
     *
     * On a resolution failure the decider's segment carries no positions or
     * permission sets, so its data operations fall back to the baseline member
     * set — narrower, never the trigger user's grants (see the warning in
     * {@link seedRunGrants}).
     *
     * A segment whose persisted context carries no
     * {@link AutomationContext.currency} — a run parked before run setup
     * seeded one — is seeded here the way {@link resolveRunContext} seeds a
     * new run, on a copy: the persisted `run.context` is left as it parked.
     *
     * [ADR-0090 Addendum] Nor does a segment state the posts its permission
     * sets were held through when the run parked (`resumed-run-posts.ts`): on
     * a copy too, so the ones held now are read when a record depth needs them.
     *
     * {@link AutomationContext.timezone} is read again for every segment, on a
     * copy where the segment would run on the persisted context itself: the
     * data engine reads the setting as it stands, and `today()` with it.
     */
    async resolveDecisionSegmentContext(
        run: SuspendedRun,
        signal: ResumeSignal,
    ): Promise<AutomationContext> {
        // The body lives in ./run-resume.ts (#25222).
        const host: ThisParameterType<typeof resolveDecisionSegmentContext> = {
            seedRunGrants: (...a) => this.seedRunGrants(...a),
            tenantCurrencyResolver: this.collaborators.tenantCurrencyResolver,
        };
        const segment = await resolveDecisionSegmentContext.call(host, run, signal);
        if (!this.collaborators.timezoneResolver) return segment;
        return this.seedTimezone(segment === run.context ? { ...segment } : segment);
    }

    /**
     * Enrich `runContext.record` with opt-in single-hop lookup expansions the
     * start node declares as `config.expand: string[]` (#3475). Re-reads just
     * those relations through the injected {@link setRecordExpander} — which the
     * host wires to a data-engine read scoped by {@link resolveRunDataContext},
     * so the referenced object's RLS/FLS are enforced as the RUN's identity (the
     * triggering user for `runAs:'user'`, elevated for `runAs:'system'`). Grafts
     * ONLY the declared relation keys, and only when the re-read actually returned
     * an object/array, so bare lookup ids and #1872 multi-lookup arrays on other
     * relations — and the formula fields the trigger already hydrated — stay
     * untouched. Never writes into `record`: a graft sets a NEW top-level
     * record as `runContext.record` — the own enumerable properties of the one
     * it replaces, then the grafted relations — so neither the caller's object
     * nor the run context's copy of it ({@link resolveRunContext} takes it
     * first, and the run's variables are seeded after) is changed, a record
     * that is not a plain object included. Best-effort: any failure leaves
     * `record` unexpanded (the template then renders the scalar id) —
     * expansion must never break the flow it feeds.
     */
    expandDeclaredLookups(flow: FlowParsed, runContext: AutomationContext): Promise<void> {
        // The body lives in ./run-resume.ts (#25222).
        const collaborators = this.collaborators;
        const host: ThisParameterType<typeof expandDeclaredLookups> = {
            get recordExpander() { return collaborators.recordExpander; },
            logger: this.logger,
        };
        return expandDeclaredLookups.call(host, flow, runContext);
    }

    /**
     * Get the runtime type name of a value for schema validation.
     */
    getValueType(value: unknown): string {
        if (Array.isArray(value)) return 'array';
        if (typeof value === 'object' && value !== null) return 'object';
        return typeof value;
    }

    /**
     * [#28054] A flow's terminal text — `successMessage` or `errorMessage` —
     * rendered in the run's language, the way {@link renderRefusalMessage}
     * renders a refusing `end` node's message: the translated TEMPLATE at
     * `flowTerminalMessageKey` (`@objectstack/spec/system`) is picked in the
     * run's locale, then its `{{ }}` holes are filled over `variables` through
     * {@link renderFlowTextSlot}, the one text renderer. Every terminal exit
     * calls it: a success exit over the variables the run finished with, a
     * failure exit over the variables at the failure point. A hole over a
     * variable the run never bound renders nothing, as in every text slot, and
     * a message with no hole renders as written.
     *
     * `undefined` when the flow authors none, when the text renders empty, and
     * when the authored template refuses to render (the doors compile it, so
     * only a `{{ amount | currency }}` hole meeting no tenant default currency
     * gets there): the run has already ended, so its verdict stands and the
     * caller shows its own sentence, never raw holes; the warning names why.
     */
    renderFlowTerminalMessage(
        flowName: string,
        key: FlowTerminalMessageKey,
        authored: string | undefined,
        variables: Map<string, unknown>,
        context: AutomationContext,
    ): string | undefined {
        // The body lives in ./node-text-rendering.ts.
        const host: ThisParameterType<typeof renderFlowTerminalMessage> = {
            renderFlowTextSlot: (...a) => this.renderFlowTextSlot(...a),
            logger: this.logger,
        };
        return renderFlowTerminalMessage.call(host, flowName, key, authored, variables, context);
    }

    /** `AutomationEngine#renderFlowTextSlot`; the method's docblock there is its contract. */
    renderFlowTextSlot(
        slot: FlowTextSlotTranslation,
        variables: Map<string, unknown>,
        context: AutomationContext,
    ): string | undefined {
        // The body lives in ./node-text-rendering.ts (#25222).
        const host: ThisParameterType<typeof renderFlowTextSlot> = {
            translatedFlowTemplate: (...a) => this.translatedFlowTemplate(...a),
            getRunFlow: (...a) => this.getRunFlow(...a),
            logger: this.logger,
        };
        return renderFlowTextSlot.call(host, slot, variables, context);
    }

    /**
     * [#22450, #22507] The translated TEMPLATE at `slot.key` for `requested`, or
     * `undefined` when none is picked — see {@link renderFlowTextSlot} for
     * every reason. [#43800] `ownerPackageId` is the package that owns the
     * flow: one that declares no `i18n` is answered in `requested` alone.
     */
    translatedFlowTemplate(
        slot: FlowTextSlotTranslation,
        requested: string | undefined,
        ownerPackageId?: string,
    ): { template: string; locale: string } | undefined {
        // The body lives in ./node-text-rendering.ts (#25222).
        const collaborators = this.collaborators;
        const host: ThisParameterType<typeof translatedFlowTemplate> = {
            get i18nServiceSource() { return collaborators.i18nServiceSource; },
            logger: this.logger,
        };
        return translatedFlowTemplate.call(host, slot, requested, ownerPackageId);
    }

    /**
     * The CEL scope a flow expression is evaluated in — ONE builder, shared by
     * the predicate path ({@link evaluateCondition}) and the `value` path
     * ({@link evaluateValueEnvelope}), extracted from the former in #15137.
     *
     * Flat variable keys carrying dots (`step.result`) become nested object
     * paths, and the result is exposed two ways under `extra`: as a `vars`
     * namespace (so `vars.step.result` keeps working) AND spread to top level
     * (so bare identifiers like `status` / `previous.status` resolve — the
     * natural authoring style for record-change start conditions, and what lets
     * an assignment envelope write `joinNonEmpty(rows.map(r, r.subject), "\n")`
     * against a `rows` variable).
     *
     * Shared deliberately: a predicate and a value expression that disagreed
     * about what `rows` means would be two dialects wearing one name.
     *
     * ## No variable key reaches a prototype
     *
     * Every container the builder creates has no prototype, and a key with a
     * `__proto__` segment binds nothing here — skipped, not refused;
     * `./scope-key-segments.ts` states the rule and why `constructor` and
     * `prototype` stay ordinary keys in the scope (the doors refuse them as
     * names a flow or a resume signal writes). The text-hole scope
     * (`textTemplateScope`) follows the same rule.
     *
     * ## No variable key writes into a value the run holds
     *
     * A dotted tail whose head names a value the run holds (`cfg.mode` over a
     * declared `cfg`, `record.x` over the trigger record) is written into a
     * copy the scope owns, never into the value: the expression reads the
     * write, and the value — a flow's default, the trigger's record, the
     * object `record` and `$record` share — keeps what it was.
     *
     * ## `timezone` — the calendar `today()` reads
     *
     * {@link AutomationContext.timezone} goes beside `extra`, never into it, so
     * a flow variable named `timezone` stays an ordinary variable. Without one
     * `today()`, `daysFromNow()` and `daysAgo()` name the UTC day.
     *
     * ## `current_user` — the run's user, or `null` (#19939)
     *
     * The scope also binds `current_user`, ADR-0068's canonical user root, from
     * the run context the caller passes ({@link runUserOf}): the run's
     * `EvalUser` when the run has a user, and `null` when it has none — never
     * a pseudo-user (ADR-0118 D1, D4). It carries `id`, `positions`,
     * `organizationId` and the `isPlatformAdmin` flag derived from them, and no
     * email or name: the run context's email is for row policies only (see
     * {@link runUserOf}). This is what the
     * retired `{$User.Id}` value-slot token is refused in favour of, so it
     * reads the same context the 17.x interpolator's `$User.Id` branch read.
     *
     * `vars` and `current_user` are bound AFTER the variables are spread, so
     * each wins over a flow variable of the same name — which is then read as
     * `vars["vars"]` / `vars["current_user"]` (the spec's
     * `FLOW_SCOPE_CLAIMED_IDENTIFIERS`, measured from here).
     *
     * ## `record` — the record the run was handed, or unbound (#22642)
     *
     * This builder binds no `record` of its own. `record` resolves through the
     * spread like any other name, so it is bound exactly when the variable map
     * holds a `record` key:
     *
     *  - an entrance handed the run a record. {@link seedRunVariables} binds
     *    `context.record` as `record` (and `$record`), and every entrance hands
     *    its record there: a record-change trigger's row, a time-relative
     *    sweep's row, the inbound hook's request body (`trigger-api`), a
     *    `type: 'flow'` action's record (the row it loaded, or an empty record
     *    carrying at most the `id` it was given), a parent's (`subflow` and
     *    `map` spread the parent's context into the child's) and a `map` item
     *    that carries a string `id`. The REST trigger route, a declared
     *    endpoint and a cron schedule hand none;
     *  - or the flow binds a variable named `record` itself: a declared
     *    variable that has a value, or an assignment target.
     *
     * With neither, `record.X` faults `Unknown variable: record`, as every
     * other unbound root does. It used to be bound to the variables map
     * (`record: vars`, the formula engine's `record` slot, which `extra`
     * overrides only when a `record` variable exists), so with no record in
     * hand `record.assignee` silently read a variable named `assignee`. A
     * variable is read by its name (`assignee`) or through `vars`
     * (`vars.assignee`). ⛔ Never bind `record` to the variable map again: a
     * record root that answers when the run holds no record is a second
     * spelling of every variable, and it hides the author's mistake instead
     * of naming it.
     */
    celScope(
        variables: Map<string, unknown>,
        context?: AutomationContext,
    ): { extra: Record<string, unknown>; timezone?: string } {
        // The body lives in ./dag-traversal.ts (#25222).
        return celScope(variables, context);
    }

    /**
     * Why a `value`-role envelope argument is malformed — the SINGLE notion of
     * "malformed" this package has (#15137), composed of the two published
     * primitives plus the one presence rule neither of them can state:
     *
     *  0. **Presence** (#16439) — a `null` / `undefined` argument. Neither
     *     primitive judges it: the shape rule is a no-op on anything not
     *     `isExpressionEnvelopeShaped` (neither shape is), and
     *     `validateExpression` reads an absent `source` as "not authored"
     *     (`ok: true`). Both therefore returned NO findings, and
     *     {@link evaluateValueEnvelope} went on to read `envelope.source` off
     *     nothing — a bare `TypeError` with no `where`, no source and no rule,
     *     the one shape in that method's sweep that failed unattributed.
     *  1. **Shape** — `FlowValueSlotSchema` (spec, #14149; the slot-neutral
     *     name since #19938 — `AssignmentValueSchema` is the same rule). It is a no-op on
     *     anything not `isExpressionEnvelopeShaped`, and on an envelope it
     *     requires `ExpressionSchema` narrowed to `dialect: 'cel'`: a `template`
     *     or `cron` envelope is refused, and so is `{ dialect: 'cel' }` with no
     *     `source` — the one shape `validateExpression` lets through, because an
     *     empty source reads as "not authored" (`ok: true`) there.
     *  2. **CEL** — `validateExpression('value', …)` (formula), the same parse
     *     the `predicate` role gets, minus the boolean expectation.
     *
     * Both messages lead with the published `VALUE_ENVELOPE_REFUSAL` sentence
     * (slot-neutral since #19938 — `ASSIGNMENT_VALUE_ENVELOPE_REFUSAL` is the
     * same string), so an author meets the rule before the detail however the
     * envelope is wrong and whichever value slot it sits in. Neither string is
     * re-spelled here.
     *
     * `registerFlow` turns the result into a throw and `objectstack validate`
     * into a located finding (`@objectstack/lint` composes the same two calls) —
     * the severity split the `predicate` role already uses. The RUN-TIME
     * evaluator calls this too, which is the property that matters: the reject
     * set of registration and the reject set of evaluation are one set, derived
     * once. Two independently-derived notions of "malformed" is how a flow comes
     * to register cleanly and then fault, or to be refused for a shape the
     * executor would have run.
     *
     * [#34451] `fieldTypes` — handed ONLY by `registerFlow`'s pass (and the
     * stored pass that previews it), as the field types of the object the
     * run binds as `record`, read through {@link setObjectSchemaResolver} and
     * handed only where that binding holds (a record-triggered flow or a sweep
     * of the typed object, rebinding neither `record` nor `previous`) —
     * adds one more refusal: the date-text verdict family over the
     * envelope's `record.<field>` / `previous.<field>` reads
     * (`ExprSchemaHint.flowValueEnvelope`, `@objectstack/formula`), the
     * same call `objectstack validate` makes. `timestamp(record.<date
     * field>)` checks clean as CEL and faults on the `YYYY-MM-DD` text on
     * every run, so a flow carrying it is refused at registration rather
     * than at each run. The evaluator never passes it, so registration's
     * set is evaluation's plus that one family, never less: an envelope
     * that registered is evaluated exactly as before.
     */
    valueEnvelopeRefusals(
        value: unknown,
        fieldTypes?: Readonly<Record<string, string>>,
    ): ValueEnvelopeRefusal[] {
        // The body lives in ./dag-traversal.ts (#25222).
        return valueEnvelopeRefusals(value, fieldTypes);
    }

    /** `AutomationEngine#evaluateValueEnvelope`; the method's docblock there is its contract. */
    evaluateValueEnvelope(
        envelope: { dialect?: string; source?: string; ast?: unknown },
        variables: Map<string, unknown>,
        where: string,
        context?: AutomationContext,
    ): unknown {
        // The body lives in ./dag-traversal.ts (#25222).
        const host: ThisParameterType<typeof evaluateValueEnvelope> = {
            valueEnvelopeRefusals: (...a) => this.valueEnvelopeRefusals(...a),
            celScope: (...a) => this.celScope(...a),
        };
        return evaluateValueEnvelope.call(host, envelope, variables, where, context);
    }

    /** `AutomationEngine#evaluateCondition`; the method's docblock there is its contract. */
    evaluateCondition(
        expression: string | { dialect?: string; source?: string; ast?: unknown },
        variables: Map<string, unknown>,
        context?: AutomationContext,
    ): boolean {
        // The body lives in ./dag-traversal.ts (#25222).
        const host: ThisParameterType<typeof evaluateCondition> = {
            celScope: (...a) => this.celScope(...a),
        };
        return evaluateCondition.call(host, expression, variables, context);
    }

    /**
     * Seed a run's variable map from the flow's DECLARED variables — the one
     * place `declared` is turned into `bound` (#4697).
     *
     * Two sources, in this precedence:
     *
     * 1. `context.params[name]`, for an `isInput` variable, when the caller
     *    supplied it. The boundary is `!== undefined`, so an explicit `false`,
     *    `null`, `0` or `''` is a supplied value and wins over the default —
     *    only *absence* falls through.
     * 2. `defaultValue`, when the declaration carries one. This is the half
     *    that did not exist before #4697: a declared variable the caller left
     *    out stayed **unbound**, and conditions are strict CEL, where reading
     *    an unbound name ABORTS the predicate (`Unknown variable: X`) instead
     *    of yielding `false`. A screen flow collecting an optional checkbox hit
     *    exactly that — the runner returns only the fields the user touched, so
     *    the untouched path aborted the outgoing edge and the run stopped
     *    (hotcrm#643). The workaround was an `assignment` node per screen,
     *    mirroring the screen field's own `defaultValue`.
     *
     * `defaultValue` is honoured for a NON-input variable too: params are not
     * readable there by definition, so the default is the only thing that can
     * bind it, and "declared means bound" would otherwise hold for half the
     * declarations. A declaration with no `defaultValue` behaves exactly as
     * before — existing flows are untouched.
     *
     * Each run binds its OWN copy of an object or list default (arrays and
     * plain objects copied at every depth): the default is the registered
     * flow's, and a run that changed it in place would change it for the flow
     * and for every later run in the process.
     *
     * Seeding happens BEFORE the trigger record is flattened to top-level
     * names, and that flattening skips names already present. So a declared
     * variable — bound from a param or from its default — shadows a record
     * field of the same name, which is the rule params already followed; a
     * default cannot make the same name resolve from a different source
     * depending on whether the caller passed it.
     */
    seedDeclaredVariables(
        flow: FlowParsed,
        context?: AutomationContext,
    ): Map<string, unknown> {
        // The body lives in ./dag-traversal.ts (#25222).
        return seedDeclaredVariables(flow, context);
    }

    /**
     * Seed a run's COMPLETE variable environment — the one chokepoint every
     * attempt of every run goes through (#9704).
     *
     * `seedDeclaredVariables` above turns the flow's own DECLARATIONS into
     * bindings; this adds everything the ENGINE owns on top of them, in the
     * order the precedence rules require:
     *
     *  1. declared variables (params, then `defaultValue`) — seeded first, so
     *     the record flattening below cannot shadow a flow input;
     *  2. the trigger record: `$record` is the canonical handle, `record` a
     *     friendlier alias so templates and conditions can write
     *     `{record.title}` / `record.status`, plus the record's own fields
     *     flattened to top-level names so bare references (`status`, `budget`)
     *     resolve in start conditions and edge predicates — WITHOUT clobbering
     *     anything already bound. All three read the run's OWN copy of the
     *     record (arrays and plain objects at every depth), so nothing the run
     *     does to it reaches the object the trigger handed over;
     *  3. `previous`, bound ALWAYS — to `null` on the create/insert leg, since
     *     there is no prior row — so a start condition can DISCRIMINATE create
     *     from update on a `record-after-write` flow: `previous == null` is the
     *     create leg (#3427). Binding it only when truthy left `previous` an
     *     unknown CEL variable on insert, so ANY reference to it (even
     *     `previous == null`) threw "Unknown variable: previous" and failed the
     *     whole condition. Like the record, it is the run's OWN copy;
     *  4. `$runId`, so a pausing node (e.g. Approval) can map its external
     *     state back to this run for resume (ADR-0019), and `$flowName` /
     *     `$flowLabel`, so externalized state carries a human-readable origin.
     *     All three are captured in the variable snapshot, so they survive a
     *     suspend/resume.
     *
     * ⚠️ It is ONE method because the two callers drifting apart is the defect
     * it repairs, not a tidiness preference. `execute()` seeded all of the
     * above and `executeWithoutRetry()` — the method `retryExecution` re-runs
     * the flow through on EVERY retry attempt — seeded only (1) and `$record`,
     * so a retry attempt ran in a strictly smaller environment than the first
     * one: conditions are strict CEL, where reading an unbound name ABORTS the
     * predicate instead of yielding `false` (#4697), so the retry failed for a
     * reason attempt 1 never hit, which reads as a flaky flow rather than a
     * defect. The two methods had already drifted once per card on four
     * separate exits (#9378, #9415, #9414, #9510) before this one, always in
     * the same direction — the copy that is not `execute()` is the one a repair
     * forgets. `buildRunTrigger` is the same chokepoint pattern, for the same
     * reason. ⛔ So a change here belongs here: re-inlining either caller's copy
     * re-opens the drift, and `retry-attempt-pause.test.ts` pins the two
     * snapshots against EACH OTHER precisely so it cannot happen silently.
     *
     * The caller mints `runId` and passes it in rather than this helper minting
     * one, because the run id is the caller's own bookkeeping: it keys the log
     * row, the continuation and the returned envelope, and a helper that
     * produced a second one would put a `$runId` in the snapshot that names no
     * run anybody can resume.
     */
    seedRunVariables(
        flow: FlowParsed,
        flowName: string,
        context: AutomationContext | undefined,
        runId: string,
    ): Map<string, unknown> {
        // The body lives in ./dag-traversal.ts (#25222).
        const host: ThisParameterType<typeof seedRunVariables> = {
            seedDeclaredVariables: (...a) => this.seedDeclaredVariables(...a),
        };
        // [#31696] `$flowName` is the flow's own name, never a slot key.
        return seedRunVariables.call(host, flow, this.flowSlotName(flowName), context, runId);
    }
}
