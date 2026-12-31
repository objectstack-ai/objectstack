// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#41614, ruling 7777750322] The batch upsert that names its records by FIELD
 * VALUES: `POST /data/:object/batch` with `operation: 'upsert'` and a
 * request-level `matchFields`.
 *
 * The match is the import's own (`@objectstack/core` `match-key.ts`): the
 * same key sets, the same choice of key set per row, the same organization
 * scope, the same two-record lookup, the same request-wide duplicate-key
 * rule and the same refusal of a list or structured key field. Two rules are
 * the batch's own (ruling record 7787639223, pin (h)), stricter than the
 * import's: every key set must be declared unique on the object (a unique
 * field, or a unique index over exactly those fields), refused before any
 * row otherwise, so a retried integration cannot create duplicates; and a
 * row blank on every key set fails `BLANK_MATCH_KEY` and is never created,
 * where an import with one key set creates it. This module
 * holds only what the batch door adds around it, and decides only WHICH ARM a
 * row takes; the writes stay `runBatchDataRows`'s, so a row matched by field
 * is written exactly as a row matched by `id` is (the same `engine.insert` /
 * `engine.update` calls, listeners and response rows).
 *
 * Permissions (analysis 7775922063, the ruling's must-haves):
 *
 *  - The lookup is the caller's read: `engine.find` under the loop's context,
 *    which in the atomic arm is the transaction's, so a later row sees an
 *    earlier row's uncommitted create. RLS, sharing, field-level security and
 *    the organization wall all apply; there is no system-context probe. A
 *    record the caller cannot read is not a match, so that row takes the
 *    create arm and meets whatever a plain create meets (on a unique key, the
 *    plain create's duplicate refusal and nothing more). A key field the
 *    caller cannot read or sees masked is refused by the engine's
 *    field-predicate guard; the refusal fails the row and nothing is written.
 *  - Matching needs object-level read (ruling record 7787619400, E1), and
 *    the read check comes before match planning
 *    ({@link refuseMatchFieldsWithoutRead}): a caller without it gets one
 *    `403 PERMISSION_DENIED` for the request, before any row and before
 *    {@link planMatchFieldsUpsert}, and nothing is created. The by-id arm asks
 *    the same object-level question (`callerMayReadObject`) and answers it
 *    the other way, "an unreadable row is absent, so insert" (ruling
 *    5985885287): that rule hides whether one RECORD exists, while this
 *    refusal turns on the caller's grants alone and reveals nothing about the
 *    data. In the planning, a key field the caller cannot read is refused as
 *    a field the object does not declare is, with the same sentence.
 *  - Create and edit stay judged by `engine.insert` / `engine.update`; the arm
 *    is chosen before any write and there is no fallback from one to the
 *    other.
 *  - The response row is the write's result; the looked-up record is used for
 *    its id alone and never returned.
 *
 * A row whose value for a key field is an object or an array fails
 * `NON_SCALAR_MATCH_KEY` and is never matched or created (ruling 7792937708
 * on #39764), as at the import door. So does one whose key lost its digits to
 * a number, with `INEXACT_MATCH_KEY` (#42994): rounded, it would match another
 * record.
 *
 * Lives beside `protocol-batch-data.ts` rather than inside it: that file is
 * over 1,000 lines, so a new concern goes into a sibling module and the loop
 * only calls it.
 */

import {
    findExisting, inexactKeyFields, inexactKeyRefusal, keySetOf, matchKeySetsOf, matchRowRefusal, matchScopeOf, multiValueMatchKeyRefusal,
    rowsSharingKey, type MatchKeyFieldMeta,
} from '@objectstack/core';
import type { BatchUpdateRequest } from '@objectstack/spec/api';
import type { ISecurityService } from '@objectstack/spec/contracts';
import { isCompanyUnique, isUniqueDeclared } from '@objectstack/spec/data';
import { SystemFieldName, renderValidationMessage } from '@objectstack/spec/system';

/** What a matchFields upsert decides once per request, before any row runs. */
export interface MatchFieldsUpsertPlan {
    /** The ordered key sets `matchFields` names (one set is the one-element case). */
    keySets: string[][];
    /** Rows of this request that share a key, by request index: none of them is written. */
    sharing: Map<number, { rowNos: number[]; keySet: string[] }>;
    /** A field's label, or its API name where it has none — the names a row sentence speaks. */
    fieldLabel: (field: string) => string;
}

function invalidRequest(message: string): Error {
    return Object.assign(new Error(message), { code: 'INVALID_REQUEST', status: 400 });
}

/**
 * [#42846, row D4 of #42727] A `matchFields` written anywhere but on the
 * request itself: inside `options`, or on a row. Nothing reads it there and
 * the request schema strips it, so an upsert that carried it was matched by
 * `id`: each row without one was created, and the same request sent twice
 * made two records, answered `200` both times.
 *
 * The door's own rule for this key, applied to the place as well as to the
 * operation: a `matchFields` the door would ignore is refused, never dropped
 * ({@link planMatchFieldsUpsert}, and `BatchUpdateRequestSchema`'s refinement).
 * Refused `400 INVALID_REQUEST` before any row and before the read check, which
 * it needs nothing from: it judges the request alone. Whatever the operation,
 * and beside a well-placed `matchFields` too, as each of those is ignored the
 * same way. Asked here, not in the schema, because the REST door validates its
 * body and then hands this protocol the body as sent.
 *
 * The sentence names the remedy that gets this request accepted: an upsert with
 * no `matchFields` of its own moves the key to the request, and in every other
 * case (another operation, or a well-placed key already there) the stray one is
 * deleted, as moving it would only meet the next refusal.
 *
 * ⛔ Not a closed key set: any other undeclared key of the batch request is
 * still stripped, as `content/docs/api/data-api.mdx` says of the sibling doors.
 */
export function refuseMisplacedMatchFields(request: Pick<BatchUpdateRequest, 'operation' | 'matchFields' | 'records' | 'options'>): void {
    const carries = (holder: unknown): boolean =>
        typeof holder === 'object' && holder !== null && (holder as { matchFields?: unknown }).matchFields !== undefined;
    const row = Array.isArray(request.records) ? request.records.findIndex(carries) : -1;
    const place = carries(request.options) ? 'options.matchFields' : row >= 0 ? `records[${row}].matchFields` : undefined;
    if (place === undefined) return;
    const remedy = request.operation !== 'upsert'
        ? `delete it, as matchFields applies to operation 'upsert' only, not '${String(request.operation)}'.`
        : request.matchFields !== undefined
            ? 'delete it, as this request already has a matchFields beside `operation` and `records`.'
            : 'move it to the request itself, beside `operation` and `records`, as in '
                + '{ "operation": "upsert", "matchFields": ["erp_ref"], "records": [...] }.';
    throw invalidRequest(`${place} is not read there, so nothing was written: ${remedy}`);
}

/** What stands beside `options` on each per-object bulk door: how a refusal says where `atomic` was, and where it goes. */
const BULK_DOOR_KEYS = {
    batch: { beside: '`operation` and `records`', example: '"operation": "create", "records": [...]' },
    updateMany: { beside: '`records`', example: '"records": [...]' },
    deleteMany: { beside: '`ids`', example: '"ids": [...]' },
} as const;

/**
 * [#47144, ADR-0119 D4] An `atomic` written anywhere but in `options`: beside
 * `operation` and `records`, where the cross-object `POST /batch` takes it, or
 * on a row. Nothing reads it there, so a caller who asked for all or nothing
 * got a best-effort run, with the rows before the bad one left written.
 *
 * D4 makes `atomic` real or refused, so it is refused, never honoured: a second
 * spelling would be a second contract. Same code, same place in `batchData` and
 * same reason for not asking the schema as {@link refuseMisplacedMatchFields}.
 *
 * Two values are let through, because nothing the caller sent is lost:
 *
 *  - `false` on a run that is not atomic: the caller gets the run they named.
 *    Beside `options.atomic: true` it contradicts the run, and is refused.
 *  - a row's `atomic` that is DATA. A create row without `data` is itself the
 *    record (so is an upsert row with neither `data`, `id` nor `matchFields`),
 *    and the engine judges the name there. An object that declares a field
 *    named `atomic` is left alone on every row: beside `data` its value is
 *    dropped like any other field's, and is no request for a transaction.
 *
 * [#47239] `updateMany` and `deleteMany` ask it too, so the three doors have one
 * rule. A row of `updateMany` is judged as an update row of `batch`; `deleteMany`
 * has ids and no rows. The REST routes of those two forward the parsed body, so
 * they hand the stray key on (`withMisplacedAtomic`, `@objectstack/rest`).
 */
export function refuseMisplacedAtomic(
    request: Partial<Pick<BatchUpdateRequest, 'operation' | 'matchFields' | 'records' | 'options'>>,
    batchSchema: any,
    door: keyof typeof BULK_DOOR_KEYS = 'batch',
): void {
    const { operation, matchFields, records, options } = request;
    const lost = (holder: unknown): boolean => {
        const value = typeof holder === 'object' && holder !== null ? (holder as { atomic?: unknown }).atomic : undefined;
        return value !== undefined && !(value === false && options?.atomic !== true);
    };
    const isRecord = (row: BatchUpdateRequest['records'][number]): boolean =>
        !row.data && (operation === 'create' || (operation === 'upsert' && !row.id && matchFields === undefined));
    const declaresField = Object.prototype.hasOwnProperty.call(declaredFields(batchSchema) ?? {}, 'atomic');
    const row = Array.isArray(records) && !declaresField ? records.findIndex((r) => lost(r) && !isRecord(r)) : -1;
    const place = lost(request) ? `atomic beside ${BULK_DOOR_KEYS[door].beside}` : row >= 0 ? `records[${row}].atomic` : undefined;
    if (place === undefined) return;
    const remedy = options?.atomic !== undefined
        ? 'delete it, as this request already has an `options.atomic`, and set the value you want there.'
        : `move it to \`options\`, as in { ${BULK_DOOR_KEYS[door].example}, "options": { "atomic": true } }.`;
    throw invalidRequest(`${place} is not read there, so nothing was written: ${remedy}`);
}

/**
 * [#39764 R-a, ruling record 7787619400] The read check that comes before
 * match planning. A `matchFields` upsert reads the object to find each row's
 * record, so a caller who may not read the object is refused once, for the
 * request: `403 PERMISSION_DENIED`, thrown before any row runs and before
 * {@link planMatchFieldsUpsert}, so on an upsert none of the planning
 * refusals is reached by such a caller. Answers the field names the caller may read
 * (`getReadableFields`), which the plan treats as the fields the object
 * declares for this caller; `undefined` when there is nothing to judge (no
 * `matchFields`, another operation, which the plan refuses on its own, a
 * context-less in-process call, or a security service that does not answer).
 *
 * `mayReadObject` is the by-id arm's own object-level question
 * (`callerMayReadObject`), so both arms ask it one way; `true` there only
 * means "not refused at this layer", and the lookup stays the caller's own
 * read either way. `security` is the registered service, read as `Partial`
 * (the availability rule of `ISecurityService`).
 */
export async function refuseMatchFieldsWithoutRead(args: {
    object: string;
    operation: BatchUpdateRequest['operation'];
    matchFields: BatchUpdateRequest['matchFields'];
    context: unknown;
    security: Partial<ISecurityService> | undefined;
    mayReadObject: () => Promise<boolean>;
}): Promise<ReadonlySet<string> | undefined> {
    const { object, operation, matchFields, context, security, mayReadObject } = args;
    if (matchFields === undefined || operation !== 'upsert' || context === undefined) return undefined;
    if (!(await mayReadObject())) {
        throw Object.assign(
            new Error(
                `A matchFields upsert finds each row's record by reading '${object}', which this caller may not read, `
                + 'so the request is refused and nothing was written.',
            ),
            { code: 'PERMISSION_DENIED', status: 403 },
        );
    }
    if (typeof security?.getReadableFields !== 'function') return undefined;
    const readable = await security.getReadableFields(
        object,
        context as Parameters<ISecurityService['getReadableFields']>[1],
    );
    return Array.isArray(readable) ? new Set(readable) : undefined;
}

function declaredFields(batchSchema: any): Record<string, any> | undefined {
    const fields = batchSchema?.fields;
    return fields && typeof fields === 'object' ? fields as Record<string, any> : undefined;
}

/**
 * [#41614 (h), ruling record 7787639223] Does the object declare this key set
 * unique, so at most one record carries a given key? Yes for one field whose
 * `unique` declares a constraint (`isUniqueDeclared`), for an `autonumber`
 * that leaves `unique` unset (unique per organization by the spec's contract),
 * and for any set that a unique declared index covers exactly (same fields,
 * in any order). A unique index over MORE fields does not make a subset
 * unique, and one over fewer does not either: the key the row is matched by
 * must be the constraint's own. Read off the declaration's own keys only:
 * `FieldSchema` declares no `primaryKey`, so a hand-set one proves nothing,
 * and the primary key `id` never reaches here (refused in the plan, with the
 * by-id upsert as its remedy).
 *
 * ⛔ A `unique: 'company'` field does not make the set unique: each company may
 * hold the key once, so the key alone names a record per company, and the door
 * never guesses the company. Nor does such an index, unless it lists the
 * company column itself: then the row's own key names the company.
 */
function isUniqueKeySet(keySet: readonly string[], fields: Record<string, any>, indexes: unknown): boolean {
    if (keySet.length === 1) {
        const def = fields[keySet[0]!];
        if (isUniqueDeclared(def?.unique) && !isCompanyUnique(def?.unique)) return true;
        if (def?.type === 'autonumber' && def?.unique === undefined) return true;
    }
    const wanted = new Set(keySet);
    return Array.isArray(indexes) && indexes.some((index: any) =>
        isUniqueDeclared(index?.unique)
        && Array.isArray(index?.fields)
        && (!isCompanyUnique(index.unique) || index.fields.includes(SystemFieldName.OWNING_COMPANY_ID))
        && new Set(index.fields).size === wanted.size
        && index.fields.every((f: unknown) => typeof f === 'string' && wanted.has(f)));
}

/**
 * The request-level half: refuse a `matchFields` the door would ignore or
 * could only answer wrongly, before any row is read or written, then plan the
 * rows. `undefined` when the request sends no `matchFields` — the by-id upsert,
 * unchanged.
 *
 * Refused with `400 INVALID_REQUEST`, in this order: `matchFields` on any
 * operation but `upsert`; a key that names no field; a key naming the primary
 * key `id` (a row is matched by its id without `matchFields`, by the by-id
 * upsert and its own rule, ruling 5985885287 — a second by-id path here would
 * answer the same row two ways); an object whose declaration cannot be read
 * (nothing could be judged unique, so nothing is let through); a field the
 * object does not declare (a filter on an unknown column is not a key), which
 * for this caller includes a field outside `readableFields`
 * ({@link refuseMatchFieldsWithoutRead}); a
 * field holding a list or a structured value (the import's refusal, word for
 * word, asked before uniqueness so a list field is told what it is, not to be
 * declared unique); a key set the object does not declare unique
 * ({@link isUniqueKeySet}). The REST door's schema refuses the first two
 * already; an in-process caller meets them here.
 */
export function planMatchFieldsUpsert(args: {
    object: string;
    operation: BatchUpdateRequest['operation'];
    matchFields: BatchUpdateRequest['matchFields'];
    records: BatchUpdateRequest['records'];
    batchSchema: any;
    /** The fields the caller may read, from the read check; absent, every declared field counts. */
    readableFields?: ReadonlySet<string>;
}): MatchFieldsUpsertPlan | undefined {
    const { object, operation, matchFields, records, batchSchema, readableFields } = args;
    if (matchFields === undefined) return undefined;
    if (operation !== 'upsert') {
        throw invalidRequest(`matchFields applies to operation 'upsert' only; '${String(operation)}' on '${object}' matches records by id.`);
    }
    if (!Array.isArray(matchFields) || (matchFields as Array<string | string[]>).flat().length === 0) {
        throw invalidRequest('matchFields names no field: name at least one field of the object that identifies a record.');
    }
    const keySets = matchKeySetsOf(matchFields);
    if (keySets.some((set) => set.includes('id'))) {
        throw invalidRequest(
            `matchFields names "id" on '${object}': a row is matched by its id without matchFields — `
            + 'send the batch without matchFields and give each row its `id`.',
        );
    }
    const fields = declaredFields(batchSchema);
    if (!fields) {
        throw invalidRequest(
            `matchFields cannot be used on '${object}' here: its declaration cannot be read, so no key can be `
            + 'judged unique. Send the batch without matchFields and give each row its `id`.',
        );
    }
    const unknown = [...new Set(keySets.flat())].filter(
        (f) => !Object.prototype.hasOwnProperty.call(fields, f) || (readableFields !== undefined && !readableFields.has(f)),
    );
    if (unknown.length > 0) {
        throw invalidRequest(
            `matchFields names ${unknown.map((f) => `"${f}"`).join(', ')}, which '${object}' does not declare: `
            + 'a match key is made of the object\'s own fields.',
        );
    }
    const metaMap = new Map<string, MatchKeyFieldMeta>(
        Object.entries(fields).map(([name, def]) => [name, { type: def?.type, multiple: def?.multiple }]),
    );
    const refused = multiValueMatchKeyRefusal(matchFields, metaMap);
    if (refused) throw invalidRequest(refused.message);
    const notUnique = keySets.filter((set) => !isUniqueKeySet(set, fields, batchSchema?.indexes));
    if (notUnique.length > 0) {
        throw invalidRequest(
            `matchFields ${notUnique.map((set) => `[${set.map((f) => `"${f}"`).join(', ')}]`).join(', ')} `
            + `${notUnique.length === 1 ? 'is' : 'are'} not declared unique on '${object}': a match key must be a field `
            + 'declared unique, or the exact field set of a unique index, so that a retried row updates its record '
            + 'instead of creating a second one. `unique: \'company\'` is not enough: each company may hold the value, '
            + 'so it does not say which record is meant.',
        );
    }
    const fieldLabel = (f: string): string => {
        const label = fields[f]?.label;
        return typeof label === 'string' && label.trim() ? label.trim() : f;
    };
    return {
        keySets,
        sharing: rowsSharingKey(
            records.map((r) => r?.data ?? undefined),
            keySets,
            records.map((r) => (r?.data ? inexactKeyFields(keySets, r.data as Record<string, unknown>, fields) : undefined)),
        ),
        fieldLabel,
    };
}

/**
 * The row-level half: which arm this row takes — `{ updateId }` for the one
 * record the caller can read that the row's key matches, `{ create: true }`
 * when there is none — or a thrown row refusal, before anything is written.
 * `context` is the loop's (the transaction's, in the atomic arm).
 */
export async function matchFieldsUpsertArm(args: {
    engine: any;
    object: string;
    record: BatchUpdateRequest['records'][number];
    index: number;
    plan: MatchFieldsUpsertPlan;
    batchSchema: any;
    context: any;
}): Promise<{ updateId: string } | { create: true }> {
    const { engine, object, record, index, plan, batchSchema, context } = args;
    if (record.id !== undefined) {
        throw Object.assign(
            new Error('A row of a matchFields upsert is matched by its matchFields values: drop its `id`, or send the batch without matchFields to match by id.'),
            { code: 'VALIDATION_FAILED', status: 400 },
        );
    }
    const shared = plan.sharing.get(index);
    if (shared) {
        throw matchRowRefusal(
            'DUPLICATE_MATCH_KEY',
            `Rows ${shared.rowNos.join(', ')} of this batch have the same match key (${shared.keySet.map(plan.fieldLabel).join(' + ')}), `
            + 'so none of them was written: send one row per key.',
        );
    }
    const data = (record.data ?? {}) as Record<string, unknown>;
    const locale = typeof context?.locale === 'string' ? context.locale : undefined;
    const declared = declaredFields(batchSchema) ?? {};
    const { match, keySet, nonScalarFields, inexactFields } = await findExisting({
        keySets: plan.keySets,
        data,
        scope: keySetOf(plan.keySets, data) ? matchScopeOf(batchSchema, context) : null,
        inexactFields: inexactKeyFields(plan.keySets, data, declared),
        read: async (where, limit) => {
            const options: Record<string, unknown> = { where, limit };
            if (context !== undefined) options.context = context;
            const found = await engine.find(object, options);
            return Array.isArray(found) ? found : [];
        },
    });
    if (match === 'non_scalar') {
        // Ruling 7792937708 (#39764 R-c): an object reads as a filter
        // operator and an array as a list, so the row is never matched and
        // never created.
        const fields = nonScalarFields ?? [];
        throw matchRowRefusal('NON_SCALAR_MATCH_KEY', renderValidationMessage(
            { messageKey: 'import_non_scalar_match_key', label: fields.map(plan.fieldLabel).join(', '), field: fields.join(', ') },
            { locale },
        ));
    }
    if (match === 'inexact') {
        const { messageKey, fields } = inexactKeyRefusal(inexactFields ?? [], (f) => declared[f]?.type);
        throw matchRowRefusal('INEXACT_MATCH_KEY', renderValidationMessage(
            { messageKey, label: fields.map(plan.fieldLabel).join(', '), field: fields.join(', ') },
            { locale },
        ));
    }
    if (match === 'blank') {
        // Ruling record 7787639223 (h): a row blank on every key set is a row
        // error and is never created — the batch's own rule; an import with
        // one key set creates such a row.
        throw matchRowRefusal('BLANK_MATCH_KEY', renderValidationMessage(
            {
                messageKey: 'import_blank_match_key',
                label: plan.keySets.map((set) => set.map(plan.fieldLabel).join(' + ')).join('; '),
                field: plan.keySets.map((set) => set.join(' + ')).join('; '),
            },
            { locale },
        ));
    }
    if (match === 'ambiguous') {
        throw matchRowRefusal('AMBIGUOUS_MATCH', renderValidationMessage(
            { messageKey: 'import_ambiguous_match', label: keySet.map(plan.fieldLabel).join(' + '), field: keySet.join(' + ') },
            { locale },
        ));
    }
    // A key set is declared unique (refused in the plan otherwise, ruling
    // record 7787639223), so 'ambiguous' above is only reachable on data that
    // predates the declaration or on a caller whose read spans organizations.
    if (match === 'none') return { create: true };
    return { updateId: String(match.id) };
}
