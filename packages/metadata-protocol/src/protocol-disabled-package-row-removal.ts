// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#43341, ADR-0150 D3] A delete that names no package never removes a
 * disabled package's item. A disabled package holds no name, so no read
 * naming no package shows that item: the delete took a row its caller could
 * not see, and enabling the package did not bring it back.
 *
 * Asked by `deleteMetaItem` of EVERY type, of the one row it is about to
 * remove, after every other refusal of that delete. The judgments that ask
 * who holds the name (`packagelessHolderRefusal`, `ownItemHoldersRefusal`)
 * leave two states through:
 *
 *  - a package-less row is stored beside the disabled package's row, and the
 *    registry holds it as the environment's own item, though the read naming
 *    no package withholds it. Whether it does depended on which row was stored
 *    last (`dashboard`, `report`, `page`, `book`, `flow`);
 *  - a type the registry does not read by package (`view`, `action`, `doc`,
 *    `position` and others), whose holders those judgments never count: the disabled
 *    package's row was removed even as the only one.
 *
 * Not refused here: a delete whose target is the environment's own row, a
 * delete naming the package, and a draft discard. A package that is not
 * installed is not a disabled one, so a row left under its id is still removed.
 */

import { countedRowHolders } from './protocol-enabled-holders.js';
import type { ProtocolHost } from './protocol-host.js';
import { disabledHoldersCustomizationRefusal } from './protocol-save.js';

/**
 * The refusal of an active delete naming no package whose target is the row
 * bound to `packageId`, when that row is a disabled package's: bound to that
 * package, or to the customization pair of a disabled holder of the name,
 * withheld with it ({@link countedRowHolders}). `undefined` otherwise.
 * `unbound`: whether a package-less row is stored beside it.
 *
 * `409 RESOURCE_CONFLICT` with the enable as the remedy, naming no package
 * (a disabled one is never named). With a package-less row beside it this is
 * {@link disabledHoldersCustomizationRefusal}, the answer the door gives the
 * same rows stored in the other order. With none, that sentence would be
 * wrong (it speaks of a row under no package that naming the package does not
 * reach), so {@link disabledPackageRowRefusal} says what is stored and that
 * naming the package does reach it.
 *
 * A `package` item is exempt: no read hides one.
 */
export function disabledPackageRowRemovalRefusal(
    host: Pick<ProtocolHost, 'engine'>,
    type: string,
    name: string,
    packageId: string,
    unbound: boolean,
): (Error & { code: 'RESOURCE_CONFLICT'; status: 409 }) | undefined {
    if (type === 'package' || countedRowHolders(host, type, name, [packageId]).length > 0) return undefined;
    return unbound
        ? disabledHoldersCustomizationRefusal('delete', type, name)
        : disabledPackageRowRefusal(type, name);
}

/** The refusal over a disabled package's row with no package-less row beside it. */
function disabledPackageRowRefusal(type: string, name: string): Error & { code: 'RESOURCE_CONFLICT'; status: 409 } {
    // Kept under the 500 characters a door's client message is cut at (`truncateClientMessage`).
    const err = new Error(
        `Enable the disabled package that holds ${type} '${name}' first, then send this delete again (GET /api/v1/packages `
        + `shows which packages are disabled; PATCH /api/v1/packages/:id/enable enables one). Nothing was deleted. The row `
        + `this delete would remove belongs to that package and is hidden with it. To delete it while the package stays `
        + `disabled, name the package it is stored under: ?package= on the REST door, packageId in process.`,
    ) as Error & { code: 'RESOURCE_CONFLICT'; status: 409 };
    err.code = 'RESOURCE_CONFLICT';
    err.status = 409;
    return err;
}
