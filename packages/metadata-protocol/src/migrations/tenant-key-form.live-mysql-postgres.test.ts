// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#46588] The two NULL-safe keys on a database 17.x created, whose organization
 * column still takes NULL, on SQLite and on LIVE PostgreSQL and MySQL.
 *
 * One body on three databases, because the fault was on all three: the guard was
 * lost by a boot that then refused to go on. Each `Boot` below stands for one
 * kernel: `schemaSynced` is the pass before the ownership guard decides, and
 * `ready` is `kernel:ready`, which a refused boot never reaches.
 *
 * The tables and indexes are the ones 17.7.0 created, as each server printed
 * them. Needs `OS_TEST_POSTGRES_URL` / `OS_TEST_MYSQL_URL` for the live arms and
 * reports a named SKIP without one; `OS_EXPECT_LIVE_DIALECT_MATRIX=1` turns a
 * missing URL into a failure. The file name carries `live-mysql` because the
 * temporal-conformance job selects its live files by that substring.
 */

import { DatabaseSync } from 'node:sqlite';
import mysql from 'mysql2/promise';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { currentLiveMysqlDatabase } from './live-mysql-database.testkit.js';
import {
    NOTIFICATION_PREFERENCE_IDENTITY_INDEX_NAME as PREFERENCE_INDEX,
    NOTIFICATION_PREFERENCE_TABLE as PREFERENCE,
    buildNotificationPreferenceIdentityIndexSql,
} from './notification-preference-identity-index.js';
import type { IndexExec } from './partial-index-probe.js';
import { normalizeRows } from './read-probe.js';
import { collectRuntimeIndexPreflight } from './runtime-index-preflight.js';
import {
    createRuntimeIndexesAtSchemaSync,
    isRuntimeIndexHeldBack,
    readRuntimeIndexForm,
    readRuntimeIndexStanding,
} from './runtime-indexes-at-schema-sync.js';
import {
    SYS_SETTING_IDENTITY_INDEX_NAME as SETTING_INDEX,
    SYS_SETTING_TABLE as SETTING,
    buildSysSettingIdentityIndexSql,
} from './sys-setting-identity-index.js';
import { readTenantKeyForm } from './tenant-key-form.js';

const PG_URL = process.env.OS_TEST_POSTGRES_URL;
const MYSQL_URL = process.env.OS_TEST_MYSQL_URL;

if (process.env.OS_EXPECT_LIVE_DIALECT_MATRIX === '1' && (!PG_URL || !MYSQL_URL)) {
    describe('tenant key form: live dialects', () => {
        it('OS_TEST_POSTGRES_URL and OS_TEST_MYSQL_URL must both be set on a runner that declared them provisioned', () => {
            throw new Error('OS_EXPECT_LIVE_DIALECT_MATRIX=1 without both live URLs: a live cell would have been skipped.');
        });
    });
}

interface Database {
    exec: IndexExec;
    close: () => Promise<void>;
}

interface Dialect {
    name: string;
    client: string;
    skip: boolean;
    open: () => Promise<Database>;
    /** 17.x's indexes, and a statement that reads back every definition on the two tables. */
    indexes: readonly string[];
    definitionsSql: string;
    notNull: (table: string) => readonly string[];
}

const COLUMNS = {
    [SETTING]: 'organization_id varchar(255) NULL, namespace varchar(64), "key" varchar(128), scope varchar(255), user_id varchar(255)',
    [PREFERENCE]: 'organization_id varchar(255) NULL, user_id varchar(255), topic varchar(200), channel varchar(64)',
};
const TABLES = [SETTING, PREFERENCE] as const;

const folded = [
    `CREATE UNIQUE INDEX ${SETTING_INDEX} ON sys_setting (COALESCE(organization_id, '__global__'), namespace, key, scope, COALESCE(user_id, ''))`,
    `CREATE UNIQUE INDEX ${PREFERENCE_INDEX} ON sys_notification_preference (COALESCE(organization_id, '__global__'), user_id, topic, channel)`,
];
const mysqlShadow = (table: string, index: string, column: string, digest: string) => [
    `ALTER TABLE ${table} ADD COLUMN \`${column}\` varbinary(32) GENERATED ALWAYS AS (unhex(sha2(concat(${digest}),256))) STORED`,
    `ALTER TABLE ${table} ADD UNIQUE KEY ${index} (\`${column}\`)`,
];

