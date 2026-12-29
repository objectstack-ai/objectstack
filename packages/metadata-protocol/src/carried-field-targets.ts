// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#46730] The objects the fields of a stored `object` or `object_extension`
 * body point at: a lookup's or master-detail's `reference` and a roll-up's
 * `summaryOperations.object`.
 *
 * Read by the doors that carry a stored body to another address, the package
 * copy and the move into a package, and stated on their save
 * (`plannedObjectNames`): the publish gate refuses a field that newly points at
 * an object nobody installed, and a body carried over adds no such field. A
 * target that went away after the field was published goes on being the same
 * finding of the same field, not a reason to leave the item behind.
 */
export function carriedFieldTargets(body: unknown): string[] {
    const fields = isRec(body) ? body.fields : undefined;
    const list = Array.isArray(fields) ? fields : isRec(fields) ? Object.values(fields) : [];
    return list.flatMap((field) => {
        if (!isRec(field)) return [];
        const child = isRec(field.summaryOperations) ? field.summaryOperations.object : undefined;
        return [field.reference, child].filter((name): name is string => typeof name === 'string' && name !== '');
    });
}

const isRec = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
