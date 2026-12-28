// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { DatabaseSync } from 'node:sqlite';
import { inspect } from 'node:util';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { IndexExec } from './partial-index-probe.js';
import {
    USER_POSITION_OLD_KEY_INDEX_NAME,
    USER_POSITION_TABLE,
    USER_POSITION_UNITLESS_INDEX_NAME,
    USER_POSITION_UNITLESS_SHADOW_COLUMN,
    buildUserPositionOldKeySql,
    buildUserPositionUnitlessDuplicateProbeSql,
    buildUserPositionUnitlessIndexSql,
    buildUserPositionUnitlessMariaDbKeySql,
    buildUserPositionUnitlessMariaDbSql,
    ensureUserPositionUnitlessIndex,
} from './user-position-unitless-index.js';

/** The guard's own catalog read, told apart from the table-presence read: only it names the index. */
const isGuardPresenceRead = (sql: string): boolean =>
    /^SELECT 1 FROM /.test(sql) && sql.includes(`'${USER_POSITION_UNITLESS_INDEX_NAME}'`);
const isDdl = (sql: string): boolean => /^\s*(CREATE|ALTER|DROP)\b/i.test(sql);
const logger = () => ({ error: vi.fn(), warn: vi.fn(), info: vi.fn() });
const firstError = (log: ReturnType<typeof logger>): string => String(log.error.mock.calls[0]?.[0] ?? '');

/**
 * [#44073] `sys_user_position`: one assignment without a business unit per
 * `(user_id, position, organization_id)`, beside the declared key that takes the
 * unit in.
 *
 * Real SQLite (`node:sqlite`), because the claim is about what a UNIQUE index
 * does with NULLs over real rows. PostgreSQL and MySQL are measured in the
 * `.live-postgres` / `.live-mysql` siblings; how a kernel's schema sync schedules
 * the build is `runtime-indexes-at-schema-sync.test.ts`'s.
 */
