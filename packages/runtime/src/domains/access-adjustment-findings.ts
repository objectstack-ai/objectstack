// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0168 D2, #41803 scope 8] THE ACCESS ADJUSTMENT FINDINGS DOOR — the
 * customer's access adjustments as they stand against the apps installed
 * now, read-only:
 *
 *   GET /security/access-adjustment-findings
 *
 * The one read Setup's upgrade notices (#41804) list. Every cell of every
 * adjustment row of every app's paired `.custom` package (an
 * `object_extension` that writes `sharingModel`, a `position_extension`, a
 * `permission_extension`) is classified by THE classification the upgrade
 * plan and the boot report read (`classifyAccessAdjustments`,
 * `@objectstack/core`), against the app body the registry installed — the
 * boot report's side, so the door and the boot report give the same
 * findings. The fail-open classes (`orphan_tightening_lost`,
 * `in_force_wider_than_app`) come first and carry `requiresAcknowledgement`.
 *
 * A set an app's upgrade added to a position the customer adjusts
 * (`vendor_added_set`, S32) is known only to the upgrade that added it, so
 * this door, which reads the installed version alone, does not list it. Its
 * replay from the marketplace install door's record (ruling 7877990623) is
 * left to the change that brings that record.
 *
 * ## The answer
 *
 * `{ findings, apps }`: `findings` in listing order
 * (`compareAccessAdjustmentFindings`), each an `AccessAdjustmentFinding`;
 * `apps`, one entry per app with an adjustment row, `{ package,
 * customizationPackage, version? }` — the installed version the findings were
 * judged against. Nothing is written, cleaned or re-targeted.
 *
 * ## Refused
 *
 *  - `403`: no `manage_metadata` (or `isSystem`), asked through
 *    `metaWriteCapabilityVerdict` before anything is read — the holders of
 *    the doors that act on a finding — and the walled catalog refusal under
 *    `isolated` / `group`. The domain-wide anonymous floor answers 401 first;
 *  - `400 VALIDATION_ERROR`: any query parameter (the set is closed and
 *    empty), or a path below the segment;
 *  - `503 SERVICE_UNAVAILABLE`: no registry to read, or a registry read that
 *    throws. An unread row is never "no adjustment".
 */

import { metaWriteCapabilityVerdict, walledCatalogWriteVerdict } from '@objectstack/metadata-core';
import { unknownQueryParamRefusalMessage } from '@objectstack/rest';
import { customizationPackageId } from '@objectstack/spec/kernel';
import {
    POSITION_EXTENSION_TYPE,
    appAccessSideOf,
    classifyAccessAdjustments,
    readAccessAdjustmentRows,
    type AccessAdjustmentFinding,
    type AccessAdjustmentRegistry,
} from '@objectstack/core';
import { readEffectiveTenancyPosture } from './activation-gate.js';
import type { HttpProtocolContext, HttpDispatcherResult } from '../http-dispatcher.js';
import type { DomainHandlerDeps } from '../domain-handler-registry.js';

/** The door's path segment under `/security`. */
export const ACCESS_ADJUSTMENT_FINDINGS_SEGMENT = 'access-adjustment-findings';

/** [AGENTS route rule 5] The closed query set: the door reads none. */
export const ACCESS_ADJUSTMENT_FINDINGS_QUERY_PARAMS: readonly string[] = Object.freeze([]);

type FindingsRegistry = AccessAdjustmentRegistry & { getPackage?(id: string): { manifest?: unknown } | undefined };

/** One app the findings were judged against. */
export interface AccessAdjustmentFindingsApp {
    package: string;
    customizationPackage: string;
    version?: string;
}

/** The door's answer. */
export interface AccessAdjustmentFindingsAnswer {
    findings: AccessAdjustmentFinding[];
    apps: AccessAdjustmentFindingsApp[];
}

