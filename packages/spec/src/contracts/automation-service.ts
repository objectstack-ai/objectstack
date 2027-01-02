// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * IAutomationService - Automation Service Contract
 *
 * Defines the interface for flow/script execution in ObjectStack.
 * Concrete implementations (Flow Engine, Script Runner, etc.)
 * should implement this interface.
 *
 * Follows Dependency Inversion Principle - plugins depend on this interface,
 * not on concrete automation engine implementations.
 *
 * Aligned with CoreServiceName 'automation' in core-services.zod.ts.
 */

import type { FlowParsed } from '../automation/flow.zod';
import type { ExecutionLog, ExecutionStatus, FlowRefusedWrites, FlowRunSummary } from '../automation/execution.zod';
import type { ActionDescriptor } from '../automation/node-executor.zod';
import type { ConnectorDescriptor, ConnectorState } from '../integration/connector-descriptor';
import type { ConversionNotice, ConversionTodoNotice } from '../conversions/types';
import type { ExecutionContext } from '../kernel/execution-context.zod';
import type { JobRunTrigger } from './job-service';
import type { FlowRegistration } from '../api/protocol.zod';
import type { ConnectorSourceTrialReport, ConnectorSourceTrialRequestParsed, FlowInnerRefusal, RecordUpdateStart } from '../api/automation-api.zod';
import type { DroppedFieldsEvent } from '../data/data-engine.zod';
import type { FieldError } from '../api/errors.zod';

/**
 * The write a record-triggered run was dispatched inside (#28251) — see
 * {@link AutomationContext.saveNotice}.
 */
export interface SaveNoticeChannel {
    /**
     * Hand the rendered notice to the triggering write. Refuses (throws a
     * `TypeError`) a message that is not a non-empty string; a later call
     * replaces an earlier one.
     */
    set(message: string): void;
    /** The writer's locale (BCP-47), when the write's session carries one. */
    readonly locale?: string;
}

/**
 * Context passed to a flow/script execution
 */
export interface AutomationContext {
    /** Record that triggered the automation (if applicable) */
    record?: Record<string, unknown>;
    /**
     * `true` exactly when the dispatcher's caller-scope load of the subject row
     * did NOT deliver it — so {@link record} is the stamped `{ id }` stub the
     * dispatcher puts in place of the row, not the row (#14244; the flow face of
     * the handler-face signal `ctx.recordLoadDenied` of commit f19475c0a). Absent — never
     * `false` — otherwise, including for a record-less start that attempted no
     * load, so a consumer reads `recordLoadDenied === true`.
     *
     * Who sets it: the runtime's action dispatch, both doors — REST
     * `POST /api/v1/actions/...` and the MCP `run_action` bridge — through ONE
     * producer, `loadActionSubjectRecord` in `@objectstack/runtime`'s
     * `action-execution.ts`, whose `actionRecordLoadSignal(load)` returns
     * exactly `{ recordLoadDenied?: true }` (line 1278 on `2cc46103`). This key
     * IS that producer's spelling, mirrored — not a second one.
     *
     * What a flow guards on: a `type: 'flow'` action's dispatcher stamps the
     * requested `recordId` onto `record.id` whether or not the caller could
     * read the row (new-record / record-less actions depend on the stamp), so
     * `record.id` is present either way and a node branching on it never
     * refuses. A `runAs: 'user'` flow re-derives the caller's scope on its own
     * reads and the stub resolves to nothing; a `runAs: 'system'` flow runs
     * elevated AND receives the stub — this key is what such a flow guards on
     * before acting on a row its invoker has not demonstrated read access to.
     * It reports "the row did not resolve for this caller", not "an
     * authorization error was caught": an RLS-hidden row and an id that names
     * nothing both arrive as `RECORD_NOT_FOUND`, deliberately, and the key does
     * not pretend to separate them.
     *
     * Populated on the flow face since #15168: `dispatchFlowAction` takes the
     * producer's load outcome and spreads the signal into the context it hands
     * `automation.execute`, on both doors, so a flow run receives this key
     * exactly when a handler would. Additive — no existing key changes value.
     * Callers other than the action dispatcher do NOT set this.
     */
    recordLoadDenied?: true;
    /**
     * Prior state of the record for update triggers (the "old" row). Lets
     * record-change-triggered flows gate on transitions (e.g.
     * `status == "done" && previous.status != "done"`). Absent for
     * create/delete events.
     */
    previous?: Record<string, unknown>;
    /** Object name the record belongs to */
    object?: string;
    /** Trigger event type (e.g. 'on_create', 'on_update') */
    event?: string;
    /**
     * The acting user: who triggered the automation — or, on a run that an
     * approval decision resumed, the decider, for the nodes after that
     * decision, on both postures (`FlowSchema.runAs`;
     * {@link ResumeSignal.resumedBy}).
     */
    userId?: string;
    /**
     * `true` when the run was started by the system itself: a run that names
     * no user counts as a system start only with this mark, and a run that
     * names no user without it holds no capability where a `subflow` or `map`
     * step asks a child flow's `requiredPermissions`, and starts no child that
     * runs as the system. A run that names a user is judged as that user
     * whether or not it carries the mark.
     *
     * Server-set only. Who sets it: the schedule and time-relative triggers;
     * the trigger, action and declared-endpoint doors when the request's
     * execution context is the system principal (`isSystem: true`) with no
     * user, no principal kind, no `guest` position, no flow run and no
     * app-automation elevation mark; and an in-process caller that declares a
     * system start. The record-change trigger never sets it, whatever wrote
     * the record. A run that began for a guest is never admitted by it.
     * ⛔ Never read from a request body, query, params or flow input. A child
     * run started from a `subflow` or `map` step carries its parent's, and a
     * paused run keeps it through resume.
     * Distinct from `ExecutionContext.isSystem`, which means elevated data
     * access, not a system start.
     */
    startedBySystem?: boolean;
    /**
     * Position names of the triggering identity (ADR-0090 D3; formerly
     * `roles`). Forwarded by the trigger surface (REST route / record-change
     * hook) so a `runAs:'user'` run enforces RLS exactly as that user — not a
     * member fallback. ADR-0049 / #1888.
     */
    positions?: string[];
    /**
     * Explicit permission-set names of the triggering identity (parity with a
     * direct REST request). Forwarded alongside {@link positions}. ADR-0049 / #1888.
     */
    permissions?: string[];
    /**
     * The posture rung of the triggering identity (ADR-0095 D2/D3), the kernel
     * `ExecutionContext.posture` under its own name: what the readers keyed on
     * the rung read, the compliance ledger's deployment-level rows among them
     * (`PLATFORM_ADMIN` alone is served those). Forwarded alongside
     * {@link positions} and {@link permissions} by the two doors that start a
     * run on a person's behalf (`buildAutomationContext` and
     * `dispatchFlowAction` in `@objectstack/runtime`), copied off the
     * request's already-resolved execution context, so the run reads what the
     * same caller's request reads. #28099.
     *
     * ⛔ It is the caller's own rung, as-is: never derived from the flow's
     * author, never raised, and never filled in when the request carries none.
     * Run setup keeps a forwarded rung beside the forwarded grants and does not
     * re-derive it. When it resolves the grants itself (a context with no
     * {@link permissions}: a record-change run, the segment after an approval
     * decision), it drops any forwarded rung and takes the rung off that same
     * resolution; grants that stay unresolved (the resolver rejects, answers
     * nothing, or is not wired) leave the run with none. So a rung stands only
     * beside the grants it was derived from. Absent:
     * every reader of it answers as for a principal below the rung, which
     * narrows and never widens. Absent on a `runAs:'system'` run's data
     * context, whose `isSystem` short-circuit precedes every reader of it.
     */
    posture?: ExecutionContext['posture'];
    /**
     * Tenant/org id of the triggering identity, carried so a `runAs:'user'` run
     * stays tenant-scoped. ADR-0049 / #1888.
     */
    tenantId?: string;
    /**
     * The acting user's unique email, the value row-level security reads as
     * `current_user.email` (an owner policy such as
     * `assignee == current_user.email`). The kernel `ExecutionContext.email`,
     * under its own name.
     *
     * Who sets it: the engine's run setup, for a `runAs:'user'` run whose
     * context names a user and carries no email yet. It is taken from the
     * resolver a request's envelope is built through (`resolveUserAuthzGrants`
     * in `@objectstack/core`, the user's `sys_user` email), so the run matches
     * the same user's own request. After an approval decision it is the
     * DECIDER's, resolved for them; the trigger user's never survives into the
     * decider's segment. A context that already carries one keeps it verbatim,
     * as a request's session email wins over the stored one. Absent on a
     * `runAs:'system'` run (nothing is resolved for it), on a user-less run,
     * and for a user with no stored email: every policy that reads it then
     * drops out, which narrows and never widens.
     *
     * It reaches the data engine through `resolveRunDataContext` in
     * `@objectstack/service-automation`, and rides the run's context into a
     * `subflow` / `map` child and through a suspension, as {@link positions}
     * and {@link permissions} do. Identity for row policies only: the flow CEL
     * scope's `current_user` does not bind it.
     */
    email?: string;
    /**
     * The language of the person who started the run, or on a resumed leg of
     * the person who sent the resume, when it names one (BCP-47, e.g. `zh-CN`):
     * the door's already-resolved `ExecutionContext.locale`, forwarded as-is.
     * It is never resolved a second time here. The request's own
     * `Accept-Language` wins over the user's and the workspace's `localization`
     * settings, and that precedence lives in one place, the shared
     * execution-context assembler.
     *
     * Who sets it: the two doors that start a run on a person's behalf, from the
     * request's execution context —
     *  - the trigger door, `buildAutomationContext` in `@objectstack/runtime`'s
     *    `domains/automation.ts` (`POST /api/v1/automation/:name/trigger`, the
     *    legacy trigger route, and a declarative `type: 'flow'` endpoint);
     *  - the action door, `dispatchFlowAction` in `@objectstack/runtime`'s
     *    `action-execution.ts` (REST `POST /api/v1/actions/...` and the MCP
     *    `run_action` bridge).
     *
     * Its readers pick a translated TEMPLATE in this locale before they render
     * the `{{ }}` holes: the engine's refusing `end` node, at
     * `flows.<flow>.refusals.<node_id>.message` (`flowRefusalMessageKey`,
     * #22450), and the `screen` executor, at
     * `flows.<flow>.screens.<node_id>.title` / `.description`
     * (`flowScreenCopyKey`, #22507). With no locale, or no translation, the
     * authored template renders.
     *
     * It lives as long as the run: it is persisted with a suspended run, and a
     * `subflow` / `map` child inherits it with the rest of the parent's
     * context. A leg a resume runs carries the language of whoever sent it
     * ({@link ResumeSignal.locale}) in its place, so a node of that leg reads
     * the sender's here; the run keeps the starter's for the leg after it, and
     * a resume that names none (a timer) renders in it. Absent on a run no
     * person started: a record-change, schedule or webhook trigger, or code
     * calling `execute` directly. Such a run renders the authored templates
     * until a person resumes it.
     *
     * Presentation, not authorization: no security middleware keys on it.
     */
    locale?: string;
    /**
     * The write that fired this run, for its `save_notice` nodes (#28251):
     * where a `save_notice` node hands its rendered message, so the create /
     * update answer of that write carries it as `notice`.
     *
     * Who sets it: the record-change trigger (`trigger-record-change`), the one
     * door that runs a flow INSIDE a write — its hook handler awaits the run
     * before the write answers. It wraps the hook face of the write's own
     * listener (`HookContext.notice`, bound from `onNotice` on every insert /
     * update dispatch), so this is that channel, never a second one; `locale`
     * is the writer's (the hook session's `locale`), the language the
     * `save_notice` executor picks the translated template in.
     *
     * In-process only, and only for the run's first leg: a function does not
     * survive a suspension, so a leg an approval or a wait resumed carries no
     * channel and its `save_notice` node refuses by name — the write answered
     * long before. Never inherited by a `subflow` / `map` child (a child is
     * not started by the write). Absent on every other door's run, which the
     * flow parse already refuses a `save_notice` node in.
     */
    saveNotice?: SaveNoticeChannel;
    /**
     * The tenant default currency of the run's organization (ISO 4217, e.g.
     * `CNY`): the `localization.currency` setting, read the way a currency
     * field reads it. Seeded by the engine at run setup when the context does
     * not already carry one (the automation plugin bridges the read to
     * `@objectstack/core`'s `resolveLocalizationContext`), and kept for the
     * run's life like {@link locale}: persisted with a suspended run, inherited
     * by a `subflow` / `map` child.
     *
     * Its reader is the flow's text renderer: a `{{ amount | currency }}` hole
     * with no argument formats in it. Absent (the organization has no default,
     * or the engine is not bridged), such a hole refuses the node by name
     * instead of formatting in a guessed currency.
     *
     * Presentation, not authorization: no security middleware keys on it.
     */
    currency?: string;
    /**
     * The IANA time zone whose calendar the run's CEL names days on: `today()`,
     * `daysFromNow()` and `daysAgo()` in a start condition, an edge or decision
     * condition and a value envelope. It is the zone the data engine reads the
     * run's filters in: the setting of the run's organization, else the
     * deployment's default. Absent is UTC.
     *
     * Set by the engine alone, at run setup and again on each resumed segment,
     * so a run parked across a change of the setting reads the new one. The
     * automation plugin bridges the read, and whatever a caller put here is
     * replaced. Only an engine with no bridge keeps the caller's (ADR-0053 D-D1
     * item 16).
     *
     * Presentation, not authorization: no security middleware keys on it.
     */
    timezone?: string;
    /**
     * Effective execution identity for the run's DATA operations, established by
     * the engine from {@link FlowParsed.runAs} at run setup (ADR-0049 / #1888):
     *  - `'system'` runs elevated — a full-access, RLS-bypassing system principal;
     *  - `'user'` (default) runs as {@link userId}, so CRUD nodes' ObjectQL
     *    reads/writes respect that user's row-level security.
     * Node executors translate this into the ObjectQL `context` they pass to the
     * data engine (see `resolveRunDataContext` in @objectstack/service-automation).
     * Callers do NOT set this — the engine derives it from the flow definition.
     */
    runAs?: 'system' | 'user';
    /**
     * Machine name of the flow this run executes, stamped by the engine at run
     * setup alongside {@link runAs} / {@link flowRunId} (same single
     * construction point, same lifetime). Provenance, not authorization — no
     * security middleware keys on it.
     *
     * Its consumer is audit attribution: `resolveRunDataContext` labels a
     * `runAs:'system'` run's data operations `svc:flow:<flowName>` on
     * `ExecutionContext.actor` (ADR-0014 D2), naming WHICH automation performed
     * the write. The label is a FALLBACK, not a replacement — the audit writer
     * records `session.userId ?? session.actor` on `sys_audit_log.actor` — and
     * elevation never costs the run its operator: a `runAs:'system'` run
     * carries the triggering user through whenever the trigger resolved one
     * (#5494), so its writes still stamp `created_by` / `updated_by` and
     * `sys_audit_log.user_id` with that human, exactly as the same trigger
     * would under `runAs:'user'` — and after a human decision that parity
     * holds with the decider: an approval decision moves the acting user to
     * the decider for the nodes after it on BOTH postures (`FlowSchema.runAs`).
     * A `runAs:'user'` run takes the decider's permissions with them; a
     * `runAs:'system'` run keeps its elevation and only its attribution user
     * moves. `runAs` declares the run's
     * AUTHORIZATION posture and leaves ATTRIBUTION alone (ADR-0073 D2).
     *
     * The `svc:flow:` label is therefore what a genuinely USER-LESS run falls
     * back to — a schedule, or a `runAs:'system'` flow fired by a write that
     * itself carried no user — instead of leaving the audit row unattributed
     * (#4366). There the user column stays null: ADR-0118 D1 forbids inventing
     * a sentinel or pseudo-user in its place.
     *
     * Callers do NOT set this — the engine derives it, exactly like {@link runAs}.
     */
    flowName?: string;
    /**
     * Id of the run this context belongs to, stamped by the engine at run setup
     * alongside {@link runAs} and carried into every data node's ObjectQL
     * `context` (see `resolveRunDataContext` in @objectstack/service-automation).
     * It is persisted with a suspended run, so it survives a pause/resume round
     * trip — including a cold resume after a process restart.
     *
     * Provenance, not authorization: it grants nothing and no security
     * middleware keys on it. A hook uses it to recognize writes made BY a given
     * run — the approvals record lock (#3456) lets the run that opened a pending
     * approval write its own target record, which it otherwise cannot tell apart
     * from an unrelated user's edit. A run with no resolvable principal (a
     * schedule) carries this and nothing else into the data engine, so it is
     * attributable without presenting an identity it does not have (#3712).
     *
     * Callers do NOT set this — the engine derives it, exactly like {@link runAs}.
     */
    flowRunId?: string;
    /**
     * The administrator (a `sys_user` id) at the keyboard when the request or
     * write that started this run came from an impersonation session. Every
     * door that starts a run from an envelope carrying it sets it: the
     * record-change trigger from the triggering hook's
     * `provenance.impersonatedBy`, and the manual trigger route and a
     * `type: 'flow'` action from the caller's `ExecutionContext.impersonatedBy`.
     * The run's data nodes carry it onto every write as
     * `ExecutionContext.impersonatedBy`, so the audit writer names the
     * administrator on the run's writes as on the request that started it.
     *
     * ATTRIBUTION ONLY: {@link userId} stays the impersonated user, whose
     * grants a `runAs:'user'` run resolves, and nothing in the authorization
     * path reads this. Absent on every run a user's own write started. An
     * approval decision replaces it for the decider's segment with the
     * decision's own {@link ResumeSignal.impersonatedBy}: the administrator
     * when the decider decided from an impersonation session, absent when the
     * decider acted in their own name, never the stamp of the write that
     * started the run.
     */
    impersonatedBy?: string;
    /**
     * [ADR-0165 D6] The agent chain the write that started this run
     * descended from: the triggering write's `ExecutionContext.agentChain`,
     * copied unchanged. The record-change trigger sets it, from the hook's
     * `provenance.agentChain`; no other door does, so a run a person, a
     * schedule or a request started carries none. The engine persists it with
     * the run through a pause, hands it to every `subflow` and `map` child
     * with the rest of the parent's context, and carries it onto every data
     * operation of the run under either `runAs` as
     * `ExecutionContext.agentChain`, so a write the run makes is known as one
     * an agent run led to, and the agent record trigger bounds what it starts.
     *
     * A person's decision ends it: the segment a decision made in a signed-in
     * session or through an action link resumes carries none
     * ({@link ResumeSignal.deciderCredential}). Provenance, never an
     * authorization input.
     */
    agentChain?: ExecutionContext['agentChain'];
    /** Additional contextual data */
    params?: Record<string, unknown>;
    /**
     * Which keys of {@link params} the run's CALLER supplied as flow input —
     * stated by the door that started the run, so that no consumer has to guess
     * it from the bag (#19846). A key listed here carries a value the caller
     * put in its own `params`; a key missing from it was seeded by the door
     * itself (a column of the subject {@link record}, or the launched row's id).
     * An empty array is an answer — "the caller supplied nothing" — and is not
     * the same as an absent key.
     *
     * Who sets it: the two doors that start a flow on a caller's behalf, each
     * from the caller's bag BEFORE it seeds anything —
     *  - the action door, `dispatchFlowAction` in `@objectstack/runtime`'s
     *    `action-execution.ts` (REST `POST /api/v1/actions/...` and the MCP
     *    `run_action` bridge);
     *  - the trigger door, `buildAutomationContext` in `@objectstack/runtime`'s
     *    `domains/automation.ts` (`POST /api/v1/automation/:name/trigger`, the
     *    legacy `POST /api/v1/automation/trigger/:name`, and a declarative
     *    `type: 'flow'` endpoint).
     *
     * Both doors leave out the keys they use to carry the launched row's id —
     * `recordId`, the camelCase `<object>Id` alias, and on the action door the
     * action's own `recordIdParam` — even when the caller's bag names them too:
     * a client that mirrors the row id into `params.recordId` is addressing the
     * row, not answering a question the flow asks.
     *
     * One producer with no caller at all states the empty list: the schedule
     * trigger (`ScheduleTrigger` in `@objectstack/trigger-schedule`, #19900).
     * Its `jobId`, `flowName` and `schedule` keys in {@link params} are its own
     * seeds, so none of them answers a question the flow asks.
     *
     * Absent means the producer does not state provenance: a record-change,
     * time-relative or webhook trigger, a `subflow` or `map` child run
     * (those two nodes drop the parent's list from the child context, because it
     * describes the PARENT's bag), or code calling `execute` directly. Its
     * consumer, the `screen` node's headless verdict in
     * `@objectstack/service-automation`, then falls back to inferring
     * provenance from the bag, an inference whose failure direction is to pause.
     *
     * Provenance, not authorization — no security middleware keys on it.
     * Additive: no existing key changes value, and a context without it keeps
     * its prior meaning.
     */
    callerParamKeys?: string[];
}