describe('sys_user_position: one assignment without a unit per (user_id, position, organization_id)', () => {
    let db: DatabaseSync;
    let exec: IndexExec;

    const DECLARED_INDEX_DDL =
        `CREATE UNIQUE INDEX uniq_declared ON ${USER_POSITION_TABLE} (user_id, position, business_unit_id, organization_id)`;
    const OLD_INDEX_DDL = `CREATE UNIQUE INDEX uniq_old ON ${USER_POSITION_TABLE} (user_id, position, organization_id)`;

    const createTable = (handle: DatabaseSync, ddl: string): void => {
        handle.exec(
            `CREATE TABLE ${USER_POSITION_TABLE} (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, position TEXT NOT NULL, ` +
                'business_unit_id TEXT, organization_id TEXT)',
        );
        handle.exec(ddl);
    };
    const insertInto = (handle: DatabaseSync) => (id: string, unit: string | null, org: string | null = 'org_1', user = 'u1'): boolean => {
        try {
            handle.prepare(`INSERT INTO ${USER_POSITION_TABLE} VALUES (?, ?, 'manager', ?, ?)`).run(id, user, unit, org);
            return true;
        } catch {
            return false;
        }
    };
    let insert: ReturnType<typeof insertInto>;
    const indexDdl = (name: string): string | undefined =>
        (db.prepare("SELECT sql FROM sqlite_master WHERE type = 'index' AND name = ?").get(name) as { sql?: string } | undefined)?.sql;

    beforeEach(() => {
        db = new DatabaseSync(':memory:');
        createTable(db, DECLARED_INDEX_DDL);
        insert = insertInto(db);
        exec = async (sql: string) => (/^\s*SELECT/i.test(sql) ? db.prepare(sql).all() : db.exec(sql));
    });
    afterEach(() => db.close());

    it('without it, the declared key admits two assignments without a unit (the hole this closes)', () => {
        expect(insert('a', null)).toBe(true);
        expect(insert('b', null)).toBe(true);
    });

    it('with it, a second assignment without a unit is refused; units are the declared key\'s', async () => {
        const log = logger();
        expect(await ensureUserPositionUnitlessIndex(exec, log, { client: 'better-sqlite3' })).toEqual({ status: 'created' });
        expect(indexDdl(USER_POSITION_UNITLESS_INDEX_NAME)).toContain(
            '(user_id, position, organization_id) WHERE business_unit_id IS NULL',
        );

        expect(insert('a', null)).toBe(true);
        expect(insert('b', null)).toBe(false);
        // Another organization or person is another key.
        expect(insert('c', null, 'org_2')).toBe(true);
        expect(insert('d', null, 'org_1', 'u2')).toBe(true);
        // One position in two units, beside the one without a unit; one unit twice is refused.
        expect(insert('e1', 'east')).toBe(true);
        expect(insert('s1', 'south')).toBe(true);
        expect(insert('e2', 'east')).toBe(false);
        expect(log.error).not.toHaveBeenCalled();
    });

    it('measured beside the old key: what it now admits names a unit, and nothing else', async () => {
        const old = new DatabaseSync(':memory:');
        try {
            createTable(old, OLD_INDEX_DDL);
            const insertOld = insertInto(old);
            await ensureUserPositionUnitlessIndex(exec, logger(), { client: 'better-sqlite3' });
            const rows: Array<[string, string | null, (string | null)?]> = [
                ['n1', null],
                ['n2', null],
                ['e1', 'east'],
                ['e2', 'east'],
                ['s1', 'south'],
                // No organization: exempt under both, by the NULL key part.
                ['x1', null, null],
                ['x2', null, null],
            ];
            expect(rows.map(([id, unit, org]) => [id, insertOld(id, unit, org), insert(id, unit, org)])).toEqual([
                ['n1', true, true],
                ['n2', false, false],
                ['e1', false, true],
                ['e2', false, false],
                ['s1', false, true],
                ['x1', true, true],
                ['x2', true, true],
            ]);
        } finally {
            old.close();
        }
    });

    it('a standing index is left as it is: a catalog read and no DDL', async () => {
        await ensureUserPositionUnitlessIndex(exec, logger(), { client: 'better-sqlite3' });
        const seen: string[] = [];
        const recording: IndexExec = (sql) => (seen.push(sql), exec(sql));
        expect(await ensureUserPositionUnitlessIndex(recording, logger(), { client: 'better-sqlite3' })).toEqual({ status: 'created' });
        expect(seen.filter(isDdl)).toEqual([]);
        expect(indexDdl('uniq_declared')).toBe(DECLARED_INDEX_DDL);
    });

    it('existing duplicates: refuses, names the keys, touches no row, gives the listing query, and builds once they are settled', async () => {
        insert('a', null);
        insert('b', null);
        insert('c', 'east');
        const log = logger();
        expect((await ensureUserPositionUnitlessIndex(exec, log, { client: 'better-sqlite3' })).status).toBe('conflict');
        expect(indexDdl(USER_POSITION_UNITLESS_INDEX_NAME)).toBeUndefined();
        expect(db.prepare(`SELECT id, business_unit_id AS unit FROM ${USER_POSITION_TABLE} ORDER BY id`).all().map((r) => [r.id, r.unit]))
            .toEqual([['a', null], ['b', null], ['c', 'east']]);
        expect(firstError(log)).toContain('user_id=u1, position=manager, organization_id=org_1 (2 assignments)');
        expect(firstError(log)).toContain('no business unit is guessed');
        expect(firstError(log)).toContain(buildUserPositionUnitlessDuplicateProbeSql());
        expect(firstError(log)).toContain('os migrate duplicates');

        // The administrator gives one of them its unit.
        db.prepare(`UPDATE ${USER_POSITION_TABLE} SET business_unit_id = 'south' WHERE id = 'b'`).run();
        expect(await ensureUserPositionUnitlessIndex(exec, logger(), { client: 'better-sqlite3' })).toEqual({ status: 'created' });
    });

    it('names ten duplicated keys, then how many more', async () => {
        for (let i = 0; i < 12; i++) for (const side of ['a', 'b']) insert(`${side}${i}`, null, 'org_1', `u${i}`);
        const log = logger();
        expect((await ensureUserPositionUnitlessIndex(exec, log, { client: 'better-sqlite3' })).status).toBe('conflict');
        expect(firstError(log).match(/\(2 assignments\)/g)).toHaveLength(10);
        expect(firstError(log)).toContain('; and 2 more');
    });

    it('a kernel without the table, or without a SQL driver, is a silent no-op', async () => {
        db.exec(`DROP TABLE ${USER_POSITION_TABLE}`);
        const log = logger();
        expect(await ensureUserPositionUnitlessIndex(exec, log)).toEqual({ status: 'absent' });
        expect(await ensureUserPositionUnitlessIndex(undefined, log)).toEqual({ status: 'no-driver' });
        expect(log.error).not.toHaveBeenCalled();
        expect(log.warn).not.toHaveBeenCalled();
    });
});

