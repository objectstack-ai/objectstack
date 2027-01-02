// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#46638] A start never advises dropping the column of a field added in Studio.
 *
 * The boot syncs the schema before it reads `sys_metadata`, and the SQL driver
 * reported the columns nothing declared from that first pass: each field people
 * had added in Studio was named at every start, with
 * `os migrate apply --allow-destructive` to drop it.
 *
 * Every case is a second boot of the standalone stack over one SQLite file. The
 * first one saved an object extension in the app's paired `.custom` package, as
 * Studio does, and the app then stopped declaring `old_stage`: a real orphan, on
 * the same table.
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { copyFileSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Plugin } from '@objectstack/core';
// Pays the first load of what the stack imports dynamically at module load, not inside a case (`check:test-source-alias`).
import '@objectstack/metadata';
import { SqlDriver } from '@objectstack/driver-sql';
import { PackageServicePlugin } from '@objectstack/service-package';
import { HttpDispatcher } from './http-dispatcher.js';
import { Runtime } from './runtime.js';
import { createStandaloneStack } from './standalone-stack.js';

const CRM = 'com.qa.crm';
const ACCOUNT = 'crm_account';
const ADVICE = '--allow-destructive';
const HOST_HOLD = Symbol.for('objectstack.driverSql.heldDriftReport');
const text = (name: string) => ({ [name]: { name, type: 'text', label: name } });
const artifact = (oldStage: boolean) => ({
  manifest: { id: 'com.qa.bundle', name: 'bundle', version: '1.0.0', type: 'app' },
  packages: [{
    manifest: {
      id: CRM, name: 'crm', namespace: 'crm', version: '1.0.0', type: 'app',
      objects: [{ name: ACCOUNT, label: 'Account', sharingModel: 'private', fields: { ...text('name'), ...(oldStage ? text('old_stage') : {}) } }],
    },
  }],
});

let root: string;
let home: string | undefined;

interface BootOptions {
  oldStage?: boolean;
  hydrate?: boolean;
  /** Runs when the driver is connected, before the first schema sync. */
  onDriver?: (driver: any) => void;
  onReady?: (kernel: any) => Promise<void>;
}

/** One start over this database; the answer is every `[schema-drift]` line it logged. */
async function boot(database: string, options: BootOptions = {}): Promise<string[]> {
  const path = join(root, 'objectstack.json');
  writeFileSync(path, JSON.stringify(artifact(options.oldStage === true)));
  const stack = await createStandaloneStack({
    databaseUrl: `file:${database}`, artifactPath: path, projectRoot: root,
    ...(options.hydrate === false ? { hydrateMetadataFromDb: false } : {}),
  } as Parameters<typeof createStandaloneStack>[0]);
  const kernel: any = new Runtime({ cluster: false }).getKernel();
  for (const plugin of stack.plugins) await kernel.use(plugin);
  await kernel.use(new PackageServicePlugin());
  const lines: string[] = [];
  await kernel.use({
    name: 'qa.driver-tap', version: '1.0.0',
    init: async (ctx) => {
      ctx.hook('objectql:drivers-ready', async () => {
        const driver = [...ctx.getService<{ drivers: Map<string, any> }>('objectql').drivers.values()][0];
        const { logger } = driver;
        driver.logger = {
          ...logger,
          info: () => {},
          error: (...args: unknown[]) => logger.error(...args),
          warn: (line: string) => { if (line.startsWith('[schema-drift]')) lines.push(line); },
        };
        options.onDriver?.(driver);
      });
    },
  } satisfies Plugin);
  try {
    await kernel.bootstrap();
    await options.onReady?.(kernel);
  } finally {
    await kernel.shutdown();
  }
  return lines;
}

/** Add two fields in Studio's way; `code__c` brings an index of its own. */
async function addFields(kernel: any): Promise<void> {
  const dispatcher: any = new HttpDispatcher(kernel, undefined, { enforceProjectMembership: false });
  dispatcher.timedResolveExecutionContext = async () => ({
    userId: 'u_admin', tenantId: 'org_qa', isSystem: true, positions: [], permissions: [], systemPermissions: ['manage_metadata', 'studio.access', 'setup.access'],
  });
  const request = new Request('http://localhost/api/v1/packages', { method: 'POST' });
  const made = await dispatcher.dispatch('POST', `/packages/${CRM}/ensure-customization`, {}, {}, { request }, '/api/v1');
  expect(made.response.status).toBe(201);
  await kernel.getService('protocol').saveMetaItem({
    type: 'object_extension', name: ACCOUNT, packageId: `${CRM}.custom`, mode: 'publish',
    item: { extend: ACCOUNT, fields: { region__c: { type: 'text', label: 'Region' }, code__c: { type: 'text', label: 'Code', unique: true } } },
  });
}

async function execute(path: string, statement: string): Promise<void> {
  const driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: path }, useNullAsDefault: true });
  await driver.execute(statement);
  await driver.disconnect();
}

/** Each of the four findings is said once, as something to keep, and no line names the command. */
function expectAllKept(lines: string[]): void {
  for (const finding of [`${ACCOUNT}.old_stage:`, `${ACCOUNT}.region__c:`, `${ACCOUNT}.code__c:`, 'code__c\' UNIQUE']) {
    expect(lines.filter((line) => line.includes(finding)), finding).toHaveLength(1);
  }
  expect(lines).toHaveLength(4);
  for (const line of lines) {
    expect(line).toContain('Keep it for now: ');
    expect(line).not.toContain(ADVICE);
  }
}

