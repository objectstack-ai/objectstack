// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#43181] MariaDB's form of the two NULL-safe identity keys: a second unique
 * key beside the declared one, over the rows with no user. The server is a
 * double answering the catalog the way MariaDB 10.11.14 did; no CI job runs a
 * MariaDB, so the enforcement itself was measured by hand on that version.
 */

import { describe, expect, it, vi } from 'vitest';

import {
    NOTIFICATION_PREFERENCE_IDENTITY_INDEX_NAME,
    NOTIFICATION_PREFERENCE_MARIADB_GUARD,
    NOTIFICATION_PREFERENCE_TABLE,
    buildNotificationPreferenceDuplicateProbeSql,
    ensureNotificationPreferenceIdentityIndex,
} from './notification-preference-identity-index.js';
import {
    buildMariaDbEmptyKeyGuardKeySql,
    buildMariaDbEmptyKeyGuardSql,
    takesMariaDbEmptyKeyGuard,
} from './partial-index-probe.js';
import {
    readRuntimeIndexForm,
    readRuntimeIndexObstacle,
    readRuntimeIndexStanding,
} from './runtime-indexes-at-schema-sync.js';
import {
    SYS_SETTING_IDENTITY_INDEX_NAME,
    SYS_SETTING_MARIADB_GUARD,
    SYS_SETTING_TABLE,
    buildSysSettingDuplicateProbeSqlMysql,
    ensureSysSettingIdentityIndex,
} from './sys-setting-identity-index.js';

const CASES = [
    {
        table: SYS_SETTING_TABLE,
        declared: SYS_SETTING_IDENTITY_INDEX_NAME,
        guard: SYS_SETTING_MARIADB_GUARD,
        ensure: ensureSysSettingIdentityIndex,
        listing: buildSysSettingDuplicateProbeSqlMysql(),
        keyColumns: ['organization_id', 'namespace', 'key', 'scope'],
    },
    {
        table: NOTIFICATION_PREFERENCE_TABLE,
        declared: NOTIFICATION_PREFERENCE_IDENTITY_INDEX_NAME,
        guard: NOTIFICATION_PREFERENCE_MARIADB_GUARD,
        ensure: ensureNotificationPreferenceIdentityIndex,
        listing: buildNotificationPreferenceDuplicateProbeSql(),
        keyColumns: ['organization_id', 'topic', 'channel'],
    },
];

const logger = () => ({ error: vi.fn(), warn: vi.fn(), info: vi.fn() });

interface Server {
    version?: string;
    /** The guard's key and its carrier column, as the catalog lists them. */
    key?: boolean;
    carrier?: boolean;
    duplicates?: { keys: number; rows: number };
    onDdl?: (sql: string, server: Server) => void;
}

/** A MariaDB with the table on it; `seen` is every statement it was sent. */
function mariadb(server: Server = {}) {
    const seen: string[] = [];
    const exec = async (sql: string) => {
        seen.push(sql);
        if (/VERSION\(\)/.test(sql)) return [[{ version: server.version ?? '10.11.14-MariaDB-0ubuntu0.24.04.1' }], []];
        if (/information_schema\.tables/i.test(sql)) return [[{ present: 1 }], []];
        if (/information_schema\.columns/i.test(sql)) return [server.carrier ? [{ 1: 1 }] : [], []];
        if (/information_schema\.statistics/i.test(sql)) return [server.key && /_userless/.test(sql) ? [{ 1: 1 }] : [], []];
        if (/duplicate_keys/.test(sql)) {
            return [[{ duplicate_keys: server.duplicates?.keys ?? 0, duplicate_rows: server.duplicates?.rows ?? null }], []];
        }
        server.onDdl?.(sql, server);
        return [[], []];
    };
    const ddl = () => seen.filter((sql) => /^\s*(CREATE|ALTER|DROP)\b/i.test(sql));
    return { exec, seen, ddl };
}

describe('[#43181] which server takes the guard', () => {
    it.each([
        ['10.11.14-MariaDB', 'mysql2', true],
        ['5.5.5-10.6.12-MariaDB-log', 'mysql', true],
        ['10.3.39-MariaDB', 'mysql2', true],
        ['10.2.44-MariaDB', 'mysql2', false],
        ['8.0.46', 'mysql2', false],
        ['', 'mysql2', false],
        ['10.11.14-MariaDB', 'pg', false],
    ])('%s on %s: %s', async (version, client, expected) => {
        expect(await takesMariaDbEmptyKeyGuard(mariadb({ version }).exec, client)).toBe(expected);
    });
});

