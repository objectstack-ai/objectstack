// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * #9434 — the `sys_setting` degradation report's duplicate probe, RUN on a live
 * MySQL.
 *
 * ## Why this file exists rather than one more text pin
 *
 * The defect is invisible on the two dialects the rest of the suite runs on.
 * `key` is non-reserved on PostgreSQL and not a keyword at all on SQLite, so the
 * bare statement is perfectly good SQL there — a SQLite-only test passes with
 * the bug fully present, which is exactly what happened: the sibling suite even
 * EXECUTES the bare probe against a real SQLite and stayed green while MySQL
 * operators were being handed `ERROR 1064`.
 *
 * And the obvious cheap test is worse than none. Asserting that the message
 * "contains a backtick" would pass over any misquoted statement — a backtick in
 * the wrong place, a half-quoted projection, a `GROUP BY` that no longer matches
 * the projection under `ONLY_FULL_GROUP_BY`. Only a server can answer "does this
 * parse", so a server answers it.
 *
 * ## What is proved here, and in which direction
 *
 * Both directions, because one alone is not evidence:
 *
 *   - the MySQL-spelled statement RUNS, and returns the duplicate rows; and
 *   - the bare statement — the one the module printed before this fix — is
 *     REJECTED by the same server in the same session, with `ER_PARSE_ERROR`.
 *
 * Without the second, a server that had somehow accepted the bare form would
 * give a green run that means nothing. It is the card's own measurement, kept
 * live rather than quoted.
 *
 * The end-to-end leg goes further and takes the statement out of the LOG MESSAGE
 * `ensureSysSettingIdentityIndex` actually emits, rather than calling the builder
 * — because what is on trial is the operator's copy-paste, and a builder that is
 * right while the message interpolates the other one is the whole defect.
 *
 * ## The bare CREATE INDEX is proved refused — and MySQL's own one BUILDS (#41873)
 *
 * The SQLite/PostgreSQL `CREATE` is refused by this server whatever the quoting
 * (no `IF NOT EXISTS`, unparenthesized functional key parts), which is why
 * re-quoting it was never the fix. Since #41873 the builder has a MySQL form of
 * its own, and the second `describe` below runs BOTH identity migrations end to
 * end against tables spelled exactly as `driver-sql` builds them here (measured
 * from a showcase boot on 8.0.46: the declared key carried by a hash-shadow
 * column), through the real dialect arm: the index is built, the shadow column
 * is retired, a NULL-`user_id` duplicate is refused, a database already holding
 * duplicates is refused with a query that runs, and a healthy run provokes no
 * statement the server refuses (each one is an `error` line in the driver's
 * log).
 *
 * ## Non-vacuity
 *
 * The suite ASSERTS the server is not running with `ANSI_QUOTES` and IS running
 * with `ONLY_FULL_GROUP_BY` before it asserts anything else — the first because
 * a server with it would parse quotes differently, the second because it is what
 * makes the `GROUP BY`/projection pairing a real constraint rather than a
 * formality. Same vacuous-pass guard as the sibling `#9381` file.
 *
 * ## Provisioning
 *
 * Needs `OS_TEST_MYSQL_URL` (the variable the driver-sql live matrix uses) and
 * reports a named SKIP without one — never a silent pass. A runner that knows it
 * provisioned the server sets `OS_EXPECT_LIVE_DIALECT_MATRIX=1`, which turns a
 * missing URL into a failure so a dropped `env:` line cannot quietly return this
 * seam to no coverage.
 *
 * Everything runs in its OWN database, created on the spot, because
 * `sys_setting` is a fixed platform table name that other live suites also use.
 *
 * That database is DERIVED FROM THIS FILE's path (commit ee09d2119) rather than named by
 * a constant. It used to be the literal `os_metadata_protocol_9434`, which was
 * distinct from the sibling suite's only because two authors happened to type
 * two different strings — and `afterAll` below issues `drop database`, so a
 * third live file copy-pasted from this one that kept the constant would drop
 * the database a running sibling is mid-test in. `currentLiveMysqlDatabase()`
 * takes no argument, so there is nothing for a copy-paste to carry over.
 */

