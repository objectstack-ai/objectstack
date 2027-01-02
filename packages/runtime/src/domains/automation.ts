// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `/automation` domain — extracted dispatcher body (ADR-0076 D11 step ③,
 * PR-6). Bridges to the `automation` service (flow CRUD, trigger/execute,
 * runs history, pause/resume, and the two operator run-lifecycle verbs
 * (cancel / restore-suspension, #13953) — ADR-0018/0019/0022 surfaces). Route-order
 * subtlety preserved verbatim: `/actions`, `/connectors` and `/_status`
 * MUST precede the `/:name → getFlow` catch-all, or a flow literally named
 * "actions"/"connectors" would shadow them.
 */

import {
    carryAdmittedSession,
    shouldDenyAnonymous, ANONYMOUS_DENY_STATUS, ANONYMOUS_DENY_CODE, ANONYMOUS_DENY_MESSAGE,
    matchInboundHookRoute, PackageScopedNameRefusedError,
} from '@objectstack/core';
// [#22773] The inbound-hook door, handed the one route the floor admits.
import { handleInboundHookRequest } from './automation-hooks.js';
import { buildApiError } from '../error-envelope.js';
import {
    admitAutomationAddress,
    automationAddressRegistryOf,
    bareNameAdmission,
    readAutomationAddress,
    automationRouteAllow,
    AUTOMATION_DOOR_LITERALS,
    type AutomationAddressRefusal,
    type AutomationAddressRegistry,
    type AutomationAddressSlot,
} from './automation-address.js';
// [#31696] One holder's flow of a shared name, served from its own slot; a
// start's admission walks callees from the calling flow's package.
import { flowSlotView, flowWalkReads, runSlotView } from '../flow-slot-view.js';
// [ADR-0126 §5] The shared activation write-authority gate — one
// implementation, one refusal envelope, per-door wording. See its header for
// the posture rule and the measurement behind it (commit 02b41232d).
import { toggleEnabledTypeMessage, refuseUngrantedActivationWrite, FLOW_ACTIVATION_SUBJECT, readEffectiveTenancyPosture, activationCaller } from './activation-gate.js';
// [ADR-0131 D3 · D12 items 7–8] The walled refusal's one predicate: under a
// wall the environment's metadata, flow definitions included, is the platform
// operator's. The same verdict every `/meta` and `/packages` write door asks.
import { handlerSourceWithheldFrom, installedManifestsOf, pairOf, walledCatalogWriteVerdict, withoutHandlerSources, type InstalledPackageSource } from '@objectstack/metadata-core';
// [#19874] What the run-lifecycle refusal names as the remedy is read off the
// SAME inputs the platform-admin derivation reads — the requested posture, the
// wall predicate, the declared-administrator variable and the set name — so
// the sentence cannot name a remedy the resolver does not honour.
import { CONNECTOR_ENV_CREDENTIALS_ENV, PLATFORM_OWNER_EMAIL_ENV, resolveTenancyPosture } from '@objectstack/types';
import { postureEnforcesWall, type TenancyPosture } from '@objectstack/spec/security';
import { ADMIN_FULL_ACCESS } from '@objectstack/spec/identity';
import { CoreServiceName } from '@objectstack/spec/system';
import type { AutomationResult, ConnectorConnectionRequest, IAutomationService, ISecurityService, ScreenSpec } from '@objectstack/spec/contracts';
import { RESUME_OPERATOR_ADMISSION } from '@objectstack/spec/contracts';
// [#23501] The served list read's contract — the facts a package refusal names.
import type { MetadataProtocol } from '@objectstack/spec/api';
import { isServiceServeable } from '../service-serveable.js';
// [#27237] Route rule 5 — the connector credential door's closed query set.
import { unknownQueryParamRefusalMessage } from '@objectstack/rest';
import {
    validationFailure, validationFailureDetails, fieldsFromZodIssues, VALIDATION_FAILED_STATUS,
} from '../validation-failure.js';
import { ExecutionStatus } from '@objectstack/spec/automation';
import { unregisteredNotifyChannels } from '@objectstack/lint';
import { ListRunsRequestSchema, RecordUpdateStartsRequestSchema, standardErrorCodeForHttpStatus } from '@objectstack/spec/api';
import { recordNotFoundError } from '@objectstack/metadata-protocol';
import type { ResumeFailureDetails } from '@objectstack/spec/api';
import { parseEnumParam, parseIntegerParam, parseStringParam } from '../query-param.js';
import { capabilityUnavailable } from './unavailable.js';
import { isSyncRunDoor, refuseUngrantedSyncRun, respondToSyncRun } from './automation-sync-run.js';
import { isSourceTrialDoor, refuseUngrantedSourceTrial, respondToSourceTrial } from './automation-source-trial.js';
import { isSyncPurgeDoor, refuseUngrantedSyncPurge, respondToSyncPurge } from './automation-sync-purge.js';
// [#9446] The ONE #9378 status table, now shared with the `/actions` door.
import {
    classifyFlowRefusal,
    flowFailureDetails,
    flowFailureEnvelope,
    flowFailureMessage,
    flowIsUnknown,
    flowNotFoundMessage,
    isPausedRun,
    FLOW_NOT_FOUND_STATUS,
} from '../flow-dispatch-status.js';
// Who may START a flow by name — the one rule the trigger door, the action door
// and the declared endpoint share (the maintainer's ruling, letters B and A).
import { flowStartRefusal, membershipStartRefusal, systemStartMark, type FlowStartActionDeclaration } from '../flow-start-admission.js';
import { flowRunPermissionSetAddresses, flowRunPrincipal } from '../flow-run-principal.js';
import { DELEGATED_RESUME_DENY_CODE, DELEGATED_RESUME_DENY_STATUS, delegatedResumeRefusal } from '../delegated-resume-admission.js';
import { PAUSED_RUN_STORE_DOWN_MESSAGE, pausedRunMembership, pausedRunStoreIsDown, runAddressReads } from '../paused-run-organization-admission.js';
import { grantReachesPausedRun, runReadsFor } from '../run-read-organization-scope.js';
import { withSuppliedRecordAdmission } from '../resume-record-admission.js';
// ADR-0143 D5 · ruling A (record 6548764795) — which credential admitted the
// caller, read the way the api-action forward table reads it.
//
// Flow start admission's third question, the row a start addresses: the action
// door's caller-scope read and refusal, asked by every door that starts a flow
// by name (`../flow-start-admission.ts`).
import {
    apiForwardCredentialKind,
    callData,
    collectActionDeclarations,
    readMergedItems,
    refuseUnreadableFlowStartRecords,
    type FlowStartRecordKeys,
} from '../action-execution.js';
import { withShippedFlowStarters } from '../shipped-action-declarations.js';
// [#43185] The records a screen's answer names, read as the caller at resume.
import { isRunReadyToContinue, READY_TO_CONTINUE_MESSAGE } from '../run-ready-to-continue.js';
import { refuseUnreadableScreenInput } from '../screen-input-caller-reads.js';
// [#12156] ADR-0126 §7.1 clone — the whole-definition copy, the keys it must
// not carry forward, the same-name refusal and the references notice.
import {
    cloneFlowDefinition,
    flowCloneCredentialRefusal,
    literalFlowCredentialHoldings,
    type FlowCloneCredentialSource,
    flowCloneNameTakenMessage,
    FLOW_CLONE_NAME_TAKEN_STATUS,
    FLOW_CLONE_NOTICE,
    FLOW_CLONE_NOTICE_CODE,
} from '../flow-clone.js';
// [#28149, ADR-0146 D4] The clone body's declaration (its closed member set)
// and the target rule every "new similar" door shares.
import { CloneFlowRequestSchema } from '@objectstack/spec/api';
import { newSimilarTargetRefusal, newSimilarTargetRefusalAnswer } from './new-similar-target.js';
import type { HttpProtocolContext, HttpDispatcherResult } from '../http-dispatcher.js';
import { multiReplicaPairCreationRefusal, multiReplicaPackageChangeError } from '../multi-replica-package-refusal.js';
import type { DomainHandlerDeps, DomainRoute } from '../domain-handler-registry.js';
import { readDispatchedBody } from '../deferred-request-body.js';
// [#9416, #25821, #25976] The one value-shape check every door that starts or
// resumes a run asks — shared with the action door, so it lives beside both.
import { objectValueFailure } from '../object-value-shape.js';
// [#20552] The per-type credential redaction every metadata read exit applies,
// and its write-path inverse — reused, never restated, for the definitions this
// domain serves and overwrites.
import { carryForwardRedactedValues, redactMetadataItem } from '@objectstack/metadata-protocol';
// [#20679] Only the verdict's SIGNATURE — the locked-base refusal is asked of
// the `protocol` service at request time, never re-derived here.
import type { ObjectStackProtocolImplementation } from '@objectstack/metadata-protocol';
import { catalogNotImplemented } from './own-door-bridge.js';

/**
 * Translate a trigger request body into the canonical `AutomationContext` the
 * engine expects, and forward the caller's resolved identity.
 *
 * [#4127] ONE construction point for BOTH trigger routes. It used to live
 * inline in `POST /:name/trigger` while `POST /trigger/:name` — the legacy
 * shape, and the one `client.automation.trigger()` calls — passed the raw HTTP
 * body straight to `execute(name, body)`. Two consequences, both silent:
 *
 *  - The `{ recordId, objectName, params }` translation never ran, so flow
 *    variables (`params.recordId`, the `<object>Id` alias) resolved from
 *    nothing.
 *  - No identity was forwarded. A flow's default `runAs` is `'user'`, and a
 *    `runAs:'user'` run whose trigger resolved no user has its data operations
 *    REFUSED (#3760, fail-closed) — so the SDK's `automation.trigger()` could
 *    not successfully run any data-touching flow, while the other route could.
 *    service-automation's own comment claims "most trigger surfaces (REST
 *    action / trigger endpoint) already resolve the full envelope"; for this
 *    endpoint that was not true.
 *
 * Identity forwarding is the FULLY-RESOLVED envelope, not just the user id, so
 * a `runAs:'user'` flow enforces RLS exactly as the triggering user — their
 * positions/permissions/tenant, not a member fallback (#1888). The engine
 * elevates to a system principal only when the flow declares `runAs:'system'`.
 *
 * [#5040 E5] Exported — the declarative endpoint executor
 * (`../endpoint-executor.ts`) triggers flows too, and must send the SAME
 * context this route sends or a `type: 'flow'` endpoint becomes a second
 * trigger dialect with its own identity-forwarding bugs. Exporting it is the
 * whole point: the alternative (a second builder over there) is the shape
 * #4127 above was written to remove.
 *
 * [#19846] It also states `callerParamKeys` — which keys of the params bag the
 * caller supplied, as opposed to the row id this builder seeds — so every route
 * sharing it carries the same caller-provenance signal.
 *
 * [#25821, #25976] A body, or a `params`, that is not a JSON object is refused
 * here, thrown as the validation failure both dispatcher exits and the endpoint
 * executor answer as `400 VALIDATION_FAILED` + `fields[]`. Every door that
 * builds its context here calls this before `execute()`, so a refused trigger
 * dispatches nothing and leaves no run row. See {@link objectValueFailure}.
 */
export function buildAutomationContext(body: any, context: HttpProtocolContext): Record<string, unknown> {
    // [#25976] The BODY must be an object before its keys mean anything. This
    // read used to be `body && typeof body === 'object' ? body : {}`, so a JSON
    // string body dispatched the flow with an EMPTY bag, and an array passed the
    // `typeof` guard and reached the flat-body branch below, which forwarded its
    // indices as params. The resume door refuses the same body (#9416); this
    // asks the same function. `undefined` / `null` stay the legal bodyless
    // trigger, so `?? {}` survives for exactly those two.
    const bodyFailure = objectValueFailure('(body)', body ?? {});
    if (bodyFailure) {
        throw validationFailure(`Invalid trigger body — ${bodyFailure.message}`, [bodyFailure]);
    }
    const ctxBody = (body ?? {}) as Record<string, any>;
    // [#25821] The params bag must be an object before anything is read from
    // it. The read below used to be `params && typeof params === 'object'`, so
    // a string became an EMPTY bag and the flow ran with no inputs, an array
    // was spread into an index-keyed bag, and a falsy value (`null`, `0`,
    // `false`, `""`) took the flat-body branch, which forwarded the body's
    // other keys instead. The resume door refuses the same class on its own
    // object-valued keys (#9416); this asks its question through the same
    // function. `undefined` is absent, as there — the flat-body branch below
    // still serves a body with no `params` key.
    const paramsFailure = objectValueFailure('params', ctxBody.params);
    if (paramsFailure) {
        throw validationFailure(
            `Invalid trigger body — \`params\` ${paramsFailure.message}`,
            [paramsFailure],
        );
    }
    // `{recordId, objectName, params}` (the UI/SDK request shape) → the
    // canonical AutomationContext shape:
    //  - `recordId` is exposed in `params.recordId` AND aliased to
    //    `<objectName>Id` (camelCase) so flow variables like `leadId`,
    //    `caseId`, `opportunityId` resolve from a single REST contract.
    //  - `objectName` maps to the canonical `object` field.
    const recordId = ctxBody.recordId;
    const objectName = ctxBody.objectName ?? ctxBody.object;
    const baseParams: Record<string, any> = ctxBody.params !== undefined ? { ...ctxBody.params } : {};
    // Back-compat: when callers POST a flat body (no `params` wrapper),
    // forward unknown top-level keys as flow params so the original
    // `{ foo: 'bar' }` payload is not silently dropped.
    if (ctxBody.params === undefined) {
        const reserved = new Set(['recordId', 'objectName', 'object', 'event', 'params']);
        for (const [k, v] of Object.entries(ctxBody)) {
            if (reserved.has(k)) continue;
            if (baseParams[k] === undefined) baseParams[k] = v;
        }
    }
    // [#19846] The keys the CALLER supplied, read before the row-id seeds below
    // are added — `AutomationContext.callerParamKeys`, so the screen node's
    // headless verdict is told rather than left to infer it from the merged
    // bag. The two row-id keys this door defines (`recordId` and the
    // `<objectName>Id` alias) stay out even when the caller's own bag names
    // them: the console mirrors the launched row's id into `params.recordId`,
    // and that is the row being addressed, not a screen being answered.
    const alias = recordIdAlias(objectName);
    const callerParamKeys = Object.keys(baseParams).filter((k) => k !== 'recordId' && k !== alias);
    if (recordId !== undefined && baseParams.recordId === undefined) {
        baseParams.recordId = recordId;
    }
    if (recordId !== undefined && alias !== undefined) {
        if (baseParams[alias] === undefined) baseParams[alias] = recordId;
    }

    const automationContext: Record<string, unknown> = {
        params: baseParams,
        callerParamKeys,
        object: objectName,
        event: ctxBody.event ?? 'manual',
    };
    const ec = (context as any)?.executionContext;
    const userIdFromAuth = (context as any)?.user?.id ?? (context as any)?.userId ?? ec?.userId;
    if (userIdFromAuth) automationContext.userId = userIdFromAuth;
    if (Array.isArray(ec?.positions) && ec.positions.length) automationContext.positions = ec.positions;
    if (Array.isArray(ec?.permissions) && ec.permissions.length) automationContext.permissions = ec.permissions;
    Object.assign(automationContext, flowRunPermissionSetAddresses(ec));
    if (ec?.tenantId) automationContext.tenantId = ec.tenantId;
    // [ADR-0093 D8.1, as amended] The caller's membership set, already
    // resolved for this request — forwarded, never re-derived, and forwarded
    // EMPTY too: an empty set is the answer "no current membership", which the
    // organization wall reads under every posture. So the run's data operations
    // are judged by the membership rule as this request is.
    // `SeededRunContext.accessible_org_ids` (`@objectstack/service-automation`)
    // names its readers.
    if (Array.isArray(ec?.accessible_org_ids)) automationContext.accessible_org_ids = [...ec.accessible_org_ids];
    // [#28099] The caller's posture rung, already resolved beside the grants
    // above — forwarded, never re-derived or raised, absent when the request
    // carries none. The run carries those grants, so its setup does not
    // re-resolve them and this is the only way it gets one.
    // `AutomationContext.posture` names its readers.
    if (typeof ec?.posture === 'string' && ec.posture.length > 0) automationContext.posture = ec.posture;
    // [ADR-0151 D3 · ADR-0090 D10] The principal the run is started as,
    // forwarded beside the grants for the same reason: the run carries the
    // caller's grants, so what those grants are travels beside them: an AI
    // service account's kind; for an OAuth-delegated agent its kind, its
    // delegator and its scope ceiling as the run's grants. See `flowRunPrincipal`; read by
    // `runPrincipalKind` and `runOnBehalfOf` (`@objectstack/service-automation`).
    Object.assign(automationContext, flowRunPrincipal(ec));
    // The system-start mark, read off the server-built execution context alone
    // (`systemStartMark`): only the system principal with no user, no
    // principal kind, no guest position, no flow run and no app-automation
    // elevation. Never a request key.
    if (!userIdFromAuth) Object.assign(automationContext, systemStartMark(ec));
    // [#22450] The caller's language, already resolved (the request's
    // `Accept-Language` first, then the `localization` settings) — forwarded,
    // never re-derived, so a refused run's message renders in the language of
    // the console around it. `AutomationContext.locale` names its reader.
    if (typeof ec?.locale === 'string' && ec.locale.length > 0) automationContext.locale = ec.locale;
    // [#30213] The administrator an impersonation session names — attribution
    // only, forwarded so the run's writes record who was at the keyboard while
    // `userId` stays the impersonated user. Absent on the user's own request.
    // `AutomationContext.impersonatedBy` names its readers.
    if (typeof ec?.impersonatedBy === 'string' && ec.impersonatedBy.trim()) automationContext.impersonatedBy = ec.impersonatedBy.trim();
    // The session that admitted the caller, for the hooks of the run's own
    // writes (`admitted-session.ts`, `@objectstack/core`).
    return carryAdmittedSession(ec, automationContext);
}

/**
 * The camelCase `<objectName>Id` alias {@link buildAutomationContext} seeds the
 * row id under (`crm_lead` → `crmLeadId`), or `undefined` when the start names
 * no object. ONE spelling, read by the builder to seed it and by
 * {@link flowStartRecordKeys} to judge what it carries.
 */
function recordIdAlias(objectName: unknown): string | undefined {
    return objectName
        ? `${String(objectName).replace(/_([a-z])/g, (_: string, c: string) => c.toUpperCase())}Id`
        : undefined;
}

/**
 * What a context {@link buildAutomationContext} built hands the run as the row
 * it addresses: the object the start names (`object`) and the value under each
 * row slot this builder defines, `params.recordId` and the `<object>Id` alias,
 * read off the BUILT bag, so a caller's own `params` value in a slot is the one
 * judged, exactly as the run receives it. Read by the trigger routes and a
 * declared `type: 'flow'` endpoint, which share the builder, for flow start
 * admission's third question (`refuseUnreadableFlowStartRecords`).
 *
 * `inputs` is the whole built `params` bag, row slots included: every value
 * the run's input variables are bound from, each judged against the object
 * the flow's own definition reads it from, where it declares one.
 *
 * [#43185] `screenAnswers` is the context's own `callerParamKeys`: the keys that
 * can answer a screen ahead of its pause, row slots left out.
 */
export function flowStartRecordKeys(automationContext: Record<string, unknown>): {
    objectName: unknown;
    recordKeys: FlowStartRecordKeys;
    inputs: FlowStartRecordKeys;
    screenAnswers: readonly string[];
} {
    const params = (automationContext.params ?? {}) as Record<string, unknown>;
    const objectName = automationContext.object;
    const alias = recordIdAlias(objectName);
    const recordKeys: Array<readonly [string, unknown]> = [['recordId', params.recordId]];
    if (alias !== undefined) recordKeys.push([alias, params[alias]]);
    const screenAnswers = (automationContext.callerParamKeys ?? []) as readonly string[];
    return { objectName, recordKeys, inputs: Object.entries(params), screenAnswers };
}

export function createAutomationDomain(deps: DomainHandlerDeps): DomainRoute {
    return {
        prefix: '/automation',
        handler: (req, context) =>
            handleAutomationRequest(deps, req.path.substring(11), req.method, req.body, context, req.query),
    };
}

/**
 * [#7900] The system object whose READ grant governs automation RUN STATE —
 * the durable row `service-automation` writes for every suspended run, whose
 * `variables_json` column holds the very snapshot `GET /:name/runs/:runId`
 * hands back (`sys-automation-run.object.ts`).
 *
 * It is named here because the two are ONE policy with two doors, not two
 * policies: reading the row through `/data/sys_automation_run` has always
 * answered with this object's permissions, while the `/automation` door asked
 * only "are you authenticated?".
 */
export const AUTOMATION_RUN_OBJECT = 'sys_automation_run';

/** [#7900] Refusal vocabulary for the run-state read gate (ADR-0112: code AND status). */
const RUN_READ_DENY_STATUS = 403;
const RUN_READ_DENY_CODE = 'PERMISSION_DENIED';
const RUN_READ_DENY_MESSAGE =
    `Reading automation run state requires read access to '${AUTOMATION_RUN_OBJECT}'.`;

/**
 * [#7968 / #19987] What admits a caller to a paused run, stated ONCE for the
 * two doors onto a pause: reading its screen and resuming it. Both refusals
 * end with these exact words, because both ask the one question
 * {@link pausedRunStanding} answers.
 *
 * The two halves are BOTH named. A caller refused here is either the wrong
 * person or an operator without the grant, and a message naming only the grant
 * would tell the end user the flow paused for to go ask for operator tooling —
 * the exact misdirection this gate exists to avoid. It still names no
 * position, permission set or identity (#7450): what it lists is what would
 * admit ANY caller, not what this one is missing.
 */
const PAUSED_RUN_REQUIREMENT =
    'requires being the identity that triggered the run, '
    + `or read access to '${AUTOMATION_RUN_OBJECT}'.`;

/**
 * [#7968] The screen route's own refusal text — same `code` and `status` as
 * the run-state reads, a different sentence, because a different question was
 * asked. Byte-identical to what it was before #19987 factored the requirement
 * out: only the verb phrase is this route's own.
 */
const SCREEN_READ_DENY_MESSAGE = `Reading a paused run's screen ${PAUSED_RUN_REQUIREMENT}`;

/**
 * [#19987] The resume door's refusal text: the screen read's `code`, `status`
 * and requirement, word for word, under the verb the caller actually used.
 * A resume refused with "Reading a paused run's screen …" would name an
 * operation the caller did not attempt — the misdirection #11666 removed from
 * the toggle door, where one shared sentence named a verb the caller never
 * used.
 */
const RESUME_DENY_MESSAGE = `Resuming a paused run ${PAUSED_RUN_REQUIREMENT}`;

/**
 * [#7900] Which `/automation` GET routes serve `sys_automation_run`-class data.
 *
 * Declared as ONE predicate rather than a check per branch on purpose — the
 * whole point of the ruling is that this domain gets one policy, and a policy
 * spelled out at three call sites is three policies that happen to agree today.
 * `parts` is the flow-scoped path split (`parts[0]` is the flow name).
 *
 *   `/:name/runs`         → listRuns, an `ExecutionLogEntry[]`
 *   `/:name/runs/:runId`  → getRun,   an `ExecutionLogEntry` served verbatim
 *
 * `/:name/runs/:runId/screen` is deliberately NOT here — [#7968] it is gated,
 * but on a DIFFERENT question (`refuseUnrelatedScreenRead`): the run's own
 * trigger identity, with this grant as an operator override. Adding it here
 * would apply the grant alone and lock out the end user the flow paused for.
 * [#19987] The write on the same pause, `POST /:name/runs/:runId/resume`, asks
 * that same question (`refuseUnrelatedResume`) and is not here for the same
 * reason.
 */
function isRunStateRead(parts: string[], method: string): boolean {
    if (method !== 'GET') return false;
    if (parts.length < 2 || parts[1] !== 'runs') return false;
    // `/:name/runs` (listRuns) and `/:name/runs/:runId` (getRun) — nothing deeper.
    return parts.length === 2 || parts.length === 3;
}

/**
 * [#7900] Ask the SAME question the other door answers with: may this caller
 * READ `sys_automation_run`?
 *
 * The BOOLEAN the two gates in this file share. [#7968] split it out of
 * {@link refuseUngrantedRunRead} when a second route needed the identical
 * question under a different refusal sentence: the run-state reads refuse when
 * the answer is no, while the screen route treats it as the OPERATOR OVERRIDE
 * half of a two-half gate. Two refusals, one implementation — a second copy of
 * the resolution/feature-detection/fail-closed logic would be a second policy
 * that happens to agree today, which is the shape the #7900 ruling exists to
 * remove.
 *
 * ## Why `explain`, and why nothing new was built
 *
 * `ISecurityService` is the contract for exactly this: "the query surface that
 * lets code OUTSIDE the ObjectQL engine middleware ask the same questions the
 * middleware answers when it enforces access", with a standing instruction that
 * a consumer re-deriving any of these answers locally will drift. `explain` runs
 * the same permission-set resolution, the same `PermissionEvaluator` and the
 * same RLS compiler the middleware runs — `allowed` is `!capsDeny &&
 * crudAllowed && !denyAll && !delegatorMissing` over that shared machinery — so
 * this gate cannot answer differently from the `/data` door by drifting. The
 * slot is already on `DomainHandlerDeps` (`domains/meta.ts` resolves it the same
 * way for ADR-0106 masking), so no new cross-package seam exists to invent.
 *
 * ⛔ It is deliberately NOT a per-field filter of the run's `variables` map —
 * rejected by the ruling, on the card's own measurement that the map's keys
 * (`.`, `record`, `previous`, `$runId`, seeded inputs) are not decidably
 * record fields.
 *
 * ## The three non-denials, each of which is a decision
 *
 * 1. **System context passes.** The middleware's very first act is
 *    `if (opCtx.context?.isSystem) return next()`. A gate that refused what the
 *    object read admits would not be convergence.
 * 2. **No security service ⇒ no grant to require.** In a deployment without
 *    `plugin-security` there is no object-permission system at all, so
 *    `/data/sys_automation_run` is itself ungated: "authenticated is enough" is
 *    what BOTH doors answer, and refusing here would make them disagree in the
 *    other direction. The contract mandates this tolerance ("Consumers MUST
 *    tolerate absence"). Same for a partial implementation that omits `explain`.
 * 3. **An `explain` THROW is a denial, not a pass.** This is an
 *    access-narrowing answer, so it fails CLOSED — the stance `plugin-security`
 *    itself takes when an object's posture cannot be resolved (#3545).
 *
 * ## The one place this is STRICTER than the door it converges on
 *
 * The middleware skips its CRUD gate entirely for an authenticated caller whose
 * permission-set resolution comes back EMPTY (`if (permissionSets.length > 0)`),
 * while `explain` runs `checkObjectPermission` over that empty list and gets
 * `false`. ADR-0090 D5's additive baseline plus the post-resolution fallback
 * make an empty resolution reachable only on a deployment that configures NO
 * baseline permission set at all — and on that deployment this surface refuses
 * where `/data` falls open. Left as-is deliberately: the divergence is in the
 * closed direction on the door this card was filed about, and closing it the
 * other way would mean re-deriving the middleware's own empty-set rule here,
 * which is the drift `ISecurityService` exists to prevent.
 */
async function mayReadRunState(
    deps: DomainHandlerDeps,
    context: HttpProtocolContext,
): Promise<boolean> {
    const ec = context?.executionContext;
    if (ec?.isSystem === true) return true;

    const security = await deps.resolveService(context, 'security').catch(() => undefined) as
        Partial<ISecurityService> | undefined;
    if (!security || typeof security.explain !== 'function') return true;

    try {
        const decision = await security.explain({ object: AUTOMATION_RUN_OBJECT, operation: 'read' }, ec);
        return decision?.allowed === true;
    } catch {
        return false;
    }
}

/**
 * [#7900] The run-state read gate itself: {@link mayReadRunState} as a guard
 * clause.
 *
 * Returns a refusal result when the answer is no, `undefined` when the read may
 * proceed — so the caller reads as a guard clause and no route can accidentally
 * consume a "denied" as a value.
 */
async function refuseUngrantedRunRead(
    deps: DomainHandlerDeps,
    context: HttpProtocolContext,
): Promise<HttpDispatcherResult | undefined> {
    if (await mayReadRunState(deps, context)) return undefined;

    // The refusal names the GRANT it wants and nothing about the caller — no
    // positions, no permission-set names (#7450: a denial must not answer the
    // caller's authorization topology).
    return {
        handled: true,
        response: deps.error(RUN_READ_DENY_MESSAGE, RUN_READ_DENY_STATUS, { code: RUN_READ_DENY_CODE }),
    };
}

/**
 * [#10145] ADR-0066 D1's authoring capability, required by the `/automation`
 * DEFINITION writes.
 *
 * The same key the sibling metadata doors already demand — `PUT /meta/:type/:name`
 * on both of its transports (#6603 REST, #7019 dispatcher), `POST /meta/_migrate-stored`,
 * and every state-changing `/packages` route (#7033). A flow IS authored metadata:
 * the domain's own `GET /` audit note says so in as many words ("Flow definitions
 * are metadata and are governed on the metadata plane (`/meta`, ADR-0106)"), and
 * that note settled the READ posture while leaving the WRITE half of the same
 * sentence unstated. This is that half.
 */
const FLOW_AUTHORING_CAPABILITY = 'manage_metadata';

/** [#10145] Refusal vocabulary for the authoring-write gate (ADR-0112: code AND status). */
const FLOW_WRITE_DENY_STATUS = 403;
const FLOW_WRITE_DENY_CODE = 'PERMISSION_DENIED';
const FLOW_WRITE_DENY_MESSAGE =
    `Authoring automation flows requires the \`${FLOW_AUTHORING_CAPABILITY}\` capability.`;

/**
 * [#11666] The enablement arm's own refusal text — the same capability, the
 * same `code` and the same `status` as {@link FLOW_WRITE_DENY_MESSAGE}, and a
 * different sentence, because a different operation was attempted.
 *
 * ⛔ Copy, not policy. The ruling commit 266436a7f landed put `POST /:name/toggle` into the
 * authoring write set and that classification is untouched here: the same
 * callers are refused, with the same `PERMISSION_DENIED` and the same 403.
 * What moves is only what a refused caller is TOLD. Switching a shipped flow
 * OFF was answered with "Authoring automation flows requires …" — accurate
 * about the policy, and naming a verb the caller did not use.
 *
 * Shaped on {@link SCREEN_READ_DENY_MESSAGE} (#7968) one screen up: a second
 * constant for a second question, rather than a reworded shared one. Rewording
 * the shared sentence was considered and declined — it reads correctly for the
 * authoring writes that reach it (`PUT /:name`, `DELETE /:name`, and
 * [#12156]'s `POST /:name/clone`), and widening it to cover both would degrade
 * it for every one of them in order to fix one.
 *
 * It satisfies #7450 exactly as its sibling does: it names the capability that
 * would admit ANY caller, and nothing about this one.
 */
const FLOW_ENABLEMENT_DENY_MESSAGE =
    `Enabling or disabling an automation flow requires the \`${FLOW_AUTHORING_CAPABILITY}\` capability.`;

/**
 * [#11666] Is THIS request the enablement door, `POST /automation/:name/toggle`?
 *
 * Extracted so the question is asked once. {@link isFlowAuthoringWrite} needs
 * it to decide whether the route is gated at all, and
 * {@link refuseUngrantedFlowWrite} needs the SAME answer to decide which
 * sentence the refusal carries — and this file's own rule is that a question
 * spelled at two call sites is two questions that happen to agree today.
 *
 * ⛔ The truth table is commit 266436a7f's, moved nowhere: the exclusion of
 * `parts[0] === 'trigger'` and the absence of any depth bound are that arm's,
 * for that arm's reasons, restated below where they are read.
 */
function isFlowEnablementWrite(parts: string[], method: string): boolean {
    return method === 'POST' && parts[1] === 'toggle' && parts[0] !== 'trigger';
}

/**
 * [#10145] Which `/automation` routes the `manage_metadata` write set covers.
 *
 * One predicate, for the reason {@link isRunStateRead} is one predicate: this
 * domain gets one policy per data class, and a policy spelled at three call
 * sites is three policies that happen to agree today. [commit 266436a7f] That is why the
 * toggle ruling below was one arm here rather than a fourth copy of the policy.
 *
 *   `POST   /`             → registerFlow    (create)
 *   `PUT    /:name`        → registerFlow    (update)
 *   `DELETE /:name`        → unregisterFlow  (deregister)
 *   `POST   /:name/toggle` → toggleFlow      (enablement — commit 266436a7f, see below;
 *                                             PACKAGED flows only, #20726: a customer
 *                                             flow's switch is its `status`, via
 *                                             `PUT /:name`)
 *
 * ## [commit 266436a7f] Why `toggle` joins them — ruled, not inferred
 *
 * #10145 left it out and said so in the open, because whether disabling a flow
 * is authoring or operating is a product call rather than a code call. It was
 * filed, MEASURED over HTTP, and ruled (2026-08-23). What the measurement found
 * is the reason the answer is not "it is engine state, so leave it":
 *
 *   - The bit is NOT a row, so no organization wall scopes it. `toggleFlow`
 *     writes an in-process map keyed by flow NAME only; `getFlowRuntimeStates`
 *     reads that same map with no caller, no organization and no argument; and
 *     the automation service is ONE instance per environment.
 *   - So on a real, non-degraded `isolated` posture, a tenant org owner without
 *     this capability switched a shipped flow off and an unrelated tenant in a
 *     DIFFERENT organization — and the platform admin — read it off, in both
 *     directions. Environment-wide reach from an unentitled caller.
 *   - Mitigating but not exculpating: the override is process-local, so a cold
 *     boot reads `enabled: true` again.
 *
 * Disabling a shipped flow is functionally equivalent to deleting it for as
 * long as it stays off, and `DELETE /:name` is already here. No new capability
 * name was minted for it (option C was declined): one predicate, one policy.
 *
 * ⛔ The EXECUTION routes are still deliberately NOT here, and the omission is
 * the ruling rather than an oversight — authoring and executing are different
 * questions, and sweeping a run surface into a metadata gate would lock every
 * ordinary user out of the flows built for them:
 *
 *   - `POST /:name/trigger` and the legacy `POST /trigger/:name` RUN a flow.
 *     They are the door a member's own record action goes through.
 *   - `POST /:name/runs/:runId/resume` resumes a paused run and is already
 *     fail-closed on the suspended node's `resumeAuthority` (#3801 / #5561) —
 *     a second, unrelated gate in front of it would refuse the very user the
 *     flow paused for, which is the mistake #7968 records for the screen read.
 *     [#19987] Its caller gate is the screen read's own question instead (the
 *     run's trigger identity, or the `sys_automation_run` grant), which admits
 *     that user by construction: `refuseUnrelatedResume`.
 *
 * The reads are untouched: `GET /` and `GET /:name` serve flow definitions and
 * keep the posture the #7900 audit recorded for them.
 */
function isFlowAuthoringWrite(parts: string[], method: string): boolean {
    // [#38174] `POST /automation`, the create door, is retired: no branch
    // answers it, so there is nothing for this predicate to gate.
    // [commit 266436a7f] `POST /automation/:name/toggle` — the enablement door.
    //
    // Matched exactly as the ROUTER matches it, not approximately, because a
    // gate narrower than its route is a bypass and a gate wider than its route
    // is an over-block:
    //
    //   - No upper bound on depth. The toggle arm below tests `parts[1] ===
    //     'toggle'` with no length check, so `/:name/toggle/anything` still
    //     reaches `toggleFlow`; `parts.length === 2` here would leave exactly
    //     that spelling ungated.
    //   - `parts[0] === 'trigger'` is excluded. `POST /automation/trigger/:name`
    //     is the LEGACY EXECUTION door and it is answered ABOVE this domain's
    //     toggle arm, so for a flow literally named `toggle` the path
    //     `/automation/trigger/toggle` RUNS that flow. Gating it would over-block
    //     an execution door, which is the one thing the ruling did not do.
    //
    // [#11666] Delegated to `isFlowEnablementWrite` rather than inlined, because
    // the refusal text now asks the same question; under this guard the helper
    // reduces to exactly the `parts[0] !== 'trigger'` it replaces.
    if (method === 'POST' && parts[1] === 'toggle') return isFlowEnablementWrite(parts, method);
    // [#12156] `POST /automation/:name/clone` — the ADR-0126 §7.1 clone door.
    //
    // It CREATES a flow, so it belongs to this set for the same reason
    // `POST /` does, and leaving it out would have been a bypass of the whole
    // #10145 gate rather than a gap in it: the measured escalation there was a
    // tenant org owner without `manage_metadata` registering flow metadata at
    // ENVIRONMENT scope, and a clone door registers flow metadata at
    // environment scope. An ungated clone reproduces that verbatim, with the
    // extra twist that the caller does not even have to author a definition —
    // it copies one the deployment already trusts.
    //
    // Matched exactly as the toggle arm above is, and for the identical
    // reason: no upper bound on depth (the route arm tests `parts[1] ===
    // 'clone'` with no length check, so a gate spelled `parts.length === 2`
    // would leave `/:name/clone/anything` ungated), and `parts[0] !==
    // 'trigger'` so that `POST /automation/trigger/clone` — the LEGACY
    // EXECUTION door for a flow literally named `clone` — is not over-blocked.
    if (method === 'POST' && parts[1] === 'clone') return parts[0] !== 'trigger';
    // `PUT /automation/:name` / `DELETE /automation/:name` — the update and
    // deregister doors. Exactly one segment: a deeper path is a run surface.
    if (method === 'PUT' || method === 'DELETE') return parts.length === 1;
    return false;
}

/**
 * [ADR-0126 §5] Which routes the ACTIVATION gate covers: the enable/disable
 * door, and only it.
 *
 * A second predicate rather than an arm of {@link isFlowAuthoringWrite}
 * because the two ask different questions and cover different route sets. That
 * one asks "is this an authoring write?" (create / update / delete / toggle /
 * clone → `manage_metadata`); this one asks "does this write an INSTALL-WIDE
 * activation row?", which is true of the toggle alone. ⛔ `clone` is
 * deliberately NOT here: a clone creates an ordinary new artifact under a new
 * name (§7.1) and takes nothing away from any tenant, so gating it on the
 * platform operator would refuse the very customization path this refusal
 * message recommends.
 *
 * Spelled exactly like the toggle arm of the predicate above — no upper bound
 * on depth, `parts[0] !== 'trigger'` — for the reasons documented there: a
 * gate narrower than its route is a bypass, and a gate wider than its route
 * over-blocks the legacy execution door.
 */
function isFlowActivationWrite(parts: string[], method: string): boolean {
    if (method === 'POST' && parts[1] === 'toggle') return parts[0] !== 'trigger';
    return false;
}

/**
 * [#10145] The authoring-write gate: refuse a caller without
 * {@link FLOW_AUTHORING_CAPABILITY}.
 *
 * ## What it closes, measured over HTTP
 *
 * On a walled multi-organization deployment (`OS_TENANCY_POSTURE=isolated`) a
 * plain tenant org owner holding `organization_admin` and NOT this capability —
 * the same session answered 403 by `PUT /meta/:type/:name`,
 * `POST /ai/tools/:tool/execute` and `POST /packages/*` — created, modified and
 * DELETED flows here, all 200. Flow metadata is registered at ENVIRONMENT
 * scope, not organization scope, so the write crossed the tenant wall: a
 * shipped flow one tenant deleted read 404 for the actor, for an unrelated
 * tenant AND for the platform admin; an injected flow read 200 for all three.
 * Privilege escalation and cross-tenant metadata mutation in one call.
 *
 * ## Structure — copied from this file's own neighbours, not reinvented
 *
 * Returns a refusal to short-circuit on, `undefined` to proceed, so the caller
 * reads as a guard clause and no route can consume a denial as a value
 * ({@link refuseUngrantedRunRead}'s shape).
 *
 * Engine self-invocation (`isSystem`, never settable from the wire) bypasses,
 * matching `/meta`'s and `/packages`' gates and the run-state gate above: a
 * door that refused what the engine's own metadata loader does would not be
 * convergence. The capability channel is `systemPermissions` — CAPABILITIES,
 * not permission-SET names, which ride `permissions` (#4705).
 *
 * The message names the CAPABILITY it wants and nothing about the caller (no
 * positions, no permission-set names — #7450). [#11666] There are two of them,
 * picked by the arm that was actually refused — the definition writes get
 * {@link FLOW_WRITE_DENY_MESSAGE}, the enablement door gets
 * {@link FLOW_ENABLEMENT_DENY_MESSAGE}. ⛔ `code` and `status` are shared and
 * do not vary: one policy, one envelope, two sentences.
 *
 * ⚠️ Callers MUST run this BEFORE the automation service is resolved and before
 * any body validation, so (a) an unentitled caller cannot use the 501-vs-403
 * answer to fingerprint whether this deployment mounts automation, (b) nothing
 * is registered or unregistered before the refusal — "delete first, refuse
 * second" is the worst shape here, and it is precisely what the report
 * measured — and (c) the definition contract is not enumerable by probing
 * 422s from outside the authoring cohort.
 */
/**
 * [ADR-0126 §5] THE WRITE-AUTHORITY GATE for the packaged-flow activation
 * switch — `POST /automation/:name/toggle`.
 *
 * The gate itself now lives in `./activation-gate.ts`: ADR-0126 §8 item 2 put
 * ACTIONS on the same ledger under the same §5 authority, and a second copy of
 * a security gate is two policies that happen to agree today. Behaviour and
 * refusal text here are unchanged — what this door supplies is the per-artifact
 * clause ({@link FLOW_ACTIVATION_SUBJECT}), which is the only part that ever
 * differed. The shared module's header carries the full rationale: why the
 * operator test is a POSITION, why an absent posture fails open, and what
 * commit 02b41232d measured.
 */
const refuseUngrantedFlowActivationWrite = (
    deps: DomainHandlerDeps,
    context: HttpProtocolContext,
): Promise<HttpDispatcherResult | undefined> =>
    refuseUngrantedActivationWrite(deps, context, FLOW_ACTIVATION_SUBJECT);

function refuseUngrantedFlowWrite(
    deps: DomainHandlerDeps,
    context: HttpProtocolContext,
    parts: string[],
    method: string,
): HttpDispatcherResult | undefined {
    const ec: any = context?.executionContext;
    if (ec?.isSystem) return undefined;
    if (new Set<string>(ec?.systemPermissions ?? []).has(FLOW_AUTHORING_CAPABILITY)) return undefined;

    // [#11666] Which sentence, decided from the SAME predicate that decided the
    // route is gated — never a second reading of the path.
    const message = isFlowEnablementWrite(parts, method)
        ? FLOW_ENABLEMENT_DENY_MESSAGE
        : FLOW_WRITE_DENY_MESSAGE;

    return {
        handled: true,
        response: deps.error(message, FLOW_WRITE_DENY_STATUS, { code: FLOW_WRITE_DENY_CODE }),
    };
}

/**
 * [ADR-0131 D3 · D12 items 7–8] The walled refusal at the `/automation`
 * definition writes (`PUT /:name`, `DELETE /:name`,
 * `POST /:name/clone`). The decision is `walledCatalogWriteVerdict`'s
 * (`@objectstack/metadata-core`), never restated: admitted under `single`, with
 * no `tenancy` service, for `isSystem` and for the `PLATFORM_ADMIN` rung;
 * refused for everyone else under a wall, with this domain's
 * `403 PERMISSION_DENIED`. The source test asks it of the `mapping` it is made
 * for, and says so first (`because`).
 */
async function refuseWalledFlowDefinitionWrite(
    deps: DomainHandlerDeps,
    context: HttpProtocolContext,
    type: 'flow' | 'mapping' = 'flow',
    because = '',
): Promise<HttpDispatcherResult | undefined> {
    const ec: any = context?.executionContext;
    const verdict = walledCatalogWriteVerdict({
        type,
        tenancyPosture: await readEffectiveTenancyPosture(deps, context),
        isSystem: ec?.isSystem === true,
        callerPosture: ec?.posture,
    });
    if (verdict.allowed) return undefined;
    return {
        handled: true,
        response: deps.error(because + verdict.message, FLOW_WRITE_DENY_STATUS, { code: FLOW_WRITE_DENY_CODE }),
    };
}

/**
 * [#27237] The connector credential door's segment under `/connectors`:
 * `GET /connectors/credential-refs`, `PUT` and `DELETE
 * /connectors/credential-refs/:ref` (ruling A on #27230).
 */
const CONNECTOR_CREDENTIAL_REFS_SEGMENT = 'credential-refs';

/**
 * [#27237] Which routes are the connector credential door. Matched exactly as
 * the route arms below match, for the reason the toggle arm of
 * {@link isFlowAuthoringWrite} gives: a gate narrower than its route is a
 * bypass, and a wider one over-blocks.
 */
function isConnectorCredentialDoor(parts: string[], method: string): boolean {
    if (parts[0] !== 'connectors' || parts[1] !== CONNECTOR_CREDENTIAL_REFS_SEGMENT) return false;
    if (method === 'GET') return parts.length === 2;
    if (method === 'PUT' || method === 'DELETE') return parts.length === 3;
    return false;
}

/**
 * [#27237] Route rule 5: the door's closed query-parameter set, the same for
 * all three verbs — none. The listing has no filter, and a write names its
 * reference in the path and its value in the body.
 */
export const CONNECTOR_CREDENTIAL_DOOR_QUERY_PARAMS: readonly string[] = Object.freeze([]);

/**
 * [#27237] The PUT body's closed key set. A misspelled key is refused naming
 * the key, never answered as "a value is required" and never echoed with what
 * it carried.
 */
const CONNECTOR_CREDENTIAL_PUT_BODY_KEYS: readonly string[] = Object.freeze(['value']);

const CONNECTOR_CREDENTIAL_DENY_MESSAGE =
    `Managing connector credentials requires the \`${FLOW_AUTHORING_CAPABILITY}\` capability.`;

/**
 * [#27237] The capability gate — `manage_metadata`, the capability a
 * connector instance's declaration already requires on every metadata door,
 * and the one the flow authoring gate above asks. Same shape, same envelope,
 * and placed with those gates ahead of the service probe for their reasons: a
 * refused caller learns neither whether automation is mounted here nor which
 * references this environment declares.
 */
function refuseUngrantedConnectorCredentialAccess(
    deps: DomainHandlerDeps,
    context: HttpProtocolContext,
): HttpDispatcherResult | undefined {
    const ec: any = context?.executionContext;
    if (ec?.isSystem) return undefined;
    if (new Set<string>(ec?.systemPermissions ?? []).has(FLOW_AUTHORING_CAPABILITY)) return undefined;
    return {
        handled: true,
        response: deps.error(CONNECTOR_CREDENTIAL_DENY_MESSAGE, FLOW_WRITE_DENY_STATUS, { code: FLOW_WRITE_DENY_CODE }),
    };
}

/** [#27237] The walled refusal's sentence, naming the posture it was refused under. */
export function connectorCredentialWalledMessage(posture: TenancyPosture): string {
    return (
        `Connector credentials are environment-level, and this environment runs the '${posture}' tenancy posture, `
        + 'where several organizations share it, so this door does not store or list them here. A declarative '
        + "connector's credentialRef still resolves from a server environment variable of the same name that the operator lists "
        + `in ${CONNECTOR_ENV_CREDENTIALS_ENV}, unless that name is a setting of the platform or one that cannot be listed.`
    );
}

/**
 * [#27237] The walled refusal — S1 on #27230: an environment that several
 * organizations live in is not supported by the credential store, so under
 * `group` / `isolated` all three verbs refuse, for every caller, naming the
 * posture. ⛔ Not {@link walledCatalogWriteVerdict}: that admits the platform
 * operator, and the ruling admits nobody. Engine self-invocation (`isSystem`,
 * never settable from the wire) is the one bypass, as at every gate here.
 */
async function refuseWalledConnectorCredentialAccess(
    deps: DomainHandlerDeps,
    context: HttpProtocolContext,
): Promise<HttpDispatcherResult | undefined> {
    const ec: any = context?.executionContext;
    if (ec?.isSystem) return undefined;
    const posture = await readEffectiveTenancyPosture(deps, context);
    if (posture === undefined || !postureEnforcesWall(posture)) return undefined;
    return {
        handled: true,
        response: deps.error(connectorCredentialWalledMessage(posture), FLOW_WRITE_DENY_STATUS, { code: FLOW_WRITE_DENY_CODE }),
    };
}

/**
 * [#27237] The verbs the mounted service must implement, named in the door's 501. [#37811] The catalog
 * sentence names the missing member (`{{member}}`), in the request's language.
 */
const CONNECTOR_CREDENTIAL_UNSUPPORTED_KEY = 'automation_connector_credentials_unsupported';

/**
 * [#27237] The service's own refusals — `400` / `403` / `404` / `409` / `503`,
 * each carrying an ADR-0112 standard code — answered as they were raised. The
 * `403` is the service's own walled refusal, which the gate above normally
 * answers first. Anything else is not a refusal this door knows, and
 * propagates to the transport's error exit.
 */
function connectorCredentialRefusal(deps: DomainHandlerDeps, err: unknown): HttpDispatcherResult | undefined {
    const e = err as { status?: unknown; code?: unknown; message?: unknown } | null;
    if (!e || typeof e.code !== 'string' || typeof e.message !== 'string') return undefined;
    if (e.status !== 400 && e.status !== 403 && e.status !== 404 && e.status !== 409 && e.status !== 503) return undefined;
    return { handled: true, response: deps.error(e.message, e.status, { code: e.code }) };
}

/**
 * [#27237] The connector credential door's three arms. Reached only past the
 * capability gate and the walled refusal above. ⛔ The value never leaves
 * here: the PUT hands it to the service and answers the reference's entry,
 * which carries none.
 */
async function respondToConnectorCredentialDoor(
    deps: DomainHandlerDeps,
    automationService: unknown,
    parts: string[],
    method: string,
    body: unknown,
    context: HttpProtocolContext,
    query: unknown,
): Promise<HttpDispatcherResult> {
    const queryRefusal = unknownQueryParamRefusalMessage(query, CONNECTOR_CREDENTIAL_DOOR_QUERY_PARAMS);
    if (queryRefusal !== undefined) {
        return { handled: true, response: deps.error(queryRefusal, 400, { code: 'VALIDATION_ERROR' }) };
    }
    const svc = automationService as Pick<
        IAutomationService,
        'listConnectorCredentialRefs' | 'setConnectorCredential' | 'clearConnectorCredential'
    >;
    const executionContext = (context as any)?.executionContext;
    try {
        if (method === 'GET') {
            if (typeof svc.listConnectorCredentialRefs !== 'function') {
                return catalogNotImplemented(deps, context, CONNECTOR_CREDENTIAL_UNSUPPORTED_KEY, { member: 'listConnectorCredentialRefs' });
            }
            const credentialRefs = await svc.listConnectorCredentialRefs();
            return { handled: true, response: deps.success({ credentialRefs, total: credentialRefs.length }) };
        }
        let ref: string;
        try {
            ref = decodeURIComponent(parts[2]);
        } catch {
            return {
                handled: true,
                response: deps.error('The connector credential reference in the path is not a valid URL-encoded segment.', 400, { code: 'VALIDATION_ERROR' }),
            };
        }
        if (method === 'DELETE') {
            if (typeof svc.clearConnectorCredential !== 'function') {
                return catalogNotImplemented(deps, context, CONNECTOR_CREDENTIAL_UNSUPPORTED_KEY, { member: 'clearConnectorCredential' });
            }
            const entry = await svc.clearConnectorCredential({ ref, context: executionContext });
            return { handled: true, response: deps.success(entry) };
        }
        if (typeof body !== 'object' || body === null || Array.isArray(body)) {
            return {
                handled: true,
                response: deps.error(`Setting credential '${ref}' needs a JSON object body: { "value": "<the credential>" }.`, 400, { code: 'VALIDATION_ERROR' }),
            };
        }
        const unknownKeys = Object.keys(body).filter((k) => !CONNECTOR_CREDENTIAL_PUT_BODY_KEYS.includes(k)).sort();
        if (unknownKeys.length > 0) {
            return {
                handled: true,
                response: deps.error(
                    `Setting credential '${ref}' takes only \`value\` in the body; unrecognised: ${unknownKeys.map((k) => `\`${k}\``).join(', ')}.`,
                    400,
                    { code: 'VALIDATION_ERROR' },
                ),
            };
        }
        if (typeof svc.setConnectorCredential !== 'function') {
            return catalogNotImplemented(deps, context, CONNECTOR_CREDENTIAL_UNSUPPORTED_KEY, { member: 'setConnectorCredential' });
        }
        const entry = await svc.setConnectorCredential({
            ref,
            value: (body as { value?: unknown }).value as string,
            context: executionContext,
        });
        return { handled: true, response: deps.success(entry) };
    } catch (err) {
        const refusal = connectorCredentialRefusal(deps, err);
        if (refusal) return refusal;
        throw err;
    }
}

/**
 * ADR-0143 D5 — the connector connection door's segments under `/connectors`:
 * `GET` / `POST` / `DELETE /connectors/:name/connection` (status, connect or
 * reconnect, revoke) and `GET /connectors/oauth/callback` (the authorization
 * server's redirect).
 */
const CONNECTOR_CONNECTION_SEGMENT = 'connection';
const CONNECTOR_OAUTH_SEGMENT = 'oauth';
const CONNECTOR_OAUTH_CALLBACK_SEGMENT = 'callback';

/** ADR-0143 D5 — which routes are the connector connection door, matched exactly as its arms match. */
function isConnectorConnectionDoor(parts: string[], method: string): boolean {
    if (parts[0] !== 'connectors' || parts.length !== 3) return false;
    if (parts[1] === CONNECTOR_OAUTH_SEGMENT && parts[2] === CONNECTOR_OAUTH_CALLBACK_SEGMENT) return method === 'GET';
    if (parts[2] !== CONNECTOR_CONNECTION_SEGMENT || parts[1] === CONNECTOR_CREDENTIAL_REFS_SEGMENT) return false;
    return method === 'GET' || method === 'POST' || method === 'DELETE';
}

/**
 * ADR-0143 D5 · route rule 5 — the connection routes' closed query set:
 * none. The instance is named in the path, the organization is the caller's.
 */
export const CONNECTOR_CONNECTION_DOOR_QUERY_PARAMS: readonly string[] = Object.freeze([]);

/**
 * ADR-0143 D5 · route rule 5 — the callback's closed query set: what an
 * authorization response carries (RFC 6749 §4.1.2 and §4.1.2.1) plus its
 * issuer identifier (RFC 9207). Anything else is refused, never dropped.
 */
export const CONNECTOR_OAUTH_CALLBACK_QUERY_PARAMS: readonly string[] = Object.freeze([
    'code', 'state', 'error', 'error_description', 'error_uri', 'iss',
]);

/**
 * ADR-0143 D2.1 (2026-11-02 amendment) — the begin leg's closed body set: the
 * OAuth client an administrator registered with the vendor, for an instance
 * declaring `clientSource: 'installer'`. No body (or an empty object) begins
 * with no client, as before; anything else is refused naming the key, never
 * dropped. The automation service judges the values, and refuses a client
 * on an instance that does not take one.
 */
export const CONNECTOR_CONNECTION_BEGIN_BODY_KEYS: readonly string[] = Object.freeze(['clientId', 'clientSecret']);

/**
 * The begin leg's body as the service's `client`, `undefined` for no client,
 * or the refusal sentence. ⛔ The sentence names keys only, never a value the
 * caller sent (the secret travels in this body).
 */
function connectorConnectionBeginClientOf(
    connector: string,
    body: unknown,
): { client?: { clientId: string; clientSecret?: string } } | { refusal: string } {
    if (body === undefined || body === null || body === '') return {};
    if (typeof body !== 'object' || Array.isArray(body)) {
        return { refusal: `Beginning a connect of connector instance '${connector}' takes a JSON object body, or none.` };
    }
    const keys = Object.keys(body);
    if (keys.length === 0) return {};
    const unknownKeys = keys.filter((k) => !CONNECTOR_CONNECTION_BEGIN_BODY_KEYS.includes(k)).sort();
    if (unknownKeys.length > 0) {
        return {
            refusal: `Beginning a connect of connector instance '${connector}' takes only \`clientId\` and \`clientSecret\` in the `
                + `body; unrecognised: ${unknownKeys.map((k) => `\`${k}\``).join(', ')}.`,
        };
    }
    const fields = body as { clientId?: unknown; clientSecret?: unknown };
    if (fields.clientId === undefined) {
        return { refusal: `Beginning a connect of connector instance '${connector}' with \`clientSecret\` needs the \`clientId\` it belongs to.` };
    }
    // The values are the service's to judge (`beginConnectorConnection`).
    return { client: fields as { clientId: string; clientSecret?: string } };
}

