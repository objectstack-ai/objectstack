// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Action-execution subsystem — extracted dispatcher helpers (ADR-0076 D11
 * step ③, PR-8). The shared machinery behind server-registered business
 * actions: declaration collection/resolution, param enforcement
 * (ADR-0104), permission/exposure gates, the engine facade + session shape
 * handlers receive, invocation, and the `callData` protocol/ObjectQL data
 * bridge. Consumed by the `/actions` domain and the MCP bridge (tool
 * invocation path) — extracting it is what turns those two domains into
 * mechanical extractions (PR-9).
 *
 * Depends only on {@link ActionExecutionDeps} — a narrow slice of the
 * domain deps contract. NO env-resolution state (kernel/resolver) lives
 * here; that stays with the route handlers.
 */

import { ACTION_PARAM_BUILTIN_KEYS, validateActionParams, resolveI18nLabel, type ActionSession, type I18nLabel, type ResolvedActionParam } from '@objectstack/spec/ui';
import { templateSlotSource } from '@objectstack/spec/automation';
// [#15124] The facade's `find` judges its own parameter against the SAME
// declaration its type names, so the refusal and the type cannot drift apart.
import { EngineQueryOptionsSchema, DATA_ACTION_TO_API_OPERATION, REFERENCE_VALUE_TYPES, referenceTargetOf, type DroppedFieldsEvent } from '@objectstack/spec/data';
import { judgeActionParamConditions } from '@objectstack/formula';
import type { ExecutionContext } from '@objectstack/spec/kernel';
import { isStoredMetadataBodyObject } from '@objectstack/spec/kernel';
import type { IHttpServer, IObjectQLEngine, InternalFieldEvaluationQuery, QueryEvaluationGate, ServiceSlotContract, ServiceSlotContracts } from '@objectstack/spec/contracts';
import { standardErrorCodeForHttpStatus, type MetadataProtocol, type ValidateDataIssue } from '@objectstack/spec/api';
import { renderOperationMessage } from '@objectstack/spec/system';
// [#15942 / #16293] The confirmation member's SPELLING is the contract, so it
// is imported, never hand-spelled: the door that refuses and the client that
// retries have to agree on it, and two doors each writing their own 'confirm'
// is how one contract becomes two dialects (Prime Directive #12).
import {
    ACTION_CONFIRMATION_SERVICE,
    AI_ACTION_CONFIRMATION_MEMBER,
    type AIActionConfirmation,
    type ActionConfirmationHandOff,
    type ActionConfirmationPending,
    type ActionConfirmationRefusalReason,
    type ActionConfirmationRequiredDetails,
    type IActionConfirmationService,
} from '@objectstack/spec/contracts';
import { checkApiExposure, type ApiExposureDecision, type ObjectApiDef } from './api-exposure.js';
// [#22823] The ONE walk every door that hands a caller's filter to the engine
// takes to find its nested-relation conditions and each one's target — the data
// door's and the MCP stdio bridge's, imported rather than re-walked so this door
// cannot disagree with them about which conditions a filter holds.
import { registryObjectPackageDisabled, relationConditionSites } from '@objectstack/core';
import { assertObjectFieldsJudgeable } from '@objectstack/core';
// [ADR-0090 D10 rule 5] The agent forward credential: minted here, redeemed by
// the doors that serve forward targets (the dispatcher, the REST face, the
// identity mount). One module in `@objectstack/rest`, which all three reach.
import { FORWARD_CREDENTIAL_HEADER, withForwardCredential, type ForwardAgentProvenance } from '@objectstack/rest';
import { MCP_OAUTH_SCOPE_ACTIONS, MCP_OAUTH_SCOPE_DATA_READ, MCP_OAUTH_SCOPE_DATA_WRITE, MCP_OAUTH_SCOPE_METADATA_WRITE } from '@objectstack/spec/ai';
// The one constructor of app-authored code's system context, which carries the
// app-automation elevation mark — see `buildActionExecutionContext`.
import { appAuthoredSystemContext, askedByAWrite } from '@objectstack/core';
// Managing API keys is a signed-in-session act: the one rule this door's
// per-object gate asks beside the exposure decision, shared with `RestServer`.
import { apiKeyManagementCredentialRefusal, carryAdmittedSession } from '@objectstack/core';
import { operationUserMessage, type UserMessageCaller } from '@objectstack/core';
import {
    PackageScopedNameRefusedError,
    packageScopedHolderSource,
    resolvePackageScopedHolders,
} from '@objectstack/core';
// [#9446] The ONE #9378 status table. Imported rather than re-read here: this
// door's blanket `FLOW_FAILED` was the second of three readings of one engine
// result, and a second definition of the rule is what let the doors diverge.
import {
    classifyFlowRefusal,
    flowFailureDetails,
    flowFailureEnvelope,
    flowFailureMessage,
    flowIsUnknown,
    flowNotFoundMessage,
    FLOW_NOT_FOUND_STATUS,
    type FlowRefusalCode,
} from './flow-dispatch-status.js';
// Who may START a flow by name — the one rule the trigger door, this door and
// the declared endpoint share (the maintainer's rulings, letters B and A, and
// the flow's own `requiredPermissions`).
import { flowDeclaredRecordReads, flowRunsElevated, flowStartRefusal, systemStartMark, type FlowWalkReads } from './flow-start-admission.js';
import { flowRunPermissionSetAddresses, flowRunPrincipal } from './flow-run-principal.js';
// [#31696] A flow action's `target` resolves from the action's own package,
// and its start admission walks callees from the calling flow's package.
import { flowServiceForCaller, flowWalkReads } from './flow-slot-view.js';
import { validationFailure } from './validation-failure.js';
// [ADR-0066 D4] The capability arithmetic the action gate and the flow start
// gate share.
import { missingCapabilities } from './required-capabilities.js';
import type { FlowFailureDetails } from '@objectstack/spec/api';
// [#5138] The ONE 404 envelope a single-record path answers. Imported rather
// than re-spelled so `callData`'s ObjectQL fallback and the protocol service it
// falls back FROM cannot disagree about what "this id names no row" looks like.
// A pure factory — no service resolution — so importing it costs the fallback
// nothing on an assembly where the protocol plugin is absent, which is exactly
// when the fallback runs.
import { objectPackageDisabledError, recordNotFoundError, omitInternalFieldsFromWriteResponse } from '@objectstack/metadata-protocol';
// [#31697] The environment store's rows are the resync's: a legacy organization's rows left out off the physical column.
import { isTenantAuthored, readLegacyOrganizationRows } from '@objectstack/metadata-core';
import { PLATFORM_SYSTEM_API, deriveThroughSeam, serveStoredMetadataRead, serveStoredMetadataReadsThrough } from './stored-metadata-reader-seam.js';
import { actionInvocationBranch, actionInvocationBulkReading, actionInvocationFailure, actionInvocationTarget, recordActionInvocation, withActionSurface } from './action-invocation-audit.js';
import type { HttpProtocolContext } from './http-dispatcher.js';
// The ONE admitted sequence every action door shares; `invokeBusinessAction`
// below is its MCP door (posture `ai`).
import { actionCallerRefusal, addressedUnknownNameRefusal, refusalOfThrown, refuseDispatchToDisabledObject, runResolvedAction, type ActionRefusal, type ResolvedActionCall } from './action-dispatch.js';
import { listedJsonType, listedValueNote } from './action-param-listing.js';
import { apiActionAttachmentTooLargeError, isRelayableAttachmentAnswer, readForwardAttachment, type ApiActionAttachmentAnswer } from './action-forward-attachment.js';
import { admittingCredentialKind, type AdmittingCredentialKind } from './security/admitting-credential.js';
import {
    ENVIRONMENT_ACTION_COORDINATE,
    GLOBAL_ACTION_OBJECT_KEY,
    actionHandlerObjectKeys,
    actionHolderCoordinate,
    isObjectLessActionKey,
    reconcileActionRegistrations as reconcileActionRegistrationsPure,
    resolveActionByPackage,
    resolveActionHandlerKeys,
    servedRecordTitle,
    standaloneActionOwnerKey,
    SummaryRecomputeError,
    AGGREGATE_ORDER_CUT,
    type AggregateOrderCutRequest,
    LATEST_PER,
    type LatestPerRequest,
    type PackageScopedRefusal,
    type PackageScopedRegistry,
} from '@objectstack/objectql';
import { earnedAnswerOf, staleSummaryRefusalOrThrow, withEarnedAnswer, type SummaryRecomputeRefusal } from '@objectstack/types';
// [#28861] A landed write answers its success to the action handler's code.
import { answerLandedWritesDespiteStaleSummary, landedWriteAnswer } from './landed-write-answer.js';
import { handlerOwnerNames, routedObjectNames } from './action-door-listings.js';
import { callForDoor } from './sandbox/action-crash-mark.js';

// [ADR-0110] The addressing vocabulary and the D5 reconciliation moved to
// @objectstack/objectql (the engine owns the map they describe, and its
// plugin now runs the boot inventory — AppPlugin, the previous host, is
// registered conditionally and never ran it on the `os dev` path). Runtime
// re-exports them so dispatch, the MCP bridge and existing importers keep
// reading the ONE implementation.
export {
    GLOBAL_ACTION_OBJECT_KEY,
    actionHandlerObjectKeys,
    isObjectLessActionKey,
    resolveActionHandlerKeys,
    standaloneActionOwnerKey,
};

/** A `sys_`-prefixed object is a system table — off-limits to external MCP agents. */
export function isSystemObjectName(name: string): boolean {
    return /^sys_/i.test(name);
}

/**
 * [ADR-0011] Whether the action's author opted it into the AI surface:
 * `ai: { exposed: true, … }`, the literal `true` and nothing else.
 *
 * ONE reading of the opt-in for every site that asks it: the exposure gate
 * ({@link actionAiExposureError}), the MCP door's `sys_*` gate
 * ({@link systemObjectActionExposureError}), the listing's attestation
 * ({@link summarizeAction}), and the flow start admission's AI service account
 * rule, which the action door hands it to ({@link dispatchFlowAction};
 * `flow-start-admission.ts`, ADR-0151 Non-goals). ⛔ A second spelling at any
 * of them is two rules that agree today.
 */
export function actionIsAiExposed(action: any): boolean {
    return action?.ai?.exposed === true;
}

/**
 * [#27681 / ADR-0011] The `sys_*` gate of the MCP action surface, PER ACTION.
 * Returns a human-readable refusal for an action on a system object that its
 * author did not opt into the AI surface, or `null` when the action may pass
 * (a non-system object, or a system-object action declaring `ai.exposed: true`).
 *
 * Maintainer ruling 6513869839 (letter B): a `sys_*` action is reachable over
 * MCP only when the action itself declares `ai: { exposed: true, description }`.
 * The guard that stood here refused EVERY action on a `sys_*` object by name,
 * ahead of the exposure check, so no declaration could open one, while the REST
 * `/actions` door served the same action to the same principal. The refusal now
 * yields to the author's opt-in and to nothing else:
 *
 *  - no deployment switch reaches it (the MCP package's `allowSystemObjects`
 *    stays on the tool layer and gains no reach here — ruling parameter 1);
 *  - every later gate still runs behind it, unchanged: the ADR-0066 D4
 *    capability gate, the ADR-0126 §8 activation consult, the param contract,
 *    the `ai.requiresConfirmation` gate and the subject load under RLS.
 *
 * ONE predicate for the three MCP sites that ask it — `run_action`
 * ({@link invokeBusinessAction}), the `list_actions` bridge and the
 * `resume_run` admission (`domains/mcp.ts`) — so an agent that lists sees
 * exactly the system-object actions it may run.
 */
export function systemObjectActionExposureError(_deps: ActionExecutionDeps, action: any, objectName: string): string | null {
    if (!isSystemObjectName(objectName)) return null;
    // [#21594] The stored-metadata family is NOT opened by the flag: the MCP
    // door never reaches the subject load for one of its tables (a row carries
    // a stored metadata body, credential material included). That boundary
    // predates the ruling, which opened identity actions and named no family
    // table; it held here only because every `sys_*` action was refused.
    if (isStoredMetadataBodyObject(objectName)) {
        return (
            `Action '${action?.name ?? 'unknown'}' is on a system object ('${objectName}') that stores metadata bodies ` +
            `and is never exposed via MCP — read and change those through the metadata API`
        );
    }
    if (actionIsAiExposed(action)) return null;
    return (
        `Action '${action?.name ?? 'unknown'}' is on a system object ('${objectName}') and is not exposed via MCP — ` +
        `a system object's action is reachable here only when its author declares \`ai: { exposed: true, description: … }\` on it`
    );
}

/**
 * Is `key` one leading underscore away from a built-in action param
 * (`ACTION_PARAM_BUILTIN_KEYS`) without being one: `selectedIds`, `__selectedIds`,
 * `_recordId`, `_objectName`? The same one-byte distance the contract's rejection message
 * names the built-in at (`validateActionParams`).
 */
function isBuiltinParamNearMiss(key: string): boolean {
    if (ACTION_PARAM_BUILTIN_KEYS.includes(key)) return false;
    return ACTION_PARAM_BUILTIN_KEYS.includes(`_${key}`) || ACTION_PARAM_BUILTIN_KEYS.includes(key.replace(/^_/, ''));
}

/**
 * Escape hatch: accept param bags that violate the declared contract, the way
 * the pre-17 dispatcher did (ADR-0104 D2, 2026-07-30 addendum).
 *
 * Enforcement is the default. This exists for the operator whose integration
 * hits an unforeseen rejection and needs it dispatching again before they can
 * reach the caller's code — the violation still logs, so setting this makes the
 * drift tolerated, not invisible.
 *
 * Spelled `OS_ALLOW_*` per Prime Directive #9 and ADR-0110 D6: an opt-OUT of a
 * check that ships on, never an opt-IN to a check that ships off.
 */
function laxActionParams(): boolean {
    return typeof process !== 'undefined' && process.env?.OS_ALLOW_LAX_ACTION_PARAMS === '1';
}


const _warnedActionParams = new Set<string>();
function warnActionParamsOnce(key: string, message: string): void {
    if (_warnedActionParams.has(key)) return;
    _warnedActionParams.add(key);
    console.warn(message);
}

/**
 * The dispatcher facilities the action subsystem may touch.
 *
 * [#4127 batch 4] `resolveService` is split the same way as the one on
 * `DomainHandlerDeps`. This is a NARROWER re-declaration of the same facility
 * and it kept returning `any` after the main one stopped — the third copy of
 * the pattern, alongside `ResolveOptions` in security/resolve-execution-context.
 * A lookup facade has to be typed everywhere it is re-declared, or the copy
 * that still says `any` becomes the way around all the others.
 *
 * [#5155] Both lookups take the REQUEST as their first parameter, for the
 * reason spelled out on `DomainHandlerDeps` (of which this is the narrow view
 * `HttpDispatcher.actionExecutionDeps` hands out): the object is shared by
 * every request the host serves, so the kernel to resolve against is the
 * request's, never the facade's.
 */
export interface ActionExecutionDeps {
    resolveService<K extends keyof ServiceSlotContracts>(context: HttpProtocolContext, name: K, environmentId?: string): Promise<ServiceSlotContract<K> | undefined>;
    resolveService(context: HttpProtocolContext, name: string, environmentId?: string): any;
    getObjectQL(context: HttpProtocolContext, environmentId?: string): Promise<IObjectQLEngine | null>;
}

/**
 * Direct data service dispatch — replaces broker.call('data.*').
 * Tries protocol service first (supports expand/populate), falls back to ObjectQL.
 *
 * @param requestContext - The request being served (#5155). Carries the kernel
 *   every service lookup below resolves against; see
 *   {@link HttpProtocolContext.kernel}.
 * @param dataDriver - Optional environment-scoped driver to use instead of kernel default
 * @param scopeId - Optional project ID for scoped service resolution (SharedProjectPlugin mode)
 */
/**
 * The registered object schema a write mouth in this file applies the
 * write-response rules (credential-class mask, `internal` omit) from: the
 * engine's live registry first, then the metadata service. `undefined` when
 * neither answers — callers FAIL CLOSED on that (echo no record), because an
 * unjudged record is exactly the one that may carry a stored credential.
 *
 * [#22823] It is also the read {@link refuseUnservedRelationTargets} takes, for
 * the filtered object's field map and each condition target's `enable` block:
 * the engine's own registry first is the schema the engine's relation lowering
 * reads. That caller falls OPEN on `undefined`, as the exposure gate does.
 */
export async function resolveWriteResponseSchema(
    deps: ActionExecutionDeps,
    requestContext: HttpProtocolContext | undefined,
    ql: any,
    object: string | undefined,
    scopeId?: string,
): Promise<unknown> {
    if (!object) return undefined;
    try {
        const fromEngine = ql?.registry?.getObject?.(object);
        if (fromEngine) return fromEngine;
    } catch {
        // fall through to the metadata service
    }
    try {
        const meta = await deps.resolveService(requestContext as HttpProtocolContext, 'metadata', scopeId);
        return (await (meta as any)?.getObject?.(object)) ?? undefined;
    } catch {
        return undefined;
    }
}

/**
 * [#22823] The runtime action a NESTED-RELATION condition's TARGET is judged as
 * by this door's exposure gate: `query`, which the spec's derivation
 * (`DATA_ACTION_TO_API_OPERATION`) maps to `list`. A condition is a predicate
 * over the whole target — the engine runs `find(target, { where: condition })`
 * bounded by a match cap, not by ids the caller holds — which is the read the
 * target's own filtered query performs. The data door judges the same target as
 * `list` (its own `RELATION_CONDITION_TARGET_OPERATION`, `@objectstack/metadata-protocol`),
 * and so does the MCP stdio bridge (`GATED_ACTIONS.query`).
 */
const RELATION_CONDITION_TARGET_ACTION = 'query';
/** The canonical operation that action derives to, named in the refusal. */
const RELATION_CONDITION_TARGET_OPERATION = DATA_ACTION_TO_API_OPERATION[RELATION_CONDITION_TARGET_ACTION];

/**
 * [#22823] Census row 10 of #22661. `callData` hands a caller's `where` to the
 * ObjectQL ENGINE on two arms: the `query`/`find` fallback that serves when no
 * protocol service resolves, and the `aggregate` arm, which never takes the
 * protocol. The engine lowers each NESTED-RELATION condition
 * (`{ <lookup>: { <field of the related object>: … } }`) by reading the related
 * object as the caller (`ObjectQL.lowerRelationConditions`) and keeping the
 * rows whose related record matched, so the condition is a predicate over an
 * object nobody addressed. The exposure gate at the top of `callData` judges
 * only the ADDRESSED object.
 *
 * So each condition's TARGET is asked the same gate the addressed object is
 * asked ({@link checkApiExposure}, for {@link RELATION_CONDITION_TARGET_ACTION}),
 * before the engine is called, and a target the gate does not serve REFUSES the
 * call. Refused, not withheld: dropping the condition would widen the result.
 * The conditions are found by the one walk the data door
 * (`refuseUnservedRelationTarget`, #22737) and the MCP stdio bridge
 * (`enforceRelationTargetExposure`, #22777) take, `relationConditionSites` from
 * `@objectstack/core`, and the refusal is the data door's: the protocol path
 * this fallback stands in for answers the same condition `404
 * OBJECT_API_DISABLED` / `405 OBJECT_API_METHOD_NOT_ALLOWED`, and one
 * `callData` must not give two answers depending on whether the deployment
 * registered the protocol slot (the #5138 rule this file already keeps).
 *
 * [#35526] A target whose owning package is DISABLED is refused first, with
 * the data plane's own `404 OBJECT_PACKAGE_DISABLED` (the target as `object`,
 * the condition's position as `param`), whatever it declares: the protocol's
 * relation-condition check refuses the same condition so (#35427), and the
 * engine would otherwise read the disabled object to lower it, answering a
 * count of 1 for a stored value and 0 for any other. The question is the
 * engine registry's `isObjectPackageDisabled`, the one the data plane asks,
 * read through {@link registryObjectPackageDisabled}; the refusal is the
 * protocol's one constructor, `objectPackageDisabledError`. ⛔ Never a second
 * copy of either. A registry that cannot answer disables nothing, as on the
 * data route.
 *
 * [#36393] EVERY HOP the engine serves, not the first one only. The engine
 * lowers a condition beneath a condition (`{ c_ref: { b_ref: { … } } }`) up
 * to `RELATION_CONDITION_MAX_HOPS` relationships (`@objectstack/objectql`),
 * reading each related object in turn, so each site's own condition is
 * walked against its target's field map and every target on the way is asked
 * both questions, disabled package first, at its full position
 * (`where.c_ref.b_ref`). The protocol's twin walk for an engine without an
 * evaluate gate (`refuseUnservedRelationTargetsIn`) descends the same way, in
 * the same order. A site the engine would refuse for depth is still asked:
 * a refusal for a hop it would not serve costs nothing it served.
 *
 * WHO is asked what: the disabled-package question is asked for EVERY caller,
 * a system context included (#35526 ruling, 「系统身份也一律拒绝」: the protocol's
 * data plane refuses every caller, and `ctx.api` never passes `callData`).
 * The exposure question is skipped for a system context (`exposureGated`
 * false), on the one decision that skips the addressed gate: these flags
 * govern API exposure, not the engine's own reads. The package predicate is
 * the one {@link callData} read from the engine for the addressed object
 * ({@link packageDisabledPredicate}), so the arm's own engine (a raw driver
 * on the MCP multi-env query fallback, which carries no registry) never
 * decides it. A schema that cannot be resolved finds no condition (the
 * filtered object) or serves (a target), the gate's own fail-open.
 */
async function refuseUnservedRelationTargets(
    deps: ActionExecutionDeps,
    requestContext: HttpProtocolContext,
    engine: unknown,
    object: string,
    where: unknown,
    scopeId: string | undefined,
    asked: { isObjectPackageDisabled: (objectName: string) => boolean; exposureGated: boolean },
): Promise<void> {
    const walk = async (schema: unknown, condition: unknown, prefix: string, depth: number): Promise<void> => {
        if (condition == null || typeof condition !== 'object' || depth > RELATION_CONDITION_WALK_DEPTH) return;
        const fields = (schema as { fields?: Record<string, any> } | undefined)?.fields;
        for (const site of relationConditionSites(fields, condition)) {
            const param = `${prefix}.${site.field}`;
            if (asked.isObjectPackageDisabled(site.target)) {
                throw Object.assign(objectPackageDisabledError(site.target), { param });
            }
            const target = await resolveWriteResponseSchema(deps, requestContext, engine, site.target, scopeId);
            if (asked.exposureGated) {
                const gate = checkApiExposure(target as ObjectApiDef | undefined, RELATION_CONDITION_TARGET_ACTION);
                if (!gate.allowed) throw unservedRelationTargetError(site.target, param, gate);
            }
            await walk(target, site.condition, param, depth + 1);
        }
    };
    if (where == null || typeof where !== 'object') return;
    await walk(await resolveWriteResponseSchema(deps, requestContext, engine, object, scopeId), where, 'where', 0);
}

/**
 * [#36393] A backstop against a self-referential in-process `where`, never the
 * hop limit: the engine's own `RELATION_CONDITION_MAX_HOPS` decides what it
 * lowers, and this walk asks at least every hop it serves. The protocol's twin
 * walk and the engine's evaluate gate stop at the same depth.
 */
const RELATION_CONDITION_WALK_DEPTH = 8;

/**
 * [#36393] The engine registry's `isObjectPackageDisabled`, read once per
 * {@link callData} call through {@link registryObjectPackageDisabled}, the one
 * reading the data plane asks before it refuses an object `404
 * OBJECT_PACKAGE_DISABLED`. The engine is the one this door aggregates on
 * (`getObjectQL`, then the `objectql` slot), never the raw driver an MCP
 * multi-env caller threads through. An engine that cannot be resolved, or a
 * registry without the member, disables nothing, as on the data route.
 */
async function packageDisabledPredicate(
    deps: ActionExecutionDeps,
    requestContext: HttpProtocolContext,
    scopeId?: string,
): Promise<(objectName: string) => boolean> {
    let engine = await resolveEngineQuietly(deps, requestContext, scopeId);
    if (engine == null) {
        try {
            engine = (await deps.resolveService(requestContext, 'objectql', scopeId)) ?? undefined;
        } catch {
            engine = undefined;
        }
    }
    return registryObjectPackageDisabled((engine as { registry?: unknown } | null | undefined)?.registry);
}

/**
 * [#23528] The data door's two exposure codes, by the gate's verdict: `404
 * OBJECT_API_DISABLED` for an object whose `apiEnabled` is `false`, and `405
 * OBJECT_API_METHOD_NOT_ALLOWED` with the effective operation set as `allowed`
 * for a verb its `apiMethods` leaves out. That is the pairing `RestServer`
 * answers for the same declaration (`apiAccessDenialFromEnable`).
 *
 * The ONE table both exposure refusals in this file stamp: the addressed
 * object's ({@link refuseUnexposedDataAction}) and a nested-relation
 * condition's target's ({@link unservedRelationTargetError}). One table, so one
 * `callData` never answers the same verdict with two codes. A denial from
 * {@link checkApiExposure} carries exactly one of these two statuses.
 */
function exposureRefusalFields(gate: ApiExposureDecision):
    | { code: 'OBJECT_API_DISABLED'; status: 404 }
    | { code: 'OBJECT_API_METHOD_NOT_ALLOWED'; status: 405; allowed: string[] } {
    return gate.status === 404
        ? { code: 'OBJECT_API_DISABLED', status: 404 }
        : { code: 'OBJECT_API_METHOD_NOT_ALLOWED', status: 405, allowed: gate.allowedOperations ?? [] };
}

/**
 * [#22823] The data door's refusal of an unserved nested-relation condition
 * target, field for field (`refuseUnservedRelationTarget`): `code` and `status`
 * by the gate's verdict ({@link exposureRefusalFields}), the TARGET as `object`
 * (the route's object is not the one switched off), the condition's position
 * as `param`, and the effective operation set as `allowed` on a 405.
 */
function unservedRelationTargetError(target: string, param: string, gate: ApiExposureDecision): Error {
    const consequence = `, so the condition on it at '${param}' was not evaluated and the query was not run. `
        + 'Filter on the lookup\'s stored id instead, or remove the condition.';
    const refusal = exposureRefusalFields(gate);
    const message = refusal.status === 404
        ? `Object '${target}' is not exposed via the API${consequence}`
        : `API operation '${RELATION_CONDITION_TARGET_OPERATION}' is not allowed on object '${target}'${consequence}`;
    return Object.assign(new Error(message), refusal, { object: target, param });
}

/** The engine for a schema lookup, or `undefined` — a lookup failure is judged by the caller's fail-closed branch. */
async function resolveEngineQuietly(deps: ActionExecutionDeps, requestContext: HttpProtocolContext | undefined, envId?: string): Promise<unknown> {
    try {
        return (await deps.getObjectQL(requestContext as HttpProtocolContext, envId)) ?? undefined;
    } catch {
        return undefined;
    }
}

/**
 * [#25120] The by-name object reads {@link readExposureDeclaration} asks of
 * the `protocol` slot, both optional: the slot is unmapped in
 * `ServiceSlotContracts`, and a host may fill it with a partial object.
 * `getMetaItemForExecution` is the server-only face `RestProtocol` declares the
 * same way (`packages/rest/src/rest-server.ts`).
 */
type ExposureDeclarationRead = Partial<Pick<MetadataProtocol, 'getMetaItem'>> & {
    getMetaItemForExecution?: MetadataProtocol['getMetaItem'];
};

/**
 * [#25120] The definition {@link refuseUnexposedDataAction} judges: the object,
 * by name, through the protocol's MERGED read — the read `RestServer`'s own
 * exposure gate makes (`enforceApiAccess`), on the execution face where the
 * protocol has one (no serving decorations: the gate reads `enable` and serves
 * nothing). The metadata service's copy is read only on a host whose protocol
 * has no by-name read: structural absence, answered as before.
 *
 * ── The defect this closes ────────────────────────────────────────────────
 *
 * This gate read `IMetadataService.getObject(object)`, and an absent copy is
 * "no declaration", i.e. allowed. On a kernel with an `environmentId` nothing
 * copies into that service the objects a package or a plugin registers in the
 * `SchemaRegistry` during the boot, so such an object declared
 * `apiEnabled: false` was served: measured on that shape, `query_records`
 * answered and `create_record` reached the driver, through the `/mcp` bridge
 * and every other door that asks this gate, while `RestServer` refused the
 * same object `404 OBJECT_API_DISABLED`. One declaration, two verdicts.
 *
 * ── Answers, by what the read returns ─────────────────────────────────────
 *
 * - the item under its own name → judged;
 * - nothing, or an item under another name → `undefined`: no declared
 *   exposure policy, and the data plane's registry gate answers existence
 *   (#3770), as before;
 * - refused `OBJECT_PACKAGE_DISABLED` → that refusal, THROWN
 *   ({@link isObjectPackageDisabledRefusal}): a refusal, not an outage, so it
 *   never falls back to the copy. {@link refuseUnexposedDataAction} decides
 *   who answers it. `RestServer`'s gate reads it as "no declaration"
 *   (`loadObjectItem`) because every REST data route then reaches the
 *   protocol, whose registry gate (`assertObjectRegistered`) refuses with that
 *   same code. `callData`'s `aggregate` arm takes no protocol: it asks the
 *   engine, which serves a disabled package's objects. So the reading this
 *   gate first took from REST served `aggregate_records` on such an object,
 *   one declared `apiEnabled: false` included, where the metadata service's
 *   copy had refused it `OBJECT_API_DISABLED`;
 * - any other throw (the metadata store unreadable) → the metadata service's
 *   copy, the source this gate read before. An outage of the merged read must
 *   not WIDEN exposure: failing open at once would serve an object the copy
 *   still declares off, where this gate refused it before the move. The copy
 *   can only add a refusal the healthy read would also make or a stale one, never
 *   an allowance the caller's fail-open `catch` would not already give.
 */
async function readExposureDeclaration(
    deps: ActionExecutionDeps,
    requestContext: HttpProtocolContext,
    object: string,
    scopeId?: string,
): Promise<unknown> {
    const readCopy = async () => {
        const meta = await deps.resolveService(requestContext, 'metadata', scopeId);
        return await (meta as any)?.getObject?.(object);
    };
    const protocol = await deps.resolveService(requestContext, 'protocol', scopeId) as ExposureDeclarationRead | undefined;
    const byName = typeof protocol?.getMetaItemForExecution === 'function'
        ? protocol.getMetaItemForExecution
        : typeof protocol?.getMetaItem === 'function' ? protocol.getMetaItem : undefined;
    if (!byName) return await readCopy();
    let envelope: unknown;
    try {
        envelope = await byName.call(protocol, { type: 'object', name: object });
    } catch (err) {
        if (isObjectPackageDisabledRefusal(err)) throw err;
        return await readCopy();
    }
    const item = (envelope as { item?: unknown } | null | undefined)?.item;
    return item !== null && typeof item === 'object' && (item as { name?: unknown }).name === object ? item : undefined;
}

/**
 * [#25120] Whether `err` is the protocol's refusal of an object whose owning
 * package is disabled: the one constructor `@objectstack/metadata-protocol`
 * raises from its by-name reads and its data plane (`code`
 * `OBJECT_PACKAGE_DISABLED`, `status` 404, `object`). A refusal, not an outage
 * and not an absence: {@link readExposureDeclaration} throws it, where every
 * other read failure falls back to the copy, and
 * {@link refuseUnexposedDataAction} decides who answers it.
 */
function isObjectPackageDisabledRefusal(err: unknown): boolean {
    return (err as { code?: unknown } | null)?.code === 'OBJECT_PACKAGE_DISABLED';
}

/**
 * [#25296] Throw the protocol's own `404 OBJECT_PACKAGE_DISABLED` when
 * `object`'s owning package is disabled, and return otherwise. The question
 * the REST `/actions` door asks before it reads an action's declaration: an
 * object the data plane refuses has no action that may run, so neither its
 * declaration gates nor its handler are reached.
 *
 * The read is {@link readExposureDeclaration}'s, the by-name object read the
 * data verbs' exposure gate makes, and the refusal is the one constructor the
 * protocol raises from it and from its data plane: ⛔ never a second copy of
 * the package predicate or of the refusal. Any other answer of that read is
 * not this gate's to give: an absent object is the declaration resolution's
 * to answer, and so is an unreadable metadata plane (ADR-0110 D3), so they
 * pass here unanswered.
 */
export async function refuseDisabledPackageObject(deps: ActionExecutionDeps,
    requestContext: HttpProtocolContext,
    object: string,
    scopeId?: string,
): Promise<void> {
    try {
        await readExposureDeclaration(deps, requestContext, object, scopeId);
    } catch (err) {
        if (isObjectPackageDisabledRefusal(err)) throw err;
    }
}

/**
 * ── Object-level API exposure gate (ADR-0049, #1889) ─────
 * Honour the object's `apiEnabled` / `apiMethods` declarations for external
 * traffic: throws the refusal ({@link checkApiExposure}'s `404` / `405`) when
 * `object` does not expose `action`, and returns otherwise. System/internal
 * contexts bypass — these flags govern API *exposure*, not internal engine
 * self-writes.
 *
 * [#23574] Extracted from {@link callData}, which still asks it first for
 * every caller, so that the runtime dispatcher's `/data` domain can ask the
 * SAME question before its own request-schema gate (`domains/data.ts`): a
 * caller the object refuses is answered the refusal, never a shape verdict
 * about the body it sent. `RestServer` asks `enforceApiAccess` before its
 * twin gate for the same reason. Moved, not copied: this is the one place the
 * dispatcher's exposure decision is resolved.
 *
 * [#23528] The refusal is the data door's, as the nested-relation target's
 * already was: an `Error` carrying `code` and `status` from
 * {@link exposureRefusalFields}, the addressed object as `object`, and
 * `allowed` on a 405. It used to throw `{ statusCode, message }` with no code,
 * so the dispatcher's `/data` door answered `404 RESOURCE_NOT_FOUND` / `405
 * METHOD_NOT_ALLOWED` (codes derived from the status) and the `/mcp` tools
 * rendered the message alone, where `RestServer` and the MCP stdio face answer
 * the same declaration `OBJECT_API_DISABLED` / `OBJECT_API_METHOD_NOT_ALLOWED`.
 * The statuses do not move, and neither does the message.
 *
 * [#25120] An object whose owning package is disabled, whatever it declares:
 * the protocol refuses its by-name read `404 OBJECT_PACKAGE_DISABLED`
 * ({@link readExposureDeclaration}), and `disabledPackage` says who answers
 * that refusal, so every door answers what `RestServer` answers:
 *
 * - `'defer'`, the default: the dispatcher's `/data` door, which asks this gate
 *   BEFORE its request-schema gate as the twin of `RestServer`'s
 *   `enforceApiAccess`. "No declaration", as `enforceApiAccess` reads it
 *   (`loadObjectItem`), so a body that is not a record is answered `400
 *   VALIDATION_FAILED` first, and a well-formed request is refused `404
 *   OBJECT_PACKAGE_DISABLED` when it reaches {@link callData}, as REST's data
 *   plane refuses it.
 * - `'refuse'`: {@link callData}, which every data door reaches where REST
 *   reaches the protocol, and which the `/mcp` bridge asks alone. The
 *   protocol's own error, thrown, on every arm: the `aggregate` arm asks the
 *   engine and never the protocol, and the engine serves a disabled package's
 *   objects, so reading the refusal as "no declaration" there served
 *   `aggregate_records` on such an object, one declared `apiEnabled: false`
 *   included.
 */
export async function refuseUnexposedDataAction(deps: ActionExecutionDeps,
    requestContext: HttpProtocolContext,
    action: string,
    object: unknown,
    scopeId?: string,
    executionContext?: ExecutionContext,
    disabledPackage: 'defer' | 'refuse' = 'defer',
): Promise<void> {
    if (executionContext?.isSystem || !object) return;
    let def: any;
    try {
        def = await readExposureDeclaration(deps, requestContext, String(object), scopeId);
    } catch (err) {
        // [#25120] The protocol's `404 OBJECT_PACKAGE_DISABLED` is a refusal,
        // never a read failure to fall open on: thrown where this gate stands
        // in for the data plane, "no declaration" where the data plane follows.
        if (isObjectPackageDisabledRefusal(err) && disabledPackage === 'refuse') throw err;
        def = undefined; // fall open to schema defaults (apiEnabled=true)
    }
    const gate = checkApiExposure(def, action);
    if (!gate.allowed) {
        throw Object.assign(new Error(gate.reason ?? 'API access denied'), exposureRefusalFields(gate), { object });
    }
    // A write to `sys_api_key` from a principal an API key admitted is refused
    // `403 PERMISSION_DENIED`: changing a key is a signed-in-session act, the
    // answer `/keys` gives (`@objectstack/core` `apiKeyManagementCredentialRefusal`,
    // whose docblock carries the rule). Asked after the exposure verdict, so an
    // operation the object does not expose keeps its `405`, and on this gate
    // because every data face of this door passes it: `/data`, the `/mcp`
    // bridge and the action doors, through {@link callData}. The credential is
    // the one the identity step was told (`HttpProtocolContext.admission`);
    // a context that carries none keeps today's answer.
    const credentialRefusal = apiKeyManagementCredentialRefusal({
        object,
        operation: action,
        credential: requestContext?.admission?.credential,
    });
    if (credentialRefusal) throw credentialRefusal;
}

/**
 * Ask `engine` the `internal: true` evaluate refusal (`QueryEvaluationGate`
 * on the `objectql` slot contract, `IObjectQLEngine`) for `object` and
 * `query`, for every caller — or nothing, when the value handed in is not an
 * engine that carries it (a test double, a foreign engine, the raw driver the
 * MCP multi-env path threads through), which then answers for itself.
 */
function assertNoInternalFieldEvaluatedBy(engine: unknown, object: string, query: InternalFieldEvaluationQuery): void {
    const gate = (engine as Partial<QueryEvaluationGate> | null | undefined)?.assertNoInternalFieldEvaluated;
    if (typeof gate !== 'function') return;
    gate.call(engine, object, query);
}

/**
 * [engine-undeclared-field-refusal] Refuse an MCP read on an object whose field
 * schema this process cannot read — an external-datasource object, or a package
 * object with no registered schema. With no declared field set nothing can be
 * judged against the object's columns, so the data bridge must not SERVE it: a
 * query name could not be checked against its columns, so the object is refused
 * rather than served, as a name the object does not declare is refused wherever
 * the schema IS readable.
 * The generic engine read path serves such an object (an in-process read on a
 * raw table); this arm, the external MCP caller, does not — the judgement and
 * the ADR-0112 refusal envelope are the engine's one {@link
 * assertObjectFieldsJudgeable}. Falls OPEN when there is no registry to ask (a
 * raw driver on the multi-env path), as {@link assertNoInternalFieldEvaluatedBy}
 * does — then the object either has a schema elsewhere or is the caller's own.
 */
export function assertObjectFieldsJudgeableBy(engine: unknown, object: string, operation: string, context: { isSystem?: unknown } | undefined): void {
    const registry = (engine as { registry?: { getObject?: (name: string) => unknown } } | null | undefined)?.registry;
    if (typeof registry?.getObject !== 'function') return;
    assertObjectFieldsJudgeable(object, operation, registry.getObject(object), context);
}

export async function callData(deps: ActionExecutionDeps,
    requestContext: HttpProtocolContext,
    action: string,
    params: any,
    dataDriver?: any,
    scopeId?: string,
    executionContext?: ExecutionContext,
    // [undeclared-field-refusal] An optional gate the caller runs AFTER this
    // function's disabled-package and exposure verdicts and before the read —
    // the one place the MCP data tools interpose their schema-less-object
    // refusal ({@link assertObjectFieldsJudgeableBy}), so a disabled package or
    // an unexposed object answers its own refusal first and this gate is asked
    // only of an object that is otherwise served. REST passes none; its reads
    // are unchanged.
    afterExposure?: (object: string) => void | Promise<void>,
): Promise<any> {
    // The object-level API exposure gate ({@link refuseUnexposedDataAction}).
    // [#22823] Decided ONCE, here: the same bypass covers each nested-relation
    // condition's target's EXPOSURE question, asked below on the two arms that
    // hand the engine a caller's `where` ({@link refuseUnservedRelationTargets});
    // [#36393] its disabled-package question is asked of every caller.
    const exposureGated = !executionContext?.isSystem;
    // [#36393] The disabled-package question, asked of EVERY caller (a system
    // context included, the #35526 ruling) before any exposure verdict: of the
    // addressed object here, and of every nested-relation condition's target
    // below. Read from the engine's registry, so a host with no protocol
    // service, whose by-name read below cannot refuse, refuses too.
    const isObjectPackageDisabled = await packageDisabledPredicate(deps, requestContext, scopeId);
    if (typeof params?.object === 'string' && isObjectPackageDisabled(params.object)) {
        throw objectPackageDisabledError(params.object);
    }
    // [#25120] `'refuse'`: a disabled package's object is refused here, on
    // every arm, the `aggregate` arm that never reaches the protocol included.
    await refuseUnexposedDataAction(deps, requestContext, action, params?.object, scopeId, executionContext, 'refuse');
    // [undeclared-field-refusal] The MCP data tools' schema-less-object refusal,
    // after the disabled-package and exposure verdicts above and before the
    // read below. Only the MCP data tools pass one; REST passes none.
    if (afterExposure && typeof params?.object === 'string') await afterExposure(params.object);

    const protocol = await deps.resolveService(requestContext, 'protocol', scopeId);
    const qlService = dataDriver ?? await deps.getObjectQL(requestContext, scopeId);
    const ql = qlService ?? await deps.resolveService(requestContext, 'objectql', scopeId);
    const qlOpts = executionContext ? { context: executionContext } : undefined;
    const findOpts = (extra?: any) => {
        const base = qlOpts ? { ...qlOpts } : {};
        return extra ? { ...base, ...extra } : (qlOpts ? base : undefined);
    };
    const writeResponseSchema = () =>
        resolveWriteResponseSchema(deps, requestContext, ql, params?.object, scopeId);

    if (action === 'create') {
        // Prefer the protocol service (validations + RLS + audit), mirroring
        // the read paths below. The MCP bridge passes `context.dataDriver` as
        // `ql`, which in the multi-env runtime is a RAW db driver with no ORM
        // `insert` — so going straight to `ql.insert` broke MCP create_record
        // ("ql.insert is not a function") while REST (which uses `createData`)
        // worked. Routing writes through the protocol keeps them aligned.
        if (protocol && typeof protocol.createData === 'function') {
            return await protocol.createData({ object: params.object, data: params.data, ...(scopeId ? { environmentId: scopeId } : {}), context: executionContext });
        }
        if (ql && typeof ql.insert === 'function') {
            // [#28782] A row stored under a parent roll-up the engine could
            // not recompute (`ERR_SUMMARY_RECOMPUTE`, "the triggering records
            // WERE written") builds this arm's answer from the refusal's
            // `written` and carries it on the refusal, as the protocol's
            // `createData` does since #28781 (`withEarnedAnswer`), so a door
            // reading `earnedAnswerOf` answers the write's success here too.
            let stale: SummaryRecomputeRefusal | undefined;
            const res = await ql.insert(params.object, params.data, qlOpts)
                .catch((e: unknown) => (stale = staleSummaryRefusalOrThrow(e)).written as any);
            const record = { ...params.data, ...res };
            // The engine's write result keeps the stored row whole, so this
            // fallback mouth owes the same write-response rules the protocol
            // ingress applies (credential-class mask, `internal` omit).
            // Fail closed: with no schema to judge the fields by, no record
            // is echoed at all — only the receipt.
            const schema = await writeResponseSchema();
            if (!schema) {
                const receipt = { object: params.object, id: record.id };
                if (stale) throw withEarnedAnswer(stale, receipt);
                return receipt;
            }
            omitInternalFieldsFromWriteResponse(schema, record);
            const answer = { object: params.object, id: record.id, record };
            if (stale) throw withEarnedAnswer(stale, answer);
            return answer;
        }
        throw { statusCode: 503, message: 'Data service not available' };
    }

    if (action === 'get') {
        if (protocol && typeof protocol.getData === 'function') {
            return await protocol.getData({ object: params.object, id: params.id, expand: params.expand, select: params.select, context: executionContext });
        }
        if (ql) {
            let all = await ql.find(params.object, findOpts({ where: { id: params.id }, limit: 1 }));
            if (all && (all as any).value) all = (all as any).value;
            if (!all) all = [];
            const match = (all as any[]).find((i: any) => i.id === params.id);
            // [#5138] Was `: null` — a miss resolved, and `/data` wrapped it as
            // `200 { data: null }`. The protocol path this falls back from has
            // answered `404 RECORD_NOT_FOUND` since #4435, so the same GET
            // answered 200 or 404 depending only on whether the deployment
            // registered the protocol slot — a difference the caller cannot see
            // and never asked for.
            if (!match) throw recordNotFoundError(params.object, params.id, executionContext);
            return { object: params.object, id: params.id, record: match };
        }
        throw { statusCode: 503, message: 'Data service not available' };
    }

    if (action === 'update') {
        // [#23462] `expectedVersion` rides through to `updateData`, whose
        // version check refuses a stale update. This arm forwarded only
        // `{ object, id, data }`, so a token the `/data` domain read was
        // dropped here a second time. Present only when a caller sent one:
        // every other caller hands `{ object, id, data }` and reaches
        // `updateData` as before. The `delete` arm below does the same.
        const expectedVersion = params?.expectedVersion;
        if (protocol && typeof protocol.updateData === 'function') {
            return await protocol.updateData({
                object: params.object,
                id: params.id,
                data: params.data,
                ...(expectedVersion !== undefined ? { expectedVersion } : {}),
                ...(scopeId ? { environmentId: scopeId } : {}),
                context: executionContext,
            });
        }
        // [#23462] The fallback below updates by id and nothing else, so it
        // cannot judge a version. A caller who sent one is refused `501`
        // before anything is read, never updated unguarded: that is the very
        // drop the arm above just closed. The `delete` arm's fallback refuses
        // it the same way.
        if (expectedVersion !== undefined) {
            throw {
                statusCode: 501,
                message: 'This host has no protocol updateData, so it cannot honour expectedVersion or If-Match on an '
                    + 'update. Send the update without them, or update through a host whose protocol implements updateData.',
            };
        }
        if (ql && params.id && typeof ql.update === 'function') {
            let all = await ql.find(params.object, findOpts({ where: { id: params.id }, limit: 1 }));
            if (all && (all as any).value) all = (all as any).value;
            if (!all) all = [];
            const existing = (all as any[]).find((i: any) => i.id === params.id);
            // [#5138] Was `throw new Error('[ObjectStack] Not Found')`. That
            // error carried neither `.status` nor `.statusCode`, so BOTH
            // dispatcher exits fell through to their 500 fallback
            // (`HttpDispatcher.errorFromThrown`, `dispatcher-plugin`'s
            // `errorResponseBase`, and the endpoint executor's `errorAnswer`
            // all read `.status` → `.statusCode` → 500). A caller mistake was
            // reported as an internal fault and taken to the error reporter
            // with it.
            if (!existing) throw recordNotFoundError(params.object, params.id, executionContext);
            // [#28782] The create arm's carrier, for an update that landed.
            let stale: SummaryRecomputeRefusal | undefined;
            await ql.update(params.object, params.data, findOpts({ where: { id: params.id } }))
                .catch((e: unknown) => { stale = staleSummaryRefusalOrThrow(e); });
            const record = { ...existing, ...params.data };
            // The echo carries the caller's own patch: a credential-class value
            // in it is masked like a read of the stored row would be. Fail
            // closed, as on create: no schema ⇒ the receipt only.
            const schema = await writeResponseSchema();
            if (!schema) {
                const receipt = { object: params.object, id: params.id };
                if (stale) throw withEarnedAnswer(stale, receipt);
                return receipt;
            }
            omitInternalFieldsFromWriteResponse(schema, record);
            const answer = { object: params.object, id: params.id, record };
            if (stale) throw withEarnedAnswer(stale, answer);
            return answer;
        }
        throw { statusCode: 503, message: 'Data service not available' };
    }

    if (action === 'delete') {
        // [#23265] `expectedVersion` rides through to `deleteData`, whose
        // version check refuses a stale delete. This arm forwarded only
        // `{ object, id }`, so a token the `/data` domain read was dropped here
        // a second time. Present only when a caller sent one: every other
        // caller hands `{ object, id }` and reaches `deleteData` as before.
        const expectedVersion = params?.expectedVersion;
        if (protocol && typeof protocol.deleteData === 'function') {
            return await protocol.deleteData({
                object: params.object,
                id: params.id,
                ...(expectedVersion !== undefined ? { expectedVersion } : {}),
                ...(scopeId ? { environmentId: scopeId } : {}),
                context: executionContext,
            });
        }
        // [#23265] The fallback below deletes by id and nothing else, so it
        // cannot judge a version. A caller who sent one is refused `501`
        // before anything is read, never deleted unguarded: that is the very
        // drop the arm above just closed. The `/meta` save refuses a
        // precondition its fallback writer cannot honour the same way.
        if (expectedVersion !== undefined) {
            throw {
                statusCode: 501,
                message: 'This host has no protocol deleteData, so it cannot honour ?expectedVersion or If-Match on a '
                    + 'delete. Send the delete without them, or delete through a host whose protocol implements deleteData.',
            };
        }
        if (ql && typeof ql.delete === 'function') {
            // [#5138] There was NO existence check here: the delete ran and the
            // answer was `200 { deleted: true }` for any string in the path, so
            // a typo'd id, an already-deleted row and a real deletion were
            // indistinguishable — the exact shape #4435 removed from the
            // protocol's `deleteData`, still live on the path that stands in
            // for it. The "assume it worked" answer is the worst of the three
            // this fallback gave, because an integrator reading 200 records the
            // cleanup as done.
            //
            // The existence PROBE is a `find`, not a read of what `ql.delete`
            // returned. `deleteData` can read its result because `IDataDriver.
            // delete` declares `Promise<boolean>` ("true if deleted, false if
            // not found"); `ql` here is the ObjectQL ENGINE (or, on the MCP
            // multi-env path, a raw driver), and `IDataEngine.delete` declares
            // `Promise<any>` — the engine passes its driver's result through
            // the hook chain and returns `opCtx.result`. Testing that for
            // `=== false` would be reading a signal the contract does not
            // promise, which fails silently in the direction this issue is
            // about: back to reporting a delete that removed nothing. The probe
            // is the same one the sibling `get`/`update` fallbacks already run.
            let all = await ql.find(params.object, findOpts({ where: { id: params.id }, limit: 1 }));
            if (all && (all as any).value) all = (all as any).value;
            if (!all) all = [];
            const existing = (all as any[]).find((i: any) => i.id === params.id);
            if (!existing) throw recordNotFoundError(params.object, params.id, executionContext);
            // [#28782] The create arm's carrier, for a delete that landed.
            let stale: SummaryRecomputeRefusal | undefined;
            await ql.delete(params.object, findOpts({ where: { id: params.id } }))
                .catch((e: unknown) => { stale = staleSummaryRefusalOrThrow(e); });
            // [#5581] `success`, not `deleted`. The success body was the other
            // half of the same "one `callData`, two answers" defect #5138 fixed
            // on the not-found side: the protocol path returns the SPEC's shape
            // (`DeleteDataResponseSchema` — `{ object, id, success }`,
            // `packages/spec/src/api/protocol.zod.ts:472`) and this fallback
            // returned `{ object, id, deleted: true }` — `success` missing, and
            // `deleted` declared nowhere in the spec. A client written against
            // the declared shape read `success === undefined` off an HTTP 200
            // on any deployment that did not register the `protocol` slot, and
            // had no way to tell which path had served it.
            //
            // The spec is the authority, not this literal: `success` is what
            // `DeleteDataResponseSchema` declares, what the protocol path has
            // returned since #4435, and what the public HTTP docs already
            // document (`content/docs/protocol/kernel/http-protocol.mdx`).
            // Teaching consumers to read `success ?? deleted` would have been
            // the contract-first-forbidden shape — two spellings of one fact,
            // kept alive by every reader.
            const answer = { object: params.object, id: params.id, success: true };
            if (stale) throw withEarnedAnswer(stale, answer);
            return answer;
        }
        throw { statusCode: 503, message: 'Data service not available' };
    }

    if (action === 'query' || action === 'find') {
        // Build query: use explicit params.query if provided, otherwise extract
        // query fields from params. Shared by both paths below — the fallback
        // must serve the SAME request the protocol path would have served.
        const query = params.query || (() => {
            const { object, ...rest } = params;
            return rest;
        })();
        // [latest per group] The engine's one-row-per-group request, when an
        // in-process door (the MCP tools) set it on `params` under the
        // engine's own symbol key — never a wire key. Handed to `findData` on
        // its request under the same key, and read back: a read that comes back
        // without the engine's outcome on it was not served as one row per
        // group, and its rows are no answer.
        const latestPer = (params as Record<symbol, unknown> | undefined)?.[LATEST_PER] as LatestPerRequest | undefined;
        if (protocol && typeof protocol.findData === 'function') {
            if (latestPer === undefined) {
                return await protocol.findData({ object: params.object, query, context: executionContext });
            }
            const answer = await protocol.findData({ object: params.object, query, context: executionContext, [LATEST_PER]: latestPer });
            if (latestPer.outcome?.kind !== 'served') {
                throw {
                    statusCode: 500,
                    message: `The one-row-per-group read of '${params.object}' came back without being served as one row `
                        + 'per group, so its rows are not the answer and none is returned.',
                };
            }
            return answer;
        }
        if (latestPer !== undefined) {
            // The fallback below serves canonical QueryAST keys only; one row
            // per group is the engine's window, reached through `findData`.
            throw {
                statusCode: 501,
                message: `Data query fallback cannot serve one row per group of '${params.object}': the protocol service `
                    + '(metadata-protocol plugin) is not registered, and only its findData carries that read to the engine.',
            };
        }
        if (ql) {
            // [#4386] This fallback used to pass only `{ context }` — the
            // caller's entire query (where/orderBy/limit/…) was dropped and the
            // FULL table came back as an ordinary-looking `{ records, total }`.
            // Serve the canonical QueryAST keys both possible recipients
            // actually execute (`ql` here is the engine, or on the MCP
            // multi-env path a RAW driver reading a QueryAST — same canonical
            // keys by design). Anything else — wire spellings (`sort`,
            // `select`, …) that need the protocol layer's fold/lowering, or
            // capabilities a raw driver would silently drop (`search`,
            // `expand`) — is refused loudly rather than part-served: a
            // fallback that cannot reproduce the query's semantics must not
            // pretend to (route-ownership rule 3).
            const FALLBACK_QUERY_KEYS = ['where', 'fields', 'orderBy', 'limit', 'offset'];
            const bag: any = {};
            const unservable: string[] = [];
            for (const [k, v] of Object.entries((query ?? {}) as Record<string, unknown>)) {
                if (v == null) continue;
                // `context` is SERVER-derived on this path, same as findData's
                // unconditional `delete options.context` — a caller-supplied
                // one is dropped, never an error and never honoured.
                if (k === 'context') continue;
                if (FALLBACK_QUERY_KEYS.includes(k)) bag[k] = v;
                else unservable.push(k);
            }
            if (unservable.length > 0) {
                throw {
                    statusCode: 501,
                    message: `Data query fallback cannot serve ${unservable.map((k) => `'${k}'`).join(', ')}: ` +
                        'the protocol service (metadata-protocol plugin) is not registered, and without its ' +
                        `normalization this path serves only canonical QueryAST keys (${FALLBACK_QUERY_KEYS.join(', ')}).`,
                };
            }
            // [#22823] …and each nested-relation condition's TARGET, before the
            // engine reads it — the protocol path asks the same of the same
            // sites (`refuseUnservedRelationTarget`).
            await refuseUnservedRelationTargets(deps, requestContext, ql, params.object, bag.where, scopeId, { isObjectPackageDisabled, exposureGated });
            // …and the `internal: true` evaluate refusal for every caller, as
            // the protocol path asks it inside `findData` — the engine's one
            // definition (see the `aggregate` arm). A raw driver on the MCP
            // multi-env path carries no such member and is not an engine.
            assertNoInternalFieldEvaluatedBy(ql, params.object, bag);
            let all = await ql.find(params.object, findOpts(bag));
            if (!Array.isArray(all) && all && (all as any).value) all = (all as any).value;
            if (!all) all = [];
            return { object: params.object, records: all, total: all.length };
        }
        throw { statusCode: 503, message: 'Data service not available' };
    }

    if (action === 'aggregate') {
        // Aggregate MUST run through the ObjectQL ENGINE (never the raw
        // `dataDriver` the MCP bridge threads through for the other verbs):
        // only the engine's middleware chain injects RLS/tenant scoping and
        // the FLS aggregate-input gate. A raw driver.aggregate() would
        // evaluate the query verbatim over every row.
        //
        // At least one aggregation is REQUIRED: with neither aggregations
        // nor groupBy the engine's in-memory path degrades to raw rows,
        // and the FLS result masker does not cover the `aggregate` op —
        // grouped/aggregated output must stay the only thing this action
        // can ever return.
        if (!Array.isArray(params.aggregations) || params.aggregations.length === 0) {
            throw { statusCode: 400, message: 'aggregate requires at least one aggregation' };
        }
        const engine = (await deps.getObjectQL(requestContext, scopeId))
            ?? await deps.resolveService(requestContext, 'objectql', scopeId).catch(() => null);
        if (engine && typeof engine.aggregate === 'function') {
            // [#22823] This arm runs on no protocol data method, so it is the engine's door on
            // every assembly: each nested-relation condition's TARGET in `where`
            // is asked before the engine aggregates, as the query fallback asks
            // it (the engine lowers relation conditions in `where` only, never
            // in an aggregation's own `filter`).
            await refuseUnservedRelationTargets(deps, requestContext, engine, params.object, params.where, scopeId, { isObjectPackageDisabled, exposureGated });
            // The `internal: true` evaluate refusal — a filter (`where`, an
            // aggregation's own `filter`), a group key or an aggregation operand
            // on such a field — asked of the ENGINE's one definition
            // (`QueryEvaluationGate` on the `objectql` slot contract), the one
            // the data door asks too, so the refusal is the door's word for
            // word whether or not this host registers a `protocol` service.
            // `engine.aggregate` applies it itself to every non-system caller;
            // it is asked here as well so a system context this arm admits is
            // refused like every caller at the door. ⛔ Never a copy of the
            // walk here (route-ownership rule 1). The probe tolerates a test
            // double or foreign engine without the member, which then answers
            // for itself.
            assertNoInternalFieldEvaluatedBy(engine, params.object, {
                where: params.where,
                groupBy: params.groupBy,
                aggregations: params.aggregations,
            });
            // [aggregate order and cut] The engine's order-cut-count request,
            // when an in-process door (the MCP tools) set it on `params` under
            // the engine's own symbol key — never a wire key. Handed to the
            // engine as its read option and read back: a read that comes back
            // without the engine's outcome on it was not ordered and cut in
            // the driver's statement, and its rows are no answer.
            const orderCut = (params as Record<symbol, unknown> | undefined)?.[AGGREGATE_ORDER_CUT] as AggregateOrderCutRequest | undefined;
            const rows = await engine.aggregate(
                params.object,
                {
                    ...(params.where ? { where: params.where } : {}),
                    ...(params.groupBy ? { groupBy: params.groupBy } : {}),
                    ...(params.aggregations ? { aggregations: params.aggregations } : {}),
                    ...(params.timezone ? { timezone: params.timezone } : {}),
                    ...(executionContext ? { context: executionContext } : {}),
                },
                ...(orderCut !== undefined
                    ? [{ [AGGREGATE_ORDER_CUT]: orderCut } as Parameters<typeof engine.aggregate>[2]] as const
                    : [] as const),
            );
            if (orderCut === undefined) return { object: params.object, rows: rows ?? [] };
            if (orderCut.outcome?.kind !== 'served') {
                throw {
                    statusCode: 500,
                    message: `The ordered and cut aggregate of '${params.object}' came back without being served by the `
                        + 'driver\'s own statement, so its rows are not the answer and none is returned.',
                };
            }
            return { object: params.object, rows: rows ?? [], totalGroups: orderCut.outcome.totalGroups };
        }
        throw { statusCode: 503, message: 'Data service not available' };
    }

    // [#5856] `batch` deliberately has NO arm here. It used to answer
    // `{ object, results: [] }` — an HTTP 200 whose body a consumer cannot
    // tell apart from "the batch ran and matched nothing" — on a path that
    // opened no transaction and wrote nothing. Its safety was never its own:
    // no caller of `callData` can spell `batch` (`domains/data.ts` compares
    // `parts[1]` against the literal `'query'`; `domains/mcp.ts`,
    // `domains/actions.ts` and `invokeBusinessAction` pass literals; the
    // declarative endpoint executor is bounded by
    // `ApiEndpointSchema.objectParams.operation`, a closed enum of
    // find/get/create/update/delete; and `callData` is not part of this
    // package's export surface), so the arm's only live effect was to
    // pre-decide — wrongly — what the FIRST caller to arrive would get:
    // a silent success where every other unhandled action gets a loud
    // refusal. Removed under ADR-0049 enforce-or-remove, so `batch` falls to
    // the same 400 as any other unknown action. Batching itself is untouched
    // and keeps its ONE owner (route-ownership rule 1): both the atomic
    // cross-object `POST /batch` and the per-object `POST /data/:object/batch`
    // are mounted by `@objectstack/rest`'s `registerBatchEndpoints`
    // (ADR-0119) — which is exactly why this dispatcher answers
    // `capabilities.transactionalBatch: false` (#5672,
    // `http-dispatcher.ts`). Pinned by
    // `action-execution-calldata-batch-retired.test.ts`.
    throw { statusCode: 400, message: `Unknown data action: ${action}` };
}

/**
 * [ADR-0066 D4] Shared capability gate for an action invocation. Returns a
 * human-readable error string when the caller's `systemPermissions` don't
 * cover the action's declared `requiredPermissions`, or `null` when allowed.
 * System/engine self-invocation (`isSystem`) bypasses; an action without
 * `requiredPermissions` is ungated. Single-sourced so the REST `/actions/...`
 * route and the MCP `run_action` bridge enforce the SAME declaration.
 */
export function actionPermissionError(_deps: ActionExecutionDeps, actionDef: any, ec: any, objectName?: string): string | null {
    const required: string[] = Array.isArray(actionDef?.requiredPermissions)
        ? actionDef.requiredPermissions
        : [];
    if (required.length === 0) return null;
    if (ec?.isSystem) return null;
    const missing = missingCapabilities(required, ec);
    if (missing.length === 0) return null;
    const on = objectName ? ` on '${objectName}'` : '';
    return (
        `Action '${actionDef?.name ?? 'unknown'}'${on} requires capability ` +
        `[${required.join(', ')}] — caller is missing [${missing.join(', ')}]`
    );
}

/**
 * [#30771] {@link actionPermissionError} as the ADR-0112 refusal the MCP
 * `run_action` door throws: `403`, the standard code for it, and the gate's
 * own sentence — the status `POST /actions/...` answers for the same
 * declaration. `null` when the gate admits the caller. One reading of one
 * declaration, so the by-name call and the MCP tool layer's scoped pre-screen
 * (`McpActionBridge.capabilityRefusal`) answer a gated action alike.
 */
export interface ActionPermissionRefusal {
    code: string;
    status: 403;
    message: string;
}

export function actionPermissionRefusal(
    deps: ActionExecutionDeps,
    actionDef: any,
    ec: any,
    objectName?: string,
): ActionPermissionRefusal | null {
    const message = actionPermissionError(deps, actionDef, ec, objectName);
    return message ? { code: standardErrorCodeForHttpStatus(403), status: 403, message } : null;
}

/**
 * [ADR-0126 §8 item 2] The activation refusal a DISABLED packaged action is
 * answered with — `409 ACTION_DISABLED`.
 *
 * ## Why 409, and why its own code
 *
 * The artifact exists and is well-formed; only its current STATE conflicts with
 * running it, and flipping the switch makes the identical request succeed —
 * 409's meaning, and the same reading `FLOW_DISABLED` got in the #9378 table.
 * The code is the action's own rather than a borrowed `FLOW_DISABLED`: a
 * `script` action refused under a code naming a flow would send an operator
 * looking for a flow that does not exist, and a machine-readable surface must
 * not lie about which artifact it is talking about (Route & surface ownership
 * rule 4). It joins the `*_DISABLED` family already registered in the ADR-0112
 * ledger (`FLOW_DISABLED`, `OBJECT_API_DISABLED`, `OBJECT_PACKAGE_DISABLED`) —
 * one census row, no new condition class.
 */
export const ACTION_DISABLED_CODE = 'ACTION_DISABLED';
export const ACTION_DISABLED_STATUS = 409;

/** The shape both doors serve — the wire envelope's three fields (ADR-0112). */
export interface DisabledActionRefusal {
    code: typeof ACTION_DISABLED_CODE;
    status: typeof ACTION_DISABLED_STATUS;
    message: string;
}

/**
 * [ADR-0126 §8 item 2] THE CONSULT POINT for the action activation ledger —
 * asked by every door that dispatches a DECLARED action.
 *
 * ## Where this sits, and why it is not one seam deeper
 *
 * The flow leg could put its consult at `execute()`, "the one seam every entry
 * path crosses". Actions have no such seam that can answer the question: the
 * two per-type primitives below it (`executeRegisteredAction` →
 * `ql.executeAction`, and `dispatchFlowAction`) are addressed by HANDLER KEY
 * and by target flow name respectively, and ADR-0110 D2 is explicit that a
 * registration key is NOT an action's identity ("`AppPlugin` auto-registers
 * body actions under `name`, while user code registers a target-bound script
 * action under `target`"). The ledger addresses the declarative NAME, so the
 * consult belongs exactly where a resolved DECLARATION exists: the REST
 * `/actions` door and the MCP `run_action` bridge, each pinned by its own test.
 * Placing it lower would silently miss every target-bound action — a gate that
 * looks present and is not.
 *
 * ⚠️ ObjectQL's `ScopedRepo.execute()` — a hook/action BODY reaching another
 * handler in-process via `ctx.api.object(x).execute(...)` — is the third
 * `executeAction` caller and is deliberately NOT a consult point: it dispatches
 * by key with no declaration, carries no caller identity, and is package code
 * calling package code (the class ADR-0126 §2 keeps outside the model for
 * `hook`). Recorded rather than left to be discovered.
 *
 * ## Ordering: authorization first, activation second
 *
 * Both doors call this AFTER the ADR-0066 D4 capability gate. An unentitled
 * caller therefore learns nothing about which packaged actions this
 * installation has switched off — the same reason `/automation`'s gates run
 * ahead of its service probe (a 403 must not become an oracle).
 *
 * Returns `undefined` when the action may run. An engine that cannot answer
 * (no `isActionEnabled` — a host on an older engine, or a test double) yields
 * `undefined` too: absence of a ledger means the packaged default, ACTIVE
 * (ADR-0126 §4), which is what a stock boot has always done.
 */
export function disabledActionRefusal(
    _deps: ActionExecutionDeps,
    ql: any,
    actionDef: any,
): DisabledActionRefusal | undefined {
    const name = actionDef?.name;
    if (typeof name !== 'string' || name === '') return undefined;
    if (typeof ql?.isActionEnabled !== 'function') return undefined;
    if (ql.isActionEnabled(name) !== false) return undefined;

    // The SENTENCE is the engine's (`describeDisabledAction`), so both doors
    // state one refusal instead of two that agree today; the fallback covers an
    // engine that answers the boolean but not the prose. [#27842] Both are
    // written for the person who clicked: no table, no ADR (the engine logs
    // those when it is asked for the sentence; the code rides the envelope).
    const message = typeof ql.describeDisabledAction === 'function'
        ? String(ql.describeDisabledAction(name))
        : 'This action is turned off for this deployment.';
    return { code: ACTION_DISABLED_CODE, status: ACTION_DISABLED_STATUS, message };
}

/**
 * [#2849 / ADR-0011] AI-exposure gate: every action at an AI door, and a
 * script or body action at every door for an AI service account (ADR-0151
 * Non-goals; `action-dispatch.ts`). Returns a human-readable error string
 * unless the action's author explicitly opted it into the AI surface with
 * `ai.exposed: true`, or `null` when exposed.
 *
 * This gate is the REAL agent-facing boundary for actions: script/body
 * handlers execute as TRUSTED application code (the engine facade and
 * `ctx.api` run `isSystem` — see {@link buildActionExecutionContext}), so once
 * invoked, a body's reads/writes are NOT bounded by the caller's RLS/FLS or an
 * agent's data ceiling (ADR-0090 D10). The author's explicit opt-in — not a
 * data-layer backstop — therefore decides what AI may trigger. Fail-closed by
 * default.
 */
export function actionAiExposureError(_deps: ActionExecutionDeps, actionDef: any, objectName?: string): string | null {
    if (actionIsAiExposed(actionDef)) return null;
    const on = objectName ? ` on '${objectName}'` : '';
    return (
        `Action '${actionDef?.name ?? 'unknown'}'${on} is not exposed to AI — ` +
        `the app author must opt it in with \`ai: { exposed: true, description: … }\``
    );
}

/**
 * [#15079] The one row-level `operation` the spec admits (`ActionSchema.
 * operation`, `z.enum(['update'])` — #14092, maintainer ruling 2026-09-01).
 * Named rather than inlined so the predicate below, the two doors and their
 * pins all read ONE spelling.
 */
export const DECLARATIVE_UPDATE_OPERATION = 'update';

/**
 * [#15079] Is this the DECLARATIVE single-record field write?
 *
 * ## `operation` is read BEFORE `type` — everywhere, without exception
 *
 * This is contract point 1 of the executor contract pinned on the spec half
 * (PR #15077), and it is a rule about ORDER, not just about a new branch. The
 * declarative write is spelled as a key PARALLEL to `type`: `type` answers
 * WHERE an action dispatches (`'script'` = the platform action route, which is
 * where the write is performed) and `operation` answers WHAT the platform does
 * there. Its parsed shape is therefore always `{ type: 'script', operation:
 * 'update', patch }` — `type` carries no information at all for it, and the
 * spec refuses every other explicit `type` beside it.
 *
 * So a `type`-keyed reader that runs first gets the RIGHT answer to the WRONG
 * question: `isHeadlessInvokableAction` sees a `script` action with neither
 * `target` nor `body` and says "not invokable"; `headlessActionTypeError` would
 * hand a Studio-authored `type: 'flow'` + `operation: 'update'` row the flow
 * prescription. Both are the same defect — the executor's own discriminator
 * consulted second. Every reader below asks this function first.
 *
 * Deliberately a bare equality on the declared key, with no `type` clause: an
 * action carrying `operation: 'update'` IS the declarative write, whatever
 * `type` says. Data at rest that never went through `ActionSchema` (a Studio
 * row, a `strict: false` bundle) is exactly the population where the two keys
 * can contradict, and the ruling's answer for it is `operation`.
 */
export function isDeclarativeUpdateAction(action: any): boolean {
    return action?.operation === DECLARATIVE_UPDATE_OPERATION;
}

/**
 * Whether an action has a headless invocation path (so MCP can run it).
 * Mirrors the supported-type set of the (now cloud-side) action-tools
 * bridge: `script` needs a handler binding (`target`) or an inline `body`;
 * `flow` needs a `target` and an automation service. UI-only types
 * (`url`, `modal`, `form`) and `api` have no server dispatch here.
 *
 * [#15079] …and the DECLARATIVE update is invokable with none of those: it
 * carries no handler binding by construction (the spec refuses `target` and
 * `body` beside `operation: 'update'`), because the platform performs the
 * write. Read first, per {@link isDeclarativeUpdateAction} — the `script` arm
 * below answers `false` for it, which would have hidden every declarative
 * update action from the MCP `run_action` bridge's listing while the HTTP door
 * ran it. That divergence is the failure the card names these predicates to
 * prevent.
 */
export function isHeadlessInvokableAction(_deps: ActionExecutionDeps, action: any, hasAutomation: boolean): boolean {
    if (isDeclarativeUpdateAction(action)) return true;
    const type: string = action?.type ?? 'script';
    if (type === 'script') return Boolean(action?.target || action?.body);
    if (type === 'flow') return Boolean(action?.target) && hasAutomation;
    // [#27506] A same-origin `api` action IS server-dispatched: the door
    // forwards it in-process to its declared `target` (see
    // {@link forwardApiAction}). An off-origin one stays browser-only.
    if (type === 'api') return isSameOriginApiTarget(action?.target);
    return false;
}

/**
 * The action types a headless caller can actually invoke through a server
 * dispatch — the two {@link isHeadlessInvokableAction} accepts. Kept next to
 * it so the predicate and the explanation below can never drift apart.
 *
 * [#15079] Deliberately still a set of TYPES, and deliberately not consulted
 * for the declarative update: `operation` is not a type, and adding `'update'`
 * here would be the member spelling the ruling rejected. What learned
 * `operation` is the READER — {@link headlessActionTypeError} asks
 * {@link isDeclarativeUpdateAction} before it reaches this set, so an update
 * action never has its `type` classified at all.
 */
const SERVER_DISPATCHED_ACTION_TYPES: ReadonlySet<string> = new Set(['script', 'flow']);

// ── `type: 'api'` — the same-origin forward (#27506) ─────────────────────────
//
// Ruling 6499781492 on #27506 (Sales, 2026-10-29, option C in three steps):
// a `type: 'api'` action whose `target` is a SAME-ORIGIN path is dispatched
// through the two action doors like every other declared action. The door
// runs its existing gates — the anonymous floor, the ADR-0066 D4 capability
// gate, the ADR-0126 §8 activation consult, the param contract, the subject
// load — and then forwards the request IN-PROCESS to the declared `target`,
// with the body assembled from the declaration (`recordIdParam` /
// `recordIdField` / `bodyShape` / `bodyExtra` / `method`, the console's own
// rules) and the caller's credentials carried across. The target endpoint
// still authorizes the caller itself (ADR-0066 D4), so the forward adds a
// consult point, never a privilege.
//
// Why this exists: before this change the switch in `sys_metadata_activation`
// could not reach an api action at all — the console fetched `target`
// directly, so "Ban User switched off" still banned (#27506), and the MCP
// `run_action` bridge refused the type outright, so an agent could not do
// what a human click could (North Star §4: one system for people and
// agents). ADR-0066 D4's 2026-07 scope note ("fetched by the browser
// directly and never passes through that route") is amended by #27610; this
// PR lands after it.
//
// What stays browser-only: an api action whose `target` names ANOTHER origin
// (`https://…`). The platform never sees that request, so the door refuses
// it (`headlessActionTypeError`), MCP does not list it, and the activation
// write door refuses to flip it with the reason spelled out
// (`offOriginApiActivationRefusal`) rather than recording a switch that
// would never take effect.

/** `true` for a `target` the server can forward to: a path on this origin. */
export function isSameOriginApiTarget(target: unknown): target is string {
    if (typeof target !== 'string' || target.length < 2) return false;
    if (!target.startsWith('/')) return false;
    // `//host` is protocol-relative (another origin); `/\` is the same thing
    // spelled for browsers that treat a backslash as a slash.
    const second = target.charAt(1);
    return second !== '/' && second !== '\\';
}

/**
 * Why the activation ledger cannot switch THIS api action — `null` when it
 * can (every non-api action, and every same-origin api action).
 *
 * An off-origin api action is executed by the browser against a host the
 * platform never sees, so a ledger row for it would be a switch nobody
 * consults: the panel would show it off and the click would keep working,
 * which is exactly the #27506 defect in a second spelling. The write door
 * refuses the flip with this sentence instead (ADR-0126 §8 item 2 names a
 * consult point AT DISPATCH; this action has no dispatch on this server).
 */
export function offOriginApiActivationRefusal(action: any, objectName?: string): string | null {
    if (action?.type !== 'api' || isSameOriginApiTarget(action?.target)) return null;
    const name: string = action?.name ?? 'unknown';
    const on = objectName ? ` on '${objectName}'` : '';
    const target: string | undefined = typeof action?.target === 'string' ? action.target : undefined;
    return (
        `Action '${name}'${on} is \`type: 'api'\` with an off-origin \`target\`${target ? ` ('${target}')` : ''}: ` +
        `the browser calls that origin directly and this server never sees the request, so the packaged-metadata ` +
        `activation ledger (sys_metadata_activation, ADR-0126 §8) has no dispatch point at which to refuse it. ` +
        `The switch is refused rather than recorded as one that would not take effect. Point the action at a ` +
        `same-origin path (starting with \`/\`) to make it switchable, or remove the action from the app.`
    );
}

/** The request headers the forward carries across from the caller, lower-case. */
const API_FORWARD_HEADER_ALLOWLIST: ReadonlySet<string> = new Set([
    // Identity — the target authorizes the SAME principal the door admitted.
    'authorization', 'cookie', 'x-admin-session-token', 'x-tenant-id', 'x-environment-id', 'x-api-key',
    // What a browser's own fetch would carry, so a target's origin / CSRF
    // check sees the caller's browser, not the server talking to itself.
    'origin', 'referer', 'user-agent', 'accept-language',
    // Proxy provenance, carried AS THE CALLER SENT IT for a target that
    // rate-limits or logs by it — the target applies its own `server.trustProxy`
    // to these, exactly as it does to a direct request. ⛔ This door never
    // reads them itself: the forwarded URL's host is the `Host` header (see
    // {@link forwardApiAction}), because a caller-controlled
    // `X-Forwarded-Host` / `X-Forwarded-Proto` is attacker input unless the
    // deployment declared `server.trustProxy` (`security/inbound-rate-limit.ts`),
    // and this seam has no view of that declaration.
    'x-forwarded-for', 'x-forwarded-proto', 'x-forwarded-host', 'x-real-ip', 'x-request-id',
]);

/**
 * [ADR-0090 D10 rule 5] The caller's identity headers, of
 * {@link API_FORWARD_HEADER_ALLOWLIST}: dropped from a forward that carries an
 * agent forward credential, so the agent's token never reaches the target and
 * the target reads exactly one credential, the one the server minted.
 */
const API_FORWARD_IDENTITY_HEADERS: ReadonlySet<string> = new Set([
    'authorization', 'cookie', 'x-admin-session-token', 'x-api-key',
]);

/**
 * Marks a forwarded request so a `target` that is itself an action door
 * cannot loop: the door refuses a request already carrying it.
 */
export const API_FORWARD_MARK_HEADER = 'x-objectstack-action-forward';

/**
 * [#32658, #32887] The declared environment header (`X-Environment-Id`,
 * lower-case as the forward's header bag spells it): what a host's
 * `kernel-resolver` reads to place a request in its environment, written onto
 * a forward from the environment its request was placed in
 * ({@link forwardApiAction}'s `routing`).
 */
const API_FORWARD_ENVIRONMENT_HEADER = 'x-environment-id';

/** The response headers relayed back to the caller — the credential rotations. */
const API_FORWARD_RELAYED_RESPONSE_HEADERS: readonly string[] = [
    // better-auth's bearer lane (`bearer()` emits `set-auth-token`; #8243's
    // rotation emits `set-admin-session-token`).
    'set-auth-token', 'set-admin-session-token',
];

export type ApiActionRequest = {
    method: string;
    path: string;
    body?: Record<string, unknown>;
};

export type ApiActionRequestRefusal = { status: 400; message: string };

/** The token grammar the console's runner resolves (`${scope.path}`), one scope map. */
function substituteApiTargetTokens(template: string, scopes: Record<string, unknown>): string {
    if (template.indexOf('${') === -1) return template;
    const pattern = new RegExp(`\\$\\{(${Object.keys(scopes).join('|')})\\.([\\w.]+)\\}`, 'g');
    return template.replace(pattern, (match, scope: string, path: string) => {
        const value = path.split('.').reduce<unknown>(
            (acc, key) => (acc == null ? undefined : (acc as Record<string, unknown>)[key]),
            scopes[scope],
        );
        // A `ctx` path the server does not carry (`ctx.selection.*`, a page's
        // own keys) is LEFT IN PLACE so the caller refuses it by name, where
        // the console blanks it; a missing `param` is blank on both.
        if (value === undefined && scope === 'ctx') return match;
        return value == null ? '' : encodeURIComponent(String(value));
    });
}

/**
 * The console's page-variable syntax (`ui/packages/.../resolvePageVarTokens.ts`):
 * `{{page.<path>}}`, whitespace tolerated inside the braces. Only this spelling
 * is a browser-only token; any other `{{…}}` is the author's literal text.
 */
const PAGE_VAR_TOKEN_RE = /\{\{\s*page\.[A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*\s*\}\}/;

/** Does any string in this value still carry a `{{page.x}}` token? */
function carriesPageToken(value: unknown): boolean {
    if (typeof value === 'string') return PAGE_VAR_TOKEN_RE.test(value);
    if (Array.isArray(value)) return value.some(carriesPageToken);
    if (value && typeof value === 'object') return Object.values(value as Record<string, unknown>).some(carriesPageToken);
    return false;
}

/**
 * [#3447] The decision-output param family: `outputs.<key>`, one param per
 * output an approval node declares (`decisionOutputs`), filled in by the
 * approver while deciding. The key set belongs to the pending request, not to
 * the action, so no `params` list can declare it. A `type: 'api'` request
 * folds the family into its body's `outputs` object
 * ({@link buildApiActionRequest}), the body the approvals decide routes read,
 * and the param contract admits exactly what folds
 * ({@link foldsApiDecisionOutputs}; ADR-0104 D2, amended 2026-10-30). The
 * console's api handler folds the same family by the same rule.
 */
const API_DECISION_OUTPUT_PREFIX = 'outputs.';

/** Is `key` a member of the `outputs.<key>` family — the prefix and a non-empty key? */
export function isApiDecisionOutputParam(key: string): boolean {
    return key.startsWith(API_DECISION_OUTPUT_PREFIX) && key.length > API_DECISION_OUTPUT_PREFIX.length;
}

/** The `bodyShape.wrap` key an api request nests its params under, when the declaration names one. */
function apiBodyWrap(action: any): string | undefined {
    return action?.bodyShape && typeof action.bodyShape === 'object' && typeof action.bodyShape.wrap === 'string' && action.bodyShape.wrap
        ? action.bodyShape.wrap
        : undefined;
}

/**
 * [#27738] Does this action's request fold the `outputs.<key>` family? Only a
 * forwarded `type: 'api'` action whose params sit flat in its body. Under
 * `bodyShape.wrap` the params are nested and the fold never reaches them, and
 * a declarative update (`operation: 'update'`, whatever its `type` says)
 * writes its bag to the row instead of sending it anywhere — so for both, and
 * for every other type, the family stays an unknown param.
 */
export function foldsApiDecisionOutputs(action: any): boolean {
    return !isDeclarativeUpdateAction(action) && action?.type === 'api' && apiBodyWrap(action) === undefined;
}

/**
 * Which record input does this partly built forward `path` still lack, by its
 * `{field}` tokens? `recordId` when the caller named no record, otherwise the
 * field the record has no value for; `undefined` when every token resolved.
 * Read after `${…}` and `{{…}}` are refused, so a brace pair left here is a
 * `{field}` token.
 */
function unresolvedApiTargetRecordInput(path: string, routedRecordId: unknown): string | undefined {
    const match = /\{([a-z_][a-z0-9_]*)\}/i.exec(path);
    if (!match) return undefined;
    return routedRecordId === undefined ? 'recordId' : match[1];
}

/** The refusal for a `target` record token the dispatch inputs left unresolved: nothing is forwarded. */
function unresolvedApiTargetRecordRefusal(name: string, target: string, missing: string): ApiActionRequestRefusal {
    return {
        status: 400,
        message: missing === 'recordId'
            ? `Action '${name}' has a \`target\` ('${target}') that names its record, and no \`recordId\` was given. ` +
                `Pass the id of the record to run it on as \`recordId\`. The request was not sent.`
            : `Action '${name}' has a \`target\` ('${target}') that reads \`${missing}\` from its record, and this ` +
                `record has no value for it. The request was not sent.`,
    };
}

/**
 * [#29881] The refusal for an action declared `execution: 'perRecord'` called
 * with no record id (an empty one is none): `undefined` when the action is not
 * declared per-record, or an id was given. The declaration is the action's own
 * statement that its body runs on ONE record (`ActionSchema.execution`), so a
 * call naming none is refused at the door, naming `recordId`, before anything
 * runs — the #28932 shape, read from the declaration instead of a `target`
 * token. Without it the body ran and failed on its own: a flow endpoint
 * answered `400 FLOW_FAILED` naming the flow's internal node.
 *
 * Read by the api arm ({@link buildApiActionRequest}) and the flow arm
 * ({@link dispatchFlowAction}); both doors reach both. An `aggregate` action,
 * or one that declares no `execution`, runs record-less as before (#29173).
 */
export function perRecordActionRecordIdRefusal(action: any, recordId: unknown): ApiActionRequestRefusal | undefined {
    if (action?.execution !== 'perRecord') return undefined;
    if (recordId !== undefined && recordId !== null && recordId !== '') return undefined;
    const name: string = action?.name ?? 'unknown';
    return {
        status: 400,
        message:
            `Action '${name}' is declared \`execution: 'perRecord'\` — it runs on one record — and no \`recordId\` was given. ` +
            `Pass the id of the record to run it on as \`recordId\`. Nothing was run.`,
    };
}

/**
 * Assemble the request a same-origin `type: 'api'` action makes — method,
 * path and JSON body — from its DECLARATION and the dispatch inputs, by the
 * same rules the console's api handler applies at a click
 * (`useConsoleActionRuntime.tsx` `apiHandler`, kept in step by #27611):
 *
 *  1. `target` interpolation: `${param.X}` from the params bag, `${ctx.X}` from
 *     the caller (`ctx.recordId`, `ctx.user.id`, `ctx.org.id`, and
 *     `ctx.browserTimeZone` from the request's `browserTimeZone` member, #41301,
 *     which only the browser holds; `ctx.origin` /
 *     `ctx.apiBase` are `''` on the server, as they are for a same-origin
 *     console), values percent-encoded; then `{field}` from the subject row.
 *     A record token neither can fill — no `recordId` given (an empty one is
 *     none), or a row with no value for the field — is REFUSED naming the
 *     missing input, never blanked or forwarded as written: that path reaches
 *     no route, and its 404 would say the endpoint does not exist.
 *  2. The body: the params bag, flat or under `bodyShape.wrap`; the `outputs.*`
 *     fold (#3447); `recordIdParam` seeded from the subject row's
 *     `recordIdField` (default `id`) — or REFUSED when the row cannot supply it
 *     (#8018: a request that names no record is not sent and hoped about);
 *     `organizationId` for an `/api/v1/auth/` target from the caller's active
 *     organization; `bodyExtra` merged LAST.
 *  3. `method` (default `POST`); no body on `DELETE`.
 *
 * Two things a click can resolve and the server cannot are REFUSED, not
 * blanked: a `${ctx.selection.*}` / unknown token left in the path, and a
 * `{{page.<var>}}` token in the params or `bodyExtra` — those are page
 * variables that exist only in the browser. The refusal names them so the
 * author (or #27611's console path) knows what to supply.
 */
export function buildApiActionRequest(
    action: any,
    input: {
        recordId?: string;
        record?: Record<string, unknown> | null;
        params: Record<string, unknown>;
        ec: any;
        /** [#41301] The caller's browser time zone, the `/actions` body's `browserTimeZone`. */
        browserTimeZone?: string;
    },
): ApiActionRequest | ApiActionRequestRefusal {
    const name: string = action?.name ?? 'unknown';
    const target: string = action.target;
    const ec = input.ec ?? {};
    const organizationId: string | undefined =
        typeof ec.tenantId === 'string' && ec.tenantId ? ec.tenantId
        : typeof ec.organizationId === 'string' && ec.organizationId ? ec.organizationId
        : undefined;

    // ── 1. the path ──
    // An empty id is no id: `${ctx.recordId}` and `{id}` stay unresolved, and
    // are refused below by name, rather than blanked into a path naming no record.
    const routedRecordId: unknown = input.recordId || (input.record as any)?.id || undefined;
    // [#29881] A per-record action names its record whatever its `target`
    // says: with none, nothing is forwarded.
    const perRecordRefusal = perRecordActionRecordIdRefusal(action, routedRecordId);
    if (perRecordRefusal) return perRecordRefusal;
    let path = substituteApiTargetTokens(target, {
        param: input.params,
        ctx: {
            origin: '',
            apiBase: '',
            recordId: routedRecordId,
            user: { id: ec.userId, email: ec.email },
            org: { id: organizationId },
            // [#41301] Only the browser holds it: filled from the body member
            // the console sends; a call that sends none leaves the hole in
            // place and is refused below, naming it.
            ...(input.browserTimeZone ? { browserTimeZone: input.browserTimeZone } : {}),
        },
    });
    if (/\{[a-z_][a-z0-9_]*\}/i.test(path)) {
        // Without a row only `{id}` has a source: the routed `recordId`, as
        // for `recordIdParam` below. A field with no value is LEFT IN PLACE,
        // never blanked: the refusal below names it, and nothing is forwarded.
        const row: Record<string, unknown> = input.record && typeof input.record === 'object' ? input.record : {};
        path = path.replace(/\{([a-z_][a-z0-9_]*)\}/gi, (m, k: string) => {
            const v = row[k] ?? (k === 'id' ? routedRecordId : undefined);
            return v == null || v === '' ? m : encodeURIComponent(String(v));
        });
    }
    // A record token left unresolved — the caller named no record, or the
    // record has no value for the field the path reads — is refused BEFORE the
    // forward, naming the missing input: a forward with a hole in its path
    // reaches no route, and its 404 would tell the caller the endpoint does
    // not exist instead of what they did not send. `${ctx.recordId}` is read
    // here, ahead of the browser-only refusal below, which would otherwise
    // claim it; a `{field}` token after it, so a `{{page.x}}` keeps that one.
    if (path.includes('${ctx.recordId}')) return unresolvedApiTargetRecordRefusal(name, target, 'recordId');
    // The zone is asked by name too: whoever pressed the button is in the
    // Console already, so the general advice below would send them back to it.
    if (path.includes('${ctx.browserTimeZone}')) {
        return {
            status: 400,
            message:
                `Action '${name}' has a \`target\` ('${target}') that reads the time zone of the person's browser ` +
                `(\`\${ctx.browserTimeZone}\`), and this request carried none. The Console sends the zone with every ` +
                `action. If you ran this in the Console, your browser reported no named time zone: choose one, such ` +
                `as \`Asia/Singapore\`, in the settings of your device. If you called the API or the SDK, send it as ` +
                `\`browserTimeZone\`. Over MCP it cannot be sent: leave this action to a person in the Console. The ` +
                `request was not sent.`,
        };
    }
    if (/\$\{[\w.]+\}|\{\{/.test(path)) {
        return {
            status: 400,
            message:
                `Action '${name}' has a \`target\` ('${target}') carrying a token this door cannot resolve ` +
                `(the server interpolates \`\${param.*}\`, \`\${ctx.recordId}\`, \`\${ctx.user.id}\`, ` +
                `\`\${ctx.org.id}\`, \`\${ctx.browserTimeZone}\` from the request's \`browserTimeZone\` member, and ` +
                `\`{field}\` from the subject row; a selection or page-variable token ` +
                `exists only in the browser). Pass the value as a param, or call the target from the console.`,
        };
    }
    const missingRecordInput = unresolvedApiTargetRecordInput(path, routedRecordId);
    if (missingRecordInput) return unresolvedApiTargetRecordRefusal(name, target, missingRecordInput);
    if (!isSameOriginApiTarget(path)) {
        return { status: 400, message: `Action '${name}' interpolated its \`target\` to '${path}', which is not a same-origin path.` };
    }

    // ── 2. the body ──
    if (carriesPageToken(input.params) || carriesPageToken(action?.bodyExtra)) {
        return {
            status: 400,
            message:
                `Action '${name}' carries a \`{{page.<var>}}\` token in its params or \`bodyExtra\` — a page variable ` +
                `exists only in the browser, so this door cannot resolve it. Pass the value as a plain param, or run ` +
                `the action from the page that owns the variable.`,
        };
    }
    const wrap = apiBodyWrap(action);
    const body: Record<string, unknown> = wrap ? { [wrap]: { ...input.params } } : { ...input.params };
    // [#3447] decision outputs: `outputs.<key>` params fold into `outputs`.
    for (const k of Object.keys(body)) {
        if (isApiDecisionOutputParam(k)) {
            const value = body[k];
            delete body[k];
            if (value === undefined || value === '') continue;
            ((body.outputs ??= {}) as Record<string, unknown>)[k.slice(API_DECISION_OUTPUT_PREFIX.length)] = value;
        }
    }
    // [#8018] `recordIdParam`, seeded from the row or refused — never silently
    // left out. Without a row (a record-less dispatch) only `id` can be seeded,
    // from the routed `recordId`; anything else has no source and the request
    // goes without it, exactly as a console click from a record-less location.
    //
    // [#29173] "Record-less" has ONE meaning here, the one the path half above
    // uses: the dispatch names no record (`routedRecordId` is empty). The
    // subject load hands a record-less dispatch an EMPTY object as its
    // `ctx.record`, and that `{}` is not a row: read as one, every
    // `execution: 'aggregate'` api action declaring `recordIdParam` was refused
    // for lacking `id`, and its target never ran. A dispatch that names a record
    // keeps both #8018 refusals for a row that lacks the field or holds null.
    const recordIdParam: string | undefined = typeof action?.recordIdParam === 'string' && action.recordIdParam ? action.recordIdParam : undefined;
    if (recordIdParam && routedRecordId) {
        const field: string = typeof action?.recordIdField === 'string' && action.recordIdField ? action.recordIdField : 'id';
        const row: Record<string, unknown> | undefined =
            input.record && typeof input.record === 'object' ? input.record
            : input.recordId && field === 'id' ? { id: input.recordId }
            : undefined;
        if (row) {
            const label: string = action?.label || name;
            if (!(field in row)) {
                return {
                    status: 400,
                    message:
                        `Action "${label}" identifies its record by "${field}", but that field is not present on the ` +
                        `record — running without it would send a request that names no record.`,
                };
            }
            const value = row[field];
            if (value == null) {
                return {
                    status: 400,
                    message:
                        `Action "${label}" identifies its record by "${field}", but this record has no value for it — ` +
                        `running without it would send a request that names no record.`,
                };
            }
            body[recordIdParam] = value;
        }
    }
    if (isIdentityRouteTarget(path) && body.organizationId === undefined && organizationId) {
        body.organizationId = organizationId;
    }
    if (action?.bodyExtra && typeof action.bodyExtra === 'object' && !Array.isArray(action.bodyExtra)) {
        Object.assign(body, action.bodyExtra);
    }

    // ── 3. the method ──
    const method = String(action?.method || 'POST').toUpperCase();
    return method === 'GET' || method === 'DELETE' ? { method, path } : { method, path, body };
}

/**
 * Is this forward `path` an identity route — one under the auth mount
 * (`/api/v1/auth/…`)? That mount reads its caller from its OWN signed-in
 * session (a session bearer or cookie) and admits no API key and no OAuth
 * access token. Read for the `organizationId` stamp in
 * {@link buildApiActionRequest} and for the target-door column of
 * {@link API_FORWARD_DOOR_ACCEPTS}.
 */
function isIdentityRouteTarget(path: string): boolean {
    return /\/api\/v1\/auth\//.test(path);
}

/**
 * The credential that admitted the caller at the action door, by kind:
 * `oauth` when the principal was resolved from an OAuth access token (the
 * envelope carries its `oauthScopes`; such a token is honoured on the MCP
 * endpoint alone), else what the door's admission recorded — `api_key` or
 * `session`. `undefined` when the door recorded nothing (an anonymous caller,
 * whom the door's own floor answers first). The one reading is
 * {@link admittingCredentialKind}, which the environment-membership gate takes too.
 */
export type ApiForwardCredentialKind = AdmittingCredentialKind;

/** Which kind of door an api action's `target` is served by, for the forward. */
export type ApiForwardTargetDoor = 'identity' | 'mcp' | 'platform';

/**
 * THE TABLE: which caller credentials each kind of target door accepts, so
 * which ones the forward can carry across. The forward hands the target the
 * caller's own credentials and the target authorizes them itself, so a
 * credential its door cannot read reaches it as nobody — and the door refuses
 * that call by name instead of forwarding it ({@link apiForwardCredentialRefusal}).
 *
 * - `identity` — the auth mount reads its own signed-in session only.
 * - `mcp` — the MCP endpoint, the one door that honours an OAuth access token.
 * - `platform` — every other same-origin route (the data door, declared
 *   endpoints, plugin routes): a session or an API key, never an OAuth token.
 *
 * Read by `run_action` and the REST action door (the refusal, before any
 * forward) and by `list_actions` (the same refusal, carried on the listing as
 * the action's `unavailable` mark), so the listing and the run door cannot
 * disagree. ⛔ This table states what each door accepts of the CALLER'S OWN
 * credential; it changes no door. Where an agent reaches a door that does not
 * accept its token, the forward carries a credential the server mints instead,
 * and only at the cells {@link API_FORWARD_AGENT_CREDENTIAL_DOORS} names.
 */
const API_FORWARD_DOOR_ACCEPTS: Readonly<Record<ApiForwardTargetDoor, ReadonlySet<ApiForwardCredentialKind>>> = {
    identity: new Set<ApiForwardCredentialKind>(['session']),
    mcp: new Set<ApiForwardCredentialKind>(['session', 'api_key', 'oauth']),
    platform: new Set<ApiForwardCredentialKind>(['session', 'api_key']),
};

/**
 * [ADR-0090 D10 rule 5] The cells of {@link API_FORWARD_DOOR_ACCEPTS} that flip
 * from "refuse by name" to "accept with a forward credential": an OAuth-connected
 * agent at an identity route and at a platform route. The forward then carries
 * a credential the server mints for that one forward
 * (`@objectstack/rest` `withForwardCredential`), never the agent's token, and
 * the target resolves it to the same agent principal. The platform cell is
 * bounded by the scope-family rule ({@link apiForwardScopeFamilyRefusal}).
 *
 * ⛔ Exactly these two. `api_key` × `identity` keeps refusing by name: an API
 * key is its owner's credential, not an agent principal (ADR-0090 D10, the
 * 2026-09-16 note), so there is no agent for a forward credential to carry.
 * `oauth` × `mcp` needs none: that door honours the caller's own token.
 */
const API_FORWARD_AGENT_CREDENTIAL_DOORS: ReadonlySet<ApiForwardTargetDoor> = new Set<ApiForwardTargetDoor>(['identity', 'platform']);

/** The door a forward `path` (or an action's declared `target`) is served by. */
function apiForwardTargetDoor(path: string): ApiForwardTargetDoor {
    if (isIdentityRouteTarget(path)) return 'identity';
    // The dispatcher's own OAuth reading (`acceptOAuthAccessToken`), on the
    // full path: the plain and `/environments/:environmentId`-scoped forms.
    if (/^\/api\/v1(?:\/environments\/[^/]+)?\/mcp(?:[/?]|$)/.test(path)) return 'mcp';
    return 'platform';
}

/**
 * The metadata door (`/api/v1/meta/…`, plain or environment-scoped). A
 * state-changing forward to it stays outside the forward credential (ADR-0090
 * D10 rule 5, the scope-family rule's third clause): an agent authors metadata
 * through the MCP authoring tools under `metadata:write`, which save drafts a
 * person publishes, never through an action forward.
 */
function isMetadataDoorTarget(path: string): boolean {
    return /^\/api\/v1(?:\/environments\/[^/]+)?\/meta(?:[/?]|$)/.test(path);
}

/**
 * The agent a forward credential would carry for this request: the agent
 * principal the MCP door resolved from a verified OAuth access token. `undefined`
 * for every other caller, and for an OAuth caller the door did not resolve to an
 * agent (a token naming no client), whom the forward has no agent to carry for.
 */
export function apiForwardAgentOf(requestContext: HttpProtocolContext | undefined): ForwardAgentProvenance | undefined {
    const ec: any = requestContext?.executionContext;
    if (!ec || ec.principalKind !== 'agent' || !Array.isArray(ec.oauthScopes)) return undefined;
    const userId = typeof ec.onBehalfOf?.userId === 'string' ? ec.onBehalfOf.userId : ec.userId;
    const clientId = ec.performedBy?.clientId;
    if (typeof userId !== 'string' || !userId || typeof clientId !== 'string' || !clientId) return undefined;
    return {
        userId,
        clientId,
        scopes: (ec.oauthScopes as unknown[]).filter((s): s is string => typeof s === 'string'),
        ...(typeof ec.tenantId === 'string' && ec.tenantId ? { organizationId: ec.tenantId } : {}),
    };
}

/** The kind of credential that admitted this request's caller (see {@link ApiForwardCredentialKind}). */
export function apiForwardCredentialKind(requestContext: HttpProtocolContext | undefined): ApiForwardCredentialKind | undefined {
    return admittingCredentialKind(requestContext);
}

/**
 * A forward refusal: the status and standard code, and the sentence that says
 * why. `401` when the target's door cannot read the caller's credential (the
 * status the target would have answered); `403` when the scope-family rule
 * refuses an agent the consent did not grant the forward's family, or when the
 * target's door accepts the credential and its per-object gate refuses the
 * request for it ({@link apiForwardDataDoorGuardRefusal}, that gate's own code
 * and sentence).
 */
export type ApiForwardCredentialRefusal = { status: 401 | 403; code: string; message: string };

/**
 * The refusal for running `action` by forward with this caller's credential —
 * `null` when the target's door accepts it ({@link API_FORWARD_DOOR_ACCEPTS})
 * and the target's per-object gate would not refuse the request for it
 * ({@link apiForwardDataDoorGuardRefusal}), or when the action is not a
 * same-origin `type: 'api'` action at all.
 *
 * `target` is the forward's path, which decides the door; the listing passes
 * the declared `target`, whose door prefix is the same before its tokens are
 * filled. The sentence names the DECLARED `target` (`action.target`) when there
 * is one, so the listing's mark and the run door's refusal are the same
 * sentence, whatever record the run names. The status is
 * the target's own `401`, with the standard code: the call fails exactly as
 * the forward would have, but before anything is sent and with the reason
 * the target could not give.
 */
export function apiForwardCredentialRefusal(
    requestContext: HttpProtocolContext | undefined,
    action: any,
    target: string = typeof action?.target === 'string' ? action.target : '',
): ApiForwardCredentialRefusal | null {
    if (action?.type !== 'api' || !isSameOriginApiTarget(target)) return null;
    const kind = apiForwardCredentialKind(requestContext);
    if (!kind) return null;
    const door = apiForwardTargetDoor(target);
    if (API_FORWARD_DOOR_ACCEPTS[door].has(kind)) return apiForwardDataDoorGuardRefusal(kind, action, target);
    const path = (typeof action?.target === 'string' ? action.target : target).split('?')[0]!;
    // [ADR-0090 D10 rule 5] The two flipped cells: an agent principal is carried
    // by a forward credential, bounded by the scope-family rule.
    if (kind === 'oauth' && API_FORWARD_AGENT_CREDENTIAL_DOORS.has(door)) {
        const agent = apiForwardAgentOf(requestContext);
        if (agent) return apiForwardScopeFamilyRefusal(agent.scopes, action, target, path);
    }
    const message = kind === 'api_key'
        ? apiActionIdentityRouteKeyRefusal(action, path)
        : apiActionOAuthForwardRefusal(action, path, door);
    return { status: 401, code: standardErrorCodeForHttpStatus(401), message };
}

/**
 * [#28943] The data-door operation a forward to `/api/v1/data/<object>[/…]`
 * asks, by the door's own operation names — `undefined` for a path the data
 * door does not serve. A safe method (`GET`, `HEAD`) and the door's two reads
 * by `POST` (`/:object/query`, `/:object/:id/page`) are reads; `PATCH` and
 * `PUT` are `update`, `DELETE` is `delete`, `POST` to the collection is
 * `create`, and every other `POST` (`batch`, `createMany`, `import`, `clone`,
 * …) is a write the door names on its own route. Only the read-or-write
 * reading is load-bearing: the per-object rule this feeds refuses every
 * operation it does not list as a read.
 */
function apiForwardDataDoorOperation(method: string, path: string): { object: string; operation: string } | undefined {
    const m = /^\/api\/v1(?:\/environments\/[^/]+)?\/data\/([^/?#]+)(?:\/([^?#]*))?/.exec(path);
    if (!m) return undefined;
    const object = m[1]!;
    const rest = (m[2] ?? '').replace(/\/+$/, '').split('/').filter(Boolean);
    const verb = method.toUpperCase();
    if (verb === 'GET' || verb === 'HEAD') return { object, operation: rest.length ? 'get' : 'list' };
    if (verb === 'PATCH' || verb === 'PUT') return { object, operation: 'update' };
    if (verb === 'DELETE') return { object, operation: 'delete' };
    if (rest.length === 0) return { object, operation: 'create' };
    if (rest.length === 1 && rest[0] === 'query') return { object, operation: 'list' };
    if (rest.length === 2 && rest[1] === 'page') return { object, operation: 'get' };
    return { object, operation: rest[rest.length - 1]! };
}

/**
 * [#28943] A forward the target's door ACCEPTS the caller's credential for,
 * which the target's per-object gate then refuses for that credential: today
 * one rule, a write to `sys_api_key` from a principal an API key admitted
 * (`@objectstack/core` `apiKeyManagementCredentialRefusal`, the predicate
 * every data door's gate asks, read here and never restated). The refusal is
 * the rule's own: its `403`, its `PERMISSION_DENIED`, its sentence. So
 * `list_actions` marks `revoke_api_key` unavailable to an `osk_` caller with
 * the answer the target gives, and the run doors answer that same refusal
 * before forwarding instead of after. A session caller, and a caller whose
 * door recorded no credential, are never refused here (the rule is positive
 * on `api_key`).
 *
 * `method` is the forward's (`action.method`, default `POST`, as
 * {@link buildApiActionRequest} reads it), so the listing (the declared
 * `target`, tokens unfilled) and the run door (the filled path) judge the same
 * request: the object segment is never a token.
 */
function apiForwardDataDoorGuardRefusal(
    kind: ApiForwardCredentialKind,
    action: any,
    target: string,
): ApiForwardCredentialRefusal | null {
    if (kind !== 'api_key') return null;
    const request = apiForwardDataDoorOperation(String(action?.method || 'POST'), target);
    if (!request) return null;
    const refusal = apiKeyManagementCredentialRefusal({ ...request, credential: kind });
    return refusal ? { status: refusal.status, code: refusal.code, message: refusal.message } : null;
}

/**
 * [ADR-0090 D10 rule 5, the scope-family rule] Whether an agent's consented
 * scopes cover a forward outside MCP — `null` when they do, else the refusal,
 * given by name before anything is minted or sent.
 *
 * Outside MCP there are no tool families, and a target that gates on system
 * permissions only would see the agent's `systemPermissions`, which under
 * `actions:execute` are the delegating user's whole list. So the forward's
 * method names a data family the agent must ALSO hold:
 *
 *  1. every forward credential needs `actions:execute` (the action doors serve
 *     an agent only under it, so this is the floor, restated where it is read);
 *  2. a safe method (`GET`, `HEAD`) needs `data:read` or `data:write`, any
 *     other method `data:write` — a read-consented agent can read through an
 *     action and can never change state through one, at any target;
 *  3. a state-changing method on the metadata door is outside the flip and
 *     keeps refusing by name ({@link isMetadataDoorTarget}).
 *
 * `method` is the forward's (`action.method`, default `POST`, as
 * {@link buildApiActionRequest} reads it), so the listing and the run door
 * judge the same request.
 */
function apiForwardScopeFamilyRefusal(
    scopes: readonly string[],
    action: any,
    target: string,
    path: string,
): ApiForwardCredentialRefusal | null {
    const method = String(action?.method || 'POST').toUpperCase();
    const safe = method === 'GET' || method === 'HEAD';
    const name = action?.name ?? 'unknown';
    if (!safe && isMetadataDoorTarget(target)) {
        return {
            status: 403,
            code: standardErrorCodeForHttpStatus(403),
            message:
                `Action '${name}' sends a ${method} request to the metadata endpoint ('${path}'), and an AI agent ` +
                `does not change metadata through an action. The action was not run. An agent connected with the '` +
                `${MCP_OAUTH_SCOPE_METADATA_WRITE}' scope builds metadata as drafts through its authoring tools, and a person publishes them.`,
        };
    }
    const needs = !scopes.includes(MCP_OAUTH_SCOPE_ACTIONS)
        ? [MCP_OAUTH_SCOPE_ACTIONS]
        : safe
            ? (scopes.includes(MCP_OAUTH_SCOPE_DATA_READ) || scopes.includes(MCP_OAUTH_SCOPE_DATA_WRITE) ? [] : [MCP_OAUTH_SCOPE_DATA_READ])
            : (scopes.includes(MCP_OAUTH_SCOPE_DATA_WRITE) ? [] : [MCP_OAUTH_SCOPE_DATA_WRITE]);
    if (needs.length === 0) return null;
    return {
        status: 403,
        code: standardErrorCodeForHttpStatus(403),
        message:
            `Action '${name}' sends a ${method} request to '${path}', which an AI agent may run only with the ` +
            `'${needs[0]}' scope, and this connection was not granted it. The action was not run. Reconnect the ` +
            `agent and grant '${needs[0]}', or ask a person signed in to the app to run it.`,
    };
}

/**
 * The sentence for an API-key caller of an identity-route action (the table's
 * `api_key` × `identity` cell). Which credentials the identity route accepts
 * is unchanged: a signed-in session still reaches it through the door, and a
 * key still reaches every platform target.
 */
export function apiActionIdentityRouteKeyRefusal(action: any, target: string): string {
    return (
        `Action '${action?.name ?? 'unknown'}' forwards to an identity endpoint ('${target}') that accepts a ` +
        `signed-in session only, and this request was authenticated with an API key, which that endpoint ` +
        `cannot read. The action was not run. Run it from a signed-in session (a session token or the ` +
        `Console's sign-in cookie) instead of an API key.`
    );
}

/**
 * The sentence for a caller connected with an OAuth access token (an AI agent
 * connected to MCP over OAuth) whose action forwards to a door that does not
 * honour that token (the table's `oauth` row). An OAuth access token is
 * honoured on the MCP endpoint alone, so the target would read the agent as
 * nobody. The prescription follows the target's door: an identity endpoint
 * takes a signed-in session only, every other endpoint also takes an API key.
 */
export function apiActionOAuthForwardRefusal(action: any, target: string, door: ApiForwardTargetDoor): string {
    const accepts = door === 'identity'
        ? 'an identity endpoint (\'' + target + '\') that accepts a signed-in session only'
        : 'an endpoint (\'' + target + '\') that accepts a signed-in session or an API key';
    const instead = door === 'identity'
        ? 'A person signed in to the app can run it.'
        : 'Connect with an API key to run it, or ask a person signed in to the app to run it.';
    return (
        `Action '${action?.name ?? 'unknown'}' forwards to ${accepts}, and this request was authenticated ` +
        `with an OAuth access token, which is honoured on the MCP endpoint only. The action was not run. ` +
        instead
    );
}

/** What the in-process forward answered — status, parsed JSON body, relayed headers. */
export type ApiActionForwardAnswer = {
    status: number;
    /**
     * The target's JSON body (`null` for an empty one, and for a relayed
     * {@link attachment}). A 2xx answer that is not JSON is turned into the
     * door's own 502 refusal before it gets here (see {@link forwardApiAction});
     * a non-2xx non-JSON answer carries its text as `{ raw }` so the refusal
     * can quote it.
     */
    body: any;
    /**
     * Response headers relayed to the caller (credential rotations).
     * `set-cookie` is a `string[]` — one line per cookie, never comma-joined.
     */
    headers: Record<string, string | string[]>;
    /**
     * [#38894] The target's 2xx `Content-Disposition: attachment` answer, byte
     * for byte, when the door asked for files (`relayAttachment`). Absent on
     * every other answer.
     */
    attachment?: ApiActionAttachmentAnswer;
};

/**
 * Resolve the in-process request injector: the host server's framework-native
 * app behind `IHttpServer.getRawApp()` (Hono's `app.request(url, init)` — the
 * same seam `@objectstack/verify`'s harness drives every test request
 * through). `null` on a kernel with no `http.server` (a hosted tenant kernel
 * that owns no socket) or an adapter that does not expose its app: the
 * forward then answers 503, never a silent pass.
 */
export async function resolveInProcessRequest(
    deps: ActionExecutionDeps,
    requestContext: HttpProtocolContext,
    envId?: string,
): Promise<((url: string, init: RequestInit) => Promise<Response>) | null> {
    let server: IHttpServer | undefined;
    try {
        server = await deps.resolveService(requestContext, 'http.server', envId);
    } catch {
        return null;
    }
    // `getRawApp` is the contract's one declared framework-specific escape
    // hatch and returns `any` on purpose (its docblock says why).
    const app = typeof server?.getRawApp === 'function' ? server.getRawApp() : undefined;
    if (app && typeof app.request === 'function') return (url, init) => app.request(url, init);
    if (app && typeof app.fetch === 'function') return (url, init) => app.fetch(new Request(url, init));
    return null;
}

/**
 * The 503 for a kernel that cannot forward (no raw app to inject into).
 *
 * [#32658] At the host door (`dispatchAction`) the kernel is the one the host
 * handed in, so the sentence names the call's remedy as well as the
 * operator's: an environment's own kernel on a multi-kernel host owns no
 * socket, and the host's kernel, which registers `kernel-resolver`, is the one
 * whose door forwards for it.
 *
 * [#37273] The sentence is the operation-message catalog's
 * (`action_forward_unavailable`, `_host` at the host door), in `caller`'s
 * language: the request's `locale` (the dispatcher resolves it from the top
 * `Accept-Language` tag), then its `workspaceLocale`, then `en`, the ladder
 * every other refusal of this door reads. The console shows a refused
 * action's wire `message` to whoever clicked it, so a print action clicked
 * in a Chinese console while its forward is unavailable answered English
 * before. Only the language moves: the English is byte-identical, the status
 * stays `503`, and no `userMessage` is added. The action's name and its
 * target are identifiers and stay as written.
 */
export function apiActionForwardUnavailableError(
    action: any,
    door?: 'rest' | 'mcp' | 'host',
    caller?: UserMessageCaller | null,
): string {
    const target = typeof action?.target === 'string'
        ? `'${action.target}'`
        : operationUserMessage('action_forward_target_unnamed', caller);
    return operationUserMessage(
        door === 'host' ? 'action_forward_unavailable_host' : 'action_forward_unavailable',
        caller,
        { action: action?.name ?? 'unknown', target },
    );
}

/**
 * The 502 for a target that answered 2xx with something other than JSON (a
 * file, HTML, a stream): the door's answer is a JSON envelope and the console's
 * direct fetch read such a body as `{}` — a silent loss this door refuses by name.
 * [#38894] The REST door relays one such answer instead, a non-JSON file
 * sent as `Content-Disposition: attachment` (`./action-forward-attachment.ts`).
 */
export function apiActionNonJsonAnswerError(actionName: string, status: number, contentType: string | null): string {
    return (
        `Action '${actionName}' — its target answered HTTP ${status} with ` +
        `${contentType ? `content-type '${contentType}'` : 'no content-type'}, not JSON. The action doors relay JSON ` +
        `answers, and the REST door also a file the target sends with \`Content-Disposition: attachment\`; a ` +
        `target that serves any other body or a page is not a \`type: 'api'\` action these doors can carry.`
    );
}

/**
 * The subset of a forward's relayed headers an MCP tool result may carry: the
 * bearer lane's pair ({@link API_FORWARD_RELAYED_RESPONSE_HEADERS}), which are
 * JS-visible by design. ⛔ Never `Set-Cookie`: the MCP door admits cookie
 * sessions too, and a tool result is JSON text that whatever script receives
 * it can read — an `HttpOnly` session cookie's value must not travel in it.
 * The REST door relays cookies on the response, where only the browser sees them.
 */
export function mcpRelayableForwardHeaders(headers: Record<string, string | string[]>): Record<string, string> {
    const out: Record<string, string> = {};
    for (const name of API_FORWARD_RELAYED_RESPONSE_HEADERS) {
        const v = headers[name];
        if (typeof v === 'string' && v) out[name] = v;
    }
    return out;
}

/** The refusal for a forwarded request arriving back at an action door (a loop). */
export function apiActionForwardLoopError(action: any, mark: string): string {
    return (
        `Action '${action?.name ?? 'unknown'}' was reached by the forward of action '${mark}' — a \`type: 'api'\` ` +
        `action whose \`target\` is itself an action door would loop. Point the target at the endpoint that ` +
        `does the work.`
    );
}

/**
 * Forward the assembled request to the declared target, in-process, with the
 * caller's own credentials, and bring the answer back.
 *
 * The URL is `http://<Host header><path>` — the URL the direct request has at
 * this process (the in-process server builds its own requests from `Host`;
 * TLS terminates upstream), so a target that reads `request.url` sees what
 * it would have seen had the browser called it. ⛔ `X-Forwarded-Host` /
 * `X-Forwarded-Proto` are NOT consulted for it: they are caller input unless
 * `server.trustProxy` says otherwise, and this seam cannot see that
 * declaration — they cross to the target as headers, where its own trust
 * rule judges them. Only the allow-listed caller headers cross
 * ({@link API_FORWARD_HEADER_ALLOWLIST}); `Content-Length` / `Host` are the
 * injector's to set. The forward is marked ({@link API_FORWARD_MARK_HEADER})
 * so a door reached by it refuses instead of looping.
 * A caller whose credential the target's door cannot read is never
 * forwarded ({@link apiForwardCredentialRefusal}).
 *
 * [#32658, #32887] `routing.environmentId` is the environment a multi-kernel
 * host's resolver placed the request in. The forward targets the action's own
 * path, so a scoped URL's environment does not cross with it, and the host
 * door's request has no hostname at all: the forward carries the placement as
 * the declared environment header, which places it in the same environment at
 * the raw app. It replaces any spelling the caller sent, so the forward cannot
 * be steered anywhere the request did not run. Absent (a single kernel, no
 * placement, the control plane), nothing is written and the caller's own
 * allow-listed headers cross as they always did.
 *
 * [ADR-0090 D10 rule 5] An AI agent principal is the one caller whose own
 * credential is never carried. At the two cells the table flips
 * ({@link API_FORWARD_AGENT_CREDENTIAL_DOORS}) the forward drops every caller
 * identity header and carries a forward credential instead: minted here, after
 * every gate of the action door has passed, bound to this one method, path and
 * action run, spent by its first presentation and revoked when the target
 * answers (`@objectstack/rest` `withForwardCredential`). The target resolves it
 * to the same agent principal. And no credential-rotation header comes back to
 * an agent: whatever the target mints stays with the target.
 *
 * Relayed back: the status, the JSON body, and the credential-rotation
 * headers a target like `/admin/impersonate-user` emits — `set-auth-token` /
 * `set-admin-session-token` (the bearer lane) and `Set-Cookie` (the cookie
 * lane). Everything else about the answer stays the target's business. A 2xx
 * answer that is not JSON is refused as 502 here: the doors answer JSON
 * envelopes (the console's direct fetch read such an answer as `{}`, which
 * is a silent loss, not a result).
 *
 * [#38894, ruling A] One 2xx non-JSON answer is carried: a file the target
 * sent as `Content-Disposition: attachment` under a `Content-Type` that is
 * not JSON, with a body (not `204` / `205`), when the door asks for files
 * (`answers.relayAttachment`, the REST door only). It comes back as
 * `attachment`, byte for byte, under the size bound of
 * `./action-forward-attachment.ts`, which also says what is kept of its
 * headers. A JSON answer keeps the JSON path whatever its disposition. Every
 * other 2xx non-JSON answer, and every non-JSON answer at a door that does
 * not ask (MCP, the host door), is the 502 as before.
 */
export async function forwardApiAction(
    inject: (url: string, init: RequestInit) => Promise<Response>,
    requestContext: HttpProtocolContext,
    req: ApiActionRequest,
    mark: { objectName: string; actionName: string; target?: string; recordId?: string },
    routing?: { environmentId?: string },
    answers?: { relayAttachment?: boolean },
): Promise<ApiActionForwardAnswer> {
    // A caller whose credential the target's door cannot read (the table,
    // {@link API_FORWARD_DOOR_ACCEPTS}) is refused here, before the target is
    // called, with the status the target would have answered and the sentence
    // that says why. Both doors relay it as they relay a target's refusal.
    const refusal = apiForwardCredentialRefusal(
        requestContext, { type: 'api', name: mark.actionName, target: mark.target, method: req.method }, req.path,
    );
    if (refusal) {
        return {
            status: refusal.status,
            body: { success: false, error: { code: refusal.code, message: refusal.message } },
            headers: {},
        };
    }
    const incoming: Record<string, unknown> =
        requestContext?.request?.headers && typeof requestContext.request.headers === 'object'
            ? requestContext.request.headers
            : {};
    // [ADR-0090 D10 rule 5] The agent this forward carries, when the caller is
    // one and the target's door is a flipped cell; the refusal above has
    // already answered every other agent forward.
    const agent = apiForwardCredentialKind(requestContext) === 'oauth'
        && API_FORWARD_AGENT_CREDENTIAL_DOORS.has(apiForwardTargetDoor(req.path))
        ? apiForwardAgentOf(requestContext)
        : undefined;
    const headers: Record<string, string> = {};
    for (const [k, v] of Object.entries(incoming)) {
        const key = k.toLowerCase();
        if (!API_FORWARD_HEADER_ALLOWLIST.has(key) || v == null) continue;
        if (agent && API_FORWARD_IDENTITY_HEADERS.has(key)) continue;
        headers[key] = Array.isArray(v) ? v.join(', ') : String(v);
    }
    if (routing?.environmentId) headers[API_FORWARD_ENVIRONMENT_HEADER] = routing.environmentId;
    headers.accept = 'application/json';
    headers[API_FORWARD_MARK_HEADER] = `${mark.objectName}/${mark.actionName}`;
    const init: RequestInit = { method: req.method, headers };
    if (req.body !== undefined) {
        headers['content-type'] = 'application/json';
        init.body = JSON.stringify(req.body);
    }
    const host = typeof incoming.host === 'string' && incoming.host ? incoming.host : 'localhost';
    const url = `http://${host}${req.path}`;
    const res = agent
        ? await withForwardCredential(
            {
                method: req.method,
                path: req.path,
                run: { objectName: mark.objectName, actionName: mark.actionName, ...(mark.recordId ? { recordId: mark.recordId } : {}) },
                agent,
            },
            (handle) => {
                headers[FORWARD_CREDENTIAL_HEADER] = handle;
                return inject(url, init);
            },
        )
        : await inject(url, init);

    // [#38894] A non-JSON file the target answered as an attachment, at a
    // door that carries files: read as bytes, never decoded as text. A JSON
    // answer and a null-body status keep the JSON path below, as before.
    if (answers?.relayAttachment === true && isRelayableAttachmentAnswer(res)) {
        const attachment = await readForwardAttachment(res);
        if (!attachment) {
            return {
                status: 502,
                body: {
                    success: false,
                    error: {
                        code: standardErrorCodeForHttpStatus(502),
                        message: apiActionAttachmentTooLargeError(mark.actionName, res.status),
                    },
                },
                headers: {},
            };
        }
        return { status: res.status, body: null, headers: agent ? {} : apiForwardRelayedHeaders(res), attachment };
    }

    const text = await res.text();
    let body: any;
    let isJson = true;
    if (text.length === 0) {
        body = null;
    } else {
        try {
            body = JSON.parse(text);
        } catch {
            isJson = false;
            body = { raw: text };
        }
    }
    if (!isJson && res.status >= 200 && res.status < 300) {
        return {
            status: 502,
            body: {
                success: false,
                error: {
                    code: standardErrorCodeForHttpStatus(502),
                    message: apiActionNonJsonAnswerError(mark.actionName, res.status, res.headers.get('content-type')),
                },
            },
            headers: {},
        };
    }
    // [ADR-0090 D10 rule 5] Nothing a target mints reaches an agent caller.
    if (agent) return { status: res.status, body, headers: {} };
    return { status: res.status, body, headers: apiForwardRelayedHeaders(res) };
}

/** The credential-rotation headers a forward relays to a caller that is not an agent. */
function apiForwardRelayedHeaders(res: Response): Record<string, string | string[]> {
    const relayed: Record<string, string | string[]> = {};
    for (const name of API_FORWARD_RELAYED_RESPONSE_HEADERS) {
        const value = res.headers.get(name);
        if (value) relayed[name] = value;
    }
    // The cookie lane: `/admin/impersonate-user` answers SIX `Set-Cookie`
    // lines (measured 2026-10-29: session_token, session_data, dont_remember,
    // admin_session, and the deletions of the old ones). They go back as an
    // array, one line each — `Headers.get('set-cookie')` would comma-join
    // them into one unparseable cookie.
    const cookies: string[] =
        typeof (res.headers as any).getSetCookie === 'function' ? (res.headers as any).getSetCookie() : [];
    if (cookies.length > 0) relayed['set-cookie'] = cookies;
    return relayed;
}

/**
 * The payload a successful forward answers as the action's RESULT: the
 * target's `data` when it answered the ObjectStack `{ success, data }`
 * envelope (the console's `apiHandler` unwraps the same way, so a
 * `resultDialog` path reads identically on both paths), else the body itself
 * (a stock better-auth answer is not enveloped).
 *
 * [#27918] A 2xx is read as success whatever its body says: `success: false`
 * on a 2xx is not a refusal here, so `{ success: false, data }` answers `data`
 * and `{ success: false, message }` answers the body itself. The status is
 * the target's verdict and this door relays it rather than sniffing a body.
 * Measured 2026-10-30 against every same-origin `type: 'api'` target declared
 * in this repository (the `sys_*` identity actions over better-auth and the
 * plugin-auth mounts, the approvals routes, the datasource admin routes, the
 * data door, the showcase's flow endpoint, print and form routes, and the
 * objectui declarations): none answers a 2xx with a top-level
 * `success: false`. Each refusal is non-2xx, and the nested
 * `{ success: true, data: { success: false } }` that a flow endpoint's
 * unclassified result or a zero-row delete can answer comes back through
 * this door as the same bytes. A target that starts answering 2xx
 * `success: false` has the defect itself (failures speak HTTP, #3962), and
 * the fix goes in that target, never in a body check here (PD #12).
 */
export function apiActionResultOf(answer: ApiActionForwardAnswer): unknown {
    const body = answer.body;
    return body && typeof body === 'object' && !Array.isArray(body) && 'data' in body && 'success' in body
        ? (body as { data: unknown }).data
        : body;
}

/**
 * [#27738] The members the target's refusal ENVELOPE carries beside `code`,
 * `message` and `httpStatus` — `details`, `userMessage`, `declaredCode`, any
 * other — exactly as the target wrote them; `undefined` when the target did
 * not envelope its refusal (`{ success: false, error: { code, … } }`): a stock
 * better-auth `{ code, message }`, a non-JSON or an empty body.
 *
 * Both doors relay these WHOLE. The REST door used to rebuild the envelope
 * from `code` alone, which dropped everything a caller branches on beside
 * the code: a flow endpoint's `details.innerRefusal` and `userMessage`, an
 * entitlement refusal's `details` (`upgrade_url`, `contact_url`, `plan`,
 * `current`, `limit`). The forward carries the caller's own credentials
 * through the same HTTP stack, so this is the answer the caller gets by
 * calling the target itself: relaying it whole discloses nothing new, and
 * the target's own boundary has already applied its message discipline.
 */
export function apiActionRefusalMembers(answer: ApiActionForwardAnswer): Record<string, unknown> | undefined {
    const body = answer.body;
    if (!body || typeof body !== 'object' || Array.isArray(body) || body.success !== false) return undefined;
    const error = body.error;
    if (!error || typeof error !== 'object' || Array.isArray(error) || typeof error.code !== 'string' || !error.code) return undefined;
    const members: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(error as Record<string, unknown>)) {
        if (key !== 'code' && key !== 'message' && key !== 'httpStatus') members[key] = value;
    }
    return members;
}

/**
 * The thrown shape for a forward the target REFUSED (a non-2xx), for the MCP
 * bridge: `code` + `status` ride the error so `resolveThrownHttpError` serves
 * the target's own status and the agent reads the target's own sentence.
 * [#27738] The envelope's `details` ride it too ({@link apiActionRefusalMembers}),
 * which `run_action` renders beside the code, as the REST door relays them.
 */
export function apiActionForwardRefusal(action: any, answer: ApiActionForwardAnswer): Error {
    const body = answer.body;
    // [#28657] Three places a target writes its sentence: the ADR-0112
    // envelope's `error.message`, a bare `message` (better-auth), and a bare
    // STRING `error` beside a top-level `code` — the approvals decision routes'
    // `{ code, error }`, whose prescription (which decision outputs are
    // required to approve, why this actor may not decide) was replaced by the
    // fallback below before this read it.
    const message: string =
        (body && typeof body === 'object' && typeof body.error?.message === 'string' && body.error.message) ||
        (body && typeof body === 'object' && typeof body.error === 'string' && body.error) ||
        (body && typeof body === 'object' && typeof body.message === 'string' && body.message) ||
        `Action '${action?.name ?? 'unknown'}' — its target answered HTTP ${answer.status}`;
    const code: string =
        (body && typeof body === 'object' && typeof body.error?.code === 'string' && body.error.code) ||
        (body && typeof body === 'object' && typeof body.code === 'string' && body.code) ||
        standardErrorCodeForHttpStatus(answer.status);
    const details = apiActionRefusalMembers(answer)?.details;
    return Object.assign(new Error(message), { code, status: answer.status, ...(details !== undefined ? { details } : {}) });
}

/**
 * Explain why a declared action has NO server-side dispatch — `null` when it
 * does have one (`script` / `flow`).
 *
 * The spec is explicit (`packages/spec/src/ui/action.zod.ts`): every
 * non-`script` type dispatches on `target`, and only `flow` has a server-side
 * runner (the automation engine). `url` / `modal` / `form` are renderer
 * navigation and `api` names a *different* endpoint the client calls itself —
 * none of them is the script-handler registry. Pre-#3915 the REST route had
 * no type branching at all, so every one of them fell through to
 * `executeAction` and came back as the misleading
 * `Action '' on object '*' not found`. Naming the type and the prescription
 * turns that dead end into an actionable 400.
 */
export function headlessActionTypeError(_deps: ActionExecutionDeps, action: any, objectName?: string): string | null {
    // [#15079] `operation` before `type`. The declarative update HAS a server
    // dispatch — this file performs it — so classifying its `type` could only
    // produce a wrong prescription. For the parsed shape (`type: 'script'`)
    // the set below already answers `null`; this line is what keeps the answer
    // right for data at rest whose `type` contradicts its `operation`.
    if (isDeclarativeUpdateAction(action)) return null;
    const type: string = action?.type ?? 'script';
    if (SERVER_DISPATCHED_ACTION_TYPES.has(type)) return null;
    if (type === 'api' && isSameOriginApiTarget(action?.target)) return null;
    const name: string = action?.name ?? 'unknown';
    const on = objectName ? ` on '${objectName}'` : '';
    const target: string | undefined = typeof action?.target === 'string' ? action.target : undefined;
    if (type === 'api') {
        // [#27506] Same-origin api actions ARE dispatched here (the door
        // forwards them in-process, {@link forwardApiAction}); the predicate
        // above already answered `null` for them. What reaches this line is an
        // api action whose `target` names ANOTHER origin, or no path at all:
        // the platform never sees that request, so there is nothing to run.
        return (
            `Action '${name}'${on} is \`type: 'api'\` with an off-origin \`target\`` +
            `${target ? ` ('${target}')` : ''} — the browser calls that origin directly and the server cannot ` +
            `forward to it. Only a same-origin \`target\` (a path starting with \`/\`) is dispatched through ` +
            `this door. Call ${target ? `\`${target}\`` : 'its `target` endpoint'} directly` +
            `${typeof action?.method === 'string' ? ` (${action.method})` : ''}.`
        );
    }
    return (
        `Action '${name}'${on} is \`type: '${type}'\` — a client-side action with no server dispatch. ` +
        `The renderer opens its \`target\`${target ? ` ('${target}')` : ''}; there is nothing for the server to run.`
    );
}

/**
 * The automation service when this kernel has a usable one, else `null` —
 * the single availability probe behind `type: 'flow'` dispatch (both the
 * headless-invokability filter and the two invoke paths ask through it).
 */
export async function resolveAutomationService(deps: ActionExecutionDeps, requestContext: HttpProtocolContext, envId?: string): Promise<any | null> {
    try {
        // [#4127 batch 4] Was `: any`, which voided the gate here. `execute` is
        // declared on IAutomationService, so this needed no contract work — only
        // for someone to notice, and three grep sweeps over `domains/*.ts` never
        // reached this file. The lint rule did.
        const svc = await deps.resolveService(requestContext, 'automation', envId);
        return svc && typeof svc.execute === 'function' ? svc : null;
    } catch {
        return null; // no automation service on this kernel
    }
}

/** Message for a flow action on a kernel with no automation service (a 503-shaped condition). */
export function flowActionUnavailableError(action: any): string {
    return `Action '${action?.name ?? 'unknown'}' is a flow but no automation service is available`;
}

/**
 * The params bag a flow action hands the automation engine.
 *
 * Three seeds, weakest first — each only fills a key the stronger one left
 * unset:
 *  1. the subject record's fields, which populate a flow's named `isInput`
 *     variables the way the record-change trigger does;
 *  2. the row id under the keys a flow author actually writes —
 *     `recordId` and the `<objectName>Id` camelCase alias — the SAME two
 *     `POST /automation/:name/trigger` seeds (`domains/automation.ts`), plus
 *     the action's own declared `recordIdParam` (seeded from `recordIdField`,
 *     default `id`) when it names a third key;
 *  3. the caller's explicit action params, which win outright.
 *
 * Seed 2 is the one #3915's first pass missed, and only a real run caught it:
 * the params bag carried the record's `id` but never `recordId`, so the CRM's
 * own `crm_convert_lead` action — which declares `recordIdParam: 'recordId'`
 * and whose flow reads `{recordId}` — reached the engine and died at its first
 * node ("1 filter condition(s) resolved to nothing"), while the identical run
 * through `/automation/crm_convert_lead_wizard/trigger` succeeded. A declared
 * `recordIdParam` that nothing honours is the `declared ≠ enforced` shape in
 * miniature.
 */
export function seedFlowActionParams(_deps: ActionExecutionDeps,
    action: any,
    input: {
        objectName: string;
        record: Record<string, unknown>;
        params: Record<string, unknown>;
        recordId?: string;
    },
): Record<string, unknown> {
    const { objectName, record, params, recordId } = input;
    const seeded: Record<string, unknown> = { ...record };

    // `recordIdField` names the row field whose value seeds the key (default
    // `id`) — a declaration may want a non-id value (spec: `token` for
    // revoke-session). Fall back to the explicit recordId when the record
    // never loaded (a record-less / new-record invocation).
    const idField: string = typeof action?.recordIdField === 'string' && action.recordIdField
        ? action.recordIdField
        : 'id';
    const rowId: unknown = record?.[idField] ?? (idField === 'id' ? recordId : undefined);

    if (rowId != null) {
        for (const key of flowActionRowIdKeys(action, objectName)) {
            if (seeded[key] === undefined) seeded[key] = rowId;
        }
    }

    return { ...seeded, ...params };
}

/**
 * The keys this door uses to carry the launched row's id into a flow's params
 * bag: `recordId`, the camelCase `<objectName>Id` alias (object-bound actions
 * only), and the action's own declared `recordIdParam`. ONE definition, read by
 * {@link seedFlowActionParams} to seed them and by
 * {@link flowActionCallerParamKeys} to keep them out of the caller-provenance
 * signal — a second copy of this set is how the two would drift.
 */
function flowActionRowIdKeys(action: any, objectName: string): Set<string> {
    const keys = new Set<string>(['recordId']);
    // [066dd3bd06 — the card this comment cited no longer resolves] ONE
    // predicate for "object-less", the same one
    // `dispatchFlowAction` asks before it decides whether to hand the
    // automation service an `object` at all. This used to be a second,
    // narrower comparison (`objectName !== GLOBAL_ACTION_OBJECT_KEY`), and the
    // two parted on exactly one input: a route resolved at the legacy `'*'` was
    // object-less to the envelope and object-BOUND here, so the bag grew a
    // nonsense `'*Id'` alias. The empty-string leg was never the divergence —
    // the `objectName &&` truthiness test this replaces already covered it.
    if (!isObjectLessActionKey(objectName)) {
        keys.add(`${objectName.replace(/_([a-z])/g, (_m: string, c: string) => c.toUpperCase())}Id`);
    }
    if (typeof action?.recordIdParam === 'string' && action.recordIdParam) {
        keys.add(action.recordIdParam);
    }
    return keys;
}

/**
 * [#19846] `AutomationContext.callerParamKeys` for this door: the keys of the
 * CALLER's own `params`, read before {@link seedFlowActionParams} spreads the
 * subject row and the row id in — so the screen node's headless verdict is told
 * which values the caller supplied instead of inferring it from the merged bag.
 *
 * The row-id keys ({@link flowActionRowIdKeys}) are left out even when the
 * caller's bag names them: a client that mirrors the row id into
 * `params.recordId` is addressing the row, not answering a screen. That is also
 * what closes the two constructions the inference could not: with a non-default
 * `recordIdField` and a `recordIdParam` naming a key the record lacks, the
 * seeded row id reached the screen under a name no inference leg could refuse;
 * here that name is simply not in the caller's list.
 */
function flowActionCallerParamKeys(action: any, objectName: string, params: Record<string, unknown>): string[] {
    const rowIdKeys = flowActionRowIdKeys(action, objectName);
    return Object.keys(params).filter((key) => !rowIdKeys.has(key));
}

/**
 * [#43185, ruling 8013996529] The caller's keys that answer the flow's screens
 * ahead of their pause, as flow start admission reads them
 * ({@link refuseUnreadableFlowStartRecords}): the keys the run is told its
 * caller supplied ({@link flowActionCallerParamKeys}), so what is read is what
 * can skip a screen, less the params that declare `checkAsCaller: false`.
 * Whatever type a declared param has, its value is read against the screen's
 * field. A param declaring `checkAsCaller: false` is left out: the author's
 * exemption (#40212, ruling 7879706667).
 */
function flowActionScreenAnswers(action: any, objectName: string, params: Record<string, unknown>): string[] {
    const exempt = new Set((Array.isArray(action?.params) ? action.params : [])
        .filter((p: any) => p?.checkAsCaller === false)
        .map((p: any) => p.name ?? p.field));
    return flowActionCallerParamKeys(action, objectName, params).filter((key) => !exempt.has(key));
}

/**
 * The row slots the CALLER's own `params` fill at this door, as flow start
 * admission's third question reads them ({@link refuseUnreadableFlowStartRecords}):
 * each row-id key ({@link flowActionRowIdKeys}) the caller's bag names, whose
 * value reaches the run over the seeded id because the caller's params win
 * ({@link seedFlowActionParams}). Two cases name none:
 *
 *  - an action whose `recordIdField` names a field other than `id`: the door
 *    seeds every row slot with that field's VALUE, never an id of this
 *    object, so there is no row of this object to load a slot's value as;
 *  - a value equal to the routed `recordId` this door's subject load already
 *    delivered (an object-bound action): that row was judged by that load.
 */
function flowActionCallerRecordKeys(
    action: any,
    objectName: string,
    params: Record<string, unknown>,
    recordId: string | undefined,
    subject: ActionSubjectRecordLoad,
): Array<readonly [string, unknown]> {
    const idField: string = typeof action?.recordIdField === 'string' && action.recordIdField ? action.recordIdField : 'id';
    if (idField !== 'id') return [];
    const judged = recordId !== undefined && recordId !== '' && !isObjectLessActionKey(objectName) && !subject.recordLoadDenied
        ? recordId
        : undefined;
    const keys: Array<readonly [string, unknown]> = [];
    for (const key of flowActionRowIdKeys(action, objectName)) {
        if (!Object.prototype.hasOwnProperty.call(params, key)) continue;
        const value = params[key];
        if (judged !== undefined && (typeof value === 'string' || typeof value === 'number') && String(value) === judged) continue;
        keys.push([key, value]);
    }
    return keys;
}

/**
 * The inputs this door hands a run from the REQUEST, each with the value the
 * run receives under it ({@link seedFlowActionParams}'s bag), as flow start
 * admission's third question judges them against the object the flow's own
 * definition reads them from ({@link refuseUnreadableFlowStartRecords}): every
 * key of the caller's own `params`, and each row slot carrying the routed
 * record id. Two kinds of key are left out, because their values come from a
 * row the caller has already shown it can read, not from the request:
 *
 *  - the subject row's own fields, which the bag carries under their names;
 *  - the row slots of an action whose `recordIdField` names a field other than
 *    `id`, which carry that field's value.
 */
function flowActionStartInputs(
    action: any,
    objectName: string,
    params: Record<string, unknown>,
    runParams: Record<string, unknown>,
): Array<readonly [string, unknown]> {
    const keys = new Set<string>(Object.keys(params));
    const idField: string = typeof action?.recordIdField === 'string' && action.recordIdField ? action.recordIdField : 'id';
    if (idField === 'id') {
        for (const key of flowActionRowIdKeys(action, objectName)) keys.add(key);
    }
    return [...keys].map((key) => [key, runParams[key]] as const);
}

/**
 * Brand for {@link FlowActionRefusal} — `Symbol.for`, so recognition keeps
 * working even if two module instances of this file ever coexist (src vs
 * dist), where an `instanceof` would silently answer false.
 */
const FLOW_ACTION_REFUSAL_BRAND = Symbol.for('objectstack.runtime.flowActionRefusal');

/**
 * The run artefacts a failed flow dispatch carries beside its status and code
 * — EXACTLY the fields the trigger door ships in `error.details` on its own
 * `400 FLOW_FAILED` arm (`domains/automation.ts`), same names, same source,
 * built by the same `flowFailureDetails` (`./flow-dispatch-status.ts`). The
 * #9585 ruling capped this at two keys (`errorMessage`, `summary`); ruling B′
 * on #24914 (decision batch #379 item 5) relaxes the cap by exactly one,
 * `innerRefusal`, and the spec declares the three-key set once for every flow
 * door as `FlowFailureDetailsSchema` (`@objectstack/spec/api`). This type IS
 * that declaration, so a key beyond the three — a contract widening neither
 * ruling covers — fails the build rather than reaching the wire.
 */
export type FlowActionRunDetails = FlowFailureDetails;

/**
 * [#9585] The typed refusal carrier for a flow ACTION that ran and failed.
 *
 * Maintainer ruling, 2026-08-19 (Option B on #9585): the `/actions` door must
 * deliver the flow author's `errorMessage` and the run `summary` the way the
 * trigger door already does — but this door THROWS, and the shared resolver
 * (`resolveThrownHttpError`, `@objectstack/types`) builds `details` from a
 * closed list that deliberately drops a thrown `.details` (#8016 / #9106).
 * Widening that list would let ANY throw anywhere declare wire payload — the
 * exact thing #9106 narrowed `code` to prevent, and the rejected Option A.
 * So the widening stays out of the shared rule: this named, closed carrier is
 * recognised by the `/actions` handler AHEAD of its generic catch
 * (`domains/actions.ts`, via {@link isFlowActionRefusal}) and mapped to
 * `deps.error(message, status, { code, ...runDetails })` — the trigger door's
 * own exit, byte for byte.
 *
 * A door that does NOT recognise it (the MCP `run_action` bridge, or any
 * future caller of {@link dispatchFlowAction}) still serves it exactly as it
 * served the plain throw this replaces: `status`, `code` and `message` are
 * stamped identically, so `resolveThrownHttpError` reads the same
 * `400 FLOW_FAILED` and the same text, and only the run details stay behind.
 * Degrading to yesterday's answer — never to a different one — is what makes
 * this carrier safe to throw on a path two transports share.
 */
export class FlowActionRefusal extends Error {
    /** HTTP status this refusal answers with — the #9378 table's 400 row. */
    readonly status: number;
    /** ADR-0112 `error.code` — registered, never minted here. */
    readonly code: FlowRefusalCode;
    /** The run artefacts the door carries into `error.details`. */
    readonly runDetails: FlowActionRunDetails;
    /**
     * [#24914, ruling B′] The producer-marked END-USER text of the refusal the
     * run's node met (`AutomationResult.userMessage`), absent when the run
     * carries none. A FIELD of the thrown error on purpose: it is the channel
     * `declaredUserMessage` (`@objectstack/types`) reads on every boundary, so
     * the `/actions` handler relays it to the envelope's top level and a door
     * that does not recognise this carrier still reads it off the throw,
     * exactly as it reads an app hook's own marking.
     */
    readonly userMessage?: string;

    constructor(
        message: string,
        refusal: { status: number; code: FlowRefusalCode },
        runDetails: FlowActionRunDetails,
        userMessage?: string,
    ) {
        super(message);
        this.name = 'FlowActionRefusal';
        this.status = refusal.status;
        this.code = refusal.code;
        this.runDetails = runDetails;
        if (userMessage !== undefined) this.userMessage = userMessage;
        (this as Record<PropertyKey, unknown>)[FLOW_ACTION_REFUSAL_BRAND] = true;
    }
}

/**
 * Recognition predicate for {@link FlowActionRefusal} — the `/actions`
 * handler asks this BEFORE its generic catch logic runs. Brand-based rather
 * than `instanceof` (see {@link FLOW_ACTION_REFUSAL_BRAND}); a foreign object
 * that merely copies the field names is not recognised, so no script handler
 * can impersonate the flow door's channel by throwing a lookalike.
 */
export function isFlowActionRefusal(e: unknown): e is FlowActionRefusal {
    return typeof e === 'object' && e !== null
        && (e as Record<PropertyKey, unknown>)[FLOW_ACTION_REFUSAL_BRAND] === true;
}

/**
 * Dispatch a `type: 'flow'` action through the automation service.
 *
 * The ONE implementation both headless surfaces share — the MCP `run_action`
 * tool and the REST `/actions/:object/:action` route (#3915, which is exactly
 * the asymmetry that let this branch exist on only one of them). Throws on a
 * missing automation service and converts a refused or failed dispatch into a
 * throw so both callers report failure the same way; returns the raw
 * automation result otherwise.
 *
 * [#9446] **The refusal it throws is the #9378 table, read from the ONE
 * definition** (`./flow-dispatch-status.js`) that the trigger door reads too:
 *
 * | engine exit            | this door answers          |
 * |------------------------|----------------------------|
 * | flow not found         | `404`                      |
 * | flow disabled          | `409` `FLOW_DISABLED`      |
 * | flow has no start node | `422` `FLOW_NO_START_NODE` |
 * | ran and failed         | `400` `FLOW_FAILED`        |
 *
 * Maintainer ruling (2026-08-18, verbatim 「同意」): the table is a property of
 * the flow-dispatch CONTRACT, not of the trigger route, so this door converges
 * on it rather than keeping its own reading. It used to map EVERY
 * `success: false` to `400 FLOW_FAILED` under a comment asserting "The flow
 * RAN and rejected" — a false statement for the two never-dispatched exits it
 * caught, told to a caller whose only machine-readable signal is that code.
 *
 * The never-dispatched throws carry `status` and `code` and the route serves
 * them through `errorFromThrown`; `error.details` there is whatever
 * `resolveThrownHttpError` reads off a thrown value, and that resolver's
 * closed list stays untouched (#8016 / #9106). [#9585] The ran-and-failed row
 * is the one exception, by maintainer ruling: it throws the typed
 * {@link FlowActionRefusal} carrier, which the `/actions` handler recognises
 * ahead of its generic catch and serves with the trigger door's own
 * `errorMessage` / `summary` details — see the carrier's doc for the whole
 * mechanism and the fallback story.
 *
 * Forwarding the caller's identity (rather than just executing the flow) is
 * what lets a `runAs: 'user'` flow enforce RLS as the invoker instead of
 * falling into the user-less UNSCOPED path (#2849, ADR-0049 / #1888; mirrors
 * the record-change trigger's context shape).
 *
 * The params bag is seeded exactly like `POST /automation/:name/trigger`
 * (`domains/automation.ts`) — see {@link seedFlowActionParams}. Invoking a
 * flow ACTION and triggering its flow directly must land the same run, or
 * "the actions endpoint dispatches flows for you" is a claim the runtime
 * doesn't keep.
 *
 * [#19846] **The context also says which params keys the CALLER supplied**
 * (`AutomationContext.callerParamKeys`, read off `wiring.params` before any
 * seeding — {@link flowActionCallerParamKeys}). The merged bag cannot say it:
 * the record spread and the row-id seeds sit in it beside the caller's values,
 * and a downstream reader that had to tell them apart could only infer.
 *
 * [#15168] **The wiring takes the subject LOAD, not a bare record.** The flow
 * face of commit f19475c0a's signal (`AutomationContext.recordLoadDenied`, declared by
 * #14244) is derived here, once, from {@link loadActionSubjectRecord}'s
 * outcome — so a caller cannot hand this door a record while dropping the
 * verdict that says the caller could not read it. Both call sites already held
 * that outcome and were passing `subject.record` out of it; taking the whole
 * `subject` removes the second de-facto source rather than adding a key beside
 * it, and makes the omission a compile error instead of a silent inertness one
 * door over (the shape commit f19475c0a fixed).
 */
export async function dispatchFlowAction(deps: ActionExecutionDeps,
    requestContext: HttpProtocolContext,
    action: any,
    wiring: {
        objectName: string;
        /** The caller-scope load outcome — `record` AND its verdict, from ONE producer. */
        subject: ActionSubjectRecordLoad;
        /**
         * The CALLER's own params bag, unseeded — [#19846] its keys become the
         * run's `callerParamKeys`, so nothing may be merged into it upstream.
         */
        params: Record<string, unknown>;
        recordId?: string;
        ec: any;
        envId?: string;
        /**
         * [ADR-0150 D3, #31696] The package whose item the action is
         * ({@link actionDeclaringPackage}); absent for an environment-authored
         * action. The `target` flow name resolves from it.
         */
        callerPackageId?: string;
    },
): Promise<any> {
    const { objectName, subject, params, recordId, ec, envId, callerPackageId } = wiring;
    // [#29881] A per-record flow action with no record id is refused before
    // the flow starts: no run exists, and no node's diagnostic reaches the caller.
    const perRecordRefusal = perRecordActionRecordIdRefusal(action, recordId);
    if (perRecordRefusal) {
        throw Object.assign(new Error(perRecordRefusal.message), {
            code: standardErrorCodeForHttpStatus(perRecordRefusal.status), status: perRecordRefusal.status,
        });
    }
    const record = subject.record;
    const service = await resolveAutomationService(deps, requestContext, envId);
    if (!service) {
        throw new Error(flowActionUnavailableError(action));
    }
    // [ADR-0150 D3, #31696] The `target` is a reference the action's own
    // package wrote, so it resolves from that package: a flow name two
    // packages hold (two namespaces may, ADR-0150 D9) reaches the action
    // package's own flow, else the one holder in its closure, from that
    // holder's slot; anything else is refused naming every candidate (409),
    // before anything below reads or runs. Every step below (existence,
    // start admission, the row reads, the run) reads the one flow. An
    // action with no package keeps the bare name, which the engine refuses
    // for a shared name, naming both; so does an action whose registry
    // cannot be read (fail closed).
    let heldRegistry: Promise<any> | undefined;
    const readRegistry = (): Promise<any> => (heldRegistry ??= Promise.resolve()
        .then(() => deps.getObjectQL(requestContext, envId))
        .then((ql: { registry?: unknown } | null | undefined) => ql?.registry, () => undefined));
    const registry = callerPackageId ? await readRegistry() : undefined;
    const automation = flowServiceForCaller(service, registry, action?.target, callerPackageId);
    // [#9446] Row 1 of the table, answered by the SAME optional `getFlow`
    // registry probe the trigger door uses — the engine's not-found exit
    // carries no classification, so this is the only way to read it that is not
    // a regex over its message. A service that omits `getFlow` cannot be asked
    // and dispatches as before.
    if (await flowIsUnknown(automation, action.target)) {
        const err: any = new Error(flowNotFoundMessage(action.target));
        err.status = FLOW_NOT_FOUND_STATUS;
        throw err;
    }
    // The caller × flow check (the maintainer's ruling, letter A: the trigger
    // door's type × caller rule binds every door that starts a flow by name).
    // A caller that is not the system principal may not start a flow declared
    // `runAs: 'system'` whose type is self-triggered (`autolaunched`,
    // `record_change`, `schedule`) — those run on their own trigger or as a
    // sub-flow, so an action that names one is wiring, not an entry. AFTER
    // existence (an unknown target keeps its 404) and BEFORE dispatch (a refused
    // start runs nothing). Both entrances reach this one line — REST `/actions`
    // and MCP `run_action` — and the action's own `requiredPermissions` gate
    // (ADR-0066 D4) has already answered upstream of it at each. Holding that
    // capability does not open such a target: an author who wants members to
    // start elevated logic declares the target `screen` or `api`. Thrown with
    // `code` + `status` so the ADR-0112 envelope survives both entrances, as
    // the 409 / 422 rows below do; the words are the trigger door's own
    // (`flow-start-admission.ts`).
    //
    // [ruling record 6377848497, letter A] The same check then asks the
    // target flow's own `requiredPermissions`, so this door INHERITS the
    // flow's declaration: an action that names a gated flow is gated by it
    // even when the action declares nothing. An action that declares its own
    // list has been answered upstream, so a caller here needs both lists.
    //
    // [ADR-0151 Non-goals; ruling record 6812617393, letter C] Between the
    // two, the check asks the AI service account rule, and this door states
    // the one fact it needs: whether THIS action carries its author's
    // `ai.exposed` opt-in. The MCP entrance has asked that of every action
    // upstream (`actionAiExposureError`), so the rule changes nothing there;
    // at the REST entrance it is what an account starting an elevated flow is
    // held to, by the same reading (`actionIsAiExposed`).
    const startRefusal = await flowStartRefusal(automation, action.target, ec, { aiExposed: actionIsAiExposed(action) });
    if (startRefusal) {
        throw Object.assign(new Error(startRefusal.message), {
            status: startRefusal.status,
            code: startRefusal.code,
        });
    }
    // Flow start admission's third question, the row the start addresses
    // (`flow-start-admission.ts`): the routed row was judged by this door's
    // subject load upstream, so what is asked here is every row slot the
    // CALLER's own params fill, whose value reaches the run over that row's id.
    // Each is loaded in the caller's scope by the read the subject load makes
    // (the request's own driver, environment and identity, as both entrances
    // load the routed row), and refused with that load's 404 before the run
    // exists. Thrown with `code` + `status`, like the refusals above.
    //
    // The same question then follows every value this door hands the run's
    // inputs that came from the request (the caller's params, and the routed
    // id under the row slots) to the object the flow's own definition reads it
    // from, where it declares one: the routed row was judged against the
    // action's object, which is not always the object the flow reads.
    const runParams = seedFlowActionParams(deps, action, { objectName, record, params, recordId });
    await refuseUnreadableFlowStartRecords(
        automation,
        action.target,
        {
            objectName,
            recordKeys: flowActionCallerRecordKeys(action, objectName, params, recordId, subject),
            inputs: flowActionStartInputs(action, objectName, params, runParams),
            // [#43185, ruling 8013996529] The caller's keys that answer the flow's screens.
            screenAnswers: flowActionScreenAnswers(action, objectName, params),
        },
        ec,
        (object, id) => callData(deps, requestContext, 'get', { object, id }, requestContext?.dataDriver, envId, ec),
        // [#31696] Callees read from the calling flow's package, as the run reads them.
        flowWalkReads(automation, readRegistry),
    );
    // Pass a proper AutomationContext (the engine never read the former
    // `triggerData` envelope).
    const result: any = await automation.execute(action.target, carryAdmittedSession(ec, {
        record,
        // [#15168] The caller-scope load's verdict, a SIBLING of `record` —
        // never a key on it, and spread so it is ABSENT rather than `false`
        // when nothing was refused (`AutomationContext.recordLoadDenied` is
        // `true | undefined`; a flow reads `recordLoadDenied === true`). The
        // same producer, the same spelling and the same absence convention the
        // handler face already carries at the two script-body call sites — the
        // flow face is where the declared key had no populator at all, so a
        // `runAs: 'system'` flow guarding on it was inert, never wrong.
        ...actionRecordLoadSignal(subject),
        ...(isObjectLessActionKey(objectName) ? {} : { object: objectName }),
        userId: ec?.userId,
        ...(Array.isArray(ec?.positions) && ec.positions.length ? { positions: ec.positions } : {}),
        ...(Array.isArray(ec?.permissions) && ec.permissions.length ? { permissions: ec.permissions } : {}),
        ...flowRunPermissionSetAddresses(ec),
        ...(ec?.tenantId ? { tenantId: ec.tenantId } : {}),
        // [ADR-0093 D8.1, as amended] The caller's already-resolved membership
        // set, the trigger door's twin (`buildAutomationContext`): forwarded
        // empty too, since an empty set is the answer the organization wall
        // reads. See `SeededRunContext.accessible_org_ids`.
        ...(Array.isArray(ec?.accessible_org_ids) ? { accessible_org_ids: [...ec.accessible_org_ids] } : {}),
        // [#28099] The caller's already-resolved posture rung, the trigger
        // door's twin (`buildAutomationContext`): never re-derived or raised,
        // absent when the request carries none. See `AutomationContext.posture`.
        ...(typeof ec?.posture === 'string' && ec.posture.length > 0 ? { posture: ec.posture } : {}),
        // [ADR-0151 D3 · ADR-0090 D10] The principal the run is started as,
        // the trigger door's twin (`buildAutomationContext`): an AI service
        // account's kind, and for an OAuth-delegated agent its kind, its
        // delegator and its scope ceiling in place of the grants above, so
        // the run is bounded as the agent's own request is. See
        // `flowRunPrincipal`.
        ...flowRunPrincipal(ec),
        // The system-start mark, the trigger door's twin (`systemStartMark`):
        // only the system principal with no user, no principal kind, no
        // guest position, no flow run and no app-automation elevation. Never
        // a request key.
        ...systemStartMark(ec),
        // [#22450] The caller's already-resolved language, the trigger door's
        // twin (`buildAutomationContext`): a refused run's message renders in
        // it. See `AutomationContext.locale`.
        ...(typeof ec?.locale === 'string' && ec.locale.length > 0 ? { locale: ec.locale } : {}),
        // [#30213] The administrator an impersonation session names, the
        // trigger door's twin (`buildAutomationContext`): attribution only, so
        // the flow's own writes record who was at the keyboard. Absent on the
        // user's own click. See `AutomationContext.impersonatedBy`.
        ...(typeof ec?.impersonatedBy === 'string' && ec.impersonatedBy.trim() ? { impersonatedBy: ec.impersonatedBy.trim() } : {}),
        params: runParams,
        // [#19846] Which of those keys the CALLER supplied, stated here where it
        // is known rather than inferred downstream from the merged bag.
        callerParamKeys: flowActionCallerParamKeys(action, objectName, params),
        // The session that admitted the caller is carried beside these, for the
        // hooks of the run's own writes (`admitted-session.ts`, `@objectstack/core`).
    }));
    // [#9446] Rows 2-4, read off the PRODUCER's classification through the one
    // shared table. What stood here mapped every `success: false` to
    // `400 FLOW_FAILED` under a comment claiming "the flow RAN and rejected" —
    // false for two of the exits it caught, and the producer's own `code` was
    // available and ignored. A disabled flow invoked through an action told the
    // caller a run had failed when no node ever executed.
    const refusal = classifyFlowRefusal(action.target, result);
    const describeFailure = (error: string | undefined) => `Flow '${action.target}' failed: ${error ?? 'unknown error'}`;
    if (refusal) {
        // The ran-and-failed row keeps THIS door's wording, byte for byte:
        // it has been on the wire since #3962, the ruling is about status
        // and code, and re-labelling a message nobody asked about would be
        // an unruled change riding along. It also names the flow, which
        // this door needs and the trigger door does not — the flow name is
        // in that route's URL and is nowhere in this one. The two
        // never-dispatched rows are NEW here, so they take the shared
        // table's message: the producer's own words, exactly as the
        // trigger door serves them.
        if (refusal.code === 'FLOW_FAILED') {
            // [#9585] The typed carrier, run artefacts read EXACTLY as the
            // trigger door reads them (`domains/automation.ts`, its 400 arm):
            // present when the producer wrote them, never invented. Only this
            // row carries them — a never-dispatched refusal has no author
            // failure text and no node log to point at, so emitting either
            // there would be this door inventing run evidence for a run that
            // never started, which is why the two rows below stay plain
            // throws.
            //
            // [#24914, ruling B′] Built by the trigger door's own builder
            // (`flowFailureDetails`), so the `innerRefusal` a node's data call
            // met rides here too, and the producer-marked `userMessage` rides
            // the carrier for the handler to put at the envelope's top level.
            // The message keeps this door's wording byte for byte.
            throw new FlowActionRefusal(
                flowFailureMessage(result, describeFailure),
                refusal,
                flowFailureDetails(result),
                flowFailureEnvelope(result)?.userMessage,
            );
        }
        const err: any = new Error(refusal.message);
        err.status = refusal.status;
        err.code = refusal.code;
        throw err;
    }
    // An UNCLASSIFIED `success: false` still refuses, and `FLOW_FAILED` stays
    // its answer — deliberately NOT the trigger door's 200. This route settled
    // in #3962 that failures speak HTTP, so the alternative residual here is
    // the `200 {success:true,data:{success:false}}` double envelope that
    // ruling removed. `FLOW_FAILED` is what this exit has answered all along;
    // narrowing which refusals reach it is this card's change, re-labelling
    // the residual is not.
    if (result && typeof result === 'object' && 'success' in result && result.success === false) {
        const err: any = new Error(flowFailureMessage(result, describeFailure));
        err.status = 400;
        err.code = 'FLOW_FAILED';
        throw err;
    }
    return result ?? null;
}

/**
 * [#7828] Declared semantics only. `confirmText` is UI dialog copy — the
 * platform's own authoring convention (#7278/#7309) is actively moving confirm
 * questions onto `description`, so keying an AI-facing safety property off
 * `confirmText`'s mere presence classifies on copy the author never intended
 * as a safety signal, and erodes as that migration proceeds (6 of the 14
 * #7309 identity actions flipped to "not destructive" the moment their
 * `confirmText` was removed). `mode: 'delete'` and `variant: 'danger'` are
 * closed, declared enumerations an author sets on purpose — those remain the
 * signal. Maintainer ruling: issue #7828, comment 5265943521 (Option A).
 */
export function actionLooksDestructive(_deps: ActionExecutionDeps, action: any): boolean {
    if (action?.ai?.requiresConfirmation !== undefined) return Boolean(action.ai.requiresConfirmation);
    return Boolean(action?.mode === 'delete' || action?.variant === 'danger');
}

/**
 * [#15942 / #16293 / ADR-0049] The action-confirmation GATE — the refusal an
 * AI-facing action door answers when the author declared
 * `ai.requiresConfirmation: true` and the request carries no confirmation.
 *
 * ## Why this exists at all
 *
 * `ai.requiresConfirmation` was a SAFETY-shaped flag with no execution path:
 * read once, projected into the `list_actions` summary, and never consulted by
 * `run_action`. That is the exact class ADR-0049 retired
 * `tool.requiresConfirmation` for — "a SAFETY flag that is merely accepted is
 * false compliance" — and the retirement's own prescription pointed authors at
 * THIS key. Maintainer ruling, decision batch #54: enforce it, in the minimal
 * shape — an explicit confirmation on the request, a loud registered refusal
 * when it is absent, and NO approval queue. Nothing is parked, nothing is held
 * for an operator to find later, and there is no resume path: a refused call
 * simply did not run, and a caller acting for a person confirms with its
 * human and retries (an AI service account cannot: see below).
 *
 * ## Which predicate gates the refusal — the DECLARED flag, never the heuristic
 *
 * This reads `action.ai.requiresConfirmation === true` and nothing else. It is
 * deliberately NARROWER than {@link actionLooksDestructive} directly above,
 * and the two MUST NOT be collapsed even though they share a name:
 *
 *  - {@link actionLooksDestructive} answers "should a client ASK the human
 *    before calling?" for the LISTING, and falls back to the `mode: 'delete'` /
 *    `variant: 'danger'` heuristic when the author declared nothing.
 *  - this one answers "will the server REFUSE without an attestation?" — and an
 *    author who declared nothing has asked for nothing. Gating on the heuristic
 *    would start refusing calls that work today, on a guess the author never
 *    made.
 *
 * So `ai.requiresConfirmation: false` never refuses whatever the action looks
 * like, and an undeclared `mode: 'delete'` action is listed as
 * `requiresConfirmation: true` while remaining invokable without the member.
 * A client acting for a person that confirms whenever the listing says `true`
 * is always correct (an AI service account is refused whatever it sends);
 * the reverse inference is sound only because the listing predicate is wider.
 *
 * ## Only the boolean `true` is an attestation
 *
 * A truthy string is a transport artefact, not a decision (`AIActionConfirmation`).
 * Absent, `false`, `'true'`, `1` — none of them confirm.
 *
 * ## What this gate is NOT
 *
 * `confirm: true` from a person's client is an UNVERIFIABLE CALLER CLAIM; the
 * ruling accepted that model knowingly.
 * ⇒ **The gate makes forgetting loud. It does not prove a human.**
 *
 * ## An AI service account never confirms for itself (ADR-0151 D3 rule 3)
 *
 * The caller's envelope is the fifth argument. When it is an AI service
 * account ({@link isAiServiceAccountCaller}: `principalKind: 'agent'` with no
 * `onBehalfOf`), a gated action is refused WHATEVER the request carries: the
 * confirmation member is not read for an account, because no person stands
 * behind it. The refusal keeps the registered code, status and `details`, and
 * its message states the rule instead of prescribing a retry: a person runs
 * the action, until a hold door exists that hands the run to one. A delegated
 * agent (`onBehalfOf` present) acts for the person it names and is gated as
 * that person's client is. A missing envelope and the system context are not
 * an account.
 *
 * ## The enforced set
 *
 * For an account, every door that runs an action: the one admitted sequence
 * (`action-dispatch.ts`) asks this gate for an account under BOTH postures, so
 * REST `/actions` and a host door on `rest` refuse it too, and the MCP
 * `resume_run` door asks it for every candidate action.
 *
 * For every other caller, a door that enforces the author's AI opt-in and
 * still reads the member: today a host's door under the `ai` posture
 * (`dispatchAction`, `action-dispatch.ts`), and the host's resume door
 * (`dispatchActionResume`, `action-dispatch.ts`, #34386), the approval leg of
 * a handed-off `resume_run`, which reads the person's `confirm` for the
 * candidate action that admits the run as `dispatchAction` reads it. [#33690] The MCP `run_action`
 * ({@link invokeBusinessAction}) and `resume_run` doors no longer read it:
 * under the amended contract they hand a declared-gated call to the person
 * ({@link aiDoorConfirmation}, {@link handOffActionConfirmation}) and the
 * caller's `confirm` never counts. REST `/actions` (`domains/actions.ts`) is NOT
 * `ai.exposed`-gated for a person and for a delegated agent, and sits OUTSIDE
 * this gate for both. Widening that set is its own decision, not a thing to infer
 * from this comment.
 *
 * The two places REST reads the opt-in — an AI service account starting a
 * `runAs: 'system'` flow (`flow-start-admission.ts`, rule 2) or running a
 * script or body action (`action-dispatch.ts`) — ask for the opt-in alone and
 * are not this gate: no confirmation is asked there.
 *
 * Returns `undefined` when the call may proceed.
 */
export const ACTION_CONFIRMATION_REQUIRED_CODE = 'ACTION_CONFIRMATION_REQUIRED';
/**
 * 428 Precondition Required — the request is well-formed and the caller is
 * entitled; what is missing is a person's confirmation. A person's client adds
 * it and retries; an AI service account cannot supply it (ADR-0151 D3 rule 3),
 * and its refusal's message says so. The code is registered rather than
 * borrowing the standard `PRECONDITION_REQUIRED` because this one says WHICH
 * precondition, and the `details` below name the member a person's client sets.
 */
export const ACTION_CONFIRMATION_REQUIRED_STATUS = 428;

/** The shape the door serves — the ADR-0112 envelope plus its machine-readable `details`. */
export interface ActionConfirmationRefusal {
    code: typeof ACTION_CONFIRMATION_REQUIRED_CODE;
    status: typeof ACTION_CONFIRMATION_REQUIRED_STATUS;
    message: string;
    details: ActionConfirmationRequiredDetails;
}

/**
 * [ADR-0151 D3] Whether `ec` is an AI service account: an agent principal
 * acting for itself (`principalKind: 'agent'`, no `onBehalfOf`), the spelling
 * {@link dispatchFlowAction} forwards the account's kind under. A delegated
 * agent (`onBehalfOf` present), a person, a missing envelope and the system
 * context are not an account.
 */
export function isAiServiceAccountCaller(ec: unknown): boolean {
    const caller = ec as { principalKind?: unknown; onBehalfOf?: unknown } | null | undefined;
    return caller?.principalKind === 'agent' && !caller?.onBehalfOf;
}

export function actionConfirmationRefusal(
    _deps: ActionExecutionDeps,
    action: any,
    request: AIActionConfirmation | undefined,
    objectName: string | undefined,
    caller: unknown,
): ActionConfirmationRefusal | undefined {
    // The DECLARED flag only — see the docblock. `!== true` on purpose: an
    // author's `false`, and an absent key, both mean "no gate asked for".
    if (action?.ai?.requiresConfirmation !== true) return undefined;
    // [ADR-0151 D3 rule 3] An AI service account never confirms for itself:
    // for one, the member is not read at all.
    const account = isAiServiceAccountCaller(caller);
    // Only the boolean `true` attests.
    if (!account && request?.[AI_ACTION_CONFIRMATION_MEMBER] === true) return undefined;

    const actionName = String(action?.name ?? '');
    const declared = `Action '${actionName}'${confirmationSubjectOn(objectName)} declares ai.requiresConfirmation: true — nothing was run. `;
    // For an account the message states the rule and prescribes no retry:
    // nothing the account adds to the request runs this action. Its refusal
    // carries `reason: 'service_account'` at every door (the amended
    // contract, rule 6); a person's member refusal carries none, which is how
    // a caller tells a member gate from the amended doors.
    return account
        ? confirmationRefusalOf(
            actionName, objectName,
            declared + 'An AI service account does not confirm an action for itself: a person runs this action.',
            'service_account',
        )
        : confirmationRefusalOf(
            actionName, objectName,
            declared
                + `Confirm with the human in the loop, then retry this call with `
                + `'${AI_ACTION_CONFIRMATION_MEMBER}': true on the request.`,
        );
}

/** ` on '<object>'`, or nothing for an object-less action: the refusals' and the hand-off's shared phrase. */
function confirmationSubjectOn(objectName: string | undefined): string {
    return objectName ? ` on '${objectName}'` : '';
}

/** The registered `ACTION_CONFIRMATION_REQUIRED` envelope, `reason` set only when given. */
function confirmationRefusalOf(
    actionName: string,
    objectName: string | undefined,
    message: string,
    reason?: ActionConfirmationRefusalReason,
): ActionConfirmationRefusal {
    const details: ActionConfirmationRequiredDetails = {
        actionName,
        ...(objectName ? { objectName } : {}),
        // Echoed off the constant so a refused caller reads the member's
        // spelling from the refusal instead of hard-coding it from docs.
        confirmationMember: AI_ACTION_CONFIRMATION_MEMBER,
        ...(reason !== undefined ? { reason } : {}),
    };
    return { code: ACTION_CONFIRMATION_REQUIRED_CODE, status: ACTION_CONFIRMATION_REQUIRED_STATUS, message, details };
}

/**
 * [#33690] The confirmation step of the MCP `run_action` and `resume_run`
 * doors under the amended contract (`AI_ACTION_CONFIRMATION_CAPABILITY`,
 * `@objectstack/spec/contracts`; ADR-0011, the note on confirmation): what
 * the door does with a call on `action` from `caller`.
 *
 *  - `admit`: the author declared no gate (`ai.requiresConfirmation` is not
 *    `true` — the DECLARED flag, as {@link actionConfirmationRefusal} reads
 *    it), so the call runs as any admitted call does.
 *  - `refuse`: an AI service account (ADR-0151 D3 rule 3), refused whatever
 *    it sends, `reason: 'service_account'`, exactly as the member gate
 *    refuses it. It is never handed off: no person stands behind it.
 *  - `hand-off`: every other caller. The call is handed to the person it runs
 *    as ({@link handOffActionConfirmation}) once every other admission gate
 *    has passed, and nothing runs here.
 *
 * ⛔ The request is not a parameter, on purpose: the caller's
 * `confirm` (`AI_ACTION_CONFIRMATION_MEMBER`) never counts on such a call,
 * and a function that cannot read the member cannot be satisfied by it. The
 * caller's own `confirm: true` was an unverifiable claim an agent made for its
 * person; this door asks the person instead.
 */
export type AiDoorConfirmation =
    | { kind: 'admit' }
    | { kind: 'refuse'; refusal: ActionConfirmationRefusal }
    | { kind: 'hand-off' };

export function aiDoorConfirmation(
    deps: ActionExecutionDeps,
    action: any,
    objectName: string | undefined,
    caller: unknown,
): AiDoorConfirmation {
    if (action?.ai?.requiresConfirmation !== true) return { kind: 'admit' };
    if (isAiServiceAccountCaller(caller)) {
        // The member gate's own account refusal: it does not read the request
        // for an account, so `undefined` loses nothing.
        return { kind: 'refuse', refusal: actionConfirmationRefusal(deps, action, undefined, objectName, caller)! };
    }
    return { kind: 'hand-off' };
}

/**
 * [#33690] The host's pending-confirmation service, registered under
 * `ACTION_CONFIRMATION_SERVICE` (`'ai.actionConfirmation'`), or `null` when
 * this kernel registers none — the open build ships none, so a bare
 * deployment answers `null`. Resolved per call, where it is used: a host
 * registers it in its own plugin, and a resolution at startup would record a
 * verdict the boot can still contradict. A registration without a `submit`
 * member, or a resolution that throws, reads as none: the door then refuses,
 * so nothing ever runs for want of the service.
 */
export async function resolveActionConfirmationService(
    deps: ActionExecutionDeps,
    requestContext: HttpProtocolContext,
    envId?: string,
): Promise<IActionConfirmationService | null> {
    try {
        const svc = await deps.resolveService(requestContext, ACTION_CONFIRMATION_SERVICE, envId);
        return svc && typeof svc.submit === 'function' ? (svc as IActionConfirmationService) : null;
    } catch {
        return null;
    }
}

/**
 * [#34325] What the door that asked knows about its caller's client, passed
 * beside the hand-off and never on it (the host's service is not told).
 * Structurally `McpActionCallDoorFacts` (`@objectstack/mcp`), which this
 * package does not depend on.
 */
export interface ActionConfirmationDoor {
    /**
     * The door would ask a client that advertised `elicitation` (it read the
     * client's `initialize` and can carry a request to it), and this call's
     * client did not advertise it. Absent: nothing is known, or the door asks
     * no client.
     */
    elicitsCapableClients?: boolean;
}

/**
 * [#34325] The `no_confirmation_service` refusal's routes. On every door: a
 * person performs it in the app, and the caller makes no such change through
 * another tool. Before it, only for a door that would ask a client that
 * supports confirmation: that client (step 3 of the amended contract).
 */
const NO_SERVICE_IN_APP_ROUTE = 'a person performs it in the app: do not make the same change with another tool.';
function noServiceRoutes(door: ActionConfirmationDoor): string {
    return door.elicitsCapableClients === true
        ? 'A client that supports confirmation (MCP elicitation) is asked in place on this server: use one to '
            + `confirm it here. Otherwise ${NO_SERVICE_IN_APP_ROUTE}`
        : `${NO_SERVICE_IN_APP_ROUTE.charAt(0).toUpperCase()}${NO_SERVICE_IN_APP_ROUTE.slice(1)}`;
}

/**
 * [#33690] Hand a declared-gated call off to the person it runs as (step 2 of
 * the amended contract), or refuse it when the host has no service to hand it
 * to (step 3). Runs nothing either way.
 *
 * - A registered service: `submit(handOff, ec)` records the call for the
 *   person and notifies them; the door answers `ActionConfirmationPending`
 *   (`status: 'pending_confirmation'`, the service's `pendingId`, a plain
 *   message). A hand-off is not a refusal, it is the call's successful answer.
 *   What happens next — approval in the app, the action running as the
 *   approver with every gate re-checked, a rejection, a lapse — is the
 *   host's (`IActionConfirmationService`).
 * - None: `428 ACTION_CONFIRMATION_REQUIRED`, `details.reason:
 *   'no_confirmation_service'`. The message names the routes that work for
 *   the door that asked, and no retry of this call: no request this caller
 *   sends from this client runs the action here. [#34325] On every door a
 *   person performs it in the app, and the caller is told not to make the
 *   same change through another tool (an agent that read only "in the app"
 *   completed it with a raw record update). Where `door.elicitsCapableClients`
 *   says the door would have asked a client that supports confirmation (the
 *   stdio door, for a client that advertised no `elicitation`), the message
 *   also names that route (step 3 of the amended contract). Without it (the
 *   Streamable HTTP door, which asks no client, or a caller that says
 *   nothing about its door) that sentence would be false and is left out.
 *
 * A service that answers no `pendingId` is a broken host, never a hand-off
 * that happened: thrown, so the caller is not told a person was asked.
 */
export async function handOffActionConfirmation(
    deps: ActionExecutionDeps,
    requestContext: HttpProtocolContext,
    envId: string | undefined,
    handOff: ActionConfirmationHandOff,
    ec: any,
    door: ActionConfirmationDoor = {},
): Promise<{ pending: ActionConfirmationPending } | { refused: ActionConfirmationRefusal }> {
    const on = confirmationSubjectOn(handOff.objectName);
    const declared = `Action '${handOff.actionName}'${on} declares ai.requiresConfirmation: true, so a person confirms it`;
    const service = await resolveActionConfirmationService(deps, requestContext, envId);
    if (!service) {
        return {
            refused: confirmationRefusalOf(
                handOff.actionName, handOff.objectName,
                `${declared} — nothing was run. This server has no pending-confirmation service to ask them through, `
                    + `and a confirmation sent on the request does not count. ${noServiceRoutes(door)}`,
                'no_confirmation_service',
            ),
        };
    }
    const submitted = await service.submit(handOff, ec as ExecutionContext);
    const pendingId = submitted?.pendingId;
    if (typeof pendingId !== 'string' || pendingId === '') {
        throw new Error(
            `The pending-confirmation service (${ACTION_CONFIRMATION_SERVICE}) answered no pendingId for action `
                + `'${handOff.actionName}'${on}; nothing was run and no confirmation can be tracked.`,
        );
    }
    return {
        pending: {
            status: 'pending_confirmation',
            pendingId,
            message:
                `${declared}. Nothing has run yet: a confirmation request was sent to the person this call runs as, `
                    + `who approves or rejects it in the app. It runs only if they approve it, as them. `
                    + `Pending confirmation: ${pendingId}.`,
            actionName: handOff.actionName,
            ...(handOff.objectName ? { objectName: handOff.objectName } : {}),
        },
    };
}

/**
 * [#33712] What an MCP door asks the person to confirm (step 1 of the amended
 * contract, `AI_ACTION_CONFIRMATION_CAPABILITY`): the action, the object and
 * the record it runs on, its id and, when the subject load read one, its
 * title. Structurally the `McpActionConfirmationSubject` of `@objectstack/mcp`,
 * which this package does not depend on.
 */
export interface ActionConfirmationElicitSubject {
    actionName: string;
    actionLabel?: string;
    objectName?: string;
    recordId?: string;
    recordTitle?: string;
}

/** [#33712] The person's answer, as the door read it (`McpActionConfirmationAnswer`). */
export type ActionConfirmationElicitAnswer = 'accept' | 'decline' | 'cancel' | 'timed_out';

/**
 * [#33712] The door's channel to the person's client for ONE call
 * (`McpActionConfirmationElicitor`). Present only when the client can be
 * elicited; its absence means "hand off" (step 2), never a refusal.
 */
export type ActionConfirmationElicitor = (subject: ActionConfirmationElicitSubject) => Promise<ActionConfirmationElicitAnswer>;

/**
 * [#33712] The subject an elicitation names, built from what the admitted
 * sequence already holds: the declaration, the object and the record the
 * caller-scope subject load read. The title is the value that read SERVED
 * under the object's title pointer (`servedRecordTitle`), never re-derived
 * from the row, and is left out rather than replaced by the id when the read
 * served none. The door that phrases the question bounds and neutralises it.
 */
export function actionConfirmationElicitSubject(
    action: any,
    actionName: string,
    objectName: string | undefined,
    recordId: string | undefined,
    obj: unknown,
    record: Record<string, unknown> | undefined,
): ActionConfirmationElicitSubject {
    const label = typeof action?.label === 'string' && action.label !== '' ? action.label : undefined;
    const recordTitle = recordId !== undefined && record && Object.keys(record).length > 0
        ? servedRecordTitle(obj, record)
        : undefined;
    return {
        actionName,
        ...(label !== undefined ? { actionLabel: label } : {}),
        ...(objectName && !isObjectLessActionKey(objectName) ? { objectName } : {}),
        ...(recordId !== undefined ? { recordId } : {}),
        ...(recordTitle !== undefined && recordTitle !== '' ? { recordTitle } : {}),
    };
}

/**
 * [#33712] Step 1 of the amended contract: ask the person in their client, and
 * read the answer as step 4 does. Asked by a door that holds an elicitor, once
 * every admission gate has passed (the subject load and its caller-scope
 * verdict included) and never for an AI service account, which the
 * confirmation step refuses before it gets here.
 *
 * - `accept`: `{ accepted: true }`; the caller dispatches the call exactly
 *   once, as any admitted call. Nothing is stored: the next call is asked again.
 * - `decline`: refused `428`, `reason: 'declined'`.
 * - `cancel` (a dismissal, an error answer, a dropped connection): refused,
 *   `reason: 'cancelled'`.
 * - `timed_out` (no answer within the door's bound): refused,
 *   `reason: 'timed_out'`.
 *
 * An elicitor that throws, or answers anything else, reads as `cancel`:
 * nothing runs for want of a readable answer. Nothing is handed off on any of
 * these answers: the person was asked, and their answer (or their silence)
 * stands.
 */
export async function elicitActionConfirmation(
    elicit: ActionConfirmationElicitor,
    subject: ActionConfirmationElicitSubject,
): Promise<{ accepted: true } | { refused: ActionConfirmationRefusal }> {
    let answer: unknown;
    try {
        answer = await elicit(subject);
    } catch {
        answer = 'cancel';
    }
    if (answer === 'accept') return { accepted: true };
    const on = confirmationSubjectOn(subject.objectName);
    const declared = `Action '${subject.actionName}'${on} declares ai.requiresConfirmation: true, so the person was asked to confirm it in their client`;
    if (answer === 'decline') {
        return {
            refused: confirmationRefusalOf(
                subject.actionName, subject.objectName,
                `${declared}, and they declined — nothing was run. Do not retry unless they ask again.`,
                'declined',
            ),
        };
    }
    if (answer === 'timed_out') {
        return {
            refused: confirmationRefusalOf(
                subject.actionName, subject.objectName,
                `${declared}, and no answer arrived in time — nothing was run, and a later answer runs nothing. `
                    + 'Retry only when they are there to answer.',
                'timed_out',
            ),
        };
    }
    return {
        refused: confirmationRefusalOf(
            subject.actionName, subject.objectName,
            `${declared}, and the question was dismissed without an answer — nothing was run. `
                + 'Retry only if they ask again.',
            'cancelled',
        ),
    };
}

/**
 * [#33690] The caller-scope subject verdict, as the dispatch arm that would
 * run `action` reads it, asked BEFORE a hand-off (the amended contract, step
 * 2: every admission gate has passed, the subject load and its verdict
 * included, so nobody is asked to confirm a call that is refused anyway). A
 * declarative update asks its object-level update refusal first (#30848), as
 * its arm does; every other arm asks {@link refuseDeniedSubjectLoadBeforeDispatch}.
 * Throws the refusal the arm would throw; reads nothing new.
 */
export async function refuseDeniedSubjectBeforeHandOff(
    deps: ActionExecutionDeps,
    requestContext: HttpProtocolContext,
    action: any,
    wiring: {
        objectName: string; recordId: string | undefined; subject: ActionSubjectRecordLoad; ec: any; envId?: string;
        /** The caller-scope read of the call's selection, when it was read ({@link loadActionSelectionRecords}). */
        selection?: ActionSelectionLoad;
    },
): Promise<void> {
    const { objectName, recordId, subject, ec, envId } = wiring;
    if (isDeclarativeUpdateAction(action)) {
        if (subject.recordLoadDenied) await refuseUngrantedDeclarativeUpdate(deps, requestContext, objectName, ec, envId);
        refuseDeniedSubjectLoad(objectName, recordId, subject, ec);
        return;
    }
    refuseDeniedSubjectLoadBeforeDispatch(action, objectName, recordId, subject, ec);
    refuseUndeliveredActionSelection(objectName, wiring.selection, ec);
}

/**
 * [#42024] The slots of `action` whose declared condition only hides or greys
 * its button. A slot counts when it holds an expression, in either stored
 * shape: a non-blank string, or an envelope with a non-blank `source`. A
 * boolean literal is settled at authoring time and is not a condition.
 *
 * Slot names only, never the expression: it can name fields this caller is not
 * shown.
 */
function displayOnlyConditionSlots(action: any): Array<'visible' | 'disabled'> {
    return (['visible', 'disabled'] as const).filter((slot) => {
        const declared = action?.[slot];
        const source = typeof declared === 'string' ? declared : declared?.source;
        return typeof source === 'string' && source.trim() !== '';
    });
}

export function summarizeAction(
    deps: ActionExecutionDeps, action: any, obj: any, objectName: string, flow?: any, objectOf?: ActionParamObjectLookup,
): any {
    // [#15079] `operation` before `type`, on the LISTING face. A declarative
    // update always requires a current record — that is contract point 7, and
    // the executor refuses without one — so the answer cannot be left to
    // `locations`, which is optional metadata an author may omit entirely. An
    // agent told `requiresRecord: false` would invoke without a `recordId` and
    // collect the refusal that this summary exists to prevent.
    const declarativeUpdate = isDeclarativeUpdateAction(action);
    const requiresRecord =
        declarativeUpdate ||
        (Array.isArray(action?.locations) &&
        action.locations.some(
            (l: string) =>
                l === 'record' || l === 'record_page' || l === 'record_row' || l === 'record_related',
        ));
    const description =
        (typeof action?.ai?.description === 'string' ? action.ai.description : undefined) ??
        (typeof action?.label === 'string' ? action.label : undefined);
    const params = summarizeActionParams(action, obj, flow, objectOf);
    const displayOnlyConditions = displayOnlyConditionSlots(action);
    return {
        name: action.name,
        objectName,
        ...(typeof action?.label === 'string' ? { label: action.label } : {}),
        ...(description ? { description } : {}),
        type: action?.type ?? 'script',
        // The verb, beside the route. Emitted only when declared, so an agent
        // reading the listing can tell the platform-performed write from a
        // handler-backed `script` action — the two share a `type`.
        ...(declarativeUpdate ? { operation: DECLARATIVE_UPDATE_OPERATION } : {}),
        requiresRecord: Boolean(requiresRecord),
        requiresConfirmation: actionLooksDestructive(deps, action),
        // [#42024] No door that runs the action reads its button conditions, so
        // the row says which it declares. Emitted only when there is one, like
        // `operation`.
        ...(displayOnlyConditions.length > 0 ? { displayOnlyConditions } : {}),
        // [#27681] The author's AI opt-in, attested by the bridge that read the
        // declaration. The MCP tool layer reads it to let a `sys_*` action
        // through its own fail-closed filter (`allowSystemObjects` off): it
        // never sees the declaration, so this is the only way the per-action
        // flag reaches it. Emitted only when declared, like `operation`.
        ...(actionIsAiExposed(action) ? { aiExposed: true } : {}),
        ...(params.length > 0 ? { params } : {}),
    };
}

/**
 * Resolves an object definition by name — the objects an action's
 * `objectOverride` params name. `undefined` when there is no such object.
 */
export type ActionParamObjectLookup = (objectName: string) => any;

/**
 * [ADR-0106 D1 · ADR-0104 D2] The field one declared param binds: its `field`
 * on the object the param names — the `objectOverride` object when one is
 * named and `objectOf` resolves it, otherwise the action's own `obj`. A param
 * whose `objectOverride` names an object `objectOf` does not resolve (or a
 * call with no `objectOf`) keeps the own object's same-named field, the
 * reading every caller had before the override was honoured here.
 */
function boundParamField(p: any, obj: any, objectOf?: ActionParamObjectLookup): any {
    const fieldRef: unknown = p?.field;
    if (typeof fieldRef !== 'string' || fieldRef === '') return undefined;
    const override: unknown = p?.objectOverride;
    if (typeof override === 'string' && override !== '' && objectOf) {
        const target = objectOf(override);
        if (target && typeof target === 'object') return target.fields?.[fieldRef];
    }
    return obj?.fields?.[fieldRef];
}

/**
 * [#47671] What a param's conditions ask of a caller, in the listing an agent
 * reads: when to send it and when to leave it out. `record` in a condition is
 * the action's own params, which the sentence says, since a listing shows no
 * other record.
 */
function listedConditionNote(asked: string | undefined, needed: string | undefined, required: boolean): string | undefined {
    if (asked === undefined && needed === undefined) return undefined;
    const sentences = [
        asked !== undefined ? `Send only when \`${asked}\`, else leave it out${required ? '; required then' : ''}.` : undefined,
        needed !== undefined ? `Required when \`${needed}\`.` : undefined,
        '`record` is the params of this call.',
    ];
    return sentences.filter(Boolean).join(' ');
}

/**
 * [#27948, #28266] The text of a param's `helpText` for the agent-facing tool
 * schema: the bare string or the `template` envelope's `source`; else, for the
 * inline locale map the slot also takes, its source-language entry through the
 * shared `resolveI18nLabel` order (no locale ⇒ `en`, then `default`, then any
 * entry). An envelope with no `source` is not a map, and gives nothing.
 */
function paramHelpText(value: unknown): string | undefined {
    const source = templateSlotSource(value);
    if (source !== undefined) return source;
    if (value === null || typeof value !== 'object' || Array.isArray(value)) return undefined;
    if ('dialect' in value || 'source' in value) return undefined;
    return resolveI18nLabel(value as I18nLabel, undefined);
}

export function summarizeActionParams(
    action: any, obj: any, flow?: any, objectOf?: ActionParamObjectLookup,
): any[] {
    const out: any[] = [];
    const hints = action?.ai?.paramHints;
    for (const p of (Array.isArray(action?.params) ? action.params : [])) {
        const fieldRef: string | undefined = p?.field;
        const field = boundParamField(p, obj, objectOf);
        const name: string | undefined = p?.name ?? fieldRef;
        if (!name) continue;
        // [ADR-0011] What the author wrote for the model about this param: its
        // description takes the place of the label and help text a person
        // reads, and its `enum` of the options.
        const hint = hints && Object.prototype.hasOwnProperty.call(hints, name) ? hints[name] : undefined;
        // What the param takes, against what it is called. The run door resolves
        // the param with no `objectOf` ({@link enforceActionParams}), so under an
        // `objectOverride` it judges type, `multiple`, options and `required` by
        // the OWN object's field of that name: those four are listed from it. The
        // label and the help text stay the named object's. Where `obj` shows no
        // such own field (it has none, or this caller may not read it), the named
        // object's field says what to send.
        const judged = boundParamField(p, obj) ?? field;
        const valueType: string | undefined = p?.type ?? judged?.type;
        const multiple: boolean | undefined = p?.multiple ?? judged?.multiple;
        const label = typeof p?.label === 'string' ? p.label : field?.label;
        // A param's `helpText` is a `template` slot (#27948, ruling A): the
        // parsed value is `{ dialect: 'template', source }`, so the tool
        // schema reads its text, never the object — or an inline locale map
        // (#28266), read in the platform's source language.
        const help = paramHelpText(p?.helpText) ?? field?.description;
        const told = typeof hint?.description === 'string' && hint.description ? [hint.description] : [label, help];
        // [#47671] A param with a condition is listed as not required, since a
        // call may have to leave it out; the description says when it applies.
        const required = Boolean(p?.required ?? judged?.required ?? false);
        const asked = p?.visibleWhen != null ? conditionSource(p.visibleWhen) : undefined;
        const needed = !required && p?.requiredWhen != null ? conditionSource(p.requiredWhen) : undefined;
        const description = [...told, listedValueNote(valueType, multiple), listedConditionNote(asked, needed, required)]
            .filter(Boolean).join(' — ') || undefined;
        // The row lists text values alone, so a hint of numbers says nothing here
        // and the options stay.
        const hinted = Array.isArray(hint?.enum) && hint.enum.some((v: unknown) => typeof v === 'string');
        const optionSource = hinted ? hint.enum : p?.options ?? judged?.options;
        const enumVals = Array.isArray(optionSource)
            ? optionSource
                  .map((o: any) => (typeof o === 'string' ? o : o?.value))
                  .filter((v: any): v is string => typeof v === 'string')
            : [];
        out.push({
            name,
            type: listedJsonType(valueType, multiple),
            required: required && asked === undefined,
            ...(description ? { description } : {}),
            ...(enumVals.length > 0 ? { enum: enumVals } : {}),
        });
    }
    // [#15705] A FLOW action's input contract is its flow's `isInput`
    // variables, not `action.params` — a flow-typed action almost never
    // declares `params`, so this listing answered with no `params` key at all
    // while the MCP `list_actions` tool description promised "its input
    // parameters". An agent could see the action, could invoke it, and had no
    // way to learn a single input name.
    //
    // Second, never first: a declaration the AUTHOR wrote on the action wins
    // outright, so this can only fill a silence. `flow` is optional and the
    // caller resolves it (`domains/mcp.ts` asks the automation service's
    // `getFlow`), which keeps this function pure and leaves every existing
    // call site that passes none — and every non-flow action — byte-identical.
    if (out.length === 0) out.push(...summarizeFlowInputParams(flow));
    return out;
}

/**
 * One input of a flow, as {@link summarizeFlowInputParams} lists it. It is a
 * summary, not an action param declaration: `type` is one of the five words
 * below, never a field type, and the options are reduced to `enum`.
 */
export interface FlowInputParamSummary {
    /** The flow variable's name: the key an invoker sends. */
    name: string;
    /**
     * The JSON type of the value to send. The collecting screen field's type
     * decides it ({@link listedJsonType}); with no such field, or a field that
     * names no type, the variable's own type does, and there a `list` is
     * `'array'` and an `object` is `'object'`. What the list or the object
     * holds is not described: a flow variable does not declare it. A type
     * neither reading knows is `'string'`. An input that declares an
     * `objectName` takes one record id, so it is `'string'` where either
     * reading names a list, an object or a yes or no.
     */
    type: 'string' | 'number' | 'boolean' | 'array' | 'object';
    /** Whether the screen field that collects the variable requires it. */
    required: boolean;
    /**
     * The collecting screen field's label, then what `type` leaves unsaid of
     * the value (a `json` input takes any JSON value, one with an `objectName`
     * a record id); absent when there is neither.
     */
    description?: string;
    /**
     * The collecting screen field's option values that are strings. A number or
     * boolean value is left out, so the list can be partial, and it is absent
     * when no option value is a string.
     */
    enum?: string[];
}

/**
 * The JSON type of a flow variable's own `type`. `list` and `object` are words
 * of `FlowVariableSchema.type` and of no field type, so they are read here and
 * not in {@link listedJsonType}, which also reads the field types of declared
 * action params. The run binds the caller's value as sent, so a list listed as
 * a string reaches the flow as a string.
 */
function flowVariableJsonType(t: string | undefined): FlowInputParamSummary['type'] {
    switch (t) {
        case 'list':
            return 'array';
        case 'object':
            return 'object';
        default:
            return listedJsonType(t);
    }
}

/**
 * A screen flow's input contract, projected onto the same param shape
 * {@link summarizeActionParams} emits for a declared param (#15705).
 *
 * The flow's `isInput` variables ARE the contract — they are what
 * `seedDeclaredVariables` binds from the caller's `params`, so their names are
 * exactly the keys an invoker must send. The variable declaration carries only
 * `name` / `type` / `defaultValue`, so everything an agent needs beyond the
 * name (`label`, `required`, select `options`) is read off the screen node
 * that collects the variable — the same field spec a paused run surfaces.
 *
 * `required` comes from the screen field alone: a flow variable has no
 * `required` key, and inferring one from "declares no `defaultValue`" would
 * invent a contract the author never wrote. A variable no screen collects is
 * still listed — it is a real input, and omitting it would hide the very names
 * this exists to publish — just without the screen-only enrichments.
 *
 * Exported from the package entry (#41704), so a host that lists a flow
 * action's inputs elsewhere reads the flow as MCP `list_actions` does. That
 * listing asks the flow only when the action declares no `params` of its own;
 * declared params win. This function sees the flow alone, so a host that wants
 * the same list checks the action's `params` first.
 */
export function summarizeFlowInputParams(flow: any): FlowInputParamSummary[] {
    const variables: any[] = Array.isArray(flow?.variables) ? flow.variables : [];
    if (variables.length === 0) return [];
    const screenFields = collectScreenFieldSpecs(flow);
    const out: FlowInputParamSummary[] = [];
    for (const v of variables) {
        const name: unknown = v?.name;
        if (v?.isInput !== true || typeof name !== 'string' || !name) continue;
        const field = screenFields.get(name);
        const word = field?.type != null ? listedJsonType(field.type) : flowVariableJsonType(v?.type);
        // An input with an `objectName` is the id of one record of that object,
        // whatever its data type says: every door that starts the flow by name
        // refuses anything but a text or a number there
        // ({@link refuseUnreadableFlowStartRecords}). ⛔ The object is not named,
        // as in {@link listedValueNote}.
        const isRecordId = typeof v.objectName === 'string' && v.objectName !== '';
        const type = isRecordId && word !== 'number' ? 'string' : word;
        const label = typeof field?.label === 'string' ? field.label : undefined;
        const note = isRecordId ? 'Record id' : listedValueNote(field?.type ?? v?.type);
        const description = [label, note].filter(Boolean).join(' — ') || undefined;
        const enumVals = Array.isArray(field?.options)
            ? field.options
                  .map((o: any) => (typeof o === 'string' ? o : o?.value))
                  .filter((x: any): x is string => typeof x === 'string')
            : [];
        out.push({
            name,
            type,
            required: field?.required === true,
            ...(description ? { description } : {}),
            ...(enumVals.length > 0 ? { enum: enumVals } : {}),
        });
    }
    return out;
}

/**
 * Every screen field a flow declares, by field name, first declaration
 * winning. Walks ALL `screen` nodes rather than just the first: a multi-step
 * wizard collects its inputs across several screens, and a contract that
 * stopped at screen one would publish a subset while looking complete.
 *
 * Object-form screens contribute nothing by construction — their `fields` is
 * empty because the client renders the object's own form — so they are simply
 * skipped rather than special-cased.
 */
function collectScreenFieldSpecs(flow: any): Map<string, any> {
    const byName = new Map<string, any>();
    for (const node of Array.isArray(flow?.nodes) ? flow.nodes : []) {
        if (node?.type !== 'screen') continue;
        for (const field of Array.isArray(node?.config?.fields) ? node.config.fields : []) {
            const name: unknown = field?.name;
            if (typeof name !== 'string' || !name || byName.has(name)) continue;
            byName.set(name, field);
        }
    }
    return byName;
}

/**
 * Resolve an action's declared `params[]` to their effective value-shape
 * inputs (ADR-0104 D2). A field-backed param inherits type/multiple/
 * options/required from the referenced object field; an inline param
 * carries them directly (inline overrides win). `obj` is the action's
 * parent object schema (holds `.fields`); pass `undefined` for a global
 * action with only inline params. A param bound through `objectOverride`
 * inherits from that object's field when `objectOf` resolves it
 * ({@link boundParamField}); without `objectOf` — the run doors' call through
 * {@link enforceActionParams} — it reads the own object's same-named field.
 *
 * ⛔ [#18199] THE `multiple` READ BELOW IS NOT THE MULTI-VALUE QUESTION — do not
 * "align" it on `isMultiValueField` because it matched a grep for
 * `field.multiple`. #18199 is the ruling card for the maintainer decision of
 * 2026-09-13 (decision batch #128 item 5, option 1′) that "multi-valued" has ONE
 * definition, and this site was measured against it and EXCLUDED, for the reason
 * the ADR-0104 D2 sentence above already gives: this function INHERITS an
 * author's declaration onto a descriptor, it does not decide anything from it.
 * The one definition is asked of the descriptor one frame down, where the
 * decision actually happens — `validateActionParams` builds the param's schema
 * with `valueSchemaFor({ type, multiple, options })`, whose last line is
 * `isMultiValueField(def) ? z.array(element) : element`. So the runtime already
 * follows the one definition here, through the spec's own consumer. Pre-computing
 * the verdict into this field would ALSO break the inheritance contract: the key
 * would stop carrying what the author wrote, and the predicate would then be
 * applied to its own output.
 */
export function resolveDeclaredActionParams(
    _deps: ActionExecutionDeps, action: any, obj: any, objectOf?: ActionParamObjectLookup,
): ResolvedActionParam[] {
    const out: ResolvedActionParam[] = [];
    for (const p of (Array.isArray(action?.params) ? action.params : [])) {
        const fieldRef: string | undefined = p?.field;
        const field = boundParamField(p, obj, objectOf);
        const name: string | undefined = p?.name ?? fieldRef;
        if (!name) continue;
        out.push({
            name,
            type: p?.type ?? field?.type,
            multiple: p?.multiple ?? field?.multiple,
            required: Boolean(p?.required ?? field?.required ?? false),
            options: p?.options ?? field?.options,
        });
    }
    return out;
}

/** The CEL text of a param's condition, in either spelling it is stored in. */
function conditionSource(predicate: unknown): string {
    if (typeof predicate === 'string') return predicate;
    const source = (predicate as { source?: unknown } | null)?.source;
    return typeof source === 'string' ? source : '';
}

/**
 * [#47671] `resolved` with each param's `visibleWhen` / `requiredWhen` judged
 * over the submitted bag, by the judge the console's param dialogs use
 * (`judgeActionParamConditions`), so a call the dialog would send is a call this
 * door takes. An action with no condition comes back as it is.
 *
 * A param with a `field` has its own conditions only: the field's keys of the
 * same names are not taken over.
 */
function withParamConditions(
    action: any, resolved: ResolvedActionParam[], bag: Record<string, unknown>, ec: ExecutionContext | undefined,
): ResolvedActionParam[] {
    const conditions = new Map<string, { visibleWhen?: any; requiredWhen?: any }>();
    for (const p of action.params) {
        const name: string | undefined = p?.name ?? p?.field;
        if (name && (p.visibleWhen != null || p.requiredWhen != null)) conditions.set(name, p);
    }
    if (conditions.size === 0) return resolved;
    const verdict = judgeActionParamConditions(
        resolved.map((p) => ({
            name: p.name,
            required: p.required,
            visibleWhen: conditions.get(p.name)?.visibleWhen,
            requiredWhen: conditions.get(p.name)?.requiredWhen,
        })),
        bag,
        ec?.userId == null ? undefined : { id: String(ec.userId), positions: ec.positions, organizationId: ec.tenantId },
        { label: action?.name, timezone: ec?.timezone },
    );
    return resolved.map((p) => {
        const own = conditions.get(p.name);
        if (!own) return p;
        const required = verdict.required.has(p.name);
        const reason = verdict.unjudged.get(p.name);
        return {
            ...p,
            required,
            condition: {
                ...(verdict.hidden.has(p.name) ? { notAskedFor: conditionSource(own.visibleWhen) } : {}),
                ...(required && !p.required ? { requiredBecause: conditionSource(own.requiredWhen) } : {}),
                ...(reason !== undefined ? { unjudged: { source: conditionSource(own.requiredWhen), reason: reason.split('\n')[0]! } } : {}),
            },
        };
    });
}

/**
 * The bag ADR-0104 D2 judges: the request's own, less its UNDECLARED
 * `outputs.<key>` decision outputs when this action's request folds them
 * ({@link foldsApiDecisionOutputs}; D2 amended 2026-10-30, #27738). Those
 * keys are per request, so no declaration can name them; the forwarded target
 * (the approvals decide route) judges their values against the request's own
 * `decisionOutputs`. A declared param stays judged as declared, whatever its
 * name, and every other undeclared key is refused exactly as before.
 */
function paramBagUnderContract(action: any, resolved: ResolvedActionParam[], bag: Record<string, unknown>): Record<string, unknown> {
    if (!foldsApiDecisionOutputs(action)) return bag;
    const declared = new Set(resolved.map((p) => p.name));
    const judged: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(bag)) {
        if (isApiDecisionOutputParam(key) && !declared.has(key)) continue;
        judged[key] = value;
    }
    return judged;
}

/**
 * Enforce an action's declared param contract against the request bag
 * BEFORE the handler runs (ADR-0104 D2). Returns a `400`-worthy error message
 * when the contract is violated, `null` when the bag conforms.
 *
 * **Strict by default since 17.0** (#3438). R3 asked for a warn-then-error
 * window; the ADR's 2026-07-30 addendum declined it on the merits rather than
 * postponing the flip by a major. What a violation strands here is a CALLER,
 * not data: the rejection is a 400 naming the offending param and the declared
 * list, delivered to the developer or agent who can fix it in one edit, and
 * undoable with `OS_ALLOW_LAX_ACTION_PARAMS`. Deferring that to 18.0 would have
 * charged every deployment a second upgrade ceremony to defer a break that
 * costs one edited call. (D1's half went the opposite way for the opposite
 * reason — it strands stored rows, which nobody can edit their way out of.)
 *
 * ## Which param-less actions keep the pass-through: those with a HANDLER
 *
 * A handler action that declares no `params` keeps the pass-through (ADR-0104
 * D2's boundary, unchanged for it): its handler is the author's own code
 * deciding what its bag means, and there is no declaration to judge the bag by.
 *
 * A declarative update (`operation: 'update'`, {@link isDeclarativeUpdateAction})
 * does NOT, and the reason is what its bag is for (#24268). It has no handler:
 * the bag is merged over `patch` and WRITTEN to the row
 * ({@link declarativeUpdateWrite}). So its declared `params` list is its whole
 * wire write set, and an empty or absent list is an EMPTY accept set rather
 * than an absent contract. Without that reading, an action declaring
 * `patch: { status }` and nothing else wrote any field the caller may write —
 * declared one field, enforced none. Its bag is judged here by the same
 * validator against `[]`, so every key is refused except the dispatcher
 * built-ins: the same message, the same 400 at the REST door, the same
 * `OS_ALLOW_LAX_ACTION_PARAMS` escape hatch a declared-params action gets. No
 * switch of its own.
 *
 * ## One undeclared family a forwarded api action admits (#27738)
 *
 * A `type: 'api'` action whose request folds the `outputs.<key>` decision
 * outputs is judged without them ({@link paramBagUnderContract}), so an
 * Approve or Reject carrying the approver's decision outputs reaches the fold
 * instead of a 400. Every other key is judged as above.
 */
export function enforceActionParams(deps: ActionExecutionDeps,
    action: any,
    obj: any,
    bag: Record<string, unknown>,
    where: {
        objectName?: string;
        actionName?: string;
        /** [#46717] A door an agent drives: the text of a list or an object is refused on a `json` param. */
        refuseJsonText?: boolean;
        /** [#47671] The caller, whom a param's condition may read and in whose zone it names a day. */
        ec?: ExecutionContext;
    },
): string | null {
    const declaresParams = Array.isArray(action?.params) && action.params.length > 0;
    let issues: ReturnType<typeof validateActionParams>;
    if (!declaresParams && !isDeclarativeUpdateAction(action)) {
        // A param-less handler action keeps the ADR-0104 D2 pass-through for
        // its custom keys, except a near-miss spelling of a built-in
        // (`selectedIds` for `_selectedIds`), refused in the contract's own
        // words: a selection is carried only under the key the door reads.
        const nearMisses = Object.keys(bag).filter(isBuiltinParamNearMiss);
        if (nearMisses.length === 0) return null;
        issues = validateActionParams([], Object.fromEntries(nearMisses.map((key) => [key, bag[key]])));
    } else {
        const declared = resolveDeclaredActionParams(deps, action, obj);
        const resolved = declaresParams ? withParamConditions(action, declared, bag, where.ec) : declared;
        issues = validateActionParams(resolved, paramBagUnderContract(action, resolved, bag), { refuseJsonText: where.refuseJsonText });
    }
    if (issues.length === 0) return null;
    const summary = issues.map((i) => i.message).join('; ');
    if (!laxActionParams()) {
        return `Invalid action params: ${summary}`;
    }
    const key = `${where.objectName ?? GLOBAL_ACTION_OBJECT_KEY}/${where.actionName ?? action?.name ?? 'action'}`;
    warnActionParamsOnce(
        key,
        `[action-params] ${key}: ${summary} — accepted because ` +
        `OS_ALLOW_LAX_ACTION_PARAMS=1 (ADR-0104 D2; unset it to reject with 400)`,
    );
    return null;
}

/**
 * Build the action-body `ctx.session` from the request ExecutionContext.
 *
 * The shape this returns is DECLARED by {@link ActionSessionSchema}
 * (`@objectstack/spec/ui`), for which this function is the ONLY producer —
 * #5697 declared the shape as it stood, #5779 added the canonical `positions`
 * key and demoted `roles` to a deprecated alias, and this function is the
 * matching producer half (#5613). The consistency between what is declared and
 * what is built is pinned in `action-session-shape-contract.test.ts`; that pin,
 * not this comment, is what keeps the two from drifting.
 *
 * `organizationId` is the blessed name for the caller's active org — the
 * same value as the `organization_id` column and `current_user.organizationId`
 * (RLS). The deprecated `session.tenantId` alias (#3280) was removed in v16
 * (#3290); the driver-layer `ExecutionContext.tenantId` it is sourced from is
 * a distinct, configurable axis and stays. Returns `undefined` — never `{}` —
 * for a genuinely context-less / self-invoked call, so a body can tell "no
 * identity envelope at all" from "an anonymous caller" (#3712).
 *
 * ## `positions` is canonical, `roles` is its deprecated alias (#5613)
 *
 * Both keys carry the SAME array, `ExecutionContext.positions` — the ADR-0090
 * D3 vocabulary. `positions` is the spelling an action body should read.
 * `roles` is emitted only for the length of the deprecation window announced by
 * the ADR-0087 semantic migration `action-session-roles-to-positions`, and is
 * then removed on the path `session.tenantId` already walked (#3280 deprecate →
 * #3290 remove). Emitting both, with identical values, is precisely what makes
 * the migration a change of key and nothing else — a body can be moved to
 * `positions` and verified while the alias is still live.
 *
 * The conditional spread is unchanged, so absent still means the KEY IS ABSENT:
 * a context with no positions (or a non-array `positions`) yields NEITHER key,
 * and since a session is only built at all when the context carries a user or
 * an org, neither key can ever appear alone.
 *
 * ⚠️ Under either spelling this array is NOT an authorization input. Privilege
 * is judged by the security service — capability grants, placements, derived
 * posture (ADR-0095) — never by a name-string comparison; rewriting
 * `roles.includes('admin')` as `positions.includes('admin')` migrates the
 * defect rather than the read.
 *
 * ## NOT the hook `ctx.session`
 *
 * This docblock used to say it mirrors the hook `ctx.session` shape (#3280).
 * That claim stopped being true at #5050, which retired
 * `HookContext.session.roles` outright: the hook session is a DIFFERENT key set
 * (`actor`, `accessToken`, `isSystem`, the skip flags) from a different producer
 * (ObjectQL's `buildSession()`), so "same key, two realities" was exactly the
 * hazard the sentence advertised as a convenience. The two surfaces do now
 * agree on `positions` — same vocabulary, same "descriptive, never an
 * authorization input" boundary (#5605 declared it hook-side) — which is the
 * POINT of this rename, not a coincidence.
 */
export function buildActionSession(_deps: ActionExecutionDeps, ec: any): ActionSession | undefined {
    if (!ec || (ec.userId == null && ec.tenantId == null)) return undefined;
    return {
        ...(ec.userId != null ? { userId: String(ec.userId) } : {}),
        ...(ec.tenantId != null ? { organizationId: String(ec.tenantId) } : {}),
        // Dual-emitted for the #5613 deprecation window: `positions` canonical,
        // `roles` the alias, ONE array under two names (same value, by
        // construction — not two reads that could drift apart).
        ...(Array.isArray(ec.positions) && ec.positions.length
            ? { positions: ec.positions, roles: ec.positions }
            : {}),
    };
}

/**
 * The ExecutionContext an action BODY's own reads/writes execute under —
 * the caller's envelope, elevated with `isSystem: true` (#3914).
 *
 * This is what makes the `[action-audit]` line TRUE. Before #3914 the body's
 * engine facade called `ql.update(...)` with NO context at all, which is not
 * "trusted" — it is IDENTITY-LESS, and identity-less is strictly WORSE than
 * either coherent posture: plugin-sharing's write gate short-circuits on
 * `!context.userId` (there is no user to own anything) and its bypass needs
 * `context.isSystem`, so every owner-scoped write from an action body died
 * `FORBIDDEN` — as the built-in admin — while the audit line announced
 * RLS-bypassing trusted execution. Objects with a `public` sharing model or
 * no owner field passed the gate early, which is why only *some* actions
 * broke and the defect read as object-dependent flakiness.
 *
 * Elevating (rather than binding to the caller's RLS) is the posture #2849
 * already documents and gates for: an action body is trusted code, admitted
 * by the invoke-time capability + `ai.exposed` checks, and hook bodies
 * already get exactly this (the engine's `buildHookApi` falls back to
 * `{ isSystem: true }`). Spreading the caller's envelope FIRST keeps the
 * write attributable and correctly scoped — `userId` stamps `created_by` /
 * `updated_by`, `tenantId` stamps the org column and drives driver-level
 * tenant isolation, `transaction` joins an open transaction — instead of the
 * unattributable, org-less rows a bare `{ isSystem: true }` would write.
 *
 * [#25653] The elevation also carries the app-automation elevation mark
 * (`'action'`, `@objectstack/core`): an action body is app-authored
 * automation, and the identity-assignment refusal (plugin-security) judges its
 * writes to the four identity objects as it judges a system flow's — through
 * `ctx.api` (the mark is carried across `createContext`'s parse) and
 * `ctx.engine` alike. This builder serves every handler an action door
 * dispatches, a host code handler included; a census of the handlers on
 * `main` found none that writes those objects.
 */
export function buildActionExecutionContext(ec: any): Record<string, unknown> {
    return appAuthoredSystemContext('action', ec && typeof ec === 'object' ? (ec as Record<string, unknown>) : undefined);
}

/**
 * Build the action-body `ctx.api` — a real `ScopedContext` bound to
 * {@link buildActionExecutionContext}, mirroring what hook bodies get from
 * `HookContext.api` (#3914).
 *
 * Without this the sandbox's `buildSandboxApi` fell through to a repo facade
 * synthesized against the raw engine's CRUD primitives: the raw `ObjectQL`
 * engine has no `.object()` (that lives on `ScopedContext`, reachable only
 * via `engine.createContext()`, which the action path never called), so the
 * facade proxied every call context-less. Returns `undefined` when the engine
 * predates `createContext`, leaving the sandbox's own fallback in charge.
 *
 * [#21454] Served through the stored-metadata reader seam
 * (`stored-metadata-reader-seam.ts`): this context is elevated, and it is the
 * `ctx.api` a host code handler receives, so a read of the stored-metadata-body
 * family answers the generic data door's form (the body projected, the content
 * hash keyed) and never the stored row. [#21594] An action BODY's API is built
 * over this one by the sandbox (`buildSandboxApi`), whose body layers refuse a
 * family read or write before it reaches this seam.
 *
 * [#28861] A write through it that the engine stored, whose parent roll-up
 * could not be recomputed after it, answers the write's success to the
 * handler (`landed-write-answer.ts`), on this context and every one it
 * derives. That layer sits beneath the reader seam, so the answer is served
 * like any write's return.
 *
 * It is built over {@link keepActionDoorProvenance}, beneath both layers, so
 * it and every api derived from it carry the action door's origin flag: on
 * it, `platformSystemApi(ctx.api)` answers what `ctx.api.sudo()` answers.
 */
export function buildActionApi(_deps: ActionExecutionDeps, ql: any, ec: any): any | undefined {
    if (!ql || typeof ql.createContext !== 'function') return undefined;
    const served = (scoped: unknown) =>
        serveStoredMetadataReadsThrough(
            answerLandedWritesDespiteStaleSummary(keepActionDoorProvenance(scoped), ACTION_API_SURFACE),
            ql,
        );
    try {
        return served(ql.createContext(buildActionExecutionContext(ec)));
    } catch {
        // A malformed caller envelope must not sink the action — fall back to
        // the bare elevated context (the same shape hooks default to), marked
        // as the body's elevation like every other (#25653).
        try {
            return served(ql.createContext(buildActionExecutionContext(undefined)));
        } catch {
            return undefined;
        }
    }
}

/** The action door's origin flag: `true` on the api {@link buildActionApi} builds, and on every api derived from it. */
const ACTION_DOOR_ORIGIN = Symbol.for('objectstack.runtime.actionDoorOrigin');

/** On the action door's api, the platform's own system api is answered by `sudo()`. */
const ACTION_DOOR_ANSWERS: ReadonlyMap<PropertyKey, PropertyKey> = new Map([[PLATFORM_SYSTEM_API, 'sudo']]);

/**
 * The action door's provenance layer: `api`, and every api derived from it
 * (the shared walk, `deriveThroughSeam`: `sudo()`, `withRunAs(...)`, a
 * transaction's context, and the api a symbol-keyed member derives, the
 * user-grants seed's included), carry {@link ACTION_DOOR_ORIGIN},
 * and on each the platform's own system api (`platformSystemApi`, objectql)
 * is the api's `sudo()`: the `'action'` mark {@link buildActionExecutionContext}
 * sets, and any `flowRunId`, stay. So a handler handing its own `ctx.api` to
 * `platformSystemApi` gains nothing, and its writes to the identity-assignment
 * objects are refused as an action handler's are
 * (`content/docs/permissions/system-context.mdx`). `platformSystemApi` takes
 * the mark off only the api the audit writer holds, a hook api the engine
 * builds, which this layer never wraps.
 *
 * A flag of the action door's own, and ⛔ not the engine's app-authored one:
 * that one also refuses a permanent delete (ADR-0148 D3), and a host code
 * handler keeps the engine's permanent delete. Repositories pass through
 * unchanged. Not a security boundary: the handler's package registered
 * through the engine it holds, whose `createContext({ isSystem: true })`
 * already builds a system api with neither the mark nor the run.
 */
function keepActionDoorProvenance<T>(api: T): T {
    return deriveThroughSeam(api, ACTION_DOOR_ORIGIN, (_name, repo) => repo, ACTION_DOOR_ANSWERS);
}

/** [#28861] The surfaces the stale-column line names, for an action handler's two data handles. */
const ACTION_API_SURFACE = 'action ctx.api';
const ACTION_ENGINE_SURFACE = 'action ctx.engine';

/**
 * The sentence a caller still on the WITHDRAWN bare-filter shape must read
 * (#15124). Exported because the wording IS the contract here: this refusal is
 * a plain `Error` carrying no ADR-0112 `code`/`status` — the same shape its
 * sibling {@link ENGINE_DELETE_REJECT_MESSAGE} has — so a bare `toThrow()`
 * would stay green against any unnamed `Error` at all, and the pin has to
 * compare text.
 */
// The card id stays in this comment and out of the string: a runtime message
// reaches authors and operators who have no tracker to resolve `#NNNN` with
// (#15124, and `check:doc-authoring` enforces it).
export const ACTION_ENGINE_FIND_ENVELOPE_PRESCRIPTION =
    'ctx.engine.find(object, query) takes the engine QUERY ENVELOPE, not a bare filter — '
    + 'move the filter under `where`: find(object, { where: { … } }).';

/**
 * The envelope's own key set, read off the DECLARATION rather than restated.
 *
 * Resolved on first use, never at module load: `EngineQueryOptionsSchema` is a
 * `lazySchema` proxy whose whole purpose is to defer building its closures, and
 * touching `.shape` here would build them for every process that imports this
 * module whether or not an action ever runs.
 */
let actionEngineFindEnvelopeKeys: ReadonlySet<string> | undefined;
function findEnvelopeKeys(): ReadonlySet<string> {
    return (actionEngineFindEnvelopeKeys ??= new Set(
        Object.keys((EngineQueryOptionsSchema as unknown as { shape: Record<string, unknown> }).shape),
    ));
}

/**
 * Refuse the shape #15124 withdrew, loudly, BEFORE the engine sees it.
 *
 * ## Why the engine's own refusal is not enough
 *
 * `ObjectQL.find` already rejects option keys it does not execute (#4371) —
 * but that check deliberately exempts a `null` VALUE, because on an option bag
 * a `null` is a withdrawal carrying no intent a drop could lose. On a FILTER
 * the same rule is exactly wrong: `{ deleted_at: null }` is the "rows with no
 * X" idiom, so the key is dropped, the read widens to every row, and the call
 * resolves. Measured on a real engine over three seeded rows, the excluded row
 * came back with the others.
 *
 * Until this card the facade WRAPPED its argument, so no filter key ever
 * reached that exemption; passing the envelope through without this guard is
 * what would have opened the path. A handler's next line after such a read is
 * routinely a delete, so this is the silent-data-loss class, not a DX nit.
 *
 * ## Why the key set comes from the schema
 *
 * The declared parameter type is `EngineQueryOptions`. Reading the same
 * schema's shape here makes the compile-time refusal and the runtime refusal
 * one fact with one source: a key the type rejects is a key this rejects, and a
 * key the engine grows in the spec is legal in both on the same day.
 *
 * ⚠️ MEASURED DELTA, deliberate: the engine's own `find` set additionally
 * carries six driver pass-through keys (`transaction`, `tenantId`,
 * `tenantIds`, `timezone`, `bypassTenantAudit`, `preserveAudit`) that
 * `EngineQueryOptions` does not declare. They stay refused here. Three of them
 * are tenancy escape hatches, this facade is trusted and context-less by
 * design, and no typed caller can write any of them — so agreeing with the
 * TYPE is both the narrower and the fail-closed reading. Retired keys
 * (`cursor`, `distinct`) are in the shape and pass through on purpose: the
 * engine answers them with their tombstone, which is the better message.
 */
function assertActionEngineFindEnvelope(object: string, query: Record<string, unknown> | undefined): void {
    if (!query) return;
    const legal = findEnvelopeKeys();
    let stray: string[] | undefined;
    for (const key of Object.keys(query)) {
        if (legal.has(key)) continue;
        (stray ??= []).push(key);
    }
    if (!stray) return;
    throw new Error(
        `find('${object}') was given ${stray.length > 1 ? 'keys' : 'a key'} `
        + `${stray.map((k) => `'${k}'`).join(', ')} the query envelope does not carry. `
        + `${ACTION_ENGINE_FIND_ENVELOPE_PRESCRIPTION} `
        + `Envelope keys: ${[...legal].sort().join(', ')}.`,
    );
}

/**
 * Build the action-body `ctx.engine` — the slim CRUD surface handler suites
 * use. Every call carries {@link buildActionExecutionContext} so `ctx.engine`
 * and `ctx.api` write under the SAME identity (#3914); passing `ec` is what
 * separates a trusted write from a context-less one.
 *
 * [#28861] A write the engine stored, whose parent roll-up could not be
 * recomputed after it, answers the write's success here, as on `ctx.api`
 * ({@link landedWriteAnswer}): the handler's next line runs. Every other
 * throw, a refusal before the write among them, reaches the handler as is.
 */
export function buildActionEngineFacade(_deps: ActionExecutionDeps, ql: any, ec?: any): any {
    const context = buildActionExecutionContext(ec);
    return {
        async insert(object: string, data: Record<string, unknown>): Promise<{ id: string }> {
            let res: unknown;
            try {
                res = await ql.insert(object, data, { context });
            } catch (e) {
                res = landedWriteAnswer(e, object, ACTION_ENGINE_SURFACE);
            }
            const id = (res && (res as any).id) ?? (data as any).id;
            return { id };
        },
        async update(object: string, id: string, data: Record<string, unknown>): Promise<void> {
            try {
                await ql.update(object, data, { where: { id }, context });
            } catch (e) {
                landedWriteAnswer(e, object, ACTION_ENGINE_SURFACE);
            }
        },
        // Both spellings are DECLARED contract (#15117), not a tolerance: the
        // spec's `ActionEngineFacade.delete` takes `string | string[]`.
        //
        // [#17620] And there is no third, undeclared one. This loop used to
        // open with `if (id != null)`, so a NULLISH element was silently
        // skipped and the call resolved as though the deletion had happened —
        // a silent no-op on a destructive verb. The declared type excludes
        // nullish, so no typed caller ever reached it; the population was
        // UNTYPED hosts (a JS host, a `registerAction` handler whose slot is
        // still `(ctx: any)`), which is exactly the population that cannot see
        // the loss. Every id now goes to `ql.delete` as written, where the
        // engine's own dispatch predicate refuses a `where.id` that is not a
        // truthy scalar (`ENGINE_DELETE_REJECT_MESSAGE`) — the loud answer the
        // declaration already implied. Removing the guard declares nothing new:
        // it pulls the runtime back onto the contract that is already on the
        // record, here, in the spec member doc, and in the `never a null id`
        // pin at `packages/spec/src/ui/action-params.test.ts`.
        //
        // [#28861] Each id's landed delete is answered on its own, so a stale
        // roll-up after one id's delete does not leave the later ids undeleted.
        async delete(object: string, idOrIds: string | string[]): Promise<void> {
            const ids = Array.isArray(idOrIds) ? idOrIds : [idOrIds];
            for (const id of ids) {
                try {
                    await ql.delete(object, { where: { id }, context });
                } catch (e) {
                    landedWriteAnswer(e, object, ACTION_ENGINE_SURFACE);
                }
            }
        },
        // [#15124] The ENVELOPE goes through — this arm no longer builds one.
        //
        // It used to take the `where` half alone and wrap it
        // (`{ where: query }`, with an empty bag passed through unwrapped), so
        // the facade's parameter shape differed from the engine's for no reason
        // a caller could see. The cost was silent: an author who wrote the
        // engine's own envelope got `{ where: { where: … } }`, which matches no
        // row and resolves to `[]` with no error. The director seat withdrew
        // that parameter shape rather than reserving the field name `where`
        // across every customer's data model to refuse it — one platform, one
        // query shape. The spec member (`ActionEngineFacade.find`,
        // `packages/spec/src/ui/action-params.zod.ts`) now declares
        // `EngineQueryOptions` minus `context`, so the handler writes what the
        // engine reads and this arm only adds the identity.
        //
        // `context` is spread LAST on purpose: the facade is trusted and
        // context-less by design (#3914, ADR-0096), so the elevated context it
        // built wins over any `context` a caller put in the envelope. It is not
        // an authorization the caller gets to choose. Pinned in
        // `action-engine-facade-find-envelope.test.ts`.
        //
        // ⚠️ [#19237] The TYPE no longer admits the key — the spec member
        // subtracts it with `Omit`, ADR-0049's remove arm — but THIS ARM IS
        // UNCHANGED and still accepts it. Two halves, deliberately asymmetric:
        //
        //   - a TYPED caller now gets a compile error at the call site, which
        //     is the whole of the #19237 remedy;
        //   - an UNTYPED one (a JS config handler, a local copy of the context
        //     type, `(ctx: any)`) still passes a `context` and still has it
        //     overridden here, silently, exactly as before.
        //
        // Closing the second half means making this arm THROW on an identity
        // key, which is a runtime permission behaviour change and not a thing a
        // type narrowing gets to smuggle in. `findEnvelopeKeys()` therefore
        // still reads `context` off `EngineQueryOptionsSchema` as legal, and
        // the override — not a refusal — is what the untyped channel gets.
        // ⛔ Do not "finish the job" here without a ruling that covers it.
        async find(object: string, query?: Record<string, unknown>): Promise<Array<Record<string, unknown>>> {
            // …and the withdrawn shape is refused HERE, before the engine, so
            // the untyped channel gets the same answer the type gives
            // (`assertActionEngineFindEnvelope` above says why the engine's own
            // check cannot be the whole of it).
            assertActionEngineFindEnvelope(object, query);
            // [#21454] The answer is served through the stored-metadata reader
            // seam: this read is elevated, so a read of the stored-metadata-body
            // family answers the generic data door's form (the body projected,
            // the content hash keyed), never the stored row.
            return serveStoredMetadataRead(object, query, ql, async (q) => {
                const rows = await ql.find(object, { ...((q as Record<string, unknown> | undefined) ?? {}), context } as any);
                return Array.isArray(rows) ? rows : ((rows as any)?.value ?? []);
            });
        },
    };
}

/**
 * The subject-record load's outcome, as the two action doors hand it to a
 * handler (commit f19475c0a).
 */
export interface ActionSubjectRecordLoad {
    /** What the handler receives as `ctx.record`. Unchanged by commit f19475c0a. */
    record: Record<string, unknown>;
    /**
     * `true` exactly when a caller-scope load was ATTEMPTED and did not deliver
     * the row. Absent-or-`false` otherwise — including for the record-less and
     * new-record actions that never attempt one.
     */
    recordLoadDenied: boolean;
}

/**
 * Load an action's subject record IN THE CALLER'S OWN SCOPE, and report whether
 * that load actually delivered the row (commit f19475c0a). ONE producer for both action
 * doors — the MCP `run_action` bridge below and the REST `/actions` route
 * (`domains/actions.ts`) — because the signal it emits is documented to app
 * authors, and a signal only one of two doors sets is an authorization guard
 * that is silently inert on the other.
 *
 * ## Why the signal exists
 *
 * The load runs under the CALLER's `ExecutionContext` deliberately: an action's
 * subject row must be readable by the person invoking the action. But the body
 * that follows runs ELEVATED (`buildActionExecutionContext` = `isSystem: true`,
 * settled design — #3914), so authorization has to be re-established INSIDE the
 * handler, and the platform's most natural predicate for that was broken:
 *
 *  - a refused/absent load leaves `record` as `{}`, so `record.id == null`;
 *  - the `recordId` stamp below fires on exactly that condition.
 *
 * The stamp condition and the load-failure condition COINCIDED, so
 * `if (!ctx.record?.id) refuse()` — the guard an author reaches for first —
 * was true on a row the caller cannot read, every time. The stamp is NOT the
 * defect and is kept verbatim: new-record / record-less actions legitimately
 * depend on `recordId` being in place, and removing it would break them.
 * What was missing is a second, independent channel saying "this id did not
 * resolve in your caller's scope", which is what `recordLoadDenied` is.
 *
 * ## What the flag can and cannot tell you
 *
 * It reports "the caller-scope load did not deliver the row", NOT "the platform
 * caught an authorization error". The read path collapses the two on purpose:
 * a row filtered out by RLS and an id that names nothing both arrive as
 * `RECORD_NOT_FOUND` / 404 (`recordNotFoundError`, `@objectstack/core`), which
 * is existence non-disclosure working as designed — the same reason the doc
 * comment on the call site says "an unseen record reads as not-found". Nothing
 * in the caught error separates them, so this flag deliberately does not
 * pretend to, and carries no code/status: for an authorization decision the two
 * are ONE answer — this caller has not demonstrated read access to that row.
 *
 * ## A read granted for reading alone loads nothing
 *
 * [ruling 6429330267] The load decides what then runs on the row, so it is
 * asked on that write's behalf (`askedByAWrite`, `@objectstack/core`). Every
 * door that loads a row to run something on it loads it here: an action's
 * subject, selection and reference params, a flow start, a resume.
 */
export async function loadActionSubjectRecord(
    objectName: string,
    recordId: string | undefined,
    getRecord: () => Promise<any>,
): Promise<ActionSubjectRecordLoad> {
    let record: Record<string, unknown> = {};
    let recordLoadDenied = false;
    if (recordId && !isObjectLessActionKey(objectName)) {
        try {
            const got: any = await askedByAWrite(getRecord);
            if (got?.record) record = got.record;
            // A resolved call that carried no row is the same fact as a thrown
            // one — the protocol's own 404 arrives as a throw, but a data
            // service that answers `{ record: undefined }` must not read as a
            // successful load just because it declined to throw.
            else recordLoadDenied = true;
        } catch {
            /* new-record / record-less actions pass an empty record */
            recordLoadDenied = true;
        }
    }
    // ⛔ Do NOT delete: a new-record / record-less action's handler reads its
    // id from here. `recordLoadDenied` is what tells the two cases apart now.
    if (record && (record as any).id == null && recordId) (record as any).id = recordId;
    return { record, recordLoadDenied };
}

/**
 * The `ctx` keys that carry {@link loadActionSubjectRecord}'s verdict into an
 * action context — spread so the flag is ABSENT rather than `false` when no
 * load was refused, matching the `referentialFieldClear` marker convention on
 * the sandbox seam: a body reads `ctx.recordLoadDenied === true`.
 */
export function actionRecordLoadSignal(load: ActionSubjectRecordLoad): { recordLoadDenied?: true } {
    return load.recordLoadDenied ? { recordLoadDenied: true } : {};
}

/**
 * [#16370] Contract point 3, as the ONE function all three action doors call.
 *
 * ## What was wrong
 *
 * {@link loadActionSubjectRecord} computes the caller-scope load's verdict for
 * every door, and exactly ONE door consumed it as a refusal — the declarative
 * update (#15079). The flow door and the script/body door spread the same
 * verdict into the context as a field and PROCEEDED: MCP `run_action` on a
 * `type: 'flow'` action answered `ok: true` and started a persisted run for a
 * `recordId` the caller cannot read — and for an id that names nothing at all —
 * while `get_record` answered "not found" and `update_record` answered "no
 * access" for that same id, in the same session.
 *
 * #15168 made the verdict AVAILABLE to an author's opt-in guard, which is not
 * the same thing as the platform enforcing it, and its own note said so: the
 * reading it left open ("whether the automation engine acts on it … is a
 * separate reading") is this function. A swallowed load must never become an
 * implicit grant — the rule is #15079's, and a rule implemented at one of three
 * doors is the failure class commit f19475c0a and #15168 each already paid for here.
 *
 * ## The predicate is the LOAD's verdict — ⛔ never the action's `locations`
 *
 * `recordLoadDenied` is `true` exactly when a caller-scope load was ATTEMPTED
 * and did not deliver the row: a `recordId` was supplied AND the action key is
 * not object-less. So the two shapes that must not change are excluded BY
 * CONSTRUCTION rather than by a second test that could drift out of step with
 * the producer — a **record-less** action (object-less key) and a **new-record**
 * action (no `recordId`) never attempt a load, so their verdict is never `true`
 * and their stamp behaviour is byte-for-byte what it was.
 *
 * ⛔ NOT {@link summarizeAction}'s `requiresRecord`, which is derived from
 * `locations` — optional metadata an author may omit entirely, which is exactly
 * why contract point 7 refuses to be left to it. An authorization refusal keyed
 * on optional metadata is absent for precisely the authors who declared least.
 *
 * ⚠️ The refusal is the SHARED not-found envelope (`recordNotFoundError`, 404
 * `RECORD_NOT_FOUND`) — ⛔ never a 403, ⛔ never a new "denied" code. The read
 * path collapses "filtered out by RLS" and "this id names nothing" on purpose
 * (existence non-disclosure), nothing in the caught error separates them, and a
 * refusal that distinguished the two would make this door the existence oracle
 * every other door declines to be. #15079 argued it; this consumes the argument
 * rather than reopening it.
 *
 * [#34699] `caller` is whose language the envelope's `userMessage` is in (the
 * request's `locale`, then its `workspaceLocale`, then `en`): every door that
 * holds the caller's execution context passes it, so the action and flow-start
 * doors answer the sentence the data door answers for the same miss. It
 * changes the language only — the sentence is one text for a hidden row and a
 * missing one, so no door becomes an existence oracle through it.
 */
export function refuseDeniedSubjectLoad(
    objectName: string,
    recordId: string | undefined,
    subject: ActionSubjectRecordLoad,
    caller?: UserMessageCaller | null,
): void {
    if (!subject.recordLoadDenied) return;
    // The producer never attempts a load without a `recordId`, so the verdict
    // cannot be `true` without one. The `??` names the id in the envelope; it is
    // ⛔ NOT a second condition — a guard whose extra clause can switch it off is
    // the inert-guard shape this whole seam exists to remove.
    throw recordNotFoundError(objectName, recordId ?? '', caller);
}

/**
 * [#30848] The declarative update's object-level update refusal, judged before
 * its subject-load verdict is: the data door's order, "the update is judged
 * before the record is looked up" (`http-protocol.mdx`).
 *
 * ## What was wrong
 *
 * A caller who may read an object but holds no edit grant on it, writing a
 * row their scope hides (or an id that names nothing), was answered
 * `404 RECORD_NOT_FOUND` by a declarative `operation: 'update'` action,
 * through REST `/actions` and MCP `run_action` both, while the data door
 * answered the same write `403 PERMISSION_DENIED` (`PATCH /data`, MCP
 * `update_record`). The action door consumed {@link refuseDeniedSubjectLoad}'s
 * 404 first, so the write, which would have been refused for the object
 * before any row was read, was never asked. On a row the caller can see, the
 * write is asked and both doors already answered 403.
 *
 * ## The ask, and why it is not a second decision
 *
 * Asked only when the subject load was denied: on a delivered row the write
 * below carries the caller's identity and the data plane answers its own
 * refusal, the same one this ask stands in for. The question is the security
 * service's `explain` for `update` on the object, the contract's "would the
 * middleware allow this operation?" bottom line, computed by the enforcement
 * walk and not re-derived here from permission sets (the REST import-template
 * gate asks `create` the same way). ⛔ No row is named: the answer must not
 * depend on whether the id names a row, or the door becomes an existence
 * oracle.
 *
 * - `allowed` ⇒ no refusal here; the caller who may update the object keeps
 *   the not-found answer, one answer for a hidden row and a missing id.
 * - a denial, or an `explain` that throws ⇒ the data door's own refusal:
 *   `403 PERMISSION_DENIED` with the middleware's user-facing sentence
 *   (`permission_denied`, the caller's locale, the deployment's override).
 *   A throw is a denial, never read as a grant.
 * - no security service, or one without `explain` ⇒ no refusal here: no
 *   permission set exists to deny with, as the data door. (A system context
 *   is `explain`'s own bypass, as it is the middleware's: asked, not skipped.)
 */
export async function refuseUngrantedDeclarativeUpdate(
    deps: ActionExecutionDeps,
    requestContext: HttpProtocolContext | undefined,
    objectName: string,
    ec: any,
    envId?: string,
): Promise<void> {
    let security: { explain?: (request: { object: string; operation: string }, context?: any) => Promise<{ allowed?: boolean } | undefined> } | undefined;
    try {
        security = await deps.resolveService(requestContext as HttpProtocolContext, 'security', envId);
    } catch {
        security = undefined;
    }
    if (!security || typeof security.explain !== 'function') return;
    let allowed: boolean;
    try {
        allowed = (await security.explain({ object: objectName, operation: DECLARATIVE_UPDATE_OPERATION }, ec))?.allowed === true;
    } catch {
        allowed = false;
    }
    if (allowed) return;
    let translate: ((key: string, locale: string, params?: Record<string, unknown>) => string) | undefined;
    try {
        const i18n: { t?: unknown } | null | undefined = await deps.resolveService(requestContext as HttpProtocolContext, 'i18n', envId);
        if (i18n && typeof i18n.t === 'function') {
            const t = i18n.t as (key: string, locale: string, params?: Record<string, unknown>) => string;
            translate = (key, locale, params) => t.call(i18n, key, locale, params);
        }
    } catch {
        translate = undefined;
    }
    const message = renderOperationMessage(
        { messageKey: 'permission_denied' },
        { locale: typeof ec?.locale === 'string' ? ec.locale : undefined, translate },
    );
    throw Object.assign(new Error(message), {
        name: 'PermissionDeniedError',
        code: 'PERMISSION_DENIED',
        status: 403,
        statusCode: 403,
    });
}

/**
 * Contract point 3 as the two action doors' dispatch reads it, for every
 * branch: {@link refuseDeniedSubjectLoad}, except for a same-origin
 * `type: 'api'` forward that needs nothing from the row.
 *
 * ## Why the api forward is different
 *
 * The 404 exists so that nothing TRUSTED is built for a caller who has not
 * shown read access to the subject row: the RLS/FLS-bypassing `ctx.engine` /
 * `ctx.api` of a script body, a persisted flow run, a declarative write. An
 * api forward builds none of those. It hands its declared `target` the
 * caller's OWN credentials, and the target authorizes the caller itself
 * (ADR-0066 D4) — a request the caller could send to that target directly.
 * Refusing it here put the generic data door's verdict in front of a door
 * that answers the question itself, and wrongly: approval decisions are
 * authorized by the approvals routes (a pending approver may decide), while
 * the data door may refuse the same caller the request row (a deployment whose
 * member baseline does not name `sys_approval_request`; the shipped one does
 * since #32442, ruling 6849636735). So a denied load no longer answers its own
 * 404 ahead of the forward; the door
 * forwards and relays what the target answers. A load that names nothing and
 * a load that was filtered are the same answer to the target too, so this
 * opens no existence oracle the target does not already answer.
 *
 * ## ⛔ No row data the caller could not read reaches the request
 *
 * On a denied load the request is built from the `recordId`, the params and
 * the caller only ({@link apiForwardSubjectRecord}). A declaration whose
 * request needs a field OF the row ({@link apiActionRequestReadsSubjectRow})
 * cannot be built from those, so it keeps today's 404 `RECORD_NOT_FOUND`.
 *
 * Every other branch — the declarative update, the flow dispatch, the
 * script/body dispatch — keeps the refusal unchanged. Both doors call this
 * ONE function at the same point (the REST `/actions` door and the MCP
 * `run_action` bridge), so the rule cannot hold at one and not the other.
 */
export function refuseDeniedSubjectLoadBeforeDispatch(
    action: any,
    objectName: string,
    recordId: string | undefined,
    subject: ActionSubjectRecordLoad,
    // [#34699] The caller whose language the refusal's `userMessage` is in.
    caller?: UserMessageCaller | null,
): void {
    if (subject.recordLoadDenied && forwardsOnDeniedSubjectLoad(action)) return;
    refuseDeniedSubjectLoad(objectName, recordId, subject, caller);
}

/**
 * Does a denied subject load still forward this action? Exactly a same-origin
 * `type: 'api'` action (the doors refuse an off-origin one earlier) whose
 * request can be built without the row. A declarative update is never one,
 * whatever its `type` says: `operation` before `type`.
 *
 * [#29881] Nor is an action declared `execution: 'perRecord'`: it says it runs
 * on that record, so a record the caller's scope does not resolve (an unknown
 * id, or a row it cannot read: one answer, by design) gets the door's own
 * `404 RECORD_NOT_FOUND` before anything runs, as a flow or script body does,
 * instead of whatever its target's body made of the missing row (a flow
 * endpoint answered `400 FLOW_FAILED` naming its internal node). The #28657
 * approvals shape declares no `execution`, and keeps forwarding.
 */
export function forwardsOnDeniedSubjectLoad(action: any): boolean {
    return !isDeclarativeUpdateAction(action)
        && action?.type === 'api'
        && action?.execution !== 'perRecord'
        && isSameOriginApiTarget(action?.target)
        && !apiActionRequestReadsSubjectRow(action);
}

/**
 * Does this api action's request need a field OF the subject row — beyond the
 * `id` the caller already named? Two places in the declaration read the row
 * ({@link buildApiActionRequest}): a `{field}` path token in `target`, and a
 * `recordIdParam` seeded from a `recordIdField`. `{id}` and a `recordIdField`
 * of `id` (the default) are the routed `recordId` itself, so they do not.
 *
 * Read off the declaration, before any substitution: a token that only looks
 * like a field (a `${name}` with no scope the substitution leaves in place)
 * counts as one, which errs toward the 404, never toward a forward.
 */
export function apiActionRequestReadsSubjectRow(action: any): boolean {
    const target: string = typeof action?.target === 'string' ? action.target : '';
    for (const match of target.matchAll(/\{([a-z_][a-z0-9_]*)\}/gi)) {
        if (match[1] !== 'id') return true;
    }
    const recordIdParam = typeof action?.recordIdParam === 'string' && action.recordIdParam ? action.recordIdParam : undefined;
    if (recordIdParam) {
        const field: string = typeof action?.recordIdField === 'string' && action.recordIdField ? action.recordIdField : 'id';
        if (field !== 'id') return true;
    }
    return false;
}

/**
 * The subject row an api forward's request is built from. A row the caller's
 * own scope delivered, as it was; on a denied load, `{ id: recordId }` and
 * nothing else — built from the id the caller named, ⛔ never from whatever
 * the load left behind, so no field of a row the caller could not read can
 * reach the request.
 */
export function apiForwardSubjectRecord(
    recordId: string | undefined,
    subject: ActionSubjectRecordLoad,
): Record<string, unknown> {
    if (!subject.recordLoadDenied) return subject.record;
    return recordId ? { id: recordId } : {};
}

/**
 * The row-slot keys a start hands a run, each with the value the run will
 * receive under it — what {@link refuseUnreadableFlowStartRecords} loads.
 */
export type FlowStartRecordKeys = ReadonlyArray<readonly [key: string, value: unknown]>;

/**
 * Flow start admission's THIRD question, the row a start addresses
 * (`flow-start-admission.ts`), as the ONE function every door that starts a
 * flow by name calls after `flowStartRefusal` and before `execute()`.
 *
 * ## The rule
 *
 * Every record key a door hands the run in a row slot the door defines
 * (`recordId`, the `<object>Id` alias, an action's declared `recordIdParam`)
 * is loaded first, in the CALLER's own scope, through
 * {@link loadActionSubjectRecord}, and a key that scope does not deliver is
 * refused by {@link refuseDeniedSubjectLoad}: the action door's own
 * `404 RECORD_NOT_FOUND`, one envelope for a row the caller cannot read and an
 * id that names nothing, so no door is an existence oracle the action door
 * declines to be. Before `execute()`, so a refused start persists no run.
 *
 * It holds for every run, as the action door's load does: a persisted run is
 * built only on a row the caller has shown it can read. A `runAs: 'system'`
 * run is where the rule bites, because its nodes read and write past the
 * caller's own access.
 *
 * ## The object a key is loaded from
 *
 * `objectName` is the object the start names: the action's own object at the
 * action door, the request's `objectName` (or `object`) at the trigger routes
 * and a declared endpoint, the object the door hands the run as `object` and
 * derives the `<object>Id` alias from. A start whose keys come with no object
 * to load them from (none named, or an object-less action key) cannot be
 * judged:
 *
 *  - an ELEVATED run ({@link flowRunsElevated}) is refused
 *    `400 VALIDATION_FAILED` naming `objectName`, the one thing the caller
 *    adds to be judged;
 *  - a user run starts as before: it reads in the caller's own scope.
 *
 * A key whose value is not one record id (a string or a number) is never
 * loaded and is refused `400 VALIDATION_FAILED` naming the key: only an id
 * names one row.
 *
 * ## The object the flow reads a start input from
 *
 * The object the start names is not always the object the run reads. A flow's
 * own definition can state that it reads a start input as the id of a row of
 * a fixed object ({@link flowDeclaredRecordReads}: the input's own
 * `objectName` declaration, a CRUD node's `filter.id`, a screen edit form's
 * `recordId`, handed on through `subflow` and `map` inputs). Every such input the start hands the run (`start.inputs`, the
 * `params` the run's input variables are bound from, row slots included) is
 * judged against THAT object too, by the same load and the same refusals: the
 * value must be one record id (a list of ids where the flow reads a list), or
 * the start is refused `400 VALIDATION_FAILED` naming the input, and each id
 * is loaded in the caller's own scope from the object the flow reads it from,
 * or the start is refused `404 RECORD_NOT_FOUND` for that object. This holds
 * whether or not the start names an object, and whatever object it names.
 *
 * ## The screen a start answers
 *
 * [#43185, ruling 8013996529] A headless start fills a screen's fields ahead of
 * its pause, and the run skips the screen. `start.screenAnswers` names the
 * inputs a door hands on as such answers: each is judged against the
 * `reference` object of the screen's `lookup` field of that name too, by the
 * same load and the same refusals, as the resume doors judge a screen's answer
 * (`screen-input-caller-reads.ts`), one id or a list of them. Required, so a
 * door that never considered it does not compile. Every door names the keys its
 * caller supplied; the action door leaves out a param its author exempted.
 *
 * ## What stays as it was
 *
 *  - **The system principal** (`isSystem`, never set on inbound HTTP) starts
 *    every flow on every row, as the two admission rules let it.
 *  - **A start that names no record key**, to a flow that declares no record
 *    read of what it was handed, loads nothing.
 *  - **A key the door already loaded** is not passed in `recordKeys`: the
 *    action door's subject load judged the routed id against the action's
 *    object, and its tests stay as they are.
 *
 * `readRecord` is the door's own caller-scope read, the `callData('get', …)`
 * its subject load uses, so there is no second loader.
 *
 * [ADR-0150 D3/D4, #31696] `walk` is how the definition's `subflow` / `map`
 * callees are read: from the calling flow's package, as the run reads them
 * (`flowWalkReads`, `flow-slot-view.ts`). Every door that starts a flow by
 * name passes it; without it a callee is the bare read.
 */
export async function refuseUnreadableFlowStartRecords(
    automation: unknown,
    flowName: string,
    start: { objectName: unknown; recordKeys: FlowStartRecordKeys; inputs?: FlowStartRecordKeys; screenAnswers: readonly string[] },
    executionContext: { isSystem?: boolean } | null | undefined,
    readRecord: (objectName: string, recordId: string) => Promise<unknown>,
    walk?: FlowWalkReads,
): Promise<void> {
    if (executionContext?.isSystem === true) return;
    const loaded = new Set<string>();
    const loadOrRefuse = async (objectName: string, recordId: string): Promise<void> => {
        const once = `${objectName}\u0000${recordId}`;
        if (loaded.has(once)) return;
        const subject = await loadActionSubjectRecord(objectName, recordId, () => readRecord(objectName, recordId));
        refuseDeniedSubjectLoad(objectName, recordId, subject, executionContext);
        loaded.add(once);
    };
    const named = start.recordKeys.filter(([, value]) => isNamedStartValue(value));
    if (named.length > 0) {
        const objectName = typeof start.objectName === 'string' && start.objectName !== '' && !isObjectLessActionKey(start.objectName)
            ? start.objectName
            : undefined;
        if (objectName === undefined) {
            if (await flowRunsElevated(automation, flowName)) {
                const message = 'A start that names a record must also name the record\'s object (`objectName`), '
                    + 'so the caller\'s access to that record can be checked before the flow starts.';
                throw validationFailure(message, [{ field: 'objectName', code: 'required', message }]);
            }
        } else {
            for (const [key, value] of named) {
                await loadOrRefuse(objectName, oneRecordIdOrRefuse(key, value));
            }
        }
    }
    const inputs = (start.inputs ?? []).filter(([, value]) => isNamedStartValue(value));
    if (inputs.length === 0) return;
    const reads = await flowDeclaredRecordReads(automation, flowName, walk);
    for (const [key, value] of inputs) {
        for (const read of reads.get(key) ?? []) {
            if (read.screenField && !start.screenAnswers.includes(key)) continue;
            const ids = read.many || (read.screenField && Array.isArray(value)) ? recordIdListOrRefuse(key, value) : [oneRecordIdOrRefuse(key, value)];
            for (const recordId of ids) await loadOrRefuse(read.object, recordId);
        }
    }
}

/** Whether a start names something under a key: absent, `null` and `''` name nothing. */
function isNamedStartValue(value: unknown): boolean {
    return value !== undefined && value !== null && value !== '';
}

/** One record id (a string or a number), or the `400` naming the key: only an id names one row. */
function oneRecordIdOrRefuse(key: string, value: unknown): string {
    if (typeof value === 'string' || typeof value === 'number') return String(value);
    const message = `The record key \`${key}\` must name one record by its id.`;
    throw validationFailure(message, [{ field: key, code: 'invalid_type', message }]);
}

/** A list of record ids, or the `400` naming the key: a flow that reads a list of ids reads nothing else. */
function recordIdListOrRefuse(key: string, value: unknown): string[] {
    if (Array.isArray(value) && value.every((id) => typeof id === 'string' || typeof id === 'number')) {
        return value.map(String);
    }
    const message = `The record key \`${key}\` must name a list of records by their ids.`;
    throw validationFailure(message, [{ field: key, code: 'invalid_type', message }]);
}

/** The built-in params key a record-less call carries its selection under. */
export const ACTION_SELECTION_PARAM = '_selectedIds';

/**
 * The most record ids one call's selection may name: the console's own
 * select-all-matching cap (`BULK_SELECT_ALL_MATCHING_CAP`, `@object-ui/plugin-grid`).
 */
export const ACTION_SELECTION_CAP = 5000;

/** How many ids of a selection are read at once. */
const ACTION_SELECTION_READ_WINDOW = 16;

/**
 * What {@link loadActionSelectionRecords} answers: whether the caller's own
 * scope delivered EVERY id of the selection, and the first one it did not.
 */
export interface ActionSelectionLoad {
    selectionLoadDenied: boolean;
    /** The first id the caller's scope did not deliver, named in the refusal. */
    undelivered?: string;
}

/**
 * Does this call carry a selection the door must read before it runs? A call
 * that writes as the caller, or whose target authorizes the caller itself,
 * builds nothing elevated on the ids and is not read here:
 *
 *  - the declarative update, which writes the caller's own edit;
 *  - a `type: 'api'` action, forwarded with the caller's own credentials;
 *  - the system principal, which reads every row anyway.
 *
 * Every other arm (a script body, a flow) is.
 */
export function actionSelectionIsRead(action: any, ec: any): boolean {
    if (ec?.isSystem === true) return false;
    if (isDeclarativeUpdateAction(action)) return false;
    return (typeof action?.type === 'string' ? action.type : 'script') !== 'api';
}

/**
 * The record ids a call's `params._selectedIds` names, or the `400` its shape
 * earns: a list of non-empty ids (strings or numbers), at most
 * {@link ACTION_SELECTION_CAP} of them. `undefined` when the call carries none (absent, `null` or `''`, as
 * for `recordId`). A call addressed to no object (an object-less action key)
 * names no object its ids could be read from, and is refused for carrying one.
 */
export function actionSelectionIdsOrRefuse(objectName: string, params: Record<string, unknown>): string[] | undefined {
    const value = params[ACTION_SELECTION_PARAM];
    if (value === undefined || value === null || value === '') return undefined;
    const ids = recordIdListOrRefuse(ACTION_SELECTION_PARAM, value);
    if (ids.some((id) => id.trim() === '')) {
        const message = `The record key \`${ACTION_SELECTION_PARAM}\` must name each record by a non-empty id.`;
        throw validationFailure(message, [{ field: ACTION_SELECTION_PARAM, code: 'invalid_value', message }]);
    }
    if (ids.length > ACTION_SELECTION_CAP) {
        const message = `The record key \`${ACTION_SELECTION_PARAM}\` names ${ids.length} records; one call may name at most ${ACTION_SELECTION_CAP}.`;
        throw validationFailure(message, [{ field: ACTION_SELECTION_PARAM, code: 'max_items', message }]);
    }
    if (ids.length > 0 && isObjectLessActionKey(objectName)) {
        const message = `The record key \`${ACTION_SELECTION_PARAM}\` names records, so the action must be called on their object.`;
        throw validationFailure(message, [{ field: ACTION_SELECTION_PARAM, code: 'invalid_value', message }]);
    }
    return ids;
}

/**
 * Is the declaration a call resolved to bound to no object? Judged on the
 * DECLARATION, never on the object the call was routed under: an object-less
 * declaration is reachable under any object's name, and is no more bound to
 * that object for it.
 *
 * `ownerKey` is the owner key of the row the resolution picked
 * ({@link RouteActionDeclaration.ownerKey}), and when given it alone decides:
 * an addressed resolution may pick one holder's object-less action under an
 * object that declares another holder's action of the same name. Without it,
 * an action the routed object declares in its own `actions` is that object's
 * (by reference or by name: the bare rungs resolve the object's own first),
 * and any other declaration is bound to its own owner key
 * ({@link standaloneActionOwnerKey}).
 */
export function isObjectLessActionDeclaration(action: any, routedObject: any, ownerKey?: string): boolean {
    if (ownerKey !== undefined) return isObjectLessActionKey(ownerKey);
    const declaredByRouted = Array.isArray(routedObject?.actions)
        && routedObject.actions.some((a: any) => a === action || (a && a.name === action?.name));
    return !declaredByRouted && isObjectLessActionKey(standaloneActionOwnerKey(action));
}

/**
 * An action not bound to an object accepts no record: the record key a call
 * to one carries — its `recordId`, or a selection in `params._selectedIds` —
 * is answered with the located `400` failure this returns, on every door and
 * for every caller, whatever object the call was routed under, before any
 * record is read or any body runs. `undefined` when the call may go on: the
 * action is bound to an object, or the call carries neither key (absent,
 * `null` and `''` carry none, as for `recordId`).
 */
export function objectLessActionRecordKeyFailure(
    action: any,
    routedObject: any,
    actionName: string,
    recordId: unknown,
    params: Record<string, unknown>,
    /** The owner key of the row the resolution picked ({@link RouteActionDeclaration.ownerKey}). */
    ownerKey?: string,
): { field: string; code: 'invalid_value'; message: string } | undefined {
    if (!isObjectLessActionDeclaration(action, routedObject, ownerKey)) return undefined;
    const carries = (value: unknown) => value !== undefined && value !== null && value !== '';
    const field = carries(recordId) ? 'recordId' : carries(params[ACTION_SELECTION_PARAM]) ? ACTION_SELECTION_PARAM : undefined;
    if (field === undefined) return undefined;
    const name = typeof action?.name === 'string' && action.name ? action.name : actionName;
    const message = `Action '${name}' is not bound to an object, so it accepts no record: `
        + `the record key \`${field}\` must be left out. To act on records, call an action declared on their object.`;
    return { field, code: 'invalid_value', message };
}

/**
 * Read a selection IN THE CALLER'S OWN SCOPE, with the per-record door's own
 * read: every distinct id through {@link loadActionSubjectRecord} and
 * `readRecord` (the door's caller-scope `get` of one row of `objectName`), a
 * few at a time. So an id is delivered here exactly when the per-record door
 * would deliver it as its subject: a selection is never refused where each of
 * its rows would be read one by one, and never admitted where one would not.
 *
 * One id the read does not deliver denies the whole selection — ⛔ ids are
 * never dropped. A hidden row, an id that names nothing and a read the caller
 * is refused are one answer here, as they are at the per-record door; the
 * verdict names the first such id in the order the call sent them.
 */
export async function loadActionSelectionRecords(
    objectName: string,
    ids: readonly string[],
    readRecord: (recordId: string) => Promise<unknown>,
): Promise<ActionSelectionLoad> {
    const distinct = [...new Set(ids)];
    for (let i = 0; i < distinct.length; i += ACTION_SELECTION_READ_WINDOW) {
        const window = distinct.slice(i, i + ACTION_SELECTION_READ_WINDOW);
        const loads = await Promise.all(window.map((recordId) =>
            loadActionSubjectRecord(objectName, recordId, () => readRecord(recordId))));
        const missing = window.find((_, at) => loads[at].recordLoadDenied);
        if (missing !== undefined) return { selectionLoadDenied: true, undelivered: missing };
    }
    return { selectionLoadDenied: false };
}

/**
 * The selection's verdict, consumed: a selection the caller's scope did not
 * deliver whole is refused with the per-record door's own
 * `404 RECORD_NOT_FOUND`, before anything that builds an elevated context.
 * `undefined` (the call was not read) refuses nothing.
 */
export function refuseUndeliveredActionSelection(
    objectName: string,
    selection: ActionSelectionLoad | undefined,
    caller?: UserMessageCaller | null,
): void {
    if (!selection?.selectionLoadDenied) return;
    throw recordNotFoundError(objectName, selection.undelivered ?? '', caller);
}

/**
 * [#40212, ruling 7879706667] One declared reference param whose values the
 * door reads in the caller's own scope: the param's request key, the object
 * its values name, and the distinct ids the call carries for it.
 */
export interface ActionParamCallerRead {
    param: string;
    object: string;
    ids: string[];
}

/** The verdict of the caller-scope reads of a call's reference params. */
export interface ActionParamReadLoad {
    paramReadDenied: boolean;
    /** The first param, its object and its id the caller's scope did not deliver. */
    param?: string;
    object?: string;
    undelivered?: string;
}

/**
 * [#40212, ruling 7879706667] The record ids a call carries in its declared
 * REFERENCE params (`lookup`, `master_detail`, `user`, `tree`: an inline
 * param's own `type`, or the bound field's), each with the object it names
 * (`referenceTargetOf`: an inline param's `reference`, the bound field's, or a
 * `user` param's `sys_user`; a `tree` with none names the action's own
 * object). A param declaring `checkAsCaller: false` is left out: the author's
 * exemption. So is a value that names nothing (absent, `null`, `''`). A
 * value that is not an id is refused `400`, and a param whose field or target
 * cannot be resolved declines `503` ({@link actionParamUnverifiableError}).
 *
 * ⛔ Not the picker's `lookupFilters`: a filter narrows what a person is
 * offered; this is what the door accepts from any caller (REST, MCP, a
 * client that never drew the picker).
 */
export async function actionParamCallerReads(
    action: any,
    obj: any,
    objectName: string,
    params: Record<string, unknown>,
    objectOf: (name: string) => Promise<any>,
    ownerKey?: string,
): Promise<ActionParamCallerRead[]> {
    const out: ActionParamCallerRead[] = [];
    // An object-less declaration is reachable under any object's name, so the
    // routed object is the caller's choice: it names no field and no tree.
    const routedOwns = !isObjectLessActionDeclaration(action, obj, ownerKey);
    for (const p of (Array.isArray(action?.params) ? action.params : [])) {
        if (!p || typeof p !== 'object' || p.checkAsCaller === false) continue;
        const fieldRef: unknown = p.field;
        const name: unknown = p.name ?? fieldRef;
        if (typeof name !== 'string' || name === '') continue;
        const value = params[name];
        if (value === undefined || value === null || value === '' || (Array.isArray(value) && value.length === 0)) continue;
        let field: any;
        let ownerName: string | undefined = routedOwns && !isObjectLessActionKey(objectName) ? objectName : undefined;
        if (typeof fieldRef === 'string' && fieldRef !== '') {
            const override: unknown = p.objectOverride;
            const named = typeof override === 'string' && override !== '' ? override : undefined;
            if (named !== undefined) ownerName = named;
            // [#40212 L2 S5] The routed schema stands in for the named object only
            // when the declaration owns that route; an object-less one routed under
            // the object it names still reads that object's own schema.
            const owner = named !== undefined && !(named === objectName && routedOwns)
                ? await objectOf(named)
                : routedOwns ? obj : undefined;
            field = owner?.fields?.[fieldRef];
            // [#40212 L2 S1] A field the door cannot resolve leaves the param's
            // type unknown, and an unknown type is not "not a reference":
            // declined, as ADR-0110 D3 declines an unanswerable declaration.
            if (p.type === undefined && (!field || typeof field !== 'object')) throw actionParamUnverifiableError(name);
        }
        const type: unknown = p.type ?? field?.type;
        if (typeof type !== 'string' || !REFERENCE_VALUE_TYPES.has(type)) continue;
        // [#40212 L2 M1] Every element must be an id: a shape the read cannot
        // take (an object, a boolean, a nested list) is refused, never dropped
        // and handed to the body unread.
        const ids = (Array.isArray(value) ? value : [value]).map((v) => {
            if ((typeof v === 'string' && v !== '') || (typeof v === 'number' && Number.isFinite(v))) return String(v);
            const message = `The param \`${name}\` names a record, so it must carry the record's id.`;
            throw validationFailure(message, [{ field: name, code: 'invalid_type', message }]);
        });
        const reference: unknown = p.reference ?? field?.reference;
        let target: string | undefined;
        try {
            target = referenceTargetOf({ type, ...(typeof reference === 'string' && reference !== '' ? { reference } : {}) });
        } catch {
            target = undefined;
        }
        // A bare `tree` names its owner's own object.
        if (!target && type === 'tree') target = ownerName;
        if (!target) throw actionParamUnverifiableError(name);
        out.push({ param: name, object: target, ids: [...new Set(ids)] });
    }
    return out;
}

/**
 * [#40212 L2 S1] The door could not tell which object a param's ids name (its
 * field or its target did not resolve): `503`, refusing rather than running
 * the action with the ids unread.
 */
function actionParamUnverifiableError(param: string): Error & { status: number; code: string } {
    const error = new Error(
        `Cannot verify the records the param \`${param}\` names: the object they belong to could not be resolved. ` +
        'Refusing rather than running the action with them unread.',
    ) as Error & { status: number; code: string; actionParamUnverifiable: true };
    error.status = 503;
    error.code = standardErrorCodeForHttpStatus(503);
    error.actionParamUnverifiable = true;
    return error;
}

/** Is `error` the {@link actionParamCallerReads} 503 decline? */
export function isActionParamUnverifiableError(error: unknown): error is Error & { status: number; code: string } {
    return error instanceof Error && (error as { actionParamUnverifiable?: unknown }).actionParamUnverifiable === true;
}

/**
 * [#40212, ruling 7879706667] Read every id the call's reference params carry
 * IN THE CALLER'S OWN SCOPE, with the selection's read
 * ({@link loadActionSelectionRecords}: the door's caller-scope `get`, a few at
 * a time). One id the read does not deliver denies the call: a hidden row and
 * an id naming nothing are one answer, as at the per-record door.
 */
export async function loadActionParamCallerReads(
    reads: readonly ActionParamCallerRead[],
    readRecord: (object: string, recordId: string) => Promise<unknown>,
): Promise<ActionParamReadLoad> {
    for (const read of reads) {
        const load = await loadActionSelectionRecords(read.object, read.ids, (id) => readRecord(read.object, id));
        if (load.selectionLoadDenied) {
            return { paramReadDenied: true, param: read.param, object: read.object, undelivered: load.undelivered };
        }
    }
    return { paramReadDenied: false };
}

/**
 * The params' verdict, consumed: a reference param naming a record the
 * caller's scope did not deliver is refused with the per-record door's own
 * `404 RECORD_NOT_FOUND`, before anything runs. `undefined` (nothing was
 * read) refuses nothing.
 */
export function refuseUndeliveredActionParams(
    load: ActionParamReadLoad | undefined,
    caller?: UserMessageCaller | null,
): void {
    if (!load?.paramReadDenied) return;
    const error = recordNotFoundError(load.object ?? '', load.undelivered ?? '', caller) as Error & { param?: string };
    error.param = load.param;
    throw error;
}

/**
 * [#15079] The prior/next value pair a successful declarative update hands back
 * when the action declares `undoable: true` — the anchor that key never had.
 *
 * The three keys objectui's `UndoableOperation` also needs (`id`, `timestamp`,
 * `description`) are deliberately NOT here: they are the client's — a clock, a
 * stack key and the action's own label, all of which the console already has
 * where it builds the toast. What only the SERVER can answer is what the row
 * held before the write, under the caller's own read scope, and that is exactly
 * what this carries.
 */
export interface DeclarativeUpdateUndo {
    /** The `UndoableOperation.type` this restores to — one verb, by ruling. */
    type: typeof DECLARATIVE_UPDATE_OPERATION;
    objectName: string;
    recordId: string;
    /**
     * The prior value of EXACTLY the fields written, keyed identically to
     * {@link redoData}. A field the row did not carry is `null`, never absent:
     * "restore what was there" needs a value for every key it re-writes, and an
     * absent key would silently leave the new value in place — the same
     * half-restore the platform's serialisation would produce for `undefined`.
     */
    undoData: Record<string, unknown>;
    /** The values written — the merged `{ ...patch, ...params }` bag. */
    redoData: Record<string, unknown>;
}

/** [#15079] What a declarative `operation: 'update'` action returns. */
export interface DeclarativeUpdateResult {
    operation: typeof DECLARATIVE_UPDATE_OPERATION;
    object: string;
    id: string;
    /** The row after the write, as the data plane answered it. */
    record: Record<string, unknown>;
    /** Present only when the action declares `undoable: true`. */
    undo?: DeclarativeUpdateUndo;
    /**
     * [#37867] The advisory validation-rule hits (`severity: 'warning' | 'info'`)
     * of THIS write, exactly as the data-plane update answered them — the
     * element is `ValidateDataIssue`, the data door's own `warnings` vocabulary.
     * Present only when the write raised one: the same rule on the same write
     * answers the same warnings whichever door the person used.
     */
    warnings?: ValidateDataIssue[];
    /**
     * [#38103] The one message a hook on THIS write set for the person who made
     * it (`ctx.notice`), exactly as the data-plane update answered it. Present
     * only when a hook set one: the same hook on the same write tells the
     * person the same thing whichever door they used.
     */
    notice?: string;
    /**
     * [#38103] The fields the engine did NOT store from this write (a static
     * `readonly`, a true `readonlyWhen`, …), exactly as the data-plane update
     * answered them — the element is the engine's own `DroppedFieldsEvent`.
     * Present only when a field was dropped: without it the answer reads as a
     * success that wrote everything the action declared.
     */
    droppedFields?: DroppedFieldsEvent[];
}

/**
 * [#37867, #38103] What a data-plane write answer tells the person beyond the
 * written row: its advisory `warnings`, the `notice` a hook set and the
 * `droppedFields` the engine stripped — each only when the answer carries it.
 * The protocol's `updateData` sets every one of these members only when there
 * is something to say, so an empty or absent member answers the same: nothing.
 * Only the protocol arm of `callData` produces them; the ObjectQL fallback arm
 * answers none, and this reads none from it.
 */
function writeAnswerFeedback(written: unknown): Pick<DeclarativeUpdateResult, 'warnings' | 'notice' | 'droppedFields'> {
    const answer = (written ?? undefined) as { warnings?: unknown; notice?: unknown; droppedFields?: unknown } | undefined;
    const { warnings, notice, droppedFields } = answer && typeof answer === 'object' ? answer : {};
    return {
        ...(Array.isArray(warnings) && warnings.length > 0 ? { warnings: warnings as ValidateDataIssue[] } : {}),
        ...(typeof notice === 'string' && notice.trim() !== '' ? { notice } : {}),
        ...(Array.isArray(droppedFields) && droppedFields.length > 0 ? { droppedFields: droppedFields as DroppedFieldsEvent[] } : {}),
    };
}

/**
 * A value an action's `patch` declares, as one run writes it: objects, arrays
 * and dates are copied, and every other value (a primitive, a function or an
 * instance of a class in an action written in code) is taken as it is.
 */
function ownCopy(value: unknown): unknown {
    if (Array.isArray(value)) return value.map(ownCopy);
    if (value instanceof Date) return new Date(value.getTime());
    if (typeof value !== 'object' || value === null) return value;
    const proto: unknown = Object.getPrototypeOf(value);
    if (proto !== Object.prototype && proto !== null) return value;
    return Object.fromEntries(Object.entries(value).map(([key, member]) => [key, ownCopy(member)]));
}

/**
 * [#15079] The write bag of a declarative update: `{ ...patch, ...params }`.
 *
 * Contract point 4, and the precedence is the whole content of it — the static
 * `patch` sits UNDER the values the dialog collected, so a param of the same
 * name WINS. That is the bulk def's own rule (`bulkActionDefs`), mirrored word
 * for word; the spec's `patch` describe states it too. The collected values are
 * the action's DECLARED params (plus the dispatcher built-ins the D2 validator
 * allowlists): both doors run {@link enforceActionParams} first, which refuses
 * every other wire key — on a param-less update too, whose declared accept set
 * is empty (#24268). ⛔ Nothing else from the
 * action is merged: not `bodyExtra` (refused beside `operation`), not
 * `recordIdField`, not the route's own `objectName`/`recordId` stamps — those
 * are handler plumbing, and a declarative update has no handler.
 *
 * Each run writes its own copy of the action's `patch`, the objects and lists
 * in it included.
 */
export function declarativeUpdateWrite(action: any, params: Record<string, unknown> | undefined): Record<string, unknown> {
    const patch = action?.patch;
    const base: Record<string, unknown> =
        patch && typeof patch === 'object' && !Array.isArray(patch) ? ownCopy({ ...patch }) as Record<string, unknown> : {};
    return { ...base, ...(params && typeof params === 'object' ? params : {}) };
}

/** A refusal from the declarative-update executor, carrying the ADR-0112 envelope. */
function declarativeUpdateRefusal(message: string, status: number): Error {
    // The code is the STANDARD catalog member DERIVED from the status
    // (`standardErrorCodeForHttpStatus`: 400 → `VALIDATION_ERROR`), never a
    // spelled literal — what ADR-0112 asks for when the condition is a generic
    // one, and the ledger's own registration rule says so in as many words ("If
    // the condition is generic … use the standard catalog instead of
    // registering a synonym").
    //
    // [#24268] It is STAMPED on the throw, not left for each door to derive.
    // The REST door's `resolveThrownHttpError` would derive the same member
    // from `status` alone, but the MCP tool renderer (`@objectstack/mcp`'s
    // `thrownRefusalEnvelope`) reads a string `code` and renders a code-less
    // throw as its bare message — measured over the real `/mcp` bridge, where
    // this function's refusals answered message-only while the D2 refusal one
    // gate earlier answered `{ code, message, status }`. The two doors only
    // agree because the code rides the throw.
    return Object.assign(new Error(message), { code: standardErrorCodeForHttpStatus(status), status });
}

/**
 * [#15079] Execute the DECLARATIVE single-record field write — `operation:
 * 'update'` + `patch` (#14092, maintainer ruling 2026-09-01, quoted on the
 * card). ONE implementation, called by BOTH action doors.
 *
 * ## Shared on purpose, for the reason of commit f19475c0a
 *
 * The REST `/actions` door and the MCP `run_action` bridge are two doors onto
 * one action model, and this repo has now paid twice for a rule implemented at
 * one of them: commit f19475c0a (a `recordLoadDenied` signal only one door set) and
 * #15168 (a flow face with no populator at all). An authorization rule is the
 * worst possible thing to fork, and contract point 3 is an authorization rule
 * — so the branch each door owns is three lines, and everything that decides
 * whether a row gets written lives here.
 *
 * ## The identity question, which is the whole card
 *
 * The write goes through the data plane under the CALLER's own
 * `ExecutionContext` — `wiring.ec`, exactly the envelope
 * `resolveExecutionContext` built for this request — and ⛔ NEVER through
 * {@link buildActionExecutionContext}, which forces `isSystem: true`.
 *
 * That elevation is correct for a script BODY (settled design, #3914: a body
 * is trusted code admitted by the invoke-time gates) and it is exactly wrong
 * here, because a declarative update has no body to trust. There is no author
 * code between the caller and the row — the platform performs the write — so
 * the only authorization anywhere on this path is the data plane's own, and it
 * only exists if the caller's identity is what reaches it. An `isSystem` write
 * here would be an RLS/FLS-bypassing field write that any authenticated caller
 * could trigger through a declaration, with no handler, no `ai.exposed` opt-in
 * on the REST door, and nothing in the audit trail to distinguish it from a
 * user edit. That is a privilege escalation, not a bug, which is why the
 * identity lives at this ONE call site and is pinned directly.
 *
 * The direction is the one already ruled for hook `runAs: 'user'` (#14010),
 * consumed here rather than reopened: no `runAs` key is added.
 *
 * ## Why the caller-scope load's VERDICT is consumed rather than re-derived
 *
 * `subject` is {@link loadActionSubjectRecord}'s outcome — the row AND whether
 * the caller's own scope actually delivered it. A caller who cannot read the
 * row is refused HERE, before any write is attempted, on
 * `subject.recordLoadDenied`. Re-deriving that from `subject.record` is the
 * defect commit f19475c0a fixed, verbatim: the door stamps `record.id = recordId` on a refused
 * load, so `record.id` is truthy either way and `if (!record?.id)` is false on
 * a row the caller cannot see. A swallowed load must never become an implicit
 * grant.
 *
 * ⚠️ The refusal is the SHARED not-found envelope (`recordNotFoundError`, 404
 * `RECORD_NOT_FOUND`) rather than a 403, and that is deliberate: the read path
 * collapses "filtered out by RLS" and "this id names nothing" on purpose
 * (existence non-disclosure), nothing in the caught error separates them, and
 * inventing a 403 for the pair would answer a question the platform declines to
 * answer everywhere else. See the note on `loadActionSubjectRecord`.
 *
 * [#30848] Except for a caller who may not update the OBJECT at all: the data
 * door refuses that write `403` before it looks the record up, so the pair
 * gets that 403 here too ({@link refuseUngrantedDeclarativeUpdate}), one
 * answer for both members of the pair, and the pair stays undistinguished.
 *
 * ## What is NOT checked here
 *
 * `visible` — contract point 6. It is a per-record UI predicate the client
 * evaluates with the record bound, and it is NOT authorization: point 3 is.
 * Treating it as a gate here would put a display rule on the security path
 * (and leave the real gate unimplemented for every caller that is not a
 * browser). Deliberately unread; pinned as unread.
 *
 * A caller who can READ but not WRITE the row is refused by the data plane
 * itself, for the same reason — the write carries the caller's identity, so
 * the object's permissions, its hooks and its validations fire exactly as for a
 * user edit, and their refusals propagate untouched to the door's catch.
 */
export async function executeDeclarativeUpdateAction(
    _deps: ActionExecutionDeps,
    action: any,
    wiring: {
        objectName: string;
        actionName: string;
        /** The caller-scope load outcome — record AND verdict, from ONE producer. */
        subject: ActionSubjectRecordLoad;
        recordId?: string;
        /** The values the dialog collected. Merged OVER the static `patch`. */
        params: Record<string, unknown>;
        /** The CALLER's execution context. ⛔ Never `buildActionExecutionContext`. */
        ec: any;
        driver?: any;
        envId?: string;
        /** The request the action arrived on — resolves the schema the result's credential mask reads. */
        requestContext?: HttpProtocolContext;
        callData: (action: string, params: any, dataDriver?: any, scopeId?: string, ec?: ExecutionContext) => Promise<any>;
    },
): Promise<DeclarativeUpdateResult> {
    const { objectName, actionName, subject, recordId, params, ec, driver, envId, callData } = wiring;

    // ── contract point 7: no current record ⇒ a LOCATED refusal ──────────────
    // ⛔ Never a silent no-op, and never a write to "whatever row" — a
    // declarative update writes ONE record, the one it runs on. Two shapes
    // reach this, and they get different prescriptions because they have
    // different fixes.
    if (isObjectLessActionKey(objectName)) {
        throw declarativeUpdateRefusal(
            `Action '${actionName}' declares \`operation: '${DECLARATIVE_UPDATE_OPERATION}'\` but is addressed at the ` +
            `object-less action key '${objectName}' — a global action has no current record to write. ` +
            `Give the action an \`objectName\`, or declare it on the object it updates, and invoke it at ` +
            `\`/actions/<object>/${actionName}/<recordId>\`.`,
            400,
        );
    }
    if (!recordId) {
        throw declarativeUpdateRefusal(
            `Action '${actionName}' on '${objectName}' declares \`operation: '${DECLARATIVE_UPDATE_OPERATION}'\` and ` +
            `writes the CURRENT record, but no \`recordId\` was supplied. Invoke it at ` +
            `\`/actions/${objectName}/${actionName}/<recordId>\`, or pass \`{ "recordId": "…" }\` in the body.`,
            400,
        );
    }

    // ── contract point 4: the write bag, patch UNDER params ──────────────────
    const data = declarativeUpdateWrite(action, params);
    if (Object.keys(data).length === 0) {
        // The spec refuses `operation: 'update'` with neither `patch` nor
        // `params` at parse time, so this catches the runtime residual: a
        // params-only action invoked with an empty bag. An update that writes
        // no field is the silent no-op point 7 forbids one step over — it would
        // answer 200 having touched nothing.
        throw declarativeUpdateRefusal(
            `Action '${actionName}' on '${objectName}' has nothing to write: its \`patch\` is empty and no ` +
            `params were supplied. Declare a static \`patch\`, or send the values its \`params\` collect.`,
            400,
        );
    }

    // ── contract point 3: the caller-scope load's VERDICT, consumed ──────────
    // [#16370] Through {@link refuseDeniedSubjectLoad}, the ONE implementation
    // the flow door and the script/body door now call too. Behaviour here is
    // unchanged to the byte — what changed is that this is no longer the only
    // door that reads the verdict, so the rule cannot be inert two doors over.
    //
    // [#30848] …but the object-level update refusal comes first, as at the
    // data door: a caller with no edit grant gets the write's 403 whether or
    // not the id names a row it can read. Asked only on a denied load: a
    // delivered row reaches the write below, which answers that 403 itself.
    if (subject.recordLoadDenied) {
        await refuseUngrantedDeclarativeUpdate(_deps, wiring.requestContext, objectName, ec, envId);
    }
    refuseDeniedSubjectLoad(objectName, recordId, subject, ec);

    // ── contract point 2: ONE data-plane update, AS THE CALLER ───────────────
    // ⛔ `ec`, never `buildActionExecutionContext(ec)`. See the docblock — this
    // single argument is the difference between a user edit and a privilege
    // escalation.
    // [#28856] An update the engine stored but whose parent roll-up it could
    // not recompute (`ERR_SUMMARY_RECOMPUTE`) is still this action's write:
    // the result below is composed from the answer `callData`'s producer
    // attached to the refusal, exactly as from a normal answer, and attached
    // in turn so each action door answers the action's success. Every other
    // throw, a refusal before the write among them, propagates as is.
    let stale: SummaryRecomputeRefusal | undefined;
    let written: unknown;
    try {
        written = await callData('update', { object: objectName, id: recordId, data }, driver, envId, ec);
    } catch (e) {
        stale = staleSummaryRefusalOrThrow(e);
        written = earnedAnswerOf(stale);
    }

    const prior: Record<string, unknown> = subject.record ?? {};
    // The result carries the caller's merged patch (`record`'s fallback,
    // `undo.redoData`), so it owes the write-response rules a data-plane write
    // response applies: a credential-class value is masked (and a masked value
    // replays as "unchanged" through the echoed-mask guard), an `internal`
    // value is omitted. Fail closed with no schema to judge by: no echoed
    // record, and no undo anchor carrying the patch.
    const responseSchema = await resolveWriteResponseSchema(
        _deps,
        wiring.requestContext,
        driver ?? await resolveEngineQuietly(_deps, wiring.requestContext, envId),
        objectName,
        envId,
    );
    const echoed = (bag: Record<string, unknown>): Record<string, unknown> => {
        const copy = { ...bag };
        omitInternalFieldsFromWriteResponse(responseSchema, copy);
        return copy;
    };
    const record: Record<string, unknown> =
        written && typeof written === 'object' && (written as any).record && typeof (written as any).record === 'object'
            ? (written as any).record
            : responseSchema ? echoed({ ...prior, ...data }) : { id: recordId };

    // ── contract point 5: `undoable` gets its anchor ─────────────────────────
    let undo: DeclarativeUpdateUndo | undefined;
    if (action?.undoable === true && responseSchema) {
        const undoData: Record<string, unknown> = {};
        // EXACTLY the fields written — the patch names them, which is the whole
        // reason `undoable` has an anchor now. `?? null` rather than a
        // presence test: every written key must carry a value, or the restore
        // silently leaves that field at its new value.
        for (const key of Object.keys(data)) undoData[key] = prior[key] ?? null;
        undo = {
            type: DECLARATIVE_UPDATE_OPERATION,
            objectName,
            recordId,
            undoData,
            redoData: echoed(data),
        };
    }

    // [#37867] The write's advisory rule hits ride the answer. A warning rule
    // lets the save through and tells the person; the data door answers it as
    // `warnings`, and a button that performs the same write owes the same
    // answer, or the warning holds only for people who edit the form.
    // [#38103] So do the hook's `notice` and the engine's `droppedFields`: a
    // field the engine stripped from the action's patch answered as a bare
    // success is a silent field loss.
    const feedback = writeAnswerFeedback(written);

    const result: DeclarativeUpdateResult = {
        operation: DECLARATIVE_UPDATE_OPERATION,
        object: objectName,
        id: recordId,
        record,
        ...(undo ? { undo } : {}),
        ...feedback,
    };
    if (stale) throw withEarnedAnswer(stale, { ...result });
    return result;
}

/**
 * Resolve + invoke a business action by its declarative name for the MCP
 * `run_action` tool. Enforces the AI-exposure gate (`ai.exposed`, #2849), the
 * ADR-0066 D4 capability gate, loads the subject record under the caller's
 * RLS for row-context actions, and dispatches through the framework's
 * `engine.executeAction` (script/body) or automation flow runner (flow).
 * Throws on denial / not-found / handler failure so the tool surfaces a
 * clean tool-error. No service-ai dependency.
 *
 * SECURITY MODEL (#2849, #3914): all gating happens at INVOKE time. A
 * script/body handler then runs as trusted code — its `ctx.engine` and
 * `ctx.api` perform `isSystem` reads/writes that bypass RLS/FLS
 * (SECURITY-DEFINER-like), so the caller's permissions and an agent's
 * ADR-0090 D10 data ceiling do NOT bound what the body does internally. The
 * caller's identity still RIDES the elevated context so those writes stay
 * attributable and org-scoped. Flow actions differ: the flow engine receives
 * the caller's identity below and honours `runAs` (ADR-0049).
 */
export async function invokeBusinessAction(deps: ActionExecutionDeps,
    requestContext: HttpProtocolContext,
    name: string,
    // [#15942] The confirmation member is MIXED IN from the contract rather
    // than restated here, so this door and the MCP door cannot drift apart on
    // its spelling or its type. It rides at the TOP LEVEL, never inside
    // `params`: that bag is closed against the action author's own declared
    // vocabulary, so a platform member riding there is refused as an unknown
    // param on any action that declares params (and on a declarative update
    // that declares none, #24268), and silently accepted on a handler action
    // that declares none — one placement, two opposite behaviours.
    input: {
        objectName?: string;
        /**
         * [ADR-0150 D5] The namespace of the package whose action is meant —
         * the exact qualifier ({@link resolveActionByName}). Omitted, the bare
         * name resolves as before.
         */
        namespace?: string;
        recordId?: string;
        params?: Record<string, unknown>;
    } & AIActionConfirmation,
    wiring: {
        driver: any;
        envId?: string;
        ec: any;
        getMeta: () => any;
        // [#25139] The objects whose `actions[]` the name is resolved against —
        // the MCP bridge passes the listing `list_objects` serves (the
        // protocol's merged read). Left out, the metadata service's
        // `listObjects()` is read, as before.
        readObjects?: () => Promise<readonly any[]>;
        // [#25297] The standalone `action` items the name is resolved against
        // — the MCP bridge passes the protocol's merged `action` listing.
        // Left out, or answering `undefined` (a host with no merged read), the
        // metadata service's `loadMany('action')` is read, as before.
        readActions?: () => Promise<readonly any[] | undefined>;
        callData: (action: string, params: any, dataDriver?: any, scopeId?: string, ec?: ExecutionContext) => Promise<any>;
        /**
         * [#33712] The MCP door's channel to the person's client for this call
         * (step 1 of the amended contract), present only when the client can
         * be elicited. A declared-gated call is then asked in place instead of
         * handed off; see {@link elicitActionConfirmation}.
         */
        elicitConfirmation?: ActionConfirmationElicitor;
        /**
         * [#34325] Set by the MCP door, without an elicitor, when it would ask
         * a client that supports confirmation and this call's client does not
         * ({@link ActionConfirmationDoor}): a `no_confirmation_service`
         * refusal then names that route.
         */
        elicitsCapableClients?: boolean;
        /**
         * [#46717] Resolve and gate only: throw the refusal the call would get
         * whatever its body, and otherwise answer `undefined`. Nothing runs
         * ({@link actionCallerRefusal}). MCP `list_actions` asks it about an
         * action it does not list for the caller.
         */
        refusalOnly?: boolean;
    },
): Promise<any> {
    const { driver, envId, ec, getMeta, readObjects, readActions, callData, elicitConfirmation, elicitsCapableClients } = wiring;
    const meta: any = await getMeta();
    const params = input?.params && typeof input.params === 'object' ? input.params : {};
    const recordId = typeof input?.recordId === 'string' && input.recordId.length > 0 ? input.recordId : undefined;

    // Resolve the action def by declarative name (optionally scoped).
    // [ADR-0150 D5] A namespace maps to its packages through the registry's
    // namespace table (`getNamespaceOwners`), the table the install gate keeps.
    const namespace = typeof input?.namespace === 'string' ? input.namespace : undefined;
    let qualifier: { namespace: string; namespaceOwners: (namespace: string) => readonly string[] } | undefined;
    if (namespace !== undefined) {
        const registry: any = (await deps.getObjectQL(requestContext, envId).catch(() => undefined))?.registry;
        qualifier = {
            namespace,
            namespaceOwners: (ns) => (typeof registry?.getNamespaceOwners === 'function' ? registry.getNamespaceOwners(ns) : []),
        };
    }
    // [#25296] AN OBJECT THE DATA PLANE REFUSES HAS NO ACTION THAT MAY RUN —
    // asked BEFORE the resolution, as at the REST door: the listing below
    // omits a disabled package's object, so a check after it would answer
    // "not found" where the REST door answers `404 OBJECT_PACKAGE_DISABLED`.
    const askedObject = typeof input?.objectName === 'string' && input.objectName !== '' ? input.objectName : undefined;
    if (askedObject) await refuseDispatchToDisabledObject(deps, requestContext, askedObject, envId);
    const objectsListing = await readObjects?.();
    const resolved = await resolveActionByName(
        deps, meta, name, input?.objectName, objectsListing, await readActions?.(), qualifier,
        environmentStoredActionNames(await deps.getObjectQL(requestContext, envId).catch(() => null)),
    );
    if (!resolved && !askedObject) {
        // No object named: nothing for the shared undeclared answer to name.
        // Refused `404` as the REST door refuses a name nothing declares.
        throw objectlessNameNotFoundError(name);
    }
    // [ADR-0150 D4] Set only for a qualified call: the resolved holder's
    // package, whose handler the dispatch runs (the engine's package key).
    const action = resolved?.action;
    const packageId = resolved?.packageId;
    let objectName = resolved?.objectName ?? askedObject!;
    let obj = resolved?.obj;
    // [ADR-0150 D5, child G1] A qualified call on an object that reached the
    // holder's OBJECT-LESS declaration (`addressedActionHits`' fallback) keeps
    // the caller's object as its subject, as the REST door keeps the routed
    // one (`resolveAddressedRouteActionDeclaration`): every gate below judges
    // that object, the record id is loaded from it, and the handler runs under
    // it. So `run_action(name, { namespace, objectName, recordId })` and
    // `POST /actions/:ns/:object/:action/:recordId` are the same call. The bare
    // arm has no fallback (it answers not-found), so this never fires on it.
    if (qualifier && askedObject && !isObjectLessActionKey(askedObject) && isObjectLessActionKey(objectName)) {
        objectName = askedObject;
        obj = (objectsListing ?? []).find((o: any) => o?.name === askedObject)
            ?? (typeof meta?.getObject === 'function' ? await meta.getObject(askedObject) : undefined)
            ?? obj;
    }

    // Everything after the resolution is the ONE admitted sequence every door
    // shares (`action-dispatch.ts`), under the AI posture: the REST door's
    // gates in the REST door's order (an undeclared name `404`, D4 `403`, the
    // ADR-0126 §8 consult, the owner gate, the type and availability checks,
    // ADR-0104), plus the five AI-door rules — the fail-closed `sys_*`
    // exposure (#27681), the `ai.exposed` opt-in (#2849 / ADR-0011), the
    // deployment feature gate (#40235), the `ai.requiresConfirmation`
    // gate (#15942 / #16293) and the JSON text of a list or an object on a
    // `json` param — and this door's
    // invokability check. A refusal is thrown with its `code` + `status`
    // (+ `details`), so the ADR-0112 envelope survives the bridge
    // (`resolveThrownHttpError`), and a refused call runs nothing and writes
    // no row.
    //
    // SECURITY MODEL (#2849, #3914): a script/body handler runs TRUSTED — its
    // `ctx.engine` / `ctx.api` bypass RLS/FLS — so every gate runs before it.
    const engine: any = await deps.getObjectQL(requestContext, envId).catch(() => undefined);
    const call: ResolvedActionCall = {
        posture: 'ai',
        door: 'mcp',
        objectName,
        actionName: name,
        declaration: {
            action, obj, ...(packageId !== undefined ? { packageId } : {}),
            // The row the name resolved to: its own owner key, kept when the
            // call's object replaces the subject above.
            ...(resolved ? { ownerKey: resolved.objectName } : {}),
        },
        // [ADR-0106 D1] This door's answer for a name nothing declares, where
        // it is not the shared undeclared `404`: an action the caller is not
        // shown is answered with it.
        ...(qualifier
            ? { unknownName: addressedUnknownNameRefusal(name, input?.objectName, qualifier) }
            : askedObject ? {} : { unknownName: refusalOfThrown(objectlessNameNotFoundError(name)) }),
        body: { params, ...(recordId !== undefined ? { recordId } : {}) },
        // [#33690] This door hands a declared-gated call to the person it runs
        // as: the caller's `confirm` is not passed on, because it never counts
        // there (the amended contract, `AI_ACTION_CONFIRMATION_CAPABILITY`).
        // [#33712] With the door's elicitor, the person is asked in their
        // client first (step 1); the hand-off is then never taken.
        confirmationHandOff: {
            door: 'mcp',
            ...(namespace !== undefined ? { namespace } : {}),
            ...(elicitConfirmation ? { elicitConfirmation } : {}),
            ...(elicitsCapableClients === true ? { elicitsCapableClients: true } : {}),
        },
        ql: engine,
        wiring: {
            ec, envId, driver, callData,
            actorEngine: async () => driver ?? await deps.getObjectQL(requestContext, envId),
        },
    };
    if (wiring.refusalOnly === true) {
        const refused = await actionCallerRefusal(deps, requestContext, call);
        if (refused) throw refusalThrownByBridge(refused);
        return undefined;
    }
    const run = await runResolvedAction(deps, requestContext, call);
    if ('refused' in run) throw refusalThrownByBridge(run.refused);
    // [#33690] Handed to the person: the successful answer, nothing ran, and
    // no invocation row is written (the call did not run; the host's pending
    // item is its record, and an approved run writes its own row).
    if ('handedOff' in run) return run.handedOff;

    // [#27908 — ruling 6513869839 on #27681, parameter 3] THE INVOCATION ROW.
    // Every call that cleared the gates writes one `action_invocation` row,
    // whether the arm answers or throws, naming this door (`surface: 'mcp'`,
    // set from the door's identity on a copy of the caller's envelope). The
    // REST `/actions` door writes the same row with `surface: 'rest'`. See
    // `action-invocation-audit.ts`.
    const declarative = isDeclarativeUpdateAction(action);
    const invocation = {
        context: withActionSurface(ec, 'mcp'),
        actionName: typeof action?.name === 'string' && action.name ? action.name : name,
        objectName: isObjectLessActionKey(objectName) ? undefined : objectName,
        recordId,
        branch: actionInvocationBranch(action, declarative),
        target: actionInvocationTarget(action, declarative), // #28281: the outer row names where an api forward went
    };
    const answered = (result: unknown, headers?: Record<string, string>) => ({
        ok: true, action: action.name, objectName, ...(recordId ? { recordId } : {}), result,
        ...(headers && Object.keys(headers).length > 0 ? { headers } : {}),
    });
    const { outcome } = run;
    if (outcome.kind === 'answered') {
        // [#34292] A call that carried `_selectedIds` adds the per-row counts
        // its resolve value reads as; the outcome stays `succeeded`.
        await recordActionInvocation(deps, requestContext, envId, {
            ...invocation, outcome: 'succeeded', bulk: actionInvocationBulkReading(run.admitted.params, outcome.result),
        });
        if (action?.type === 'api' && !declarative) {
            // A credential rotation the target emitted (impersonation): the
            // bearer pair ONLY — see {@link mcpRelayableForwardHeaders} for why
            // no `Set-Cookie` line may enter a tool result.
            return answered(outcome.result, mcpRelayableForwardHeaders(outcome.headers ?? {}));
        }
        const scriptArm = !declarative && action?.type !== 'flow';
        return answered(scriptArm ? outcome.result ?? null : outcome.result);
    }
    let err: unknown;
    if (outcome.kind === 'refused') {
        err = refusalThrownByBridge(outcome.refusal, outcome.thrown);
    } else if (outcome.kind === 'forward-refused') {
        err = apiActionForwardRefusal(action, outcome.forward);
    } else {
        err = outcome.error;
        // [#28856] The write landed under a failing roll-up: the action's own
        // answer rides the refusal for the `run_action` tool to relay, and the
        // row records the success it is.
        //
        // [#28861] Read on the declarative-update arm only: that arm composes
        // the ACTION's answer. Any other arm's refusal can carry only a WRITE's
        // data answer, and the action that threw has no result: it leaves this
        // door with nothing attached, so the tool cannot relay it either.
        const earned = declarative ? earnedAnswerOf(err) : undefined;
        if (earned) {
            await recordActionInvocation(deps, requestContext, envId, { ...invocation, outcome: 'succeeded' });
            throw withEarnedAnswer(err as SummaryRecomputeRefusal, answered(earned));
        }
        if (!declarative) err = withoutWriteAnswer(err);
    }
    await recordActionInvocation(deps, requestContext, envId, { ...invocation, outcome: 'failed', ...actionInvocationFailure(err) });
    throw err;
}

/**
 * The MCP `run_action` door's `404` for a name nothing declares, on a call
 * naming no object — and, [ADR-0106 D1], for an action the caller is not
 * shown, on such a call ({@link invokeBusinessAction}).
 */
function objectlessNameNotFoundError(name: string): Error & { code: string; status: number } {
    return Object.assign(new Error(`Action '${name}' not found`), {
        code: standardErrorCodeForHttpStatus(404), status: 404,
    });
}

/**
 * The MCP bridge's throw for a refusal of the shared sequence: an `Error`
 * carrying the ADR-0112 envelope's `code` + `status`, and the refusal's
 * `details` and `userMessage` — what the `run_action` tool renders through the
 * REST door's reader (`actionsDoorAnswerOf`), whose `details` it serves on a
 * refusal. A flow run's refusal is its own carrier (`FlowActionRefusal`),
 * thrown with the run details the REST door serves beside it.
 */
function refusalThrownByBridge(refusal: ActionRefusal, carrier?: unknown): Error {
    const { code, ...rest } = refusal.details ?? {};
    const details = Object.keys(rest).length > 0 ? rest : undefined;
    if (carrier instanceof Error) {
        if (details !== undefined) Object.assign(carrier, { details });
        return carrier;
    }
    return Object.assign(new Error(refusal.message), {
        code: typeof code === 'string' && code !== '' ? code : standardErrorCodeForHttpStatus(refusal.status),
        status: refusal.status,
        ...(details !== undefined ? { details } : {}),
        ...(refusal.userMessage !== undefined ? { userMessage: refusal.userMessage } : {}),
    });
}

/**
 * [#28861] `err` with no write answer attached: a stale-roll-up refusal a data
 * door attached its answer to comes back as the same refusal — objectql's
 * class, `failures`, `written`, message and stack — with nothing attached;
 * every other value is returned as is. For a non-declarative arm's throw,
 * whose attached answer is a write's, never the action's.
 */
function withoutWriteAnswer(err: unknown): unknown {
    if (earnedAnswerOf(err) === undefined) return err;
    const stale = err as SummaryRecomputeRefusal;
    const bare = new SummaryRecomputeError([...(stale.failures ?? [])] as SummaryRecomputeError['failures'], stale.written);
    if (typeof stale.stack === 'string') bare.stack = stale.stack;
    return bare;
}

/**
 * Find an action's declarative definition by name across object metadata,
 * optionally scoped to a single object. Returns the action plus its owning
 * object name, or `null`. Throws when the name is ambiguous across objects
 * and no `objectName` was supplied (so `run_action` can ask for one).
 *
 * `objects` and `actions` are handed to {@link collectActionDeclarations}
 * unchanged.
 */
export async function resolveActionByName(deps: ActionExecutionDeps, 
    meta: any,
    name: string,
    objectName?: string,
    objects?: readonly any[],
    actions?: readonly any[],
    /**
     * [ADR-0150 D5] The exact qualifier: the namespace of the package whose
     * action is meant, mapped to its packages by `namespaceOwners` (the
     * registry's `getNamespaceOwners`). Given, only those packages'
     * declarations answer; a namespace no installed package has is refused
     * by name. Omitted, the bare name resolves as below.
     */
    qualifier?: ActionAddressQualifier,
    /**
     * [#31697] Where a package-less declaration came from: the environment
     * store's package-less names ({@link environmentStoredActionNames}).
     * Omitted, every package-less declaration is the platform's.
     */
    environmentStore?: EnvironmentStoredActionNames,
): Promise<{ action: any; objectName: string; obj: any; packageId?: string } | null> {
    const decls = await collectActionDeclarations(deps, meta, objects, actions);
    if (qualifier) {
        return 'environment' in qualifier
            ? resolveEnvironmentActionDeclaration(decls, name, objectName)
            : resolveQualifiedActionDeclaration(decls, name, objectName, qualifier);
    }
    if (objectName) {
        const hits = decls.filter((d) => d.objectName === objectName && d.action?.name === name);
        if (hits.length === 0) return null;
        // [ADR-0150 D3/D5] Two holders' action of one name on one owner key —
        // the object-less key, or ONE object two packages bind it to (#31697,
        // epic ruling record 6729825528, letter A): R's rule for a caller with
        // no package, a refusal naming both, never the first listed.
        return pickActionHolder(hits, name, false, await packagelessOriginOf(hits, environmentStore));
    }
    const matches = decls.filter((d) => d.action?.name === name);
    if (matches.length === 0) return null;
    const owners = [...new Set(matches.map((m) => m.objectName))];
    if (owners.length > 1) {
        const where = matches.map((m) => m.objectName).join(', ');
        throw new Error(`Action '${name}' exists on multiple objects (${where}); pass objectName to disambiguate`);
    }
    return pickActionHolder(matches, name, false, await packagelessOriginOf(matches, environmentStore));
}

type ActionDeclarationRow = Awaited<ReturnType<typeof collectActionDeclarations>>[number];

/**
 * [ADR-0150 D5] The exact qualifier of a by-name action call: an installed
 * namespace, mapped to its packages by `namespaceOwners` (the registry's
 * `getNamespaceOwners`), or the environment (`_env`), whose own declarations
 * alone answer. The MCP `run_action` bridge passes the first; the REST
 * `/actions` door passes either ({@link resolveAddressedRouteActionDeclaration}).
 */
export type ActionAddressQualifier =
    | { namespace: string; namespaceOwners: (namespace: string) => readonly string[] }
    | { environment: true };

/**
 * [ADR-0150 D3] One declaration among same-named declarations of ONE owner key
 * (an object, or the object-less key), by R's rule for a caller with no
 * package (`resolvePackageScopedHolders`, `@objectstack/core`): the
 * environment's own declaration, else the one package holder, else a refusal
 * naming every holder — `409 RESOURCE_CONFLICT` ({@link PackageScopedNameRefusedError}).
 * `qualified` (the caller named a namespace) carries the holder's package to
 * the dispatch, so that package's handler runs; a bare call carries none and
 * dispatches unqualified, as before.
 *
 * [#31697, epic obligation record 6742974046] A declaration with no package is
 * the ENVIRONMENT's only when it came from the environment's own store
 * (`isEnvironmentRow`, {@link packagelessOriginOf}): the row's SOURCE, never a
 * byte of the definition, which its author can write. Any other package-less
 * declaration is code the host or a plugin registered with no package: the
 * PLATFORM's (the engine's `(host)` handler coordinate, R2's owner-less
 * function). On the OBJECT-LESS key the platform is one more holder beside
 * the packages — alone it answers, beside a package holder the name is
 * refused naming both; it never answers first, as the environment's own item
 * does. With no `isEnvironmentRow`, every package-less declaration is the
 * environment's, as before: the addressed calls, whose candidates are one
 * holder's.
 *
 * [#31697, epic ruling record 6762267053 item 1] On an OBJECT-BOUND key the
 * platform is not judged: only two packages are refused (ruling record
 * 6729825528, letter A). Beside a platform declaration that is not refused,
 * the answer is today's, the first declaration (the object's own, since the
 * collector lists embedded rows first) — refusing a platform declaration
 * beside a package's on one object is the maintainer's to rule.
 */
function pickActionHolder(
    hits: readonly ActionDeclarationRow[],
    name: string,
    qualified: boolean,
    isEnvironmentRow: (row: ActionDeclarationRow) => boolean = () => true,
): { action: any; objectName: string; obj: any; packageId?: string } {
    const holdings: Array<readonly [string | null, ActionDeclarationRow]> = [];
    const held = new Set<string | null>();
    let platform: ActionDeclarationRow | undefined;
    for (const hit of hits) {
        if (hit.packageId === undefined && !isEnvironmentRow(hit)) {
            platform ??= hit; // the platform holds a name once: its first declaration
            continue;
        }
        const holder = hit.packageId ?? null;
        if (held.has(holder)) continue; // one holder holds a name once: its first declaration
        held.add(holder);
        holdings.push([holder, hit]);
    }
    const objectLess = hits.length > 0 && isObjectLessActionKey(hits[0].objectName);
    const holders = packageScopedHolderSource(holdings);
    const resolution = resolvePackageScopedHolders<ActionDeclarationRow>(
        { type: 'action', name, callerPackageId: null },
        platform !== undefined && objectLess ? { ...holders, platformItem: () => platform } : holders,
        // A caller with no package is never asked for a closure.
        () => new Set<string>(),
    );
    if (resolution.status === 'refused') throw new PackageScopedNameRefusedError(resolution);
    const hit = resolution.status === 'resolved' && (platform === undefined || objectLess) ? resolution.item : hits[0];
    return {
        action: hit.action, objectName: hit.objectName, obj: hit.obj,
        ...(qualified && hit.packageId !== undefined ? { packageId: hit.packageId } : {}),
    };
}

/**
 * [#31697] The action keys the environment's own store holds bound to no
 * package — its active `sys_metadata` rows (ADR-0131 D6), a row's
 * `package_id` column deciding its binding — read once, when a package-less
 * declaration stands beside another holder ({@link packagelessOriginOf}).
 * Keyed by the row's identity, never its bare name (review 6762242732 F5):
 *
 *  - `actions` — `OWNER:NAME` of each package-less standalone action row,
 *    OWNER its owner key ({@link standaloneActionOwnerKey}: its object, or
 *    {@link GLOBAL_ACTION_OBJECT_KEY} when object-less);
 *  - `embedded` — `OBJECT:NAME` of each action a package-less object row
 *    embeds.
 */
export type EnvironmentStoredActionNames = () => Promise<{ actions: ReadonlySet<string>; embedded: ReadonlySet<string> }>;

/**
 * [#31697] {@link EnvironmentStoredActionNames} over the engine's own read of
 * the store — the rows the engine plugin's authored-action resync binds
 * (`type: 'action'`, its legacy plural when none, and `type: 'object'`;
 * `state: 'active'`; the system opt-in), leaving a legacy organization's rows
 * out off the physical column as the resync does (ADR-0131 D6/D7). A row whose
 * body does not parse names nothing. `undefined` on a host whose engine has
 * no `find`. A read that throws travels to the caller: the store failing to
 * answer is never read as "no row" (ADR-0110 D3).
 */
export function environmentStoredActionNames(
    ql: any,
    /**
     * [ADR-0150 D4] One action name, and the object it is routed on: the
     * action rows read are that name's (the row's `name` column), the legacy
     * plural only when the store holds no `action` row at all (the resync's
     * own fallback), and the object rows read are that object's. Omitted,
     * every row is read.
     */
    scope?: { actionName: string; objectName?: string },
): EnvironmentStoredActionNames | undefined {
    if (typeof ql?.find !== 'function') return undefined;
    const read = async (type: string, name?: string, limit?: number): Promise<any[]> =>
        (await ql.find('sys_metadata', {
            where: { type, state: 'active', ...(name !== undefined ? { name } : {}) },
            ...(limit !== undefined ? { limit } : {}),
            context: { isSystem: true },
        })) ?? [];
    const readObjectRows = async (): Promise<any[]> => {
        if (scope === undefined) return read('object');
        return scope.objectName !== undefined && !isObjectLessActionKey(scope.objectName) ? read('object', scope.objectName) : [];
    };
    const body = (row: any): any => {
        try {
            return typeof row?.metadata === 'string' ? JSON.parse(row.metadata) : row?.metadata;
        } catch {
            return undefined;
        }
    };
    const packageless = (row: any): boolean => row?.package_id === null || row?.package_id === undefined || row?.package_id === '';
    return async () => {
        let actionRows = await read('action', scope?.actionName);
        if (actionRows.length === 0 && (scope === undefined || (await read('action', undefined, 1)).length === 0)) {
            actionRows = await read('actions', scope?.actionName);
        }
        const objectRows = await readObjectRows();
        const legacy = actionRows.length + objectRows.length === 0
            ? new Set<string>()
            : new Set((await readLegacyOrganizationRows(ql.getDriverForObject?.('sys_metadata'))).keys());
        const actions = new Set<string>();
        const embedded = new Set<string>();
        for (const row of actionRows) {
            if (!packageless(row) || legacy.has(String(row?.id))) continue;
            const action = body(row);
            const name = typeof action?.name === 'string' ? action.name : row?.name;
            if (typeof name === 'string') actions.add(`${standaloneActionOwnerKey(action)}:${name}`);
        }
        for (const row of objectRows) {
            if (!packageless(row) || legacy.has(String(row?.id))) continue;
            const obj = body(row);
            const objectName = typeof obj?.name === 'string' ? obj.name : row?.name;
            if (typeof objectName !== 'string' || !Array.isArray(obj?.actions)) continue;
            for (const action of obj.actions) {
                if (typeof action?.name === 'string') embedded.add(`${objectName}:${action.name}`);
            }
        }
        return { actions, embedded };
    };
}

/**
 * [#31697] Which package-less declarations among `hits` came from the
 * environment's store: a standalone row whose owner key and name the store
 * holds bound to no package, or an action embedded in an object the store
 * holds so — that embeds that action. Read only when a package-less
 * declaration stands beside another holder — the only case the answer changes
 * ({@link pickActionHolder}); otherwise, and with no `store`, none did.
 */
async function packagelessOriginOf(
    hits: readonly ActionDeclarationRow[],
    store: EnvironmentStoredActionNames | undefined,
): Promise<(row: ActionDeclarationRow) => boolean> {
    const none = () => false;
    if (store === undefined || !hits.some((d) => d.packageId === undefined) || hits.length < 2) return none;
    const { actions, embedded } = await store();
    return (row) => {
        const key = `${row.objectName}:${row.action?.name}`;
        const isEmbedded = Array.isArray(row.obj?.actions) && row.obj.actions.includes(row.action);
        return isEmbedded ? embedded.has(key) : actions.has(key);
    };
}

/**
 * [ADR-0150 D5] `name` in the packages `qualifier.namespace` maps to — the
 * exact qualifier, never a closure: only those packages' declarations are
 * candidates, bound to `objectName` first and object-less after (the order
 * the router reaches a handler in), and R's rule picks among them
 * ({@link pickActionHolder}): one holder answers, two — a shareable
 * namespace's co-owners (ADR-0150 D2) — are refused naming each.
 *
 * Refused by name, `404`: a namespace no installed package has, and a name
 * its packages do not declare.
 */
function resolveQualifiedActionDeclaration(
    decls: readonly ActionDeclarationRow[],
    name: string,
    objectName: string | undefined,
    qualifier: { namespace: string; namespaceOwners: (namespace: string) => readonly string[] },
): { action: any; objectName: string; obj: any; packageId?: string } {
    const { namespace } = qualifier;
    const owners = new Set(qualifier.namespaceOwners(namespace));
    if (owners.size === 0) {
        throw Object.assign(
            new Error(`No installed package has the namespace '${namespace}'; list_actions names the namespace of each action`),
            { code: standardErrorCodeForHttpStatus(404), status: 404 },
        );
    }
    const inNamespace = decls.filter((d) => d.action?.name === name && d.packageId !== undefined && owners.has(d.packageId));
    return pickActionHolder(addressedActionHits(inNamespace, name, objectName, actionAddressScope(qualifier)), name, true);
}

/**
 * [ADR-0150 D5, child G1] `name` among the environment's own declarations
 * (`_env`): no package's declaration is a candidate, in the same order as a
 * namespace ({@link addressedActionHits}). Refused by name, `404`, when the
 * environment declares none.
 */
function resolveEnvironmentActionDeclaration(
    decls: readonly ActionDeclarationRow[],
    name: string,
    objectName: string | undefined,
): { action: any; objectName: string; obj: any; packageId?: string } {
    const own = decls.filter((d) => d.action?.name === name && d.packageId === undefined);
    return pickActionHolder(addressedActionHits(own, name, objectName, actionAddressScope({ environment: true })), name, false);
}

/** [ADR-0150 D5] The scope an addressed call names, as its refusals word it. */
export function actionAddressScope(qualifier: ActionAddressQualifier): string {
    return 'environment' in qualifier ? 'the environment' : `namespace '${qualifier.namespace}'`;
}

/**
 * [ADR-0150 D5] The `404` an addressed call answers for a name its scope
 * (`where`, {@link actionAddressScope}) declares none of — and, [ADR-0106 D1],
 * for an action the caller is not shown, which is answered as one
 * (`action-dispatch.ts`).
 */
export function addressedActionNotFoundError(name: string, objectName: string | undefined, where: string): Error & { code: string; status: number } {
    return Object.assign(
        new Error(objectName
            ? `Action '${name}' not found on object '${objectName}' in ${where}`
            : `Action '${name}' not found in ${where}`),
        { code: standardErrorCodeForHttpStatus(404), status: 404 },
    );
}

/**
 * [ADR-0150 D5] The declarations an addressed call reaches among `inScope`
 * (one namespace's, or the environment's): bound to `objectName` first and
 * object-less after — the order the engine reaches a handler in
 * (`actionHandlerObjectKeys`) and the REST door's bare read admits a
 * declaration in (`resolveRouteActionDeclaration`), so a qualified call
 * reaches exactly what the bare call reaches, narrowed to its holder.
 * Refused by name, `404`, when none answers; with no `objectName`, a name
 * bound to several objects asks for one.
 */
function addressedActionHits(
    inScope: readonly ActionDeclarationRow[],
    name: string,
    objectName: string | undefined,
    where: string,
): ActionDeclarationRow[] {
    let hits: ActionDeclarationRow[];
    if (objectName && !isObjectLessActionKey(objectName)) {
        const bound = inScope.filter((d) => d.objectName === objectName);
        hits = bound.length > 0 ? bound : inScope.filter((d) => isObjectLessActionKey(d.objectName));
    } else if (objectName) {
        hits = inScope.filter((d) => isObjectLessActionKey(d.objectName));
    } else {
        hits = [...inScope];
        const objects = [...new Set(hits.map((d) => d.objectName))];
        if (objects.length > 1) {
            throw new Error(
                `Action '${name}' exists on multiple objects in ${where} (${objects.join(', ')}); pass objectName to disambiguate`,
            );
        }
    }
    if (hits.length === 0) throw addressedActionNotFoundError(name, objectName, where);
    return hits;
}

/**
 * The MCP surface's single declaration source: every action declaration the
 * bridge may list or invoke, as `{ action, objectName, obj }` rows.
 *
 * Two shapes feed it (#3010):
 *  1. `object.actions` — bundle/artifact objects and authored object rows.
 *  2. Standalone `action` metadata items — Studio-authored rows that the
 *     engine executes since #2608 (`resyncAuthoredActions`) but that never
 *     appear inside any object definition. Their owning object follows the
 *     same convention as the engine registration key (`objectName` field,
 *     legacy `object` field, else the object-less `GLOBAL_ACTION_OBJECT_KEY`).
 *
 * On a key clash (`objectName:name`) within ONE holder, the object-embedded
 * declaration wins, mirroring the execution layer's artifact-wins rule —
 * `resyncAuthoredActions` refuses to clobber an artifact-registered handler,
 * so the embedded declaration is the one that matches what actually runs. A
 * standalone declaration of ANOTHER holder bound to the same object is its
 * own row (ADR-0150 D4, below). All MCP gating
 * (`ai.exposed`, ADR-0066 D4, headless-invokability) applies downstream of
 * this collection, unchanged.
 *
 * [#25139] `objects` are the definitions shape 1 reads; left out, the metadata
 * service's `listObjects()`. The MCP bridge passes the protocol's merged
 * listing, the one `list_objects` serves: on a kernel with an `environmentId`
 * the metadata service holds no copy of an object a package registered during
 * the boot, so its actions were neither listed nor resolved while REST's
 * `/actions` door ran them.
 *
 * [#25297] `actions` are the items shape 2 reads; left out, the metadata
 * service's `loadMany('action')`, whose failure answers none. The MCP bridge
 * passes the protocol's merged `action` listing, the one
 * `GET /api/v1/meta/action` serves. `loadMany` reads the service's loaders
 * alone: they hold the compiled artifact's actions, but not an action a
 * package registers through the `manifest` service (during the boot or by a
 * marketplace install) nor an environment-authored `sys_metadata` row, which
 * live in the registry and the overlay the merged read reads. So a package's
 * object-less action, and an authored one, were never listed nor resolved
 * while REST's `POST /actions/global/NAME` ran them; and an artifact
 * package's action outlived the package's disable there.
 *
 * [ADR-0150 D4] Each row carries `packageId`: the package that holds the
 * declaration (a standalone item's `_packageId`; an embedded one's own stamp,
 * else its object's, unless it is a tenant-authored item the registry attached
 * there — {@link embeddedActionPackageOf}), absent for the environment's own. Two holders' declarations of one key are
 * BOTH rows — the key is `(package, objectName, name)`, for an embedded row as
 * for a standalone one — so a name two packages hold is listed twice and
 * resolved by the package rule ({@link resolveActionByName}), never by which
 * one this walk met first. In particular a package's standalone action bound
 * to ANOTHER package's object that embeds the same name survives here, so its
 * package-qualified address (`/actions/NS/OBJECT/NAME`, `run_action` with
 * `namespace`) reaches it (ADR-0150 "Covered and uncovered types"). A bare call
 * on such a pair keeps its answer, the object's own declaration: the
 * no-package refusal of an object-bound pair is the action family's own card
 * (epic ruling record 6729825528), not this walk's.
 */
export async function collectActionDeclarations(deps: ActionExecutionDeps, 
    meta: any,
    objects?: readonly any[],
    actions?: readonly any[],
): Promise<Array<{ action: any; objectName: string; obj: any; packageId?: string }>> {
    const objs: readonly any[] = objects ?? (await meta?.listObjects?.()) ?? [];
    const objByName = new Map<string, any>();
    for (const obj of objs) {
        if (typeof obj?.name === 'string') objByName.set(obj.name, obj);
    }
    const out: Array<{ action: any; objectName: string; obj: any; packageId?: string }> = [];
    // [ADR-0150 D4] One holder's `objectName:name` once, keyed by its package
    // (the environment's own as ''): an embedded declaration shadows only its
    // own holder's standalone duplicate, never another package's.
    const holdingOf = (packageId: string | undefined, key: string) => `${packageId ?? ''}\u0000${key}`;
    const seen = new Set<string>();
    for (const obj of objs) {
        const objectName: string | undefined = obj?.name;
        if (!objectName) continue;
        for (const action of Array.isArray(obj?.actions) ? obj.actions : []) {
            if (!action || typeof action.name !== 'string') continue;
            const packageId = embeddedActionPackageOf(action, obj);
            seen.add(holdingOf(packageId, `${objectName}:${action.name}`));
            out.push({ action, objectName, obj, ...(packageId !== undefined ? { packageId } : {}) });
        }
    }
    let standalone: readonly any[] = [];
    if (actions) {
        standalone = actions;
    } else {
        try {
            standalone = (await meta?.loadMany?.('action')) ?? [];
        } catch {
            standalone = []; // no standalone-item source on this metadata service
        }
    }
    for (const action of standalone) {
        if (!action || typeof action.name !== 'string') continue;
        const objectName = standaloneActionObjectName(deps, action);
        const packageId = declaringPackageOf(action);
        // The holder's own embedded declaration wins, and its key counts once;
        // another holder's declaration of the key is its own row.
        const holding = holdingOf(packageId, `${objectName}:${action.name}`);
        if (seen.has(holding)) continue;
        seen.add(holding);
        out.push({ action, objectName, obj: objByName.get(objectName), ...(packageId !== undefined ? { packageId } : {}) });
    }
    return out;
}

/** [ADR-0150 D4] The package a declaration row is stamped with (`_packageId`), or `undefined` for none. */
function declaringPackageOf(row: any): string | undefined {
    const packageId = row?._packageId;
    return typeof packageId === 'string' && packageId !== '' ? packageId : undefined;
}

/**
 * [ADR-0150 D4, #33029] The holder an action found INSIDE an object's `actions`
 * is filed under: its own stamp, else — for a declaration the object's own
 * package wrote there (inline, or the same-stack merge) — the object's
 * package. ⛔ A tenant-authored item (`_provenance: 'org'`,
 * `isTenantAuthored`) with no stamp is the environment's own action, never
 * the object's package's: the registry attaches an action the environment
 * stored bound to the object (`attachBoundActions`, #28356) into the served
 * object's `actions`, and filing that copy under the object's package listed
 * the one action twice — once under a namespace that never shipped it — and
 * refused its face as shared by two actions (measured on the stock showcase:
 * `list_actions` rows under `showcase` and under none for one admin-authored
 * action on `showcase_task`).
 */
function embeddedActionPackageOf(action: unknown, obj: unknown): string | undefined {
    const own = declaringPackageOf(action);
    if (own !== undefined) return own;
    return isTenantAuthored(action) ? undefined : declaringPackageOf(obj);
}

/**
 * [ADR-0150 D3, #31696] The package whose item a resolved action is — the
 * package {@link collectActionDeclarations} files the row under: the
 * declaration's own stamp, else, for an action declared INSIDE its object's
 * `actions` (reference identity with that entry, which is what
 * {@link resolveRouteActionDeclaration} returns for an embedded action), the
 * object's — [#33029] unless that entry is a tenant-authored item the registry
 * attached there, which is the environment's and has none
 * ({@link embeddedActionPackageOf}). ⛔ A STANDALONE action never inherits the package of the object it
 * is bound to: unstamped, it has no package (the environment's own action),
 * whatever object its route names. `undefined` for no package. A reference
 * the action writes (a flow action's `target`) resolves from it.
 */
export function actionDeclaringPackage(action: unknown, obj: unknown): string | undefined {
    const own = declaringPackageOf(action);
    if (own !== undefined) return own;
    const actions = (obj as { actions?: unknown } | null | undefined)?.actions;
    return Array.isArray(actions) && actions.includes(action) ? embeddedActionPackageOf(action, obj) : undefined;
}


/**
 * Owning object of a standalone `action` item: spec `objectName`, then the
 * bundle collector's `object`, else the object-less `GLOBAL_ACTION_OBJECT_KEY`.
 *
 * A DELEGATING ALIAS, not a second spelling. The ladder itself is
 * {@link standaloneActionOwnerKey}, re-exported above — one implementation, so
 * the declaration the MCP surface resolves is the one whose handler
 * `executeAction` will find. This name survives because `ownsRoute` and any
 * out-of-repo importer already call it, and `_deps` stays (unused, as its
 * underscore already said) so the exported signature does not move under them.
 */
export function standaloneActionObjectName(_deps: ActionExecutionDeps, action: any): string {
    return standaloneActionOwnerKey(action);
}



/**
 * True when the error is `executeAction`'s "no such key in the registry" miss
 * rather than a genuine handler failure — the difference between rotating to
 * the next candidate key and surfacing the error to the caller.
 *
 * Matched on the message because that is all `executeAction` throws
 * (`engine.ts`: `Action '<name>' on object '<object>' not found`). A handler
 * whose own message happens to read that way is misclassified as a miss; the
 * rotation ends in a 404 either way, so the blast radius is the status code.
 */
export function isActionNotRegisteredError(err: any): boolean {
    return /Action '.+' on object '.+' not found/i.test(String(err?.message ?? err));
}


/**
 * [#11519] The DOUBLED post-success-navigation diagnostic — the runtime half
 * of the maintainer's 2026-08-24 ruling (refuse the doubled channel; ⛔ no
 * `precedence` contract field).
 *
 * Two channels can name a post-success destination for one `type: 'script'`
 * action: the declared `ActionSchema.onSuccess` block, and the
 * handler-returned `{ redirectUrl }` convention. The statically-knowable half
 * (`onSuccess` beside `opensInNewTab: true`, the schema-visible marker of the
 * handler-redirect channel) is refused at parse time by `@objectstack/spec`.
 * This helper covers the remainder no schema can see — "the handler returns
 * `redirectUrl`" is runtime-only knowledge (`target` names an opaque registry
 * entry; `HookBodySchema` declares no return contract) — at the one seam
 * where both channels are finally in hand: the script dispatch, holding the
 * resolved declaration AND the handler's return value.
 *
 * Returns the warning text on the doubled case, `null` otherwise; the caller
 * logs it (the `actionPermissionError` string-or-null convention). It only
 * OBSERVES — the result still reaches the client intact, and the interim
 * renderer precedence (declared `onSuccess` wins, objectui#5933) still
 * decides the navigation until the author takes the remedy the warning
 * names. `warn`, not `error`, by the degradation-log-level rule: nothing
 * claimed-persisted is lost, and the system is visibly navigating — to the
 * declared destination.
 *
 * Both dispatch surfaces call it — the REST `/actions` route and the MCP
 * `run_action` bridge — because the defect it names is a property of the
 * AUTHORED action + handler pair, observable wherever the two meet, not of
 * whichever caller happened to invoke it.
 */
export function doubledPostSuccessNavigationWarning(
    _deps: ActionExecutionDeps,
    actionDef: any,
    result: unknown,
    objectName?: string,
): string | null {
    const navigate: unknown = actionDef?.onSuccess?.navigate;
    if (typeof navigate !== 'string' || navigate.length === 0) return null;
    if (!result || typeof result !== 'object' || Array.isArray(result)) return null;
    const redirectUrl: unknown = (result as Record<string, unknown>).redirectUrl;
    if (typeof redirectUrl !== 'string' || redirectUrl.length === 0) return null;
    const where = objectName ? `${objectName}/${actionDef?.name ?? '<unnamed>'}` : String(actionDef?.name ?? '<unnamed>');
    return (
        `[action-contract] Action '${where}': the handler returned \`redirectUrl\` while the action `
        + 'also declares `onSuccess.navigate` — two post-success destinations for one success, '
        + 'a pair the contract refuses rather than ranks. The DECLARED `onSuccess` wins and the '
        + 'handler\'s `redirectUrl` is ignored (the interim precedence the console renderer '
        + 'applies, which no contract promises). Fix the action, not the renderer: keep '
        + '`onSuccess` and stop returning `redirectUrl` from the handler, or drop `onSuccess` and '
        + 'let the handler return drive the navigation. There is no `precedence` field, by ruling.'
    );
}


/**
 * [ADR-0110 D2] Run a script/body action through the engine's handler
 * registry: rotate the derived key candidates across the object-key rotation
 * (`actionHandlerObjectKeys`), telling an "unregistered key" miss apart from
 * a genuine handler failure.
 *
 * Shared by the REST `/actions` route and the MCP `run_action` bridge so both
 * surfaces address handlers identically. Before it was shared, REST rotated
 * only the OBJECT and used the URL segment verbatim as the key — strictly
 * weaker than MCP, and the reason the documented
 * `POST /api/v1/actions/todo_task/complete_task` curl 404ed for every
 * target-bound action while the Console's `target`-addressed call worked
 * (and skipped the D4 gate on the way past).
 *
 * Reports a total miss as `{ dispatched: false }` rather than throwing, so
 * neither surface has to pattern-match this function's own error message to
 * tell "no handler anywhere" (a routing miss — 404) from "the handler ran and
 * failed" (a business outcome, which propagates). Each surface words its own
 * miss: REST 404s naming the routed object, MCP throws naming the action.
 */
export async function executeRegisteredAction(_deps: ActionExecutionDeps,
    ql: any,
    objectName: string,
    candidates: string[],
    actionContext: any,
    /**
     * [ADR-0150 D4, #31673] The package coordinate of the declaration the
     * caller resolved ({@link resolveRouteActionDeclaration}'s `packageId`):
     * the engine then runs that package's handler under each probed key.
     * Omitted, the call names no package — the engine's unqualified answer,
     * unchanged.
     */
    packageId?: string,
): Promise<{ dispatched: boolean; result?: any }> {
    for (const obj of actionHandlerObjectKeys(objectName)) {
        for (const key of candidates) {
            try {
                return {
                    dispatched: true,
                    result: await callForDoor(actionContext, `${obj}:${key}`, () => (packageId === undefined
                        ? ql.executeAction(obj, key, actionContext)
                        : ql.executeAction(obj, key, actionContext, { packageId }))),
                };
            } catch (err: any) {
                if (!isActionNotRegisteredError(err)) throw err; // real handler failure → surface
            }
        }
    }
    return { dispatched: false };
}


/**
 * [#21321] The read-only twin of {@link executeRegisteredAction}: would the
 * script door find a handler for this action? Returns a probe over ONE snapshot
 * of the engine's handler registry (`listRegisteredActions()`, the engine's
 * public enumeration of the Map `executeAction` reads), answering for an
 * `(objectName, candidates)` pair by walking exactly the rotation the run door
 * walks — `actionHandlerObjectKeys(objectName)` × the handler-key candidates —
 * and dispatching nothing.
 *
 * It exists so an ADVERTISING surface reads the same source the run doors do.
 * MCP `list_actions` used to admit a script action on its declaration alone
 * (`target || body`), so a declaration nothing had bound — measured: an
 * `os package install`ed package, before its bodies were bound — was listed
 * and then refused by `run_action` (then "No handler registered"; now the
 * coded routing miss REST `/actions` answers, `404`).
 *
 * An engine that cannot enumerate its handlers (no `listRegisteredActions`)
 * answers `false` for everything: the listing then cannot vouch for any script
 * action, and saying nothing is the honest answer — never a fall-back to the
 * declaration, which is the very source this replaces.
 */
export function registeredActionHandlerProbe(_deps: ActionExecutionDeps,
    ql: any,
): (objectName: string, candidates: string[]) => boolean {
    const registered = new Set<string>();
    if (ql && typeof ql.listRegisteredActions === 'function') {
        for (const row of ql.listRegisteredActions() as Array<{ objectName: string; actionName: string }>) {
            registered.add(`${row.objectName}:${row.actionName}`);
        }
    }
    return (objectName, candidates) => {
        for (const obj of actionHandlerObjectKeys(objectName)) {
            for (const key of candidates) {
                if (registered.has(`${obj}:${key}`)) return true;
            }
        }
        return false;
    };
}


/**
 * The handler ENTRY a script dispatch for `(objectName, candidates)` reaches:
 * the first `object:key` pair of {@link executeRegisteredAction}'s rotation
 * that the engine's registry holds, read from `registered` (one snapshot of
 * `listRegisteredActions()` as a `Set` of `object:key`). `undefined` = the
 * dispatch reaches nothing.
 */
function reachedHandlerEntry(registered: ReadonlySet<string>, objectName: string, candidates: string[]): string | undefined {
    for (const obj of actionHandlerObjectKeys(objectName)) {
        for (const key of candidates) {
            if (registered.has(`${obj}:${key}`)) return `${obj}:${key}`;
        }
    }
    return undefined;
}

/**
 * True when a declaration is dispatched through the engine's handler registry:
 * a script or body action, the one kind whose code runs trusted
 * ({@link buildActionExecutionContext}).
 */
export function dispatchesThroughHandlerRegistry(action: any): boolean {
    return !isDeclarativeUpdateAction(action) && (action?.type ?? 'script') === 'script';
}

/** The refusal {@link actionHandlerOwnerRefusal} answers — the ADR-0112 envelope's three fields. */
export interface ActionHandlerOwnerRefusal {
    code: string;
    status: number;
    message: string;
}

/**
 * One declaration that could own a handler entry: the declaration, the object
 * key it is declared under, and the package whose item it is
 * ({@link actionDeclaringPackage}; `undefined` for no known package).
 */
interface HandlerOwnerCandidate { action: any; objectName: string; declaringPackage?: string }

/**
 * The holder half of a declaration's identity in {@link actionHandlerOwnerRefusal}:
 * its package, or `''` for a package-less declaration (the environment's own,
 * host code's or a plugin's; a `sys_metadata` stamp is package-less too).
 */
function handlerOwnerHolder(declaringPackage: string | undefined): string {
    return declaringPackage === undefined || declaringPackage === 'sys_metadata' ? '' : declaringPackage;
}

/**
 * The package a candidate declaration is KNOWN to belong to, or `undefined`:
 * {@link HandlerOwnerCandidate.declaringPackage}, read through
 * {@link handlerOwnerHolder}. Every check in {@link actionHandlerOwnerRefusal}
 * that asks a row's package reads it here, so an object-embedded declaration
 * (no stamp of its own, its object's package) answers the same package to
 * each of them.
 */
function knownDeclaringPackage(row: HandlerOwnerCandidate): string | undefined {
    const holder = handlerOwnerHolder(row.declaringPackage);
    return holder === '' ? undefined : holder;
}

/**
 * One snapshot of the engine's handler listing: the `OBJECT:KEY` entries, with
 * the owner label of each and, in a package's listing, the coordinate whose
 * slot holds it; in the unqualified listing, the entries where the engine
 * refuses a call that names no package (`refused`, its own dispatch answer).
 */
interface HandlerListing {
    entries: Set<string>;
    ownerOf: Map<string, string | undefined>;
    coordinateOf: Map<string, string | undefined>;
    refused: Set<string>;
}

/** Read {@link HandlerListing} from `listRegisteredActions(options)`. */
function readHandlerListing(ql: any, options?: { packageId: string }): HandlerListing {
    const entries = new Set<string>();
    const ownerOf = new Map<string, string | undefined>();
    const coordinateOf = new Map<string, string | undefined>();
    const refused = new Set<string>();
    const listing = (options === undefined ? ql.listRegisteredActions() : ql.listRegisteredActions(options)) as
        Array<{ objectName: string; actionName: string; package?: string; coordinate?: string; refused?: true }> | undefined;
    for (const row of listing ?? []) {
        const key = `${row.objectName}:${row.actionName}`;
        entries.add(key);
        ownerOf.set(key, row.package);
        coordinateOf.set(key, row.coordinate);
        if (row.refused === true) refused.add(key);
    }
    return { entries, ownerOf, coordinateOf, refused };
}

/** The one protocol verb {@link readMergedItems} reads: the merged listing `GET /api/v1/meta/TYPE` serves. */
type MergedListRead = {
    getMetaItems?(request: { type: string; names?: string[] }, options?: DeclarationListingOptions): ReturnType<MetadataProtocol['getMetaItems']>;
};

/** How an in-process gate reads a listing: {@link DECLARATIONS_ONLY}, and [#46003] the names it picks from the merged items. */
interface DeclarationListingOptions {
    readonly diagnostics: false;
    readonly namesOf?: (merged: readonly unknown[]) => ReadonlySet<string>;
}

/**
 * [#45509] A merged listing read only for what its items declare: their names,
 * packages and actions. The protocol then leaves out each item's
 * `_diagnostics`, a verdict over the whole document that no gate here reads
 * and that was most of what these listings cost. The items, their hiding and
 * their redaction are the served listing's; a protocol that does not know the
 * option answers the full one.
 */
const DECLARATIONS_ONLY = { diagnostics: false } as const;

/**
 * Every declaration that could own an entry under `entryObjectKey`, as
 * `{ action, objectName }` rows: each source a declaration is resolved from
 * on either door, read in full, so a declaration missing from one of them is
 * still found in another. More rows can only add gates. [#46003] Of the plane's
 * listings, only the items of the names an owner of `entry` can have
 * ({@link handlerOwnerNames}); the judge reads no other row of them.
 *
 *  - object-embedded `actions[]` — of the routed object alone when the entry
 *    lives under a real object key (only that object's declarations rotate
 *    to it, {@link actionHandlerObjectKeys}), of every object when the entry
 *    is object-less: the door's resolved definition, the engine's schema, and
 *    for an object-less entry the protocol's merged listing (or the metadata
 *    service's) and the engine registry's;
 *  - standalone `action` items — the protocol's merged listing (or the
 *    metadata service's `loadMany`), and the engine registry's, a disabled
 *    package's items included.
 *
 * The engine's own copies are in memory and always read. The metadata plane's
 * listings are read beside them, and a plane listing that throws is REPORTED
 * (`planeError`), never read as "no rows": the caller decides whether the
 * entry it judges can have an owner the engine's copies do not hold.
 */
async function collectHandlerOwnerCandidates(
    deps: ActionExecutionDeps,
    requestContext: HttpProtocolContext,
    args: { ql: any; entry: string; entryObjectKey: string; routedObjectName: string; routedObject?: any; envId?: string },
): Promise<{ rows: HandlerOwnerCandidate[]; planeError?: unknown }> {
    const { ql, entry, entryObjectKey, routedObjectName, routedObject, envId } = args;
    const protocol = await deps.resolveService(requestContext, 'protocol', envId) as MergedListRead | undefined;
    const meta = await deps.resolveService(requestContext, 'metadata', envId);
    let planeError: unknown;
    const fromPlane = async (read: () => Promise<any[] | undefined>): Promise<any[]> => {
        try {
            return (await read()) ?? [];
        } catch (err) {
            planeError ??= err;
            return [];
        }
    };
    const registryListing = (type: 'object' | 'action'): any[] => {
        const registry: any = ql?.registry;
        if (type === 'object') return typeof registry?.getAllObjects === 'function' ? (registry.getAllObjects() ?? []) : [];
        return typeof registry?.listItems === 'function'
            ? (registry.listItems('action', undefined, { includeDisabledPackages: true }) ?? [])
            : [];
    };

    const objects: any[] = [];
    if (routedObject) objects.push(routedObject);
    if (typeof ql?.getSchema === 'function') {
        const schema = ql.getSchema(routedObjectName);
        if (schema) objects.push(schema);
    }
    const objectLess = isObjectLessActionKey(entryObjectKey);
    if (objectLess) objects.push(...registryListing('object'));
    const registryActions = registryListing('action');
    const owners = handlerOwnerNames(entry, { objects, actions: registryActions });
    const planeListing = (type: 'object' | 'action', namesOf: DeclarationListingOptions['namesOf']) =>
        readMergedItems(protocol, type, { ...DECLARATIONS_ONLY, namesOf }) as Promise<any[] | undefined>;
    const planeObjects = () => fromPlane(async () => (await planeListing('object', owners.objects)) ?? (await meta?.listObjects?.()));
    if (objectLess) objects.push(...await planeObjects());
    const standalone: any[] = [
        ...registryActions,
        ...await fromPlane(async () => (await planeListing('action', owners.actions)) ?? (await meta?.loadMany?.('action'))),
    ];
    // An owner only the plane's `action` listing named: the objects that embed
    // an action of its name are read with it. Added to what the first read
    // found, never in its place; an object listed twice is judged twice alike.
    if (owners.objectsMissedAName()) objects.push(...await planeObjects());

    const rows: HandlerOwnerCandidate[] = [];
    for (const obj of objects) {
        const objectName: unknown = obj?.name;
        if (typeof objectName !== 'string' || objectName === '') continue;
        for (const action of Array.isArray(obj?.actions) ? obj.actions : []) {
            if (action && typeof action.name === 'string') rows.push({ action, objectName, declaringPackage: actionDeclaringPackage(action, obj) });
        }
    }
    for (const action of standalone) {
        if (action && typeof action.name === 'string') {
            rows.push({ action, objectName: standaloneActionOwnerKey(action), declaringPackage: actionDeclaringPackage(action, undefined) });
        }
    }
    return planeError === undefined ? { rows } : { rows, planeError };
}

/**
 * The package label the engine plugin's authored-action resync registers a
 * metadata-plane action's handler under (`ObjectQLPlugin`'s
 * `resyncAuthoredActionsNow`, `registerAction(…, 'metadata-service')`). An
 * entry carrying it was built from a plane row, so the declarations that own
 * it are plane rows, which the engine's in-memory copies need not hold.
 */
const PLANE_AUTHORED_HANDLER_PACKAGE = 'metadata-service';

/**
 * [ADR-0066 D4 · ADR-0126 §8 item 2 · ADR-0110 D2] An action whose dispatch
 * reaches a handler that a DIFFERENT declared action owns also answers with
 * that owner's gates: its `requiredPermissions` (403 `PERMISSION_DENIED`) and
 * its activation-ledger switch (409 `ACTION_DISABLED`), on top of the invoked
 * declaration's own, which the door has already applied. The sets are unioned,
 * so this only ever narrows who may run a handler — the reading
 * `content/docs/ui/actions.mdx` already gives a `flow` action, which inherits
 * its target flow's `requiredPermissions`.
 *
 * ## Owner = the entry the declaration's own dispatch reaches
 *
 * ADR-0110 D2 makes a handler KEY an addressing fact, not an identity — so
 * ownership is read at the handler ENTRY the dispatch actually reaches
 * (`object:key`, walked in {@link executeRegisteredAction}'s own rotation),
 * never at every key a declaration names. A declared `script` action owns
 * the entry ITS OWN dispatch would reach, holding the same handler: that
 * dispatch is read in the listing it reads — this call's
 * (`listRegisteredActions(options)` with this call's package), the
 * unqualified one (a call naming no package, each key's entry resolved the
 * way that call's dispatch resolves it), or the declaration's own package's
 * — so ownership spans more than one listing snapshot. Consequences, pinned
 * by `domains/action-handler-owner-gates.test.ts` and
 * `action-package-addressing.test.ts`:
 *
 *  - a declaration is one identity — its owning object key and its name, and
 *    for a package's declaration its package — so the same declaration
 *    reaching the population twice (object-embedded and as a standalone copy)
 *    is the invoked one, not a second owner, while a package's declaration
 *    under the same object key and name as a declaration of another holder
 *    is a second owner of a handler both reach;
 *  - a package's declaration owns none of the handler a call naming another
 *    package runs while its own package holds a handler under that key —
 *    whether it is embedded in its object or standalone — and, holding none
 *    there, owns what its own call naming no package really runs: nothing
 *    where the engine refuses that call at the key (its own answer, the
 *    unqualified listing's `refused`, which its dispatch acts on: two enabled
 *    packages' code under the key, an override's code owner counted beneath
 *    it, or on the object-less key a package beside a shared handler), and
 *    nothing where no door makes that call (another enabled package declares
 *    its name on its owner key, so its bare address is refused);
 *  - a DISABLED package's declaration makes no call at any door, so it owns
 *    no handler that is another package's own code, whatever its name; a
 *    shared handler (host code, a plugin), a handler of its own package's and
 *    an override customizing one stay gated by it, as on an enabled package;
 *  - so at a key one package and host code hold, where the call
 *    naming no package runs whichever handler was registered last, a
 *    handler-less declaration under another name owns that package's handler
 *    exactly while its own bare call runs it, and one under the package's
 *    own name owns none, its bare address being refused before dispatch;
 *  - two objects that each declare a same-named action are not coupled while
 *    each has its own entry: each declaration's dispatch stops at its own
 *    object's key before the object-less one;
 *  - only `script` declarations dispatch through the registry, so a `flow`,
 *    `api` or declarative-update declaration owns no entry, and an invocation
 *    of one is not judged here.
 *
 * ## Where it sits
 *
 * Both doors call it right after their own D4 gate and activation consult,
 * ahead of the param contract, the subject-record load and dispatch: a
 * refused call reads no row and runs nothing. Owner permissions are judged
 * before owner switches, the doors' own order, so the switch is no oracle to
 * a caller the owner would refuse. The REST `/actions` door maps the refusal
 * onto its envelope; the MCP `run_action` bridge throws it with `code` and
 * `status`.
 *
 * ## An unreadable metadata plane
 *
 * The owners are read from the engine's in-memory copies and from the plane's
 * listings ({@link collectHandlerOwnerCandidates}). The plane being down
 * adds no dependency to a call whose handler a package or code registered:
 * its owners are declarations the engine holds. Only an entry the
 * authored-action resync built for ANOTHER plane declaration is refused
 * 503 while the plane cannot be read — the one case where the owner's gates
 * live nowhere else.
 *
 * `candidates` are the handler keys the door hands {@link executeRegisteredAction},
 * so the entry judged here is the one the dispatch reaches. An engine that
 * cannot enumerate its handlers (no `listRegisteredActions`) names no entry,
 * and this answers `undefined`.
 */
export async function actionHandlerOwnerRefusal(deps: ActionExecutionDeps,
    requestContext: HttpProtocolContext,
    args: {
        ql: any;
        action: any;
        objectName: string;
        candidates: string[];
        ec: any;
        envId?: string;
        /** The routed object's definition, as the door resolved it. */
        obj?: any;
        /**
         * [ADR-0150 D4, #31673, review 6729902179 F2] The package coordinate
         * the dispatch names ({@link executeRegisteredAction}'s `packageId`):
         * the handler judged is the one that call runs, read from the engine's
         * package-keyed listing. Omitted: the unqualified slot, as before.
         */
        packageId?: string;
        /**
         * The owner key of the declaration the door resolved
         * ({@link RouteActionDeclaration.ownerKey}): the invoked declaration
         * IS the item at that key, so a door that knows it is judged as that
         * item, never as one the routed object declares under the same name.
         * Omitted: read from the declaration and the routed object, as before.
         */
        ownerKey?: string;
    },
): Promise<ActionHandlerOwnerRefusal | undefined> {
    const { ql, action, objectName, candidates, ec, envId, obj, packageId, ownerKey } = args;
    if (!dispatchesThroughHandlerRegistry(action)) return undefined;
    if (!ql || typeof ql.listRegisteredActions !== 'function') return undefined;

    const registered = new Set<string>();
    const packageOf = new Map<string, string | undefined>();
    const coordinateOf = new Map<string, string | undefined>();
    const listing = (packageId === undefined ? ql.listRegisteredActions() : ql.listRegisteredActions({ packageId })) as
        Array<{ objectName: string; actionName: string; package?: string; coordinate?: string }>;
    for (const row of listing) {
        registered.add(`${row.objectName}:${row.actionName}`);
        packageOf.set(`${row.objectName}:${row.actionName}`, row.package);
        coordinateOf.set(`${row.objectName}:${row.actionName}`, row.coordinate);
    }
    const entry = reachedHandlerEntry(registered, objectName, candidates);
    if (!entry) return undefined;

    // The invoked declaration's identity: the owner key the door's resolution
    // picked, when the door names one — an addressed call may resolve an item
    // other than the one the routed object declares under that name, and is
    // judged as the item it resolved. A door that names none: the routed
    // object key when the routed object embeds that name (the bare route
    // resolves object-embedded first, so the invoked declaration IS that
    // entry), else its own standalone owner key — an object-less item is
    // routable at any object.
    const embeddedInRouted = Array.isArray(obj?.actions)
        && obj.actions.some((a: any) => a === action || (a && a.name === action?.name));
    const invokedOwnerKey = typeof ownerKey === 'string'
        ? (isObjectLessActionKey(ownerKey) ? GLOBAL_ACTION_OBJECT_KEY : ownerKey)
        : (embeddedInRouted ? objectName : standaloneActionOwnerKey(action));
    const invokedIdentity = `${invokedOwnerKey}:${action?.name}`;
    // The holder is part of the identity (ADR-0150 D4: the key is `(package,
    // objectName, name)`): a package's declaration under the same owner key
    // and name as the invoked one is never "the invoked one" unless the
    // invoked declaration is that package's, so a handler it owns is judged by
    // its gates too. A package-less declaration under a package's key and
    // name is read as that package's customization (ADR-0150 D4), the same
    // item for that package's call, as before.
    const invokedHolder = handlerOwnerHolder(actionDeclaringPackage(action, obj));
    const isInvoked = (identity: string, row: HandlerOwnerCandidate): boolean => {
        if (identity !== invokedIdentity) return false;
        const holder = handlerOwnerHolder(row.declaringPackage);
        return holder === invokedHolder || holder === '';
    };

    const { rows: population, planeError } = await collectHandlerOwnerCandidates(deps, requestContext, {
        ql, entry, entryObjectKey: entry.slice(0, entry.indexOf(':')), routedObjectName: objectName, routedObject: obj, envId,
    });
    // A plane listing that could not be read leaves the engine's own copies,
    // which hold every declaration a package or code registered a handler for.
    // An entry built from a plane row is owned by the plane row it was built
    // for (registered under that row's owner key and name): when that row is
    // not the invoked declaration, its gates cannot be verified with the plane
    // unread, and the call is refused rather than run ungated — ADR-0110 D3's
    // posture for an unreadable plane.
    if (planeError !== undefined && entry !== invokedIdentity
        && packageOf.get(entry) === PLANE_AUTHORED_HANDLER_PACKAGE) {
        const reason = planeError instanceof Error ? planeError.message : String(planeError);
        return {
            code: standardErrorCodeForHttpStatus(503),
            status: 503,
            message:
                `Cannot verify which declared action owns the handler that action '${action?.name ?? 'unknown'}' ` +
                `dispatches to — the metadata plane is unavailable (${reason}). ` +
                'Refusing rather than running it ungated.',
        };
    }

    // The listing a call naming `declared` reads, read once per package.
    const packageListings = new Map<string, HandlerListing>();
    const packageListing = (declared: string): HandlerListing => {
        let own = packageListings.get(declared);
        if (own === undefined) {
            own = readHandlerListing(ql, { packageId: declared });
            packageListings.set(declared, own);
        }
        return own;
    };

    // [ADR-0150 D4, #31673, review 6729902179 F2] A call naming its package
    // runs a package's own handler (its slot, `app:<id>`, or an override bound
    // at that package's coordinate). A declaration KNOWN to belong to another
    // package (its own stamp, or for one embedded in an object that object's
    // package — {@link knownDeclaringPackage}) owns none of this one when that
    // package holds its own handler under the same key: its call naming it
    // runs that one, and a call naming no package stops at the key two
    // packages hold and runs nothing. Every other declaration — its package
    // not known, its package holding no handler of its own there, or reaching
    // a shared handler (host code, a plugin) — still owns it when its own
    // dispatch reaches it, as on the unqualified path.
    const dispatchedOwner = packageOf.get(entry);
    const dispatchedPackage = packageId !== undefined && typeof dispatchedOwner === 'string' && dispatchedOwner.startsWith('app:')
        ? coordinateOf.get(entry)
        : undefined;
    const ownsDispatched = (row: HandlerOwnerCandidate): boolean => {
        if (dispatchedPackage === undefined) return true;
        const declared = knownDeclaringPackage(row);
        if (declared === undefined || declared === dispatchedPackage) return true;
        const own = packageListing(declared);
        return !(own.entries.has(entry) && own.coordinateOf.get(entry) === declared);
    };

    // A declaration owns the dispatched handler only when ITS OWN dispatch
    // reaches that handler — read in the listing that dispatch reads, never in
    // this call's alone. Its own call reads the listing of its own package
    // (a call naming that package) or the unqualified listing (a call naming
    // none); this call's listing is its own too when it names no package, the
    // declaration's package, or a coordinate a declaration of no known package
    // may be attributed to. In a listing other than this call's, the entry it
    // reaches must also hold the same handler (its owner label), so a
    // same-keyed handler of another holder is not mistaken for this one. The
    // engine's unqualified listing reports, per key, the handler a call naming
    // no package runs (its own unqualified resolution), so that label is the
    // handler such a call really runs.
    const dispatchedLabel = packageOf.get(entry);
    let unqualified: HandlerListing | undefined;
    const reachesSameHandler = (listing: HandlerListing, row: HandlerOwnerCandidate, keys: string[]): boolean => {
        const reached = reachedHandlerEntry(listing.entries, row.objectName, keys);
        return reached === entry && listing.ownerOf.get(reached) === dispatchedLabel;
    };
    // A declaration's own call naming no package really runs the handler the
    // unqualified listing labels only where that call is made and is not
    // refused. Whether the engine refuses it at the key is the engine's own
    // answer, read off the unqualified listing (`refused`) — the answer its
    // dispatch acts on, never a count of holders taken here: the listing keeps,
    // at such a key, the entry the slot holds, which runs nothing, so a
    // declaration reaches nothing through that call there. An engine that does
    // not report it leaves the call unrefused, which only keeps an owner. Nor
    // through a call no door makes: a package's declaration whose bare address
    // is refused, because another enabled package declares its name on its
    // owner key too.
    const enabledPackage = (coordinate: string): boolean => ql.registry?.isPackageDisabled?.(coordinate) !== true;
    const unqualifiedDispatchRefused = (): boolean => {
        unqualified ??= readHandlerListing(ql);
        return unqualified.refused.has(entry);
    };
    let declaringPackagesByIdentity: Map<string, Set<string>> | undefined;
    const bareAddressRefused = (row: HandlerOwnerCandidate, declared: string): boolean => {
        if (declaringPackagesByIdentity === undefined) {
            declaringPackagesByIdentity = new Map();
            for (const other of population) {
                const holder = knownDeclaringPackage(other);
                if (holder === undefined || !enabledPackage(holder)) continue;
                const identity = `${other.objectName}:${other.action?.name}`;
                const holders = declaringPackagesByIdentity.get(identity) ?? new Set<string>();
                holders.add(holder);
                declaringPackagesByIdentity.set(identity, holders);
            }
        }
        const holders = declaringPackagesByIdentity.get(`${row.objectName}:${row.action?.name}`);
        return holders !== undefined && [...holders].some((holder) => holder !== declared);
    };
    const ownUnqualifiedCallReaches = (row: HandlerOwnerCandidate, declared: string | undefined): boolean =>
        !unqualifiedDispatchRefused() && !(declared !== undefined && bareAddressRefused(row, declared));
    const ownDispatchReaches = (row: HandlerOwnerCandidate): boolean => {
        const keys = resolveActionHandlerKeys(row.action);
        const declared = knownDeclaringPackage(row);
        if ((packageId === undefined || declared === undefined || declared === packageId)
            && reachedHandlerEntry(registered, row.objectName, keys) === entry) return true;
        if (packageId !== undefined) {
            unqualified ??= readHandlerListing(ql);
            if (reachesSameHandler(unqualified, row, keys) && ownUnqualifiedCallReaches(row, declared)) return true;
        }
        if (declared === undefined || declared === packageId) return false;
        return reachesSameHandler(packageListing(declared), row, keys);
    };
    // A disabled package's declaration answers no call at any door (each of
    // its addresses is refused before dispatch), so it owns no handler that is
    // ANOTHER package's own code: an entry registered under that package's
    // label (`app:<id>`). Every other handler it reaches stays gated by it, as
    // on an enabled package: a shared handler (host code, a plugin), its own
    // package's, and an entry whose code owner the listing does not report —
    // an override or the environment's resync, which may customize its own
    // package's handler (an override bound at its coordinate, its code
    // beneath). Keeping an owner only adds a gate.
    const anotherPackagesCode = (declared: string): boolean =>
        typeof dispatchedLabel === 'string' && dispatchedLabel.startsWith('app:') && dispatchedLabel !== `app:${declared}`;
    const disabledElsewhere = (row: HandlerOwnerCandidate): boolean => {
        const declared = knownDeclaringPackage(row);
        return declared !== undefined && !enabledPackage(declared) && anotherPackagesCode(declared);
    };
    const owners = new Map<string, HandlerOwnerCandidate[]>();
    for (const row of population) {
        const identity = `${row.objectName}:${row.action.name}`;
        if (isInvoked(identity, row)) continue;
        if (disabledElsewhere(row)) continue;
        if (!ownsDispatched(row)) continue;
        if (!dispatchesThroughHandlerRegistry(row.action)) continue;
        if (!ownDispatchReaches(row)) continue;
        const copies = owners.get(identity) ?? [];
        copies.push(row);
        owners.set(identity, copies);
    }
    if (owners.size === 0) return undefined;

    const via = `Action '${action?.name ?? 'unknown'}' on '${objectName}' dispatches to a handler`;
    for (const copies of owners.values()) {
        for (const owner of copies) {
            const denied = actionPermissionError(deps, owner.action, ec, owner.objectName);
            if (denied) {
                return {
                    code: standardErrorCodeForHttpStatus(403),
                    status: 403,
                    message: `${via} that action '${owner.action.name}' owns, so it is gated by that action too: ${denied}`,
                };
            }
        }
    }
    for (const copies of owners.values()) {
        const switchedOff = disabledActionRefusal(deps, ql, copies[0].action);
        if (switchedOff) return switchedOff;
    }
    return undefined;
}


/**
 * [ADR-0150 D4] A coordinate no handler is registered under. A dispatch naming
 * it reaches, by the engine's package-scoped rule, the ONE shared handler held
 * under the key — host code's or a plugin's — refuses two of them
 * (`409 RESOURCE_CONFLICT`), and never reaches the environment's slot or a
 * package's. It is the platform item's coordinate in a dispatch. Not a package
 * id: a manifest id is reverse-domain and never parenthesised.
 */
export const PLATFORM_DISPATCH_COORDINATE = '(platform)';

/** Whose handler an attributed script dispatch runs: the environment's own item's, or the platform item's. */
export type ActionHandlerHolder = 'environment' | 'platform';

/**
 * What {@link attributeActionHandler} answers: the holder whose handler the
 * script dispatch runs and the package coordinate the owner gate judges, or
 * nothing (`{}`: the dispatch names what the declaration names, as before),
 * or the metadata plane failing to answer.
 */
export type ActionHandlerAttribution =
    | { holder?: ActionHandlerHolder; packageId?: string }
    | { degraded: true; reason: string };

/** One row of the engine's handler listing, keyed `OBJECT:KEY`. */
interface ReachedHandlerRow { entry: string; package?: string; coordinate?: string }

/**
 * The script dispatch of a declaration through the engine registry: the
 * handler ENTRY it reaches (`OBJECT:KEY`, the rotation of
 * {@link executeRegisteredAction}) in one snapshot of
 * `listRegisteredActions(options)`, among the rows `accept` admits, with the
 * owner label and the package coordinate the engine reports for it.
 * `undefined` when the engine cannot enumerate its handlers or the dispatch
 * reaches nothing.
 */
function reachedHandlerRow(
    ql: any,
    objectName: string,
    candidates: string[],
    options?: { packageId: string },
    accept: (row: Omit<ReachedHandlerRow, 'entry'>) => boolean = () => true,
): ReachedHandlerRow | undefined {
    if (!ql || typeof ql.listRegisteredActions !== 'function') return undefined;
    const rows = new Map<string, Omit<ReachedHandlerRow, 'entry'>>();
    const listing = (options === undefined ? ql.listRegisteredActions() : ql.listRegisteredActions(options)) as
        Array<{ objectName: string; actionName: string; package?: string; coordinate?: string }> | undefined;
    for (const row of listing ?? []) {
        const at = { package: row.package, coordinate: row.coordinate };
        if (accept(at)) rows.set(`${row.objectName}:${row.actionName}`, at);
    }
    const entry = reachedHandlerEntry(new Set(rows.keys()), objectName, candidates);
    return entry === undefined ? undefined : { entry, ...rows.get(entry) };
}

/** A handler in the environment's own slot ({@link ENVIRONMENT_ACTION_COORDINATE}). */
const inEnvironmentSlot = (row: { coordinate?: string }) => row.coordinate === ENVIRONMENT_ACTION_COORDINATE;
/** A shared handler (host code or a plugin): any coordinate but the environment's. */
const inSharedSlot = (row: { coordinate?: string }) => row.coordinate !== undefined && row.coordinate !== ENVIRONMENT_ACTION_COORDINATE;

/**
 * The entry an attributed dispatch runs, and the coordinate it names: for the
 * environment's own item, a handler in the environment's slot, else a handler
 * the authored-action resync bound as a declared override (the unqualified
 * slot's entry, registered under that resync's owner label); for the platform
 * item, the one shared handler. `undefined`: the holder has no handler here.
 */
function attributedHandlerEntry(
    ql: any,
    objectName: string,
    candidates: string[],
    holder: ActionHandlerHolder,
): { entry: string; packageId?: string } | undefined {
    if (holder === 'platform') {
        const shared = reachedHandlerRow(ql, objectName, candidates, { packageId: PLATFORM_DISPATCH_COORDINATE }, inSharedSlot);
        return shared === undefined ? undefined : { entry: shared.entry, packageId: PLATFORM_DISPATCH_COORDINATE };
    }
    const own = reachedHandlerRow(ql, objectName, candidates, { packageId: ENVIRONMENT_ACTION_COORDINATE }, inEnvironmentSlot);
    if (own !== undefined) return { entry: own.entry, packageId: ENVIRONMENT_ACTION_COORDINATE };
    const top = reachedHandlerRow(ql, objectName, candidates);
    return top?.package === PLANE_AUTHORED_HANDLER_PACKAGE ? { entry: top.entry } : undefined;
}

/**
 * [ADR-0150 D4] Run the handler of `holder` for a script dispatch: the entry
 * is chosen and the engine's `executeAction` is called for it in ONE
 * synchronous step, so the handler that runs is the one the choice read. The
 * engine looks the handler up before it awaits anything. `{ dispatched: false }`
 * when the holder has no handler here, which the doors answer as their routing
 * miss; a handler's own failure propagates, as {@link executeRegisteredAction}'s does.
 */
export function executeAttributedAction(
    ql: any,
    objectName: string,
    candidates: string[],
    actionContext: any,
    holder: ActionHandlerHolder,
): Promise<{ dispatched: boolean; result?: any }> {
    const picked = attributedHandlerEntry(ql, objectName, candidates, holder);
    if (picked === undefined || !ql || typeof ql.executeAction !== 'function') return Promise.resolve({ dispatched: false });
    const at = picked.entry.indexOf(':');
    const [obj, key] = [picked.entry.slice(0, at), picked.entry.slice(at + 1)];
    let run: Promise<any>;
    try {
        run = Promise.resolve(callForDoor(actionContext, picked.entry, () => (picked.packageId === undefined
            ? ql.executeAction(obj, key, actionContext)
            : ql.executeAction(obj, key, actionContext, { packageId: picked.packageId }))));
    } catch (err) {
        return Promise.reject(err);
    }
    return run.then(
        (result) => ({ dispatched: true, result }),
        (err) => {
            if (isActionNotRegisteredError(err)) return { dispatched: false };
            throw err;
        },
    );
}

/**
 * [ADR-0150 D4] Whose handler the script dispatch of a declaration that names
 * no package runs, so the declaration a door gated on and the handler it runs
 * are ONE item's.
 *
 * Two package-less items can hold a handler under one `OBJECT:NAME` key: the
 * environment's own item, whose handler the authored-action resync binds in
 * the environment's slot (or over a package's, as a declared override), and
 * the platform's item, whose handler host code or a plugin registers in a
 * shared slot. The registry serves one package-less item per owner key, and
 * the dispatch follows the item the door resolved:
 *
 *  - the ENVIRONMENT'S OWN item — a package-less row the environment's store
 *    holds under its owner key and name, standalone or embedded in a stored
 *    object row ({@link environmentStoredActionNames}, the test the route's
 *    own holder census applies) — runs the handler the resync bound for it,
 *    whichever owner registered under its key last; when that handler is
 *    gone by the moment it dispatches, the door answers its routing miss. One
 *    whose handler the environment's slot does not hold — no `body` of its
 *    own, or a `body` no handler is bound for — is dispatched as before;
 *  - the PLATFORM'S item, beside a handler of the resync's on top of the
 *    unqualified slot whose source neither the store nor the metadata
 *    service's listing (the resync's two sources) still holds, runs the one
 *    shared handler under the key ({@link PLATFORM_DISPATCH_COORDINATE}).
 *
 * Ownership is read from the stored rows alone. An item the metadata
 * service serves with no stored row is the platform's in that test, and
 * beside a shared handler under its key it is dispatched as before: the
 * declaration a door resolves carries nothing that tells it apart from a
 * platform item of the same owner key and name.
 *
 * The store is read only when the answer can change: the environment's slot
 * holds a handler the dispatch reaches while the unqualified slot holds
 * another owner's; or the unqualified slot holds the resync's
 * handler while exactly one shared handler is held under the same key. The
 * metadata service is read only in the second case. A read that throws is the
 * metadata plane failing to answer (ADR-0110 D3): `degraded`, which the door
 * refuses rather than run a handler it cannot attribute. An engine that
 * registers no metadata store holds no environment row.
 */
export async function attributeActionHandler(
    ql: any,
    args: {
        action: any;
        objectName: string;
        candidates: string[];
        obj?: any;
        /** The metadata service's `action` items (its `loadMany`), or `undefined` when the host has none. */
        readServiceActions?: () => Promise<unknown[] | undefined>;
    },
): Promise<ActionHandlerAttribution> {
    const { action, objectName, candidates, obj, readServiceActions } = args;
    if (!dispatchesThroughHandlerRegistry(action)) return {};
    const declaredPackage = actionDeclaringPackage(action, obj);
    if (declaredPackage !== undefined && declaredPackage !== 'sys_metadata') return {};
    const name: unknown = action?.name;
    if (typeof name !== 'string' || name === '') return {};
    const top = reachedHandlerRow(ql, objectName, candidates);
    const topIsResync = top?.package === PLANE_AUTHORED_HANDLER_PACKAGE;
    if (topIsResync) {
        const shared = reachedHandlerRow(ql, objectName, candidates, { packageId: PLATFORM_DISPATCH_COORDINATE }, inSharedSlot);
        if (shared?.entry !== top.entry) return {};
    } else {
        const environmentSlotHolds = reachedHandlerRow(ql, objectName, candidates, { packageId: ENVIRONMENT_ACTION_COORDINATE }, inEnvironmentSlot) !== undefined;
        if (!environmentSlotHolds) return {};
    }
    const ownerKey = standaloneActionOwnerKey(action);
    const routedKey = isObjectLessActionKey(objectName) ? GLOBAL_ACTION_OBJECT_KEY : objectName;
    const store = environmentStoredActionNames(ql, { actionName: name, objectName });
    let environmentOwn = false;
    if (store !== undefined) {
        try {
            const stored = await store();
            // A standalone row bound to its owner key — also when the routed
            // object serves it inside its own `actions` by reference — or an
            // action a stored object row embeds.
            environmentOwn = stored.actions.has(`${ownerKey}:${name}`) || stored.embedded.has(`${routedKey}:${name}`);
        } catch (err: any) {
            if (!listingNotServed(err)) return { degraded: true, reason: err?.message ?? String(err) };
        }
    }
    if (environmentOwn) return { holder: 'environment', packageId: ENVIRONMENT_ACTION_COORDINATE };
    if (!topIsResync) return {};
    let served: unknown[] | undefined;
    try {
        served = await readServiceActions?.();
    } catch (err: any) {
        return { degraded: true, reason: err?.message ?? String(err) };
    }
    const sourced = (served ?? []).some((item: any) =>
        item && typeof item === 'object' && item.name === name && standaloneActionOwnerKey(item) === ownerKey);
    return sourced ? {} : { holder: 'platform', packageId: PLATFORM_DISPATCH_COORDINATE };
}


/** What {@link resolveRouteActionDeclaration} answers. */
export interface RouteActionDeclaration {
    action: any;
    obj: any;
    degraded?: boolean;
    reason?: string;
    /**
     * [ADR-0150 D3, #31673] The caller's package resolved the name to no one
     * declaration: every candidate named, nothing picked.
     */
    refusal?: PackageScopedRefusal;
    /**
     * [ADR-0150 D4, #31673] The package coordinate of the resolved
     * declaration, for a caller that named its package: the handler the
     * dispatch runs is that package's (`executeRegisteredAction`).
     */
    packageId?: string;
    /**
     * The owner key of the declaration the resolution picked: the object it
     * is declared on, or {@link GLOBAL_ACTION_OBJECT_KEY} for an object-less
     * one ({@link isObjectLessActionDeclaration} reads it). Set with
     * `action`; absent when no declaration was picked.
     */
    ownerKey?: string;
}

/**
 * A resolution's answer with its declaration's owner key: the key the
 * resolution already named, else the declaration's own standalone owner key
 * ({@link standaloneActionOwnerKey}), for an arm that answers a standalone item.
 */
function withDeclarationOwnerKey(declaration: RouteActionDeclaration): RouteActionDeclaration {
    if (declaration.action === undefined || declaration.action === null || declaration.ownerKey !== undefined) return declaration;
    return { ...declaration, ownerKey: standaloneActionOwnerKey(declaration.action) };
}

/**
 * [#31697] The refusal a thrown {@link PackageScopedNameRefusedError} carries —
 * also when it crossed a package boundary as another copy of the class (its
 * `409 RESOURCE_CONFLICT` code and its `refusal`) — else `undefined`.
 */
function refusalOf(err: any): PackageScopedRefusal | undefined {
    if (err instanceof PackageScopedNameRefusedError) return err.refusal;
    return err?.code === 'RESOURCE_CONFLICT' && err?.refusal?.status === 'refused' ? err.refusal as PackageScopedRefusal : undefined;
}

/** Does `ql.registry` carry the reads R's resolver needs? */
function packageScopedRegistryOf(ql: any): PackageScopedRegistry | undefined {
    const registry = ql?.registry;
    return registry
        && typeof registry.packageScopedHoldersOf === 'function'
        && typeof registry.getPackageScopedItem === 'function'
        && typeof registry.getEnvironmentScopedItem === 'function'
        && typeof registry.getAllPackages === 'function'
        && typeof registry.getPackage === 'function'
        ? registry as PackageScopedRegistry
        : undefined;
}

/**
 * [ADR-0150 D3/D4, #31673] The declaration a caller of package
 * `callerPackageId` means by `actionName` on `objectName`, resolved through R
 * ({@link resolveActionByPackage}) over the registry's `action` items.
 * `undefined` when no registry item holds the name — the object's own
 * declared actions and the metadata plane's rows are then read by the rungs
 * of {@link resolveRouteActionDeclaration}, as for any caller.
 *
 * A resolved package holder's item is read back through the protocol's
 * execution face with that package as the qualifier, so a disabled package's
 * item is withheld here exactly as the by-name read withholds it (#25308);
 * the environment's own item through the same read, unqualified. That address
 * names no object, so of a package's several actions of the name the one on
 * the route's key is taken ({@link packageActionOnRoute}).
 */
async function resolveRouteActionByPackage(deps: ActionExecutionDeps,
    requestContext: HttpProtocolContext,
    args: { ql: any; objectName: string; actionName: string; envId?: string; callerPackageId: string; obj: any },
): Promise<RouteActionDeclaration | undefined> {
    const { ql, objectName, actionName, envId, callerPackageId, obj } = args;
    const registry = packageScopedRegistryOf(ql);
    if (!registry) return undefined;
    const resolution = resolveActionByPackage<any>(registry, { objectName, actionName, callerPackageId });
    if (resolution.status === 'not-found') return undefined;
    if (resolution.status === 'refused') return { action: undefined, obj, refusal: resolution };
    const packageId = actionHolderCoordinate(resolution);
    const protocol = await deps.resolveService(requestContext, 'protocol', envId) as ExposureDeclarationRead | undefined;
    const byName = typeof protocol?.getMetaItemForExecution === 'function'
        ? protocol.getMetaItemForExecution
        : typeof protocol?.getMetaItem === 'function' ? protocol.getMetaItem : undefined;
    if (!byName) return { action: resolution.item, obj, packageId };
    let envelope: unknown;
    try {
        envelope = await byName.call(protocol, {
            type: 'action', name: actionName,
            ...(resolution.holder.kind === 'package' ? { packageId } : {}),
        });
    } catch (err: any) {
        // [#32183] A package-scoped refusal is an answer about the name, not a
        // read that failed: the declared 409, naming every candidate.
        const refusal = refusalOf(err);
        if (refusal) return { action: undefined, obj, refusal };
        return { action: undefined, obj, degraded: true, reason: err?.message ?? String(err) };
    }
    const answered: any = (envelope as { item?: unknown } | null | undefined)?.item;
    const item: any = resolution.holder.kind === 'package' ? packageActionOnRoute(ql, objectName, actionName, packageId, answered) : answered;
    const owner = item && typeof item === 'object' ? standaloneActionOwnerKey(item) : undefined;
    const declared = item !== null && typeof item === 'object' && item.name === actionName
        && (owner === objectName || isObjectLessActionKey(owner));
    return { action: declared ? item : undefined, obj, packageId };
}

/**
 * [ADR-0150 D5, #31697; epic ruling record 6729825528, letter A] The bare
 * `/actions/:object/:action` door's holder rule: the declarations the route's
 * key reaches — bound to the routed object first, the object-less ones after
 * (the order {@link resolveAddressedRouteActionDeclaration} reads, and the
 * engine reaches a handler in) — read from the SAME declarations the MCP
 * bridge and the addressed door read ({@link collectActionDeclarations} over
 * the protocol's merged listings, else the metadata service's). With two or
 * more declarations on the key, the answer is {@link pickActionHolder}'s, the
 * one MCP's bare `run_action` gives: its refusal naming every holder (two
 * packages on the key; on the object-less key, a package beside the
 * platform), or the declaration it chose, which this door then serves — never
 * the object's own by rung precedence (review 6762242732 F2). `undefined`
 * when one declaration or none is on the key: the rungs of
 * {@link resolveRouteActionDeclaration} read it as before.
 *
 * Fail closed (epic record 6762108144, review F1). A CAPABILITY that is
 * absent judges nothing — no `protocol` with a merged listing and no
 * `metadata` service with a listing (`listObjects` / `loadMany`), or a
 * merged listing that fails for want of any metadata store — its engine
 * registers no `sys_metadata` object ({@link listingNotServed}; the in-process
 * fixtures that compose a bare engine). The test is the listing's own
 * failure, never the engine's schema, so a kernel whose listing answers is
 * judged whatever its topology (contract review G3). Any other read that THROWS
 * once the capability is there is the metadata plane failing to answer
 * (ADR-0110 D3): `degraded` (503), ⛔ never the rungs, which would serve the
 * object's own declaration or the first registered while the refusal is
 * skipped. So is a store read that throws while it is needed — an owner-less
 * declaration beside another holder ({@link packagelessOriginOf}).
 */
async function bareRouteHolderRefusal(deps: ActionExecutionDeps,
    requestContext: HttpProtocolContext,
    args: { objectName: string; actionName: string; envId?: string; obj: any },
): Promise<RouteActionDeclaration | undefined> {
    const { objectName, actionName, envId, obj } = args;
    const degraded = (err: any): RouteActionDeclaration => ({ action: undefined, obj, degraded: true, reason: err?.message ?? String(err) });
    // A service that does not resolve is absent: `resolveService` swallows its
    // own resolution failures in production, and a host without the slot says
    // the same thing by throwing.
    const resolved = async (name: string): Promise<any> => {
        try {
            return await deps.resolveService(requestContext, name, envId);
        } catch {
            return undefined;
        }
    };
    const protocol = await resolved('protocol');
    const merged = typeof protocol?.getMetaItems === 'function';
    let meta: any;
    if (!merged) {
        meta = await resolved('metadata');
        if (typeof meta?.listObjects !== 'function' && typeof meta?.loadMany !== 'function') return undefined;
    }
    let decls: ActionDeclarationRow[];
    try {
        const objects = merged ? await readMergedItems(protocol, 'object', DECLARATIONS_ONLY, routedObjectNames(objectName)) : undefined;
        const actions = merged ? await readMergedItems(protocol, 'action', DECLARATIONS_ONLY, [actionName]) : undefined;
        decls = await collectActionDeclarations(deps, meta, objects, actions);
    } catch (err: any) {
        // [contract review G3] A merged listing whose engine registers no
        // metadata store at all is not served: it judges nothing, as an
        // absent capability. Any other failure is the plane failing to answer.
        if (merged && listingNotServed(err)) return undefined;
        return degraded(err);
    }
    const named = decls.filter((d) => d.action?.name === actionName);
    const bound = isObjectLessActionKey(objectName) ? [] : named.filter((d) => d.objectName === objectName);
    const hits = bound.length > 0 ? bound : named.filter((d) => isObjectLessActionKey(d.objectName));
    if (hits.length < 2) return undefined;
    try {
        const store = environmentStoredActionNames(await deps.getObjectQL(requestContext, envId).catch(() => null));
        const picked = pickActionHolder(hits, actionName, false, await packagelessOriginOf(hits, store));
        return { action: picked.action, obj, ownerKey: picked.objectName };
    } catch (err: any) {
        if (err instanceof PackageScopedNameRefusedError) return { action: undefined, obj, refusal: err.refusal };
        return degraded(err);
    }
}

/**
 * [#31697, contract review G3] Is a merged listing's failure the one that says
 * the listing is not served at all: the protocol's engine registers no
 * `sys_metadata` object (`OBJECT_NOT_FOUND` naming it, anywhere in the
 * `cause` chain) — a bare engine with no metadata store behind it? Asked of
 * the listing's own failure, not of the engine's schema: a kernel that serves
 * the listing judges two holders whatever its topology (an `environmentId`
 * kernel included), and only a listing that cannot be read for want of a
 * store judges nothing.
 */
function listingNotServed(err: unknown): boolean {
    for (let at: any = err, depth = 0; at && depth < 8; at = at.cause, depth++) {
        if (at.code === 'OBJECT_NOT_FOUND' && String(at.message ?? '').includes('sys_metadata')) return true;
    }
    return false;
}

/**
 * Resolve the DECLARATION behind a `<object>/<action>` route pair — the
 * single source the REST `/actions` route reads for the ADR-0066 D4
 * permission gate, the ADR-0104 param contract, and (since #3915) the action
 * TYPE it must dispatch on.
 *
 * Three sources, in the same precedence the execution layer uses:
 *  1. the object's own `actions[]` (bundle/artifact objects + authored object
 *     rows) — object-embedded wins, mirroring `collectActionDeclarations`;
 *  2. the ObjectQL registry's standalone `action` items — `defineAction`
 *     artifacts and rehydrated authored rows, which never appear inside any
 *     object definition;
 *  3. the metadata service's standalone `action` rows — the env-scoped
 *     kernels where the registry carries no copy.
 *
 * [#25308] On a host whose `protocol` slot has a by-name read, sources 2 and 3
 * are that read instead: the protocol's merged `action` item, which withholds
 * a disabled package's. The two copies are read only where no such read
 * exists (structural absence, answered as before).
 *
 * Sources 2 and 3 are what the route was missing: a Studio-authored or
 * standalone `defineAction` declaration was invisible here, so its declared
 * `type` (and its `requiredPermissions`) were never read on the REST path
 * even though the MCP path honoured both. A standalone declaration is
 * accepted only when it belongs to the routed object or is object-less — the
 * same key rotation {@link actionHandlerObjectKeys} performs for the handler
 * lookup.
 */
export async function resolveRouteActionDeclaration(deps: ActionExecutionDeps,
    requestContext: HttpProtocolContext,
    args: Parameters<typeof resolveRouteActionDeclarationOnRungs>[2],
): Promise<RouteActionDeclaration> {
    return withDeclarationOwnerKey(await resolveRouteActionDeclarationOnRungs(deps, requestContext, args));
}

/** {@link resolveRouteActionDeclaration}'s rungs, before the owner key is stamped on a standalone answer. */
async function resolveRouteActionDeclarationOnRungs(deps: ActionExecutionDeps,
    requestContext: HttpProtocolContext,
    args: {
        ql: any; objectName: string; actionName: string; envId?: string;
        /**
         * [ADR-0150 D3/D4, #31673] The package the caller belongs to — an app's
         * navigation, a qualified address. Given, the declaration is the one
         * {@link resolveActionByPackage} resolves for that package; omitted,
         * the call names no package and resolves as it always has.
         */
        callerPackageId?: string;
    },
): Promise<RouteActionDeclaration> {
    const { ql, objectName, actionName, envId, callerPackageId } = args;

    let obj: any;
    try {
        obj =
            (typeof ql?.getSchema === 'function' ? ql.getSchema(objectName) : undefined) ??
            ql?.registry?.getObject?.(objectName);
    } catch {
        obj = undefined; // schema unresolved → handler-only action
    }

    // [ADR-0150 D3/D4, #31673] A caller that names its package resolves the
    // bare name by the ONE rule — its own package's declaration on this object
    // (else object-less), else the unique holder in its declared closure, else
    // a refusal naming every candidate — through R's resolver, never by the
    // first match the rungs below take.
    if (typeof callerPackageId === 'string' && callerPackageId !== '') {
        const byPackage = await resolveRouteActionByPackage(deps, requestContext, {
            ql, objectName, actionName, envId, callerPackageId, obj,
        });
        if (byPackage !== undefined) return byPackage;
    } else {
        // [ADR-0150 D5, #31697; epic ruling record 6729825528, letter A] A call
        // that names no package, on a name two declarations hold on this
        // route's key, answers what MCP's bare call answers — a refusal naming
        // the holders, or the holder the rule chose — never the object's own
        // by precedence.
        const judged = await bareRouteHolderRefusal(deps, requestContext, { objectName, actionName, envId, obj });
        if (judged !== undefined) return judged;
    }
    const embedded = Array.isArray(obj?.actions)
        ? obj.actions.find((a: any) => a?.name === actionName)
        : undefined;
    if (embedded) return { action: embedded, obj, ownerKey: objectName };

    const ownsRoute = (action: any): boolean => {
        const owner = standaloneActionObjectName(deps, action);
        return owner === objectName || isObjectLessActionKey(owner);
    };

    // [#25308] The standalone declaration is the protocol's by-name action
    // read, in {@link readExposureDeclaration}'s shape: the execution face
    // where the protocol has one, the item under its own name or nothing. That
    // read withholds a disabled package's item (it answers it as absent, as
    // `GET /api/v1/meta/action/NAME` does), so such an action resolves to no
    // declaration and the caller's "no declaration" answer is the one a name
    // nothing declares gets. ⛔ The registry and metadata-service copies below
    // are not consulted when the read exists: both keep a disabled package's
    // item, and the package question is the protocol's alone. A read that
    // throws is the metadata plane failing to answer (ADR-0110 D3), never a
    // cue to fall back to a copy that would run that item during the outage.
    const protocol = await deps.resolveService(requestContext, 'protocol', envId) as ExposureDeclarationRead | undefined;
    const byName = typeof protocol?.getMetaItemForExecution === 'function'
        ? protocol.getMetaItemForExecution
        : typeof protocol?.getMetaItem === 'function' ? protocol.getMetaItem : undefined;
    if (byName) {
        let envelope: unknown;
        try {
            envelope = await byName.call(protocol, { type: 'action', name: actionName });
        } catch (err: any) {
            // [#31697, review 6762242732 F4] The read's own refusal of a name
            // two holders hold is that refusal, naming them — never an outage.
            const refusal = refusalOf(err);
            if (refusal !== undefined) {
                // [ADR-0150 D3, #32244] …unless this route's key tells them
                // apart: the bare read refuses a name two packages hold on
                // ANY object key, and this route is one object's.
                return routeOwnerOfRefusedRead(refusal, {
                    ql, obj, actionName, ownsRoute, objectName,
                    readAt: (packageId) => byName.call(protocol, { type: 'action', name: actionName, packageId }),
                    // [#32751] …and when no holder owns it, the environment's own.
                    readEnvironment: () => environmentOwnerOfUnheldRoute({ ql, objectName, actionName, obj }),
                });
            }
            return { action: undefined, obj, degraded: true, reason: err?.message ?? String(err) };
        }
        // [#32989, #32996] The bare read cannot see the object: where the name
        // has a package-less item or a disabled package beside a package
        // holder, its answer depends on who else holds the name. The route's
        // answer is who holds the name on the route.
        const census = await routeHolderCensus({
            ql, objectName, actionName, obj, ownsRoute,
            readAt: (packageId) => byName.call(protocol, { type: 'action', name: actionName, packageId }),
        });
        if (census !== undefined) return census;
        const item: any = (envelope as { item?: unknown } | null | undefined)?.item;
        // [ADR-0150 D4] The bare read names no object, so of the name's
        // package-less actions — one per owner key — it answers one, and of
        // one package's actions of the name too: the route's is the one on
        // its own key, bound first, then object-less.
        const onRoute = packagelessActionOnRouteBeside(ql, objectName, actionName, item)
            ?? packageActionOnRoute(ql, objectName, actionName, undefined, item);
        if (onRoute !== item) return { action: onRoute, obj };
        const declared = item !== null && typeof item === 'object' && item.name === actionName && ownsRoute(item);
        return { action: declared ? item : undefined, obj };
    }

    try {
        const fromRegistry: any = ql?.registry?.getItem?.('action', actionName);
        const onRoute = packagelessActionOnRouteBeside(ql, objectName, actionName, fromRegistry);
        if (onRoute !== undefined) return { action: onRoute, obj };
        const resolved = pairedActionOfRoute(ql, objectName, actionName, fromRegistry);
        if (resolved !== undefined) return { ...resolved, obj };
        // [ADR-0150 D4] An action of a disabled package that ships the name on
        // two keys declares no route: it may be the other one's.
        if (fromRegistry && ownsRoute(fromRegistry) && !ofDisabledPairedPackage(ql, actionName, fromRegistry)) return { action: fromRegistry, obj };
    } catch {
        /* registry without an item lookup → fall through to the metadata service */
    }

    // [ADR-0110 D3] A miss and an OUTAGE are different facts. `load` answers
    // `null` for both — a loader that throws is warn-logged and skipped — so
    // reading its `null` as "no declaration, hence no gate to enforce" lets an
    // unreachable metadata plane silently ungate every action it can't see.
    // `loadDiagnosed` reports whether the answer is trustworthy; a service
    // that predates it (or a test double) simply reports nothing degraded.
    let degraded = false;
    let reason: string | undefined;
    try {
        // [#4127 FINDING, batch 5]
        // `metadata` IS contracted, so this `any` is not legitimate — but
        // `loadDiagnosed` is not on IMetadataService, though MetadataManager
        // implements it. Same shape as every gap this line of work has found:
        // call site and implementation agree, the contract is what nobody wrote.
        // Recorded rather than fixed here — adding it changes a public contract
        // and belongs in the batch that adds the four undeclared auth members.
        // [#4127 batch 4] `loadDiagnosed` is on IMetadataService now, so this
        // reads the contract instead of guessing at it.
        const meta = await deps.resolveService(requestContext, 'metadata', envId);
        // [ADR-0150 D4] A stored body names no package, so where a disabled
        // package ships the name on two keys it may be a customization of
        // either: it declares no route. That refuses the environment's own
        // action of the name too, on any object, where the registry does not
        // hold it; one that the registry holds was answered above.
        const declaresRoute = (action: any): boolean => ownsRoute(action) && !disabledPackageShipsOnTwoKeys(ql, actionName);
        if (meta && typeof meta.loadDiagnosed === 'function') {
            const diag: any = await meta.loadDiagnosed('action', actionName);
            if (diag?.data && declaresRoute(diag.data)) return { action: diag.data, obj };
            if (diag?.degraded) {
                degraded = true;
                reason = Array.isArray(diag.errors) && diag.errors.length > 0
                    ? diag.errors.join('; ')
                    : 'the metadata plane reported a loader failure';
            }
        } else {
            const fromMeta: any = await meta?.load?.('action', actionName);
            if (fromMeta && declaresRoute(fromMeta)) return { action: fromMeta, obj };
        }
    } catch (err: any) {
        // `resolveService` swallows its own resolution failures, so reaching
        // here means the metadata service itself threw while answering.
        degraded = true;
        reason = err?.message ?? String(err);
    }

    return { action: undefined, obj, degraded, reason };
}

/**
 * [ADR-0150 D3, #32244] The declaration a route names when the protocol's bare
 * by-name read refused its action name. That read cannot see the object, so it
 * refuses a name two packages hold on any object key: A's `notify` on X beside
 * B's `notify` on Y. The route can see the object. Each package candidate is
 * read at its own address (`?package=`, which the disabled-package face
 * withholds as the bare read does; of its several actions of the name the one
 * on this route's key, {@link packageActionOnRoute}) and the route takes the
 * one declaration that owns it, the object's own first and then an object-less
 * one, the order the router reaches a handler in. `bareRouteHolderRefusal` has already found
 * fewer than two holders on this route's key, so the call is not ambiguous.
 *
 * The refusal stands when a candidate is not a package (the platform's or the
 * environment's item has no address of its own) or two candidates own the
 * route on one rung. No candidate owning the route is the environment's own
 * declaration when it has one there ({@link environmentOwnerOfUnheldRoute}),
 * never read at a holder's address (#32751), else no declaration, as when the
 * bare read served another object's action. A candidate its own address
 * says it does not hold (`not-held-by-qualifier`) owns nothing, so another
 * candidate that owns the route answers; with none, the bare read's refusal
 * stands, since the unread candidate may own it. Any other refusal of a
 * candidate's own address leaves its action unknown, so the bare read's
 * refusal stands whatever the others answer. A candidate read that throws
 * anything else is an outage, as the bare read's throw would be.
 */
async function routeOwnerOfRefusedRead(
    refusal: PackageScopedRefusal,
    args: {
        ql: any;
        obj: any;
        actionName: string;
        objectName: string;
        ownsRoute: (action: any) => boolean;
        readAt: (packageId: string) => Promise<unknown>;
        /** [#32751] The route's declaration when no candidate owns it ({@link environmentOwnerOfUnheldRoute}). */
        readEnvironment: () => Promise<RouteActionDeclaration>;
    },
): Promise<RouteActionDeclaration> {
    const { ql, obj, actionName, objectName, ownsRoute, readAt, readEnvironment } = args;
    if (refusal.candidates.length < 2 || refusal.candidates.some((c) => c.kind !== 'package')) {
        return { action: undefined, obj, refusal };
    }
    const owners: any[] = [];
    let unread = false;
    for (const candidate of refusal.candidates) {
        if (candidate.kind !== 'package') continue;
        let envelope: unknown;
        try {
            envelope = await readAt(candidate.packageId);
        } catch (err: any) {
            // [review 6781770671 S1] A candidate its own address says it does
            // not hold (`not-held-by-qualifier`: the store holds a package's
            // item the registry does not, so `?package=` names another holder)
            // owns nothing here. Its refusal is about a package the caller
            // never named, never this route's answer.
            // [epic red-line read 6784464520 R1] Any other refusal says the
            // candidate's own address cannot be told: its action is unknown
            // and may own this route beside another candidate's, so serving
            // the other would pick. The bare read's refusal stands.
            const refused = refusalOf(err);
            if (refused !== undefined) {
                if (refused.reason !== 'not-held-by-qualifier') return { action: undefined, obj, refusal };
                unread = true;
                continue;
            }
            return { action: undefined, obj, degraded: true, reason: err?.message ?? String(err) };
        }
        const item: any = packageActionOnRoute(ql, objectName, actionName, candidate.packageId, (envelope as { item?: unknown } | null | undefined)?.item);
        if (item !== undefined && item !== null && typeof item === 'object' && item.name === actionName && ownsRoute(item)) owners.push(item);
    }
    const bound = owners.filter((item) => !isObjectLessActionKey(standaloneActionOwnerKey(item)) && standaloneActionOwnerKey(item) === objectName);
    const rung = bound.length > 0 ? bound : owners.filter((item) => isObjectLessActionKey(standaloneActionOwnerKey(item)));
    if (rung.length === 1) return { action: rung[0], obj };
    // A candidate that could not be read may own the route: with no other
    // owner, the bare read's refusal stands rather than "no declaration".
    if (rung.length === 0) return unread ? { action: undefined, obj, refusal } : readEnvironment();
    return { action: undefined, obj, refusal };
}

/**
 * [#32751, #32996] Who holds `actionName` on the route of `objectName`, read
 * from the registry's listing of every holder (`includeDisabledPackages`) and
 * the environment's own store: each item that owns the route — bound to the
 * routed object, or object-less, the two rungs the router reaches a handler
 * on, bound first — filed under its holder:
 *
 *  - `served` — an enabled package's item;
 *  - `disabled` — a disabled package's item. The protocol's reads withhold
 *    it, so they cannot tell that a disabled package still binds the route;
 *    this listing can;
 *  - `environment` — a package-less item whose row the environment's store
 *    holds bound to no package ({@link environmentStoredActionNames}, the test
 *    {@link packagelessOriginOf} applies): the row's source, never a byte of
 *    the definition;
 *  - `platform` — any other package-less item (host code or a plugin).
 *
 * The registry keeps ONE package-less item per name: a platform item and the
 * environment's own replace each other there, the later registration staying
 * (the registry's rule, not this reader's). So a rung never holds both, and
 * the environment's item bound to the routed object and its object-less one
 * are never both listed: "bound before object-less" among the environment's
 * own items is not observable today.
 *
 * `undefined` when the host cannot answer: a registry with no listing of
 * every holder, or an engine with no store to read (no `find`). Every
 * package-less item is `platform` when the engine registers no metadata store
 * at all ({@link listingNotServed}). Any other store read that throws is the
 * plane failing to answer (ADR-0110 D3): `degraded`, never "no row". The store
 * is read only when a package-less item owns the route.
 */
interface RouteHolders { served: any[]; disabled: any[]; environment: any[]; platform: any[] }
type RouteHolderReading =
    | { degraded: true; reason: string }
    | {
        degraded?: undefined;
        /** Every holder's item of the name, on any key. */
        named: any[];
        /** Is this item's package disabled? */
        isDisabled: (item: any) => boolean;
        /** The holders that own the route, both rungs. */
        owners: RouteHolders;
        /** The rung the router reaches first: bound to the routed object, else object-less. */
        rung: RouteHolders;
        /** [ADR-0150 D4] Is {@link rung} the bound one (some holder's item is bound to the routed object)? */
        boundRung: boolean;
    };

/** [ADR-0150 D4] Is a registry item a package's (`_packageId`), not package-less? */
function packagedItem(item: any): boolean {
    return typeof item?._packageId === 'string' && item._packageId !== '';
}

/** [ADR-0150 D4] Is an item package-less: no package stamp, or the stored-row sentinel? */
function packagelessItem(item: any): boolean {
    return !packagedItem(item) || item._packageId === 'sys_metadata';
}

/**
 * [ADR-0150 D4] The package-less action of `actionName` that answers the route
 * of `objectName`, when the read the route took (`answered`) is a package-less
 * action of ANOTHER owner key. An action is identified by `(owner, owning
 * object, name)`, and the registry keeps the name's package-less actions one
 * per owner key (the platform's bound to `lead` beside the environment's
 * object-less one), while a read that names no object answers only one of
 * them. Binding first, then owner: the route's is the package-less action
 * bound to the routed object, else the object-less one — the order the
 * engine reaches a handler in ({@link actionHandlerObjectKeys}), so the
 * declaration the route judges and the handler it runs are one item's.
 *
 * `undefined` — the read's answer stands — when the answer is no
 * package-less action, already the one on the route's key, or the host's
 * registry cannot list the name's items; and when no package-less action is
 * on the route's key.
 */
function packagelessActionOnRouteBeside(ql: any, objectName: string, actionName: string, answered: any): any | undefined {
    if (answered === null || typeof answered !== 'object' || answered.name !== actionName || !packagelessItem(answered)) return undefined;
    const registry: any = ql?.registry;
    if (typeof registry?.listItems !== 'function') return undefined;
    let packageless: any[];
    try {
        packageless = (registry.listItems('action', undefined, { includeDisabledPackages: true }) ?? [])
            .filter((item: any) => item?.name === actionName && packagelessItem(item));
    } catch {
        return undefined;
    }
    const bound = isObjectLessActionKey(objectName) ? [] : packageless.filter((item) => standaloneActionOwnerKey(item) === objectName);
    const rung = bound.length > 0 ? bound : packageless.filter((item) => isObjectLessActionKey(standaloneActionOwnerKey(item)));
    if (rung.length !== 1) return undefined;
    const ownerKey = (item: any) => (isObjectLessActionKey(standaloneActionOwnerKey(item)) ? GLOBAL_ACTION_OBJECT_KEY : standaloneActionOwnerKey(item));
    return ownerKey(rung[0]) === ownerKey(answered) ? undefined : rung[0];
}

/**
 * [ADR-0150 D4] The action package `packageId` (omitted: the answered item's
 * own) serves on the route of `objectName`, when a read that names no object
 * answered `answered` for it. A package may ship the name on two objects, or
 * on an object and on none, and such a read answers one of them. The route's
 * is the one on its own key: bound to the routed object first, else
 * object-less, the order the router reaches a handler in, so the declaration
 * the route judges and the handler it runs are one item's.
 *
 * `answered` stands when it is no package's action, when the package ships the
 * name on one key, when it is the one on the route's key already, and when the
 * package has none there (the arm that asked then finds that `answered` does
 * not own the route). Otherwise the answer is the package's action on that key
 * as the registry serves it, a customization over it included; `undefined`
 * when that one cannot be told or is withheld: no declaration, never the
 * other action's.
 */
function packageActionOnRoute(ql: any, objectName: string, actionName: string, packageId: string | undefined, answered: any): any {
    if (answered === null || typeof answered !== 'object' || answered.name !== actionName) return answered;
    const holder = packageId ?? (packagedItem(answered) ? answered._packageId as string : undefined);
    const registry = packageScopedRegistryOf(ql);
    const own: any[] = (holder !== undefined && (registry as any)?.getPackageOwnActions?.(actionName, holder)) || [];
    if (own.length < 2) return answered;
    const keyOf = (item: any): string => {
        const key = standaloneActionOwnerKey(item);
        return isObjectLessActionKey(key) ? GLOBAL_ACTION_OBJECT_KEY : key;
    };
    const routeKey = [objectName, GLOBAL_ACTION_OBJECT_KEY].find((key) => own.some((item) => keyOf(item) === key));
    if (routeKey === undefined || routeKey === keyOf(answered)) return answered;
    const resolution = resolveActionByPackage<any>(registry!, { objectName: routeKey, actionName, callerPackageId: holder });
    if (resolution.status !== 'resolved' || resolution.holder.kind !== 'package' || resolution.holder.packageId !== holder) return undefined;
    return (registry as any).isActionWithheldByDisabledPackage?.(resolution.item) === true ? undefined : resolution.item;
}

/**
 * [ADR-0150 D4] A host with no protocol reads the route's declaration from the
 * registry, whose by-name read sees no object. When a package ships the name on
 * more than one key, that read may answer another of its actions, or another
 * holder's, so the route's is resolved on its own key by the one rule
 * ({@link resolveActionByPackage}): the action it finds, or its refusal naming
 * the holders. The rule leaves a disabled package out, so when the by-name read
 * `answered` such a package's action, the route's is another holder's or none.
 * `undefined`, so the by-name read answers as before, when no package ships the
 * name on two keys, and when nothing is on the route's key.
 */
function pairedActionOfRoute(ql: any, objectName: string, actionName: string, answered: any): Pick<RouteActionDeclaration, 'action' | 'refusal'> | undefined {
    const registry = packageScopedRegistryOf(ql);
    const paired = registry !== undefined && (ofDisabledPairedPackage(ql, actionName, answered)
        || registry.packageScopedHoldersOf('action', actionName).some((packageId) => shipsOnTwoKeys(registry, actionName, packageId)));
    if (!paired) return undefined;
    const resolution = resolveActionByPackage<any>(registry!, { objectName, actionName });
    if (resolution.status === 'not-found') return undefined;
    return resolution.status === 'refused' ? { action: undefined, refusal: resolution } : { action: resolution.item };
}

/** Whether `packageId` itself ships the action name on more than one key. */
function shipsOnTwoKeys(registry: any, actionName: string, packageId: string): boolean {
    return (registry?.getPackageOwnActions?.(actionName, packageId) ?? []).length > 1;
}

/**
 * Whether `action`, as the registry answers it, is of a disabled package that
 * ships the name on more than one key: its own action, or a customization of
 * one of them, which the registry holds with that package's id.
 */
function ofDisabledPairedPackage(ql: any, actionName: string, action: any): boolean {
    const registry: any = packageScopedRegistryOf(ql);
    return packagedItem(action) && registry?.isPackageDisabled?.(action._packageId) === true
        && shipsOnTwoKeys(registry, actionName, action._packageId);
}

/** Whether any disabled package ships the action name on more than one key. */
function disabledPackageShipsOnTwoKeys(ql: any, actionName: string): boolean {
    const registry: any = packageScopedRegistryOf(ql);
    return (registry?.packageScopedHoldersOf('action', actionName, undefined, { includeDisabledPackages: true }) ?? [])
        .some((packageId: string) => registry.isPackageDisabled?.(packageId) === true && shipsOnTwoKeys(registry, actionName, packageId));
}

async function readRouteHolders(
    args: { ql: any; objectName: string; actionName: string },
    /**
     * Asked of the listing BEFORE the store is read: `false` answers
     * `undefined` with no store read, so a caller that can only answer some
     * compositions never pays the store's scans (or its outage) on the others.
     */
    admit: (named: readonly any[], isDisabled: (item: any) => boolean) => boolean = () => true,
): Promise<RouteHolderReading | undefined> {
    const { ql, objectName, actionName } = args;
    const registry: any = ql?.registry;
    if (typeof registry?.listItems !== 'function') return undefined;
    let named: any[];
    try {
        named = (registry.listItems('action', undefined, { includeDisabledPackages: true }) ?? [])
            .filter((item: any) => item?.name === actionName);
    } catch {
        return undefined;
    }
    const isDisabled = (item: any): boolean => packagedItem(item)
        && typeof registry.isPackageDisabled === 'function' && registry.isPackageDisabled(item._packageId) === true;
    if (!admit(named, isDisabled)) return undefined;
    const store = environmentStoredActionNames(ql);
    if (store === undefined) return undefined;
    const isBound = (item: any): boolean =>
        !isObjectLessActionKey(objectName) && standaloneActionOwnerKey(item) === objectName;
    const isObjectLess = (item: any): boolean => isObjectLessActionKey(standaloneActionOwnerKey(item));
    const ownerItems = named.filter((item) => isBound(item) || isObjectLess(item));
    let stored: ReadonlySet<string> = new Set<string>();
    if (ownerItems.some((item) => !packagedItem(item))) {
        try {
            stored = (await store()).actions;
        } catch (err: any) {
            // An engine that registers no metadata store has no environment
            // row: nothing here is the environment's.
            if (!listingNotServed(err)) return { degraded: true, reason: err?.message ?? String(err) };
        }
    }
    const file = (items: any[]): RouteHolders => {
        const holders: RouteHolders = { served: [], disabled: [], environment: [], platform: [] };
        for (const item of items) {
            if (packagedItem(item)) (isDisabled(item) ? holders.disabled : holders.served).push(item);
            else if (stored.has(`${standaloneActionOwnerKey(item)}:${actionName}`)) holders.environment.push(item);
            else holders.platform.push(item);
        }
        return holders;
    };
    const bound = ownerItems.filter(isBound);
    return {
        named,
        isDisabled,
        owners: file(ownerItems),
        rung: file(bound.length > 0 ? bound : ownerItems.filter(isObjectLess)),
        boundRung: bound.length > 0,
    };
}

/**
 * [#32751] The declaration of a route no holder of a refused name owns
 * ({@link routeOwnerOfRefusedRead}): the environment's own item on the route's
 * first rung ({@link readRouteHolders}). Never read at a holder's exact
 * address, and never served as a holder's: the answer carries no package, so
 * the dispatch is unqualified, as the bare call's always was. A package-less
 * item with no row in the environment's store is the platform's and is not
 * served here. The protocol's reads cannot answer this: beside two package
 * holders its bare read refuses the name, and its merged listing folds the
 * package-less item into the holders' slots as their stand-in.
 *
 * Only when no package's action owns the route, a DISABLED package's
 * included. This is main's own answer, kept: with only the environment's item
 * and a disabled package's action on the route — bound to the routed object
 * or object-less — the route answers no declaration, never the environment's
 * item ({@link routeHolderCensus} gives that answer whatever other holders the
 * name has). So does a route on a host whose registry cannot list every
 * holder or whose engine has no store to read.
 */
async function environmentOwnerOfUnheldRoute(
    args: { ql: any; objectName: string; actionName: string; obj: any },
): Promise<RouteActionDeclaration> {
    const { obj } = args;
    const none: RouteActionDeclaration = { action: undefined, obj };
    const reading = await readRouteHolders(args);
    if (reading === undefined) return none;
    if (reading.degraded) return { action: undefined, obj, degraded: true, reason: reading.reason };
    if (reading.owners.served.length > 0 || reading.owners.disabled.length > 0) return none;
    return reading.rung.environment.length === 1 ? { action: reading.rung.environment[0], obj } : none;
}

/**
 * [ADR-0150 D4] The platform's item bound to the routed object, when it is
 * the only item on the route's bound rung: binding first, then owner, so it
 * answers that route whatever package-less action of another key the name
 * has (the environment's object-less one included), and the declaration the
 * route judges is the item whose handler the engine reaches first there.
 * `undefined` on the object-less rung, and beside any other item on the
 * bound one: those compositions keep their answers.
 */
function platformItemOnBoundRung(reading: Extract<RouteHolderReading, { degraded?: undefined }>): any | undefined {
    const { rung, boundRung } = reading;
    if (!boundRung || rung.platform.length !== 1) return undefined;
    return rung.served.length === 0 && rung.disabled.length === 0 && rung.environment.length === 0 ? rung.platform[0] : undefined;
}

/**
 * [#32989, #32996] The bare route's declaration when the name has a package
 * holder beside a package-less item or a disabled package: the compositions
 * where the protocol's bare by-name read, which cannot see the routed object,
 * answers by who ELSE holds the name. Beside one package it answers the
 * environment's item wherever that item is bound, so a served holder's own
 * route read the environment's item on another object and answered no
 * declaration; beside a disabled package its answer moves with registration
 * order; and it stamps the package-less item with a holder's package. The
 * route decides from who holds the name ON THE ROUTE ({@link readRouteHolders}),
 * in this order:
 *
 *  1. no served package's action owns the route and a disabled package's
 *     does: no declaration, whatever other holders the name has (main's own
 *     answer beside the environment's item, {@link environmentOwnerOfUnheldRoute});
 *  2. the environment's own item on the route's first rung: that item, with
 *     no package (ADR-0150 D3: the environment's own declaration answers
 *     first on one owner key);
 *  3. exactly one served package on the route's first rung, and no platform
 *     item there: that package's own declaration, read at its exact address
 *     (`packageId`, the protocol's execution face, which the disabled-package
 *     face governs as the bare read's does; of its several actions of the name
 *     the one on the route's key, {@link packageActionOnRoute}, else no
 *     declaration) and served with no package, so the
 *     dispatch is unqualified, as the bare call's always was. A disabled
 *     co-holder, and the environment's or the platform's item on another
 *     object, do not change it. A refusal of that address leaves the bare
 *     read's answer; any other throw is an outage (ADR-0110 D3).
 *
 * `undefined`, so the bare read answers as before, for every other
 * composition: no package holder; nothing package-less and nothing disabled;
 * a platform item on the first rung; two served packages there; and a host
 * {@link readRouteHolders} cannot read.
 */
async function routeHolderCensus(
    args: {
        ql: any; objectName: string; actionName: string; obj: any;
        ownsRoute: (action: any) => boolean;
        readAt: (packageId: string) => Promise<unknown>;
    },
): Promise<RouteActionDeclaration | undefined> {
    const { ql, objectName, obj, actionName, ownsRoute, readAt } = args;
    // [review 6879733874 M1] The composition is judged on the listing alone,
    // before the store is read: a name with no package holder, or with
    // nothing package-less and nothing disabled beside its packages — the
    // one-holder case among them — never reads the store, so it never pays
    // its scans nor answers `degraded` when the store is down.
    const reading = await readRouteHolders(args, (named, isDisabled) =>
        named.some(packagedItem) && (named.some((item) => !packagedItem(item)) || named.some(isDisabled)));
    if (reading === undefined) return undefined;
    if (reading.degraded) return { action: undefined, obj, degraded: true, reason: reading.reason };
    const { owners, rung } = reading;
    if (owners.served.length === 0 && owners.disabled.length > 0) return { action: undefined, obj };
    if (rung.environment.length === 1) return { action: rung.environment[0], obj };
    // [ADR-0150 D4] …the platform's item bound to the routed object, alone on
    // that rung: the route's own key, binding first, then owner.
    const platform = platformItemOnBoundRung(reading);
    if (platform !== undefined) return { action: platform, obj };
    if (rung.served.length !== 1 || rung.platform.length > 0) return undefined;
    const packageId: string = rung.served[0]._packageId;
    let envelope: unknown;
    try {
        envelope = await readAt(packageId);
    } catch (err: any) {
        if (refusalOf(err) !== undefined) return undefined;
        return { action: undefined, obj, degraded: true, reason: err?.message ?? String(err) };
    }
    const answered: any = (envelope as { item?: unknown } | null | undefined)?.item;
    const item: any = packageActionOnRoute(ql, objectName, actionName, packageId, answered);
    if (item === undefined && answered !== undefined) return { action: undefined, obj };
    return item !== null && typeof item === 'object' && item.name === actionName && ownsRoute(item)
        ? { action: item, obj }
        : undefined;
}

/**
 * [#32988] The environment's own item at its exact address
 * `/actions/_env/:object/:action` when the merged listing does not list it:
 * beside a package holder of the name that listing folds the package-less
 * item into a stand-in for the holder, so the address found nothing and
 * answered `404`. Read from who holds the name on the route
 * ({@link readRouteHolders}): the environment's own item on the route's first
 * rung, bound to the routed object first and object-less after, whatever the
 * other holders. Never a package's item and never the platform's (no row in
 * the environment's store), and never served as a holder's: no package.
 * `undefined` when the environment holds none there or the host cannot tell,
 * so the address's `404` stands.
 */
async function environmentItemAtOwnAddress(
    args: { ql: any; objectName: string; actionName: string; obj: any },
): Promise<RouteActionDeclaration | undefined> {
    const reading = await readRouteHolders(args);
    if (reading === undefined) return undefined;
    if (reading.degraded) return { action: undefined, obj: args.obj, degraded: true, reason: reading.reason };
    return reading.rung.environment.length === 1 ? { action: reading.rung.environment[0], obj: args.obj } : undefined;
}

/**
 * [commit e783e163d, #25120] One type's merged listing, as `GET /api/v1/meta/TYPE`
 * reads it — or `undefined` when this host has no merged read to offer.
 *
 * The one place this package unwraps `getMetaItems`, shared by the MCP
 * bridge's skill, object and action reads (`domains/mcp.ts`) and the REST
 * `/actions` door's addressed call ({@link resolveAddressedRouteActionDeclaration}),
 * so they cannot disagree about which answers they accept. Its three outcomes
 * are the ones `readMergedSkillRows` (`domains/mcp.ts`) documents: `undefined` is STRUCTURAL absence (no
 * protocol in the slot, or one without the list verb), and the caller answers
 * from the metadata service exactly as before; a throw travels to the caller,
 * ⛔ never a fallback to the un-merged read.
 *
 * [#45509] `options`: {@link DECLARATIONS_ONLY}, for a reader that judges the
 * listed declarations and serves none of the listing. [#46003] `names`: the
 * items of those names alone, as the listing's own `names` filter keeps them.
 */
export async function readMergedItems(
    protocol: MergedListRead | undefined | null,
    type: 'skill' | 'object' | 'action' | 'dataset' | 'ai_context',
    options?: DeclarationListingOptions,
    names?: readonly string[],
): Promise<unknown[] | undefined> {
    if (!protocol || typeof protocol.getMetaItems !== 'function') return undefined;
    const request = names === undefined ? { type } : { type, names: [...names] };
    const answer = await (options === undefined ? protocol.getMetaItems(request) : protocol.getMetaItems(request, options));
    // The declared `GetMetaItemsResponse` is `{ type, items }`, and the two
    // other `getMetaItems` consumers in this package read `res.items` the same
    // way. The bare-array arm matches what `packages/mcp` accepts for the stdio
    // half of this same read: the slot is filled by name from a host-owned
    // registry, and the two surfaces answering one question must not disagree
    // about the shape they accept.
    return Array.isArray(answer)
        ? (answer as unknown[])
        : Array.isArray(answer?.items)
            ? answer.items
            : [];
}

/**
 * [ADR-0150 D5, child G1] Resolve the declaration behind an ADDRESSED
 * `/actions` route — `/actions/:ns/:object/:action` or
 * `/actions/_env/:object/:action` — through the same resolution the MCP
 * `run_action` bridge's qualified call reads ({@link resolveActionByName}
 * with its qualifier), over the same declarations: the protocol's merged
 * object and action listings, which withhold a disabled package's
 * (#25139, #25297), or the metadata service's on a host with none.
 *
 * Answers like {@link resolveRouteActionDeclaration}: the declaration and the
 * holder's package coordinate; a `refusal` naming every holder (a shareable
 * namespace's co-owners, ADR-0150 D2); `degraded` when the metadata plane
 * could not answer (ADR-0110 D3). A namespace no installed package has, and a
 * name its holder does not declare, are thrown `404` by name.
 */
export async function resolveAddressedRouteActionDeclaration(deps: ActionExecutionDeps,
    requestContext: HttpProtocolContext,
    args: { ql: any; objectName: string; actionName: string; envId?: string; qualifier: ActionAddressQualifier },
): Promise<RouteActionDeclaration> {
    const { ql, objectName, actionName, envId, qualifier } = args;
    let obj: any;
    try {
        obj =
            (typeof ql?.getSchema === 'function' ? ql.getSchema(objectName) : undefined) ??
            ql?.registry?.getObject?.(objectName);
    } catch {
        obj = undefined; // schema unresolved → handler-only action
    }
    try {
        const protocol = await deps.resolveService(requestContext, 'protocol', envId);
        const objects = await readMergedItems(protocol, 'object', DECLARATIONS_ONLY, routedObjectNames(objectName));
        const actions = await readMergedItems(protocol, 'action', DECLARATIONS_ONLY, [actionName]);
        const meta = objects !== undefined && actions !== undefined
            ? undefined
            : await deps.resolveService(requestContext, 'metadata', envId);
        const resolved = await resolveActionByName(deps, meta, actionName, objectName, objects, actions, qualifier);
        if (!resolved) return { action: undefined, obj };
        // [ADR-0150 D4] Binding first, then owner: the environment's
        // object-less item does not reach a route another package-less
        // action of its name is bound to — that route's key is the other
        // item's, and so is the handler the dispatch reaches there.
        if ('environment' in qualifier && packagelessActionOnRouteBeside(ql, objectName, actionName, resolved.action) !== undefined) {
            throw addressedActionNotFoundError(actionName, objectName, actionAddressScope(qualifier));
        }
        return {
            action: resolved.action,
            obj: obj ?? resolved.obj,
            ...(resolved.packageId !== undefined ? { packageId: resolved.packageId } : {}),
            // The row the address picked: its own owner key, never the routed
            // object's, which may declare another holder's action of the name.
            ownerKey: resolved.objectName,
        };
    } catch (err: any) {
        if (err instanceof PackageScopedNameRefusedError) return { action: undefined, obj, refusal: err.refusal };
        if (err?.status === 404) {
            // [#32988] The environment's own item answers its own address
            // whatever other holders the name has.
            const own = 'environment' in qualifier
                ? await environmentItemAtOwnAddress({ ql, objectName, actionName, obj })
                : undefined;
            if (own !== undefined) return withDeclarationOwnerKey(own);
            throw err;
        }
        return { action: undefined, obj, degraded: true, reason: err?.message ?? String(err) };
    }
}

/**
 * [ADR-0110 D5] Back-compat wrapper over the engine-owned reconciliation —
 * the `deps` parameter was never read; kept so existing call sites and tests
 * are source-compatible. New code should import from `@objectstack/objectql`.
 */
export function reconcileActionRegistrations(_deps: ActionExecutionDeps,
    registered: Array<{ objectName: string; actionName: string; package?: string }>,
    declarations: Array<{ action: any; objectName: string }>,
): ReturnType<typeof reconcileActionRegistrationsPure> {
    return reconcileActionRegistrationsPure(registered, declarations);
}
