// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#43855, ADR-0150 D3, ruling 6893582352] A write that names no package never
 * reaches, or stores, a row or draft that is hidden because every package
 * holding the name is disabled, of a type the registry does NOT read by
 * package (`view`, `translation`, `form`, `position`, `doc` and others).
 *
 * `packagelessHolderRefusal` gives that answer for the types it does read by
 * package and declines the rest, and `disabledDraftAddressRefusal` and
 * `disabledRowAddressRefusal` judge the rest only where the address is a
 * disabled package's own row or draft. Three states were left, in all of which
 * the by-name read, the list and the draft read show nothing:
 *
 *  - the disabled package's customization pair (`<base>.custom`) holds the row
 *    or draft. The pair is not disabled itself, but its rows are hidden with
 *    its base;
 *  - the row or draft is stored under no package: the disabled package's
 *    customization (the 2026-11-26 note under D3);
 *  - nothing is stored, and the write would store the second kind.
 *
 * FROM (`main` fb7b5cb4): the draft save, the save, the per-item publish, the
 * rollback, the draft discard and the delete each answered success there.
 * ADR-0150 D3 (the 2026-11-26 note, on #37499: 「我觉得停用就该全部消失」, and
 * "No write lands on a hidden item" in the 2026-12-18 note) refuses all six.
 * The delete asks this only of a row of no package:
 * `disabledPackageRowRemovalRefusal` answers a pair's row.
 *
 * Each door asks this last of the judgments of its address, so a write
 * refused before keeps its answer; the save and the publish throw a pair's
 * refusal only after the override write gate has judged the body.
 */

import { isPackageAddressedHistoryMetaType } from '@objectstack/spec/api';
import { disabledOnlyHolderOf, packagelessRowWithheldHolder } from './protocol-withheld-row-holder.js';
import type { ProtocolHost } from './protocol-host.js';
import {
    disabledHoldersCustomizationRefusal,
    disabledHoldersOnlyRefusal,
    everyHolderDisabled,
    type DisabledHoldersWriteVerb,
} from './protocol-save.js';

/** The row or draft a write naming no package reaches, and what else is stored for the name. */
export interface HiddenWriteAddress {
    /** The package the row or draft is stored under; `null` for no package. */
    readonly target: string | null;
    /** The packages the name's stored rows are bound to. */
    readonly candidates: readonly string[];
    /** Whether a row or draft stored under no package is what the write reaches. */
    readonly unbound: boolean;
}

/**
 * The refusal of a write naming no package while every holder of the name is
 * disabled; `undefined` otherwise. `409 RESOURCE_CONFLICT`, naming no package,
 * with the remedy that reaches the row or draft:
 *
 *  - a pair's: `?package=`, the package it is stored under. A rollback of a
 *    type that door takes no `?package=` for has the enable instead;
 *  - stored under no package: the enable, as naming a package does not reach it;
 *  - nothing stored: `?package=`, which writes that package's own row.
 *
 * Who holds the name is asked twice. Of the registry, by the read's own
 * judgments ({@link packagelessRowWithheldHolder} for a row or draft of no
 * package, {@link disabledOnlyHolderOf} for a pair's), so a write is refused
 * only where the read withholds: a draft of no package beside the disabled
 * package's own stored row is served by the draft read, and its discard
 * stands. And of the stored rows ({@link everyHolderDisabled}), so an enabled
 * package that holds the name through a row alone keeps it open.
 *
 * Not judged here: `package`, which a disable never hides; `object`, whose
 * reads ask the package its registered name belongs to; and `action`, keyed by
 * its object too (ADR-0150 D4), whose writes at a disabled holder's key are
 * refused already, and whose write at another object is the environment's own.
 */
export function hiddenWithDisabledHoldersRefusal(
    host: Pick<ProtocolHost, 'engine' | 'shippedArtifactsOf'>,
    verb: DisabledHoldersWriteVerb,
    shownType: string,
    type: string,
    name: string,
    address: HiddenWriteAddress,
): (Error & { code: 'RESOURCE_CONFLICT'; status: 409 }) | undefined {
    if (type === 'package' || type === 'object' || type === 'action') return undefined;
    const registry = host.engine?.registry as { readsByPackage?(type: string): boolean } | undefined;
    if (typeof registry?.readsByPackage !== 'function' || registry.readsByPackage(type) === true) return undefined;
    const withheld = address.target === null
        ? packagelessRowWithheldHolder(registry, type, name, undefined)
        : disabledOnlyHolderOf(registry, type, name);
    if (withheld === undefined) return undefined;
    if (!everyHolderDisabled(host, type, name, address.candidates)) return undefined;
    if (address.target === null) {
        return address.unbound
            ? disabledHoldersCustomizationRefusal(verb, shownType, name)
            : disabledHoldersOnlyRefusal(verb, shownType, name);
    }
    return verb === 'rollback' && !isPackageAddressedHistoryMetaType(type)
        ? pairRowRollbackRefusal(shownType, name)
        : disabledHoldersOnlyRefusal(verb, shownType, name);
}

/** The refusal of a rollback of a pair's row, of a type whose rollback cannot name a package. */
function pairRowRollbackRefusal(type: string, name: string): Error & { code: 'RESOURCE_CONFLICT'; status: 409 } {
    // Kept under the 500 characters a door's client message is cut at (`truncateClientMessage`).
    const err = new Error(
        `Enable the package that holds ${type} '${name}' first, then send this rollback again (GET /api/v1/packages `
        + `shows which packages are disabled; PATCH /api/v1/packages/:id/enable enables one). Nothing was written. The row `
        + `this rollback reaches customizes that package and is hidden with it. A rollback of this type cannot name a package.`,
    ) as Error & { code: 'RESOURCE_CONFLICT'; status: 409 };
    err.code = 'RESOURCE_CONFLICT';
    err.status = 409;
    return err;
}
