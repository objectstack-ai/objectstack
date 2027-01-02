// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#48246] The datasets a written dashboard, report, view or object binds and
 * its reader is refused, asked of the read's own resolution
 * (`resolveCallerPackageAddress`, ADR-0150 D3): the publish gate refuses what
 * the dataset doors would answer `409 RESOURCE_CONFLICT`, and nothing else.
 */

import { PackageScopedNameRefusedError } from '@objectstack/core';
import type { DatasetReadRefusal } from '@objectstack/lint';
import { packageResolutionClosure, type PackageClosureRegistry } from '@objectstack/metadata-core';
import { resolveCallerPackageAddress } from './protocol-exact-qualifier.js';

type Host = Parameters<typeof resolveCallerPackageAddress>[0];

/** The types whose bodies carry a chart or a report bound to a dataset by name, and that are judged on it at publish. */
const BINDS_DATASETS: ReadonlySet<string> = new Set(['dashboard', 'report', 'view', 'object']);

const isRec = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

/** Every name a body binds under a `dataset` key, at any depth: a widget, a report and its blocks, a list view's chart. */
export function boundDatasetNames(body: unknown): string[] {
    const names = new Set<string>();
    const walk = (value: unknown): void => {
        if (Array.isArray(value)) {
            value.forEach(walk);
        } else if (isRec(value)) {
            for (const [key, child] of Object.entries(value)) {
                if (key === 'dataset' && typeof child === 'string' && child !== '') names.add(child);
                else walk(child);
            }
        }
    };
    walk(body);
    return [...names];
}

/** What {@link datasetReadRefusals} is told about the write. */
export interface DatasetBindingWrite {
    readonly type: string;
    readonly body: unknown;
    /** The package written into; `null` for a write that names none, which is read environment-wide. */
    readonly packageId: string | null;
    /** The datasets the same publish batch writes into that package. */
    readonly batchDatasets: readonly unknown[] | undefined;
    /** The datasets one install writes into that package, item by item, by name: judged as a batch's are. */
    readonly planned: readonly string[] | undefined;
    /** The datasets a body carried over from another address binds already: never judged again. */
    readonly carried: readonly string[] | undefined;
    /** The body the write replaces. Read only when a name is refused. */
    readonly liveBody: () => Promise<unknown>;
}

/**
 * Why the reader of the written item is refused each dataset it newly binds.
 * `undefined` when there is none.
 *
 * The reader is the package the item is SERVED under. An override is served
 * under the package it overrides, so its readers resolve datasets as that
 * package, never as the customization package the override is stored in.
 *
 * A name the live item already binds is not judged again, so an item published
 * before this rule stays editable. ⛔ Only the resolution's own refusal counts:
 * a host whose registry cannot answer it refuses nothing here.
 *
 * A name two packages in the closure hold is refused for the item, though the
 * REST query door still answers a user admitted to exactly one of the two
 * (`analytics-dataset-admission-order.ts`): what an item reads may not turn on
 * who opens it. Every other user is answered no dataset: `409` when admitted to
 * both, not found when admitted to neither.
 */
export async function datasetReadRefusals(
    host: Host,
    write: DatasetBindingWrite,
): Promise<ReadonlyMap<string, DatasetReadRefusal> | undefined> {
    if (!BINDS_DATASETS.has(write.type) || !write.packageId) return undefined;
    const overridden = isRec(write.body) && isRec(write.body.overrides) ? write.body.overrides.package : undefined;
    const reader = typeof overridden === 'string' && overridden !== '' ? overridden : write.packageId;
    const overrideIn = reader !== write.packageId ? write.packageId : undefined;
    const inBatch = new Set((write.batchDatasets ?? []).flatMap((ds) => (isRec(ds) && typeof ds.name === 'string' ? [ds.name] : [])).concat(write.planned ?? []));
    const carried = new Set(write.carried);
    const registry = host.engine?.registry as (PackageClosureRegistry & {
        packageScopedHoldersOf?(type: string, name: string): readonly string[] | undefined;
    }) | undefined;

    const refused = new Map<string, DatasetReadRefusal>();
    for (const name of boundDatasetNames(write.body)) {
        if (carried.has(name)) continue;
        // The batch's own dataset, or the install's, is the written package's once it lands.
        if (inBatch.has(name) && overrideIn === undefined) continue;
        const refusal = refusalOf(host, name, reader)
            ?? (inBatch.has(name) && !registry?.packageScopedHoldersOf?.('dataset', name)?.length
                ? { reason: 'outside-closure' as const, holders: [write.packageId] }
                : undefined);
        if (!refusal) continue;
        refused.set(name, {
            ...refusal,
            reader,
            dependents: registry === undefined
                ? []
                : refusal.holders.filter((holder) => packageResolutionClosure(registry, holder).has(reader)),
            ...(overrideIn !== undefined ? { overrideIn } : {}),
        });
    }
    if (refused.size === 0) return undefined;
    for (const held of boundDatasetNames(await write.liveBody())) refused.delete(held);
    return refused.size > 0 ? refused : undefined;
}

function refusalOf(host: Host, name: string, callerPackageId: string): Pick<DatasetReadRefusal, 'reason' | 'holders'> | undefined {
    try {
        resolveCallerPackageAddress(host, { type: 'dataset', name, callerPackageId });
        return undefined;
    } catch (error) {
        if (!(error instanceof PackageScopedNameRefusedError)) return undefined;
        const { reason, candidates } = error.refusal;
        if (reason !== 'outside-closure' && reason !== 'ambiguous-in-closure') return undefined;
        const holders = candidates.flatMap((c) => (c.kind === 'package' ? [c.packageId] : []));
        // A package-less dataset is a row from before ADR-0070, and no
        // declaration reaches it: there is no fix to name, so it is left to the read.
        return holders.length === candidates.length ? { reason, holders } : undefined;
    }
}
