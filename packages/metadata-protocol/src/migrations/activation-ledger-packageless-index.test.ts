// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { DatabaseSync } from 'node:sqlite';
import { inspect } from 'node:util';

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

import {
    ACTIVATION_LEDGER_PACKAGELESS_INDEX_NAME,
    ACTIVATION_LEDGER_PACKAGELESS_SHADOW_COLUMN,
    ACTIVATION_LEDGER_TABLE,
    buildActivationLedgerPackagelessDuplicateProbeSql,
    buildActivationLedgerPackagelessIndexPresenceSql,
    buildActivationLedgerPackagelessIndexSql,
    buildActivationLedgerPackagelessMariaDbKeySql,
    buildActivationLedgerPackagelessMariaDbSql,
    ensureActivationLedgerPackagelessIndex,
} from './activation-ledger-packageless-index.js';
import type { IndexExec } from './partial-index-probe.js';

/**
 * `sys_metadata_activation` — one row per `(metadata_type, name)` among the rows
 * that name no package, beside the declared NULL-distinct
 * `(metadata_type, package_id, name)` key (ADR-0150 D4).
 *
 * Real SQLite (`node:sqlite`, as the sibling migration suites use), because the
 * claim is about what a UNIQUE index does with NULLs over real rows. PostgreSQL
 * and MySQL/MariaDB are measured in the `.live-mysql-postgres.test.ts` sibling; the engine and
 * boot half is the dogfood file `activation-ledger-package-key.dogfood.test.ts`.
 */
