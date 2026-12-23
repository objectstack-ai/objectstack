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
 * (`vendor_added_set`, S32) is known only to the upgrade that added it: the
 * installed version alone cannot tell it from a set the app always granted.
 * The marketplace install door records it in the app's ledger entry at a
 * managed upgrade and serves that record read-only as
 * `marketplace.accessUpgradeRecord`; this door replays it from there (ruling
 * 7877990623, 「升级时记一笔,升级后回放」), for each position the customer
 * still adjusts, exactly as the boot report does (`readBootAdjustments`,
 * `@objectstack/plugin-security`). The record stands until the app's next
 * install replaces it. An app with an adjusted position that the door never
 * installed (loaded from code), or a deployment with no door, has no record:
 * it is named in `planOnlyVendorAddedSets`, since only its upgrade plan lists
 * S32.
 *
 * The same record names the adjusted cells the app's last upgrade left as they
 * were, with nothing owed on them before it. A finding on such a cell, on a row
 * not written since (same `basedOn`), carries `unchanged: true`. It is still
 * listed: only the upgrade notices page leaves it out. Without a record nothing
 * is marked.
 *
 * ## The answer
 *
 * `{ findings, apps, planOnlyVendorAddedSets? }`: `findings` in listing order
 * (`compareAccessAdjustmentFindings`), each an `AccessAdjustmentFinding` with
 * its row's `basedOn` beside it when the row records one (#41804);
 * `apps`, one entry per app with an adjustment row, `{ package,
 * customizationPackage, version? }` — the installed version the findings were
 * judged against; `planOnlyVendorAddedSets`, present only when not empty, the
 * apps with an adjusted position and no install record. Nothing is written,
 * cleaned or re-targeted.
 *
 * ## Refused
 *
 *  - `403`: no `manage_metadata` (or `isSystem`), asked through
 *    `metaWriteCapabilityVerdict` before anything is read — the holders of
 *    the doors that act on a finding — and the walled catalog refusal under
 *    `isolated` / `group`. The domain-wide anonymous floor answers 401 first;
 *  - `400 VALIDATION_ERROR`: any query parameter (the set is closed and
 *    empty), or a path below the segment;
 *  - `503 SERVICE_UNAVAILABLE`: no registry to read, a registry read that
 *    throws, or an install record that is registered but cannot be read. An
 *    unread row is never "no adjustment", and an unread record is never "the
 *    app added nothing".
 */

