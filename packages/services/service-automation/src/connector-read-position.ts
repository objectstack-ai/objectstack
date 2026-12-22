// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0153 D2] The read position of an incremental connector source: where a
 * pull starts, and what it commits after its last page. The store is the run
 * record (`./sync-run-ledger.ts`); the caller is `./connector-pull.ts`.
 *
 * ⛔ A pull never starts from the TARGET's highest value, which is where it
 * started before the run record kept a position. A pull that stops part-way
 * through a newest-first list has already written that value, and starting
 * from it would skip every record behind the page it stopped on.
 */

import { NUMERIC_VALUE_TYPES } from '@objectstack/spec/data';
import type { ConnectorPullProtocol } from './connector-pull.js';
import { fieldOf } from './datasource-pull.js';
import type { SyncRunPosition } from './sync-run-ledger.js';

/**
 * Where the pull starts: the position the latest committed run of this mapping
 * stored, when it read the same connector into the same target field, else
 * `undefined`, which reads from the source's start.
 *
 * The ledger stores text, and the parameter is sent the value the target field
 * holds, so a numeric field's position goes back to the number it was: an
 * action that declares the parameter an integer refuses text.
 */
export function startingPosition(
    previous: SyncRunPosition | undefined,
    read: { connector: string; targetObject: string; target: string },
    targetSchema: unknown,
): string | number | undefined {
    if (!previous || previous.source !== read.connector || previous.watermarkField !== read.target
        || previous.targetObject !== read.targetObject) return undefined;
    if (!NUMERIC_VALUE_TYPES.has(String(fieldOf(targetSchema, read.target)?.type))) return previous.position;
    const number = Number(previous.position);
    return Number.isFinite(number) ? number : undefined;
}

/**
 * The position the run commits: the highest value it wrote to `target`, read
 * back from the store, or `undefined` when nothing it wrote is above `from` (a
 * position never moves back).
 *
 * Read back, not folded from the pulled records, so it is the stored form of
 * the value, ordered as the store orders it. A `synced` target's rows name the
 * run that wrote them (`writtenBy`), so only this run's are read: a second
 * mapping on the same target moves nothing here. A target without the
 * provenance columns is read whole.
 */
export async function highestWritten(q: {
    protocol: ConnectorPullProtocol;
    context: unknown;
    environmentId: string | undefined;
    targetObject: string;
    target: string;
    from: string | number | undefined;
    writtenBy: string | undefined;
}): Promise<string | number | undefined> {
    const read = await q.protocol.findData({
        object: q.targetObject,
        query: {
            object: q.targetObject,
            where: {
                ...(q.writtenBy ? { _sync_run_id: q.writtenBy } : {}),
                [q.target]: q.from === undefined ? { $ne: null } : { $gt: q.from },
            },
            orderBy: [{ field: q.target, order: 'desc' }],
            limit: 1,
            count: false,
        },
        context: q.context,
        ...(q.environmentId ? { environmentId: q.environmentId } : {}),
    });
    const rows = Array.isArray(read) ? read : Array.isArray(read?.records) ? read.records : [];
    const value: unknown = rows[0]?.[q.target];
    if (value instanceof Date) return value.toISOString();
    return typeof value === 'string' || typeof value === 'number' ? value : undefined;
}