import { describe, expect, it, beforeAll, afterAll, vi } from 'vitest';
import mysql from 'mysql2/promise';

import {
    buildNotificationPreferenceDuplicateProbeSql,
    ensureNotificationPreferenceIdentityIndex,
    NOTIFICATION_PREFERENCE_IDENTITY_INDEX_NAME,
    NOTIFICATION_PREFERENCE_TABLE,
} from './notification-preference-identity-index.js';
import {
    buildSysSettingDuplicateProbeSql,
    buildSysSettingDuplicateProbeSqlMysql,
    buildSysSettingIdentityIndexSql,
    ensureSysSettingIdentityIndex,
    SYS_SETTING_IDENTITY_INDEX_NAME,
    SYS_SETTING_TABLE,
} from './sys-setting-identity-index.js';
import type { IndexExec } from './partial-index-probe.js';
import { readRuntimeIndexStanding } from './runtime-indexes-at-schema-sync.js';
import { currentLiveMysqlDatabase } from './live-mysql-database.testkit.js';

const MYSQL_URL = process.env.OS_TEST_MYSQL_URL;
const EXPECT_LIVE = process.env.OS_EXPECT_LIVE_DIALECT_MATRIX === '1';
const DB = currentLiveMysqlDatabase();

/**
 * The sentence the `unsupported` arm ends with, immediately before the
 * statement. Pinned here so the extraction below cannot silently start reading
 * the wrong half of the message — if the wording moves, this leg goes red rather
 * than running an empty string and passing.
 */
const STATEMENT_LEAD_IN = 'watch for duplicates with this MySQL statement: ';

if (!MYSQL_URL && EXPECT_LIVE) {
    describe('#9434 live MySQL', () => {
        it('OS_TEST_MYSQL_URL must be set — this runner declared it provisioned a server', () => {
            throw new Error(
                'OS_EXPECT_LIVE_DIALECT_MATRIX=1 without OS_TEST_MYSQL_URL: the live MySQL cell for ' +
                    "the sys_setting degradation report would have been skipped, returning #9434 to zero " +
                    'coverage on the only dialect that can exhibit it.',
            );
        });
    });
}