/** One input field rendered by a paused `screen` node (ADR-0019 / screen-flow runtime). */
export interface ScreenFieldSpec {
    name: string;
    label?: string;
    /**
     * The field's type; the client maps it to a field widget. The authored
     * config closes it to `SCREEN_FIELD_TYPES` (`ScreenFieldConfigSchema`). It
     * stays a string here because a run paused before that set was closed
     * serves the screen it paused with; a client draws a type it does not know
     * as a text input.
     *
     * Nine members are value domains the server re-checks on resume
     * (`validateScreenInputs`): the three numeric kinds `'number'`,
     * `'currency'` and `'percent'` take a finite JSON number (a numeric
     * string is refused, ⛔ not coerced; the client renders all three as a
     * numeric input, which posts a number); `'file'` (#25801) takes the
     * id of an uploaded `sys_file` — the client
     * renders the platform upload widget and answers with the id the upload
     * minted, never the expanded `{ id, name, url, … }` read form; and the
     * five string kinds `'text'`, `'textarea'`, `'email'`, `'url'` and
     * `'phone'` (#31491) take a JSON string (an object, number, boolean or
     * array is refused, ⛔ not coerced — `42` is not read as `'42'`). Only the
     * shape is checked: the format of an email, URL or phone number is not.
     * A refused value leaves the run paused, so a corrected resume continues
     * it.
     *
     * One member is not an input at all: `'record_link'` shows the
     * {@link reference} record whose id {@link defaultValue} carries (served
     * already evaluated) by its display name, as a link to its record page.
     * The client submits nothing for it, and the server refuses any value sent
     * under its name on resume, so the id is never bound to a flow variable.
     */
    type?: string;
    required?: boolean;
    /** Closed-enum options for select-style fields. */
    options?: Array<{ value: unknown; label: string }>;
    defaultValue?: unknown;
    placeholder?: string;
    /**
     * Numeric bound pair the client applies to a numeric input (#17306),
     * spelled as the object field spells it (`FieldSchema.min` / `.max`).
     *
     * Unlike {@link visibleWhen}, these are NOT client-only: the server
     * re-checks them when the run resumes (`validateScreenInputs`), so a bound
     * holds against a caller that skips the dialog — with no "if the value
     * happens to be a number" qualifier, because on a numeric field
     * (`type: 'number'`, `'currency'` or `'percent'`) a present non-number is
     * refused outright (`invalid_type`) rather than
     * passing the bound it cannot be compared against. ⛔ Not coerced. The
     * client still applies them so the user is stopped at the input rather
     * than at Submit.
     */
    min?: number;
    max?: number;
    /**
     * Help text rendered under the input (#17306) — `FieldSchema`'s spelling.
     * Distinct from {@link placeholder}, which the browser clears the moment a
     * value is typed, and so cannot carry a constraint the user must keep
     * reading.
     */
    inlineHelpText?: string;
    /**
     * Object whose records a `type: 'lookup'` field picks from (#17306), or
     * that a `type: 'record_link'` field's record belongs to —
     * `FieldSchema.reference`'s spelling. Required on both by
     * `ScreenFieldConfigSchema`.
     *
     * Optional HERE and required on the authoring side: `ScreenFieldConfigSchema`
     * refuses a `type: 'lookup'` field that declares no `reference` (maintainer
     * ruling A′, 2026-09-13), so a screen reaching a client through a parsed
     * flow always carries it. This is the WIRE shape, and it stays optional for
     * the reason every key on it is: it also describes a `ScreenSpec` rehydrated
     * from a run SUSPENDED before the upgrade, which was stored under the old
     * accept set. A client that meets one has no target to resolve a picker
     * against and falls back to a plain input — the pre-#17306 behaviour, kept
     * reachable on purpose rather than turned into a client-side crash.
     */
    reference?: string;
    /**
     * Conditional-visibility predicate (ADR-0089's canonical key), evaluated by
     * the CLIENT against the screen's live collected values — not by the server,
     * which has no view of what the user has typed so far.
     *
     * Bare CEL over the screen's own field names, e.g. `createOpportunity ==
     * true` shows the field only once that checkbox is ticked. Omit = always
     * visible.
     *
     * A hidden field is not collected, so it must not be enforced as `required`
     * either — a client that renders this predicate but validates over the full
     * field list dead-ends the run: Submit blocks on a field the user was never
     * shown, and no resume is ever issued (#3528).
     *
     * `today()`, `daysFromNow()` and `daysAgo()` in it name the day in
     * {@link ScreenSpec.timezone}, for the client and for the submit check.
     */
    visibleWhen?: string;
}

/**
 * The screen a paused `screen` node wants the client to render. Surfaced on a
 * paused {@link AutomationResult} so a UI flow-runner can collect input and
 * `resume()` the run with the values.
 */
export interface ScreenSpec {
    /** The screen node's id (correlates the resume back to this pause point). */
    nodeId: string;
    /**
     * This one showing of the screen: a random text the engine makes each time
     * a run pauses to show a screen, and which says nothing else. Two screens
     * with the same {@link nodeId} (a flow and the flow it calls, a flow that
     * comes back to its form) differ in it, and every read of one showing
     * answers the same one. Send it back as {@link ResumeSignal.screenVisitId}.
     *
     * Absent on a run that was paused before the engine made one, and from a
     * server that predates this member.
     */
    visitId?: string;
    /**
     * The heading, rendered: `config.title`, or the node label when the screen
     * declares none, with its `{{ }}` holes filled — in the language of the person
     * it answers, and of the person who started the run when it is read later. The
     * engine picks the translated template (`flowScreenCopyKey`, #22507) in
     * {@link AutomationContext.locale} before it renders, so a client draws
     * this as served and ⛔ never overlays a translation on it: the holes are
     * already filled, and a translated template laid over them would draw them
     * as literal text.
     */
    title?: string;
    /**
     * The body text, rendered and translated exactly as {@link title} is; absent
     * when the screen authors none.
     */
    description?: string;
    fields: ScreenFieldSpec[];
    /**
     * Rendering kind. `'fields'` (default) renders the flat {@link fields} list.
     * `'object-form'` renders an object's full create/edit form — including any
     * inline master-detail child grids (`subforms`) — so a screen-flow wizard
     * can walk the user through one full object form per step (e.g. lead
     * conversion: a Customer step, then an Opportunity-with-line-items step).
     * The client renders the object form; on save it persists the record (and
     * its children, atomically) itself, then resumes the run with the new
     * record's id bound to {@link idVariable}.
     */
    kind?: 'fields' | 'object-form';
    /** Object whose form to render (object-form screens). */
    objectName?: string;
    /** Form mode for an object-form screen — defaults to `'create'`. */
    mode?: 'create' | 'edit';
    /** Record id to edit (object-form screens in `'edit'` mode). */
    recordId?: string;
    /** Prefilled field values for the object form (already interpolated). */
    defaults?: Record<string, unknown>;
    /**
     * Flow variable that receives the saved record's id when the client resumes
     * the run — so a later step can reference it (e.g. the Opportunity form
     * prefilling its `account` FK with the id created by the Customer step).
     */
    idVariable?: string;
    /**
     * Where this screen sits among the screens of its run, read by the engine
     * off the flow graph at the moment it pauses (#26657). A runner labels its
     * primary button from {@link ScreenProgressSpec.nextScreen} ("Next" while
     * another screen can follow, "Submit" on the last) and draws a step
     * counter only from {@link ScreenProgressSpec.stepCount}.
     *
     * Absent when the engine cannot answer at all — a server that predates
     * this member; a run with no flow name, a node that is not a `screen` of
     * the registered flow, or a flow with no start node (no graph to read);
     * or a screen inside a child run whose own graph shows no further screen
     * (the parent may still have some) — and a runner then keeps the label
     * it drew before this member existed.
     */
    progress?: ScreenProgressSpec;
    /**
     * The IANA time zone whose calendar day `today()`, `daysFromNow()` and
     * `daysAgo()` name in this screen's {@link ScreenFieldSpec.visibleWhen}
     * predicates: the run's {@link AutomationContext.timezone} at the pause
     * (ADR-0053 D-D1 item 16). Absent is UTC.
     *
     * The submit is judged in the zone served here, not in the setting as it
     * stands by then, so a client that evaluates the predicates in it and the
     * server read one calendar. A client that ignores it shows the fields of
     * the UTC day, and in the hours where the two days differ its submit can be
     * refused for a field it did not show.
     */
    timezone?: string;
}

/**
 * The graph's answer about a paused screen's place in its run (#26657),
 * served on {@link ScreenSpec.progress}. Computed by the engine — the only
 * party that holds the graph — so a client ⛔ never walks the flow itself.
 *
 * "Another screen" means another `screen` node this run can still pause on
 * and serve before it ends. A screen that does not pause on this run does
 * not count: a flat screen with `waitForInput: false`, or one with no fields,
 * `waitForInput` unset and either no title or text or no person behind the run
 * (an object form always counts). A pause that serves no screen (an approval,
 * a wait) may end the stretch of screens a runner draws, so a screen that can
 * only be reached past one counts as possible, never as certain.
 */
export interface ScreenProgressSpec {
    /**
     * Whether another screen can follow this one.
     *
     * - `'none'` — no path out of this screen reaches another one: it is the
     *   last step, and a runner says "Submit".
     * - `'certain'` — every way the run can go from here pauses on another
     *   screen first: a runner says "Next".
     * - `'possible'` — some ways do and some do not, because something after
     *   this screen decides: a branch (a `decision`, a fault path, a loop
     *   back), a pause that serves no screen, or a `subflow` that may serve
     *   a screen of its own. The engine does not guess which way the run
     *   goes; a runner says "Next", since a later screen is still possible.
     */
    nextScreen: 'none' | 'possible' | 'certain';
    /**
     * This screen's 1-based position among the screens of the run. Present
     * only when every path from the flow's start to this screen pauses on the
     * same number of screens before it, so the number is exact; absent when a
     * branch, a loop through a screen, a parallel fan-out or a `subflow` makes
     * it vary.
     */
    step?: number;
    /**
     * How many screens the run pauses on in all, this one included. Present
     * only alongside {@link step}, and only when every path through this
     * screen pauses on the same number of screens after it too; a runner
     * draws a step counter from it and draws none without it.
     */
    stepCount?: number;
}

/**
 * Result of an automation execution
 */