/**
 * ADR-0143 D5 — "who may connect, reconnect or revoke is a capability check
 * the server slice declares". The organization-scoped capability the spec
 * declares for exactly this door (`PLATFORM_CAPABILITIES`). Connecting a vendor
 * account is an organization act (Q1 = A), so the door asks this capability
 * alone: the platform-scoped `manage_metadata` does not admit a caller here.
 */
export const CONNECTOR_CONNECTION_CAPABILITY = 'manage_connector_connections';

const CONNECTOR_CONNECTION_DENY_MESSAGE =
    `Connecting, reconnecting or revoking a connector instance, or reading its connection, requires the \`${CONNECTOR_CONNECTION_CAPABILITY}\` capability.`;

/**
 * ADR-0143 D5 — a caller that is not a person signed in, by kind: `agent`
 * (an envelope that names a delegator, `onBehalfOf`), `agent_account` (an AI
 * service account, ADR-0151 D3: `principalKind: 'agent'` with no
 * `onBehalfOf` — its own subject, acting for nobody, admitted by its own API
 * key), `oauth` (admitted by an OAuth access token)
 * or `api_key` (admitted by an API key). The credential half is the forward
 * table's own reading ({@link apiForwardCredentialKind}), so the two doors
 * cannot disagree about which credential admitted a caller.
 */
export type ConnectorConnectionDelegatedCaller = 'agent' | 'agent_account' | 'oauth' | 'api_key';

/** The delegated kind of this request's caller, or `undefined` for a person signed in (or no recorded credential). */
export function connectorConnectionDelegatedCaller(context: HttpProtocolContext | undefined): ConnectorConnectionDelegatedCaller | undefined {
    const ec: any = context?.executionContext;
    if (ec?.onBehalfOf) return 'agent';
    if (ec?.principalKind === 'agent') return 'agent_account';
    const credential = apiForwardCredentialKind(context);
    return credential === 'oauth' || credential === 'api_key' ? credential : undefined;
}

const CONNECTOR_CONNECTION_DELEGATED_CALLER_NAMES: Readonly<Record<ConnectorConnectionDelegatedCaller, string>> = {
    agent: 'an agent acting on a person\'s behalf',
    agent_account: 'an AI service account, which acts as itself and never signs in',
    oauth: 'an OAuth access token, which a client holds to act for a person',
    api_key: 'an API key, which acts for its owner without them present',
};

/**
 * The refusal sentence for a delegated caller on the begin or revoke leg,
 * naming its kind and the rule.
 */
export function connectorConnectionDelegatedCallerRefusal(kind: ConnectorConnectionDelegatedCaller): string {
    return (
        'Connecting, reconnecting or revoking a connector instance is a human administrator\'s act, taken from a '
        + `signed-in session, and this request comes from ${CONNECTOR_CONNECTION_DELEGATED_CALLER_NAMES[kind]}. `
        + 'Nothing was connected or revoked. Sign in and take this step yourself.'
    );
}

/**
 * ADR-0143 D5 — the connection door's capability gate:
 * {@link CONNECTOR_CONNECTION_CAPABILITY}, fail-closed, only `isSystem`
 * bypassing. The callback is gated too: the browser that lands on it is the
 * administrator's, carrying the session that began the connect.
 *
 * Ruling A (record 6548764795): the begin leg (`POST`: connect, reconnect) and
 * the revoke leg (`DELETE`) refuse a delegated caller by name
 * ({@link connectorConnectionDelegatedCaller}), whatever it holds. D5 binds a
 * connection to the session that began it, so connecting and revoking an
 * organization's vendor account is a person's act, never an agent's acting for
 * them. The read leg and the callback are unchanged.
 */
function refuseUngrantedConnectorConnectionAccess(
    deps: DomainHandlerDeps,
    context: HttpProtocolContext,
    method: string,
): HttpDispatcherResult | undefined {
    const ec: any = context?.executionContext;
    if (ec?.isSystem) return undefined;
    const delegated = method === 'POST' || method === 'DELETE' ? connectorConnectionDelegatedCaller(context) : undefined;
    if (delegated) {
        return {
            handled: true,
            response: deps.error(connectorConnectionDelegatedCallerRefusal(delegated), FLOW_WRITE_DENY_STATUS, { code: FLOW_WRITE_DENY_CODE }),
        };
    }
    if (new Set<string>(ec?.systemPermissions ?? []).has(CONNECTOR_CONNECTION_CAPABILITY)) return undefined;
    return {
        handled: true,
        response: deps.error(CONNECTOR_CONNECTION_DENY_MESSAGE, FLOW_WRITE_DENY_STATUS, { code: FLOW_WRITE_DENY_CODE }),
    };
}

/** [#37811] As {@link CONNECTOR_CREDENTIAL_UNSUPPORTED_KEY}, for the connection doors. */
const CONNECTOR_CONNECTION_UNSUPPORTED_KEY = 'automation_connector_connections_unsupported';

/** The callback's parameters, each one value: a repeated one is refused naming it, never read as either. */
function callbackQueryOf(query: unknown): { query: Record<string, string> } | { refusal: string } {
    const out: Record<string, string> = {};
    for (const [key, value] of Object.entries((query ?? {}) as Record<string, unknown>)) {
        if (Array.isArray(value)) return { refusal: `The callback query parameter \`${key}\` is repeated; it is read only once.` };
        if (typeof value === 'string') out[key] = value;
    }
    return { query: out };
}

/**
 * ADR-0143 D5 — the connector connection door's four arms. Reached only past
 * the capability gate above. ⛔ No token leaves here: every arm answers the
 * connection's status.
 */
async function respondToConnectorConnectionDoor(
    deps: DomainHandlerDeps,
    automationService: unknown,
    parts: string[],
    method: string,
    body: unknown,
    context: HttpProtocolContext,
    query: unknown,
    /**
     * [ADR-0150 D9, #31699] The package the namespace address admitted the
     * door to, for a connector name two packages hold: that package's
     * instance is the one connected, read or revoked.
     */
    connectorPackage?: string,
): Promise<HttpDispatcherResult> {
    const isCallback = parts[1] === CONNECTOR_OAUTH_SEGMENT && parts[2] === CONNECTOR_OAUTH_CALLBACK_SEGMENT;
    const queryRefusal = unknownQueryParamRefusalMessage(
        query,
        isCallback ? CONNECTOR_OAUTH_CALLBACK_QUERY_PARAMS : CONNECTOR_CONNECTION_DOOR_QUERY_PARAMS,
    );
    if (queryRefusal !== undefined) {
        return { handled: true, response: deps.error(queryRefusal, 400, { code: 'VALIDATION_ERROR' }) };
    }
    const svc = automationService as Pick<
        IAutomationService,
        'getConnectorConnection' | 'beginConnectorConnection' | 'completeConnectorConnection' | 'revokeConnectorConnection'
    >;
    const executionContext = (context as any)?.executionContext;
    try {
        if (isCallback) {
            const read = callbackQueryOf(query);
            if ('refusal' in read) return { handled: true, response: deps.error(read.refusal, 400, { code: 'VALIDATION_ERROR' }) };
            if (typeof svc.completeConnectorConnection !== 'function') {
                return catalogNotImplemented(deps, context, CONNECTOR_CONNECTION_UNSUPPORTED_KEY, { member: 'completeConnectorConnection' });
            }
            const state = await svc.completeConnectorConnection({ query: read.query, context: executionContext });
            return { handled: true, response: deps.success(state) };
        }
        let connector: string;
        try {
            connector = decodeURIComponent(parts[1]);
        } catch {
            return {
                handled: true,
                response: deps.error('The connector instance name in the path is not a valid URL-encoded segment.', 400, { code: 'VALIDATION_ERROR' }),
            };
        }
        const member = method === 'GET' ? 'getConnectorConnection' : method === 'POST' ? 'beginConnectorConnection' : 'revokeConnectorConnection';
        const call = svc[member] as ((request: ConnectorConnectionRequest) => Promise<unknown>) | undefined;
        if (typeof call !== 'function') {
            return catalogNotImplemented(deps, context, CONNECTOR_CONNECTION_UNSUPPORTED_KEY, { member });
        }
        // Only the begin leg reads a body (the installer's OAuth client); the
        // read and revoke legs read none, as before.
        let client: ConnectorConnectionRequest['client'];
        if (method === 'POST') {
            const read = connectorConnectionBeginClientOf(connector, body);
            if ('refusal' in read) return { handled: true, response: deps.error(read.refusal, 400, { code: 'VALIDATION_ERROR' }) };
            client = read.client;
        }
        const answer = await call.call(svc, {
            connector,
            ...(connectorPackage !== undefined ? { package: connectorPackage } : {}),
            context: executionContext,
            ...(client ? { client } : {}),
        });
        return { handled: true, response: deps.success(answer) };
    } catch (err) {
        const refusal = connectorCredentialRefusal(deps, err);
        if (refusal) return refusal;
        throw err;
    }
}

/**
 * [ADR-0150 D5, child G1] The ObjectQL registry the address is read and judged
 * against, or `undefined` on a host with none: every path then reads bare, as
 * before.
 */
async function automationRegistryOf(deps: DomainHandlerDeps, context: HttpProtocolContext): Promise<AutomationAddressRegistry | undefined> {
    if (typeof deps.getObjectQL !== 'function') return undefined;
    try {
        return automationAddressRegistryOf(await deps.getObjectQL(context));
    } catch {
        return undefined;
    }
}

/**
 * [ADR-0150 D5, child G1] The item a BARE by-name run or read names, for the
 * bare name's `409` (`bareNameAdmission`): the flow of the trigger, toggle, read
 * and run doors, the clone door's source, and the connector instance of the
 * connection door. The definition writes (`PUT` / `DELETE /:name`) are absent:
 * they answer their own `409` with its remedy (`flowWriteRefusal`). The clone
 * is not one of them: it reads the flow its path names, and writes a new name.
 */
function bareByNameItem(parts: readonly string[], method: string): { type: 'flow' | 'connector'; name: string } | undefined {
    if (parts.length === 0) return undefined;
    if (parts[0] === 'trigger') return method === 'POST' && parts.length === 2 ? { type: 'flow', name: parts[1] } : undefined;
    if (parts[0] === 'connectors') {
        if (!isConnectorConnectionDoor([...parts], method) || parts[1] === CONNECTOR_OAUTH_SEGMENT) return undefined;
        try {
            return { type: 'connector', name: decodeURIComponent(parts[1]) };
        } catch {
            return undefined;
        }
    }
    // A door literal (`actions`, `_status`, …) is its own route or a flow the
    // engine reads by that name, never the by-name 409.
    if (parts.length === 1) return method === 'GET' && !AUTOMATION_DOOR_LITERALS.includes(parts[0]) ? { type: 'flow', name: parts[0] } : undefined;
    if ((parts[1] === 'trigger' || parts[1] === 'toggle' || parts[1] === 'clone') && method === 'POST') return { type: 'flow', name: parts[0] };
    if (parts[1] === 'runs') return { type: 'flow', name: parts[0] };
    return undefined;
}

/**
 * [ADR-0150 D5, child G1] A bare by-name door's `409`, when the resolver
 * refuses its name. [ADR-0150 D3, #33386] Judged over the served holders
 * (`bareNameAdmission`): a name two packages hold whose one served holder
 * remains is that holder's slot, never a `409` naming a disabled package.
 */
function bareByNameAdmission(
    registry: AutomationAddressRegistry | undefined,
    parts: readonly string[],
    method: string,
): AutomationAddressRefusal | AutomationAddressSlot | undefined {
    const item = bareByNameItem(parts, method);
    return item ? bareNameAdmission(registry, item.type, item.name) : undefined;
}

/**
 * [ADR-0150 D5, child G1] An address refusal on the wire: `404` naming where
 * nothing holds the name, or `409 RESOURCE_CONFLICT` with every candidate —
 * the answer the `/actions` door gives a refused declaration.
 */
function automationAddressRefusalResponse(deps: DomainHandlerDeps, refusal: AutomationAddressRefusal): HttpDispatcherResult['response'] {
    if (refusal.status === 404) return deps.error(refusal.message, 404, { code: standardErrorCodeForHttpStatus(404) });
    return deps.error(refusal.refusal.message, 409, {
        code: standardErrorCodeForHttpStatus(409),
        candidates: refusal.refusal.candidates,
    });
}

/** [#13953] The path segment naming the cancel door (ADR-0044's operator verb). */
const RUN_CANCEL_SEGMENT = 'cancel';
/** [#13953] The path segment naming the repair door (#13909's operator verb). */
const RUN_RESTORE_SEGMENT = 'restore-suspension';

/**
 * [#13953] The two OPERATOR RUN-LIFECYCLE doors — `POST /:name/runs/:runId/cancel`
 * and `POST /:name/runs/:runId/restore-suspension`.
 *
 * Declared as ONE predicate for the reason {@link isRunStateRead} and
 * {@link isFlowAuthoringWrite} are one predicate each: this domain gets one
 * policy per data class, and a policy spelled at two call sites is two
 * policies that happen to agree today. It is read TWICE — once by the gate
 * below to decide the route is gated at all, once by each route arm to decide
 * the arm fires — so the gate and the routes it guards cannot drift apart. A
 * gate narrower than its route is a bypass; a gate wider than its route is an
 * over-block.
 *
 * ⛔ `parts[0] === 'trigger'` is excluded, exactly as the toggle (commit 266436a7f) and
 * clone (#12156) arms exclude it, and the ROUTE ARMS carry the same exclusion
 * so the two spellings stay byte-identical. `POST /automation/trigger/:name`
 * is the LEGACY EXECUTION door, answered ABOVE the flow-scoped block, so for a
 * flow literally named `runs` the path `/automation/trigger/runs/x/cancel`
 * is that door's: past its two-part bound, so the door declines it and it
 * runs nothing (before the bound it RAN that flow). Gating it would over-block an execution door — the one thing
 * the ruling commit 266436a7f landed did not do — and dispatching a cancel from it would be the
 * mirror bypass.
 *
 * No upper bound on depth, for the reason the toggle arm documents: the arms
 * below test `parts[3]` with no length check, so a predicate spelled
 * `parts.length === 4` would leave `/…/cancel/anything` reaching the route
 * with no gate in front of it.
 */
function isRunLifecycleWrite(parts: string[], method: string): boolean {
    if (method !== 'POST') return false;
    if (parts[0] === 'trigger') return false;
    if (parts[1] !== 'runs' || !parts[2]) return false;
    return parts[3] === RUN_CANCEL_SEGMENT || parts[3] === RUN_RESTORE_SEGMENT;
}

/**
 * The two routes that start a flow by name, matched as the route arms match
 * them: `POST /:name/trigger`, at any depth, and the legacy `POST
 * /trigger/:name`, exactly two parts (a deeper `trigger/…` `POST` is no route).
 * Read by the flow-start gate, which answers before the name is judged.
 */
function isFlowStartDoor(parts: string[], method: string): boolean {
    if (method !== 'POST') return false;
    if (parts[0] === 'trigger') return parts.length === 2;
    return parts[1] === 'trigger';
}

/** [#13953] Refusal vocabulary for the run-lifecycle operator gate (ADR-0112: code AND status). */
const RUN_LIFECYCLE_DENY_STATUS = 403;
const RUN_LIFECYCLE_DENY_CODE = 'PERMISSION_DENIED';

/** [#13953] The refusal's first part: what the two verbs are, and why they are an operator's. */
const RUN_LIFECYCLE_DENY_VERB =
    'Cancelling an automation run, or restoring a consumed suspension, is a platform-operator verb: it ends or '
    + 're-arms a run for the whole environment, and a run belongs to the environment rather than to a user.';

/** [#19874] The remedy every posture honours — the derivation's config anchor, additive on each of them. */
const RUN_LIFECYCLE_DECLARED_ADMINISTRATORS =
    "the deployment's declared platform administrators: an account whose verified email address is listed in "
    + `\`${PLATFORM_OWNER_EMAIL_ENV}\``;

/** [#13953] The refusal's last part: the sanctioned door a refused caller does have. */
const RUN_LIFECYCLE_RESUME_PATH =
    'Resuming a run you are the declared authority for is a different question and stays open to you at '
    + '`POST /automation/:name/runs/:runId/resume`.';

/** [#19874] The standing sentence for the posture this process's platform-admin derivation reads. */
function runLifecycleStandingSentence(): string {
    let posture: TenancyPosture | undefined;
    try {
        posture = resolveTenancyPosture();
    } catch {
        posture = undefined;
    }
    if (posture === undefined) {
        return `It requires platform-operator standing, which comes from ${RUN_LIFECYCLE_DECLARED_ADMINISTRATORS}.`;
    }
    if (postureEnforcesWall(posture)) {
        return `It requires platform-operator standing, and under this deployment's '${posture}' tenancy posture `
            + `that standing comes only from ${RUN_LIFECYCLE_DECLARED_ADMINISTRATORS}.`;
    }
    return `It requires platform-operator standing, which under this deployment's '${posture}' tenancy posture `
        + `comes from the Default Organization's \`${ADMIN_FULL_ACCESS}\` grant (ADR-0068 D2, ADR-0131 D5) or from `
        + `${RUN_LIFECYCLE_DECLARED_ADMINISTRATORS}.`;
}

/**
 * [#13953] The refusal sentence, in three parts. It names the standing that
 * would admit ANY caller and nothing about this one (#7450), and — like every
 * refusal in the ADR-0126 §7 family — it names the sanctioned path a refused
 * caller does have, because the commonest reason to arrive here is an end user
 * trying to get their OWN paused run moving again, for which `resume` is the
 * door.
 *
 * ## Why the middle part is chosen per tenancy posture (#19874)
 *
 * A refusal that names a remedy is a promise that the remedy works. Which
 * remedies work is decided in ONE place — the platform-admin derivation in
 * `@objectstack/core`'s `resolveUserAuthzGrants` (§6b / §6b-config) — and that
 * site answers differently per REQUESTED posture:
 *
 *  - the declared administrator list (`OS_PLATFORM_OWNER_EMAIL`, matched
 *    against the caller's own VERIFIED stored email) confers the rung on EVERY
 *    posture — the config anchor is additive;
 *  - the Default Organization's `admin_full_access` grant (ADR-0068 D2,
 *    ADR-0131 D5) confers it under `single` ONLY: under `group` / `isolated`
 *    its anchor is retired, so on a walled deployment that grant confers
 *    nothing.
 *
 * One fixed sentence naming the grant therefore sent a walled operator to do a
 * thing that then failed silently at the permission layer. The middle part
 * reads the posture with the derivation's OWN expression,
 * `postureEnforcesWall(resolveTenancyPosture())`, so the remedies it names are
 * the ones that same process honours — never a remedy that posture does not
 * honour. The `single` arm states what ships today and nothing more: that
 * half's disposition belongs to a separate decision (#11979), which this text
 * neither makes nor predicts.
 *
 * The posture read cannot turn this 403 into anything else: a requested
 * posture that cannot be read (`resolveTenancyPosture` throws on an
 * unrecognised value) names only the remedy every posture honours. The gate's
 * answer — code, status, who is admitted — is identical on every arm.
 */