import { metaWriteCapabilityVerdict, walledCatalogWriteVerdict } from '@objectstack/metadata-core';
import { unknownQueryParamRefusalMessage } from '@objectstack/rest';
import { customizationPackageId } from '@objectstack/spec/kernel';
import {
    POSITION_EXTENSION_TYPE,
    appAccessSideOf,
    classifyAccessAdjustments,
    compareAccessAdjustmentFindings,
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

/**
 * A finding as the door serves it: the classification's, plus the `basedOn`
 * of the row it was read from (#41804, ruling 7910347415 item 3), the app
 * version the adjustment was last written or kept under. Absent when the row
 * records none. Only the upgrade notices page reads it (a finding whose row is
 * based on the installed version is not an upgrade's); classification, the
 * upgrade plan and the boot report do not.
 */
export type AccessAdjustmentFindingServed = AccessAdjustmentFinding & { basedOn?: string };

/** The door's answer. */
export interface AccessAdjustmentFindingsAnswer {
    findings: AccessAdjustmentFindingServed[];
    apps: AccessAdjustmentFindingsApp[];
    /** The apps with an adjusted position and no install record: S32 is listed by their upgrade plan only. */
    planOnlyVendorAddedSets?: string[];
}

/**
 * [ruling 7877990623, S32] The service name the marketplace install door
 * registers its install record under (`marketplace-install-local-plugin.ts`;
 * the boot report reads the same name, `access-upgrade-report.ts`).
 */
export const ACCESS_UPGRADE_RECORD_SERVICE = 'marketplace.accessUpgradeRecord';

/** The install record, read-only, as the door serves it. */
export interface AccessUpgradeRecordReader {
    /** The sets the app's last install added to a position the customer adjusted; `undefined`: the door never installed it. */
    vendorAddedSets(packageId: string): ReadonlyArray<{ position: string; set: string }> | undefined;
    /** The adjusted cells the app's last upgrade left as they were; absent from an older door. */
    unchangedAdjustments?(packageId: string): ReadonlyArray<{ type: string; name: string; cell: string; basedOn: string }> | undefined;
}

/** Does this request belong to the door? Any method under the segment (the arm refuses all but GET). */
export function isAccessAdjustmentFindingsRequest(parts: readonly string[]): boolean {
    return parts[0] === ACCESS_ADJUSTMENT_FINDINGS_SEGMENT;
}

/**
 * The findings, pure over the registry and the install record: the boot
 * report's reading (`readBootAdjustments`, `@objectstack/plugin-security`) —
 * the rows of every pair whose app is registered, against the body it
 * registered, then S32 replayed from `record` for each position the customer
 * still adjusts. Throws when the registry or the record read throws.
 */
export function collectAccessAdjustmentFindings(
    registry: FindingsRegistry,
    record?: AccessUpgradeRecordReader,
): AccessAdjustmentFindingsAnswer {
    const manifestOf = (base: string) => registry.getPackage?.(base)?.manifest;
    // A pair whose app is not registered at all has nothing installed to be judged against.
    const rows = readAccessAdjustmentRows(registry).filter((row) => manifestOf(row.base) !== undefined);
    const findings = classifyAccessAdjustments(rows, { current: (base) => appAccessSideOf(manifestOf(base)) });

    // S32: what the app's last install added to a position the customer still adjusts.
    const adjusted = rows.filter((row) => row.type === POSITION_EXTENSION_TYPE);
    const planOnly: string[] = [];
    for (const base of [...new Set(adjusted.map((row) => row.base))].sort()) {
        const recorded = record?.vendorAddedSets(base);
        if (recorded === undefined) {
            planOnly.push(base);
            continue;
        }
        for (const { position, set } of recorded) {
            if (!adjusted.some((row) => row.base === base && row.name === position)) continue;
            findings.push({
                class: 'vendor_added_set', type: POSITION_EXTENSION_TYPE, name: position, package: base, set,
                requiresAcknowledgement: false,
            });
        }
    }
    findings.sort(compareAccessAdjustmentFindings);

    // Each finding carries its row's `basedOn` (a row with no readable body records none).
    const basedOnOf = new Map<string, string>();
    for (const row of rows) {
        const based = row.body?.basedOn;
        if (typeof based === 'string' && based !== '') basedOnOf.set(`${row.type}\u0000${row.base}\u0000${row.name}`, based);
    }
    // The cells the app's last upgrade left as they were, each at the `basedOn` its row had then.
    const cellKey = (base: string, f: { type: string; name: string; cell?: string }, basedOn: string): string =>
        JSON.stringify([base, f.type, f.name, f.cell ?? null, basedOn]);
    const unchanged = new Set<string>();
    for (const base of new Set(rows.map((row) => row.base))) {
        for (const cell of record?.unchangedAdjustments?.(base) ?? []) unchanged.add(cellKey(base, cell, cell.basedOn));
    }
    const served: AccessAdjustmentFindingServed[] = findings.map((finding) => {
        const based = basedOnOf.get(`${finding.type}\u0000${finding.package}\u0000${finding.name}`);
        if (based === undefined) return finding;
        return { ...finding, basedOn: based, ...(unchanged.has(cellKey(finding.package, finding, based)) ? { unchanged: true as const } : {}) };
    });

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
    return { findings: served, apps, ...(planOnly.length > 0 ? { planOnlyVendorAddedSets: planOnly } : {}) };
}

/** The record service as resolved: one with the read, else none (a composition without the door). */
function upgradeRecordOf(service: unknown): AccessUpgradeRecordReader | undefined {
    return typeof (service as Partial<AccessUpgradeRecordReader> | undefined)?.vendorAddedSets === 'function'
        ? service as AccessUpgradeRecordReader
        : undefined;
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
            // A record service that is registered but faults is re-raised here, never read as "no door".
            const record = upgradeRecordOf(
                await deps.resolveServiceOrLoud(context, ACCESS_UPGRADE_RECORD_SERVICE, context.environmentId),
            );
            answer = collectAccessAdjustmentFindings(registry, record);
        } catch (err: any) {
            return unavailable(
                deps,
                `Cannot read the access adjustments or the install record (${err?.message ?? String(err)}). Refusing rather than answering `
                + 'from a read that did not happen.',
            );
        }
        return { handled: true, response: deps.success(answer) };
    } catch (err: any) {
        return { handled: true, response: deps.errorFromThrown(err, 500) };
    }
}