export interface AutomationResult {
    /** Whether the automation completed successfully */
    success: boolean;
    /** Output data from the automation */
    output?: unknown;
    /** Error message if execution failed */
    error?: string;
    /** Execution duration in milliseconds */
    durationMs?: number;
    /**
     * Machine-readable failure classification, set alongside `error` when the
     * caller must distinguish *why* it failed rather than just report it —
     * without it a refusal is indistinguishable from "no such run".
     *
     * Two disjoint families share this field, and the distinction is
     * load-bearing rather than editorial — see the trigger-time group at the
     * bottom.
     *
     * **Resume refusals** — {@link IAutomationService.resume} declined to
     * continue a parked run:
     *
     *  - `'PERMISSION_DENIED'` — {@link IAutomationService.resume} refused
     *    because the run is parked on a node whose descriptor declares
     *    `resumeAuthority: 'service'` — or declares no `resumeAuthority` at all,
     *    which resolves the same way (#3801, #5561) — or because it is parked
     *    on a `wait` node of the timer kind whose time has not come, and the
     *    caller is no operator ({@link RESUME_OPERATOR_ADMISSION}). A transport
     *    maps it to **403**.
     *  - `'INVALID_SIGNAL'` — the resume signal tried to write variables the
     *    flow engine reserves for itself (a `$…` name, or one carrying a `.$`
     *    segment: `$runId`, `<nodeId>.$mapItemDone`, …, and a `$answered` key
     *    at any depth of a value), or named a key in
     *    `output` or `variables` whose name, or any dot-separated part of it,
     *    is `__proto__`, `constructor` or `prototype`; or it sets a variable at
     *    a step that asks for none and shows no screen; or a key of its
     *    `output` names a place the run already holds, runs into a list, or has too
     *    many parts ({@link ResumeSignal.output}); or it names a
     *    {@link ResumeSignal.branchLabel} the suspended node does not have, or
     *    one at a node whose out-edges carry conditions, which decide the
     *    branch. Nothing is applied and the run stays suspended. A transport maps it
     *    to **400**.
     *  - `'RUN_NOT_FOUND'` — no suspension exists for the run id, in the hot
     *    cache or the durable store. The run is unresumable *for good*: it
     *    already resumed, was cancelled, or paused in a process whose state was
     *    never persisted (#4420). A transport maps it to **404**. Callers that
     *    persist a decision before resuming (approvals) must treat this as a
     *    hard failure, not a no-op.
     *  - `'STORE_UNAVAILABLE'` — the durable store could not be read, so
     *    whether a suspension exists is UNKNOWN. Distinct from
     *    `'RUN_NOT_FOUND'` on purpose: a transient store outage must not be
     *    mistaken for a dead run. A transport maps it to **503**; the same
     *    resume is expected to succeed once the store recovers. One case
     *    differs: where the result of a run it called was not taken, a run can
     *    answer `'RESUME_IN_PROGRESS'` instead (the second case below).
     *  - `'RESUME_IN_PROGRESS'` — another resume stands before this one, which
     *    did not continue the run. A transport maps it to **409**. `error`
     *    tells the three cases apart:
     *    1. A concurrent resume of this run, or of the called run its signal
     *       was handed down to, is already running; this duplicate was refused
     *       so side effects cannot run twice. The other resume is doing the
     *       work, so callers should treat it as benign, and read the run again
     *       before resuming it.
     *    2. The run waits at a `subflow` node for a run it called, which has no
     *       pause to read and is not known to have ended: it is being resumed,
     *       or its history has no end for it. The caller reads the run again
     *       before resuming it, once the called run has paused again or ended:
     *       it can be at another step by then. When the answer
     *       stays (the process resuming the called run stopped, its result
     *       could not be handed over, or the store keeps no history), retrying
     *       does not help and an operator cancels this run.
     *    3. The run is at another pause than the one this resume answers: the
     *       one its signal names (`ResumeSignal.correlation`), the one that
     *       shows the screen it names (`ResumeSignal.screenNodeId`,
     *       `ResumeSignal.screenVisitId`), or the one
     *       it was at when the resume was asked for. The caller reads the run
     *       again before resuming it.
     *  - `'RESUME_CHILD_PENDING'` — the run is parked on a `map` node (directly,
     *    or through the run a `subflow` node waits on) whose in-flight item's
     *    child run is still suspended, and the resume addressed the PARENT.
     *    Continuing it would advance the map past an item that never ran, so
     *    nothing moves and `error` names the child run id to resume instead; the
     *    map continues when that child completes (#27877). A transport maps it
     *    to **409**. Distinct from `'RESUME_IN_PROGRESS'` on purpose: that one
     *    never asks for a different run id, this one is answered only by
     *    resuming one.
     *    The same code answers the map's second refusal (#27971): the item's
     *    suspension is gone and its run history does not record it as
     *    `cancelled` (no entry, an unreadable store, or another status), so the
     *    map has nothing true to record for that item. Nothing moves; `error`
     *    names the item run and the remedy, which is cancelling the parent run
     *    to end the batch, or retrying once the store is readable. A cancelled
     *    item is not refused: the map records it and goes on.
     *    And it answers a run parked on a `subflow` node whose called run
     *    completed with a result that is not kept for it. Nothing moves; the
     *    remedy is cancelling the parked run.
     *  - `'INVALID_SCREEN_INPUT'` — the run is parked on a `screen` node and
     *    the submitted bag violates that screen's declared field contract: a
     *    `required` field the caller WAS asked for is missing, or a key the
     *    screen never declared was sent (#4477) — at an object-form screen any
     *    key but its `idVariable`, at a message-only screen any key. A
     *    transport maps it to **400**. Distinct from `'INVALID_SIGNAL'`, which
     *    is about the names the signal uses (a variable key, a branch) rather
     *    than what the screen declares. `visibleWhen` is evaluated against the submitted values
     *    first, so a HIDDEN field's `required` never fires — enforcing it would
     *    dead-end the run at a field the user was never shown (#3528).
     *
     * All of the above refuse before consuming the suspension: the run stays
     * parked and the legitimate continuation still lands.
     *
     * **Trigger-time refusals** — {@link IAutomationService.execute} declined
     * to start a run at all. Both are classified by the engine **before
     * dispatch**, so no node ever executed, nothing was written, and there is
     * no run to inspect: they carry no `status`, which is exactly what
     * separates them from a run that dispatched and was rejected
     * (`status: 'failed'`, #9378). A transport reads the classification; it
     * must never infer one from `summary` / `durationMs` / the message text.
     *
     *  - `'FLOW_DISABLED'` — the flow exists but is switched off
     *    (`toggleFlow(name, false)`), so this dispatch was refused by policy.
     *    A transport maps it to **409**: the request is well-formed and the
     *    flow is well-defined; only the flow's current *state* conflicts with
     *    running it, and enabling the flow makes the identical request
     *    succeed.
     *  - `'FLOW_NO_START_NODE'` — the flow's definition holds no `start` node,
     *    so there is nothing to dispatch. A transport maps it to **422**: the
     *    request was understood and the flow exists, but the stored definition
     *    cannot be executed — an authoring defect the caller cannot fix by
     *    retrying. Distinct from `'FLOW_DISABLED'` on purpose: one is a
     *    reversible operational state, the other a malformed definition, and
     *    collapsing them tells an operator to flip a switch that will not help.
     *  - `'FLOW_INPUT_SCHEMA_INVALID'` — a node's static `config` violates the
     *    `inputSchema` its own flow definition declares, so the
     *    definition-level guard refused to dispatch. The verdict is a pure
     *    function of the flow definition — re-running the guard cannot produce
     *    a different answer — so the refusal is NON-RETRYABLE (#10025,
     *    maintainer ruling 2026-08-20: Option B taken whole): the engine
     *    refuses once instead of burning the whole retry budget re-deriving a
     *    certainty into 1 + maxRetries identical failed rows. A transport maps
     *    it to **422**, exactly as `'FLOW_NO_START_NODE'`: the stored
     *    definition cannot be executed, an authoring defect retrying cannot
     *    fix. Distinct from it on purpose: that one says the definition has
     *    nothing to dispatch, this one says a node's config contradicts the
     *    schema the definition itself declares. This member is the ruling's
     *    contract half; the engine begins stamping it when #10025's services
     *    half (the `execute()` catch short-circuit) lands.
     *
     * `'FLOW_DISABLED'` / `'FLOW_NO_START_NODE'` are the remaining two rows of
     * the #9378 trigger-status ruling; `'FLOW_INPUT_SCHEMA_INVALID'` joined
     * the never-dispatched class under the #10025 ruling. The union stays
     * closed (the #9384 ruling), so each member was added deliberately, from
     * measured need — and by the spec seat — rather than minted at a call
     * site.
     */
    code?: 'PERMISSION_DENIED' | 'INVALID_SIGNAL' | 'RUN_NOT_FOUND' | 'STORE_UNAVAILABLE' | 'RESUME_IN_PROGRESS' | 'RESUME_CHILD_PENDING' | 'INVALID_SCREEN_INPUT' | 'FLOW_DISABLED' | 'FLOW_NO_START_NODE' | 'FLOW_INPUT_SCHEMA_INVALID';
    /**
     * [#37526] The field-addressed findings behind an `'INVALID_SCREEN_INPUT'`
     * refusal, one entry per finding: the screen field's `name`, the
     * `FieldErrorCode` it broke (ADR-0114 D2: `required`, `invalid_type`,
     * `invalid_value`, `min_value`, `max_value`, `unknown_field`) and the
     * engine's English line for it. Set with that code only; absent otherwise.
     * One field can carry more than one entry — a value above a field's `max`
     * but below its larger `min` breaks both bounds, for instance — so a runner
     * groups by `field` rather than counting one entry per field. For `unknown_field`,
     * `field` is the key the caller sent, not a declared screen field name.
     *
     * It is what lets a runner place the refusal AT the field, in its own
     * language, by the label it shows, instead of reading `error`: `error`
     * keeps the whole sentence, with the screen's declared field names, for
     * logs and API callers. A transport serves it as `error.details.fields`,
     * the slot `VALIDATION_FAILED` already uses for the same entries.
     */
    fields?: FieldError[];
    /**
     * Lifecycle status. `'paused'` means the run suspended at a node (e.g.
     * an Approval node awaiting a human decision, ADR-0019) and can be
     * continued later with {@link IAutomationService.resume}. Absent or
     * `'completed'`/`'failed'`/`'stranded'` ⇒ the run reached a terminal
     * state.
     *
     * `'stranded'` names the terminally-failed-but-repairable run (#13909;
     * the #13937 shape-4 ruling, maintainer 2026-09-01): a resume CONSUMED the
     * suspension, a downstream node threw, and the run is recorded as failed —
     * terminal exactly like `'failed'`, except that the pause a durable
     * decision (an approval, a screen submission) was waiting on is gone with
     * it, so the run can be re-armed only by an explicit operator verb — never
     * by {@link IAutomationService.resume} (which answers `'RUN_NOT_FOUND'`:
     * there is no suspension left) and never automatically. Distinct from
     * `'failed'` on purpose: that one says the run ran and was rejected; this
     * one says a recorded continuation stopped mid-flight and an operator has
     * something to repair. This member is the ruling's contract half; the
     * engine begins stamping it when #13937's services half (the re-arm verb
     * and the catch-arm stamp in `resumeInternal`) lands. plugin-approvals'
     * `StrandedRunState` is a report-only label over a request's run and is
     * deliberately NOT promoted to this status (same ruling): it classifies
     * WHY a request's run is unrecoverable, this names the run's own lifecycle
     * verdict. ⛔ Its members are deliberately NOT restated here: the union is
     * plugin-local — declared, and documented member by member, on the type
     * itself in `plugins/plugin-approvals/src/approval-service.ts` — and
     * `automation-result-status.pin.test.ts` excludes it from its pins on
     * purpose, so a member list copied into this file is unpinned prose that
     * goes stale the next time the plugin splits an arm.
     *
     * `'refused'` names the run that reached an `end` node declaring
     * `outcome: 'refused'` (#14945; maintainer ruling 2026-09-05, option 2′):
     * a successful evaluation that said no. Terminal exactly like
     * `'completed'`, and DISTINCT from `'failed'` on purpose — nothing threw,
     * the flow refused deliberately, and the authored reason is rendered
     * per-record into {@link refusalMessage}. `success` stays `true` (the
     * evaluation succeeded), `successMessage` is NOT set (there is nothing to
     * toast), and the run is never resumed. A runner renders `refusalMessage`
     * with Close only — no Submit, no completion toast. This member is the
     * ruling's contract half; the engine begins stamping it when the
     * services half (the `end` handling in `service-automation`) lands.
     */
    status?: 'completed' | 'paused' | 'failed' | 'stranded' | 'refused';
    /** Run id — set when `status` is `'paused'`, so callers can resume it. */
    runId?: string;
    /**
     * The screen to render — set when the run paused at a `screen` node awaiting
     * user input (screen-flow runtime). The client collects values for
     * `screen.fields` and calls {@link IAutomationService.resume} with them as
     * `signal.variables`.
     */
    screen?: ScreenSpec;
    /**
     * Friendly terminal messages rendered from the flow definition
     * (`flow.successMessage` / `flow.errorMessage`) so a screen-flow runner can
     * show a meaningful toast instead of a generic "Done" / the raw error.
     * `successMessage` is set on terminal success, `errorMessage` on failure.
     * Each is the flow's `{{ }}` template already rendered over the run's
     * variables, in the language of the person it answers: whoever started the
     * run, or sent the resume that ended it ({@link AutomationContext.locale},
     * #28054), so a runner draws it as served.
     */
    successMessage?: string;
    errorMessage?: string;
    /**
     * The producer-marked END-USER text of the refusal a node met inside the
     * run, verbatim (ruling B′ on #24914, decision batch #379 item 5; #24996).
     *
     * The semantics are `ApiErrorSchema.userMessage`'s (`api/contract.zod.ts`)
     * and nothing else: presence IS the marking — set exactly when the inner
     * refusal's producer (an application hook, a platform refusal that carries
     * static guidance) opted in at throw time, read through the one
     * `declaredUserMessage` read; absent otherwise, so a runner keeps its own
     * substitution for anything unmarked. It never replaces {@link error}: the
     * diagnostic channel keeps its own wording, and a door serving this run's
     * failure carries this text as its envelope's top-level `userMessage`
     * beside an unchanged `message`.
     */
    userMessage?: string;
    /**
     * The refusal a node met inside the run (a data node's read or write, a
     * `script` node's function resolution, or a `subflow` or `map` step's
     * child flow start refused against the child's `requiredPermissions`),
     * structured —
     * `{ code, message }`, `code` in its WIRE spelling (`UNIQUE_VIOLATION`
     * for a unique refusal), the shape a record save of the same write
     * answers with (ruling B′ on #24914; #24996).
     *
     * Declared once as `FlowInnerRefusalSchema` (`api/automation-api.zod.ts`),
     * and every flow door's `400 FLOW_FAILED` details carry it under the same
     * name (`FlowFailureDetailsSchema`). It rides BESIDE the run's failure and
     * moves none of it: {@link error} keeps its wording, and {@link code} stays
     * the closed union above — the inner code is nested here precisely so no
     * new member is minted there. Set on a failed run only when a refusal was
     * met; ⛔ never synthesised from the message text.
     */
    innerRefusal?: FlowInnerRefusal;
    /**
     * The flow definition's authored `label`, copied verbatim the same way as
     * the two messages above, so a flow runner can name the flow it is running
     * (the runner header, the completion toast) in words rather than by its
     * API name — and translate it against `flows.<flow>.label`, falling back
     * to this string.
     *
     * Set on every result that describes an EVALUATION of a registered flow —
     * `status: 'paused'`, a terminal success (no `status`, including the two
     * skip exits), `'failed'`, `'stranded'` and `'refused'`, and a resumed
     * parent whose delegated child failed. Absent on every refusal that
     * carries a {@link code} (the run never dispatched, or a resume never
     * continued it) and when the flow is not registered.
     *
     * Always the label of the flow the result's run belongs to — for a
     * `subflow` chain that is the run the caller addressed (the parent), never
     * the child the screen came from. `FlowSchema` requires `label`, so on
     * those results it is always present and always what the author wrote —
     * ⛔ never replaced by the flow's API name, which the caller already
     * holds as the name it triggered.
     */
    flowLabel?: string;
    /**
     * #14945: the rendered refusal, set when `status` is `'refused'` — the
     * `end` node's `message` template interpolated against the run's
     * variables, so it names the record (`Refused: Acme Corp is a confirmed
     * duplicate`). Authored per-record text, not a copy of a flow-level
     * string like the two above; absent on every other status. The runner
     * shows it with Close only.
     */
    refusalMessage?: string;
    /**
     * #4354: what the run did — records selected / acted on, gate skips,
     * per-node status. Set on a TERMINAL result (a paused run has not finished
     * doing it yet).
     *
     * On the result rather than only in the run log because a caller that
     * invokes a flow synchronously — the `subflow` node rolling a child run up
     * into its parent, a test asserting a sweep wrote something — needs the
     * answer without a second round-trip through `getRun`.
     */
    summary?: FlowRunSummary;
    /**
     * #32861: the caller-supplied field values a write step of this run did
     * NOT store — each element the data engine's own
     * {@link DroppedFieldsEvent} (`object`, `fields`, `reason`), as the
     * `create_record` / `update_record` step received it — one event per
     * `(object, reason)`, its `fields` the union in first-seen order, so a
     * loop that drops `status` on thirty rows is one fact, not thirty. A
     * field named means at least one write dropped it, not every write.
     *
     * The step reports the strip as a warning and SUCCEEDS (#3407): a
     * `readonly` field the flow wrote was removed from the payload and the
     * write committed without it. Before this member that fact stopped at the
     * run log, so a record button whose flow wrote a read-only `status`
     * answered a plain success and the person who clicked it was told
     * nothing. It rides the answer so the door that started the run can tell
     * them, the way a record save's `droppedFields` already does.
     *
     * ⛔ Not a failure, and it moves nothing else: `success`, `status` and
     * `summary` read exactly as they would without it. Set on a TERMINAL
     * success only, a run that ended `'refused'` included (the run's own
     * write steps, before and after any pause it resumed from), and only when at least one step dropped a field —
     * absent, never `[]`, otherwise.
     *
     * Delegated writes roll up onto this answer too: a `subflow` child's run
     * and each `map` item's run, whether it completed without pausing or
     * paused and resumed (#33019), as {@link summary} credits them. Unlike
     * `summary`, a child run that FAILED answers no drops, so where a
     * `try_catch` or `fault` edge contains that failure an absent member is
     * not proof the failed child dropped nothing. A `map` item whose paused
     * run an operator cancelled (#27971) answers none either: the map goes
     * on with the cancelled marker in the item's `results` slot, and that
     * run's drops, like its totals, reach the parent nowhere.
     */
    droppedFields?: DroppedFieldsEvent[];
    /**
     * The records this run's steps were given and the platform REFUSED to
     * store, where the run went on: one entry per object, in first-seen order,
     * with the counts and the first refusal's reason.
     *
     * A `create_record` step with a list takes a refused record as a result,
     * not as a failure, so a run can succeed with none of its records stored.
     * The step's output variable says so to the flow; this says so to whoever
     * started the run. A caller that shows the answer to a person says it.
     *
     * ⛔ Not a failure, and it moves nothing else: `success`, `status`,
     * `summary` and `output` read exactly as they would without it. Set on a
     * TERMINAL success only, a run that ended `'refused'` included, and only
     * when at least one record was refused: absent, never `[]`, otherwise. A
     * failed run carries its reason as {@link innerRefusal} and never this.
     *
     * It covers the whole run, the steps before a pause included. So whoever
     * resumes the run (an approver, the user of the next screen) can read why
     * a record in the part before the pause was refused.
     *
     * A `subflow` child's run and each `map` item's run roll up here, as they
     * do under {@link droppedFields}.
     *
     * ⛔ An absent member is not proof that no write was refused. Where a
     * refusal FAILS its step (a single `create_record`, an `update_record`, a
     * `delete_record`) and the flow handles that failure, by a `fault` edge, a
     * `try_catch` or `continue_on_error`, it is counted in `summary.failed`
     * and not here. And a child run that failed hands none up.
     */
    refusedWrites?: FlowRefusedWrites[];
    /**
     * What a {@link IAutomationService.resume} sent and the run did not take,
     * by name and never by value: the keys of {@link ResumeSignal.variables}
     * and {@link ResumeSignal.output}, and {@link ResumeSignal.branchLabel}.
     *
     * A run that waits for a called run or a `map` item that has ended takes
     * nothing from the signal: a restored pause goes on with the result that
     * was handed over, and one whose called run or item left none (it was
     * cancelled, say) goes on without. The resume succeeds, so without this
     * member the caller would read that a changed answer was stored.
     *
     * Set on a successful answer only, and only when the signal carried
     * something: a member with nothing to name is absent. A caller that shows
     * the answer to a person says that what they entered was not used.
     */
    unusedAnswer?: { variables?: string[]; output?: string[]; branchLabel?: string };
}

/**
 * Marker a SERVICE stamps on its {@link ResumeSignal} to prove the resume is
 * the tail of a decision it already authorized and recorded (#3801).
 *
 * A run parked on a node whose descriptor declares `resumeAuthority: 'service'`
 * (today: `approval`, `approval_revise`) is resumable ONLY with this marker
 * present — as is a pause whose node type declares no `resumeAuthority` at all,
 * fail-closed since #5561. It is a
 * symbol on purpose: the generic resume route builds its signal out of a JSON
 * body, and no JSON body can produce a symbol-keyed property — so the marker
 * is unforgeable from outside the process, while an in-process owner
 * (`ApprovalService.decide` and friends) just sets it.
 *
 * Registered via `Symbol.for` so duplicate copies of this package in one
 * process still agree on identity.
 */
export const RESUME_AUTHORITY_SERVICE: unique symbol = Symbol.for(
    'objectstack.automation.resume.service',
);

/**
 * [ADR-0165 D6] The credential that admitted a decision on a paused run, or
 * a send-back for revision ({@link ResumeSignal.chainEndedBy}):
 *
 *  - `'session'` — a signed-in session (an administrator impersonating the
 *    decider included);
 *  - `'action_link'` — an ADR-0043 action link, redeemed from the page its
 *    button posts;
 *  - `'api_key'` — a person's API key.
 *
 * The first two are a person's decision and end the run's agent chain; a key
 * is how a script acts, whoever holds it, and keeps the chain (ruling record
 * 7640870663 on ADR-0165, 「登录和邮件链接算，密钥不算」).
 */
export type DeciderCredential = 'session' | 'action_link' | 'api_key';

/**
 * Marks the check a door that serves a caller hands along with the resume
 * signal: may this caller supply these values to the step the
 * resume takes? The {@link ResumeSignal} member of this name says when it is
 * asked.
 *
 * Symbol-keyed for the reason {@link RESUME_AUTHORITY_SERVICE} is: no JSON
 * body produces one. Registered via `Symbol.for`, so duplicate copies of this
 * package in one process agree on it.
 */
export const RESUME_SUPPLIED_ADMISSION: unique symbol = Symbol.for(
    'objectstack.automation.resume.suppliedAdmission',
);

/**
 * Marks the question a door that serves a caller hands along with the resume
 * signal: is this caller an operator of runs, who may continue one that waits
 * for its time? The {@link ResumeSignal} member of this name says when it is
 * asked. Symbol-keyed, as {@link RESUME_SUPPLIED_ADMISSION} is.
 */
export const RESUME_OPERATOR_ADMISSION: unique symbol = Symbol.for(
    'objectstack.automation.resume.operatorAdmission',
);

/**
 * The paused step a resume takes and the values it supplies there: what
 * {@link RESUME_SUPPLIED_ADMISSION} judges. For a run that waits for a run it
 * called, both are the called run's own.
 */
export interface ResumeSuppliedStep {
    /** The run that is parked at the step. */
    runId: string;
    /** The name that run's flow is held under (`PACKAGE/NAME` for a name two packages hold). */
    flowName: string;
    /** The definition the run executes. */
    flow: FlowParsed;
    /** The node the run is parked at. */
    nodeId: string;
    /** The screen the step shows, when it is one. */
    screen?: ScreenSpec;
    /** The flow variables the resume sets, by name ({@link ResumeSignal.variables}). */
    variables: Readonly<Record<string, unknown>>;
    /** The data the resume sends for the step, held under `<nodeId>.` ({@link ResumeSignal.output}). */
    output: Readonly<Record<string, unknown>>;
}

/**
 * Signal payload used to resume a paused run (ADR-0019).
 *
 * A caller supplies what the waiting step asks for, in data and in route:
 * {@link variables} are the inputs the step declares, {@link branchLabel}
 * chooses only where no condition decides, and data for the step itself goes in
 * {@link output}, where the run holds nothing yet. A signal the engine builds
 * for its own continuations, and the owning service's
 * ({@link RESUME_AUTHORITY_SERVICE}), are not judged by those three rules.
 */