describe('sys_metadata_activation: one package-less row per (metadata_type, name)', () => {
    let db: DatabaseSync;
    let exec: IndexExec;

    /**
     * What `SqlDriver.syncDeclaredIndexes` builds on SQLite for the declared key
     * `{ fields: ['metadata_type', 'package_id', 'name'], unique: 'global' }`:
     * a plain, NULL-distinct UNIQUE.
     */
    const DECLARED_INDEX_DDL =
        'CREATE UNIQUE INDEX `uniq_sys_metadata_activation_metadata_type_package_id_name` on ' +
        '`sys_metadata_activation` (`metadata_type`, `package_id`, `name`)';

    const insert = (id: string, packageId: string | null, name = 'x'): boolean => {
        try {
            db.prepare(
                `INSERT INTO ${ACTIVATION_LEDGER_TABLE} (id, metadata_type, name, package_id, active) VALUES (?, 'flow', ?, ?, 0)`,
            ).run(id, name, packageId);
            return true;
        } catch {
            return false;
        }
    };
    const indexDdl = (name: string): string | undefined =>
        (db.prepare("SELECT sql FROM sqlite_master WHERE type='index' AND name=?").get(name) as { sql?: string } | undefined)
            ?.sql ?? undefined;
    const logger = () => ({ error: vi.fn(), warn: vi.fn(), info: vi.fn() });

    beforeEach(() => {
        db = new DatabaseSync(':memory:');
        db.exec(`CREATE TABLE ${ACTIVATION_LEDGER_TABLE} (
            id TEXT PRIMARY KEY, metadata_type TEXT, name TEXT, package_id TEXT, active INTEGER
        );`);
        db.exec(DECLARED_INDEX_DDL);
        exec = async (sql: string) => db.exec(sql);
    });

    afterEach(() => db.close());

    it('without it, the declared key admits two package-less rows of one name (the hole this closes)', () => {
        expect(insert('a', null)).toBe(true);
        expect(insert('b', null)).toBe(true);
    });

    it('with it, a second package-less row of one (metadata_type, name) is refused', async () => {
        const log = logger();
        expect(await ensureActivationLedgerPackagelessIndex(exec, log, { client: 'better-sqlite3' })).toEqual({ status: 'created' });
        expect(indexDdl(ACTIVATION_LEDGER_PACKAGELESS_INDEX_NAME)).toContain('WHERE package_id IS NULL');

        expect(insert('a', null)).toBe(true);
        expect(insert('b', null)).toBe(false);
        // Another name is another key.
        expect(insert('c', null, 'y')).toBe(true);
        expect(log.error).not.toHaveBeenCalled();
    });

    it('leaves packaged rows to the declared key: two packages admitted, one package twice refused', async () => {
        await ensureActivationLedgerPackagelessIndex(exec, logger(), { client: 'better-sqlite3' });
        expect(insert('a', null)).toBe(true);
        expect(insert('p1', 'com.acme.alpha')).toBe(true);
        expect(insert('p2', 'com.acme.beta')).toBe(true);
        expect(insert('p1b', 'com.acme.alpha')).toBe(false);
    });

    it('is idempotent: a second boot keeps the index and reports created', async () => {
        await ensureActivationLedgerPackagelessIndex(exec, logger(), { client: 'better-sqlite3' });
        const first = indexDdl(ACTIVATION_LEDGER_PACKAGELESS_INDEX_NAME);
        expect(await ensureActivationLedgerPackagelessIndex(exec, logger(), { client: 'better-sqlite3' })).toEqual({ status: 'created' });
        expect(indexDdl(ACTIVATION_LEDGER_PACKAGELESS_INDEX_NAME)).toBe(first);
        // The declared key is untouched: this index replaces nothing.
        expect(indexDdl('uniq_sys_metadata_activation_metadata_type_package_id_name')).toBe(DECLARED_INDEX_DDL);
    });

    it('existing duplicates: refuses, deletes nothing, and tells the operator at error with the listing query', async () => {
        insert('a', null);
        insert('b', null);
        const log = logger();

        const result = await ensureActivationLedgerPackagelessIndex(exec, log, { client: 'better-sqlite3' });

        expect(result.status).toBe('conflict');
        expect(indexDdl(ACTIVATION_LEDGER_PACKAGELESS_INDEX_NAME)).toBeUndefined();
        expect((db.prepare(`SELECT COUNT(*) AS n FROM ${ACTIVATION_LEDGER_TABLE}`).get() as { n: number }).n).toBe(2);
        const message = String(log.error.mock.calls[0]?.[0] ?? '');
        expect(message).toContain('existing rows violate');
        expect(message).toContain(buildActivationLedgerPackagelessDuplicateProbeSql());
        expect(message).toContain('os migrate duplicates');
        // The listing query itself names the offending key.
        const rows = db.prepare(buildActivationLedgerPackagelessDuplicateProbeSql()).all();
        expect(rows).toEqual([{ metadata_type: 'flow', name: 'x', duplicate_rows: 2 }]);
    });

    it('a kernel without the table, or without a SQL driver, is a silent no-op', async () => {
        db.exec(`DROP TABLE ${ACTIVATION_LEDGER_TABLE}`);
        const log = logger();
        // No client: the fallback presence statement, which `node:sqlite`'s
        // result-less `exec` answers by refusing (no such table).
        expect(await ensureActivationLedgerPackagelessIndex(exec, log)).toEqual({ status: 'absent' });
        expect(await ensureActivationLedgerPackagelessIndex(undefined, log)).toEqual({ status: 'no-driver' });
        expect(log.error).not.toHaveBeenCalled();
        expect(log.warn).not.toHaveBeenCalled();
    });
});

