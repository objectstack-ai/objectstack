// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#47290] Which database `os migrate organization-ownership` works on, over
 * stacks as `bootSchemaStack` answers them. What the command does on a real
 * SQLite file and a real server:
 * `schema-migration-lock.declared-datasource-commands.integration.test.ts`.
 */

import { describe, expect, it } from 'vitest';
import { ceremonyDriftOf, ceremonyDriverOf, refuseObjectsKeptElsewhere } from './organization-ownership-database.js';

// Paid while the file loads: a member of the reading's module imports it inside a function.
import '@objectstack/runtime';

type Stack = Parameters<typeof ceremonyDriverOf>[0];

const LOCAL = { name: 'primary', config: { client: 'better-sqlite3', connection: { filename: '/srv/app/local.db' } } };
const SAME_FILE = { name: 'home', config: { client: 'better-sqlite3', connection: { filename: '/srv/app/local.db' } } };
const SERVER = { name: 'home', config: { client: 'pg', connection: { host: 'db.internal', port: 5432, database: 'crm' } } };
const ARCHIVE = { name: 'archive', config: { client: 'pg', connection: { host: 'old.internal', database: 'old' } } };
const TELEMETRY = { name: 'telemetry', config: { client: 'better-sqlite3', connection: { filename: '/srv/app/t.db' } } };

function stackOf(opts: {
  home?: string; drivers?: Record<string, unknown>; planned?: unknown[]; named?: boolean; declared?: boolean;
  telemetry?: boolean; keptIn?: Record<string, unknown>; holder?: unknown; objects?: unknown[]; drift?: unknown[]; driverOf?: (e: any) => unknown;
}): Stack {
  const engine = {
    resolveMappedDatasource: () => opts.home ?? null,
    getDriverByName: (name: string) => opts.drivers?.[name],
    getDriverForObject: (object: string) => {
      if (opts.keptIn && object in opts.keptIn) {
        if (opts.keptIn[object] === null) throw new Error('is not registered');
        return opts.keptIn[object];
      }
      return opts.holder ?? SERVER;
    },
  };
  return {
    driver: LOCAL, dbLabel: '/srv/app/local.db',
    drivers: opts.planned ?? [LOCAL, ...(opts.telemetry ? [TELEMETRY] : []), SERVER],
    telemetryDatabase: opts.telemetry ? '/srv/app/t.db' : null,
    ...(opts.declared ? { declaredDefault: { datasource: 'home', database: 'db.internal:5432/crm', driver: SERVER, localDatabaseNote: '', localObjects: false } } : {}),
    kernel: {
      getService: (name: string) => {
        if (name === 'objectql') return engine;
        if (name === 'operator-named-database' && opts.named) return { url: 'x' };
        throw new Error(`no ${name}`);
      },
    },
    allObjects: () => opts.objects ?? [],
    detectManagedDrift: async () => opts.drift ?? [],
    applyMigrationEntries: async () => ({ applied: [], skipped: [] }),
    driverOf: opts.driverOf ?? (() => null),
  } as unknown as Stack;
}

describe('ceremonyDriverOf', () => {
  it('is the primary where nothing is declared, and where an operator named the database', () => {
    expect(ceremonyDriverOf(stackOf({}))).toBe(LOCAL);
    expect(ceremonyDriverOf(stackOf({ home: 'default' }))).toBe(LOCAL);
    expect(ceremonyDriverOf(stackOf({ home: 'home', named: true }))).toBe(LOCAL);
  });

  it('is the declared server beside a local file, and the bound driver where both open one file', () => {
    expect(ceremonyDriverOf(stackOf({ home: 'home', declared: true, drivers: { home: SERVER } }))).toBe(SERVER);
    expect(ceremonyDriverOf(stackOf({ home: 'home', drivers: { home: SAME_FILE }, planned: [LOCAL, SAME_FILE] }))).toBe(SAME_FILE);
  });

  it('refuses a declared default this run has no SQL connection to, and never answers the local file', () => {
    const refusal = expect.objectContaining({ reason: 'driver-unsupported', message: expect.stringContaining("'home'") });
    expect(() => ceremonyDriverOf(stackOf({ home: 'home', drivers: {} }))).toThrow(refusal);
    // Live, but no driver the boot plans: a MongoDB default.
    expect(() => ceremonyDriverOf(stackOf({ home: 'home', drivers: { home: { name: 'home', config: {} } }, planned: [LOCAL] }))).toThrow(refusal);
  });
});

describe('refuseObjectsKeptElsewhere', () => {
  const inventory = ['sys_job', 'sys_audit_log'];
  /** An operator named the primary, and it holds the objects. */
  const NAMED = { named: true, holder: LOCAL };

  it('passes when every object is in the server or its telemetry sibling, and is silent on the other setups', () => {
    expect(refuseObjectsKeptElsewhere(stackOf({ declared: true, telemetry: true, keptIn: { sys_audit_log: TELEMETRY } }), inventory)).toBeNull();
    expect(refuseObjectsKeptElsewhere(stackOf({ ...NAMED, keptIn: { sys_audit_log: ARCHIVE } }), inventory)).toBeNull();
  });

  it('refuses on every setup an object the ceremony writes through the engine and reads by its own SQL', () => {
    for (const object of ['sys_migration', 'sys_metadata', 'sys_organization']) {
      expect(() => refuseObjectsKeptElsewhere(stackOf({ ...NAMED, keptIn: { [object]: ARCHIVE } }), inventory))
        .toThrow(expect.objectContaining({ reason: 'unreadable-table', table: object }));
    }
  });

  it('refuses the run when an object of the inventory is in the local file, another server, or nowhere it can reach', () => {
    for (const where of [LOCAL, ARCHIVE, null]) {
      expect(() => refuseObjectsKeptElsewhere(stackOf({ declared: true, keptIn: { sys_audit_log: where } }), inventory))
        .toThrow(expect.objectContaining({ reason: 'unreadable-table', table: 'sys_audit_log' }));
    }
  });

  it('names the other objects that are elsewhere, federated ones left out', () => {
    const warning = refuseObjectsKeptElsewhere(stackOf({
      declared: true, keptIn: { crm_old: ARCHIVE, crm_remote: ARCHIVE },
      objects: [{ name: 'crm_deal' }, { name: 'crm_old' }, { name: 'crm_remote', external: { remoteName: 'x' } }],
    }), inventory);
    expect(warning).toContain('crm_old');
    expect(warning).not.toContain('crm_deal');
    expect(warning).not.toContain('crm_remote');
  });
});

describe('ceremonyDriftOf', () => {
  it('gives the drift of the ceremony\'s own databases alone: a table of the same name in another one is not dropped from', async () => {
    const [mine, sibling, local, other] = ['a', 'b', 'c', 'd'].map((column) => ({ table: 'sys_job', op: { type: 'drop_column', column } }));
    const owners = new Map<unknown, unknown>([[mine, SERVER], [sibling, TELEMETRY], [local, LOCAL], [other, ARCHIVE]]);
    const stack = stackOf({ declared: true, telemetry: true, drift: [mine, sibling, local, other], driverOf: (e) => owners.get(e) });
    expect(await ceremonyDriftOf(stack).detectManagedDrift()).toEqual([mine, sibling]);
  });
});