describe('the MySQL-family arms (statement and verdict)', () => {
    const DIGEST = 'CASE WHEN business_unit_id IS NULL THEN unhex(sha2(concat(user_id, 0x1f, position, 0x1f, organization_id), 256)) END';

    /** A server on which the table stands and the index does not; `onDdl` answers each CREATE and ALTER. */
    const server = (version: string, onDdl: (sql: string) => unknown = () => [[]]) => {
        const seen: string[] = [];
        const exec: IndexExec = async (sql) => {
            seen.push(sql);
            if (isGuardPresenceRead(sql)) return [[], []];
            if (/^SELECT VERSION\(\)/.test(sql)) return [[{ version }]];
            if (/information_schema|WHERE 1 = 0/i.test(sql)) return [[{ present: 1 }]];
            if (isDdl(sql)) return onDdl(sql);
            return [[{ duplicate_keys: 1, duplicate_rows: 2 }]];
        };
        return { exec, ddl: () => seen.filter(isDdl) };
    };
    const refusal = (message: string, errno: number, code: string) => Object.assign(new Error(message), { errno, code });
    const ensure = (exec: IndexExec, log = logger()) => ensureUserPositionUnitlessIndex(exec, log, { client: 'mysql2' });

    it("MySQL takes a functional key part over the driver's own digest, NULL for an assignment that names a unit", async () => {
        const { exec, ddl } = server('8.0.46');
        expect(await ensure(exec)).toEqual({ status: 'created' });
        expect(ddl()).toEqual([`CREATE UNIQUE INDEX ${USER_POSITION_UNITLESS_INDEX_NAME} ON ${USER_POSITION_TABLE} ((${DIGEST}))`]);
        expect(ddl()).toEqual([buildUserPositionUnitlessIndexSql('mysql2')]);
    });

    it('MariaDB takes one ALTER: the INVISIBLE carrier, named as driver-sql names a hash shadow, and the key over it', async () => {
        const { exec, ddl } = server('11.8.9-MariaDB');
        expect(await ensure(exec)).toEqual({ status: 'created' });
        expect(USER_POSITION_UNITLESS_SHADOW_COLUMN).toBe(`${USER_POSITION_UNITLESS_INDEX_NAME}__hash`);
        expect(ddl()).toEqual([
            `ALTER TABLE ${USER_POSITION_TABLE} ADD COLUMN ${USER_POSITION_UNITLESS_SHADOW_COLUMN} VARBINARY(32) ` +
                `GENERATED ALWAYS AS (${DIGEST}) VIRTUAL INVISIBLE, ` +
                `ADD UNIQUE KEY ${USER_POSITION_UNITLESS_INDEX_NAME} (${USER_POSITION_UNITLESS_SHADOW_COLUMN})`,
        ]);
    });

    it('a carrier already there is keyed again, and a key already there is the index in place', async () => {
        const { exec, ddl } = server('11.8.9-MariaDB', (sql) => {
            if (sql.includes('ADD COLUMN')) throw refusal("Duplicate column name 'x'", 1060, 'ER_DUP_FIELDNAME');
            throw refusal("Duplicate key name 'x'", 1061, 'ER_DUP_KEYNAME');
        });
        expect(await ensure(exec)).toEqual({ status: 'created' });
        expect(ddl()).toEqual([buildUserPositionUnitlessMariaDbSql(), buildUserPositionUnitlessMariaDbKeySql()]);
    });

    it('existing duplicates are a conflict: reported with the listing query, nothing deleted', async () => {
        const { exec, ddl } = server('8.0.46', () => {
            throw refusal("Duplicate entry 'x' for key", 1062, 'ER_DUP_ENTRY');
        });
        const log = logger();
        expect((await ensure(exec, log)).status).toBe('conflict');
        expect(firstError(log)).toContain(buildUserPositionUnitlessDuplicateProbeSql());
        expect(ddl()).toHaveLength(1);
    });

    /** A server with no form of the index: its CREATE is a syntax error, the old key's plain CREATE is `oldKey`'s. */
    const noForm = (oldKey: () => unknown = () => [[]]) =>
        server('8.0.12', (sql) => {
            if (sql.includes(USER_POSITION_UNITLESS_INDEX_NAME)) {
                throw new Error("You have an error in your SQL syntax; check the manual near '(CASE WHEN'");
            }
            return oldKey();
        });

    it('a server with no form keeps the old three-column key: built where missing, kept where it stands', async () => {
        const built = noForm();
        const log = logger();
        expect(await ensure(built.exec, log)).toMatchObject({ status: 'unsupported', oldKey: 'kept' });
        expect(built.ddl().slice(-1)[0]).toBe(
            `CREATE UNIQUE INDEX ${USER_POSITION_OLD_KEY_INDEX_NAME} ON ${USER_POSITION_TABLE} (user_id, position, organization_id)`,
        );
        expect(firstError(log)).toContain('refuses one person the same position in a second business unit');

        const standing = noForm(() => {
            throw refusal(`Duplicate key name '${USER_POSITION_OLD_KEY_INDEX_NAME}'`, 1061, 'ER_DUP_KEYNAME');
        });
        expect(await ensure(standing.exec)).toMatchObject({ status: 'unsupported', oldKey: 'kept' });
        expect(buildUserPositionOldKeySql('pg')).toContain('CREATE UNIQUE INDEX IF NOT EXISTS');
    });

    it('an old key that cannot be built either: nothing guards, and the line says so with its own driver text', async () => {
        const { exec } = noForm(() => {
            throw refusal("Duplicate entry 'u1-manager-org_1' for key", 1062, 'ER_DUP_ENTRY');
        });
        const log = logger();
        const result = await ensure(exec, log);
        expect(result).toMatchObject({ status: 'unsupported', oldKey: 'failed' });
        expect(result.oldKeyDetail).toContain('Duplicate entry');
        expect(firstError(log)).toContain('could not be built in its place either');
    });
});

