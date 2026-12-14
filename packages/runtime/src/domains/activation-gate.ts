// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0126 §5] THE WRITE-AUTHORITY GATE for the packaged-metadata activation
 * switch — shared by every door that writes a `sys_metadata_activation` row.
 *
 * It lived inline in `domains/automation.ts` when flows were the only consumer
 * (#12157). ADR-0126 §8 item 2 then brought actions onto the SAME ledger with
 * the SAME §5 authority, and a second copy of a security gate is two policies
 * that happen to agree today — the shape this repo removes on sight (the
 * `/automation` domain's own `isRunStateRead` comment argues it in as many
 * words). So the gate moved HERE, unchanged in behaviour, and both doors call
 * it. What varies per door is one clause of the refusal SENTENCE, which is
 * data, not logic: see {@link ActivationSubject}.
 *
 * ## What it enforces
 *
 * The activation row these routes write is **deployment-level** (§5): the
 * ledger carries no tenant column, so one row covers one environment and every
 * tenant in it. The authority required to write it scales with that reach:
 *
 *   - **`single` posture** — one logical tenant, so install-level and org-level
 *     are the SAME scope. The org admin who already passed the caller's own
 *     `manage_metadata` gate one tier up is the right authority, and this gate
 *     is inert.
 *   - **`group` / `isolated`** — a real multi-organization deployment. Here the
 *     write requires the PLATFORM OPERATOR, because a tenant org admin flipping
 *     an install-wide switch is precisely the leak commit 02b41232d measured: a
 *     tenant org owner switching a shipped flow off ENVIRONMENT-WIDE, read back
 *     by an unrelated tenant in a different organization. ADR-0126 §5 makes
 *     that durable in the correct direction — and a durable install-wide row
 *     writable by tenants would be the same leak WITH persistence, which is
 *     strictly worse than what was measured.
 *
 * ## Why the operator test is the POSTURE RUNG and not a capability
 *
 * ADR-0126 §5 says "the platform-operator capability"; the platform's actual
 * operator identity is the ADR-0068 D2 platform operator — "Platform operator
 * (SaaS admin). NOT a tenant user role", unscoped, sourced from the unscoped
 * `admin_full_access` grant. No capability in `PLATFORM_CAPABILITIES` carries
 * that meaning: `manage_metadata` is the one the tier above already requires,
 * and a tenant org admin can hold it — so spelling this gate as a capability
 * check would either re-ask the question already answered or invent a
 * capability name, which would be a `packages/spec` change ADR-0126 §9 walls
 * this family out of.
 *
 * ⛔ [#15981] What this gate reads is the ADR-0095 D2/D3 posture RUNG
 * (`posture === 'PLATFORM_ADMIN'`), NEVER
 * `positions.includes(BUILTIN_IDENTITY_PLATFORM_ADMIN)`. It used to read the
 * name, on the reasoning above that the built-in position IS "sourced from the
 * unscoped `admin_full_access` grant" — a premise that stopped holding when
 * `positions[]` became the security axis. That array now also carries ADR-0057
 * D4 `sys_user_position` names; `sys_user_position` is `apiEnabled` with
 * unconstrained `position` values, so a tenant could mint a row spelling that
 * very built-in and `resolveUserAuthzGrants` §4 would push it onto the array.
 * The rung is derived from the platform-admin anchors and never from a position
 * name — on every posture, a declared `OS_PLATFORM_OWNER_EMAIL` address on the
 * caller's own verified stored row; under `single` only, also the unscoped
 * `admin_full_access` grant, whose anchor a walled posture retires — so it is
 * what the paragraph above always MEANT, and it is byte-for-byte what
 * `hasPlatformAdminStanding` returns. `resolve-authz-context.ts` states the
 * rule at that predicate; this gate is one of the four sites #15981 found
 * ignoring it.
 *
 * Driven, not argued: with the minted row present, a tenant org admin holding
 * only the org-scoped `manage_metadata` capability flipped the install-wide
 * switch under both walled postures — the same leak commit 02b41232d measured, now with a DURABLE row.
 * See `activation-gate-positions-name-authority.test.ts`.
 *
 * ## Fail-open on an ABSENT posture is deliberate, not a gap
 *
 * No `tenancy` service ⇒ no posture ⇒ no posture-conditional refusal, matching
 * `resolve-execution-context.ts` verbatim. Under ADR-0093 D4/D5 a
 * requested-but-unenforceable wall resolves to `single` anyway, so an absent
 * posture and `single` are the same deployment shape — and refusing there would
 * lock every single-tenant operator out of their own switch.
 */

// [ADR-0126 §5] The gate's two inputs: the deployment's EFFECTIVE tenancy
// posture (the same resolver `resolve-execution-context.ts` uses, so admission
// and this gate can never disagree) and — since #15981 — the caller's ADR-0095
// authorization RUNG off the execution context, which is where "platform
// operator, NOT a tenant user role" (ADR-0068 D2) still means that. The
// built-in identity NAME is deliberately no longer imported: see the doc block.
import { effectiveTenancyPosture, AuthzStoreUnavailableError, type MetadataActivationWriteContext } from '@objectstack/core';
import { postureEnforcesWall } from '@objectstack/spec/security';
import { ActivationRequestSchema } from '@objectstack/spec/api';
import type { HttpProtocolContext, HttpDispatcherResult } from '../http-dispatcher.js';
import type { DomainHandlerDeps } from '../domain-handler-registry.js';
import { validationFailure, validationFailureDetails, VALIDATION_FAILED_STATUS } from '../validation-failure.js';

/** [ADR-0126 §5] Refusal vocabulary for the activation (enable/disable) gates. */
export const ACTIVATION_DENY_STATUS = 403;
export const ACTIVATION_DENY_CODE = 'PERMISSION_DENIED';

/**
 * [ADR-0066 D1 / #10145] The authoring capability every door onto the metadata
 * plane demands — and, since the ruling commit 266436a7f landed, the activation switch too:
 * *"Disabling a shipped flow is functionally equivalent to deleting it for as
 * long as it stays off"*, and `DELETE` already required it. Actions inherit the
 * sentence with one word changed.
 */
export const ACTIVATION_AUTHORING_CAPABILITY = 'manage_metadata';

/**
 * The per-door half of the refusal: WHAT is being switched, and what the
 * refused caller can do instead.
 *
 * `remedy` is a whole sentence rather than a noun because the sanctioned path
 * genuinely differs by artifact and ADR-0126 §7 requires a refusal to name one.
 * The refusal is answered only under a wall, where ADR-0131 D12 items 7–8 make
 * every environment-metadata write the platform operator's: a clone (§7.1) or
 * a sibling item is environment authoring there, so no remedy may recommend
 * one — that would advertise a door that refuses the reader, which is the
 * failure Prime Directive #10 names.
 */
export interface ActivationSubject {
    /** Noun phrase completing "Enabling or disabling …" — e.g. `a packaged flow`. */
    subject: string;
    /** One sentence naming what the refused caller CAN do. */
    remedy: string;
}

/**
 * The flow door's wording (#12157).
 *
 * [ADR-0131 D6 · D12 items 7–8] This refusal is answered only under a wall,
 * where cloning is environment authoring and the platform operator's like
 * every other environment-metadata write (the `/automation` clone door and the
 * `/meta` save refuse the organization's caller there), so the remedy names
 * the operator and the organization's own environment, never a clone.
 */
export const FLOW_ACTIVATION_SUBJECT: ActivationSubject = {
    subject: 'a packaged flow',
    remedy:
        'To switch or customize this flow for the installation, ask your platform operator; an organization that needs ' +
        'flows of its own is given an environment of its own.',
};

/**
 * The action door's wording (ADR-0126 §8 item 2).
 *
 * ⛔ It does NOT recommend a clone. The action-clone half is deliberately
 * unchartered ("it stays on §3's pre-chart discipline until real pull
 * appears"). [ADR-0131 D12 items 7–8] Nor does it recommend authoring a
 * sibling action: this refusal is answered only under a wall, where authoring
 * one is the platform operator's too. The operator is the honest alternative.
 */
export const ACTION_ACTIVATION_SUBJECT: ActivationSubject = {
    subject: 'a packaged action',
    remedy: 'To switch a packaged action off for this installation, ask your platform operator.',
};

/**
 * [ADR-0126 §3 regime C, as ADR-0131 D6 amends it] The position door's wording.
 *
 * A position is pre-charted on the regime and has no clone door, so — as for
 * actions — the refusal names the operator and the per-organization half that
 * stays open: an organization administrator still decides who HOLDS the
 * position in their own organization.
 */
export const POSITION_ACTIVATION_SUBJECT: ActivationSubject = {
    subject: 'a position',
    remedy:
        'To switch a position off for this installation, ask your platform operator; removing its assignments in your ' +
        'own organization stays open to you.',
};

/**
 * [ADR-0126 §3 regime C, as ADR-0131 D6 amends it] The permission-set door's
 * wording. Regime C charters the clone for permission sets, but this refusal is
 * answered only under a wall, where the clone door refuses the organization's
 * caller (ADR-0131 D3), so the remedy names the operator, as the flow door's
 * does.
 */
export const PERMISSION_SET_ACTIVATION_SUBJECT: ActivationSubject = {
    subject: 'a permission set',
    remedy:
        'To switch or customize this permission set for the installation, ask your platform operator; an organization ' +
        'that needs a catalog of its own is given an environment of its own.',
};

/**
 * [ADR-0131 D6 regime C] The declared-sharing-rule door's wording. A declared
 * sharing rule is customised by a clone under another name plus the declared
 * rule switched off; an organization still authors its own rules under a wall
 * (ADR-0131 D3), so the remedy names that half and the operator for the switch.
 */
export const SHARING_RULE_ACTIVATION_SUBJECT: ActivationSubject = {
    subject: 'a declared sharing rule',
    remedy:
        'To switch a declared sharing rule off for this installation, ask your platform operator; sharing rules your ' +
        'organization authors under names of its own stay yours to create and switch.',
};

/**
 * [ADR-0131 D6 regime C] The declared-webhook door's wording. A declared webhook
 * is customised by a copy under another name plus the declared one switched
 * off; an organization still authors its own webhooks, so the remedy names that
 * half and the operator for the switch.
 */
export const WEBHOOK_ACTIVATION_SUBJECT: ActivationSubject = {
    subject: 'a declared webhook',
    remedy:
        'To switch a declared webhook on or off for this installation, ask your platform operator; webhooks your ' +
        'organization authors under names of its own stay yours to create and switch.',
};

/**
 * [ADR-0142 D1, ADR-0131 D6 regime C] The declared-queue door's wording. A
 * declared queue is switched off for the installation; an organization still
 * authors queues of its own (`sys_queue`), so the remedy names that half.
 */
export const QUEUE_ACTIVATION_SUBJECT: ActivationSubject = {
    subject: 'a declared queue',
    remedy:
        'To switch a declared queue on or off for this installation, ask your platform operator; queues your ' +
        'organization authors under names of its own stay yours to create and staff.',
};

/**
 * [ADR-0142 D5] The declared-assignment-rule door's wording. Assignment rules
 * are declared only (an organization authors none, ADR-0142 merge question
 * 11), so the switch is the one lever and it is the operator's.
 */
export const ASSIGNMENT_RULE_ACTIVATION_SUBJECT: ActivationSubject = {
    subject: 'a declared assignment rule',
    remedy:
        'To switch a declared assignment rule on or off for this installation, ask your platform operator.',
};

/**
 * [ADR-0164 point 4, ADR-0126 §4] The customer-agent door's wording. One switch
 * serves every customer agent, a sealed packaged one and one the customer
 * authored alike; under a wall it is the operator's like every ledger row, and
 * authoring an agent there is environment authoring, so the remedy names the
 * operator and nothing an organization's caller would be refused.
 */
export const AGENT_ACTIVATION_SUBJECT: ActivationSubject = {
    subject: 'an agent',
    remedy: 'To switch an agent on or off for this installation, ask your platform operator.',
};

/**
 * [#40504] The human sentence for a non-boolean `enabled`: it names the
 * expected type (boolean) and the received one, whatever the value is (a
 * number, a string, an array, `null`) — the refusal itself is unchanged.
 */
export function toggleEnabledTypeMessage(received: unknown): string {
    const kind =
        received === null ? 'null'
        : Array.isArray(received) ? 'an array'
        : typeof received === 'object' ? 'an object'
        : `a ${typeof received}`;
    return `\`enabled\` must be a boolean (JSON true or false), not ${kind}`;
}

/**
 * The activation body every `_activation` door reads: `{ enabled: boolean }`
 * (`ActivationRequestSchema`, `@objectstack/spec/api`), closed, `enabled`
 * required — the rule the flow toggle (`ToggleFlowRequestSchema`) follows too.
 *
 * One reader so the doors cannot drift into two body contracts. The flow
 * toggle's lesson is why each check is here: on an unchecked body
 * `{"enable": false}` — one letter off — ENABLED the artifact and answered 200,
 * and the caller trying to switch something OFF is exactly the caller this must
 * not silently invert. A body that names no direction (`{}`, no body, `null`)
 * used to read as "enable" too, so a script whose direction serialised away
 * switched an item an administrator had turned off back ON — a permission set
 * or a position among them — and recorded it as the administrator's choice;
 * it is refused on `enabled` with the catalog member `required`. The 400s go
 * through the shared `validationFailure` constructor, so they carry the
 * `VALIDATION_FAILED` envelope and `fields[]` shape every other door does.
 *
 * The member set is read off the spec schema rather than re-listed, so the
 * reader and the contract cannot disagree about which keys a body may carry;
 * `catalog-activation-door.test.ts` pins that both accept the same bodies.
 *
 * Returns a refusal to short-circuit on, or the `enabled` value to write.
 */
export function readActivationBody(
    deps: DomainHandlerDeps,
    body: unknown,
): { refusal: HttpDispatcherResult } | { refusal?: undefined; enabled: boolean } {
    const invalidBody = (
        message: string,
        fields: Array<{ field: string; code: string; message: string }>,
    ): { refusal: HttpDispatcherResult } => ({
        refusal: {
            handled: true,
            response: deps.error(message, VALIDATION_FAILED_STATUS, validationFailureDetails(validationFailure(message, fields))),
        },
    });

    const toggleBody = body ?? {};
    if (typeof toggleBody !== 'object' || Array.isArray(toggleBody)) {
        return invalidBody('Invalid activation body — expected { enabled: boolean }', [
            { field: '(body)', code: 'invalid_type', message: 'expected an object' },
        ]);
    }
    const declaredKeys = new Set(Object.keys(ActivationRequestSchema.shape));
    const unknownKeys = Object.keys(toggleBody).filter((k) => !declaredKeys.has(k));
    if (unknownKeys.length > 0) {
        return invalidBody(
            `Unknown key${unknownKeys.length > 1 ? 's' : ''} ${unknownKeys.map((k) => `\`${k}\``).join(', ')} — the activation body is { enabled: boolean }`,
            // `unknown_field` — the ADR-0114 catalog member for "a key the
            // target does not declare".
            unknownKeys.map((k) => ({
                field: k,
                code: 'unknown_field',
                message: 'not an activation field — did you mean `enabled`?',
            })),
        );
    }
    const enabled = (toggleBody as Record<string, unknown>).enabled;
    if (enabled === undefined) {
        // `required` — the ADR-0114 catalog member for "no value where one is
        // mandatory". Never defaulted: either direction would be a guess, and
        // "on" re-grants what an administrator switched off.
        return invalidBody('`enabled` is required — send { "enabled": true } to switch it on, { "enabled": false } to switch it off', [
            { field: 'enabled', code: 'required', message: 'expected a boolean' },
        ]);
    }
    if (typeof enabled !== 'boolean') {
        return invalidBody(toggleEnabledTypeMessage(enabled), [
            { field: 'enabled', code: 'invalid_type', message: 'expected a boolean' },
        ]);
    }
    return { enabled };
}

/**
 * The deployment's EFFECTIVE tenancy posture for this request, read the way
 * {@link refuseUngrantedActivationWrite} reads it (the reasoning lives in that
 * function's body): `undefined` when no `tenancy` service is registered — the
 * same deployment shape as `single` — and a loud
 * `AuthzStoreUnavailableError('tenancy')` when one is registered and cannot
 * answer, because the posture is an authorization input and was never decided.
 * [ADR-0131 D3 · D12 items 7–8] The walled refusal at the metadata, package
 * and automation write doors reads it through this same function, so the
 * posture-conditional gates of this transport cannot read two different
 * postures.
 */
export async function readEffectiveTenancyPosture(
    deps: DomainHandlerDeps,
    context: HttpProtocolContext,
): Promise<ReturnType<typeof effectiveTenancyPosture>> {
    try {
        return effectiveTenancyPosture(
            await deps.resolveServiceOrLoud(context, 'tenancy', context.environmentId),
        );
    } catch (err) {
        throw new AuthzStoreUnavailableError('tenancy', err);
    }
}

/**
 * The §5 gate itself.
 *
 * Returns a refusal to short-circuit on, `undefined` to proceed — the shape
 * every gate in this family uses, so no route can consume a denial as a value.
 * Engine self-invocation (`isSystem`, never settable from the wire) bypasses,
 * as it does at every neighbouring gate.
 *
 * ⚠️ Callers MUST run this BEFORE the write is attempted and before body
 * validation, so a refused caller writes nothing and learns nothing about the
 * contract. "Write first, refuse second" is the worst shape here — it is
 * the leak commit 02b41232d measured, with an audit trail.
 *
 * ⚠️ It has THREE exits, not two: a refusal, `undefined` to proceed, and a
 * THROW. See the posture read below for the class that throws and why a caller
 * must not absorb it into "no gate to enforce".
 *
 * ⚠️ THREE DOORS, one gate body — so every exit above, the throw included,
 * reaches ALL of them and none is "the" activation door:
 *
 *   - `./actions.ts` — `POST /actions/_activation/:object/:action`, calling
 *     this function directly with {@link ACTION_ACTIVATION_SUBJECT};
 *   - `./automation.ts` — `POST /automation/:name/toggle`, through its
 *     `refuseUngrantedFlowActivationWrite` wrapper and
 *     {@link FLOW_ACTIVATION_SUBJECT};
 *   - `./catalog-activation.ts` — `POST /security/_activation/:type/:name`
 *     for `position` and `permission`, calling this function directly with
 *     {@link POSITION_ACTIVATION_SUBJECT} / {@link PERMISSION_SET_ACTIVATION_SUBJECT}.
 *
 * All `await` the call, so the throw exit is a rejected promise the domain
 * handler propagates and the dispatcher's error exit renders — nothing is
 * unhandled at any door. Written down because a change to this body is a
 * change to every route above: a claim about "the gate" that was measured at
 * one door is a claim about part of the surface, and the doors are pinned
 * together in `./tenancy-posture-outage-gates.test.ts` for that reason.
 */
export async function refuseUngrantedActivationWrite(
    deps: DomainHandlerDeps,
    context: HttpProtocolContext,
    artifact: ActivationSubject,
): Promise<HttpDispatcherResult | undefined> {
    const ec: any = context?.executionContext;
    if (ec?.isSystem) return undefined;

    // [#15900, ruled 2026-09-06 — option A] The posture is an authorization
    // INPUT here, so the two ways it can be missing are two different facts:
    //
    //  - **never registered** ⇒ no posture, and no refusal. Unchanged, and load
    //    bearing: ADR-0093 D4/D5 makes a deployment with no tenancy service the
    //    same shape as `single`, where install-level and org-level are ONE
    //    scope and the org admin who already cleared `manage_metadata` is the
    //    right authority. Refusing here would lock every single-organization
    //    operator out of their own switch.
    //  - **registered and unable to answer** ⇒ how far this install-wide row
    //    reaches was never READ, so whether the operator is required was never
    //    DECIDED. Serving the write there is #13906 decision 1 option A's
    //    permissive direction at a second door — 「A posture that could not be
    //    READ is not a posture that is ABSENT.」 — so it is answered as an
    //    outage (503), never as a permit.
    //
    // Told apart by the REGISTRY's brand (#13905) inside `resolveServiceOrLoud`,
    // never by message text; the branded class is already absorbed there, so
    // anything reaching this `catch` is a `tenancy` that is wired and broke.
    //
    // ⛔ The plain `resolveService` probe is what this gate used to read, and it
    // collapses the two: a factory that threw and a name nothing registered
    // both arrived as the same absent posture, and this gate then returned
    // `undefined` — no refusal — for both.
    //
    // ⚠️ THE SCOPE ID IS PART OF THE READ, not an optimisation. `tenancy` may be
    // registered `ServiceLifecycle.SCOPED`, and a scoped registration resolved
    // without a scope id rejects UNBRANDED (`Scope ID required for scoped
    // service 'tenancy'`) — which the classified lookup correctly re-raises,
    // and this gate would then answer as a 503 it MANUFACTURED itself on a
    // perfectly healthy deployment, locking the platform operator out of the
    // switch that is theirs. `context.environmentId` is the same scope the
    // identity step and `./keys.ts` already resolve this exact name with, so
    // all three read one deployment's posture through one scope: an outage
    // answered here is the service's, never this call site's omission.
    const posture = await readEffectiveTenancyPosture(deps, context);
    if (!posture || !postureEnforcesWall(posture)) return undefined;

    // [ADR-0095 D2/D3 · #15981] The platform-operator test is the posture RUNG.
    // See the "Why the operator test is a POSITION" section above for why this
    // is the SAME concept that section argues for, read through the one input
    // that still means it.
    if (ec?.posture === 'PLATFORM_ADMIN') return undefined;

    // The message names the posture and the sanctioned path — the loud-refusal
    // shape ADR-0126 §7 asks for throughout — and says nothing about the
    // caller's own positions or permission sets (#7450).
    return {
        handled: true,
        response: deps.error(
            `Enabling or disabling ${artifact.subject} writes an INSTALL-WIDE activation row, and this deployment runs ` +
            `the '${posture}' tenancy posture, where that reaches every organization. It requires the platform operator ` +
            `(ADR-0126 §5) — an organization administrator cannot flip an install-wide switch. ${artifact.remedy}`,
            ACTIVATION_DENY_STATUS,
            { code: ACTIVATION_DENY_CODE },
        ),
    };
}

/**
 * [#10145 / commit 266436a7f] The capability tier that sits IN FRONT of the §5 gate: the
 * caller must hold `manage_metadata` before the posture question is even asked.
 *
 * The `/automation` domain enforces this through its own
 * `isFlowAuthoringWrite` predicate, because there the activation door is one
 * arm of a whole authoring family (create / update / delete / toggle / clone)
 * that shares one policy. The `/actions` domain has no such family — it is an
 * EXECUTION surface whose per-action `requiredPermissions` gate answers a
 * different question entirely — so its activation door carries this gate
 * directly, with the same capability and the same refusal envelope.
 *
 * Synchronous: the capability rides the caller's own `systemPermissions`
 * (CAPABILITIES, not permission-SET names — #4705), so nothing is resolved.
 * The message names the CAPABILITY it wants and nothing about the caller
 * (#7450).
 */
export function refuseUngrantedActivationAuthoring(
    deps: DomainHandlerDeps,
    context: HttpProtocolContext,
    artifact: ActivationSubject,
): HttpDispatcherResult | undefined {
    const ec: any = context?.executionContext;
    if (ec?.isSystem) return undefined;
    if (new Set<string>(ec?.systemPermissions ?? []).has(ACTIVATION_AUTHORING_CAPABILITY)) return undefined;

    return {
        handled: true,
        response: deps.error(
            `Enabling or disabling ${artifact.subject} requires the \`${ACTIVATION_AUTHORING_CAPABILITY}\` capability — ` +
            `switching a shipped artifact off is functionally equivalent to deleting it for as long as it stays off, ` +
            `and the switch is not scoped to the caller's organization.`,
            ACTIVATION_DENY_STATUS,
            { code: ACTIVATION_DENY_CODE },
        ),
    };
}

/**
 * [ADR-0126 §4] The context an activation door's ledger WRITE runs under: the
 * caller's own execution context, elevated — `{ ...callerContext, isSystem: true }`.
 *
 * Called only after both gates above admitted the caller, so the elevation
 * grants nothing the door has not already judged: the ledger object is
 * engine-owned and writable only elevated. What the caller's context adds is
 * the NAME — the engine stamps `created_by` / `updated_by` from its `userId`,
 * and the audit plugin records `user_id` / `actor` from the same session — so
 * the record of an install-wide switch says which administrator threw it. A
 * bare system context, which the store falls back to, names nobody.
 *
 * Shared by every door that writes a `sys_metadata_activation` row for a
 * caller, so the doors cannot disagree about who a row names. The flow door is
 * the exception that proves it: its write happens behind
 * `IAutomationService.toggleFlow`, so it hands over {@link activationCaller}
 * and the automation service builds the context.
 */
export function activationWriteContext(context: HttpProtocolContext): MetadataActivationWriteContext {
    const ec: unknown = context?.executionContext;
    const caller = ec && typeof ec === 'object' ? (ec as Record<string, unknown>) : {};
    return { ...caller, isSystem: true };
}

/**
 * [#26474] Who an activation door's caller is, in the shape
 * `IAutomationService.toggleFlow`'s `caller` declares: the signed-in user's id
 * and nothing else. No positions, permissions or tenant: the gates above have
 * already judged the caller, and the channel is attribution only. A context
 * with no user yields `{}`, an unattributed write.
 */
export function activationCaller(context: HttpProtocolContext): { userId?: string } {
    const userId = (context?.executionContext as { userId?: unknown } | undefined)?.userId;
    return typeof userId === 'string' && userId !== '' ? { userId } : {};
}
