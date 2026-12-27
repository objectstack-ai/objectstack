// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#42621, #42667, ADR-0048, ADR-0150 D3] Whose draft a read naming no
 * package serves where its draft address is ambiguous and no package-unbound
 * draft is stored: the ONE judgment the strict draft read (`?state=draft`),
 * the draft-overlay preview (`?preview=draft`) and the layered read's pending
 * draft layer (`/layers` with drafts) take, so the three doors answer each
 * arrangement alike.
 *
 * The address is the one `strictDraftReadAddress` marks `bestEffort`. With no
 * package-unbound draft stored, that is an item whose active rows are bound
 * to two or more packages, or to none while two or more packages hold drafts.
 * The flag marks the address, not an answer: each door reads the
 * package-unbound draft there first and asks this when it finds none, so no
 * first match is left (ADR-0048 §3.3).
 *
 * The holders are the packages the name's draft rows are bound to, less those
 * that hold no name (ruling 6893582352):
 *
 *  - a type the registry reads by package: counted as the read naming no
 *    package counts them ({@link countedRowHolders}), without a disabled
 *    package and the customization pair of a disabled holder;
 *  - [#42922] any other type: without a disabled package, as `listDrafts`
 *    leaves its draft out. The pair of a disabled holder still counts, as
 *    `listDrafts` still names its draft;
 *  - a `package`: every binding, as a disable never hides one.
 *
 * The judgment:
 *
 *  - two or more → `refused`: `409 RESOURCE_CONFLICT`,
 *    `ambiguous-in-environment`, naming them (ruling 6893582352 on #33264);
 *  - one → `served`: that package's draft, read at its address, so the
 *    `version` the strict read gives is that row's;
 *  - none (no draft is bound to a package that counts) → `none`: no pending
 *    draft.
 *
 * The draft save, the per-item publish and the draft discard naming no
 * package do not ask this, and can answer differently. At an ambiguous
 * address they take the row-held base's draft where there is one
 * (`packagelessRowHeldBaseAddress`), then judge the address's own
 * candidates, which are the active rows' bindings where those are two or
 * more packages. For a type the registry reads by package, all three act at
 * the one enabled holder beside a disabled package, counting the registry's
 * holders of the name too (`soleEnabledRowHolder`). All three refuse two or
 * more enabled draft holders of an item with no active row, as this does.
 *
 * [#42708] A name whose draft address is not ambiguous never asks this: its
 * one draft is judged by `withheldByDisable` (`protocol-meta-item-face.ts`),
 * so a disabled package's lone draft is no pending draft on the three doors.
 * That judgment withholds a draft of any type but `package`.
 *
 * Before (#23715), each door served the first draft row the store returned,
 * of any package, the strict read with `version: null`.
 */

import { PackageScopedNameRefusedError, type PackageScopedRefusal } from '@objectstack/core';
import { pluralToSingular } from '@objectstack/spec/shared';
import { countedRowHolders } from './protocol-enabled-holders.js';
import type { ProtocolHost } from './protocol-host.js';

/** What {@link judgeAmbiguousDraftHolders} answers a draft door. */
export type DraftHolderJudgment =
    | { readonly kind: 'served'; readonly packageId: string }
    | { readonly kind: 'refused'; readonly error: PackageScopedNameRefusedError }
    | { readonly kind: 'none' };

/** The judgment above, for `(type, name, member)`; `type` in either spelling. */
export async function judgeAmbiguousDraftHolders(
    host: Pick<ProtocolHost, 'engine' | 'packagelessAddress'>,
    type: string,
    name: string,
    member: string | undefined,
): Promise<DraftHolderJudgment> {
    const singularType = pluralToSingular(type);
    const bound = (await host.packagelessAddress(singularType, name, member, 'draft')).candidates;
    const holders = draftHoldersOf(host, singularType, name, bound);
    if (holders.length > 1) return { kind: 'refused', error: draftHoldersRefusal(singularType, name, holders) };
    if (holders.length === 1) return { kind: 'served', packageId: holders[0] };
    return { kind: 'none' };
}

/**
 * [#43283] Whether `packageId` counts as a holder of `(type, name)` for the
 * draft reads, by the rule above: a disabled package does not.
 */
export function holdsDraft(host: Pick<ProtocolHost, 'engine'>, type: string, name: string, packageId: string): boolean {
    return draftHoldersOf(host, type, name, [packageId]).length > 0;
}

/** The packages among `bound` that hold a draft of `(type, name)`; the module docblock has the rule. */
function draftHoldersOf(host: Pick<ProtocolHost, 'engine'>, type: string, name: string, bound: readonly string[]): string[] {
    if (type === 'package') return [...bound];
    const registry = host.engine?.registry as {
        readsByPackage?(type: string): boolean;
        isPackageDisabled?(id: string): boolean;
    } | undefined;
    if (registry?.readsByPackage?.(type) === true) return countedRowHolders(host, type, name, bound);
    return bound.filter((id) => registry?.isPackageDisabled?.(id) !== true);
}

/**
 * The refusal of a name whose drafts two or more packages hold: the envelope
 * the published read gives a name two packages hold (`ambiguous-in-environment`,
 * the holders as sorted package candidates), with a sentence that says what is
 * held is a draft.
 */
function draftHoldersRefusal(type: string, name: string, holders: readonly string[]): PackageScopedNameRefusedError {
    const sorted = [...holders].sort();
    const named = sorted.map((id) => `'${id}'`).join(', ');
    return new PackageScopedNameRefusedError({
        status: 'refused',
        reason: 'ambiguous-in-environment',
        type: type as PackageScopedRefusal['type'],
        name,
        callerPackageId: null,
        candidates: sorted.map((packageId) => ({ kind: 'package' as const, packageId })),
        message: `Drafts of ${type} '${name}' are held by ${sorted.length} packages in this environment and the draft read `
            + `names no package: ${named}. Nothing picks one of them: name the package, with ?package= on the REST door `
            + `or packageId in process. Nothing was served.`,
    });
}
