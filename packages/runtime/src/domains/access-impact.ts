// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0168, epic phase 2] THE ACCESS-IMPACT DOOR — before an access change
 * is saved, who actually loses or gains what:
 *
 *   POST /security/access-impact
 *        body `AccessImpactRequestSchema` (`@objectstack/spec/security`):
 *        exactly one of `positionExtension` (a proposed `position_extension`
 *        body), `permissionSet: { name, package?, content }` (an installed
 *        app's set as edited, whole — `content` is the body the adjustment
 *        door takes as `permissionSet`) or `sharingModel: { object,
 *        sharingModel }`; and the page, `limit` (default 50) and `offset`.
 *
 * It answers `AccessImpactAnswerSchema`: per person, what is lost or gained
 * and every other source that still gives what the change touches; counts
 * (holders, unchanged, still allowed by another source); linkage notices; the
 * changed sets that carry row-level rules, named and not evaluated.
 *
 * ## Read-only
 *
 * POST only because the proposal is a body. It writes nothing: no metadata
 * row, no history row, no cache entry. The proposal is judged as the doors
 * that would save it judge it — the position must be one an installed app
 * ships and an adjustment may target (`adjustablePositionOwner`), the set
 * likewise (`adjustablePermissionSetOwner`, then `derivePermissionSetAdjustment`
 * refuses what the adjustment door refuses, and `keepStoredCells` keeps the
 * stored cells it keeps), the object one whose default
 * visibility takes an adjustment (`objectDefaultVisibilityEntry`) — and the
 * computation is `computeAccessImpact` (`@objectstack/core`): the one position
 * function and the composed catalog, never a second composition.
 *
 * One proposal a saving door takes is refused here: a default visibility that
 * says "own company", as the value now or the proposed one (`company_not_previewed`).
 * What it takes or gives depends on the company each record is marked with, and
 * the answer has no word for that, so no list is better than a wrong one.
 *
 * ## Authority
 *
 * The metadata door's own, as the doors that would save the change ask it:
 * `manage_metadata` (or `isSystem`) through `metaWriteCapabilityVerdict`, and
 * the walled catalog refusal, both before anything is read. The query set is
 * closed and empty.
 */

import {
    AccessImpactRequestSchema,
    ACCESS_IMPACT_DEFAULT_LIMIT,
    type AccessImpactRequestParsed,
} from '@objectstack/spec/security';
import { isCompanySharingModel } from '@objectstack/spec/data';
import { customizationPackageId } from '@objectstack/spec/kernel';
import type { ISecurityService } from '@objectstack/spec/contracts';
import { metaWriteCapabilityVerdict, walledCatalogWriteVerdict } from '@objectstack/metadata-core';
import { unknownQueryParamRefusalMessage } from '@objectstack/rest';
import {
    POSITION_EXTENSION_TYPE,
    adjustablePermissionSetOwner,
    adjustablePositionOwner,
    computeAccessImpact,
    derivePermissionSetAdjustment,
    keepStoredCells,
    positionGrantedSets,
    proposedPositionGrantedSets,
    securityCatalogReaderOf,
    type AccessImpactPlan,
} from '@objectstack/core';
import { readEffectiveTenancyPosture } from './activation-gate.js';
import { refusedNameAnswer, resolvePermissionSetAddress } from './catalog-activation.js';
import { objectDefaultVisibilityEntry } from './object-default-visibility.js';
import { fieldsFromZodIssues, validationFailure } from '../validation-failure.js';
import type { HttpProtocolContext, HttpDispatcherResult } from '../http-dispatcher.js';
import type { DomainHandlerDeps } from '../domain-handler-registry.js';

/** The door's path segment under `/security`. */
export const ACCESS_IMPACT_SEGMENT = 'access-impact';

/** [AGENTS route rule 5] The closed query set: the door reads none; the page is in the body. */
export const ACCESS_IMPACT_QUERY_PARAMS: readonly string[] = Object.freeze([]);

type AnyRecord = Record<string, unknown>;

const isRecord = (value: unknown): value is AnyRecord =>
    typeof value === 'object' && value !== null && !Array.isArray(value);

/** Does this request belong to the door? Any method under the segment (the arm refuses all but POST). */
export function isAccessImpactRequest(parts: readonly string[]): boolean {
    return parts[0] === ACCESS_IMPACT_SEGMENT;
}