export interface ResumeSignal {
    /**
     * Output to merge into flow variables under the suspended node's id
     * (e.g. `{ decision: 'approved' }` → `<nodeId>.decision`). Downstream
     * edges branch on it exactly as for a normally-executed node.
     *
     * Taken at every step: it lands under the step's own id and nowhere else,
     * so it is where the producer of a `wait` step's event puts its data.
     *
     * It takes only a place the run holds nothing in. A key that would land on,
     * inside or above a name the run holds (a variable, the trigger's record or
     * a column of it, what a step wrote, what this step published at its pause)
     * or the place of another step of the flow, run or not, is refused `'INVALID_SIGNAL'`, naming the key; nothing is applied and the
     * run stays suspended. The place counts, not the spelling:
     * `{ 'calc.fee': 1 }` and `{ calc: { fee: 1 } }` are one. A list is sent
     * whole: a key that runs into one, sent beside it or by an earlier resume
     * of the step, is refused the same way. So are a key of more than 100
     * dot-separated parts and keys of more than 10,000 together. What an earlier
     * resume of the same step wrote may be sent again when the flow comes back
     * to the step, unless the flow has changed it since.
     *
     * A value in it that the flow's definition reads as a record id
     * (`filter.id` as `<nodeId>.docId`, also where it is handed on to a called
     * flow) names a record the caller itself can read, as such an id in
     * {@link variables} does: the check {@link RESUME_SUPPLIED_ADMISSION}
     * marks is asked of both.
     *
     * Not taken where the run waits for a called run or a `map` item that
     * ended without a result: the run goes on with its own values.
     * Not taken either where a restored pause holds the result which that run
     * or item handed over: the run goes on with that result.
     */
    output?: Record<string, unknown>;
    /**
     * Optional edge label to select which out-edge of the suspended node to
     * follow (e.g. `'approve'` / `'reject'`). When omitted, traversal falls
     * back to the node's conditional/unconditional edges.
     *
     * It names a branch the node has: when the node's out-edges carry labels
     * and none of them is this one, the resume is refused `'INVALID_SIGNAL'`,
     * nothing is applied and the run stays suspended. `'default'` also names
     * the edge marked `isDefault`. A node whose out-edges carry no label, or
     * that has none, declares no branches, and the resume goes on.
     *
     * Where any out-edge of the node (a `fault` edge aside) carries a
     * condition, the conditions decide the branch: a signal that names one is
     * refused `'INVALID_SIGNAL'`, nothing is applied and the run stays
     * suspended.
     *
     * Not taken where the run waits for a called run or a `map` item that
     * ended without a result: the run follows the way its own values lead.
     * Not taken either where a restored pause holds the result which that run
     * or item handed over: the run follows the way that result leads.
     */
    branchLabel?: string;
    /**
     * Bare flow variables to set on resume (e.g. a `screen` node's collected
     * inputs: `{ new_assignee: 'ada@x' }` → variable `new_assignee`). Unlike
     * {@link output} these are set under their plain names, so downstream
     * `{var}` interpolation and conditions read them directly.
     *
     * Only what the step asks for:
     *  - a `screen` that declares `fields` takes those names, validated;
     *  - an object-form `screen` takes its `idVariable`;
     *  - every other step asks for none (a `wait`, a message-only `screen`, an
     *    `approval`, a pausing node of your own that serves no screen).
     *
     * Any other name is refused before the pause is consumed, naming it:
     * `'INVALID_SCREEN_INPUT'` at a screen, `'INVALID_SIGNAL'` elsewhere. An
     * empty object or an absent member is fine everywhere.
     *
     * Not taken where the run waits for a called run or a `map` item that
     * ended without a result: the run goes on with its own values.
     * Not taken either where a restored pause holds the result which that run
     * or item handed over: the run goes on with that result.
     */
    variables?: Record<string, unknown>;
    /**
     * The pause this signal answers, by the `correlation` the paused node gave
     * it: an approval step's is its request's id, a `map` step's is
     * `map:<itemRunId>`. A signal that names a pause takes only that one: when
     * the run is paused at another, or at one with no `correlation`, the
     * resume is refused `'RESUME_IN_PROGRESS'`, nothing is applied and the run
     * stays suspended. The empty string names a pause that has no
     * `correlation`. A signal without this member is judged as every other
     * member says. A `screen` step's pause has none: an answer to a screen
     * names it by {@link screenVisitId} and {@link screenNodeId}.
     */
    correlation?: string;
    /**
     * The screen this signal answers, by the `ScreenSpec.nodeId` the run showed
     * it with. The resume is taken only while the run shows that screen, as
     * `getSuspendedScreen` answers it: for a run that waits for a run it called,
     * the called run's. Otherwise, a step that shows no screen included, it is
     * refused `'RESUME_IN_PROGRESS'`, nothing is applied and the run stays
     * suspended. At a `map` step whose item is still paused the refusal is
     * `'RESUME_CHILD_PENDING'`, as without this member, and names the item run
     * to resume. A signal without this member is taken by whichever screen the
     * run shows.
     *
     * Send it with every answer to a screen. An answer that arrives twice (a
     * repeated click, a retry after a lost response, a second tab) is otherwise
     * taken by the next screen: a field of the same name is filled, and a screen
     * with no fields is confirmed by an answer that carries no values.
     *
     * It names a screen by its node id alone, not one showing of it. A flow that
     * comes back to the same screen, or whose next screen has the same node id
     * (a flow and the flow it calls, both drawn in Studio), takes the late
     * answer there. {@link screenVisitId} names the showing: send both.
     *
     * Not judged where a restored pause holds the result which the called run
     * handed over: the run goes on with that result and takes nothing from the
     * signal.
     */
    screenNodeId?: string;
    /**
     * The one showing of a screen this signal answers, by the
     * `ScreenSpec.visitId` it was shown with. Judged where and as
     * {@link screenNodeId} is, and refused with the same codes, also where the
     * run now shows a screen with the same node id: the called flow's, or the
     * same one again in a loop. Beside {@link screenNodeId} both must hold.
     *
     * Send it whenever the screen carried one. A signal without it is judged as
     * every other member says.
     */
    screenVisitId?: string;
    /**
     * The language of the person who sent this resume and reads its answer
     * (BCP-47, e.g. `zh-CN`): the door's already-resolved
     * `ExecutionContext.locale`, forwarded as-is. The nodes this resume runs
     * render in it, up to the next pause or the end: a refusal, the run's
     * closing message, the next screen. Of a run that waits for a run it
     * called, and of the run that waits for this one, the same.
     *
     * It moves no later leg: the run keeps its own
     * {@link AutomationContext.locale}, and stores it with the next pause, as
     * it does the texts of the screen it waits at. What this leg words is
     * recorded as it was told: the sentence of a refusing `end`, and a
     * refused write's message in the run's error and step log, stay on the
     * run's record in this language, for every later reader. Absent when nobody waits for the answer (a
     * timer, a sweep), and then the leg renders in the run's own.
     *
     * Presentation, not authorization: who the run acts for and what it may
     * read do not move with it. No request body sets it.
     */
    locale?: string;
    /**
     * The user whose decision this resume is the tail of — the decider of an
     * approval (approve or reject). On a `runAs: 'user'` run the nodes after
     * the decision run as this user, with the identity and permissions the
     * engine resolves for them through the same grants resolver a trigger
     * user's run is seeded through (positions, permission sets, organisation
     * peers), never with the trigger user's. On a `runAs: 'system'` run they
     * keep the run's elevation and carry this user as their attribution user
     * (`{ isSystem: true, userId }`), with no grant resolved; see
     * `FlowSchema.runAs`. Absent
     * when no human decided (an SLA auto-decision), and then the run keeps the
     * identity it had.
     *
     * [ADR-0090 D10] Also the person a submitter's continuation (a recall or a
     * resubmit) was asked for by, when an OAuth-delegated agent asked for it:
     * named beside {@link onBehalfOf}, so the continuation runs as that
     * delegation. A continuation the person asks for herself names no one
     * here, and the run keeps the identity it had.
     *
     * Honoured ONLY on a signal that also carries
     * {@link RESUME_AUTHORITY_SERVICE}: the owning service names the decider it
     * already authenticated and recorded. A signal built from an HTTP body
     * cannot carry that marker, so a body naming a user here changes nothing.
     */
    resumedBy?: string;
    /**
     * The administrator (a `sys_user` id) at the keyboard when the decider
     * named by {@link resumedBy} decided from an impersonation session — the
     * decision request's `ExecutionContext.impersonatedBy`, as the owning
     * service read it off that request's session. The nodes after the
     * decision carry it as the segment's
     * {@link AutomationContext.impersonatedBy}, so the audit writer names the
     * administrator on the decider's writes as on the decision itself; absent
     * when the decider acted in their own name, and then the segment carries
     * none, whatever the run's trigger carried.
     *
     * ATTRIBUTION ONLY: {@link resumedBy} stays the decider whose identity the
     * segment runs with. Honoured ONLY together with {@link resumedBy} on a
     * signal that also carries {@link RESUME_AUTHORITY_SERVICE}; a signal built
     * from an HTTP body naming an administrator here changes nothing.
     */
    impersonatedBy?: string;
    /**
     * [ADR-0090 D10] The person the decider named by {@link resumedBy} acted
     * for, when the decision came from an OAuth-delegated agent: the decision
     * request's `ExecutionContext.onBehalfOf`, as the owning service read it
     * off that request. A decision a delegated agent makes moves the run to a
     * segment bounded as that delegation: the nodes after it run as the agent
     * principal (`principalKind: 'agent'`) on the scope ceiling
     * {@link permissions} carries, intersected with the delegator's own
     * grants, exactly as the same agent's own request is. Absent when the
     * decider acted for themselves, and then the segment runs on the
     * decider's own grants.
     *
     * It only narrows: a signal naming a delegation and no ceiling runs the
     * segment on an empty one. Honoured ONLY together with {@link resumedBy}
     * on a signal that also carries {@link RESUME_AUTHORITY_SERVICE}; a signal
     * built from an HTTP body naming a delegation here changes nothing.
     */
    onBehalfOf?: { userId: string };
    /**
     * [ADR-0090 D10] The OAuth client of the delegated agent that made the
     * decision, beside {@link onBehalfOf}: the decision request's
     * `ExecutionContext.performedBy.clientId`. The segment carries it as the
     * run's own delegation does, so a later resume door admits only that
     * agent acting for that person. Read only beside {@link onBehalfOf}.
     */
    performedBy?: { clientId: string };
    /**
     * [ADR-0165 D6] Which credential admitted the decision named by
     * {@link resumedBy}, as the door that admitted it told the owning service
     * ({@link DeciderCredential}). A decision made in a signed-in session or
     * through an action link is a person's, and ends the run's agent chain:
     * the segment it resumes carries no {@link AutomationContext.agentChain},
     * so an agent its writes start begins a new chain. A decision made with
     * an API key keeps the chain, and so does one this member does not name.
     * A decision an OAuth-delegated agent made ({@link onBehalfOf}) keeps it
     * whatever this member says.
     *
     * Server-set: the owning service names it from the door's own mark on the
     * decision request's context, never from a request body. Honoured ONLY
     * together with {@link resumedBy} on a signal that also carries
     * {@link RESUME_AUTHORITY_SERVICE}; a signal built from an HTTP body naming
     * a credential here changes nothing.
     */
    deciderCredential?: DeciderCredential;
    /**
     * [ADR-0165 D6] The credential that admitted a person whose act at the
     * paused step ends the run's agent chain WITHOUT naming a decider: an
     * approver who sends a draft back for revision. A person who sends a
     * draft back may start the agent that wrote it, so a send-back made in a
     * signed-in session or through an action link ends the chain, as a
     * decision does: the segment it resumes carries no
     * {@link AutomationContext.agentChain}, so an agent its writes start
     * begins a new chain. Named with an API key, or not named, the chain is
     * kept.
     *
     * Unlike {@link resumedBy}, it moves nothing else: the segment keeps the
     * identity, grants, delegation and impersonating administrator the run
     * had (a send-back's segment runs as the run's submitter). Read only on a
     * signal that names no {@link resumedBy}; beside a decider,
     * {@link deciderCredential} says whether the chain ends.
     *
     * Server-set: the owning service names it from the door's own mark on
     * the request's context, never from a request body. Honoured ONLY on a
     * signal that also carries {@link RESUME_AUTHORITY_SERVICE}; a signal
     * built from an HTTP body naming a credential here changes nothing.
     */
    chainEndedBy?: DeciderCredential;
    /**
     * [ADR-0090 D10] The delegated decider's scope ceiling: the decision
     * request's `ExecutionContext.permissions`, the permission sets its
     * consented scopes derive. The segment's grants, never widened by a
     * resolution of the person's own. Read only beside {@link onBehalfOf}.
     */
    permissions?: string[];
    /**
     * Set by the service that OWNS the suspension to clear the resume gate on
     * a `resumeAuthority: 'service'` node — or on one that declares no
     * authority, which is gated the same way since #5561 (#3801). See
     * {@link RESUME_AUTHORITY_SERVICE} — unforgeable from an HTTP body, and
     * ignored by that gate on nodes that declare `'any'`.
     */
    [RESUME_AUTHORITY_SERVICE]?: true;
    /**
     * Set by a door that serves a caller: may this caller answer the step with
     * these values? The engine asks it of the step the resume takes, once the
     * step itself takes the {@link variables} and before the pause is consumed,
     * also when the signal carries no value. It refuses by throwing: the error reaches the door
     * as thrown, nothing is applied and the run stays suspended. A run that
     * waits for a run it called is asked nothing; the called run is, at its
     * own step. Nor is a run that only needs to be continued
     * ({@link IAutomationService.isSuspendedRunReadyToContinue}): no step of it
     * takes the signal.
     */
    [RESUME_SUPPLIED_ADMISSION]?: (step: ResumeSuppliedStep) => Promise<void>;
    /**
     * Set by a door that serves a caller: is this caller an operator of runs?
     * The engine asks it only at a step that nobody else may continue yet: a
     * `wait` step of the timer kind before its time. Without it, or when it
     * answers `false`, that resume is refused `'PERMISSION_DENIED'`, nothing is
     * applied and the run stays suspended until the timer wakes it.
     *
     * The door's own operator override answers it (at the resume route, read
     * access to `sys_automation_run`). Code in the host that is itself the
     * operator answers `async () => true`.
     */
    [RESUME_OPERATOR_ADMISSION]?: () => Promise<boolean>;
}

/**
 * [#35928] The input of {@link IAutomationService.listRecordUpdateStarts}: one
 * record of `object` as it stands (`previous`) and as the proposed update
 * would leave it (`record`, the stored fields with the update's fields
 * applied). The caller reads the record; the engine reads nothing.
 *
 * Of the writer it carries the user id, tenant and time zone only. A live save also
 * binds the writer's positions, request params and expand into the run, so a
 * start condition reading those is judged here without them, and the preview
 * can differ from the save in either direction.
 */
export interface RecordUpdateStartsInput {
    /** Machine name of the record's object. */
    object: string;
    /** The record as the proposed update would leave it. */
    record: Record<string, unknown>;
    /** The record as it stands before the update. */
    previous: Record<string, unknown>;
    /**
     * The user who would write the update — `current_user` in a start
     * condition, as the record-change trigger forwards the writer on a live
     * save. Absent, `current_user` is `null`.
     */
    userId?: string;
    /** The writer's active organization, as the trigger forwards it (`current_user.organizationId`). */
    tenantId?: string;
    /**
     * The writer's time zone, whose calendar `today()` in a start condition
     * reads: the request's resolved zone, which is the one a live save's run
     * gets (see {@link AutomationContext.timezone}). Absent is UTC.
     */
    timezone?: string;
}

/**
 * One flow's deployment + trigger-binding state, as
 * {@link IAutomationService.getFlowRuntimeStates} reports it (#4127).
 */
export interface FlowRuntimeState {
    /** Flow name (snake_case) — the key {@link IAutomationService.execute} takes. */
    name: string;
    /**
     * [ADR-0150 D4] The package whose flow this row reads: the package of the
     * engine slot `(packageId, name)` the row is one of, absent for a flow no
     * package holds. The engine holds one slot per package and name, and a
     * name two packages hold reads as two rows of that `name`, so this is the
     * member that tells them apart: `(packageId, name)` names exactly one row.
     * A reader that means one package's flow of such a name picks its row by
     * both, ⛔ never by `name` alone (that row may be the other holder's).
     * The spelling is the slot's own (`FlowSlot.packageId`, the activation
     * ledger row's `packageId`).
     */
    packageId?: string;
    /** Whether the flow is enabled; a disabled flow stays registered and never runs. */
    enabled: boolean;
    /**
     * Whether a trigger is actually wired to this flow. `false` for a flow with
     * no declared trigger (manual / screen flows) AND for one whose declared
     * trigger type has no registered trigger — `triggerType` distinguishes the
     * two, and on an enabled, triggered row {@link FlowRuntimeState.unboundCause}
     * names which unbound cause applies.
     */
    bound: boolean;
    /** Persisted deployment status, when the flow carries one. */
    status?: string;
    /** Declared trigger type, when the flow declares one. */
    triggerType?: string;
    /** Object the trigger binds to, for object-bound trigger types. */
    object?: string;
    /**
     * WHY this flow is not armed, in one sentence — present only on a row that
     * is `enabled`, `bound: false` and declares a trigger, absent on every
     * other row. `bound: false` alone cannot be read as a defect: the states
     * behind it have different owners and different remedies, and this is the
     * field that tells them apart on the wire.
     *
     * [#17396 ruling G item 6] A flow left unarmed because package-authored
     * scheduled work is switched OFF carries a DISTINCT sentence — the
     * policy's reason, `scheduledWorkDisabledReason(policy)`
     * (`@objectstack/types`). [#21110] That is the host's `hostDisabledReason`
     * when a host-injected per-kernel `ScheduledWorkPolicy` carries one, else
     * `SCHEDULED_WORK_DISABLED_REASON`, which names the deployment switch and
     * its remedy — and ⛔ never reads as "binding
     * failed": a binding failure is a defect with an engineering remedy, while
     * this is a deployment policy with an operator one, and the two send the
     * reader to different places. Before this field existed the two reached
     * Studio as the same `enabled: true, bound: false` row (#18235).
     *
     * ⛔ Not a new vocabulary: the producer answers the same sentence the
     * engine's `getTriggerBindingAudit()` reports for the same flow — one
     * computation, two doors — so the status door and the boot-time audit
     * cannot drift. The policy sentence is read from the RECORDED refusal, ⛔
     * never re-derived from a live environment read: the status door is called
     * long after the bind, so an environment that moved in between would
     * otherwise report a binding failure for a trigger that was never called.
     *
     * A free-form sentence, deliberately — the shape the two surfaces that
     * already carry this reason use. Consumers RENDER it; ⛔ do not parse it.
     * A consumer that must CLASSIFY the row (style a policy row apart from a
     * defect) reads {@link FlowRuntimeState.unboundCause}, which rides beside
     * this sentence on exactly the same rows.
     */
    reason?: string;
    /**
     * WHICH cause {@link FlowRuntimeState.reason} describes, as a closed
     * machine value — one of {@link FLOW_UNBOUND_CAUSES}. Present exactly on
     * the rows that carry `reason`, absent on every other row (bound,
     * disabled, or declaring no trigger), so a consumer classifies without
     * parsing the sentence and renders the sentence without branching on it.
     */
    unboundCause?: FlowUnboundCause;
}

/**
 * Every distinct cause the automation engine reports for an ENABLED,
 * trigger-declaring flow that is `bound: false` — one value per cause the
 * producer actually composes, each with its own owner and remedy, so a value
 * is never a catch-all:
 *
 * - `deployment_policy` — package-authored scheduled work is switched off on
 *   this deployment (the `ScheduledWorkPolicy` refusal, read from the
 *   recorded refusal). Operator remedy: the deployment switch or the host.
 *   ⛔ Not a defect.
 * - `disabled_subflow` — the arming gate declined the flow because a packaged
 *   subflow it calls is disabled (ADR-0126 §7.3). Admin remedy: enable the
 *   subflow, and the caller arms.
 * - `notice_after_suspending_subflow` — the arming gate declined the flow
 *   because a `save_notice` of it runs after a `subflow` / `map` node whose
 *   child flow can suspend (#28840): resumed after the write answered, the
 *   notice would be refused by name and strand the run. Author remedy: move the
 *   `save_notice` ahead of that node or use a `notify` node, or republish the
 *   child without a node that suspends, and the flow arms.
 * - `suspending_subflow_in_region` — the arming gate declined the flow because
 *   a `subflow` / `map` node inside one of its region bodies (a `loop` body, a
 *   `parallel` branch, a `try_catch` slot) calls a child flow that can suspend
 *   (#28897): a region body cannot carry a durable pause, so the run would fail
 *   at the region boundary the first time that child suspends. Author remedy:
 *   move the call onto the top-level graph, or republish the child without a
 *   node that suspends, and the flow arms.
 * - `suspending_subflow_on_branch` — the arming gate declined the flow because,
 *   on its top-level graph or that of any flow its top-level calls reach (at
 *   any depth; the reason names that flow and the calls that lead there), a
 *   `subflow` / `map` node whose child flow can suspend sits on a branch that
 *   loses work when it parks (#38876): two
 *   branches of one fan-out (a node's unconditional out-edges, which run
 *   together) each reach a node that parks the run, one of them such a call;
 *   or a conditioned or `isDefault` branch reaches such a call while the same
 *   traversal still has an edge to take after it. A run parks at one place and
 *   resumes from it, never back at the node that branched, so the run would be
 *   failed by the engine's branch refusal the first time that child suspends,
 *   after its request opened. The same traversal the flow parse refuses for the
 *   node types that always park (`flow-concurrent-pause.ts`), judged with the
 *   child in hand. Author remedy: chain the call and the other pausing step
 *   onto one branch, or make the call's branch the last one its node takes,
 *   or route alternatives through a `decision`; for a `decision` that declares
 *   conditions but no fallback edge (its branches run together only on a run
 *   matching none of them), mark one branch edge `isDefault: true`; or
 *   republish the child without a node that suspends, and the flow arms.
 * - `retried_callout_in_subflow` — the arming gate declined the flow because it
 *   runs after a record change and a `subflow` / `map` node of it reaches a
 *   child flow holding an inline outbound call (`http` without `durable: true`,
 *   or `connector_action`) that something on the call chain retries: the save
 *   waits for the run and the run for its child, so a failing call would hold
 *   the user's save through every attempt and backoff delay. Author remedy:
 *   make the child's `http` node durable, or remove the retry, and the flow
 *   arms.
 * - `missing_trigger` — no trigger of the declared type is registered on this
 *   kernel. Author remedy: depend on the trigger package
 *   (`requires: ['triggers']`).
 * - `binding_failure` — the trigger is registered but binding the flow to it
 *   failed. Engineering remedy: the earlier boot warnings name the error.
 */
export const FLOW_UNBOUND_CAUSES = [
    'deployment_policy',
    'disabled_subflow',
    'notice_after_suspending_subflow',
    'suspending_subflow_in_region',
    'suspending_subflow_on_branch',
    'retried_callout_in_subflow',
    'missing_trigger',
    'binding_failure',
] as const;

/** Why an enabled, triggered flow is not armed — derived from {@link FLOW_UNBOUND_CAUSES}. */
export type FlowUnboundCause = (typeof FLOW_UNBOUND_CAUSES)[number];

/**
 * One window of execution runs, plus the truncation fact the window alone
 * cannot carry (#19543).
 *
 * Unlike a cursor-paged list shape, and deliberately: there is ⛔ NO
 * `nextCursor` here.
 * Nothing on this door has ever minted a continuation token, the request half
 * that would have spent one is a retired key, and a `nextCursor` no caller can
 * send back is the same declared-and-unusable shape #19543 exists to close.
 * `hasMore` is actionable without one — the caller widens `limit`, which this
 * door does read, up to its declared maximum of 100.
 */
export interface RunListResult {
    /** The runs this response carries — at most the requested `limit`. */
    runs: ExecutionLog[];
    /**
     * Whether more runs matched the request than {@link RunListResult.runs}
     * carries. ⛔ Never a hard-coded constant: an implementation establishes
     * it by over-reading its sources, because `runs.length === limit` cannot
     * tell a flow with exactly `limit` runs from one with far more.
     *
     * ⚠️ **Qualified under a status filter.** An implementation may take its
     * window BEFORE narrowing by `status` — the reference one does, because
     * its durable history source has no status slot — in which case `false`
     * means "no further match inside the window that was scanned", ⛔ not "no
     * further match exists". Unfiltered, it is exact. Read it as a floor on
     * what a wider `limit` would reveal, never as a count of the whole set.
     */
    hasMore: boolean;
}

/** A pull that started: every check ahead of the first read passed, and it now runs in the background. */
export interface SyncRunStarted {
    /** The pull's `sys_sync_run` row: its status, its counts and, when it failed, why. */
    runId: string;
}

/** What {@link IAutomationService.trialConnectorSource} is asked: the door's request, and for whom. */
export interface ConnectorSourceTrialInput extends Omit<ConnectorSourceTrialRequestParsed, 'package'> {
    /** The package the mapping would belong to; `null` for the environment. */
    callerPackageId: string | null;
    /** The organization whose connection the connector uses. */
    organizationId: string;
    /** Who asked: named in the log line, and holds at most one waiting test per connector. */
    requestedBy: string;
}

