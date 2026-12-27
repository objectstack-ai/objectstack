// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The tool-record door (ADR-0109 amendment A10, "M2 gets a framework card").
 *
 * A tool record with a `binding` is the recommended AI entry (A1): the record
 * is its author's opt-in for the target, so the target needs no `ai.exposed`
 * of its own. The action door cannot honour that opt-in on its own: under its
 * `ai` posture it asks `ai.exposed` alone, a reading A9 G-c keeps. So a host
 * that runs a record for an AI caller (the cloud `ask` runtime's registration
 * of a bound record as a tool; later M5's serving of records over MCP) calls
 * this door, which does what A10 lists, in its order:
 *
 *  1. **Resolves the record**, by `(package, name)` (below);
 *  2. **checks the target is in the record's own package**, the pair's reach
 *     included: a record in an app's `.custom` pair may bind what the base app
 *     declares (A9, `isPairOf`), and nothing else is in reach;
 *  3. **maps `input`** (`./tool-record-binding.ts#mapToolRecordInput`): an
 *     argument the record does not declare is refused;
 *  4. **forwards by binding type to the target's own door**: an action through
 *     the action door's own admission under the `ai` posture
 *     (`./action-dispatch.ts#runResolvedActionAsRest`), a flow through the
 *     flow trigger door, whose flow-start check judges it (G-d);
 *  5. **derives "opened by record" itself**: the derivation is a token only
 *     this door issues (`./tool-record-opening.ts`), never a request member.
 *
 * ## Confirmation ("Policy fields", "Who enforces")
 *
 * The door refuses a call that lacks a person's confirmation, with the action
 * door's own `428 ACTION_CONFIRMATION_REQUIRED` shape, so the host asks the
 * person and retries with `confirm: true` once they approve, exactly as it
 * does for an action's own flag at `dispatchAction`. Refused without one:
 *
 *  - every call of a customer-opened tool (G-b): a pair record on a base
 *    action the base app did not expose, judged on the live declaration, and
 *    a pair record on any base app's flow, which is never exposed (A9);
 *  - every call the action's own `ai.requiresConfirmation` gates (inherited,
 *    never lowered);
 *  - every call of a record that declares its own `requiresConfirmation:
 *    true`, on either binding ("Policy fields": it only tightens);
 *  - every flow-bound call whose `effect` is not `read`: a flow declares no
 *    effect of its own, so the record's key is the rule's only input, and a
 *    record without it, or with a stored value that is neither, reads as
 *    `write`. A `read` record on a flow of its own package skips this rule
 *    and only this one.
 *
 * An AI service account is refused every call one of these asks to confirm,
 * whatever it sends: it never confirms for itself (ADR-0151 D3 rule 3). A call
 * none of them asks to confirm (a `read` flow tool of the record's own
 * package, with no `requiresConfirmation`) it may make.
 *
 * ## What opens nothing (`403 PERMISSION_DENIED`, named reason)
 *
 * A record under a reserved name; a record with no binding or one the door
 * cannot read whole; a record bound to no package (G-c: package-less records
 * open nothing); a platform record, or a record of a platform package, or a
 * target a platform package declares, or a record whose package the door
 * cannot tell is not the platform's (G-g, failing closed: point 11 gives no
 * test, so a kernel scope, `system` / `cloud`, or an unreadable manifest
 * opens nothing); a pair record under the name of a base app's tool (G-e: a
 * pair record never replaces a base tool); and a binding that names no target
 * in the record's reach.
 *
 * ## ADR-0150 and the first reader of a package tool record (point 18)
 *
 * This door is the first reader of a package's `tool` record, so it states
 * the three items the amendment's point 18 leaves to it, and honours the
 * precondition the liveness ledger sets (`packages/spec/liveness/tool.json`,
 * its `_note`):
 *
 *  - **The name a turn is offered.** The door is called with the record's
 *    own `name`, the name it is stored under; it derives no name of its own.
 *    Which name a host offers the record's tool under on the AI face
 *    (ADR-0150 D6 derives `NS-NAME` for a package's item) is the host's, and
 *    the name a pair record takes is the maintainer's (point 7); the door only
 *    refuses a pair record that takes a base tool's name (G-e).
 *  - **What a claim of a record's name resolves by.** `(package, name)`: the
 *    caller names the package of the item that refers to the tool (a skill
 *    that names it, the app the turn runs in) as `callerPackageId`, and the
 *    name resolves by ADR-0150 D3 from that package: its own record, else the
 *    unique holder in its declared dependency closure (the protocol's
 *    `resolveCallerPackageAddress`, the one rule). There is no bare read: a
 *    call that names no package is refused, so the door never takes the first
 *    holder registered and never reaches a record only the environment holds.
 *  - **Two holders.** A name two packages hold in the closure is refused
 *    `409 RESOURCE_CONFLICT`, naming every candidate (`details.candidates`),
 *    never a pick.
 */

import {
    shouldDenyAnonymous, ANONYMOUS_DENY_STATUS, ANONYMOUS_DENY_CODE, ANONYMOUS_DENY_MESSAGE, type ObjectKernel,
} from '@objectstack/core';
import { standardErrorCodeForHttpStatus } from '@objectstack/spec/api';
import type { AIActionConfirmation } from '@objectstack/spec/contracts';
import { isCustomizationPackage, type ExecutionContext } from '@objectstack/spec/kernel';
import { installedManifestsOf, isPairOf, type InstalledManifestLookup } from '@objectstack/metadata-core';
import { READ_ONLY_PACKAGE_SCOPES } from '@objectstack/metadata-protocol';
import { flowStartRefusal, membershipStartRefusal } from './flow-start-admission.js';
import { withShippedFlowStarters } from './shipped-action-declarations.js';
import * as actionExec from './action-execution.js';
import {
    hostDispatcherFor,
    refuseDispatchToDisabledObject,
    requestContextWiring,
    runResolvedActionAsRest,
    type ActionDispatchAnswer,
    type PlaceRequestInEnvironment,
} from './action-dispatch.js';
import { handleAutomationRequest } from './domains/automation.js';
import type { DomainHandlerDeps } from './domain-handler-registry.js';
import type { HttpProtocolContext } from './http-dispatcher.js';
import { objectValueFailure } from './object-value-shape.js';
import { validationFailure, validationFailureDetails, VALIDATION_FAILED_STATUS } from './validation-failure.js';
import { flowToolConfirmationRefusal, issueToolRecordOpening } from './tool-record-opening.js';
import {
    declaredToolParameters,
    mapToolRecordInput,
    reservedToolRecordNameReason,
    toolRecordBindingOf,
    toolRecordPolicyOf,
    type ToolBindingInputValue,
    type ToolRecordBinding,
    type ToolRecordPolicy,
} from './tool-record-binding.js';

/** One call of a tool record from a host's own door: {@link dispatchToolRecordRequest}'s input. */
export interface ToolRecordCallRequest extends AIActionConfirmation {
    /** The caller, as the host authenticated it: used as given, exactly as `dispatchAction`'s is. */
    executionContext: ExecutionContext;
    /** The environment the call runs in, placed as `dispatchAction`'s is. */
    environmentId?: string;
    /** The tool record's name. */
    toolName: string;
    /**
     * The package of the item that refers to the tool (the skill that names
     * it, or the app the turn runs in): the name resolves from it by ADR-0150
     * D3. Required: the door has no bare read (see the module header).
     */
    callerPackageId: string;
    /** The arguments the model supplied, keyed by the record's declared `parameters`. */
    arguments?: Record<string, unknown>;
    /** The caller's own credential headers, forwarded as `dispatchAction` forwards them. */
    credentialHeaders?: Record<string, string>;
    /**
     * The binding the caller expects the record to carry: the one it read and
     * showed the person who approved the call, in the record's own shape
     * (`{ type, objectName?, name, input }`). Given, the door compares it with
     * the binding it reads off the record ({@link sameToolRecordBinding}) and,
     * when they differ, refuses `409` with `details.reason: 'binding_changed'`
     * and runs nothing, so a record rebound after the caller's read is never
     * run on an approval of its old binding. Omitted, the door runs the
     * binding it reads, as before.
     */
    expectedBinding?: ToolRecordBinding;
}

/** The answer's shape is the action door's REST envelope (`dispatchAction`'s). */
export type ToolRecordCallAnswer = ActionDispatchAnswer;

const PERMISSION_DENIED_STATUS = 403;

function refusal(deps: DomainHandlerDeps, message: string, status: number, details: Record<string, unknown> = {}): ActionDispatchAnswer {
    return deps.error(message, status, { code: standardErrorCodeForHttpStatus(status), ...details }) as ActionDispatchAnswer;
}

function invalidRequest(deps: DomainHandlerDeps, field: string, message: string): ActionDispatchAnswer {
    return deps.error(
        `Invalid tool call — ${message}`,
        VALIDATION_FAILED_STATUS,
        validationFailureDetails(validationFailure(message, [{ field, code: 'invalid_value', message }])),
    ) as ActionDispatchAnswer;
}

/**
 * Whether two bindings are the same target with the same inputs: what the
 * door's `expectedBinding` check asks. Each side is read by the record's own
 * reader first ({@link toolRecordBindingOf}), so the comparison is of two
 * bindings as the door runs them:
 *
 *  - `type` and `name` are equal strings;
 *  - `objectName` is absent on both, or the same string on both;
 *  - `input` is structurally equal: the same keys, in any order, and under
 *    each key the same value, a scalar constant by `===` or the same
 *    `{ param }` / `{ context }` source. An absent `input` and an empty one
 *    are the same, as the reader reads them.
 */
export function sameToolRecordBinding(a: ToolRecordBinding, b: ToolRecordBinding): boolean {
    if (a.type !== b.type || a.name !== b.name) return false;
    const objectOf = (binding: ToolRecordBinding): string | undefined => (binding.type === 'action' ? binding.objectName : undefined);
    if (objectOf(a) !== objectOf(b)) return false;
    const keys = Object.keys(a.input);
    if (keys.length !== Object.keys(b.input).length) return false;
    return keys.every((key) => Object.prototype.hasOwnProperty.call(b.input, key) && sameInputValue(a.input[key], b.input[key]));
}

function sameInputValue(a: ToolBindingInputValue, b: ToolBindingInputValue): boolean {
    if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') return a === b;
    if ('param' in a) return 'param' in b && a.param === b.param;
    return 'context' in b && a.context === b.context;
}

/** The record opens nothing: one status and code for every reason, each named. */
function opensNothing(deps: DomainHandlerDeps, toolName: string, reason: string): ActionDispatchAnswer {
    return refusal(deps, `Tool record '${toolName}' opens nothing: ${reason}. Nothing was run.`, PERMISSION_DENIED_STATUS);
}

/**
 * [A9 G-g; point 11] Whether a package is the platform's: a kernel package, a
 * manifest `scope` of `system` or `cloud` (ADR-0146 D3, the one reading this
 * registry has). A package whose manifest the door cannot read cannot be told
 * apart, and is answered as the platform's: where the test cannot tell, the
 * record opens nothing.
 */
function platformOrUnknown(installed: InstalledManifestLookup, packageId: string): boolean {
    const manifest = installed(packageId);
    if (manifest === undefined) return true;
    return typeof manifest.scope === 'string' && READ_ONLY_PACKAGE_SCOPES.includes(manifest.scope);
}

/** A package id read off a row (`_packageId`), or `undefined` for a package-less row. */
function packageOf(row: unknown): string | undefined {
    const id = (row as { _packageId?: unknown } | null | undefined)?._packageId;
    return typeof id === 'string' && id !== '' && id !== 'sys_metadata' ? id : undefined;
}

/** A thrown package-scoped refusal (`409`, every candidate named), else `undefined`. */
function packageScopedRefusalOf(err: any): { message: string; candidates: unknown } | undefined {
    return err?.code === 'RESOURCE_CONFLICT' && err?.refusal?.status === 'refused'
        ? { message: String(err.message), candidates: err.refusal.candidates }
        : undefined;
}

/**
 * The host door over a dispatcher's deps: placement exactly as
 * `dispatchActionRequest` places a call, then the door's five steps.
 */
export async function dispatchToolRecordRequest(
    deps: DomainHandlerDeps,
    request: ToolRecordCallRequest,
    place: PlaceRequestInEnvironment,
): Promise<ActionDispatchAnswer> {
    const ec: any = request?.executionContext;
    // [#5519] The anonymous floor first, as at every action door.
    if (shouldDenyAnonymous({ userId: ec?.userId, isSystem: ec?.isSystem, method: 'POST' })) {
        return deps.error(ANONYMOUS_DENY_MESSAGE, ANONYMOUS_DENY_STATUS, { code: ANONYMOUS_DENY_CODE }) as ActionDispatchAnswer;
    }
    const toolName = request?.toolName;
    if (typeof toolName !== 'string' || toolName === '') return invalidRequest(deps, 'toolName', 'the tool record\'s name (`toolName`) is required');
    const callerPackageId = request.callerPackageId;
    if (typeof callerPackageId !== 'string' || callerPackageId === '') {
        return invalidRequest(deps, 'callerPackageId',
            'the package of the item that names this tool (`callerPackageId`) is required: a tool record\'s name resolves from a package, never environment-wide');
    }
    const argumentsFailure = objectValueFailure('arguments', request.arguments ?? {});
    if (argumentsFailure) return invalidRequest(deps, 'arguments', `\`arguments\` ${argumentsFailure.message}`);
    const supplied = (request.arguments ?? {}) as Record<string, unknown>;
    // The expected binding, read by the record's own reader so the two sides
    // compare as the door runs them; one it cannot read is the caller's fault.
    let expectedBinding: ToolRecordBinding | undefined;
    if (request.expectedBinding !== undefined) {
        const expected = toolRecordBindingOf({ binding: request.expectedBinding });
        if ('reason' in expected) {
            return invalidRequest(deps, 'expectedBinding',
                `\`expectedBinding\` is not a binding in the record's own shape ({ type, objectName?, name, input }): read as a record's binding, ${expected.reason}`);
        }
        expectedBinding = expected;
    }

    // Placement: the code that places a REST request, never a copy of it.
    const headers: Record<string, string> = {};
    for (const [name, value] of Object.entries(request.credentialHeaders ?? {})) {
        if (typeof value === 'string') headers[name.toLowerCase()] = value;
    }
    const namedEnvironment = typeof request.environmentId === 'string' && request.environmentId !== '' ? request.environmentId : undefined;
    const context: HttpProtocolContext = { request: { headers }, executionContext: ec };
    try {
        await place(context, {
            routePath: `/tools/${encodeURIComponent(toolName)}`,
            ...(namedEnvironment ? { environmentId: namedEnvironment } : {}),
        });
    } catch (err) {
        return deps.errorFromThrown(err, 500) as ActionDispatchAnswer;
    }
    if (namedEnvironment && !deps.isMultiTenantHost()) context.environmentId = namedEnvironment;
    if (!context.environmentId) {
        const def = deps.getDefaultEnvironmentId();
        if (def) context.environmentId = def;
    }
    const envId = context.environmentId;
    const projectQl: any = await deps.resolveProjectKernelObjectQL(context);
    const ql: any = projectQl ?? await deps.getObjectQL(context, envId);
    if (!ql || typeof ql.executeAction !== 'function') return refusal(deps, 'Data engine not available', 503);
    const installed = installedManifestsOf(ql.registry);

    // ── 1. Resolve the record, by (package, name) ──
    const protocol: any = await deps.resolveService(context, 'protocol', envId).catch(() => undefined);
    if (typeof protocol?.resolveCallerPackageAddress !== 'function' || typeof protocol?.getMetaItemForExecution !== 'function') {
        return refusal(deps,
            `Tool record '${toolName}' cannot be resolved: this deployment's metadata protocol does not resolve a tool name by package. Nothing was run.`, 503);
    }
    let address: { kind: 'package'; packageId: string } | { kind: 'environment' };
    try {
        address = protocol.resolveCallerPackageAddress({ type: 'tool', name: toolName, callerPackageId });
    } catch (err) {
        const refused = packageScopedRefusalOf(err);
        if (refused) return refusal(deps, refused.message, 409, { candidates: refused.candidates });
        return deps.errorFromThrown(err, 503) as ActionDispatchAnswer;
    }
    // [G-c] A record only the environment holds is bound to no package.
    if (address.kind !== 'package' || packageOf({ _packageId: address.packageId }) === undefined) {
        return opensNothing(deps, toolName, 'it is bound to no package, and a record bound to no package opens nothing; save it into a package');
    }
    let record: any;
    try {
        record = (await protocol.getMetaItemForExecution({ type: 'tool', name: toolName, packageId: address.packageId }))?.item;
    } catch (err) {
        return deps.errorFromThrown(err, 404) as ActionDispatchAnswer;
    }
    if (record === null || typeof record !== 'object') {
        return refusal(deps, `No tool record '${toolName}' resolves from package '${callerPackageId}'.`, 404);
    }
    // [G-c] The opener is the stored row's package; a row stamped with another
    // package than the one holding the name cannot say whose it is.
    const stamped = (record as { _packageId?: unknown })._packageId;
    if (stamped !== undefined && stamped !== address.packageId) {
        return opensNothing(deps, toolName, `the record read at package '${address.packageId}' is stamped with another package, so whose record it is cannot be told`);
    }
    const recordPackageId = address.packageId;

    const reserved = reservedToolRecordNameReason(toolName);
    if (reserved) return opensNothing(deps, toolName, reserved);
    if ((record as { _provenance?: unknown })._provenance === 'platform') {
        return opensNothing(deps, toolName, 'it is a record of the platform\'s own tools, and no platform record opens anything through this door');
    }
    const binding = toolRecordBindingOf(record);
    if ('reason' in binding) return opensNothing(deps, toolName, binding.reason);
    // The caller's approval is of the binding it read: a record rebound since
    // runs nothing on it, before any other judgement of the new target.
    if (expectedBinding !== undefined && !sameToolRecordBinding(expectedBinding, binding)) {
        return refusal(deps,
            `Tool record '${toolName}' is no longer bound as the caller expected: it was rebound after the caller read it. `
            + 'Nothing was run. Read the record again and ask for approval of its current binding.',
            409, { reason: 'binding_changed' });
    }
    if (platformOrUnknown(installed, recordPackageId)) {
        return opensNothing(deps, toolName, `its package '${recordPackageId}' is the platform's, or not one this deployment can read, and no platform record opens anything`);
    }

    // ── 2. The reach: the record's own package, and for a pair record its base app (A9) ──
    const pairRecord = isCustomizationPackage(recordPackageId);
    if (pairRecord) {
        // [G-e] A pair record never takes a base tool's name.
        const registry: any = ql.registry;
        if (typeof registry?.packageScopedHoldersOf !== 'function') {
            return opensNothing(deps, toolName,
                'it is held by a customization, and this deployment cannot tell whether its name is a base tool\'s');
        }
        const holders: unknown[] = registry.packageScopedHoldersOf('tool', toolName, null, { includeDisabledPackages: true }) ?? [];
        const base = holders.find((h): h is string => typeof h === 'string' && h !== recordPackageId && isPairOf(recordPackageId, h, installed));
        if (base !== undefined) {
            return opensNothing(deps, toolName,
                `the base app package '${base}' has a tool of the same name, and a customization's tool record never replaces a base tool: give it a name of its own`);
        }
    }
    /** `'own'`, `'pair'` (the base app's, A9), or `undefined`: out of reach, or a platform package's (G-g). */
    const reachOf = (holder: string | undefined): 'own' | 'pair' | undefined => {
        if (holder === undefined || platformOrUnknown(installed, holder)) return undefined;
        if (holder === recordPackageId) return 'own';
        return pairRecord && isPairOf(recordPackageId, holder, installed) ? 'pair' : undefined;
    };
    const reachPhrase = pairRecord ? 'its own package or the base app of its customization' : 'its own package';

    // ── 3. Map `input` ──
    const mapping = mapToolRecordInput({
        binding,
        declared: declaredToolParameters(record),
        supplied,
        currentUserId: typeof ec?.userId === 'string' && ec.userId !== '' ? ec.userId : undefined,
    });
    if (!mapping.ok) return invalidRequest(deps, `arguments.${mapping.field}`, mapping.message);

    // ── 4. Forward by binding type ──
    let declarations: Array<{ action: any; objectName: string; obj: any; packageId?: string }>;
    try {
        declarations = await servedActionDeclarations(deps, protocol, ql);
    } catch (err) {
        return refusal(deps,
            `Tool record '${toolName}' cannot be judged: the declarations of its target could not be read (${(err as Error)?.message ?? String(err)}). Nothing was run.`, 503);
    }
    // ["Policy fields"] The record's `effect` and its own `requiresConfirmation`, read as stored.
    const policy = toolRecordPolicyOf(record);
    return binding.type === 'action'
        ? forwardAction(deps, context, { ql, toolName, recordPackageId, binding, values: mapping.values, declarations, reachOf, reachPhrase, request, policy })
        : forwardFlow(deps, context, { ql, protocol, toolName, binding, values: mapping.values, declarations, reachOf, reachPhrase, request, installed, policy });
}

/**
 * The action declarations this environment serves, as the doors read them:
 * the protocol's merged listings (which withhold a disabled package's), else
 * the engine registry's. Each row carries the package that holds it.
 */
async function servedActionDeclarations(
    deps: DomainHandlerDeps,
    protocol: any,
    ql: any,
): Promise<Array<{ action: any; objectName: string; obj: any; packageId?: string }>> {
    if (typeof protocol?.getMetaItems === 'function') {
        const objects = await actionExec.readMergedItems(protocol, 'object');
        const actions = await actionExec.readMergedItems(protocol, 'action');
        return actionExec.collectActionDeclarations(deps, undefined, objects, actions);
    }
    const registry = ql?.registry;
    if (typeof registry?.listItems === 'function') {
        return actionExec.collectActionDeclarations(deps, undefined, registry.listItems('object'), registry.listItems('action'));
    }
    throw new Error('no merged listing and no registry listing to read them from');
}

interface ForwardArgs {
    ql: any;
    toolName: string;
    values: Record<string, unknown>;
    declarations: Array<{ action: any; objectName: string; obj: any; packageId?: string }>;
    reachOf: (holder: string | undefined) => 'own' | 'pair' | undefined;
    reachPhrase: string;
    request: ToolRecordCallRequest;
    policy: ToolRecordPolicy;
}

async function forwardAction(
    deps: DomainHandlerDeps,
    context: HttpProtocolContext,
    args: ForwardArgs & { recordPackageId: string; binding: Extract<ToolRecordBinding, { type: 'action' }> },
): Promise<ActionDispatchAnswer> {
    const { ql, toolName, recordPackageId, binding, values, declarations, reachOf, reachPhrase, request, policy } = args;
    // A8: absent `objectName` names a top-level action and nothing else.
    const named = declarations.filter((row) => row.action?.name === binding.name
        && (binding.objectName !== undefined ? row.objectName === binding.objectName : actionExec.isObjectLessActionKey(row.objectName)));
    const inReach = named.filter((row) => reachOf(row.packageId) !== undefined);
    const label = binding.objectName !== undefined ? `'${binding.name}' on '${binding.objectName}'` : `top-level '${binding.name}'`;
    if (inReach.length === 0) {
        return opensNothing(deps, toolName, named.some((row) => platformHeld(row.packageId, args))
            ? `its target, action ${label}, is the platform's, and no record opens a platform action`
            : `its binding names no action ${label} that ${reachPhrase} declares`);
    }
    if (inReach.length > 1) {
        return refusal(deps, `Tool record '${toolName}' binds action ${label}, which more than one package in its reach declares. Nothing was run.`, 409, {
            candidates: inReach.map((row) => ({ kind: 'package', packageId: row.packageId })),
        });
    }
    const target = inReach[0];
    const { recordId, ...params } = values;
    try {
        await refuseDispatchToDisabledObject(deps, context, target.objectName, context.environmentId);
    } catch (err) {
        return deps.errorFromThrown(err, 404) as ActionDispatchAnswer;
    }
    // [ADR-0150 D4] Whose handler runs. A package coordinate tells two
    // holders of the key apart, so the dispatch names the target's package
    // only when another holder declares the same name on the same key; there
    // it reaches the target's own handler, an environment-authored package's
    // body included (the resync binds it at its package's coordinate). The
    // key's sole declaration is handed as the action door hands it
    // (`resolveRouteActionDeclaration` carries no package for it), so the
    // action door's own attribution names the handler and the two doors run
    // one dispatch.
    const packageId = named.length > 1 ? target.packageId : undefined;
    const answer = await runResolvedActionAsRest(deps, context, {
        posture: 'ai',
        door: 'host',
        objectName: target.objectName,
        actionName: binding.name,
        declaration: { action: target.action, obj: target.obj, ownerKey: target.objectName, ...(packageId !== undefined ? { packageId } : {}) },
        // [point 17] `recordId` is the action door's record key, beside the params.
        body: { ...(recordId !== undefined ? { recordId } : {}), params },
        confirmation: { ...(request.confirm !== undefined ? { confirm: request.confirm } : {}) },
        ql,
        wiring: requestContextWiring(deps, context, ql),
        toolRecordOpening: issueToolRecordOpening({
            toolName,
            recordPackageId,
            throughPair: reachOf(target.packageId) === 'pair',
            requiresConfirmation: policy.requiresConfirmation,
        }),
    }, undefined);
    return answer.response as ActionDispatchAnswer;
}

/** Whether a holder is a platform package (as opposed to merely out of reach). */
function platformHeld(packageId: string | undefined, args: { ql: any }): boolean {
    if (packageId === undefined) return false;
    const manifest = installedManifestsOf(args.ql?.registry)(packageId);
    return manifest !== undefined && typeof manifest.scope === 'string' && READ_ONLY_PACKAGE_SCOPES.includes(manifest.scope);
}

async function forwardFlow(
    deps: DomainHandlerDeps,
    context: HttpProtocolContext,
    args: ForwardArgs & { protocol: any; binding: Extract<ToolRecordBinding, { type: 'flow' }>; installed: InstalledManifestLookup },
): Promise<ActionDispatchAnswer> {
    const { ql, protocol, toolName, binding, values, declarations, reachOf, reachPhrase, request, installed, policy } = args;
    // [Maintainer ruling, 2026-12-23] Who starts a flow is a member of an
    // organization, answered before the binding's flow is looked up, so the
    // answer is one whatever the record names.
    const outside = membershipStartRefusal(context.executionContext);
    if (outside) return deps.error(outside.message, outside.status, { code: outside.code }) as ActionDispatchAnswer;
    let flows: unknown[];
    try {
        flows = typeof protocol?.getMetaItems === 'function'
            ? itemsOf(await protocol.getMetaItems({ type: 'flow' }))
            : typeof ql?.registry?.listItems === 'function' ? [...ql.registry.listItems('flow')] : [];
    } catch (err) {
        return refusal(deps,
            `Tool record '${toolName}' cannot be judged: the flows could not be read (${(err as Error)?.message ?? String(err)}). Nothing was run.`, 503);
    }
    const named = flows.filter((flow) => (flow as { name?: unknown } | null)?.name === binding.name);
    const holders = named.map(packageOf);
    const inReach = [...new Set(holders.filter((holder): holder is string => reachOf(holder) !== undefined))];
    if (inReach.length === 0) {
        return opensNothing(deps, toolName, holders.some((holder) => platformHeld(holder, args))
            ? `its target, flow '${binding.name}', is the platform's, and no record opens a platform flow`
            : `its binding names no flow '${binding.name}' that ${reachPhrase} declares`);
    }
    if (inReach.length > 1) {
        return refusal(deps, `Tool record '${toolName}' binds flow '${binding.name}', which more than one package in its reach declares. Nothing was run.`, 409, {
            candidates: inReach.map((packageId) => ({ kind: 'package', packageId })),
        });
    }
    const holder = inReach[0];
    const ec: any = context.executionContext;
    // [G-d] The flow-start check, asked first with the declarations the door
    // read, the base app's included, so a vendor action's confirmation
    // travels to its flow, under a customization of that action too, and nobody
    // confirms a start the server refuses.
    // A definition the bare read cannot serve (a name two namespaces hold) is
    // judged by the trigger door below, which asks the same check again.
    const automation = await actionExec.resolveAutomationService(deps, context, context.environmentId);
    if (!automation) return refusal(deps, `Tool record '${toolName}' starts a flow, and this deployment runs no automation service. Nothing was run.`, 503);
    let started: Awaited<ReturnType<typeof flowStartRefusal>> | undefined;
    try {
        started = await flowStartRefusal(automation, binding.name, ec, { aiExposed: false, actionDeclarations: async () => withShippedFlowStarters(declarations, ql?.registry) });
    } catch {
        started = undefined;
    }
    if (started) {
        const details = 'details' in started ? started.details : undefined;
        return deps.error(started.message, started.status, { code: started.code, ...(details ?? {}) }) as ActionDispatchAnswer;
    }
    // ["Policy fields"] A flow-bound call is a write until `effect` says
    // otherwise; `read` skips that rule only. A base app's flow is never
    // exposed, so a pair record on one is customer-opened (A9, G-b), and the
    // record's own `requiresConfirmation` always asks.
    const confirmation = flowToolConfirmationRefusal(
        toolName,
        binding.name,
        { effect: policy.effect, requiresConfirmation: policy.requiresConfirmation, throughPair: reachOf(holder) === 'pair' },
        { ...(request.confirm !== undefined ? { confirm: request.confirm } : {}) },
        ec,
    );
    if (confirmation) {
        return deps.error(confirmation.message, confirmation.status, { code: confirmation.code, ...confirmation.details }) as ActionDispatchAnswer;
    }
    // The flow's own door: the trigger route. A name one package holds is
    // started by its bare name; a name another package also holds is
    // addressed at the holder's namespace (ADR-0150 D5) when the registry
    // answers it, else the trigger door refuses the shared name itself.
    const namespace = installed(holder)?.namespace;
    const shared = new Set(holders).size > 1;
    const owners: unknown = shared && typeof namespace === 'string' && namespace !== '' ? ql?.registry?.getNamespaceOwners?.(namespace) : undefined;
    const path = Array.isArray(owners) && owners.includes(holder) ? `/${namespace as string}/${binding.name}/trigger` : `/${binding.name}/trigger`;
    const result = await handleAutomationRequest(deps, path, 'POST', { params: values }, context);
    if (!result.handled || !result.response) {
        return refusal(deps, `Tool record '${toolName}' starts flow '${binding.name}', and this deployment serves no flow trigger for it. Nothing was run.`, 404);
    }
    return result.response as ActionDispatchAnswer;
}

/** A `getMetaItems` answer's items (`{ items }`, or a bare array). */
function itemsOf(answer: any): unknown[] {
    return Array.isArray(answer) ? answer : Array.isArray(answer?.items) ? answer.items : [];
}

/**
 * Run one tool record from a host's own door (ADR-0109 amendment A10): the
 * door's five steps as a function, placed on `kernel` exactly as
 * `dispatchAction` places a call, answering the action door's REST envelope.
 * See the module header for what it refuses and why.
 *
 * What stays the host's job before it calls is `dispatchAction`'s list:
 * resolving the caller's envelope against the placed kernel, the
 * authentication-policy gate and the environment-membership gate.
 *
 * @example
 * const answer = await dispatchToolRecord(kernel, {
 *   executionContext, toolName: 'open_case', callerPackageId: skill.packageId,
 *   arguments: modelArgs, confirm: personApproved,
 * });
 * if (answer.status === 428) askThePersonThenRetry(answer.body.error);
 */
export async function dispatchToolRecord(kernel: ObjectKernel, request: ToolRecordCallRequest): Promise<ToolRecordCallAnswer> {
    return hostDispatcherFor(kernel).dispatchHostToolRecord(request);
}
