// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#32460] `collectSchemaSyncIndexes` / `renderSchemaSyncIndexes`: what
 * `os migrate plan` lists of the runtime-owned indexes `os migrate apply` builds
 * beside its DDL, over a real SQLite file reached through the guard's own seam
 * resolution (an engine whose `getDriverForObject` answers a `SqlDriver`).
 *
 * The rule each case pins is the module doc's "When apply builds it": a step
 * only where apply's build would send DDL, and nothing where the guard stands
 * (the build reads the catalog first and sends nothing), where its table is not
 * there, or where apply performs nothing. The full one-shot boot face lives in
 * `schema-migrate.grant-guard.integration.test.ts`.
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import chalk from 'chalk';
import { SqlDriver } from '@objectstack/driver-sql';
// [#10126] Pay the dist-resolved dependency's first transform at module load:
// the module under test reaches it through a dynamic `import()`.
import {
  buildSysSettingIdentityIndexSql,
  buildUserPermissionSetPackagelessIndexSql,
  runtimeIndexProbes,
  USER_PERMISSION_SET_PACKAGELESS_INDEX_NAME,
} from '@objectstack/metadata-protocol';
import {
  collectSchemaSyncIndexes,
  renderSchemaSyncIndexes,
  SCHEMA_SYNC_INDEX_MIGRATIONS,
  describeUnsettledIndexes,
  schemaSyncIndexesAreWork,
  type CollectSchemaSyncIndexesInput,
  type SchemaSyncIndexStep,
} from './schema-sync-indexes.js';

const GRANTS = 'sys_user_permission_set';
const GUARD = USER_PERMISSION_SET_PACKAGELESS_INDEX_NAME;

let dir: string;
let driver: SqlDriver;
let knex: any;

/** The engine surface the guard's seam resolution walks: the driver behind the grant table. */
const engineOf = (d: unknown) => () => ({ getDriverForObject: () => d });

function input(extra: Partial<CollectSchemaSyncIndexesInput> = {}): CollectSchemaSyncIndexesInput {
  return { schemaSync: 'deferred', applyPerformsWork: true, pending: [], engine: engineOf(driver), ...extra };
}

async function createGrantTable(): Promise<void> {
  await knex.raw(
    `CREATE TABLE ${GRANTS} (id TEXT PRIMARY KEY, user_id TEXT, permission_set TEXT, ` +
    'permission_set_package TEXT, organization_id TEXT)',
  );
}

async function grant(id: string, user: string, set: string, org: string): Promise<void> {
  await knex.raw(
    `INSERT INTO ${GRANTS} (id, user_id, permission_set, permission_set_package, organization_id) VALUES (?, ?, ?, NULL, ?)`,
    [id, user, set, org],
  );
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'os-32460-'));
  driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: join(dir, 'plan.db') }, useNullAsDefault: true });
  knex = (driver as any).knex;
});

afterEach(async () => {
  await driver.disconnect();
  try { rmSync(dir, { recursive: true, force: true }); } catch { /* best-effort */ }
});

describe('[#32460] which indexes the plan reads: the ones apply builds', () => {
  it('lists the six schema sync builds, and not the overlay indexes, which it does not', () => {
    expect(SCHEMA_SYNC_INDEX_MIGRATIONS).toEqual([
      'ensureUserPermissionSetPackagelessIndex',
      // [#31699] The connector connection's package-less guard rides the grant's seam.
      'ensureConnectorConnectionPackagelessIndex',
      // [#42938] Those `createRuntimeIndexesAtSchemaSync` builds.
      'ensureSysSettingIdentityIndex',
      'ensureNotificationPreferenceIdentityIndex',
      'ensureActivationLedgerPackagelessIndex',
      // [#44073] The position assignment's, over assignments without a business unit.
      'ensureUserPositionUnitlessIndex',
    ]);
    // Each one is described by the preflight, which every other field is read from.
    const described = runtimeIndexProbes().map((p) => p.migration);
    for (const migration of SCHEMA_SYNC_INDEX_MIGRATIONS) expect(described).toContain(migration);
    // Described, and not built after a schema-sync pass: the plan never lists it.
    expect(described).toContain('ensureMetadataOverlayIndexes');
    expect(SCHEMA_SYNC_INDEX_MIGRATIONS).not.toContain('ensureMetadataOverlayIndexes');
  });
});