/** Whether this deployment runs package-authored work on a schedule. */
export interface ScheduledWorkState {
    enabled: boolean;
    /** Why not, in one sentence for the operator; absent when it does. Consumers render it and never parse it. */
    reason?: string;
    /**
     * `true` when the HOST turned scheduled work off for this kernel, for a
     * reason of its own (a plan, say), and not the deployment's own switch.
     * Then nobody starts a pull job by hand either; `reason` is the host's.
     */
    hostDisabled?: true;
}

/**
 * [ADR-0153 D4] What {@link IAutomationService.purgeSyncedRows} is asked to
 * remove: the rows one mapping wrote into one `synced` object, in one
 * organization. `mapping` with exactly one of `package` and `withoutPackage`, or
 * `withoutSource` alone.
 *
 * The rows are addressed by the `_sync_source` and `_sync_source_package`
 * values they carry, not by the mapping's definition, so the rows of an uninstalled package's mapping can be
 * removed too.
 *
 * The caller judges the grant (`setup.write`); the service removes as the
 * system. `organizationId` is the requester's current organization, never a
 * value the request's body carried.
 */
export interface SyncPurgeRequest {
    /** The `synced` object. */
    object: string;
    /** The mapping's name (`_sync_source`); absent beside `withoutSource`. */
    mapping?: string;
    /** The package that holds the mapping, or `_env` for one the environment holds (`_sync_source_package`). */
    package?: string;
    /**
     * Every row of the name with no package, whichever package's mapping wrote
     * it. Only rows last written before `_sync_source_package` existed have none.
     */
    withoutPackage?: true;
    /**
     * Every row that names no mapping (`_sync_source` empty), so belongs to
     * none: pulled before rows were stamped, or created by a system-context
     * write that is no pull. The second kind does not come back with a pull.
     */
    withoutSource?: true;
    /** The organization whose rows are removed; absent is refused. */
    organizationId?: string;
    /** Who asked, for the record. It grants nothing. */
    userId?: string;
}

/** A job that pulls the purged mapping, and so fills the object again at its next run. */
export interface SyncPurgeJob {
    name: string;
    /** The package that declares the job; absent for one no package declares. */
    packageId?: string;
}

/** A job that writes the same records as the purged mapping, through another one. */
export interface SyncPurgeSharingJob extends SyncPurgeJob {
    /** The mapping it pulls. */
    mapping: string;
    /** The package that holds that mapping; absent for one the environment holds. */
    mappingPackage?: string;
}

/** A purge that started: nothing refused it, and it now removes the rows in the background. */
export interface SyncPurgeStarted {
    /** The purge's `sys_sync_run` row: its status, `purged_count` and, when it stopped, why. */
    runId: string;
    object: string;
    /** The mapping purged; `null` for the rows with no source. */
    mapping: string | null;
    /** Its holder as asked for: a package id, or `_env`; `null` for the rows with no package or no source. */
    package: string | null;
    /** Rows found to remove. */
    rows: number;
    /**
     * Rows that stay: they name the mapping but no package, and no run record
     * says which one wrote them. `withoutPackage` removes them.
     */
    left: number;
    /** Rows of the object that stay because they name no mapping. `withoutSource` removes them; 0 when it was asked for. */
    withoutSource: number;
    jobs: SyncPurgeJob[];
    /**
     * [ADR-0153 D3] The enabled jobs that write the same records through
     * another mapping. Records of theirs can be among the removed rows, and
     * their next pull, which reads from the start, brings back those its
     * source still sends.
     * Absent when there is none, and when no row is removed.
     */
    sharedWith?: SyncPurgeSharingJob[];
}

/**
 * What {@link IAutomationService.pullConnectorSource} is asked to pull: one
 * `mapping` by name, under the caller's execution context.
 *
 * The caller is a job (`JobSchema.pull`): the job binder builds the context
 * from the job's declared `organization` — `{ isSystem: true, tenantId }`, or
 * `{ isSystem: true }` where it declares none — so the pull's target read and
 * its writes carry the organization the job runs as (ruling Q2-O1 on the
 * connector-sync card).
 */
export interface ConnectorSourcePullRequest {
    /** Name of the `mapping` whose source (`connectorSource` or `datasourceSource`) is pulled. */
    mapping: string;
    /** The execution context the target read and the writes run under. */
    context?: ExecutionContext;
    /** The environment the mapping and the target are read in, when the caller is environment-scoped. */
    environmentId?: string;
    /**
     * The package the caller belongs to, so `mapping` is read by
     * `(package, name)` (ADR-0150 D3). For a job's pull it is the package
     * that declares the job; a top-level job no package body of its artifact
     * declares belongs to no package and sends none. ⛔ Not inferred to answer that package's own
     * mapping: in an artifact of several packages the job binder finds the
     * mapping in any package body, so the name may resolve through the
     * closure, or be refused as outside it.
     *
     * - A package id: the name resolves from that package — its own mapping,
     *   else the unique holder in its declared dependency closure plus `sys`.
     *   A name nothing in the environment holds is not found. A name held
     *   twice in that reach, held only by a package outside it, or held only
     *   by an environment-authored item (ADR-0150 D3 (a)) is a refusal naming
     *   every candidate. A disabled package's mapping, when it is the one the
     *   name reaches, is not found, as every read of it answers.
     * - Absent (omitted, `null` or `''`): the read is by no package — the
     *   environment's own mapping, else the one package that holds the name;
     *   a name two packages hold is a refusal naming both (ADR-0150 D3).
     *
     * The spelling and value type are the ownership-queue reads' caller
     * package (`OwnershipQueueCallerPackage`). Optional, so an implementation
     * written before it still satisfies the contract; such an implementation
     * reads by no package whatever the caller sends.
     */
    callerPackageId?: string | null;
    /**
     * The job run that drove this pull (ADR-0153 D7): the `runId` the job
     * service handed the job's handler (`JobHandler`), on the shipped adapters
     * the `sys_job_run` id of this attempt. The pull's run record keeps it, as
     * text, so a job-run retention sweep never reaches the pull's history.
     * Absent for a pull no job drove, or a job service that wrote no run row.
     */
    jobRunId?: string;
    /**
     * Why the job run that drove this pull started (ADR-0153 D7): `schedule`
     * or `manual`, as the job service handed it to the handler. Absent for a
     * pull no job drove, or a job service that sends none.
     */
    trigger?: JobRunTrigger;
}

/**
 * The import runner's tallies for the rows one pull wrote — the counters of
 * the runner's own run summary, which carries more (per-row results); this is
 * the part a caller of the contract may read.
 */
export interface ConnectorSourcePullSummary {
    /** Rows handed to the runner. */
    total: number;
    /** Rows the runner reached. */
    processed: number;
    created: number;
    updated: number;
    skipped: number;
    /** Rows the runner REFUSED (a row verdict, not a refused pull). */
    errors: number;
    /** Rows written (`created + updated`). */
    ok: number;
    cancelled: boolean;
}

/**
 * What one {@link IAutomationService.pullConnectorSource} call did. A refused
 * pull never answers this: it rejects, before anything is written or part-way
 * through its read. A datasource pull keeps the windows it read to their end and
 * the position it committed; a connector pull keeps the rows of the pages it
 * wrote and commits no position.
 *
 * [ADR-0153 D1] A mapping pulls from one of two sources, `connectorSource` or
 * `datasourceSource`, and the answer says which: `source` is the discriminator.
 * The connector arm leaves it optional, so an implementation written before
 * the datasource source answers the connector arm unchanged; read an absent
 * `source` as `'connector'`. Narrow on `source === 'datasource'` before reading
 * either arm's own fields.
 */
export type ConnectorSourcePullResult = ConnectorSourcePullConnectorResult | ConnectorSourcePullDatasourceResult;

/** The fields both arms of {@link ConnectorSourcePullResult} carry. */
export interface ConnectorSourcePullResultBase {
    mapping: string;
    targetObject: string;
    /** Records the source answered: every page's, or every window's. */
    pulled: number;
    summary: ConnectorSourcePullSummary;
    /**
     * [ADR-0153 D2] Rows an EARLIER pull of the mapping refused that no pull
     * has written since: the source is not asked for them again until they
     * change or a full pull runs, so the run is `degraded` whatever `summary`
     * says. `atLeast` when `rows` is a floor. Absent when none are left, and
     * from an implementation that does not keep them.
     */
    openRefused?: { rows: number; atLeast: boolean };
    /**
     * [ADR-0153 D7] Why the run ended `degraded`, in one sentence for an
     * operator: rows refused, refused rows still not written, or a source whose
     * answer held no next-page marker, which may have more records than were
     * read. Present exactly when the run is `degraded`, so a caller that records
     * the outcome (a job run) reads it here and never derives it from the
     * counts. Consumers render it and never parse it. Absent on a `completed`
     * run, and from an implementation written before it: only then do
     * `summary.errors` and `openRefused` say it.
     */
    degradedReason?: string;
    /**
     * [ADR-0153 D7] The pull's `sys_sync_run` row, so a job run can name it.
     * Absent from an implementation that keeps no run record.
     */
    syncRunId?: string;
}

/** A pull of a `connectorSource`: one declared `rest` / `openapi` connector action. */
export interface ConnectorSourcePullConnectorResult extends ConnectorSourcePullResultBase {
    /** Absent on an implementation written before the datasource source; reads as `'connector'`. */
    source?: 'connector';
    connector: string;
    action: string;
    /**
     * The incremental half, when the mapping's `connectorSource.watermark` is
     * declared: `from` is the starting point sent as `query[param]` (the
     * position the latest committed pull of the mapping stored: the highest
     * value it wrote to `target`, or on a date or datetime target the start of
     * its read when that is earlier), less the stretch the mapping reads again
     * (`rereadSeconds` / `rereadAmount`), `undefined` when none is stored.
     */
    watermark?: { field: string; target: string; param: string; from: unknown };
}

/**
 * [ADR-0153 D1, D2] A pull of a `datasourceSource`: the federated object it
 * names, read in windows cut on `watermark.field`.
 */
export interface ConnectorSourcePullDatasourceResult extends ConnectorSourcePullResultBase {
    source: 'datasource';
    /** The federated object the rows were read from (`datasourceSource.object`). */
    object: string;
    /** The datasource that object lives on. */
    datasource: string;
    /**
     * Which read path the datasource's driver took (ADR-0153 D1): `builtin` —
     * windows read whole, paged by the source key; `floored` — a plugin
     * driver read through the engine's floor, windows halved over its row cap.
     */
    readPath: 'builtin' | 'floored';
    /**
     * The window field, the position the read started from, and the position
     * this run committed at a window's end (absent when the run wrote no row,
     * or reached no position at or above the one it resumed from), each in the
     * field's storage form: an ISO date-time, an ISO date or an integer.
     */
    watermark: { field: string; from: string | number; committed?: string | number };
}

/**
 * One declarative connector `credentialRef` (ADR-0097 §3) as the credential
 * door reports it (#27237, ruling A on #27230): where it resolves from and
 * whether it is set — ⛔ never its value, which no read of this door returns.
 *
 * The chain is env → the `sys_connector_credential` row an administrator set →
 * the host's injected resolver. An environment variable of the same name wins when
 * the operator lists it, so such a reference reports `source: 'env'` and `writable: false`. Under a
 * walled tenancy posture (`group` / `isolated`) the stored arm is not read, and
 * nothing is `writable`.
 */
export interface ConnectorCredentialRef {
    /** The reference, exactly as an instance's `auth.credentialRef` names it. */
    ref: string;
    /**
     * `set` — a source answers for it; `missing` — none does, and every
     * instance naming it is registered degraded; `rejected` — an upstream
     * refused the value `source` answers with, and no provider has proved it
     * since. A stored value stays `rejected` across a restart until a provider
     * proves it while materializing or it is set again; a call answered `2xx`
     * does not clear it, since the endpoint may not check the credential.
     */
    status: 'set' | 'missing' | 'rejected';
    /** Which arm of the chain answers: `env`, `object` (the stored row) or `vault` (the host's resolver); `null` when missing. */
    source: 'env' | 'object' | 'vault' | null;
    /**
     * Whether the credential door may write it — `false` while an environment
     * variable of the same name supplies it, and under a walled tenancy posture.
     */
    writable: boolean;
    /** Whether an installed package still declares it. A stored row nothing declares is listed so it can be cleared. */
    declared: boolean;
    /** The declarative connector instances naming it, with their registry state when registered. */
    connectors: Array<{
        name: string;
        packageId?: string;
        state?: ConnectorState;
        degradedReason?: string;
    }>;
    /** The upstream's message when `status` is `rejected`. Never the value. */
    statusReason?: string;
    /**
     * When the stored value was last set through the credential door, and by
     * whom. A status change (`rejected`, verified) moves neither.
     */
    updatedAt?: string;
    updatedBy?: string;
    /**
     * When the stored value was last seen working: a provider proved it while
     * materializing, or, while `status` is `set`, a call with it was answered
     * `2xx`. Cleared when the value is set again.
     */
    lastVerifiedAt?: string;
}

/** What {@link IAutomationService.setConnectorCredential} is asked to store. */
export interface ConnectorCredentialSetRequest {
    /** A reference an installed package declares. */
    ref: string;
    /** The credential. Encrypted on write; never returned. */
    value: string;
    /** The caller — its user id stamps the row's audit columns. */
    context?: ExecutionContext;
}

/** What {@link IAutomationService.clearConnectorCredential} is asked to remove. */
export interface ConnectorCredentialClearRequest {
    ref: string;
    context?: ExecutionContext;
}

/**
 * ADR-0143 D3 / D5 — the connection of an `authorization_code` connector
 * instance in the caller's organization, as the connection door answers it.
 * ⛔ Never a token: the refresh token is a `secret` column the door never
 * reads, and the access token is never stored at all.
 */
export interface ConnectorConnectionState {
    /** The connector instance. */
    connector: string;
    /** The organization the connection belongs to (ADR-0143 Q1 = A). */
    organizationId: string;
    /**
     * `not_connected` — no administrator connected it here yet (the instance
     * dispatches nothing for this organization); `connected`; or
     * `reconnect_required` — the grant stopped working: the authorization
     * server refused it on refresh, the connection keeps nothing to renew an
     * access token it has to renew with (no refresh token was issued, or no
     * client to refresh with), or the upstream refused the connection's token
     * while an `mcp` instance discovered its tools. `statusReason` says which.
     */
    status: 'not_connected' | 'connected' | 'reconnect_required';
    /** Why the grant stopped working, when `status` is `reconnect_required`. */
    statusReason?: string;
    /** The scopes the authorization server granted, space-separated. */
    scopes?: string;
    /** When the last access token obtained for this connection expires. */
    expiresAt?: string;
    /** When it was last connected, and by whom. */
    connectedAt?: string;
    connectedBy?: string;
    /**
     * ADR-0143 D2.1 (2026-11-02 amendment) — the OAuth client the
     * administrator entered on this connection, for an instance that declares
     * `clientSource: 'installer'`: its id, and whether a client secret is kept
     * with it. ⛔ Never the secret itself, which stays encrypted in the
     * connection record. Absent for an instance whose client is declared or
     * registered dynamically.
     */
    client?: {
        source: 'installer';
        clientId: string;
        hasSecret: boolean;
    };
    /**
     * ADR-0143 D5 — the redirect URI this deployment's connect names: the
     * absolute URL of `GET /api/v1/automation/connectors/oauth/callback` that
     * the administrator registers with the vendor's OAuth client, answered so
     * the Connect step can show it before any client is entered (ADR-0143 D2.1,
     * `clientSource: 'installer'`). Derived by the server and fixed per
     * deployment, never taken from a request: the automation plugin's
     * `connectorOAuthRedirectUri` option, else that path under `OS_AUTH_URL`,
     * else under `OS_BASE_URL`.
     *
     * Present on {@link IAutomationService.getConnectorConnection}'s answer
     * whenever the server can derive it, whatever `status` says. Absent when
     * the deployment has no base to derive it from — a connect is then refused
     * `503` — and ⛔ never guessed from the request's origin. Only an
     * `authorization_code` instance has a connection, so no other grant ever
     * carries it. Read-only: no connection request takes it. Its producer is
     * `@objectstack/service-automation`: `AutomationServicePlugin.getConnectorConnection`
     * (`packages/services/service-automation/src/plugin.ts`) sets it whenever
     * the derivation has a base, and it is absent otherwise.
     */
    redirectUri?: string;
}

/** What {@link IAutomationService.getConnectorConnection} and its revoke / begin siblings are asked about. */
export interface ConnectorConnectionRequest {
    /** The declarative connector instance, by name. */
    connector: string;
    /**
     * ADR-0150 D9 (#31699) — the package whose instance of `connector` is
     * meant, when two packages of different namespaces each declare one of the
     * name. The namespace-addressed connection door
     * (`/automation/connectors/:ns/:name/connection`) fills it from the address;
     * left out, the bare name must resolve to one instance or the call is
     * refused `409` (ambiguity is reported, never guessed). A connect that
     * already recorded a connection keeps that connection's package.
     */
    package?: string;
    /** The caller — its organization selects the connection, its user stamps the row. */
    context?: ExecutionContext;
    /**
     * ADR-0143 D2.1 (2026-11-02 amendment) — the OAuth client the
     * administrator registered with the vendor against this deployment's
     * redirect URI, for an instance that declares `clientSource: 'installer'`.
     * Read by {@link IAutomationService.beginConnectorConnection} only, which
     * requires it for such an instance and refuses it for any other (`400
     * VALIDATION_ERROR`); the read and revoke members refuse it. The secret,
     * when the vendor issued one, is kept encrypted in the connection record
     * and never answered back.
     */
    client?: {
        clientId: string;
        clientSecret?: string;
    };
}

/** What {@link IAutomationService.beginConnectorConnection} answers: where to send the administrator's browser. */
export interface ConnectorConnectionBegin {
    connector: string;
    organizationId: string;
    /** The vendor's authorization URL, carrying `state` and the `S256` PKCE challenge. */
    authorizationUrl: string;
    /** When the begun connect stops being completable. */
    expiresAt: string;
}

/** The redirect's closed query set (RFC 6749 §4.1.2, RFC 9207), as the callback door hands it over. */
export interface ConnectorConnectionCallbackQuery {
    code?: string;
    state?: string;
    error?: string;
    error_description?: string;
    error_uri?: string;
    iss?: string;
}

/** What {@link IAutomationService.completeConnectorConnection} is asked to finish. */
export interface ConnectorConnectionCallbackRequest {
    query: ConnectorConnectionCallbackQuery;
    /** The caller — it must be the user and organization that began the connect. */
    context?: ExecutionContext;
}

/**
 * What {@link IAutomationService.dryRun} is asked to run the definition
 * against (#33757): the acting user, and the start a trigger would hand the
 * run. The start keys are {@link AutomationContext}'s own, read as
 * {@link IAutomationService.execute} reads them.
 *
 * ⛔ No grants: no positions, permission sets, posture or email. The engine
 * resolves the named user's own, so a caller cannot run a dry run with grants
 * the user does not hold.
 */
export interface FlowDryRunOptions extends Pick<AutomationContext, 'record' | 'previous' | 'object' | 'event' | 'params' | 'locale'> {
    /**
     * The acting user, a `sys_user` id. Required: a dry run always acts as a
     * named user, so it never meets `AUTOMATION_UNSCOPED_RUN_DATA_ACCESS`.
     */
    userId: string;
    /**
     * The organization the run is in, read as {@link AutomationContext.tenantId}.
     * It must be an organization the named user is a member of; any other is
     * refused before any node runs (`status: 'refused'`,
     * `PERMISSION_DENIED`). That refusal is the dry run's own: a live run's
     * setup refuses no organization, it only resolves none of the user's
     * grants there. Absent, the run is in no organization, as a by-name start
     * that carries none.
     */
    tenantId?: string;
}

