// Copyright (c) 2027 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#48201] The package records of a deployment whose database is shared: what
 * was installed on it and what was switched off while it was running, read and
 * written in `sys_package_record` (`sys-package-record.object.ts` says why the
 * database and not a file).
 *
 * Two users, one table, each with fields of its own:
 *
 *   - the install-local door keeps its install ledger in step with the table
 *     ({@link PackageRecords.bringLedgerInStep}, {@link PackageRecords.storeInstall},
 *     {@link PackageRecords.markRemoved}). The ledger's files stay, as this
 *     replica's copy of the rows, so every reader of the ledger directory reads
 *     what it read before;
 *   - the package-state store (`shared-package-state.ts`) keeps who switched
 *     what off ({@link PackageRecords.switches}, {@link PackageRecords.storeSwitch}).
 *
 * ## When the table is used
 *
 * Exactly when the default database is one that several servers can open at
 * once ({@link databaseIsShared}): PostgreSQL, MySQL, a remote libSQL
 * database. NOT "when replicas are declared": a package is installed in a
 * maintenance window, on ONE replica with the declaration lifted, and a store
 * chosen by the declaration would be this replica's file at that very moment.
 * On a local database file nothing here runs and the files are the store.
 *
 * ## Through the driver, not the engine
 *
 * The switches are read before the schema sync and before this object is
 * registered on the engine (`AppPlugin.init()` needs them before the first
 * package registers), and `os migrate` reads the installs on a boot that
 * registers neither. So both reads and writes go to the default driver, over
 * text columns alone, which need no field type to decode. A table that does not
 * exist yet reads as no rows, which is what it holds.
 *
 * ## One row per package id, never deleted
 *
 * The row's `id` is a digest of the package id, so two writers of one package
 * meet on the primary key. A removed install and a switch back on are both
 * WRITTEN (`removed`, `on`), never a deleted row: an older file on another
 * replica's disk is then recognised as older, and cannot bring the package, or
 * the switch-off, back.
 *
 * ## Which file is older
 *
 * The row keeps the digests of the records it held before (`earlier_digests`),
 * so a file left on another replica's disk is known for what it is, whatever
 * the clocks of the two servers said when they wrote their records. Only a file
 * the table never held is judged by its install time ({@link PackageRecords.bringLedgerInStep}).
 */

import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { IDataDriver } from '@objectstack/spec/contracts';
import { isMissingTableError, isUniqueViolationError } from '@objectstack/types';

import { LocalManifestSource, type InstalledManifestEntry } from './local-manifest-source.js';

/** The object the records live in ({@link SysPackageRecord}). */
export const PACKAGE_RECORD_OBJECT = 'sys_package_record';

/** The slice of the data-driver contract the records use. */
export type PackageRecordDriver = Pick<IDataDriver, 'find' | 'create' | 'upsert'>;

/** The dialects of a database server. A local file answers `sqlite`. */
const SERVER_DIALECTS: ReadonlySet<unknown> = new Set(['postgres', 'mysql']);
/** The libSQL transports whose writes land on a server, whatever the local copy. */
const SERVER_TRANSPORTS: ReadonlySet<unknown> = new Set(['remote', 'replica']);

/**
 * Whether `driver` opens a database several servers can share. Read off the
 * driver's own public answers, structurally as `service-package` reads them
 * (this package depends on no driver): `SqlDriver.dialectName`, and
 * `TursoDriver.transportMode`, whose dialect is SQLite's over a server. A
 * driver that answers neither is not taken for one.
 */
export function databaseIsShared(driver: unknown): boolean {
    const answers = driver as { dialectName?: unknown; transportMode?: unknown } | null | undefined;
    return SERVER_DIALECTS.has(answers?.dialectName) || SERVER_TRANSPORTS.has(answers?.transportMode);
}

/** The engine's default driver when its database is shared, else `undefined`. */
export function sharedDatabaseDriver(engine: unknown): PackageRecordDriver | undefined {
    const host = engine as { getDefaultDriverName?(): string | undefined; getDriverByName?(name: string): unknown } | null | undefined;
    const name = host?.getDefaultDriverName?.();
    const driver = name === undefined ? undefined : host?.getDriverByName?.(name);
    return databaseIsShared(driver) ? driver as PackageRecordDriver : undefined;
}

/** The row id of one package: a digest, so no two package ids can share a row. */
export function packageRecordId(packageId: string): string {
    return `pkr_${createHash('sha256').update(packageId).digest('hex').slice(0, 32)}`;
}

