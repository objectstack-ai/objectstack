// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#42852] What an administrator can do about a stored item that fails the
 * current spec schema, for the `[metadata_spec_invalid]` start-up line
 * (`loadMetaFromDb`). The line used to end "or delete the sys_metadata row",
 * which no screen or door offers by that name.
 *
 * The steps were carried out on a running server: the delete door takes such a
 * row in a package of this system, in a package that code provides, in one that
 * is not installed, and in none, and the line is gone at the next start. A save
 * is refused (`422 WRITABLE_PACKAGE_REQUIRED`) in the second and the third, so
 * the text sends the correction to a package that accepts saves. That and
 * "before you delete anything" are the words the repair of a stored form uses
 * (`protocol-form-reads.ts`).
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
        + `If it is not needed, DELETE ${address} removes this stored item with everything changed in it`
        + (type === 'object' ? ', and the records of the object are no longer served' : '')
        + '.'
        + (bound ? ` Where '${packageId}' takes no saves (it is read-only, or not installed), correct a copy in a package that accepts saves before you delete anything.` : '');
}