/**
 * The overall answer of {@link IAutomationService.dryRun}.
 *
 *  - `'completed'`: the run reached an `end` node. An `end` node declaring
 *    `outcome: 'refused'` completes too; its step carries the rendered
 *    `refusalMessage`.
 *  - `'condition_not_met'`: the start node's `condition` did not hold for the
 *    supplied `record` / `previous`, so no node ran and there are no steps.
 *    It mirrors the live run's skip exit (`execute` answers
 *    `output: { skipped: true, reason: 'condition_not_met' }`); the result
 *    carries the condition in {@link FlowDryRunResult.startCondition}.
 *  - `'stopped'`: the run reached a node it does not go past (see
 *    {@link FlowDryRunStopStep}); that node is the last step.
 *  - `'failed'`: the dry run could not continue past a step, or could not
 *    evaluate the start condition. A node failed, or met a refusal, that no
 *    `fault` edge or `try_catch` region contains; that node is the last
 *    step. It is the dry run's own answer, not a prediction: a dry run can
 *    fail where the live run would not (a later node reads an outbound
 *    node's output, which a dry run leaves unset; a `runAs: 'system'` draft,
 *    which a dry run never elevates, meets a refusal; a filtered read misses
 *    a simulated write), and pass where the live run would fail (a
 *    validation rule, a uniqueness constraint, a required field, or any
 *    refusal a dry run does not judge).
 *    A start node whose `condition` throws when it is evaluated against the
 *    supplied `record` / `previous` fails before any node runs: there are no
 *    steps, and {@link FlowDryRunResult.startCondition} carries the condition
 *    and the fault. On the default error strategy this one follows the live
 *    run, whose `execute` answers the same throw `status: 'failed'`. Under
 *    `errorHandling.strategy: 'retry'` it is the dry run's own answer, not a
 *    prediction: the live run hands the throw to `retryExecution`, whose
 *    attempts (`executeWithoutRetry`) do not evaluate the start condition and
 *    run the nodes (#33935, the engine card; this clause goes when it lands).
 *  - `'refused'`: the run never started (see {@link FlowDryRunResult.refusal}).
 *    ⛔ Not {@link AutomationResult.status}'s `'refused'`, which is an `end`
 *    node's outcome; here that case is `'completed'`.
 */
export type FlowDryRunStatus = 'completed' | 'condition_not_met' | 'stopped' | 'failed' | 'refused';

/**
 * Why a dry run never started: existing {@link AutomationResult.code} members
 * only, each with the meaning it has there. ⛔ No new code is minted for a dry
 * run. (`FLOW_NO_START_NODE` is not among them: a definition with no `start`
 * node is one {@link IAutomationService.registerFlow} refuses, so a dry run
 * throws for it before it could answer.)
 */
export type FlowDryRunRefusalCode = Extract<NonNullable<AutomationResult['code']>, 'PERMISSION_DENIED' | 'FLOW_INPUT_SCHEMA_INVALID'>;

/** What every step of a dry run reports. */
export interface FlowDryRunStepBase {
    /** The node's id in the definition. */
    nodeId: string;
    /** The node's `type` as the definition declares it. */
    nodeType: string;
    /**
     * A refusal this node met, as a failed live run reports it
     * ({@link AutomationResult.innerRefusal}): a read refused in the named
     * user's scope, for example. Absent when the node met none.
     */
    refusal?: FlowInnerRefusal;
    /** The node's failure text when it failed for a reason other than a refusal. */
    error?: string;
}

/**
 * A node that only routes the run: `start`, `end`, `loop`, `parallel` and
 * `try_catch`.
 */
export interface FlowDryRunRouteStep extends FlowDryRunStepBase {
    kind: 'route';
    /** An `end` node declaring `outcome: 'refused'`: its message, rendered. */
    refusalMessage?: string;
}

/** An `assignment` node: the variables it set, with the values it computed. */
export interface FlowDryRunAssignmentStep extends FlowDryRunStepBase {
    kind: 'assignment';
    values: Record<string, unknown>;
}

/** A `decision` node: which way the run went, and why. */
export interface FlowDryRunDecisionStep extends FlowDryRunStepBase {
    kind: 'decision';
    /**
     * The branch label: the `label` of the first `config.conditions` entry that
     * held, or `'default'` when none held. Absent on a decision that declares
     * no conditions, whose out-edges carry the branching.
     */
    branch?: string;
    /**
     * Why: every authored expression that held, in declaration order. One for
     * a `config.conditions` entry or an exclusive decision's out-edge; one per
     * branch taken for `mode: 'inclusive'`. Empty when the run took the
     * default branch because none held.
     */
    expressions: string[];
    /** The ids of the nodes the run went on to; more than one only for `mode: 'inclusive'`. */
    next: string[];
}

/** A `get_record` node: the rows it read, in the named user's scope. */
export interface FlowDryRunReadStep extends FlowDryRunStepBase {
    kind: 'read';
    object: string;
    /** The ids of the rows the read answered, placeholder ids included. */
    recordIds: string[];
}

/**
 * Whether the named user may make a simulated write, as far as a dry run can
 * judge it without writing.
 *
 *  - `'allowed'` / `'refused'`: an insert or an update, answered by the
 *    object-level write check (`canWriteObject`, insert or update) for the
 *    named user. `'allowed'` says that check admits the write, never that the
 *    write would succeed.
 *  - `'not_judged'`: every delete (the check has no delete arm), and every
 *    write when no object-level check is installed. `canWriteObject` is an
 *    optional member of `ISecurityService`, so a kernel with no `security`
 *    service has none, and neither has one whose service omits it. ⛔
 *    `'not_judged'` never means allowed.
 *
 * Never reported, for any operation, whatever the answer: the refusals that
 * check does not judge, which are row-level and post-image rules (the RLS
 * `using` pre-image and `check` post-image), controlled-by-parent, the tenant
 * post-image, provenance gates and the `owner_id` forge.
 */
export type FlowDryRunWritePermission = 'allowed' | 'refused' | 'not_judged';

/**
 * A `create_record`, `update_record` or `delete_record` node: the write it
 * would make. ⛔ Nothing was written.
 */
export interface FlowDryRunWriteStep extends FlowDryRunStepBase {
    kind: 'write';
    operation: 'create' | 'update' | 'delete';
    object: string;
    /**
     * The rows the write targets. For an update or a delete, the live rows (or
     * placeholder ids) it would change, as the named user's scope reads them.
     * For a create, the one placeholder id the run binds to the new row, or
     * for a `create_record` with a `collection` one per item, in item order.
     */
    recordIds: string[];
    /**
     * The field values as the node computed them; absent for a delete, and for
     * a `create_record` with a `collection`, whose values are in {@link rows}.
     */
    values?: Record<string, unknown>;
    /**
     * A `create_record` with a `collection`: the field values of each record,
     * in the order of `recordIds`, the first 200. Absent on every other write.
     */
    rows?: Record<string, unknown>[];
    /** `true` when the step makes more records than `rows` shows. */
    rowsTruncated?: true;
    /** The named user's permission for this write, as far as a dry run judges it. */
    permission: FlowDryRunWritePermission;
}

/**
 * A node with an effect outside the data: `notify`, `http`,
 * `connector_action`, `script`, `save_notice` and the approvals plugin's
 * `approval_reassign`. ⛔ Nothing was sent, called or moved.
 */
export interface FlowDryRunOutboundStep extends FlowDryRunStepBase {
    kind: 'outbound';
    /**
     * What the node would send, as it computed it: the message, the request,
     * the connector input, (`script`) the function name and its inputs, or
     * (`approval_reassign`) the step's keys, evaluated. A `from` left out stays out.
     */
    payload: unknown;
}

/**
 * The node the run stopped at. Always the last step, and only on a
 * `'stopped'` result.
 */
export interface FlowDryRunStopStep extends FlowDryRunStepBase {
    kind: 'stop';
    /**
     * What the node would do that a dry run does not:
     *  - `'approval'`: ask people to decide (the approvals plugin's `approval`
     *    and `approval_revise` nodes);
     *  - `'wait'`: wait for a timer or a signal (`wait`);
     *  - `'screen'`: ask the person for input (`screen`);
     *  - `'starts_flow'`: start another flow (`subflow`, `map`);
     *  - `'suspends'`: suspend the run for another reason (any other node type
     *    whose descriptor declares `supportsPause: true`);
     *  - `'not_simulated'`: something a dry run cannot know (a node type
     *    outside every class this contract names).
     */
    reason: 'approval' | 'wait' | 'screen' | 'starts_flow' | 'suspends' | 'not_simulated';
    /** An approval node: the ids of the users it would ask, when the run can resolve them. */
    approvers?: string[];
    /** A `wait` node: what would resume it, from its `waitEventConfig`. */
    wait?: { eventType: string; timerDuration?: string; signalName?: string };
    /** A `screen` node: the screen it would show. */
    screen?: ScreenSpec;
    /** A `subflow` or `map` node: the flow it would start. */
    flowName?: string;
}

/** One executed node of a dry run. */
export type FlowDryRunStep =
    | FlowDryRunRouteStep
    | FlowDryRunAssignmentStep
    | FlowDryRunDecisionStep
    | FlowDryRunReadStep
    | FlowDryRunWriteStep
    | FlowDryRunOutboundStep
    | FlowDryRunStopStep;

/** What {@link IAutomationService.dryRun} answers. */
export interface FlowDryRunResult {
    status: FlowDryRunStatus;
    /**
     * One entry per node execution: a node inside a loop appears once per
     * pass. Empty when `status` is `'refused'` or `'condition_not_met'`, and
     * when it is `'failed'` because the start condition could not be evaluated.
     * Branches that run side by side (a `parallel` node's branches, a node's
     * several unconditional out-edges) are listed one branch after another, in
     * declaration order (`config.branches`, then out-edges), each branch's
     * steps together; an inclusive decision's branches likewise, as the live
     * run takes them one at a time. For unconditional out-edges that is the
     * dry run's own order, and it can differ from the live step log, which can
     * interleave them. Otherwise steps are in the order the run executed them.
     */
    steps: FlowDryRunStep[];
    /** Set exactly when `status` is `'refused'`: why the run never started. */
    refusal?: { code: FlowDryRunRefusalCode; message: string };
    /**
     * The start node's `condition` as authored (its `source`, for an expression
     * envelope), set exactly when the dry run ended on it:
     *  - with `result: false` when `status` is `'condition_not_met'`: it did not
     *    hold against the supplied `record` / `previous`;
     *  - with `fault` when `status` is `'failed'` and there are no steps: its
     *    evaluation threw. `fault` is the thrown message, and `error` carries
     *    the same text. On the default error strategy it is the text `execute`
     *    answers as `error` for that throw. Under
     *    `errorHandling.strategy: 'retry'` the live run does not answer it: its
     *    retry attempts do not evaluate the start condition (#33935).
     */
    startCondition?:
        | { expression: string; result: false; fault?: never }
        | { expression: string; fault: string; result?: never };
    /**
     * Set exactly when `status` is `'failed'`: the run's failure text (for a
     * start condition that could not be evaluated, the thrown message).
     */
    error?: string;
}

export interface IAutomationService {
    /**
     * Execute a named flow or script
     * @param flowName - Flow/script identifier (snake_case)
     * @param context - Execution context with trigger data
     * @returns Automation result
     */
    execute(flowName: string, context?: AutomationContext): Promise<AutomationResult>;

    /**
     * List all registered automation flows
     * @returns Array of flow names
     */
    listFlows(): Promise<string[]>;

    /**
     * Register a flow definition.
     *
     * Returns the canonicalized, PARSED flow it stored — `FlowSchema.parse`
     * output with schema defaults materialized, the same object a subsequent
     * {@link getFlow} answers. This is what the `/automation` write doors
     * relay to the caller (#12206, Option A): the caller learns what the
     * engine actually stored, not an echo of its own request bytes.
     *
     * @param name - Flow name (snake_case)
     * @param definition - Flow definition object (raw, pre-parse)
     * @returns The canonicalized parsed flow as stored
     */
    registerFlow?(name: string, definition: unknown): FlowParsed;

    /**
     * Canonicalize a flow definition WITHOUT registering it (#4454).
     *
     * The same ADR-0087 conversion policy {@link registerFlow} applies, exposed
     * for a caller that needs a flow's canonical shape but must not arm it —
     * `os migrate meta --stored` rewriting stored `sys_metadata` rows is the
     * reason this is on the contract rather than only on the implementation.
     *
     * Only the implementation that registers flows can offer this: the
     * `todos` preview is {@link registerFlow}'s own verdict, judged by the
     * engine that holds the judges. Hence optional — a caller falls back to
     * leaving flow rows alone rather than guessing. [#24001] There is no
     * conflict list: protocol 18 reserves the old node types a rename reads,
     * so no conversion can collide with a live executor any more.
     *
     * @param name - Flow name (snake_case), used for diagnostics
     * @param definition - The stored/authored flow body
     * @returns `parsed` (execution shape — schema defaults materialized) and
     *   `storable` (persistence shape — conversions plus the schema's
     *   `condition` envelopes, deliberately WITHOUT schema defaults, so a
     *   written-back row is not frozen on today's default values), plus the
     *   conversions applied, and (`todos`) the
     *   sites left as stored for want of a lossless rewrite, and the sites
     *   {@link registerFlow} refuses once the parse has accepted the flow.
     * @throws when the definition cannot be canonicalized at all (a strict-schema
     *   violation, a malformed control-flow region) — such a flow cannot be
     *   registered either, so a caller reports it rather than persisting a guess.
     */
    canonicalizeStoredFlow?(name: string, definition: unknown): {
        parsed: FlowParsed;
        storable: unknown;
        notices: ConversionNotice[];
        /**
         * The sites the conversion chain left as stored because no lossless
         * rewrite exists — a value slot carrying a `{…}` token among them, which
         * {@link registerFlow} refuses although the parse accepts it — so
         * `os migrate meta --stored` lists a flow the boot refuses (#23269);
         * absent reads as none. [#23317] It also lists every other site
         * {@link registerFlow} refuses once the parse has accepted the flow (a
         * text slot's template hole, a decision's `mode`, a malformed
         * predicate), each under the `conversionId` `'registerFlow'`, so the
         * stored pass previews registration's whole verdict, not one judge's.
         */
        todos?: ConversionTodoNotice[];
    };

    /**
     * Dry-run a flow definition that need not be published: once, unarmed, as
     * a named user, against a supplied start, without changing live data
     * (#33757, the contract half of #33661; objectstack-ai/cloud#3309 item 5,
     * option A). A maker sees what a drafted flow would do before publishing it.
     *
     * Optional, like every member past {@link execute} and {@link listFlows}:
     * only the engine that runs flows can offer it, and a caller that finds it
     * absent says a dry run is not available rather than guessing.
     *
     * **In what order it answers.**
     *  - `options.userId` that is not a non-empty string: throws a `TypeError`
     *    before the definition is read.
     *  - A definition {@link registerFlow} would refuse under the definition's
     *    own `name`: throws what {@link registerFlow} throws for it. Nothing is
     *    registered.
     *  - The named user's grants, needed but not readable (Admission, below),
     *    then a `tenantId` naming an organization the named user is not a
     *    member of, then admission: `status: 'refused'`, `PERMISSION_DENIED` in
     *    `refusal`, and no steps.
     *  - Then the start condition. A start node whose `condition` does not hold
     *    for the supplied `record` / `previous` answers
     *    `status: 'condition_not_met'`, the condition and its value in
     *    `startCondition`, and no steps. This mirrors the live run's skip exit
     *    (`execute`, `output: { skipped: true, reason: 'condition_not_met' }`,
     *    `engine.ts` in `@objectstack/service-automation`), in the live run's
     *    order: `execute` evaluates the start condition before its node
     *    input-schema check, so a condition that does not hold answers first.
     *    A `condition` whose evaluation throws (a CEL error against the
     *    supplied `record` / `previous`, for instance) answers
     *    `status: 'failed'` and no steps, the condition and the thrown message
     *    in `startCondition` (`fault`) and the same message in `error`, also
     *    before the input-schema check. On the default error strategy that is
     *    the live run's answer: `execute`'s catch answers that throw
     *    `status: 'failed'` with the message as `error`, before any node runs.
     *    Under `errorHandling.strategy: 'retry'` the answer is the dry run's
     *    own: `execute` hands the throw to `retryExecution`, whose attempts
     *    (`executeWithoutRetry`) do not evaluate the start condition, and the
     *    live run goes on to run the nodes (#33935, the engine card; this
     *    clause goes when it lands).
     *  - `execute`'s re-entrancy guard (`reentrancy_loop_guard`), which sits
     *    between the two checks, cannot fire for a dry run: a dry run holds no
     *    active-run key and writes nothing.
     *  - Then the node input-schema check {@link execute} runs before dispatch:
     *    `status: 'refused'`, `FLOW_INPUT_SCHEMA_INVALID` in `refusal`, and no
     *    steps.
     *  - No node has run before any of these answers. Otherwise the nodes run,
     *    as described below.
     *
     * **The name.** The definition's own `name` is the flow's name for the
     * call: the name registration judges, and the one nodes read their per-flow
     * keys under (the `flows.<flow>.…` translation keys). It is never looked
     * up among registered flows, and a registered flow of that name is neither
     * read nor touched.
     *
     * **Unarmed and unregistered.**
     *  - The definition is never registered: {@link listFlows} and
     *    {@link getFlow} do not answer it during or after the call.
     *  - Its trigger (a record change, a schedule, an API route) is never armed.
     *  - The definition runs once per call, with no retry.
     *  - No run is persisted: there is no `runId`, and {@link getRun},
     *    {@link listRuns} and the run history never show it.
     *
     * **Identity: the named user.**
     *  - The run acts as `options.userId`. The engine resolves that user's own
     *    grants (positions, permission sets, posture, email), as it does for a
     *    run whose context carries none; the options have no slot for grants.
     *  - It is never elevated. A definition declaring `runAs: 'system'` also
     *    runs as the named user: every read and every permission judgement is
     *    that user's, so its report can show a refusal the published flow,
     *    running elevated, would not meet.
     *  - The method does not judge whether its caller may act as `userId`, as
     *    {@link execute} does not judge `AutomationContext.userId`. A door that
     *    serves a person passes that person's id.
     *
     * **Admission: the by-name start rule.** The rules that admit a start by
     * name (`flowStartRefusal`, `@objectstack/runtime`'s
     * `flow-start-admission.ts`), judged on the supplied definition's `runAs`
     * and `requiredPermissions` against the named user. There is no
     * system-principal bypass, since the run always names a user.
     *  - A definition declaring `runAs: 'system'` whose `type` starts on its own
     *    trigger (`autolaunched`, `record_change`, `schedule`) is admitted to a
     *    dry run for the named user (ruling B, record 6917953931). The run is
     *    never elevated: every read and every permission judgement is the
     *    named user's. A by-name start of a published flow keeps refusing it
     *    (`flowStartRefusal`); the widening is the dry run's alone.
     *  - A definition declaring `runAs: 'system'` is refused when the named user
     *    is an AI service account (ADR-0151 D3), as at the trigger routes: a dry
     *    run starts with no action in hand, so no AI opt-in stands.
     *  - A named user missing any capability the definition's
     *    `requiredPermissions` names is refused.
     *  - Each refusal above is `code: 'PERMISSION_DENIED'` with the message the
     *    by-name start answers for the same rule.
     *  - When the call needs the named user's grants (`options.tenantId`, a
     *    definition declaring `runAs: 'system'`, or one naming
     *    `requiredPermissions`) and they could not be read, none of those
     *    questions can be judged, so the dry run is refused under the same
     *    `PERMISSION_DENIED` code with one message in all three cases, "The
     *    named user's grants could not be read, so the dry run did not
     *    start.", and never with a missing capability or membership as the
     *    reason.
     *
     * **Writes: simulated, never made.**
     *  - `create_record`, `update_record` and `delete_record` write nothing, and
     *    nothing is rolled back, since nothing was written. Each reports the
     *    write it would make ({@link FlowDryRunWriteStep}).
     *  - A create binds a placeholder id to the new row: opaque, unique within
     *    the call, and never the id of a live row.
     *  - A later read by id of a row the run updated answers the live row with
     *    the simulated fields laid over it; of a row the run deleted, nothing.
     *  - A row the run created holds only the fields the flow set. The fields
     *    the engine sets on a real insert (defaults, autonumbers, formulas, the
     *    owner, timestamps) are absent from it, so a later node that reads one
     *    finds it unset.
     *  - A read that filters rather than names an id answers the live rows the
     *    named user can read, and does not see the run's simulated writes.
     *  - Since nothing is written, nothing a write sets off runs: no record
     *    hook, no record-change trigger, no other flow, no audit row.
     *  - The data engine does not judge a simulated write, so a write it would
     *    refuse for a validation rule, a uniqueness constraint or a required
     *    field reports as it would be made.
     *  - Each write step carries a three-way `permission`
     *    ({@link FlowDryRunWritePermission}). An insert or an update answers
     *    `'allowed'` or `'refused'`, from the object-level write check
     *    (`canWriteObject`, insert or update) for the named user; `'allowed'`
     *    never means the write would succeed. A delete answers `'not_judged'`,
     *    since that check has no delete arm. With no object-level check
     *    installed, every write step answers `'not_judged'`.
     *    `'not_judged'` never means allowed.
     *  - The refusals that check does not judge are never reported, for any
     *    operation: row-level and post-image rules, controlled-by-parent, the
     *    tenant post-image, provenance gates, the `owner_id` forge.
     *  - A `'refused'` write is a refusal the step met: its step carries
     *    `refusal` (`code: 'PERMISSION_DENIED'`), and the run goes on as after
     *    any refusal (below).
     *
     * **Reads.** `get_record` reads live data, in the named user's scope.
     *
     * **A node that meets a refusal or fails.** It is reported, never skipped
     * silently: its step carries the refusal or the failure, and the run goes
     * on along a `fault` edge or out of a `try_catch` region that contains it,
     * or else it ends `'failed'`: the dry run could not continue past this
     * step. That is the dry run's own answer, in both directions: it can fail
     * where the live run would not, and pass where the live run would fail
     * ({@link FlowDryRunStatus}).
     *
     * **Side effects outside the data.** `notify`, `http`, `connector_action`,
     * `script` and `save_notice` never send or call anything. Each reports the
     * payload it computed ({@link FlowDryRunOutboundStep}) and binds no output,
     * so a later node that reads its output finds it unset.
     *
     * **Approval nodes and waits: the run stops.** At the first node whose type's
     * descriptor declares `supportsPause: true` (an approval, a `wait`, a
     * `screen`, a `subflow`, a `map`), the run stops with `status: 'stopped'`
     * and reports the node and what it would do: who it would ask, how long or
     * for what it would wait, the screen it would show, or the flow it would
     * start ({@link FlowDryRunStopStep}). No approval request is created, no
     * resume is scheduled, and no child run starts. A node type outside every
     * class named here also stops the run (`reason: 'not_simulated'`).
     *
     * **Nodes that route or compute** (`start`, `end`, `decision`,
     * `assignment`, `loop`, `parallel`, `try_catch`) run as the live run runs
     * them, and report what they did.
     *
     * **Step order.** One list ({@link FlowDryRunResult.steps}). Branches that
     * run side by side (a `parallel` node's branches, a node's several
     * unconditional out-edges) are listed one branch after another in
     * declaration order, each branch's steps together, as the `parallel` node's
     * own run record lists them; an inclusive decision's branches likewise, as
     * the live run takes them one at a time. For a node's unconditional
     * out-edges this is the dry run's own order: the live run runs those
     * branches under `Promise.all`, and its step log can interleave them.
     *
     * @param definition - The flow definition (raw, pre-parse), as
     *   {@link registerFlow} takes it
     * @param options - The acting user and the start
     * @returns The run's status and its ordered steps
     */
    dryRun?(definition: unknown, options: FlowDryRunOptions): Promise<FlowDryRunResult>;