function runLifecycleDenyMessage(): string {
    return `${RUN_LIFECYCLE_DENY_VERB} ${runLifecycleStandingSentence()} ${RUN_LIFECYCLE_RESUME_PATH}`;
}

/**
 * [#13953] THE RUN-LIFECYCLE GATE: the platform operator, and only the
 * platform operator.
 *
 * ## Why this is a THIRD policy on this domain rather than an arm of an
 * existing one
 *
 * The card's own words are the reason: *"a repair verb re-arms a run the
 * platform recorded as terminally failed, so 'who may do this' is a real
 * question and not the same answer as 'who may resume'"*. Neither existing
 * predicate answers it:
 *
 *  - {@link isRunStateRead} / {@link refuseUngrantedRunRead} govern READS of
 *    `sys_automation_run`-class data. These verbs WRITE run lifecycle; the
 *    grant that lets support tooling look at a run is not the authority to end
 *    one or to re-arm one.
 *  - {@link isFlowAuthoringWrite} governs the flow DEFINITION (`manage_metadata`,
 *    the metadata plane). A run is not a definition, and the #10145 comment
 *    says in as many words why the execution surfaces are deliberately outside
 *    that set — sweeping a run surface into a metadata gate locks every
 *    ordinary user out of the flows built for them.
 *
 * ## The authority, and why it is spelled as the RUNG
 *
 * Maintainer ruling, 2026-09-05 (the #13953 fork, option A): both verbs are
 * *"platform-operator verbs gated on the existing `platform_admin` position
 * (no new permission type, no per-run ownership — a run belongs to the
 * environment, not a user)"*.
 *
 * ⛔ [#15981] What that is READ as is the ADR-0095 D2/D3 posture RUNG
 * (`posture === 'PLATFORM_ADMIN'`), NEVER
 * `positions.includes('platform_admin')` — the same correction
 * `./activation-gate.ts` carries, made here at birth rather than after a
 * measurement. `positions[]` also carries ADR-0057 D4 `sys_user_position`
 * names, and that table is `apiEnabled` with unconstrained `position` values,
 * so a tenant can mint a row spelling the built-in and
 * `resolveUserAuthzGrants` §4 pushes it onto the array. The rung is derived
 * from the platform-admin anchors and never from a position name: on every
 * posture, a declared `OS_PLATFORM_OWNER_EMAIL` address on the caller's own
 * verified stored row; under `single` only, also the Default Organization's
 * `admin_full_access` grant (ADR-0068 D2, ADR-0131 D5), whose anchor a walled posture
 * retires. So it is what the ruling MEANT, and it is byte-for-byte what
 * `hasPlatformAdminStanding` returns.
 *
 * ## ⛔ Why it is NOT posture-conditional the way the activation gate is
 *
 * `refuseUngrantedActivationWrite` requires the operator only under
 * `group`/`isolated`, and falls open under `single` — correctly, because a
 * capability tier (`manage_metadata`) still gates it there, so `single` is not
 * an ungated deployment. This door has no such tier in front of it, so the
 * same conditionality would leave the two verbs open to any authenticated
 * caller on every single-organization deployment. That is LOOSER than
 * `resume`, which is fail-closed on the suspended node's declared
 * `resumeAuthority` (#3801 / #5561) on every deployment, and the card's floor
 * is that this door is at least as strict as `resume`'s. So the rung is
 * required unconditionally. Only the refusal's SENTENCE reads the posture (see
 * {@link runLifecycleDenyMessage}); who is admitted never does.
 *
 * ## The two non-denials, each of which is a decision
 *
 * 1. **System context passes** (`isSystem`, never settable from the wire) — as
 *    at every neighbouring gate in this file and in `./activation-gate.ts`. The
 *    in-process owner the contract names, `plugin-approvals`' revise-window
 *    recall (ADR-0044), cancels on behalf of a decision it already authorized
 *    and recorded; it does not speak HTTP and never enters this handler.
 * 2. **Nothing else passes.** An absent `executionContext`, an absent
 *    `posture`, or any other rung all fall through to the refusal. A
 *    deployment with no authorization system resolves no rung, so it has no
 *    platform operator to name — and answering an operator verb there would be
 *    inventing one. That direction is deliberate and it is the fail-closed
 *    one; the #5519 anonymous floor answers an unidentified caller 401 before
 *    this gate is reached at all.
 *
 * Returns a refusal to short-circuit on, `undefined` to proceed — the shape
 * every gate in this family uses, so no route can consume a denial as a value.
 *
 * ⚠️ Callers MUST run this BEFORE the automation service is resolved and
 * before any body validation, for the reasons {@link refuseUngrantedFlowWrite}
 * documents: an unentitled caller must not learn from a 501-vs-403 whether
 * this deployment mounts automation, nothing may be cancelled or re-armed
 * before the refusal, and the body contract must not be enumerable by probing
 * validation errors from outside the operator cohort.
 *
 * Synchronous: the rung rides the caller's own execution context, so nothing
 * is resolved. The refusal sentence reads only the environment, and a posture
 * it cannot read changes its wording, never its answer — so no outage class
 * exists here to absorb.
 */
function refuseUngrantedRunLifecycleWrite(
    deps: DomainHandlerDeps,
    context: HttpProtocolContext,
): HttpDispatcherResult | undefined {
    const ec: any = context?.executionContext;
    if (ec?.isSystem) return undefined;
    if (ec?.posture === 'PLATFORM_ADMIN') return undefined;

    return {
        handled: true,
        response: deps.error(runLifecycleDenyMessage(), RUN_LIFECYCLE_DENY_STATUS, {
            code: RUN_LIFECYCLE_DENY_CODE,
        }),
    };
}

/**
 * [#13953] The CLOSED body envelope both lifecycle doors accept — exactly one
 * optional key, `reason`.
 *
 * Shaped on the resume door's own envelope discipline (commit a4331227b / #9416), for the
 * same reason and with the same three refusals: the body itself must be a JSON
 * object (a string / number / boolean / array body used to normalise to `{}`
 * there and reach the engine as an empty signal, answered 200), an unknown
 * top-level key is refused rather than dropped, and an accepted key carrying
 * the wrong TYPE is refused rather than coerced.
 *
 * ⛔ `requestedBy` is deliberately NOT an accepted key, and refusing it is the
 * point rather than an omission. The contract slot exists — `restoreConsumedSuspension`
 * takes `options.requestedBy` and the implementation's trace records it — but a
 * door that let the WIRE fill it would let an operator write somebody else's
 * name into the record of who re-armed a terminally-failed run, which is the
 * one field that record exists for. The door fills it from the caller's own
 * authenticated identity instead (see the route arm), so a caller who spells it
 * in the body gets a loud refusal rather than the silent impression that they
 * set it.
 *
 * Returns `undefined` when the body is acceptable; a `HttpDispatcherResult` to
 * short-circuit on otherwise — the guard-clause shape every refusal in this
 * file uses.
 */
function refuseInvalidRunLifecycleBody(
    deps: DomainHandlerDeps,
    rawBody: unknown,
    door: string,
): HttpDispatcherResult | undefined {
    /**
     * How the offending value is NAMED back to the caller. A second copy of
     * the resume arm's one-liner rather than a hoist of it, DELIBERATELY: that
     * arm's own note records the decision that it stays local to the arm it
     * serves — *"it exists to make one refusal message readable, not to become
     * a shared formatter for a vocabulary nobody has ruled on"* — and hoisting
     * it here would overturn that decision as a side effect of adding a route.
     */
    const jsonTypeOf = (v: unknown): string =>
        v === null ? 'null' : Array.isArray(v) ? 'an array' : `a ${typeof v}`;

    if (rawBody === undefined || rawBody === null) return undefined;
    if (typeof rawBody !== 'object' || Array.isArray(rawBody)) {
        return {
            handled: true,
            response: deps.errorFromThrown(
                validationFailure(
                    `Invalid ${door} body — expected an object with an optional \`reason\`, received `
                    + `${jsonTypeOf(rawBody)}`,
                    [{ field: '(body)', code: 'invalid_type', message: 'expected an object' }],
                ),
                VALIDATION_FAILED_STATUS,
            ),
        };
    }

    const unknownKeys = Object.keys(rawBody as Record<string, unknown>).filter((k) => k !== 'reason');
    if (unknownKeys.length) {
        return {
            handled: true,
            response: deps.errorFromThrown(
                validationFailure(
                    `Unknown key${unknownKeys.length > 1 ? 's' : ''} `
                    + `${unknownKeys.map((k) => `\`${k}\``).join(', ')} — the ${door} body accepts \`reason\``
                    + (unknownKeys.includes('requestedBy')
                        ? '; `requestedBy` is filled from the authenticated caller and is not settable from the wire'
                        : ''),
                    // `unknown_field` — the ADR-0114 D2 catalog member for "a
                    // key the target does not declare", the code the resume
                    // arm answers for the same condition. This row used to
                    // hand-spell Zod's `unrecognized_keys`, a code outside the
                    // closed catalog.
                    unknownKeys.map((k) => ({
                        field: k,
                        code: 'unknown_field' as const,
                        message: `not a ${door} body key — the ${door} body accepts \`reason\``,
                    })),
                ),
                VALIDATION_FAILED_STATUS,
            ),
        };
    }

    const reason = (rawBody as { reason?: unknown }).reason;
    if (reason !== undefined && typeof reason !== 'string') {
        return {
            handled: true,
            response: deps.errorFromThrown(
                validationFailure(
                    `Invalid ${door} body — \`reason\` must be a string, received ${jsonTypeOf(reason)}`,
                    [{ field: 'reason', code: 'invalid_type', message: 'expected a string' }],
                ),
                VALIDATION_FAILED_STATUS,
            ),
        };
    }

    return undefined;
}

/**
 * [#13953] The refusal-code → HTTP-status table for
 * `restoreConsumedSuspension`, and the fail-closed answer for everything that
 * is not in it.
 *
 * ⚠️ THIS SWITCH IS NON-EXHAUSTIVE BY CONSTRUCTION, and that is a property of
 * the contract rather than a gap here. `IAutomationService` types the refusal
 * as `refusal?: string` — a deliberate COVARIANT WIDENING of the engine's own
 * closed eight-member `SuspensionRestoreRefusal` union (#16495 route (i)): the
 * contract declines to keep an enumeration in step with an implementation's
 * vocabulary, and the wider engine type satisfies the narrower contract one
 * under `implements`. So this door is reading a `string` and any implementation
 * may answer a code that did not exist when this table was written.
 *
 * ⛔ The vocabulary is NOT narrowed or extended here. Closing it is a
 * `packages/spec` card; a call site that widened it would be exactly the
 * "second consumer that needs the vocabulary itself" the contract's own
 * docblock rules out.
 *
 * The eight rows are the engine's, mapped onto the statuses this same door
 * already uses for the same conditions on `resume` — so one deployment cannot
 * answer `RUN_NOT_FOUND` two ways depending on which verb asked:
 *
 *   `RUN_NOT_FOUND`          → 404, no record of the run at all (resume: 404)
 *   `STORE_UNAVAILABLE`      → 503, the store is unreadable so existence is
 *                              UNKNOWN and the same call is expected to work
 *                              once it recovers (resume: 503)
 *   `RESUME_IN_PROGRESS`     → 409, a resume holds this run right now
 *                              (resume: 409)
 *   `RESTORE_IN_PROGRESS`    → 409, a restore holds it — the same class
 *   `RUN_SUSPENDED`          → 409, a live suspension already exists, so the
 *                              run is resumable and there is nothing to repair
 *   `RUN_COMPLETED`          → 409, the run finished
 *   `RUN_CANCELLED`          → 409, somebody ended it on purpose (ADR-0044)
 *   `NO_CONSUMED_SUSPENSION` → 409, the run exists and holds no consumed
 *                              suspension to put back
 *
 * The five 409s are one class stated five ways: the run's OWN STATE refuses
 * the repair, the request was well-formed, and retrying it unchanged will
 * answer the same. They are not collapsed at the source — the engine's
 * `reason` sentence, which this door relays verbatim, is what tells "this run
 * is fine" from "this run is beyond this verb", and the code itself rides
 * `details.refusal`.
 */
const RESTORE_REFUSAL_STATUS: Readonly<Record<string, number>> = Object.freeze({
    RUN_NOT_FOUND: 404,
    STORE_UNAVAILABLE: 503,
    RESUME_IN_PROGRESS: 409,
    RESTORE_IN_PROGRESS: 409,
    RUN_SUSPENDED: 409,
    RUN_COMPLETED: 409,
    RUN_CANCELLED: 409,
    NO_CONSUMED_SUSPENSION: 409,
});

/**
 * [#13953] The fail-closed status for a refusal this door cannot classify —
 * an unrecognised code, or a `restored: false` carrying no code at all.
 *
 * ⛔ NOT one of the 409s, and the choice is the whole point of the arm. A 409
 * would CLAIM a diagnosis this door did not make ("the run's state refuses
 * this, retrying will not help"), and a caller — or an agent — reading that
 * would stop, believing the platform had answered them. 500 says the true
 * thing: the implementation refused, and this door does not know what it
 * refused with, so nothing about the run's state has been established here.
 * The refusal itself is never absorbed into a 200 either way, which is
 * #13909's posture — ⛔ never a door that returns success while hiding the
 * condition.
 */
const RESTORE_REFUSAL_UNKNOWN_STATUS = 500;

/**
 * [#13953] The ABSENT-MEMBER refusals — the half of the fail-closed promise
 * the contract cannot keep on its own.
 *
 * Both verbs are OPTIONAL members of `IAutomationService` (the house
 * convention: 13 of its 15 members are), and that is deliberate — cancelling
 * or repairing a suspension is a capability of the flow-engine implementation,
 * exactly like `resume`, and a script-runner slot never suspends and has
 * nothing to cancel. The contract states the consequence and hands this door
 * the job: *"A service that does not declare this member has NO operator door
 * for it: a door MUST probe for presence and refuse fail-closed when it is
 * absent — never answer success for a verb it could not dispatch."*
 *
 * ⇒ 501, in the shape `resume` already uses one arm up (`'Resume not
 * supported'`), and ⛔ never `{ handled: false }`. The difference matters and
 * is `./unavailable.ts`'s whole subject: a fall-through becomes the
 * dispatcher's `404 ROUTE_NOT_FOUND` with the hint "check the API discovery
 * endpoint", both halves of which are false here — a handler DID match, and
 * discovery does not list the route — so an operator reads a routing bug that
 * does not exist. `error.code` derives from the 501 as `NOT_IMPLEMENTED`
 * (ADR-0112), which is the accurate one: the route is mounted, the
 * implementation behind it is not.
 *
 * ⛔ And never a 200. That is the pin the whole fail-closed promise rests on:
 * a door that answered `{ cancelled: false }` or `{ restored: false }` for a
 * verb it never dispatched would be #13909's exact failure — success hiding
 * the condition — and it would be indistinguishable, on the wire, from a real
 * engine answering about a run it could not find.
 */
const RUN_CANCEL_UNSUPPORTED_KEY = 'automation_run_cancel_unsupported';
const RUNS_LIST_UNSUPPORTED_KEY = 'automation_runs_list_unsupported';
const RUN_READS_WITHIN_UNSUPPORTED_KEY = 'automation_run_reads_within_unsupported';
const RUN_RESTORE_UNSUPPORTED_KEY = 'automation_run_restore_unsupported';

/**
 * [#13953] The message for a refusal this door could not classify — no
 * `reason` came back, so there is nothing of the implementation's to relay.
 * Says what was established (nothing) rather than guessing at the run's state.
 */
const RUN_RESTORE_UNCLASSIFIED_MESSAGE =
    'The automation service refused to restore this run\'s consumed suspension and reported no reason this door '
    + 'recognises. Nothing has been established about the run\'s state, and no suspension was restored.';

/**
 * [#13953] What the cancel door says on `true`.
 *
 * ⚠️ It exists to keep the non-exclusivity of `true` from being invisible on
 * the wire. The engine has no cancel-side compare-and-set, so two overlapping
 * cancels of one run can each answer `true` and each write the terminal log.
 * This door keys nothing off it — but the door is not the last consumer, and a
 * caller who reads a bare `cancelled: true` as "I, uniquely, ended this run"
 * will build the once-only side effect the contract warns against one tier up
 * instead. Saying it here costs one string.
 */
const RUN_CANCEL_TRUE_NOTICE =
    'A suspended run was cancelled and a terminal `cancelled` log recorded. ⚠️ This answer is not exclusive to '
    + 'this call: overlapping cancels of one run can each answer `true` and each record the terminal log, so do '
    + 'not use it as an idempotency token for a once-only side effect.';

/**
 * [#13953] What the cancel door says on `false` — the two readings, both of
 * them, because nothing above the engine can tell them apart.
 *
 * The contract's `false` is "no suspended run exists under the id, which
 * callers treat as idempotent success". But an UNREADABLE durable store lands
 * on the same `false`, and then the run may still be parked and resumable. The
 * engine reports that path at `error` precisely because the caller cannot see
 * it. A door that answered a bare `cancelled: false` would be reporting a
 * clean idempotent no-op for a case where nothing is known — success hiding
 * the condition, which is what #13909 exists to name.
 */
const RUN_CANCEL_FALSE_NOTICE =
    'No suspended run was cancelled. ⚠️ Two conditions answer this way and the platform cannot tell them apart '
    + 'from here: the run is already terminal or unknown (idempotent success), OR the durable store could not be '
    + 'read, in which case the run may still be parked and resumable — the implementation reports that second '
    + 'case in its own logs at `error`. Confirm the run\'s state before treating this as done.';

/**
 * [#13953] Read the status for a refusal code, fail-closed.
 *
 * `Object.prototype.hasOwnProperty` rather than a bare index read, because the
 * code is a `string` off the wire-facing contract and a lookup of
 * `'constructor'` or `'__proto__'` on a plain object literal answers a
 * FUNCTION, which would then be spread into an HTTP status. The table is
 * frozen and null-prototype-free, so the own-property test is what makes the
 * read total.
 */
function restoreRefusalStatus(refusal: unknown): number {
    if (typeof refusal !== 'string') return RESTORE_REFUSAL_UNKNOWN_STATUS;
    if (!Object.prototype.hasOwnProperty.call(RESTORE_REFUSAL_STATUS, refusal)) {
        return RESTORE_REFUSAL_UNKNOWN_STATUS;
    }
    return RESTORE_REFUSAL_STATUS[refusal];
}

/**
 * [#7968 / #19987] May this caller act on THIS paused run? **The run's own
 * trigger identity, OR the `sys_automation_run` read grant as an operator
 * override.** The one question both doors onto a pause ask — reading its
 * screen ({@link refuseUnrelatedScreenRead}) and resuming it
 * ({@link refuseUnrelatedResume}) — so the read and the write on one pause
 * cannot answer one caller two ways. Each door owns only its refusal sentence
 * and WHERE it asks; neither owns a copy of the answer.
 *
 * Maintainer ruling, 2026-08-12 (Option B), for the read. Acceptance,
 * verbatim: *"stranger with valid auth + run id ⇒ denied; triggering user ⇒
 * screen; holder of `sys_automation_run` read ⇒ screen."* #19987 applies the
 * same shape to the write, by triage direction as execution of that ruling.
 *
 * ## ⛔ Why this is NOT the grant check one route up
 *
 * The obvious gate — require the `sys_automation_run` grant, exactly as
 * `/:name/runs/:runId` does — was **considered and ruled out**, and the reason
 * is the whole point of #7968: it would **refuse the end user the flow paused
 * for**. The pause exists because the flow is asking THIS caller to fill a form
 * in; a screen served only to grant-holders, or a resume accepted only from
 * them, is a pause answerable by everyone except its audience. So the grant is
 * the OVERRIDE half (operator tooling, support, an integration that feeds a
 * signal wait), never the whole question — and the over-block direction is
 * pinned as hard as the under-block one (`automation-screen-read-gate.test.ts`,
 * `automation-resume-caller-gate.test.ts`).
 *
 * ## What the identity half reads, and why that field
 *
 * `ExecutionLogEntry.trigger.userId` — the caller whose request started the run,
 * written by the engine's single `buildRunTrigger` chokepoint (#7533) at every
 * site that records a run. It is the only identity the run itself carries. It
 * matters on the write for the reason it matters on the read, and more: a
 * resumed run continues under the context STORED on the run, so the run's data
 * nodes run as the user who started it, whoever submitted the values.
 *
 * ⚠️ It is deliberately NOT the richer per-run authority question — "may this
 * caller resume THIS suspension, per its declared `resumeAuthority`/assignee
 * state". That is Option A, recorded as the coherent end state and ADR-0019
 * class design work; B does not preclude it, because both refuse the same
 * stranger and admit the same end user.
 *
 * ## The membership both halves stand on
 *
 * [ADR-0093 D8.1, as amended] Who continues a paused run of an organization, or
 * reads its screen, is a member of that organization, asked before either half
 * ({@link pausedRunMembership}): starting the run, or holding the grant, is no
 * membership. A caller who is not one is not served the run (`unserved`): each
 * door answers them what it answers them for an id nobody holds, so nothing of
 * the run is told, and the pause stays parked.
 *
 * The override half asks one thing more ({@link grantReachesPausedRun}): the
 * grant is resolved for the active organization, so where the organization wall
 * stands it reaches that organization's runs alone, as the object read does. A
 * run it does not reach is `unserved` too, the run read's own answer for it.
 * The starter needs the membership and nothing else.
 *
 * ## An outage is no refusal
 *
 * While the paused-run store cannot be read, every caller's answer is `down`,
 * the system's too, and both doors serve it as `503 STORE_UNAVAILABLE`. The
 * membership question finds it first; it is asked again where a refusal would
 * be given ({@link pausedRunStoreIsDown}), because the reads below answer
 * nothing in an outage instead of throwing.
 *
 * ## The non-denials
 *
 * Everything {@link mayReadRunState} decides: a system context passes, a
 * deployment with no `plugin-security` (or a partial one) passes, and an
 * `explain` that throws fails CLOSED — but only the OVERRIDE half fails closed,
 * so the triggering user still reaches their own pause while the permission
 * subsystem is unavailable. That asymmetry is the point of a two-half gate: the
 * end user's access does not depend on operator infrastructure.
 *
 * The identity half, in turn, never admits on absence: a run with no
 * `trigger.userId` (a schedule), a service without `getRun`, a `getRun` that
 * throws, and a run `getRun` cannot find all admit nobody on this half — never
 * everybody — and leave the answer to the override half.
 */
async function pausedRunStanding(
    deps: DomainHandlerDeps,
    context: HttpProtocolContext,
    automationService: Partial<IAutomationService>,
    runId: string,
): Promise<'admitted' | 'refused' | 'unserved' | 'down'> {
    const ec = context?.executionContext;

    // ── First, for both halves: a member of the run's organization ───────────
    const membership = await pausedRunMembership(automationService, runId, ec, deps.logger);
    if (membership === 'down') return 'down';
    if (ec?.isSystem === true) return 'admitted';
    if (membership !== 'member') return membership === 'outside' ? 'unserved' : 'refused';

    // ── Half 1: the run's own trigger identity ───────────────────────────────
    // Best-effort: `getRun` is optional on `IAutomationService`, and a service
    // that cannot answer who triggered a run simply does not admit anyone on
    // this half — it never admits everyone. A throw is the same: unresolved,
    // not granted.
    const callerId = typeof ec?.userId === 'string' && ec.userId !== '' ? ec.userId : undefined;
    if (callerId && typeof automationService.getRun === 'function') {
        const run = await automationService.getRun(runId).catch(() => undefined);
        const triggerUserId = (run as { trigger?: { userId?: unknown } } | null | undefined)?.trigger?.userId;
        if (typeof triggerUserId === 'string' && triggerUserId === callerId) return 'admitted';
    }

    // ── Half 2: the operator override, asked as ONE question with #7900 ──────
    // The grant and the run speak of one organization (ADR-0093 D8.1).
    const reaches = await mayReadRunState(deps, context)
        ? await grantReachesPausedRun(deps, context, automationService, runId)
        : undefined;
    if (reaches === undefined) return await pausedRunStoreIsDown(automationService, runId, deps.logger) ? 'down' : 'refused';
    return reaches ? 'admitted' : 'unserved';
}

/**
 * Whether the caller is an operator on the paused run `runId`: the override
 * half of {@link pausedRunStanding} alone, read access to run state that
 * reaches this run. Asked where starting the run is not enough (a timed wait
 * before its time), so a starter who also holds the grant is judged by where
 * the grant reaches. What cannot be read admits nobody.
 */
async function isPausedRunOperator(
    deps: DomainHandlerDeps,
    context: HttpProtocolContext,
    automationService: Partial<IAutomationService>,
    runId: string,
): Promise<boolean> {
    return (await mayReadRunState(deps, context))
        && (await grantReachesPausedRun(deps, context, automationService, runId)) === true;
}

/**
 * [#7968] The screen route's gate: {@link pausedRunStanding} as a guard
 * clause, refusing with {@link SCREEN_READ_DENY_MESSAGE}, and answering for a
 * run the caller is not served what it answers for an unknown id.
 *
 * ## Order of operations — the 404 comes FIRST, on purpose
 *
 * Unlike the #7900 gate (which fires before the automation service is consulted
 * at all), this one runs AFTER `getSuspendedScreen`, and that ordering is a
 * decision with two reasons:
 *
 *  1. **A nonexistent run id must keep answering exactly as it does today.**
 *     The gate's identity half is derived from the run, so an unresolvable run
 *     would have to fail CLOSED — turning today's `404 No pending screen for
 *     run` into a 403 for every caller, including the honest ones who mistyped.
 *     Deciding only where there IS a screen to disclose keeps every 404 path
 *     byte-identical.
 *  2. **It cannot be asked earlier anyway.** The identity is a property of the
 *     run, so the run must be looked up before the question exists. Nothing is
 *     disclosed by the lookup: a refused caller gets the refusal, never the
 *     spec.
 *
 * The consequence, stated rather than hidden: a stranger IN THE RUN'S OWN
 * ORGANIZATION can still tell a paused run id (403) from an unknown one (404).
 * That existence oracle is the price of leaving the not-found behaviour
 * untouched, and it is strictly narrower than the disclosure it replaces (an
 * id, not the record's values). A caller who is no member of the run's
 * organization gets the 404 ([ADR-0093 D8.1]).
 */
async function refuseUnrelatedScreenRead(
    deps: DomainHandlerDeps,
    context: HttpProtocolContext,
    automationService: Partial<IAutomationService>,
    runId: string,
): Promise<HttpDispatcherResult | undefined> {
    const standing = await pausedRunStanding(deps, context, automationService, runId);
    if (standing === 'admitted') return undefined;
    if (standing === 'down') return pausedRunStoreDown(deps);
    if (standing === 'unserved') return noPendingScreen(deps);
    return {
        handled: true,
        response: deps.error(SCREEN_READ_DENY_MESSAGE, RUN_READ_DENY_STATUS, { code: RUN_READ_DENY_CODE }),
    };
}

/**
 * [#19987] The resume door's caller gate: {@link pausedRunStanding} as a guard
 * clause, refusing with {@link RESUME_DENY_MESSAGE} under the screen read's
 * `code` and `status`. A run the caller is not served answers them what an
 * unknown id does: this same refusal, or, for a holder of the run-state grant,
 * who reaches the engine with an unknown id, the engine's own not-found answer.
 *
 * What it closes, measured: the arm validated the body and called
 * `resume(runId, signal)` without reading any identity, so an authenticated
 * stranger holding another user's run id continued that user's paused run —
 * and the run went on under the starter's STORED context, with the stranger's
 * values. The read twin on the same pause already refused that stranger.
 *
 * ## It never refuses a caller the suspended node itself authorizes
 *
 * The node-level gate is the engine's `resumeAuthority` (#3801 / #5561), a
 * closed enum that names no person:
 *
 *   `'any'`     — `screen`, `wait`, `map`, `subflow`: the route is the intended
 *                 door, and "any" authorizes no specific caller, so this gate
 *                 adds starter-or-grant there;
 *   `'service'` — `approval`, `approval_revise`: refused by the ENGINE to every
 *                 caller of this door, because the service marker is a symbol
 *                 no JSON body can carry. An approver decides through
 *                 `ApprovalService`, which resumes in process and never enters
 *                 this handler;
 *   undeclared  — resolves to `'service'` (#5561), the same.
 *
 * So no caller this door admitted before is one the node names, and the node
 * gate still answers — unchanged, word for word — for every caller this gate
 * admits.
 *
 * ## Order of operations — AFTER the body checks, immediately BEFORE `resume()`
 *
 *  - **After the body checks.** They read nothing about the run, so every 400
 *    they answer stays byte-identical for every caller, and the lookup below is
 *    spent only on a request the engine would otherwise receive.
 *  - **Before `resume()`.** Nothing reaches the engine until the caller is
 *    admitted, so a refused resume consumes nothing: the pause stays parked and
 *    the rightful caller can still answer it.
 *  - **Fail-closed on a run `getRun` cannot resolve, with no 404-first step —
 *    the one place this door departs from the read twin, and why.** The read
 *    twin answers 404 first because `getSuspendedScreen` is a durable,
 *    authoritative "is there anything to disclose". This door has no such probe
 *    short of `resume()` itself, which consumes the pause. `getRun`'s `null` is
 *    NOT that probe: the engine answers `null` for a run that is parked and
 *    resumable when its durable read degrades, and after its in-memory ring
 *    evicts the entry on a deployment with no suspended-run store — and a
 *    caller able to start flows can drive that eviction. Letting `null` through
 *    to `resume()` would open the gate in exactly those states. So the answers
 *    that move are only those of a caller who is neither the run's starter, nor
 *    a grant holder, nor a system context: an unknown or finished run answers
 *    them this 403 instead of the engine's 404 — which also means a stranger
 *    cannot tell a paused run id from an unknown one here. For every caller the
 *    gate admits, every engine answer (the unknown and finished runs' 404
 *    included) is unchanged.
 *
 * ⛔ Not the MCP door's rule. `resume_run` (`./mcp.ts`) is starter-only by
 * design and admits no operator override; this door keeps the override half,
 * as the read twin does.
 */
async function refuseUnrelatedResume(
    deps: DomainHandlerDeps,
    context: HttpProtocolContext,
    automationService: Partial<IAutomationService>,
    runId: string,
): Promise<HttpDispatcherResult | undefined> {
    // [ADR-0090 D10] A delegated agent resumes only a run that carries its own
    // delegation, whatever else would admit it here: the resumed segment runs
    // on the run's stored context, never on the caller's.
    const delegatedRefusal = await delegatedResumeRefusal(automationService, runId, context?.executionContext);
    if (delegatedRefusal) {
        // The delegation is read from the same store: unread, it refuses nobody.
        if (await pausedRunStoreIsDown(automationService, runId, deps.logger)) return pausedRunStoreDown(deps);
        return {
            handled: true,
            response: deps.error(delegatedRefusal, DELEGATED_RESUME_DENY_STATUS, { code: DELEGATED_RESUME_DENY_CODE }),
        };
    }
    const standing = await pausedRunStanding(deps, context, automationService, runId);
    if (standing === 'admitted') return undefined;
    if (standing === 'down') return pausedRunStoreDown(deps);
    if (standing === 'unserved' && await mayReadRunState(deps, context)) {
        return resumeOfUnknownRun(deps, automationService, runId);
    }
    return {
        handled: true,
        response: deps.error(RESUME_DENY_MESSAGE, RUN_READ_DENY_STATUS, { code: RUN_READ_DENY_CODE }),
    };
}

/**
 * [#25820] Whether the run `runId` names belongs to a flow OTHER than the one
 * the path names — the scope check of every `/:name/runs/:runId/*` door.
 *
 * Every one of those doors reads the run by id alone, so until this card the
 * `:name` segment was accepted and ignored: `POST /OTHER/runs/RUNID/resume`
 * completed another flow's paused run, `GET /OTHER/runs/RUNID` served it, and
 * the cancel and restore verbs acted on it. The ruling (triage 6399818476): a
 * flow that exists but does not own the run is answered exactly as an unknown
 * name — and an unknown name owns no run, so both reach this one predicate.
 * Each door answers a `true` with ITS OWN not-found answer for a run nobody
 * holds, so "another flow's run" and "no such run" cannot be told apart.
 *
 * The owner is what the service records: the run's `ExecutionLog.flowName`
 * (`getRun`), else the suspended-run list (`listSuspendedRuns`), which still
 * names a parked run when `getRun` answers `null` — the degraded durable read
 * and the evicted in-memory ring `refuseUnrelatedResume` documents.
 *
 * ⚠️ Answers `false` when neither probe names an owner (a service without
 * either optional member, or a run neither can see). That is "cannot prove a
 * mismatch", not "matches": the door then answers what it answered before this
 * card, and the engine's own not-found answer still holds for an unknown run.
 * ⛔ Not an authorization gate — who may act stays where it was decided; this
 * runs after those gates and before the verb, so a mismatch consumes nothing.
 */
async function runIsOutsideFlow(
    automationService: Partial<IAutomationService>,
    flowName: string,
    runId: string,
): Promise<boolean> {
    let owner: string | undefined;
    if (typeof automationService.getRun === 'function') {
        const run = await automationService.getRun(runId).catch(() => undefined);
        if (typeof run?.flowName === 'string' && run.flowName) owner = run.flowName;
    }
    if (owner === undefined && typeof automationService.listSuspendedRuns === 'function') {
        let parked: ReturnType<NonNullable<IAutomationService['listSuspendedRuns']>> | undefined;
        try {
            parked = automationService.listSuspendedRuns();
        } catch {
            parked = undefined;
        }
        const entry = Array.isArray(parked) ? parked.find((r) => r?.runId === runId) : undefined;
        if (typeof entry?.flowName === 'string' && entry.flowName) owner = entry.flowName;
    }
    return owner !== undefined && owner !== flowName;
}

/**
 * [#25820] The code the resume and run-read doors answer a run nobody holds
 * under the path's flow with — the engine's own resume refusal code, which
 * the run-read door now shares so the two doors onto one run agree that it is
 * not there (ADR-0112 ledger: `@objectstack/runtime`).
 */
const RUN_NOT_FOUND_CODE = 'RUN_NOT_FOUND';

/**
 * [#43185] `getSuspendedScreen` as the resume door asks it. `strict` is the
 * engine's own option, as `getRun`'s is, and not on the service contract: a
 * service that does not know it answers its ordinary reading.
 */
interface StrictScreenRead {
    getSuspendedScreen(runId: string, options: { strict: true }): Promise<ScreenSpec | null>;
}

/**
 * [#25820] The engine's answer to `resume()` of a run it holds no suspension
 * for, spelled as the engine spells it (`service-automation` `run-resume.ts`),
 * so the resume door's mismatch answer is the unknown-run answer byte for byte.
 * Pinned against each other in `automation-run-flow-scope.test.ts`.
 */
function unknownSuspendedRun(runId: string): AutomationResult {
    return { success: false, code: RUN_NOT_FOUND_CODE, error: `No suspended run '${runId}'` };
}

/** The resume door's answer for a run nobody holds: the engine's, through the one table. */
async function resumeOfUnknownRun(
    deps: DomainHandlerDeps,
    automationService: Partial<IAutomationService>,
    runId: string,
): Promise<HttpDispatcherResult> {
    const notFound = await classifyResumeResult(deps, automationService as IAutomationService, runId, unknownSuspendedRun(runId));
    return { handled: true, response: deps.error(notFound!.message, notFound!.status, notFound!.details) };
}

/** The refusal the resume table's row for `code` serves, under `message`. */
function resumeRowRefusal(code: NonNullable<AutomationResult['code']>, message: string): ResumeRefusal {
    return { message, status: RESUME_REFUSAL_ROWS.get(code)!.status, details: { code } };
}

/**
 * What every door onto a paused run answers while the store cannot be read, to
 * every caller and for every id: the resume table's own row for an outage, the
 * one the engine's refusal of the same resume is served through, under a
 * message that names nothing of the run.
 */
export function pausedRunStoreDownRefusal(): ResumeRefusal {
    return resumeRowRefusal('STORE_UNAVAILABLE', PAUSED_RUN_STORE_DOWN_MESSAGE);
}

/** Whether the path is one of the two doors onto a paused run: its resume, or the screen it waits on. */
function isPausedRunDoor(parts: string[], method: string): boolean {
    return parts[1] === 'runs' && Boolean(parts[2])
        && ((parts[3] === 'resume' && method === 'POST') || (parts[3] === 'screen' && method === 'GET'));
}

/** {@link pausedRunStoreDownRefusal} as the REST doors serve it. */
function pausedRunStoreDown(deps: DomainHandlerDeps): HttpDispatcherResult {
    const refusal = pausedRunStoreDownRefusal();
    return { handled: true, response: deps.error(refusal.message, refusal.status, refusal.details) };
}

/** The screen door's answer for a run nobody holds, or one that shows no screen. */
function noPendingScreen(deps: DomainHandlerDeps): HttpDispatcherResult {
    return { handled: true, response: deps.error('No pending screen for run', 404) };
}

/**
 * The screen read's 404 for a run that only needs to be continued, for a caller
 * the run's screen would be served to; `undefined` for every other run and
 * caller, who get {@link noPendingScreen} and learn nothing of the run.
 */
async function readyToContinueAnswer(
    deps: DomainHandlerDeps,
    context: HttpProtocolContext,
    automationService: Partial<IAutomationService>,
    name: string,
    runId: string,
): Promise<HttpDispatcherResult | undefined> {
    try {
        if (!await isRunReadyToContinue(automationService, runId)) return undefined;
    } catch {
        // The engine logged the failure with its cause; the caller is told of the outage.
        return pausedRunStoreDown(deps);
    }
    if (await runIsOutsideFlow(automationService, name, runId)) return undefined;
    if (await pausedRunStanding(deps, context, automationService, runId) !== 'admitted') return undefined;
    return { handled: true, response: deps.error(READY_TO_CONTINUE_MESSAGE, 404, { readyToContinue: true }) };
}

/**
 * [#25820] The engine's answer to `restoreConsumedSuspension()` of a run it
 * knows nothing about, spelled as the engine spells it (`service-automation`
 * `consumed-suspension-restore.ts`), for the same reason.
 */