describe('the MySQL-family arms (statement and verdict)', () => {
    const presentTable: IndexExec = async (sql: string) => {
        // The index catalog read answers no row (not built yet); the table
        // presence probe answers one; the CREATE is the caller's.
        if (/information_schema\.statistics/i.test(sql)) return [[]];
        if (/information_schema|sqlite_master|to_regclass|WHERE 1 = 0/i.test(sql)) return [[{ present: 1 }]];
        throw new Error('unexpected');
    };

    it('MySQL takes a functional key part over the driver\'s own digest, NULL for a packaged row', () => {
        expect(buildActivationLedgerPackagelessIndexSql('mysql2')).toBe(
            `CREATE UNIQUE INDEX ${ACTIVATION_LEDGER_PACKAGELESS_INDEX_NAME} ON ${ACTIVATION_LEDGER_TABLE} ` +
                '((CASE WHEN package_id IS NULL THEN unhex(sha2(concat(metadata_type, 0x1f, name), 256)) END))',
        );
        expect(buildActivationLedgerPackagelessIndexSql('pg')).toContain('WHERE package_id IS NULL');
        expect(buildActivationLedgerPackagelessIndexSql(undefined)).toContain('WHERE package_id IS NULL');
    });

    it('an index the catalog already lists is left as it is: no DDL, so nothing is refused and the driver logs nothing', async () => {
        const seen: string[] = [];
        const refused: string[] = [];
        const exec: IndexExec = async (sql) => {
            seen.push(sql);
            if (/information_schema\.statistics/i.test(sql)) return [[{ present: 1 }]];
            if (/information_schema|WHERE 1 = 0/i.test(sql)) return [[{ present: 1 }]];
            if (/^SELECT VERSION\(\)/.test(sql)) return [[{ version: '8.4.3' }]];
            refused.push(sql);
            throw Object.assign(new Error("Duplicate key name 'uniq_sys_metadata_activation_packageless'"), { errno: 1061 });
        };
        const log = { warn: vi.fn(), error: vi.fn() };
        expect(await ensureActivationLedgerPackagelessIndex(exec, log, { client: 'mysql2' })).toEqual({ status: 'created' });
        expect(seen).toContain(buildActivationLedgerPackagelessIndexPresenceSql('mysql2'));
        expect(seen.filter((q) => /^\s*(CREATE|ALTER|DROP)\b/i.test(q))).toEqual([]);
        expect(refused).toEqual([]);
        expect(log.error).not.toHaveBeenCalled();
    });

    it('[#42845] PostgreSQL: a role that does not own the table meets no refusal over an index that stands', async () => {
        const refused: string[] = [];
        const exec: IndexExec = async (sql) => {
            if (/^SELECT /.test(sql)) return { rows: [{ present: 1 }] };
            refused.push(sql);
            throw Object.assign(new Error('must be owner of table sys_metadata_activation'), { code: '42501' });
        };
        const log = { warn: vi.fn(), error: vi.fn() };
        expect(await ensureActivationLedgerPackagelessIndex(exec, log, { client: 'pg' })).toEqual({ status: 'created' });
        expect(refused).toEqual([]);
        expect(log.error).not.toHaveBeenCalled();
    });

    it('a catalog read that fails is never read as present: the build runs as before', async () => {
        const seen: string[] = [];
        const exec: IndexExec = async (sql) => {
            seen.push(sql);
            if (/information_schema\.statistics/i.test(sql)) throw new Error('SELECT command denied');
            if (/information_schema|WHERE 1 = 0/i.test(sql)) return [[{ present: 1 }]];
            if (/^SELECT VERSION\(\)/.test(sql)) return [[{ version: '8.4.3' }]];
            return [[]];
        };
        expect(await ensureActivationLedgerPackagelessIndex(exec, { warn: vi.fn(), error: vi.fn() }, { client: 'mysql2' }))
            .toEqual({ status: 'created' });
        expect(seen.filter((q) => /^CREATE/.test(q))).toEqual([buildActivationLedgerPackagelessIndexSql('mysql2')]);
    });

    it('the catalog read is the shared spelling: the connected schema\'s statistics, this table, this index name', () => {
        expect(buildActivationLedgerPackagelessIndexPresenceSql('mysql2')).toBe(
            'SELECT 1 FROM information_schema.statistics ' +
                `WHERE table_schema = DATABASE() AND table_name = '${ACTIVATION_LEDGER_TABLE}' ` +
                `AND index_name = '${ACTIVATION_LEDGER_PACKAGELESS_INDEX_NAME}'`,
        );
        expect(buildActivationLedgerPackagelessIndexPresenceSql('oracledb')).toBeUndefined();
    });

    it('an index built between the catalog read and the CREATE (ER_DUP_KEYNAME) is the index being in place', async () => {
        const exec: IndexExec = async (sql) => {
            if (sql.startsWith('CREATE')) throw Object.assign(new Error("Duplicate key name 'uniq_sys_metadata_activation_packageless'"), { errno: 1061 });
            return presentTable(sql);
        };
        expect(await ensureActivationLedgerPackagelessIndex(exec, { warn: vi.fn(), error: vi.fn() }, { client: 'mysql2' }))
            .toEqual({ status: 'created' });
    });

    it('a server with no form at all (MySQL before 8.0.13, version unreadable) is unsupported, reported at error, and names what still guards', async () => {
        const exec: IndexExec = async (sql) => {
            if (sql.startsWith('CREATE')) throw new Error("You have an error in your SQL syntax; check the manual near '(CASE WHEN'");
            return presentTable(sql);
        };
        const log = { warn: vi.fn(), error: vi.fn() };
        const result = await ensureActivationLedgerPackagelessIndex(exec, log, { client: 'mysql2' });
        expect(result.status).toBe('unsupported');
        const message = String(log.error.mock.calls[0]?.[0] ?? '');
        expect(message).toContain('is NOT enforced by an index of its own');
        expect(message).toContain('keeps its old (metadata_type, name) index');
    });
});