const digestOf = (text: string): string => createHash('sha256').update(text).digest('hex');

type Row = Record<string, unknown>;

const text = (value: unknown): string | undefined => (typeof value === 'string' && value.length > 0 ? value : undefined);

/** When the install an install record is about was made. `NaN` for a text that does not say. */
function installedAt(record: string | undefined): number {
    try { return Date.parse((JSON.parse(record ?? '') as Partial<InstalledManifestEntry>).installedAt ?? ''); } catch { return NaN; }
}

/**
 * How many earlier records a row remembers. A file older than that many changes
 * of one package is judged by its install time, as one never seen is.
 */
const EARLIER_RECORDS = 100;

/** The install half of one row, without the record itself. */
interface InstallRow {
    state: string;
    digest: string | undefined;
    /** Digests of the records this row held before, oldest first. */
    earlier: string[];
}

const installRowOf = (row: Row | undefined): InstallRow | undefined => {
    const state = text(row?.install_state);
    return state === undefined
        ? undefined
        : { state, digest: text(row?.install_digest), earlier: text(row?.earlier_digests)?.split(' ') ?? [] };
};

/** The columns that say which records a row held, once `next` replaces what `held` says. */
const earlierThan = (held: InstallRow | undefined, next: string | null): string | null => {
    const earlier = (held?.earlier ?? []).filter((digest) => digest !== next);
    if (held?.digest !== undefined && held.digest !== next) earlier.push(held.digest);
    return earlier.length === 0 ? null : earlier.slice(-EARLIER_RECORDS).join(' ');
};

/**
 * Whether `file` is a LATER install than `record`, the one the table holds. A
 * file the table held before is not, whatever time it says. Any other came from
 * outside: an operator did an upgrade or a repair on a copy of the deployment
 * and copied that file in, or a release before the table wrote it. Those two
 * are told apart by nothing but the install time.
 */
const isLaterInstall = (file: string, held: InstallRow, record: string | undefined): boolean =>
    !held.earlier.includes(digestOf(file)) && installedAt(file) > installedAt(record);

/** What {@link PackageRecords.bringLedgerInStep} did, by package id. */
export interface LedgerInStep {
    /** Files of this replica that the table did not know, now stored in it. */
    stored: string[];
    /** Records written to this replica's ledger from the table. */
    restored: string[];
    /** Files deleted because the package was removed. */
    removed: string[];
    /** Files the table did not take. They load on this replica alone. */
    notStored: Array<{ packageId: string; cause: unknown }>;
    /** Files this server's disk did not let it write or delete: here alone, the package is not as the table says. */
    notWritten: Array<{ packageId: string; cause: unknown }>;
}

export class PackageRecords {
    /** @param driver the default driver of a shared database, asked at each call ({@link sharedDatabaseDriver}). */
    constructor(private readonly resolveDriver: () => PackageRecordDriver | undefined) {}

    /** Whether the records live in the table. `false`: the files are the store. */
    get shared(): boolean {
        return this.resolveDriver() !== undefined;
    }

    private driver(): PackageRecordDriver {
        const driver = this.resolveDriver();
        if (!driver) throw new Error(`${PACKAGE_RECORD_OBJECT} is used with a shared database only`);
        return driver;
    }

    private async rows(fields: string[], where: Record<string, unknown> = {}): Promise<Row[]> {
        try {
            return await this.driver().find(PACKAGE_RECORD_OBJECT, { fields, where } as never);
        } catch (err) {
            // Before the schema sync that creates it, the table holds nothing.
            if (isMissingTableError(err, PACKAGE_RECORD_OBJECT)) return [];
            throw err;
        }
    }

    private async write(packageId: string, columns: Row): Promise<void> {
        await this.driver().upsert(
            PACKAGE_RECORD_OBJECT,
            { id: packageRecordId(packageId), package_id: packageId, ...columns },
            ['id'],
        );
    }

    /** Store the install record of a package, replacing any earlier one. Throws when it was not stored. */
    async storeInstall(packageId: string, record: string): Promise<void> {
        const digest = digestOf(record);
        await this.write(packageId, {
            install_state: 'installed', install_record: record, install_digest: digest,
            earlier_digests: earlierThan(await this.installRow(packageId), digest),
        });
    }

    /** Record that an installed package was removed. Throws when it was not stored. */
    async markRemoved(packageId: string): Promise<void> {
        await this.write(packageId, {
            install_state: 'removed', install_record: null, install_digest: null,
            earlier_digests: earlierThan(await this.installRow(packageId), null),
        });
    }

