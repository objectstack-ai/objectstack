// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#46612] The two overlay indexes on a live MySQL: what SQLite's partial form
 * keeps apart (a draft and its published row) and what it refuses (two active
 * rows of one key), built from both shapes the declared key has there.
 *
 * Needs `OS_TEST_MYSQL_URL`, with the skip and the
 * `OS_EXPECT_LIVE_DIALECT_MATRIX=1` failure of the sibling live suites.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import mysql from 'mysql2/promise';

import { currentLiveMysqlDatabase } from './live-mysql-database.testkit.js';
import {
    buildOverlayDuplicateProbeSql,
    ensureMetadataOverlayIndexes,
    OVERLAY_INDEX_NAMES,
    OVERLAY_TABLE,
} from './overlay-index.js';
import type { IndexExec } from './partial-index-probe.js';

const MYSQL_URL = process.env.OS_TEST_MYSQL_URL;
const DB = currentLiveMysqlDatabase();
const ACTIVE = OVERLAY_INDEX_NAMES.active;
const SHADOW = `${ACTIVE}__hash`;

if (!MYSQL_URL && process.env.OS_EXPECT_LIVE_DIALECT_MATRIX === '1') {
    it('OS_TEST_MYSQL_URL must be set: this runner declared it provisioned a server', () => {
        throw new Error('OS_EXPECT_LIVE_DIALECT_MATRIX=1 without OS_TEST_MYSQL_URL: the overlay indexes would go untested on MySQL.');
    });
}

/** The declared key as `driver-sql` builds it on 8.0.46: on the columns, and as 17.x built it. */
const DECLARED = {
    'the declared key on its columns': `ADD UNIQUE KEY ${ACTIVE} (type, name, package_id, bundle_member)`,
    'the declared key on a hash-shadow column':
        `ADD COLUMN ${SHADOW} VARBINARY(32) GENERATED ALWAYS AS ` +
        `(UNHEX(SHA2(CONCAT(type, 0x1f, name, 0x1f, package_id, 0x1f, bundle_member), 256))) STORED, ` +
        `ADD UNIQUE KEY ${ACTIVE} (${SHADOW})`,
};

describe.skipIf(!MYSQL_URL)('sys_metadata overlay indexes on a LIVE MySQL (#46612)', () => {
    let conn: mysql.Connection;
    let ddl: string[];
    let refused: string[];
    let nextId = 0;

    const exec: IndexExec = async (sql) => {
        if (/^(CREATE|DROP|ALTER)/.test(sql)) ddl.push(sql);
        try {
            return await conn.query(sql);
        } catch (err) {
            refused.push(sql);
            throw err;
        }
    };
    const insert = (state: string, name: string, member: string | null, packageId: string | null = 'app.custom') =>
        conn.query(`INSERT INTO ${OVERLAY_TABLE} (id, type, name, package_id, bundle_member, state) VALUES (?, 'email_template', ?, ?, ?, ?)`, [
            `r${nextId++}`,
            name,
            packageId,
            member,
            state,
        ]);
    const DUPLICATE = expect.objectContaining({ code: 'ER_DUP_ENTRY' });

    beforeAll(async () => {
        conn = await mysql.createConnection(MYSQL_URL!);
        await conn.query(`CREATE DATABASE IF NOT EXISTS \`${DB}\``);
        await conn.query(`USE \`${DB}\``);
    });
    afterAll(async () => {
        await conn?.query(`DROP DATABASE IF EXISTS \`${DB}\``);
        await conn?.end();
    });

    describe.each(Object.entries(DECLARED))('from %s', (_label, declared) => {
        beforeEach(async () => {
            await conn.query(`DROP TABLE IF EXISTS ${OVERLAY_TABLE}`);
            await conn.query(
                `CREATE TABLE ${OVERLAY_TABLE} (id VARCHAR(64) PRIMARY KEY, type VARCHAR(100) NOT NULL, name VARCHAR(255) NOT NULL, ` +
                    `package_id VARCHAR(255), bundle_member VARCHAR(100), state VARCHAR(255) NOT NULL)`,
            );
            await conn.query(`ALTER TABLE ${OVERLAY_TABLE} ${declared}`);
            ddl = [];
            refused = [];
        });

        it('a draft in a second language stands beside its published row, and two equal rows of one state are refused', async () => {
            await insert('active', 'mail', 'zh-CN');
            await expect(insert('draft', 'mail', 'zh-CN'), 'the defect').rejects.toEqual(DUPLICATE);

            const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
            const { active, draft } = await ensureMetadataOverlayIndexes(exec, logger, { client: 'mysql2' });
            expect([active.status, draft.status]).toEqual(['created', 'created']);
            // A statement the server refuses is an `error` line in the boot log.
            expect(refused).toEqual([]);
            expect(logger.error).not.toHaveBeenCalled();
            // The previous key goes in the statement that puts the new one in its place.
            expect(ddl.filter((sql) => sql.includes(`DROP INDEX \`${ACTIVE}\``))).toEqual([
                `ALTER TABLE \`sys_metadata\` DROP INDEX \`${ACTIVE}\`, RENAME INDEX \`${ACTIVE}_probe\` TO \`${ACTIVE}\``,
            ]);
            const [shadow] = await conn.query('SELECT 1 FROM information_schema.columns WHERE table_schema = ? AND column_name = ?', [DB, SHADOW]);
            expect(shadow).toEqual([]);

            await insert('draft', 'mail', 'zh-CN');
            await insert('active', 'mail', 'fr-FR');
            await insert('archived', 'mail', 'zh-CN');
            await insert('archived', 'mail', 'zh-CN');
            for (const state of ['active', 'draft']) {
                await expect(insert(state, 'mail', 'zh-CN'), state).rejects.toEqual(DUPLICATE);
                await insert(state, 'plain', null, null);
                await expect(insert(state, 'plain', null, null), `${state}, no member and no package`).rejects.toEqual(DUPLICATE);
            }
        });

        it('a second boot finds both indexes and issues no DDL', async () => {
            await ensureMetadataOverlayIndexes(exec, undefined, { client: 'mysql2' });
            ddl = [];
            const { active, draft } = await ensureMetadataOverlayIndexes(exec, undefined, { client: 'mysql2' });
            expect([active.status, draft.status]).toEqual(['created', 'created']);
            expect(ddl).toEqual([]);
        });

        it('rows that already repeat keep the previous key in force, and the report lists them', async () => {
            await insert('active', 'plain', null, null);
            await insert('active', 'plain', null, null);
            const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };

            const { active, draft } = await ensureMetadataOverlayIndexes(exec, logger, { client: 'mysql2' });

            expect([active.status, draft.status]).toEqual(['conflict', 'created']);
            expect(String(logger.error.mock.calls[0]![0])).toContain(buildOverlayDuplicateProbeSql('active'));
            const [listed] = await conn.query(buildOverlayDuplicateProbeSql('active'));
            expect(listed).toEqual([expect.objectContaining({ name: 'plain', duplicate_rows: 2 })]);
            await insert('active', 'mail', 'zh-CN');
            await expect(insert('active', 'mail', 'zh-CN')).rejects.toEqual(DUPLICATE);
        });
    });
});