describe.skipIf(!MYSQL_URL)('#9434 the sys_setting duplicate probe on a LIVE MySQL', () => {
    let conn: mysql.Connection;

    beforeAll(async () => {
        const bootstrap = await mysql.createConnection(MYSQL_URL!);
        await bootstrap.query(`CREATE DATABASE IF NOT EXISTS \`${DB}\``);
        await bootstrap.end();

        conn = await mysql.createConnection(`${MYSQL_URL}`);
        await conn.query(`USE \`${DB}\``);
        // The one session SET `SqlDriver` itself performs on a mysql connection.
        await conn.query(`SET time_zone = '+00:00'`);

        // The table as `platform-objects` declares it, in MySQL's own spelling —
        // the fixture has to quote `key` for the same reason the probe does.
        await conn.query(`DROP TABLE IF EXISTS \`${SYS_SETTING_TABLE}\``);
        await conn.query(
            `CREATE TABLE \`${SYS_SETTING_TABLE}\` (` +
                '`id` VARCHAR(64) PRIMARY KEY, `organization_id` VARCHAR(64) NULL, ' +
                '`namespace` VARCHAR(128) NOT NULL, `key` VARCHAR(128) NOT NULL, ' +
                '`scope` VARCHAR(32) NOT NULL, `user_id` VARCHAR(64) NULL, `value` TEXT)',
        );
        // Two tenant-scope rows for ONE (organization, namespace, key) with the
        // NULL `user_id` that makes the declared index void — the exact shape the
        // operator is being asked to go looking for.
        await conn.query(
            `INSERT INTO \`${SYS_SETTING_TABLE}\` ` +
                '(`id`, `organization_id`, `namespace`, `key`, `scope`, `user_id`, `value`) VALUES ' +
                "('d1','org_jia','lifecycle','retention_overrides','tenant',NULL,'\"v1\"')," +
                "('d2','org_jia','lifecycle','retention_overrides','tenant',NULL,'\"v2\"')," +
                "('u1','org_jia','lifecycle','retention_overrides','user','usr_1','\"v3\"')",
        );
    });

    afterAll(async () => {
        if (!conn) return;
        await conn.query(`DROP DATABASE IF EXISTS \`${DB}\``);
        await conn.end();
    });

    it('the server is NOT on ANSI_QUOTES and IS on ONLY_FULL_GROUP_BY — without this the run proves nothing', async () => {
        const [rows] = await conn.query('SELECT @@session.sql_mode AS sql_mode, VERSION() AS version');
        const mode = String((rows as Array<{ sql_mode: string }>)[0]!.sql_mode);
        // Printed so the CI log carries the measurement, not just the verdict.
        // eslint-disable-next-line no-console
        console.log(
            `[#9434] live MySQL ${(rows as Array<{ version: string }>)[0]!.version} sql_mode=${mode}`,
        );
        expect(mode).not.toContain('ANSI_QUOTES');
        expect(mode).toContain('ONLY_FULL_GROUP_BY');
    });

    it('CONTROL: the bare statement this module used to print is REJECTED — ER_PARSE_ERROR', async () => {
        // The card's measurement, kept live. Without this the green above could
        // mean "MySQL accepts both spellings" rather than "the fix was needed".
        await expect(conn.query(buildSysSettingDuplicateProbeSql())).rejects.toMatchObject({
            code: 'ER_PARSE_ERROR',
        });
    });

    it('the MySQL-spelled statement PARSES, and lists exactly the duplicate group', async () => {
        const [rows] = await conn.query(buildSysSettingDuplicateProbeSqlMysql());
        expect(rows).toEqual([
            {
                organization_id: 'org_jia',
                namespace: 'lifecycle',
                key: 'retention_overrides',
                scope: 'tenant',
                user_id_key: '',
                duplicate_rows: 2,
            },
        ]);
    });

    it('END TO END: the statement an operator copies OUT OF THE LOG runs on this server', async () => {
        // What is on trial is the copy-paste, not the builder. A correct builder
        // whose output never reaches the message is the defect itself.
        const messages: string[] = [];
        const logger = { error: (m: string) => messages.push(m), warn: () => {}, info: () => {} };
        // A seam that answers the presence probe and refuses the DDL the way this
        // MySQL does — the module's own `unsupported` classification path.
        const refusing: IndexExec = async (sql: string) => {
            if (/^CREATE UNIQUE INDEX/i.test(sql)) {
                throw new Error("You have an error in your SQL syntax near '(COALESCE'");
            }
            return conn.query(sql) as unknown as Promise<unknown>;
        };

        const result = await ensureSysSettingIdentityIndex(refusing, logger as never);
        expect(result.status).toBe('unsupported');

        const [message] = messages;
        expect(message).toContain(STATEMENT_LEAD_IN);
        const copied = message!.slice(message!.indexOf(STATEMENT_LEAD_IN) + STATEMENT_LEAD_IN.length);
        expect(copied.length).toBeGreaterThan(0);

        // The whole point of the card, measured: paste it, and it runs.
        const [rows] = await conn.query(copied);
        expect((rows as unknown[]).length).toBe(1);
    });

    it('CONTROL: the bare CREATE INDEX is refused whatever the quoting — re-quoting was never the fix (#41873)', async () => {
        // Quoting rescues the SELECT and nothing about the CREATE: MySQL refuses
        // `IF NOT EXISTS` and the unparenthesized functional key parts. The
        // statement MySQL builds is its own form, exercised in the next describe.
        await expect(
            conn.query(buildSysSettingIdentityIndexSql(SYS_SETTING_IDENTITY_INDEX_NAME)),
        ).rejects.toMatchObject({ code: 'ER_PARSE_ERROR' });

        // …and not because of `key`: the same statement with every identifier
        // quoted MySQL's way is refused too. This is what makes "quoting would
        // not change that verdict" a measurement rather than a guess.
        const quoted = buildSysSettingIdentityIndexSql(SYS_SETTING_IDENTITY_INDEX_NAME)
            .replace(/\bkey\b(?=,)/, '`key`')
            .replace(new RegExp(`\\b${SYS_SETTING_TABLE}\\b(?= \\()`), `\`${SYS_SETTING_TABLE}\``);
        await expect(conn.query(quoted)).rejects.toMatchObject({ code: 'ER_PARSE_ERROR' });
    });
});

