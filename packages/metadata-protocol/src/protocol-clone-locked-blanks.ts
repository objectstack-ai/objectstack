// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { ISecurityService } from '@objectstack/spec/contracts';

/**
 * [#46725] The copied text columns `cloneData` leaves out of its insert for
 * THIS caller: the source holds an empty string there, and the write door
 * refuses the caller a create that names the column.
 *
 * An empty string is a value (a rule can refuse `null` and accept `''`), so a
 * caller who may write the column gets it copied. One who may not would be
 * refused the whole copy over a column that shows nothing; for them the column
 * is not part of the create, like any other the source left empty.
 *
 * The verdict is the write door's own, asked of the `security` service's
 * `canWriteObject` with the payload itself, never a list kept here. So a field
 * permission with a row condition (`when`) is judged on the copy, where the
 * row-less `getWritableFields` would answer its lock. First the whole payload:
 * a caller it admits loses nothing. A refused one is asked again per blank,
 * with the other blanks left out. Where something else refuses the create (a
 * locked column that holds a value, no create grant) every answer is "no", and
 * the insert gives its own refusal.
 *
 * Nothing is widened: the payload only shrinks, and `engine.insert` still
 * judges what is left. A call without a context, and a host whose security
 * service is absent or predates the method, keep every column.
 *
 * `overrides` are the caller's own words and are never left out.
 */
export async function lockedBlankColumns(args: {
    object: string;
    fields: Record<string, unknown>;
    /** The payload as the insert would receive it, `overrides` applied. */
    data: Readonly<Record<string, unknown>>;
    overrides: unknown;
    context: unknown;
    security: () => Partial<Pick<ISecurityService, 'canWriteObject'>> | undefined;
}): Promise<string[]> {
    const { object, fields, data, overrides } = args;
    const own = (row: unknown, key: string) =>
        typeof row === 'object' && row !== null && Object.prototype.hasOwnProperty.call(row, key);
    const blanks = Object.keys(fields).filter((name) => own(data, name) && data[name] === '' && !own(overrides, name));
    if (blanks.length === 0 || args.context === undefined) return [];
    const security = args.security();
    if (typeof security?.canWriteObject !== 'function') return [];

    const context = args.context as Parameters<NonNullable<ISecurityService['canWriteObject']>>[2];
    const admits = (row: Record<string, unknown>) => security.canWriteObject!(object, 'insert', context, row);
    if (await admits({ ...data })) return [];
    const verdicts = await Promise.all(blanks.map((name) => {
        const row = { ...data };
        for (const other of blanks) if (other !== name) delete row[other];
        return admits(row);
    }));
    return blanks.filter((_, i) => !verdicts[i]);
}
