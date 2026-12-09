// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { existsSync } from 'node:fs';
import { legacyTelemetrySiblingPath } from './telemetry-datasource.js';

/**
 * ADR-0057 §3.6 amendment — the one-shot merge back of the legacy telemetry
 * sibling.
 *
 * A development boot used to keep the lifecycle-classed objects (audit,
 * activity, notifications, …) in `<primary>.telemetry.<ext>` by default. No
 * boot does any more, so a project that has that file would stop reading the
 * rows in it. A serving boot (`os dev`, `os serve`, `os start`) with no
 * `OS_TELEMETRY_DB`, a file-backed SQLite primary and that file on disk copies
 * the file's rows into the primary, then reads the primary only.
 *
 * ## Where it runs: before the kernel boots
 *
 * At the telemetry provision site, ahead of every driver's `connect()`, on a
 * raw SQLite connection of its own. A table the primary does not have yet is
 * created from the file's own DDL, and the boot's schema sync then treats it
 * like any table an earlier boot left: it adds what the declaration has gained.
 * Running after the sync instead would be wrong three ways: the rotation read
 * view (`sys_activity` over its daily shards) is rebuilt by the sync and would
 * not cover a merged shard until the next boot; the audit sealer's first pass
 * would run before the rows it has to seal are there; and the ownership boot
 * guard would judge a database that is about to change.
 *
 * ## Idempotent, and it never brings a deleted row back
 *
 * Rows are copied with `INSERT … SELECT … ON CONFLICT DO NOTHING`: a row whose
 * primary key or unique key is already in the primary is skipped, so a re-run
 * copies nothing twice with or without the marks below. (`INSERT OR IGNORE` is
 * deliberately not used: it also swallows a `NOT NULL` or `CHECK` violation,
 * which would be a row lost without a word. Those abort the merge here.)
 *
 * The primary also records, per table, how far into the file it has copied
 * ({@link TELEMETRY_MERGE_MARKS_TABLE}), in the same transaction as the copy.
 * That is what keeps a later boot from re-inserting a row retention has since
 * deleted from the primary, and what lets it skip without taking a write lock.
 * The mark is the last copied row's `rowid`, re-read through that row's `id` so
 * a `VACUUM` of the file (`os db clean`), which may renumber rowids, does not
 * move it; a mark whose row is gone falls back to a full, conflict-skipping
 * pass. Rows appended to the file later (a boot run with
 * `OS_TELEMETRY_DB=<that file>`) are copied by the next boot without it.
 *
 * ## What it never does
 *
 * It never deletes, renames or writes a row into the file. (SQLite may fold
 * the file's own write-ahead log into it when the connection closes; the
 * content is unchanged.) A merge that cannot complete rolls back whole and
 * refuses the boot ({@link LegacyTelemetryMergeError}).
 */

/** The primary's record of how far into the legacy file each table was copied. */
export const TELEMETRY_MERGE_MARKS_TABLE = '_objectstack_telemetry_merge_back';

/** The schema name the legacy file is attached under for the copy. */
const LEGACY_SCHEMA = 'legacy_telemetry';

/**
 * Tables in the file that are not object tables: SQLite's own, and the SQL
 * driver's private ones (`_objectstack_sequences` — a missing counter row is
 * re-seeded from the table's own values — and the `__os_mig_*` rebuild scratch).
 */
const INTERNAL_TABLE = /^(sqlite_|_objectstack_|__os_)/;

export type LegacyTelemetryMergeOutcome =
  /** Nothing to do: `OS_TELEMETRY_DB` is set, the primary is not a file, or no legacy file exists. */
  | { kind: 'none' }
  /** The file exists but the primary does not yet: the next boot merges it. */
  | { kind: 'deferred'; file: string }
  /** Everything in the file was copied by an earlier boot. */
  | { kind: 'current'; file: string }
  /** This boot copied rows. */
  | { kind: 'merged'; file: string; copied: number; tables: Array<{ table: string; copied: number; created: boolean }> };

/**
 * The merge could not complete. Nothing was written to the primary. The message
 * is the one sentence the boot stops with: it names the file and the setting
 * that keeps the file in use. A boot refusal, never a wire error: it carries no
 * error code, and `serve` recognises it by class.
 */
export class LegacyTelemetryMergeError extends Error {
  constructor(
    readonly file: string,
    readonly reason: string,
  ) {
    super(
      `The audit, activity and notification rows in ${file} could not be merged into the project database ` +
        `(${reason}), so this boot stops; start it with OS_TELEMETRY_DB=${file} to keep using that file as it is.`,
    );
    this.name = 'LegacyTelemetryMergeError';
  }
}