/**
 * #41873 — both identity indexes BUILD on a live MySQL 8.0.13+, from the
 * physical shape `driver-sql` leaves there, through the dialect arm a boot takes.
 */
describe.skipIf(!MYSQL_URL)('#41873 the NULL-safe identity indexes on a LIVE MySQL 8.0.13+', () => {
    let conn: mysql.Connection;
    /** Every statement the migrations sent, and every one the server refused. */
    const sent: string[] = [];
    const refused: string[] = [];
    const exec: IndexExec = async (sql: string) => {
        sent.push(sql);
        try {
            return (await conn.query(sql)) as unknown;
        } catch (err) {
            refused.push(sql);
            throw err;
        }
    };
    const logger = () => ({ error: vi.fn(), warn: vi.fn(), info: vi.fn() });
    const SETTING_SHADOW = 'uniq_sys_setting_organization_id_namespace_key_sc_796b3cb8__hash';
    const PREFERENCE_SHADOW = 'uniq_sys_notification_preference_a22d7d27__hash';

    const insertSetting = (id: string, org: string, userId: string | null) =>
        conn.query(
            `INSERT INTO \`${SYS_SETTING_TABLE}\` (\`id\`, \`organization_id\`, \`namespace\`, \`key\`, \`scope\`, \`user_id\`) ` +
                `VALUES (?, ?, 'lifecycle', 'retention_overrides', ?, ?)`,
            [id, org, userId === null ? 'tenant' : 'user', userId],
        );
    const indexKey = async (table: string, index: string) => {
        const [rows] = await conn.query(
            'SELECT column_name AS c, expression AS e FROM information_schema.statistics ' +
                'WHERE table_schema = DATABASE() AND table_name = ? AND index_name = ? ORDER BY seq_in_index',
            [table, index],
        );
        return (rows as Array<{ c: string | null; e: string | null }>).map((r) => r.c ?? r.e);
    };
    const hasColumn = async (table: string, column: string) => {
        const [rows] = await conn.query(
            'SELECT 1 FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = ? AND column_name = ?',
            [table, column],
        );
        return (rows as unknown[]).length === 1;
    };

    beforeAll(async () => {
        const bootstrap = await mysql.createConnection(MYSQL_URL!);
        await bootstrap.query(`CREATE DATABASE IF NOT EXISTS \`${DB}\``);
        await bootstrap.end();
        conn = await mysql.createConnection(`${MYSQL_URL}`);
        await conn.query(`USE \`${DB}\``);
        await conn.query(`SET time_zone = '+00:00'`);
        // Both tables as a showcase boot on MySQL 8.0.46 left them (`SHOW CREATE
        // TABLE`, key columns only): too wide for InnoDB to key directly, so
        // `driver-sql` carries each declared UNIQUE on a STORED hash shadow
        // whose digest is NULL whenever user_id is — the void this card fixes.
        await conn.query(`DROP TABLE IF EXISTS \`${SYS_SETTING_TABLE}\`, \`${NOTIFICATION_PREFERENCE_TABLE}\``);
        await conn.query(
            `CREATE TABLE \`${SYS_SETTING_TABLE}\` (\`id\` varchar(255) NOT NULL PRIMARY KEY, ` +
                '`organization_id` varchar(255) NOT NULL, `namespace` varchar(64), `key` varchar(128), ' +
                "`scope` varchar(255) DEFAULT 'tenant', `user_id` varchar(255), " +
                `\`${SETTING_SHADOW}\` varbinary(32) GENERATED ALWAYS AS ` +
                '(unhex(sha2(concat(`organization_id`,0x1f,`namespace`,0x1f,`key`,0x1f,`scope`,0x1f,`user_id`),256))) STORED, ' +
                `UNIQUE KEY \`${SYS_SETTING_IDENTITY_INDEX_NAME}\` (\`${SETTING_SHADOW}\`))`,
        );
        await conn.query(
            `CREATE TABLE \`${NOTIFICATION_PREFERENCE_TABLE}\` (\`id\` varchar(255) NOT NULL PRIMARY KEY, ` +
                "`organization_id` varchar(255) NOT NULL, `user_id` varchar(255), `topic` varchar(200) DEFAULT '*', " +
                "`channel` varchar(64) DEFAULT '*', " +
                `\`${PREFERENCE_SHADOW}\` varbinary(32) GENERATED ALWAYS AS ` +
                '(unhex(sha2(concat(`organization_id`,0x1f,`user_id`,0x1f,`topic`,0x1f,`channel`),256))) STORED, ' +
                `UNIQUE KEY \`${NOTIFICATION_PREFERENCE_IDENTITY_INDEX_NAME}\` (\`${PREFERENCE_SHADOW}\`))`,
        );
    });

    afterAll(async () => {
        if (!conn) return;
        await conn.query(`DROP DATABASE IF EXISTS \`${DB}\``);
        await conn.end();
    });

    it('the server is MySQL 8.0.13 or later — without functional key parts this describe proves nothing', async () => {
        const [rows] = await conn.query('SELECT VERSION() AS version');
        const version = String((rows as Array<{ version: string }>)[0]!.version);
        // eslint-disable-next-line no-console
        console.log(`[#41873] live ${version}`);
        expect(version).not.toMatch(/mariadb/i);
        const [major, minor, patch] = version.split(/[.-]/).map(Number);
        expect(major! * 10_000 + minor! * 100 + patch!).toBeGreaterThanOrEqual(80_013);
    });

    it('BEFORE: the shadow-carried key admits two tenant-scope rows of one key in one organization', async () => {
        await insertSetting('d1', 'org_jia', null);
        await expect(insertSetting('d2', 'org_jia', null)).resolves.toBeDefined();
    });

    it('those duplicates are a CONFLICT: nothing is deleted, the previous key stays, and the printed query runs', async () => {
        const log = logger();
        const result = await ensureSysSettingIdentityIndex(exec, log, { client: 'mysql2' });

        expect(result.status).toBe('conflict');
        const [count] = await conn.query(`SELECT COUNT(*) AS n FROM \`${SYS_SETTING_TABLE}\``);
        expect((count as Array<{ n: number }>)[0]!.n).toBe(2);
        expect(await indexKey(SYS_SETTING_TABLE, SYS_SETTING_IDENTITY_INDEX_NAME)).toEqual([SETTING_SHADOW]);
        expect(await hasColumn(SYS_SETTING_TABLE, SETTING_SHADOW)).toBe(true);

        expect(log.error).toHaveBeenCalledTimes(1);
        const [message] = log.error.mock.calls[0]!;
        expect(message).toContain('(1 duplicated key, held by 2 rows)');
        const lead = 'List them with: ';
        const copied = message.slice(message.indexOf(lead) + lead.length, message.indexOf(' — or run'));
        expect(copied).toBe(buildSysSettingDuplicateProbeSqlMysql());
        const [listed] = await conn.query(copied);
        expect((listed as unknown[]).length).toBe(1);
    });

    it('once resolved, sys_setting BUILDS: the NULL-safe key is enforced and the shadow column is retired', async () => {
        await conn.query(`DELETE FROM \`${SYS_SETTING_TABLE}\` WHERE \`id\` = 'd2'`);
        refused.length = 0;
        const log = logger();
        // [#42938] What `os migrate plan` asks: the shadow-carried key holds the name, not the key.
        expect(await readRuntimeIndexStanding(exec, SYS_SETTING_TABLE, 'mysql2')).toEqual({ verdict: 'missing' });

        const result = await ensureSysSettingIdentityIndex(exec, log, { client: 'mysql2' });

        expect(result.status).toBe('created');
        expect(await readRuntimeIndexStanding(exec, SYS_SETTING_TABLE, 'mysql2')).toEqual({ verdict: 'stands' });
        expect(log.error).not.toHaveBeenCalled();
        // A healthy run sends no statement the server refuses — each one would be
        // an `error` line in the driver's log on every boot.
        expect(refused).toEqual([]);
        const [part] = await indexKey(SYS_SETTING_TABLE, SYS_SETTING_IDENTITY_INDEX_NAME);
        expect(part).toMatch(/coalesce\(`user_id`/i);
        expect(await hasColumn(SYS_SETTING_TABLE, SETTING_SHADOW)).toBe(false);

        // The guarantee, measured on the server: the second tenant-scope row of
        // one key in one organization is refused …
        await expect(insertSetting('d2', 'org_jia', null)).rejects.toMatchObject({ code: 'ER_DUP_ENTRY' });
        // … another organization may hold the key, and the user layer is as before.
        await expect(insertSetting('d3', 'org_yi', null)).resolves.toBeDefined();
        await expect(insertSetting('u1', 'org_jia', 'usr_1')).resolves.toBeDefined();
        await expect(insertSetting('u2', 'org_jia', 'usr_1')).rejects.toMatchObject({ code: 'ER_DUP_ENTRY' });
    });

    it('[#43078] a second run on a built index sends no DDL at all, so a user without that right is refused nothing', async () => {
        sent.length = 0;
        refused.length = 0;
        const result = await ensureSysSettingIdentityIndex(exec, logger(), { client: 'mysql2' });

        expect(result.status).toBe('created');
        expect(refused).toEqual([]);
        expect(sent.length).toBeGreaterThan(0);
        expect(sent.filter((sql) => /^\s*(DROP|CREATE|ALTER)/i.test(sql))).toEqual([]);
    });

    it('sys_notification_preference BUILDS too: two admin-global defaults for one key are refused', async () => {
        refused.length = 0;
        const log = logger();

        const result = await ensureNotificationPreferenceIdentityIndex(exec, log, { client: 'mysql2' });

        expect(result.status).toBe('created');
        expect(log.error).not.toHaveBeenCalled();
        expect(refused).toEqual([]);
        expect(await hasColumn(NOTIFICATION_PREFERENCE_TABLE, PREFERENCE_SHADOW)).toBe(false);
        const insert = (id: string, org: string) =>
            conn.query(
                `INSERT INTO \`${NOTIFICATION_PREFERENCE_TABLE}\` (\`id\`, \`organization_id\`, \`user_id\`, \`topic\`, \`channel\`) ` +
                    "VALUES (?, ?, NULL, 'approval', 'email')",
                [id, org],
            );
        await insert('g1', 'org_jia');
        await expect(insert('g2', 'org_jia')).rejects.toMatchObject({ code: 'ER_DUP_ENTRY' });
        await expect(insert('g3', 'org_yi')).resolves.toBeDefined();
        // [#43078] And its second run sends no DDL either.
        sent.length = 0;
        const again = await ensureNotificationPreferenceIdentityIndex(exec, logger(), { client: 'mysql2' });
        expect(again.status).toBe('created');
        expect(sent.length).toBeGreaterThan(0);
        expect(sent.filter((sql) => /^\s*(DROP|CREATE|ALTER)/i.test(sql))).toEqual([]);
        // Its duplicate listing runs here as written (no reserved identifier).
        await expect(conn.query(buildNotificationPreferenceDuplicateProbeSql())).resolves.toBeDefined();
    });
});