describe('[#32460] collectSchemaSyncIndexes: a step only where apply would build', () => {
  it('a table missing the guard: one build step, described from the preflight', async () => {
    await createGrantTable();
    await grant('g1', 'u1', 'sales', 'org1');

    expect(await collectSchemaSyncIndexes(input())).toEqual([{
      migration: 'ensureUserPermissionSetPackagelessIndex',
      table: GRANTS,
      index: GUARD,
      keyParts: ['user_id', 'permission_set', 'organization_id'],
      rowScope: 'permission_set_package IS NULL',
      status: 'build',
    }]);
  });

  it('[#31699] a connection table missing its guard: one build step on it, described from the preflight', async () => {
    await knex.raw(
      'CREATE TABLE sys_connector_connection (id TEXT PRIMARY KEY, organization_id TEXT NOT NULL, ' +
        'connector_name TEXT NOT NULL, connector_package TEXT)',
    );
    expect(await collectSchemaSyncIndexes(input())).toEqual([{
      migration: 'ensureConnectorConnectionPackagelessIndex',
      table: 'sys_connector_connection',
      index: 'uniq_sys_connector_connection_packageless',
      keyParts: ['organization_id', 'connector_name'],
      rowScope: 'connector_package IS NULL',
      status: 'build',
    }]);
  });

  it('the guard already stands: no step, because the build sends no DDL', async () => {
    await createGrantTable();
    await knex.raw(buildUserPermissionSetPackagelessIndexSql('better-sqlite3'));

    expect(await collectSchemaSyncIndexes(input())).toEqual([]);
  });

  it('a table the same apply creates: a build step on it, with no read of the database', async () => {
    const pending = [{ table: GRANTS, kind: 'create_table' as const, columns: ['id', 'user_id'] }];
    // No such table here: had it been read, the preflight would answer `table-absent`.
    expect(await collectSchemaSyncIndexes(input({ pending }))).toEqual([
      expect.objectContaining({ table: GRANTS, index: GUARD, status: 'build', onCreatedTable: true }),
    ]);
  });

  it('no grant table and none created: no step, because the build finds no table', async () => {
    expect(await collectSchemaSyncIndexes(input())).toEqual([]);
  });

  it('colliding package-less grants: a blocked step with the key and row counts', async () => {
    await createGrantTable();
    await grant('g1', 'u1', 'sales', 'org1');
    await grant('g2', 'u1', 'sales', 'org1');
    await grant('g3', 'u1', 'sales', 'org1');
    await grant('g4', 'u2', 'ops', 'org1');
    await grant('g5', 'u2', 'ops', 'org1');
    await grant('g6', 'u3', 'ops', 'org1');

    expect(await collectSchemaSyncIndexes(input())).toEqual([
      expect.objectContaining({ index: GUARD, status: 'blocked', duplicateKeys: 2, duplicateRows: 5 }),
    ]);
  });

  it('a seam that answers nothing: unreadable, never read as "already stands"', async () => {
    const dead = { config: { client: 'better-sqlite3' }, execute: async () => { throw new Error('connection reset'); } };

    // Every owner reads through the one dead seam, so each says so (#31699 added the connection table's).
    expect(await collectSchemaSyncIndexes(input({ engine: engineOf(dead) }))).toEqual([
      expect.objectContaining({ index: GUARD, status: 'unreadable', detail: expect.stringContaining('connection reset') }),
      expect.objectContaining({
        index: 'uniq_sys_connector_connection_packageless',
        status: 'unreadable',
        detail: expect.stringContaining('connection reset'),
      }),
      // [#42938] The rest on their own tables, read through the same seam.
      ...['sys_setting', 'sys_notification_preference', 'sys_metadata_activation', 'sys_user_position'].map((table) =>
        expect.objectContaining({ table, status: 'unreadable', detail: expect.stringContaining('connection reset') })),
    ]);
  });

  it('nothing to apply, or a boot whose apply announces no pass: no step, whatever the database holds', async () => {
    await createGrantTable();
    expect((await collectSchemaSyncIndexes(input()))).toHaveLength(1);

    // Apply returns before its flush: it builds nothing.
    expect(await collectSchemaSyncIndexes(input({ applyPerformsWork: false }))).toEqual([]);
    // A skip-sync boot's flush announces no pass: its primary is left to its serving boot.
    expect(await collectSchemaSyncIndexes(input({ schemaSync: 'skipped' }))).toEqual([]);
  });
});