function unknownRestoreTarget(runId: string): { restored: false; runId: string; refusal: string; reason: string } {
    return { restored: false, runId, refusal: 'RUN_NOT_FOUND', reason: `No run '${runId}' is known` };
}

/**
 * [#20552] The metadata type a flow definition is redacted as — the key of the
 * `flow` entry the automation plugin registers in the per-type redactor
 * registry (`@objectstack/spec/kernel`).
 */
const FLOW_METADATA_TYPE = 'flow';

/**
 * [#20552] What every exit of this domain that answers with a flow DEFINITION
 * serves: the definition with its credentials withheld — today the inbound
 * hook's HMAC secret on the start node (ADR-0041), which any authenticated
 * caller of `GET /:name` used to read back verbatim.
 *
 * It is the SAME redaction the metadata plane applies to the same flow
 * (`redactMetadataItem`, resolving the registry's `flow` entry), so the two
 * doors onto one definition cannot disagree about what is withheld; this
 * function holds no opinion of its own about what a credential is.
 *
 * Applied at the four exits — `GET /:name`, the `PUT /:name`
 * write answers (#12206: a write answers what the subsequent read serves) and
 * the clone answer — and NOT to `automationService.getFlow` itself: that is the
 * in-process read the clone copies a WHOLE definition through (ADR-0126 §7.1),
 * secret included, and redaction is a serving act.
 *
 * [#47329] And, by the metadata plane's rule for handler source, without the
 * text of its script steps for a caller who may not author metadata.
 */
function servedFlowDefinition<T>(flow: T, context: HttpProtocolContext): T {
    const served = redactMetadataItem(FLOW_METADATA_TYPE, flow);
    const ec = context?.executionContext;
    return ec?.isSystem === true || !handlerSourceWithheldFrom(ec) ? served : withoutHandlerSources(FLOW_METADATA_TYPE, served);
}

/** The engine-local read over every holder (service-automation's `AutomationEngine.getHeldFlow`). */
interface HeldFlowSource {
    getHeldFlow?(name: string): unknown;
}

/**
 * [ADR-0150 D3, #34145; seat ruling 6884403301, amendment 7; seat ruling
 * 6911640332, M1 = B] The reader for a DURABLE question this domain's write
 * doors ask of a flow name — is it taken (the clone's target), what did the
 * engine hold before this write (the put-back copy), which credential does it
 * keep (the carried-forward secret), does the engine hold it at all
 * (`DELETE`'s existence probe). A name ONE package holds is judged over every
 * holder (`getHeldFlow`): a flow whose one holder's package is disabled is
 * still held, so these answers do not move with that package's enable state.
 * A name two packages hold is read on its served holder (`getFlow`), as the
 * bare read, the bare metadata save (#32605) and amendment 9's doors read it:
 * the engine's read over every holder refuses such a name, and that refusal
 * is not the doors' answer. `getFlow` keeps its own refusal for a name two
 * served holders hold.
 *
 * The engine's `getHeldFlow` is engine-local, not on the service contract; a
 * service without it (a host composing another engine, which has no package
 * to disable) is asked its `getFlow`. `undefined` when the service offers
 * neither read.
 */
function heldFlowReader(
    automationService: Pick<IAutomationService, 'getFlow'>,
): ((name: string) => Promise<unknown>) | undefined {
    const source = automationService as HeldFlowSource;
    const getHeldFlow = source.getHeldFlow;
    const getFlow = automationService.getFlow;
    const served = typeof getFlow === 'function'
        ? (name: string): Promise<unknown> => getFlow.call(automationService, name)
        : undefined;
    if (typeof getHeldFlow === 'function') {
        return async (name) => {
            try {
                return await getHeldFlow.call(source, name);
            } catch (e) {
                if (e instanceof PackageScopedNameRefusedError && served !== undefined) return served(name);
                throw e;
            }
        };
    }
    return served;
}

/**
 * [#34145] The clone door's taken-name probe ({@link heldFlowReader}): the
 * held body, `null` when no holder has the name, and `true` when the read
 * refuses the name as one two or more packages hold
 * (`PackageScopedNameRefusedError`, the served read's refusal of a name two
 * served holders hold): such a name is taken, and the door answers its own
 * name-taken refusal, whose remedy is a new name. Any other failure is thrown
 * on.
 */
async function cloneTargetHeld(readHeld: (name: string) => Promise<unknown>, name: string): Promise<unknown> {
    try {
        return await readHeld(name);
    } catch (e) {
        if (e instanceof PackageScopedNameRefusedError) return true;
        throw e;
    }
}

/**
 * [#20552] The write-path inverse for the two doors that overwrite a flow by
 * name (`PUT /:name`): a body that carries the
 * projected form — no secret where the read served none — keeps the secret the
 * engine holds, so a read → edit → republish round trip never wipes it; an
 * explicit value replaces it. The metadata plane's own save door applies the
 * same inverse (`carryForwardRedactedValues`), so both authoring surfaces keep
 * one rule.
 *
 * The comparison runs against the definition the ENGINE holds (the raw
 * in-process read, {@link heldFlowReader} [#34145]: a disabled sole holder's
 * included, a name two packages hold read on its served holder), not a
 * served copy. A service with no read, or a name it does not hold, carries
 * nothing — the body is registered as written, and a missing secret is
 * refused by the engine's own registration gate, loudly.
 */
async function keepStoredFlowCredentials(
    automationService: Pick<IAutomationService, 'getFlow'>,
    name: string,
    definition: unknown,
): Promise<unknown> {
    const readHeld = heldFlowReader(automationService);
    if (readHeld === undefined) return definition;
    const stored = await readHeld(name);
    if (!stored) return definition;
    return carryForwardRedactedValues(FLOW_METADATA_TYPE, definition, stored);
}

/**
 * [#8055] A refusal thrown by `registerFlow` is the CALLER's metadata being
 * wrong — serve it as one.
 *
 * Every throw `registerFlow` can raise is a verdict on the definition in the
 * request body: `FlowSchema.parse` (a missing `label`, an unknown node key),
 * `validateControlFlow` (a malformed ADR-0031 region), `validateNodeConfigKeys`
 * (#4277's undeclared config key) and `validateFlowExpressions` (ADR-0032's
 * malformed predicate). None of them carries a `.status`, so both dispatcher
 * error exits fell back to **500 INTERNAL_ERROR** for four measured bodies
 * (#8055) — and 500 is the one thing the answer is not. Two costs, the same
 * pair #7535 spelled out on the sibling `/toggle` route:
 *
 *  - A retry-on-5xx client re-sends a request that can never succeed.
 *  - An agent authoring a flow reads "the server broke" instead of "your
 *    metadata is wrong". Case 4 is the sharpest: #4277 shaped that message so
 *    an authoring agent can SELF-CORRECT ("unknown config key `x` … not
 *    declared by this node type's configSchema … Declared here: …"), and it
 *    arrived under a status telling the agent to try again unchanged.
 *
 * ⛔ This changes the CLASS and the ENVELOPE only. Which bodies are refused is
 * decided entirely inside the engine and is not touched here — a definition
 * that registered before still registers, and every one that was refused is
 * still refused, with the engine's own message intact (a 400 never reaches the
 * #3867 5xx sanitiser, so the #4277 prescription survives verbatim).
 *
 * ## Why the whole call, rather than a recognised subset
 *
 * The alternative is to reclassify only the shapes this file can name — a
 * `ZodError`, or an engine message matched by its prose. #7535's fix rejected
 * exactly that ("teaching a shared catch to recognise one engine's message
 * string would make every domain's not-found depend on that prose"), and here
 * it would also be wrong on the merits: `registerFlow` IS the parse of a
 * caller-supplied document, so "the definition is bad" is the honest default
 * for a refusal it raises, not a guess about which one it raised.
 *
 * The escape hatch is the producer's, and it is the same precedence
 * `errorFromThrown` already applies: an error that DECLARES its own class with
 * `.status` / `.statusCode` keeps it. Nothing in the engine declares one today,
 * so this is not a live branch — it is the seam that keeps a future engine-side
 * "the flow store is unreachable" (a genuine 503) from being answered as the
 * author's fault.
 *
 * ## Why a `fields[]` entry with no path for the non-Zod refusals
 *
 * The engine's own messages LOCATE the fault in prose (`node 'n' (notify):
 * unknown config key \`totallyBogusKey\` at config.totallyBogusKey`), and
 * re-deriving that location by parsing the sentence is the same prose
 * dependency rejected above. So the entry addresses the body root — the
 * convention {@link fieldsFromZodIssues} already uses for a failure with no
 * path to point at — and carries the engine's text as its message. `code` is
 * `invalid_value`, the ADR-0114 catalog's "rejected for a reason no other
 * member names".
 *
 * The Zod branch's per-issue `code` is whatever {@link fieldsFromZodIssues}
 * produces — since #8124 that is the ADR-0114 D3 catalog: the helper maps
 * through `zodIssuesToFields` (`@objectstack/spec`), the same table the REST
 * transport applies, so `/analytics`, `/notifications` and this route speak
 * one field-code vocabulary instead of leaking Zod's.
 */
function flowDefinitionRefusal(err: any): unknown {
    // The producer declared its class; the boundary does not overrule it.
    if (typeof err?.status === 'number' || typeof err?.statusCode === 'number') return err;
    // Already the house shape (a service that throws `validationFailure` itself)
    // — re-wrapping would only duplicate the message.
    if (validationFailureDetails(err)) return err;

    // A Zod parse failure. The raw issue array must NOT reach the wire: it is
    // Zod's internal shape on a position the house envelope owns, and
    // `errorFromThrown` copies any `.issues` into `details` verbatim — which is
    // precisely how `{expected:'string', code:'invalid_type', path:['nodes',0,
    // 'label']}` was answered to a caller. Mapped to `fields[]` here, so the
    // converted error carries no `.issues` for that branch to find.
    const issues: unknown[] | undefined = Array.isArray(err?.issues) ? err.issues : undefined;
    if (issues && issues.every((i: any) => Array.isArray(i?.path))) {
        const fields = fieldsFromZodIssues(issues as Parameters<typeof fieldsFromZodIssues>[0]);
        return validationFailure(
            fields.length > 0
                ? `Invalid flow definition: ${fields.map((f) => `${f.field}: ${f.message}`).join('; ')}`
                : 'Invalid flow definition',
            fields,
        );
    }

    const message = typeof err?.message === 'string' && err.message.trim() !== ''
        ? err.message
        : 'Invalid flow definition';
    return validationFailure(message, [
        { field: '(body)', code: 'invalid_value', message },
    ]);
}

/**
 * The slice of the messaging service the notify channel check reads:
 * `MessagingService.getKnownChannels()` in `@objectstack/service-messaging`,
 * declared structurally because this package takes no dependency on it (the
 * `notify` node's own `MessagingServiceSurface` does the same). Every channel
 * the service knows: the ones registered directly, and each lazy provider
 * (`email`, `sms`, `push`) whether or not its transport is installed yet.
 */
interface NotifyChannelRegistry {
    getKnownChannels(): ReadonlyArray<{ id: string; configured: boolean }>;
}

/**
 * Refuse, at the `/automation` definition write doors, a `notify` node that
 * names a channel this deployment does not register (ruling 6810493176, letter
 * B): a `400 VALIDATION_FAILED` that names each node and channel, located at
 * the node's `config.channels`, and lists the registered channels as the fix.
 * `undefined` when there is nothing to refuse, or nothing to judge against.
 *
 * A channel is code a plugin registers with the messaging service, never data
 * an administrator adds later, so a name no plugin registers can only be a
 * typo or a missing plugin: at run time every delivery on it fails with
 * `channel 'NAME' not registered`, and the node records a warning, after the
 * flow was saved and armed with no word to its author. Positions and queues an
 * approval node names are a different kind of name — runtime data an
 * administrator adds and removes — and are not judged here.
 *
 * ## Why the registry is complete when this reads it
 *
 * The channel registry fills during the boot (`messaging-service.ts` says why a
 * mount may arrive after `kernel:ready`), so an absence is a verdict only once
 * nothing can still register. Three facts make it one here:
 *
 *  - **The kernel's own boot fact.** The check runs only when
 *    `isRequestKernelReady(context)` answers `true` — the request kernel's
 *    `hasBootPhaseSettled('kernel:ready')`: every plugin's `start()` and every
 *    `kernel:ready` handler has run, and no plugin can be added to a kernel
 *    once its boot has begun (`ObjectKernel.use`). The messaging plugin
 *    registers the inbox in `init()` and its `email`, `sms` and `push`
 *    providers from its own `kernel:ready` handler. Before that, or on a deps
 *    that cannot answer, nothing is judged.
 *  - **Known, not mounted.** It reads `getKnownChannels()`, which lists a lazy
 *    provider whose transport is not installed yet (`email` with no email
 *    service): such a channel can start sending without a flow edit once its
 *    transport is configured, so a node naming it is never refused for it.
 *    Only a name the messaging service knows no channel or provider for is.
 *  - **No registry, no verdict.** With no messaging service the `notify` node
 *    delivers nothing whatever it names (it records a skipped step), and a
 *    messaging service with no `getKnownChannels()` (another implementation of
 *    the service) cannot be enumerated: neither is judged. Nor is a reader
 *    that throws, answers something other than a list, or answers a list
 *    with any member that is not a `{ id: string }`: an unreadable registry
 *    gives no verdict, and the save goes on as before.
 *
 * Read per request and recorded nowhere: the answer is the registry as it
 * stands at this save (AGENTS.md, "Startup registry reads").
 *
 * Judged at the save doors only, never in `registerFlow`: the boot pull
 * registers a package's flows from the automation plugin's `start()`, before
 * the messaging plugin's `kernel:ready` handler has registered its providers,
 * and a stored row re-registered later must keep binding as it did when it
 * was saved. Every node is judged, at any region depth: the predicate is
 * `@objectstack/lint`'s `unregisteredNotifyChannels`, which the metadata
 * door's publish gate asks too (#38174).
 */
async function refuseUnknownNotifyChannels(
    deps: DomainHandlerDeps,
    context: HttpProtocolContext,
    name: string,
    flow: unknown,
): Promise<HttpDispatcherResult | undefined> {
    if (!flow || typeof flow !== 'object') return undefined;
    if (deps.isRequestKernelReady?.(context) !== true) return undefined;
    let messaging: Partial<NotifyChannelRegistry> | undefined;
    try {
        messaging = await deps.resolveService(context, 'messaging');
    } catch {
        messaging = undefined;
    }
    if (typeof messaging?.getKnownChannels !== 'function') return undefined;
    // A reader that throws, or answers anything but a list, is a registry this
    // door cannot read: not judged, like a service with no reader at all. The
    // save goes on as it did before this check existed, and a delivery on an
    // unknown channel still reports itself at run time. So is a list with any
    // member that is not a `{ id: string }` (the declared `NotifyChannelRegistry`
    // shape): dropping such members would leave a roster that misses channels
    // the reader does know, and refuse every name it carries.
    let read: unknown;
    try {
        read = messaging.getKnownChannels();
    } catch {
        return undefined;
    }
    if (!Array.isArray(read)) return undefined;
    const isChannel = (entry: unknown): entry is { id: string; configured: boolean } =>
        !!entry && typeof entry === 'object' && typeof (entry as { id?: unknown }).id === 'string';
    if (!(read as unknown[]).every(isChannel)) return undefined;
    const known = read as Array<{ id: string; configured: boolean }>;
    const knownIds = known.map((entry) => entry.id);

    // [#38174] One predicate for both flow write doors: the metadata door's
    // publish gate asks the same one (`flow-notify-channel-unregistered`).
    const hits = unregisteredNotifyChannels(flow, knownIds);
    const lines = hits.map((hit) => hit.line);
    const fields = hits.map((hit) => ({ field: hit.field, code: 'invalid_value', message: hit.line }));
    if (lines.length === 0) return undefined;

    const roster = known.length === 0
        ? 'This deployment registers no channel.'
        : `The channels this deployment registers: ${known
            .map((entry) => `\`${entry.id}\`${entry.configured ? '' : ' (no transport configured yet)'}`)
            .join(', ')}.`;
    const message =
        `Flow '${name}' rejected: ${lines.length} notify channel(s) no plugin registers:\n` +
        lines.map((line) => `  - ${line}`).join('\n') + '\n' +
        `${roster} Name one of them in the node's \`channels\`, or install the plugin that provides the channel ` +
        `and save the flow again. A delivery on a channel nothing registers fails at every run.`;
    return {
        handled: true,
        response: deps.errorFromThrown(validationFailure(message, fields), VALIDATION_FAILED_STATUS),
    };
}

/**
 * [#20679, ADR-0126 §2] THE LOCKED BASE at this domain's definition-write and
 * removal doors — `PUT /:name`, `DELETE /:name`, and (until #38174 retired it) `POST /` onto a name the
 * engine already holds (a create onto an existing name is an overwrite).
 *
 * ADR-0126 §2 puts a packaged flow in Regime C: "the packaged base is locked —
 * in-place edit refused loudly at the write door". The metadata door kept that
 * promise (`PUT /meta/flow/:name` on a flow a code package ships answers `403`
 * `NOT_OVERRIDABLE`) and these doors did not: behind the `manage_metadata`
 * authoring gate they went straight to the engine's `registerFlow` /
 * `unregisterFlow`, which hold no lock and must not grow one — the boot pull
 * registers every packaged flow through that same method. So an administrator
 * refused at one door onto the artifact could rewrite, or remove, the same
 * packaged flow in the live engine through another.
 *
 * ## One predicate, asked of its owner
 *
 * The verdict is the metadata protocol's, and it is ASKED, never re-derived
 * here: `packagedBaseRefusal` answers with the same predicate (is the name
 * artifact-backed, does the type have an overlay channel) and the same
 * emitter `saveMetaItem` / `deleteMetaItem` use, so the two doors cannot
 * disagree about which flows are locked or what the refusal says. The refusal
 * is relayed as the producer built it — code, status and sentence — so this
 * domain stamps no code of its own. What stays open is exactly what the ADR
 * keeps open: a flow no code package ships (the customer's own) is written and
 * removed as before; `POST /:name/clone` authors a sibling under a new name
 * (§7.1); `POST /:name/toggle` is the activation switch (§7.2), not a
 * definition write.
 *
 * ## Refuse first, then mutate
 *
 * Asked before the engine is called, so a refused write registers nothing and
 * a refused removal unregisters nothing. On `DELETE` that also places it ahead
 * of the engine's own ADR-0126 §7.3 refusal (`DELETE_RESTRICTED` / 409, a
 * packaged subflow a packaged caller still reaches): a packaged base is locked
 * whoever calls it, so that refusal is reached at this door only where this one
 * admits the removal — with `OS_METADATA_WRITABLE` opening the `flow` type.
 *
 * ## Resolved as an authorization FACT
 *
 * `resolveServiceOrLoud`, not the `resolveService` probe: a `protocol` slot
 * that is WIRED and failed to resolve is re-raised, so the write fails rather
 * than proceeding as though nothing were locked. A composition with no metadata
 * protocol at all — or one whose protocol brings no locked-base verdict — has
 * no metadata door to be at parity with and no packaged base it can name, and
 * keeps today's behaviour. Unscoped, exactly as the `/meta` domain resolves
 * the slot, so both doors ask the SAME protocol instance about one artifact.
 */
async function refusePackagedFlowBaseChange(
    deps: DomainHandlerDeps,
    context: HttpProtocolContext,
    name: string,
    operation: 'save' | 'delete',
): Promise<HttpDispatcherResult | undefined> {
    const protocol: Partial<Pick<ObjectStackProtocolImplementation, 'packagedBaseRefusal'>> | undefined =
        await deps.resolveServiceOrLoud(context, 'protocol');
    if (typeof protocol?.packagedBaseRefusal !== 'function') return undefined;
    const refusal = protocol.packagedBaseRefusal({ type: FLOW_METADATA_TYPE, name, operation });
    if (!refusal) return undefined;
    return { handled: true, response: deps.errorFromThrown(refusal) };
}

/**
 * [#20761, ADR-0126 §2, ADR-0131 D6] THE AUTHORING RULE at this domain's
 * definition-write doors — `PUT /:name` and the copy
 * `POST /:name/clone` writes: a flow written through an authoring door is
 * tenant-authored, no exception.
 *
 * Asked of the metadata protocol's `tenantAuthoredWriteRefusal` — the ONE
 * function `/meta`'s flow write asks too — and relayed verbatim, so no door
 * re-derives it and this domain stamps no code of its own:
 *
 *  - a name the loader's set holds is a locked base: `packagedBaseRefusal`'s
 *    answer, which this door asked directly before (#20679) and now reaches
 *    through the rule that reuses it — so a round trip of a shipped flow is
 *    refused as a locked base;
 *  - any other name, with a definition whose provenance stamps would classify
 *    it as code-shipped, is refused loudly (`INVALID_METADATA` / 422): which
 *    flows a package ships is the loader's fact, never the caller's claim;
 *  - everything else — a customer flow's own round trip included — proceeds.
 *
 * Asked before the engine is called, so a refused write registers nothing.
 * A protocol that brings the locked-base verdict but not this rule keeps
 * #20679's lock, asked as before; a composition with no protocol keeps
 * today's behaviour, exactly as {@link refusePackagedFlowBaseChange} states —
 * and the engine classifies no flow as packaged from a definition's stamps
 * either way, so nothing a caller sends here can make it count as one.
 */
async function refuseUnauthoredFlowWrite(
    deps: DomainHandlerDeps,
    context: HttpProtocolContext,
    name: string,
    definition: unknown,
): Promise<HttpDispatcherResult | undefined> {
    const protocol: Partial<Pick<ObjectStackProtocolImplementation, 'tenantAuthoredWriteRefusal'>> | undefined =
        await deps.resolveServiceOrLoud(context, 'protocol');
    if (typeof protocol?.tenantAuthoredWriteRefusal !== 'function') {
        return refusePackagedFlowBaseChange(deps, context, name, 'save');
    }
    const refusal = await protocol.tenantAuthoredWriteRefusal({ type: FLOW_METADATA_TYPE, name, item: definition });
    if (!refusal) return undefined;
    return { handled: true, response: deps.errorFromThrown(refusal) };
}

/**
 * [#41942] The engine-local judge (service-automation's
 * `AutomationEngine.judgeFlowWrite`): a definition judged as `registerFlow`
 * judges it, nothing registered. Not on the service contract, so asked for
 * as {@link HeldFlowSource} is.
 */
interface FlowWriteJudge {
    judgeFlowWrite?(name: string, definition: unknown): unknown;
}

/** The engine methods {@link registerAndSaveFlow} drives. */
type FlowRegistrationService =
    Required<Pick<IAutomationService, 'registerFlow'>> & Pick<IAutomationService, 'unregisterFlow' | 'getFlow'>;

/**
 * Put the engine back where it was before this request touched `name`: the
 * definition it held re-registered, or — when it held none — the name
 * withdrawn. The one undo every definition door here shares, so a write the
 * store refused leaves no registration of its own behind, and a refused update
 * does not take the flow it was updating down with it. [#41942] Reached only
 * on an engine with no `judgeFlowWrite` ({@link FlowWriteJudge}): a judged
 * write registers nothing before its save, so it has nothing to undo.
 */
function restoreFlowRegistration(automationService: FlowRegistrationService, name: string, held: unknown): void {
    if (held) automationService.registerFlow(name, held);
    else automationService.unregisterFlow?.(name);
}

/**
 * The flow item route of the metadata door, which reads `?package=` on its
 * save and on its delete (ADR-0048) — the door this one's package refusal
 * sends the caller to, because this one reads no `?package=`.
 */
const FLOW_META_ITEM_ROUTE = '/api/v1/meta/flow';

/**
 * How many packages the package refusal names before it counts the rest: the
 * number the metadata protocol's own refusal shows, so the two list alike.
 */
const FLOW_PACKAGES_SHOWN = 5;

/**
 * ADR-0112 envelope of that refusal: the code and status the protocol's refusal
 * carries — the same `409 RESOURCE_CONFLICT`, only its remedy says what works
 * from this door.
 */
const FLOW_PACKAGE_REFUSAL_STATUS = 409;

/**
 * [#23501, ADR-0048] The packages a flow name's stored rows are bound to, when
 * the store refused one of this door's writes of that name because two or more
 * packages hold it; otherwise `undefined`, and the caller relays the store's
 * refusal as it is.
 *
 * Every write here names no package (see {@link registerAndSaveFlow}), so a
 * name two packages hold is refused by the metadata protocol with
 * `409 RESOURCE_CONFLICT`. That refusal's remedy is written for the doors that
 * take a package — "on the REST door add ?package=" — and this door reads no
 * `?package=`: relayed verbatim, it sent a caller who followed it back here to
 * the identical `409`. The answer this door gives instead names the metadata
 * door, which does take one.
 *
 * Recognised from STRUCTURE, never from the refusal's text. The thrown value
 * carries its ADR-0112 envelope (`code`, `status`) and nothing else: no
 * `details`, no package ids. So two facts are read, and both must hold:
 *
 *  - the envelope is `RESOURCE_CONFLICT` / 409, the protocol's code for a
 *    refusal that comes from environment state; and
 *  - the served flow list (`getMetaItems`, the read `GET /meta/flow` serves)
 *    holds rows of this name bound to two or more packages (`_packageId`).
 *
 * The protocol stays the one decider; the list read only supplies the facts
 * the answer names. When they do not agree (fewer than two packages listed, or
 * a list read that fails or answers off-contract), the store's own refusal is
 * relayed as it was: still a true `409`, never a guessed one.
 */
async function flowPackagesRefusingWrite(
    store: Partial<Pick<MetadataProtocol, 'getMetaItems'>> | undefined,
    refusal: unknown,
    name: string,
): Promise<readonly string[] | undefined> {
    const envelope = refusal as { code?: unknown; status?: unknown } | null | undefined;
    if (envelope?.code !== 'RESOURCE_CONFLICT' || envelope.status !== 409) return undefined;
    if (typeof store?.getMetaItems !== 'function') return undefined;
    const packages = new Set<string>();
    try {
        const listed = await store.getMetaItems({ type: FLOW_METADATA_TYPE });
        for (const item of listed.items) {
            const row = item as { name?: unknown; _packageId?: unknown } | null;
            if (row?.name === name && typeof row._packageId === 'string' && row._packageId !== '') {
                packages.add(row._packageId);
            }
        }
    } catch {
        // Not a degradation: the store's own refusal, a true `409`, is still
        // the answer the caller gets (see above).
        return undefined;
    }
    return packages.size >= 2 ? [...packages].sort() : undefined;
}

/**
 * [#23501, ADR-0048] The text of this door's `409 RESOURCE_CONFLICT` for a save
 * or a delete of a flow name two or more packages hold: the metadata door's
 * route with the verb that fits, then the facts the protocol's own refusal
 * states (nothing was written or deleted, and which packages hold the name).
 *
 * The prescription comes first, as in the protocol's refusal, because a 4xx
 * message can be truncated at a REST boundary; the packages follow, sorted, so
 * the text is the same on every driver. ⛔ It never prescribes `?package=` on
 * this door: that is a new door input, a widening this answer does not make.
 */
function flowPackageRefusalMessage(verb: 'save' | 'delete', name: string, packageIds: readonly string[]): string {
    const shown = packageIds.slice(0, FLOW_PACKAGES_SHOWN).map((id) => `'${id}'`).join(', ');
    const more = packageIds.length > FLOW_PACKAGES_SHOWN ? ` and ${packageIds.length - FLOW_PACKAGES_SHOWN} more` : '';
    const prescription = verb === 'save'
        ? `PUT ${FLOW_META_ITEM_ROUTE}/${name}?package= naming one of the packages listed last, with the flow definition as the body`
        : `DELETE ${FLOW_META_ITEM_ROUTE}/${name}?package= naming one of the packages listed last, which removes that package's row and keeps the others`;
    const [nothing, single] = verb === 'save'
        ? ['Nothing was written', 'no single row to write']
        : ['Nothing was deleted', 'no single row to remove'];
    return `Send this ${verb} to the metadata door, which takes a package: ${prescription}; `
        + `/api/v1/automation reads no ?package=. ${nothing}: flow '${name}' belongs to ${packageIds.length} `
        + `packages (${shown}${more}), and a ${verb} that names none has ${single}.`;
}

/**
 * [#28149] Whether a store refusal is the ADR-0008 first-write pin's: a save
 * that asserted "no current row" (`parentVersion: null`) met one. Read from
 * the ADR-0112 envelope (`409 METADATA_CONFLICT`), never from the sentence.
 */
function isFirstWriteConflict(refusal: unknown): boolean {
    const envelope = refusal as { code?: unknown; status?: unknown; statusCode?: unknown } | null | undefined;
    return envelope?.code === 'METADATA_CONFLICT' && (envelope.status ?? envelope.statusCode) === 409;
}

/**
 * [#38174] Whether a store refusal is the kernel's package-less create refusal
 * (`422 WRITABLE_PACKAGE_REQUIRED` naming no package): read from the ADR-0112
 * envelope and the absence of a `packageId`, which ADR-0070 D1's read-only-base
 * refusal always carries — never from the sentence.
 */
function isPackagelessCreateRefusal(refusal: unknown): refusal is { writablePackages?: readonly string[] } {
    const envelope = refusal as { code?: unknown; status?: unknown; packageId?: unknown } | null | undefined;
    return envelope?.code === 'WRITABLE_PACKAGE_REQUIRED' && envelope.status === 422 && envelope.packageId === undefined;
}

/**
 * [#38174, ruling 7234518908 (Q-g C)] `PUT /automation/:name` updates flows
 * that exist; a new name is created through the metadata door, in a package.
 * The prescription comes first (a 4xx message can be truncated at a REST
 * boundary), then the writable packages the kernel listed. ⛔ It never
 * prescribes `?package=` on this door: that is a new door input.
 */
function flowNewNameRefusalMessage(name: string, refusal: { writablePackages?: readonly string[] }): string {
    const writable = Array.isArray(refusal.writablePackages) ? refusal.writablePackages : undefined;
    const listed = writable === undefined
        ? ''
        : writable.length === 0
            ? ' No package in this environment is writable: create one first.'
            : ` Writable packages here: ${writable.slice(0, FLOW_PACKAGES_SHOWN).join(', ')}`
                + `${writable.length > FLOW_PACKAGES_SHOWN ? `, and ${writable.length - FLOW_PACKAGES_SHOWN} more` : ''}.`;
    return `Create flow '${name}' through the metadata door, in a package: PUT ${FLOW_META_ITEM_ROUTE}/${name}?package=PKG `
        + `with the flow definition as the body. /api/v1/automation updates flows that exist and reads no ?package=; `
        + `a new flow belongs to a package (ADR-0070). Nothing was written.${listed}`;
}

/**
 * [#23501] The refusal a definition door answers for a write the store refused:
 * the store's own, as it was thrown, unless {@link flowPackagesRefusingWrite}
 * reads it as a name two or more packages hold — then this door's own
 * `409 RESOURCE_CONFLICT`, whose remedy is one its caller can follow:
 *
 *  - `'definition'` (`PUT /:name`) and `'delete'` (`DELETE /:name`):
 *    the metadata door's `?package=` route, {@link flowPackageRefusalMessage};
 *  - `'clone'`: the clone door's own taken-name refusal. A name two packages
 *    hold is taken, and a clone takes a NEW name (ADR-0126 §7.1) — writing the
 *    copy into one package's row would be the same-name shadow that refusal
 *    exists to stop.
 *
 * A VALUE, never an answer: every catch that asks it answers through
 * `deps.errorFromThrown`, so each path out of the catch hands the failure to
 * the caller the one way the durability log-level guard reads
 * (`FAILURE_PROPAGATION_CALLEES`).
 */
async function flowWriteRefusal(
    store: Partial<Pick<MetadataProtocol, 'getMetaItems'>> | undefined,
    refusal: unknown,
    name: string,
    door: 'definition' | 'clone' | 'delete',
): Promise<unknown> {
    // [#28149] The clone's first-write pin met a row the target package
    // already holds under the new name: the name is taken, so the clone door's
    // own taken-name refusal, with its remedy (a name no flow uses).
    if (door === 'clone' && isFirstWriteConflict(refusal)) {
        return Object.assign(new Error(flowCloneNameTakenMessage(name)), {
            code: 'RESOURCE_CONFLICT', status: FLOW_CLONE_NAME_TAKEN_STATUS,
        });
    }
    // [#38174, ruling 7234518908 (Q-g C)] A new flow name: the kernel refuses
    // the package-less create, and this door holds no package, so its remedy
    // ("add ?package=") is relayed as the metadata door's route.
    if (door === 'definition' && isPackagelessCreateRefusal(refusal)) {
        return Object.assign(new Error(flowNewNameRefusalMessage(name, refusal)), {
            code: 'WRITABLE_PACKAGE_REQUIRED', status: 422, docs: 'docs/adr/0070-package-first-authoring.md',
        });
    }
    const packageIds = await flowPackagesRefusingWrite(store, refusal, name);
    if (!packageIds) return refusal;
    const [message, status] = door === 'clone'
        ? [flowCloneNameTakenMessage(name), FLOW_CLONE_NAME_TAKEN_STATUS]
        : [flowPackageRefusalMessage(door === 'delete' ? 'delete' : 'save', name, packageIds), FLOW_PACKAGE_REFUSAL_STATUS];
    return Object.assign(new Error(message), { code: 'RESOURCE_CONFLICT', status });
}

/**
 * [#20862, #20761, ADR-0126 §2, ADR-0131 D6] THE ONE PERSISTENCE PATH for this
 * domain's definition writes — `PUT /:name` and the copy
 * `POST /:name/clone` writes: judge the definition in the engine, save it as a
 * tenant row through the metadata protocol's own `saveMetaItem`, then register
 * it in the engine — judge → save → register (ruling 7853930438 on #41942).
 *
 * Registered in the engine alone, a definition was a process-local fact: the
 * next boot binds flows from the stored metadata, so a flow created here was
 * gone after a restart, and an update to a flow stored through `/meta` was
 * overwritten by the stored definition — a `200` for a change the platform
 * did not keep, while the same act through `/meta` was durable.
 *
 *  - **One save, the metadata door's.** `saveMetaItem` env-wide — no
 *    organization (a flow has no per-org channel) and no package — so the row
 *    is an ordinary tenant row the boot binds, `/meta` reads back, and the
 *    same authoring rule and publish gates judge. No second persistence path.
 *    The default save mode is the live one (`active`), which is what the
 *    engine registration already is: a draft row would leave the engine
 *    running a flow the next boot does not bind.
 *  - **A new name is refused** [#38174, ADR-0070 D1]: the kernel refuses a
 *    package-less create, so `PUT /:name` updates flows that exist and a new
 *    name answers `422 WRITABLE_PACKAGE_REQUIRED` with the metadata door's
 *    route ({@link flowWriteRefusal}), and nothing is registered (below).
 *  - **No package, because no caller here holds one** [#23292]. The save
 *    resolves the row (ADR-0048): the one package's row when the flow's
 *    active rows are bound to exactly one, else the package-unbound row; a
 *    name two packages hold is refused `409 RESOURCE_CONFLICT`, and nothing
 *    is registered (below). The only package-shaped input these doors
 *    reach is a `_packageId` stamp: the caller's body's, which is the caller's
 *    bytes, or the engine-held definition's, which for a two-package name is
 *    the contender the boot bind armed by arrival order. ⛔ Never pass either
 *    as `packageId`: the first makes the body a package selector this door
 *    never declared, the second is the guess the 409 refuses. The clone's
 *    target is a new name and carries no envelope (ADR-0126 §7.1).
 *  - **That `409` names a remedy this door's caller can follow** [#23501].
 *    The protocol's own remedy ("on the REST door add ?package=") is for the
 *    doors that read `?package=`, and this one does not, so it is not relayed
 *    as it is ({@link flowWriteRefusal}). `door` says which answer:
 *    `'definition'` (`PUT /:name`) sends the save to the metadata
 *    door's `PUT /meta/flow/:name?package=`; `'clone'` answers the clone
 *    door's own taken-name refusal, because a name two packages hold is taken
 *    and a clone takes a NEW name (ADR-0126 §7.1) — writing the copy into one
 *    package's row would be the same-name shadow that refusal exists to stop.
 *  - **The engine judges first.** Its judgement is the stricter validation
 *    (strict parse, cycles, regions, node config keys, predicates, the slot
 *    the name is filed in), so a definition it refuses is never stored; that
 *    refusal is answered as a 400 by {@link flowDefinitionRefusal}. Then the
 *    one check only a save makes: a `notify` node naming a channel no plugin
 *    registers is refused as a 400 ({@link refuseUnknownNotifyChannels}).
 *  - **The engine registers last** [#41942, ruling 7853930438].
 *    The judgement (`judgeFlowWrite`) registers nothing, and the definition
 *    reaches `registerFlow` only once the save has succeeded. So a write the
 *    store refuses — the publish gate's `422 INVALID_METADATA` for a node type
 *    no executor runs among them — leaves the engine as it was: no version
 *    history row, no trigger re-armed, no subflow caller re-judged, and no
 *    unknown-node-type WARN for a definition that never went live. The store's
 *    own failure is relayed, as before, so no answer reports a write that
 *    will not survive. Codes and the order of refusals are unchanged.
 *  - **An engine with no judge registers early** and undoes it: a service
 *    without `judgeFlowWrite` ({@link FlowWriteJudge}) can only judge by
 *    registering, so it is registered first, and every refusal after that
 *    puts the engine back ({@link restoreFlowRegistration}): a new name is
 *    withdrawn, and a name it already held gets that definition back.
 *  - **The protocol is resolved before anything is judged**, loudly, so a
 *    slot that fails to resolve cannot leave a registered-but-unsaved flow.
 *    A composition with no metadata store to save into keeps the engine-only
 *    registration it always had — there is nothing to persist into.
 *
 * What is saved is the definition as the caller's door built it — never the
 * engine's parsed copy, whose materialized schema defaults would freeze on
 * disk (the save canonicalizes it the way it does every `/meta` flow write).
 * It is saved under the caller's user id as `actor` [#27414], as the `/meta`
 * door's save is.
 */
