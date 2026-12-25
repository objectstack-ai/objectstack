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
import { canonOf, rereadFrom, spellCanon, type RereadStretch } from './datasource-window-read.js';
import type { SyncRunPosition } from './sync-run-ledger.js';

/** Where an incremental pull starts, and the committed position it resumed from. */
export interface ConnectorReadStart {
    /** The value sent as `watermark.param`. */
    from: string | number;
    /** The committed position: `from`, or a re-read stretch above it. No position is committed at or below it. */
    resumed: string | number;
}

/**
 * Where the pull starts: the position the latest committed run of this mapping
 * stored, when it read the same connector into the same target field, else
 * `undefined`, which reads from the source's start.
 *
 * The ledger stores text, and the parameter is sent the value the target field
 * holds, so a numeric field's position goes back to the number it was: an
 * action that declares the parameter an integer refuses text.
 *
 * [ADR-0153 D2, amendment 2026-12-24] With a re-read stretch the read starts
 * that much below the position, spelled as the position is. The caller has
 * judged the stretch against the target field's type (`rereadStretchRefusal`).
 */
export function startingPosition(
    previous: SyncRunPosition | undefined,
    read: { connector: string; targetObject: string; target: string },
    targetSchema: unknown,
    stretch: RereadStretch = {},
): ConnectorReadStart | undefined {
    if (!previous || previous.source !== read.connector || previous.watermarkField !== read.target
        || previous.targetObject !== read.targetObject) return undefined;
    const type = fieldOf(targetSchema, read.target)?.type;
    if (NUMERIC_VALUE_TYPES.has(String(type))) {
        const number = Number(previous.position);
        return Number.isFinite(number) ? { from: number - (stretch.amount ?? 0), resumed: number } : undefined;
    }
    const resumed = previous.position;
    if (stretch.seconds === undefined || (type !== 'datetime' && type !== 'date')) return { from: resumed, resumed };
    const reading = canonOf(type, resumed);
    return reading.ok ? { from: spellCanon(type, rereadFrom(type, reading.canon, stretch)), resumed } : undefined;
}

/**
 * Where a position's ceiling is, as a target field of `type` stores it, or
 * none: the start of the whole second the read began in, because a source that
 * stamps whole seconds stamps a change made later in that second with its start.
 */
function ceilingOf(type: unknown, readBegan: string): string | undefined {
    if (type === 'datetime') return `${readBegan.slice(0, 19)}.000Z`;
    return type === 'date' ? readBegan.slice(0, 10) : undefined;
}

/**
 * The position the run commits, or `undefined` when there is none above
 * `resumed`, the position it resumed from (a position never moves back, however
 * far below it the read started): the highest value it wrote to `target`, but
 * for a `datetime` or `date` target never past the instant the read began.
 *
 * The ceiling is D2 invariant 9 (b) for a connector source. A record already
 * read can be changed while later pages are read, and one of those pages can
 * carry a record changed later still. Committed past the first change, the
 * position would never ask for it again. Every change made after `readBegan`
 * is stamped at or above the ceiling, so the next pull reads it, whatever the paging
 * style or the order the source sends. The unpaged read has the same gap,
 * between the call and the answer, and takes the same ceiling.
 *
 * It compares the source's timestamps with this server's clock, so a source
 * whose clock runs behind can still lose a change inside that difference. A
 * number or text watermark has no clock to compare with and is committed as
 * written: the `watermark` describe states that limit, and `rereadSeconds` and
 * `rereadAmount` narrow it.
 *
 * Read back, not folded from the pulled records, so it is the stored form of
 * the value, ordered as the store orders it. A `synced` target's rows name the
 * run that wrote them (`writtenBy`), so only this run's are read: a second
 * mapping on the same target moves nothing here. A target without the
 * provenance columns is read whole.
 */
export async function positionToCommit(q: {
    protocol: ConnectorPullProtocol;
    context: unknown;
    environmentId: string | undefined;
    targetObject: string;
    targetSchema: unknown;
    target: string;
    resumed: string | number | undefined;
    writtenBy: string | undefined;
    /** ISO instant taken before the read's first call. */
    readBegan: string;
}): Promise<string | number | undefined> {
    const read = await q.protocol.findData({
        object: q.targetObject,
        query: {
            object: q.targetObject,
            where: {
                ...(q.writtenBy ? { _sync_run_id: q.writtenBy } : {}),
                [q.target]: q.resumed === undefined ? { $ne: null } : { $gt: q.resumed },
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
    const highest = value instanceof Date ? value.toISOString() : value;
    if (typeof highest !== 'string' && typeof highest !== 'number') return undefined;
    const ceiling = ceilingOf(fieldOf(q.targetSchema, q.target)?.type, q.readBegan);
    if (ceiling === undefined || !(new Date(highest).getTime() > Date.parse(ceiling))) return highest;
    return q.resumed !== undefined && Date.parse(ceiling) <= new Date(q.resumed).getTime() ? undefined : ceiling;
}
