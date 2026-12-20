// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#41874] A MySQL-family table created before the exact text collation, as
 * drift: the pure halves (reading `SHOW CREATE TABLE`, restating a column,
 * diffing a table), then a live block on `OS_TEST_MYSQL_URL` (MySQL 8.0 in
 * CI; a MariaDB URL runs the same pins with MariaDB's collation).
 *
 * The live block works in its own database, created and dropped here, so no
 * other file's tables are read or converted. Nothing in the module converts a
 * table (rulings 7854025657 and 7868849106): the conversion pins run the
 * statement the finding shows by hand, as an operator does.
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import knexFactory from 'knex';
import type { Knex } from 'knex';
import {
  detectTextCollationDrift,
  detectTextCollationDriftEntries,
  diffTableTextCollation,
  exactTextCollationTarget,
  previewTextCollationConversion,
  readTableTextCollationState,
  showCreateColumnDefinitions,
  tableTextCollationConversionSql,
  TEXT_COLLATION_DRIFT_REMEDY,
  textCollationDriftEntry,
  withExactCollation,
  type TableTextCollationState,
} from './mysql-text-collation-drift.js';
import { applyExactTextCollation, resolveExactTextCollation } from './mysql-text-collation.js';
import { SqlDriver } from './sql-driver.js';
import { MYSQL_CELL } from './live-dialect-matrix.testkit.js';

const BIN = 'utf8mb4_0900_bin';

const state = (over: Partial<TableTextCollationState> = {}): TableTextCollationState => ({
  table: 't',
  tableCollation: 'utf8mb4_0900_ai_ci',
  columns: [
    { name: 'id', columnType: 'varchar(255)', charset: 'utf8mb4', collation: 'utf8mb4_0900_ai_ci' },
    { name: 'body', columnType: 'text', charset: 'utf8mb4', collation: 'utf8mb4_0900_ai_ci' },
  ],
  foreignKeys: [],
  ...over,
});

describe('showCreateColumnDefinitions and withExactCollation', () => {
  const create = [
    'CREATE TABLE `t` (',
    "  `id` varchar(255) NOT NULL,",
    "  `s` enum('a b','c') NOT NULL DEFAULT 'a b' COMMENT 'it''s',",
    '  `we``ird` text CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci DEFAULT \'q\',',
    '  `k` varchar(9) COLLATE utf8mb4_bin DEFAULT NULL',
    '  PRIMARY KEY (`id`),',
    '  KEY `k_body` (`k`)',
    ') ENGINE=InnoDB DEFAULT CHARSET=utf8mb4',
  ].join('\n');

  it('keys each column line by its name, back-quotes undoubled, keys and options left out', () => {
    const defs = showCreateColumnDefinitions(create);
    expect([...defs.keys()]).toEqual(['id', 's', 'we`ird', 'k']);
    expect(defs.get('s')).toBe("enum('a b','c') NOT NULL DEFAULT 'a b' COMMENT 'it''s'");
  });

  it.each([
    ['varchar(255) NOT NULL', 'varchar(255)', 'varchar(255) CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_bin NOT NULL'],
    ["text CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci DEFAULT 'q'", 'text', "text CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_bin DEFAULT 'q'"],
    ['varchar(9) COLLATE utf8mb4_bin DEFAULT NULL', 'varchar(9)', 'varchar(9) CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_bin DEFAULT NULL'],
    ["enum('a b','c') NOT NULL DEFAULT 'a b'", "enum('a b','c')", "enum('a b','c') CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_bin NOT NULL DEFAULT 'a b'"],
  ])('restates %s with only its character set and collation replaced', (definition, columnType, restated) => {
    expect(withExactCollation(definition, columnType, BIN)).toBe(restated);
  });

  it('declines a definition that does not start with the catalog type, and the conversion refuses whole', () => {
    expect(withExactCollation('varchar(10) NOT NULL', 'varchar(255)', BIN)).toBeUndefined();
    const drift = diffTableTextCollation(state(), BIN)!;
    expect(() => tableTextCollationConversionSql(drift, 'CREATE TABLE `t` (\n  `id` char(3) NOT NULL\n)')).toThrow(/cannot restate t\.id/);
  });
});

describe('diffTableTextCollation', () => {
  it('reports the table default and every drifting column, unblocked', () => {
    const drift = diffTableTextCollation(state(), BIN)!;
    expect(drift.tableCollation).toBe('utf8mb4_0900_ai_ci');
    expect(drift.columns.map((c) => c.name)).toEqual(['id', 'body']);
    expect(drift.blocked).toEqual([]);
  });

  it('CONTROL: a table at the exact collation throughout is not drift', () => {
    expect(diffTableTextCollation(state({
      tableCollation: BIN,
      columns: [{ name: 'id', columnType: 'varchar(255)', charset: 'utf8mb4', collation: BIN }],
    }), BIN)).toBeNull();
  });

  it('a table default left behind alone is drift (a later ADD COLUMN would inherit it)', () => {
    const drift = diffTableTextCollation(state({ columns: [] }), BIN)!;
    expect(drift.columns).toEqual([]);
    expect(drift.tableCollation).toBe('utf8mb4_0900_ai_ci');
  });

  it('a foreign key on a text column and a non-utf8mb4 column each block the table, named', () => {
    const drift = diffTableTextCollation(state({
      columns: [{ name: 'code', columnType: 'varchar(9)', charset: 'latin1', collation: 'latin1_swedish_ci' }],
      foreignKeys: [{ name: 'fk_c', table: 'child', column: 'parent_id', referencedTable: 't', referencedColumn: 'id' }],
    }), BIN)!;
    expect(drift.blocked).toHaveLength(2);
    expect(drift.blocked[0]).toContain('foreign key fk_c (child.parent_id → t.id)');
    expect(drift.blocked[1]).toContain('column code is CHARACTER SET latin1');
  });

  it('the entry is report-only needs_confirm, with the statement and the remedy that tells the operator to run it', () => {
    const drift = diffTableTextCollation(state(), BIN)!;
    const entry = textCollationDriftEntry(drift, 'ALTER TABLE `t` x');
    expect(entry).toMatchObject({ category: 'needs_confirm', kind: 'type_mismatch', op: { type: 'convert_text_collation', to: BIN, columns: ['id', 'body'] } });
    expect(entry.applyLimit).toBeUndefined();
    expect(entry.message).toContain('The statement that converts it: ALTER TABLE `t` x;');
    expect(entry.message.endsWith(TEXT_COLLATION_DRIFT_REMEDY)).toBe(true);
    expect(TEXT_COLLATION_DRIFT_REMEDY).toContain('not at boot and not through "os migrate apply"');
  });

  it('a BLOCKED entry names the key in its applyLimit and message, still shows the statement, and offers no remedy', () => {
    const drift = diffTableTextCollation(state({
      foreignKeys: [{ name: 'fk_c', table: 'child', column: 'parent_id', referencedTable: 't', referencedColumn: 'id' }],
    }), BIN)!;
    const blocked = textCollationDriftEntry(drift, 'ALTER TABLE `t` x');
    expect(blocked.applyLimit).toContain('foreign key fk_c');
    expect(blocked.message).toContain('BLOCKED');
    expect(blocked.message).toContain('fk_c (child.parent_id → t.id)');
    expect(blocked.message).toContain('ALTER TABLE `t` x');
    expect(blocked.message).not.toContain(TEXT_COLLATION_DRIFT_REMEDY);
  });

  it('CONTROL: off the MySQL family the boot reads no collation and textCollationForNewTables answers null', async () => {
    const driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true } as any);
    try {
      const sent: string[] = [];
      (driver as any).knex.on('query', (q: { sql: string }) => sent.push(q.sql));
      await driver.initObjects([{ name: 'sq_t', fields: { name: { type: 'text' } } }] as any);
      await driver.initObjects([{ name: 'sq_t', fields: { name: { type: 'text' } } }] as any);
      expect(await driver.textCollationForNewTables()).toBeNull();
      expect(sent.filter((q) => /information_schema|COLLATION/i.test(q))).toEqual([]);
    } finally {
      await driver.disconnect?.();
    }
  });

  it('CONTROL: off the MySQL family the reader answers nothing and runs no query', async () => {
    const sqlite = knexFactory({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true });
    try {
      expect(await detectTextCollationDriftEntries(sqlite, ['t'])).toEqual([]);
    } finally {
      await sqlite.destroy();
    }
  });
});