    /** The last switch somebody made, by package id. */
    async switches(): Promise<Map<string, 'on' | 'off'>> {
        const switched = new Map<string, 'on' | 'off'>();
        for (const row of await this.rows(['package_id', 'switched'])) {
            const packageId = text(row.package_id);
            if (packageId && (row.switched === 'on' || row.switched === 'off')) switched.set(packageId, row.switched);
        }
        return switched;
    }

    /** The last switch somebody made for one package. */
    async switchOf(packageId: string): Promise<'on' | 'off' | undefined> {
        const [row] = await this.rows(['switched'], { id: packageRecordId(packageId) });
        return row?.switched === 'on' || row?.switched === 'off' ? row.switched : undefined;
    }

    /** Record one switch. Throws when it was not stored. */
    async storeSwitch(packageId: string, switched: 'on' | 'off'): Promise<void> {
        await this.write(packageId, { switched });
    }

    private async installRows(): Promise<Map<string, InstallRow>> {
        const held = new Map<string, InstallRow>();
        for (const row of await this.rows(['package_id', 'install_state', 'install_digest', 'earlier_digests'])) {
            const packageId = text(row.package_id);
            const install = installRowOf(row);
            if (packageId && install) held.set(packageId, install);
        }
        return held;
    }

    private async installRow(packageId: string): Promise<InstallRow | undefined> {
        const [row] = await this.rows(['install_state', 'install_digest', 'earlier_digests'], { id: packageRecordId(packageId) });
        return installRowOf(row);
    }

    private async installRecord(packageId: string): Promise<string | undefined> {
        const [row] = await this.rows(['install_record'], { id: packageRecordId(packageId) });
        return text(row?.install_record);
    }

    /**
     * Make this replica's install ledger say what the table says, before the
     * packages load. The table wins: a file with another content is replaced, and
     * a file of a removed package is deleted. Two files are stored in it instead:
     * one it has never heard of, which is how the installs of a release before
     * this table, or of a database file moved to a server, come in; and one of a
     * later install ({@link isLaterInstall}). A file of a removed package is
     * deleted whatever it says: a removal is taken back by an install.
     *
     * A file that does not parse names no package, so it is left where it is
     * and reported by the ledger's own listing; when the table holds that
     * package, its file is written whole again.
     *
     * `store: false` only takes what the table says, and leaves those two for the
     * pass that may write: in `init()` the table may not exist yet.
     *
     * A file the disk does not let this server write or delete holds up no other
     * package ({@link LedgerInStep.notWritten}).
     *
     * Throws when the table could not be read: the caller says what then loads.
     */
    async bringLedgerInStep(ledger: LocalManifestSource, { store = true }: { store?: boolean } = {}): Promise<LedgerInStep> {
        const done: LedgerInStep = { stored: [], restored: [], removed: [], notStored: [], notWritten: [] };
        const held = await this.installRows();
        const inStep = new Set<string>();
        const onDisk = (packageId: string, list: string[], change: () => void): void => {
            try {
                change();
                list.push(packageId);
            } catch (cause) {
                done.notWritten.push({ packageId, cause });
            }
        };
        for (const entry of ledger.list().entries) {
            const packageId = text((entry as Partial<InstalledManifestEntry> | null)?.manifestId);
            if (!packageId) continue;
            const file = ledger.readText(packageId);
            if (file === undefined) continue;
            const row = held.get(packageId);
            if (row?.state === 'removed') {
                onDisk(packageId, done.removed, () => ledger.remove(packageId));
            } else if (row) {
                if (row.digest === digestOf(file)) {
                    inStep.add(packageId);
                } else if (isLaterInstall(file, row, await this.installRecord(packageId))) {
                    inStep.add(packageId);
                    if (!store) continue;
                    try {
                        await this.storeInstall(packageId, file);
                        done.stored.push(packageId);
                    } catch (cause) {
                        done.notStored.push({ packageId, cause });
                    }
                }
            } else if (store) {
                try {
                    const first = await this.storeIfUnknown(packageId, file);
                    if (first === undefined) {
                        done.stored.push(packageId);
                        inStep.add(packageId);
                    } else if (first.state === 'removed') {
                        onDisk(packageId, done.removed, () => ledger.remove(packageId));
                    } else {
                        // Another replica stored the package meanwhile: its row wins.
                        held.set(packageId, first);
                    }
                } catch (cause) {
                    done.notStored.push({ packageId, cause });
                }
            }
        }
        for (const [packageId, { state }] of held) {
            if (state !== 'installed' || inStep.has(packageId)) continue;
            const record = await this.installRecord(packageId);
            if (record === undefined) continue;
            onDisk(packageId, done.restored, () => ledger.writeText(packageId, record));
        }
        return done;
    }