beforeAll(async () => {
  home = process.env.OS_HOME;
  root = mkdtempSync(join(tmpdir(), 'os-46638-'));
  process.env.OS_HOME = join(root, 'home');
  await boot(join(root, 'seed.db'), { oldStage: true, onReady: addFields });
}, 120_000);
afterAll(() => {
  if (home === undefined) delete process.env.OS_HOME;
  else process.env.OS_HOME = home;
  rmSync(root, { recursive: true, force: true });
});

describe('the drift report of a start, over fields added in Studio (#46638)', () => {
  let n = 0;
  const database = (): string => {
    const copy = join(root, `case-${n++}.db`);
    copyFileSync(join(root, 'seed.db'), copy);
    return copy;
  };

  it('says nothing about them or their index, and reports the column nobody declares once, as before', async () => {
    let served: string[] = [];
    const lines = await boot(database(), {
      onReady: async (kernel) => { served = Object.keys(kernel.getService('objectql').registry.getObject(ACCOUNT).fields); },
    });
    expect(served).toEqual(expect.arrayContaining(['region__c', 'code__c']));
    expect(lines).toEqual([
      `[schema-drift] ${ACCOUNT}.old_stage: column exists in the database but not in metadata (orphaned) — "os migrate apply ${ADVICE}" to drop it.`,
    ]);
  }, 60_000);

  it('the saved changes cannot be read: every finding is something to keep, and no drop is advised', async () => {
    expectAllKept(await boot(database(), {
      onDriver: (driver) => {
        const find = driver.find.bind(driver);
        driver.find = async (object: string, ...rest: unknown[]) => {
          if (object === 'sys_metadata') throw new Error('disk I/O error');
          return find(object, ...rest);
        };
      },
    }));
  }, 60_000);

  it('the one saved row that adds the fields is damaged: no drop is advised', async () => {
    const path = database();
    await execute(path, "UPDATE sys_metadata SET metadata = '{broken' WHERE type = 'object_extension'");
    expectAllKept(await boot(path));
  }, 60_000);

  it('the saved row declares a field of a type that does not exist, and is not registered: no drop is advised (#47834)', async () => {
    const path = database();
    await execute(path, `UPDATE sys_metadata SET metadata = replace(metadata, '"type":"text"', '"type":"no_such_type"') WHERE type = 'object_extension'`);
    expectAllKept(await boot(path));
  }, 60_000);

  it('an earlier release saved a field in a whole object row, which no longer takes effect: its column is something to keep (#47834)', async () => {
    const path = database();
    await execute(path, `ALTER TABLE ${ACCOUNT} ADD COLUMN zone__c text`);
    await execute(path, `INSERT INTO sys_metadata (id, type, name, state, version, created_at, updated_at, metadata) VALUES ('old', 'object', '${ACCOUNT}',
      'active', 1, '2026-01-01', '2026-01-01', '${JSON.stringify({ name: ACCOUNT, label: 'Account', fields: { ...text('name'), ...text('zone__c') } })}')`);
    const zone = (lines: string[]) => lines.filter((line) => line.includes(`${ACCOUNT}.zone__c:`));
    const lines = await boot(path, {
      onReady: async (kernel) => {
        await kernel.getService('protocol').saveMetaItem({
          type: 'object_extension', name: ACCOUNT, packageId: `${CRM}.custom`, mode: 'publish',
          item: { extend: ACCOUNT, fields: { region__c: { type: 'text', label: 'Region' }, code__c: { type: 'text', label: 'Code', unique: true }, zone__c: { type: 'text', label: 'Zone' } } },
        });
      },
    });
    expect(zone(lines)).toEqual([expect.stringContaining('Keep it for now: an earlier release saved fields on this object')]);
    for (const line of lines) expect(line).not.toContain(ADVICE);

    // Saved again where it takes effect, the field is declared, and the real orphan is reported as before.
    const after = await boot(path);
    expect(zone(after)).toEqual([]);
    expect(after).toEqual([expect.stringContaining(`${ACCOUNT}.old_stage: column exists`)]);
    expect(after[0]).toContain(ADVICE);
  }, 60_000);

  it('a run told not to read them advises no drop either', async () => {
    expectAllKept(await boot(database(), { hydrate: false }));
  }, 60_000);

  it('the sync that knows the fields fails on the table: what the first one found is something to keep', async () => {
    expectAllKept(await boot(database(), {
      onDriver: (driver) => {
        const sync = driver.syncSchema.bind(driver);
        driver.syncSchema = async (table: string, schema: any, ...rest: unknown[]) => {
          if (table === ACCOUNT && schema.fields.region__c) throw new Error('database is locked');
          return sync(table, schema, ...rest);
        };
      },
    }));
  }, 60_000);

  it('a host that waits for installed apps gets what is left, from the sync that knows the fields', async () => {
    const slots = globalThis as unknown as Record<symbol, Map<object, Map<string, { entries: Array<{ op: unknown }> }>> | undefined>;
    const hold = slots[HOST_HOLD] = new Map();
    try {
      expect(await boot(database())).toEqual([]);
    } finally {
      delete slots[HOST_HOLD];
    }
    const held = [...hold.values()].flatMap((tables) => tables.get(ACCOUNT)?.entries ?? []);
    expect(held.map((d) => d.op)).toEqual([{ type: 'drop_column', table: ACCOUNT, column: 'old_stage' }]);
  }, 60_000);
});