    /**
     * Unregister a flow by name
     * @param name - Flow name (snake_case)
     */
    unregisterFlow?(name: string): void;

    /**
     * Get a flow definition by name
     * @param name - Flow name (snake_case)
     * @returns Flow definition or null if not found
     */
    getFlow?(name: string): Promise<FlowParsed | null>;

    /**
     * Enable or disable a PACKAGED flow — one a code package ships — by
     * recording the installation's choice in the activation ledger
     * (ADR-0126 §7.2). A flow authored in the deployment is not this switch's:
     * the automation service refuses it with `RESOURCE_CONFLICT` / 409 and
     * changes nothing. That flow's switch is its own `status` (`'obsolete'` /
     * `'active'`), published through {@link registerFlow}. A packaged flow
     * whose own `status` disables it (`'obsolete'` / `'invalid'`) is refused
     * the same way when switched ON — `RESOURCE_CONFLICT` / 409, nothing
     * written — because the ledger row alone would leave it off while the
     * caller read it as on; publishing its definition `'active'` arms it.
     * Switching such a flow OFF is accepted and records the choice.
     *
     * `caller` names who made the request, so the activation-ledger row the
     * switch writes, and the audit row that write produces, attribute it to
     * that user. It carries {@link AutomationContext.userId} and nothing else:
     * the key {@link execute} reads for its acting user, narrowed to what the
     * write records.
     *  - No positions, permissions or posture. This method is no authority
     *    gate: ADR-0126 §5 gates the switch at the door that receives the
     *    request, and the ledger write itself runs elevated. A channel that
     *    carried grants would invite a second, divergent gate here.
     *  - No tenant. The ledger is deployment state with no organization column
     *    (ADR-0126 as amended by ADR-0131 D6).
     *
     * A door that serves a person passes that person's id. An absent `caller`,
     * or one without a `userId`, means an unattributed write: the ledger row
     * and its audit row carry no actor. That is the honest answer for an
     * in-process caller with no person behind it, never the answer for a door
     * that has one. Attribution only: the channel grants nothing, and an
     * implementation neither refuses nor widens the switch on it.
     *
     * @param name - Flow name (snake_case)
     * @param enabled - Whether to enable (true) or disable (false)
     * @param caller - Who made the request; absent means an unattributed write
     */
    toggleFlow?(name: string, enabled: boolean, caller?: Pick<AutomationContext, 'userId'>): Promise<void>;

    /**
     * List execution runs for a flow
     *
     * `status` is the wire's declared filter (`ListRunsRequestSchema`) reaching
     * the implementation at last: it was declared on `GET /:name/runs`, had no
     * slot here, and was therefore dropped at the HTTP boundary — so
     * `?status=failed` answered 200 with EVERY run of the flow (#7359). An
     * implementation that accepts the option must narrow by it across every
     * store it merges; a filter that sees only half the rows is the same class
     * of confident wrong answer as not filtering at all.
     *
     * ⛔ `cursor` is GONE from these options (#19543, maintainer ruling,
     * decision batch #204 item 2, letter C). It was declared here, forwarded
     * from the HTTP boundary, and read by no implementation; the wire half is
     * a `retiredKey()` tombstone on `ListRunsRequestSchema`. ⛔ Do not add it
     * back without a response-side way to mint one — that is letter A of the
     * same ruling, explicitly not taken. `limit` is untouched and is the real
     * window: it is read end to end and every implementation must honour it.
     *
     * ⭐ Prefer {@link IAutomationService.listRunsPage} at a door that has to
     * answer `hasMore`. This member reports the window's CONTENTS and cannot
     * report whether anything was left outside it, so a door built on it alone
     * has nothing honest to put in that field — which is exactly the defect
     * #19543 closed, where the run-list door shipped a literal `hasMore: false`
     * beside a list the engine had already truncated.
     *
     * @param flowName - Flow name (snake_case)
     * @param options - Filter and window options
     * @returns Array of execution logs
     */
    listRuns?(
        flowName: string,
        options?: { limit?: number; status?: ExecutionStatus },
    ): Promise<ExecutionLog[]>;

    /**
     * List one WINDOW of execution runs, and say whether more were left
     * outside it (#19543).
     *
     * The truncation half is the reason this member exists and is not a
     * convenience wrapper over {@link IAutomationService.listRuns}: only the
     * implementation knows whether its own window bit. `listRuns` answers with
     * at most `limit` rows and a caller cannot tell a flow with exactly
     * `limit` runs from one with ten thousand — the two are byte-identical on
     * the wire. An implementation MUST therefore establish `hasMore` by
     * over-reading its sources rather than by comparing `runs.length` to
     * `limit`, which cannot distinguish those two cases.
     *
     * `hasMore` means: **more runs matched this request than this response
     * carries**, so a caller that widens `limit` will see rows it has not seen.
     * It is ⛔ NOT a promise of a next page — this door mints no cursor and
     * there is nothing to send back — and it is ⛔ NOT a statement about runs
     * the deployment's retention policy has already discarded; those do not
     * exist any more and are not "more".
     *
     * ⚠️ And it is qualified under `status`: an implementation whose window is
     * taken before the filter is applied can only answer about the rows it
     * scanned, so a status-filtered `false` does not promise that no older run
     * of that status exists. {@link RunListResult.hasMore} carries the full
     * statement; ⛔ do not restate it more strongly at a call site.
     *
     * OPTIONAL, and its absence is a DECLARED degradation rather than a silent
     * one: a door that needs `hasMore` answers `501` naming this member, and
     * ⛔ never a `200` carrying a guess.
     *
     * @param flowName - Flow name (snake_case)
     * @param options - Filter and window options
     * @returns The window, plus whether more runs matched than it carries
     */
    listRunsPage?(
        flowName: string,
        options?: { limit?: number; status?: ExecutionStatus },
    ): Promise<RunListResult>;

    /**
     * Get a single execution run by ID
     * @param runId - Execution run ID
     * @returns Execution log or null if not found
     */
    getRun?(runId: string): Promise<ExecutionLog | null>;

    /**
     * {@link listRunsPage} and {@link getRun} for a reader who is served the
     * runs of exactly `organizations`. A `null` in the list stands for the runs
     * that name no organization; without it, those are not served.
     *
     * Who reads a flow's runs is a member of their organization (ADR-0093
     * D8.1), and where the organization wall stands on the active organization
     * (`isolated`), of that one. A door that serves runs to a person reads them
     * here, with the organizations the caller is served. The organization of a
     * run is the one it is stored under, as {@link suspendedRunOrganization}
     * answers it.
     *
     * An implementation keeps three things:
     *  - The window is taken after the narrowing: a page holds `limit` runs
     *    where the reader has that many, and `hasMore` speaks of the runs this
     *    reader may be served and of no others.
     *  - `getRun` answers `null` for a run outside `organizations`, as for an
     *    unknown id, and for a run whose organization it cannot tell.
     *  - An empty list serves nothing.
     *
     * **Optional, and its absence refuses.** A door cannot hand its caller's
     * organizations to a service that omits this member, so with such a service
     * the run reads are served to the system and a platform administrator
     * alone. In-process callers that act for no reader use {@link listRunsPage}
     * and {@link getRun}, which are not narrowed.
     */
    runReadsWithin?(
        organizations: ReadonlyArray<string | null>,
    ): Required<Pick<IAutomationService, 'listRunsPage' | 'getRun'>>;

    /**
     * Get the action descriptors published by registered node executors
     * (ADR-0018). Backs flow validation and the designer palette. Plugins
     * that register an executor with a descriptor extend this set, so the
     * automation engine's node/action vocabulary is open and marketplace-
     * extensible rather than a closed enum.
     * @returns Array of registered action descriptors
     */
    getActionDescriptors?(): ActionDescriptor[];

    /**
     * The connector registry, as designer-facing descriptors (ADR-0022).
     *
     * [#4127] Declared because `GET /automation/connectors` already called it —
     * the sibling of {@link getActionDescriptors}, which the contract HAS
     * declared since ADR-0018, serving the same designer with the other half of
     * the `connector_action` node's pickers (node type ← actions, connector /
     * action / input ← this). Undeclared, the route had to probe for the method
     * and then re-type its own result as `any` to filter on `type`.
     *
     * Optional for the same reason `getActionDescriptors` is: a connector
     * registry is a capability of the flow-engine implementation, not of every
     * automation slot — a script-runner implementation of this contract has no
     * connectors to describe, and answers an empty registry rather than 404.
     *
     * @returns One entry per registered connector; empty when none are registered
     */
    getConnectorDescriptors?(): ConnectorDescriptor[];

    /**
     * Pull one `mapping`'s source and write the records through the import
     * runner — the sync executor, on the automation service. The source is the
     * mapping's `connectorSource` (one connector action) or, [ADR-0153 D1], its
     * `datasourceSource` (a federated object read in windows); the result's
     * `source` says which.
     *
     * The door a job's `pull` run form binds through (`JobSchema.pull`, ruling
     * Q1-B on the connector-sync card): the job binder resolves the
     * `automation` service and calls this on every run, with the context the
     * job's `organization` builds. Before it existed the executor was reachable
     * only as an instance method of the automation PLUGIN, which no other
     * package holds.
     *
     * Rejects when the binding cannot be honoured (no such mapping, no source,
     * a connector that is not a declared `rest` / `openapi` instance, an
     * upstream `ok: false`, a datasource source that is not a federated object,
     * …), with an error carrying an ADR-0112 `code` + `status` and a `reason`
     * discriminator: a connector pull before anything is written, a datasource
     * pull keeping the windows it read to their end. A pull whose rows the
     * import runner refused RESOLVES, and says so in `summary.errors`.
     *
     * One run of a mapping goes on at a time in an organization ([ADR-0153 D2]).
     * While another pull of it does, or a purge of its rows, this one rejects
     * before it reads anything: `RESOURCE_CONFLICT`, 409, `reason`
     * `'pull_running'` or `'sync_purge_running'`, with the `sys_sync_run` id of
     * the run in the way as `runId` where its row is known. Nothing failed: a
     * scheduled caller skips, and one a person waits on names that run.
     *
     * Optional for the reason {@link getConnectorDescriptors} is: a connector
     * registry is a capability of the flow-engine implementation, not of every
     * automation slot. A caller that finds it absent reports that nothing can
     * pull, rather than calling.
     */
    pullConnectorSource?(request: ConnectorSourcePullRequest): Promise<ConnectorSourcePullResult>;

    /**
     * Start {@link pullConnectorSource} and answer once nothing ahead of the
     * first read of the source can refuse it; the pull goes on in the
     * background and its `sys_sync_run` row says how it ends. Rejects as
     * `pullConnectorSource` does, `409 RESOURCE_CONFLICT` included when a pull
     * or a purge of the mapping is running, and with `503 SERVICE_UNAVAILABLE`
     * where no run record is served, or while the server stops: there would be
     * no run to answer with. `requestedBy` is who asked, for the record; it
     * grants nothing.
     *
     * Optional: absent on an implementation that serves no pull.
     */
    startConnectorSourcePull?(request: ConnectorSourcePullRequest & { requestedBy?: string }): Promise<SyncRunStarted>;

    /**
     * Read the first page of a connector source once, and try its second, for
     * a builder who has not saved a mapping yet. Only a read is sent: `GET` on
     * a `rest` connector, an action whose `effect` is `'read'` on an `openapi`
     * one. No record is written, no `sys_sync_run` row, no read position and no
     * lease; one log line says who asked for what.
     *
     * Resolves whenever the source was asked, whatever it answered
     * (`outcome`). Rejects, with an ADR-0112 `code` + `status` and a `reason`,
     * only when it was not: a connector the package does not reach or that a
     * pull could not read, an action that is not a read, an input the action
     * refuses, or a test of the same connector by the same person that is still
     * waiting (`409`, `'trial_running'`).
     *
     * Optional: absent on an implementation that serves no pull.
     */
    trialConnectorSource?(request: ConnectorSourceTrialInput): Promise<ConnectorSourceTrialReport>;

    /**
     * Whether this deployment runs package-authored scheduled work, read now
     * from the policy the engine binds time-triggered flows by. A surface that
     * creates scheduled work says it before the person saves.
     *
     * Optional: absent on an implementation that cannot say.
     */
    getScheduledWorkState?(): ScheduledWorkState;

    /**
     * [ADR-0153 D4] Remove the rows one mapping wrote into a `synced` object,
     * in one organization, for good: no recycle bin holds a copy. Drops the
     * read position of every mapping that fills the object there, so the next
     * pull of each reads from the start.
     *
     * Answers once nothing can refuse the start; the rows are then removed in
     * the background, and the `sys_sync_run` row named by `runId` says how it
     * goes. Rejects with an ADR-0112 `code` + `status` and removes nothing
     * when the object is not a `synced` one, when a pull of the mapping or
     * another purge of it is open, or when a record still references a row
     * under `deleteBehavior: 'restrict'` (`409 DELETE_RESTRICTED`, the rows
     * named).
     *
     * Optional: absent on an implementation with no purge.
     */
    purgeSyncedRows?(request: SyncPurgeRequest): Promise<SyncPurgeStarted>;

    /**
     * Every `credentialRef` an installed package's declarative connector
     * instances name, with where it resolves from and whether it is set —
     * plus any stored credential no package declares any more (#27237). ⛔ No
     * value: the listing is built from the references, the stored rows'
     * bookkeeping and the registry's connector states.
     *
     * Optional for the reason {@link getConnectorDescriptors} is: a connector
     * registry is a capability of the flow-engine implementation, not of every
     * automation slot.
     */
    listConnectorCredentialRefs?(): Promise<ConnectorCredentialRef[]>;

    /**
     * Store the value for one declared reference in the encrypted credential
     * store and re-materialize every instance naming it, without a restart;
     * resolves to the reference's listing entry after that reconcile. Rejects
     * with an ADR-0112 `code` + `status`, before anything is written: a
     * walled tenancy posture, `group` or `isolated`, where the store is not
     * used (`403 PERMISSION_DENIED`, naming the posture); a reference no
     * installed package declares (`404 RESOURCE_NOT_FOUND`); one an environment
     * variable supplies (`409 RESOURCE_CONFLICT` — env wins, so a stored value
     * would never be read), or a first write another replica made at the same
     * moment (`409`); an empty or oversized reference or value, or a value
     * starting with `secret:` (`400 VALIDATION_ERROR`); a deployment that
     * cannot encrypt it, or whose tenancy posture cannot be read
     * (`503 SERVICE_UNAVAILABLE`).
     */
    setConnectorCredential?(request: ConnectorCredentialSetRequest): Promise<ConnectorCredentialRef>;

    /**
     * Remove the stored value for one reference; every instance naming it is
     * torn down and registered degraded, naming the reference. Resolves to the
     * reference's listing entry after that reconcile. Rejects `404
     * RESOURCE_NOT_FOUND` when nothing is stored for it, `403
     * PERMISSION_DENIED` under a walled tenancy posture, as a set does, and
     * `503 SERVICE_UNAVAILABLE` when the store cannot be read or written, or
     * the tenancy posture cannot be read — nothing is changed.
     */
    clearConnectorCredential?(request: ConnectorCredentialClearRequest): Promise<ConnectorCredentialRef>;

    /**
     * ADR-0143 D3 — the caller's organization's connection of one
     * `authorization_code` instance. Rejects with an ADR-0112 `code` +
     * `status`: an instance no installed package declares (`404
     * RESOURCE_NOT_FOUND`); one whose auth is not `oauth2` with `grant:
     * 'authorization_code'`, or whose declaration cannot be served, such as an
     * endpoint that is missing or not over https (`400 VALIDATION_ERROR`); one
     * whose provider no installed plugin registers, or whose provider does not
     * apply the credential handle, while the organization has no stored
     * connection of it (`400 VALIDATION_ERROR`); a caller with no organization
     * (`400`); a deployment that cannot read the store (`503`).
     *
     * Optional for the reason {@link getConnectorDescriptors} is.
     */
    getConnectorConnection?(request: ConnectorConnectionRequest): Promise<ConnectorConnectionState>;

    /**
     * ADR-0143 D5 — begin connecting (or reconnecting) one
     * `authorization_code` instance for the caller's organization: a fresh
     * `state` and `S256` PKCE pair bound to the caller, and the authorization
     * URL to send the browser to. Nothing is stored in the connection record
     * until the callback completes. Rejects as {@link getConnectorConnection}
     * does, for the two provider refusals (`400 VALIDATION_ERROR`) also where a
     * connection is stored, plus `503 SERVICE_UNAVAILABLE` when the deployment
     * has no fixed origin for the redirect URI, and `400 VALIDATION_ERROR` for an instance
     * declaring `clientSource: 'installer'` begun without `client`, or any
     * other instance begun with one (ADR-0143 D2.1, 2026-11-02 amendment).
     */
    beginConnectorConnection?(request: ConnectorConnectionRequest): Promise<ConnectorConnectionBegin>;

    /**
     * ADR-0143 D5 — complete a begun connect from the authorization server's
     * redirect: the `state` is taken once and must have been begun by the same
     * user in the same organization, then the code is exchanged with the PKCE
     * verifier and the connection stored. Rejects `400 VALIDATION_ERROR` for an
     * unknown, expired, replayed or foreign `state` and for an authorization
     * server's `error` answer (naming its registered code only), and `503` when
     * the token endpoint cannot be reached.
     */
    completeConnectorConnection?(request: ConnectorConnectionCallbackRequest): Promise<ConnectorConnectionState>;

