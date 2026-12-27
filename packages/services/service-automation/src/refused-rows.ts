// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0153 D2, D7] The rows a pull refused, kept where an operator can read
 * them: which source row, and why.
 *
 * ADR-0153 D2 ("Why the committed value is capped") rules what a refusal costs:
 * "a refused row above every written row is read again by the next run, and one
 * below stays in the refused count (`degraded`) until a full pull." So a run
 * keeps two lists on `sys_sync_run`:
 *
 * - **its own refusals** (`refused_rows`), the first {@link RUN_REFUSED_ROWS};
 *   `refused_count` stays the exact total;
 * - **the open rows** (`open_refused_rows`): refused by this run or an earlier
 *   one, and not written since. They sit only on the run that holds the read
 *   position, which retention never removes, and are stored in the write that
 *   stores the position: whatever the position passed is on the list.
 *
 * A row leaves the open list when a run writes its key, or when a run that did
 * not resume from the stored position (a full pull) reads to its end without
 * refusing it. A row the source deleted while it was refused leaves only the
 * second way. Such a run starts the list anew at its first commit: stopped
 * after it, whatever it had not read lies past the position, and is read next.
 * A `connectorSource` that declares no `paging` reads one answer, which may be
 * a first page: by D3's rule its read is not known to be complete, so it starts
 * from the stored list ({@link RefusedRows.merge}) and removes only what it wrote.
 * So does a full pull whose first answer held nothing at `paging.nextPath`.
 *
 * ⛔ An entry holds a code and a field name, never the import runner's
 * sentence: a cell error quotes the source value, and a refused write may carry
 * a driver's text. The key is the source key itself, as `_sync_external_id`
 * spells it, and may be personal data: both columns are readable only with
 * `setup.access` (`./sys-sync-run.object.ts`).
 */

import { createHash } from 'node:crypto';
import type { ImportRowResult } from '@objectstack/core';
import { encodeSyncExternalId } from './sync-provenance-stamp.js';

/** The most of its own refusals a run keeps, in read order. */
export const RUN_REFUSED_ROWS = 50;
/** The most open rows a mapping keeps. */
export const OPEN_REFUSED_ROWS = 200;
/** The longest key kept whole ({@link listedKeyOf}). */
export const REFUSED_KEY_MAX = 255;

/** One refused row. */
export interface RefusedRow {
    /** The source key, as {@link listedKeyOf} spells it. Absent when the row has none (a blank match key). */
    key?: string;
    /** The import runner's code. */
    code: string;
    /** The target field the runner named, when it named one. */
    field?: string;
}

/** One row refused and not written since. */
export interface OpenRefusedRow extends RefusedRow {
    /** The `sys_sync_run` that refused it last. */
    run?: string;
    /** When that run refused it (ISO 8601). */
    at: string;
}

/** The open rows as `open_refused_rows` stores them. */
export interface OpenRefusedRows {
    rows: OpenRefusedRow[];
    /** More rows were refused than the list holds. Leaves only with a full pull. */
    more?: true;
}

const TOKEN = /^[A-Za-z0-9_.:-]{1,64}$/;
const FIELD = /^[A-Za-z0-9_.[\]$-]{1,255}$/;

/**
 * A source key as an entry holds it, and as a written row is looked up: whole,
 * or, when it is too long or holds a character a JSON column refuses (NUL, half
 * a surrogate pair), cut and cleaned, with `…` and a digest of the whole key
 * behind it, so two keys that differ only past the cut stay two entries.
 */
export function listedKeyOf(key: string): string {
    const kept = key.slice(0, REFUSED_KEY_MAX).replace(/\u0000|\p{Cs}/gu, '\uFFFD');
    if (kept === key) return key;
    return `${kept}…${createHash('sha256').update(JSON.stringify(key), 'utf8').digest('hex').slice(0, 12)}`;
}

/** What an entry is told apart by: its key, or, with none, its code and field. */
function identityOf(row: RefusedRow): string {
    return row.key !== undefined ? `k:${row.key}` : `c:${row.code}:${row.field ?? ''}`;
}

/** A thrown code or field is an author's or a driver's to spell: one that is not a name is not kept. */
function refusalOf(result: ImportRowResult, key: string | undefined): RefusedRow {
    return {
        ...(key === undefined ? {} : { key }),
        code: typeof result.code === 'string' && TOKEN.test(result.code) ? result.code : 'IMPORT_ROW_FAILED',
        ...(typeof result.field === 'string' && FIELD.test(result.field) ? { field: result.field } : {}),
    };
}

