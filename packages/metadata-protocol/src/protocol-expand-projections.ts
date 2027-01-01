// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#43835] The projections INSIDE `expand`: each entry's own `fields`, judged
 * on the RELATED object's field map as `assertProjectionFieldsExist` judges the
 * top-level list on the queried object's.
 *
 * Both faults were served as a 200: the engine drops an unknown name from the
 * sub-read (its internal-caller tolerance, which stays), and a dotted one makes
 * the sub-read throw, which the expansion answers with the bare id.
 *
 * An entry's `object` is judged here too: one that names another object than
 * the field refers to was ignored, and the read answered the right object as if
 * that had been asked for.
 *
 * A module of its own beside `protocol-query-validation.ts`, called by
 * `findData` directly: `protocol.ts` is in facade form and does not grow.
 */

import type { ObjectStackProtocolImplementation } from './protocol.js';
import { isPlainRecord, suggestFieldName } from './protocol.js';
import { refuseNonNameProjectionEntry, resolveQueryFields, servesExpansionTarget } from './protocol-query-validation.js';
import { REFERENCE_VALUE_TYPES, referenceTargetOf } from '@objectstack/spec/data';
import { isStoredMetadataBodyObject } from '@objectstack/spec/kernel';

/**
 * Refuse an undeclared or dotted name in any entry's `fields` with `400
 * INVALID_FIELD`, naming its place: `expand.<rel>.fields`, and
 * `expand.<rel>.expand.<rel>.fields` below that.
 *
 * `expand` is the tree `servedExpand` returned, so a withheld target is not
 * judged and the refusal says nothing about it. A declared field the caller may
 * not read passes here and is left out of the related record by field-level
 * security, as on a direct read of that object.
 *
 * An entry's `object` that is ANOTHER object is refused with `400
 * INVALID_QUERY` at `expand.<rel>.object`. The two are compared as the registry
 * resolves them, so the right object is accepted under either of its names. The field's own name is accepted,
 * because this door's list form writes it there, and so is a name the door
 * serves no object under: `user` for `sys_user` is what the documentation shows,
 * and an answer for a withheld object would tell that it exists.
 */
export function assertExpandProjectionsExist(
    engine: ObjectStackProtocolImplementation['engine'],
    source: string, expand: Record<string, any>, prefix: string): void {
    const gate = resolveQueryFields.call({ engine }, source);
    if (!gate) return;
    for (const [rel, entry] of Object.entries(expand)) {
        if (!isPlainRecord(entry)) continue;
        const def = gate.fields[rel];
        const target = def != null && REFERENCE_VALUE_TYPES.has(def.type) ? referenceTargetOf(def) : undefined;
        // A stored-metadata target is never expanded (`expandRelatedRecords`), so it is withheld too.
        if (!target || isStoredMetadataBodyObject(target)) continue;
        const path = `${prefix}.${rel}`;
        const named = entry.object;
        if (typeof named === 'string' && named !== rel && servedName(engine, named) !== servedName(engine, target)
            && engine.registry?.getObject?.(named) && servesExpansionTarget.call({ engine }, named)) {
            refuseOtherExpandObject(source, rel, target, named, `${path}.object`);
        }
        if (Array.isArray(entry.fields)) {
            refuseUnservedExpandProjection(target, entry.fields, `${path}.fields`, resolveQueryFields.call({ engine }, target));
        }
        if (isPlainRecord(entry.expand)) assertExpandProjectionsExist(engine, target, entry.expand, `${path}.expand`);
    }
}

/** The name the registry serves an object under: a stored `crm__account` answers to `account` as well. */
function servedName(engine: ObjectStackProtocolImplementation['engine'], name: string): string {
    return engine.registry?.getObject?.(name)?.name ?? name;
}

function refuseOtherExpandObject(source: string, rel: string, target: string, named: string, param: string): never {
    const err: any = new Error(
        `'${param}' names '${named}', but '${rel}' on object '${source}' refers to '${target}', and the query was not run. `
        + `Write '${target}' there, or expand a field that refers to '${named}'.`,
    );
    err.code = 'INVALID_QUERY';
    err.status = 400;
    err.object = source;
    err.param = param;
    throw err;
}

/** One nested projection's verdict: the shape, then an unknown name, then a dotted one, as `assertProjectionFieldsExist` orders them. */
function refuseUnservedExpandProjection(
    target: string, fields: readonly unknown[], param: string,
    gate: ReturnType<typeof resolveQueryFields>): void {
    refuseNonNameProjectionEntry(target, fields, param);
    if (!gate) return;
    const names = fields as readonly string[];
    const unknown = names.filter((f) => !gate.known.has(f.split('.')[0]));
    const offenders = unknown.length > 0 ? unknown : names.filter((f) => f.includes('.'));
    if (offenders.length === 0) return;
    const first = offenders[0];
    const also = offenders.length > 1 ? ` (also: ${offenders.slice(1).join(', ')})` : '';
    let message: string;
    if (unknown.length > 0) {
        message = `Unknown field '${first}' on object '${target}'${also}. '${param}' chooses which fields of the related `
            + 'record to return, and the query was not run: dropping an unknown one silently answered a record that '
            + `reads as if the field were empty.${suggestFieldName(first, gate.declared)}`;
    } else {
        const [head, ...rest] = first.split('.');
        const crossesRelation = REFERENCE_VALUE_TYPES.has(gate.fields[head]?.type);
        message = (crossesRelation
            ? `Field '${first}' on object '${target}' follows the relationship '${head}' into another object`
            : `Field '${first}' on object '${target}' is a dotted path into the value of '${head}'`)
            + `${also} — '${param}' reaches only whole columns of '${target}' itself, and the query was not run: a dotted `
            + 'path failed the read of the related record, which answered its bare id.'
            // The target is not named: the door may withhold it, and the hint would then tell of it.
            + (crossesRelation
                ? ` Name '${head}' here and expand it one level further, beside these fields: `
                  + `\`expand: { ${head}: { object: '<target>', fields: ['${rest[0]}'] } }\`.`
                  + (rest.length > 1 ? ` Every further relation of the path takes an 'expand' of its own in the same way.` : '')
                : ` Name the whole column ('${head}') and read into its value in the caller.`);
    }
    const err: any = new Error(message);
    err.code = 'INVALID_FIELD';
    err.status = 400;
    err.field = first;
    err.fields = offenders;
    err.object = target;
    err.param = param;
    throw err;
}
