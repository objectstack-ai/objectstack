// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * #21243 — `sys_packages` is created in the dialect of the driver it lands on,
 * and a DDL refusal is reported, not swallowed.
 *
 * ## What was broken
 *
 * `ensureTable` sent one raw statement set to every driver and caught EVERY
 * failure at `debug` as "may already exist". On MySQL the statements fail four
 * independent ways (see `PACKAGE_TABLE_STATEMENTS`), so the table was never
 * created and nothing above `debug` said so; publish then answered
 * `500 DATABASE_ERROR`, and installs answered success over nothing.
 *
 * ## What this suite holds, and what it cannot
 *
 * It holds the WIRING: which statement set a driver's own dialect answer
 * selects, that the answer is asked of the driver `execute()` runs on, how the
 * MySQL index is created only after the catalog says it is absent, and that a
 * refusal leaves `start()` instead of being logged at `debug`. Whether the MySQL
 * statements RUN is a question for a MySQL server, not for this file: they were
 * measured against MySQL 8.0.46, with PostgreSQL 16.14 and SQLite beside them,
 * through the package doors of a booted app (see the PR that landed this).
 * The SQLite cell is also held here, on a real `node:sqlite` database.
 */

import { describe, it, expect } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import { PackageServicePlugin, type PackageService } from './index.js';
import {
  defaultDriverTextCollation,
  ensurePackageTable,
  explainPackageTableRefusal,
  mysqlPackageCreateTable,
  PACKAGE_ROW_CREATED_AT_SQL,
  PACKAGE_TABLE_STATEMENTS,
  nextPackageWriteInstant,
  packageRowStamp,
  packageStampToIso,
  packageWriteStamp,
  resolvePackageTableDialect,
} from './package-table.js';

/** An engine whose default driver names `dialectName`, recording every statement it is sent. */
function recordingEngine(opts: {
  dialectName?: unknown;
  answer?: (sql: string, seen: string[]) => unknown;
}) {
  const seen: string[] = [];
  const driver = { dialectName: opts.dialectName };
  const engine: any = {
    getDefaultDriverName: () => 'default',
    getDriverByName: (name: string) => (name === 'default' ? driver : undefined),
    async execute({ sql }: { sql: string }) {
      seen.push(sql);
      return opts.answer ? opts.answer(sql, seen) : [];
    },
  };
  return { engine, seen };
}

/** The "is the table there?" read `ensurePackageTable` sends first (#42845). */
const isTableProbe = (sql: string) => /information_schema\.tables|sqlite_master/.test(sql);
/** What was sent after that read. */
const afterTableProbe = (seen: string[]) => {
  expect(isTableProbe(seen[0] ?? '')).toBe(true);
  return seen.slice(1);
};
const isProbe = (sql: string) => sql === PACKAGE_TABLE_STATEMENTS.mysql.latestIndexProbe;
const isMysqlIndexDdl = (sql: string) => sql === PACKAGE_TABLE_STATEMENTS.mysql.createLatestIndex;

// ---------------------------------------------------------------------------
// 1. The statement set is the one the DRIVER's dialect names
// ---------------------------------------------------------------------------

describe('[#21243] the statement set follows the driver the statements run on', () => {
  it.each([
    ['mysql', 'mysql'],
    ['sqlite', 'standard'],
    ['postgres', 'standard'],
    ['unknown', 'standard'],
    [undefined, 'standard'],
  ] as const)('a default driver naming %s takes the %s set', (dialectName, expected) => {
    expect(resolvePackageTableDialect(recordingEngine({ dialectName }).engine)).toBe(expected);
  });

  it('asks the DEFAULT driver — the one `execute()` routes to — not the object router', () => {
    const { engine } = recordingEngine({ dialectName: 'mysql' });
    engine.getDriverForObject = () => ({ dialectName: 'postgres' });
    expect(resolvePackageTableDialect(engine)).toBe('mysql');
  });

  it('an engine with no driver registry (a test double, a remote engine) takes the standard set', () => {
    expect(resolvePackageTableDialect({ execute: async () => [] } as any)).toBe('standard');
  });
});

// ---------------------------------------------------------------------------
// 2. The MySQL index: created only when the dialect's catalog says it is absent
// ---------------------------------------------------------------------------

