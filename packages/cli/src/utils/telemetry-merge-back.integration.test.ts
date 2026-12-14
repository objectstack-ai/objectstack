// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * ADR-0057 §3.6 amendment — the one-shot merge back of the legacy telemetry
 * sibling (`utils/telemetry-merge-back.ts`), on real SQLite files.
 *
 * What is pinned: rows are copied once and a second run copies nothing; a row
 * retention deleted from the primary is not brought back; rows the file gains
 * later are copied, a `VACUUM` of the file notwithstanding; the file is never
 * deleted or changed in content; a merge that cannot complete writes nothing
 * and throws the one sentence the boot stops with; and a boot that has
 * `OS_TELEMETRY_DB` set, or no legacy file, does nothing at all.
 *
 * Integration tier: it opens real database files (`better-sqlite3`).
 */

import { describe, it, expect, afterEach } from 'vitest';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import {
  describeLegacyTelemetryMerge,
  LegacyTelemetryMergeError,
  mergeLegacyTelemetrySibling,
  TELEMETRY_MERGE_MARKS_TABLE,
} from './telemetry-merge-back.js';

// [#10126] Pay the first transform of these dist-resolved workspace deps at
// MODULE LOAD: `telemetry-datasource.ts` reaches them through dynamic
// `import()`s inside function bodies (`scripts/check-test-source-alias.mjs`).
import '@objectstack/service-datasource';
import '@objectstack/runtime';

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

interface Fixture {
  primary: string;
  legacy: string;
}

const AUDIT = 'CREATE TABLE `sys_audit_log` (`id` varchar(255), `action` varchar(255), `created_at` datetime, primary key (`id`))';

/** Run `fn` on a file and close it. */
function on<T>(file: string, fn: (db: Database.Database) => T): T {
  const db = new Database(file);
  try {
    return fn(db);
  } finally {
    db.close();
  }
}

const ids = (file: string, table: string): string[] =>
  on(file, (db) => (db.prepare(`SELECT id FROM "${table}" ORDER BY id`).all() as Array<{ id: string }>).map((r) => r.id));

const names = (file: string, type: string): string[] =>
  on(file, (db) =>
    (db.prepare('SELECT name FROM sqlite_master WHERE type = ? ORDER BY name').all(type) as Array<{ name: string }>).map((r) => r.name),
  );

/**
 * A project a development boot and then a production boot both wrote: the
 * primary holds the rows `os start` wrote, the legacy sibling the rows `os dev`
 * wrote — a table both have, a rotation shard and a deduplicated table only
 * the sibling has, the shard's read view, and the driver's counter table.
 */
function fixture(): Fixture {
  const dir = mkdtempSync(join(tmpdir(), 'os-40440-merge-'));
  dirs.push(dir);
  const f = { primary: join(dir, 'A.db'), legacy: join(dir, 'A.telemetry.db') };
  on(f.primary, (db) => {
    db.exec('CREATE TABLE app_note (id TEXT PRIMARY KEY, title TEXT)');
    db.exec(AUDIT);
    db.exec("INSERT INTO app_note VALUES ('n1', 'kept')");
    db.exec("INSERT INTO sys_audit_log VALUES ('start-1', 'create', '2026-12-08T10:00:00Z'), ('both', 'update', '2026-12-08T09:00:00Z')");
  });
  on(f.legacy, (db) => {
    db.exec(AUDIT);
    db.exec("INSERT INTO sys_audit_log VALUES ('dev-1', 'create', '2026-12-07T10:00:00Z'), ('dev-2', 'delete', '2026-12-07T11:00:00Z'), ('both', 'update', '2026-12-08T09:00:00Z')");
    db.exec('CREATE TABLE `sys_activity__r20261207` (`id` varchar(255), `summary` text, primary key (`id`))');
    db.exec('CREATE INDEX `idx_activity_summary` ON `sys_activity__r20261207` (`summary`)');
    db.exec('CREATE VIEW `sys_activity` AS SELECT * FROM `sys_activity__r20261207`');
    db.exec("INSERT INTO sys_activity__r20261207 VALUES ('act-1', 'created a note')");
    db.exec('CREATE TABLE `sys_notification` (`id` varchar(255), `dedup_key` varchar(255), primary key (`id`))');
    db.exec('CREATE UNIQUE INDEX `uniq_sys_notification_dedup_key` ON `sys_notification` (`dedup_key`)');
    db.exec("INSERT INTO sys_notification VALUES ('ntf-1', 'welcome')");
    db.exec('CREATE TABLE `_objectstack_sequences` (`key` varchar(255), `value` integer, primary key (`key`))');
    db.exec("INSERT INTO _objectstack_sequences VALUES ('sys_audit_log', 3)");
  });
  return f;
}

