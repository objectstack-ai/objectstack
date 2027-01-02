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
 * The text promises no result of the delete. What the door does depends on the
 * type, on the kernel and on packages that register after this load, and this
 * text reads no package and no kernel. A type that allows neither run-time creation nor an
 * overlay (`sharing_rule`, `field` and others) is refused on an environment
 * kernel (`403 NOT_CREATABLE`).
 * [#48176] For such a type the text names the way out, the one the upgrade entry
 * `sharing-rule-runtime-create-withdrawn` gives: the server takes the delete
 * while `OS_METADATA_WRITABLE` names the type.
 *
 * For a row in no package a condition stands before the address. Where a package
 * ships an item of the name, the door can refuse (`403 NOT_OVERRIDABLE`). Where
 * a package holds a stored row of the name, the address can take that row
 * instead of this one.
 */

import { DEFAULT_METADATA_TYPE_REGISTRY } from '@objectstack/spec/kernel';
import { OVERLAY_MEMBER_COLUMN } from './migrations/overlay-index.js';
import { BUNDLE_MEMBER_SELECTOR } from './protocol-bundle-members.js';
import { boundPackageOf } from './protocol-package-bindings.js';

/** Whether the registry closes `type` to both an environment overlay and a run-time creation. */
function takesNoRuntimeChange(type: string): boolean {
    const entry = DEFAULT_METADATA_TYPE_REGISTRY.find((candidate) => candidate.type === type);
    return entry !== undefined && !entry.allowEnvironmentOverlay && !entry.allowRuntimeCreate;
}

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
        + '. The server can refuse this DELETE, and its answer says why: some types take no change on a running server.'
        + (takesNoRuntimeChange(type)
            ? ` A ${type} is such a type: where the answer is NOT_CREATABLE, start the server with OS_METADATA_WRITABLE=${type}, send the DELETE, and start it again without the setting.`
            : '')
        + (bound
            ? ` Where '${packageId}' takes no saves (it is read-only, or not installed), correct a copy in a package that accepts saves before you delete anything.`
            : ' Where a package ships or holds an item of this name, do not send it: it can be refused, or remove the item of the package and leave this one. This one can stay stored: correct the item in that package (for a package that code provides, in its .custom package), and that item is served in its place.');
}
