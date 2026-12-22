// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `/security` domain — extracted dispatcher body (ADR-0076 D11 step ③,
 * PR-2). The security admin surface (ADR-0090 D5/D9): suggested audience
 * bindings. A package's `isDefault: true` permission set is an install-time
 * SUGGESTION to give it to every signed-in member; these routes let a
 * `manage_metadata` holder (under a wall, the platform operator) decide each
 * once for the deployment. The `security` service does the real gating, and
 * an accept re-derives the `everyone` anchor's definition with the set
 * (#22801 → A) — never auto-bound.
 *
 * NOTE (cross-repo, see #2462 step-① re-scope): cloud's per-env kernels can
 * reach this via `dispatch()` delegation (`/share-links` pattern), so the
 * handler must keep working from the registry exactly as from the if-chain.
 *
 * Routes:
 *   GET  /security/suggested-bindings?status=&packageId=   → list (reconciles first)
 *   POST /security/suggested-bindings/:id/confirm          → accept it for the deployment
 *   POST /security/suggested-bindings/:id/dismiss          → decline it, or revoke an acceptance
 *   POST /security/suggested-bindings/:id/reopen           → take a dismissal back: pending again,
 *                                                            nothing granted until confirmed
 *   POST /security/_activation/:type/:name                 → switch a position (`position`), a
 *                                                            permission set (`permission`), a declared
 *                                                            sharing rule (`sharing_rule`) or a declared
 *                                                            webhook (`webhook`) on/off
 *                                                            for this deployment (`./catalog-activation.ts`);
 *                                                            `?package=` names a permission set's package
 *   GET  /security/object-default-visibility[/:object]    → per object: effective / app default / adjusted
 *   PUT  /security/object-default-visibility/:object      → set an installed app's object's default
 *                                                            visibility (`./object-default-visibility.ts`)
 *   POST /security/permission-sets/:name/clone            → copy a permission set's whole definition
 *                                                            under a new name (`./permission-set-clone.ts`);
 *                                                            `?package=` names the source set's package
 *   PUT  /security/permission-sets/:name/adjustment       → store an installed app's set as edited: the cells
 *                                                            that differ from the app's (`./permission-set-adjustment.ts`);
 *                                                            `?package=` names the set's package, `?dryRun=true` writes nothing
 *   PUT  /security/positions/:name/adjustment             → store an installed app's position as adjusted: the sets
 *                                                            added and the app's sets left out (`./position-adjustment.ts`)
 *   POST /security/access-impact                          → who a proposed change takes something from or gives
 *                                                            something to, per person; writes nothing (`./access-impact.ts`)
 *   GET  /security/access-adjustment-findings             → every access adjustment, classified against the apps
 *                                                            installed now; writes nothing (`./access-adjustment-findings.ts`)
 */

import {
    shouldDenyAnonymous, ANONYMOUS_DENY_STATUS, ANONYMOUS_DENY_CODE, ANONYMOUS_DENY_MESSAGE,
    isAudienceBindingSuggestionStatus, unknownAudienceBindingSuggestionStatusMessage,
} from '@objectstack/core';
import { isCatalogActivationWrite, handleCatalogActivationWrite } from './catalog-activation.js';
import { isPermissionSetCloneWrite, handlePermissionSetCloneWrite } from './permission-set-clone.js';
import { isObjectDefaultVisibilityRequest, handleObjectDefaultVisibilityRequest } from './object-default-visibility.js';
import { isPermissionSetAdjustmentWrite, handlePermissionSetAdjustmentWrite } from './permission-set-adjustment.js';
import { isPositionAdjustmentWrite, handlePositionAdjustmentWrite } from './position-adjustment.js';
import { isAccessImpactRequest, handleAccessImpactRequest } from './access-impact.js';
import { isAccessAdjustmentFindingsRequest, handleAccessAdjustmentFindingsRequest } from './access-adjustment-findings.js';
import { isPackageAccessCensusRequest, handlePackageAccessCensusRequest } from './package-access-census.js';
import type { HttpProtocolContext, HttpDispatcherResult } from '../http-dispatcher.js';
import type { DomainHandlerDeps, DomainRoute } from '../domain-handler-registry.js';
import { readDispatchedBody } from '../deferred-request-body.js';
// [#23214] The repo's one sentence for a repeated single-valued parameter.
import { repeatedQueryParamMessage } from '@objectstack/rest';
import { catalogNotImplemented } from './own-door-bridge.js';
import { decodePathSegment } from '../path-segment.js';

export function createSecurityDomain(deps: DomainHandlerDeps): DomainRoute {
    return {
        prefix: '/security',
        match: 'segment',
        handler: (req, context) =>
            handleSecurityRequest(deps, req.path.substring(9), req.method, req.body, req.query, context),
    };
}

/** Body kept signature-compatible with the legacy `HttpDispatcher.handleSecurity`. */
export async function handleSecurityRequest(
    deps: DomainHandlerDeps,
    path: string,
    method: string,
    _body: any,
    query: any,
    context: HttpProtocolContext,
): Promise<HttpDispatcherResult> {
    const ec = context.executionContext;
    // [#7911] ANONYMOUS BASELINE — decided here, ahead of the capability probe
    // below. This gate used to sit ~20 lines lower, AFTER `resolveService`'s
    // "Security service not available" 503, which meant an empty or
    // non-duck-typing `security` slot answered an unauthenticated caller with
    // a capability disclosure (503) instead of the admin-surface refusal
    // (401). `/security` stands on the same anonymous-deny floor as `/data`,
    // `/meta`, `/actions` and `/automation` (ADR-0056 D2 → #3963) — see
    // `domains/automation.ts`, which already gates ahead of its own
    // `capabilityUnavailable` for the same reason, and `domains/ai.ts`
    // (#7653/#7910), the sibling inversion this hoist mirrors. No route-level
    // `auth: false` opt-out exists on this domain, so there is a single
    // consult site and no loop to re-enter.
    //
    // Admin surface — anonymous is denied UNCONDITIONALLY (#2567, #3963):
    // even before the opt-out was retired this seam never honoured it, so an
    // anonymous caller could never list or confirm audience bindings. Shares
    // the decision + body with every other HTTP seam.
    //
    // [#4127 batch 3] The `!ec` arm is BEHAVIOUR-PRESERVING, not a new gate: with
    // no execution context, `shouldDenyAnonymous` already denied — it sees no
    // `userId`/`isSystem`, and its allowlist arm needs a non-empty `path` this
    // seam never passes, so it fell through to `return true`. What it did not do
    // is narrow `ec` itself, because it only ever read `ec?.userId`. So the
    // contract's requirement — `confirmAudienceBindingSuggestion(callerContext:
    // SecurityContext, …)`, non-optional precisely because a WRITE needs a
    // caller identity, unlike the optional one on the read — could not be seen
    // to hold even though it did. Checking `ec` directly makes the invariant
    // legible to the compiler and to the next reader. The hoist changes WHEN
    // this decides, not WHAT — the arm itself is unchanged.
    if (!ec || shouldDenyAnonymous({ userId: ec.userId, isSystem: ec.isSystem })) {
        return {
            handled: true,
            response: deps.error(ANONYMOUS_DENY_MESSAGE, ANONYMOUS_DENY_STATUS, { code: ANONYMOUS_DENY_CODE }),
        };
    }
    // [#24151] The body is read once the baseline above has admitted the
    // caller, never ahead of it (`../deferred-request-body.ts`).
    _body = readDispatchedBody(_body);

    // [ADR-0126 §3 regime C, ADR-0131 D3/D6] THE CATALOG ACTIVATION DOOR —
    // switch a position or a permission set on/off for this deployment, which
    // is a `sys_metadata_activation` row and nothing else. Answered ahead of
    // the `security` service probe because it does not use that service: it
    // writes the ledger through the engine, behind the same two authority
    // gates as the flow and action doors (`./catalog-activation.ts`).
    // split+filter, as below, so no regex runs over request-controlled input.
    const activationParts = path.split('/').filter(Boolean);
    if (isCatalogActivationWrite(activationParts, method.toUpperCase())) {
        return handleCatalogActivationWrite(deps, activationParts, _body, context, query);
    }

    // [ADR-0126 §7.1] THE PERMISSION-SET CLONE DOOR — copy a set's whole
    // definition under a new name. Answered ahead of the `security` service
    // probe for the activation door's reason: it does not use that service. It
    // reads the security catalog and saves through the metadata protocol,
    // behind the metadata door's own authority (`./permission-set-clone.ts`).
    if (isPermissionSetCloneWrite(activationParts, method.toUpperCase())) {
        return handlePermissionSetCloneWrite(deps, activationParts, _body, context, query);
    }

    // [ADR-0168 D3.3] THE PERMISSION-SET ADJUSTMENT DOOR — an installed app's
    // set as the administrator edited it, stored as the cells that differ
    // from the app's (`./permission-set-adjustment.ts`).
    if (isPermissionSetAdjustmentWrite(activationParts, method.toUpperCase())) {
        return handlePermissionSetAdjustmentWrite(deps, activationParts, _body, context, query);
    }

    // [ADR-0168 D3.2] THE POSITION ADJUSTMENT DOOR — an installed app's
    // position as the administrator adjusted it: the sets added and the app's
    // sets left out (`./position-adjustment.ts`).
    if (isPositionAdjustmentWrite(activationParts, method.toUpperCase())) {
        return handlePositionAdjustmentWrite(deps, activationParts, _body, context, query);
    }

    // [ADR-0168, epic phase 2] THE ACCESS-IMPACT DOOR — who a proposed
    // access change takes something from or gives something to, per person,
    // read-only (`./access-impact.ts`).
    if (isAccessImpactRequest(activationParts)) {
        return handleAccessImpactRequest(deps, activationParts, method.toUpperCase(), _body, context, query);
    }

    // [ADR-0168 D2, #41803 scope 8] THE ACCESS ADJUSTMENT FINDINGS DOOR —
    // every access adjustment, classified against the apps installed now,
    // read-only (`./access-adjustment-findings.ts`).
    if (isAccessAdjustmentFindingsRequest(activationParts)) {
        return handleAccessAdjustmentFindingsRequest(deps, activationParts, method.toUpperCase(), context, query);
    }

    // [ADR-0168 R8, S30/S46] THE PACKAGE ACCESS CENSUS DOOR — what disabling
    // or uninstalling a package does to access, read-only
    // (`./package-access-census.ts`).
    if (isPackageAccessCensusRequest(activationParts)) {
        return handlePackageAccessCensusRequest(deps, activationParts, method.toUpperCase(), context, query);
    }

    // [ADR-0168 D3.1] THE OBJECT DEFAULT VISIBILITY DOOR — an installed app's
    // object's default visibility as the customer sets it, written key by key
    // through the metadata protocol (`./object-default-visibility.ts`).
    if (isObjectDefaultVisibilityRequest(activationParts, method.toUpperCase())) {
        return handleObjectDefaultVisibilityRequest(deps, activationParts, method.toUpperCase(), _body, context, query);
    }

    // [#4127 batch 3] The `as any` was the only thing between this call and
    // `ISecurityService`. The contract was written, `plugin-security` registers
    // the slot, and all three methods used below were already declared — the
    // slot name simply was not in the ledger, so nothing connected them.
    const service = await deps.resolveService(context, 'security', context.environmentId);
    if (!service || typeof service.listAudienceBindingSuggestions !== 'function') {
        return { handled: true, response: deps.error('Security service not available', 503) };
    }

    const m = method.toUpperCase();
    // split+filter drops leading/trailing/duplicate slashes without a
    // regex over request-controlled input (CodeQL js/polynomial-redos).
    const parts = path.split('/').filter(Boolean);
    if (parts[0] !== 'suggested-bindings') return { handled: false };

    try {
        // GET /security/suggested-bindings
        if (parts.length === 1 && m === 'GET') {
            // [#4127 batch 3] `status` was `String(query.status)` — any request
            // string, handed to a service whose contract declares exactly three
            // values, and from there straight into the query's `where` clause.
            // Not an injection (the `where` is structured, never interpolated),
            // but `?status=garbage` matched no row and returned an empty list,
            // which reads as "there are no suggestions" rather than "your filter
            // was not a status". Rejecting is the honest answer, and the only
            // one that keeps the call inside the contract.
            //
            // [#7678] The predicate and its wording moved to
            // `@objectstack/core`'s security barrel unchanged: the LIVE REST
            // route (`rest-server.ts` → `registerSecurityEndpoints`) is a second
            // seam onto this same service call and was still forwarding
            // `?status=` unvalidated, so the empty-list arm described above was
            // reachable there. One owner, two callers — not two copies.
            // [#23214] `status` and `packageId` are each ONE value: the names, in
            // their order, that `RestServer`'s twin of this route declares to
            // `refuseRepeatedQueryParams`. A repeat was joined by `String()`
            // below, so a repeated `packageId` filtered on a package no row has
            // (an empty 200) and a repeated `status` was refused as an unknown
            // status. Refused with the multiplicity sentence, before the
            // service is asked; a one-element array is one occurrence.
            for (const name of ['status', 'packageId'] as const) {
                const raw = query?.[name];
                if (!Array.isArray(raw)) continue;
                if (raw.length > 1) {
                    return {
                        handled: true,
                        response: deps.error(repeatedQueryParamMessage(name, raw.length), 400, { code: 'VALIDATION_ERROR' }),
                    };
                }
                query[name] = raw[0];
            }
            const rawStatus = query?.status ? String(query.status) : undefined;
            if (rawStatus !== undefined && !isAudienceBindingSuggestionStatus(rawStatus)) {
                return {
                    handled: true,
                    response: deps.error(unknownAudienceBindingSuggestionStatusMessage(rawStatus), 400),
                };
            }
            const packageId = query?.packageId ? String(query.packageId) : undefined;
            const result = await service.listAudienceBindingSuggestions(ec, { status: rawStatus, packageId });
            return { handled: true, response: deps.success(result) };
        }

        // POST /security/suggested-bindings/:id/confirm|dismiss|reopen
        if (parts.length === 3 && m === 'POST') {
            const id = decodePathSegment(parts[1], 'suggestion id');
            if (parts[2] === 'confirm') {
                const result = await service.confirmAudienceBindingSuggestion(ec, id);
                return { handled: true, response: deps.success(result) };
            }
            if (parts[2] === 'dismiss') {
                const result = await service.dismissAudienceBindingSuggestion(ec, id);
                return { handled: true, response: deps.success(result) };
            }
            // [#27149] OPTIONAL on the contract: a security service without the
            // door is answered as such, never as a 404 on a mounted route.
            if (parts[2] === 'reopen') {
                if (typeof service.reopenAudienceBindingSuggestion !== 'function') {
                    return catalogNotImplemented(deps, context, 'security_audience_reopen_unsupported');
                }
                const result = await service.reopenAudienceBindingSuggestion(ec, id);
                return { handled: true, response: deps.success(result) };
            }
        }

        return { handled: false };
    } catch (err: any) {
        // The service throws typed errors carrying their HTTP status:
        // PermissionDeniedError → 403, SuggestionNotFoundError → 404,
        // SuggestionStateError → 409. Read via `errorFromThrown` so `status`
        // counts too, not just `statusCode` — the rest of the codebase's domain
        // errors use the former (#3867).
        return { handled: true, response: deps.errorFromThrown(err, 500) };
    }
}