const merge = (f: Fixture, env: Record<string, string | undefined> = {}) =>
  mergeLegacyTelemetrySibling({ primaryPath: f.primary, env });

describe('mergeLegacyTelemetrySibling — the one-shot merge back (ADR-0057 §3.6 amendment)', () => {
  it('copies the file\'s rows into the primary once, and leaves the file on disk', async () => {
    const f = fixture();
    const legacyBefore = { audit: ids(f.legacy, 'sys_audit_log'), tables: names(f.legacy, 'table') };

    const outcome = await merge(f);
    expect(outcome).toMatchObject({ kind: 'merged', file: f.legacy, copied: 4 });
    if (outcome.kind !== 'merged') throw new Error('unreachable');
    expect(outcome.tables).toEqual([
      { table: 'sys_activity__r20261207', copied: 1, created: true },
      // `both` is already in the primary: skipped, not copied a second time.
      { table: 'sys_audit_log', copied: 2, created: false },
      { table: 'sys_notification', copied: 1, created: true },
    ]);

    expect(ids(f.primary, 'sys_audit_log')).toEqual(['both', 'dev-1', 'dev-2', 'start-1']);
    expect(ids(f.primary, 'sys_activity__r20261207')).toEqual(['act-1']);
    expect(ids(f.primary, 'sys_notification')).toEqual(['ntf-1']);
    expect(ids(f.primary, 'app_note')).toEqual(['n1']);
    // A created table arrives with the file's own indexes; the read view is
    // the schema sync's to build, and the driver's counters are not rows.
    expect(names(f.primary, 'index')).toEqual(expect.arrayContaining(['idx_activity_summary', 'uniq_sys_notification_dedup_key']));
    expect(names(f.primary, 'view')).toEqual([]);
    expect(names(f.primary, 'table')).not.toContain('_objectstack_sequences');

    // The file: still there, same tables, same rows.
    expect(existsSync(f.legacy)).toBe(true);
    expect({ audit: ids(f.legacy, 'sys_audit_log'), tables: names(f.legacy, 'table') }).toEqual(legacyBefore);

    // The boot-log line names the file and says what became of it.
    const line = describeLegacyTelemetryMerge(outcome)!;
    expect(line).toContain(f.legacy);
    expect(line).toContain('merged 4 ');
    expect(line).toContain('left on disk');
    expect(line).toContain('no longer read');
  });

  it('a second boot copies nothing, and a row retention deleted from the primary stays deleted', async () => {
    const f = fixture();
    await merge(f);
    on(f.primary, (db) => db.exec("DELETE FROM sys_audit_log WHERE id = 'dev-1'"));

    const again = await merge(f);
    expect(again).toEqual({ kind: 'current', file: f.legacy });
    expect(ids(f.primary, 'sys_audit_log')).toEqual(['both', 'dev-2', 'start-1']);
    const line = describeLegacyTelemetryMerge(again)!;
    expect(line).toContain(f.legacy);
    expect(line).toContain('no longer read');
  });

  it('rows the file gains later are copied by the next boot, a VACUUM of the file notwithstanding', async () => {
    const f = fixture();
    await merge(f);
    on(f.primary, (db) => db.exec("DELETE FROM sys_audit_log WHERE id = 'dev-2'"));
    on(f.legacy, (db) => {
      // A gap in the rowids, then the rebuild `os db clean` runs: rowids renumber.
      db.exec("DELETE FROM sys_audit_log WHERE id = 'dev-1'");
      db.exec("INSERT INTO sys_audit_log VALUES ('dev-3', 'create', '2026-12-09T08:00:00Z')");
      db.exec('VACUUM');
    });

    const outcome = await merge(f);
    expect(outcome).toMatchObject({ kind: 'merged', copied: 1 });
    // `dev-3` arrived; `dev-2`, deleted from the primary, did not come back.
    expect(ids(f.primary, 'sys_audit_log')).toEqual(['both', 'dev-1', 'dev-3', 'start-1']);
    expect(await merge(f)).toEqual({ kind: 'current', file: f.legacy });
  });

  it('copies nothing twice when the marks are gone: the copy itself skips what is already there', async () => {
    const f = fixture();
    await merge(f);
    on(f.primary, (db) => db.exec(`DROP TABLE "${TELEMETRY_MERGE_MARKS_TABLE}"`));

    const outcome = await merge(f);
    expect(outcome).toMatchObject({ kind: 'merged', copied: 0 });
    expect(ids(f.primary, 'sys_audit_log')).toEqual(['both', 'dev-1', 'dev-2', 'start-1']);
    expect(ids(f.primary, 'sys_notification')).toEqual(['ntf-1']);
  });

  it('a column only the file has is added to the primary, with its values', async () => {
    const f = fixture();
    on(f.legacy, (db) => {
      db.exec('ALTER TABLE sys_audit_log ADD COLUMN `source` varchar(255)');
      db.exec("UPDATE sys_audit_log SET source = 'dev' WHERE id = 'dev-1'");
    });
    await merge(f);
    const row = on(f.primary, (db) => db.prepare("SELECT source FROM sys_audit_log WHERE id = 'dev-1'").get());
    expect(row).toEqual({ source: 'dev' });
  });

  it('a merge that cannot complete writes nothing and throws the one sentence the boot stops with', async () => {
    const f = fixture();
    // The primary requires a value the file's rows do not have.
    on(f.primary, (db) => {
      db.exec('DROP TABLE sys_audit_log');
      db.exec('CREATE TABLE sys_audit_log (id TEXT PRIMARY KEY, action TEXT, created_at TEXT, organization_id TEXT NOT NULL)');
    });
    const before = { tables: names(f.primary, 'table'), indexes: names(f.primary, 'index') };

    const refusal = await merge(f).then(
      () => undefined,
      (e: unknown) => e,
    );
    expect(refusal).toBeInstanceOf(LegacyTelemetryMergeError);
    const error = refusal as LegacyTelemetryMergeError;
    expect(error.name).toBe('LegacyTelemetryMergeError');
    expect(error.file).toBe(f.legacy);
    expect(error.reason).toContain('NOT NULL constraint failed: sys_audit_log.organization_id');
    // One sentence: the file, and the setting that keeps it in use.
    expect(error.message).toContain(f.legacy);
    expect(error.message).toContain(`OS_TELEMETRY_DB=${f.legacy}`);
    expect(error.message.endsWith('.')).toBe(true);
    expect(error.message.replace(f.legacy, 'FILE').replace(f.legacy, 'FILE')).not.toMatch(/[.!?]\s+[A-Z]/);

    // Rolled back whole: the tables copied before the failing one are gone too.
    expect({ tables: names(f.primary, 'table'), indexes: names(f.primary, 'index') }).toEqual(before);
    expect(existsSync(f.legacy)).toBe(true);
    expect(ids(f.legacy, 'sys_audit_log')).toEqual(['both', 'dev-1', 'dev-2']);
  });

  it('refuses when the primary has a view where the file has a table', async () => {
    const f = fixture();
    on(f.primary, (db) => db.exec('CREATE VIEW sys_notification AS SELECT id FROM app_note'));
    await expect(merge(f)).rejects.toMatchObject({
      name: 'LegacyTelemetryMergeError',
      file: f.legacy,
      reason: expect.stringContaining('sys_notification is a view'),
    });
    expect(ids(f.primary, 'sys_audit_log')).toEqual(['both', 'start-1']);
  });

  it('refuses when the SQLite engine cannot be loaded: the rows would otherwise go unread without a word', async () => {
    const f = fixture();
    const refusal = mergeLegacyTelemetrySibling({
      primaryPath: f.primary,
      env: {},
      loadEngine: () => Promise.reject(new Error('Cannot find package better-sqlite3')),
    });
    await expect(refusal).rejects.toMatchObject({ name: 'LegacyTelemetryMergeError', file: f.legacy });
  });

  it('does nothing when OS_TELEMETRY_DB is set, when there is no legacy file, or when the primary is not a file', async () => {
    const f = fixture();
    for (const value of [f.legacy, join(tmpdir(), 'elsewhere.db'), '0', 'false', 'off']) {
      expect(await merge(f, { OS_TELEMETRY_DB: value }), value).toEqual({ kind: 'none' });
    }
    expect(ids(f.primary, 'sys_audit_log')).toEqual(['both', 'start-1']);
    expect(await mergeLegacyTelemetrySibling({ primaryPath: undefined, env: {} })).toEqual({ kind: 'none' });
    expect(await mergeLegacyTelemetrySibling({ primaryPath: ':memory:', env: {} })).toEqual({ kind: 'none' });
    rmSync(f.legacy);
    expect(await merge(f)).toEqual({ kind: 'none' });
    expect(describeLegacyTelemetryMerge({ kind: 'none' })).toBeUndefined();
  });

  it('defers to the next boot when the primary does not exist yet, and creates no file', async () => {
    const f = fixture();
    rmSync(f.primary);
    const outcome = await merge(f);
    expect(outcome).toEqual({ kind: 'deferred', file: f.legacy });
    expect(existsSync(f.primary)).toBe(false);
    expect(describeLegacyTelemetryMerge(outcome)).toContain(f.legacy);
  });
});