describe('[#42938] those that are work of their own', () => {
  const alone = (extra: Partial<CollectSchemaSyncIndexesInput> = {}) => input({ applyPerformsWork: false, ...extra });
  const SETTING_INDEX = 'uniq_sys_setting_organization_id_namespace_key_scope_user_id';

  async function createSettingTable(): Promise<void> {
    await knex.raw(
      'CREATE TABLE sys_setting (id TEXT PRIMARY KEY, organization_id TEXT NOT NULL, namespace TEXT, key TEXT, scope TEXT, user_id TEXT)',
    );
    // The declared, NULL-distinct index: it holds the very name the build claims.
    await knex.raw(`CREATE UNIQUE INDEX ${SETTING_INDEX} ON sys_setting (organization_id, namespace, key, scope, user_id)`);
  }

  it('the declared index under the same name is not the index: a build step with nothing else to apply', async () => {
    await createSettingTable();
    const steps = await collectSchemaSyncIndexes(alone());
    expect(steps).toEqual([{
      migration: 'ensureSysSettingIdentityIndex',
      table: 'sys_setting',
      index: SETTING_INDEX,
      keyParts: ['organization_id', 'namespace', 'key', 'scope', "COALESCE(user_id, '')"],
      rowScope: null,
      replacesDeclared: true,
      status: 'build',
    }]);
    expect(schemaSyncIndexesAreWork(steps)).toBe(true);

    await knex.raw(`DROP INDEX ${SETTING_INDEX}`);
    await knex.raw(buildSysSettingIdentityIndexSql(SETTING_INDEX));
    expect(await collectSchemaSyncIndexes(alone())).toEqual([]);
  });

  it('[#46588] over an organization column that takes NULL: no step while a pass holds it back, the folded key once certified', async () => {
    await knex.raw(
      'CREATE TABLE sys_setting (id TEXT PRIMARY KEY, organization_id TEXT, namespace TEXT, key TEXT, scope TEXT, user_id TEXT)',
    );
    await knex.raw(`CREATE UNIQUE INDEX ${SETTING_INDEX} ON sys_setting (organization_id, namespace, key, scope, user_id)`);
    expect(await collectSchemaSyncIndexes(alone())).toEqual([]);

    const engine = () => ({ ...(input().engine() as object), isOrganizationOwnershipCertified: async () => true });
    expect(await collectSchemaSyncIndexes(alone({ engine }))).toEqual([{
      migration: 'ensureSysSettingIdentityIndex',
      table: 'sys_setting',
      index: SETTING_INDEX,
      keyParts: ["COALESCE(organization_id, '__global__')", 'namespace', 'key', 'scope', "COALESCE(user_id, '')"],
      rowScope: null,
      replacesDeclared: true,
      status: 'build',
    }]);
  });

  it('[#44073] an assignment table missing its guard is work of its own: `apply` builds it with nothing else to apply', async () => {
    await knex.raw(
      'CREATE TABLE sys_user_position (id TEXT PRIMARY KEY, user_id TEXT, position TEXT, business_unit_id TEXT, organization_id TEXT)',
    );
    expect(await collectSchemaSyncIndexes(alone())).toEqual([{
      migration: 'ensureUserPositionUnitlessIndex',
      table: 'sys_user_position',
      index: 'uniq_sys_user_position_unitless',
      keyParts: ['user_id', 'position', 'organization_id'],
      rowScope: 'business_unit_id IS NULL',
      status: 'build',
    }]);
  });

  it('with one to build, a missing grant guard is listed too: the same flush builds it', async () => {
    await createSettingTable();
    await createGrantTable();
    expect((await collectSchemaSyncIndexes(alone())).map((s) => s.table)).toEqual([GRANTS, 'sys_setting']);
  });

  it('colliding rows: listed as refused with nothing else to apply, and no work', async () => {
    await createSettingTable();
    for (const id of ['a', 'b']) {
      await knex.raw("INSERT INTO sys_setting VALUES (?, 'org1', 'mail', 'from', 'tenant', NULL)", [id]);
    }
    const steps = await collectSchemaSyncIndexes(alone());
    expect(steps).toEqual([expect.objectContaining({ index: SETTING_INDEX, status: 'blocked', duplicateKeys: 1, duplicateRows: 2 })]);
    expect(schemaSyncIndexesAreWork(steps)).toBe(false);
    expect(describeUnsettledIndexes(steps)).toContain('waits for its rows to be resolved');
  });

  it('[#43078, #43198] a server that can never build any of them: listed as unsupported, no work, also on tables the apply creates', async () => {
    const maria = {
      config: { client: 'mysql2' },
      execute: async (sql: string) => {
        if (sql.includes('VERSION()')) return [[{ version: '10.2.44-MariaDB' }], []];
        // Every table is there; the ledger's and the assignment's indexes stand, and the declared keys hold the other two names.
        if (/information_schema\.tables/i.test(sql)) return [[{ present: 1 }], []];
        return [[{ column_name: 'k', non_unique: 0 }], []];
      },
    };
    const tables = ['sys_setting', 'sys_notification_preference', 'sys_metadata_activation', 'sys_user_position'];
    const unsupported = tables.map((table) =>
      expect.objectContaining({ table, status: 'unsupported', detail: expect.stringContaining('MariaDB') }));

    const steps = await collectSchemaSyncIndexes(alone({ engine: engineOf(maria) }));
    expect(steps).toEqual(unsupported.slice(0, 2));
    expect(schemaSyncIndexesAreWork(steps)).toBe(false);
    expect(describeUnsettledIndexes(steps)).toContain('this server cannot build an index');

    const pending = tables
      .map((table) => ({ kind: 'create_table' as const, table })) as unknown as CollectSchemaSyncIndexesInput['pending'];
    const created = await collectSchemaSyncIndexes(input({ engine: engineOf(maria), pending }));
    expect(created.filter((s) => s.table !== GRANTS && s.table !== 'sys_connector_connection')).toEqual(unsupported);

    // Those two missing as well: said, and still no work.
    const without: typeof maria = {
      ...maria,
      execute: async (sql) => (/information_schema\.statistics/i.test(sql) ? [[], []] : maria.execute(sql)),
    };
    const ledger = (await collectSchemaSyncIndexes(alone({ engine: engineOf(without) })));
    expect(ledger).toEqual(unsupported);
    expect(schemaSyncIndexesAreWork(ledger)).toBe(false);
  });

  it('[#43181] MariaDB 10.3+: the guard beside the declared index, under its own name, replacing nothing, and in sync once it stands', async () => {
    let guardStands = false;
    const maria = {
      config: { client: 'mysql2' },
      execute: async (sql: string) => {
        if (sql.includes('VERSION()')) return [[{ version: '10.11.14-MariaDB' }], []];
        // The ledger's index stands; the declared keys hold their own names, never the guards'.
        if (/information_schema\.statistics/i.test(sql)) return [sql.includes('_userless') && !guardStands ? [] : [{ column_name: 'k', non_unique: 0 }], []];
        if (sql.startsWith('SELECT 1 ')) return [[{ present: 1 }], []];
        return [[], []];
      },
    };
    const guards = [
      { table: 'sys_setting', index: 'uniq_sys_setting_userless', keyParts: ['organization_id', 'namespace', 'key', 'scope'] },
      { table: 'sys_notification_preference', index: 'uniq_sys_notification_preference_userless', keyParts: ['organization_id', 'topic', 'channel'] },
    ].map((guard) => ({ ...guard, rowScope: 'user_id IS NULL', status: 'build' }));

    const onlyGuards = (steps: Awaited<ReturnType<typeof collectSchemaSyncIndexes>>) =>
      steps.filter((s) => s.index.endsWith('_userless')).map(({ migration: _migration, ...step }) => step);
    expect(onlyGuards(await collectSchemaSyncIndexes(alone({ engine: engineOf(maria) })))).toEqual(guards);

    const pending = guards.map(({ table }) => ({ kind: 'create_table' as const, table })) as unknown as CollectSchemaSyncIndexesInput['pending'];
    expect(onlyGuards(await collectSchemaSyncIndexes(input({ engine: engineOf(maria), pending }))))
      .toEqual(guards.map((guard) => ({ ...guard, onCreatedTable: true })));

    guardStands = true;
    expect(await collectSchemaSyncIndexes(alone({ engine: engineOf(maria) }))).toEqual([]);
  });

  it('a database that cannot be read: listed with nothing else to apply, never "in sync"', async () => {
    const dead = { config: { client: 'better-sqlite3' }, execute: async () => { throw new Error('connection reset'); } };
    const steps = await collectSchemaSyncIndexes(alone({ engine: engineOf(dead) }));
    expect(steps.map((s) => [s.table, s.status])).toEqual(
      ['sys_setting', 'sys_notification_preference', 'sys_metadata_activation', 'sys_user_position'].map((table) => [table, 'unreadable']),
    );
    expect(schemaSyncIndexesAreWork(steps)).toBe(false);
    expect(describeUnsettledIndexes(steps)).toContain('could not be read');
    expect(describeUnsettledIndexes([])).toBeUndefined();
  });

  it('a database without these tables: no step, and no statement the database refuses', async () => {
    const refused: string[] = [];
    const watched = {
      config: { client: 'better-sqlite3' },
      execute: async (sql: string) => {
        try {
          return await knex.raw(sql);
        } catch (error) {
          refused.push(sql);
          throw error;
        }
      },
    };
    expect(await collectSchemaSyncIndexes(alone({ engine: engineOf(watched) }))).toEqual([]);
    expect(refused).toEqual([]);
  });

  it('a skip-sync boot announces no pass, so it lists nothing', async () => {
    await createSettingTable();
    expect(await collectSchemaSyncIndexes(alone({ schemaSync: 'skipped' }))).toEqual([]);
  });
});