/**
 * [#21418] The two `operatorFacingErrorText()` sites here: a value bound into a
 * refused raw statement reaches neither the returned result nor the `error` line.
 */
describe('[#21418] a bound sentinel reaches no carrier this migration writes', () => {
    const SENTINEL = 'SENTINEL-21418-BOUND-VALUE';

    /** `rawStatementFaultError`'s shape: a composed envelope, the dialect text on a non-enumerable cause. */
    const fault = (diagnostic: string): Error => {
        const err = Object.assign(new Error('The database refused to run a raw statement.'), { code: 'DATABASE_ERROR', status: 500 });
        const cause = Object.assign(new Error(`select '${SENTINEL}' as v - ${diagnostic}`), { code: 'SQLITE_ERROR' });
        Object.defineProperty(err, 'cause', { value: cause, enumerable: false });
        return err;
    };

    it.each([
        ['failed', 'no such column: v'],
        ['unsupported', 'near "WHERE": syntax error'],
    ] as const)('the CREATE refused (%s): the details and the line carry the dialect text, never the bound value', async (status, diagnostic) => {
        const exec: IndexExec = async (sql) => {
            if (sql.startsWith('CREATE')) throw fault(diagnostic);
            return isGuardPresenceRead(sql) ? [] : [{ present: 1 }];
        };
        const log = logger();
        const result = await ensureUserPositionUnitlessIndex(exec, log, { client: 'better-sqlite3' });
        expect(result.status).toBe(status);
        expect(result.detail).toContain(diagnostic);
        if (status === 'unsupported') expect(result.oldKeyDetail).toContain(diagnostic);
        expect(log.error).toHaveBeenCalledTimes(1);
        expect([inspect(result), ...log.error.mock.calls.map((c) => inspect(c, { depth: 8 }))].join('\n')).not.toContain(SENTINEL);
    });

    it('the presence read refused: reported, and the line carries no bound value', async () => {
        const log = logger();
        const result = await ensureUserPositionUnitlessIndex(
            async () => { throw fault('no such column: v'); }, log, { client: 'better-sqlite3' },
        );
        expect(result.status).toBe('failed');
        expect([inspect(result), inspect(log.error.mock.calls, { depth: 8 })].join('\n')).not.toContain(SENTINEL);
    });
});
