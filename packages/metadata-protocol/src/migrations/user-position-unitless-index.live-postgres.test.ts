// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44073] `sys_user_position`'s index over assignments without a business unit,
 * on a LIVE PostgreSQL, the dialect whose answer the SQLite suite cannot give:
 * the partial form is built, it admits what names a unit and refuses what the old
 * `(user_id, position, organization_id)` key refused among the rest, a second boot
 * sends no DDL, and existing duplicates fail the build with no row touched. The
 * schema-sync pass, which asks for the index before the table, answers for its own
 * schema alone.
 *
 * Needs `OS_TEST_POSTGRES_URL` and reports a named SKIP without one;
 * `OS_EXPECT_LIVE_DIALECT_MATRIX=1` turns a missing URL into a failure. Runs in its
 * own schema (`currentLiveMysqlDatabase`, the per-file resolver these files share).
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import pg from 'pg';

import { currentLiveMysqlDatabase } from './live-mysql-database.testkit.js';
import type { IndexExec } from './partial-index-probe.js';
import { createRuntimeIndexesAtSchemaSync } from './runtime-indexes-at-schema-sync.js';
import {
    USER_POSITION_TABLE,
    USER_POSITION_UNITLESS_INDEX_NAME,
    ensureUserPositionUnitlessIndex,
} from './user-position-unitless-index.js';

const PG_URL = process.env.OS_TEST_POSTGRES_URL;

if (process.env.OS_EXPECT_LIVE_DIALECT_MATRIX === '1' && !PG_URL) {
    describe('assignment index without a unit — live PostgreSQL', () => {
        it('OS_TEST_POSTGRES_URL must be set on a runner that declared it provisioned', () => {
            throw new Error('OS_EXPECT_LIVE_DIALECT_MATRIX=1 without OS_TEST_POSTGRES_URL: the live cell would have been skipped.');
        });
    });
}

const quietLogger = () => ({ error: vi.fn(), warn: vi.fn(), info: vi.fn() });
/** The sibling table carrying the key this one replaced. */
const OLD_KEY_TABLE = 'old_key_user_position';

describe.skipIf(!PG_URL)('assignment index without a unit on a LIVE PostgreSQL', () => {
    let client: pg.Client;
    let schema: string;
    const exec: IndexExec = (sql: string) => client.query(sql);
    const insertInto = async (table: string, id: string, unit: string | null): Promise<boolean> => {
        try {
            await client.query(`INSERT INTO ${table} VALUES ($1, 'u1', 'manager', $2, 'org_1')`, [id, unit]);
            return true;
        } catch {
            return false;
        }
    };

    beforeAll(async () => {
        schema = currentLiveMysqlDatabase();
        client = new pg.Client({ connectionString: PG_URL });
        await client.connect();
        await client.query(`CREATE SCHEMA IF NOT EXISTS "${schema}"`);
        await client.query(`SET search_path TO "${schema}"`);
    });
    afterAll(async () => {
        if (!client) return;
        await client.query('SET search_path TO "$user", public');
        await client.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
        await client.end();
    });
    beforeEach(async () => {
        // Each key as knex compiles it on PostgreSQL: a UNIQUE constraint.
        for (const [table, key] of [
            [USER_POSITION_TABLE, 'user_id, position, business_unit_id, organization_id'],
            [OLD_KEY_TABLE, 'user_id, position, organization_id'],
        ]) {
            await client.query(`DROP TABLE IF EXISTS ${table}`);
            await client.query(
                `CREATE TABLE ${table} (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, position TEXT NOT NULL, ` +
                    `business_unit_id TEXT, organization_id TEXT, UNIQUE (${key}))`,
            );
        }
    });

    it('builds the partial index: beside the old key, only what names a unit is newly admitted', async () => {
        const log = quietLogger();
        expect(await ensureUserPositionUnitlessIndex(exec, log, { client: 'pg' })).toEqual({ status: 'created' });
        const { rows } = await client.query<{ indexdef: string }>(
            `SELECT pg_get_indexdef(to_regclass('"${USER_POSITION_UNITLESS_INDEX_NAME}"')) AS indexdef`,
        );
        expect(rows[0]?.indexdef).toContain('WHERE (business_unit_id IS NULL)');

        const answers: unknown[] = [];
        for (const [id, unit] of [['n1', null], ['n2', null], ['e1', 'east'], ['e2', 'east'], ['s1', 'south']] as const) {
            answers.push([id, await insertInto(OLD_KEY_TABLE, id, unit), await insertInto(USER_POSITION_TABLE, id, unit)]);
        }
        expect(answers).toEqual([
            ['n1', true, true], ['n2', false, false], ['e1', false, true], ['e2', false, false], ['s1', false, true],
        ]);

        // A second boot finds it in the catalog and sends no DDL.
        const seen: string[] = [];
        expect(await ensureUserPositionUnitlessIndex((sql) => (seen.push(sql), exec(sql)), log, { client: 'pg' }))
            .toEqual({ status: 'created' });
        expect(seen.filter((sql) => /^\s*(CREATE|ALTER|DROP)\b/i.test(sql))).toEqual([]);
        expect(log.error).not.toHaveBeenCalled();
    });

    it('existing duplicates: a conflict naming the key, no row touched', async () => {
        for (const id of ['a', 'b']) await insertInto(USER_POSITION_TABLE, id, null);
        const log = quietLogger();
        expect((await ensureUserPositionUnitlessIndex(exec, log, { client: 'pg' })).status).toBe('conflict');
        expect((await client.query(`SELECT id FROM ${USER_POSITION_TABLE} ORDER BY id`)).rows).toEqual([{ id: 'a' }, { id: 'b' }]);
        expect(String(log.error.mock.calls[0]?.[0] ?? '')).toContain('organization_id=org_1 (2 assignments)');
    });

    it('the schema-sync pass is not answered by the same index in another schema, and an absent table costs no refused statement', async () => {
        const other = `${schema}_other`;
        const refused: string[] = [];
        const driver = {
            config: { client: 'pg' },
            schemaDdlDeferred: false,
            execute: async (sql: string) => {
                try {
                    return await client.query(sql);
                } catch (err) {
                    refused.push(sql);
                    throw err;
                }
            },
        };
        const engine = { getDriverForObject: () => driver };
        const log = quietLogger();
        const pass = async () => (await createRuntimeIndexesAtSchemaSync(engine, log)())[USER_POSITION_TABLE];
        const indexIn = async (name: string) =>
            (await client.query('SELECT 1 FROM pg_indexes WHERE schemaname = $1 AND indexname = $2', [name, USER_POSITION_UNITLESS_INDEX_NAME])).rowCount;
        await client.query(`CREATE SCHEMA "${other}"`);
        try {
            await client.query(`SET search_path TO "${other}"`);
            await client.query(`CREATE TABLE ${USER_POSITION_TABLE} (LIKE "${schema}".${USER_POSITION_TABLE})`);
            expect(await pass()).toBe('created');
            expect(await indexIn(other)).toBe(1);

            // The other schema has the table and its index; this one has the table alone, then neither.
            await client.query(`SET search_path TO "${schema}"`);
            expect(await indexIn(schema)).toBe(0);
            expect(await pass()).toBe('created');
            expect(await indexIn(schema)).toBe(1);

            await client.query(`DROP TABLE ${USER_POSITION_TABLE}`);
            expect(await pass()).toBe('absent');
            expect(refused).toEqual([]);
            expect(log.error).not.toHaveBeenCalled();
        } finally {
            await client.query(`SET search_path TO "${schema}"`);
            await client.query(`DROP SCHEMA "${other}" CASCADE`);
        }
    });
});