describe('[#32460] renderSchemaSyncIndexes', () => {
  const base: Omit<SchemaSyncIndexStep, 'status'> = {
    migration: 'ensureUserPermissionSetPackagelessIndex',
    table: GRANTS,
    index: GUARD,
    keyParts: ['user_id', 'permission_set', 'organization_id'],
    rowScope: 'permission_set_package IS NULL',
  };
  const plain = (steps: SchemaSyncIndexStep[]): string[] => {
    const level = chalk.level;
    chalk.level = 0;
    try {
      return renderSchemaSyncIndexes(steps);
    } finally {
      chalk.level = level;
    }
  };

  it('prints nothing when apply builds none', () => {
    expect(plain([])).toEqual([]);
  });

  it('a heading, then one line per index naming the table, the index and its key', () => {
    const lines = plain([{ ...base, status: 'build' }, { ...base, table: 'other_table', status: 'build' }]);
    expect(lines).toHaveLength(4);
    expect(lines[0]!.trim()).not.toBe('');
    expect(lines[1]).toContain(`+ ${GRANTS}.${GUARD}`);
    expect(lines[1]).toContain('(user_id, permission_set, organization_id)');
    expect(lines[1]).toContain('permission_set_package IS NULL');
    expect(lines[2]).toContain(`+ other_table.${GUARD}`);
    expect(lines.at(-1)).toBe('');
  });

  it('[#42938] an index that takes the declared one\'s place says so', () => {
    const [, line] = plain([{ ...base, status: 'build', replacesDeclared: true, onCreatedTable: true }]);
    expect(line).toContain('replacing the declared index of that name, on the table created above');
  });

  it('a blocked index is marked refused and names its counts and the command that lists the rows', () => {
    const [, line] = plain([{ ...base, status: 'blocked', duplicateKeys: 2, duplicateRows: 5 }]);
    expect(line).toContain(`✗ ${GRANTS}.${GUARD}`);
    expect(line).toMatch(/\b2\b.*\b5\b/);
    expect(line).toContain('os migrate duplicates');
  });

  it('[#43078] an index the server cannot build says so, with the reason, and offers no apply', () => {
    const [, line] = plain([{ ...base, status: 'unsupported', detail: 'the server is MariaDB (10.11.14-MariaDB)' }]);
    expect(line).toContain('not built, and no work for apply: the server is MariaDB (10.11.14-MariaDB)');
    expect(line).toContain('The declared index stays');
  });

  it('an unreadable index is marked so and carries its detail', () => {
    const [, line] = plain([{ ...base, status: 'unreadable', detail: 'connection reset' }]);
    expect(line).toContain(`? ${GRANTS}.${GUARD}`);
    expect(line).toContain('connection reset');
  });
});