/**
 * [#21418] The one `operatorFacingErrorText()` site in this migration (the
 * CREATE's failure detail) and the presence read's detail it also reports: a
 * value bound into a refused raw statement reaches neither the returned result
 * nor the `error` line. The fixture is the raw terminal's envelope, as
 * `raw-exec-operator-detail-16657.test.ts` builds it for the sibling migrations.
 */
describe('[#21418] a bound sentinel reaches no carrier this migration writes', () => {
    const SENTINEL = 'SENTINEL-21418-BOUND-VALUE';

    /** knex's message for a refused raw statement: values inlined, then the dialect's words. */
    const knexDump = (sql: string, params: readonly unknown[], diagnostic: string): string => {
        let i = 0;
        return `${sql.replace(/\?/g, () => `'${String(params[i++])}'`)} - ${diagnostic}`;
    };

    /** `rawStatementFaultError`'s shape: a composed envelope, the dialect text on a non-enumerable cause. */
    function rawStatementFault(dialect: string, causeCode = 'SQLITE_ERROR'): Error {
        const err = Object.assign(new Error('The database refused to run a raw statement.'), {
            code: 'DATABASE_ERROR',
            status: 500,
        });
        const cause = Object.assign(new Error(dialect), { code: causeCode });
        Object.defineProperty(err, 'cause', { value: cause, enumerable: false, writable: true, configurable: true });
        return err;
    }

    const carriers = (result: unknown, log: { error: ReturnType<typeof vi.fn>; warn: ReturnType<typeof vi.fn> }) =>
        [inspect(result, { depth: 8 }), ...[...log.error.mock.calls, ...log.warn.mock.calls].map((c) => inspect(c, { depth: 8 }))].join('\n');

    const presentTable = async (sql: string) => {
        // [#42845] The table is there; the index is not.
        if (sql.includes(ACTIVATION_LEDGER_PACKAGELESS_INDEX_NAME)) return [];
        if (/information_schema|sqlite_master|to_regclass|WHERE 1 = 0/i.test(sql)) return [[{ present: 1 }]];
        return [];
    };

    it('[the fixture] the raw path really carries the sentinel on the cause the helper reads', () => {
        const thrown = rawStatementFault(knexDump('select ? as v', [SENTINEL], 'no such column: v'));
        expect((thrown as { cause?: Error }).cause?.message).toContain(SENTINEL);
        expect(thrown.message).not.toContain(SENTINEL);
    });

    it.each([
        ['failed', 'no such column: v', 'SQLITE_ERROR'],
        ['unsupported', 'near "WHERE": syntax error', 'SQLITE_ERROR'],
    ] as const)('the CREATE refused (%s): the result detail and the error line carry the dialect text, never the bound value', async (status, diagnostic, code) => {
        const exec: IndexExec = async (sql) => {
            if (sql.startsWith('CREATE')) throw rawStatementFault(knexDump(`${sql} -- ?`, [SENTINEL], diagnostic), code);
            return presentTable(sql);
        };
        const log = { error: vi.fn(), warn: vi.fn() };
        const result = await ensureActivationLedgerPackagelessIndex(exec, log, { client: 'better-sqlite3' });
        expect(result.status).toBe(status);
        expect(result.detail).toContain(diagnostic);
        expect(log.error).toHaveBeenCalled();
        expect(carriers(result, log)).not.toContain(SENTINEL);
    });

    it('the presence read refused: the failed result and its error line carry no bound value', async () => {
        const exec: IndexExec = async () => {
            throw rawStatementFault(knexDump('select ? as v', [SENTINEL], 'no such column: v'));
        };
        const log = { error: vi.fn(), warn: vi.fn() };
        const result = await ensureActivationLedgerPackagelessIndex(exec, log, { client: 'better-sqlite3' });
        expect(result.status).toBe('failed');
        expect(log.error).toHaveBeenCalled();
        expect(carriers(result, log)).not.toContain(SENTINEL);
    });
});

