// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#42852] What an administrator can do about a stored item that fails the
 * current spec schema, for the `[metadata_spec_invalid]` start-up line
 * (`loadMetaFromDb`). The line used to end "or delete the sys_metadata row",
 * which no screen or door offers by that name.
 *
 * The steps were carried out on a running server: the delete door takes such a
 * row in a package of this system, in a package that code provides, and in one
 * that is not installed, and the line is gone at the next start. A save is
 * refused (`422 WRITABLE_PACKAGE_REQUIRED`) in the second and the third, so the
 * text sends the correction to a package that accepts saves. That and "before
 * you delete anything" are the words the repair of a stored form uses
 * (`protocol-form-reads.ts`).
 *
 * For a row in no package the address is true only while no package ships or
 * holds an item of the name, so that condition stands before it. Where a package
 * ships one, the delete door can refuse (`403 NOT_OVERRIDABLE`). Where a package
 * holds a stored row of the name, the address can take that row instead of this
 * one. The refusal names its own way out, so the text names none. It asks for
 * no package itself: packages installed on a running server register after this
 * load.
 */

import { OVERLAY_MEMBER_COLUMN } from './migrations/overlay-index.js';
import { BUNDLE_MEMBER_SELECTOR } from './protocol-bundle-members.js';
import { boundPackageOf } from './protocol-package-bindings.js';

export function storedSpecInvalidRemedy(
    type: string,
    row: Readonly<Record<string, unknown>>,
): string {
    const packageId = boundPackageOf(row.package_id);
    const member = row[OVERLAY_MEMBER_COLUMN];
    const bound = packageId !== undefined;
    const query = [
        ...(bound ? [`package=${encodeURIComponent(packageId)}`] : []),
        ...(typeof member === 'string' && member !== '' ? [`${BUNDLE_MEMBER_SELECTOR}=${encodeURIComponent(member)}`] : []),
    ].join('&');
    const address = `/api/v1/meta/${type}/${encodeURIComponent(String(row.name))}${query === '' ? '' : `?${query}`}`;
    return 'Correct it in Studio, which loses nothing (the read carries the full _diagnostics). '
        + `If it is not needed${bound ? '' : ', and no package ships or holds an item of this name'}, DELETE ${address} removes this stored item with everything changed in it`
        + (type === 'object' ? ', and the records of the object are no longer served' : '')
        + (type === 'permission' || type === 'position' ? ', and changes who has access' : '')
        + '.'
        + (bound
            ? ` Where '${packageId}' takes no saves (it is read-only, or not installed), correct a copy in a package that accepts saves before you delete anything.`
            : ' Where a package does, do not send it: it can be refused, or remove the item of the package and leave this one.');
}
