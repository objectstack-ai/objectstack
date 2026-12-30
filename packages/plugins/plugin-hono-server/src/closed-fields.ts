// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#46825, rulings 8187387241 and 8205378753, ADR-0106 D1 and D8] The fields a
 * caller may not read, closed in the `fields` map of `/auth/me/permissions`.
 *
 * ## What the map lacked
 *
 * `buildEffectiveFieldPermissions` merges the `fields` rows of the caller's
 * permission sets. A field closed by its own `requiredPermissions` has no such
 * row, and neither has a field computed from one, so the map said nothing and
 * every screen read the field as usable. A caller whose definition leaves the
 * field out never meets it. One who is served the whole definition, because
 * they may open Studio or Setup or author metadata (ADR-0106 D4), was offered
 * it as an empty input, column and line.
 *
 * ## The one judge
 *
 * The verdict is the security service's `getMetadataReadableFields`, the answer
 * the served definition itself is masked by. ⛔ Nothing here reads a field's
 * `requiredPermissions` or what it is computed from.
 *
 *  - A caller served the whole definition is told of every field of an object
 *    they may read that the judge withholds.
 *  - ⛔ Everyone else is told no name: their definition leaves the field out,
 *    and the map must not say what the definition does not. Only an entry the
 *    map already carries is judged, so a row that opens a field its own
 *    capability closes no longer reads as open.
 *  - A field served masked is a served column, so it stays as it is.
 *
 * ## The edit half
 *
 * An entry this step adds is closed for both: a field withheld without a row of
 * its own is closed by a capability or computed, and the write gate refuses
 * both. A row may say "write, not read", which the write gate honours; such an
 * entry keeps `editable` as far as the gate's own `getWritableFields` does.
 *
 * ## A judge that cannot answer
 *
 * No answer, or a throw, leaves that object's entries as the merge built them:
 * the data door withholds the value and refuses the write all the same, so a
 * fault costs an empty input and never opens anything. A throw is logged.
 */

import { isObjectSchemaMaskExempt } from '@objectstack/metadata-core';
import type { ExecutionContext } from '@objectstack/spec/kernel';
import type { ISecurityService } from '@objectstack/spec/contracts';

type FieldEntry = { readable: boolean; editable: boolean };

/** The two projections this step asks; a service may predate either optional one. */
type FieldJudge = Partial<Pick<ISecurityService, 'getReadableFields' | 'getMetadataReadableFields' | 'getWritableFields'>>;

export interface CloseWithheldFieldsInput {
    /** The merged map, edited in place. */
    fields: Record<string, FieldEntry>;
    /** The served `objects` map: an object the caller may not read is closed there. */
    objects: Record<string, { allowRead?: unknown } | undefined>;
    /** The context the caller's sets were resolved with; the judge answers from that resolution. */
    context: ExecutionContext;
    security: FieldJudge | null | undefined;
    schemaOf: (object: string) => { fields?: unknown } | undefined;
    logger?: { warn?: (message: string, meta?: Record<string, unknown>) => void };
}

export async function closeWithheldFields(input: CloseWithheldFieldsInput): Promise<void> {
    const { fields, objects, context, security, schemaOf, logger } = input;
    const ask = security?.getMetadataReadableFields ?? security?.getReadableFields;
    if (typeof ask !== 'function') return;

    const servedWhole = isObjectSchemaMaskExempt(context);
    const names = new Set<string>();
    for (const key of Object.keys(fields)) {
        const dot = key.indexOf('.');
        if (dot > 0) names.add(key.slice(0, dot));
    }
    if (servedWhole) {
        for (const [name, entry] of Object.entries(objects)) {
            if (name !== '*' && entry?.allowRead === true) names.add(name);
        }
    }

    const unanswered: string[] = [];
    let fault: unknown;
    await Promise.all([...names].map(async (object) => {
        try {
            const declared = schemaOf(object)?.fields;
            if (!declared || typeof declared !== 'object' || Array.isArray(declared)) return;
            const readable = await ask.call(security, object, context);
            if (!Array.isArray(readable)) return;
            const served = new Set(readable);
            const withheld = Object.keys(declared).filter((field) => !served.has(field));
            let writable: ReadonlySet<string> | undefined;
            if (withheld.some((field) => fields[`${object}.${field}`]?.editable === true)) {
                const answer = await security?.getWritableFields?.(object, context);
                if (Array.isArray(answer)) writable = new Set(answer);
            }
            for (const field of withheld) {
                const key = `${object}.${field}`;
                const entry = fields[key];
                if (entry) {
                    entry.readable = false;
                    if (writable && !writable.has(field)) entry.editable = false;
                } else if (servedWhole) {
                    fields[key] = { readable: false, editable: false };
                }
            }
        } catch (err) {
            unanswered.push(object);
            fault ??= err;
        }
    }));
    if (unanswered.length > 0) {
        logger?.warn?.('[hono] /auth/me/permissions: the readable fields of some objects could not be resolved; their entries are left as granted', {
            objects: unanswered.sort(),
            err: (fault as { message?: unknown } | undefined)?.message,
        });
    }
}
