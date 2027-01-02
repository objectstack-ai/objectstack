// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { Command, Flags } from '@oclif/core';
import { statSync, existsSync } from 'node:fs';
import chalk from 'chalk';
import { operatorFacingErrorText } from '@objectstack/types';
import { printError } from '../../utils/format.js';
import { legacyTelemetrySiblingPath, resolveTelemetryDbPath } from '../../utils/telemetry-datasource.js';

/**
 * `os db clean` — one-time SQLite space reclamation (ADR-0057 §3.4).
 *
 * The platform LifecycleService reclaims space incrementally
 * (`auto_vacuum=INCREMENTAL` + `PRAGMA incremental_vacuum` after sweeps) —
 * but `auto_vacuum` only changes the page layout of a FRESH database, so a
 * file created before the ADR-0057 default stays pinned at its high-water
 * mark until one full `VACUUM` rebuilds it. This command runs exactly that:
 * set the pragma, `VACUUM`, report the reclaimed bytes. Non-destructive —
 * every row survives; only free pages are returned to the OS.
 */
export default class DbClean extends Command {
  static override description =
    'Reclaim SQLite free space (one-time VACUUM) so legacy files adopt auto_vacuum=INCREMENTAL — ADR-0057 §3.4';

  static override examples = [
    '$ os db clean',
    '$ os db clean --database file:./.objectstack/data/objectstack.db',
  ];

  static override flags = {
    database: Flags.string({
      char: 'd',
      description: 'SQLite database URL/path (defaults to $OS_DATABASE_URL, then the one project database that os dev, os start and os migrate all resolve)',
      env: 'OS_DATABASE_URL',
    }),
  };

  async run(): Promise<void> {
    const { flags } = await this.parse(DbClean);

    // The ONE shared resolution (#6469): the file this cleans is the file
    // `os dev` / `os start` / `os migrate` actually use in this directory —
    // including a legacy `dev.db` / `standalone.db` still being compat-read.
    const { resolveProjectDatabaseUrl } = await import('@objectstack/runtime');
    const resolved = flags.database?.trim()
      ? undefined
      : resolveProjectDatabaseUrl({ env: process.env, projectRoot: process.cwd() });
    if (resolved?.notice) console.log(chalk.yellow(`⚠ ${resolved.notice}`));
    const raw = flags.database?.trim() || resolved?.url || '';
    // A retired engine is refused in the words every boot uses, naming the
    // scheme alone: the rest of the URL may hold a password.
    const retired = /^(mongodb(?:\+srv)?|memory|mingo):\/\//i.exec(raw)?.[0];
    if (retired) {
      const { retiredMemoryEngineMessage, retiredMongodbDriverMessage } = await import('@objectstack/runtime');
      const refusal = /^mongodb/i.test(retired) ? retiredMongodbDriverMessage : retiredMemoryEngineMessage;
      printError(refusal(`A database URL with the "${retired}" scheme`));
      this.exit(1);
      return;
    }
    const primary = raw.replace(/^file:/i, '').replace(/^sqlite:/i, '');

    // What the messages below call it. A connection string may carry credentials,
    // so one that begins with a scheme is named by its kind, and any other value
    // that is no file and does not read as a path is not shown at all.
    const kind = /^([a-z][a-z0-9+.-]+:)\/\//i.exec(primary)?.[1];
    const pathLike = existsSync(primary) || !/[@?=]|:\/\/|^[a-z][a-z0-9+.-]+:/i.test(primary);
    const shown = kind ? `a ${kind} address` : pathLike ? primary : 'the value is not a file path, and is not shown because it may hold a password';

    if (!primary || primary === ':memory:' || primary.startsWith(':')) {
      printError('No file-backed SQLite database to clean (in-memory databases reclaim nothing).');
      this.exit(1);
      return;
    }
    if (!/\.(db|sqlite3|sqlite)$/i.test(primary) && !existsSync(primary)) {
      printError(`Not a SQLite database path: ${shown}`);
      this.exit(1);
      return;
    }

    // Clean the telemetry file too when one exists (ADR-0057 §3.6): the one
    // `OS_TELEMETRY_DB` names, else the legacy sibling an earlier development
    // boot left beside the primary (no boot reads it any more; it is still a
    // file that can be reclaimed).
    const telemetrySibling = resolveTelemetryDbPath({ env: process.env }) ?? legacyTelemetrySiblingPath(primary);
    const targets = [primary, telemetrySibling].filter(
      (p): p is string => !!p && existsSync(p),
    );
    if (targets.length === 0) {
      printError(`Database file not found: ${shown}`);
      this.exit(1);
      return;
    }

    const { resolveSqliteDriver } = await import('@objectstack/service-datasource');

    // Count the WAL sidecars as part of the database (#3941): a file-backed
    // SQLite database runs in WAL mode, so bytes waiting in `-wal` are bytes on
    // disk. Measuring `app.db` alone would compare a before that excludes them
    // against an after that has absorbed them — and report a reclaim of zero (or
    // less) for a VACUUM that genuinely shrank things.
    const sizeOnDisk = (file: string): number =>
      [file, `${file}-wal`, `${file}-shm`].reduce(
        (total, path) => total + (existsSync(path) ? statSync(path).size : 0),
        0,
      );

    let failed = false;
    for (const file of targets) {
      const before = sizeOnDisk(file);
      try {
        const resolved = await resolveSqliteDriver({
          filename: file,
          dev: true, // allow the wasm step-down; refused when neither engine loads
          warn: (m) => console.warn(chalk.yellow(m)),
        });
        // Order matters: the pragma must be set BEFORE the VACUUM so the
        // rebuilt file carries auto_vacuum=INCREMENTAL from here on.
        await resolved.driver.execute('PRAGMA auto_vacuum = INCREMENTAL');
        await resolved.driver.execute('VACUUM');
        await resolved.driver.disconnect();

        // Measured after `disconnect()`, which checkpoints and removes the
        // sidecars — so this is the settled on-disk size either way.
        const after = sizeOnDisk(file);
        const saved = before - after;
        const fmt = (n: number) => `${(n / 1024 / 1024).toFixed(2)} MB`;
        console.log(
          `${chalk.green('✓')} ${file}: ${fmt(before)} → ${fmt(after)}` +
            (saved > 0 ? chalk.dim(` (reclaimed ${fmt(saved)})`) : chalk.dim(' (already compact)')),
        );
      } catch (error: any) {
        failed = true;
        printError(`VACUUM failed for ${file}: ${operatorFacingErrorText(error)}`);
      }
    }
    if (failed) this.exit(1);
  }
}