async function registerAndSaveFlow(
    deps: DomainHandlerDeps,
    context: HttpProtocolContext,
    automationService: FlowRegistrationService,
    name: string,
    definition: unknown,
    door: 'definition' | 'clone',
    /**
     * [#28149, #29016] Where the clone door's copy lands
     * ({@link resolveCloneTarget}) — the one caller here that holds a package
     * of its own choosing rather than a stamp. The definition doors pass none.
     * Asked AFTER the engine has accepted the definition and before the save:
     * landing may install the source's paired customization package, and a
     * definition the engine refuses must leave nothing installed. A landing
     * that refuses (or throws) stores nothing, and registers nothing [#41942].
     */
    land?: () => Promise<CloneLanding>,
): Promise<{ registered: unknown; packageId?: string } | { refused: HttpDispatcherResult }> {
    const store: (Partial<Pick<ObjectStackProtocolImplementation, 'saveMetaItem'>>
        & Partial<Pick<MetadataProtocol, 'getMetaItems'>>) | undefined =
        await deps.resolveServiceOrLoud(context, 'protocol');
    // [#34145] What the engine held (`heldFlowReader`): the put-back copy of a
    // name one package holds does not move with that package's enable state;
    // a name two packages hold is its served holder's, as `registerFlow` files it.
    // [#41942] Read on both paths: only an early registration needs the copy,
    // but the read's own refusal (a name two served holders hold) answers
    // ahead of the engine's verdict, as it always has.
    const readHeld = heldFlowReader(automationService);
    const held = readHeld === undefined ? null : await readHeld(name);
    // [#41942, ruling 7853930438] Judge first, register last: an engine that
    // can judge without registering (`judgeFlowWrite`) is asked for its
    // verdict here and handed the definition only after the save succeeded,
    // so a definition any later check refuses — the store's publish gate
    // above all — was never live. A service without the judge (a host
    // composing another engine) has only `registerFlow` to judge with, so it
    // registers here and every refusal below undoes that registration.
    const judge = (automationService as FlowWriteJudge).judgeFlowWrite;
    const registersEarly = typeof judge !== 'function';
    let judged: unknown;
    try {
        judged = registersEarly
            ? automationService.registerFlow(name, definition)
            : judge.call(automationService, name, definition);
    } catch (e) {
        return {
            refused: { handled: true, response: deps.errorFromThrown(flowDefinitionRefusal(e), VALIDATION_FAILED_STATUS) },
        };
    }
    /** Puts back what the engine held when this request registered early; a judged write registered nothing. */
    const undo = (): void => {
        if (registersEarly) restoreFlowRegistration(automationService, name, held);
    };
    // A `notify` node naming a channel no plugin registers is refused here,
    // after the engine's verdict (so a definition it refuses answers that
    // first) and on the flow it parsed; nothing is stored, and an early
    // registration is undone like a refused save. Guarded like `land()`
    // below: a check that throws undoes it first, so no exit leaves a
    // registered-but-unsaved definition.
    let unknownChannel: HttpDispatcherResult | undefined;
    try {
        unknownChannel = await refuseUnknownNotifyChannels(deps, context, name, judged);
    } catch (e) {
        undo();
        throw e;
    }
    if (unknownChannel) {
        undo();
        return { refused: unknownChannel };
    }
    let packageId: string | undefined;
    if (land) {
        let landing: CloneLanding;
        try {
            landing = await land();
        } catch (e) {
            undo();
            throw e;
        }
        if ('refused' in landing) {
            undo();
            return landing;
        }
        packageId = landing.packageId;
    }
    if (typeof store?.saveMetaItem === 'function') {
        // [#27414, ADR-0073 D3] The save names who asked: the caller's user id
        // as the save's `actor`, which the store records in
        // `sys_metadata.created_by` / `updated_by` and the row's history. Read
        // through the toggle door's `activationCaller`: the signed-in user's
        // id off the execution context and nothing else, never off the body,
        // so the flow doors cannot disagree about who a write names. A context
        // with no user passes no actor, an unattributed write as before.
        const { userId: actor } = activationCaller(context);
        try {
            await store.saveMetaItem({
                type: FLOW_METADATA_TYPE,
                name,
                item: definition,
                // [#28149] The clone CREATES: its save carries the first-write
                // pin (`parentVersion: null`, "no current row"), so a row the
                // target package already holds under the new name — one the
                // engine's collision probe cannot see (a row that failed to
                // register, or one stored and never bound) — is refused, never
                // overwritten by the copy. Answered as the taken-name refusal
                // ({@link flowWriteRefusal}). [#40125] And it states it is a
                // create (`createOnly`): the pin alone asks only for no row of
                // the written lifecycle, so a pending DRAFT of the new name in
                // the target package passed it and the copy was published
                // beside it. With `createOnly` that draft refuses the clone
                // too, with the same taken-name refusal, and nothing is stored.
                ...(door === 'clone' ? { parentVersion: null, createOnly: true } : {}),
                ...(packageId !== undefined ? { packageId } : {}),
                ...(actor ? { actor } : {}),
            });
        } catch (e) {
            undo();
            return {
                refused: { handled: true, response: deps.errorFromThrown(await flowWriteRefusal(store, e, name, door)) },
            };
        }
    }
    // [#41942] Saved: only now does a judged definition reach the engine. It
    // passed the same judgement a moment ago, so a throw here is no verdict on
    // the caller's body but an engine whose state moved under this request; it
    // is thrown on, and the stored row is armed by the metadata mutation sync
    // like any other save.
    const registered = registersEarly ? judged : automationService.registerFlow(name, definition);
    return { registered, ...(packageId !== undefined ? { packageId } : {}) };
}

/**
 * [ADR-0150 D4] `packageId` when that package's own loader entry holds the flow
 * `name`, else `undefined`: the per-package form of the protocol's
 * `packagedArtifactOwner`, over the same registry lookup. A registry without
 * the lookup answers `packageId`, so the target rule is then asked, not skipped.
 */
function shippedSlotOwner(ql: unknown, name: string, packageId: string): string | undefined {
    const registry = (ql as { registry?: { getArtifactItem?: (type: string, name: string, packageId: string) => unknown } } | null | undefined)?.registry;
    if (typeof registry?.getArtifactItem !== 'function') return packageId;
    const artifact = registry.getArtifactItem(FLOW_METADATA_TYPE, name, packageId) as { _packageId?: unknown } | undefined;
    return artifact?._packageId === packageId ? packageId : undefined;
}

/** [#28149] The package a clone's copy lands in, or the refusal that stops it. */
type CloneLanding = { packageId: string } | { refused: HttpDispatcherResult };

/**
 * [#28149, ADR-0146 D3/D4] WHERE the clone door's copy lands — "new similar":
 * a package, always (ADR-0070 D5/D6 retired the package-less scope, and ⛔ no
 * clone is written without one), resolved before anything is registered.
 *
 *  - **`package` sent** — that package, judged by the target rule every "new
 *    similar" door shares ({@link newSimilarTargetRefusal}): installed,
 *    writable, and holding the source's package in its dependency closure.
 *  - **`package` omitted** — the source's paired customization package
 *    `<base>.custom`, where `<base>` is the package the loader's set says
 *    ships the source (`packagedArtifactOwner` — the loader's fact, ⛔ never
 *    the `_packageId` stamp on the definition the engine holds, which for a
 *    name two packages hold is the boot bind's pick). The pair is ensured
 *    through the protocol's `ensureCustomizationPackage` — the body of
 *    `POST /packages/:id/ensure-customization`, the ONE creation path of the
 *    pair (ADR-0146 D3), called in process and ⛔ never re-implemented. This
 *    door already holds the authority that door asks (`manage_metadata`, then
 *    the walled refusal, both judged before the domain is entered), so the
 *    call creates nothing a caller could not create there. Its refusals (a
 *    writable base, a base with no pair namespace, a namespace another package
 *    owns) are relayed as the protocol built them. The pair it answers is then
 *    judged by the same target rule, so a pair that is not writable here is
 *    refused before the copy is written into it.
 *  - **`package` omitted, and no package ships the source** — refused
 *    `400 VALIDATION_ERROR` on `package`: a flow authored in the deployment,
 *    or one stored in a writable package, has no base and so no pair, and
 *    this door does not guess one (its stored binding is not the engine's to
 *    tell, see {@link registerAndSaveFlow}). The caller names the package.
 *
 * A source name two packages hold is read from ONE holder's slot
 * (`sourceSlotPackage`, ADR-0150 D4), and is that package's flow: it is
 * shipped only when that package's own loader entry holds the name, never
 * because another holder ships it. So a flow a writable package stores beside
 * a shipped one of its name is judged as a stored flow is above.
 *
 * A composition whose protocol cannot ensure a pair or save into a package
 * has nowhere to land a copy: `501`, never the package-less write it used to
 * make.
 *
 * Ordering [#29016] — a refused clone installs nothing it can avoid. Every
 * judgement that needs no pair (the 501 above, the omitted-`package` 400 for a
 * source no package ships, the explicit target's rule) is made HERE, before
 * anything is registered. The pair itself is ensured only by the returned
 * `land`, which {@link registerAndSaveFlow} calls after the engine has
 * accepted the copy: the engine's registration is the one validation of a
 * flow definition (strict parse — the name pattern among it — cycles, node
 * config keys, expressions), so a copy it refuses is refused before any pair
 * exists, with no second copy of that check here. A pair that is already
 * installed is judged by the target rule before the ensure is asked, so a
 * landing the rule refuses creates no pair; a pair the ensure creates is one
 * the rule admits (an App member's included — the rule is membership in the
 * save gate's closure, `packageDependencyClosure`, which holds the App's
 * members once the pair declares its App). A refusal that can only
 * come later — the save refused — leaves the pair in place: that is the
 * pair's ordinary state (ensure is idempotent and an empty pair is a valid
 * one) and the next clone reuses it.
 */
async function resolveCloneTarget(
    deps: DomainHandlerDeps,
    context: HttpProtocolContext,
    sourceName: string,
    requested: string | undefined,
    sourceSlotPackage: string | undefined,
): Promise<{ land: () => Promise<CloneLanding> } | { refused: HttpDispatcherResult }> {
    const protocol: Partial<Pick<ObjectStackProtocolImplementation,
        'ensureCustomizationPackage' | 'packagedArtifactOwner' | 'saveMetaItem'>> | undefined =
        await deps.resolveServiceOrLoud(context, 'protocol');
    if (typeof protocol?.ensureCustomizationPackage !== 'function'
        || typeof protocol.packagedArtifactOwner !== 'function'
        || typeof protocol.saveMetaItem !== 'function') {
        return { refused: catalogNotImplemented(deps, context, 'automation_flow_clone_unsupported') };
    }
    const subject = `flow '${sourceName}'`;
    const owner = sourceSlotPackage === undefined
        ? protocol.packagedArtifactOwner({ type: FLOW_METADATA_TYPE, name: sourceName })
        : shippedSlotOwner(await deps.getObjectQL(context), sourceName, sourceSlotPackage);
    const ensure = protocol.ensureCustomizationPackage;
    const judge = async (target: string): Promise<CloneLanding> => {
        const refusal = newSimilarTargetRefusal(await deps.getObjectQL(context), {
            target,
            subject,
            ...(owner !== undefined ? { sourcePackageId: owner } : {}),
        });
        return refusal ? { refused: newSimilarTargetRefusalAnswer(deps, refusal) } : { packageId: target };
    };
    if (requested !== undefined) {
        const landing = await judge(requested);
        if ('refused' in landing) return landing;
        return { land: async () => landing };
    }
    if (owner === undefined) {
        throw validationFailure(
            `Flow '${sourceName}' is not shipped by a package, so it has no paired customization package to `
            + 'land a copy in (ADR-0146 D3): name the package the copy lands in with `package`.',
            [{ field: 'package', code: 'required', message: 'the source has no paired customization package' }],
        );
    }
    return {
        land: async () => {
            // [cloud#3814 D1] Declared replicas on the Redis driver: creating
            // the pair here would register a package on this replica alone.
            const oneReplica = await multiReplicaPairCreationRefusal(deps, context, await deps.getObjectQL(context), owner, `Cloning ${subject}`);
            if (oneReplica) return { refused: { handled: true, response: deps.errorFromThrown(multiReplicaPackageChangeError(oneReplica)) } };
            // Judge before creating: the pair the ensure derives (`pairOf`,
            // the App's pair for an App member — ruling record 6691022506),
            // when it is already installed, is judged BEFORE the ensure, so a
            // refused landing creates nothing and its "Nothing was written"
            // is literal. An absent pair is created by the ensure writable and
            // declaring its App; the rule is membership in the save gate's
            // closure (`packageDependencyClosure`, see
            // `newSimilarTargetRefusal`), which for such a pair holds the
            // App's members, `owner` among them — so a pair the ensure creates
            // is never refused below.
            const registry = ((await deps.getObjectQL(context)) as { registry?: InstalledPackageSource } | null | undefined)?.registry;
            const derived = pairOf(owner, installedManifestsOf(registry));
            if (derived.ok && registry?.getPackage?.(derived.value)) {
                const existing = await judge(derived.value);
                if ('refused' in existing) return existing;
            }
            let pair: string;
            try {
                pair = (await ensure.call(protocol, { basePackageId: owner })).packageId;
            } catch (e) {
                return { refused: { handled: true, response: deps.errorFromThrown(e) } };
            }
            return judge(pair);
        },
    };
}

/** The engine methods {@link unregisterAndDeleteFlow} drives. */
type FlowRemovalService =
    Required<Pick<IAutomationService, 'unregisterFlow'>> & Pick<IAutomationService, 'registerFlow' | 'getFlow'>;

/**
 * [#20862] The removal half of {@link registerAndSaveFlow}, for
 * `DELETE /:name`: unregister the flow in the engine, then delete its tenant
 * row through the metadata protocol's own `deleteMetaItem`, env-wide.
 *
 * Needed because the create door now saves: a flow created and then removed
 * here would otherwise keep its row, and the next boot would bind it again —
 * a `200 {deleted: true}` for a removal the platform does not keep, the same
 * defect in the other direction. The same order and the same undo as the
 * write path:
 *
 *  - **Engine first.** The engine's own refusal (ADR-0126 §7.3's
 *    `DELETE_RESTRICTED`, a packaged subflow a packaged caller still reaches)
 *    is raised before the store is touched, so a refused removal deletes
 *    nothing.
 *  - **A name with no row is not a failure** — `deleteMetaItem` answers it as
 *    "nothing to delete" (a flow registered before its door saved, or in a
 *    composition with no store). A name with no row that the engine does not
 *    hold either is no flow at all, and answers `404` as the trigger door does.
 *  - **A delete that fails puts the definition back** in the engine and
 *    relays the store's own failure, so no answer reports a removal that will
 *    not survive. A composition with no metadata store keeps the engine-only
 *    removal it always had.
 *  - **A name two packages hold** is refused `409 RESOURCE_CONFLICT` by the
 *    store (the delete names no package, as the save does), and answered with
 *    a remedy this door's caller can follow [#23501]: the metadata door's
 *    `DELETE /meta/flow/:name?package=`, which removes that one package's row
 *    ({@link flowWriteRefusal}). That delete is `RestServer`'s
 *    (`@objectstack/rest`), the `/meta` door `os serve` mounts; the
 *    dispatcher's own `/meta` arm serves no `DELETE` (`domains/meta.ts`).
 *
 * Returns the failure to answer, or nothing when the removal landed.
 */
async function unregisterAndDeleteFlow(
    deps: DomainHandlerDeps,
    context: HttpProtocolContext,
    automationService: FlowRemovalService,
    name: string,
): Promise<HttpDispatcherResult | undefined> {
    const store: (Partial<Pick<ObjectStackProtocolImplementation, 'deleteMetaItem'>>
        & Partial<Pick<MetadataProtocol, 'getMetaItems'>>) | undefined =
        await deps.resolveServiceOrLoud(context, 'protocol');
    // [#34145] The engine holds no such flow, asked of `heldFlowReader`: a
    // flow whose one holder's package is disabled is held, removed and
    // answered as a deletion. A name two packages hold is refused by
    // `unregisterFlow`, as before. A service with no read is never "unknown" here.
    const readHeld = heldFlowReader(automationService);
    const held = readHeld === undefined ? null : await readHeld(name);
    const unknownToEngine = readHeld !== undefined && !held;
    automationService.unregisterFlow(name);
    let rowDeleted = false;
    if (typeof store?.deleteMetaItem === 'function') {
        try {
            const receipt = await store.deleteMetaItem({ type: FLOW_METADATA_TYPE, name });
            rowDeleted = (receipt as { reset?: unknown } | undefined)?.reset === true;
        } catch (e) {
            if (held) automationService.registerFlow?.(name, held);
            return { handled: true, response: deps.errorFromThrown(await flowWriteRefusal(store, e, name, 'delete')) };
        }
    }
    // Neither the engine nor the store held it: `404`, the trigger door's
    // answer, never `200 {deleted: true}` for a removal of nothing. A stored
    // row the engine does not hold (a flow that failed to register) is still
    // removed above and answered as a deletion.
    if (unknownToEngine && !rowDeleted) {
        return { handled: true, response: deps.error(flowNotFoundMessage(name), FLOW_NOT_FOUND_STATUS) };
    }
    return undefined;
}

/**
 * [ADR-0151 D3 rule 3] One service slot rule 2b reads its declarations from,
 * resolved to the instance the same request's `/actions` door reads, in every
 * host shape. The rule, as this function holds it: a read failure refuses the
 * start when no leg of that door's order answers the name; where a later leg
 * answers, the start is judged on that instance, as the `/actions` door would
 * serve it. The smallest composition of the two resolvers that exist:
 *
 *  1. `resolveService`, the order every `/actions` read uses (`getObjectQL`
 *     included): on a host that routes a request to a kernel of its own,
 *     that kernel alone; on a host with one kernel, its scoped factory, then
 *     its singletons. An instance it answers is the door's instance,
 *     whichever leg answers it, a leg that did not resolve before it included.
 *  2. Only on a miss, `resolveServiceOrLoud` classifies it: a name nothing
 *     registered (or a scoped registration with no instance in this scope) is
 *     absent, `undefined`; any other rejection is re-raised. The quiet probe
 *     absorbs every rejection, so a miss there is absence or a failure it
 *     swallowed, and this step is what tells the two apart. It reads the
 *     same kernels as step 1 and never decides WHICH instance is read: it
 *     is asked only when step 1 found none.
 *
 * Scoped by the request's environment, as the door's reads are: unscoped, a
 * scoped registration is a fault to the classifier.
 *
 * Per-leg loud resolution (a wired slot that fails on an earlier step refuses
 * even when a later step answers) is a shared resolver change for every
 * dispatcher door, tracked by the security lane; it is not in this function.
 */
async function resolveSlotAsActionsDoorReads(
    deps: DomainHandlerDeps,
    context: HttpProtocolContext,
    name: 'protocol' | 'objectql' | 'metadata',
): Promise<any> {
    const served = await deps.resolveService(context, name, context?.environmentId);
    if (served != null) return served;
    return deps.resolveServiceOrLoud(context, name, context?.environmentId);
}

/**
 * [ADR-0151 D3 rule 3] The action declarations the request's environment
 * serves: what flow start admission's rule 2b reads, for an AI service
 * account only, to find an action that targets the flow and declares
 * `ai.requiresConfirmation: true` (`../flow-start-admission.ts`). Every row is
 * a `collectActionDeclarations` row, from these sources:
 *
 *  - where the `protocol` slot serves the merged listings (`getMetaItems`), its
 *    merged object and action listings alone — the reading the addressed
 *    `/actions` door, the bare door's holder rule and the MCP bridge make;
 *  - otherwise every source the bare `/actions` door resolves a declaration
 *    from on such a host: the ObjectQL registry's objects (their embedded
 *    actions) and standalone `action` items, and the metadata service's
 *    object and action listings.
 *
 * Each of the three slots (`protocol`, `objectql`, `metadata`) is the
 * instance the same request's `/actions` door reads, in every host shape
 * ({@link resolveSlotAsActionsDoorReads}: the request's own kernel first). A
 * slot nothing registered is absent and contributes nothing; a slot that no
 * leg of that door's order answers, because a leg failed to resolve it,
 * throws; and where a later leg answers the name, that instance is read, as
 * the `/actions` door would serve it. Each listing (the two merged ones, the
 * registry's two, the metadata service's objects and its standalone `action`
 * items) is read where its throw travels. Any such throw makes the predicate
 * refuse the start `503`. So a host that serves no declaration from any of
 * these sources finds none, and a read failure that reaches this function as
 * a throw admits nothing. A source that answers a failed read of its own
 * without throwing is not told apart here: the metadata service's plural
 * listing reports a loader that failed and answers the other loaders' rows,
 * and those rows are what is judged.
 *
 * [ADR-0109 A9 G-a] Beside them stand the actions by which the enabled packages
 * ship a confirmation with a flow, read from the registry: it is its package's
 * rule, and a customization drops none ({@link withShippedFlowStarters}).
 *
 * The declared-endpoint door reads the same rows, through
 * `HttpDispatcher.flowStartActionDeclarations` (`../endpoint-executor.ts`), so
 * a flow endpoint and the trigger routes judge an account's start alike.
 */
export async function servedActionDeclarations(
    deps: DomainHandlerDeps,
    context: HttpProtocolContext,
): Promise<FlowStartActionDeclaration[]> {
    const engineOf = async () => (await resolveSlotAsActionsDoorReads(deps, context, 'objectql')) as
        | { registry?: { listItems?: (type: string) => unknown[] } }
        | undefined;
    const protocol = await resolveSlotAsActionsDoorReads(deps, context, 'protocol');
    if (typeof protocol?.getMetaItems === 'function') {
        const objects = await readMergedItems(protocol, 'object');
        const actions = await readMergedItems(protocol, 'action');
        const merged = await collectActionDeclarations(deps, undefined, objects, actions);
        return withShippedFlowStarters(merged, (await engineOf())?.registry);
    }
    const rows: Array<{ action: unknown; objectName: string }> = [];
    // The engine the `/actions` door's `getObjectQL` reads. A slot that no step
    // of that door's order answers, because a step failed to resolve it, throws,
    // which that probe does not; where a later step answers, that engine is read.
    const registry = (await engineOf())?.registry;
    if (typeof registry?.listItems === 'function') {
        rows.push(...await collectActionDeclarations(deps, undefined, registry.listItems('object'), registry.listItems('action')));
    }
    const metadata = await resolveSlotAsActionsDoorReads(deps, context, 'metadata');
    if (typeof metadata?.listObjects === 'function' || typeof metadata?.loadMany === 'function') {
        // Both listings read HERE and handed over, so a throw of either one
        // travels: `collectActionDeclarations` reads a throwing standalone
        // listing it is left to read as no standalone item, by design.
        const objects: unknown[] = typeof metadata.listObjects === 'function' ? (await metadata.listObjects()) ?? [] : [];
        const actions: unknown[] = typeof metadata.loadMany === 'function' ? (await metadata.loadMany('action')) ?? [] : [];
        rows.push(...await collectActionDeclarations(deps, undefined, objects, actions));
    }
    return withShippedFlowStarters(rows, registry);
}

/**
 * [#9378] The ONE mapper both trigger doors answer through — `POST
 * /:name/trigger` and the legacy `POST /trigger/:name`, which
 * `client.automation.trigger()` calls. Extracted rather than written twice:
 * the two routes already shared one context builder so they could not drift
 * about what a body means (#4127), and they must not drift about what a
 * failed run means either.
 *
 * Until now both ended `return deps.success(result)` unconditionally, so a
 * flow that RAN AND FAILED came back as
 * `HTTP 200 {success:true,data:{success:false,error:"…"}}` — the double
 * envelope #3962 ruled out for `/actions` and #8684 closed on the resume
 * route. A caller that branches on the HTTP status alone read a failed run as
 * a successful one, and this is the door every app dispatches flows through.
 *
 * Implements the maintainer ruling on #9378 (2026-08-17) — completed by
 * #9415, extended by #10025's non-retryable row:
 *
 * | engine exit                | reality            | answer                |
 * |----------------------------|--------------------|-----------------------|
 * | flow not found             | never dispatched   | `404`                 |
 * | flow disabled              | never dispatched   | `409` `FLOW_DISABLED` |
 * | flow has no start node     | never dispatched   | `422` `FLOW_NO_START_NODE` (defensive: no door reaches it since #32273, a start-less flow is never armed and answers `404`) |
 * | node config violates its declared `inputSchema` | never dispatched | `422` `FLOW_INPUT_SCHEMA_INVALID` |
 * | ran and failed (incl. the retry-strategy exits) | ran, rejected | `400` `FLOW_FAILED` |
 * | ran and PAUSED (whichever attempt) | ran, suspended | `200` + `runId` / `screen` |
 *
 * [#9510] The last row is NON-TERMINAL and is answered by its own arm at the
 * bottom of this function. The durable pause is not a refusal, and since the
 * suspend arm was restored to the engine's retry path it arrives from two
 * producers — `execute()`'s catch and `retryExecution` — which this door must
 * NOT be able to tell apart. See that arm for why it is written separately from
 * the terminal success it happens to answer identically.
 *
 * [#9446] **The table itself now lives in `../flow-dispatch-status.js`** — one
 * definition, read by this door and by `/actions` (`action-execution.ts`) —
 * because the maintainer ruled (2026-08-18, verbatim 「同意」) that it is a
 * property of the flow-dispatch CONTRACT rather than of this route. Everything
 * below about WHY each row answers as it does is unchanged and is still the
 * reference for it; what moved is the READING, so no door can drift from the
 * rule while claiming to implement it. Two things stay here because the table
 * deliberately does not answer them: the `errorMessage` / `summary` details on
 * the 400 arm, and the 200 an UNCLASSIFIED refusal still gets at this door.
 *
 * **404 is answered by the registry probe, not by reading the result.** It is
 * the SAME `getFlow` probe `POST /:name/toggle` (#7535) and `GET /:name` use,
 * so no two doors can disagree about which flows exist — and existence is a
 * question the transport legitimately owns, the way every REST resource route
 * owns its own 404. `getFlow` is optional on `IAutomationService`; an
 * implementation that omits it cannot be asked, so the trigger proceeds as
 * before rather than this inventing an answer.
 *
 * **400 is answered by the ENGINE's classification, never by sniffing.** The
 * engine stamps `status: 'failed'` on exactly the exits that dispatched the
 * flow and were rejected (#9378, engine `execute` / `retryExecution`); its
 * never-dispatched exits carry no `status`. So this reads a producer verdict —
 * it does not inspect `summary` / `durationMs` / the message text to guess the
 * class, which is the tolerant-consumer shape PD #12 forbids and the one
 * #8684 deliberately did not reproduce.
 *
 * ⚠️ `errorMessage` is the flow AUTHOR's own failure text and travels in
 * `details`, the one place the console reads it from (objectui
 * `flowResponse.ts`, PR #4899): the ADR-0112 envelope carries no `data`, so a
 * producer that builds its message out of `result.error` alone drops the
 * author's words silently. `summary` rides along for the same reason it was on
 * the 200 body — it is how a caller finds WHICH node failed.
 *
 * **409 and 422 are answered the SAME way as 400 — by reading the producer's
 * classification (#9415).** Both are never-dispatched exits, and telling them
 * apart needed the producer to say which is which. When #9413 landed, the
 * closed `AutomationResult.code` union had no honest member for either, so
 * both kept today's 200 and the question went to the spec seat under the
 * #9384 ruling (which keeps the union closed — a new member is a deliberate
 * widening, not a call-site mint). #9415 is that widening: the engine's
 * disabled-flow exit stamps `'FLOW_DISABLED'`, its start-node-less exit
 * stamps `'FLOW_NO_START_NODE'` (a defensive exit since #32273), and the arms below read those. #10025
 * repeated the same shape for the definition-level input-schema refusal —
 * spec seat first (commit f90e82024 registered `'FLOW_INPUT_SCHEMA_INVALID'`), then the
 * engine's non-retryable short-circuit stamps it — so its 422 is read here
 * through the same shared table, again never minted at this call site.
 *
 * ⛔ The two workarounds this replaced were measured and REJECTED, and neither
 * becomes tempting again just because the arms now exist: matching the
 * engine's message text is a regex on prose (PD #12), and probing enable-state
 * here would put a second copy of the engine's own execution policy in the
 * transport, with a TOCTOU window in which a flow disabled between probe and
 * dispatch is answered as a malformed definition. Nothing below inspects
 * `summary`, `durationMs` or the message.
 *
 * Why these statuses and not one shared 4xx: a DISABLED flow is well-formed
 * and well-defined — only its current *state* conflicts with running it, and
 * flipping the switch makes the identical request succeed, which is 409's
 * meaning. A flow with NO START NODE is understood, exists, and cannot be
 * executed as stored: an authoring defect no retry fixes, which is 422's.
 * Collapsing them would tell an operator to flip a switch that will not help.
 *
 * ⚠️ **Ordering: the never-dispatched arms come FIRST.** They are exclusive of
 * the `status: 'failed'` arm today (a refused dispatch has no lifecycle
 * verdict), so the order is not load-bearing for correctness — but it states
 * the intended precedence, and it keeps a future producer that stamped both by
 * mistake from being reported as a run that failed, which is the wrong of the
 * two answers.
 */
async function respondToFlowTrigger(
    deps: DomainHandlerDeps,
    automationService: IAutomationService,
    flowName: string,
    body: any,
    context: HttpProtocolContext,
    /** [#31696] The holder table the start admission's callees resolve over. */
    registry?: AutomationAddressRegistry,
): Promise<HttpDispatcherResult> {
    if (await flowIsUnknown(automationService, flowName)) {
        return {
            handled: true,
            response: deps.error(flowNotFoundMessage(flowName), FLOW_NOT_FOUND_STATUS),
        };
    }
    // The caller × flow check: AFTER existence (an unknown name keeps its 404)
    // and BEFORE dispatch, so a refused start runs nothing — no run record, no
    // node, no side effect. The ONE rule every door that starts a flow by name
    // asks (`../flow-start-admission.ts`): the action door and the declared
    // endpoint answer the same refusal for the same declaration — the elevated
    // self-triggered rule, the AI service account rule, then the flow's own
    // `requiredPermissions`.
    //
    // [ADR-0151 Non-goals; ruling record 6812617393, letter C] This route
    // starts a flow by NAME: no action is in hand, and a flow declares no AI
    // opt-in, so nothing here carries one and the door says so. An AI service
    // account is therefore refused an elevated (`runAs: 'system'`) flow at
    // this route, and told where the opt-in stands: an `ai.exposed` action
    // that targets the flow, run through `/actions` or MCP `run_action`.
    //
    // [ADR-0151 D3 rule 3] And the confirmation an action declares travels
    // with what it starts: this door states the environment's action
    // declarations (`servedActionDeclarations`), so an account's start of a
    // flow that a confirmation-gated action targets is refused with the action
    // door's own `428`, whatever the request carries. A declaration read that
    // fails is refused by the predicate itself, a flat `503`, and nothing runs.
    const startRefusal = await flowStartRefusal(automationService, flowName, context?.executionContext, {
        aiExposed: false,
        actionDeclarations: () => servedActionDeclarations(deps, context),
    });
    if (startRefusal) {
        const details = 'details' in startRefusal ? startRefusal.details : undefined;
        return {
            handled: true,
            response: deps.error(startRefusal.message, startRefusal.status, {
                code: startRefusal.code,
                ...(details ?? {}),
            }),
        };
    }
    const automationContext = buildAutomationContext(body, context);
    // Flow start admission's third question, the row this start addresses:
    // every row slot the built context carries is loaded in the caller's own
    // scope, by the read the action door's subject load makes, and refused with
    // its `404 RECORD_NOT_FOUND` BEFORE `execute()`, so a refused start has no
    // run. Answered through `errorFromThrown`, the exit the action door serves
    // the same refusal through, so the two doors answer one envelope.
    try {
        await refuseUnreadableFlowStartRecords(
            automationService,
            flowName,
            flowStartRecordKeys(automationContext),
            context?.executionContext,
            (object, id) => callData(deps, context, 'get', { object, id }, context?.dataDriver, context?.environmentId, context?.executionContext),
            // [#31696] Callees read from the calling flow's package, as the run reads them.
            flowWalkReads(automationService, async () => registry),
        );
    } catch (err) {
        return { handled: true, response: deps.errorFromThrown(err, 500) };
    }
    const result = await automationService.execute(flowName, automationContext);
    const refusal = classifyFlowRefusal(flowName, result);
    if (refusal) {
        // The run's own artefacts ride the 400 arm ONLY — they describe a run
        // that happened. A never-dispatched refusal has no author failure text
        // and no node log to point at, so emitting either there would be this
        // door inventing run evidence for a run that never started.
        //
        // [#24914, ruling B′] Built by the one shared builder, typed as
        // `FlowFailureDetailsSchema`: `errorMessage` / `summary` as before, and
        // the `innerRefusal` a node's data call met; the producer-marked
        // `userMessage` rides the envelope's top level, beside an unchanged
        // `message`.
        const failed = refusal.code === 'FLOW_FAILED';
        const runDetails = failed ? flowFailureDetails(result) : {};
        return {
            handled: true,
            response: deps.error(
                refusal.message, refusal.status, { code: refusal.code, ...runDetails },
                failed ? flowFailureEnvelope(result) : undefined,
            ),
        };
    }
    // [#9510] THE THIRD STATE, answered deliberately. A run that dispatched and
    // then SUSPENDED at a pausing node (ADR-0019) is neither refused nor
    // finished: its continuation is persisted, and the `200` here carries the
    // `runId` — and the `screen`, for a screen flow — that the caller continues
    // it with at `POST /:name/runs/:runId/resume`, the door just below.
    //
    // The answer is unchanged from what this door has always given a paused
    // run, and that IS the requirement rather than an accident of ordering: it
    // must be the SAME answer a pause on the first attempt gets, because a
    // pause on a retry attempt is the same user-visible situation reached by a
    // different route. Two answers for one situation would replace #9510's LOST
    // pause with an inconsistent one. Pinned as an equality between the two
    // routes — engine-side in `service-automation`'s
    // `retry-attempt-pause.test.ts`, and on the wire through a real engine in
    // `@objectstack/verify`'s `automation-trigger-paused-run.test.ts`.
    //
    // ⛔ Its own arm even though it returns what the terminal exit below
    // returns. The two are different STATEMENTS about the run — "still running,
    // here is how to continue it" versus "it finished" — and collapsing them
    // recreates exactly the fall-through this card is about: a non-terminal
    // result that no reader on the path ever names is one edit away from being
    // classified as a terminal one.
    if (isPausedRun(result)) {
        return { handled: true, response: deps.success(result) };
    }
    // Terminal success: the run reached an `end` node, and `deps.success` serves
    // the engine result as the response data (`output`, `successMessage`,
    // `summary`).
    return { handled: true, response: deps.success(result) };
}

/**
 * The two `AutomationResult.status` members a `success: false` result can
 * carry — the enum `ResumeFailureDetailsSchema.status` publishes, spelled
 * once here and `satisfies`-bound to it (a member the spec drops reds this
 * line; a member the spec adds is caught by the spec's own subset pin).
 */
const TERMINAL_FAILURE_STATUSES = ['failed', 'stranded'] as const satisfies readonly NonNullable<ResumeFailureDetails['status']>[];

/** The guard {@link resumeFailureDetails} relays `status` through — a narrowing, never a default. */
function isTerminalFailureStatus(status: AutomationResult['status']): status is (typeof TERMINAL_FAILURE_STATUSES)[number] {
    return status !== undefined && (TERMINAL_FAILURE_STATUSES as readonly string[]).includes(status);
}