/** The boot-log line for an outcome, or `undefined` when there is nothing to say. */
export function describeLegacyTelemetryMerge(outcome: LegacyTelemetryMergeOutcome): string | undefined {
  switch (outcome.kind) {
    case 'merged':
      return (
        `  telemetry: merged ${outcome.copied} audit, activity and notification row${outcome.copied === 1 ? '' : 's'} ` +
        `from ${outcome.file} into the project database. That file is left on disk and is no longer read.`
      );
    case 'current':
      return `  telemetry: ${outcome.file} was merged into the project database by an earlier boot. It is left on disk and is no longer read.`;
    case 'deferred':
      return `  telemetry: ${outcome.file} is not read by this boot. Its rows are merged into the project database at the next boot, once that database exists.`;
    default:
      return undefined;
  }
}

/** The slice of `better-sqlite3` the merge uses. */
interface SqliteStatement {
  run(...params: unknown[]): { changes: number };
  get(...params: unknown[]): any;
  all(...params: unknown[]): any[];
}
interface SqliteDatabase {
  prepare(sql: string): SqliteStatement;
  exec(sql: string): unknown;
  pragma(source: string, options?: { simple?: boolean }): unknown;
  close(): void;
  readonly inTransaction: boolean;
}
type SqliteEngine = new (filename: string, options?: { fileMustExist?: boolean }) => SqliteDatabase;

export interface MergeLegacyTelemetryOptions {
  /** The primary's on-disk SQLite path, or `undefined` when it is not a file-backed native SQLite database. */
  primaryPath: string | undefined;
  env: Record<string, string | undefined>;
  /** How `better-sqlite3` is loaded. A seam for the test of a missing engine. */
  loadEngine?: () => Promise<SqliteEngine>;
}

const quote = (identifier: string): string => `"${identifier.replace(/"/g, '""')}"`;

/** A declared column type safe to repeat in `ADD COLUMN`; anything else is added untyped. */
const declaredType = (type: unknown): string =>
  typeof type === 'string' && /^[A-Za-z][A-Za-z0-9_ ]*(\([0-9, ]+\))?$/.test(type.trim()) ? ` ${type.trim()}` : '';

const reasonOf = (error: unknown): string =>
  String((error as { message?: unknown })?.message ?? error)
    .split('\n')[0]
    .replace(/[.\s]+$/, '');

/**
 * Copy the legacy telemetry sibling's rows into the primary, once. See the
 * module header for the rule. Throws {@link LegacyTelemetryMergeError} when the
 * merge cannot complete.
 */
