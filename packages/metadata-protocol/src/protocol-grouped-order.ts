// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#47142] `orderBy` on a grouped read (`groupBy` / `aggregations`) at the data
 * door: it orders the GROUPS, by the columns of the aggregated row, before
 * `limit` cuts them.
 *
 * The order, the cut and the count of every group are one request to the
 * engine, which the driver compiles into the statement that groups
 * (`@objectstack/objectql`, `aggregate-order-cut.ts`). The engine judges the
 * names against the row (`INVALID_SORT` / 400) and refuses what no statement
 * serves (`INVALID_QUERY` / 400: a `having` the statement does not apply, an
 * aggregate computed in the application, a driver that does not compile it).
 * Nothing is sorted here (Prime Directive 5, ruling record 6888468549).
 *
 * [#47176] A `having` the statement applies drops its groups first: the order,
 * the cut and the count are of the groups it keeps.
 *
 * [#47173] `offset` skips groups of that order before `limit` counts, in the
 * same statement. A page that names no `orderBy` is ordered by the group keys,
 * ascending, the first page (a `limit` alone) as the later ones, so the pages
 * agree. Where no statement serves that, an `offset` is refused, and a `limit`
 * alone keeps the groups as the driver gives them, cut at the door.
 */

import type { BaseEngineOptions, EngineAggregateOptions } from '@objectstack/spec/data';
import type { ProtocolHost } from './protocol-host.js';

/**
 * The engine's order-and-cut read option. A `Symbol.for` key: this package does
 * not depend on the engine, and a symbol is one no wire request can carry.
 */
const AGGREGATE_ORDER_CUT: unique symbol = Symbol.for('objectstack.objectql.aggregateOrderCut');

/** One sort key as the door normalizes it. */
interface SortKey {
    readonly field: string;
    readonly order: 'asc' | 'desc';
}

const nonEmptyList = (value: unknown): boolean => Array.isArray(value) && value.length > 0;

/** Does this query answer groups rather than records? */
export function isGroupedRead(options: { groupBy?: unknown; aggregations?: unknown }): boolean {
    return nonEmptyList(options.groupBy) || nonEmptyList(options.aggregations);
}

/**
 * The object's fields a grouped read's sort keys read, for the gates that judge
 * fields. A key names a column of the aggregated row: a group key's
 * `alias ?? field` reads that field, an aggregation's `alias` the field it
 * computes over (none for a bare count). A name that is no column stays as
 * written, so a withheld one keeps its own refusal.
 *
 * `groupKeys` are the keys over a group key's own field; `read` is all of them.
 * Called after the `groupBy` and `aggregations` gates have judged their shape.
 */
export function groupedOrderSources(
    options: { groupBy?: unknown; aggregations?: unknown },
    orderBy: readonly SortKey[],
): { groupKeys: SortKey[]; read: SortKey[] } {
    const groups = new Map<string, string>();
    for (const entry of (options.groupBy ?? []) as Array<string | { field: string; alias?: string }>) {
        if (typeof entry === 'string') groups.set(entry, entry);
        else groups.set(entry.alias ?? entry.field, entry.field);
    }
    const measures = new Map<string, string | undefined>();
    for (const { alias, field } of (options.aggregations ?? []) as Array<{ alias: string; field?: string | null }>) {
        measures.set(alias, field == null || field === '*' ? undefined : field);
    }
    const groupKeys: SortKey[] = [];
    const read: SortKey[] = [];
    for (const { field: column, order } of orderBy) {
        const grouped = groups.get(column);
        if (grouped !== undefined) groupKeys.push({ field: grouped, order });
        const source = grouped ?? (measures.has(column) ? measures.get(column) : column);
        if (source !== undefined) read.push({ field: source, order });
    }
    return { groupKeys, read };
}

/**
 * Read the groups in the order asked for, at most `limit` of them (absent is
 * every group), with the count of the groups before the cut (those a `having` keeps). `limit: 0`
 * answers no group and that count: the count rides on a row of the cut, so one
 * group is read for it and not served. A read the engine answered without the count
 * was not ordered, and its rows are not an answer. `offset` groups are skipped
 * first. An empty `orderBy` is the order of the group keys.
 *
 * `mayDecline` is for a read that asked for no order: where the engine does not
 * order it, the answer is `undefined`, not a refusal, and the caller reads the
 * groups unordered.
 */
export async function readOrderedGroups(
    engine: Pick<ProtocolHost['engine'], 'aggregate'>,
    object: string,
    query: EngineAggregateOptions,
    orderBy: readonly SortKey[],
    limit: number | undefined,
    offset: number,
    mayDecline: boolean,
): Promise<{ records: any[]; totalGroups: number } | undefined> {
    const request: {
        orderBy: readonly SortKey[];
        limit?: number;
        offset?: number;
        declaredOptionOrder: true;
        declinable?: true;
        outcome?: { kind?: unknown; totalGroups?: unknown };
    } = {
        // A column named again orders nothing its first key has not, as in SQL
        // and in a list read; the engine takes each column once.
        orderBy: orderBy.filter((key, i) => orderBy.findIndex((k) => k.field === key.field) === i),
        ...(typeof limit === 'number' && limit >= 0 ? { limit: Math.max(limit, 1) } : {}),
        ...(offset > 0 ? { offset } : {}),
        // `QuerySchema.orderBy` orders a single-choice field by its declared options.
        declaredOptionOrder: true,
        ...(mayDecline ? { declinable: true as const } : {}),
    };
    const readOptions: BaseEngineOptions = {};
    (readOptions as Record<symbol, unknown>)[AGGREGATE_ORDER_CUT] = request;
    const records = await engine.aggregate(object, query, readOptions);
    const totalGroups = request.outcome?.totalGroups;
    if (request.outcome?.kind !== 'served' || typeof totalGroups !== 'number') {
        if (mayDecline) return undefined;
        const err: any = new Error(
            `findData('${object}') over ordered groups: the read came back without being ordered by the `
            + 'database, so its rows are not the answer and none is returned.',
        );
        err.code = 'INTERNAL_ERROR';
        err.status = 500;
        err.httpStatus = 500;
        throw err;
    }
    return { records: limit === 0 ? [] : records, totalGroups };
}