/**
 * [#15221] The machine-readable verdict the resume door's `400 FLOW_FAILED`
 * arm carries in `error.details`, beside the run's two artefacts — the
 * #16472 family ruling (maintainer 2026-09-07, option A), applied to this
 * door: `status: 'stranded'` and `repairable`, so a client branches without a
 * message regex, and ⛔ no `FLOW_STRANDED` sibling code (a new code is a
 * ledger event; the console needing one is its own card).
 *
 * The structure is `ResumeFailureDetailsSchema` (`@objectstack/spec/api`),
 * declared once for every carrier the ruling names; this door is the
 * PRODUCER of one of them, so the whole object is bound to that declaration
 * at compile time (the return type IS `ResumeFailureDetails`): the two
 * members the door owns are computed, and `status` is relayed through a
 * guard on the two terminal-failure members the published enum names.
 *
 * What each member says, and why it is shaped the way it is:
 *
 *  - `runId` — the run this door was asked to resume (the path's `:runId`).
 *    The engine stamps `'stranded'` on exactly one exit, `resumeInternal`'s
 *    own catch arm for the run being resumed, so the resumed run IS the run
 *    that is actually stranded; the engine result carries no `runId` on a
 *    terminal exit (the contract sets it on `'paused'` only), and this door
 *    knows the id from the request rather than sniffing it out of the
 *    engine's message.
 *  - `status` — the engine's own verdict, forwarded when it stamped one and
 *    never synthesised. Measured on the engine: the stranded exit stamps
 *    `'stranded'`; the other exit that reaches this arm — a subflow child
 *    that failed terminally — stamps nothing, so that arm carries no
 *    `status` today rather than a `'failed'` this door made up. Reading the
 *    producer's verdict is the whole rule (PD #12; `flow-dispatch-status.ts`
 *    says it for the trigger table). It is relayed through a GUARD on the
 *    two terminal-failure members (`'failed' | 'stranded'`) — exactly the
 *    members `ResumeFailureDetailsSchema.status` publishes — so the binding
 *    is true by construction and not by accident of what is reachable: a
 *    `success: false` result stamped with a `success: true` verdict
 *    (`'completed'` / `'paused'` / `'refused'`, unreachable per the contract)
 *    is neither forwarded under a schema that refuses it nor turned into
 *    anything else. `TERMINAL_FAILURE_STATUSES` is `satisfies`-bound to the
 *    schema's enum, so a member the spec drops reds this file.
 *  - `repairable` — whether an operator verb can still re-arm this run, and
 *    ALWAYS present on this arm. It is answered from TWO sources, chosen by
 *    what the engine stamped, and neither of them is this door's opinion:
 *    when the engine stamped a `status`, that word decides (`'stranded'` is
 *    the run whose own pause was consumed and which the restore verb takes);
 *    when it stamped NONE, the door ASKS the engine
 *    (`IAutomationService.inspectConsumedSuspension`, #15358) and relays its
 *    `repairable`. [#17541] The status-less exit is the subflow DELEGATION
 *    one — a caller resumes the PARENT, the signal is forwarded down, the
 *    child strands, and the parent frame answers with no `status` because
 *    nothing re-arms an ancestor by resuming it. Since #15222 that parent's
 *    consumed pause IS journalled and `restoreConsumedSuspension` re-arms the
 *    whole chain as one unit, so `status === 'stranded'` answered `false`
 *    about a run the operator verb WILL repair, and a client written exactly
 *    as the docs instruct closed it as terminal. ⛔ The fence #15222 was
 *    dispatched with is untouched: the ancestor is still never STAMPED
 *    `'stranded'`, because that word names an exit it did not take — its
 *    repairability is carried by the journal and reported by the inspection.
 *    Present-and-false is a deliberate contract, not an implementation
 *    detail: an ABSENT member would be indistinguishable from a server that
 *    predates this field, and `StrandedDecisionDetails.repairable`
 *    (`@objectstack/types`, the approvals door's carrier) already fixed the
 *    vocabulary. So every way of not getting an answer is FAIL-CLOSED here —
 *    a service that declares no `inspectConsumedSuspension`, and a store the
 *    inspection could not read — because promising a repair verb that will
 *    refuse is worse than promising nothing.
 *
 * ⛔ The door asks a member the CONTRACT declares, never one it merely hopes
 * the host has: `inspectConsumedSuspension` is optional on
 * `IAutomationService` exactly as `resume` and `restoreConsumedSuspension`
 * are, and this arm reads it through that optionality. Reaching for an
 * undeclared member is the fail-open shape the `501` arm below exists to
 * prevent.
 *
 * ⛔ Not reused from `@objectstack/types`: `strandedDecisionDetails` /
 * `strandedDecisionFailure` are an all-four-or-nothing envelope whose
 * `finalized` and `decision` are approvals facts with no referent at a
 * generic resume (this door has no decision to report), and its reader
 * refuses a partial envelope by design. Only the `repairable` / `runId`
 * vocabulary is shared, through the spec declaration.
 *
 * ⛔ Not on the trigger door and not on `/actions`: neither ever resumes, so
 * "repairable" has no referent there; their `400 FLOW_FAILED` details stay
 * `{ errorMessage?, summary? }`, and an absent `repairable` there means "not
 * a resume", never "not repairable". Pinned as exact `details` equality at
 * both doors: the trigger door in `automation-resume-stranded-details.test.ts`,
 * `/actions` in `actions-flow-dispatch-status.test.ts` (#9585's artefacts pin).
 */
async function resumeFailureDetails(
    deps: DomainHandlerDeps,
    automationService: IAutomationService,
    runId: string,
    result: AutomationResult,
): Promise<ResumeFailureDetails> {
    const status = isTerminalFailureStatus(result.status) ? result.status : undefined;
    return {
        runId,
        repairable: status === undefined
            ? await consumedSuspensionSurvives(deps, automationService, runId)
            : status === 'stranded',
        ...(status !== undefined ? { status } : {}),
    };
}

/**
 * [#17541] The engine's answer to "can an operator verb still re-arm this
 * run?", for the resume exits that stamp no `status` — read through the
 * declared optional member `IAutomationService.inspectConsumedSuspension`
 * (#15358), which re-arms nothing and reads the same witnesses
 * `restoreConsumedSuspension` reads, so what it calls repairable IS what that
 * verb restores.
 *
 * Both ways of failing to get an answer are FAIL-CLOSED, and they are
 * different facts kept apart on purpose:
 *
 *  - the service declares no such member — an automation capability with no
 *    inspection half, which is the shape this door has answered `false` for
 *    since #15221 and goes on answering `false` for, silently: there is
 *    nothing to report about a host that simply does not have the member;
 *  - the inspection REJECTED — a store it could not read. That is UNKNOWN,
 *    ⛔ not "nothing to restore", so it is said once at `warn` naming what
 *    the caller is not being told. Functional, not durability: the caller
 *    gets a visibly smaller answer about a run that did fail, and nothing
 *    that claimed to persist failed to land.
 *
 * ⛔ The rejection is never allowed to REPLACE the answer. What reaches this
 * helper is a run that consumed its pause and ran, and the `400` describing
 * it is the thing the caller asked for; turning a store outage into a `500`
 * would withhold that in order to report a detail.
 */
async function consumedSuspensionSurvives(
    deps: DomainHandlerDeps,
    automationService: IAutomationService,
    runId: string,
): Promise<boolean> {
    try {
        return (await automationService.inspectConsumedSuspension?.(runId))?.repairable === true;
    } catch (e) {
        (deps.logger ?? console).warn(
            `[Automation] resume door: inspectConsumedSuspension('${runId}') could not be read `
            + `(${e instanceof Error ? e.message : String(e)}), so this 400 reports `
            + '`repairable: false` for a run whose consumed suspension may well survive — '
            + 'ask the operator restore verb itself before treating the run as terminal.',
        );
        return false;
    }
}

/**
 * [#15705] What a resume door serves for a REFUSED or FAILED engine result.
 * `details` is passed to the door's error builder as it is, so its `code` is
 * promoted into `error.code`.
 *
 * [#21724] `details.code` is REQUIRED, on every exit. The builder derives a
 * code from the status only when a call site supplies none, and on this door
 * that derivation is wrong: `400` derives `VALIDATION_ERROR`, `404` derives
 * `RESOURCE_NOT_FOUND`, so `INVALID_SIGNAL` and `INVALID_SCREEN_INPUT` reached
 * the wire as one code and `RUN_NOT_FOUND` as the generic one, while the client
 * JSDoc and the docs promise the engine's own. Requiring the member here makes
 * an exit that forgets it a compile error instead of a status-derived code.
 */
export interface ResumeRefusal {
    message: string;
    status: number;
    details: { code: string } & Record<string, unknown>;
    /**
     * [#24914, ruling B′] The envelope's declared top-level siblings — the
     * producer-marked `userMessage` of the refusal the run's node met, set on
     * the `FLOW_FAILED` row only and only when the engine result carries one.
     * Passed as `DomainHandlerDeps.error`'s `extra` by both doors this table
     * serves.
     */
    extra?: { userMessage: string };
}

/**
 * [#15705] The engine refusals a resume answers with, keyed by the engine's
 * own `code`. Each row gives the status and the message used when the engine
 * sent none. A `Map`, not an object literal, so an engine code that happens to
 * be spelled like an `Object.prototype` member can never match a row.
 *
 * [#21724] The key IS the wire code: {@link classifyResumeResult} serves it in
 * `details.code`, so it reaches `error.code` verbatim on both doors. A key is
 * therefore a published code, and `automation-resume-refusal-codes.test.ts`
 * enumerates this table and requires every key to parse as an `ErrorCode`
 * (the standard catalog or the ADR-0112 ledger), naming the row that does not.
 */
export const RESUME_REFUSAL_ROWS: ReadonlyMap<string, { status: number; fallback: string }> = new Map([
    ['PERMISSION_DENIED', { status: 403, fallback: 'Resume forbidden' }],
    ['INVALID_SIGNAL', { status: 400, fallback: 'Invalid resume signal' }],
    ['INVALID_SCREEN_INPUT', { status: 400, fallback: 'Invalid screen input' }],
    ['RUN_NOT_FOUND', { status: 404, fallback: 'No such suspended run' }],
    ['STORE_UNAVAILABLE', { status: 503, fallback: 'Suspended-run store unavailable' }],
    ['RESUME_IN_PROGRESS', { status: 409, fallback: 'Run is already being resumed' }],
    ['RESUME_CHILD_PENDING', { status: 409, fallback: 'Resume the pending child run instead' }],
]);

/**
 * [#15705] Classify what `IAutomationService.resume` returned. Answers
 * `undefined` for a success, which is a run that completed or paused again on
 * its next screen, and the {@link ResumeRefusal} to serve otherwise.
 *
 * ONE table for two doors: `POST /:name/runs/:runId/resume` below, and the MCP
 * `resume_run` tool (`./mcp.ts`). Both hand the refusal to the same
 * `deps.error` builder, so one engine result gets one code, one status and one
 * message on either door. This used to be inline in the REST arm. It moved here
 * unchanged, and the arm's wire answers are byte-identical.
 *
 * The seven coded rows are REFUSALS the engine made BEFORE consuming the
 * suspension, so the run is still parked and the caller can retry (the codes
 * and why each has its status are listed at the REST arm).
 *
 * [#8684] TERMINAL RUN FAILURE → 400 `FLOW_FAILED`, inheriting #3962's ruling
 * for `/actions` (maintainer, 2026-08-15): a business failure must not ride
 * HTTP 200 inside a double envelope. It did here until then —
 * `{success:true,data:{success:false,error:"Node 'x' failed: …"}}` — so a
 * scripted or integration caller that branches on the HTTP status alone read a
 * failed run as a successful one.
 *
 * Every coded row is a REFUSAL that left the suspension intact and can be
 * retried; what reaches the last row consumed its pause and ran. Two engine
 * exits produce it — the flow itself failed, or a subflow child failed
 * terminally — and both are the "ran and was rejected" row, hence 400. The two
 * NEVER-DISPATCHED exits are answered 404 by the `RUN_NOT_FOUND` row because
 * the ENGINE classifies them (#8684, producer-first): this table never sniffs
 * the result for `summary`/`durationMs` to tell the two classes apart, which is
 * the tolerant-consumer shape PD #12 forbids.
 *
 * `FLOW_FAILED` is the code `/actions` already answers for a flow that ran and
 * rejected (`../action-execution.ts`), and the ADR-0112 ledger registers it to
 * `@objectstack/runtime` — the door, not the engine, is where the wire
 * vocabulary is named.
 *
 * ⚠️ `errorMessage` is the flow AUTHOR's own failure text (`flow.errorMessage`,
 * engine `resumeInternal`) and it travels in `details`, which is the one place
 * the console reads it from (objectui `flowResponse.ts` / PR #4899 — no alias
 * chain). The ADR-0112 envelope carries no `data`, so a producer that builds
 * its message out of `result.error` alone drops the author's words silently;
 * `/actions`'s producer does exactly that, and this deliberately does not copy
 * it. `summary` rides along for the same reason it was on the 200 body: a
 * failed run's per-node accounting is how a caller finds WHICH node failed.
 *
 * [#15221] And the engine's VERDICT rides with them. Of the two exits above,
 * only the flow-itself-failed one can be `status: 'stranded'` (#14384 / #13937:
 * the pause a durable decision was waiting on is gone and an operator verb can
 * re-arm the run) — and until then this arm copied `errorMessage` and `summary`
 * off the result and dropped `status`, so `'stranded'` could not reach the wire
 * through any door and an HTTP-only caller read "beyond reach" and "repair
 * waiting" as one and the same 400. The #16472 ruling (option A) carries it
 * here, in the details of the EXISTING code: `runId`, `status` (verbatim, when
 * stamped) and `repairable` (always present; [#17541] the stamped exits are
 * answered by the stamp and the status-LESS ones by asking the engine's
 * `inspectConsumedSuspension`, see {@link resumeFailureDetails}), declared once
 * as `ResumeFailureDetailsSchema` in `@objectstack/spec/api`. ⛔ No
 * `FLOW_STRANDED` sibling code: the console treats `400 FLOW_FAILED` as
 * terminal (#8684) and a client that wants to branch reads
 * `details.repairable`, never a regex over the message.
 */
export async function classifyResumeResult(
    deps: DomainHandlerDeps,
    automationService: IAutomationService,
    runId: string,
    result: AutomationResult | null | undefined,
): Promise<ResumeRefusal | undefined> {
    if (result?.success !== false) return undefined;
    const code = typeof result.code === 'string' ? result.code : undefined;
    const row = code !== undefined ? RESUME_REFUSAL_ROWS.get(code) : undefined;
    // [#21724] The engine's code travels with its status: a row carries the
    // code it matched, so the builder promotes it and never derives one.
    if (code !== undefined && row) {
        // [#37526] A screen refusal's field-addressed findings ride in
        // `details.fields`, the slot `VALIDATION_FAILED` serves the same
        // entries in, so a runner places each at its field instead of
        // showing the sentence (which names the screen's declared fields).
        const fields = code === 'INVALID_SCREEN_INPUT' && Array.isArray(result.fields) && result.fields.length > 0
            ? result.fields
            : undefined;
        return {
            message: result.error ?? row.fallback,
            status: row.status,
            details: fields ? { code, fields } : { code },
        };
    }
    const verdict = await resumeFailureDetails(deps, automationService, runId, result);
    // [#24914, ruling B′] The run's artefacts through the shared builder
    // (`FlowFailureDetailsSchema`: `errorMessage` / `summary` / `innerRefusal`),
    // the verdict beside them in the same object, and the producer-marked
    // `userMessage` at the envelope's top level. The screen-flow leg — a write
    // behind a screen, refused after the pause was consumed — answers HERE.
    const extra = flowFailureEnvelope(result);
    return {
        message: flowFailureMessage(result),
        status: 400,
        details: {
            code: 'FLOW_FAILED',
            ...flowFailureDetails(result),
            ...verdict,
        },
        ...(extra !== undefined ? { extra } : {}),
    };
}

/** [#35928] The record-update preview's literal segment (`NAMESPACE_POSITION_LITERALS.automation`). */
const RECORD_UPDATE_STARTS_SEGMENT = '_record-starts';

/** [#35928] The preview's closed query set: it reads none, so any parameter is refused. */
const RECORD_UPDATE_STARTS_QUERY_PARAMS: readonly string[] = [];

/**
 * [#35928] `POST /automation/_record-starts` — which flows a proposed update of
 * one record would start, for the stage-change confirms (ruling record
 * 7073655354: a caller who can read the record sees the flows' labels; hooks
 * are never listed; no new capability).
 *
 * Order: the closed query set, the body (`RecordUpdateStartsRequestSchema`,
 * `400 VALIDATION_FAILED` located on the member), then the record, read AS
 * THE CALLER through the `/data` door's own read (`callData` `get`): an object
 * the caller may not address, or a record they cannot read, answers that
 * read's refusal (`404 RECORD_NOT_FOUND` for an unreadable or absent record),
 * so this door tells a caller nothing the record read would not. A read that
 * answers no record is refused the same `404`, never previewed over an empty
 * row. Then every `changes` key must be a declared field of `object` (its own
 * key in the registry's `fields`); any other key is refused
 * `400 VALIDATION_FAILED`, located on the key, and the engine is not asked.
 * Only then the engine, handed the record as read (`previous`) and with the
 * proposed fields applied (`record`), and the caller as the writer. An engine
 * without the optional member answers 501, never a guess.
 */
/**
 * [#35928] The `changes` keys of a record-update preview that are not declared
 * fields of `object`: an own key of the registry object's `fields` map is
 * declared, anything else is not. With no registry, or no object under the
 * name, nothing is declared and every key is answered back, so the door
 * refuses rather than previews.
 */
async function undeclaredChangeKeys(
    deps: DomainHandlerDeps,
    context: HttpProtocolContext,
    object: string,
    changes: Record<string, unknown>,
): Promise<string[]> {
    let fields: unknown;
    try {
        const ql: any = typeof deps.getObjectQL === 'function' ? await deps.getObjectQL(context) : undefined;
        fields = ql?.registry?.getObject?.(object)?.fields;
    } catch {
        fields = undefined;
    }
    const declared = fields && typeof fields === 'object' && !Array.isArray(fields) ? fields : undefined;
    return Object.keys(changes).filter((key) => !(declared && Object.prototype.hasOwnProperty.call(declared, key)));
}

async function respondToRecordUpdateStarts(
    deps: DomainHandlerDeps,
    automationService: unknown,
    body: unknown,
    query: unknown,
    context: HttpProtocolContext,
): Promise<HttpDispatcherResult> {
    const queryRefusal = unknownQueryParamRefusalMessage(query, RECORD_UPDATE_STARTS_QUERY_PARAMS);
    if (queryRefusal !== undefined) {
        return { handled: true, response: deps.error(queryRefusal, 400, { code: 'VALIDATION_ERROR' }) };
    }
    const parsed = RecordUpdateStartsRequestSchema.safeParse(body);
    if (!parsed.success) {
        const fields = fieldsFromZodIssues(parsed.error.issues, body);
        const message = `Invalid record-update preview request: ${fields.map((f) => `${f.field}: ${f.message}`).join('; ')}`;
        return { handled: true, response: deps.errorFromThrown(validationFailure(message, fields), VALIDATION_FAILED_STATUS) };
    }
    const { object, recordId, changes } = parsed.data;
    const svc = automationService as Pick<IAutomationService, 'listRecordUpdateStarts'>;
    if (typeof svc.listRecordUpdateStarts !== 'function') return capabilityUnavailable(deps, context, 'automation');
    let stored: Record<string, unknown>;
    try {
        const read = await callData(
            deps, context, 'get', { object, id: recordId },
            context?.dataDriver, context?.environmentId, context?.executionContext,
        );
        const row = (read as { record?: unknown } | null | undefined)?.record;
        if (!row || typeof row !== 'object' || Array.isArray(row)) {
            return { handled: true, response: deps.errorFromThrown(recordNotFoundError(object, recordId), 404) };
        }
        stored = row as Record<string, unknown>;
    } catch (err) {
        return { handled: true, response: deps.errorFromThrown(err, 500) };
    }
    const undeclared = await undeclaredChangeKeys(deps, context, object, changes);
    if (undeclared.length > 0) {
        const fields = undeclared.map((key) => ({
            field: `changes.${key}`,
            code: 'unknown_field',
            message: `not a field of \`${object}\``,
        }));
        const message = `Invalid record-update preview request: ${undeclared.map((key) => `\`${key}\``).join(', ')} ${undeclared.length > 1 ? 'are not fields' : 'is not a field'} of \`${object}\``;
        return { handled: true, response: deps.errorFromThrown(validationFailure(message, fields), VALIDATION_FAILED_STATUS) };
    }
    const ec: any = (context as any)?.executionContext;
    const flows = svc.listRecordUpdateStarts({
        object,
        previous: stored,
        record: { ...stored, ...changes },
        ...(typeof ec?.userId === 'string' ? { userId: ec.userId } : {}),
        ...(typeof ec?.tenantId === 'string' ? { tenantId: ec.tenantId } : {}),
        ...(typeof ec?.timezone === 'string' ? { timezone: ec.timezone } : {}),
    });
    return { handled: true, response: deps.success({ flows }) };
}

/**
 * Handles Automation requests
 * path: sub-path after /automation/
 *
 * Routes:
 *   GET    /                     → RETIRED (#19543, door ④ — 「退役，统一走
 *                                  /meta/flow」): no branch here, so the
 *                                  request falls through to `handled: false`
 *                                  and the transport's own unmatched answer.
 *                                  Flows are metadata (ADR-0106); list them
 *                                  with `GET /api/v1/meta/flow`
 *   GET    /actions              → getActionDescriptors (ADR-0018; ?paradigm/?source/?category
 *                                  single-string filters — validated, #7360)
 *   GET    /connectors           → getConnectorDescriptors (ADR-0022; ?type single-string
 *                                  filter — validated, #7360)
 *   GET    /:name                → getFlow
 *   (POST  /                     → RETIRED, #38174: a new flow is created through
 *                                  `PUT /api/v1/meta/flow/:name?package=` — no route answers)
 *   PUT    /:name                → updateFlow (a flow that exists; a new name → 422
 *                                  `WRITABLE_PACKAGE_REQUIRED` naming the `/meta` route, #38174)
 *                                  ⚑ authoring write — `manage_metadata` (#10145)
 *                                  ⚑ packaged base locked — the `/meta` door's
 *                                    `403` refusal, ADR-0126 §2 (#20679)
 *                                  ⚑ a name two packages hold → 409
 *                                    `RESOURCE_CONFLICT` naming the metadata
 *                                    door's `PUT /meta/flow/:name?package=`;
 *                                    this door reads no `?package=` (#23501)
 *   DELETE /:name                → deleteFlow (unregisterFlow)
 *                                  ⚑ authoring write — `manage_metadata` (#10145)
 *                                  ⚑ packaged base locked — as `PUT /:name`
 *                                  ⚑ a name two packages hold → 409
 *                                    `RESOURCE_CONFLICT` naming the metadata
 *                                    door's `DELETE /meta/flow/:name?package=`
 *                                  ⚑ a name neither the engine nor the store
 *                                    holds → 404 `RESOURCE_NOT_FOUND`
 *   POST   /:name/trigger        → execute (legacy: trigger/:name also supported;
 *                                  unknown name → 404, disabled → 409 `FLOW_DISABLED`,
 *                                  no start node → 404, as the flow is refused at save and never armed (the
 *                                  engine's 422 `FLOW_NO_START_NODE` exit is defensive), node config
 *                                  violating its `inputSchema` → 422
 *                                  `FLOW_INPUT_SCHEMA_INVALID` (#10025), a run that
 *                                  ran and failed → 400 `FLOW_FAILED`; #9378 + #9415;
 *                                  a run that PAUSED → 200 with `runId` / `screen`,
 *                                  on whichever attempt it paused — #9510)
 *                                  ⚑ a `runAs: 'system'` flow of a self-triggered
 *                                    type (`autolaunched`, `record_change`,
 *                                    `schedule`) — the system principal only;
 *                                    anyone else → 403 `PERMISSION_DENIED`, never
 *                                    dispatched (`flowStartRefusal`,
 *                                    `../flow-start-admission.ts`, which the action
 *                                    door and the declared endpoint ask too)
 *                                  ⚑ a flow declaring `requiredPermissions` — a
 *                                    caller holding every named capability (or the
 *                                    system principal) only; anyone else → 403
 *                                    `PERMISSION_DENIED`, never dispatched (the
 *                                    same check)
 *   POST   /:name/toggle       → toggleFlow (unknown name → 404, #7535). Switches
 *                                  PACKAGED flows only — it writes the ADR-0126 §7.2
 *                                  activation ledger. A flow no package ships → 409
 *                                  `RESOURCE_CONFLICT` naming that flow's own switch,
 *                                  its `status` ('obsolete' / 'active') published
 *                                  through `PUT /:name`; nothing changes (#20726).
 *                                  Switching ON a packaged flow whose own `status`
 *                                  disables it → 409 `RESOURCE_CONFLICT` naming the
 *                                  status; nothing changes. 200 answers
 *                                  `{ name, enabled }` with `enabled` read back from
 *                                  the switched flow's `getFlowRuntimeStates` row:
 *                                  where the door serves one package's slot (a
 *                                  name two packages hold, ADR-0150 D4), the row
 *                                  of `(packageId, name)`; elsewhere the name's
 *                                  one row. Echoed only by a service that does not
 *                                  implement that read, or by a reading that holds
 *                                  no row of the switched flow, or (on a door
 *                                  serving no slot) two or more rows of the name,
 *                                  which the composed runtime never reaches: the
 *                                  bare `toggleFlow` refuses a shared name
 *                                  ⚑ authoring write — `manage_metadata` (commit 266436a7f):
 *                                    enablement is environment-wide, so an
 *                                    unentitled toggle reached every organization
 *                                    ⚑ refused with its OWN sentence (#11666) —
 *                                    same capability, code and status
 *   POST   /:name/clone          → clone the whole definition under a NEW machine
 *                                  name (ADR-0126 §7.1, #12156). Body
 *                                  `{ name, label }`, both mandatory; unknown source
 *                                  → 404, target name already taken → 409
 *                                  `RESOURCE_CONFLICT` (a name two packages'
 *                                  stored rows hold is taken too, #23501;
 *                                  same answer). ⛔ No ancestry is recorded
 *                                  or returned (amendment ruling 2), and references
 *                                  are NOT re-pointed — the response says so (§9).
 *                                  ⚑ authoring write — `manage_metadata`: it
 *                                    registers flow metadata, like `POST /`
 *   GET    /:name/runs           → listRunsPage (query: limit — validated AND
 *                                  honoured end to end, #7300 / #8054; status —
 *                                  validated AND honoured, #7359; cursor —
 *                                  RETIRED, #19543, so a value carrying it is
 *                                  ignored rather than validated). `hasMore` is
 *                                  computed from the engine's own truncation
 *                                  report, never a constant. A service without
 *                                  `listRunsPage` → 501, ⛔ never a 200. An
 *                                  unknown flow → 404 `RESOURCE_NOT_FOUND`,
 *                                  the trigger door's answer, ⛔ never `[]`
 *                                  ⚑ run-state read — `sys_automation_run` grant (#7900),
 *                                    then the runs of the caller's organizations
 *                                    (ADR-0093 D8.1, `run-read-organization-scope.ts`)
 *   GET    /:name/runs/:runId    → getRun; a run the caller is not served → 404
 *                                  `RUN_NOT_FOUND`, the answer for an unknown id
 *                                  ⚑ run-state read — the same two
 *   POST   /:name/runs/:runId/resume → resume a paused run (screen input / ADR-0019;
 *                                  a run that resumed and then failed → 400
 *                                  `FLOW_FAILED` whose details carry the engine's
 *                                  verdict — `status: 'stranded'` + `repairable` —
 *                                  beside `errorMessage` / `summary`, #15221)
 *                                  ⚑ run's trigger identity OR the
 *                                    `sys_automation_run` grant — the screen
 *                                    read's predicate (#19987)
 *   POST   /:name/runs/:runId/cancel → cancel a suspended run (ADR-0044,
 *                                  #13953). Body `{ reason? }`, closed. Answers
 *                                  200 `{ runId, cancelled, notice }` both ways —
 *                                  `false` is idempotent success AND an
 *                                  unreadable store, and the notice says so
 *                                  ⚑ operator verb — the ADR-0095 PLATFORM_ADMIN
 *                                    rung, unconditionally (#13953)
 *   POST   /:name/runs/:runId/restore-suspension → put back the suspension a
 *                                  failed resume consumed (#13909, #13953). Body
 *                                  `{ reason? }`, closed; `requestedBy` comes from
 *                                  the authenticated caller, ⛔ never the wire.
 *                                  Refusals are refusals (404/409/503; an
 *                                  unrecognised refusal code → 500), ⛔ never a 200
 *                                  ⚑ operator verb — the same rung, same gate
 *   GET    /:name/runs/:runId/screen → the screen a paused run awaits
 *                                  ⚑ run's trigger identity OR the
 *                                    `sys_automation_run` grant (#7968)
 */