const DIALECTS: Dialect[] = [
    {
        name: 'SQLite',
        client: 'better-sqlite3',
        skip: false,
        open: async () => {
            const db = new DatabaseSync(':memory:');
            return {
                exec: async (sql) => (/^\s*SELECT/i.test(sql) ? db.prepare(sql).all() : (db.exec(sql), [])),
                close: async () => db.close(),
            };
        },
        indexes: folded,
        definitionsSql: `SELECT name, sql AS definition FROM sqlite_master WHERE tbl_name IN ('${TABLES.join("', '")}') ORDER BY name`,
        // SQLite has no ALTER for it: the table is rebuilt, as the ceremony does.
        notNull: (table) => [
            `DROP TABLE ${table}`,
            `CREATE TABLE ${table} (id varchar(64) PRIMARY KEY, ${COLUMNS[table as typeof SETTING].replace('varchar(255) NULL', 'varchar(255) NOT NULL')})`,
        ],
    },
    {
        name: 'LIVE PostgreSQL',
        client: 'pg',
        skip: !PG_URL,
        open: async () => {
            const schema = currentLiveMysqlDatabase();
            const client = new pg.Client({ connectionString: PG_URL });
            await client.connect();
            await client.query(`CREATE SCHEMA IF NOT EXISTS "${schema}"`);
            await client.query(`SET search_path TO "${schema}"`);
            return {
                exec: (sql) => client.query(sql),
                close: async () => {
                    await client.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
                    await client.end();
                },
            };
        },
        indexes: folded,
        definitionsSql:
            `SELECT indexname AS name, indexdef AS definition FROM pg_indexes WHERE schemaname = current_schema() ` +
            `AND tablename IN ('${TABLES.join("', '")}') ORDER BY indexname`,
        notNull: (table) => [`ALTER TABLE ${table} ALTER COLUMN organization_id SET NOT NULL`],
    },
    {
        name: 'LIVE MySQL',
        client: 'mysql2',
        skip: !MYSQL_URL,
        open: async () => {
            const database = currentLiveMysqlDatabase();
            const connection = await mysql.createConnection(MYSQL_URL!);
            await connection.query(`CREATE DATABASE IF NOT EXISTS \`${database}\``);
            await connection.query(`USE \`${database}\``);
            return {
                exec: async (sql) => (await connection.query(sql))[0],
                close: async () => {
                    await connection.query(`DROP DATABASE IF EXISTS \`${database}\``);
                    await connection.end();
                },
            };
        },
        indexes: [
            ...mysqlShadow(
                SETTING,
                SETTING_INDEX,
                'uniq_sys_setting_organization_id_namespace_key_sc_796b3cb8__hash',
                "coalesce(`organization_id`,'__global__'),0x1f,`namespace`,0x1f,`key`,0x1f,`scope`,0x1f,`user_id`",
            ),
            ...mysqlShadow(
                PREFERENCE,
                PREFERENCE_INDEX,
                'uniq_sys_notification_preference_a22d7d27__hash',
                "coalesce(`organization_id`,'__global__'),0x1f,`user_id`,0x1f,`topic`,0x1f,`channel`",
            ),
        ],
        definitionsSql:
            `SELECT table_name AS name, index_name AS index_name, column_name AS column_name, expression AS definition ` +
            `FROM information_schema.statistics WHERE table_schema = DATABASE() ` +
            `AND table_name IN ('${TABLES.join("', '")}') ORDER BY table_name, index_name, seq_in_index`,
        notNull: (table) => [`ALTER TABLE ${table} MODIFY COLUMN organization_id varchar(255) NOT NULL`],
    },
];

