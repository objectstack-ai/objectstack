// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Boot-time migration policy for the artifact-pinned boot (#8368, acceptance #5).
 *
 * ## Why the artifact-pinned boot needs its own policy
 *
 * The two-axis deployment model — fixed runtime image, app artifact named by
 * `OS_ARTIFACT_URL` — makes "upgrade the app" an env change plus a restart.
 * That is precisely the moment the physical schema and the metadata can
 * disagree, and it happens with no operator at a terminal: a container simply
 * comes up carrying a different artifact than the one that shaped the database.
 *
 * The standing production policy is deliberately hands-off — `autoMigrate:
 * 'safe'` is ignored under `NODE_ENV=production` and every divergence is
 * warned about, because the operator is assumed to be running `os migrate`
 * deliberately. On this path there is nobody to read a warning at the moment it
 * matters, so the acceptance list asks for something stricter and more
 * decidable:
 *
 *   - **safe (loosening) drift is applied** at boot, the same set
 *     `os migrate apply` applies without `--allow-destructive`;
 *   - **destructive drift refuses the boot**, with a message naming every
 *     change and the command that resolves it;
 *   - **nothing is skipped silently** — the third state, "shrug and serve", is
 *     the one this gate exists to delete.
 *
 * One driver-declared exception, and it is loud: a driver whose
 * `driftReportCaveat` says its report must not be acted on unattended (the
 * Turso REMOTE face, #23816) gets a warning naming that reason, and the gate
 * applies and refuses nothing — as when the report cannot be read at all.
 *
 * Another, just as loud (#46946): on PostgreSQL an index that has to wait for an
 * older database transaction is put off, as the schema sync of the same start
 * puts it off. One the sync has just put off is not tried a second time, any
 * other waits a boot's 30 seconds and not an operator's 120. The gate names
 * each and what builds it, and never refuses the boot over one: the sync
 * serves without it, and an open backup is not a schema that disagrees.
 *
 * `needs_confirm` drift is applied along with `safe`: `os migrate apply`'s own
 * split is `category !== 'destructive' || allowDestructive`, so "the
 * `--allow-destructive` class" the acceptance names is exactly
 * `category === 'destructive'` and nothing else. Re-deriving that boundary here
 * would be a second opinion about which changes are dangerous, and two opinions
 * is how one of them ends up wrong.
 *
 * ## Where it runs
 *
 * On the `kernel:ready` hook (Phase 3): after every plugin's `start()`, so
 * ObjectQL's schema sync has already created tables and added columns, and
 * before Phase 4 opens the HTTP socket. A throw from a boot-path hook
 * propagates and fails the boot, so "refuse to boot" is literal here — the port
 * never binds.
 *
 * Phase 3 also makes the verdict safe to record: every provider has registered
 * by then, so this is not the #4777 "judge a registry mid-fill" shape. The
 * drift set is final for this boot, with one exception.
 *
 * ## [#45343] The exception: the apps INSTALLED on the deployment
 *
 * The install-local door registers them on `kernel:ready` too, and this gate's
 * hook is the first one there. What such an app adds to the artifact's tables
 * read as orphaned, so the boot refused, advising the drop of columns in use.
 * {@link createArtifactBootMigrationGatePlugin} therefore decides in two steps
 * while an app is installed. At the first moment, as before: what is not
 * destructive is applied. Then, right behind the door: the destructive entries,
 * and of the proposed drops only those that are still proposed. Four things
 * follow.
 *
 *   - An entry on a column an installed app declares is the app's, not the
 *     artifact's: it is never applied and never refuses. The schema sync
 *     reports it.
 *   - While an installed app is not loaded, nobody knows which columns it uses.
 *     A drop is not judged then: the gate names the app and the boot goes on,
 *     as it does when the report cannot be read.
 *   - Another destructive change refuses then too, and the refusal names that app
 *     first: the change is to be applied once the app loads or is uninstalled.
 *   - What only the second reading finds (an installed app's own tables, or
 *     what it asks of the artifact's) is not the artifact's drift.
 *
 * ## [#46638] Another: the changes saved in Studio
 *
 * A field added in Studio is declared by its saved record alone. While a saved
 * object or object extension could not be read, a proposed drop is not judged, as
 * above: the gate names the record and the boot goes on. Another destructive
 * change refuses still, and the refusal says to settle the record first, because
 * `os migrate apply --allow-destructive` refuses until then
 * (`saved-changes-reading.ts`). The columns of a saved record that is not in
 * effect are kept by that command, so they refuse nothing here either
 * (`saved-field-columns.ts`).
 */

import chalk from 'chalk';
import type { ManagedDriftEntry } from '@objectstack/driver-sql';
import { savedChangesOf, unreadSavedChanges } from './saved-changes-reading.js';
import { keepUnservedFields, keptSavedFieldsLine } from './saved-field-columns.js';
import type { SqlDriverLike } from './schema-migrate.js';
import { columnsOfInstalledApps, INSTALL_DOOR_PLUGIN, judgeDrops, proposesDrop, type HostInstallDoor } from './served-drift-report.js';

/** What the gate decided, in a form a test can assert without booting a kernel. */
export interface ArtifactBootMigrationVerdict {
    /** `false` means: refuse the boot and print {@link refusal}. */
    ok: boolean;
    /** Safe/needs-confirm entries this gate actually applied. */
    applied: ManagedDriftEntry[];
    /** Entries the gate wanted to apply but the driver skipped, and indexes put off to the next start. */
    skipped: ManagedDriftEntry[];
    /** Destructive entries — non-empty implies `ok === false`. */
    destructive: ManagedDriftEntry[];
    /** Operator-facing refusal text; set only when `ok === false`. */
    refusal?: string;
}

/** One drift entry as a bullet — `table.column: message`, or `table: message`. */
function describeEntry(entry: ManagedDriftEntry): string {
    const where = entry.column ? `${entry.table}.${entry.column}` : entry.table;
    return `    • ${where} — ${entry.message}`;
}

/**
 * The operator message for a refused boot.
 *
 * Pure and exported so the wording is testable without a database: a refusal
 * whose text nobody checks drifts into "an error occurred", and this one is the
 * only thing standing between an operator and an unexplained crash-loop.
 */
export function formatDestructiveDriftRefusal(
    destructive: ManagedDriftEntry[],
    artifactDisplay: string,
    installedApps?: { notLoaded: string[] },
    unread: { what: string; fix: string } | null = null,
): string {
    const notLoaded = installedApps?.notLoaded ?? [];
    return [
        chalk.red(`  ✗ Refusing to boot — ${destructive.length} destructive schema change(s) required.`),
        '',
        chalk.dim(`     Artifact: ${artifactDisplay}`),
        chalk.dim('     The artifact this runtime was told to boot needs changes that can destroy'),
        chalk.dim('     data (dropping a column or table, tightening a constraint). Safe changes'),
        chalk.dim('     were applied; these were NOT, and the boot stops rather than serving an'),
        chalk.dim('     app whose schema silently disagrees with its metadata.'),
        '',
        ...destructive.map((d) => chalk.yellow(describeEntry(d))),
        '',
        // [#45343] The command must not run while an installed app is unread: a
        // drop it would make can be a column that app uses.
        ...(notLoaded.length > 0 ? [
            chalk.yellow(`     This start did not load ${notLoaded.join(', ')}.`),
            chalk.dim('     Settle that first: install a version of it that this release loads, or'),
            chalk.dim('     uninstall it. To do so, start this runtime on the artifact it ran before.'),
            chalk.dim('     An install record that cannot be read is repaired, or removed.'),
            '',
        ] : []),
        // [#46638] …nor while a saved change is unread: the command refuses then.
        ...(unread !== null ? [
            chalk.yellow(`     At this start ${unread.what}.`),
            chalk.dim(`     Settle that first. ${unread.fix}`),
            '',
        ] : []),
        chalk.dim(notLoaded.length > 0 || unread !== null
            ? '     Only then, with a backup taken first:'
            : '     Resolve deliberately, with a backup taken first:'),
        chalk.dim('       os migrate plan                          # review'),
        chalk.dim('       os migrate apply --allow-destructive     # apply'),
        ...(installedApps ? [
            chalk.dim('     Run both with the OS_HOME of this deployment: its installed apps are read there.'),
        ] : []),
        '',
        chalk.dim('     Then restart this runtime. A destructive change is never applied'),
        chalk.dim('     automatically at boot, and never skipped in silence.'),
    ].join('\n');
}

type Say = (message: string) => void;

/**
 * The drift this gate acts on, or `null` when it must not act: no SQL driver, a
 * report its driver says not to act on, or one that could not be read.
 */
async function readDrift(driver: SqlDriverLike | null, warn: Say): Promise<ManagedDriftEntry[] | null> {
    // No SQL driver (memory / mongo) — nothing issues managed DDL, so there is
    // no drift to classify and nothing for this policy to decide.
    if (!driver) return null;

    // [#23816] A driver that declares its report must not be acted on
    // unattended gets this gate's "did not run" answer: warn, apply nothing,
    // refuse nothing. The Turso REMOTE face declares one: a table its schema
    // sync created in an earlier release has no NOT NULL on the fields that
    // declare one (the sync creates it now, but never tightens an existing
    // column), so a healthy database can read as destructive drift; and
    // [#23848] the refusal's remedy, `os migrate apply --allow-destructive`,
    // now runs on that transport, applies a column drop or an index change
    // there, and names the rest as not applied.
    // Read from the driver's declaration, never from its transport name.
    const caveat = driver.driftReportCaveat;
    if (typeof caveat === 'string' && caveat) {
        warn(`  ⚠ Did not check the physical schema against the artifact: ${caveat}. Boot continues.`);
        return null;
    }

    try {
        return await driver.detectManagedDrift();
    } catch (err: any) {
        // Refusing on an introspection failure would make an unrelated database
        // hiccup indistinguishable from a destructive change. Warn — loudly,
        // this is the one path where the gate did not run.
        warn(
            `  ⚠ Could not check the physical schema against the artifact `
            + `(${err?.message ?? err}). Boot continues; run 'os migrate plan' to verify.`,
        );
        return null;
    }
}

/**
 * What this gate reads and sets of the SQL driver's own state, by name: an
 * internal arrangement (`ConcurrentIndexDeferral`, `pg-concurrent-index.ts` in
 * `@objectstack/driver-sql`), not an API. A driver without it puts nothing off.
 */
interface IndexBuildState {
    deferredBy: string | null;
    deferredUntil: number;
    bootRun?: boolean;
}

const indexBuildsOf = (driver: SqlDriverLike): IndexBuildState | undefined =>
    (driver as { concurrentIndexState?: IndexBuildState }).concurrentIndexState;

/** The index whose build waited in vain for an older transaction, while this start puts further builds off; else `null`. */
const putOffBy = (state: IndexBuildState | undefined): string | null =>
    (state !== undefined && Date.now() < state.deferredUntil ? state.deferredBy : null);

const buildsIndex = (d: ManagedDriftEntry): boolean =>
    d.op.type === 'create_index' || d.op.type === 'recreate_index' || d.op.type === 'replace_unique_index';

const putOffLine = (index: string): string =>
    `  ⚠ index put off, because an older database transaction is still open: ${index} `
    + `Boot continues. The next start builds it, or 'os migrate apply' does.`;

/**
 * Name the index the schema sync of this start waited for, where no drift entry
 * does. Its build left an INVALID index behind, which the drift report lists as
 * one to create, so this speaks only for an index that report leaves out: one
 * another session has begun to build since.
 */
function reportIndexTheSyncPutOff(driver: SqlDriverLike, drift: ManagedDriftEntry[], warn: Say): void {
    const index = putOffBy(indexBuildsOf(driver));
    if (index === null || drift.some((d) => d.op.type === 'create_index' && index.includes(`'${d.op.indexName}'`))) return;
    warn(putOffLine(`${index}.`));
}

/** Apply what is not destructive, refuse over what is. */
async function decide(
    driver: SqlDriverLike,
    drift: ManagedDriftEntry[],
    opts: {
        artifactDisplay: string; installedApps?: { notLoaded: string[] }; unread?: { what: string; fix: string } | null; info: Say; warn: Say;
    },
): Promise<ArtifactBootMigrationVerdict> {
    const destructive = drift.filter((d) => d.category === 'destructive');
    const safe = drift.filter((d) => d.category !== 'destructive');

    let applied: ManagedDriftEntry[] = [];
    let skipped: ManagedDriftEntry[] = [];
    const builds = indexBuildsOf(driver);
    const putOff = putOffBy(builds) === null ? [] : safe.filter(buildsIndex);
    const toApply = safe.filter((d) => !putOff.includes(d));
    if (toApply.length > 0) {
        if (builds) builds.bootRun = true;
        try {
            ({ applied, skipped } = await driver.applyMigrationEntries(toApply, { allowDestructive: false }));
        } finally {
            if (builds) builds.bootRun = false;
        }
        for (const d of applied) {
            opts.info(`  ↪ migrated ${d.op.type} on ${d.column ? `${d.table}.${d.column}` : d.table}`);
        }
        // A skip here is the driver declining (unsupported on this dialect), not
        // this gate's policy — say so rather than let it pass as applied.
        for (const d of skipped) {
            if (putOffBy(builds) !== null && buildsIndex(d)) putOff.push(d);
            else opts.warn(`  ⚠ schema change not applied by the driver: ${describeEntry(d).trim()}`);
        }
    }
    for (const d of putOff) opts.warn(putOffLine(describeEntry(d).trim()));
    skipped = [...new Set([...skipped, ...putOff])];

    if (destructive.length === 0) return { ok: true, applied, skipped, destructive };

    return {
        ok: false,
        applied,
        skipped,
        destructive,
        refusal: formatDestructiveDriftRefusal(destructive, opts.artifactDisplay, opts.installedApps, opts.unread),
    };
}

/**
 * Run the artifact-pinned boot's migration policy against a live SQL driver.
 *
 * Returns a verdict rather than throwing, so the caller owns how a refusal
 * travels (this one becomes a thrown boot failure; a test just reads it).
 */
export async function runArtifactBootMigrationGate(opts: {
    driver: SqlDriverLike | null;
    artifactDisplay: string;
    info?: (message: string) => void;
    warn?: (message: string) => void;
}): Promise<ArtifactBootMigrationVerdict> {
    const { driver, artifactDisplay, info = () => {}, warn = () => {} } = opts;
    const drift = await readDrift(driver, warn);
    if (!drift) return { ok: true, applied: [], skipped: [], destructive: [] };
    reportIndexTheSyncPutOff(driver!, drift, warn);
    return decide(driver!, drift, { artifactDisplay, info, warn });
}

/**
 * The gate as `os serve` composes it. `onRefusal` prints the text; the boot then
 * fails with the error thrown here.
 *
 * With no app installed it decides at the first moment of `kernel:ready` and is
 * done. With one, what is destructive waits for the hook registered from `start()`: the
 * kernel runs `start()` in dependency order and the handlers of a hook in the
 * order they were registered, so the dependency on the install door puts that
 * hook behind the door's own.
 */
export function createArtifactBootMigrationGatePlugin(opts: {
    driver: () => SqlDriverLike | null | Promise<SqlDriverLike | null>;
    artifactDisplay: string;
    installDoor?: HostInstallDoor;
    info: Say;
    warn: Say;
    onRefusal: Say;
}): object {
    const { artifactDisplay, installDoor, info, warn } = opts;
    /** The destructive entries the first step left for the second one. */
    let waiting: ManagedDriftEntry[] = [];
    /** [#46638] What this start could not read of the changes saved in Studio. */
    let unread: { what: string; fix: string } | null = null;

    /** [#46638] Leave out the drops that the saved changes speak for, or that nobody can judge without them. */
    const judgedBySavedChanges = async (ctx: any, drift: ManagedDriftEntry[]): Promise<ManagedDriftEntry[]> => {
        const reading = savedChangesOf(ctx);
        const { drift: others, kept } = keepUnservedFields(reading, drift);
        if (kept.length > 0) warn(`  ⚠ ${keptSavedFieldsLine(kept)}`);
        unread = unreadSavedChanges(reading);
        if (unread === null) return others;
        const unjudged = others.filter(proposesDrop);
        if (unjudged.length > 0) {
            warn(
                `  ⚠ Did not judge ${unjudged.length} column(s) and index(es) that nothing read by this start declares, because `
                + `${unread.what}: ${unjudged.map((d) => (d.op.type === 'drop_index' ? `${d.table}.${d.op.indexName}` : `${d.table}.${d.column}`)).join(', ')}. `
                + `Nothing was dropped, and the boot continues. ${unread.fix}`,
            );
        }
        // The refusal says when to run the command, so its entries do not name it.
        const { driftFindingWithoutRemedy } = await import('@objectstack/driver-sql');
        return others.filter((d) => !proposesDrop(d)).map((d) => (d.category === 'destructive' ? { ...d, message: driftFindingWithoutRemedy(d) } : d));
    };

    const settle = async (driver: SqlDriverLike, drift: ManagedDriftEntry[], installedApps?: { notLoaded: string[] }): Promise<void> => {
        const verdict = await decide(driver, drift, { artifactDisplay, installedApps, unread, info, warn });
        if (verdict.ok) return;
        opts.onRefusal(verdict.refusal!);
        throw new Error(
            `Refusing to boot: ${verdict.destructive.length} destructive schema change(s) `
            + `required by the artifact named by OS_ARTIFACT_URL. `
            + (installedApps?.notLoaded.length
                || unread !== null
                ? `${installedApps?.notLoaded.length ? `This start did not load ${installedApps.notLoaded.join(', ')}` : `At this start ${unread!.what}`}: settle that first, as described above. `
                    + `Then run 'os migrate apply --allow-destructive' deliberately and restart.`
                : `Run 'os migrate apply --allow-destructive' deliberately, then restart.`),
        );
    };

    return {
        name: 'com.objectstack.cli.artifact-boot-migration-gate',
        version: '1.0.0',
        optionalDependencies: [INSTALL_DOOR_PLUGIN],
        init: async (ctx: any): Promise<void> => {
            ctx.hook('kernel:ready', async () => {
                const driver = await opts.driver();
                const found = await readDrift(driver, warn);
                if (!found) return;
                reportIndexTheSyncPutOff(driver!, found, warn);
                const drift = await judgedBySavedChanges(ctx, found);
                const installed = drift.length > 0 ? await columnsOfInstalledApps(ctx, installDoor) : null;
                if (installed === null) return settle(driver!, drift);
                const artifacts = drift.filter((d) => !d.column || !installed.get(d.table)?.has(d.column));
                waiting = artifacts.filter((d) => d.category === 'destructive');
                await settle(driver!, artifacts.filter((d) => d.category !== 'destructive'));
            });
        },
        start: async (ctx: any): Promise<void> => {
            ctx.hook('kernel:ready', async () => {
                if (waiting.length === 0) return;
                const driver = await opts.driver();
                // Only a drop can turn out to be an installed app's, so only the drops are read again.
                const drops = waiting.filter(proposesDrop);
                const found = drops.length > 0 ? await readDrift(driver, warn) : null;
                const wanted = new Set(drops.map((d) => JSON.stringify(d.op)));
                const { orphaned, notLoaded } = await judgeDrops(
                    ctx, installDoor, (found ?? []).filter((d) => wanted.has(JSON.stringify(d.op))),
                );
                if (found && notLoaded.length > 0) {
                    warn(
                        `  ⚠ Did not check the columns and indexes that nothing in the artifact declares: this start did not load `
                        + `${notLoaded.join(', ')}, which may use them. Nothing was dropped.`,
                    );
                }
                let others = waiting.filter((d) => !proposesDrop(d));
                if (notLoaded.length > 0 && others.length > 0) {
                    // The refusal says when to run the command, so its entries do not name it.
                    const { driftFindingWithoutRemedy } = await import('@objectstack/driver-sql');
                    others = others.map((d) => ({ ...d, message: driftFindingWithoutRemedy(d) }));
                }
                await settle(driver!, [...others, ...orphaned], { notLoaded });
            });
        },
    };
}
