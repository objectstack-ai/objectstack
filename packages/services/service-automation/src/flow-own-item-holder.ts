// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#34402 ruling A 7666203447, #41306] The automation plugin's reader of a
 * package's OWN stored flow: a contender of a flow name that is a stored row
 * of a package shipping no flow of the name, beside another package's shipped
 * flow of it. The boot pull, the `kernel:ready` bind and the re-syncs hand it
 * to the one precedence decision (`resolveFlowPrecedence`, `ownItemOf`), which
 * arms such a row in its own package's slot beside the shipper's.
 *
 * Three questions, all asked of what the server holds, never of a stamp alone:
 *
 *  1. **Which package is the row's?** The stored row's `package_id` column,
 *     which the registry hydration records on the body the boot pull reads
 *     (`storedRowBindingOf`); `null` there is a package-less row, which is
 *     no package's item. The protocol's flow view (the `kernel:ready` bind
 *     and the re-syncs) serves an own item stamped with its package and
 *     carries no binding, so there the stamp names which package to ASK.
 *  2. **Is that package a holder of the name?** The resolver the engine
 *     arms through (`flowNameResolver`, every holder, a disabled package's
 *     included, as the engine's slot table keys them) must refuse the bare
 *     name naming it, so the engine's slots and the registry's holders agree.
 *     A package whose loader set holds the name is the shipper, not this.
 *  3. **Is the row that package's own item?** `isOwnPackageItem`
 *     (`@objectstack/metadata-protocol`), the verdict the reads, the lists
 *     and the hydration ask: a co-owner of the shipper's namespace, its pair,
 *     a dependent on an overridable type, a package with no namespace, an
 *     unlisted package and a row declaring `overrides` are not.
 *
 * [#42773, ADR-0150 D4] Where no holder ships the name, there is no shipper's
 * item to be weighed against, and the third question does not arise: every
 * package's stored flow of it is that package's own, unless the row declares
 * `overrides`. So two writable packages' flows of one name each get a slot.
 */

import type { PluginContext } from '@objectstack/core';
import { isOwnPackageItem, storedRowBindingOf } from '@objectstack/metadata-protocol';
import type { FlowNameResolver } from './engine-registration.js';
import type { FlowOwnItemReader } from './flow-precedence.js';

/** The engine's per-package question over the loader's set (`AutomationEngine#packagedFlowSlotOwner`). */
type LoaderSlotOwner = (name: string, packageId: string) => string | undefined;

/** The package a contender names: its stored row's column where recorded, else its stamp. */
function namedPackageOf(item: unknown): string | undefined {
    const binding = storedRowBindingOf(item);
    if (binding !== undefined) return binding ?? undefined;
    const stamped = (item as { _packageId?: unknown } | null | undefined)?._packageId;
    return typeof stamped === 'string' && stamped !== '' ? stamped : undefined;
}

/**
 * Build the reader. `resolver` is the engine's flow-name resolver; `loaderSlotOwner`
 * the engine's per-package loader question. With no ObjectQL to ask, no contender
 * is an own item, and precedence answers as before.
 */
export function flowOwnItemReader(
    ctx: Pick<PluginContext, 'getService'>,
    resolver: FlowNameResolver,
    loaderSlotOwner: LoaderSlotOwner | undefined,
): FlowOwnItemReader {
    return (name, item) => {
        const packageId = namedPackageOf(item);
        if (packageId === undefined) return undefined;
        if (loaderSlotOwner?.(name, packageId) === packageId) return undefined;
        const holders = resolver(name, null, { includeDisabledPackages: true });
        if (holders?.status !== 'refused') return undefined;
        if (!holders.candidates.some((candidate) => candidate.kind === 'package' && candidate.packageId === packageId)) return undefined;
        const shipped = holders.candidates.some((candidate) =>
            candidate.kind === 'package' && loaderSlotOwner?.(name, candidate.packageId) === candidate.packageId);
        if (!shipped) return (item as { overrides?: unknown }).overrides == null ? packageId : undefined;
        let objectql: unknown;
        try {
            objectql = ctx.getService('objectql');
        } catch {
            return undefined;
        }
        if (!objectql) return undefined;
        return isOwnPackageItem(objectql, 'flow', name, packageId, item) ? packageId : undefined;
    };
}