describe('the MariaDB arm (INVISIBLE generated carrier + UNIQUE key)', () => {
    /** A MariaDB the presence probe finds the table on, answering VERSION() as MariaDB 11.8 does. */
    const mariadb = (onDdl: (sql: string) => unknown, keyListed = false) => {
        const seen: string[] = [];
        const exec: IndexExec = async (sql: string) => {
            seen.push(sql);
            if (/information_schema\.statistics/i.test(sql)) return keyListed ? [[{ present: 1 }]] : [[]];
            if (/information_schema|sqlite_master|to_regclass|WHERE 1 = 0/i.test(sql)) return [[{ present: 1 }]];
            if (/^SELECT VERSION\(\)/.test(sql)) return [[{ version: '11.8.9-MariaDB-ubu2404' }]];
            return onDdl(sql);
        };
        return { exec, seen };
    };
    const ddl = (seen: string[]) => seen.filter((q) => /^(ALTER|CREATE)/.test(q));

    it('the carrier is named as driver-sql names a hash shadow (index name + __hash), so its differ owns it', () => {
        expect(ACTIVATION_LEDGER_PACKAGELESS_SHADOW_COLUMN).toBe(`${ACTIVATION_LEDGER_PACKAGELESS_INDEX_NAME}__hash`);
    });

    it('one ALTER adds the INVISIBLE column (the digest, NULL for a packaged row) and the UNIQUE key over it', () => {
        expect(buildActivationLedgerPackagelessMariaDbSql()).toBe(
            `ALTER TABLE ${ACTIVATION_LEDGER_TABLE} ADD COLUMN ${ACTIVATION_LEDGER_PACKAGELESS_SHADOW_COLUMN} VARBINARY(32) ` +
                'GENERATED ALWAYS AS (CASE WHEN package_id IS NULL THEN unhex(sha2(concat(metadata_type, 0x1f, name), 256)) END) ' +
                'VIRTUAL INVISIBLE, ' +
                `ADD UNIQUE KEY ${ACTIVATION_LEDGER_PACKAGELESS_INDEX_NAME} (${ACTIVATION_LEDGER_PACKAGELESS_SHADOW_COLUMN})`,
        );
    });

    it('MariaDB takes that form, never the MySQL functional statement it refuses', async () => {
        const { exec, seen } = mariadb(() => [[]]);
        const log = { warn: vi.fn(), error: vi.fn() };
        expect(await ensureActivationLedgerPackagelessIndex(exec, log, { client: 'mysql2' })).toEqual({ status: 'created' });
        expect(ddl(seen)).toEqual([buildActivationLedgerPackagelessMariaDbSql()]);
        expect(log.error).not.toHaveBeenCalled();
    });

    it('a second boot finds the key in the catalog and sends no ALTER, so neither ER_DUP_FIELDNAME nor ER_DUP_KEYNAME is provoked', async () => {
        const { exec, seen } = mariadb(() => {
            throw Object.assign(new Error("Duplicate column name 'x'"), { errno: 1060, code: 'ER_DUP_FIELDNAME' });
        }, true);
        const log = { warn: vi.fn(), error: vi.fn() };
        expect(await ensureActivationLedgerPackagelessIndex(exec, log, { client: 'mysql2' })).toEqual({ status: 'created' });
        expect(ddl(seen)).toEqual([]);
        expect(log.error).not.toHaveBeenCalled();
    });

    it('a column left without its key (ER_DUP_FIELDNAME) is re-keyed, and a key built meanwhile (ER_DUP_KEYNAME) is the index in place', async () => {
        const { exec, seen } = mariadb((sql) => {
            if (sql.includes('ADD COLUMN')) throw Object.assign(new Error("Duplicate column name 'x'"), { errno: 1060, code: 'ER_DUP_FIELDNAME' });
            throw Object.assign(new Error("Duplicate key name 'x'"), { errno: 1061, code: 'ER_DUP_KEYNAME' });
        });
        expect(await ensureActivationLedgerPackagelessIndex(exec, { warn: vi.fn(), error: vi.fn() }, { client: 'mysql2' }))
            .toEqual({ status: 'created' });
        expect(ddl(seen)).toEqual([buildActivationLedgerPackagelessMariaDbSql(), buildActivationLedgerPackagelessMariaDbKeySql()]);
    });

    it('existing duplicates (ER_DUP_ENTRY) are a conflict: reported at error with the listing query, nothing deleted', async () => {
        const { exec, seen } = mariadb((sql) => {
            if (/^ALTER/.test(sql)) throw Object.assign(new Error("Duplicate entry 'x' for key 'uniq_sys_metadata_activation_packageless'"), { errno: 1062, code: 'ER_DUP_ENTRY' });
            return [[{ duplicate_keys: 1, duplicate_rows: 2 }]];
        });
        const log = { warn: vi.fn(), error: vi.fn() };
        const result = await ensureActivationLedgerPackagelessIndex(exec, log, { client: 'mysql2' });
        expect(result.status).toBe('conflict');
        expect(String(log.error.mock.calls[0]?.[0] ?? '')).toContain(buildActivationLedgerPackagelessDuplicateProbeSql());
        expect(seen.some((q) => /^DELETE|DROP/i.test(q))).toBe(false);
    });

    it('MySQL still takes its functional key part (VERSION() without MariaDB)', async () => {
        const seen: string[] = [];
        const exec: IndexExec = async (sql) => {
            seen.push(sql);
            if (/information_schema\.statistics/i.test(sql)) return [[]];
            if (/information_schema|WHERE 1 = 0/i.test(sql)) return [[{ present: 1 }]];
            if (/^SELECT VERSION\(\)/.test(sql)) return [[{ version: '8.4.3' }]];
            return [[]];
        };
        expect(await ensureActivationLedgerPackagelessIndex(exec, { warn: vi.fn(), error: vi.fn() }, { client: 'mysql2' }))
            .toEqual({ status: 'created' });
        expect(ddl(seen)).toEqual([buildActivationLedgerPackagelessIndexSql('mysql2')]);
    });
});