export async function mergeLegacyTelemetrySibling(
  opts: MergeLegacyTelemetryOptions,
): Promise<LegacyTelemetryMergeOutcome> {
  // A set `OS_TELEMETRY_DB` — a path or the opt-out — is the operator's own
  // statement about where these rows live. The merge is for the boot that has none.
  if (!opts.primaryPath || opts.env.OS_TELEMETRY_DB?.trim()) return { kind: 'none' };
  const file = legacyTelemetrySiblingPath(opts.primaryPath);
  if (!file || !existsSync(file)) return { kind: 'none' };
  // The SQL driver gives a database it creates its page layout
  // (`auto_vacuum=INCREMENTAL`) before the first table exists; a table created
  // here first would lock that out. So the boot creates the primary, and the
  // next boot merges.
  if (!existsSync(opts.primaryPath)) return { kind: 'deferred', file };

  let db: SqliteDatabase | undefined;
  try {
    const Engine = opts.loadEngine
      ? await opts.loadEngine()
      : ((await import('better-sqlite3')) as unknown as { default: SqliteEngine }).default;
    db = new Engine(opts.primaryPath, { fileMustExist: true });
    if (Number(db.pragma('page_count', { simple: true })) === 0) return { kind: 'deferred', file };
    db.prepare(`ATTACH DATABASE ? AS ${LEGACY_SCHEMA}`).run(file);

    const marks = new Map<string, { last_rowid: number; last_id: string | null }>();
    if (db.prepare("SELECT 1 FROM main.sqlite_master WHERE type = 'table' AND name = ?").get(TELEMETRY_MERGE_MARKS_TABLE)) {
      for (const row of db.prepare(`SELECT table_name, last_rowid, last_id FROM main.${quote(TELEMETRY_MERGE_MARKS_TABLE)}`).all()) {
        marks.set(row.table_name, row);
      }
    }

    // Plan with plain reads: a boot with nothing new to copy takes no write lock.
    const pending: Array<{ table: string; ddl: string; columns: Array<{ name: string; type: unknown }>; hasId: boolean; floor: number }> = [];
    const tables = db
      .prepare(`SELECT name, sql FROM ${LEGACY_SCHEMA}.sqlite_master WHERE type = 'table' ORDER BY name`)
      .all()
      .filter((t) => !INTERNAL_TABLE.test(t.name));
    for (const t of tables) {
      const source = `${LEGACY_SCHEMA}.${quote(t.name)}`;
      const columns = db.prepare('SELECT name, type FROM pragma_table_info(?, ?)').all(t.name, LEGACY_SCHEMA);
      const hasId = columns.some((c) => c.name === 'id');
      const mark = marks.get(t.name);
      let floor = 0;
      if (mark) {
        floor =
          hasId && mark.last_id != null
            ? Number(db.prepare(`SELECT rowid AS r FROM ${source} WHERE id = ?`).get(mark.last_id)?.r ?? 0)
            : Number(mark.last_rowid) || 0;
      }
      const top = db.prepare(`SELECT max(rowid) AS r FROM ${source}`).get()?.r;
      if (top == null || Number(top) <= floor) continue;
      pending.push({ table: t.name, ddl: t.sql, columns, hasId, floor });
    }
    if (pending.length === 0) return { kind: 'current', file };

    const merged: Array<{ table: string; copied: number; created: boolean }> = [];
    db.exec('BEGIN');
    db.exec(
      `CREATE TABLE IF NOT EXISTS main.${quote(TELEMETRY_MERGE_MARKS_TABLE)} ` +
        '(table_name TEXT PRIMARY KEY, last_rowid INTEGER NOT NULL, last_id TEXT, merged_at TEXT NOT NULL)',
    );
    const saveMark = db.prepare(
      `INSERT INTO main.${quote(TELEMETRY_MERGE_MARKS_TABLE)} (table_name, last_rowid, last_id, merged_at) VALUES (?, ?, ?, ?) ` +
        'ON CONFLICT (table_name) DO UPDATE SET last_rowid = excluded.last_rowid, last_id = excluded.last_id, merged_at = excluded.merged_at',
    );
    const mergedAt = new Date().toISOString();
    for (const t of pending) {
      const source = `${LEGACY_SCHEMA}.${quote(t.table)}`;
      const target = `main.${quote(t.table)}`;
      const existing = db.prepare('SELECT type FROM main.sqlite_master WHERE name = ?').get(t.table);
      const created = !existing;
      if (created) {
        // The file's own DDL, one statement, unqualified: it creates the table in the primary.
        db.prepare(t.ddl).run();
      } else if (existing.type !== 'table') {
        throw new Error(`${t.table} is a ${existing.type} in the project database and a table in the file`);
      } else {
        const have = new Set(db.prepare('SELECT name FROM pragma_table_info(?, ?)').all(t.table, 'main').map((c) => c.name));
        for (const c of t.columns) {
          if (!have.has(c.name)) db.exec(`ALTER TABLE ${target} ADD COLUMN ${quote(c.name)}${declaredType(c.type)}`);
        }
      }
      const list = t.columns.map((c) => quote(c.name)).join(', ');
      const { changes } = db
        .prepare(`INSERT INTO ${target} (${list}) SELECT ${list} FROM ${source} WHERE rowid > ? ON CONFLICT DO NOTHING`)
        .run(t.floor);
      if (created) {
        const indexes = db
          .prepare(`SELECT sql FROM ${LEGACY_SCHEMA}.sqlite_master WHERE type = 'index' AND tbl_name = ? AND sql IS NOT NULL`)
          .all(t.table);
        for (const index of indexes) db.prepare(index.sql).run();
      }
      const last = db.prepare(`SELECT rowid AS r${t.hasId ? ', id' : ''} FROM ${source} ORDER BY rowid DESC LIMIT 1`).get();
      saveMark.run(t.table, Number(last.r), t.hasId && last.id != null ? String(last.id) : null, mergedAt);
      merged.push({ table: t.table, copied: changes, created });
    }
    db.exec('COMMIT');
    return { kind: 'merged', file, copied: merged.reduce((sum, t) => sum + t.copied, 0), tables: merged };
  } catch (error) {
    try {
      if (db?.inTransaction) db.exec('ROLLBACK');
    } catch {
      // The connection is closed below; an open transaction dies with it.
    }
    throw new LegacyTelemetryMergeError(file, reasonOf(error));
  } finally {
    try {
      db?.close();
    } catch {
      // Nothing left to release.
    }
  }
}