/** The answer of a proposal no door would save: 400, nothing read past it. */
function refused(deps: DomainHandlerDeps, message: string, reason: string): HttpDispatcherResult {
    return { handled: true, response: deps.error(message, 400, { code: 'VALIDATION_ERROR', reason }) };
}

const unavailable = (deps: DomainHandlerDeps, message: string): HttpDispatcherResult =>
    ({ handled: true, response: deps.error(message, 503, { code: 'SERVICE_UNAVAILABLE' }) });

/** `POST /security/access-impact`. */
export async function handleAccessImpactRequest(
    deps: DomainHandlerDeps,
    parts: readonly string[],
    method: string,
    body: unknown,
    context: HttpProtocolContext,
    query?: unknown,
): Promise<HttpDispatcherResult> {
    // ── authority, before anything is read ──────────────────────────────────
    const ec: any = context.executionContext;
    const verdict = metaWriteCapabilityVerdict({
        isSystem: ec?.isSystem === true,
        systemPermissions: ec?.systemPermissions,
        operation: 'save',
    });
    // The verdict's own text speaks of saving; this door saves nothing, so it
    // names what was asked for.
    if (!verdict.allowed) {
        return { handled: true, response: deps.error('Reading the impact of a proposed access change requires the `manage_metadata` capability.', 403) };
    }
    const walled = walledCatalogWriteVerdict({
        type: POSITION_EXTENSION_TYPE,
        tenancyPosture: await readEffectiveTenancyPosture(deps, context),
        isSystem: ec?.isSystem === true,
        callerPosture: ec?.posture,
    });
    if (!walled.allowed) return { handled: true, response: deps.error(walled.message, 403) };

    try {
        // ── shape: path, method, query, body ────────────────────────────────
        if (parts.length !== 1 || method !== 'POST') {
            return { handled: true, response: deps.error('Path must be POST /security/access-impact', 400) };
        }
        const unknownQuery = unknownQueryParamRefusalMessage(query, ACCESS_IMPACT_QUERY_PARAMS);
        if (unknownQuery !== undefined) {
            return { handled: true, response: deps.error(unknownQuery, 400, { code: 'VALIDATION_ERROR' }) };
        }
        const parsed = AccessImpactRequestSchema.safeParse(body ?? {});
        if (!parsed.success) {
            throw validationFailure(
                'The body names exactly one proposed change — { positionExtension } (a position_extension body), '
                + '{ permissionSet: { name, package?, content } } (the set as edited, whole) or '
                + '{ sharingModel: { object, sharingModel } } — and optionally { limit, offset }.',
                fieldsFromZodIssues(parsed.error.issues as any, body),
            );
        }
        const request: AccessImpactRequestParsed = parsed.data;

        // ── the engine, the catalog, the security service ───────────────────
        if (!context.environmentId) {
            const def = deps.getDefaultEnvironmentId();
            if (def) context.environmentId = def;
        }
        const ql: any = (await deps.resolveProjectKernelObjectQL(context))
            ?? await deps.getObjectQL(context, context.environmentId);
        const registry: any = ql?.registry;
        const catalog = ql ? securityCatalogReaderOf(ql) : undefined;
        if (!catalog || !registry) {
            return unavailable(deps, 'No security catalog is bound to this deployment\'s data engine, so the impact of a change cannot be read.');
        }
        const security = await deps.resolveService(context, 'security', context.environmentId) as ISecurityService | undefined;
        const resolvePermissionSetsForContext = security?.resolvePermissionSetsForContext?.bind(security);
        if (typeof resolvePermissionSetsForContext !== 'function') {
            return unavailable(deps, 'The security service cannot resolve a person\'s permission sets here, so the impact of a change cannot be read.');
        }
        const baseline = await deps.resolveService(context, 'security.baselinePermissionSets', context.environmentId);

        // ── the proposal, judged as the door that would save it judges it ───
        let plan: AccessImpactPlan;
        if ('positionExtension' in request) {
            const proposal = request.positionExtension;
            const position = await catalog.resolve('position', proposal.extend);
            if (!position) {
                return { handled: true, response: deps.error(`Position '${proposal.extend}' has no definition, so nothing distributes through it.`, 404) };
            }
            const owner = adjustablePositionOwner(registry, position);
            const pair = owner === undefined ? undefined : customizationPackageId(owner);
            if (owner === undefined || !pair?.ok) {
                return refused(deps,
                    `Position '${proposal.extend}' takes no adjustment: only a position an installed app ships is adjusted. `
                    + 'An audience, a built-in identity position, a platform position and a position authored here are not.',
                    'not_adjustable');
            }
            plan = {
                kind: 'position_extension',
                position,
                package: owner,
                before: await positionGrantedSets(catalog, position),
                after: await proposedPositionGrantedSets(catalog, position, {
                    packageId: pair.value, addSets: proposal.addSets ?? [], removeSets: proposal.removeSets ?? [],
                }),
            };
        } else if ('permissionSet' in request) {
            const { name, package: packageId, content } = request.permissionSet;
            const address = await resolvePermissionSetAddress(catalog, name, packageId);
            if (address.status === 'refused') return refusedNameAnswer(deps, address.refusal);
            if (address.status === 'not-found') {
                return { handled: true, response: deps.error(`Permission set '${name}' has no definition, so nobody holds it.`, 404) };
            }
            const entry = address.entry;
            const owner = adjustablePermissionSetOwner(registry, entry.packageId);
            const app = owner === undefined ? undefined : registry.getArtifactItem?.('permission', name, owner);
            if (owner === undefined || !isRecord(app)) {
                return refused(deps,
                    `Permission set '${name}' takes no adjustment: only a set an installed app ships is adjusted in place.`,
                    'not_adjustable');
            }
            const derived = derivePermissionSetAdjustment({ name, app, inForce: entry.definition, edited: content });
            if (!derived.ok) {
                return {
                    handled: true,
                    response: deps.error(derived.refusal.message, 400, {
                        code: 'VALIDATION_ERROR', reason: derived.refusal.reason, path: derived.refusal.path,
                    }),
                };
            }
            // The set the adjustment door would leave in force: it keeps the stored
            // cells the request leaves alone, and a field entry it keeps still
            // votes on the field beside the holder's other sets.
            const stored = entry.adjustment?.status === 'adjusted' && isRecord(entry.adjustment.extension) ? entry.adjustment.extension : undefined;
            const derivation = stored !== undefined
                ? keepStoredCells({ app, inForce: entry.definition, edited: content, stored, derivation: derived.derivation })
                : derived.derivation;
            plan = {
                kind: 'permission_set', name, packageId: entry.packageId ?? null, package: owner,
                before: entry.definition, after: derivation.composed,
            };
        } else {
            const { object, sharingModel } = request.sharingModel;
            const entry = objectDefaultVisibilityEntry(registry, object);
            if (!entry) {
                return { handled: true, response: deps.error(`No installed package ships object '${object}', so its default visibility is its own declaration.`, 404) };
            }
            if (!entry.adjustable) {
                return refused(deps, `Object '${object}' takes no default visibility adjustment (${entry.reason}).`, entry.reason ?? 'not_adjustable');
            }
            const to = sharingModel ?? entry.appDefault;
            const company = [entry.effective, to].find(isCompanySharingModel);
            if (company !== undefined) {
                return refused(deps,
                    `The impact of a default visibility that names a record's own company ('${company}') cannot be previewed yet, so nobody is listed. Saving the change is not affected.`,
                    'company_not_previewed');
            }
            plan = {
                kind: 'sharing_model', object, ...(entry.package ? { package: entry.package } : {}),
                from: entry.effective, to,
            };
        }

        // ── the impact ──────────────────────────────────────────────────────
        const tenantId = typeof ec?.tenantId === 'string' && ec.tenantId !== '' ? ec.tenantId : undefined;
        const answer = await computeAccessImpact({
            ql,
            tenantId,
            plan,
            resolveSets: (ctx) => resolvePermissionSetsForContext(ctx),
            baselinePermissionSets: Array.isArray(baseline) ? baseline.filter((n: unknown): n is string => typeof n === 'string') : [],
            limit: request.limit ?? ACCESS_IMPACT_DEFAULT_LIMIT,
            offset: request.offset ?? 0,
        });
        return { handled: true, response: deps.success(answer) };
    } catch (err: any) {
        return { handled: true, response: deps.errorFromThrown(err, 500) };
    }
}