export async function handleAutomationRequest(deps: DomainHandlerDeps, path: string, method: string, body: any, context: HttpProtocolContext, query?: any): Promise<HttpDispatcherResult> {
    // [#5519] ANONYMOUS BASELINE — the same floor `/data`, `/meta`, `/ai` and
    // `/security` stand on (ADR-0056 D2 → #3963: "anonymous access is now
    // always denied"). `/automation` had none, and the whole domain is a write
    // surface: `POST /:name/trigger` starts a flow run, `POST /` and `PUT
    // /:name` register a flow definition, `DELETE /:name` unregisters one, and
    // `GET /` enumerates every flow the deployment has. All four were reachable
    // unauthenticated — verified against a real showcase boot, where an
    // anonymous `DELETE /automation/showcase_inquiry_janitor` answered 200
    // `{deleted: true}` and an anonymous trigger returned a live `runId`.
    //
    // Gated for the WHOLE domain rather than per-route, and ahead of the
    // service-availability probe below: one floor cannot drift route by route,
    // and an anonymous caller should not learn from a 501-vs-401 whether this
    // deployment mounts automation at all.
    //
    // ⚠️ This is the HTTP seam only. `buildAutomationContext` above is exported
    // and also used by the declarative endpoint executor (#5040 E5), which runs
    // in the transport's fallback seam and never enters this handler — a
    // metadata-declared `type: 'flow'` endpoint keeps its own policy chain and
    // is untouched here. Internal engine triggers (record-change, schedule)
    // never speak HTTP at all.
    //
    // [#22773] The floor reads the shared allow-list with this route's path and
    // method (ruling A on #22757). Its parameterised rows admit the inbound
    // hook — `POST /automation/hooks/:flowName/:hookId`, exactly four segments,
    // and its qualified spelling `POST /automation/hooks/:ns/:flowName/:hookId`
    // (ADR-0150 D5; `:ns` never `runs`, the run doors of a flow named `hooks`)
    // — and no other `/automation` path or method, so for every other request
    // this decision is the one it always was. The admitted route is handed off
    // on the very next statement, below.
    const routePath = `/automation${path === '' || path.startsWith('/') ? '' : '/'}${path}`;
    {
        const ec: any = (context as any)?.executionContext;
        if (shouldDenyAnonymous({ userId: ec?.userId, isSystem: ec?.isSystem, method, path: routePath })) {
            return {
                handled: true,
                response: deps.error(ANONYMOUS_DENY_MESSAGE, ANONYMOUS_DENY_STATUS, { code: ANONYMOUS_DENY_CODE }),
            };
        }
    }
    // [#22773] THE INBOUND HOOK — the route the floor above admits with no
    // session, served by the trigger's own HMAC verifier and by nothing in this
    // domain: it is handed off BEFORE the run-read gate, the authoring gate and
    // the `automation` service probe below, so nothing sits between the
    // allow-list and the verifier (ruling A, condition 2). One reading of the
    // route, core's `matchInboundHookRoute`, is the one the allow-list row
    // matches through, so the floor and this branch agree on every spelling.
    // See `./automation-hooks.ts`.
    {
        const hook = matchInboundHookRoute(routePath, method);
        if (hook) return handleInboundHookRequest(deps, context, hook);
    }
    // [#24151] The body is read once the floor above has admitted the caller,
    // never ahead of it (`../deferred-request-body.ts`) — and after the inbound
    // hook is handed off, because that route verifies the raw bytes and never
    // reads a parsed body.
    body = readDispatchedBody(body);
    const m = method.toUpperCase();
    // [ADR-0150 D5, epic child G1] THE ADDRESS, read once, before every gate
    // below: each reads `parts[]` by position, so an addressed path
    // (`/automation/:ns/:name…`, `/automation/_env/:name…`,
    // `/automation/trigger/:ns/:name`, `/automation/connectors/:ns/:name/connection`)
    // is handed on as its bare path, and every gate judges the shape it judged
    // before (seat ruling Q3 = A). Who holds the name is judged after the gates
    // and the service probe (`admitAutomationAddress` below), so a refused
    // caller learns nothing about the holders; whether a namespace is installed
    // is read here, so it can tell an installed namespace from none (`403`
    // against `404`), as on every door that reads one. A qualifier followed by
    // one of the door's own literals is no route: declined before any arm can
    // read the literal. See `./automation-address.ts`.
    const rawParts = path.replace(/^\/+/, '').split('/').filter(Boolean);
    const addressRegistry = rawParts.length >= 1 ? await automationRegistryOf(deps, context) : undefined;
    const address = readAutomationAddress(rawParts, addressRegistry);
    if (address.declined) return { handled: false };
    const parts = address.parts;

    // [#7900] RUN-STATE READ GATE — the maintainer ruling of 2026-08-12: the
    // `/automation` read surface requires the same permission the
    // `sys_automation_run` object read answers with. One policy, two doors, one
    // answer.
    //
    // What it closes, measured: `GET /:name/runs/:runId` answered with
    // `deps.success(run)` — the `ExecutionLogEntry` verbatim, no projection, no
    // redaction, no masking — so any AUTHENTICATED caller who knew a run id read
    // the triggering record's fields with that record's own FLS never applying.
    // `listRuns` serves the same entries a page at a time and was gated the same
    // (i.e. not at all).
    //
    // Placed with the #5519 anonymous floor and AHEAD of the service probe below
    // for that gate's own reason, read one authorization tier up: which
    // permission a route requires must not vary with which automation service a
    // deployment happens to mount, and a 501-vs-403 should not be the thing that
    // tells an ungranted caller whether automation is mounted here.
    //
    // Which routes: `isRunStateRead` above — deliberately one predicate, so the
    // domain's policy cannot drift route by route the way the finding described.
    if (isRunStateRead(parts, m)) {
        const refusal = await refuseUngrantedRunRead(deps, context);
        if (refusal) return refusal;
    }

    // [#10145] AUTHORING-WRITE GATE — `manage_metadata`, the capability the
    // metadata plane these flow definitions live on already requires of every
    // other door onto it. Placed with the two gates above and AHEAD of the
    // service probe below for their reason, read one tier up: which capability
    // a route requires must not vary with which automation service a deployment
    // mounts, and a 501-vs-403 must not be what tells an unentitled caller
    // whether automation is mounted here. Ahead of every body check too — a
    // refused caller writes nothing and learns nothing about the definition
    // contract. Which routes: `isFlowAuthoringWrite` above, one predicate, with
    // the execution surfaces deliberately outside it — [commit 266436a7f] `POST
    // /:name/toggle` moved INSIDE it by ruling, and moved by editing that one
    // predicate rather than by adding a check here.
    if (isFlowAuthoringWrite(parts, m)) {
        const refusal = refuseUngrantedFlowWrite(deps, context, parts, m);
        if (refusal) return refusal;
    }

    // [ADR-0131 D3 · D12 items 7–8] WALLED DEFINITION-WRITE GATE — under
    // `group` / `isolated` every organization shares the environment's
    // metadata, and a flow definition is registered at environment scope, so
    // creating, updating, deregistering or cloning one is the platform
    // operator's (ruling A on #23231, record 6145019463). Measured before it:
    // an organization's `manage_metadata` holder (rung `TENANT_ADMIN`) created
    // a flow here, `200`, and another organization's member read it. Directly
    // after the capability gate, for that gate's reasons. The enablement door
    // is not judged here: the ADR-0126 §5 activation gate below already
    // refuses it to every caller but the operator under a wall.
    if (isFlowAuthoringWrite(parts, m) && !isFlowEnablementWrite(parts, m)) {
        const refusal = await refuseWalledFlowDefinitionWrite(deps, context);
        if (refusal) return refusal;
    }

    // [#27237] CONNECTOR CREDENTIAL GATES — `manage_metadata`, then the walled
    // refusal (S1 on #27230), both ahead of the service probe and of any body
    // or query check, for the reasons the two gates above give.
    if (isConnectorCredentialDoor(parts, m)) {
        const refusal = refuseUngrantedConnectorCredentialAccess(deps, context)
            ?? await refuseWalledConnectorCredentialAccess(deps, context);
        if (refusal) return refusal;
    }

    // ADR-0143 D5 — CONNECTOR CONNECTION GATE: `manage_connector_connections`,
    // the organization-scoped capability, ahead of the service probe and of
    // any query check, as above. No walled refusal: a
    // connection belongs to its organization (Q1 = A), so it is served under
    // every tenancy posture. Begin and revoke refuse a delegated caller by
    // name (ruling A, record 6548764795).
    if (isConnectorConnectionDoor(parts, m)) {
        const refusal = refuseUngrantedConnectorConnectionAccess(deps, context, m);
        if (refusal) return refusal;
    }

    // [ADR-0153 D4] SYNCED-ROW PURGE GATE — `setup.write` in the caller's
    // organization, a person's act, ahead of the service probe and of any body check.
    if (isSyncPurgeDoor(parts, m)) {
        const refusal = refuseUngrantedSyncPurge(deps, context, connectorConnectionDelegatedCaller(context));
        if (refusal) return refusal;
    }
    // [ADR-0153 D7] The same gate for a pull job started now.
    if (isSyncRunDoor(parts, m)) {
        const refusal = refuseUngrantedSyncRun(deps, context, connectorConnectionDelegatedCaller(context));
        if (refusal) return refusal;
    }
    // SOURCE TEST GATE — that gate with `manage_metadata` beside it, then the
    // walled refusal: whoever may test a source may also save the mapping and
    // the job that read it, so the test shows nobody more than they had.
    if (isSourceTrialDoor(parts, m)) {
        const refusal = refuseUngrantedSourceTrial(deps, context, connectorConnectionDelegatedCaller(context))
            ?? await refuseWalledFlowDefinitionWrite(deps, context, 'mapping', 'Only someone who may save a mapping may test its source. ');
        if (refusal) return refusal;
    }

    // [ADR-0126 §5] ACTIVATION-WRITE GATE — the install-wide enable/disable
    // switch needs the platform operator in a walled posture. Placed directly
    // AFTER the authoring gate and BEFORE the service probe / body checks, for
    // the reasons that gate documents: an unentitled caller must not learn
    // whether automation is mounted here, and must not get a body-validation
    // answer that maps out the contract. Strictly narrower than the gate
    // above, never a replacement for it — a caller must hold `manage_metadata`
    // AND, in `group`/`isolated`, be the platform operator.
    if (isFlowActivationWrite(parts, m)) {
        const refusal = await refuseUngrantedFlowActivationWrite(deps, context);
        if (refusal) return refusal;
    }

    // [#13953] RUN-LIFECYCLE GATE — the two operator verbs (`cancel`,
    // `restore-suspension`) need the platform operator, unconditionally.
    // Placed with the three gates above and AHEAD of the service probe for
    // their reason, read one more tier up: which standing a route requires
    // must not vary with which automation service a deployment mounts, an
    // unentitled caller must not learn from a 501-vs-403 whether automation is
    // mounted here, and nothing may be cancelled or re-armed before the
    // refusal — "cancel first, refuse second" is the worst shape a run
    // lifecycle door can have. Ahead of the body checks too, so the envelope
    // is not enumerable by probing 422s from outside the operator cohort.
    // Which routes: `isRunLifecycleWrite` above, the SAME predicate the two
    // route arms fire on.
    if (isRunLifecycleWrite(parts, m)) {
        const refusal = refuseUngrantedRunLifecycleWrite(deps, context);
        if (refusal) return refusal;
    }

    // [Maintainer ruling, 2026-12-23] FLOW-START GATE: who starts a flow by name is
    // a member of an organization. Ahead of the service probe and of the address
    // judgement below, so a refused caller gets this one answer for every name:
    // one that exists, one that does not, a disabled one, and one two packages
    // hold.
    if (isFlowStartDoor(parts, m)) {
        const refusal = membershipStartRefusal(context?.executionContext);
        if (refusal) {
            return { handled: true, response: deps.error(refusal.message, refusal.status, { code: refusal.code }) };
        }
    }

    let automationService = await deps.getService(context, CoreServiceName.enum.automation);
    // [#4058] Empty slot — or a slot filled by a self-declared non-handler
    // (`handlerReady: false`, ADR-0076 D12), which is the same amount of
    // automation capability. This domain is the sharpest case for the rule: a
    // stub whose `execute` returns `{ success: true }` without running anything
    // answered 200, so a caller (or an agent) read "flow executed" off a flow
    // that never ran.
    //
    // 501, not the `handled: false` this used to return: `/automation` IS
    // mounted, so the dispatcher's ROUTE_NOT_FOUND exit ("No handler matched
    // this request") described neither half truthfully. See ./unavailable.ts.
    if (!isServiceServeable(automationService)) return capabilityUnavailable(deps, context, 'automation');

    // [ADR-0150 D5, epic child G1] THE ADDRESS, judged: an addressed path is
    // served when its qualifier names the one holder the bare name resolves
    // to — then it is exactly its bare path below — and is refused otherwise
    // (`404` when nothing there holds the name, else `409` naming every
    // candidate). A bare by-name run or read whose name the resolver refuses
    // (two packages hold it) is answered `409` naming every candidate, the
    // same answer (D5). The definition writes (`PUT` / `DELETE /:name`) are
    // left to their own `409` and its remedy (`flowWriteRefusal`), unchanged.
    //
    // [ADR-0150 D4/D9, #31696] A flow name two packages hold, addressed by the
    // namespace of one of them: the by-name runs and reads, the clone's read
    // of its source among them (the doors the bare `409` covers), are served
    // from that holder's own slot, every step of the door reading the one flow
    // (`../flow-slot-view.ts`). The definition writes keep the `409`, as does
    // an engine with no slot entries.
    //
    // [ADR-0150 D4, #31696] A BARE run door (`/:name/runs/:runId/…`: the run
    // read, resume, cancel, restore-suspension and the screen read) on such a
    // name acts on the run's own slot: a run id names exactly one run, and
    // the run carries its slot key, so it is no guess at a name. A run of
    // another flow, or one whose key no one holder's slot is filed under,
    // keeps the `409`.
    //
    // [ADR-0150 D9, #31699] A connector name two packages hold, addressed by
    // the namespace of one of them: the connection door connects, reads and
    // revokes that holder's instance (`ConnectorConnectionRequest.package`).
    //
    // [ADR-0150 D3, #33386] Every admission here is judged over the served
    // holders: a bare name two packages hold whose one served holder remains
    // is served from that holder's slot, as its address is (seat ruling
    // 6884403301). `item` is the address's item, else the bare door's own.
    let connectorPackage: string | undefined;
    // [ADR-0150 D4] The package whose slot a by-name door serves, when it
    // serves one (`flowSlotView`): the toggle reads back that slot's row, and
    // the clone judges its target against that package.
    let flowSlotPackage: string | undefined;
    {
        const door = bareByNameItem(parts, m);
        const item = address.qualifier ? address.item : door;
        const admission = address.qualifier && address.item
            ? admitAutomationAddress(addressRegistry, address.qualifier, address.item)
            : bareByNameAdmission(addressRegistry, parts, m);
        if (admission?.status === 'slot' && item?.type === 'connector' && door?.type === 'connector') {
            connectorPackage = admission.packageId;
        } else if (admission?.status === 'slot') {
            const slotted = door?.type === 'flow' && item
                ? flowSlotView(automationService, admission.packageId, item.name)
                : undefined;
            if (slotted) {
                automationService = slotted;
                flowSlotPackage = admission.packageId;
            } else if (address.qualifier || door?.type !== 'flow') {
                return { handled: true, response: automationAddressRefusalResponse(deps, { status: 409, refusal: admission.refusal }) };
            }
            // [#33386] Else a bare flow name and no slot entries: the bare
            // service, whose bare entries judge the served holders themselves.
        } else if (admission) {
            const holders = admission.status === 409 ? admission.refusal.candidates.flatMap((c) => (c.kind === 'package' ? [c.packageId] : [])) : [];
            // [ADR-0093 D8.1] A run door finds the slot by a run its caller is
            // served, so any other run keeps the answer of an unknown one: the
            // run read by the reads its grant is served through, the doors of a
            // paused run by the membership they ask next. Cancel and restore
            // are the platform operator's, whom nothing bounds.
            const byRun = !address.qualifier && admission.status === 409 && parts[1] === 'runs' && parts[2]
                ? await runSlotView(automationService, parts[0], parts[2], holders, isRunStateRead(parts, m)
                    ? (await runReadsFor(deps, context, automationService)) ?? {}
                    : await runAddressReads(automationService, parts[2], context?.executionContext, deps.logger))
                : undefined;
            // An unread run settles no slot either; the paused-run doors say so.
            if (!byRun && !address.qualifier && admission.status === 409 && isPausedRunDoor(parts, m)
                && await pausedRunStoreIsDown(automationService, parts[2], deps.logger)) return pausedRunStoreDown(deps);
            if (!byRun) return { handled: true, response: automationAddressRefusalResponse(deps, admission) };
            automationService = byRun;
        }
    }

    // Legacy: POST /automation/trigger/:name — the shape
    // `client.automation.trigger()` calls. Same handling as
    // `POST /:name/trigger` below: one context builder, one service method,
    // and since #9378 one response mapper.
    //
    // [#4127] This branch used to probe `automationService.trigger(name, body,
    // { request })` first and "fall back" to `execute`. Nothing in the repo has
    // ever implemented `trigger` on the automation slot — not the engine, not
    // the dev stub — and the contract never declared it, so the probe was dead
    // on every deployment and the fallback WAS the route. Declaring `trigger?`
    // to make the probe honest would have blessed a second name for `execute`
    // (Prime Directive #12); the dead branch is gone instead.
    //
    // [#9378] Both doors answer through `respondToFlowTrigger` — see its
    // docblock for the status table, complete since #9415 delivered the
    // ruling's remaining two rows (409 / 422).
    // [ADR-0150 D5, child G1] `trigger/:x/:y` is the addressed legacy trigger
    // or no route: a first segment that is no address leaves three segments
    // here, which the arm below would have run as the flow `:x`, ignoring the
    // rest. Only `POST` is that arm's: another verb is the flow `trigger`'s
    // (`GET trigger/runs/:runId`). Declined — behind every gate above, so none becomes narrower than
    // its route — as `/actions` declines a path past its arity.
    //
    // The same decline bounds every depth past it. After the address read, a
    // `POST` this arm serves is exactly two parts: `trigger/:name` bare, and
    // `trigger/:ns/:name` stripped to it. A deeper `POST` is no route on any
    // host. Before the bound, a catch-all host (`createHonoApp`) ran the flow
    // `:x` of `trigger/:x/…` and ignored the tail, and so did a mounted host
    // for each deep `POST` mount a `trigger/…` path matches by its parameters
    // (`/:name/runs/:runId/cancel` with `:name` = `trigger` ran the flow
    // `runs`). No gate above reads a `trigger/…` `POST`: each one excludes
    // `parts[0] === 'trigger'`, reads `GET` only, or reads another first
    // segment. So only the domain's floor and its service probe answer ahead of
    // the decline, as for every path of this domain. Another verb at any depth
    // is still the flow `trigger`'s.
    if (parts[0] === 'trigger' && parts.length >= 3 && m === 'POST') return { handled: false };
    if (parts[0] === 'trigger' && parts[1] && m === 'POST') {
        const triggerName = parts[1];
        if (typeof automationService.execute === 'function') {
            return respondToFlowTrigger(deps, automationService, triggerName, body, context, addressRegistry);
        }
    }

    // GET / → RETIRED (#19543, door ④). The flow list used to be served
    // here: `listFlows()` with no arguments, answered as bare names beside a
    // literal `hasMore: false`, while its declared contract promised
    // `status` / `type` / `limit` / `cursor` filters and `FlowSummary` rows —
    // none of which any build ever honoured. Flows are metadata (ADR-0106)
    // and `GET /api/v1/meta/flow` is their governed read, so the route was
    // retired rather than implemented (maintainer ruling: 「退役，统一走
    // /meta/flow」). With no branch for it, `GET /` reaches the `handled:
    // false` exit at the foot of this function, which `dispatch()` hands back
    // as-is, so the transport gives its own unmatched answer: the dispatcher
    // plugin mounts nothing at this path since the create door retired too
    // (#38174), so the host answers its own 404, and a catch-all adapter
    // answers its enveloped 404. The anonymous floor above still runs first, as for every
    // path of this domain. ⛔ Do not re-add a branch that answers this path —
    // not even a 410: the retirement's contract is "no GET lives here", the
    // same answer as a path where one was never registered.
    //
    // [#7900 AUDIT — the surviving definition reads stay authenticated-only,
    // with a reason] `GET /:name`, `GET /actions`, `GET /connectors` and
    // `GET /_status` serve FLOW-DEFINITION and REGISTRY data: definitions, the
    // deployment's action/connector catalogs, per-flow enabled/bound state.
    // None of it is `sys_automation_run`-class data — no run, no trigger
    // record, no variable snapshot — so the grant the ruling names says
    // nothing about it, and requiring it here would not be convergence but a
    // SECOND policy invented for a different data class, which is precisely
    // what the ruling forbids. Flow definitions are metadata and are governed
    // on the metadata plane (`/meta`, ADR-0106); if their read posture should
    // narrow, that is a metadata-plane decision and belongs to its own card.
    //
    // [#20552] What that audit did not weigh is CREDENTIAL material inside a
    // definition: an `api` flow's start node carries its inbound hook's HMAC
    // secret, and `GET /:name` served it to every authenticated caller. Who
    // may read a definition is unchanged; what a definition read SERVES is
    // not — every exit here answers `servedFlowDefinition(…)`, the metadata
    // plane's own `flow` redaction, so the secret is withheld on both planes.

    // [#38174, ruling 7234518908 (Q-g C)] `POST /` — the create door — is
    // RETIRED. A new flow is created through the metadata door, in a package:
    // `PUT /api/v1/meta/flow/NAME?package=PKG`, which registers and arms it in
    // the same boot and judges the same refusals (the notify-channel one
    // included, `flow-notify-channel-unregistered`). The kernel refuses a
    // package-less create on every door (ADR-0070 D1), and this door holds no
    // package. Like the flow list before it, no branch answers this path:
    // `POST /` reaches the `handled: false` exit, and the transport gives its
    // own unmatched answer. ⛔ Do not re-add a branch here, not even a 410.

    // GET /actions → list registered action descriptors (ADR-0018).
    // MUST precede the `/:name → getFlow` catch-all below, otherwise a
    // flow lookup for a flow literally named "actions" would shadow it.
    // Backs the designer palette + flow validation; the registry is open
    // and marketplace-extensible (built-in + plugin-contributed actions).
    if (parts[0] === 'actions' && parts.length === 1 && m === 'GET') {
        // [#7360] The three filters below used to compare the RAW query value
        // against a string field. A repeated parameter arrives as an ARRAY from
        // every query parser these routes run behind, and an array is never
        // `===` any string and never a member of `paradigms[]` — so
        // `?source=builtin&source=plugin` (a caller widening its filter, or a UI
        // serialising a multi-select the obvious way) answered **200 with zero
        // descriptors**, which the designer palette reads as "this deployment
        // registers no actions". That is a different sentence from "no actions
        // matched", and nothing in the response distinguishes them. Same for a
        // structured `?category[$ne]=x`.
        //
        // Parsed AHEAD of the capability probe below on purpose: a malformed
        // query is malformed whichever automation service this deployment
        // mounts, and a 400 that appears only where `getActionDescriptors` is
        // implemented would be a contract that varies by deployment.
        const paradigm = parseStringParam('paradigm', query?.paradigm);
        const source = parseStringParam('source', query?.source);
        const category = parseStringParam('category', query?.category);
        if (typeof automationService.getActionDescriptors === 'function') {
            let actions = automationService.getActionDescriptors() ?? [];
            // Optional filters mirror descriptor fields. The falsy gate is the
            // one these always had: an absent or empty spelling means "no
            // filter", and every other string — including one naming no live
            // paradigm/source/category — still filters to a legitimate empty
            // list exactly as before. Only a non-string is refused.
            if (paradigm) {
                actions = actions.filter((a: any) => Array.isArray(a?.paradigms) && a.paradigms.includes(paradigm));
            }
            if (source) {
                actions = actions.filter((a: any) => a?.source === source);
            }
            if (category) {
                actions = actions.filter((a: any) => a?.category === category);
            }
            return { handled: true, response: deps.success({ actions, total: actions.length }) };
        }
        // Service present but does not implement the optional method:
        // report an empty (but valid) registry rather than a 404.
        return { handled: true, response: deps.success({ actions: [], total: 0 }) };
    }

    // GET /connectors → list registered connector descriptors (ADR-0022).
    // Like /actions, MUST precede the `/:name → getFlow` catch-all so a flow
    // named "connectors" cannot shadow it. Backs the designer's
    // `connector_action` connector/action/input pickers; the registry is
    // empty in baseline and populated by connector plugins (e.g.
    // @objectstack/connector-rest, @objectstack/connector-slack).
    // [#27237] The connector credential door — GET the references, PUT or
    // DELETE one. Ahead of `/:name` for the reason `/connectors` is.
    if (isConnectorCredentialDoor(parts, m)) {
        return respondToConnectorCredentialDoor(deps, automationService, parts, m, body, context, query);
    }
    // ADR-0143 D5 — the connector connection door, ahead of `/:name` for the
    // reason `/connectors` is.
    if (isConnectorConnectionDoor(parts, m)) {
        return respondToConnectorConnectionDoor(deps, automationService, parts, m, body, context, query, connectorPackage);
    }

    if (parts[0] === 'connectors' && parts.length === 1 && m === 'GET') {
        // [#7360] The `/actions` note above applies verbatim to this filter:
        // `?type=rest&type=slack` arrived as an array, matched no connector,
        // and answered 200 with an empty registry to a picker that cannot tell
        // that from "no connector plugins are installed". Parsed ahead of the
        // capability probe for the same reason as `/actions`.
        const type = parseStringParam('type', query?.type);
        // [#4127] The method is declared on IAutomationService now, so the
        // `?type=` filter reads `ConnectorDescriptor['type']` instead of
        // re-typing each element as `any` — a filter on a field the contract
        // did not know existed was a typo away from silently matching nothing.
        const svc = automationService as Pick<IAutomationService, 'getConnectorDescriptors'>;
        if (typeof svc.getConnectorDescriptors === 'function') {
            let connectors = svc.getConnectorDescriptors() ?? [];
            // Optional filter mirrors the descriptor's connector type.
            if (type) {
                connectors = connectors.filter((c) => c?.type === type);
            }
            return { handled: true, response: deps.success({ connectors, total: connectors.length }) };
        }
        // Service present but does not implement the optional method:
        // report an empty (but valid) registry rather than a 404.
        return { handled: true, response: deps.success({ connectors: [], total: 0 }) };
    }

    // GET /_status → runtime enable/bound state for every flow (backs the
    // Studio's Automations status badges: persisted `status` is metadata, but
    // whether a flow is actually enabled + bound to its trigger is engine
    // state). Underscore-prefixed so no flow name can shadow it; MUST precede
    // the `/:name → getFlow` catch-all.
    if (parts[0] === '_status' && parts.length === 1 && m === 'GET') {
        // [#4127] Was an inline cast re-declaring the shape as
        // `{ name, enabled, bound }` — a third copy of it (engine, here,
        // caller), and a narrower one than the engine actually returns: it
        // omitted `status` / `triggerType` / `object`, the three fields the
        // Studio badge needs to say WHY a flow is unbound. Reads the contract
        // now, so there is one shape.
        const svc = automationService as Pick<IAutomationService, 'getFlowRuntimeStates' | 'getScheduledWorkState'>;
        if (typeof svc.getFlowRuntimeStates === 'function') {
            const flows = svc.getFlowRuntimeStates();
            // Whether anything runs on a schedule here at all: no row says it
            // where no time-triggered flow is registered.
            const scheduledWork = svc.getScheduledWorkState?.();
            return { handled: true, response: deps.success({ flows, total: flows.length, ...(scheduledWork ? { scheduledWork } : {}) }) };
        }
        // Service present but older / does not implement the method.
        return { handled: true, response: deps.success({ flows: [], total: 0 }) };
    }

    // [#35928] POST /_record-starts → which flows a proposed update of one
    // record would start (`listRecordUpdateStarts`). Underscore-prefixed so no
    // flow name can shadow it; ahead of the `/:name` arms for that reason.
    if (parts[0] === RECORD_UPDATE_STARTS_SEGMENT && parts.length === 1 && m === 'POST') {
        return respondToRecordUpdateStarts(deps, automationService, body, query, context);
    }

    // [ADR-0153 D4] POST /_sync-purge → remove one mapping's synced rows.
    if (isSyncPurgeDoor(parts, m)) return respondToSyncPurge(deps, automationService, body, query, context);

    // [ADR-0153 D7] POST /_sync-run → start one pull job now.
    if (isSyncRunDoor(parts, m)) {
        return respondToSyncRun(deps, automationService, body, query, context, {
            listJobs: async () => {
                const protocol = await deps.resolveService(context, 'protocol', context.environmentId);
                const read = await protocol?.getMetaItemsForExecution?.({ type: 'job' });
                return (Array.isArray(read) ? read : read?.items) ?? [];
            },
            ql: await deps.getObjectQL?.(context),
            logger: deps.logger ?? console,
        });
    }

    // POST /_source-trial → read a connector source once, before a mapping is saved.
    if (isSourceTrialDoor(parts, m)) return respondToSourceTrial(deps, automationService, body, query, context);

    // Routes with :name
    if (parts.length >= 1) {
        const name = parts[0];

        // POST /:name/trigger → execute. Body translation and identity
        // forwarding live in `buildAutomationContext` (#4127), shared with the
        // legacy `POST /trigger/:name` above so the two routes cannot drift.
        if (parts[1] === 'trigger' && m === 'POST') {
            if (typeof automationService.execute === 'function') {
                return respondToFlowTrigger(deps, automationService, name, body, context, addressRegistry);
            }
        }

        // POST /:name/toggle → toggleFlow
        if (parts[1] === 'toggle' && m === 'POST') {
            if (typeof automationService.toggleFlow === 'function') {
                // [#3899] The old read was `body?.enabled ?? true` on an
                // otherwise-unchecked body, so `{"enable": false}` — one letter
                // off — ENABLED the flow and answered 200 `{enabled: true}`;
                // `{"enabled": "false"}` (a string) toggled on too. The caller
                // trying to switch a flow OFF is exactly the caller this must
                // not silently invert. Contract: `{ enabled: boolean }`, the
                // key required — `ToggleFlowRequestSchema` (spec
                // `api/automation-api.zod.ts`) declares no `.optional()`, and
                // the SDK and Console always send it. An empty or absent body
                // used to read as "enable", so a malformed call switched a
                // flow an admin had turned off back ON and wrote its ledger
                // row; it is refused like the wrong-type arm, with the
                // catalog member `required` on `enabled`.
                const toggleBody = body ?? {};
                if (typeof toggleBody !== 'object' || Array.isArray(toggleBody)) {
                    throw validationFailure('Invalid toggle body — expected { enabled: boolean }', [
                        { field: '(body)', code: 'invalid_type', message: 'expected an object' },
                    ]);
                }
                const unknownKeys = Object.keys(toggleBody).filter((k) => k !== 'enabled');
                if (unknownKeys.length > 0) {
                    throw validationFailure(
                        `Unknown key${unknownKeys.length > 1 ? 's' : ''} ${unknownKeys.map((k) => `\`${k}\``).join(', ')} — the toggle body is { enabled: boolean }`,
                        // `unknown_field` — the ADR-0114 catalog member for "a
                        // key the target does not declare"; this entry used to
                        // hand-spell Zod's `unrecognized_keys`, a code outside
                        // the closed catalog (#8124).
                        unknownKeys.map((k) => ({ field: k, code: 'unknown_field', message: 'not a toggle field — did you mean `enabled`?' })),
                    );
                }
                if (!('enabled' in toggleBody) || (toggleBody as Record<string, unknown>).enabled === undefined) {
                    throw validationFailure('`enabled` is required — send { "enabled": true } to switch the flow on, { "enabled": false } to switch it off', [
                        { field: 'enabled', code: 'required', message: 'expected a boolean' },
                    ]);
                }
                if (typeof (toggleBody as Record<string, unknown>).enabled !== 'boolean') {
                    throw validationFailure(toggleEnabledTypeMessage((toggleBody as Record<string, unknown>).enabled), [
                        { field: 'enabled', code: 'invalid_type', message: 'expected a boolean' },
                    ]);
                }
                const enabled = (toggleBody as { enabled: boolean }).enabled;
                // [#7535] The unknown-FLOW arm, brought up to the standard the
                // body arm above already meets. `toggleFlow` on a name the
                // registry does not hold throws a plain `Error` ("Flow '<name>'
                // not found", service-automation's engine) carrying no
                // `.status`, so both dispatcher catches fell back to **500
                // INTERNAL_ERROR** for what is purely a caller mistake. That
                // tells every client the opposite of the truth: 5xx reads as
                // "the server broke, retry", so a typo'd flow name had
                // retry-on-5xx callers hammering a request that can never
                // succeed. 404 says "your request was wrong" — and names which
                // flow was wrong, the way the body rejection names the key.
                //
                // Answered HERE rather than by teaching a generic catch to
                // recognise that message: which HTTP status a plain domain
                // error means is the serving boundary's decision (see
                // ../validation-failure.ts), and this is the SAME existence
                // probe `GET /:name` uses below, so the two routes cannot
                // disagree about which flows exist.
                //
                // Deliberately AFTER the body checks: a malformed body is still
                // refused without the registry being consulted at all, so
                // #3899's "nothing reaches the service until the body is legal"
                // holds unchanged.
                //
                // `getFlow` is optional on `IAutomationService`; an
                // implementation that omits it cannot be asked whether the flow
                // exists, so the toggle proceeds as before rather than this
                // inventing an answer.
                if (typeof automationService.getFlow === 'function') {
                    const existing = await automationService.getFlow(name);
                    if (!existing) {
                        return { handled: true, response: deps.error(`Flow '${name}' not found`, 404) };
                    }
                }
                // [#26474] Who asked, so the ledger row and its audit row name
                // them. The id only: this door has already judged the caller.
                await automationService.toggleFlow(name, enabled, activationCaller(context));
                // [ADR-0126 §7.2] The answer is the engine's state read back,
                // never the request echoed: the switch moves only the ledger
                // bit, and the flow's `status` is a second dimension it does
                // not move, so "the write landed" and "the flow is on" are two
                // facts. Read through `getFlowRuntimeStates`, the one reading
                // `GET /_status` serves, so the two doors cannot disagree.
                //
                // [ADR-0150 D4] The row read is the SWITCHED flow's. A name
                // two packages hold reaches here too: by its address, or bare
                // with one served holder left, through `flowSlotView`, whose
                // `toggleFlow` switches one slot while the engine reads one
                // row per slot under the bare name. Each row carries its
                // slot's `packageId`, so a door serving a slot reads the row
                // of `(flowSlotPackage, name)`, ⛔ never a row picked by name
                // alone (it may be the other holder's). That is also what
                // keeps the answer true when the slot is republished
                // `obsolete` while the switch awaits its durable write: the
                // row then reads off, and so does the answer. A bare door
                // reads the name's one row.
                //
                // The request is echoed, the legacy answer, only where the
                // reading cannot name the switched flow: a service that does
                // not implement the read, a read that holds no row of it, or,
                // on a door serving no slot, two or more rows of the name. The
                // composed runtime never reaches that last case: the bare
                // `toggleFlow` refuses a name two packages hold, and such a
                // name reaches this door through a slot.
                const svc = automationService as Pick<IAutomationService, 'getFlowRuntimeStates'>;
                const rows = typeof svc.getFlowRuntimeStates === 'function'
                    ? svc.getFlowRuntimeStates().filter((s) => s.name === name
                        && (flowSlotPackage === undefined || s.packageId === flowSlotPackage))
                    : [];
                const state = rows.length === 1 ? rows[0] : undefined;
                return { handled: true, response: deps.success({ name, enabled: state ? state.enabled : enabled }) };
            }
        }

        // POST /:name/clone → clone the whole definition under a new machine
        // name (ADR-0126 §7.1). The copy itself, the fields it mutates, the
        // keys it must not carry forward and the notice it returns all live in
        // `../flow-clone.ts` — see that module's header for the ADR and for
        // commit 5cb62d88b, the measurement that decides the copy's SHAPE.
        //
        // Built out of `getFlow` + `registerFlow`, not a new contract method:
        // `IAutomationService` lives in `packages/spec`, and this door needs
        // nothing the contract does not already offer. The clone therefore goes
        // through the engine's own registration path, so it is canonicalized
        // and validated exactly as a create is (`registerFlow` →
        // `canonicalizeStoredFlow` + `validateNodeConfigKeys` +
        // `validateFlowExpressions`) rather than by a second policy that agrees
        // with the first only until one of them moves.
        if (parts[1] === 'clone' && m === 'POST') {
            if (typeof automationService.registerFlow === 'function' && typeof automationService.getFlow === 'function') {
                // BODY FIRST, registry second — #3899's guarantee on this
                // domain is that nothing reaches the service until the body is
                // legal, and the toggle arm above keeps it the same way.
                const cloneBody = body ?? {};
                if (typeof cloneBody !== 'object' || Array.isArray(cloneBody)) {
                    throw validationFailure('Invalid clone body — expected { name: string, label: string }', [
                        { field: '(body)', code: 'invalid_type', message: 'expected an object' },
                    ]);
                }
                // [#28149] The closed member set is the declaration's
                // (`CloneFlowRequestSchema`, `@objectstack/spec/api`), read off
                // it rather than re-listed, so the door and the contract cannot
                // disagree about which keys a clone reads.
                const declaredKeys = new Set(Object.keys(CloneFlowRequestSchema.shape));
                const unknownKeys = Object.keys(cloneBody).filter((k) => !declaredKeys.has(k));
                if (unknownKeys.length > 0) {
                    throw validationFailure(
                        `Unknown key${unknownKeys.length > 1 ? 's' : ''} ${unknownKeys.map((k) => `\`${k}\``).join(', ')} — the clone body is { name: string, label: string, package?: string }`,
                        // `unknown_field` — the ADR-0114 catalog member for "a
                        // key the target does not declare" (#8124).
                        unknownKeys.map((k) => ({ field: k, code: 'unknown_field', message: 'not a clone field — the clone body is { name, label, package? }' })),
                    );
                }
                // The NEW MACHINE NAME IS MANDATORY (ADR-0126 §7.1, commit e170b0ae5's
                // shape exactly). Refused here rather than defaulted, because
                // every default a clone could pick is either the source's own
                // name — the same-name clone the ADR bans outright — or a name
                // this door invented on the admin's behalf and would then have
                // to keep inventing consistently forever.
                const targetName = (cloneBody as { name?: unknown }).name;
                if (typeof targetName !== 'string' || targetName.trim() === '') {
                    throw validationFailure(
                        'A clone requires a new machine name — `name` is mandatory (ADR-0126 §7.1). '
                        + 'The clone is a sibling flow, not a revision of the one it was copied from.',
                        [{ field: 'name', code: targetName === undefined ? 'required' : 'invalid_type', message: 'expected a non-empty string' }],
                    );
                }
                // `label` is mandatory too, mirroring the permission-set clone
                // this action is shaped on (`sys-permission-set.object.ts`:
                // both `label` and `name` are `required: true`). ADR-0126 §7.1
                // lists `label` among the three fields a clone mutates, and a
                // clone that silently kept the source's display name would put
                // two identically-labelled flows on the packaged-automation
                // page (§7.4) with nothing to tell them apart.
                const targetLabel = (cloneBody as { label?: unknown }).label;
                if (typeof targetLabel !== 'string' || targetLabel.trim() === '') {
                    throw validationFailure(
                        'A clone requires a new display name — `label` is mandatory. '
                        + 'Two flows sharing one label are indistinguishable on the automation surface.',
                        [{ field: 'label', code: targetLabel === undefined ? 'required' : 'invalid_type', message: 'expected a non-empty string' }],
                    );
                }
                // [#28149, ADR-0146 D4] `package` is optional — the package the
                // copy lands in — and, when sent, a non-empty string: a blank or
                // a non-string is refused here rather than read as "omitted",
                // so a caller who meant to name a target never has the copy
                // land somewhere it did not name.
                const requestedPackage = (cloneBody as { package?: unknown }).package;
                if (requestedPackage !== undefined && (typeof requestedPackage !== 'string' || requestedPackage.trim() === '')) {
                    throw validationFailure(
                        'The clone\'s `package` names the package the copy lands in, and must be a non-empty package id '
                        + 'when sent. Omit it to land the copy in the source\'s paired customization package.',
                        [{ field: 'package', code: 'invalid_type', message: 'expected a non-empty string' }],
                    );
                }

                // The SOURCE must exist — the same existence probe `GET /:name`
                // and the toggle arm use, so the three routes cannot disagree
                // about which flows exist. 404, not 500: a typo'd source name
                // is a caller mistake (#7535).
                const source = await automationService.getFlow(name);
                if (!source) {
                    return { handled: true, response: deps.error(flowNotFoundMessage(name), FLOW_NOT_FOUND_STATUS) };
                }

                // [#20790] C1 — a source that holds a credential at ANY position
                // (a literal, or one the write-only channel holds) is refused,
                // with the prescription: a copy would share it. See
                // `flowCloneCredentialRefusal`.
                const credentialSource = automationService as FlowCloneCredentialSource;
                const holdings = typeof credentialSource.flowCredentialHoldings === 'function'
                    ? credentialSource.flowCredentialHoldings(name)
                    : literalFlowCredentialHoldings(source);
                const credentialRefusal = flowCloneCredentialRefusal(name, holdings);
                if (credentialRefusal) return { handled: true, response: deps.errorFromThrown(credentialRefusal) };

                // ⛔ SAME-NAME REFUSAL, loudly, naming the sanctioned path.
                // Checked against the engine's read over every holder, as the
                // definition writes' put-back and `DELETE` ask it. This also
                // catches `name === <source>`, which is the case the ADR is
                // actually about — see `flowCloneNameTakenMessage` for why a
                // second definition under one bare name is a silent,
                // order-dependent shadow rather than a storage error.
                // [#34145] Taken is judged by `heldFlowReader`, not on the
                // served read the source probe above uses: a name whose one
                // holder's package is disabled is still taken. A name two
                // packages hold is taken too: its served holder's body, or,
                // when two holders are served, the read's refusal, caught into
                // this door's own taken-name answer as the store's is
                // (`flowWriteRefusal`'s clone arm). The remedy is a NEW name,
                // not a package. The one exception, as on `main` (seat ruling
                // 6911640332, M1 = B): a name two packages hold with BOTH
                // holders disabled is NOT taken here. `getHeldFlow` refuses
                // the shared name, the served fallback `getFlow` answers
                // `null` (no holder is served), and the copy is admitted.
                const readHeld = heldFlowReader(automationService);
                const collision = readHeld === undefined ? null : await cloneTargetHeld(readHeld, targetName);
                if (collision) {
                    return {
                        handled: true,
                        response: deps.error(flowCloneNameTakenMessage(targetName), FLOW_CLONE_NAME_TAKEN_STATUS),
                    };
                }

                // [#28149, ADR-0146 D3/D4] WHERE the copy lands — never without
                // a package (ADR-0070 D5/D6). Judged after every refusal above
                // and before anything is registered, so a refused target leaves
                // no copy behind; the default pair is ENSURED only once the
                // engine has accepted the copy (`target.land`, asked by
                // `registerAndSaveFlow`), so a copy the engine refuses — an
                // illegal name among it — installs no pair [#29016] (see
                // `resolveCloneTarget`).
                const target = await resolveCloneTarget(deps, context, name, requestedPackage, flowSlotPackage);
                if ('refused' in target) return target.refused;

                const clone = cloneFlowDefinition(source, { name: targetName, label: targetLabel });
                // [#20761, ADR-0126 §7.1] The copy is TENANT-AUTHORED, stated by
                // the server: `cloneFlowDefinition` drops the base's whole
                // protection envelope, so the one authoring rule every door
                // asks admits it — and would refuse it, loudly, if the base's
                // provenance ever rode across. Asked before the engine is
                // called, like every other definition write here. The
                // metadata protocol is resolved before anything is registered
                // (by the rule here, and again by `registerAndSaveFlow` below),
                // so a slot that fails to resolve cannot leave a
                // registered-but-unsaved clone behind.
                const authored = await refuseUnauthoredFlowWrite(deps, context, targetName, clone);
                if (authored) return authored;
                // [#20761, ADR-0126 §7.1] …and SAVED as a tenant row. Registered
                // in the engine alone the clone was a process-local fact: the
                // metadata door read its name as absent, and the next boot did
                // not know it, so the copy an administrator made to customize a
                // locked flow vanished at the first restart. [#20862] Through the
                // one persistence path the create and update doors share —
                // `registerAndSaveFlow` — so the three cannot drift. Engine
                // verdicts are answered as a 400 there, not rethrown, which
                // matters most here: a clone the engine refuses must not read as
                // a server fault when the source definition is simply one this
                // deployment can no longer register. [#41942] The copy reaches
                // the engine only once its save succeeded, so a copy the store
                // refuses was never registered under the new name.
                const written = await registerAndSaveFlow(
                    deps, context, automationService as FlowRegistrationService, targetName, clone, 'clone', target.land,
                );
                if ('refused' in written) return written.refused;
                // ⛔ NO ANCESTRY on the way out either (ADR-0126 amendment
                // ruling 2, §9): the response names the flow that was created
                // and says nothing about what it was copied from. There is no
                // `clonedFrom` key here on purpose — a response field is the
                // cheapest place for ancestry to reappear, and a UI that reads
                // one starts displaying a lineage the platform has ruled it
                // does not track.
                // [#20552] The ANSWER is a served definition like any other. A
                // source holding a credential never reaches this line (#20790
                // C1, above), so the clone carries none.
                // [#28149] …and NAMES the package it landed in, so a console
                // opens the copy where it lives (Setup's "Open the clone in
                // Studio"): the package is where the copy is, not where it
                // came from, so it records no lineage.
                // [#29727] `noticeCode` names the notice so a console can show
                // it translated; `notice` stays the English fallback.
                return {
                    handled: true,
                    response: deps.success({
                        flow: servedFlowDefinition(clone, context),
                        packageId: written.packageId,
                        notice: FLOW_CLONE_NOTICE,
                        noticeCode: FLOW_CLONE_NOTICE_CODE,
                    }),
                };
            }
        }

        // POST /:name/runs/:runId/resume → resume a paused run (screen-flow
        // runtime / ADR-0019). Body `{ inputs }` = a screen node's collected
        // values, applied as bare flow variables; `output`/`branchLabel` also
        // forwarded for approval-style resumes, and `screenNodeId` and
        // `screenVisitId` name the screen, and the one showing of it, the
        // answer is for. The outer envelope is a CLOSED
        // set — exactly the keys below — and an unknown top-level key is
        // refused (commit a4331227b); since #9416 so is an accepted key carrying a value
        // of the wrong TYPE, and a body that is not a JSON object at all.
        // Returns the next paused `{ screen }` (multi-screen) or the completed
        // result.
        //
        // The signal is built key-by-key from the JSON body on purpose (#3801):
        // the engine gates a suspension whose node declares
        // `resumeAuthority: 'service'` — an `approval` pause, resumable only via
        // `ApprovalService`, which records the decision and enforces the slate —
        // on a SYMBOL-keyed marker. Assembling the signal field-wise (never
        // spreading the body) keeps that unforgeable even if a caller invents
        // extra keys. Since #5561 a node type that declares NO `resumeAuthority`
        // is gated the same way, so this door is one a descriptor opts into with
        // `'any'` rather than one every pausing node inherits.
        //
        // [#19987] That gate asks WHAT the run is parked on, never WHO is
        // resuming it. The caller gate is the screen read's (#7968 Option B):
        // the run's own starter, or the `sys_automation_run` read grant —
        // `refuseUnrelatedResume`, answering 403 `PERMISSION_DENIED` before the
        // engine is reached.
        //
        // REFUSAL codes come back from the engine and are answered as such
        // rather than a 200 carrying `success: false` (which reads as "your
        // resume ran and the flow failed"):
        //   PERMISSION_DENIED  → 403, the suspension is service-owned (#3801)
        //   INVALID_SIGNAL     → 400, the signal wrote the engine's `$` variable
        //                        namespace (#3853 follow-up), or named a key
        //                        whose name or any dot-separated part of it is
        //                        `__proto__`, `constructor` or `prototype`, or
        //                        named a branch no out-edge of the parked node
        //                        carries while its out-edges carry labels, or
        //                        supplied data or a branch the step does not
        //                        ask for, or an `output` key with too many
        //                        parts or whose place the run already holds
        //   INVALID_SCREEN_INPUT → 400, the bag violates the suspended screen's
        //                        declared field contract — a required field the
        //                        caller was asked for is missing, or an
        //                        undeclared key was sent (#4477)
        //   RUN_NOT_FOUND      → 404, no such suspension — unresumable for good.
        //                        Since #8684 the engine also reports the two
        //                        STALE-suspension exits under this code (the flow
        //                        deregistered, the suspended node edited away):
        //                        same terminal class, same remedy, and the
        //                        engine's message names which one it was
        //   STORE_UNAVAILABLE  → 503, the durable store is unreadable, so
        //                        existence is unknown; the same call is expected
        //                        to work once it recovers (#4420)
        //   RESUME_IN_PROGRESS → 409, a concurrent resume already has this run,
        //                        or the run shows another screen than the one
        //                        `screenNodeId` names, or shows it another
        //                        time than `screenVisitId` names
        //   RESUME_CHILD_PENDING → 409, the run waits on a `map` item whose
        //                        child run is still suspended; the engine's
        //                        message names that child run id to resume
        //                        instead, and nothing moved (#27877)
        // A result with NO code and `success: false` consumed its pause and
        // ran: 400 `FLOW_FAILED` (#8684), whose details carry the engine's
        // own verdict since #15221 — `status: 'stranded'` + `repairable`
        // (`resumeFailureDetails` above) — beside `errorMessage` / `summary`.
        // All are enforced in the ENGINE, at the one place a signal reaches the
        // variable map — deliberately not re-implemented here. Guarding a field
        // at a time in the transport is what let `output` reopen the hole
        // `inputs` had just closed; every transport now inherits one rule.
        if (parts[1] === 'runs' && parts[2] && parts[3] === 'resume' && m === 'POST') {
            if (typeof automationService.resume === 'function') {
                // [#9416] The BODY ITSELF must be a JSON object before its
                // keys mean anything. This read used to normalise anything
                // else to `{}` — a JSON string/number/boolean body, and an
                // EMPTY array (a non-empty one was caught by the key check
                // below, because its indices read as unknown keys) — so those
                // reached the engine as an empty signal and answered 200
                // `success:true` with the submission treated as EMPTY: the
                // failure shape commit a4331227b closed, reached without misspelling anything.
                // `undefined` / `null` stay the legal bodyless resume (an
                // empty submission is legal — a screen whose declared fields
                // are all optional), which is why the normalisation survives
                // for exactly those two.
                const rawBody = body ?? {};
                const RESUME_BODY_KEYS = ['inputs', 'variables', 'output', 'branchLabel', 'screenNodeId', 'screenVisitId'];
                const accepted = RESUME_BODY_KEYS.map((k) => `\`${k}\``).join(', ');
                /**
                 * How the offending value is NAMED back to the caller. Local to
                 * this arm on purpose: it exists to make one refusal message
                 * readable, not to become a shared formatter for a vocabulary
                 * nobody has ruled on.
                 */
                const jsonTypeOf = (v: unknown): string =>
                    v === null ? 'null' : Array.isArray(v) ? 'an array' : `a ${typeof v}`;
                // [#25976] Asked through `objectValueFailure`, the check the
                // trigger and action doors ask of their input too, so the three
                // doors refuse one shape in one way; only the wording names this
                // body's closed key set.
                const bodyFailure = objectValueFailure('(body)', rawBody, `an object with ${accepted}`);
                if (bodyFailure) {
                    throw validationFailure(`Invalid resume body — ${bodyFailure.message}`, [bodyFailure]);
                }
                const b = rawBody as Record<string, unknown>;
                // [commit a4331227b] The outer envelope is a CLOSED SET (maintainer ruling
                // 2026-08-15, Option A): an unknown top-level key is refused,
                // located, naming the offending key(s) AND the accepted set —
                // the closed-parameter-set policy (Route & surface ownership
                // rule 5) applied to a request body, and the declared=enforced
                // treatment #4477 gave the INNER bag, one level up. Until now
                // the assembly below read the keys it knows and silently
                // dropped the rest, so `{"nodeId":"ask","values":{…}}` — no
                // key of which this route reads — was answered 200
                // `success:true` with the submission treated as EMPTY: the run
                // completed and the submitted value never reached the flow. A
                // caller that guesses `values` instead of `inputs` now gets a
                // correction at authoring time instead of silence.
                //
                // The refusal WRAPS #3801's field-by-field signal assembly, it
                // never replaces it with a body spread — the service-authority
                // marker stays unforgeable exactly as before.
                //
                // Deliberately BEFORE the `resume()` call: nothing reaches the
                // engine until the body is legal (#3899, the same ordering the
                // toggle arm above enforces), so this refusal composes AHEAD
                // of every engine verdict — a body that is both malformed and
                // unauthorized answers the envelope 400 and the suspension is
                // never consulted, let alone consumed.
                //
                // Thrown as the duck-typed validation failure both dispatcher
                // error exits map to 400 `VALIDATION_FAILED` + `fields[]`
                // (#3918) — the same wire shape the toggle arm's closed set
                // answers. NOT `FLOW_FAILED` (#8684, a few lines down): the
                // console treats 400 `FLOW_FAILED` as terminal (the engine
                // consumed the suspension and ran — objectui PR #4899), while
                // this refusal leaves the suspension intact and the caller can
                // retry with a corrected body. It sits with `INVALID_SIGNAL` /
                // `INVALID_SCREEN_INPUT` on the retryable side.
                const unknownKeys = Object.keys(b).filter((k) => !RESUME_BODY_KEYS.includes(k));
                if (unknownKeys.length > 0) {
                    throw validationFailure(
                        `Unknown key${unknownKeys.length > 1 ? 's' : ''} ${unknownKeys.map((k) => `\`${k}\``).join(', ')} — the resume body accepts ${accepted}`,
                        unknownKeys.map((k) => ({
                            field: k,
                            code: 'unknown_field',
                            message: `not a resume body key — the resume body accepts ${accepted}`,
                        })),
                    );
                }
                // [#9416] VALUE SHAPES — the same silent-drop family commit a4331227b closed,
                // one axis over: a key that IS accepted, carrying a value the
                // engine contract excludes. The assembly below used to
                // type-guard each key and skip what failed the guard, so
                // `{"inputs":"a string"}` / `{"output":42}` /
                // `{"branchLabel":7}` passed the closed KEY set, lost their
                // value, and answered 200 `success:true` on an EMPTY
                // submission — the caller told its screen input landed when
                // nothing did. Ruled Option A (maintainer, on this card): 400,
                // located, naming the key and the expected type, inheriting
                // the ruling commit a4331227b landed together with its reason plus #3899's toggle
                // arm (a truthy non-boolean `enabled` is refused there, never
                // coerced or dropped).
                //
                // ⛔ NOT Option B (forward the raw value, let the engine
                // judge): `ResumeSignal` types `variables`/`output` as
                // `Record<string, unknown>` and `branchLabel` as `string`, so
                // forwarding hands a service a shape its own contract excludes
                // — an array included, which the old `typeof === 'object'`
                // guard passed through.
                //
                // A key whose value is `undefined` counts as ABSENT rather than
                // mis-shaped, deliberately: `JSON.stringify` drops such a key,
                // so no HTTP caller can produce one, and the in-process
                // spelling `{ inputs: maybeUndefined }` means "no inputs". An
                // explicit `null` IS refused — JSON can express it, and it is
                // the value that used to be dropped most quietly of all.
                //
                // Ordering: after the unknown-key refusal, so a body that is
                // both misspelled and mis-shaped still reports the misspelling
                // commit a4331227b pinned; before `resume()`, so nothing reaches the
                // engine until the body is legal and the suspension stays
                // intact for a corrected retry.
                //
                // The object-valued keys go through `objectValueFailure`, the
                // one check the trigger door's `params` asks too (#25821).
                const valueFailures: Array<{ field: string; code: 'invalid_type' | 'invalid_value'; message: string }> = [];
                for (const key of ['inputs', 'variables', 'output']) {
                    const failure = objectValueFailure(key, b[key]);
                    if (failure) valueFailures.push(failure);
                }
                if (b.branchLabel !== undefined && typeof b.branchLabel !== 'string') {
                    valueFailures.push({
                        field: 'branchLabel',
                        code: 'invalid_type',
                        message: `expected a string (the out-edge label to follow), received ${jsonTypeOf(b.branchLabel)}`,
                    });
                }
                // An id that names no screen is refused, never read as "none
                // named": that would take the answer at whichever screen the
                // run shows, which is what the caller sent it to prevent.
                for (const [field, member] of [['screenNodeId', 'nodeId'], ['screenVisitId', 'visitId']] as const) {
                    const value = b[field];
                    const expected = `expected the id of the screen this answers (the \`${member}\` of the \`screen\` the run `
                        + 'was answered with), received';
                    if (value === '') {
                        valueFailures.push({ field, code: 'invalid_value', message: `${expected} an empty string` });
                    } else if (value !== undefined && typeof value !== 'string') {
                        valueFailures.push({ field, code: 'invalid_type', message: `${expected} ${jsonTypeOf(value)}` });
                    }
                }
                if (valueFailures.length > 0) {
                    throw validationFailure(
                        `Invalid resume body — ${valueFailures.map((f) => `\`${f.field}\` ${f.message}`).join('; ')}`,
                        valueFailures,
                    );
                }
                // [#24546] BOTH SPELLINGS OF ONE SUBMISSION — the same
                // silent-drop family commit a4331227b and #9416 closed, on the
                // one pair of accepted keys that name the same thing.
                // `variables` is an accepted alias of `inputs`, and the
                // assembly below reads `b.inputs ?? b.variables`, so a body
                // carrying both used to answer 200 `success:true` with the
                // `variables` bag never read — even when that bag held a
                // field the screen does not declare, which sent alone is
                // refused 400 `INVALID_SCREEN_INPUT`. Refused, not resolved by
                // a precedence rule: a precedence would keep a second
                // spelling that means something different only in
                // combination, which is the silence this arm exists to end.
                // The refusal names both keys and the one to keep; a body
                // carrying either key alone is unaffected.
                //
                // Same reading of "present" as the value-shape check above —
                // `undefined` is absent — so the in-process spelling
                // `{ inputs, variables: maybeUndefined }` is not a conflict.
                // Ordering: after the unknown-key and value-shape refusals,
                // whose messages are unchanged for every body, and before
                // `resume()`, so the suspension stays intact for the retry.
                if (b.inputs !== undefined && b.variables !== undefined) {
                    throw validationFailure(
                        'Invalid resume body — `inputs` and `variables` were both sent; `variables` is an alias of '
                            + '`inputs` (the screen submission), so send `inputs` alone',
                        [
                            {
                                field: 'inputs',
                                code: 'invalid_value',
                                message: 'sent together with `variables`, its alias — send `inputs` alone',
                            },
                            {
                                field: 'variables',
                                code: 'invalid_value',
                                message: 'an alias of `inputs`, sent together with it — send `inputs` alone',
                            },
                        ],
                    );
                }
                // #3801's field-by-field assembly, unchanged in substance: the
                // body is never spread, so the symbol-keyed service-authority
                // marker stays unforgeable. Every surviving value is now known
                // to match the contract, so presence is the only test left —
                // and at most one of `inputs` / `variables` is present (the
                // refusal just above), so the alias read drops nothing.
                const inputs = (b.inputs ?? b.variables);
                const signal: any = {};
                // A timed wait goes on before its time for an operator alone:
                // this door's own operator override, asked by the engine only there.
                signal[RESUME_OPERATOR_ADMISSION] = () => isPausedRunOperator(deps, context, automationService, parts[2]);
                if (inputs !== undefined) signal.variables = inputs;
                if (b.output !== undefined) signal.output = b.output;
                if (b.branchLabel !== undefined) signal.branchLabel = b.branchLabel;
                if (b.screenNodeId !== undefined) signal.screenNodeId = b.screenNodeId;
                if (b.screenVisitId !== undefined) signal.screenVisitId = b.screenVisitId;
                // [#19987] WHO is resuming: the run's own starter, or the
                // `sys_automation_run` read grant as the operator override —
                // the screen read's question, asked through the same
                // predicate. After the body checks (every 400 above is
                // unchanged for every caller) and immediately before the
                // engine, so a refused resume consumes nothing. Why it fails
                // closed on a run it cannot resolve, and why it never refuses a
                // caller the suspended node itself names: `refuseUnrelatedResume`.
                const unrelated = await refuseUnrelatedResume(deps, context, automationService, parts[2]);
                if (unrelated) return unrelated;
                // [#25820] The path's flow must own the run. Checked here — after
                // the gates, immediately before the engine — so a mismatch is
                // answered as the engine answers a run it holds no suspension
                // for, through the same table, and the run stays parked.
                if (await runIsOutsideFlow(automationService, name, parts[2])) {
                    return resumeOfUnknownRun(deps, automationService, parts[2]);
                }
                // [#43185] The record ids the submission answers the paused
                // screen with, read in the caller's own scope, as the start
                // doors read an action's: one the caller cannot read is their
                // `404 RECORD_NOT_FOUND`. Last before the engine, so the run
                // stays parked. A service that serves no screen declares none;
                // a store that cannot answer which screen it is refuses `503`,
                // as the gate above does when the store is down already.
                // An answer that names another screen, or showing, than the run's is not
                // read against that one: the engine refuses it as moved on.
                if (inputs !== undefined && typeof automationService.getSuspendedScreen === 'function') {
                    try {
                        const screen = await (automationService as StrictScreenRead).getSuspendedScreen(parts[2], { strict: true });
                        if ((signal.screenNodeId === undefined || signal.screenNodeId === screen?.nodeId)
                            && (signal.screenVisitId === undefined || signal.screenVisitId === screen?.visitId)) {
                            await refuseUnreadableScreenInput(
                                screen,
                                signal.variables,
                                context?.executionContext,
                                (object, id) => callData(deps, context, 'get', { object, id }, context?.dataDriver, context?.environmentId, context?.executionContext),
                            );
                        }
                    } catch (err) {
                        return { handled: true, response: deps.errorFromThrown(err, 500) };
                    }
                }
                // The record ids the caller supplies are judged in its own scope
                // by the function the start door asks, at the step the engine
                // resumes and before it consumes anything; a refusal is thrown
                // to this handler's error exit, the start door's envelope.
                const result = await automationService.resume(parts[2], withSuppliedRecordAdmission(signal, {
                    automation: automationService,
                    registry: async () => addressRegistry,
                    executionContext: context?.executionContext,
                    readRecord: (object, id) =>
                        callData(deps, context, 'get', { object, id }, context?.dataDriver, context?.environmentId, context?.executionContext),
                }));
                // [#15705] The engine's answer is classified by
                // `classifyResumeResult`, the one table this door shares with
                // the MCP `resume_run` tool (`./mcp.ts`), so the two doors
                // cannot answer one engine result two ways. Every row, and why
                // it answers what it answers, is documented there.
                const refusal = await classifyResumeResult(deps, automationService, parts[2], result);
                if (refusal) {
                    return { handled: true, response: deps.error(refusal.message, refusal.status, refusal.details, refusal.extra) };
                }
                return { handled: true, response: deps.success(result) };
            }
            return catalogNotImplemented(deps, context, 'automation_resume_unsupported');
        }

        // POST /:name/runs/:runId/cancel → cancel a suspended run (ADR-0044).
        //
        // [#13953] The FIRST of the two operator run-lifecycle doors the
        // maintainer ruled (2026-09-05, option A). Both verbs existed on the
        // engine with no way for an operator to reach them: no REST route, no
        // CLI command, and — until #16563 — not on `IAutomationService` either.
        //
        // ⚑ Gated ABOVE, on the platform-operator rung and nothing else
        // (`refuseUngrantedRunLifecycleWrite`). The arm repeats the same
        // `isRunLifecycleWrite` predicate the gate fired on, `parts[0] !==
        // 'trigger'` included, so route and gate cannot drift.
        //
        // Body: the closed `{ reason? }` envelope. `reason` is the operator's
        // own words and is relayed VERBATIM — the engine lands it on the
        // terminal `cancelled` log's `error`, and the contract calls it "why,
        // in the operator's words", so this door does not decorate it with the
        // caller's identity or anything else. ⚠️ Stated rather than hidden:
        // `cancelRun` has no `requestedBy` slot (the repair verb does), so what
        // the terminal record carries about WHO cancelled is whatever the
        // operator wrote. Inventing a slot for it here would be a second name
        // for a contract parameter that does not exist.
        //
        // ⛔ NO ONCE-ONLY SIDE EFFECT IS KEYED OFF THE RETURN VALUE, and that
        // is a ruling this arm implements rather than a habit. The engine has
        // no cancel-side compare-and-set: `cancelRun` does a
        // `loadSuspendedRunStrict` then an unconditional delete-by-id, and only
        // `resume` passes the `claimAdvance` compare-and-set through
        // `forgetSuspendedRun`. So two cancels of one run overlapping in time
        // each read the row, each delete, each record the terminal log, and
        // EACH RETURN `true` — the contract now says so in terms ("a caller may
        // not read `true` as sole authorship, nor use it as an idempotency
        // token for a once-only side effect"). Whether the engine should grow
        // the CAS is open and deliberately not decided here (#13953 dispatch
        // ruling ①: an independent behaviour change that would also force
        // rewriting the contract sentence #16563 just landed). ⇒ This arm
        // calls the verb and answers; it fires no notification, writes no audit
        // entry and announces no kernel event. A door that did any of those on
        // `true` would fire them twice. Pinned in
        // `automation-run-lifecycle-door.test.ts`.
        //
        // The answer is a 200 either way, because `false` is idempotent success
        // per the contract — but it is NEVER a bare success. ⚠️ `false` is
        // TWO conditions the caller cannot tell apart: "no suspended run under
        // this id" (already terminal, or unknown) and "the durable store could
        // not be READ, so the run may still be parked". Nothing above the
        // engine can distinguish them — the engine reports the second at
        // `error` for exactly that reason — so the door SAYS SO in the
        // response rather than letting `cancelled: false` read as a clean
        // no-op. #13909's posture, applied to the one verb that can hide a
        // condition inside a success: ⛔ never a door that returns success
        // while hiding the condition.
        if (isRunLifecycleWrite(parts, m) && parts[3] === RUN_CANCEL_SEGMENT) {
            if (typeof automationService.cancelRun !== 'function') {
                return catalogNotImplemented(deps, context, RUN_CANCEL_UNSUPPORTED_KEY);
            }
            const bodyRefusal = refuseInvalidRunLifecycleBody(deps, body, 'cancel');
            if (bodyRefusal) return bodyRefusal;
            const reason = (body as { reason?: string } | undefined | null)?.reason;
            // [#25820] Another flow's run is answered as no suspended run under
            // this id — the `false` this verb's contract returns for one — and
            // the verb is never called, so it stays parked.
            const cancelled = await runIsOutsideFlow(automationService, name, parts[2])
                ? false
                : await automationService.cancelRun(parts[2], reason);
            return {
                handled: true,
                response: deps.success({
                    runId: parts[2],
                    cancelled,
                    notice: cancelled ? RUN_CANCEL_TRUE_NOTICE : RUN_CANCEL_FALSE_NOTICE,
                }),
            };
        }

        // POST /:name/runs/:runId/restore-suspension → put back the suspension
        // a failed resume consumed (#13909).
        //
        // [#13953] The SECOND operator door. This is the verb that re-arms a
        // run the platform recorded as TERMINALLY FAILED, which is why the card
        // says "who may do this" is a real question and not the same answer as
        // "who may resume" — see the gate above for the answer and why it is
        // required unconditionally.
        //
        // ⭐ `requestedBy` comes from the AUTHENTICATED CALLER, never from the
        // body. The implementation's trace records who asked and why (and
        // writes `not recorded` when `requestedBy` is absent), and that record
        // is the whole reason the optional parameters are on the signature
        // rather than the ruling's `restoreConsumedSuspension(runId)`
        // shorthand. A wire-settable `requestedBy` would let one operator write
        // another's name into it; the body validator refuses the key by name so
        // a caller who tries gets a loud refusal rather than the silent
        // impression that it took.
        //
        // The result is NOT an `AutomationResult` — it is the narrower
        // structural type the contract declares, and `refusal` on it is
        // `string`, a covariant widening of the engine's closed eight-member
        // union. `restoreRefusalStatus` above is therefore a NON-EXHAUSTIVE
        // switch by construction and answers fail-closed (500) for anything it
        // does not recognise, including a `restored: false` carrying no code at
        // all. ⛔ The vocabulary is not narrowed or extended here — closing it
        // is a spec card.
        //
        // Refusals are answered as refusals (4xx/5xx), never as a 200 carrying
        // `restored: false`, which would read as "your repair ran and the run
        // did not come back". The engine's own one-sentence `reason` is
        // relayed as the message — it is what tells "this run is fine" from
        // "this run is beyond this verb" from "I could not read the store" —
        // and the code itself rides `details.refusal` rather than
        // `details.code`, so `error.code` stays inside the ADR-0112 closed
        // catalog (derived from the status) instead of minting eight
        // unregistered members at a call site.
        if (isRunLifecycleWrite(parts, m) && parts[3] === RUN_RESTORE_SEGMENT) {
            if (typeof automationService.restoreConsumedSuspension !== 'function') {
                return catalogNotImplemented(deps, context, RUN_RESTORE_UNSUPPORTED_KEY);
            }
            const bodyRefusal = refuseInvalidRunLifecycleBody(deps, body, 'restore-suspension');
            if (bodyRefusal) return bodyRefusal;
            const reason = (body as { reason?: string } | undefined | null)?.reason;
            const requestedBy = (context as any)?.executionContext?.userId;
            // [#25820] Another flow's run is answered as a run the engine does
            // not know, and the verb is never called, so nothing is re-armed.
            const result = await runIsOutsideFlow(automationService, name, parts[2])
                ? unknownRestoreTarget(parts[2])
                : await automationService.restoreConsumedSuspension(parts[2], {
                    ...(typeof requestedBy === 'string' && requestedBy ? { requestedBy } : {}),
                    ...(reason !== undefined ? { reason } : {}),
                });
            if (result?.restored === true) {
                // The runId answered is the one this door was ASKED about (the
                // path's `:runId`), for the reason `resumeFailureDetails`
                // documents for its own: it is what the door knows, and
                // echoing a service's own copy of it would relay a
                // disagreement instead of reporting one.
                return {
                    handled: true,
                    response: deps.success({ runId: parts[2], restored: true, reason: result.reason }),
                };
            }
            const status = restoreRefusalStatus(result?.refusal);
            const message = typeof result?.reason === 'string' && result.reason
                ? result.reason
                : RUN_RESTORE_UNCLASSIFIED_MESSAGE;
            return {
                handled: true,
                response: deps.error(message, status, {
                    runId: parts[2],
                    restored: false,
                    // The implementation's own code, relayed for an operator to
                    // act on. ⛔ Deliberately NOT `details.code`: that key is
                    // PROMOTED into `error.code`, which ADR-0112 closes to
                    // `StandardErrorCode` ∪ the registered ledger, and none of
                    // the engine's eight are members. `error.code` is derived
                    // from the status instead.
                    ...(typeof result?.refusal === 'string' ? { refusal: result.refusal } : {}),
                }),
            };
        }

        // GET /:name/runs/:runId/screen → the screen a paused run awaits
        // (refresh-safe re-fetch for the UI flow-runner).
        //
        // [#7968] GATED — the run's own trigger identity, OR the
        // `sys_automation_run` read grant as an operator override. The audit
        // that #7900 left here recorded, correctly, that the grant ALONE is the
        // wrong gate for this route (it would refuse the end user the flow
        // paused for) — and left the door authenticated-only as a result. The
        // residual it named was measured and is real: a `ScreenSpec` carries
        // `defaults` / `defaultValue` resolved against the live flow
        // variables (`builtin/screen-nodes.ts`), so a real screen flow over
        // `{record.email}` / `{record.phone}` answered those values to ANY
        // authenticated caller who knew a run id. The ruling of 2026-08-12
        // closes it on the identity axis instead, keeping the end user in.
        // Reasoning and what stays out of scope (Option A, the per-run
        // `resumeAuthority` read gate): `pausedRunStanding`, the
        // predicate the resume door shares since #19987; this route's
        // ordering: `refuseUnrelatedScreenRead`.
        if (parts[1] === 'runs' && parts[2] && parts[3] === 'screen' && m === 'GET') {
            if (typeof automationService.getSuspendedScreen === 'function') {
                const screen = await automationService.getSuspendedScreen(parts[2]);
                // Deliberately AHEAD of the gate: no screen ⇒ nothing to
                // disclose ⇒ every not-found answer stays exactly what it was,
                // for every caller. See the gate's "order of operations".
                // [#25820] Another flow's run has nothing to disclose here
                // either: the same 404, for every caller, ahead of the gate.
                // An outage answers `null` too, and is no "no pending screen".
                if (!screen || await runIsOutsideFlow(automationService, name, parts[2])) {
                    if (await pausedRunStoreIsDown(automationService, parts[2], deps.logger)) return pausedRunStoreDown(deps);
                    return (screen ? undefined : await readyToContinueAnswer(deps, context, automationService, name, parts[2]))
                        ?? noPendingScreen(deps);
                }
                const refusal = await refuseUnrelatedScreenRead(deps, context, automationService, parts[2]);
                if (refusal) return refusal;
                return { handled: true, response: deps.success({ runId: parts[2], screen }) };
            }
            return catalogNotImplemented(deps, context, 'automation_screen_lookup_unsupported');
        }

        // GET /:name/runs/:runId → getRun
        if (parts[1] === 'runs' && parts[2] && !parts[3] && m === 'GET') {
            if (typeof automationService.getRun === 'function') {
                // [ADR-0093 D8.1] Who reads a run is a member of its
                // organization; anyone else is answered as for an unknown id.
                const run = await (await runReadsFor(deps, context, automationService))?.getRun?.(parts[2]);
                // [#25820] A run of another flow is not found under this one —
                // the same owner rule as `runIsOutsideFlow`, read off the run
                // already in hand: a run naming no flow proves no mismatch.
                const owner = typeof run?.flowName === 'string' && run.flowName ? run.flowName : undefined;
                if (!run || (owner !== undefined && owner !== name)) {
                    return { handled: true, response: deps.error('Execution not found', 404, { code: RUN_NOT_FOUND_CODE }) };
                }
                return { handled: true, response: deps.success(run) };
            }
        }

        // GET /:name/runs → listRunsPage
        if (parts[1] === 'runs' && !parts[2] && m === 'GET') {
            if (typeof automationService.listRunsPage === 'function') {
                // An unknown flow is `404`, never `200 { runs: [] }`: an empty
                // page is the answer for a flow that exists and has not run, and
                // a caller cannot tell the two apart from the body. The SAME
                // registry probe and message the trigger doors answer through
                // (`../flow-dispatch-status.js`), so this door and
                // `POST /:name/trigger` cannot disagree about which flows exist.
                // Asked first, as the trigger door asks it: a query-parameter
                // refusal about a flow that is not there would be the less
                // useful of the two true answers.
                if (await flowIsUnknown(automationService, name)) {
                    return {
                        handled: true,
                        response: deps.error(flowNotFoundMessage(name), FLOW_NOT_FOUND_STATUS),
                    };
                }
                // [#7300] Both options are CHECKED at the point they are read,
                // in the shared query-parameter refusal this route now consumes
                // with `/notifications` (#6928 / PR #7299 — the same defect, one
                // file over). What used to stand here was
                // `{ limit: query.limit ? Number(query.limit) : undefined,
                //    cursor: query.cursor }`:
                //
                //  - `?limit=abc` coerced to `NaN`, which no guard downstream
                //    catches — `AutomationEngine.listRuns` computes
                //    `options?.limit ?? 20` (`??` does not catch NaN), hands NaN
                //    to `store.listHistory(flowName, NaN)`, and ends on
                //    `.slice(0, NaN)`, which is `[]`. The caller was told "this
                //    flow has no runs", with a 200, for a typo in the window.
                //  - `cursor` was forwarded raw into a slot the contract types
                //    `cursor?: string` (`IAutomationService.listRuns`), so a
                //    repeated `?cursor=a&cursor=b` handed an ARRAY to a service
                //    that declared it would receive a string. Today's engine
                //    ignores the option entirely, which is exactly why this is
                //    worth closing at the boundary rather than downstream: the
                //    first implementation that starts honouring cursors must not
                //    be the one that discovers the type was never enforced.
                //
                // [#19543] ⚠️ THAT SECOND BULLET IS NOW HISTORY, AND ITS
                // DECISION IS REVERSED ON PURPOSE. #7300 chose to validate a
                // key rather than decide it, on the reasoning that a future
                // cursor implementation must not be the one to discover the
                // type was unenforced. The maintainer ruling of decision batch
                // #204 item 2 (letter C) decides it instead: there will be no
                // cursor implementation on this door, so `cursor` is a
                // `retiredKey()` tombstone on `ListRunsRequestSchema` and this
                // boundary stops reading it.
                //
                // The wire consequence, stated because it is a REGRESSION in
                // strictness and not a no-op: `?cursor=a&cursor=b` used to
                // answer `400 VALIDATION_FAILED` and now answers `200`, the
                // key ignored like any other unrecognised query name. Nothing
                // is handed a wrong type by that — the option no longer exists
                // to be filled — and this route has never declared a closed
                // query set (Route & surface ownership rule 5), so an
                // unrecognised name has never been refused here on its own
                // account. ⛔ Do not re-add a `cursor` read to restore the
                // 400: the refusal would be validating a key the contract no
                // longer has.
                //
                // `limit` is UNTOUCHED by that retirement and stays fully
                // read — it is this door's real window, bounded below by the
                // schema's own `.min()`/`.max()` a few lines down, forwarded
                // to the service, and spent by the engine as the store's
                // history window. The sibling `/packages` door retired ITS
                // `limit` (#17667) because nothing read it; the two doors
                // looked identical and measured differently.
                //
                // [#8054] `limit`'s RANGE — `ListRunsRequestSchema` has always
                // declared `.min(1).max(100)`, and until now this gate only
                // checked that the value was a whole number at all, never that
                // it fell inside that declared range. `?limit=0` reached the
                // engine as 0, and `store.listHistory(flowName, 0).slice(0, 0)`
                // is `[]` — a confidently wrong "this flow has never run",
                // exactly #7300's shape but from a value that WAS a valid
                // integer. `?limit=101` reached the engine uncapped, so the
                // declared upper bound was decorative.
                //
                // The bounds are READ off `ListRunsRequestSchema.shape.limit`
                // rather than re-listed as `(1, 100)` here — the same
                // discipline `status` already applies via
                // `ExecutionStatus.options` two lines down. Re-listing the
                // literals would make the boundary correct today and silently
                // wrong again the moment the schema's own `.min()`/`.max()`
                // changes; reading them makes declared == enforced true by
                // construction, not by two call sites happening to agree.
                //
                // A value outside the range is refused in the same house shape
                // as everything else in this module — `VALIDATION_FAILED` with
                // an ADR-0114 field code, here `min_value` / `max_value`, the
                // ones the property names already mirror.
                //
                // [#7359] `status` is the THIRD declared parameter, and until
                // now the only one this handler never read. `ListRunsRequestSchema`
                // declares it as `ExecutionStatus.optional()` — the enum itself
                // rather than a copy of its members — so what the wire bounds
                // the filter to is read from that vocabulary rather than
                // restated here. It has NOT always been spelled that way: from
                // the schema's introduction until #7359 that line was an inline
                // `z.enum([...]).optional()` copy of eight members, and #7359
                // replaced the copy with the enum in the same change that made
                // this boundary read the parameter. But `status` had no slot on
                // `IAutomationService.listRuns` and was never built into this
                // object, so `?status=failed` was dropped here, silently, and
                // the caller was answered 200 with EVERY run of the flow capped
                // by `limit`. That is worse than an empty page: a monitoring
                // caller paging for failures reads the first 20 runs of any
                // status and concludes those are the failures. #7300
                // deliberately left the key ignored rather than decide between
                // honouring and retiring it; this card takes the enforce route
                // (ADR-0049), so the declared surface is true.
                //
                // The members come from the spec's own `ExecutionStatus` enum
                // rather than a list copied into this file: the wire schema is
                // built from that same enum, so a future member cannot be
                // accepted by one and refused by the other.
                const limitBounds = ListRunsRequestSchema.shape.limit.unwrap();
                const options = query
                    ? {
                        limit: parseIntegerParam('limit', query.limit, {
                            min: limitBounds.minValue ?? undefined,
                            max: limitBounds.maxValue ?? undefined,
                        }),
                        status: parseEnumParam('status', query.status, ExecutionStatus.options),
                    }
                    : undefined;
                // [ADR-0093 D8.1] Who reads a flow's runs is a member of their
                // organization: the caller's own runs fill the window, and
                // `hasMore` speaks of those. A service that cannot narrow its
                // reads is told so, as one without `listRunsPage` is below.
                const reads = await runReadsFor(deps, context, automationService);
                if (typeof reads?.listRunsPage !== 'function') {
                    return catalogNotImplemented(deps, context, RUN_READS_WITHIN_UNSUPPORTED_KEY);
                }
                const { runs, hasMore } = await reads.listRunsPage(name, options);
                return { handled: true, response: deps.success({ runs, hasMore }) };
            }
            // [#19543] A service that does not implement `listRunsPage` is told
            // so, and ⛔ never answered 200 with an invented `hasMore`. Falling
            // through to the domain's 404 would have been the silent form: the
            // caller cannot tell "this deployment mounts no run listing" from
            // "this flow does not exist", and the door's whole subject is a
            // field that used to be confidently wrong. The 403 run-read gate
            // above runs first and is unaffected — its own note says a
            // 501-vs-403 must not be what tells an ungranted caller whether
            // automation is mounted here.
            return catalogNotImplemented(deps, context, RUNS_LIST_UNSUPPORTED_KEY);
        }

        // GET /:name → getFlow (no sub-path)
        if (parts.length === 1 && m === 'GET') {
            if (typeof automationService.getFlow === 'function') {
                const flow = await automationService.getFlow(name);
                if (!flow) return { handled: true, response: deps.error('Flow not found', 404) };
                // [#20552] Served with its credentials withheld.
                return { handled: true, response: deps.success(servedFlowDefinition(flow, context)) };
            }
        }

        // PUT /:name → updateFlow
        if (parts.length === 1 && m === 'PUT') {
            if (typeof automationService.registerFlow === 'function') {
                // [#3899] Same class as POST /: an unchecked body stored
                // whatever arrived as the flow definition. The name rides the
                // path here, so only the definition's shape needs guarding.
                // (`body.definition ?? body` is a pre-existing two-dialect
                // unwrap — kept as-is, not a new alias.)
                const definition = (body && typeof body === 'object' && !Array.isArray(body))
                    ? ((body as { definition?: unknown }).definition ?? body)
                    : undefined;
                if (!definition || typeof definition !== 'object' || Array.isArray(definition)) {
                    throw validationFailure('Flow definition body required', [
                        { field: '(body)', code: 'invalid_type', message: 'expected a flow definition object' },
                    ]);
                }
                // [#20679, ADR-0126 §2] A packaged flow's base is locked: the
                // metadata protocol's own verdict, asked before anything is
                // read or registered — see `refusePackagedFlowBaseChange`.
                // After the envelope check, as on `/meta` (a missing body is
                // refused before the lock is consulted there too).
                // [#20761] Through the one authoring rule, which reuses that
                // verdict — see `refuseUnauthoredFlowWrite`.
                const locked = await refuseUnauthoredFlowWrite(deps, context, name, definition);
                if (locked) return locked;
                // [#8123] Same class as POST /: the engine's verdict on the
                // definition is served as a 400, not a 500 — reusing the
                // same route-agnostic `flowDefinitionRefusal` helper POST
                // uses above, so the two doors cannot disagree about the
                // class of an identical refusal (#8055 wired POST only).
                // [#12206, Option A] Same as the POST door above: answer the
                // canonicalized parsed flow the engine stored, not the
                // caller's echo. This also closes the old PUT quirk where the
                // echoed `definition` could lack `name` (the name rode the
                // path) — the parsed flow always carries it.
                // [#20552] A body that round-trips the served (projected) form
                // keeps the secret the engine holds; an explicit one replaces it.
                const toRegister = await keepStoredFlowCredentials(automationService, name, definition);
                // [#20862] Registered AND saved as a tenant row, so the update
                // survives a restart instead of losing to the stored
                // definition. [#41942] Judged, saved, then registered: a save
                // the store refuses leaves the definition the engine held
                // untouched — see `registerAndSaveFlow`.
                const written = await registerAndSaveFlow(
                    deps, context, automationService as FlowRegistrationService, name, toRegister, 'definition',
                );
                if ('refused' in written) return written.refused;
                return { handled: true, response: deps.success(servedFlowDefinition(written.registered, context)) };
            }
        }

        // DELETE /:name → deleteFlow
        if (parts.length === 1 && m === 'DELETE') {
            if (typeof automationService.unregisterFlow === 'function') {
                // [#20679, ADR-0126 §2] …and removed only if it is not a
                // packaged base — refused before the engine is asked.
                const locked = await refusePackagedFlowBaseChange(deps, context, name, 'delete');
                if (locked) return locked;
                // [#20862] …and removed from the store as well as the engine,
                // so a flow the create door now saves does not come back at
                // the next boot — see `unregisterAndDeleteFlow`.
                const failed = await unregisterAndDeleteFlow(
                    deps, context, automationService as FlowRemovalService, name,
                );
                if (failed) return failed;
                return { handled: true, response: deps.success({ name, deleted: true }) };
            }
        }
    }

    // [ADR-0150 D5, child G1] A shape this domain serves under another verb
    // answers `405` with the verbs it serves (`automationRouteAllow`), the
    // answer the transport gave before the addressed shapes were mounted with a
    // parameter in every position. RFC 9110 §15.5.6: the `Allow` header rides
    // the hand-rolled response (`deps.error` cannot carry it), the body goes
    // through the one builder, as `/actions`' 405 does.
    {
        const allow = automationRouteAllow(parts);
        if (allow.length > 0 && !allow.includes(m)) {
            return {
                handled: true,
                response: {
                    status: 405,
                    headers: { Allow: allow.join(', ') },
                    body: { success: false, error: buildApiError({ message: 'Method not allowed', httpStatus: 405 }) },
                },
            };
        }
    }
    return { handled: false };
}
