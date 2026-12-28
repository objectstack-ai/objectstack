// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44073] `sys_user_position`'s index over assignments without a business unit,
 * on a LIVE MySQL / MariaDB: MySQL (8.0.13+) builds the functional key part over
 * the digest, MariaDB a UNIQUE key over an INVISIBLE generated column carrying it.
 * Either admits what names a unit, refuses a second assignment without one, and is
 * found by a second boot without a statement the server would refuse.
 *
 * Needs `OS_TEST_MYSQL_URL` and reports a named SKIP without one;
 * `OS_EXPECT_LIVE_DIALECT_MATRIX=1` turns a missing URL into a failure. Runs in its
 * own database (`currentLiveMysqlDatabase`).
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import mysql from 'mysql2/promise';

import { currentLiveMysqlDatabase } from './live-mysql-database.testkit.js';
import type { IndexExec } from './partial-index-probe.js';
import { USER_POSITION_TABLE, ensureUserPositionUnitlessIndex } from './user-position-unitless-index.js';

const MYSQL_URL = process.env.OS_TEST_MYSQL_URL;

if (process.env.OS_EXPECT_LIVE_DIALECT_MATRIX === '1' && !MYSQL_URL) {
    describe('assignment index without a unit — live MySQL / MariaDB', () => {
        it('OS_TEST_MYSQL_URL must be set on a runner that declared it provisioned', () => {
            throw new Error('OS_EXPECT_LIVE_DIALECT_MATRIX=1 without OS_TEST_MYSQL_URL: the live cell would have been skipped.');
        });
    });
}

const quietLogger = () => ({ error: vi.fn(), warn: vi.fn(), info: vi.fn() });

describe.skipIf(!MYSQL_URL)('assignment index without a unit on a LIVE MySQL / MariaDB', () => {
    let conn: mysql.Connection;
    let database: string;
    const exec: IndexExec = async (sql: string) => (await conn.query(sql))[0];
    const insert = async (id: string, unit: string | null): Promise<boolean> => {
        try {
            await conn.query(
                `INSERT INTO ${USER_POSITION_TABLE} (id, user_id, position, business_unit_id, organization_id) ` +
                    "VALUES (?, 'u1', 'manager', ?, 'org_1')",
                [id, unit],
            );
            return true;
        } catch {
            return false;
        }
    };

    beforeAll(async () => {
        database = currentLiveMysqlDatabase();
        conn = await mysql.createConnection(MYSQL_URL!);
        await conn.query(`CREATE DATABASE IF NOT EXISTS \`${database}\``);
        await conn.query(`USE \`${database}\``);
    });
    afterAll(async () => {
        if (!conn) return;
        await conn.query(`DROP DATABASE IF EXISTS \`${database}\``);
        await conn.end();
    });
    beforeEach(async () => {
        await conn.query(`DROP TABLE IF EXISTS ${USER_POSITION_TABLE}`);
        await conn.query(
            `CREATE TABLE ${USER_POSITION_TABLE} (id VARCHAR(255) PRIMARY KEY, user_id VARCHAR(255) NOT NULL, ` +
                'position VARCHAR(100) NOT NULL, business_unit_id VARCHAR(255), organization_id VARCHAR(255))',
        );
    });

    it('builds the form of the server: a second assignment without a unit is refused, units are admitted', async () => {
        const log = quietLogger();
        expect(await ensureUserPositionUnitlessIndex(exec, log, { client: 'mysql2' })).toEqual({ status: 'created' });
        expect(await insert('n1', null)).toBe(true);
        expect(await insert('n2', null)).toBe(false);
        expect(await insert('e1', 'east')).toBe(true);
        expect(await insert('s1', 'south')).toBe(true);
        // MariaDB's carrier never reaches `SELECT *` (INVISIBLE).
        const [rows] = await conn.query(`SELECT * FROM ${USER_POSITION_TABLE} LIMIT 1`);
        expect(Object.keys((rows as Array<Record<string, unknown>>)[0] ?? {})).toEqual([
            'id', 'user_id', 'position', 'business_unit_id', 'organization_id',
        ]);

        const seen: string[] = [];
        expect(await ensureUserPositionUnitlessIndex((sql) => (seen.push(sql), exec(sql)), log, { client: 'mysql2' }))
            .toEqual({ status: 'created' });
        expect(seen.filter((sql) => /^\s*(CREATE|ALTER|DROP)\b/i.test(sql))).toEqual([]);
        expect(log.error).not.toHaveBeenCalled();
    });

    it('existing duplicates: a conflict, no row touched', async () => {
        for (const id of ['a', 'b']) expect(await insert(id, null)).toBe(true);
        const log = quietLogger();
        expect((await ensureUserPositionUnitlessIndex(exec, log, { client: 'mysql2' })).status).toBe('conflict');
        const [rows] = await conn.query(`SELECT COUNT(*) AS n FROM ${USER_POSITION_TABLE}`);
        expect(Number((rows as Array<{ n: number }>)[0]?.n)).toBe(2);
        expect(log.error).toHaveBeenCalledTimes(1);
    });
});