describe('[#21243] ensurePackageTable on a MySQL driver', () => {
  it('absent index → CREATE TABLE, probe, CREATE INDEX', async () => {
    const { engine, seen } = recordingEngine({ dialectName: 'mysql', answer: (sql) => (isProbe(sql) ? [[], []] : [[], []]) });
    await ensurePackageTable(engine);
    expect(afterTableProbe(seen)).toEqual([
      PACKAGE_TABLE_STATEMENTS.mysql.createTable,
      PACKAGE_TABLE_STATEMENTS.mysql.latestIndexProbe,
      PACKAGE_TABLE_STATEMENTS.mysql.createLatestIndex,
    ]);
  });

  it('present index (mysql2 `[rows, fields]` with one row) → no CREATE INDEX at all', async () => {
    const { engine, seen } = recordingEngine({
      dialectName: 'mysql',
      answer: (sql) => (isProbe(sql) ? [[{ present: 1 }], []] : [[], []]),
    });
    await ensurePackageTable(engine);
    expect(seen.some(isMysqlIndexDdl)).toBe(false);
  });

  it('a CREATE INDEX refused because another process just created it → the catalog says so, and it stands', async () => {
    let created = false;
    const { engine } = recordingEngine({
      dialectName: 'mysql',
      answer: (sql) => {
        if (isProbe(sql)) return [created ? [{ present: 1 }] : [], []];
        if (isMysqlIndexDdl(sql)) {
          created = true; // the other process won the race
          throw Object.assign(new Error('refused'), { code: 'DATABASE_ERROR', status: 500 });
        }
        return [[], []];
      },
    });
    await expect(ensurePackageTable(engine)).resolves.toBe('mysql');
  });

  it('a CREATE INDEX refused with the index still absent → the refusal itself leaves', async () => {
    const refusal = Object.assign(new Error('refused'), { code: 'DATABASE_ERROR', status: 500 });
    const { engine } = recordingEngine({
      dialectName: 'mysql',
      answer: (sql) => {
        if (isMysqlIndexDdl(sql)) throw refusal;
        return [[], []];
      },
    });
    await expect(ensurePackageTable(engine)).rejects.toBe(refusal);
  });

  it('on SQLite the index DDL carries IF NOT EXISTS itself: no index probe', async () => {
    const { engine, seen } = recordingEngine({ dialectName: 'sqlite' });
    await ensurePackageTable(engine);
    expect(afterTableProbe(seen)).toEqual([
      PACKAGE_TABLE_STATEMENTS.standard.createTable,
      PACKAGE_TABLE_STATEMENTS.standard.createLatestIndex,
    ]);
  });

  it('a driver that names no dialect is sent the standard statements and no probe', async () => {
    const { engine, seen } = recordingEngine({ dialectName: 'unknown' });
    await ensurePackageTable(engine);
    expect(seen).toEqual([
      PACKAGE_TABLE_STATEMENTS.standard.createTable,
      PACKAGE_TABLE_STATEMENTS.standard.createLatestIndex,
    ]);
  });
});

// ---------------------------------------------------------------------------
// 2b. [#42845] What is there gets no DDL; a missing right is named
// ---------------------------------------------------------------------------