describe.each(CASES)('[#43181] $table on MariaDB', ({ table, declared, guard, ensure, listing, keyColumns }) => {
    it('adds one column and one key under a name of its own, and never names the declared index', async () => {
        const server = mariadb();
        const log = logger();
        expect(await ensure(server.exec, log, { client: 'mysql2' })).toEqual({ status: 'created' });

        const quoted = keyColumns.map((c) => `\`${c}\``).join(', 0x1f, ');
        expect(server.ddl()).toEqual([
            `ALTER TABLE \`${table}\` ADD COLUMN \`${guard.indexName}__hash\` VARBINARY(32) GENERATED ALWAYS AS ` +
                `(CASE WHEN \`user_id\` IS NULL THEN UNHEX(SHA2(CONCAT(${quoted}), 256)) END) VIRTUAL INVISIBLE, ` +
                `ADD UNIQUE KEY \`${guard.indexName}\` (\`${guard.indexName}__hash\`)`,
        ]);
        expect(server.seen.join('\n')).not.toContain(declared);
        expect(`${guard.indexName}__hash`.length).toBeLessThanOrEqual(64);
        expect(log.error).not.toHaveBeenCalled();
    });

    it('where it stands, a boot sends no DDL', async () => {
        const server = mariadb({ key: true, carrier: true });
        expect(await ensure(server.exec, logger(), { client: 'mysql2' })).toEqual({ status: 'created' });
        expect(server.ddl()).toEqual([]);
    });

    it('a carrier column left without its key gets the key alone', async () => {
        const server = mariadb({ carrier: true });
        expect(await ensure(server.exec, logger(), { client: 'mysql2' })).toEqual({ status: 'created' });
        expect(server.ddl()).toEqual([buildMariaDbEmptyKeyGuardKeySql(guard)]);
    });

    it('colliding rows: refused before any DDL, reported once with the count and a listing MariaDB can run', async () => {
        const server = mariadb({ duplicates: { keys: 1, rows: 2 } });
        const log = logger();
        expect((await ensure(server.exec, log, { client: 'mysql2' })).status).toBe('conflict');
        expect(server.ddl()).toEqual([]);
        expect(log.error).toHaveBeenCalledTimes(1);
        const message = String(log.error.mock.calls[0]![0]);
        expect(message).toContain(`cannot build '${guard.indexName}'`);
        expect(message).toContain(`(${keyColumns.join(', ')}) WHERE user_id IS NULL (1 duplicated key, held by 2 rows)`);
        expect(message).toContain(`List them with: ${listing} — or run "os migrate duplicates"`);
    });

    it('another process building it in between is not a failure', async () => {
        const log = logger();
        const server = mariadb({
            onDdl: (_sql, s) => {
                s.key = true;
                throw Object.assign(new Error('Duplicate column name'), { code: 'ER_DUP_FIELDNAME', errno: 1060 });
            },
        });
        expect(await ensure(server.exec, log, { client: 'mysql2' })).toEqual({ status: 'created' });
        expect(log.error).not.toHaveBeenCalled();
    });

    it('any other refusal is failed, with the server\'s own words', async () => {
        const log = logger();
        const server = mariadb({ onDdl: () => { throw new Error('ALTER command denied to user'); } });
        const result = await ensure(server.exec, log, { client: 'mysql2' });
        expect(result).toMatchObject({ status: 'failed', detail: expect.stringContaining('ALTER command denied') });
        expect(server.ddl()).toEqual([buildMariaDbEmptyKeyGuardSql(guard)]);
        expect(String(log.error.mock.calls[0]![0])).toContain(`could not build '${guard.indexName}'`);
    });

    it('MariaDB before 10.3 builds nothing and says which version does', async () => {
        const server = mariadb({ version: '10.2.44-MariaDB' });
        const log = logger();
        expect(await ensure(server.exec, log, { client: 'mysql2' })).toMatchObject({
            status: 'unsupported',
            detail: expect.stringContaining('no INVISIBLE columns before 10.3'),
        });
        expect(server.ddl()).toEqual([]);
        expect(String(log.error.mock.calls[0]![0])).toContain('MariaDB 10.3+');
    });

    it('what the migrate commands read: the guard\'s own name and rows, missing then standing, no obstacle', async () => {
        const { exec } = mariadb();
        expect(await readRuntimeIndexForm(exec, table, 'mysql2')).toEqual({
            index: guard.indexName,
            keyParts: keyColumns,
            rowScope: 'user_id IS NULL',
        });
        expect(await readRuntimeIndexObstacle(exec, table, 'mysql2')).toBeUndefined();
        expect(await readRuntimeIndexStanding(exec, table, 'mysql2')).toEqual({ verdict: 'missing' });
        expect(await readRuntimeIndexStanding(mariadb({ key: true }).exec, table, 'mysql2')).toEqual({ verdict: 'stands' });

        expect(await readRuntimeIndexForm(mariadb({ version: '8.0.46' }).exec, table, 'mysql2')).toBeUndefined();
        expect(await readRuntimeIndexForm(mariadb({ version: '10.2.44-MariaDB' }).exec, table, 'mysql2')).toBeUndefined();
        expect(await readRuntimeIndexObstacle(mariadb({ version: '10.2.44-MariaDB' }).exec, table, 'mysql2')).toContain('MariaDB (10.2.44');
    });
});