    /** The row another replica wrote first, or `undefined` when `record` was stored. A row that holds only a switch is filled in. */
    private async storeIfUnknown(packageId: string, record: string): Promise<InstallRow | undefined> {
        const columns = { install_state: 'installed', install_record: record, install_digest: digestOf(record) };
        try {
            await this.driver().create(PACKAGE_RECORD_OBJECT, { id: packageRecordId(packageId), package_id: packageId, ...columns });
            return undefined;
        } catch (err) {
            if (!isUniqueViolationError(err)) throw err;
            const first = await this.installRow(packageId);
            if (first === undefined) await this.write(packageId, columns);
            return first;
        }
    }

    /**
     * The ledger a boot that only READS this deployment takes its installs from
     * (`os migrate`, `os audit`): `ledger` itself when its files already say
     * what the table says, which is the server's own home, and otherwise a
     * temporary copy that does, removed when the process exits. Neither the
     * table nor `ledger` is written. The container a migration runs in has a
     * disk of its own, and without this it would find no installed package.
     */
    async readingLedger(ledger: LocalManifestSource): Promise<LocalManifestSource> {
        const wanted = await this.installRecords(ledger);
        if (wanted === undefined) return ledger;
        const listing = ledger.listWithoutAdopting();
        const own = new LocalManifestSource(listing.dir);
        const dir = mkdtempSync(join(tmpdir(), 'os-installed-packages-'));
        process.once('exit', () => { try { rmSync(dir, { recursive: true, force: true }); } catch { /* a temporary directory */ } });
        const copy = new LocalManifestSource(dir);
        // A file that does not read is carried over, so it is still reported.
        for (const { file } of listing.skipped) own.copyFileTo(file, copy);
        for (const [packageId, record] of wanted) copy.writeText(packageId, record);
        return copy;
    }

    /**
     * The install records a boot that only reads takes, by package id, or
     * `undefined` when the files of `ledger` already say what the table says.
     * Nothing is written, here or in the table.
     */
    private async installRecords(ledger: LocalManifestSource): Promise<Map<string, string> | undefined> {
        const held = await this.installRows();
        if (held.size === 0) return undefined;
        const listing = ledger.listWithoutAdopting();
        const own = new LocalManifestSource(listing.dir);
        const files = new Map<string, string>();
        for (const entry of listing.entries) {
            const packageId = text((entry as Partial<InstalledManifestEntry> | null)?.manifestId);
            const file = packageId === undefined ? undefined : own.readText(packageId);
            if (packageId !== undefined && file !== undefined) files.set(packageId, file);
        }
        const differs = [...held].filter(([packageId, { state, digest }]) => {
            const file = files.get(packageId);
            return state === 'installed' ? file === undefined || digestOf(file) !== digest : file !== undefined;
        });
        if (differs.length === 0) return undefined;

        const wanted = new Map([...files].filter(([packageId]) => !held.has(packageId)));
        for (const [packageId, row] of held) {
            if (row.state !== 'installed') continue;
            const file = files.get(packageId);
            const record = file !== undefined && digestOf(file) === row.digest ? file : await this.installRecord(packageId);
            const taken = file !== undefined && isLaterInstall(file, row, record) ? file : record;
            if (taken !== undefined) wanted.set(packageId, taken);
        }
        return wanted;
    }

    /**
     * [#48202] What is installed and what is switched off, for a start that has
     * to know it before its kernel stands: the records {@link readingLedger}
     * answers, without its copy on disk. `offInFile` is what this server's own
     * file switches off, which counts while the table has no switch for it.
     */
    async readBeforeStart(
        ledger: LocalManifestSource,
        offInFile: Iterable<string>,
    ): Promise<{ entries: InstalledManifestEntry[]; off: Set<string> }> {
        const records = await this.installRecords(ledger);
        const switches = await this.switches();
        const entries = records === undefined
            ? ledger.listWithoutAdopting().entries
            : [...records.values()].flatMap((record) => {
                try { return [JSON.parse(record) as InstalledManifestEntry]; } catch { return []; }
            });
        const off = new Set([...offInFile].filter((packageId) => !switches.has(packageId)));
        for (const [packageId, switched] of switches) if (switched === 'off') off.add(packageId);
        return { entries, off };
    }
}