/** Does this request belong to the door? Any method under the segment (the arm refuses all but GET). */
export function isAccessAdjustmentFindingsRequest(parts: readonly string[]): boolean {
    return parts[0] === ACCESS_ADJUSTMENT_FINDINGS_SEGMENT;
}

/**
 * The findings, pure over the registry: the boot report's reading
 * (`readBootAdjustments`, `@objectstack/plugin-security`) — the rows of every
 * pair whose app is registered, against the body it registered. Throws when
 * the registry read throws.
 */
export function collectAccessAdjustmentFindings(registry: FindingsRegistry): AccessAdjustmentFindingsAnswer {
    const manifestOf = (base: string) => registry.getPackage?.(base)?.manifest;
    // A pair whose app is not registered at all has nothing installed to be judged against.
    const rows = readAccessAdjustmentRows(registry).filter((row) => manifestOf(row.base) !== undefined);
    const findings = classifyAccessAdjustments(rows, { current: (base) => appAccessSideOf(manifestOf(base)) });

    const apps: AccessAdjustmentFindingsApp[] = [];
    for (const base of [...new Set(rows.map((row) => row.base))].sort()) {
        const pair = customizationPackageId(base);
        const version = (manifestOf(base) as { version?: unknown } | undefined)?.version;
        apps.push({
            package: base,
            customizationPackage: pair.ok ? pair.value : `${base}.custom`,
            ...(typeof version === 'string' && version !== '' ? { version } : {}),
        });
    }
    return { findings, apps };
}

const unavailable = (deps: DomainHandlerDeps, message: string): HttpDispatcherResult =>
    ({ handled: true, response: deps.error(message, 503, { code: 'SERVICE_UNAVAILABLE' }) });

/** `GET /security/access-adjustment-findings`. */
export async function handleAccessAdjustmentFindingsRequest(
    deps: DomainHandlerDeps,
    parts: readonly string[],
    method: string,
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
        return { handled: true, response: deps.error('Reading the access adjustment findings requires the `manage_metadata` capability.', 403) };
    }
    const walled = walledCatalogWriteVerdict({
        type: POSITION_EXTENSION_TYPE,
        tenancyPosture: await readEffectiveTenancyPosture(deps, context),
        isSystem: ec?.isSystem === true,
        callerPosture: ec?.posture,
    });
    if (!walled.allowed) return { handled: true, response: deps.error(walled.message, 403) };

    try {
        // ── shape: path, method, query ──────────────────────────────────────
        if (parts.length !== 1 || method !== 'GET') {
            return { handled: true, response: deps.error('Path must be GET /security/access-adjustment-findings', 400) };
        }
        const unknownQuery = unknownQueryParamRefusalMessage(query, ACCESS_ADJUSTMENT_FINDINGS_QUERY_PARAMS);
        if (unknownQuery !== undefined) {
            return { handled: true, response: deps.error(unknownQuery, 400, { code: 'VALIDATION_ERROR' }) };
        }

        // ── the registry ────────────────────────────────────────────────────
        if (!context.environmentId) {
            const def = deps.getDefaultEnvironmentId();
            if (def) context.environmentId = def;
        }
        const ql: any = (await deps.resolveProjectKernelObjectQL(context))
            ?? await deps.getObjectQL(context, context.environmentId);
        const registry: FindingsRegistry | undefined = ql?.registry;
        if (!registry || typeof registry.listItems !== 'function') {
            return unavailable(deps, 'No data engine is bound to this deployment, so no access adjustment can be read.');
        }

        let answer: AccessAdjustmentFindingsAnswer;
        try {
            answer = collectAccessAdjustmentFindings(registry);
        } catch (err: any) {
            return unavailable(
                deps,
                `Cannot read the access adjustments (${err?.message ?? String(err)}). Refusing rather than answering `
                + 'from a read that did not happen.',
            );
        }
        return { handled: true, response: deps.success(answer) };
    } catch (err: any) {
        return { handled: true, response: deps.errorFromThrown(err, 500) };
    }
}
