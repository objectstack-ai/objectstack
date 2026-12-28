// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ACTIVATION_LEDGER_PACKAGELESS_INDEX_NAME, ACTIVATION_LEDGER_TABLE } from './activation-ledger-packageless-index.js';
import { NOTIFICATION_PREFERENCE_IDENTITY_INDEX_NAME, NOTIFICATION_PREFERENCE_TABLE } from './notification-preference-identity-index.js';
import { createRuntimeIndexesAtSchemaSync, readRuntimeIndexObstacle, readRuntimeIndexStanding } from './runtime-indexes-at-schema-sync.js';
import { SYS_SETTING_IDENTITY_INDEX_NAME, SYS_SETTING_TABLE } from './sys-setting-identity-index.js';
import { USER_POSITION_TABLE, USER_POSITION_UNITLESS_INDEX_NAME } from './user-position-unitless-index.js';

/**
 * [#42938] These indexes as a kernel's schema sync builds them, on a real
 * SQLite database (`node:sqlite`) over an engine whose driver serves the tables
 * the way `SqlDriver` does: `execute`, `config.client` and `schemaDdlDeferred`.
 * What each index admits and refuses is pinned in its own suite.
 */
describe('createRuntimeIndexesAtSchemaSync', () => {
    let db: DatabaseSync;
    let statements: string[];

    const INDEXES = [
        SYS_SETTING_IDENTITY_INDEX_NAME,
        NOTIFICATION_PREFERENCE_IDENTITY_INDEX_NAME,
        ACTIVATION_LEDGER_PACKAGELESS_INDEX_NAME,
        USER_POSITION_UNITLESS_INDEX_NAME,
    ];
    const exec = async (sql: string): Promise<unknown> => {
        statements.push(sql);
        if (/^\s*SELECT/i.test(sql)) return db.prepare(sql).all();
        db.exec(sql);
        return [];
    };
    const driver = () => ({ schemaDdlDeferred: false, config: { client: 'better-sqlite3' }, execute: exec });
    const engineOver = (d: unknown) => ({ getDriverForObject: () => d });
    const logger = () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn() });
    const ddl = () => statements.filter((sql) => /^\s*(CREATE|DROP|ALTER)/i.test(sql));
    const definition = (index: string) =>
        (db.prepare("SELECT sql FROM sqlite_master WHERE type = 'index' AND name = ?").get(index) as { sql: string } | undefined)?.sql;

    /** The declared, NULL-distinct unique the schema sync builds before the event. */
    const declared = {
        [SYS_SETTING_TABLE]: `CREATE UNIQUE INDEX ${SYS_SETTING_IDENTITY_INDEX_NAME} ON sys_setting (organization_id, namespace, key, scope, user_id)`,
        [NOTIFICATION_PREFERENCE_TABLE]: `CREATE UNIQUE INDEX ${NOTIFICATION_PREFERENCE_IDENTITY_INDEX_NAME} ON sys_notification_preference (organization_id, user_id, topic, channel)`,
    };
    const createTables = () => {
        db.exec('CREATE TABLE sys_setting (id TEXT PRIMARY KEY, organization_id TEXT NOT NULL, namespace TEXT, key TEXT, scope TEXT, user_id TEXT)');
        db.exec('CREATE TABLE sys_notification_preference (id TEXT PRIMARY KEY, organization_id TEXT NOT NULL, user_id TEXT, topic TEXT, channel TEXT)');
        db.exec('CREATE TABLE sys_metadata_activation (id TEXT PRIMARY KEY, metadata_type TEXT, package_id TEXT, name TEXT)');
        db.exec('CREATE TABLE sys_user_position (id TEXT PRIMARY KEY, user_id TEXT, position TEXT, business_unit_id TEXT, organization_id TEXT)');
        for (const sql of Object.values(declared)) db.exec(sql);
    };
    const tenantSetting = (id: string) =>
        db.prepare("INSERT INTO sys_setting VALUES (?, 'org1', 'mail', 'from', 'tenant', NULL)").run(id);

    beforeEach(() => {
        db = new DatabaseSync(':memory:');
        statements = [];
    });
    afterEach(() => db.close());

    it('builds all of them after a pass, so a second tenant-level row for one setting is refused', async () => {
        createTables();
        const log = logger();
        expect(await createRuntimeIndexesAtSchemaSync(engineOver(driver()), log)()).toEqual({
            [SYS_SETTING_TABLE]: 'created',
            [NOTIFICATION_PREFERENCE_TABLE]: 'created',
            [ACTIVATION_LEDGER_TABLE]: 'created',
            [USER_POSITION_TABLE]: 'created',
        });
        for (const index of INDEXES) expect(definition(index), index).toMatch(/COALESCE\(user_id, ''\)|WHERE (package_id|business_unit_id) IS NULL/);
        tenantSetting('a');
        expect(() => tenantSetting('b')).toThrow(/UNIQUE/);
        expect(log.error).not.toHaveBeenCalled();
        expect(log.warn).not.toHaveBeenCalled();
    });

    it('a pass whose driver holds DDL back builds nothing; the pass after the flush builds them', async () => {
        createTables();
        const d = { ...driver(), schemaDdlDeferred: true };
        const ensure = createRuntimeIndexesAtSchemaSync(engineOver(d), logger());
        expect(new Set(Object.values(await ensure()))).toEqual(new Set(['held-back']));
        expect(statements).toEqual([]);

        d.schemaDdlDeferred = false;
        expect(new Set(Object.values(await ensure()))).toEqual(new Set(['created']));
    });

    it('a later pass, and a later boot, over standing indexes send no DDL', async () => {
        createTables();
        const ensure = createRuntimeIndexesAtSchemaSync(engineOver(driver()), logger());
        await ensure();
        expect(ddl().length).toBeGreaterThan(0);

        statements.length = 0;
        expect(new Set(Object.values(await ensure()))).toEqual(new Set(['created']));
        await createRuntimeIndexesAtSchemaSync(engineOver(driver()), logger())();
        expect(ddl()).toEqual([]);
    });

    it('a pass over standing indexes costs one catalog read for each table, and so does a table an earlier pass found absent', async () => {
        createTables();
        await createRuntimeIndexesAtSchemaSync(engineOver(driver()), logger())();

        // A later boot. On a remote database each statement is a round trip its first visitor waits for.
        const ensure = createRuntimeIndexesAtSchemaSync(engineOver(driver()), logger());
        for (const pass of ['first', 'second']) {
            statements.length = 0;
            expect(new Set(Object.values(await ensure())), pass).toEqual(new Set(['created']));
            expect(statements, pass).toHaveLength(4);
        }

        db.exec(`DROP TABLE ${SYS_SETTING_TABLE}`);
        const without = createRuntimeIndexesAtSchemaSync(engineOver(driver()), logger());
        expect((await without())[SYS_SETTING_TABLE]).toBe('absent');
        statements.length = 0;
        expect((await without())[SYS_SETTING_TABLE]).toBe('absent');
        expect(statements).toHaveLength(4);
    });

    it('a table rebuild that puts the declared index back is tightened again by the next pass', async () => {
        createTables();
        const ensure = createRuntimeIndexesAtSchemaSync(engineOver(driver()), logger());
        await ensure();
        db.exec(`DROP INDEX ${SYS_SETTING_IDENTITY_INDEX_NAME}`);
        db.exec(declared[SYS_SETTING_TABLE]!);

        await ensure();
        expect(definition(SYS_SETTING_IDENTITY_INDEX_NAME)).toContain("COALESCE(user_id, '')");
    });

    it('colliding rows refuse that index alone: reported once, no row touched, the others built', async () => {
        createTables();
        tenantSetting('a');
        tenantSetting('b');
        const log = logger();
        const ensure = createRuntimeIndexesAtSchemaSync(engineOver(driver()), log);

        expect(await ensure()).toEqual({
            [SYS_SETTING_TABLE]: 'conflict',
            [NOTIFICATION_PREFERENCE_TABLE]: 'created',
            [ACTIVATION_LEDGER_TABLE]: 'created',
            [USER_POSITION_TABLE]: 'created',
        });
        expect((await ensure())[SYS_SETTING_TABLE]).toBe('refused-earlier');
        expect(log.error).toHaveBeenCalledTimes(1);
        expect(log.error.mock.calls[0]![0]).toContain('os migrate duplicates');
        expect(db.prepare('SELECT id FROM sys_setting ORDER BY id').all().map((r) => r.id)).toEqual(['a', 'b']);
        expect(definition(SYS_SETTING_IDENTITY_INDEX_NAME)).toBe(declared[SYS_SETTING_TABLE]);
    });

    it('MySQL, where the check itself builds a probe index: one build per kernel', async () => {
        // A server that already holds the functional keys, as `information_schema` answers it.
        const mysql = {
            schemaDdlDeferred: false,
            config: { client: 'mysql2' },
            execute: async (sql: string) => {
                statements.push(sql);
                if (/information_schema/.test(sql)) return [[{ column_name: null, expression: 'x', non_unique: 0 }], []];
                return [[], []];
            },
        };
        const ensure = createRuntimeIndexesAtSchemaSync(engineOver(mysql), logger());
        expect(new Set(Object.values(await ensure()))).toEqual(new Set(['created']));
        statements.length = 0;
        expect(new Set(Object.values(await ensure()))).toEqual(new Set(['built-earlier']));
        expect(statements).toEqual([]);
    });

    it('[#43078, #43198] readRuntimeIndexObstacle: the servers that can build none of them, and no other dialect is asked', async () => {
        const server = (version: string) => async (sql: string) => { statements.push(sql); return [[{ version }], []]; };
        const tables = [SYS_SETTING_TABLE, NOTIFICATION_PREFERENCE_TABLE, ACTIVATION_LEDGER_TABLE, USER_POSITION_TABLE];
        for (const table of tables) {
            for (const [version, named] of [
                ['10.2.44-MariaDB', 'no INVISIBLE columns before 10.3'],
                ['8.0.12', 'MySQL 8.0.12'],
                ['8.0.11-TiDB-v7.5.0', 'TiDB'],
            ] as const) {
                expect(await readRuntimeIndexObstacle(server(version), table, 'mysql2'), `${table} ${version}`).toContain(named);
            }
            for (const version of ['10.3.39-MariaDB', '8.0.13', 'unknown']) {
                expect(await readRuntimeIndexObstacle(server(version), table, 'mysql2'), `${table} ${version}`).toBeUndefined();
            }
        }
        statements.length = 0;
        for (const table of tables) {
            for (const client of ['pg', 'better-sqlite3']) {
                expect(await readRuntimeIndexObstacle(server('10.2.44-MariaDB'), table, client)).toBeUndefined();
            }
        }
        expect(statements).toEqual([]);
    });

    it('no such tables, or no SQL driver: a silent no-op that a later pass retries', async () => {
        const log = logger();
        const ensure = createRuntimeIndexesAtSchemaSync(engineOver(driver()), log);
        expect(new Set(Object.values(await ensure()))).toEqual(new Set(['absent']));
        createTables();
        expect(new Set(Object.values(await ensure()))).toEqual(new Set(['created']));
        expect(new Set(Object.values(await createRuntimeIndexesAtSchemaSync(engineOver(undefined), log)()))).toEqual(new Set(['no-driver']));
        expect(log.error).not.toHaveBeenCalled();
    });

    it('a throw no collaborator is meant to raise is reported once and latched, and the other tables are still built', async () => {
        createTables();
        // The logger is the one collaborator that can throw out of a build.
        tenantSetting('a');
        tenantSetting('b');
        const lines: string[] = [];
        const log = {
            ...logger(),
            error: (message: string) => {
                lines.push(message);
                if (lines.length === 1) throw new Error('log sink closed');
            },
        };
        const ensure = createRuntimeIndexesAtSchemaSync(engineOver(driver()), log);
        expect(await ensure()).toEqual({
            [SYS_SETTING_TABLE]: 'failed',
            [NOTIFICATION_PREFERENCE_TABLE]: 'created',
            [ACTIVATION_LEDGER_TABLE]: 'created',
            [USER_POSITION_TABLE]: 'created',
        });
        expect(lines[1]).toContain('the runtime index build on "sys_setting" stopped');
        expect((await ensure())[SYS_SETTING_TABLE]).toBe('refused-earlier');
        expect(lines).toHaveLength(2);
    });

    it('[#21418] a value bound into a refused raw statement reaches no line and no detail', async () => {
        const SENTINEL = 'SENTINEL-21418-BOUND-VALUE';
        const fault = Object.assign(new Error('The database refused to run a raw statement.'), { code: 'DATABASE_ERROR', status: 500 });
        Object.defineProperty(fault, 'cause', { value: new Error(`select '${SENTINEL}' as v - no such column: v`), enumerable: false });

        // The ensurer's own catch: a driver whose raw-SQL surface cannot even be read.
        const log = logger();
        const unreadable = { get execute(): never { throw fault; } };
        expect(new Set(Object.values(await createRuntimeIndexesAtSchemaSync(engineOver(unreadable), log)()))).toEqual(new Set(['failed']));
        expect(log.error).toHaveBeenCalledTimes(4);
        for (const [message, error] of log.error.mock.calls as Array<[string, Error]>) {
            expect(error.message).toContain('no such column: v');
            expect(`${message} ${error.message}`).not.toContain(SENTINEL);
        }

        // The ledger's own catalog read, with the table there.
        const refusing = async (sql: string) => {
            if (sql.includes("type = 'index'")) throw fault;
            return [{ present: 1 }];
        };
        const standing = await readRuntimeIndexStanding(refusing, ACTIVATION_LEDGER_TABLE, 'better-sqlite3');
        expect(standing.verdict).toBe('unreadable');
        expect(standing.detail).toContain('no such column: v');
        expect(standing.detail).not.toContain(SENTINEL);

        // Whether the organization column takes NULL, which MySQL is asked on its own.
        const refusingForm = async (sql: string) => {
            if (sql.includes('is_nullable')) throw fault;
            return [{ present: 1, version: '8.0.46' }];
        };
        const setting = await readRuntimeIndexStanding(refusingForm, SYS_SETTING_TABLE, 'mysql2');
        expect(setting.verdict).toBe('unreadable');
        expect(setting.detail).toContain('no such column: v');
        expect(setting.detail).not.toContain(SENTINEL);
    });

    it('readRuntimeIndexStanding: the declared index of the same name is `missing`, and an absent table costs no refused statement', async () => {
        for (const table of [SYS_SETTING_TABLE, NOTIFICATION_PREFERENCE_TABLE, ACTIVATION_LEDGER_TABLE, USER_POSITION_TABLE]) {
            expect(await readRuntimeIndexStanding(exec, table, 'better-sqlite3'), table).toEqual({ verdict: 'table-absent' });
        }
        createTables();
        for (const table of [SYS_SETTING_TABLE, NOTIFICATION_PREFERENCE_TABLE, ACTIVATION_LEDGER_TABLE, USER_POSITION_TABLE]) {
            expect(await readRuntimeIndexStanding(exec, table, 'better-sqlite3'), table).toEqual({ verdict: 'missing' });
        }
        await createRuntimeIndexesAtSchemaSync(engineOver(driver()), logger())();
        for (const table of [SYS_SETTING_TABLE, NOTIFICATION_PREFERENCE_TABLE, ACTIVATION_LEDGER_TABLE, USER_POSITION_TABLE]) {
            expect(await readRuntimeIndexStanding(exec, table, 'better-sqlite3'), table).toEqual({ verdict: 'stands' });
        }
        const refusing = async () => { throw new Error('connection reset'); };
        expect(await readRuntimeIndexStanding(refusing, SYS_SETTING_TABLE, 'pg')).toMatchObject({ verdict: 'unreadable', detail: 'connection reset' });
    });
});