describe('[#42845] a role without DDL rights', () => {
  /** PostgreSQL to such a role: every DDL statement is refused, the catalog reads answer. */
  const restricted = (has: { table: boolean; index: boolean; rights?: Record<string, unknown> }) => {
    const refusal = Object.assign(new Error('The database refused to run a raw statement.'), { code: 'DATABASE_ERROR', status: 500 });
    const double = recordingEngine({
      dialectName: 'postgres',
      answer: (sql) => {
        if (/^\s*CREATE /.test(sql)) throw refusal;
        if (isTableProbe(sql)) return { rows: has.table ? [{ present: 1 }] : [] };
        if (sql.includes('has_schema_privilege')) return { rows: [{ role_name: 'app_rt', schema_name: 'public', ...has.rights }] };
        if (sql.includes('idx_packages_latest')) return { rows: has.index ? [{ present: 1 }] : [] };
        return { rows: [] };
      },
    });
    return { ...double, refusal };
  };

  it('starts over a table and an index that are there, and sends no DDL', async () => {
    const { engine, seen } = restricted({ table: true, index: true });
    const { ctx, logs, registered } = pluginContext(engine);
    await new PackageServicePlugin().start(ctx);
    expect(seen.filter((sql) => /^\s*CREATE /.test(sql))).toEqual([]);
    expect(logs.filter((l) => l.level === 'error')).toEqual([]);
    expect(registered()).toBeDefined();
  });

  it.each(['sqlite', 'mysql'])('%s: a table that is there is not created again', async (dialectName) => {
    const { engine, seen } = recordingEngine({ dialectName, answer: () => [{ present: 1 }] });
    await ensurePackageTable(engine);
    expect(seen.some((sql) => /CREATE TABLE/.test(sql))).toBe(false);
  });

  it('table missing, no CREATE on the schema: start() fails naming the role, the privilege and the switch', async () => {
    const { engine, refusal } = restricted({
      table: false, index: false, rights: { table_exists: false, may_create: false, may_read: null, owns_table: null },
    });
    const { ctx } = pluginContext(engine);
    const thrown = await new PackageServicePlugin().start(ctx).then(() => undefined, (e: unknown) => e as Error & { cause?: unknown });
    expect(thrown?.message).toContain('"app_rt" may not create it: it has no CREATE privilege on schema "public"');
    expect(thrown?.message).toContain('os migrate apply');
    expect(thrown?.message).toContain('OS_SKIP_SCHEMA_SYNC=1');
    expect(thrown?.cause).toBe(refusal);
  });

  it('index missing, table owned by another role: names the ownership', async () => {
    const { engine } = restricted({
      table: true, index: false, rights: { table_exists: true, may_create: false, may_read: true, owns_table: false },
    });
    expect(await explainPackageTableRefusal(engine)).toMatch(/idx_packages_latest.*only the table's owner may/);
  });

  it('table there but no right to read it: names the table privileges, not CREATE', async () => {
    const { engine } = restricted({
      table: false, index: false, rights: { table_exists: true, may_create: false, may_read: false, owns_table: false },
    });
    const explained = await explainPackageTableRefusal(engine);
    expect(explained).toContain('SELECT, INSERT, UPDATE and DELETE');
    expect(explained).not.toContain('CREATE privilege');
  });

  it.each([
    ['the role has the rights', { table_exists: false, may_create: true, may_read: null, owns_table: null }],
    ['the role owns the table', { table_exists: true, may_create: true, may_read: true, owns_table: true }],
  ])('%s: the refusal speaks for itself', async (_name, rights) => {
    const { engine, refusal } = restricted({ table: false, index: false, rights });
    const { ctx } = pluginContext(engine);
    await expect(new PackageServicePlugin().start(ctx)).rejects.toBe(refusal);
  });

  it('another dialect is not asked, and a refused read explains nothing', async () => {
    const mysql = recordingEngine({ dialectName: 'mysql' });
    expect(await explainPackageTableRefusal(mysql.engine)).toBeUndefined();
    expect(mysql.seen).toEqual([]);
    const broken = recordingEngine({ dialectName: 'postgres', answer: () => { throw new Error('gone'); } });
    expect(await explainPackageTableRefusal(broken.engine)).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
// 3. A DDL refusal is reported and fails the start — no `debug` swallow
// ---------------------------------------------------------------------------

function pluginContext(engine: unknown) {
  const logs: Array<{ level: string; msg: string; err?: unknown }> = [];
  let registered: PackageService | undefined;
  const ctx: any = {
    logger: {
      debug: (msg: string) => logs.push({ level: 'debug', msg }),
      info: (msg: string) => logs.push({ level: 'info', msg }),
      warn: (msg: string) => logs.push({ level: 'warn', msg }),
      error: (msg: string, err?: unknown) => logs.push({ level: 'error', msg, err }),
    },
    getService: (n: string) => (n === 'objectql' ? engine : undefined),
    // [#23022] `init()` registers `package.storage` too; this captures only
    // the `package` service `start()` registers.
    registerService: (n: string, s: PackageService) => {
      if (n === 'package') registered = s;
    },
  };
  return { ctx, logs, registered: () => registered };
}

describe('[#21243] a refused CREATE TABLE leaves start() — it is not "may already exist"', () => {
  it('the refusal is the rejection, it is logged at error, and no `package` service is registered', async () => {
    // The shape a live SQL driver throws for a refused raw statement (MySQL's
    // `ER_INVALID_DEFAULT` on the old DDL arrived exactly so).
    const refusal = Object.assign(new Error('The database refused to run a raw statement.'), {
      code: 'DATABASE_ERROR',
      status: 500,
    });
    const { engine } = recordingEngine({
      dialectName: 'mysql',
      answer: (sql) => {
        if (sql === PACKAGE_TABLE_STATEMENTS.mysql.createTable) throw refusal;
        return [[], []];
      },
    });
    const { ctx, logs, registered } = pluginContext(engine);
    const plugin = new PackageServicePlugin();
    await plugin.init(ctx);

    await expect(plugin.start(ctx)).rejects.toBe(refusal);

    const errors = logs.filter((l) => l.level === 'error');
    expect(errors).toHaveLength(1);
    expect(errors[0].err).toBe(refusal);
    expect(logs.some((l) => l.level === 'debug' && /may already exist/.test(l.msg))).toBe(false);
    expect(registered()).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
// 4. The publish upsert follows the same dialect answer
// ---------------------------------------------------------------------------

describe('[#21243] publish writes with the driver dialect\'s upsert', () => {
  it.each([
    ['mysql', 'mysql'],
    ['sqlite', 'standard'],
  ] as const)('a %s default driver → the %s upsert', async (dialectName, set) => {
    const { engine, seen } = recordingEngine({ dialectName, answer: () => [[], []] });
    const { ctx, registered } = pluginContext(engine);
    const plugin = new PackageServicePlugin();
    await plugin.init(ctx);
    await plugin.start(ctx);

    const out = await registered()!.publish({ manifest: { id: 'com.acme.crm', version: '1.0.0' } as any, metadata: {} });

    expect(out).toEqual({ success: true, version: expect.any(String), createdAt: expect.stringMatching(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/) });
    expect(seen[seen.length - 1]).toBe(PACKAGE_TABLE_STATEMENTS[set].upsert);
  });
});

// ---------------------------------------------------------------------------
// 5. The SQLite cell, unchanged — a real database, the standard set end to end
// ---------------------------------------------------------------------------

describe('[#21243] CONTROL — the standard set on a real SQLite database', () => {
  it('creates the (id, version) table, upserts one version, keeps a second beside it, and reads the latest', async () => {
    const db = new DatabaseSync(':memory:');
    const engine: any = {
      getDefaultDriverName: () => 'default',
      getDriverByName: () => ({ dialectName: 'sqlite' }),
      async execute({ sql, args }: { sql: string; args?: unknown[] }) {
        const stmt = db.prepare(sql);
        return /^\s*select/i.test(sql) ? stmt.all(...((args ?? []) as any[])) : stmt.run(...((args ?? []) as any[]));
      },
    };
    const { ctx, registered } = pluginContext(engine);
    const plugin = new PackageServicePlugin();
    await plugin.init(ctx);
    await plugin.start(ctx);
    const svc = registered()!;

    await svc.publish({ manifest: { id: 'com.acme.crm', version: '1.0.0', name: 'v1' } as any, metadata: {} });
    await svc.publish({ manifest: { id: 'com.acme.crm', version: '1.0.0', name: 'v1 again' } as any, metadata: {} });
    await svc.publish({ manifest: { id: 'com.acme.crm', version: '2.0.0', name: 'v2' } as any, metadata: {} });

    const rows = db.prepare('SELECT id, version FROM sys_packages ORDER BY version').all();
    expect(rows).toEqual([
      { id: 'com.acme.crm', version: '1.0.0' },
      { id: 'com.acme.crm', version: '2.0.0' },
    ]);
    expect((await svc.get('com.acme.crm', '1.0.0'))?.manifest).toMatchObject({ name: 'v1 again' });
    const pk = db.prepare("SELECT name FROM pragma_table_info('sys_packages') WHERE pk > 0 ORDER BY pk").all();
    expect(pk).toEqual([{ name: 'id' }, { name: 'version' }]);
    const index = db.prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND name = 'idx_packages_latest'").all();
    expect(index).toHaveLength(1);
  });
});

// ---------------------------------------------------------------------------
// 6. [#31530] publish answers the row stamp it bound — what a later read answers
// ---------------------------------------------------------------------------

describe('[#31530] publish answers the row\'s version and created_at, from the write itself', () => {
  const STAMP = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/;
  const WRITE_STAMP = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}\.\d{3}$/;

  it('SQLite: a new row\'s answer is what `get` then reads, by latest and by version; a re-publish keeps the row\'s created_at', async () => {
    const db = new DatabaseSync(':memory:');
    const engine: any = {
      getDefaultDriverName: () => 'default',
      getDriverByName: () => ({ dialectName: 'sqlite' }),
      async execute({ sql, args }: { sql: string; args?: unknown[] }) {
        const stmt = db.prepare(sql);
        return /^\s*select/i.test(sql) ? stmt.all(...((args ?? []) as any[])) : stmt.run(...((args ?? []) as any[]));
      },
    };
    const { ctx, registered } = pluginContext(engine);
    const plugin = new PackageServicePlugin();
    await plugin.init(ctx);
    await plugin.start(ctx);
    const svc = registered()!;

    const first = await svc.publish({ manifest: { id: 'com.acme.crm-copy', version: '1.0.0', name: 'copy' } as any, metadata: {} });
    expect(first).toEqual({ success: true, version: '1.0.0', createdAt: expect.stringMatching(STAMP) });
    const latest = await svc.get('com.acme.crm-copy');
    expect({ version: latest?.version, createdAt: latest?.created_at }).toEqual({ version: first.version, createdAt: first.createdAt });
    const byVersion = await svc.get('com.acme.crm-copy', '1.0.0');
    expect(byVersion?.created_at).toBe(first.createdAt);
    // The stored created_at holds the bound text, in the form the database used to write;
    // updated_at holds the write's instant to the millisecond (what `latest` orders by).
    const [inserted] = db.prepare('SELECT created_at, updated_at FROM sys_packages').all() as Array<{ created_at: string; updated_at: string }>;
    expect(inserted!.created_at).toBe(first.createdAt);
    expect(inserted!.updated_at).toMatch(WRITE_STAMP);
    expect(inserted!.updated_at >= first.createdAt!, 'the write stamp is not before the row\'s created_at').toBe(true);

    // An update of the same (id, version) keeps the row's created_at, takes the new updated_at,
    // and ANSWERS the created_at the row keeps — never the stamp it bound for the update.
    db.prepare('UPDATE sys_packages SET created_at = ?, updated_at = ?').run('2026-01-01 00:00:00', '2026-01-01 00:00:00');
    const again = await svc.publish({ manifest: { id: 'com.acme.crm-copy', version: '1.0.0', name: 'copy again' } as any, metadata: {} });
    expect(again).toEqual({ success: true, version: '1.0.0', createdAt: '2026-01-01 00:00:00' });
    const [kept] = db.prepare('SELECT created_at, updated_at FROM sys_packages').all() as Array<{ created_at: string; updated_at: string }>;
    expect(kept!.created_at).toBe('2026-01-01 00:00:00');
    expect(kept!.updated_at).toMatch(WRITE_STAMP);
    expect(kept!.updated_at > '2026-01-01 00:00:00', 'the update takes a newer write stamp').toBe(true);
    expect((await svc.get('com.acme.crm-copy', '1.0.0'))?.created_at).toBe(again.createdAt);
  });

  it('a read before the write that cannot say whether the row exists leaves the answer without a created_at; the write still lands', async () => {
    for (const fault of ['throws', 'no result set'] as const) {
      const db = new DatabaseSync(':memory:');
      const engine: any = {
        getDefaultDriverName: () => 'default',
        getDriverByName: () => ({ dialectName: 'sqlite' }),
        async execute({ sql, args }: { sql: string; args?: unknown[] }) {
          if (sql === PACKAGE_ROW_CREATED_AT_SQL) {
            if (fault === 'throws') throw new Error('SQLITE_BUSY: database is locked');
            return undefined;
          }
          const stmt = db.prepare(sql);
          return /^\s*select/i.test(sql) ? stmt.all(...((args ?? []) as any[])) : stmt.run(...((args ?? []) as any[]));
        },
      };
      const { ctx, registered } = pluginContext(engine);
      const plugin = new PackageServicePlugin();
      await plugin.init(ctx);
      await plugin.start(ctx);
      const out = await registered()!.publish({ manifest: { id: 'com.acme.crm-copy', version: '1.0.0', name: 'copy' } as any, metadata: {} });
      expect(out, fault).toEqual({ success: true, version: '1.0.0' });
      expect(db.prepare('SELECT id, version FROM sys_packages').all(), fault).toEqual([{ id: 'com.acme.crm-copy', version: '1.0.0' }]);
    }
  });

  it.each(['mysql', 'sqlite'] as const)('%s: the created_at binding is the stamp the answer names; updated_at is the write stamp, to the millisecond', async (dialectName) => {
    const calls: Array<{ sql: string; args?: unknown[] }> = [];
    const engine: any = {
      getDefaultDriverName: () => 'default',
      getDriverByName: () => ({ dialectName }),
      async execute(q: { sql: string; args?: unknown[] }) { calls.push(q); return [[], []]; },
    };
    const { ctx, registered } = pluginContext(engine);
    const plugin = new PackageServicePlugin();
    await plugin.init(ctx);
    await plugin.start(ctx);
    const out = await registered()!.publish({ manifest: { id: 'com.acme.crm', version: '2.0.0' } as any, metadata: {} });
    // The read of the row's created_at runs first, for the same (id, version); no row, so the insert's stamp is answered.
    const read = calls[calls.length - 2]!;
    expect(read).toEqual({ sql: PACKAGE_ROW_CREATED_AT_SQL, args: ['com.acme.crm', '2.0.0'] });
    const upsert = calls[calls.length - 1]!;
    expect(upsert.sql).toBe(PACKAGE_TABLE_STATEMENTS[dialectName === 'mysql' ? 'mysql' : 'standard'].upsert);
    expect(upsert.args).toHaveLength(7);
    expect(upsert.args!.slice(1, 2)).toEqual(['2.0.0']);
    const [createdAt, updatedAt] = upsert.args!.slice(5) as [string, string];
    expect(createdAt).toBe(out.createdAt);
    expect(updatedAt).toMatch(WRITE_STAMP);
    expect(updatedAt >= out.createdAt!, 'the write stamp is not before the row\'s created_at').toBe(true);
    expect(out).toEqual({ success: true, version: '2.0.0', createdAt: expect.stringMatching(STAMP) });
  });

  it('packageRowStamp is UTC `YYYY-MM-DD HH:MM:SS`', () => {
    expect(packageRowStamp(new Date('2026-11-08T14:40:07.912Z'))).toBe('2026-11-08 14:40:07');
  });

  it('packageWriteStamp is UTC `YYYY-MM-DD HH:MM:SS.mmm`, and an older whole-second stamp sorts before it', () => {
    const stamp = packageWriteStamp(new Date('2026-11-08T14:40:07.000Z'));
    expect(stamp).toBe('2026-11-08 14:40:07.000');
    expect('2026-11-08 14:40:07' < stamp).toBe(true);
  });

  it('packageStampToIso reads both stored forms back as the UTC instant, and nothing else', () => {
    const at = new Date('2026-11-08T14:40:07.912Z');
    expect(packageStampToIso(packageRowStamp(at))).toBe('2026-11-08T14:40:07.000Z');
    expect(packageStampToIso(packageWriteStamp(at))).toBe('2026-11-08T14:40:07.912Z');
    expect([undefined, null, '', 'yesterday', 1762612807000].map(packageStampToIso)).toEqual(
      [undefined, undefined, undefined, undefined, undefined],
    );
  });

  it('nextPackageWriteInstant never hands out the same instant twice, nor an earlier one', () => {
    const still = new Date('2030-01-01T00:00:00.000Z');
    const a = nextPackageWriteInstant(still);
    const b = nextPackageWriteInstant(still);
    const c = nextPackageWriteInstant(new Date('2029-12-31T23:59:59.000Z'));
    expect([a, b, c].map((d) => d.toISOString())).toEqual([
      '2030-01-01T00:00:00.000Z',
      '2030-01-01T00:00:00.001Z',
      '2030-01-01T00:00:00.002Z',
    ]);
  });
});

// ---------------------------------------------------------------------------
// [#41874] On MySQL, a new sys_packages takes the driver's exact text collation
// ---------------------------------------------------------------------------

describe('[#41874] a new sys_packages on MySQL takes the collation the SQL driver names', () => {
  /** A MySQL engine whose default driver answers `textCollationForNewTables` with `collation`. */
  function collatingEngine(collation: () => Promise<unknown>) {
    const { engine, seen } = recordingEngine({ dialectName: 'mysql', answer: () => [[], []] });
    const driver = engine.getDriverByName('default');
    let asked = 0;
    driver.textCollationForNewTables = function (this: unknown) {
      asked += 1;
      expect(this).toBe(driver);
      return collation();
    };
    return { engine, seen, asked: () => asked };
  }

  it.each(['utf8mb4_0900_bin', 'utf8mb4_nopad_bin'])('%s names id, version and the table default; no PAD SPACE utf8mb4_bin is left', async (exact) => {
    const { engine, seen, asked } = collatingEngine(async () => exact);
    await ensurePackageTable(engine);
    expect(asked()).toBe(1);
    const sent = afterTableProbe(seen);
    expect(sent[0]).toBe(mysqlPackageCreateTable(exact));
    expect(sent[0]).toContain(`id VARCHAR(255) CHARACTER SET utf8mb4 COLLATE ${exact} NOT NULL`);
    expect(sent[0]).toContain(`version VARCHAR(255) CHARACTER SET utf8mb4 COLLATE ${exact} NOT NULL`);
    expect(sent[0]).toMatch(new RegExp(`\\) DEFAULT CHARACTER SET utf8mb4 COLLATE ${exact}\\s*$`));
    expect(sent[0]).not.toContain('utf8mb4_bin ');
    // The rest of the sequence is unchanged.
    expect(sent.slice(1)).toEqual([PACKAGE_TABLE_STATEMENTS.mysql.latestIndexProbe, PACKAGE_TABLE_STATEMENTS.mysql.createLatestIndex]);
  });

  it('CONTROL: a driver that names none (null) gets the shipped statement byte for byte', async () => {
    const { engine, seen } = collatingEngine(async () => null);
    await ensurePackageTable(engine);
    expect(afterTableProbe(seen)[0]).toBe(PACKAGE_TABLE_STATEMENTS.mysql.createTable);
  });

  it('CONTROL: a driver without the member gets the shipped statement', async () => {
    const { engine, seen } = recordingEngine({ dialectName: 'mysql', answer: () => [[], []] });
    await ensurePackageTable(engine);
    expect(afterTableProbe(seen)[0]).toBe(PACKAGE_TABLE_STATEMENTS.mysql.createTable);
  });

  it('the standard set never asks: SQLite and PostgreSQL keep their statement', async () => {
    const { engine, seen } = recordingEngine({ dialectName: 'postgres' });
    let asked = 0;
    engine.getDriverByName('default').textCollationForNewTables = async () => { asked += 1; return 'utf8mb4_0900_bin'; };
    await ensurePackageTable(engine);
    expect(asked).toBe(0);
    expect(afterTableProbe(seen)[0]).toBe(PACKAGE_TABLE_STATEMENTS.standard.createTable);
  });

  it('a refused read stops the creation before any DDL, whole', async () => {
    const refusal = Object.assign(new Error('refused'), { code: 'DATABASE_ERROR', status: 500 });
    const { engine, seen } = collatingEngine(async () => { throw refusal; });
    await expect(ensurePackageTable(engine)).rejects.toBe(refusal);
    expect(afterTableProbe(seen)).toEqual([]);
  });

  it('a registry that throws names no collation', async () => {
    const engine: any = { getDefaultDriverName: () => { throw new Error('no registry'); } };
    await expect(defaultDriverTextCollation(engine)).resolves.toBeNull();
  });
});