/** `open_refused_rows` as stored, or `undefined` for a column that holds none. */
export function readOpenRefusedRows(stored: unknown): OpenRefusedRows | undefined {
    let value = stored;
    if (typeof value === 'string') {
        try { value = JSON.parse(value); } catch { return undefined; }
    }
    const rows = (value as { rows?: unknown } | null | undefined)?.rows;
    if (!Array.isArray(rows)) return undefined;
    return {
        rows: rows.filter((r): r is OpenRefusedRow => typeof r?.code === 'string'),
        ...((value as { more?: unknown }).more === true ? { more: true as const } : {}),
    };
}

/** The refused rows of one run, and the open ones it carries. */
export class RefusedRows {
    private readonly first: RefusedRow[] = [];
    private readonly open = new Map<string, OpenRefusedRow>();
    private more = false;
    /** What an earlier run left open and this run has neither written nor refused again. */
    private readonly earlier = new Set<string>();
    private earlierMore = false;
    /** The run whose position, and open rows, this one resumed from. */
    resumedFrom: string | undefined;
    /** Whether the open rows differ from those the run resumed with, or stored with its last position. */
    changed = false;

    constructor(private readonly runId: string | undefined) {}

    /** Take over the open rows of the run whose position this one reads on from. */
    resume(runId: string, stored: OpenRefusedRows | undefined): void {
        this.resumedFrom = runId;
        for (const row of stored?.rows ?? []) {
            this.open.set(identityOf(row), row);
            this.earlier.add(identityOf(row));
        }
        this.more = this.earlierMore = stored?.more === true;
    }

    /**
     * Take in the rows another run of the mapping left open: one that stored a
     * position while this one was reading, or, for a full pull not known to be
     * complete, the one that holds the position.
     */
    merge(stored: OpenRefusedRows): void {
        for (const row of stored.rows) {
            const id = identityOf(row);
            if (!this.open.has(id) && this.put(id, row)) this.earlier.add(id);
        }
        if (stored.more) this.more = this.earlierMore = true;
    }

    /** One batch: `rows` as they were handed to the import runner, `results` its answers. */
    add(rows: ReadonlyArray<Record<string, unknown>>, matchFields: readonly string[], results: ReadonlyArray<ImportRowResult | undefined>): void {
        const at = new Date().toISOString();
        rows.forEach((row, i) => {
            const result = results[i];
            if (!result) return;
            const whole = encodeSyncExternalId(matchFields.map((f) => row[f]));
            const key = whole === undefined ? undefined : listedKeyOf(whole);
            if (result.ok) {
                if (key === undefined || (result.action !== 'created' && result.action !== 'updated')) return;
                const id = `k:${key}`;
                if (this.open.delete(id)) this.changed = true;
                this.earlier.delete(id);
                return;
            }
            const refused = refusalOf(result, key);
            if (this.first.length < RUN_REFUSED_ROWS) this.first.push(refused);
            const id = identityOf(refused);
            this.earlier.delete(id);
            this.put(id, { ...refused, ...(this.runId ? { run: this.runId } : {}), at });
        });
    }

    private put(id: string, row: OpenRefusedRow): boolean {
        this.changed = true;
        if (!this.open.has(id) && this.open.size >= OPEN_REFUSED_ROWS) {
            this.more = true;
            return false;
        }
        this.open.set(id, row);
        return true;
    }

    /** This run's own refusals, for `refused_rows`. */
    get own(): readonly RefusedRow[] { return this.first; }

    /** The open rows, for `open_refused_rows`; `undefined` when there are none. */
    get stored(): OpenRefusedRows | undefined {
        if (this.open.size === 0 && !this.more) return undefined;
        return { rows: [...this.open.values()], ...(this.more ? { more: true as const } : {}) };
    }

    /** How many open rows the list holds, for `open_refused_count`. */
    get openCount(): number { return this.open.size; }

    /**
     * The rows an earlier pull refused that this one neither wrote nor refused
     * again: what this run's own counts do not say. `undefined` when none are.
     * `atLeast` when the count is a floor: the list overflowed, or an entry
     * stands for every row without a key.
     */
    get left(): { rows: number; atLeast: boolean } | undefined {
        if (this.earlier.size === 0 && !this.earlierMore) return undefined;
        return { rows: this.earlier.size, atLeast: this.earlierMore || [...this.earlier].some((id) => id.startsWith('c:')) };
    }
}

/** The sentence for {@link RefusedRows.left}: the run's log line. `@objectstack/runtime`'s job outcome says the same. */
export function leftRefusedSentence(left: { rows: number; atLeast: boolean }): string {
    const what = left.rows === 0
        ? 'rows that an earlier pull refused may still not be written (there were more than the run record lists)'
        : `${left.atLeast ? 'at least ' : ''}${left.rows} row(s) an earlier pull refused are still not written`;
    return `${what}. Fix the cause, then change the row at the source or run a full pull (of a connectorSource, one that declares paging)`;
}
