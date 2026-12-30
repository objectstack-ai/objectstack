// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#47239, ADR-0119 D4] Keeps an `atomic` the caller wrote outside `options`
 * on an `updateMany` or `deleteMany` request, so that the protocol can refuse it.
 *
 * Both doors hand the protocol the PARSED body, and the parse strips every key
 * the contract does not declare. That strip is their security boundary (a body
 * `context`, `options.where` or `options.multi` must not travel), so the body
 * is not forwarded as sent, as `/batch` forwards it. But a stray `atomic` went
 * with the rest: a caller who asked for all or nothing got a best-effort run,
 * with the rows before the bad one changed or deleted, and was not told.
 *
 * The refusal itself is NOT here. It is `refuseMisplacedAtomic` in
 * `@objectstack/metadata-protocol`, asked by `batchData`, `updateManyData` and
 * `deleteManyData`: one rule and one sentence for the three doors, for a caller
 * in process as well as over HTTP, in the layer that knows whether the object
 * declares a field of that name. This module only lets it see what was sent.
 *
 * A request without a stray `atomic` is answered as it is. With one, only these
 * come back from the body: the stray itself (beside `records` / `ids`, or on a
 * row), and `options.atomic` as the caller sent it, without the `false` the
 * parse fills in, so that the refusal does not name an `options.atomic` that is
 * not in the request.
 */
export function withMisplacedAtomic<T extends { records?: readonly object[]; options?: object }>(parsed: T, body: any): T {
    const sent = (holder: any): unknown => holder?.atomic;
    const onRow = (index: number): unknown => sent(body.records[index]);
    if (sent(body) === undefined && !parsed.records?.some((_, index) => onRow(index) !== undefined)) return parsed;
    return {
        ...parsed,
        atomic: sent(body),
        ...(parsed.records
            ? { records: parsed.records.map((row, index) => (onRow(index) === undefined ? row : { ...row, atomic: onRow(index) })) }
            : {}),
        ...(parsed.options ? { options: { ...parsed.options, atomic: sent(body.options) } } : {}),
    };
}