// The cell's URL, never the env var itself (`live-dialect-matrix.isolation.test.ts`): this
// block works in databases of its own, created and dropped below.
const URL = MYSQL_CELL.url;
const rowsOf = (res: any): any[] => (Array.isArray(res?.[0]) ? res[0] : (res?.rows ?? res ?? []));

describe.skipIf(!URL)('[#41874] collation drift on a live MySQL-family server', () => {
  const DB = `os_collation_drift_${process.pid}`;
  const LATIN = `${DB}_latin1`;
  let admin: Knex;
  let knex: Knex;
  let latin: Knex;
  let exact: string;
  let mariadb = false;
  const dbUrl = (db: string) => { const u = new globalThis.URL(URL!); u.pathname = `/${db}`; return u.toString(); };

  const createOld = async (k: Knex, table: string) => {
    await k.raw(`CREATE TABLE \`${table}\` (
      id varchar(255) NOT NULL PRIMARY KEY,
      name varchar(255) NOT NULL DEFAULT 'x' COMMENT 'the name',
      organization_id varchar(255) NULL,
      body text NULL,
      doc json NULL,
      name_hash VARBINARY(32) GENERATED ALWAYS AS (UNHEX(SHA2(CONCAT(\`name\`, 0x1f, COALESCE(\`organization_id\`, '__global__')), 256))) STORED,
      UNIQUE KEY u_name (organization_id, name),
      UNIQUE KEY u_hash (name_hash),
      KEY k_body (body(100)))`);
  };

  beforeAll(async () => {
    admin = knexFactory({ client: 'mysql2', connection: URL! });
    await admin.raw(`DROP DATABASE IF EXISTS \`${DB}\``);
    await admin.raw(`DROP DATABASE IF EXISTS \`${LATIN}\``);
    // The server's default collation, as a table created before the exact one would carry it.
    await admin.raw(`CREATE DATABASE \`${DB}\` CHARACTER SET utf8mb4`);
    await admin.raw(`CREATE DATABASE \`${LATIN}\` CHARACTER SET latin1`);
    mariadb = /mariadb/i.test(String(rowsOf(await admin.raw('SELECT VERSION() AS v'))[0].v));
    knex = knexFactory({ client: 'mysql2', connection: dbUrl(DB) });
    latin = knexFactory({ client: 'mysql2', connection: dbUrl(LATIN) });
    exact = (await exactTextCollationTarget(knex))!;
    await createOld(knex, 'old_t');
    await knex.raw("INSERT INTO old_t (id, name, organization_id, body, doc) VALUES ('a', 'Acme', NULL, 'Body', '{\"a\":1}'), ('b', 'Bolt', 'o1', 'x', '[]')");
    // A table created the way the driver creates one now: the exact collation as its default.
    const collation = await resolveExactTextCollation(knex, { warn: () => {} });
    await knex.schema.createTable('new_t', (t) => {
      applyExactTextCollation(t, collation);
      t.string('id').primary();
      t.string('name');
      t.text('body');
      t.json('doc');
    });
    // A foreign key added by hand, joining a text column of the parent to a child.
    await createOld(knex, 'fk_parent');
    await knex.raw('CREATE TABLE fk_child (id varchar(255) NOT NULL PRIMARY KEY, parent_id varchar(255), CONSTRAINT fk_c FOREIGN KEY (parent_id) REFERENCES fk_parent(id))');
    await createOld(latin, 'old_t');
  });

  afterAll(async () => {
    await knex?.destroy();
    await latin?.destroy();
    await admin?.raw(`DROP DATABASE IF EXISTS \`${DB}\``).catch(() => {});
    await admin?.raw(`DROP DATABASE IF EXISTS \`${LATIN}\``).catch(() => {});
    await admin?.destroy();
  });

  it('the target is the exact name of this family', () => {
    expect(exact).toBe(mariadb ? 'utf8mb4_nopad_bin' : 'utf8mb4_0900_bin');
  });

  it('reports drift for a table at the old default, and none for a table created now (CONTROL)', async () => {
    const drifts = await detectTextCollationDrift(knex, ['old_t', 'new_t', 'no_such_table']);
    expect(drifts.map((d) => d.table)).toEqual(['old_t']);
    expect(drifts[0]!.columns.map((c) => c.name)).toEqual(['id', 'name', 'organization_id', 'body']);
    expect(drifts[0]!.blocked).toEqual([]);
  });

  it('the JSON column is never text drift (MariaDB: its alias keeps utf8mb4_bin)', async () => {
    const s = (await readTableTextCollationState(knex, 'new_t'))!;
    expect(s.columns.map((c) => c.name)).not.toContain('doc');
  });

  it('the plan lists the one ALTER, which converts the table default and every text column', async () => {
    const [drift] = await detectTextCollationDrift(knex, ['old_t']);
    const sql = await previewTextCollationConversion(knex, drift!);
    expect(sql).toMatch(new RegExp(`^ALTER TABLE \`old_t\` DEFAULT CHARACTER SET utf8mb4 COLLATE ${exact}, MODIFY \`id\``));
    for (const c of ['id', 'name', 'organization_id', 'body']) expect(sql).toContain(`MODIFY \`${c}\``);
    expect(sql).not.toContain('`doc`');
    expect(sql).toContain("COMMENT 'the name'");
  });

  it('CONTROL: before the conversion, the old table folds', async () => {
    expect(rowsOf(await knex.raw("SELECT id FROM old_t WHERE name = 'acme'"))).toHaveLength(1);
  });

  it('the shown statement, run by hand, converts: equality and uniqueness are exact, nothing else moved, and the table reads no drift', async () => {
    const before = rowsOf(await knex.raw('SELECT id, HEX(name) AS n, HEX(body) AS b, HEX(name_hash) AS h FROM old_t ORDER BY id'));
    const [entry] = await detectTextCollationDriftEntries(knex, ['old_t']);
    // The statement is the one the finding's message shows, verbatim.
    const shown = /The statement that converts it: (ALTER TABLE .*?);(?: |$)/.exec(entry!.message)?.[1];
    expect(shown).toBeDefined();
    await knex.raw(shown!);
    const s = (await readTableTextCollationState(knex, 'old_t'))!;
    expect(s.tableCollation).toBe(exact);
    for (const c of s.columns) expect(c.collation, c.name).toBe(exact);
    expect(rowsOf(await knex.raw('SELECT id, HEX(name) AS n, HEX(body) AS b, HEX(name_hash) AS h FROM old_t ORDER BY id'))).toEqual(before);
    expect(rowsOf(await knex.raw("SELECT id FROM old_t WHERE name = 'acme'"))).toHaveLength(0);
    expect(rowsOf(await knex.raw("SELECT id FROM old_t WHERE name = 'Acme'"))).toHaveLength(1);
    // Case, accent and trailing-space variants of a unique value are distinct values now.
    await knex.raw("INSERT INTO old_t (id, name) VALUES ('c', 'acme'), ('d', 'Acmé'), ('e', 'Acme ')");
    // CONTROL: the identical value is still refused.
    await expect(knex.raw("INSERT INTO old_t (id, name) VALUES ('f', 'Acme')")).rejects.toMatchObject({ code: 'ER_DUP_ENTRY' });
    // NOT NULL, DEFAULT and COMMENT kept; indexes kept.
    const col = rowsOf(await knex.raw("SELECT IS_NULLABLE AS nl, COLUMN_DEFAULT AS dv, COLUMN_COMMENT AS cm FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'old_t' AND COLUMN_NAME = 'name'"))[0];
    expect(col.nl).toBe('NO');
    expect(String(col.dv).replace(/^'|'$/g, '')).toBe('x');
    expect(col.cm).toBe('the name');
    const idx = rowsOf(await knex.raw("SELECT DISTINCT INDEX_NAME AS i FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'old_t' ")).map((r) => String(r.i)).sort();
    expect(idx).toEqual(['PRIMARY', 'k_body', 'u_hash', 'u_name'].sort());
    // A column added later inherits the exact default.
    await knex.raw('ALTER TABLE old_t ADD COLUMN later varchar(20)');
    expect((await readTableTextCollationState(knex, 'old_t'))!.columns.find((c) => c.name === 'later')!.collation).toBe(exact);
    // And the table is no longer drift.
    expect(await detectTextCollationDriftEntries(knex, ['old_t'])).toEqual([]);
  });

  it('a foreign key on a text column blocks the table: the finding names the key, and nothing converts it', async () => {
    const [entry] = await detectTextCollationDriftEntries(knex, ['fk_parent']);
    expect(entry!.applyLimit).toContain('foreign key fk_c (fk_child.parent_id → fk_parent.id)');
    expect(entry!.message).toContain('BLOCKED');
    const s = (await readTableTextCollationState(knex, 'fk_parent'))!;
    expect(s.tableCollation).not.toBe(exact);
    for (const c of s.columns) expect(c.collation).not.toBe(exact);
  });

  it('what the block guards: the server itself refuses the statement on that table', async () => {
    const [drift] = await detectTextCollationDrift(knex, ['fk_parent']);
    const sql = await previewTextCollationConversion(knex, drift!);
    await expect(knex.raw(sql)).rejects.toMatchObject({ errno: mariadb ? 1833 : 3780 });
  });

  describe('through the driver: os migrate plan and the artifact-pinned boot read it, and no apply door runs it', () => {
    let driver: SqlDriver;
    const warned: string[] = [];

    beforeAll(async () => {
      // An object table created before the exact collation (the database default), then synced.
      await knex.raw("CREATE TABLE drv_old (id varchar(255) NOT NULL PRIMARY KEY, name varchar(255) NULL)");
      driver = new SqlDriver({ client: 'mysql2', connection: dbUrl(DB) } as any);
      const logger = (driver as unknown as { logger: Record<string, unknown> }).logger;
      (driver as unknown as { logger: unknown }).logger = { ...logger, warn: (m: string) => { warned.push(String(m)); } };
      await driver.initObjects([
        { name: 'drv_old', fields: { name: { type: 'text', maxLength: 255 } } },
        { name: 'drv_new', fields: { name: { type: 'text', maxLength: 255 } } },
      ]);
    });

    afterAll(async () => {
      await driver?.disconnect?.();
    });

    const collationEntries = (entries: Array<{ op: { type: string }; table: string }>) =>
      entries.filter((e) => e.op.type === 'convert_text_collation');

    it('detectManagedDrift reports the old table, with its statement, and not the table the driver created now (CONTROL)', async () => {
      const found = collationEntries(await driver.detectManagedDrift());
      expect(found.map((e) => e.table)).toEqual(['drv_old']);
      expect((found[0] as any).message).toContain('The statement that converts it: ALTER TABLE `drv_old` DEFAULT CHARACTER SET utf8mb4');
      expect((found[0] as any).category).toBe('needs_confirm');
    });

    it('the boot warns the old table once with its statement, not the table it created now (CONTROL), and converts nothing', () => {
      const lines = warned.filter((m) => m.startsWith('[schema-drift] ') && m.includes('The statement that converts it'));
      expect(lines).toHaveLength(1);
      expect(lines[0]).toContain('drv_old: text compares by');
      expect(lines[0]).toContain('ALTER TABLE `drv_old` DEFAULT CHARACTER SET utf8mb4');
      expect(lines[0]).toContain('not at boot and not through "os migrate apply"');
      expect(warned.some((m) => m.includes('drv_new: text compares by'))).toBe(false);
    });

    it('a second boot pass over the same table does not repeat the line', async () => {
      const before = warned.length;
      await (driver as any).initObjects([{ name: 'drv_old', fields: { name: { type: 'text', maxLength: 255 } } }]);
      expect(warned.slice(before).filter((m) => m.includes('drv_old: text compares by'))).toEqual([]);
    });

    it('textCollationForNewTables answers the exact name a table created now carries', async () => {
      expect(await driver.textCollationForNewTables()).toBe(exact);
      expect((await readTableTextCollationState(knex, 'drv_new'))!.tableCollation).toBe(exact);
    });

    it.each([false, true])('applyMigrationEntries (allowDestructive %s) skips it, says so, and the table is not converted', async (allowDestructive) => {
      warned.length = 0;
      const entries = collationEntries(await driver.detectManagedDrift()) as any[];
      const { applied, skipped } = await driver.applyMigrationEntries(entries, { allowDestructive });
      expect(applied).toEqual([]);
      expect(skipped).toEqual(entries);
      expect(warned.some((m) => m.includes('convert_text_collation on drv_old is report-only — not applied'))).toBe(true);
      const s = (await readTableTextCollationState(knex, 'drv_old'))!;
      expect(s.tableCollation).not.toBe(exact);
      expect(s.columns.find((c) => c.name === 'name')!.collation).not.toBe(exact);
    });
  });

  it('CONTROL: a database that is not utf8mb4 reports no drift', async () => {
    expect(await exactTextCollationTarget(latin)).toBeNull();
    expect(await detectTextCollationDrift(latin, ['old_t'])).toEqual([]);
    expect(await detectTextCollationDriftEntries(latin, ['old_t'])).toEqual([]);
  });
});
