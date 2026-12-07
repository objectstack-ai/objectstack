// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#30808] The install-local door's private record of the unmanaged copies it
 * made itself — what lets its purge tell "a copy this door made" apart from
 * every other writable base.
 *
 * ## Why the door keeps a record of its own
 *
 * An unmanaged copy is an ordinary writable base once it lands: the import
 * stores no marker on the base manifest, the `-copy` default is also the
 * Studio duplicate's default id, and the copy writes no install-ledger entry.
 * Without a record, the purge's receipt read would reach every writable base's
 * `seed` items — a Studio-authored base's own seed rows included. So the door
 * records each base it copied, in the same act as the copy, and its purge
 * reaches only a base in this record; any other id keeps the purge's 404.
 *
 * ## Where it lives, and for how long
 *
 * [#40004] One row per base in `sys_unmanaged_copy`, the environment's own
 * database, written through the data engine under a system context. Every
 * replica reads the same row, and the row outlives the container: a hosted
 * environment's ledger directory is the container's temporary directory, so a
 * record kept there was gone after a redeploy and never seen by a replica that
 * did not make the copy. A record is:
 *   - written by the door when the copy lands, with or without sample data
 *     (`seeded` says which, so the purge can answer "no sample data was
 *     copied" instead of "not a copy");
 *   - removed when the base is uninstalled, through the protocol's uninstall
 *     cleanups.
 * A copy made before any record existed has none, so the purge does not reach
 * it.
 *
 * The table is used where the data engine holds the object (the door
 * registers it through the `manifest` service at `init`). A runtime with no
 * such engine keeps the record as before: one JSON file per base under
 * `<ledger dir>/unmanaged-copies/`, beside the install ledger (the ledger
 * reads only the `.json` files at its own top level, so the subdirectory is
 * never read as an install entry), lost with that directory.
 *
 * Records written to that directory before the table existed are not dropped:
 * a read that finds no row reads the file, writes its record into the table,
 * then removes the file (on the first read that names the base, and on the
 * listing's scan of the directory). A file that does not read as a record
 * stays where it is and answers as before (`failure` on a named read, skipped
 * on the scan). A file whose move into the table fails stays too, and still
 * answers from the file, so the record is never lost by the move (see
 * "What it leaves" below for the one move that is not wanted).
 *
 * ## Tied to the base instance, not only to its id
 *
 * "This door once copied this id" can outlive the base: a protocol without the
 * cleanup registry, a removal that failed, a base removed by another replica,
 * or an uninstall racing the record write. A later base under the same id —
 * a Studio duplicate also defaults to `<sourceId>-copy` — must not inherit
 * the purge. So the record also keeps the base's `instance`: the `version` and
 * `created_at` of the base's row in the package store (`sys_packages`). At
 * install they come from the import's own answer (`baseInstance`, #31530): the
 * package service's `publish` answers the `created_at` the row holds after its
 * write (the stamp it bound for a new row, the row's own for one already
 * stored), so the door never reads the row back after the copy. The store sets `created_at`
 * when it first inserts the row, keeps it when the same base is published
 * again, and an uninstall deletes the row, so a later base under the same id
 * gets a row of its own. The purge reads the row through the `package`
 * service's `get` and answers 404 when it is gone or its `created_at` differs.
 *
 * What it leaves:
 *   - [#40004] a file is moved into the table whenever no row names its base,
 *     so after an uninstall removed the row, a stale file of the same base on
 *     another replica's persistent disk (one the cleanup did not reach) is
 *     moved in again on that replica's next read. A record that carries an
 *     `instance` still reaches nothing (the base row it names is gone, and a
 *     later base under the same id has another `created_at`); a record with no
 *     `instance` regains its reach by id alone;
 *   - a runtime with no `package` service persists no base row; the record
 *     then holds no `instance`, and the purge's reach is by id alone — the
 *     condition above stays open there (such a base does not survive a
 *     restart either);
 *   - `created_at` is a `YYYY-MM-DD HH:MM:SS` UTC stamp, so a base uninstalled
 *     and re-created under the same id within the same second shares it;
 *   - a package service whose `publish` states no stamp (including one whose
 *     read of an already-stored row before its write faulted) leaves the import with
 *     no `baseInstance`; the door then writes no record and `copyRecord` says
 *     so (it fails closed, and no door writes that record later: the record's
 *     proof is the door's own act at install, and neither the base row nor
 *     its receipt marks a base as a copy, #31425);
 *   - the store's `get` catches an ordinary driver error (a lock timeout, a
 *     dropped connection), logs it and answers `null`; only its
 *     seam-unreadable refusal is thrown. At install this no longer matters
 *     (#31530: nothing is read there). At purge, reseed and count a passing
 *     store error reads as "no row", and the copy answers 404 (the door
 *     refuses, nothing is deleted); it fails closed, and the next call reads
 *     the row again. Only the seam refusal reaches those doors as a 503;
 *   - [#40004] a read of this door's own table that throws is a `failure`,
 *     as an unreadable record file always was: those doors answer 503 and
 *     delete or write nothing, and the listing shows no copy.
 */

import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { isWritablePackage, type PackageWritabilityEngine } from '@objectstack/metadata-protocol';
import type { HeldUnmanagedCopy } from './install-local-door-service.js';

/** The subdirectory of the ledger directory the file records live in. */
export const UNMANAGED_COPIES_SUBDIR = 'unmanaged-copies';

/** [#40004] The object the records live in, where the data engine holds it ({@link SysUnmanagedCopy}). */
export const UNMANAGED_COPY_OBJECT = 'sys_unmanaged_copy';

/** One base the door copied. */
export interface UnmanagedCopyRecordEntry {
    /** The new base's package id. */
    baseId: string;
    /** The package it was copied from. */
    sourcePackageId: string;
    sourceVersion?: string;
    /** Whether the copy took the package's sample data (`seedSampleData: true`). */
    seeded: boolean;
    /** When the copy landed (ISO 8601). */
    copiedAt: string;
    /** The installer's user id, when the request named one. */
    copiedBy?: string;
    /**
     * The base's row in the package store when the copy landed — absent on a
     * runtime with no `package` service (see the module docblock).
     */
    instance?: UnmanagedCopyInstance;
}

/** The base instance a record is tied to: its `sys_packages` row's `version` and `created_at`. */
export interface UnmanagedCopyInstance {
    version: string;
    createdAt: string;
}

/** The `package` service's read of one stored base row (`service-package`'s `get`), named by shape. */
export interface UnmanagedCopyPackageStore {
    get(packageId: string, version?: string): Promise<{ version?: unknown; created_at?: unknown } | null>;
}

/**
 * The base instance as the package store holds it now: the row's `version` and
 * `created_at`, `null` when the store holds no row of it, `undefined` when the
 * row carries no readable stamp.
 */
export async function readUnmanagedCopyInstance(
    store: UnmanagedCopyPackageStore,
    baseId: string,
    version?: string,
): Promise<UnmanagedCopyInstance | null | undefined> {
    const row = await store.get(baseId, version ?? 'latest');
    if (row === null || row === undefined) return null;
    const createdAt = row.created_at instanceof Date ? row.created_at.toISOString() : row.created_at;
    if (typeof row.version !== 'string' || typeof createdAt !== 'string' || createdAt === '') return undefined;
    return { version: row.version, createdAt };
}

/**
 * A record read: the entry, `null` for no record, or why the record could not
 * be read (`file` names the record file when the failure is that file's).
 */
export type UnmanagedCopyRecordRead =
    | { entry: UnmanagedCopyRecordEntry; failure?: undefined }
    | { entry: null; failure?: undefined }
    | { entry?: undefined; failure: string; file?: string };

/**
 * [#40004] The slice of the data engine the record uses (ObjectQL's, declared
 * structurally, as the shared binding credential's ledger declares it), and
 * the registry read that says whether the engine holds the object.
 */
export interface UnmanagedCopyEngine {
    find(object: string, query?: Record<string, unknown>): Promise<unknown>;
    insert(object: string, data: Record<string, unknown>, options?: Record<string, unknown>): Promise<unknown>;
    update(object: string, data: Record<string, unknown>, options?: Record<string, unknown>): Promise<unknown>;
    delete(object: string, options?: Record<string, unknown>): Promise<unknown>;
    registry?: { getObject?(name: string): unknown };
}

/** System context: the rows are the door's own; no caller's grants apply to them. */
const SYSTEM_CONTEXT = { isSystem: true, positions: [], permissions: [] } as const;

const ROW_FIELDS = [
    'id', 'base_id', 'source_package_id', 'source_version', 'seeded', 'copied_at', 'copied_by',
    'instance_version', 'instance_created_at',
];

function recordFilename(baseId: string): string {
    return baseId.replace(/[^a-zA-Z0-9._-]/g, '_') + '.json';
}

function isRecordEntry(value: unknown, baseId: string): value is UnmanagedCopyRecordEntry {
    if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
    const v = value as Record<string, unknown>;
    const instance = v.instance as Record<string, unknown> | undefined;
    return v.baseId === baseId
        && typeof v.sourcePackageId === 'string'
        && typeof v.seeded === 'boolean'
        && typeof v.copiedAt === 'string'
        && (instance === undefined
            || (instance !== null && typeof instance === 'object'
                && typeof instance.version === 'string' && typeof instance.createdAt === 'string'));
}

/** The rows of a data engine `find` answer, whichever envelope it came in. */
function rowsOf(found: unknown): Record<string, unknown>[] {
    if (Array.isArray(found)) return found as Record<string, unknown>[];
    const env = found as { data?: unknown; records?: unknown; value?: unknown } | null | undefined;
    for (const candidate of [env?.data, env?.records, env?.value]) {
        if (Array.isArray(candidate)) return candidate as Record<string, unknown>[];
    }
    return [];
}

function text(v: unknown): string | undefined {
    if (typeof v === 'string' && v.length > 0) return v;
    if (v instanceof Date) return v.toISOString();
    return undefined;
}

/** The truthiness a driver stores a boolean as (`true`, `1`, `'1'`, `'true'`). */
function flag(v: unknown): boolean | undefined {
    if (typeof v === 'boolean') return v;
    if (v === 1 || v === '1' || v === 'true') return true;
    if (v === 0 || v === '0' || v === 'false') return false;
    return undefined;
}

/** A row as a record entry, or `undefined` when it does not read as one. */
function entryOfRow(row: Record<string, unknown>): UnmanagedCopyRecordEntry | undefined {
    const baseId = text(row.base_id);
    const sourcePackageId = text(row.source_package_id);
    const copiedAt = text(row.copied_at);
    const seeded = flag(row.seeded);
    if (!baseId || !sourcePackageId || !copiedAt || seeded === undefined) return undefined;
    const instanceVersion = text(row.instance_version);
    const instanceCreatedAt = text(row.instance_created_at);
    // Half an instance is no instance a base can be checked against: the row is unreadable.
    if ((instanceVersion === undefined) !== (instanceCreatedAt === undefined)) return undefined;
    const sourceVersion = text(row.source_version);
    const copiedBy = text(row.copied_by);
    return {
        baseId,
        sourcePackageId,
        ...(sourceVersion !== undefined ? { sourceVersion } : {}),
        seeded,
        copiedAt,
        ...(copiedBy !== undefined ? { copiedBy } : {}),
        ...(instanceVersion !== undefined && instanceCreatedAt !== undefined
            ? { instance: { version: instanceVersion, createdAt: instanceCreatedAt } }
            : {}),
    };
}

function columnsOf(entry: UnmanagedCopyRecordEntry): Record<string, unknown> {
    return {
        source_package_id: entry.sourcePackageId,
        source_version: entry.sourceVersion ?? null,
        seeded: entry.seeded,
        copied_at: entry.copiedAt,
        copied_by: entry.copiedBy ?? null,
        instance_version: entry.instance?.version ?? null,
        instance_created_at: entry.instance?.createdAt ?? null,
    };
}

export class UnmanagedCopyRecord {
    /** The directory the file records live in (the store without the table, and the records from before it). */
    readonly dir: string;

    /**
     * @param ledgerDir the install ledger's directory; file records live in its `unmanaged-copies/`.
     * @param resolveEngine [#40004] the data engine, asked at each call; the
     *   records live in {@link UNMANAGED_COPY_OBJECT} when it answers one that
     *   holds the object, and in the directory otherwise.
     * @param warn [#40004] told each failure a read swallows (the listing's
     *   table read, a move from the directory that did not land).
     */
    constructor(
        ledgerDir: string,
        private readonly resolveEngine: () => unknown = () => undefined,
        private readonly warn: (message: string) => void = () => {},
    ) {
        this.dir = join(ledgerDir, UNMANAGED_COPIES_SUBDIR);
    }

    /** The record file of `baseId` — named in an answer about that file. */
    fileOf(baseId: string): string {
        return this.fileFor(baseId);
    }

    /** [#40004] Where a record written now is kept, as an answer names it. */
    where(): string {
        return this.table() ? `the environment database (${UNMANAGED_COPY_OBJECT})` : this.dir;
    }

    /** [#40004] The engine that holds the object, or `undefined`: the records are then the directory's. */
    private table(): UnmanagedCopyEngine | undefined {
        let engine: Partial<UnmanagedCopyEngine> | undefined;
        try { engine = this.resolveEngine() as Partial<UnmanagedCopyEngine> | undefined; } catch { return undefined; }
        if (!engine || typeof engine.find !== 'function' || typeof engine.insert !== 'function'
            || typeof engine.update !== 'function' || typeof engine.delete !== 'function') return undefined;
        let held: unknown;
        try { held = engine.registry?.getObject?.(UNMANAGED_COPY_OBJECT); } catch { return undefined; }
        return held ? engine as UnmanagedCopyEngine : undefined;
    }

    private fileFor(baseId: string): string {
        return join(this.dir, recordFilename(baseId));
    }

    /**
     * Write the record of `entry.baseId`, replacing any earlier one: a row of
     * the table where the engine holds it, a file otherwise (written whole,
     * then renamed into place). Throws when it could not be written.
     */
    async write(entry: UnmanagedCopyRecordEntry): Promise<void> {
        const engine = this.table();
        if (!engine) {
            this.writeFile(entry);
            return;
        }
        const columns = columnsOf(entry);
        const existing = await this.findRows(engine, { base_id: entry.baseId });
        if (existing.length > 0) {
            await engine.update(UNMANAGED_COPY_OBJECT, { id: existing[0]!.id, ...columns }, { context: SYSTEM_CONTEXT });
            return;
        }
        try {
            await engine.insert(UNMANAGED_COPY_OBJECT, { base_id: entry.baseId, ...columns }, { context: SYSTEM_CONTEXT });
        } catch (err) {
            // Another replica inserted the row between this read and this
            // insert (the unique index on `base_id` refused the second). A write
            // replaces whatever is stored, so this one lands on that row.
            if ((err as { code?: unknown })?.code !== 'DUPLICATE_RECORD') throw err;
            const raced = await this.findRows(engine, { base_id: entry.baseId });
            if (raced.length === 0) throw err;
            await engine.update(UNMANAGED_COPY_OBJECT, { id: raced[0]!.id, ...columns }, { context: SYSTEM_CONTEXT });
        }
    }

    /**
     * The record of `baseId`. A record that exists but does not read as this
     * base's record, or a table that could not be read, is a `failure`, never
     * "no record": the caller decides what an unreadable record refuses. With
     * the table, a base with no row is read from the directory, and a record
     * found there is moved into the table ({@link adopt}).
     */
    async read(baseId: string): Promise<UnmanagedCopyRecordRead> {
        const engine = this.table();
        if (!engine) return this.readFile(baseId);
        let rows: Record<string, unknown>[];
        try {
            rows = await this.findRows(engine, { base_id: baseId });
        } catch (err: any) {
            return { failure: `the unmanaged-copy record of '${baseId}' could not be read from ${UNMANAGED_COPY_OBJECT}: ${err?.message ?? err}` };
        }
        if (rows.length > 0) {
            const entry = entryOfRow(rows[0]!);
            if (!entry || entry.baseId !== baseId) {
                return { failure: `the unmanaged-copy record of '${baseId}' in ${UNMANAGED_COPY_OBJECT} does not read as a record` };
            }
            return { entry };
        }
        const local = this.readFile(baseId);
        if (local.entry) await this.adopt(engine, local.entry);
        return local;
    }

    /**
     * [#39881] Every record of a copy made from `sourcePackageId`, newest
     * first. Unlike {@link read}, a record that does not read as one is
     * skipped rather than reported, and so is a table that could not be read:
     * this read only tells the marketplace listing whether a copy is held, so
     * an unreadable record can only leave a copy unshown (the install door
     * still refuses a second copy over it). [#40004] With the table, the
     * directory's records are read too and moved into the table.
     */
    async copiesOf(sourcePackageId: string): Promise<UnmanagedCopyRecordEntry[]> {
        const engine = this.table();
        const found = new Map<string, UnmanagedCopyRecordEntry>();
        if (engine) {
            let rows: Record<string, unknown>[] = [];
            try {
                rows = await this.findRows(engine, { source_package_id: sourcePackageId });
            } catch (err: any) {
                rows = [];
                this.warn(`the unmanaged-copy records of '${sourcePackageId}' could not be read from ${UNMANAGED_COPY_OBJECT} `
                    + `(${err?.message ?? err}); a copy they hold is not shown as installed until a read succeeds`);
            }
            for (const row of rows) {
                const entry = entryOfRow(row);
                if (entry && entry.sourcePackageId === sourcePackageId && !found.has(entry.baseId)) found.set(entry.baseId, entry);
            }
        }
        for (const entry of this.fileCopiesOf(sourcePackageId)) {
            if (found.has(entry.baseId)) continue;
            found.set(entry.baseId, entry);
            if (engine) await this.adopt(engine, entry);
        }
        return [...found.values()].sort((a, b) => b.copiedAt.localeCompare(a.copiedAt));
    }

    /**
     * Remove the record of `baseId`: its row, and any file left from before
     * the table. Answers whether there was one; throws when the table could
     * not be written.
     */
    async remove(baseId: string): Promise<boolean> {
        let removed = false;
        const engine = this.table();
        if (engine) {
            for (const row of await this.findRows(engine, { base_id: baseId })) {
                await engine.delete(UNMANAGED_COPY_OBJECT, { where: { id: row.id }, context: SYSTEM_CONTEXT });
                removed = true;
            }
        }
        const file = this.fileFor(baseId);
        if (existsSync(file)) {
            rmSync(file, { force: true });
            removed = true;
        }
        return removed;
    }

    /**
     * [#40004] Move a record found in the directory into the table, then
     * remove its file. A move that fails leaves the file, which still answers
     * this read and is moved on a later one: the record is never lost by it.
     * A row another replica wrote meanwhile is kept, and the file goes.
     */
    private async adopt(engine: UnmanagedCopyEngine, entry: UnmanagedCopyRecordEntry): Promise<void> {
        try {
            const stored = await this.findRows(engine, { base_id: entry.baseId });
            if (stored.length === 0) {
                await engine.insert(UNMANAGED_COPY_OBJECT, { base_id: entry.baseId, ...columnsOf(entry) }, { context: SYSTEM_CONTEXT });
            }
            rmSync(this.fileFor(entry.baseId), { force: true });
        } catch (err: any) {
            // The file stays and answers; a later read moves it.
            this.warn(`the unmanaged-copy record ${this.fileFor(entry.baseId)} could not be moved into ${UNMANAGED_COPY_OBJECT} `
                + `(${err?.message ?? err}); it stays on this disk and is read from there until a move succeeds`);
        }
    }

    private async findRows(engine: UnmanagedCopyEngine, where: Record<string, unknown>): Promise<Record<string, unknown>[]> {
        const found = await engine.find(UNMANAGED_COPY_OBJECT, { where, fields: ROW_FIELDS, context: SYSTEM_CONTEXT });
        return rowsOf(found);
    }

    private writeFile(entry: UnmanagedCopyRecordEntry): void {
        mkdirSync(this.dir, { recursive: true });
        const file = this.fileFor(entry.baseId);
        const staging = `${file}.${randomBytes(6).toString('hex')}.tmp`;
        writeFileSync(staging, JSON.stringify(entry, null, 2) + '\n', 'utf8');
        renameSync(staging, file);
    }

    private readFile(baseId: string): UnmanagedCopyRecordRead {
        const file = this.fileFor(baseId);
        if (!existsSync(file)) return { entry: null };
        let parsed: unknown;
        try {
            parsed = JSON.parse(readFileSync(file, 'utf8'));
        } catch (err: any) {
            return { failure: `the unmanaged-copy record ${file} could not be read: ${err?.message ?? err}`, file };
        }
        if (!isRecordEntry(parsed, baseId)) {
            return { failure: `the unmanaged-copy record ${file} is not a record of '${baseId}'`, file };
        }
        return { entry: parsed };
    }

    private fileCopiesOf(sourcePackageId: string): UnmanagedCopyRecordEntry[] {
        let names: string[];
        try {
            names = readdirSync(this.dir);
        } catch {
            return [];
        }
        const found: UnmanagedCopyRecordEntry[] = [];
        for (const name of names) {
            if (!name.endsWith('.json')) continue;
            let parsed: unknown;
            try {
                parsed = JSON.parse(readFileSync(join(this.dir, name), 'utf8'));
            } catch {
                continue;
            }
            const baseId = (parsed as { baseId?: unknown } | null)?.baseId;
            if (typeof baseId !== 'string' || recordFilename(baseId) !== name) continue;
            if (!isRecordEntry(parsed, baseId) || parsed.sourcePackageId !== sourcePackageId) continue;
            found.push(parsed);
        }
        return found;
    }
}

/** [#39881] The services {@link findHeldUnmanagedCopy} reads, by name; `getService` throws for an empty slot. */
export interface HeldUnmanagedCopyServices {
    getService<T>(name: string): T;
}

/**
 * [#39881] The unmanaged copy of `sourcePackageId` the environment holds now
 * (the install-local door's `heldUnmanagedCopyOf`), or `null`.
 *
 * A record says only that this door once made the copy; the copy is held while
 * its base is still installed and writable (the `objectql` registry, as the
 * sample-data doors ask it first) and, when the record carries an `instance`,
 * while the package store's row of the base is still that instance: a later
 * base under the same id (a Studio duplicate also defaults to `-copy`) is not
 * the copy. The newest held copy answers. Every read that fails (no engine,
 * no store, a store that throws) is "not held": the listing then shows the
 * package as not installed, never a copy that is gone.
 */
export async function findHeldUnmanagedCopy(
    record: UnmanagedCopyRecord,
    services: HeldUnmanagedCopyServices,
    sourcePackageId: string,
): Promise<HeldUnmanagedCopy | null> {
    if (!sourcePackageId) return null;
    const copies = await record.copiesOf(sourcePackageId);
    if (copies.length === 0) return null;
    let ql: PackageWritabilityEngine | undefined;
    try { ql = services.getService<PackageWritabilityEngine>('objectql'); } catch { return null; /* no data engine — no base */ }
    let store: Partial<UnmanagedCopyPackageStore> | undefined;
    try { store = services.getService<Partial<UnmanagedCopyPackageStore>>('package'); } catch { store = undefined; }
    for (const entry of copies) {
        if (!ql?.registry?.getPackage?.(entry.baseId) || !isWritablePackage(ql, entry.baseId)) continue;
        if (entry.instance !== undefined) {
            if (typeof store?.get !== 'function') continue;
            let held: UnmanagedCopyInstance | null | undefined;
            try {
                held = await readUnmanagedCopyInstance(store as UnmanagedCopyPackageStore, entry.baseId, entry.instance.version);
            } catch {
                continue;
            }
            if (!held || held.createdAt !== entry.instance.createdAt) continue;
        }
        return {
            baseId: entry.baseId,
            sourcePackageId: entry.sourcePackageId,
            ...(entry.sourceVersion !== undefined ? { sourceVersion: entry.sourceVersion } : {}),
            copiedAt: entry.copiedAt,
        };
    }
    return null;
}