    /**
     * ADR-0143 D5 — remove the caller's organization's connection of one
     * instance; its next dispatch there is refused "not connected". Rejects
     * `404 RESOURCE_NOT_FOUND` when it was not connected, otherwise as
     * {@link getConnectorConnection} does.
     */
    revokeConnectorConnection?(request: ConnectorConnectionRequest): Promise<ConnectorConnectionState>;

    /**
     * Per-flow deployment + binding state, for operator surfaces.
     *
     * [#4127] Declared because the dispatcher's `GET /automation/_status`
     * already called it (as did the CLI boot summary and the
     * `kernel:bootstrapped` audit), while the contract stopped at
     * {@link listFlows} — a bare `string[]` that cannot say whether a flow is
     * enabled, or bound to a trigger, or why it is not.
     *
     * `bound: false` is the answer the operator surfaces exist for: a flow with
     * no trigger (manually-invoked / screen flows) or whose declared trigger
     * type has no registered trigger. `triggerType` / `object` expose the
     * declared binding so the caller can say WHY, rather than only that.
     *
     * @returns One entry per registered flow
     */
    getFlowRuntimeStates?(): FlowRuntimeState[];

    /**
     * [#35928] Which flows a proposed update of one record would start — the
     * preview the stage-change confirms show before the reader confirms the
     * save (ruling record 7073655354).
     *
     * A flow is listed when it is enabled, armed on a record-change trigger of
     * `input.object` whose token binds an update (the spec's
     * `recordChangeTriggerFiresOnUpdate`, the grammar the trigger binds by),
     * and its start condition holds for `input.record` against
     * `input.previous`, evaluated by the ONE start-condition gate a live run
     * passes. A condition that cannot be evaluated against the record is not
     * listed; nothing runs and nothing is written. Each entry carries the
     * flow's name, its authored label and whether it holds an approval node
     * (ADR-0019); hooks are not flows and are never listed (ADR-0077 §2).
     *
     * Who may ask is the caller's question, not this method's: the dispatcher
     * door reads the record as its caller first.
     *
     * Optional: an automation implementation without it leaves the door
     * answering 501, never a guess.
     */
    listRecordUpdateStarts?(input: RecordUpdateStartsInput): RecordUpdateStart[];

    /**
     * This engine's verdict on ONE flow name — whether it holds a registration
     * under it, refused the stored flow, or holds nothing (`FlowRegistration`,
     * `api/protocol.zod.ts`).
     *
     * [#23316] Declared for the metadata read, which serves it beside a stored
     * flow (`registration` on the item read, `registrations` on the list) so a
     * reader can tell a flow the engine refused from one it runs: the stored
     * `status` is the author's declared state, and a flow refused at boot was
     * served as `active` while it never fired. The protocol reads this member
     * through the kernel's service table by name, as it reads
     * {@link canonicalizeStoredFlow} — the metadata protocol never imports the
     * automation service.
     *
     * {@link getFlowRuntimeStates} cannot answer it: it enumerates the flows
     * the engine HOLDS, and a refused flow is exactly the one it does not.
     *
     * Optional: an automation implementation that keeps no refusal record does
     * not declare it, and the read then serves no verdict at all rather than a
     * guess.
     *
     * @param name - Flow name (snake_case)
     */
    getFlowRegistration?(name: string): FlowRegistration;

    /**
     * Resume a run that suspended at a pausing node (ADR-0019). The run must
     * have previously returned `{ status: 'paused', runId }` from
     * {@link execute} (or a prior `resume`). Continues traversal from the
     * suspended node's out-edges, applying `signal.output` / `signal.branchLabel`.
     *
     * **Gated by the suspended node (#3801).** When the run is parked on a node
     * whose descriptor declares `resumeAuthority: 'service'`, only that node's
     * owning service may continue it — the call is refused with
     * `{ success: false, code: 'PERMISSION_DENIED' }` unless `signal` carries
     * {@link RESUME_AUTHORITY_SERVICE}. The gate follows a subflow pause down
     * to the child the signal would actually land on, so a parent parked on a
     * `subflow` node is no way around it.
     *
     * **A node type that declares NO `resumeAuthority` is gated identically**
     * (#5561): the generic route is an opt-in a descriptor declares with
     * `'any'`, not a default it inherits. The refusal names the omission and
     * the one-line declaration that lifts it, so this is recoverable by the
     * plugin author rather than only by the platform.
     *
     * **A `wait` step of the timer kind ends when its time comes.** Before
     * that a resume is refused with the same code, and the message says until
     * when the run waits, unless `signal` carries
     * {@link RESUME_OPERATOR_ADMISSION} and it answers `true`.
     *
     * @param runId - The paused run's id
     * @param signal - Optional output to merge and/or branch label to follow
     * @returns The result of continuing the run (may itself be `'paused'` again)
     */
    resume?(runId: string, signal?: ResumeSignal): Promise<AutomationResult>;

    /**
     * List the currently suspended (paused) runs awaiting a resume — id, the
     * flow, the node they paused at, and any correlation key the pausing node
     * attached. Backs operability (e.g. a "pending approvals" view).
     */
    listSuspendedRuns?(): Array<{ runId: string; flowName: string; nodeId: string; correlation?: string }>;

    /**
     * The screen a paused run is currently awaiting (screen-flow runtime), or
     * `null` if the run isn't suspended at a `screen` node. Lets a UI flow-runner
     * re-fetch the form (e.g. after a page refresh, or on another device).
     *
     * **Durable, like {@link resume} (#4515).** The answer covers any run that
     * is genuinely suspended, not just the ones this process paused: the
     * in-memory hot cache is the fast path, and a miss falls back to the
     * suspended-run store the same way `resume` rehydrates. So a screen run
     * that survives a restart re-fetches its screen exactly as it resumes —
     * the rendering half of ADR-0019's durable-suspend promise. Async for that
     * reason; a synchronous reading of this method can only ever answer for the
     * current process lifetime.
     *
     * A run that waits at a `subflow` node for a run it called answers the
     * screen THAT run is paused at, and so on down the calls; `null` while the
     * called run waits on anything else, such as an approval, though the
     * calling run is still suspended. When the called run has no pause to read
     * (it was cancelled, or is being resumed), the answer is the screen the
     * call first paused at, if it was one.
     *
     * A run whose restored pause holds the result the called run handed over
     * answers `null`: it reads no form again. {@link isSuspendedRunReadyToContinue}
     * tells it from a run that waits on something other than a screen.
     *
     * A run that does not exist, is no longer suspended, or is paused at any
     * other non-screen node resolves to `null`.
     */
    getSuspendedScreen?(runId: string): Promise<ScreenSpec | null>;

    /**
     * Whether a paused run waits for nothing more and only needs a
     * {@link resume} that carries nothing: its pause was restored, and it holds
     * the result which the run or the `map` item it waited for handed over. A
     * run that waits for such a run, down any number of `subflow` calls, is
     * ready as well. Anything sent with the resume is not taken, and is named
     * on {@link AutomationResult.unusedAnswer}.
     *
     * With `screenNodeId`, also whether that is the screen the call first
     * paused at (`ScreenSpec.nodeId`), which such a run showed before. For a
     * run that waits for such a run, the call is the restored run's. A door
     * that holds an answer to the screen it was given on asks this. A `map`
     * item's screen is never the run's own, so there it is `false`.
     *
     * With `screenVisitId`, also whether it is that one showing of the screen
     * (`ScreenSpec.visitId`), where an earlier form had the same node id. A
     * screen stored without a `visitId` is judged by `screenNodeId` alone, and
     * so is every screen by a service that does not read this argument.
     *
     * `false` for every other paused run, and when no run is suspended under
     * `runId`. Read-only and durable, like {@link getSuspendedScreen}; a store
     * that cannot be read throws.
     */
    isSuspendedRunReadyToContinue?(runId: string, screenNodeId?: string, screenVisitId?: string): Promise<boolean>;

    /**
     * The organization a paused run belongs to: the one it is stored under.
     * `organizationId` is `null` for a run that names none, and the answer is
     * `null` when no run is suspended under `runId`. Read-only and durable,
     * like {@link getSuspendedScreen}; a store that cannot be read throws.
     *
     * Who continues a run of an organization, or reads the screen it waits on,
     * is a current member of it (ADR-0093 D8.1). The doors that resume a run
     * on a caller's request, or serve its screen, read the run's side of that
     * rule here.
     *
     * **Optional, and its absence refuses.** A door cannot judge a run whose
     * organization it cannot read, so with a service that omits this member
     * it admits only a caller the rule does not bound: the system, a platform
     * administrator, or a context built in process that carries no membership
     * set. Every person a door authenticates carries one, so every other
     * person is refused, and the server log names the missing member.
     */
    suspendedRunOrganization?(runId: string): Promise<{ organizationId: string | null } | null>;

    /**
     * **Operator verb — end a suspended run** (ADR-0044's run-cancel
     * primitive; the #13953 ruling A, contract half, #16495).
     *
     * Consumes the run's continuation and records a terminal `cancelled` run
     * log, so it stops surfacing as resumable; `reason` lands on that terminal
     * record's `error`. Answers `true` when it cancelled a suspended run, and
     * `false` when no suspended run exists under the id — it is already
     * terminal, or unknown — which callers treat as idempotent success. `true`
     * is NOT exclusive to this call — this contract carries no cancel-side
     * exclusivity guarantee, so two cancels of one run overlapping in time can
     * each answer `true` (and each record the terminal log): a caller may not
     * read `true` as sole authorship, nor use it as an idempotency token for a
     * once-only side effect. ⚠️ A durable store the implementation could not
     * READ also answers `false`: the two are indistinguishable to the caller
     * and the run may still be parked, which is why an implementation reports
     * that path at `error` — nothing above it can tell the difference.
     *
     * **The persistent face (the #13953 ruling, maintainer 2026-09-05):**
     * "listing and acting go through `sys_automation_run` (the persistent
     * face), never engine memory". The run this verb acts on is the one the
     * durable `sys_automation_run` row knows under `runId`: an implementation
     * reads the store-authoritative suspended row, not a per-process snapshot,
     * so the verb answers the same way on every replica — and a door lists
     * the candidates it offers an operator from `sys_automation_run` rows,
     * never from one process's in-memory journal (a confident zero from the
     * wrong process is exactly the failure #13909 exists to name).
     *
     * **Who may call it (same ruling):** a platform-operator verb "gated on
     * the existing `platform_admin` position (no new permission type, no
     * per-run ownership — a run belongs to the environment, not a user)".
     * That gate is the door's (the REST route of #13953's services half), not
     * this method's: an in-process owner — plugin-approvals' revise-window
     * recall (ADR-0044) — cancels on behalf of a decision it already
     * authorized and recorded.
     *
     * **Optional, deliberately.** Cancelling a suspension is a capability of
     * the flow-engine implementation, exactly like {@link resume} and
     * {@link listSuspendedRuns}; a script-runner slot never suspends and has
     * nothing to cancel. A service that does not declare this member has NO
     * operator door for it: a door MUST probe for presence and refuse
     * fail-closed when it is absent — never answer success for a verb it
     * could not dispatch (#13909's posture: no door that returns success to
     * hide the condition).
     *
     * @param runId - The suspended run's id (its `sys_automation_run` row)
     * @param reason - Why, in the operator's words; recorded on the terminal
     *   `cancelled` log as its `error`. The signature follows the engine, not
     *   the ruling's `cancelRun(runId)` shorthand: a door calling through
     *   this contract must be able to say why.
     * @returns `true` when this call cancelled a suspended run; `false` when
     *   none exists under the id (idempotent) — or when the store could not
     *   be read, see above
     */
    cancelRun?(runId: string, reason?: string): Promise<boolean>;

    /**
     * **Operator verb — the exit from a run a resume left terminally
     * unresumable** (#13909; the #13953 ruling A, contract half, #16495).
     * Puts back the suspension a failed resume consumed, so the run is
     * resumable again.
     *
     * The state it exits from is `AutomationResult.status: 'stranded'`
     * (#13937 shape 4): a resume CONSUMED the suspension, a downstream node
     * threw, and the run is recorded as failed — {@link resume} answers
     * `RUN_NOT_FOUND` on it, {@link cancelRun} is a no-op on it, and nothing
     * moves it automatically. This is the explicit operator verb that
     * `'stranded'` names. There is no retry, no sweeper, no self-healing arm:
     * an operator (or an admin door standing in for one) asks for THIS run,
     * by id, on purpose.
     *
     * What it does, exactly, and what it does not:
     *  - the pause goes back VERBATIM — its own variables, step log, node,
     *    screen — and nothing else; ⚠️ the resume signal is NOT replayed (the
     *    continuation must be re-issued through {@link resume}, through the
     *    same authority gate as any other), and ⚠️ the failed attempt is NOT
     *    undone — this re-arms a pause, it does not roll a transaction back. A
     *    pause that waited for a called run or a batch item goes back with the
     *    result that run handed over: resume it with nothing, and the run goes
     *    on with that result, not with what the resume carries;
     *  - it does not resume: it re-arms the pause and stops;
     *  - it is idempotent by construction: a suspension is keyed by run id,
     *    so a second restore finds one live and is refused (`RUN_SUSPENDED`),
     *    across processes and across a restart;
     *  - it never throws: every outcome, an unreadable store included, is the
     *    result below naming what was observed.
     *
     * **The persistent face (the #13953 ruling, maintainer 2026-09-05):**
     * "listing and acting go through `sys_automation_run` (the persistent
     * face), never engine memory". The consumed suspension this verb puts
     * back is the snapshot the run's terminal `sys_automation_run` row carries
     * (#13937 reads that row and a process's hot copy as two witnesses of one
     * strand: the row is the record every replica can read, and a hot copy is
     * honoured only for the same pause the row describes, or where there is
     * no row to ask). And the list of runs an operator may repair is a QUERY
     * over `sys_automation_run` terminal rows carrying a restorable snapshot,
     * never a read of engine memory — a lister backed by one process's
     * journal answers ZERO in every process that did not itself strand the
     * run, and a confident zero is the failure this whole class is about.
     * ⛔ This contract declares no lister; #13953's services half owns the
     * door.
     *
     * **Who may call it (same ruling):** a platform-operator verb "gated on
     * the existing `platform_admin` position (no new permission type, no
     * per-run ownership — a run belongs to the environment, not a user)".
     * That gate is the door's, not this method's. Re-arming a run the
     * platform recorded as terminally failed is a real decision, which is why
     * "who asked, and why" is part of the signature rather than the ruling's
     * `restoreConsumedSuspension(runId)` shorthand: the implementation's
     * trace records both, and writes `not recorded` when `requestedBy` is
     * absent — itself something an operator can find later.
     *
     * **Optional, deliberately** — for the reason {@link cancelRun} is: a
     * service that does not declare this member has NO operator door for it,
     * and a door MUST probe for presence and refuse fail-closed when it is
     * absent, never answer a restore it could not dispatch.
     *
     * **The result is deliberately NARROWER than the implementation's.** The
     * engine answers its own wider `SuspensionRestoreResult` — a closed
     * eight-member refusal vocabulary plus the restored run's flow, node and
     * consumption time. That type lives with the engine and is not moved
     * here (#16495, route (i)): `refusal` is typed as the string the
     * implementation answers, not as an enumeration this contract would have
     * to keep in step, and the wider type satisfies this one under
     * `implements`. What a door needs is here — `restored`, the `runId`
     * echoed, the refusal code and its one-sentence `reason`. A second
     * consumer that needs the vocabulary itself is a spec card, never a
     * widening at a call site.
     *
     * @param runId - The run to re-arm (its `sys_automation_run` row)
     * @param options.requestedBy - Who asked; logged, `not recorded` when
     *   absent
     * @param options.reason - Why; logged the same way
     * @returns `restored: true` only when a suspension was actually put back
     *   by THIS call, and then `refusal` is absent; otherwise
     *   `restored: false` with `refusal` naming the code the implementation
     *   observed. `reason` is always present, both ways — one sentence naming
     *   what was observed, so an operator whose repair is refused can tell
     *   "this run is fine" from "this run is beyond this verb" from "I could
     *   not read the store".
     */
    restoreConsumedSuspension?(
        runId: string,
        options?: { requestedBy?: string; reason?: string },
    ): Promise<{
        /** `true` only when a suspension was actually put back by THIS call. */
        restored: boolean;
        /** The run id, echoed. */
        runId: string;
        /**
         * The refusal code the implementation observed (its own closed
         * vocabulary — see above); absent exactly when `restored` is `true`.
         */
        refusal?: string;
        /** One sentence naming what was observed — always present, both ways. */
        reason: string;
    }>;

    /**
     * **The READ-ONLY half of the operator exit** (#15358; ruled B′,
     * 2026-09-07): would {@link restoreConsumedSuspension} have a consumed
     * suspension to put back for this run? It re-arms nothing, moves nothing
     * and records nothing — asking is free, and asking twice answers twice.
     *
     * It is read from the SAME witnesses the restore verb reads, which is the
     * whole reason a door may act on it: what this member calls repairable IS
     * what that verb restores. ⚠️ It judges what SURVIVES, never whether
     * re-arming would be safe at this instant — the restore verb keeps its own
     * pre-flight.
     *
     * **Why a door needs it, and no status stamp will do.** The resume door's
     * `400 FLOW_FAILED` details carry `repairable`
     * (`ResumeFailureDetailsSchema`, `api/automation-api.zod.ts`). On the exit
     * that consumed its OWN pause and then threw, `AutomationResult.status` is
     * `'stranded'` and that word answers the question by itself. On the subflow
     * DELEGATION exit it cannot: a caller resumes the PARENT, the signal is
     * forwarded down, the child strands, and the parent frame answers with no
     * `status` at all — deliberately, because nothing re-arms an ancestor by
     * resuming it and stamping `'stranded'` there would send an operator to
     * retry a recovery that cannot succeed. Since #15222 that parent's consumed
     * pause IS journalled and the restore verb re-arms the whole chain as one
     * unit, so the run is repairable while carrying no word that says so. The
     * door asks THIS member for those exits instead of inferring an answer
     * from the absence of a stamp.
     *
     * ⛔ **Asked per run; never inferred from a run's position in a subflow
     * tree.** A cascade-failed ancestor is journalled exactly when the
     * descendant whose failure consumed its pause is itself repairable, so
     * "is an ancestor" predicts nothing.
     *
     * **The result is deliberately NARROWER than the implementation's**, for
     * the reason {@link restoreConsumedSuspension}'s is (#16495, route (i)):
     * the engine answers its own wider type — the pause a restore would
     * re-arm, which of the two witnesses answered, when the suspension was
     * consumed, and a closed refusal vocabulary whose members a consumer that
     * branches on `repairable` alone reads wrong in both directions. That type
     * lives with the engine and is not moved here; `reason` is typed as the
     * string the implementation answers, not as an enumeration this contract
     * would have to keep in step, and the wider type satisfies this one under
     * `implements`. A consumer that needs the vocabulary itself is a spec
     * card, never a widening at a call site.
     *
     * **Optional, deliberately**, and its absence is FAIL-CLOSED for a door:
     * a service that does not declare this member cannot be asked, and a door
     * that cannot ask answers `repairable: false` — ⛔ never `true`, because
     * promising a repair verb that will refuse is worse than promising
     * nothing, and ⛔ never by dropping the member, which would be
     * indistinguishable from a server that predates the field. Absence of the
     * discriminator is not evidence of anything.
     *
     * @param runId - The run to ask about (its `sys_automation_run` row)
     * @returns `repairable: true` when a consumed-suspension snapshot is held
     *   for the run and the restore verb would put it back; otherwise
     *   `repairable: false` with `reason` naming what the implementation
     *   observed. `runId` is echoed both ways.
     * @throws when a store cannot be read. An unreadable store is UNKNOWN,
     *   ⛔ not "nothing to restore" — a verdict that turned an outage into an
     *   absence would send an operator to give up on a run that is repairable.
     *   A door that must still answer treats the rejection the way it treats
     *   absence, fail-closed, and says so where it does it.
     */
    inspectConsumedSuspension?(runId: string): Promise<{
        /**
         * `true` exactly when a consumed suspension survives for this run and
         * {@link restoreConsumedSuspension} would put it back.
         */
        repairable: boolean;
        /** The run id, echoed. */
        runId: string;
        /**
         * What the implementation observed when it answers `false` (its own
         * closed vocabulary — see above); absent on the `true` arm.
         */
        reason?: string;
    }>;
}