/**
 * The upgrade's conflict boot, over a seam shaped like `SqlDriver.execute`:
 * a SELECT answers its rows, and a statement the backend refuses throws. The
 * driver writes ONE raw `DATABASE_ERROR` line per refused statement
 * (`rawStatementFault` in driver-sql), so `refused` counts exactly the raw
 * lines a real boot prints ahead of this migration's own report.
 */
describe('the conflict an upgraded ledger carries: one answer, worded for the rows it is about', () => {
    let db: DatabaseSync;
    let refused: string[];
    let exec: IndexExec;

    const insert = (id: string, name: string, packageId: string | null) =>
        db
            .prepare(`INSERT INTO ${ACTIVATION_LEDGER_TABLE} (id, metadata_type, name, package_id, active) VALUES (?, 'flow', ?, ?, 0)`)
            .run(id, name, packageId);

    beforeEach(() => {
        db = new DatabaseSync(':memory:');
        db.exec(`CREATE TABLE ${ACTIVATION_LEDGER_TABLE} (
            id TEXT PRIMARY KEY, metadata_type TEXT, name TEXT, package_id TEXT, active INTEGER
        );`);
        refused = [];
        exec = async (sql: string) => {
            try {
                return /^\s*select/i.test(sql) ? db.prepare(sql).all() : db.exec(sql);
            } catch (e) {
                refused.push(sql);
                throw e;
            }
        };
        // Two rows naming no package for a flow a package ships, written
        // before the ledger named the package (the upgrade's conflict copy).
        insert('r1', 'app_sync_flow', null);
        insert('r2', 'app_sync_flow', null);
    });

    afterEach(() => db.close());

    it('reads the collision before the build, so no statement is refused and the report is the only line', async () => {
        const log = { error: vi.fn(), warn: vi.fn(), info: vi.fn() };

        const result = await ensureActivationLedgerPackagelessIndex(exec, log, { client: 'better-sqlite3' });

        expect(result.status).toBe('conflict');
        expect(refused).toEqual([]);
        expect(log.error).toHaveBeenCalledTimes(1);
        expect(log.warn).not.toHaveBeenCalled();
        const message = String(log.error.mock.calls[0]?.[0]);
        expect(message).toContain('(1 duplicated key, held by 2 rows)');
        expect(message).toContain(buildActivationLedgerPackagelessDuplicateProbeSql());
        // Nothing deleted, nothing built.
        expect((db.prepare(`SELECT COUNT(*) AS n FROM ${ACTIVATION_LEDGER_TABLE}`).get() as { n: number }).n).toBe(2);
    });

    it('calls the rows what they are, rows naming no package, never an item the environment authored', async () => {
        const log = { error: vi.fn(), warn: vi.fn(), info: vi.fn() };

        await ensureActivationLedgerPackagelessIndex(exec, log, { client: 'better-sqlite3' });

        const message = String(log.error.mock.calls[0]?.[0]);
        expect(message).toContain('two activation rows that name no package can coexist for one item');
        expect(message).toContain("a package's item whose rows were written before the ledger named the package");
        expect(message).not.toContain('one item the environment authored (no package)');
    });

    it('a count it cannot read builds as before, and the refusal the build meets is still reported, with its text', async () => {
        const log = { error: vi.fn(), warn: vi.fn(), info: vi.fn() };
        const unreadableCount: IndexExec = async (sql: string) => {
            if (/COUNT\(\*\) AS duplicate_keys/.test(sql)) throw new Error('database is locked');
            return exec(sql);
        };

        const result = await ensureActivationLedgerPackagelessIndex(unreadableCount, log, { client: 'better-sqlite3' });

        expect(result.status).toBe('conflict');
        expect(refused.some((sql) => /^CREATE UNIQUE INDEX/.test(sql))).toBe(true);
        expect(result.detail).toMatch(/UNIQUE constraint failed/);
        expect(log.error).toHaveBeenCalledTimes(1);
        expect((log.error.mock.calls[0]?.[1] as Error).message).toMatch(/UNIQUE constraint failed/);
    });

    it('an unexpected build failure is not folded: the driver\'s text reaches the report', async () => {
        db.exec(`DELETE FROM ${ACTIVATION_LEDGER_TABLE} WHERE id = 'r2'`);
        const log = { error: vi.fn(), warn: vi.fn(), info: vi.fn() };
        const failingBuild: IndexExec = async (sql: string) => {
            if (/^CREATE UNIQUE INDEX/.test(sql)) {
                refused.push(sql);
                throw new Error('disk I/O error');
            }
            return exec(sql);
        };

        const result = await ensureActivationLedgerPackagelessIndex(failingBuild, log, { client: 'better-sqlite3' });

        expect(result).toEqual({ status: 'failed', detail: 'disk I/O error' });
        expect(refused).toHaveLength(1);
        expect((log.error.mock.calls[0]?.[1] as Error).message).toBe('disk I/O error');
    });
});