for (const dialect of DIALECTS) {
    describe.skipIf(dialect.skip)(`the NULL-safe keys on a 17.x database: ${dialect.name}`, () => {
        let db: Database;

        const run = async (statements: readonly string[]) => {
            for (const sql of statements) await db.exec(sql);
        };
        const definitions = async () => normalizeRows(await db.exec(dialect.definitionsSql));
        const key = dialect.client === 'mysql2' ? '`key`' : '"key"';
        let ids = 0;
        const insert = async (table: string, columns: string, values: string): Promise<'admitted' | 'refused'> => {
            try {
                await db.exec(`INSERT INTO ${table} (id, ${columns}) VALUES ('r${++ids}', ${values})`);
                return 'admitted';
            } catch {
                return 'refused';
            }
        };
        const setting = (org: string | null, user: string | null) =>
            insert(SETTING, `organization_id, namespace, ${key}, scope, user_id`, `${sql(org)}, 'ui', 'theme', 'user', ${sql(user)}`);
        const preference = (org: string | null, user: string | null) =>
            insert(PREFERENCE, 'organization_id, user_id, topic, channel', `${sql(org)}, ${sql(user)}, 't', 'email'`);
        const sql = (value: string | null) => (value === null ? 'NULL' : `'${value}'`);
        const rows = async (table: string) => Number(normalizeRows(await db.exec(`SELECT COUNT(*) AS n FROM ${table}`))[0]!.n);

        const engine = (certified?: boolean) => ({
            getDriverForObject: () => ({ schemaDdlDeferred: false, config: { client: dialect.client }, execute: db.exec }),
            ...(certified === undefined ? {} : { isOrganizationOwnershipCertified: async () => certified }),
        });
        const boot = (certified?: boolean) => {
            const error = vi.fn();
            const pass = createRuntimeIndexesAtSchemaSync(engine(certified), { info: vi.fn(), warn: vi.fn(), error });
            const two = async (opts?: { bootWentOn: boolean }) => {
                const outcomes = await pass(opts);
                return TABLES.map((table) => outcomes[table]);
            };
            return { schemaSynced: () => two(), ready: () => two({ bootWentOn: true }), error };
        };
        const errors = (error: ReturnType<typeof vi.fn>) => error.mock.calls.map((call) => String(call[0])).join('\n');

        /** What a refused boot of 18.0 left behind: the plain-organization key, under the same names. */
        const loseTheGuard = async () => {
            for (const [table, index] of [[SETTING, SETTING_INDEX], [PREFERENCE, PREFERENCE_INDEX]] as const) {
                await db.exec(`DROP INDEX ${index}${dialect.client === 'mysql2' ? ` ON ${table}` : ''}`);
            }
            await db.exec(buildSysSettingIdentityIndexSql(SETTING_INDEX, dialect.client));
            await db.exec(buildNotificationPreferenceIdentityIndexSql(PREFERENCE_INDEX, dialect.client));
        };

        beforeAll(async () => {
            db = await dialect.open();
        });
        afterAll(async () => {
            await db?.close();
        });
        beforeEach(async () => {
            for (const table of TABLES) {
                await db.exec(`DROP TABLE IF EXISTS ${table}`);
                const columns = dialect.client === 'mysql2' ? COLUMNS[table].replace(/"/g, '`') : COLUMNS[table];
                await db.exec(`CREATE TABLE ${table} (id varchar(64) PRIMARY KEY, ${columns})`);
            }
            await run(dialect.indexes);
        });

        it('a boot that is refused after its schema sync leaves both indexes as they were', async () => {
            const before = await definitions();
            const { schemaSynced, error } = boot(false);
            const outcomes = [await schemaSynced(), await schemaSynced()];

            expect(await definitions()).toEqual(before);
            expect(error).not.toHaveBeenCalled();
            // PostgreSQL and SQLite: 17.x's sys_setting key IS the folded one, so there it stands.
            const first = dialect.client === 'mysql2' ? 'held-back' : 'created';
            expect(outcomes).toEqual([[first, 'held-back'], [first, 'held-back']]);

            expect([await setting(null, 'u1'), await setting(null, 'u1')]).toEqual(['admitted', 'refused']);
            expect([await preference(null, 'u1'), await preference(null, 'u1')]).toEqual(['admitted', 'refused']);
        });

        it('an engine that cannot say whether the database is certified is held back too', async () => {
            const before = await definitions();
            expect((await boot().schemaSynced())[1]).toBe('held-back');
            expect(await definitions()).toEqual(before);
        });

        it.each([
            ['a boot that went on', false, true],
            ['a certified database', true, false],
        ])('%s builds the key, and it refuses what the old one refused and a second global default', async (_name, certified, wentOn) => {
            const { schemaSynced, ready, error } = boot(certified);
            await schemaSynced();
            if (wentOn) expect(await ready()).toEqual(['created', 'created']);
            expect(errors(error)).toBe('');

            for (const write of [setting, preference]) {
                expect([await write(null, 'u1'), await write(null, 'u1')]).toEqual(['admitted', 'refused']);
                expect([await write(null, null), await write(null, null)]).toEqual(['admitted', 'refused']);
                expect([await write('org1', null), await write('org1', null), await write('org2', null)]).toEqual(['admitted', 'refused', 'admitted']);
            }
            for (const table of TABLES) {
                expect(await readRuntimeIndexStanding(db.exec, table, dialect.client), table).toEqual({ verdict: 'stands' });
            }
            // A later pass of the same kernel is no longer one that may be refused.
            expect(await schemaSynced()).not.toContain('held-back');
            const built = await definitions();
            expect(await boot(certified).ready()).toEqual(['created', 'created']);
            expect(await definitions()).toEqual(built);
        });

        it('a pass after the boot went on holds nothing back, and rebuilds an index a table rebuild lost', async () => {
            const { schemaSynced, ready } = boot(false);
            await schemaSynced();
            await ready();
            const built = await definitions();
            if (dialect.client === 'mysql2') {
                // A table rebuild loses no index there, so a kernel builds each one once.
                expect(await schemaSynced()).toEqual(['built-earlier', 'built-earlier']);
                return;
            }
            for (const index of [SETTING_INDEX, PREFERENCE_INDEX]) await db.exec(`DROP INDEX ${index}`);
            expect(await schemaSynced()).toEqual(['created', 'created']);
            expect(await definitions()).toEqual(built);
        });

        it('a database that lost its guard to a refused boot gets it back from the next boot that goes on', async () => {
            await loseTheGuard();
            for (const table of TABLES) {
                expect(await readRuntimeIndexStanding(db.exec, table, dialect.client), table).toEqual({ verdict: 'missing' });
            }
            const { schemaSynced, ready } = boot(false);
            expect(await schemaSynced()).toEqual(['held-back', 'held-back']);
            expect(await ready()).toEqual(['created', 'created']);
            expect([await setting(null, 'u1'), await setting(null, 'u1')]).toEqual(['admitted', 'refused']);
            expect([await preference(null, 'u1'), await preference(null, 'u1')]).toEqual(['admitted', 'refused']);
        });

        it('rows that repeated meanwhile refuse the key: named with their count, none deleted', async () => {
            await loseTheGuard();
            for (const write of [setting, preference]) expect([await write(null, 'u1'), await write(null, 'u1')]).toEqual(['admitted', 'admitted']);

            const { schemaSynced, ready, error } = boot(false);
            await schemaSynced();
            expect(await ready()).toEqual(['conflict', 'conflict']);
            expect(error).toHaveBeenCalledTimes(2);
            expect(errors(error)).toContain("COALESCE(organization_id, '__global__')");
            expect([await rows(SETTING), await rows(PREFERENCE)]).toEqual([2, 2]);

            const listed = await collectRuntimeIndexPreflight(db.exec, {
                client: dialect.client,
                migrations: ['ensureSysSettingIdentityIndex', 'ensureNotificationPreferenceIdentityIndex'],
            });
            expect(listed.map(({ status, groups }) => [status, groups.map((g) => [g.key.organization_id_key, g.rowCount])])).toEqual([
                ['blocked', [['__global__', 2]]],
                ['blocked', [['__global__', 2]]],
            ]);
            expect(listed[0]!.keyParts[0]).toBe("COALESCE(organization_id, '__global__')");
        });

        it('once the column takes no NULL, the key is the plain one and a pass before the guard builds it', async () => {
            for (const table of TABLES) await run(dialect.notNull(table).map((s) => (dialect.client === 'mysql2' ? s.replace(/"/g, '`') : s)));
            for (const table of TABLES) {
                expect(await readTenantKeyForm(db.exec, table, dialect.client)).toBe('plain');
                expect(await isRuntimeIndexHeldBack(engine(false), db.exec, table, dialect.client)).toBe(false);
                expect(await readRuntimeIndexForm(db.exec, table, dialect.client)).toBeUndefined();
            }
            expect(await boot(false).schemaSynced()).toEqual(['created', 'created']);
            for (const { name, definition } of await definitions()) {
                if (definition) expect(String(definition), String(name)).not.toContain('__global__');
            }
            for (const write of [setting, preference]) {
                expect(await write(null, 'u1')).toBe('refused');
                expect([await write('org1', null), await write('org1', null)]).toEqual(['admitted', 'refused']);
            }
        });

        it('the plan is told: held back while uncertified, folded where the column takes NULL', async () => {
            for (const table of TABLES) {
                expect(await isRuntimeIndexHeldBack(engine(false), db.exec, table, dialect.client)).toBe(true);
                expect(await isRuntimeIndexHeldBack(engine(true), db.exec, table, dialect.client)).toBe(false);
                expect(await readRuntimeIndexForm(db.exec, table, dialect.client)).toMatchObject({
                    index: table === SETTING ? SETTING_INDEX : PREFERENCE_INDEX,
                    rowScope: null,
                    tenantKey: 'folded',
                });
            }
        });
    });
}

describe('a catalog read that fails', () => {
    it('builds nothing and says so: the plain key is never a guess', async () => {
        const statements: string[] = [];
        const error = vi.fn();
        const execute: IndexExec = async (sql) => {
            statements.push(sql);
            if (sql.includes('is_nullable')) throw new Error('connection reset');
            return [{ present: 1 }];
        };
        const engine = { getDriverForObject: () => ({ config: { client: 'mysql2' }, execute }) };
        const outcomes = await createRuntimeIndexesAtSchemaSync(engine, { info: vi.fn(), warn: vi.fn(), error })();
        expect([outcomes[SETTING], outcomes[PREFERENCE]]).toEqual(['failed', 'failed']);
        expect(statements.filter((s) => /sys_setting|sys_notification_preference/.test(s) && /^(CREATE|DROP|ALTER)/.test(s))).toEqual([]);
        expect(String(error.mock.calls[0]![0])).toContain('restart');
    });
});
