// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { DatabaseLoader, ENVIRONMENT_HISTORY_MARK, isPlatformRecordRow, refusePlatformRecordRestore } from './database-loader.js';
import type { MetadataLoader } from './loader-interface.js';
import type { IDataDriver } from '@objectstack/spec/contracts';
import { MetadataManager } from '../metadata-manager.js';
import { MemoryLoader } from './memory-loader.js';
import { MetadataPlugin } from '../plugin.js';
import { PACKAGE_SLOTTED_STORE_TYPES, isBundledStoreType } from '../package-slotted-store.js';
import { DEFAULT_METADATA_TYPE_REGISTRY } from '@objectstack/spec/kernel';
import { FilesystemLoader } from './filesystem-loader.js';
import { JSONSerializer } from '../serializers/json-serializer.js';
// Paid at collection, not inside a case's window: `plugin.ts` imports it lazily (check:test-source-alias).
import '@objectstack/metadata-fs';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// Suppress logger output during tests. Stable object (not a fresh one per
// `createLogger()` call) so the #5108 block can assert on what `list()` says
// when a loader cannot be read — the whole point of that fix is the log line.
const logger = vi.hoisted(() => ({
  info: vi.fn(),
  warn: vi.fn(),
  error: vi.fn(),
  debug: vi.fn(),
}));

vi.mock('@objectstack/core', async (orig) => ({
  // [#7378] Spread the REAL module: MetadataManager now also imports the
  // shared register-contract guard from @objectstack/core, and a mock that
  // names only createLogger breaks on every export the class gains.
  ...((await orig()) as object),
  createLogger: () => logger,
}));

/**
 * In-memory IDataDriver mock for testing DatabaseLoader.
 * Stores records in a Map keyed by table name → id.
 */
function createMockDriver(): IDataDriver {
  const tables = new Map<string, Map<string, Record<string, unknown>>>();

  function getTable(name: string): Map<string, Record<string, unknown>> {
    if (!tables.has(name)) {
      tables.set(name, new Map());
    }
    return tables.get(name)!;
  }

  return {
    name: 'mock',
    version: '1.0.0',
    // An empty advertisement is a legal advertisement: every bit in
    // `DriverCapabilities` is optional, and this mock needs none of the three
    // that survive (#4782). The block used to spell nine — four RETIRED by
    // #4634 (`transactions`/`joins`/`streaming`/`fullTextSearch`, now
    // tombstoned as `never`) and five that were never keys of
    // `DriverCapabilitiesSchema` at all (`aggregations`/`bulkOperations`/
    // `nestedObjects`/`geoQueries`/`changeStreams`). Nothing here read any of
    // them; their only effect was to be copied into the next mock. Capability
    // is METHOD presence, not a boolean — do not re-add bits here.
    supports: {},

    connect: vi.fn().mockResolvedValue(undefined),
    disconnect: vi.fn().mockResolvedValue(undefined),
    checkHealth: vi.fn().mockResolvedValue(true),

    execute: vi.fn().mockResolvedValue(undefined),

    find: vi.fn().mockImplementation((tableName: string, query: any) => {
      const table = getTable(tableName);
      const where = query?.where ?? {};
      const fields = query?.fields as string[] | undefined;

      const results: Record<string, unknown>[] = [];
      for (const row of table.values()) {
        let match = true;
        for (const [key, val] of Object.entries(where)) {
          if (row[key] !== val) {
            match = false;
            break;
          }
        }
        if (match) {
          if (fields && fields.length > 0) {
            const partial: Record<string, unknown> = {};
            for (const f of fields) {
              partial[f] = row[f];
            }
            results.push(partial);
          } else {
            results.push({ ...row });
          }
        }
      }
      return Promise.resolve(results);
    }),

    findOne: vi.fn().mockImplementation((tableName: string, query: any) => {
      const table = getTable(tableName);
      const where = query?.where ?? {};

      for (const row of table.values()) {
        let match = true;
        for (const [key, val] of Object.entries(where)) {
          if (row[key] !== val) {
            match = false;
            break;
          }
        }
        if (match) return Promise.resolve({ ...row });
      }
      return Promise.resolve(null);
    }),


    create: vi.fn().mockImplementation((tableName: string, data: Record<string, unknown>) => {
      const table = getTable(tableName);
      const id = data.id as string;
      table.set(id, { ...data });
      return Promise.resolve({ ...data });
    }),

    update: vi.fn().mockImplementation((tableName: string, id: string, data: Record<string, unknown>) => {
      const table = getTable(tableName);
      const existing = table.get(id);
      if (!existing) throw new Error('Not found');
      const updated = { ...existing, ...data };
      table.set(id, updated);
      return Promise.resolve(updated);
    }),

    upsert: vi.fn().mockResolvedValue({}),

    delete: vi.fn().mockImplementation((tableName: string, id: string) => {
      const table = getTable(tableName);
      const existed = table.has(id);
      table.delete(id);
      return Promise.resolve(existed);
    }),

    count: vi.fn().mockImplementation((tableName: string, query: any) => {
      const table = getTable(tableName);
      const where = query?.where ?? {};

      let count = 0;
      for (const row of table.values()) {
        let match = true;
        for (const [key, val] of Object.entries(where)) {
          if (row[key] !== val) {
            match = false;
            break;
          }
        }
        if (match) count++;
      }
      return Promise.resolve(count);
    }),

    bulkCreate: vi.fn().mockResolvedValue([]),
    bulkUpdate: vi.fn().mockResolvedValue([]),
    bulkDelete: vi.fn().mockResolvedValue(undefined),

    beginTransaction: vi.fn().mockResolvedValue({}),
    commit: vi.fn().mockResolvedValue(undefined),
    rollback: vi.fn().mockResolvedValue(undefined),

    syncSchema: vi.fn().mockResolvedValue(undefined),
    dropTable: vi.fn().mockResolvedValue(undefined),
  };
}

// ---------- DatabaseLoader ----------

describe('DatabaseLoader', () => {
  let loader: DatabaseLoader;
  let mockDriver: IDataDriver;

  beforeEach(() => {
    mockDriver = createMockDriver();
    loader = new DatabaseLoader({ driver: mockDriver });
  });

  describe('contract', () => {
    it('should have correct contract metadata', () => {
      expect(loader.contract.name).toBe('database');
      expect(loader.contract.protocol).toBe('datasource:');
      expect(loader.contract.capabilities.read).toBe(true);
      expect(loader.contract.capabilities.write).toBe(true);
      expect(loader.contract.capabilities.watch).toBe(false);
      expect(loader.contract.capabilities.list).toBe(true);
    });
  });

  // [#6231] The driver takes the object name as argument ONE, and `DriverQuery`
  // is `Omit<QueryAST, 'object'>` — so the AST must never restate it. These
  // three read helpers used to spell `{ object: table, ...query } as any`, and
  // that cast did more than tolerate the redundant key: it switched off
  // checking for `where` / `orderBy` / `fields` as well, which is the account
  // #5181's changeset opened (cloud#1030's `$like` reached runtime through
  // exactly this hole). The redundant key is inert — no driver reads it — so
  // the pin is on the SHAPE the driver is handed, which is what a future
  // re-add would change.
  describe('driver query shape (#6231)', () => {
    it('never restates the object name inside the query AST', async () => {
      const seen: Array<{ method: string; table: unknown; query: unknown }> = [];
      for (const method of ['find', 'findOne', 'count'] as const) {
        const real = (mockDriver[method] as (...a: unknown[]) => unknown).bind(mockDriver);
        (mockDriver as unknown as Record<string, unknown>)[method] = (
          table: unknown,
          query: unknown,
          ...rest: unknown[]
        ) => {
          seen.push({ method, table, query });
          return real(table, query, ...rest);
        };
      }

      // Every read path the loader owns: findOne (load/stat), find (loadMany/
      // list) and count (exists).
      await loader.save('object', 'account', { name: 'account' });
      await loader.load('object', 'account');
      await loader.loadMany('object');
      await loader.exists('object', 'account');
      await loader.list('object');
      await loader.stat('object', 'account');

      expect(seen.length).toBeGreaterThan(0);
      for (const call of seen) {
        // The object name travels as argument one…
        expect(typeof call.table).toBe('string');
        // …and only there.
        expect(call.query ?? {}).not.toHaveProperty('object');
      }
    });
  });

  describe('schema bootstrapping', () => {
    it('should call syncSchema with SysMetadataObject on first operation', async () => {
      await loader.list('object');
      expect(mockDriver.syncSchema).toHaveBeenCalledOnce();
      expect(mockDriver.syncSchema).toHaveBeenCalledWith(
        'sys_metadata',
        expect.objectContaining({
          name: 'sys_metadata',
          isSystem: true,
          fields: expect.objectContaining({
            id: expect.objectContaining({ type: 'text' }),
            name: expect.objectContaining({ type: 'text' }),
            type: expect.objectContaining({ type: 'text' }),
            scope: expect.objectContaining({ type: 'select' }),
            metadata: expect.objectContaining({ type: 'textarea' }),
          }),
        })
      );
    });

    it('should only call syncSchema once (idempotent)', async () => {
      await loader.list('object');
      await loader.list('view');
      await loader.exists('object', 'account');
      expect(mockDriver.syncSchema).toHaveBeenCalledOnce();
    });

    it('should use custom table name', async () => {
      const customLoader = new DatabaseLoader({
        driver: mockDriver,
        tableName: 'custom_metadata',
      });
      await customLoader.list('object');
      expect(mockDriver.syncSchema).toHaveBeenCalledWith(
        'custom_metadata',
        expect.objectContaining({ name: 'custom_metadata' })
      );
    });
  });

  describe('save and load', () => {
    it('should save and load a metadata item', async () => {
      const data = { name: 'account', label: 'Account', fields: {} };
      await loader.save('object', 'account', data);

      const result = await loader.load('object', 'account');
      expect(result.data).toEqual(data);
      expect(result.source).toBe('database');
      expect(result.format).toBe('json');
    });

    it('should return null for non-existent item', async () => {
      const result = await loader.load('object', 'missing');
      expect(result.data).toBeNull();
    });

    it('should update existing item on re-save', async () => {
      await loader.save('object', 'account', { name: 'account', label: 'V1' });
      await loader.save('object', 'account', { name: 'account', label: 'V2' });

      const result = await loader.load('object', 'account');
      expect(result.data).toEqual({ name: 'account', label: 'V2' });
    });

    it('should return save result with path', async () => {
      const result = await loader.save('object', 'account', { name: 'account' });
      expect(result.success).toBe(true);
      expect(result.path).toBe('datasource://sys_metadata/object/account');
      expect(result.size).toBeGreaterThan(0);
      expect(result.saveTime).toBeDefined();
    });

    it('should increment version on update', async () => {
      await loader.save('object', 'account', { name: 'account' });
      await loader.save('object', 'account', { name: 'account', label: 'Updated' });

      // The update call should have been made with incremented version
      expect(mockDriver.update).toHaveBeenCalledWith(
        'sys_metadata',
        expect.any(String),
        expect.objectContaining({ version: 2 })
      );
    });
  });

  describe('delete scoped to one package (ADR-0150 D4, #32198)', () => {
    it('keeps the row when it holds another package\'s item, and deletes it when it holds that package\'s', async () => {
      await loader.save('agent', 'helper', { name: 'helper', label: 'beta', _packageId: 'com.acme.beta' });
      await loader.delete('agent', 'helper', { packageId: 'com.acme.alpha' });
      expect((await loader.load('agent', 'helper')).data).toMatchObject({ label: 'beta' });

      await loader.delete('agent', 'helper', { packageId: 'com.acme.beta' });
      expect((await loader.load('agent', 'helper')).data).toBeNull();
    });

    it('reads the package off a stored envelope\'s `packageId` as well as the `_packageId` stamp', async () => {
      await loader.save('agent', 'helper', { packageId: 'com.acme.beta', metadata: { name: 'helper' } });
      await loader.delete('agent', 'helper', { packageId: 'com.acme.alpha' });
      expect(await loader.exists('agent', 'helper')).toBe(true);
      await loader.delete('agent', 'helper', { packageId: 'com.acme.beta' });
      expect(await loader.exists('agent', 'helper')).toBe(false);
    });

    it('keeps a row it cannot attribute to the package (a package-less row is a customization, D4)', async () => {
      await loader.save('agent', 'helper', { name: 'helper', label: 'env' });
      await loader.delete('agent', 'helper', { packageId: 'com.acme.alpha' });
      expect(await loader.exists('agent', 'helper')).toBe(true);
    });

    it('CONTROL: with no package it deletes by name, as before', async () => {
      await loader.save('agent', 'helper', { name: 'helper', _packageId: 'com.acme.beta' });
      await loader.delete('agent', 'helper');
      expect(await loader.exists('agent', 'helper')).toBe(false);
    });

    // [#32246 item 5] The loader now fills `package_id`, so the column branch
    // of the row's package is live: a customization's body names no package.
    it('reads the package off the `package_id` column — a package-less customization in a holder\'s row goes with that holder (#32246)', async () => {
      await loader.save('agent', 'helper', { name: 'helper', label: 'alpha', _packageId: 'com.acme.alpha' });
      await loader.save('agent', 'helper', { name: 'helper', label: 'customized' });
      await loader.delete('agent', 'helper', { packageId: 'com.acme.beta' });
      expect((await loader.load('agent', 'helper')).data).toMatchObject({ label: 'customized' });
      await loader.delete('agent', 'helper', { packageId: 'com.acme.alpha' });
      expect(await loader.exists('agent', 'helper')).toBe(false);
    });

    it('keeps a row per package, its plural unscoped reads answer one per package, and a delete naming no package of a name two packages hold is refused (#32246, #32521)', async () => {
      await loader.save('agent', 'helper', { name: 'helper', label: 'alpha', _packageId: 'com.acme.alpha' });
      await loader.save('agent', 'helper', { name: 'helper', label: 'beta', _packageId: 'com.acme.beta' });
      expect((await loader.loadSlots('agent', 'helper')).map((slot) => [slot.packageId, slot.data.label])).toEqual([
        ['com.acme.alpha', 'alpha'],
        ['com.acme.beta', 'beta'],
      ]);
      // `load` and `list` answer one per name, the one saved last, as when the
      // loader kept one row (`load` asks for the highest version; the endpoint
      // pins read it on a driver that orders). [#32521] `loadMany` and
      // `loadManyKeyed` answer one per `(package, name)`, each slot's row saved
      // last — BEFORE: one per name, `beta`, then `alpha again`.
      expect(await loader.list('agent')).toEqual(['helper']);
      expect((await loader.loadMany('agent')).map((item: any) => item.label)).toEqual(['alpha', 'beta']);
      expect((await loader.loadManyKeyed('agent')).map((entry) => [entry.name, entry.packageId, entry.data.label])).toEqual([
        ['helper', 'com.acme.alpha', 'alpha'],
        ['helper', 'com.acme.beta', 'beta'],
      ]);
      await loader.save('agent', 'helper', { name: 'helper', label: 'alpha again', _packageId: 'com.acme.alpha' });
      expect((await loader.loadManyKeyed('agent')).map((entry) => entry.data.label)).toEqual(['alpha again', 'beta']);

      await expect(loader.delete('agent', 'helper')).rejects.toMatchObject({ status: 409 });
      expect(await loader.loadSlots('agent', 'helper')).toHaveLength(2);
      await loader.delete('agent', 'helper', { packageId: 'com.acme.alpha' });
      expect((await loader.load('agent', 'helper')).data).toMatchObject({ label: 'beta' });
    });
  });

  describe('exists', () => {
    it('should return false for non-existent items', async () => {
      expect(await loader.exists('object', 'nope')).toBe(false);
    });

    it('should return true for existing items', async () => {
      await loader.save('object', 'account', { name: 'account' });
      expect(await loader.exists('object', 'account')).toBe(true);
    });

    it('should differentiate between types', async () => {
      await loader.save('object', 'account', { name: 'account' });
      expect(await loader.exists('object', 'account')).toBe(true);
      expect(await loader.exists('view', 'account')).toBe(false);
    });
  });

  describe('list', () => {
    it('should return empty array for empty type', async () => {
      const items = await loader.list('object');
      expect(items).toEqual([]);
    });

    it('should list all items of a type', async () => {
      await loader.save('object', 'account', { name: 'account' });
      await loader.save('object', 'contact', { name: 'contact' });
      await loader.save('view', 'account_list', { name: 'account_list' });

      const objects = await loader.list('object');
      expect(objects).toHaveLength(2);
      expect(objects).toContain('account');
      expect(objects).toContain('contact');

      const views = await loader.list('view');
      expect(views).toHaveLength(1);
      expect(views).toContain('account_list');
    });
  });

  describe('loadMany', () => {
    it('should return empty array for unknown type', async () => {
      const items = await loader.loadMany('object');
      expect(items).toEqual([]);
    });

    it('should return all items of a type', async () => {
      await loader.save('object', 'account', { name: 'account' });
      await loader.save('object', 'contact', { name: 'contact' });

      const items = await loader.loadMany<{ name: string }>('object');
      expect(items).toHaveLength(2);
      expect(items.map(i => i.name)).toContain('account');
      expect(items.map(i => i.name)).toContain('contact');
    });

    it('should not include items from other types', async () => {
      await loader.save('object', 'account', { name: 'account' });
      await loader.save('view', 'account_list', { name: 'account_list' });

      const objects = await loader.loadMany('object');
      expect(objects).toHaveLength(1);
    });
  });

  // [#29596] The stored-row conversion notice names a row by its row name,
  // the identity every type is stored under. An `object_extension` body
  // carries `extend` and no `name`, and its row is stored under its target,
  // so this seam (unlike the protocol's, which reads the body) already names
  // each stale extension and keys the warn-once set by it. Measured on a real
  // store: the two rows read here as `crm_account` and `crm_contact`.
  describe('stored conversion notice names the row (#29596)', () => {
    const subjects = (warn: { mock: { calls: unknown[][] } }) => warn.mock.calls
      .map((c) => String(c[0]))
      .filter((line) => line.includes('carries a pre-protocol shape'))
      .map((line) => /stored (\S+) carries/.exec(line)?.[1]);
    const staleTime = { type: 'time', label: 'Opens', defaultValue: '12:00Z' };

    it('two stale extension rows give two notices, each naming its target', async () => {
      await loader.save('object_extension', 'crm_account', { extend: 'crm_account', fields: { opens_at__c: staleTime } });
      await loader.save('object_extension', 'crm_contact', { extend: 'crm_contact', fields: { opens_at__c: staleTime } });
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      try {
        const items = await new DatabaseLoader({ driver: mockDriver }).loadMany<{ extend: string; fields: Record<string, { defaultValue: string }> }>('object_extension');
        expect(items.map((i) => i.fields.opens_at__c.defaultValue)).toEqual(['12:00', '12:00']);
        expect(subjects(warn)).toEqual(['object_extension/crm_account', 'object_extension/crm_contact']);
      } finally {
        warn.mockRestore();
      }
    });

    it('CONTROL — a non-extension row is named by its row name the same way', async () => {
      await loader.save('object', 'shift', { name: 'shift', fields: { opens_at: staleTime } });
      await loader.save('object', 'rota', { name: 'rota', fields: { opens_at: staleTime } });
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      try {
        await new DatabaseLoader({ driver: mockDriver }).loadMany('object');
        expect(subjects(warn)).toEqual(['object/shift', 'object/rota']);
      } finally {
        warn.mockRestore();
      }
    });
  });

  describe('stat', () => {
    it('should return null for missing items', async () => {
      const stats = await loader.stat('object', 'missing');
      expect(stats).toBeNull();
    });

    it('should return stats for existing items', async () => {
      await loader.save('object', 'account', { name: 'account' });
      const stats = await loader.stat('object', 'account');
      expect(stats).not.toBeNull();
      expect(stats!.format).toBe('json');
      expect(stats!.size).toBeGreaterThan(0);
    });
  });

  describe('organization scope (ADR-0131 D6/D7)', () => {
    it('accepts organizationId and environmentId for back-compat and scopes nothing by either', async () => {
      const tenantLoader = new DatabaseLoader({
        driver: mockDriver,
        organizationId: 'org-1',
        environmentId: 'env-1',
      });

      await tenantLoader.save('object', 'account', { name: 'account' });

      // The family declares no organization column (ADR-0131 D7) and the
      // metadata layer lost environment_id (ADR-0008 §0): the create names
      // neither.
      for (const [table, row] of (mockDriver.create as any).mock.calls) {
        expect(row, String(table)).not.toHaveProperty('organization_id');
        expect(row, String(table)).not.toHaveProperty('environment_id');
      }
      expect(mockDriver.create).toHaveBeenCalledWith('sys_metadata', expect.anything());

      await tenantLoader.load('object', 'account');
      const findOneCalls = (mockDriver.findOne as any).mock.calls;
      expect(findOneCalls.length).toBeGreaterThan(0);
      for (const [, opts] of findOneCalls) {
        expect((opts?.where ?? {})).not.toHaveProperty('organization_id');
        expect((opts?.where ?? {})).not.toHaveProperty('environment_id');
      }
    });
  });

  describe('error handling', () => {
    // [#5108] These five used to assert the opposite — that a read failure is
    // answered with the method's empty value. That behaviour WAS the defect:
    // it made an unreachable `sys_metadata` byte-identical to "nothing of this
    // type was ever declared". The read seam now discriminates by error type
    // (see the dedicated #5108 block below for the benign half).
    it('should rethrow a read failure from load — an outage is not a miss', async () => {
      const failingDriver = createMockDriver();
      failingDriver.findOne = vi.fn().mockRejectedValue(new Error('DB error'));
      const failLoader = new DatabaseLoader({ driver: failingDriver });

      await expect(failLoader.load('object', 'account')).rejects.toThrow('DB error');
    });

    it('should rethrow a read failure from loadMany', async () => {
      const failingDriver = createMockDriver();
      failingDriver.find = vi.fn().mockRejectedValue(new Error('DB error'));
      const failLoader = new DatabaseLoader({ driver: failingDriver });

      await expect(failLoader.loadMany('object')).rejects.toThrow('DB error');
    });

    it('should rethrow a read failure from exists', async () => {
      const failingDriver = createMockDriver();
      failingDriver.count = vi.fn().mockRejectedValue(new Error('DB error'));
      const failLoader = new DatabaseLoader({ driver: failingDriver });

      await expect(failLoader.exists('object', 'account')).rejects.toThrow('DB error');
    });

    it('should rethrow a read failure from stat', async () => {
      const failingDriver = createMockDriver();
      failingDriver.findOne = vi.fn().mockRejectedValue(new Error('DB error'));
      const failLoader = new DatabaseLoader({ driver: failingDriver });

      await expect(failLoader.stat('object', 'account')).rejects.toThrow('DB error');
    });

    it('should rethrow a read failure from list', async () => {
      const failingDriver = createMockDriver();
      failingDriver.find = vi.fn().mockRejectedValue(new Error('DB error'));
      const failLoader = new DatabaseLoader({ driver: failingDriver });

      await expect(failLoader.list('object')).rejects.toThrow('DB error');
    });

    it('should throw descriptive error on save failure', async () => {
      const failingDriver = createMockDriver();
      failingDriver.findOne = vi.fn().mockResolvedValue(null);
      failingDriver.create = vi.fn().mockRejectedValue(new Error('Insert failed'));
      const failLoader = new DatabaseLoader({ driver: failingDriver });

      await expect(
        failLoader.save('object', 'account', { name: 'account' })
      ).rejects.toThrow('DatabaseLoader save failed for object/account: Insert failed');
    });
  });
});

// ---------- DDL failure is loud, and only "already exists" is silent ----------

/**
 * #4728 (rule: #4632, accident: #4420).
 *
 * `ensureSchema()` used to `catch {}` every DDL failure and set
 * `schemaReady = true` regardless — a total durability failure was byte-for-byte
 * indistinguishable from success, with no log line at all. The comment excused
 * *all* failure reasons with the most benign one ("e.g. table already exists").
 *
 * Both directions are pinned here on purpose: proving the real failure is loud
 * is not enough, because "always log error" would pass that alone while making
 * the benign case unreadable noise. The point is that the two are DISTINGUISHED.
 */
describe('DatabaseLoader schema-sync failure reporting (#4728)', () => {
  let errorSpy: ReturnType<typeof vi.spyOn>;
  let infoSpy: ReturnType<typeof vi.spyOn>;

  /** A real DDL failure: the table does NOT exist afterwards. */
  const permissionDenied = () =>
    Object.assign(new Error('permission denied for schema public'), { code: '42501' });

  /** The one benign reason: the table IS already provisioned. */
  const alreadyExists = () =>
    Object.assign(new Error('table sys_metadata already exists'), { code: 'SQLITE_ERROR' });

  beforeEach(() => {
    errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    infoSpy = vi.spyOn(console, 'info').mockImplementation(() => {});
  });

  afterEach(() => {
    errorSpy.mockRestore();
    infoSpy.mockRestore();
  });

  describe('a REAL DDL failure', () => {
    it('reports at error, naming the consequence and the fix', async () => {
      const driver = createMockDriver();
      driver.syncSchema = vi.fn().mockRejectedValue(permissionDenied());
      const loader = new DatabaseLoader({ driver });

      await loader.list('object');

      expect(errorSpy).toHaveBeenCalledTimes(1);
      const [message, cause] = errorSpy.mock.calls[0] as [string, unknown];
      // consequence
      expect(message).toContain('sys_metadata');
      expect(message).toContain('FAILED');
      expect(message).toContain('NOT created');
      // the system keeps looking healthy — that is the whole point of the level
      expect(message).toMatch(/reporting healthy/i);
      // fix
      expect(message).toMatch(/fix it and restart/i);
      // and the underlying driver error is carried, not discarded
      expect((cause as Error).message).toBe('permission denied for schema public');
    });

    it('does NOT mark the schema ready — the next operation retries the DDL', async () => {
      const driver = createMockDriver();
      driver.syncSchema = vi.fn().mockRejectedValue(permissionDenied());
      const loader = new DatabaseLoader({ driver });

      await loader.list('object');
      await loader.list('view');
      await loader.exists('object', 'account');

      // Before #4728 this was 1: the failure set `schemaReady = true` and every
      // later write proceeded against a table that was never created.
      expect(driver.syncSchema).toHaveBeenCalledTimes(3);
    });

    it('says it once, not once per operation', async () => {
      const driver = createMockDriver();
      driver.syncSchema = vi.fn().mockRejectedValue(permissionDenied());
      const loader = new DatabaseLoader({ driver });

      await loader.list('object');
      await loader.list('view');
      await loader.list('flow');

      expect(errorSpy).toHaveBeenCalledTimes(1);
    });

    it('recovers silently-loudly: a transient failure that heals reports the recovery', async () => {
      const driver = createMockDriver();
      driver.syncSchema = vi
        .fn()
        .mockRejectedValueOnce(
          Object.assign(new Error('connect ECONNREFUSED 127.0.0.1:5432'), {
            code: 'ECONNREFUSED',
          }),
        )
        .mockResolvedValue(undefined);
      const loader = new DatabaseLoader({ driver });

      await loader.list('object'); // datasource still connecting → loud
      await loader.list('view'); // retried → succeeds

      expect(errorSpy).toHaveBeenCalledTimes(1);
      expect(infoSpy).toHaveBeenCalledTimes(1);
      expect((infoSpy.mock.calls[0] as [string])[0]).toMatch(/succeeded on retry/i);

      // Ready now, so a third operation does not re-run the DDL.
      await loader.list('flow');
      expect(driver.syncSchema).toHaveBeenCalledTimes(2);
    });
  });

  describe('the benign "already exists" failure', () => {
    it('is silent — no error, no info', async () => {
      const driver = createMockDriver();
      driver.syncSchema = vi.fn().mockRejectedValue(alreadyExists());
      const loader = new DatabaseLoader({ driver });

      await loader.list('object');

      expect(errorSpy).not.toHaveBeenCalled();
      expect(infoSpy).not.toHaveBeenCalled();
    });

    it('marks the schema ready — the table is provisioned, so no retry', async () => {
      const driver = createMockDriver();
      driver.syncSchema = vi.fn().mockRejectedValue(alreadyExists());
      const loader = new DatabaseLoader({ driver });

      await loader.list('object');
      await loader.list('view');

      expect(driver.syncSchema).toHaveBeenCalledTimes(1);
    });

    it('still runs the post-sync migrations (the table exists, so they apply)', async () => {
      // #14023 — this used to bolt a `raw` method onto the mock through an
      // `as unknown as { raw: unknown }` cast, because that was the only
      // surface the migration accepted. The cast was the tell: it reached PAST
      // the declared contract. `IDataDriver` declares `execute` non-optionally
      // and has never declared `raw`, which is why `createMockDriver` already
      // carries `execute` and needed no cast to carry it. The migration now
      // drives the declared surface, so this case observes the mock's own
      // `execute` and the cast is gone.
      const driver = createMockDriver();
      driver.syncSchema = vi.fn().mockRejectedValue(alreadyExists());
      const execute = driver.execute as ReturnType<typeof vi.fn>;
      const loader = new DatabaseLoader({ driver });

      await loader.list('object');

      // The `project_id` → `environment_id` forward migration still runs; it
      // probes the column list before touching anything.
      expect(execute).toHaveBeenCalled();
      expect(
        execute.mock.calls.some(([sql]) => /table_info|information_schema/i.test(String(sql))),
      ).toBe(true);
    });

    /**
     * #6771 — this path is precisely where the removed producer was NOT a
     * no-op. `syncSchema` threw "already exists" BEFORE materializing the
     * declared indexes, so `idx_sys_metadata_overlay_active` was unclaimed and
     * the loader's own `CREATE UNIQUE INDEX IF NOT EXISTS` won it — with the
     * pre-ADR-0048 key `(type, name, organization_id, environment_id, scope)`.
     * `syncDeclaredIndexes` skips by name, so nothing ever repaired it.
     */
    it('issues NO overlay-index DDL — this package is not a producer of that name', async () => {
      const driver = createMockDriver();
      driver.syncSchema = vi.fn().mockRejectedValue(alreadyExists());
      const execute = driver.execute as ReturnType<typeof vi.fn>;
      const loader = new DatabaseLoader({ driver });

      await loader.list('object');

      // Non-vacuity FIRST (#14023). This assertion is "no statement matched a
      // pattern", which a run that issued NO statements at all satisfies just
      // as well — and that is exactly the state this file was in while the
      // migration refused every driver. Observe that SQL really flowed before
      // reading anything into the absence of that one statement.
      expect(execute, 'nothing ran — the emptiness below would prove nothing').toHaveBeenCalled();
      const overlayDdl = execute.mock.calls
        .map(([sql]) => String(sql))
        .filter((sql: string) => /idx_sys_metadata_overlay_active/i.test(sql));
      expect(overlayDdl).toEqual([]);
    });
  });

  it('DISTINGUISHES the two: same call site, opposite verdicts', async () => {
    const benignDriver = createMockDriver();
    benignDriver.syncSchema = vi.fn().mockRejectedValue(alreadyExists());
    const realDriver = createMockDriver();
    realDriver.syncSchema = vi.fn().mockRejectedValue(permissionDenied());

    await new DatabaseLoader({ driver: benignDriver }).list('object');
    const afterBenign = errorSpy.mock.calls.length;

    await new DatabaseLoader({ driver: realDriver }).list('object');
    const afterReal = errorSpy.mock.calls.length;

    expect(afterBenign).toBe(0);
    expect(afterReal).toBe(1);
  });

  describe('the history table follows the same rule', () => {
    /** sys_metadata syncs fine; only the history table's DDL fails. */
    function driverWithFailingHistoryDdl(error: unknown): IDataDriver {
      const driver = createMockDriver();
      driver.syncSchema = vi.fn().mockImplementation((table: string) => {
        if (table === 'sys_metadata_history') return Promise.reject(error);
        return Promise.resolve(undefined);
      });
      return driver;
    }

    it('reports a real failure at error, naming the lost audit trail and the fix', async () => {
      const driver = driverWithFailingHistoryDdl(permissionDenied());
      const loader = new DatabaseLoader({ driver });

      await loader.save('object', 'account', { name: 'account' });

      expect(errorSpy).toHaveBeenCalledTimes(1);
      const message = (errorSpy.mock.calls[0] as [string])[0];
      expect(message).toContain('sys_metadata_history');
      expect(message).toMatch(/will NOT be persisted/);
      expect(message).toMatch(/restart/i);
    });

    it('is silent on "already exists" and stops retrying', async () => {
      const driver = driverWithFailingHistoryDdl(
        Object.assign(new Error("Table 'sys_metadata_history' already exists"), {
          code: 'ER_TABLE_EXISTS_ERROR',
        }),
      );
      const loader = new DatabaseLoader({ driver });

      await loader.save('object', 'account', { name: 'account' });
      await loader.save('object', 'contact', { name: 'contact' });

      expect(errorSpy).not.toHaveBeenCalled();
      const historySyncs = (driver.syncSchema as ReturnType<typeof vi.fn>).mock.calls.filter(
        ([table]) => table === 'sys_metadata_history',
      );
      expect(historySyncs).toHaveLength(1);
    });
  });
});

// ---------- event_seq is never invented from a read that failed ----------

/**
 * #4825 (same family as #4728, rule: #4632).
 *
 * `nextEventSeq()` used to `catch { return 1 }`, with a comment naming BOTH
 * "table not provisioned yet" (benign) and "driver error" (not benign). With N
 * rows already in `sys_metadata_history`, one flaky read therefore handed the
 * next row `event_seq = 1` — colliding with an existing row while the insert
 * SUCCEEDED and nothing was logged.
 *
 * That is why these tests assert on the VALUE that lands, not merely on whether
 * a write happened: the damage here is not a missing row, it is a written row
 * carrying a wrong number, which no retry and no restart repairs.
 *
 * Both directions are pinned, plus a same-call-site/opposite-verdict case — a
 * suite proving only the loud half would pass on a `() => true` classifier,
 * which is the bug, and one proving only the benign half would pass on the
 * `catch { return 1 }` being replaced.
 */
describe('DatabaseLoader event_seq on a failed history read (#4825)', () => {
  let errorSpy: ReturnType<typeof vi.spyOn>;
  let infoSpy: ReturnType<typeof vi.spyOn>;

  /** Benign: nothing has been provisioned, so there is no row to collide with. */
  const noSuchTable = () =>
    Object.assign(new Error('no such table: sys_metadata_history'), { code: 'SQLITE_ERROR' });

  /** NOT benign: the rows are still there, this read just did not see them. */
  const connectionReset = () =>
    Object.assign(new Error('read ECONNRESET'), { code: 'ECONNRESET' });

  /** Every `event_seq` this driver was asked to persist, in order. */
  function historySeqsWritten(driver: IDataDriver): unknown[] {
    const calls = (driver.create as ReturnType<typeof vi.fn>).mock.calls as unknown[][];
    return calls
      .filter((call: unknown[]) => call[0] === 'sys_metadata_history')
      .map((call: unknown[]) => (call[1] as Record<string, unknown>).event_seq);
  }

  /** The mock driver's own `find`, still callable after we wrap it. */
  type DriverFind = (table: string, query: unknown) => Promise<Record<string, unknown>[]>;

  /**
   * A driver whose reads of the HISTORY table fail while `broken` — writes and
   * the `sys_metadata` table keep working throughout, which is exactly what
   * makes the defect invisible in production.
   */
  function driverWithBreakableHistoryReads(makeError: () => unknown, startBroken = false) {
    const driver = createMockDriver();
    const realFind = driver.find as DriverFind;
    let broken = startBroken;
    driver.find = vi.fn().mockImplementation((table: string, query: unknown) => {
      if (broken && table === 'sys_metadata_history') return Promise.reject(makeError());
      return realFind(table, query);
    });
    return {
      driver,
      breakReads: () => {
        broken = true;
      },
      healReads: () => {
        broken = false;
      },
    };
  }

  beforeEach(() => {
    errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    infoSpy = vi.spyOn(console, 'info').mockImplementation(() => {});
  });

  afterEach(() => {
    errorSpy.mockRestore();
    infoSpy.mockRestore();
  });

  describe('the benign case — the history table is not provisioned yet', () => {
    it('numbers from 1 and stays silent', async () => {
      const { driver } = driverWithBreakableHistoryReads(noSuchTable, true);
      const loader = new DatabaseLoader({ driver });

      await loader.save('object', 'account', { name: 'account' });

      expect(historySeqsWritten(driver)).toEqual([1]);
      expect(errorSpy).not.toHaveBeenCalled();
      expect(infoSpy).not.toHaveBeenCalled();
    });
  });

  describe('a REAL read failure against a table that already has rows', () => {
    it('does NOT restart at 1 — no colliding row is written at all', async () => {
      const { driver, breakReads } = driverWithBreakableHistoryReads(connectionReset);
      const loader = new DatabaseLoader({ driver });

      // Build real history first: two rows, event_seq 1 and 2.
      await loader.save('object', 'account', { name: 'account' });
      await loader.save('object', 'contact', { name: 'contact' });
      expect(historySeqsWritten(driver)).toEqual([1, 2]);

      breakReads();
      await loader.save('object', 'lead', { name: 'lead' });

      // Before #4825 this was [1, 2, 1] — a duplicate `event_seq` written
      // successfully, silently, over the top of an existing row's number.
      expect(historySeqsWritten(driver)).toEqual([1, 2]);
    });

    it('reports at error, naming the consequence, the deliberate skip, and the fix', async () => {
      const { driver, breakReads } = driverWithBreakableHistoryReads(connectionReset);
      const loader = new DatabaseLoader({ driver });

      await loader.save('object', 'account', { name: 'account' });
      breakReads();
      await loader.save('object', 'lead', { name: 'lead' });

      expect(errorSpy).toHaveBeenCalledTimes(1);
      const [message, cause] = errorSpy.mock.calls[0] as [string, unknown];
      expect(message).toContain('sys_metadata_history');
      expect(message).toContain('event_seq');
      // consequence: the row is gone AND the system keeps looking fine
      expect(message).toMatch(/NOT written/);
      expect(message).toMatch(/SUCCEEDED/);
      expect(message).toMatch(/looking healthy/i);
      // why a hole is preferable to a wrong number
      expect(message).toMatch(/collide/i);
      // fix
      expect(message).toMatch(/fix the datasource\/driver error/i);
      // and the driver error is carried, not discarded
      expect((cause as Error).message).toBe('read ECONNRESET');
    });

    it('does not fail the metadata write it accompanies', async () => {
      const { driver, breakReads } = driverWithBreakableHistoryReads(connectionReset);
      const loader = new DatabaseLoader({ driver });

      breakReads();
      const result = await loader.save('object', 'account', { name: 'account' });

      // The record write already happened; reporting it as failed would be a
      // worse lie than the one being fixed. The history hole is what is loud.
      expect(result.success).toBe(true);
      expect((await loader.load('object', 'account')).data).toEqual({ name: 'account' });
    });

    it('says it once, not once per skipped entry, and reports recovery', async () => {
      const { driver, breakReads, healReads } = driverWithBreakableHistoryReads(connectionReset);
      const loader = new DatabaseLoader({ driver });

      await loader.save('object', 'account', { name: 'account' });
      breakReads();
      await loader.save('object', 'contact', { name: 'contact' });
      await loader.save('object', 'lead', { name: 'lead' });
      expect(errorSpy).toHaveBeenCalledTimes(1);

      healReads();
      await loader.save('object', 'deal', { name: 'deal' });

      expect(errorSpy).toHaveBeenCalledTimes(1);
      expect(infoSpy).toHaveBeenCalledTimes(1);
      expect((infoSpy.mock.calls[0] as [string])[0]).toMatch(/readable again/i);
      // Numbering resumes after the surviving max (1), never from 1 again.
      expect(historySeqsWritten(driver)).toEqual([1, 2]);
    });
  });

  it('DISTINGUISHES the two: same call site, opposite verdicts', async () => {
    const { driver: benignDriver } = driverWithBreakableHistoryReads(noSuchTable, true);
    const { driver: realDriver } = driverWithBreakableHistoryReads(connectionReset, true);

    await new DatabaseLoader({ driver: benignDriver }).save('object', 'account', { name: 'a' });
    await new DatabaseLoader({ driver: realDriver }).save('object', 'account', { name: 'a' });

    // Benign: numbered, written, silent. Real: not numbered, not written, loud.
    expect(historySeqsWritten(benignDriver)).toEqual([1]);
    expect(historySeqsWritten(realDriver)).toEqual([]);
    expect(errorSpy).toHaveBeenCalledTimes(1);
  });

  it('applies to the rollback history path too, not just save()', async () => {
    const { driver, breakReads } = driverWithBreakableHistoryReads(connectionReset);
    const loader = new DatabaseLoader({ driver });

    await loader.save('object', 'account', { name: 'account' });
    await loader.save('object', 'account', { name: 'account', label: 'Account' });
    expect(historySeqsWritten(driver)).toEqual([1, 2]);

    breakReads();
    await loader.registerRollback('object', 'account', { name: 'account' }, 1);

    expect(historySeqsWritten(driver)).toEqual([1, 2]);
    expect(errorSpy).toHaveBeenCalledTimes(1);
  });
});

// ---------- A storage read failure is never answered as "nothing declared" ----------

/**
 * #5108 (rule: #4632; same shape one layer up from #4825, ADR-0110 D3).
 *
 * Every read method used to `catch {}` into its own empty value, so a
 * `sys_metadata` the metadata plane could not reach returned EXACTLY what "this
 * environment declares nothing of that type" returns — `[]`, `false`, `null` —
 * with not one line logged anywhere on the chain. `MetadataManager`'s own
 * degradation branches could not fire either, because the loader handed them a
 * *successful* empty read rather than an exception.
 *
 * Both directions are pinned, deliberately, exactly as #4728/#4825 pin theirs:
 * proving the outage is loud is not enough, because "always throw" would pass
 * that alone while making a first boot against an unprovisioned table explode.
 * The point is that the two are DISTINGUISHED.
 */
describe('DatabaseLoader read failures are outages, not misses (#5108)', () => {
  /** Benign: nothing provisioned yet, so "nothing declared" really is true. */
  const noSuchTable = () =>
    Object.assign(new Error('no such table: sys_metadata'), { code: 'SQLITE_ERROR' });

  /** NOT benign: the rows are there, this read simply did not see them. */
  const connectionReset = () =>
    Object.assign(new Error('read ECONNRESET'), { code: 'ECONNRESET' });

  /**
   * A driver whose reads of `sys_metadata` fail the way a real outage does.
   * `syncSchema` still succeeds — the table was provisioned at boot and the
   * datasource fell over afterwards, which is what makes the defect invisible.
   */
  function driverWithFailingReads(makeError: () => unknown): IDataDriver {
    const driver = createMockDriver();
    driver.find = vi.fn().mockImplementation(() => Promise.reject(makeError()));
    driver.findOne = vi.fn().mockImplementation(() => Promise.reject(makeError()));
    driver.count = vi.fn().mockImplementation(() => Promise.reject(makeError()));
    return driver;
  }

  describe('a REAL outage — the driver is reachable but the read failed', () => {
    let loader: DatabaseLoader;

    beforeEach(() => {
      loader = new DatabaseLoader({ driver: driverWithFailingReads(connectionReset) });
    });

    it('loadMany rethrows instead of answering []', async () => {
      await expect(loader.loadMany('permission')).rejects.toThrow('read ECONNRESET');
    });

    it('exists rethrows instead of answering false', async () => {
      await expect(loader.exists('permission', 'admin_all')).rejects.toThrow('read ECONNRESET');
    });

    it('stat rethrows instead of answering null', async () => {
      await expect(loader.stat('permission', 'admin_all')).rejects.toThrow('read ECONNRESET');
    });

    it('list rethrows instead of answering []', async () => {
      await expect(loader.list('permission')).rejects.toThrow('read ECONNRESET');
    });

    it('load rethrows too — ADR-0110 D3 needs the singular read to fail loudly', async () => {
      await expect(loader.load('permission', 'admin_all')).rejects.toThrow('read ECONNRESET');
    });

    it('carries the driver error unchanged, so the cause is diagnosable', async () => {
      const thrown = await loader.loadMany('permission').catch((e: unknown) => e);
      expect((thrown as { code?: string }).code).toBe('ECONNRESET');
    });

    it('does not poison the cache with the failed read', async () => {
      await expect(loader.loadMany('permission')).rejects.toThrow();
      // A retry must hit the driver again rather than serve a memoized [].
      await expect(loader.loadMany('permission')).rejects.toThrow();
    });
  });

  describe('the benign case — `sys_metadata` has not been provisioned yet', () => {
    let loader: DatabaseLoader;

    beforeEach(() => {
      loader = new DatabaseLoader({ driver: driverWithFailingReads(noSuchTable) });
    });

    it('answers empty rather than exploding on a first boot', async () => {
      await expect(loader.loadMany('permission')).resolves.toEqual([]);
      await expect(loader.list('permission')).resolves.toEqual([]);
      await expect(loader.exists('permission', 'admin_all')).resolves.toBe(false);
      await expect(loader.stat('permission', 'admin_all')).resolves.toBeNull();
      await expect(loader.load('permission', 'admin_all')).resolves.toMatchObject({ data: null });
    });

    it('does not memoize the empty answer — the table may appear next call', async () => {
      const driver = createMockDriver();
      let provisioned = false;
      const realFind = driver.find as unknown as (t: string, q: unknown) => Promise<Record<string, unknown>[]>;
      driver.find = vi.fn().mockImplementation((table: string, query: unknown) => {
        if (!provisioned) return Promise.reject(noSuchTable());
        return realFind(table, query);
      });
      const healing = new DatabaseLoader({ driver });

      expect(await healing.list('permission')).toEqual([]);

      provisioned = true;
      await healing.save('permission', 'admin_all', { name: 'admin_all' });
      expect(await healing.list('permission')).toEqual(['admin_all']);
    });
  });

  it('DISTINGUISHES the two: same call site, opposite verdicts', async () => {
    const benign = new DatabaseLoader({ driver: driverWithFailingReads(noSuchTable) });
    const real = new DatabaseLoader({ driver: driverWithFailingReads(connectionReset) });

    expect(await benign.loadMany('permission')).toEqual([]);
    await expect(real.loadMany('permission')).rejects.toThrow('read ECONNRESET');
  });

  describe('what the manager on top of it can finally say', () => {
    beforeEach(() => {
      logger.error.mockClear();
      logger.info.mockClear();
      logger.warn.mockClear();
    });

    function managerOverBrokenDb(): MetadataManager {
      const manager = new MetadataManager({ formats: ['json'], loaders: [new MemoryLoader()] });
      manager.registerLoader(
        new DatabaseLoader({ driver: driverWithFailingReads(connectionReset) }),
      );
      return manager;
    }

    it('list() keeps serving what it can, and reports the outage at `error`', async () => {
      const manager = managerOverBrokenDb();
      manager.registerInMemory('permission', 'from_code', { name: 'from_code' });

      const items = await manager.list('permission');
      // Best-effort listing survives — that posture is deliberate.
      expect(items).toEqual([{ name: 'from_code' }]);

      // …but it is no longer silent. AGENTS.md → "Degradation log levels":
      // the system looks normal while the set it gates on is short → `error`.
      expect(logger.error).toHaveBeenCalledTimes(1);
      expect(logger.warn).not.toHaveBeenCalled();
      const [message] = logger.error.mock.calls[0] as [string];
      expect(message).toContain('database');
      expect(message).toContain('permission');
      expect(message).toMatch(/PARTIAL/);
      expect(message).toMatch(/never declared/i);
      expect(message).toMatch(/reporting healthy/i);
      expect(message).toMatch(/Fix:/);
    });

    it('says it once per outage, not once per read', async () => {
      const manager = managerOverBrokenDb();

      await manager.list('permission');
      await manager.list('view');
      await manager.list('flow');

      expect(logger.error).toHaveBeenCalledTimes(1);
    });

    it('the sibling plural read, loadMany(), reports at the same level', async () => {
      const manager = managerOverBrokenDb();

      await expect(manager.loadMany('permission')).resolves.toEqual([]);
      expect(logger.error).toHaveBeenCalledTimes(1);
      expect(logger.warn).not.toHaveBeenCalled();
    });

    it('un-says it when the loader becomes readable again', async () => {
      const driver = createMockDriver();
      let broken = true;
      const realFind = driver.find as unknown as (t: string, q: unknown) => Promise<Record<string, unknown>[]>;
      driver.find = vi.fn().mockImplementation((table: string, query: unknown) => {
        if (broken) return Promise.reject(connectionReset());
        return realFind(table, query);
      });
      const manager = new MetadataManager({ formats: ['json'], loaders: [] });
      manager.registerLoader(new DatabaseLoader({ driver, cache: { enabled: false } }));

      await manager.loadMany('permission');
      expect(logger.error).toHaveBeenCalledTimes(1);

      broken = false;
      await manager.loadMany('permission');
      expect(logger.error).toHaveBeenCalledTimes(1);
      expect(logger.info.mock.calls.map(c => c[0]).join()).toMatch(/readable again/i);
    });

    it('loadDiagnosed reports `degraded` — ADR-0110 D3 now holds for the DB loader', async () => {
      const manager = managerOverBrokenDb();

      const diagnosed = await manager.loadDiagnosed('permission', 'admin_all');
      expect(diagnosed.data).toBeNull();
      expect(diagnosed.degraded).toBe(true);
      expect(diagnosed.errors.join()).toContain('read ECONNRESET');
    });

    it('a clean miss is still NOT degraded — the distinction is the point', async () => {
      const manager = new MetadataManager({ formats: ['json'], loaders: [new MemoryLoader()] });
      manager.registerLoader(new DatabaseLoader({ driver: createMockDriver() }));

      const diagnosed = await manager.loadDiagnosed('permission', 'never_declared');
      expect(diagnosed.data).toBeNull();
      expect(diagnosed.degraded).toBe(false);
      expect(logger.error).not.toHaveBeenCalled();
    });

    /**
     * The reason #5108 was split out of #5089. `listForIndex()` was written
     * without a `try/catch` precisely so an unreadable store could not be
     * served as "no endpoint declares this route" — but that only worked for
     * loaders that actually report their failures. Against a real
     * `DatabaseLoader` the seam was inert: the loader swallowed first, so
     * `matchEndpoint` answered `undefined`, which the REST layer turns into a
     * 404 — an availability failure rendered as a semantic "not declared".
     */
    it('matchEndpoint REJECTS on a broken DatabaseLoader instead of 404-shaped undefined', async () => {
      const manager = managerOverBrokenDb();

      await expect(
        manager.matchEndpoint({ method: 'GET', path: '/api/v1/apps/showcase/tasks' }),
      ).rejects.toThrow('read ECONNRESET');
    });

    it('…even when the endpoint IS declared in another, healthy loader', async () => {
      const manager = managerOverBrokenDb();
      manager.registerInMemory('api', 'list_tasks', {
        name: 'list_tasks',
        path: '/api/v1/apps/showcase/tasks',
        method: 'GET',
        type: 'object_operation',
        target: 'showcase_task',
      });

      // A partial read cannot prove the match it found is the right one.
      await expect(
        manager.matchEndpoint({ method: 'GET', path: '/api/v1/apps/showcase/tasks' }),
      ).rejects.toThrow('read ECONNRESET');
    });

    it('an unprovisioned table is NOT an outage — matchEndpoint still answers a clean miss', async () => {
      const manager = new MetadataManager({ formats: ['json'], loaders: [new MemoryLoader()] });
      manager.registerLoader(new DatabaseLoader({ driver: driverWithFailingReads(noSuchTable) }));

      await expect(
        manager.matchEndpoint({ method: 'GET', path: '/api/v1/apps/showcase/tasks' }),
      ).resolves.toBeUndefined();
      expect(logger.error).not.toHaveBeenCalled();
    });
  });
});

// ---------- DatabaseLoader read-through cache ----------

describe('DatabaseLoader read-through cache', () => {
  let mockDriver: IDataDriver;

  beforeEach(() => {
    mockDriver = createMockDriver();
  });

  it('serves a second load() from cache without re-querying the driver', async () => {
    const loader = new DatabaseLoader({ driver: mockDriver });
    await loader.save('object', 'account', { name: 'account', label: 'Account' });

    // findOne calls so far: save() did one lookup before insert.
    const baseline = (mockDriver.findOne as ReturnType<typeof vi.fn>).mock.calls.length;

    const first = await loader.load('object', 'account');
    expect(first.data).toEqual({ name: 'account', label: 'Account' });

    const callsAfterFirst = (mockDriver.findOne as ReturnType<typeof vi.fn>).mock.calls.length;
    expect(callsAfterFirst).toBe(baseline + 1);

    const second = await loader.load('object', 'account');
    expect(second.data).toEqual({ name: 'account', label: 'Account' });

    // Second load should be a cache hit — no additional findOne.
    expect((mockDriver.findOne as ReturnType<typeof vi.fn>).mock.calls.length).toBe(callsAfterFirst);

    const stats = loader.getCacheStats();
    expect(stats.enabled).toBe(true);
    expect(stats.load!.hits).toBeGreaterThanOrEqual(1);
  });

  it('caches null (not-found) results to absorb miss storms', async () => {
    const loader = new DatabaseLoader({ driver: mockDriver });

    const first = await loader.load('object', 'ghost');
    expect(first.data).toBeNull();
    const callsAfterFirst = (mockDriver.findOne as ReturnType<typeof vi.fn>).mock.calls.length;

    const second = await loader.load('object', 'ghost');
    expect(second.data).toBeNull();

    // No additional findOne — the negative result is cached.
    expect((mockDriver.findOne as ReturnType<typeof vi.fn>).mock.calls.length).toBe(callsAfterFirst);
  });

  it('save() invalidates the (type, name) load cache', async () => {
    const loader = new DatabaseLoader({ driver: mockDriver });

    await loader.save('object', 'account', { name: 'account', label: 'V1' });
    const v1 = await loader.load('object', 'account');
    expect((v1.data as any).label).toBe('V1');

    await loader.save('object', 'account', { name: 'account', label: 'V2' });
    const v2 = await loader.load('object', 'account');
    expect((v2.data as any).label).toBe('V2');
  });

  it('save() invalidates a previously cached null entry (negative → positive)', async () => {
    const loader = new DatabaseLoader({ driver: mockDriver });

    expect((await loader.load('object', 'account')).data).toBeNull();

    await loader.save('object', 'account', { name: 'account', label: 'Created' });
    const after = await loader.load('object', 'account');
    expect(after.data).toEqual({ name: 'account', label: 'Created' });
  });

  it('caches loadMany() per type and invalidates on save', async () => {
    const loader = new DatabaseLoader({ driver: mockDriver });

    await loader.save('object', 'a', { name: 'a' });
    const findCallsBefore = (mockDriver.find as ReturnType<typeof vi.fn>).mock.calls.length;

    const first = await loader.loadMany('object');
    expect(first).toHaveLength(1);
    const findCallsAfterFirst = (mockDriver.find as ReturnType<typeof vi.fn>).mock.calls.length;
    expect(findCallsAfterFirst).toBe(findCallsBefore + 1);

    // Second loadMany hits cache.
    const second = await loader.loadMany('object');
    expect(second).toHaveLength(1);
    expect((mockDriver.find as ReturnType<typeof vi.fn>).mock.calls.length).toBe(findCallsAfterFirst);

    // A save on the same type invalidates the loadMany cache.
    await loader.save('object', 'b', { name: 'b' });
    const third = await loader.loadMany('object');
    expect(third).toHaveLength(2);
  });

  it('caches list() per type independently of load()', async () => {
    const loader = new DatabaseLoader({ driver: mockDriver });

    await loader.save('object', 'a', { name: 'a' });
    await loader.save('object', 'b', { name: 'b' });

    const findCallsBefore = (mockDriver.find as ReturnType<typeof vi.fn>).mock.calls.length;
    const first = await loader.list('object');
    expect(first).toEqual(expect.arrayContaining(['a', 'b']));
    const findCallsAfterFirst = (mockDriver.find as ReturnType<typeof vi.fn>).mock.calls.length;
    expect(findCallsAfterFirst).toBe(findCallsBefore + 1);

    // Second list() is a cache hit.
    await loader.list('object');
    expect((mockDriver.find as ReturnType<typeof vi.fn>).mock.calls.length).toBe(findCallsAfterFirst);

    // A save on the same type invalidates the list cache.
    await loader.save('object', 'c', { name: 'c' });
    const refreshed = await loader.list('object');
    expect(refreshed).toEqual(expect.arrayContaining(['a', 'b', 'c']));
  });

  it('caches stat() per (type, name)', async () => {
    const loader = new DatabaseLoader({ driver: mockDriver });
    await loader.save('object', 'account', { name: 'account' });

    const baseline = (mockDriver.findOne as ReturnType<typeof vi.fn>).mock.calls.length;
    const s1 = await loader.stat('object', 'account');
    expect(s1).not.toBeNull();
    const afterFirst = (mockDriver.findOne as ReturnType<typeof vi.fn>).mock.calls.length;
    expect(afterFirst).toBe(baseline + 1);

    await loader.stat('object', 'account');
    expect((mockDriver.findOne as ReturnType<typeof vi.fn>).mock.calls.length).toBe(afterFirst);
  });

  it('delete() invalidates the load cache', async () => {
    const loader = new DatabaseLoader({ driver: mockDriver });
    await loader.save('object', 'account', { name: 'account' });
    expect((await loader.load('object', 'account')).data).not.toBeNull();

    await loader.delete('object', 'account');
    const after = await loader.load('object', 'account');
    expect(after.data).toBeNull();
  });

  it('disables caching when cache.enabled === false', async () => {
    const loader = new DatabaseLoader({ driver: mockDriver, cache: { enabled: false } });
    await loader.save('object', 'account', { name: 'account' });

    const before = (mockDriver.findOne as ReturnType<typeof vi.fn>).mock.calls.length;
    await loader.load('object', 'account');
    await loader.load('object', 'account');
    const after = (mockDriver.findOne as ReturnType<typeof vi.fn>).mock.calls.length;
    // Both load() calls reach the driver.
    expect(after - before).toBe(2);

    const stats = loader.getCacheStats();
    expect(stats.enabled).toBe(false);
    expect(stats.load).toBeNull();
  });

  it('honors custom maxSize/ttlMs via cache options', async () => {
    const loader = new DatabaseLoader({
      driver: mockDriver,
      cache: { enabled: true, maxSize: 1, ttlMs: 60_000 },
    });
    await loader.save('object', 'a', { name: 'a' });
    await loader.save('object', 'b', { name: 'b' });

    // Prime cache with 'a' then 'b' — capacity is 1, so 'a' is evicted.
    await loader.load('object', 'a');
    await loader.load('object', 'b');

    const before = (mockDriver.findOne as ReturnType<typeof vi.fn>).mock.calls.length;
    await loader.load('object', 'a'); // miss → driver hit
    expect((mockDriver.findOne as ReturnType<typeof vi.fn>).mock.calls.length).toBe(before + 1);
  });

  it('invalidateAll() clears every cache shard', async () => {
    const loader = new DatabaseLoader({ driver: mockDriver });
    await loader.save('object', 'a', { name: 'a' });
    await loader.load('object', 'a');
    await loader.list('object');
    await loader.loadMany('object');
    await loader.stat('object', 'a');

    loader.invalidateAll();

    const before = (mockDriver.findOne as ReturnType<typeof vi.fn>).mock.calls.length;
    await loader.load('object', 'a');
    expect((mockDriver.findOne as ReturnType<typeof vi.fn>).mock.calls.length).toBe(before + 1);
  });
});

// ---------- MetadataManager + DatabaseLoader Integration ----------

describe('MetadataManager with DatabaseLoader', () => {
  let manager: MetadataManager;
  let dbLoader: DatabaseLoader;
  let memoryLoader: MemoryLoader;
  let mockDriver: IDataDriver;

  beforeEach(() => {
    mockDriver = createMockDriver();
    dbLoader = new DatabaseLoader({ driver: mockDriver });
    memoryLoader = new MemoryLoader();
    manager = new MetadataManager({
      formats: ['json'],
      loaders: [memoryLoader, dbLoader],
    });
  });

  it('should save and load via DatabaseLoader', async () => {
    await manager.save('object', 'account', { name: 'account' }, { loader: 'database' } as any);
    const result = await manager.load('object', 'account');
    expect(result).toEqual({ name: 'account' });
  });

  it('should list items from both loaders', async () => {
    await memoryLoader.save('object', 'account', { name: 'account' });
    await dbLoader.save('object', 'contact', { name: 'contact' });

    const names = await manager.listNames('object');
    expect(names).toContain('account');
    expect(names).toContain('contact');
  });

  it('should deduplicate items across memory and database loaders', async () => {
    await memoryLoader.save('object', 'account', { name: 'account', label: 'Memory' });
    await dbLoader.save('object', 'account', { name: 'account', label: 'Database' });

    const items = await manager.loadMany<{ name: string; label: string }>('object');
    const accounts = items.filter(i => i.name === 'account');
    expect(accounts).toHaveLength(1);
    // First loader (memory) wins
    expect(accounts[0].label).toBe('Memory');
  });

  it('should check existence across both loaders', async () => {
    await dbLoader.save('object', 'contact', { name: 'contact' });
    expect(await manager.exists('object', 'contact')).toBe(true);
  });

  it('should use DatabaseLoader for overlay persistence', async () => {
    // Register base metadata
    await manager.register('object', 'account', { name: 'account', label: 'Account' });

    // Save an overlay to the database
    await dbLoader.save('overlay', 'account_platform', {
      name: 'account_platform',
      baseType: 'object',
      baseName: 'account',
      scope: 'platform',
      patch: { label: 'Custom Account' },
      active: true,
    });

    // Verify the overlay is persisted in database
    const overlayResult = await dbLoader.load('overlay', 'account_platform');
    expect(overlayResult.data).toBeDefined();
    expect((overlayResult.data as any).patch.label).toBe('Custom Account');
  });
});

// ---------- MetadataManager Auto-Configuration ----------

describe('MetadataManager auto-configuration', () => {
  it('should auto-register DatabaseLoader when datasource and driver are provided', async () => {
    const mockDriver = createMockDriver();
    const manager = new MetadataManager({
      formats: ['json'],
      datasource: 'default',
      driver: mockDriver,
    });

    // The database loader should have been registered automatically
    // Verify by saving and loading data through the manager
    await manager.save('object', 'account', { name: 'account', label: 'Account' });
    const result = await manager.load('object', 'account');
    expect(result).toEqual({ name: 'account', label: 'Account' });
  });

  it('should NOT auto-register DatabaseLoader when only datasource is set (no driver)', async () => {
    const manager = new MetadataManager({
      formats: ['json'],
      datasource: 'default',
      // No driver provided
    });

    // No loaders should be registered, so save should fail
    await expect(
      manager.save('object', 'account', { name: 'account' })
    ).rejects.toThrow('No loader available');
  });

  it('should use custom tableName from config', async () => {
    const mockDriver = createMockDriver();
    const manager = new MetadataManager({
      formats: ['json'],
      datasource: 'default',
      tableName: 'custom_metadata',
      driver: mockDriver,
    });

    await manager.save('object', 'account', { name: 'account' });
    // syncSchema should be called with custom table name
    expect(mockDriver.syncSchema).toHaveBeenCalledWith(
      'custom_metadata',
      expect.objectContaining({ name: 'custom_metadata' })
    );
  });

  it('should support deferred database setup via setDatabaseDriver', async () => {
    const mockDriver = createMockDriver();
    const manager = new MetadataManager({
      formats: ['json'],
      datasource: 'default',
    });

    // No database loader yet — use deferred setup
    manager.setDatabaseDriver(mockDriver);

    // Now save and load should work via the database loader
    await manager.save('object', 'account', { name: 'account', label: 'Account' });
    const result = await manager.load('object', 'account');
    expect(result).toEqual({ name: 'account', label: 'Account' });
  });
});

/**
 * [#13997] `MetadataStats.mtime` is declared `z.string().datetime()` — `stat()`
 * adapts a driver row into it and must canonicalise the timestamp.
 *
 * ## The defect
 *
 * `MetadataStatsSchema.mtime` is `z.string().datetime()`
 * (`packages/spec/src/system/metadata-persistence.zod.ts`) — stricter than the
 * sibling `MetadataItem.authoredAt`, which is a bare `z.string()`. `stat()`
 * built it from `record.updatedAt ?? record.createdAt`, and `created_at` /
 * `updated_at` are BUILTIN audit columns: not in `datetimeFields`, and when
 * this landed `SqlDriver#formatOutput` repaired them only inside its
 * `if (this.isSqlite)` arm, so on Postgres and MySQL they arrived as a JS
 * `Date`. #13973 ([ADR-0053 D-F1]) has since lifted both of `formatOutput`'s
 * timestamp passes out of that gate — they run on EVERY dialect — and the pin
 * that recorded the asymmetry records the canonical-text contract instead
 * (`packages/drivers/driver-sql/src/sql-driver-13567-audit-stamp-materialisation.test.ts`
 * §B1, inverted on purpose).
 *
 * ⚠️ The `Date` these cases drive is still a shape `stat()` receives, so they
 * pin a LIVE arm: `withPostgresCalendarDayAsText` is untouched by that ruling
 * ([ADR-0053 D-F2]) so the CLIENT still materialises the column as a `Date`,
 * `driver-sql` hands an INVALID `Date` through unchanged ([ADR-0053 D-F3]),
 * and non-SQL drivers materialise their own.
 *
 * ⚠️ `rowToRecord` USED to reach `createdAt` / `updatedAt` through an
 * unchecked `row.created_at as string | undefined` cast, so the `string` in
 * `MetadataRecord` was an assertion about a driver row and never a measurement
 * of one — which is why tsc reported nothing. #16422 replaced that cast with
 * `canonicalIsoInstant`, whose return type IS `string | undefined`, so the
 * shape reaching `stat()` from that adapter is measured now. The cases below
 * are unaffected: a valid `Date` and an already-canonical string were never
 * shapes the two spellings disagreed on.
 *
 * ## Why the double is overridden rather than replaced
 *
 * `createMockDriver` above stores and returns plain objects, so it cannot
 * produce the one shape that discriminates this defect. Overriding `findOne`
 * on the existing double keeps every other guarantee that double already
 * carries instead of introducing a second, looser one.
 */
describe('#13997 — stat() emits canonical ISO text whatever the dialect materialised', () => {
  /** The instant the live dialects hand out, with observable milliseconds. */
  const PG_INSTANT = new Date('2026-03-04T05:06:07.089Z');
  const ISO_Z = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

  /** A `sys_metadata` row as a live dialect returns it: `updated_at` is a Date. */
  function rowWithStamp(stamp: unknown): Record<string, unknown> {
    return {
      id: 'r_1',
      name: 'account',
      type: 'object',
      metadata: JSON.stringify({ name: 'account' }),
      checksum: 'sha256:abc',
      version: 1,
      created_at: stamp,
      updated_at: stamp,
    };
  }

  it('canonicalises a JS Date into the declared ISO string', async () => {
    const driver = createMockDriver();
    // Cache off: `stat()` memoises, and a cached hit would read back the value
    // this assertion is about without re-running the adapter under test.
    const loader = new DatabaseLoader({ driver, cache: { enabled: false } });

    const row = rowWithStamp(PG_INSTANT);
    // Non-vacuity guard — a fixture that degraded to a string would leave this
    // test green while measuring the shape that was never broken.
    expect(row.updated_at).toBeInstanceOf(Date);
    driver.findOne = vi.fn().mockResolvedValue(row);

    const stats = await loader.stat('object', 'account');

    expect(stats).not.toBeNull();
    expect(typeof stats!.mtime).toBe('string');
    expect(stats!.mtime).toMatch(ISO_Z);
    expect(stats!.mtime).toBe(PG_INSTANT.toISOString());
  });

  it('passes an already-canonical SQLite string through byte-identically', async () => {
    const driver = createMockDriver();
    const loader = new DatabaseLoader({ driver, cache: { enabled: false } });

    const canonical = '2026-03-04T05:06:07.089Z';
    const row = rowWithStamp(canonical);
    expect(typeof row.updated_at).toBe('string');
    driver.findOne = vi.fn().mockResolvedValue(row);

    const stats = await loader.stat('object', 'account');

    // Idempotent: the dialect that was already correct must not be reshaped.
    expect(stats!.mtime).toBe(canonical);
  });
});

/**
 * [#31699 R3-B, epic ruling 6796068023] `email_template` is stored per
 * `(package, name)` and is the one BUNDLED type: one `(package, name)` holds a
 * row per locale, the canonical member (`en-US`) stored as `bundle_member`
 * NULL (`overlayMemberValue`). The loaders' unscoped reads keep one row per
 * `(package, name, member)`, so no member of any slot is dropped.
 *
 * BASE (measured at 460df4af, `email_template` out of
 * `PACKAGE_SLOTTED_STORE_TYPES`): `loadMany` answered every row. At 460df4af
 * (in the set, collapsed one row per name): one alpha bundle answered only
 * `fr-FR`; two packages' bundles answered 1 row of 4.
 *
 * The bundles below are seeded as the store writes them; the save's own
 * member-awareness is pinned in the R4-A describe after this one.
 */
describe('[#31699 R3-B] a bundled type keeps every member of every slot', () => {
  const ALPHA = 'com.alpha.app';
  const BETA = 'com.beta.app';
  let driver: IDataDriver;
  let loader: DatabaseLoader;

  const body = (locale: string, packageId: string | null) =>
    ({ name: 'welcome', locale, subject: `${packageId ?? 'env'} ${locale}`, bodyHtml: '<p/>' });
  const seed = (id: string, packageId: string | null, locale: string, version: number) =>
    driver.create('sys_metadata', {
      id, type: 'email_template', name: 'welcome', state: 'active', version, checksum: id,
      package_id: packageId, bundle_member: locale === 'en-US' ? null : locale,
      metadata: JSON.stringify(body(locale, packageId)),
    });
  const bundle = async (packageId: string, from: number) => {
    await seed(`${packageId}_en`, packageId, 'en-US', from);
    await seed(`${packageId}_fr`, packageId, 'fr-FR', from + 1);
  };
  const subjects = (items: Array<{ subject?: unknown }>) => items.map((item) => item.subject).sort();

  beforeEach(() => {
    driver = createMockDriver();
    loader = new DatabaseLoader({ driver });
  });

  it('one two-locale bundle: loadMany and loadManyKeyed keep both locales (460df4af: only fr-FR)', async () => {
    await bundle(ALPHA, 1);
    expect(subjects(await loader.loadMany('email_template'))).toEqual([`${ALPHA} en-US`, `${ALPHA} fr-FR`]);
    const keyed = await loader.loadManyKeyed('email_template');
    expect(keyed.map((entry) => entry.name)).toEqual(['welcome', 'welcome']);
    expect(subjects(keyed.map((entry) => entry.data))).toEqual([`${ALPHA} en-US`, `${ALPHA} fr-FR`]);
  });

  it('two packages\' bundles: all four rows are kept (460df4af: 1 of 4)', async () => {
    await bundle(ALPHA, 1);
    await bundle(BETA, 3);
    const all = [`${ALPHA} en-US`, `${ALPHA} fr-FR`, `${BETA} en-US`, `${BETA} fr-FR`];
    expect(subjects(await loader.loadMany('email_template'))).toEqual(all);
    expect(subjects((await loader.loadManyKeyed('email_template')).map((entry) => entry.data))).toEqual(all);
  });

  it('CONTROL: one row per (package, name, member) — a member\'s older row is not a second member', async () => {
    await bundle(ALPHA, 1);
    await seed('alpha_fr_old', ALPHA, 'fr-FR', 0);
    expect(subjects(await loader.loadMany('email_template'))).toEqual([`${ALPHA} en-US`, `${ALPHA} fr-FR`]);
  });

  it('a rollback by name with two holders is refused 409 naming both, before any write', async () => {
    await bundle(ALPHA, 1);
    await bundle(BETA, 3);
    const err = await loader.registerRollback('email_template', 'welcome', body('en-US', ALPHA), 1)
      .then(() => undefined, (e: any) => e);
    expect([err?.code, err?.status, err?.refusal?.reason]).toEqual(['RESOURCE_CONFLICT', 409, 'ambiguous-in-environment']);
    expect(err.refusal.candidates).toEqual([
      { kind: 'package', packageId: ALPHA },
      { kind: 'package', packageId: BETA },
    ]);
    expect(driver.update).not.toHaveBeenCalled();
  });

  it('a rollback by name of one slot restores the row of the member its body declares, never another member\'s', async () => {
    await bundle(ALPHA, 1);
    await loader.registerRollback('email_template', 'welcome', { ...body('fr-FR', ALPHA), subject: 'restored fr' }, 1);
    expect(subjects(await loader.loadMany('email_template'))).toEqual([`${ALPHA} en-US`, 'restored fr']);
  });

  it('a delete by name with two holders is refused 409; a delete naming a package takes that package\'s rows only', async () => {
    await bundle(ALPHA, 1);
    await bundle(BETA, 3);
    await expect(loader.delete('email_template', 'welcome')).rejects.toMatchObject({ code: 'RESOURCE_CONFLICT', status: 409 });
    expect(await loader.loadManySlots('email_template')).toHaveLength(4);
    await loader.delete('email_template', 'welcome', { packageId: ALPHA });
    expect(subjects(await loader.loadMany('email_template'))).toEqual([`${BETA} en-US`, `${BETA} fr-FR`]);
  });

  it('a save fills package_id', async () => {
    await loader.save('email_template', 'welcome', { ...body('en-US', ALPHA), _packageId: ALPHA });
    const rows = await driver.find('sys_metadata', { where: { type: 'email_template' } } as never) as Array<Record<string, unknown>>;
    expect(rows.map((row) => row.package_id)).toEqual([ALPHA]);
  });

  it('MemoryLoader: two packages\' templates of one name are both answered by loadMany and loadManyKeyed', async () => {
    const memory = new MemoryLoader();
    await memory.save('email_template', 'welcome', { ...body('en-US', ALPHA), _packageId: ALPHA });
    await memory.save('email_template', 'welcome', { ...body('en-US', BETA), _packageId: BETA });
    expect(subjects(await memory.loadMany('email_template'))).toEqual([`${ALPHA} en-US`, `${BETA} en-US`]);
    expect((await memory.loadManyKeyed('email_template')).map((entry) => entry.name)).toEqual(['welcome', 'welcome']);
  });
});

/**
 * [#31699 R4-A / R4-B, #32422; epic ruling 6799056319] The save of a bundled
 * type stored per `(package, name)` writes the row of the member the body
 * declares, and inserts a member that has no row: never another member's row.
 *
 * BEFORE (measured at f9f589da, same fixtures): the boot priming pass
 * (`MetadataManager.loadMany` then `register` each, as
 * `MetadataPlugin._loadFromFileSystem` does) on a slot holding `en-US` and
 * `fr-FR` replaced the `en-US` row's body with `fr-FR`'s (version 3, a history
 * row); with two packages' rows bound by `package_id` alone, `loadMany`
 * answered alpha's two and the pass inserted a package-less row; a direct save
 * of `fr-FR` into a slot holding `en-US` overwrote the `en-US` row.
 */
describe('[#31699 R4-A] the save of a bundled type writes its own member\'s row', () => {
  const ALPHA = 'com.alpha.app';
  const BETA = 'com.beta.app';
  let driver: IDataDriver;

  const body = (locale: string, packageId: string, stamped: boolean) => ({
    name: 'welcome', locale, subject: `${packageId} ${locale}`, bodyHtml: '<p/>',
    ...(stamped ? { _packageId: packageId } : {}),
  });
  // Bound by the `package_id` column; the body stamped or not (the protocol writes none).
  const seed = (packageId: string, locale: string, version: number, stamped: boolean) =>
    driver.create('sys_metadata', {
      id: `${packageId}_${locale}`, type: 'email_template', name: 'welcome', state: 'active', version,
      checksum: `${packageId}_${locale}`, package_id: packageId, bundle_member: locale === 'en-US' ? null : locale,
      metadata: JSON.stringify(body(locale, packageId, stamped)),
    });
  const stored = async (type = 'email_template') =>
    ((await driver.find('sys_metadata', { where: { type } } as never)) as Array<Record<string, any>>)
      .map((row) => [row.package_id ?? null, row.bundle_member ?? null, JSON.parse(row.metadata).subject ?? JSON.parse(row.metadata).label])
      .sort((a, b) => String(a).localeCompare(String(b)));
  const manager = () => {
    const m = new MetadataManager({ formats: ['json'], loaders: [] });
    m.registerLoader(new DatabaseLoader({ driver }));
    return m;
  };
  /** Each `loadMany` item registered back WITHOUT the R5-A source skip: the pass as it ran before, or any other caller. */
  const prime = async (m: MetadataManager) => {
    for (const item of (await m.loadMany('email_template')) as Array<{ name?: string }>) {
      if (item?.name) await m.register('email_template', item.name, item, { notify: false });
    }
  };

  beforeEach(() => {
    driver = createMockDriver();
  });

  for (const stamped of [true, false]) {
    it(`the priming pass leaves a two-member slot's rows unchanged (bodies ${stamped ? 'stamped' : 'bound by the column only'}; BEFORE: en-US overwritten by fr-FR)`, async () => {
      await seed(ALPHA, 'en-US', 1, stamped);
      await seed(ALPHA, 'fr-FR', 2, stamped);
      const before = await stored();
      await prime(manager());
      expect(await stored()).toEqual(before);
      expect(driver.update).not.toHaveBeenCalled();
      expect(driver.create).toHaveBeenCalledTimes(2);
    });
  }

  it('R4-B: rows bound by the column only — `loadMany` keeps two packages\' same member apart, and the priming pass writes nothing (BEFORE: alpha\'s two only, and a package-less row inserted)', async () => {
    await seed(ALPHA, 'en-US', 1, false);
    await seed(ALPHA, 'fr-FR', 2, false);
    await seed(BETA, 'en-US', 3, false);
    await seed(BETA, 'fr-FR', 4, false);
    const m = manager();
    const items = (await m.loadMany('email_template')) as Array<{ subject: string; _packageId?: string }>;
    expect(items.map((item) => [item._packageId, item.subject]).sort()).toEqual([
      [ALPHA, `${ALPHA} en-US`], [ALPHA, `${ALPHA} fr-FR`], [BETA, `${BETA} en-US`], [BETA, `${BETA} fr-FR`],
    ]);
    const before = await stored();
    await prime(m);
    expect(await stored()).toEqual(before);
    expect(driver.update).not.toHaveBeenCalled();
    expect(driver.create).toHaveBeenCalledTimes(4);
  });

  it('a direct save of fr-FR into a slot holding en-US inserts the fr-FR row; the en-US row is untouched; a second fr-FR save updates its own row (BEFORE: the en-US row overwritten)', async () => {
    await seed(ALPHA, 'en-US', 1, true);
    const loader = new DatabaseLoader({ driver });
    await loader.save('email_template', 'welcome', body('fr-FR', ALPHA, true));
    expect(await stored()).toEqual([[ALPHA, null, `${ALPHA} en-US`], [ALPHA, 'fr-FR', `${ALPHA} fr-FR`]]);
    await loader.save('email_template', 'welcome', { ...body('fr-FR', ALPHA, true), subject: 'fr again' });
    expect(await stored()).toEqual([[ALPHA, null, `${ALPHA} en-US`], [ALPHA, 'fr-FR', 'fr again']]);
  });

  it('CONTROL: an unbundled slotted type (agent) still saves to its one row per slot', async () => {
    const loader = new DatabaseLoader({ driver });
    await loader.save('agent', 'helper', { name: 'helper', label: 'v1', _packageId: ALPHA });
    await loader.save('agent', 'helper', { name: 'helper', label: 'v2', _packageId: ALPHA });
    expect(await stored('agent')).toEqual([[ALPHA, null, 'v2']]);
  });
});

/**
 * [#31699 R5-A; epic ruling 6801410166] The boot priming pass
 * (`MetadataPlugin._loadFromFileSystem`, run for real here over a
 * `DatabaseLoader`) never writes an item back into the loader it read it from;
 * an item read from another loader still seeds the database loader.
 *
 * BEFORE (measured at cfb8f300, same fixtures): a package's `en-US` row beside
 * a package-less `en-US` row was overwritten with the package-less body
 * (version 3, one update); beside a package-less `fr-FR` row, a package-bound
 * copy of it was inserted; a file-system item seeded one row (the same with
 * the source skip ablated, and after it).
 */
describe('[#31699 R5-A] the priming pass never writes back a row it read from the same loader', () => {
  const ALPHA = 'com.alpha.app';
  let driver: IDataDriver;
  const seed = (id: string, packageId: string | null, locale: string, subject: string) =>
    driver.create('sys_metadata', {
      id, type: 'email_template', name: 'welcome', state: 'active', version: 1, checksum: id,
      package_id: packageId, bundle_member: locale === 'en-US' ? null : locale,
      metadata: JSON.stringify({ name: 'welcome', locale, subject, bodyHtml: '<p/>' }),
    });
  const stored = async () =>
    ((await driver.find('sys_metadata', { where: { type: 'email_template' } } as never)) as Array<Record<string, any>>)
      .map((row) => [row.package_id ?? null, row.bundle_member ?? null, JSON.parse(row.metadata).subject])
      .sort((a, b) => String(a).localeCompare(String(b)));
  /** The real pass over `loaders`; the plugin's own file-system loader is kept only with a `rootDir`. */
  const bootPass = async (loaders: DatabaseLoader[], options: { rootDir?: string; packageId?: string } = {}) => {
    const plugin = new MetadataPlugin({ ...options, watch: false, filesystemLoader: true, config: { bootstrap: 'eager' } });
    const manager = (plugin as any).manager as MetadataManager;
    const fileSystem = options.rootDir ? [...(manager as any).loaders.values()] : [];
    (manager as any).loaders.clear();
    for (const loader of [...fileSystem, ...loaders]) manager.registerLoader(loader);
    await (plugin as any)._loadFromFileSystem({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() } });
    return manager;
  };
  /** What the manager's registry holds for `type`. */
  const registered = (manager: MetadataManager, type: string) => [...((manager as any).registry.get(type)?.values() ?? [])];

  beforeEach(() => {
    driver = createMockDriver();
  });

  it('a package\'s en-US row beside a package-less en-US row: both unchanged, no update, no insert (BEFORE: the package\'s row overwritten)', async () => {
    await seed('alpha_en', ALPHA, 'en-US', 'alpha own');
    await seed('env_en', null, 'en-US', 'env older');
    const before = await stored();
    await bootPass([new DatabaseLoader({ driver })]);
    expect(await stored()).toEqual(before);
    expect(driver.update).not.toHaveBeenCalled();
    expect(driver.create).toHaveBeenCalledTimes(2);
  });

  it('the member-absent neighbour: a package\'s en-US row beside a package-less fr-FR row inserts nothing (BEFORE: a package-bound fr-FR copy inserted)', async () => {
    await seed('alpha_en', ALPHA, 'en-US', 'alpha own');
    await seed('env_fr', null, 'fr-FR', 'env fr');
    const before = await stored();
    await bootPass([new DatabaseLoader({ driver })]);
    expect(await stored()).toEqual(before);
    expect(driver.update).not.toHaveBeenCalled();
    expect(driver.create).toHaveBeenCalledTimes(2);
  });

  it('CONTROL: a file-system item still seeds the database loader', async () => {
    const rootDir = mkdtempSync(join(tmpdir(), 'r5a-'));
    try {
      mkdirSync(join(rootDir, 'email_template'));
      writeFileSync(join(rootDir, 'email_template', 'welcome.email-template.json'), JSON.stringify({ name: 'welcome', locale: 'en-US', subject: 'from file', bodyHtml: '<p/>' }));
      await bootPass([new DatabaseLoader({ driver })], { rootDir, packageId: ALPHA });
      expect(await stored()).toEqual([[ALPHA, null, 'from file']]);
      expect(vi.mocked(driver.create).mock.calls.map(([table]) => table)).toEqual(['sys_metadata', 'sys_metadata_history']);
      expect(driver.update).not.toHaveBeenCalled();
    } finally {
      rmSync(rootDir, { recursive: true, force: true });
    }
  });

  // [R7-A; epic ruling 6809488921] The one write the skip still lets reach the source loader.
  const seedAgent = (body: Record<string, unknown>) =>
    driver.create('sys_metadata', {
      id: 'legacy', type: 'agent', name: 'helper', state: 'active', version: 1, checksum: 'legacy', source: 'database',
      package_id: null, metadata: JSON.stringify({ name: 'helper', label: 'Helper', ...body }),
    });
  const agentRow = async () => (await driver.findOne('sys_metadata', { where: { type: 'agent' } } as never)) as Record<string, any>;

  it('[R7-A] an agent legacy row (empty column, body naming its package by its own `packageId`): the column is bound, body, version and history unchanged', async () => {
    await seedAgent({ packageId: ALPHA });
    const before = await agentRow();
    await bootPass([new DatabaseLoader({ driver })], { packageId: 'com.host.app' });
    expect(await agentRow()).toEqual({ ...before, package_id: ALPHA });
    expect(vi.mocked(driver.update).mock.calls).toEqual([['sys_metadata', 'legacy', { package_id: ALPHA }]]);
    expect(driver.create).toHaveBeenCalledTimes(1);
  });

  /**
   * [#32985; maintainer decision 2026-11-14] A body that names its package by
   * the `_packageId` stamp alone may be the environment's row a 17.0.0–18.3.0
   * boot stamped with the host; binding the column would make it the host's
   * for every reader of `package_id`. FROM bound (R7-A) TO left, for the host's
   * stamp and any other package's alike: the row alone cannot tell them apart.
   */
  it.each([['the host\'s', 'com.host.app'], ['another package\'s', ALPHA]] as const)('[#32985] an agent legacy row (empty column, body naming %s package by the `_packageId` stamp alone): not bound, no update, read as before (BEFORE: the column bound to the stamp\'s package)', async (_whose, stamp) => {
    await seedAgent({ _packageId: stamp, _provenance: 'package' });
    const before = await agentRow();
    const manager = await bootPass([new DatabaseLoader({ driver })], { packageId: 'com.host.app' });
    expect(await agentRow()).toEqual(before);
    expect(driver.update).not.toHaveBeenCalled();
    expect(registered(manager, 'agent')).toEqual([{ name: 'helper', label: 'Helper', _packageId: stamp, _provenance: 'package' }]);
  });

  /**
   * [#32985] What skipping the stamp-only bind costs a genuine legacy row: a
   * row of a package's item whose code still ships is bound by that item's own
   * save, the column only, on the boot that reads both.
   */
  it('[#32985] CONTROL a legacy row the host\'s file item seeded (empty column, the host\'s stamp alone): the file item\'s own save binds its column on the next boot, body and version unchanged', async () => {
    const rootDir = mkdtempSync(join(tmpdir(), 'e2-32985-'));
    try {
      mkdirSync(join(rootDir, 'email_template'));
      const body = { name: 'welcome', locale: 'en-US', subject: 'from file', bodyHtml: '<p/>' };
      writeFileSync(join(rootDir, 'email_template', 'welcome.email-template.json'), JSON.stringify(body));
      await driver.create('sys_metadata', {
        id: 'seeded', type: 'email_template', name: 'welcome', state: 'active', version: 1, checksum: 'seeded', source: 'database',
        package_id: null, metadata: JSON.stringify({ ...body, _packageId: ALPHA, _provenance: 'package' }),
      });
      await bootPass([new DatabaseLoader({ driver })], { rootDir, packageId: ALPHA });
      const row = (await driver.findOne('sys_metadata', { where: { type: 'email_template' } } as never)) as Record<string, any>;
      expect([row.id, row.package_id, row.version, JSON.parse(row.metadata).subject]).toEqual(['seeded', ALPHA, 1, 'from file']);
      expect(vi.mocked(driver.update).mock.calls.map(([, id, data]) => [id, data])).toEqual([['seeded', { package_id: ALPHA }]]);
    } finally {
      rmSync(rootDir, { recursive: true, force: true });
    }
  });

  it('[R7-A, R7-B] a package-less row on a host with a packageId stays package-less, no update; the loader\'s cache keeps it unstamped', async () => {
    await seedAgent({});
    const before = await agentRow();
    const loader = new DatabaseLoader({ driver });
    await bootPass([loader], { packageId: ALPHA });
    expect(await agentRow()).toEqual(before);
    expect(driver.update).not.toHaveBeenCalled();
    expect(driver.create).toHaveBeenCalledTimes(1);
    expect(await loader.loadMany('agent')).toEqual([{ name: 'helper', label: 'Helper' }]);
  });

  // [#32488 item 3, R8-A; contract record 6811135944] The bind takes the loader's own rows only.
  it('[#32488 item 3] another writer\'s row (source other than database, empty column, copied stamp): never bound (BEFORE: bound to the copied package)', async () => {
    await driver.create('sys_metadata', {
      id: 'legacy', type: 'agent', name: 'helper', state: 'active', version: 1, checksum: 'legacy', source: 'api',
      package_id: null, metadata: JSON.stringify({ name: 'helper', label: 'Helper', _packageId: ALPHA }),
    });
    const before = await agentRow();
    await bootPass([new DatabaseLoader({ driver })], { packageId: 'com.host.app' });
    expect(await agentRow()).toEqual(before);
    expect(driver.update).not.toHaveBeenCalled();
  });

  /**
   * [#32488 R7-C; epic ruling 6809488921] A file item and the row it seeded
   * under the host's package: the boot after a file edit registers the file's
   * body. BEFORE (measured at 27abd458, same fixture): the second boot's
   * registry held `v1` while the row held `v2` (version 2); the third held `v2`.
   */
  it('[#32488 R7-C] a file edited from v1 to v2: the next boot registers v2, and the row it seeded holds v2 (BEFORE: v1 registered)', async () => {
    const rootDir = mkdtempSync(join(tmpdir(), 'r7c-'));
    try {
      mkdirSync(join(rootDir, 'email_template'));
      const file = join(rootDir, 'email_template', 'welcome.email-template.json');
      const write = (subject: string) => writeFileSync(file, JSON.stringify({ name: 'welcome', locale: 'en-US', subject, bodyHtml: '<p/>' }));
      write('v1');
      await bootPass([new DatabaseLoader({ driver })], { rootDir, packageId: ALPHA });
      write('v2');
      const manager = await bootPass([new DatabaseLoader({ driver })], { rootDir, packageId: ALPHA });
      expect(registered(manager, 'email_template').map((item) => item.subject)).toEqual(['v2']);
      expect(((await manager.get('email_template', 'welcome')) as { subject?: string }).subject).toBe('v2');
      expect(await stored()).toEqual([[ALPHA, null, 'v2']]);
      const row = (await driver.findOne('sys_metadata', { where: { type: 'email_template' } } as never)) as Record<string, any>;
      expect(row.version).toBe(2);
    } finally {
      rmSync(rootDir, { recursive: true, force: true });
    }
  });
});

/**
 * [#32791, #32812; ADR-0150 D3/D4, regression of #32560] On a host that
 * declares its package, the boot priming pass stamped a package-less stored
 * row with the host's package before it registered it (`applyProtection`), so
 * the registry held that row in the host's slot. A read naming no package of
 * an action name is judged over the registry and the loaders (#32560's
 * `judgesLoaderSlots`), and the loaders still store the row package-less: one
 * row was counted twice, as the host's package and as the environment, and
 * the refusal named a holder that does not exist. #32791 corrected the count
 * right after the pass; after a write that carries no package the host was
 * named again (#32812). The pass now leaves a package-less stored row of a
 * type stored per `(package, name)` unstamped (`unstampedStoredRow` in
 * `plugin.ts`), so the registry files it where the store files any write
 * that carries no package (the name's one holder's customization, else the
 * environment's own item), whatever package the host declares.
 *
 * BEFORE (`main` before #32791, with #32676): each case below not marked
 * CONTROL was refused naming `com.host.app`. The CONTROLs answer on that
 * `main` as here. Where #32812 moved a #32791 pin, its comment names the
 * FROM (`main` `25ee5076`) and the TO, which is the cell's answer on a host
 * that declares no package. The comments and titles of the unmoved pins
 * (the "stamped row", its overwrite mark, the judged view's filing, the
 * earlier heads they cite) describe #32791's read-time mechanism, which
 * #32812 removed; their answers hold unchanged with the row unstamped.
 */
describe('[#32791] a stored package-less row the boot pass files under the host\'s package is one holder of an action name, not two', () => {
  const ALPHA = 'com.alpha.app';
  const BETA = 'com.beta.app';
  const HOST = 'com.host.app';
  const UNBUNDLED = [...PACKAGE_SLOTTED_STORE_TYPES].filter((type) => !isBundledStoreType(type));
  /** [#31699 PR 2, PR 3] The unbundled slotted types the boot pass reads: every one but `webhook` and `connector`, which the registry the pass walks does not list. */
  const BOOT_PASS_READS = UNBUNDLED.filter((type) => DEFAULT_METADATA_TYPE_REGISTRY.some((entry) => entry.type === type));
  let driver: IDataDriver;

  /** A row of `helper` bound to `packageId` by the column, or package-less for `null`. */
  const seed = (type: string, packageId: string | null, version: number, body: Record<string, unknown> = {}) =>
    driver.create('sys_metadata', {
      id: `${type}_${packageId ?? 'env'}_${version}`, type, name: 'helper', state: 'active', version, checksum: `${type}_${packageId ?? 'env'}_${version}`,
      source: 'database', package_id: packageId, metadata: JSON.stringify({ name: 'helper', label: packageId ?? 'env', ...body }),
    });
  /**
   * The real pass (`MetadataPlugin._loadFromFileSystem`) over one database
   * loader, on a host that declares `hostPackage`; `inMemory` packages' items
   * of `helper` are registered in memory before it. `passes` runs it that
   * many times on the same manager, the loader's cache kept between runs or
   * dropped (`keepCache`).
   */
  const bootPass = async (hostPackage?: string, inMemory: InMemory[] = [], passes = 1, keepCache = false) => {
    const plugin = new MetadataPlugin({ ...(hostPackage ? { packageId: hostPackage } : {}), watch: false, filesystemLoader: true, config: { bootstrap: 'eager' } });
    const m = (plugin as any).manager as MetadataManager;
    (m as any).loaders.clear();
    const loader = new DatabaseLoader({ driver });
    m.registerLoader(loader);
    for (const item of inMemory) registerOwn(m, item);
    for (let pass = 0; pass < passes; pass++) {
      if (pass > 0 && !keepCache) loader.invalidateAll();
      await (plugin as any)._loadFromFileSystem({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() } });
    }
    return m;
  };
  /** A package's own item of `helper` in memory: the package, or the package and the object it binds. */
  type InMemory = string | readonly [packageId: string, objectName: string];
  /** `item`'s package's own item of `helper`, registered in memory (code), bound to its object when it names one. */
  const registerOwn = (m: MetadataManager, item: InMemory) => {
    const [packageId, objectName] = typeof item === 'string' ? [item] : item;
    return m.registerInMemory('action', 'helper', { name: 'helper', label: `${packageId} code`, _packageId: packageId, ...(objectName ? { objectName } : {}) });
  };
  /** What a read answers: the item's label, or the refusal's code, status, reason and candidates, in the order the refusal names them. */
  const answerOf = async (read: () => Promise<unknown>) => {
    try {
      const data = await read();
      const item = data !== null && typeof data === 'object' && 'degraded' in data ? (data as { data?: unknown }).data : data;
      return (item as { label?: string } | undefined)?.label;
    } catch (e: any) {
      return [e?.code, e?.status, e?.refusal?.reason, ...(e?.refusal?.candidates ?? []).map((c: any) => c.packageId ?? c.kind)];
    }
  };
  const answer = (m: MetadataManager, type: string, packageId?: string) => answerOf(() => m.get(type, 'helper', packageId));
  /** The bare read, and `getDiagnosed`'s, which agree. */
  const bareAnswers = async (m: MetadataManager) => [await answer(m, 'action'), await answerOf(() => m.getDiagnosed('action', 'helper'))];
  type Row = readonly [packageId: string | null, objectName?: string];
  /** Seeds `rows` of `helper` in save order (the version), each bound to its object when it names one. */
  const seedRows = async (rows: readonly Row[]) => {
    for (const [i, [packageId, objectName]] of rows.entries()) await seed('action', packageId, i + 1, objectName ? { objectName } : {});
  };
  const REFUSED = (...candidates: string[]) => ['RESOURCE_CONFLICT', 409, 'ambiguous-in-environment', ...candidates];
  const registryKeys = (m: MetadataManager, type: string) => [...((m as any).registry.get(type)?.keys() ?? [])].sort();

  beforeEach(() => {
    driver = createMockDriver();
  });

  it('action, one package\'s row and a package-less row saved last (that holder\'s customization), on a host declaring another package: the bare read answers the package-less row, and getDiagnosed agrees (BEFORE: 409 naming the holder, the host and the environment)', async () => {
    await seed('action', ALPHA, 1);
    await seed('action', null, 2);
    const m = await bootPass(HOST);
    // [#32812] FROM `main` `25ee5076`: the host's key (`com.host.app` and
    // `helper` joined by a NUL), and the read naming the holder answering
    // ALPHA's own row. TO: the row unstamped, filed in the name's bare slot,
    // the holder's customization, as on a host that declares no package.
    expect(registryKeys(m, 'action'), 'the pass leaves the row package-less').toEqual(['helper']);
    expect(await answer(m, 'action')).toBe('env');
    const diagnosed = await m.getDiagnosed('action', 'helper');
    expect([(diagnosed.data as { label?: string } | undefined)?.label, diagnosed.degraded]).toEqual(['env', false]);
    expect(await answer(m, 'action', ALPHA), 'a read naming the holder answers its customization').toBe('env');
    expect(await answer(m, 'action', HOST), 'a read naming the host, as before').toBe('env');
  });

  /**
   * Which slots the pass fills for a name two packages hold is the pass's own
   * rule (#32676's pass primes every holder and leaves the package-less row
   * package-less); the read's holders are what this case pins.
   */
  it('CONTROL action, two packages\' rows (or a package\'s and the host\'s own) and a package-less row saved last: the bare read is refused naming both and the environment, never a host that holds nothing', async () => {
    const cells: Array<[string, readonly Row[], unknown]> = [
      [HOST, [[ALPHA], [BETA], [null]], REFUSED(ALPHA, BETA, 'environment')],
      [HOST, [[ALPHA, 'account'], [BETA, 'account'], [null, 'account']], REFUSED(ALPHA, BETA, 'environment')],
      [HOST, [[ALPHA, 'account'], [BETA, 'contact'], [null]], REFUSED(ALPHA, BETA, 'environment')],
      [ALPHA, [[ALPHA, 'account'], [BETA, 'contact'], [null]], REFUSED(ALPHA, BETA, 'environment')],
      [HOST, [[ALPHA], [HOST], [null]], REFUSED(ALPHA, HOST, 'environment')],
    ];
    const seen: unknown[] = [];
    for (const [hostPackage, rows] of cells) {
      driver = createMockDriver();
      await seedRows(rows);
      seen.push(await bareAnswers(await bootPass(hostPackage)));
    }
    expect(seen).toEqual(cells.map(([, , expected]) => [expected, expected]));
  });

  it('action, a package\'s row bound to an object and an object-less package-less row saved last, on a host declaring another package: the bare read answers the environment\'s own item (BEFORE: 409 naming the package and the host)', async () => {
    await seed('action', ALPHA, 1, { objectName: 'account' });
    await seed('action', null, 2);
    const m = await bootPass(HOST);
    // [#32812] FROM `main` `25ee5076`: the host's key. TO: the bare slot.
    // [#32681] …beside ALPHA's own `account` key: the object-less row is not
    // ALPHA's customization (ALPHA binds the name to `account`), so the plural
    // read keeps both rows and the pass registers both, FROM the bare slot
    // alone (the fold kept the row saved last).
    expect(registryKeys(m, 'action')).toEqual([`${ALPHA}\u0000account\u0001helper`, 'helper']);
    expect(await bareAnswers(m)).toEqual(['env', 'env']);
  });

  /**
   * [#32791, review B1] One package binding the name to two objects is one
   * holder, and the read answers its item written last (#32244) — here the
   * package-less row, that holder's customization of the object it binds, so
   * the row filed in the judged view keeps the write order of the registry
   * slot the pass filled. BEFORE (this branch at `003d6480`, the row filed
   * with no order): the package's other row; on main: `409` naming the host.
   */
  it('action, one package binding the name to two objects and a package-less row saved last, on a host declaring another package: the bare read answers the package-less row, the row written last, in either order of the package\'s rows', async () => {
    const seen: unknown[] = [];
    for (const rows of [
      [[ALPHA, 'account'], [ALPHA, 'contact'], [null, 'account']],
      [[ALPHA, 'contact'], [ALPHA, 'account'], [null, 'account']],
      [[ALPHA], [ALPHA, 'account'], [null]],
      [[ALPHA, 'account'], [ALPHA], [null]],
    ] as const) {
      driver = createMockDriver();
      await seedRows(rows);
      seen.push(await bareAnswers(await bootPass(HOST)));
    }
    expect(seen).toEqual([['env', 'env'], ['env', 'env'], ['env', 'env'], ['env', 'env']]);
  });

  /**
   * [#32791] A package-less row bound to an object, beside one package's row
   * on a host declaring another package: counted once, as the store files it
   * — the holder's customization of the object it binds, or the
   * environment's own item where the package binds the name otherwise.
   */
  it('action, a package-less row bound to an object beside one package\'s row, on a host declaring another package: the bare read answers the package-less row, and getDiagnosed agrees', async () => {
    const seen: unknown[] = [];
    for (const rows of [[[ALPHA, 'account'], [null, 'account']], [[ALPHA], [null, 'account']]] as const) {
      driver = createMockDriver();
      await seedRows(rows);
      seen.push(await bareAnswers(await bootPass(HOST)));
    }
    expect(seen).toEqual([['env', 'env'], ['env', 'env']]);
  });

  /**
   * [#32791, review B2] On a host declaring no package the pass stamps
   * nothing, and the registry's own write rule files the package-less row in
   * the slot of the name's one holder then (D4: its customization). That slot
   * is a holder — only a slot whose package the row is stamped with is the
   * row. BEFORE (this branch at `003d6480`): the package-less row, a pick
   * between two packages; main answers as here.
   */
  it('CONTROL action, a package\'s item in memory before the pass, a package-less row and a second package\'s item, on a host declaring no package: the bare read is refused naming both packages and the environment', async () => {
    await seedRows([[BETA], [null]]);
    const stored = await bootPass(undefined, [ALPHA]);
    expect(await answer(stored, 'action', ALPHA), 'the row is ALPHA\'s customization').toBe('env');
    expect(await bareAnswers(stored)).toEqual([REFUSED(ALPHA, BETA, 'environment'), REFUSED(ALPHA, BETA, 'environment')]);

    driver = createMockDriver();
    await seedRows([[null]]);
    const inMemory = await bootPass(undefined, [ALPHA]);
    registerOwn(inMemory, BETA);
    expect(await bareAnswers(inMemory)).toEqual([REFUSED(ALPHA, BETA, 'environment'), REFUSED(ALPHA, BETA, 'environment')]);
  });

  /** One composition: the host's package, the stored rows, items in memory before the pass, and after it. */
  type InMemoryCell = [hostPackage: string | undefined, rows: Row[], before: InMemory[], after: InMemory[]];
  const bareAfterPass = async ([hostPackage, rows, before, after]: InMemoryCell, passes = 1, keepCache = false) => {
    driver = createMockDriver();
    await seedRows(rows);
    const m = await bootPass(hostPackage, before, passes, keepCache);
    for (const item of after) registerOwn(m, item);
    return bareAnswers(m);
  };
  /**
   * Each cell's bare reads after the pass ran twice on one manager, the
   * loader's cache dropped and then kept between the runs, beside the
   * refusal naming the cell's candidates, which each read should give.
   */
  const afterTwoPasses = async (cells: [InMemoryCell, string[]][]) => {
    const seen: unknown[] = [];
    const expected: unknown[] = [];
    for (const keepCache of [false, true]) {
      for (const [cell, candidates] of cells) {
        seen.push(await bareAfterPass(cell, 2, keepCache));
        expected.push([REFUSED(...candidates), REFUSED(...candidates)]);
      }
    }
    return { seen, expected };
  };

  /**
   * [#32791] A package's item registered in memory, and the package-less row
   * the pass registers: the row is counted once, never with the host's
   * package beside it. BEFORE (main before #32791): refused naming the
   * host's package too. [#32812] FROM `main` `25ee5076`, the first cell
   * (ALPHA's item registered after the pass) answered the package-less row;
   * TO: ALPHA's item, the answer on a host that declares no package or ALPHA
   * (the by-host difference #32752 tracked is gone).
   */
  it('action, one package\'s item in memory beside the package-less row the pass registers: the row is counted once, and a host that declares another package answers as one that declares none', async () => {
    const cells: InMemoryCell[] = [
      [HOST, [[null]], [], [ALPHA]],
      [HOST, [[null]], [ALPHA], []],
      [ALPHA, [[null]], [HOST], []],
    ];
    const seen: unknown[] = [];
    for (const cell of cells) seen.push(await bareAfterPass(cell));
    expect(seen).toEqual([[`${ALPHA} code`, `${ALPHA} code`], ['env', 'env'], ['env', 'env']]);
    expect(await bareAfterPass([undefined, [[null]], [], [ALPHA]]), 'the same cell on a host that declares no package').toEqual([`${ALPHA} code`, `${ALPHA} code`]);
  });

  it('action, two packages\' items in memory beside the package-less row the pass stamped, in either order: the bare read is refused naming both and the environment, never the host (BEFORE: the host named too)', async () => {
    const seen: unknown[] = [];
    for (const cell of [
      [HOST, [[BETA], [null]], [ALPHA], []],
      [HOST, [[null]], [ALPHA], [BETA]],
      [HOST, [[null]], [ALPHA, BETA], []],
    ] as InMemoryCell[]) seen.push(await bareAfterPass(cell));
    const refused = REFUSED(ALPHA, BETA, 'environment');
    expect(seen).toEqual([[refused, refused], [refused, refused], [refused, refused]]);
  });

  /**
   * [#32791, epic ruling B] The pass's own write of the stamped row can
   * replace an item the host's package held in memory before it. That item's
   * package held the name, so its slot is a holder, not only the row: beside
   * a second package's row or item the name has two holders and the bare
   * read is refused, as on main (D4 makes the row a customization only of a
   * name exactly one package holds). Beside no other package, the row is
   * the one holder's. BEFORE (this branch at `031037638d`, the slot set
   * aside): the package-less row, a pick between two packages.
   */
  it('CONTROL action, the stamped row replacing the host\'s package\'s item in memory, beside a second package\'s row or item in either order: the bare read is refused naming both packages and the environment', async () => {
    const seen: unknown[] = [];
    for (const cell of [
      [ALPHA, [[BETA], [null]], [ALPHA], []],
      [ALPHA, [[null], [BETA]], [ALPHA], []],
      [ALPHA, [[null]], [ALPHA], [BETA]],
      [ALPHA, [[null]], [ALPHA, BETA], []],
      [ALPHA, [[null]], [BETA, ALPHA], []],
      [HOST, [[ALPHA], [null]], [HOST], []],
    ] as InMemoryCell[]) seen.push(await bareAfterPass(cell));
    const refused = (...candidates: string[]) => [REFUSED(...candidates), REFUSED(...candidates)];
    expect(seen).toEqual([
      refused(ALPHA, BETA, 'environment'),
      refused(ALPHA, BETA, 'environment'),
      refused(ALPHA, BETA, 'environment'),
      refused(ALPHA, BETA, 'environment'),
      refused(BETA, ALPHA, 'environment'),
      refused(HOST, ALPHA, 'environment'),
    ]);
  });

  /**
   * [#32791, review S3] The pass run again on the same manager hands out a
   * new row object, which replaces the marked row in the host's slot. The
   * new row carries the mark, so ruling B's compositions (and r1's S1(c)
   * cell, in either save order) stay refused, with the loader's cache kept
   * or dropped between the runs, as on main. Without the carried mark the
   * slot was set aside and the read answered the package-less row.
   */
  it('CONTROL action, the pass run twice on the same manager after the stamped row replaced the host\'s package\'s item in memory, beside a second package\'s row or item: still refused naming both packages and the environment (review S3)', async () => {
    const cells: [InMemoryCell, string[]][] = [
      [[ALPHA, [[BETA], [null]], [ALPHA], []], [ALPHA, BETA, 'environment']],
      [[ALPHA, [[null], [BETA]], [ALPHA], []], [ALPHA, BETA, 'environment']],
      [[ALPHA, [[null]], [ALPHA], [BETA]], [ALPHA, BETA, 'environment']],
      [[ALPHA, [[null]], [ALPHA, BETA], []], [ALPHA, BETA, 'environment']],
      [[ALPHA, [[null]], [BETA, ALPHA], []], [BETA, ALPHA, 'environment']],
      [[HOST, [[ALPHA], [null]], [HOST], []], [HOST, ALPHA, 'environment']],
      [[HOST, [[null], [ALPHA]], [HOST], []], [HOST, ALPHA, 'environment']],
    ];
    const { seen, expected } = await afterTwoPasses(cells);
    expect(seen).toEqual(expected);
  });

  /**
   * [#32791, review S3, epic ruling of 22:50Z] The same two runs of the pass
   * on one manager, over the shapes the epic read measured beside ruling
   * B's: the packages swapped (a host declaring BETA), the rows and the
   * host's package's item bound to objects (ALPHA's item and the package-less
   * row on `account`, BETA's row on `contact`), and review B2's two cells on
   * a host declaring no package. Each is refused as after one pass, and as
   * on main. Without the carried mark the first two answered the package-less
   * row; B2's two are held by the carried mark and by the stamp condition
   * alike, so they answered the row only with both removed.
   */
  it('CONTROL action, the pass run twice on the same manager with the packages swapped, with the rows and the item in memory bound to objects, and in review B2\'s two cells on a host declaring no package: still refused (review S3)', async () => {
    const { seen, expected } = await afterTwoPasses([
      [[BETA, [[ALPHA], [null]], [BETA], []], [BETA, ALPHA, 'environment']],
      [[ALPHA, [[BETA, 'contact'], [null, 'account']], [[ALPHA, 'account']], []], [ALPHA, BETA]],
      [[undefined, [[BETA], [null]], [ALPHA], []], [ALPHA, BETA, 'environment']],
      [[undefined, [[null]], [ALPHA], [BETA]], [ALPHA, BETA, 'environment']],
    ]);
    expect(seen).toEqual(expected);
  });

  it('CONTROL action, the pass run twice on the same manager after the stamped row replaced the host\'s package\'s item in memory, beside no other package: the bare read still answers the package-less row (review S3)', async () => {
    const seen: unknown[] = [];
    for (const keepCache of [false, true]) seen.push(await bareAfterPass([ALPHA, [[null]], [ALPHA], []], 2, keepCache));
    expect(seen).toEqual([['env', 'env'], ['env', 'env']]);
  });

  it('CONTROL action, the stamped row replacing the host\'s package\'s item in memory, beside no other package: the bare read answers the package-less row', async () => {
    expect(await bareAfterPass([ALPHA, [[null]], [ALPHA], []])).toEqual(['env', 'env']);
  });

  /**
   * [#32791, review N1; #32812] The package-less row removed from the table
   * behind the manager: the registry's copy is counted as the one holder's
   * customization, as on a host that declares no package. FROM `main`
   * `25ee5076`: refused naming the host's package, which holds nothing, and
   * ALPHA. TO: the registry's copy.
   */
  it('action, the package-less row removed from the table behind the manager after the pass: the host\'s package is never a holder, as on a host that declares none', async () => {
    const seen: unknown[] = [];
    for (const hostPackage of [HOST, undefined]) {
      driver = createMockDriver();
      await seedRows([[ALPHA], [null]]);
      const m = await bootPass(hostPackage);
      seen.push(await bareAnswers(m));
      await driver.delete('sys_metadata', 'action_env_2');
      for (const loader of (m as any).loaders.values()) (loader as DatabaseLoader).invalidateAll();
      seen.push(await bareAnswers(m));
    }
    expect(seen).toEqual([['env', 'env'], ['env', 'env'], ['env', 'env'], ['env', 'env']]);
  });

  it('CONTROL every by-package type, one package\'s row and a package-less row: the bare read answers the row the pass registered — the package-less row saved last, the holder\'s row saved last — on a host declaring no package, the holder, or another (action\'s package-less row saved last on another host: the first case)', async () => {
    const seen: unknown[] = [];
    const cells = (type: string, order: string) =>
      [undefined, ALPHA, HOST].filter((hostPackage) => !(type === 'action' && order === 'package-less row saved last' && hostPackage === HOST));
    for (const type of BOOT_PASS_READS) {
      for (const order of ['package-less row saved last', 'package-less row saved first'] as const) {
        for (const hostPackage of cells(type, order)) {
          driver = createMockDriver();
          if (order === 'package-less row saved last') {
            await seed(type, ALPHA, 1);
            await seed(type, null, 2);
          } else {
            await seed(type, null, 1);
            await seed(type, ALPHA, 2);
          }
          seen.push([type, order, hostPackage ?? 'no host package', await answer(await bootPass(hostPackage), type)]);
        }
      }
    }
    expect(seen).toEqual(BOOT_PASS_READS.flatMap((type) => [
      ...cells(type, 'package-less row saved last').map((hostPackage) => [type, 'package-less row saved last', hostPackage ?? 'no host package', 'env']),
      ...cells(type, 'package-less row saved first').map((hostPackage) => [type, 'package-less row saved first', hostPackage ?? 'no host package', ALPHA]),
    ]));
    expect(seen).toHaveLength(BOOT_PASS_READS.length * 6 - 1);
  });

  /**
   * [#31699 PR 2] `webhook` is slotted, but the pass registers none of its
   * rows (`DEFAULT_METADATA_TYPE_REGISTRY` lists no `webhook`; nor any
   * `connector`, slotted since #31699 PR 3), so the case
   * above, which asks for the row the pass registered, does not hold for it.
   * Its bare read is the loader's own: the package's row, in either save
   * order, on every host. FROM (`webhook` out of `PACKAGE_SLOTTED_STORE_TYPES`,
   * as on main): the row saved first, so `ALPHA` when the package-less row
   * was saved last and the package-less row when it was saved first.
   */
  it.each(['webhook', 'connector'] as const)('CONTROL %s, slotted but not a type the pass reads, one package\'s row and a package-less row: the pass registers neither, and the bare read answers the package\'s row in either save order on every host (FROM the row saved first)', async (slotted) => {
    expect(BOOT_PASS_READS).toEqual(UNBUNDLED.filter((type) => type !== 'webhook' && type !== 'connector'));
    const seen: unknown[] = [];
    for (const order of ['package-less row saved last', 'package-less row saved first'] as const) {
      for (const hostPackage of [undefined, ALPHA, HOST]) {
        driver = createMockDriver();
        if (order === 'package-less row saved last') {
          await seed(slotted, ALPHA, 1);
          await seed(slotted, null, 2);
        } else {
          await seed(slotted, null, 1);
          await seed(slotted, ALPHA, 2);
        }
        const m = await bootPass(hostPackage);
        seen.push([order, hostPackage ?? 'no host package', registryKeys(m, slotted), await answer(m, slotted)]);
      }
    }
    expect(seen).toEqual(['package-less row saved last', 'package-less row saved first'].flatMap((order) =>
      ['no host package', ALPHA, HOST].map((host) => [order, host, [], ALPHA])));
  });

  it('CONTROL action, the host\'s own item registered in memory beside one package\'s stored row: the host is a holder — the bare read is refused naming both', async () => {
    await seed('action', ALPHA, 1);
    const m = await bootPass(HOST);
    registerOwn(m, HOST);
    expect(registryKeys(m, 'action')).toEqual([`${ALPHA}\u0000helper`, `${HOST}\u0000helper`]);
    expect(await bareAnswers(m)).toEqual([REFUSED(ALPHA, HOST), REFUSED(ALPHA, HOST)]);
  });

  /**
   * [#32812] The state after the pass and a write that carries no package
   * (PR #32802's TO held for the boot state only, epic ruling C). One
   * package's row, a package-less row saved last, a host declaring another
   * package; then `register` with no package, or `registerInMemory` of a
   * package-less item, of the name. The written item is that one holder's
   * customization (D4), so the bare read answers it, as before #32560.
   * BEFORE (main `25ee5076`): `409` naming the host's package, which holds
   * nothing, beside the holder and the environment.
   */
  it('action, after the pass on a host declaring another package, a register with no package of a name one package holds: the bare read answers the written body, and getDiagnosed agrees (BEFORE: 409 naming the host, the holder and the environment)', async () => {
    await seedRows([[ALPHA], [null]]);
    const m = await bootPass(HOST);
    await m.register('action', 'helper', { name: 'helper', label: 'written' });
    expect(await bareAnswers(m)).toEqual(['written', 'written']);
  });

  it('action, after the pass on a host declaring another package, a registerInMemory of a package-less item of a name one package holds: the bare read answers the item, and getDiagnosed agrees (BEFORE: 409 naming the host, the holder and the environment)', async () => {
    await seedRows([[ALPHA], [null]]);
    const m = await bootPass(HOST);
    m.registerInMemory('action', 'helper', { name: 'helper', label: 'in memory' });
    expect(await bareAnswers(m)).toEqual(['in memory', 'in memory']);
  });

  /**
   * [#32812, #32813's subject in this composition] The removal naming no
   * package counts the holders the bare read counts: right after the pass
   * and after a register with no package, on a host declaring another
   * package exactly as on one declaring none. FROM `main` `25ee5076`: the
   * removal right after the pass was refused naming the host's package,
   * ALPHA and the environment while the bare read answered the package-less
   * row (PR #32802's acceptance note). TO: it removes the package-less row,
   * and the bare read then answers ALPHA's row; after the write, which the
   * table took into ALPHA's row (its customization, D4), ALPHA's row answers
   * the written body.
   */
  it('action, one package\'s row and a package-less row saved last: the removal naming no package agrees with the bare read, on a host declaring another package as on one declaring none', async () => {
    const removal = async (m: MetadataManager) => answerOf(async () => {
      await m.unregister('action', 'helper');
      return { label: 'removed' };
    });
    const seen: Record<string, unknown[]> = {};
    for (const hostPackage of [HOST, undefined]) {
      for (const write of [false, true]) {
        driver = createMockDriver();
        await seedRows([[ALPHA], [null]]);
        const m = await bootPass(hostPackage);
        if (write) await m.register('action', 'helper', { name: 'helper', label: 'written' });
        const before = await bareAnswers(m);
        const removed = await removal(m);
        seen[`${hostPackage ?? 'none'} ${write ? 'after a write' : 'after the pass'}`] = [...before, removed, ...(await bareAnswers(m))];
      }
    }
    expect(seen).toEqual({
      [`${HOST} after the pass`]: ['env', 'env', 'removed', ALPHA, ALPHA],
      [`${HOST} after a write`]: ['written', 'written', 'removed', 'written', 'written'],
      'none after the pass': ['env', 'env', 'removed', ALPHA, ALPHA],
      'none after a write': ['written', 'written', 'removed', 'written', 'written'],
    });
  });

  /**
   * [#32812] Every by-package type, the card's composition and a register
   * with no package after the pass: the bare read answers the written body
   * on a host declaring another package, as on one declaring none. CONTROL
   * for the eight types other than `action`, whose bare read does not judge
   * the loaders' slots (`judgesLoaderSlots`); `action` is the card's first
   * row.
   */
  it('every by-package type, one package\'s row and a package-less row saved last, then a register with no package: the bare read answers the written body on a host declaring another package or none', async () => {
    const seen: unknown[] = [];
    for (const type of UNBUNDLED) {
      for (const hostPackage of [HOST, undefined]) {
        driver = createMockDriver();
        await seed(type, ALPHA, 1);
        await seed(type, null, 2);
        const m = await bootPass(hostPackage);
        await m.register(type, 'helper', { name: 'helper', label: 'written' });
        seen.push([type, hostPackage ?? 'none', await answer(m, type)]);
      }
    }
    expect(seen).toEqual(UNBUNDLED.flatMap((type) => [[type, HOST, 'written'], [type, 'none', 'written']]));
  });

  /**
   * [#32812] `email_template` (bundled), one package's row and a package-less
   * row saved last: the pass files the package-less row in the holder's slot
   * (its customization), on a host declaring another package as on one
   * declaring none. FROM `main` `25ee5076`: the host's slot beside the
   * holder's, and the bare read refused naming the holder and the host.
   */
  it('email_template, one package\'s row and a package-less row saved last: the pass files the row in the holder\'s slot and the bare read answers it, on a host declaring another package as on one declaring none', async () => {
    const seen: unknown[] = [];
    for (const hostPackage of [HOST, undefined]) {
      driver = createMockDriver();
      await seed('email_template', ALPHA, 1);
      await seed('email_template', null, 2);
      const m = await bootPass(hostPackage);
      seen.push([hostPackage ?? 'none', registryKeys(m, 'email_template'), await answer(m, 'email_template')]);
    }
    expect(seen).toEqual([[HOST, [`${ALPHA}\u0000helper`], 'env'], ['none', [`${ALPHA}\u0000helper`], 'env']]);
  });

  /**
   * [#32812, contract review r1 M1] A loader of stored rows is told by its
   * protocol (`datasource:`), not by `DatabaseLoader`'s name: a loader that
   * declares the protocol under another name hands out package-less rows the
   * pass leaves unstamped too. FROM `main` `25ee5076`: right after the pass
   * the bare read answered the package-less row (#32791's filing keyed on the
   * protocol), and after a register with no package it was refused naming the
   * host's package; at this PR's first head (keyed on the name) it was
   * refused right after the pass as well. TO: the package-less row, then the
   * written body, as through `DatabaseLoader`.
   */
  it('action, the card\'s composition through a stored-row loader that declares `datasource:` under another name: the pass leaves the row unstamped, and the bare read answers it, then the written body', async () => {
    await seedRows([[ALPHA], [null]]);
    const plugin = new MetadataPlugin({ packageId: HOST, watch: false, filesystemLoader: true, config: { bootstrap: 'eager' } });
    const m = (plugin as any).manager as MetadataManager;
    (m as any).loaders.clear();
    const loader = new DatabaseLoader({ driver });
    (loader as any).contract = { ...loader.contract, name: 'tenant-rows' };
    m.registerLoader(loader);
    await (plugin as any)._loadFromFileSystem({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() } });
    expect(registryKeys(m, 'action')).toEqual(['helper']);
    expect(await bareAnswers(m)).toEqual(['env', 'env']);
    await m.register('action', 'helper', { name: 'helper', label: 'written' });
    expect(await bareAnswers(m)).toEqual(['written', 'written']);
  });

  /**
   * [#32812, contract review r1 S1] The narrowing arm's own answers, on a host
   * declaring another package beside one declaring none, after the pass: the
   * served package-less row carries no `_packageId` or `_provenance`, `list`
   * names it once, and the package-wide verbs naming the host's package do
   * not take it. FROM `main` `25ee5076`: stamped with the host's package and
   * `_provenance: 'package'`, listed twice beside the holder's row (its
   * customization and the host's), dropped from the registry by
   * `unregisterPackage` and published (its row rebound to the host's package)
   * by `publishPackage`. TO: as on a host that declares no package. Whether a
   * disabled host package hides the row is read by `@objectstack/core` and
   * `@objectstack/runtime` off the served `_packageId`, not pinned here.
   */
  it('action, one package\'s row and a package-less row saved last: the served row carries no stamp, list names it once, and unregisterPackage or publishPackage naming the host\'s package leaves it, as on a host declaring none', async () => {
    const seen: Record<string, unknown> = {};
    for (const hostPackage of [HOST, undefined]) {
      const stamps = async (m: MetadataManager) => {
        const item = (await m.get('action', 'helper')) as Record<string, unknown> | undefined;
        return [item?._packageId, item?._provenance];
      };
      const listed = async (m: MetadataManager) => ((await m.list('action')) as Array<{ label?: string }>).map((item) => item.label).sort();
      const tableOf = async () => ((await driver.find('sys_metadata', { where: { type: 'action' } } as never)) as Array<Record<string, unknown>>)
        .map((row) => [row.package_id ?? null, row.version]).sort();
      driver = createMockDriver();
      await seedRows([[ALPHA], [null]]);
      const m = await bootPass(hostPackage);
      const before = [await stamps(m), await listed(m)];
      const published = await m.publishPackage(HOST).then((r: any) => r?.success, (e: any) => e?.code ?? 'threw');
      const afterPublish = await tableOf();
      await m.unregisterPackage(HOST);
      seen[hostPackage ?? 'none'] = [...before, published, afterPublish, await bareAnswers(m), await tableOf()];
    }
    expect(seen[HOST]).toEqual(seen.none);
    expect(seen.none).toEqual([[undefined, undefined], ['env'], false, [[null, 2], [ALPHA, 1]], ['env', 'env'], [[null, 2], [ALPHA, 1]]]);
  });

  /**
   * [#32812, contract review r1 S1] A package-less `action` row alone,
   * removed with no package after the pass: nothing of it is left to read.
   * FROM `main` `25ee5076`: the row deleted, the registry's copy stamped with
   * the host's package left in the host's slot, answering the bare read and
   * `list` until a restart. TO: as on a host that declares no package.
   */
  it('action, a package-less row alone removed with no package after the pass: the bare read and list answer nothing, on a host declaring another package as on one declaring none', async () => {
    const seen: unknown[] = [];
    for (const hostPackage of [HOST, undefined]) {
      driver = createMockDriver();
      await seedRows([[null]]);
      const m = await bootPass(hostPackage);
      await m.unregister('action', 'helper');
      seen.push([hostPackage ?? 'none', await answer(m, 'action'), (await m.list('action')).length, registryKeys(m, 'action')]);
    }
    expect(seen).toEqual([[HOST, undefined, 0, []], ['none', undefined, 0, []]]);
  });
});

/**
 * [#32458; #31699 R4-B's shape, epic ruling 6799056319] Every unbundled type
 * stored per `(package, name)` (`PACKAGE_SLOTTED_STORE_TYPES` less the bundled
 * ones): `MetadataManager.loadMany` hands a row bound to its package by the
 * `package_id` column alone on stamped with that package, and a save of a body
 * that differs from its row only by that stamp writes nothing.
 *
 * BEFORE (measured at 27abd458, same fixtures, all five types alike): with two
 * packages' rows of one name, `loadMany` answered the row saved last unstamped;
 * registered back without the R5-A source skip, its save inserted a
 * package-less row (version 3). The real boot pass wrote nothing (R5-A) but
 * registered that body into the name's package-less slot, or on a host that
 * declares a `packageId` into the host's slot, so `get(type, name, ALPHA)`
 * served beta's body, and a read naming a package that holds nothing (the
 * host's, or any other) served it too.
 */
describe('[#32458] an unbundled slotted type\'s rows bound by the column only', () => {
  const ALPHA = 'com.alpha.app';
  const BETA = 'com.beta.app';
  const HOST = 'com.host.app';
  const UNBUNDLED = [...PACKAGE_SLOTTED_STORE_TYPES].filter((type) => !isBundledStoreType(type));
  /**
   * The ones the boot pass reads: it walks `DEFAULT_METADATA_TYPE_REGISTRY`, and `webhook` (#31699 PR 2)
   * is slotted without being listed there, so the pass registers none of its rows and its reads stay
   * the loader's, as before it was slotted.
   */
  const BOOT_PASS_READS = UNBUNDLED.filter((type) => DEFAULT_METADATA_TYPE_REGISTRY.some((entry) => entry.type === type));
  let driver: IDataDriver;

  // Bound by the `package_id` column; the body names no package (the protocol writes none).
  const seed = (type: string, packageId: string, version: number) =>
    driver.create('sys_metadata', {
      id: `${type}_${packageId}`, type, name: 'helper', state: 'active', version, checksum: `${type}_${packageId}`,
      source: 'database', package_id: packageId, metadata: JSON.stringify({ name: 'helper', label: packageId }),
    });
  const stored = async (type: string) =>
    ((await driver.find('sys_metadata', { where: { type } } as never)) as Array<Record<string, any>>)
      .map((row) => [row.package_id ?? null, JSON.parse(row.metadata).label, row.version])
      .sort((a, b) => String(a).localeCompare(String(b)));
  const manager = () => {
    const m = new MetadataManager({ formats: ['json'], loaders: [] });
    m.registerLoader(new DatabaseLoader({ driver }));
    return m;
  };
  /** The real pass (`MetadataPlugin._loadFromFileSystem`) over one database loader. */
  const bootPass = async (packageId?: string) => {
    const plugin = new MetadataPlugin({ ...(packageId ? { packageId } : {}), watch: false, filesystemLoader: true, config: { bootstrap: 'eager' } });
    const m = (plugin as any).manager as MetadataManager;
    (m as any).loaders.clear();
    m.registerLoader(new DatabaseLoader({ driver }));
    await (plugin as any)._loadFromFileSystem({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() } });
    return m;
  };
  /** The package stamp and label a read answers; `undefined` for none. */
  const read = async (m: MetadataManager, type: string, packageId?: string) => {
    const item = (await m.get(type, 'helper', packageId)) as { _packageId?: string; label?: string } | undefined;
    return item && [item._packageId ?? null, item.label];
  };

  beforeEach(() => {
    driver = createMockDriver();
  });

  it('every body loadMany answered is kept: a file-system body its keyed read cannot name, and a row whose name column is empty (BEFORE this PR\'s first head: both dropped)', async () => {
    const rootDir = mkdtempSync(join(tmpdir(), 'i32458-'));
    try {
      for (const type of UNBUNDLED) {
        mkdirSync(join(rootDir, type, 'crm'), { recursive: true });
        writeFileSync(join(rootDir, type, 'flat.json'), JSON.stringify({ name: 'flat', label: 'flat' }));
        writeFileSync(join(rootDir, type, 'crm', 'nested.json'), JSON.stringify({ label: 'nested nameless' }));
        writeFileSync(join(rootDir, type, 'extensionless'), JSON.stringify({ label: 'extension-less nameless' }));
        await driver.create('sys_metadata', {
          id: `${type}_unnamed`, type, name: null, state: 'active', version: 1, checksum: `${type}_unnamed`,
          source: 'database', package_id: ALPHA, metadata: JSON.stringify({ label: 'empty name column' }),
        });
        await seed(type, BETA, 2);
        const m = new MetadataManager({ formats: ['json'], loaders: [] });
        m.registerLoader(new FilesystemLoader(rootDir, new Map([['json', new JSONSerializer()]]) as never));
        m.registerLoader(new DatabaseLoader({ driver }));
        const labels = ((await m.loadMany(type)) as Array<{ label: string; _packageId?: string }>)
          .map((item) => [item._packageId ?? null, item.label]);
        expect(labels).toEqual(expect.arrayContaining([
          [null, 'flat'], [null, 'nested nameless'], [null, 'extension-less nameless'], [null, 'empty name column'], [BETA, BETA],
        ]));
        expect(labels).toHaveLength(5);
      }
    } finally {
      rmSync(rootDir, { recursive: true, force: true });
    }
  });

  it('the types are taken from the tree', () => {
    expect(UNBUNDLED).toEqual(expect.arrayContaining(['api', 'agent', 'skill', 'action', 'permission', 'webhook', 'connector']));
    expect(UNBUNDLED).not.toContain('email_template');
    expect(BOOT_PASS_READS).toEqual(UNBUNDLED.filter((type) => type !== 'webhook' && type !== 'connector'));
  });

  it('CONTROL — webhook: the boot pass registers none of its rows, so a read stays the loader\'s, as before it was slotted', async () => {
    await seed('webhook', ALPHA, 1);
    await seed('webhook', BETA, 2);
    const before = await stored('webhook');
    const m = await bootPass();
    expect([...((m as any).registry.get('webhook')?.keys() ?? [])]).toEqual([]);
    expect(await stored('webhook')).toEqual(before);
    expect(driver.update).not.toHaveBeenCalled();
  });

  it('a body whose name is another row\'s key is never stamped with that row\'s package (contract review F3)', async () => {
    for (const type of UNBUNDLED) {
      for (const strayPackage of [BETA, null]) {
        driver = createMockDriver();
        // Row keyed `b` whose body says `name: 'a'` — storable through `save`, which does not refuse a
        // name that disagrees with its key — beside row `a` bound to ALPHA by the column alone.
        await driver.create('sys_metadata', {
          id: `${type}_stray`, type, name: 'b', state: 'active', version: 1, checksum: `${type}_stray`,
          source: 'database', package_id: strayPackage, metadata: JSON.stringify({ name: 'a', label: 'stray' }),
        });
        await driver.create('sys_metadata', {
          id: `${type}_alpha`, type, name: 'a', state: 'active', version: 2, checksum: `${type}_alpha`,
          source: 'database', package_id: ALPHA, metadata: JSON.stringify({ name: 'a', label: ALPHA }),
        });
        // Main's answer for the name: the body `loadMany` keeps first, unstamped.
        expect(await manager().loadMany(type)).toEqual([{ name: 'a', label: 'stray' }]);
        if (!BOOT_PASS_READS.includes(type)) continue;
        const m = await bootPass();
        expect([...((m as any).registry.get(type)?.keys() ?? [])]).toEqual(['a']);
      }
      // Row `a` bound to ALPHA whose own body says `name: 'z'`, beside a row whose `name` column is
      // empty and whose body says `name: 'a'`: neither body is ALPHA's row's by its name.
      driver = createMockDriver();
      await driver.create('sys_metadata', {
        id: `${type}_alpha`, type, name: 'a', state: 'active', version: 1, checksum: `${type}_alpha`,
        source: 'database', package_id: ALPHA, metadata: JSON.stringify({ name: 'z', label: ALPHA }),
      });
      await driver.create('sys_metadata', {
        id: `${type}_unkeyed`, type, name: null, state: 'active', version: 2, checksum: `${type}_unkeyed`,
        source: 'database', package_id: null, metadata: JSON.stringify({ name: 'a', label: 'unkeyed' }),
      });
      const items = (await manager().loadMany(type)) as Array<{ label: string; _packageId?: string }>;
      expect(items.map((item) => [item._packageId ?? null, item.label]))
        .toEqual(expect.arrayContaining([[null, ALPHA], [null, 'unkeyed']]));
      expect(items).toHaveLength(2);
    }
  });

  for (const type of UNBUNDLED) {
    it(`${type}: two holders — loadMany stamps the row's package, and registering it back leaves every row unchanged (BEFORE: unstamped, a package-less row inserted)`, async () => {
      await seed(type, ALPHA, 1);
      await seed(type, BETA, 2);
      const before = await stored(type);
      const m = manager();
      const items = (await m.loadMany(type)) as Array<{ name: string; label: string; _packageId?: string }>;
      // [#32521] Both holders, each stamped with its own row's package (BEFORE #32521: BETA's alone).
      expect(items.map((item) => [item._packageId, item.label])).toEqual([[ALPHA, ALPHA], [BETA, BETA]]);
      for (const item of items) await m.register(type, item.name, item, { notify: false });
      expect(await stored(type)).toEqual(before);
      expect((await stored(type)).filter(([packageId]) => packageId === null)).toEqual([]);
      expect(driver.create).toHaveBeenCalledTimes(2);
      expect(driver.update).not.toHaveBeenCalled();
    });

    if (BOOT_PASS_READS.includes(type)) it(`${type}: the boot pass registers the row under its own package, never the host's or none (BEFORE: ALPHA's read served BETA's body)`, async () => {
      await seed(type, ALPHA, 1);
      await seed(type, BETA, 2);
      const before = await stored(type);
      for (const host of [undefined, HOST]) {
        const m = await bootPass(host);
        // [#32521] Every holder is primed (BEFORE #32521: BETA's slot alone, and ALPHA's read
        // answered its unstamped row through the loaders).
        expect([...((m as any).registry.get(type)?.keys() ?? [])]).toEqual([`${ALPHA}\u0000helper`, `${BETA}\u0000helper`]);
        expect(await read(m, type, ALPHA)).toEqual([ALPHA, ALPHA]);
        expect(await read(m, type, BETA)).toEqual([BETA, BETA]);
        expect(await read(m, type, HOST)).toBeUndefined();
      }
      expect(await stored(type)).toEqual(before);
      expect(driver.update).not.toHaveBeenCalled();
    });

    it(`${type}: a save whose body is its row's plus that row's own package stamp writes nothing`, async () => {
      await seed(type, ALPHA, 1);
      await seed(type, BETA, 2);
      const before = await stored(type);
      await new DatabaseLoader({ driver }).save(type, 'helper', { name: 'helper', label: ALPHA, _packageId: ALPHA });
      expect(await stored(type)).toEqual(before);
      expect(driver.update).not.toHaveBeenCalled();
      expect(driver.create).toHaveBeenCalledTimes(2);
    });

    if (BOOT_PASS_READS.includes(type)) it(`${type}: one holder — the boot pass writes nothing, and a bare read answers the unique holder, now stamped with its package (BEFORE: unstamped)`, async () => {
      await seed(type, ALPHA, 1);
      const before = await stored(type);
      const m = await bootPass();
      expect(await read(m, type)).toEqual([ALPHA, ALPHA]);
      expect(await read(m, type, ALPHA)).toEqual([ALPHA, ALPHA]);
      expect(await read(m, type, 'com.gamma.app')).toBeUndefined();
      expect(await stored(type)).toEqual(before);
      expect(driver.update).not.toHaveBeenCalled();
    });
  }
});

/**
 * [#32521; epic #31527 red lines 2 and 3, epic seat rulings 2026-11-12] The
 * boot priming pass primes every holder of a name two packages hold: the
 * plural reads hand on one item per `(package, name)` of such a name of every
 * type stored per `(package, name)`, so after the pass a bare read of
 * it is refused `409 ambiguous-in-environment` naming both, the same as without
 * the pass, and an unfiltered `list` keeps both. A name one package holds —
 * with or without a package-less row beside it, on any host — hands on one
 * item and answers what it answered (the CONTROL pins).
 *
 * BEFORE (measured at efd4ea3a, #32458's head, same fixtures, the five
 * unbundled types of that head alike; re-measured at main 34890e0e, after
 * #32517, for all nine — `flow`, `picklist`, `mapping` and `dataset` too):
 * `DatabaseLoader.loadMany` / `loadManyKeyed` kept one row per name (the
 * highest version), so the pass registered BETA's row alone and a bare read
 * answered BETA's body. `email_template` (bundled) already kept every row.
 */
describe('[#32521] the boot priming pass primes every holder of a name', () => {
  const ALPHA = 'com.alpha.app';
  const BETA = 'com.beta.app';
  const UNBUNDLED = [...PACKAGE_SLOTTED_STORE_TYPES].filter((type) => !isBundledStoreType(type));
  /**
   * [#31699 PR 2] The ones the pass reads: it walks `DEFAULT_METADATA_TYPE_REGISTRY`, and `webhook`
   * is slotted without being listed there, so the pass primes none of its rows (as for #32548's
   * cases above). Its reads after the pass are pinned by the webhook CONTROL below.
   */
  const BOOT_PASS_READS = UNBUNDLED.filter((type) => DEFAULT_METADATA_TYPE_REGISTRY.some((entry) => entry.type === type));
  let driver: IDataDriver;

  /** A row of `helper` bound to `packageId` by the column; `stamped` also names it in the body. */
  const seed = (type: string, packageId: string, version: number, body: Record<string, unknown> = {}) =>
    driver.create('sys_metadata', {
      id: `${type}_${packageId}_${version}`, type, name: 'helper', state: 'active', version, checksum: `${type}_${packageId}_${version}`,
      source: 'database', package_id: packageId, metadata: JSON.stringify({ name: 'helper', label: packageId, ...body }),
    });
  const stored = async (type: string) =>
    ((await driver.find('sys_metadata', { where: { type } } as never)) as Array<Record<string, any>>)
      .map((row) => [row.package_id ?? null, JSON.parse(row.metadata).label, row.version])
      .sort((a, b) => String(a).localeCompare(String(b)));
  const cold = () => {
    const m = new MetadataManager({ formats: ['json'], loaders: [] });
    m.registerLoader(new DatabaseLoader({ driver }));
    return m;
  };
  /** The real pass (`MetadataPlugin._loadFromFileSystem`) over one database loader, on a host that declares `hostPackage`. */
  const bootPass = async (hostPackage?: string, loaders: MetadataLoader[] = [new DatabaseLoader({ driver })]) => {
    const plugin = new MetadataPlugin({ ...(hostPackage ? { packageId: hostPackage } : {}), watch: false, filesystemLoader: true, config: { bootstrap: 'eager' } });
    const m = (plugin as any).manager as MetadataManager;
    (m as any).loaders.clear();
    for (const loader of loaders) m.registerLoader(loader);
    await (plugin as any)._loadFromFileSystem({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() } });
    return m;
  };
  /** What a read answers: the refusal's code, status, reason and holders, or the body's label. */
  const answer = async (m: MetadataManager, type: string, name: string, packageId?: string) => {
    try {
      const item = (await m.get(type, name, packageId)) as { label?: string } | undefined;
      return item?.label;
    } catch (e: any) {
      return [e?.code, e?.status, e?.refusal?.reason, ...(e?.refusal?.candidates ?? []).map((c: any) => c.packageId ?? c.kind).sort()];
    }
  };
  const REFUSED = ['RESOURCE_CONFLICT', 409, 'ambiguous-in-environment', ALPHA, BETA];
  const labels = (items: unknown[]) => (items as Array<{ label?: string }>).map((item) => item.label).sort();

  beforeEach(() => {
    driver = createMockDriver();
  });

  for (const type of UNBUNDLED) {
    if (BOOT_PASS_READS.includes(type)) for (const [shape, body] of [['bound by the column only', {}], ['stamped in the body too', { _packageId: true }]] as const) {
      it(`${type}, ${shape}: two holders — after the pass a bare read is refused 409 naming both, as without it, and list keeps both (BEFORE: BETA's body, list [BETA])`, async () => {
        await seed(type, ALPHA, 1, body._packageId ? { _packageId: ALPHA } : {});
        await seed(type, BETA, 2, body._packageId ? { _packageId: BETA } : {});
        const before = await stored(type);
        expect(await answer(cold(), type, 'helper')).toEqual(REFUSED);
        const m = await bootPass();
        expect([...((m as any).registry.get(type)?.keys() ?? [])].sort()).toEqual([`${ALPHA}\u0000helper`, `${BETA}\u0000helper`]);
        expect(await answer(m, type, 'helper')).toEqual(REFUSED);
        expect(await answer(m, type, 'helper', ALPHA)).toBe(ALPHA);
        expect(await answer(m, type, 'helper', BETA)).toBe(BETA);
        expect(labels(await m.list(type))).toEqual([ALPHA, BETA]);
        expect(await stored(type)).toEqual(before);
        expect(driver.update).not.toHaveBeenCalled();
      });
    }

    it(`${type}: one holder — after the pass a bare read answers it`, async () => {
      await seed(type, ALPHA, 1);
      const m = await bootPass();
      expect(await answer(m, type, 'helper')).toBe(ALPHA);
      expect(labels(await m.list(type))).toEqual([ALPHA]);
    });

    it(`${type}: the loaders-only plural reads keep one item per (package, name), the row saved last of each (BEFORE: one per name, BETA's)`, async () => {
      // A legacy row (empty column, body naming ALPHA) is an older row of ALPHA's slot, never a third holder.
      await driver.create('sys_metadata', {
        id: `${type}_legacy`, type, name: 'helper', state: 'active', version: 0, checksum: `${type}_legacy`,
        source: 'database', package_id: null, metadata: JSON.stringify({ name: 'helper', label: 'alpha older', _packageId: ALPHA }),
      });
      await seed(type, ALPHA, 1);
      await seed(type, BETA, 2);
      const loader = new DatabaseLoader({ driver });
      expect(labels(await loader.loadMany(type))).toEqual([ALPHA, BETA]);
      expect((await loader.loadManyKeyed(type)).map((entry) => [entry.name, entry.packageId, (entry.data as any).label]))
        .toEqual([['helper', ALPHA, ALPHA], ['helper', BETA, BETA]]);
      const m = cold();
      expect((await m.loadMany(type) as Array<Record<string, unknown>>).map((item) => [item._packageId, item.label]))
        .toEqual([[ALPHA, ALPHA], [BETA, BETA]]);
      expect((await m.loadManyKeyed(type)).map((entry) => [entry.name, (entry.data as any).label]))
        .toEqual([['helper', ALPHA], ['helper', BETA]]);
    });
  }

  it('action, each package binding the name to its own object: after the pass a bare read is refused 409 naming both, as without it (BEFORE: BETA\'s action)', async () => {
    await seed('action', ALPHA, 1, { objectName: 'account' });
    await seed('action', BETA, 2, { objectName: 'contact' });
    expect(await answer(cold(), 'action', 'helper')).toEqual(REFUSED);
    const m = await bootPass();
    expect(await answer(m, 'action', 'helper')).toEqual(REFUSED);
    expect(await answer(m, 'action', 'helper', ALPHA)).toBe(ALPHA);
    expect(labels(await m.list('action'))).toEqual([ALPHA, BETA]);
  });

  /** A package-less row of `helper` (no column, no stamp). */
  const seedPackageless = (type: string, version: number) =>
    driver.create('sys_metadata', {
      id: `${type}_env_${version}`, type, name: 'helper', state: 'active', version, checksum: `${type}_env_${version}`,
      source: 'database', package_id: null, metadata: JSON.stringify({ name: 'helper', label: 'env' }),
    });
  const registryKeys = (m: MetadataManager, type: string) => [...((m as any).registry.get(type)?.keys() ?? [])].sort();
  const HOST = 'com.host.app';
  /** The real pass on a host declaring `hostPackage`, over its own file-system loader under `rootDir` and then a database loader. */
  /**
   * The host's file of `helper`, spelt as the registry's YAML pattern for `type`
   * declares (`helper.tool.yml`; `helper.ai-context.yml` for `ai_context`,
   * whose suffix is hyphenated): the pass reads files by those patterns alone.
   */
  const hostFile = (rootDir: string, type: string) => {
    const pattern = DEFAULT_METADATA_TYPE_REGISTRY.find((entry) => entry.type === type)?.filePatterns.find((p) => p.endsWith('.yml'));
    if (!pattern?.startsWith('**/*.')) throw new Error(`no YAML file pattern for ${type}`);
    return join(rootDir, type, pattern.replace('**/*', 'helper'));
  };
  const bootOverFiles = async (rootDir: string, hostPackage: string) => {
    const plugin = new MetadataPlugin({ rootDir, packageId: hostPackage, watch: false, filesystemLoader: true, config: { bootstrap: 'eager' } });
    const m = (plugin as any).manager as MetadataManager;
    const fileSystem = [...(m as any).loaders.values()];
    (m as any).loaders.clear();
    for (const loader of [...fileSystem, new DatabaseLoader({ driver })]) m.registerLoader(loader);
    await (plugin as any)._loadFromFileSystem({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() } });
    return m;
  };
  /**
   * What the reads answer after the pass for one package's row and a
   * package-less row of a name, measured at `efd4ea3a` (before this change)
   * and unchanged by it: `[order, host package, DatabaseLoader.loadMany,
   * registry keys, bare read, read naming ALPHA, read naming HOST]`.
   * [#32812] The package-less row saved last, on a host declaring ALPHA or
   * another package, now answers as on a host declaring none: the pass leaves
   * the row unstamped. FROM `main` `25ee5076`: host ALPHA, key ALPHA's, read
   * naming HOST nothing; host HOST, key the host's, read naming ALPHA ALPHA's
   * own row. TO: the bare key, every read the package-less row.
   */
  /**
   * The same across two loaders, one holding ALPHA's item and the other a
   * package-less item of the name, measured at `efd4ea3a` and unchanged:
   * `[which loader is earlier, MetadataManager.loadMany, loadManyKeyed,
   * registry keys after the pass, bare read, read naming ALPHA]`.
   */
  const ONE_HOLDER_ACROSS_LOADERS = [
    ['package-less item first', ['memory'], ['memory'], ['helper'], 'memory', 'memory'],
    ['package item first', [ALPHA], [ALPHA], [`${ALPHA}\u0000helper`], ALPHA, ALPHA],
  ];
  const ONE_HOLDER_AND_A_PACKAGELESS_ROW = [
    ['package-less row saved last', 'no host package', ['env'], ['helper'], 'env', 'env', 'env'],
    ['package-less row saved last', ALPHA, ['env'], ['helper'], 'env', 'env', 'env'],
    ['package-less row saved last', HOST, ['env'], ['helper'], 'env', 'env', 'env'],
    ['package-less row saved first', 'no host package', [ALPHA], [`${ALPHA}\u0000helper`], ALPHA, ALPHA, undefined],
    ['package-less row saved first', ALPHA, [ALPHA], [`${ALPHA}\u0000helper`], ALPHA, ALPHA, undefined],
    ['package-less row saved first', HOST, [ALPHA], [`${ALPHA}\u0000helper`], ALPHA, ALPHA, undefined],
  ];

  for (const type of BOOT_PASS_READS) {
    it(`CONTROL ${type}, one package's row and a package-less row of the name (that holder's customization, D4): every read after the pass answers what it answered before — the row saved last — with no host package, a host package equal to the holder, or another`, async () => {
      const seen: unknown[] = [];
      for (const order of ['package-less row saved last', 'package-less row saved first'] as const) {
        for (const hostPackage of [undefined, ALPHA, HOST]) {
          driver = createMockDriver();
          if (order === 'package-less row saved last') {
            await seed(type, ALPHA, 1);
            await seedPackageless(type, 2);
          } else {
            await seedPackageless(type, 1);
            await seed(type, ALPHA, 2);
          }
          const m = await bootPass(hostPackage);
          // [#32791] Fixed: the action cell of the package-less row saved last
          // on a host declaring another package (a bare read judged over the
          // loaders counted the one stored row twice, as the host's package and
          // as the environment, between #32719 and #32791) answers its table
          // row again.
          const bare = await answer(m, type, 'helper');
          seen.push([
            order, hostPackage ?? 'no host package',
            labels(await new DatabaseLoader({ driver }).loadMany(type)),
            registryKeys(m, type),
            bare, await answer(m, type, 'helper', ALPHA), await answer(m, type, 'helper', HOST),
          ]);
          expect(driver.update).not.toHaveBeenCalled();
        }
      }
      expect(seen).toEqual(ONE_HOLDER_AND_A_PACKAGELESS_ROW);
    });

    it(`CONTROL ${type}, one package's item in one loader and a package-less item of the name in another: loadMany hands on the earlier loader's alone, and every read after the pass answers what it answered before`, async () => {
      const seen: unknown[] = [];
      for (const earlier of ['package-less item first', 'package item first'] as const) {
        driver = createMockDriver();
        await seed(type, ALPHA, 1);
        const memory = new MemoryLoader();
        await memory.save(type, 'helper', { name: 'helper', label: 'memory' });
        const loaders = () => {
          const database = new DatabaseLoader({ driver });
          return earlier === 'package-less item first' ? [memory, database] : [database, memory];
        };
        const plain = new MetadataManager({ formats: ['json'], loaders: [] });
        for (const loader of loaders()) plain.registerLoader(loader);
        const m = await bootPass(undefined, loaders());
        seen.push([
          earlier,
          labels(await plain.loadMany(type)), (await plain.loadManyKeyed(type)).map((entry) => (entry.data as any).label),
          registryKeys(m, type), await answer(m, type, 'helper'), await answer(m, type, 'helper', ALPHA),
        ]);
      }
      expect(seen).toEqual(ONE_HOLDER_ACROSS_LOADERS);
    });

    for (const order of ['first', 'between the two', 'last'] as const) {
      it(`${type}, two holders and a package-less row saved ${order}: after the pass a bare read is refused naming both, a read naming a package answers its own item (nothing for a package that holds none) and list keeps the package-less one, as without it, on a host declaring no package, one of the holders, or another (BEFORE: the row saved last)`, async () => {
        for (const hostPackage of [undefined, ALPHA, BETA, HOST]) {
          driver = createMockDriver();
          const writes = [(version: number) => seed(type, ALPHA, version), (version: number) => seed(type, BETA, version)];
          writes.splice(order === 'first' ? 0 : order === 'last' ? 2 : 1, 0, (version: number) => seedPackageless(type, version));
          for (const [at, write] of writes.entries()) await write(at + 1);
          const m = await bootPass(hostPackage);
          for (const packageId of [undefined, ALPHA, BETA, HOST]) {
            expect(await answer(m, type, 'helper', packageId)).toEqual(await answer(cold(), type, 'helper', packageId));
          }
          // [contract review F1] The host's package stamp is kept off the
          // package-less row: stamped, it took ALPHA's slot on a host
          // declaring ALPHA (a read naming ALPHA answered 'env' and list
          // dropped ALPHA's item), and HOST's slot on a host declaring HOST
          // (the bare refusal named three packages and a read naming HOST
          // answered 'env').
          // [#32551] An action's bare refusal also names its package-less holder.
          expect([hostPackage, await answer(m, type, 'helper')]).toEqual([hostPackage, type === 'action' ? [...REFUSED, 'environment'] : REFUSED]);
          expect([hostPackage, await answer(m, type, 'helper', ALPHA)]).toEqual([hostPackage, ALPHA]);
          expect([hostPackage, await answer(m, type, 'helper', BETA)]).toEqual([hostPackage, BETA]);
          expect([hostPackage, await answer(m, type, 'helper', HOST)]).toEqual([hostPackage, undefined]);
          expect([hostPackage, labels(await m.list(type))]).toEqual([hostPackage, labels(await cold().list(type))]);
          expect([hostPackage, labels(await m.list(type))]).toEqual([hostPackage, [ALPHA, BETA, 'env']]);
          expect([hostPackage, registryKeys(m, type)]).toEqual([hostPackage, [`${ALPHA}\u0000helper`, `${BETA}\u0000helper`, 'helper']]);
        }
      });
    }

    // [contract review D1] The host's own file item keeps the host's package
    // stamp under a name other packages hold: only a package-less STORED row
    // stays the environment's own item. Unstamped, the file item went to the
    // bare slot and was saved as a new package-less row, and the host's edit
    // stopped reaching its own slot.
    it(`${type}, the host's own file of a name another package holds, edited after a boot seeded the host's row: after the next pass a read naming the host answers the edited file, the host's row holds it and no package-less row is written, as on main`, async () => {
      const rootDir = mkdtempSync(join(tmpdir(), 'i32521-d1-'));
      try {
        mkdirSync(join(rootDir, type));
        const file = hostFile(rootDir, type);
        writeFileSync(file, 'name: helper\nlabel: file v1\n');
        await bootOverFiles(rootDir, HOST);
        expect(await stored(type)).toEqual([[HOST, 'file v1', 1]]);
        await seed(type, BETA, 1);
        writeFileSync(file, 'name: helper\nlabel: file v2\n');
        const m = await bootOverFiles(rootDir, HOST);
        expect(await answer(m, type, 'helper', HOST)).toBe('file v2');
        expect(await answer(m, type, 'helper', BETA)).toBe(BETA);
        expect((await stored(type)).map(([packageId, label]) => [packageId, label])).toEqual([[BETA, BETA], [HOST, 'file v2']]);
        expect(registryKeys(m, type)).toEqual([`${BETA}\u0000helper`, `${HOST}\u0000helper`]);
      } finally {
        rmSync(rootDir, { recursive: true, force: true });
      }
    });

    it(`${type}, the host's own file of a name two other packages hold, no row of the host's: after the pass a read naming the host answers the file and the host's row is seeded from it, as on main`, async () => {
      const rootDir = mkdtempSync(join(tmpdir(), 'i32521-d1-'));
      try {
        mkdirSync(join(rootDir, type));
        writeFileSync(hostFile(rootDir, type), 'name: helper\nlabel: file\n');
        await seed(type, ALPHA, 1);
        await seed(type, BETA, 2);
        const m = await bootOverFiles(rootDir, HOST);
        expect(await answer(m, type, 'helper', HOST)).toBe('file');
        expect(await answer(m, type, 'helper', ALPHA)).toBe(ALPHA);
        expect(await answer(m, type, 'helper', BETA)).toBe(BETA);
        expect((await stored(type)).map(([packageId, label]) => [packageId, label])).toEqual([[ALPHA, ALPHA], [BETA, BETA], [HOST, 'file']]);
        expect(registryKeys(m, type)).toEqual([`${ALPHA}\u0000helper`, `${BETA}\u0000helper`, `${HOST}\u0000helper`]);
      } finally {
        rmSync(rootDir, { recursive: true, force: true });
      }
    });
  }

  it('CONTROL — webhook, slotted but not a type the pass reads: it primes none of the rows, and after it every read answers what it answers without it — two holders refused naming both, each its own, the package-less row kept, nothing written — on a host declaring no package, one of the holders, or another', async () => {
    expect(UNBUNDLED).toContain('webhook');
    expect(BOOT_PASS_READS).not.toContain('webhook');
    for (const order of ['none', 'first', 'between the two', 'last'] as const) {
      for (const hostPackage of [undefined, ALPHA, BETA, HOST]) {
        driver = createMockDriver();
        const writes = [(version: number) => seed('webhook', ALPHA, version), (version: number) => seed('webhook', BETA, version)];
        if (order !== 'none') writes.splice(order === 'first' ? 0 : order === 'last' ? 2 : 1, 0, (version: number) => seedPackageless('webhook', version));
        for (const [at, write] of writes.entries()) await write(at + 1);
        const m = await bootPass(hostPackage);
        const at = [order, hostPackage];
        expect([...at, registryKeys(m, 'webhook')]).toEqual([...at, []]);
        for (const packageId of [undefined, ALPHA, BETA, HOST]) {
          expect([...at, packageId, await answer(m, 'webhook', 'helper', packageId)]).toEqual([...at, packageId, await answer(cold(), 'webhook', 'helper', packageId)]);
        }
        expect([...at, await answer(m, 'webhook', 'helper')]).toEqual([...at, REFUSED]);
        expect([...at, await answer(m, 'webhook', 'helper', ALPHA), await answer(m, 'webhook', 'helper', BETA), await answer(m, 'webhook', 'helper', HOST)])
          .toEqual([...at, ALPHA, BETA, undefined]);
        expect([...at, labels(await m.list('webhook'))]).toEqual([...at, order === 'none' ? [ALPHA, BETA] : [ALPHA, BETA, 'env']]);
        expect(driver.update).not.toHaveBeenCalled();
      }
    }
  });

  it('agent, two holders of a name and another row\'s body that says the same name: each holder is stamped with its own row\'s package and the other row\'s body with none, so none takes a package its row is not bound to (contract review F3 of #32458; #32680, FROM no body of the name stamped)', async () => {
    await seed('agent', ALPHA, 1);
    await seed('agent', BETA, 2);
    // Row keyed `stray` whose body says `name: 'helper'`, byte for byte ALPHA's row's body.
    await driver.create('sys_metadata', {
      id: 'agent_stray', type: 'agent', name: 'stray', state: 'active', version: 3, checksum: 'agent_stray',
      source: 'database', package_id: null, metadata: JSON.stringify({ name: 'helper', label: ALPHA }),
    });
    const m = cold();
    expect((await m.loadMany('agent') as Array<Record<string, unknown>>).map((item) => [item._packageId ?? null, item.label]))
      .toEqual([[ALPHA, ALPHA], [BETA, BETA], [null, ALPHA]]);
  });

  it('CONTROL email_template (bundled): every row was already primed — a bare read is refused naming both, list keeps both', async () => {
    for (const [packageId, version] of [[ALPHA, 1], [BETA, 2]] as const) {
      await driver.create('sys_metadata', {
        id: `et_${packageId}`, type: 'email_template', name: 'welcome', state: 'active', version, checksum: `et_${packageId}`,
        source: 'database', package_id: packageId, metadata: JSON.stringify({ name: 'welcome', locale: 'en-US', subject: packageId, bodyHtml: '<p/>', label: packageId }),
      });
    }
    expect(await answer(cold(), 'email_template', 'welcome')).toEqual(REFUSED);
    const m = await bootPass();
    expect(await answer(m, 'email_template', 'welcome')).toEqual(REFUSED);
    expect(labels(await m.list('email_template'))).toEqual([ALPHA, BETA]);
    expect((await new DatabaseLoader({ driver }).loadManyKeyed('email_template')).map((entry) => entry.packageId)).toEqual([ALPHA, BETA]);
  });
});

/**
 * [#32681; seat ruling A on #32681, ADR-0150 D4] A package-less action row
 * bound to an object is keyed per `(object, name)` on the stored side, as the
 * in-memory store keys it (`storeWriteKey`): `DatabaseLoader`'s save counts
 * the holders of the written body's `(object, name)` (`storeRowWriteKey` over
 * `storeRowSlotKey`), and its slot read hands a stored package-less row bound
 * to an object one package binds the name to, under a name two packages
 * hold, on as that package's customization (`loadManySlots`), where the boot
 * priming pass files it.
 *
 * BEFORE (measured on main `9f736f2e`, same fixtures): every save cell not
 * marked CONTROL wrote the row the FROM column of the PR names (a package-less
 * row beside ALPHA's; BETA's row bound to `account`; ALPHA's object-less
 * row; a third row beside the package-less one); every cold read naming
 * ALPHA answered ALPHA's own row where the read after the pass answered the
 * package-less one. The CONTROLs answered as here.
 */
describe('[#32681] a package-less object-bound action row is keyed per (object, name) on the stored side', () => {
  const ALPHA = 'com.alpha.app';
  const BETA = 'com.beta.app';
  const GAMMA = 'com.gamma.app';
  let driver: IDataDriver;

  /** A binding of `approve`: its package (`null`: none) and its object (`null`: object-less). */
  type Binding = readonly [packageId: string | null, objectName: string | null];
  const labelOf = ([packageId, objectName]: Binding) => `${packageId ?? 'env'}@${objectName ?? 'global'}`;
  const bodyOf = (binding: Binding, label = labelOf(binding)) => ({ name: 'approve', label, ...(binding[1] ? { objectName: binding[1] } : {}) });
  /** A stored row of `approve`, bound by its columns, at `version`. */
  const seed = (binding: Binding, version: number) =>
    driver.create('sys_metadata', {
      id: `approve_${labelOf(binding)}`, type: 'action', name: 'approve', state: 'active', version, checksum: `approve_${version}`,
      source: 'database', package_id: binding[0], bundle_member: binding[1], metadata: JSON.stringify(bodyOf(binding)),
    });
  /** A save through the loader: a package's body carries its stamp, a package-less one none. */
  const save = (binding: Binding, label?: string) =>
    new DatabaseLoader({ driver }).save('action', 'approve', { ...bodyOf(binding, label), ...(binding[0] ? { _packageId: binding[0] } : {}) });
  /** Every stored row of `approve`: `[package_id, bundle_member, label]`, sorted. */
  const stored = async () => ((await driver.find('sys_metadata', { where: { type: 'action' } } as never)) as Array<Record<string, any>>)
    .map((row) => [row.package_id ?? null, row.bundle_member ?? null, JSON.parse(row.metadata).label])
    .sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
  const cold = () => {
    const m = new MetadataManager({ formats: ['json'], loaders: [] });
    m.registerLoader(new DatabaseLoader({ driver }));
    return m;
  };
  const bootPass = async () => {
    const plugin = new MetadataPlugin({ watch: false, filesystemLoader: true, config: { bootstrap: 'eager' } });
    const m = (plugin as any).manager as MetadataManager;
    (m as any).loaders.clear();
    m.registerLoader(new DatabaseLoader({ driver }));
    await (plugin as any)._loadFromFileSystem({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() } });
    return m;
  };
  /** What a read answers: the body's label, or the refusal's code, status, reason and holders. */
  const answer = async (m: MetadataManager, packageId?: string) => {
    try {
      return ((await m.get('action', 'approve', packageId)) as { label?: string } | undefined)?.label;
    } catch (e: any) {
      return [e?.code, e?.status, e?.refusal?.reason, ...(e?.refusal?.candidates ?? []).map((c: any) => c.packageId ?? c.kind).sort()];
    }
  };
  /** Every read: bare, naming ALPHA, BETA and a package that holds nothing; and the listed labels. */
  const reads = async (m: MetadataManager) => [
    ...(await Promise.all([undefined, ALPHA, BETA, GAMMA].map((packageId) => answer(m, packageId)))),
    ((await m.list('action')) as Array<{ label?: string }>).map((item) => item.label).sort(),
  ];
  const REFUSED = ['RESOURCE_CONFLICT', 409, 'ambiguous-in-environment', ALPHA, BETA];

  beforeEach(() => {
    driver = createMockDriver();
  });

  it('ALPHA binds `approve` to account, BETA to contact: a package-less save on account goes into ALPHA\'s row, its customization (BEFORE: a package-less row beside it)', async () => {
    await save([ALPHA, 'account']);
    await save([BETA, 'contact']);
    await save([null, 'account'], 'custom');
    expect(await stored()).toEqual([[ALPHA, 'account', 'custom'], [BETA, 'contact', `${BETA}@contact`]]);
  });

  it('the same saves in the other registration order: ALPHA\'s first account binding takes the package-less row over, and BETA keeps only its contact binding (BEFORE: the package-less save went into BETA\'s row, bound to account)', async () => {
    await save([BETA, 'contact']);
    await save([null, 'account'], 'custom');
    expect(await stored()).toEqual([[BETA, 'contact', `${BETA}@contact`], [null, 'account', 'custom']]);
    await save([ALPHA, 'account']);
    expect(await stored()).toEqual([[ALPHA, 'account', `${ALPHA}@account`], [BETA, 'contact', `${BETA}@contact`]]);
  });

  it('a stored package-less account row beside BETA\'s contact binding: ALPHA\'s first account save takes it over (BEFORE: a third row beside it)', async () => {
    await seed([BETA, 'contact'], 1);
    await seed([null, 'account'], 2);
    await save([ALPHA, 'account']);
    expect(await stored()).toEqual([[ALPHA, 'account', `${ALPHA}@account`], [BETA, 'contact', `${BETA}@contact`]]);
  });

  it('single holder on another object: beside BETA\'s contact binding alone, a package-less save on account is the environment\'s own row (BEFORE: BETA\'s row bound to account)', async () => {
    await save([BETA, 'contact']);
    await save([null, 'account'], 'custom');
    expect(await stored()).toEqual([[BETA, 'contact', `${BETA}@contact`], [null, 'account', 'custom']]);
    expect((await new DatabaseLoader({ driver }).loadManySlots('action')).map((slot) => [slot.packageId ?? null, (slot.data as { label?: string }).label]))
      .toEqual([[BETA, `${BETA}@contact`], [null, 'custom']]);
  });

  it('beside ALPHA\'s account binding alone, a package-less object-less save is the environment\'s own row (BEFORE: ALPHA\'s object-less row)', async () => {
    await save([ALPHA, 'account']);
    await save([null, null], 'custom');
    expect(await stored()).toEqual([[ALPHA, 'account', `${ALPHA}@account`], [null, null, 'custom']]);
  });

  it('CONTROL: beside ALPHA\'s account binding alone a package-less account save goes into ALPHA\'s row; beside ALPHA\'s and BETA\'s account bindings into a package-less row, as before', async () => {
    await save([ALPHA, 'account']);
    await save([null, 'account'], 'custom');
    expect(await stored()).toEqual([[ALPHA, 'account', 'custom']]);
    driver = createMockDriver();
    await save([ALPHA, 'account']);
    await save([BETA, 'account']);
    await save([null, 'account'], 'custom');
    expect(await stored()).toEqual([[ALPHA, 'account', `${ALPHA}@account`], [BETA, 'account', `${BETA}@account`], [null, 'account', 'custom']]);
  });

  for (const [order, rows] of [
    ['holders first, the package-less row saved last', [[[ALPHA, 'account'], 1], [[BETA, 'contact'], 2], [[null, 'account'], 3]]],
    ['the package-less row stored first, saved last', [[[null, 'account'], 3], [[BETA, 'contact'], 2], [[ALPHA, 'account'], 1]]],
    ['the package-less row saved first', [[[null, 'account'], 1], [[BETA, 'contact'], 2], [[ALPHA, 'account'], 3]]],
  ] as Array<[string, Array<[Binding, number]>]>) {
    it(`stored rows, ALPHA on account, BETA on contact, a package-less row on account (${order}): every read without the pass answers what it answers after it — a read naming ALPHA its customization (BEFORE: ALPHA's own row without the pass)`, async () => {
      for (const [binding, version] of rows) await seed(binding, version);
      const without = await reads(cold());
      expect(without).toEqual([REFUSED, 'env@account', `${BETA}@contact`, undefined, [`${BETA}@contact`, 'env@account']]);
      expect(await reads(await bootPass())).toEqual(without);
      expect(driver.update).not.toHaveBeenCalled();
    });
  }

  for (const order of ['ALPHA first', 'the package-less item first'] as const) {
    it(`registered through the manager (${order}), BETA on contact: the item in memory, the stored row and every read after a reboot agree (BEFORE, package-less first: the stored row went to BETA, so after a reboot a read naming BETA answered it)`, async () => {
      const m = cold();
      const register = (binding: Binding, label?: string) =>
        m.register('action', 'approve', { ...bodyOf(binding, label), ...(binding[0] ? { _packageId: binding[0] } : {}) });
      await register([BETA, 'contact']);
      if (order === 'ALPHA first') {
        await register([ALPHA, 'account']);
        await register([null, 'account'], 'custom');
      } else {
        await register([null, 'account'], 'custom');
        await register([ALPHA, 'account']);
      }
      const inProcess = await reads(m);
      const winner = order === 'ALPHA first' ? 'custom' : `${ALPHA}@account`;
      expect(inProcess).toEqual([REFUSED, winner, `${BETA}@contact`, undefined, [winner, `${BETA}@contact`].sort()]);
      expect(await stored()).toEqual([[ALPHA, 'account', winner], [BETA, 'contact', `${BETA}@contact`]]);
      expect(await reads(cold())).toEqual(inProcess);
      expect(await reads(await bootPass())).toEqual(inProcess);
    });
  }
});

/**
 * [#32986; follow-up of #32198, ADR-0150 D4] On a host that declares its
 * package, the boot priming pass stamps a package-less stored row of a type
 * NOT stored per `(package, name)` (`object`, `view`, `app`, `hook`,
 * `dashboard` …) with the host's package (`applyProtection`), and the stamp
 * stays: an `object` row so stamped is still registered by ObjectQL as the
 * host package's contribution (`_packageId ?? 'metadata-service'`). But since
 * #32198 `unregisterPackage` selects a package's items by `_packageId` too,
 * so `unregisterPackage(host)` deleted the environment's own rows — the
 * registry entry and the stored row both. The removal now leaves an item a
 * stored-row loader handed on naming no package, whose only claim to the
 * package is the stamp the pass put on it.
 *
 * BEFORE (`main`): every case below not marked CONTROL lost the row (the
 * registry entry gone, the stored row deleted). The CONTROLs answer on `main`
 * as here.
 */
describe('[#32986] unregisterPackage of the host package keeps the environment\'s own rows the boot pass stamped with the host', () => {
  const HOST = 'com.host.app';
  const OTHER = 'com.other.app';
  /** One name per type, each a name the type's own write rule keeps as it is. */
  const ITEMS: ReadonlyArray<readonly [type: string, name: string]> = [
    ['object', 'env_account'], ['view', 'env_account.all'], ['app', 'env_app'], ['hook', 'env_hook'], ['dashboard', 'env_dashboard'],
  ];
  let driver: IDataDriver;

  const seed = (type: string, name: string, packageId: string | null, body: Record<string, unknown> = {}) =>
    driver.create('sys_metadata', {
      id: `${type}_${name}_${packageId ?? 'env'}`, type, name, state: 'active', version: 1, checksum: `${type}_${name}_${packageId ?? 'env'}`,
      source: 'database', package_id: packageId, metadata: JSON.stringify({ name, label: packageId ?? 'env', ...body }),
    });
  /** The real pass over one database loader, on a host that declares `hostPackage`. */
  const bootPass = async (hostPackage?: string) => {
    const plugin = new MetadataPlugin({ ...(hostPackage ? { packageId: hostPackage } : {}), watch: false, filesystemLoader: true, config: { bootstrap: 'eager' } });
    const m = (plugin as any).manager as MetadataManager;
    (m as any).loaders.clear();
    m.registerLoader(new DatabaseLoader({ driver }));
    await (plugin as any)._loadFromFileSystem({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() } });
    return m;
  };
  /** Per item: the registry's stamp, what a read answers, and whether its stored row is still there. */
  const state = async (m: MetadataManager) => {
    const out: unknown[] = [];
    for (const [type, name] of ITEMS) {
      const held = (m as any).registry.get(type)?.get(name) as { _packageId?: string } | undefined;
      const read = (await m.get(type, name)) as { label?: string } | undefined;
      const rows = await driver.find('sys_metadata', { where: { type, name } } as never);
      out.push([type, held?._packageId ?? null, read?.label ?? null, rows.length]);
    }
    return out;
  };

  beforeEach(() => {
    driver = createMockDriver();
  });

  it('package-less rows of object, view, app, hook and dashboard, on a host declaring its package: the pass stamps them with the host as before, and unregisterPackage(host) keeps each registry entry and stored row (BEFORE: every one deleted)', async () => {
    for (const [type, name] of ITEMS) await seed(type, name, null);
    const m = await bootPass(HOST);
    const primed = ITEMS.map(([type]) => [type, HOST, 'env', 1]);
    expect(await state(m), 'the stamp, as before: the object contribution owner does not move').toEqual(primed);
    await m.unregisterPackage(HOST);
    expect(await state(m)).toEqual(primed);
  });

  /**
   * [#32985; maintainer decision 2026-11-14] FROM removed TO kept and reported
   * unless forced: a row whose body names the host by the `_packageId` stamp
   * alone, its column empty, cannot be told from the environment's row a
   * 17.0.0–18.3.0 boot stamped with the host, so the removal is fail-closed.
   */
  it('[#32985] the host\'s own rows stored with its stamp alone (as a host item the pass seeded is stored): unregisterPackage(host) keeps and reports each (BEFORE: each removed); with `force` it removes each, from the registry and storage', async () => {
    for (const [type, name] of ITEMS) await seed(type, name, null, { _packageId: HOST });
    const m = await bootPass(HOST);
    expect(await state(m)).toEqual(ITEMS.map(([type]) => [type, HOST, 'env', 1]));
    const kept = await m.unregisterPackageWithReport(HOST);
    const sorted = (pairs: unknown[][]) => [...pairs].sort((a, b) => String(a).localeCompare(String(b)));
    expect(sorted(kept.kept.map(({ type, name, reason }) => [type, name, reason]))).toEqual(sorted(ITEMS.map(([type, name]) => [type, name, 'stamp-only-row'])));
    expect(kept.removed).toEqual([]);
    expect(await state(m)).toEqual(ITEMS.map(([type]) => [type, HOST, 'env', 1]));
    const forced = await m.unregisterPackageWithReport(HOST, { force: true });
    expect([forced.kept, forced.removed.map(({ type }) => type).sort()]).toEqual([[], ITEMS.map(([type]) => type).sort()]);
    expect(await state(m)).toEqual(ITEMS.map(([type]) => [type, null, null, 0]));
  });

  /**
   * [#32986, review S2] The legacy `package` key is the item's own claim, as
   * 18.3.0's `unregisterPackage` read it: the row is the host's, though its
   * stored body names no package the store's reads index (`_packageId`).
   */
  it('CONTROL the host\'s own rows naming it through the legacy `package` key in their stored bodies: unregisterPackage(host) still removes each, from the registry and storage', async () => {
    for (const [type, name] of ITEMS) await seed(type, name, null, { package: HOST });
    const m = await bootPass(HOST);
    expect(await state(m)).toEqual(ITEMS.map(([type]) => [type, HOST, 'env', 1]));
    await m.unregisterPackage(HOST);
    expect(await state(m)).toEqual(ITEMS.map(([type]) => [type, null, null, 0]));
  });

  it('an item registered in memory for the host (code) beside the environment\'s rows: unregisterPackage(host) removes the host\'s item and keeps the environment\'s (BEFORE: both removed)', async () => {
    for (const [type, name] of ITEMS) await seed(type, name, null);
    const m = await bootPass(HOST);
    await m.registerInMemory('object', 'host_thing', { name: 'host_thing', label: 'code', _packageId: HOST });
    await m.unregisterPackage(HOST);
    expect(await m.get('object', 'host_thing')).toBeUndefined();
    expect(await state(m)).toEqual(ITEMS.map(([type]) => [type, HOST, 'env', 1]));
  });

  it('CONTROL unregisterPackage of another package, and a host declaring no package: the environment\'s rows are untouched, unstamped on the second', async () => {
    for (const [type, name] of ITEMS) await seed(type, name, null);
    const m = await bootPass(HOST);
    await m.unregisterPackage(OTHER);
    expect(await state(m)).toEqual(ITEMS.map(([type]) => [type, HOST, 'env', 1]));
    const bare = await bootPass();
    await bare.unregisterPackage(HOST);
    expect(await state(bare)).toEqual(ITEMS.map(([type]) => [type, null, 'env', 1]));
  });
});

/**
 * [#32985; maintainer decision 2026-11-14 on #32985] `@objectstack/metadata`
 * 17.0.0–18.3.0, on a host declaring its package (eager, no `artifactSource`,
 * a `DatabaseLoader`), saved each package-less row its boot pass read back
 * stamped with the host (`_packageId`, `_provenance`, a new version). Such a
 * row names the host by the stamp alone, its `package_id` column empty, and
 * the #32986 mark does not reach it (its stored body already names the host).
 * Rows seeded here as 18.3.0 left them, for types stored per `(package,
 * name)` and types that are not, and for a row another writer stored.
 *
 * BEFORE (`main` at this branch's base, same fixtures; measured over a real
 * 18.3.0-built SQLite database: 34 of 37 rows deleted, a never-stamped control
 * 0): the boot bound each by-package row's column to the host, and
 * `unregisterPackage(host)` deleted every row and registry entry.
 */
describe('[#32985] unregisterPackage keeps the rows that name the package by the `_packageId` stamp alone, and the boot binds no column from them', () => {
  const HOST = 'com.host.app';
  const OTHER = 'com.other.app';
  const ITEMS: ReadonlyArray<readonly [type: string, name: string]> = [
    ['object', 'env_account'], ['view', 'env_account.all'], ['app', 'env_app'], ['agent', 'env_agent'], ['flow', 'env_flow'], ['tool', 'env_tool'],
  ];
  let driver: IDataDriver;

  /** A row as an 18.3.0 boot left it: its body stamped by the boot, version 2, column empty. */
  const seed = (type: string, name: string, body: Record<string, unknown>, source = 'database') =>
    driver.create('sys_metadata', {
      id: `${type}_${name}`, type, name, state: 'active', version: 2, checksum: `${type}_${name}`,
      source, package_id: null, metadata: JSON.stringify({ name, label: 'env', ...body }),
    });
  const stamped = { _packageId: HOST, _provenance: 'package' };
  const bootPass = async () => {
    const plugin = new MetadataPlugin({ packageId: HOST, watch: false, filesystemLoader: true, config: { bootstrap: 'eager' } });
    const m = (plugin as any).manager as MetadataManager;
    (m as any).loaders.clear();
    m.registerLoader(new DatabaseLoader({ driver }));
    await (plugin as any)._loadFromFileSystem({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() } });
    return m;
  };
  /** Per item: what a read answers, and its stored rows' columns. */
  const state = async (m: MetadataManager) => {
    const out: unknown[] = [];
    for (const [type, name] of ITEMS) {
      const read = (await m.get(type, name)) as { label?: string } | undefined;
      const rows = (await driver.find('sys_metadata', { where: { type, name } } as never)) as Array<Record<string, unknown>>;
      out.push([type, read?.label ?? null, rows.map((row) => row.package_id ?? null)]);
    }
    return out;
  };
  const asLeft = ITEMS.map(([type]) => [type, 'env', [null]]);
  /** The registry's order of types is not the fixture's: compare by item. */
  const sortedByItem = <T extends { type: string; name: string }>(items: T[]) => [...items].sort((a, b) => `${a.type}/${a.name}`.localeCompare(`${b.type}/${b.name}`));

  beforeEach(() => {
    driver = createMockDriver();
    logger.warn.mockClear();
  });

  it('rows as an 18.3.0 boot left them: the boot binds no column (BEFORE: each by-package row bound to the host), and unregisterPackage(host) keeps every item and row, reporting each (BEFORE: every one deleted)', async () => {
    for (const [type, name] of ITEMS) await seed(type, name, stamped);
    const m = await bootPass();
    expect(await state(m), 'no column bound by the boot').toEqual(asLeft);
    expect(driver.update).not.toHaveBeenCalled();
    const result = await m.unregisterPackageWithReport(HOST);
    expect(result.removed).toEqual([]);
    expect(sortedByItem(result.kept)).toEqual(sortedByItem(ITEMS.map(([type, name]) => ({ type, name, reason: 'stamp-only-row', rows: [{ loader: 'database', id: `${type}_${name}`, source: 'database' }] }))));
    expect(await state(m)).toEqual(asLeft);
    expect(driver.delete).not.toHaveBeenCalled();
    const warned = logger.warn.mock.calls.filter(([message]) => String(message).includes(`unregisterPackage(${HOST}) kept`));
    expect(warned.map(([, meta]) => ({ ...meta, kept: [...meta.kept].sort() }))).toEqual([{ packageId: HOST, kept: ITEMS.map(([type, name]) => `${type}/${name}`).sort() }]);
  });

  it('a stamped row another writer stored (`source` other than database): kept the same (BEFORE: deleted)', async () => {
    for (const [type, name] of ITEMS) await seed(type, name, stamped, 'api');
    const m = await bootPass();
    const result = await m.unregisterPackageWithReport(HOST);
    expect(result.kept.map(({ rows }) => rows.map(({ source }) => source))).toEqual(ITEMS.map(() => ['api']));
    expect(await state(m)).toEqual(asLeft);
  });

  it('the contract\'s door (`unregisterPackage`, answering nothing) keeps them the same; with `force` it removes each item and row, as before', async () => {
    for (const [type, name] of ITEMS) await seed(type, name, stamped);
    const m = await bootPass();
    expect(await m.unregisterPackage(HOST)).toBeUndefined();
    expect(await state(m)).toEqual(asLeft);
    await m.unregisterPackage(HOST, { force: true });
    expect(await state(m)).toEqual(ITEMS.map(([type]) => [type, null, []]));
  });

  it('CONTROL rows naming the host by their own `packageId`: removed without `force`, from the registry and storage', async () => {
    for (const [type, name] of ITEMS) await seed(type, name, { packageId: HOST });
    const m = await bootPass();
    const result = await m.unregisterPackageWithReport(HOST);
    expect([result.kept, result.removed.length]).toEqual([[], ITEMS.length]);
    expect(await state(m)).toEqual(ITEMS.map(([type]) => [type, null, []]));
  });

  it('CONTROL unregisterPackage of another package: nothing kept, nothing removed, every row as it was', async () => {
    for (const [type, name] of ITEMS) await seed(type, name, stamped);
    const m = await bootPass();
    expect(await m.unregisterPackageWithReport(OTHER)).toEqual({ removed: [], kept: [] });
    expect(await state(m)).toEqual(asLeft);
  });

  it('a check that fails removes nothing: the read error is thrown before the first removal', async () => {
    for (const [type, name] of ITEMS) await seed(type, name, { packageId: HOST });
    await seed('page', 'env_page', stamped);
    const m = await bootPass();
    const loader = [...(m as any).loaders.values()][0] as DatabaseLoader;
    vi.spyOn(loader, 'stampOnlyRows').mockImplementation(async (type) => {
      if (type === 'page') throw new Error('connection reset');
      return [];
    });
    const before = await state(m);
    await expect(m.unregisterPackageWithReport(HOST)).rejects.toThrow('connection reset');
    expect(driver.delete).not.toHaveBeenCalled();
    expect(await state(m)).toEqual(before);
  });
});

/**
 * [#33003; follow-up of #32986, review S1 of PR #32999] The boot pass's mark
 * on an environment row it stamped with the host rode the registry object, so
 * a later write that registered a COPY still stamped with the host dropped it
 * — and stored the stamp in the row's body, so the next boot read the row as
 * the host's own too. `unregisterPackage(host)` then deleted the row again, in
 * that process and after a restart. The writers measured, each driven here
 * through the call it makes on this manager:
 *
 *  - ObjectQL's late-manifest bridge, the `ownPreviousCopy` arm: another
 *    package extends the environment's object and the bridge re-registers the
 *    merged object stamped with its owner, the host (`register`, `notify:
 *    false`); its withdrawal counterpart `restoreExtendedObjectCopies` puts the
 *    owner's body back the same way;
 *  - ObjectQL's object-copy follow (`putObjectCopy` → `registerInMemory`);
 *  - `publishPackage(host)` and `revertPackage(host)`, over
 *    `collectPackageMembers`, which counts a stamped environment row as the
 *    host's;
 *  - `importMetadata` with `conflictResolution: 'merge'` (`{ ...existing, ...item }`).
 *
 * A copy that replaces such a row and still names the host by the stamp alone
 * now keeps the row's mark, and the row is stored without the host stamp: the
 * environment's own row, read as such at the next boot. The registry entry
 * keeps the stamp (ObjectQL's owner does not move).
 *
 * Also pinned (review nits N1/N2 of PR #32999): a `state: 'draft'` row is
 * treated like an `active` one, and the rule holds for non-slotted types
 * beyond the five #32986 names (`page`, `report`; `flow` is stored per
 * `(package, name)` and is not under this rule).
 *
 * BEFORE (#32999's head): every case below not marked CONTROL lost the row.
 *
 * [#32985] A CONTROL whose host row is stored with the host's stamp alone
 * passes `force`: without it `unregisterPackage` keeps every such row
 * (`MetadataLoader.stampOnlyRows`), and these CONTROLs pin what the mark
 * alone keeps, which `force` does not lift.
 */
describe('[#33003] a write that rewrites an environment row the boot pass stamped keeps it the environment\'s: unregisterPackage(host) keeps it in process and after a reboot', () => {
  const HOST = 'com.host.app';
  const EXT = 'com.ext.app';
  /** [type, name, state]: one draft row (N1), and two non-slotted types beyond the five (N2). */
  const ITEMS: ReadonlyArray<readonly [type: string, name: string, state: 'active' | 'draft']> = [
    ['object', 'env_account', 'active'], ['object', 'env_draft', 'draft'], ['view', 'env_account.all', 'active'],
    ['app', 'env_app', 'active'], ['hook', 'env_hook', 'active'], ['dashboard', 'env_dashboard', 'active'],
    ['page', 'env_page', 'active'], ['report', 'env_report', 'active'],
  ];
  const OBJECTS = ITEMS.filter(([type]) => type === 'object');
  let driver: IDataDriver;

  const seed = (type: string, name: string, state: string, body: Record<string, unknown>) =>
    driver.create('sys_metadata', {
      id: `${type}_${name}`, type, name, state, version: 1, checksum: `${type}_${name}`,
      source: 'database', package_id: null, metadata: JSON.stringify({ name, label: 'env', ...body }),
    });
  const bootPass = async () => {
    const plugin = new MetadataPlugin({ packageId: HOST, watch: false, filesystemLoader: true, config: { bootstrap: 'eager' } });
    const m = (plugin as any).manager as MetadataManager;
    (m as any).loaders.clear();
    m.registerLoader(new DatabaseLoader({ driver }));
    await (plugin as any)._loadFromFileSystem({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() } });
    return m;
  };
  /** Per item: the registry's stamp, whether a read answers it, and how many stored rows it has. */
  const state = async (m: MetadataManager, items: ReadonlyArray<readonly [string, string, string]> = ITEMS) => {
    const out: unknown[] = [];
    for (const [type, name] of items) {
      const held = (m as any).registry.get(type)?.get(name) as { _packageId?: string } | undefined;
      const rows = await driver.find('sys_metadata', { where: { type, name } } as never);
      out.push([type, name, held?._packageId ?? null, (await m.get(type, name)) !== undefined, rows.length]);
    }
    return out;
  };
  const kept = (items: ReadonlyArray<readonly [string, string, string]> = ITEMS) => items.map(([type, name]) => [type, name, HOST, true, 1]);
  const gone = (items: ReadonlyArray<readonly [string, string, string]> = ITEMS) => items.map(([type, name]) => [type, name, null, false, 0]);

  /** Each writer, driven through the call it makes on the manager; `items` = the rows it rewrites. */
  const WRITES: ReadonlyArray<{ writer: string; items: typeof ITEMS; write: (m: MetadataManager) => Promise<unknown> }> = [
    {
      writer: 'ObjectQL\'s late-manifest bridge, ownPreviousCopy arm (an extender\'s field merged, re-registered stamped with the owner)',
      items: OBJECTS,
      write: async (m) => {
        for (const [, name] of OBJECTS) {
          const current = (m as any).registry.get('object').get(name) as Record<string, unknown>;
          await m.register('object', name, { ...current, fields: { ext_score: { type: 'number' } }, _packageId: HOST }, { notify: false });
        }
      },
    },
    {
      writer: 'the bridge, then restoreExtendedObjectCopies (the owner\'s body put back, stamped with the owner)',
      items: OBJECTS,
      write: async (m) => {
        for (const [, name] of OBJECTS) {
          await m.register('object', name, { name, label: 'env', fields: { ext_score: { type: 'number' } }, _packageId: HOST }, { notify: false });
          await m.register('object', name, { name, label: 'env', _packageId: HOST }, { notify: false });
        }
      },
    },
    {
      writer: 'ObjectQL\'s object-copy follow (registerInMemory of the served body, stamped with the owner)',
      items: OBJECTS,
      write: async (m) => {
        for (const [, name] of OBJECTS) m.registerInMemory('object', name, { name, label: 'served', _packageId: HOST });
      },
    },
    { writer: 'publishPackage(host)', items: ITEMS, write: (m) => m.publishPackage(HOST, { validate: false }) },
    {
      writer: 'publishPackage(host), then revertPackage(host)',
      items: ITEMS,
      write: async (m) => {
        expect((await m.publishPackage(HOST, { validate: false })).success).toBe(true);
        await m.revertPackage(HOST);
      },
    },
    {
      writer: 'importMetadata, conflictResolution merge',
      items: ITEMS,
      write: (m) => m.importMetadata(
        Object.fromEntries(ITEMS.map(([type]) => [type, ITEMS.filter(([t]) => t === type).map(([, name]) => ({ name, description: 'imported' }))])),
        { conflictResolution: 'merge' },
      ),
    },
  ];

  beforeEach(() => {
    driver = createMockDriver();
  });

  for (const { writer, items, write } of WRITES) {
    it(`${writer}: unregisterPackage(host) in the same process keeps each rewritten row, registry entry and stored row (BEFORE: deleted)`, async () => {
      for (const [type, name, rowState] of ITEMS) await seed(type, name, rowState, {});
      const m = await bootPass();
      await write(m);
      expect(await state(m, items), 'the stamp stays on the registry entry: the owner does not move').toEqual(kept(items));
      await m.unregisterPackage(HOST);
      expect(await state(m)).toEqual(kept());
    });

    it(`${writer}: after a reboot from the same database, unregisterPackage(host) keeps each rewritten row (BEFORE: the stored stamp made it the host's, and it was deleted)`, async () => {
      for (const [type, name, rowState] of ITEMS) await seed(type, name, rowState, {});
      await write(await bootPass());
      const rebooted = await bootPass();
      expect(await state(rebooted)).toEqual(kept());
      await rebooted.unregisterPackage(HOST);
      expect(await state(rebooted)).toEqual(kept());
    });

    it(`CONTROL ${writer}: the host's own rows (stored bodies carrying its stamp) are still removed with \`force\`, in the same process and after a reboot`, async () => {
      for (const [type, name, rowState] of ITEMS) await seed(type, name, rowState, { _packageId: HOST });
      const m = await bootPass();
      await write(m);
      const rebooted = await bootPass();
      expect(await state(rebooted)).toEqual(kept());
      await rebooted.unregisterPackage(HOST, { force: true });
      expect(await state(rebooted)).toEqual(gone());
      // The same rows, removed by the first process too (already gone from storage).
      await m.unregisterPackage(HOST, { force: true });
      expect(await state(m)).toEqual(gone());
    });
  }

  it('CONTROL a copy that names the host by its own key (packageId) is the host\'s item: unregisterPackage(host) removes it', async () => {
    for (const [type, name, rowState] of ITEMS) await seed(type, name, rowState, {});
    const m = await bootPass();
    await m.register('object', 'env_account', { name: 'env_account', label: 'env', packageId: HOST, _packageId: HOST });
    await m.unregisterPackage(HOST);
    expect(await state(m)).toEqual(ITEMS.map(([type, name]) => name === 'env_account' ? [type, name, null, false, 0] : [type, name, HOST, true, 1]));
  });

  it('CONTROL a stored row that now names the host in its own body, read again by the pass over the marked entry, is the host\'s: unregisterPackage(host) with `force` removes it', async () => {
    for (const [type, name, rowState] of ITEMS) await seed(type, name, rowState, {});
    const plugin = new MetadataPlugin({ packageId: HOST, watch: false, filesystemLoader: true, config: { bootstrap: 'eager' } });
    const m = (plugin as any).manager as MetadataManager;
    (m as any).loaders.clear();
    m.registerLoader(new DatabaseLoader({ driver }));
    const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
    await (plugin as any)._loadFromFileSystem({ logger });
    // Another writer (a peer node, a CLI) stores the host's own row under the name.
    await driver.update('sys_metadata', 'object_env_account', { metadata: JSON.stringify({ name: 'env_account', label: 'host', _packageId: HOST }), checksum: 'host' });
    // A fresh loader over the store (no read cache), as a reload reads it.
    (m as any).loaders.clear();
    m.registerLoader(new DatabaseLoader({ driver }));
    await (plugin as any)._loadFromFileSystem({ logger });
    expect((m as any).registry.get('object').get('env_account')).toMatchObject({ label: 'host', _packageId: HOST });
    await m.unregisterPackage(HOST, { force: true });
    expect(await state(m)).toEqual(ITEMS.map(([type, name]) => name === 'env_account' ? [type, name, null, false, 0] : [type, name, HOST, true, 1]));
  });

  it('CONTROL a copy stamped with another package is that package\'s item: unregisterPackage of that package with `force` removes it', async () => {
    for (const [type, name, rowState] of ITEMS) await seed(type, name, rowState, {});
    const m = await bootPass();
    await m.register('object', 'env_account', { name: 'env_account', label: 'env', _packageId: EXT }, { notify: false });
    await m.unregisterPackage(EXT, { force: true });
    expect(await state(m)).toEqual(ITEMS.map(([type, name]) => name === 'env_account' ? [type, name, null, false, 0] : [type, name, HOST, true, 1]));
  });

  /**
   * [#33003, review S3] An unstamped replacement (an import without `merge`,
   * a `bulkRegister`) keeps the row's mark and its host, so the copy ObjectQL's
   * object-copy follow then writes, stamped with the registry owner (still the
   * host), is the row too.
   */
  for (const [writer, replace] of [
    ['importMetadata overwrite', (m: MetadataManager) => m.importMetadata({ object: [{ name: 'env_account', label: 'replaced' }] }, { conflictResolution: 'overwrite' })],
    ['bulkRegister', (m: MetadataManager) => m.bulkRegister([{ type: 'object', name: 'env_account', data: { name: 'env_account', label: 'replaced' } }])],
  ] as const) {
    it(`an unstamped replacement (${writer}), then the object-copy follow stamped with the host: unregisterPackage(host) keeps the row (BEFORE: deleted)`, async () => {
      for (const [type, name, rowState] of ITEMS) await seed(type, name, rowState, {});
      const m = await bootPass();
      await replace(m);
      m.registerInMemory('object', 'env_account', { name: 'env_account', label: 'served', _packageId: HOST });
      await m.unregisterPackage(HOST);
      expect(await state(m)).toEqual(kept());
    });
  }

  /**
   * [#33003, review S2] `rollback` persists through the loader's own rollback
   * path, not `register`. A version a rewrite stored before #33003 carries the
   * host stamp; restored over the environment's row, it is that row.
   */
  it('rollback to a version stored with the host stamp: unregisterPackage(host) keeps the row in this process and after a reboot (BEFORE: deleted after the reboot)', async () => {
    for (const [type, name, rowState] of ITEMS) await seed(type, name, rowState, {});
    const m = await bootPass();
    // A version a rewrite stored before #33003: the body carries the host stamp.
    await (m as any).getDatabaseLoader().save('object', 'env_account', { name: 'env_account', label: 'stamped', _packageId: HOST });
    await m.register('object', 'env_account', { name: 'env_account', label: 'later' });
    await m.rollback('object', 'env_account', 2);
    const rebooted = await bootPass();
    await rebooted.unregisterPackage(HOST);
    expect(await state(rebooted)).toEqual(kept());
    await m.unregisterPackage(HOST);
    expect(await state(m)).toEqual(kept());
  });

  it('CONTROL rollback of the host\'s own row to a stamped version: removed with `force` after a reboot', async () => {
    for (const [type, name, rowState] of ITEMS) await seed(type, name, rowState, { _packageId: HOST });
    const m = await bootPass();
    await (m as any).getDatabaseLoader().save('object', 'env_account', { name: 'env_account', label: 'stamped', _packageId: HOST });
    await m.register('object', 'env_account', { name: 'env_account', label: 'later', _packageId: HOST });
    await m.rollback('object', 'env_account', 2);
    const rebooted = await bootPass();
    await rebooted.unregisterPackage(HOST, { force: true });
    expect(await state(rebooted)).toEqual(gone());
  });

  it('CONTROL unregisterPackage of the extender leaves the environment\'s object the bridge rewrote, and of another package nothing moves', async () => {
    for (const [type, name, rowState] of ITEMS) await seed(type, name, rowState, {});
    const m = await bootPass();
    await WRITES[0].write(m);
    await m.unregisterPackage(EXT);
    expect(await state(m)).toEqual(kept());
  });
});

/**
 * [#32680; follow-up of #32521, contract review F2/F3/F4, epic #31527 red line
 * 2, ADR-0150 D3/D4] `MetadataManager.loadMany` reads a by-package type's
 * bodies and packages off the loader's keyed entries (each body its own row's,
 * stamped with that row's package), FROM pairing `loadMany`'s bodies to the
 * keyed entries by content. So no body of a name is left unstamped because
 * another row's body says the same name (F2) or because the loader serialises
 * its two reads differently (F3), and `MetadataManager.loadManyKeyed` carries
 * each entry's package (F4).
 *
 * BEFORE (measured on main d4fbb4db, same fixtures, every type below): in the
 * F2 shape `loadMany` handed on one unstamped body of the name, the pass filed
 * it in the bare slot (registry keys `['helper']`) and a bare read after the
 * pass answered it (`com.alpha.app`); with F3's loader both holders were
 * handed on unstamped; `loadManyKeyed` entries carried no package; one holder
 * beside another row's body of its name was handed on unstamped. The CONTROLs
 * answered as here.
 */
describe('[#32680] the plural read takes a by-package name\'s bodies and packages off the keyed entries', () => {
  const ALPHA = 'com.alpha.app';
  const BETA = 'com.beta.app';
  const GAMMA = 'com.gamma.app';
  const UNBUNDLED = [...PACKAGE_SLOTTED_STORE_TYPES].filter((type) => !isBundledStoreType(type));
  const BOOT_PASS_READS = UNBUNDLED.filter((type) => DEFAULT_METADATA_TYPE_REGISTRY.some((entry) => entry.type === type));
  let driver: IDataDriver;

  const seed = (type: string, packageId: string | null, version: number, name = 'helper', body: Record<string, unknown> = {}) =>
    driver.create('sys_metadata', {
      id: `${type}_${name}_${packageId ?? 'env'}_${version}`, type, name, state: 'active', version, checksum: `${type}_${name}_${version}`,
      source: 'database', package_id: packageId, metadata: JSON.stringify({ name: 'helper', label: packageId ?? 'env', ...body }),
    });
  /** The F2 shape: two holders of `helper`, and a package-less row keyed `stray` whose body says `helper`, byte for byte ALPHA's. */
  const seedF2 = async (type: string, strayFirst = false) => {
    if (strayFirst) await seed(type, null, 3, 'stray', { label: ALPHA });
    await seed(type, ALPHA, 1);
    await seed(type, BETA, 2);
    if (!strayFirst) await seed(type, null, 3, 'stray', { label: ALPHA });
  };
  const cold = (loader: MetadataLoader = new DatabaseLoader({ driver })) => {
    const m = new MetadataManager({ formats: ['json'], loaders: [] });
    m.registerLoader(loader);
    return m;
  };
  const bootPass = async (loader: MetadataLoader = new DatabaseLoader({ driver })) => {
    const plugin = new MetadataPlugin({ watch: false, filesystemLoader: true, config: { bootstrap: 'eager' } });
    const m = (plugin as any).manager as MetadataManager;
    (m as any).loaders.clear();
    m.registerLoader(loader);
    await (plugin as any)._loadFromFileSystem({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() } });
    return m;
  };
  const answer = async (m: MetadataManager, type: string, name: string, packageId?: string) => {
    try {
      const item = (await m.get(type, name, packageId)) as { label?: string } | undefined;
      return item?.label;
    } catch (e: any) {
      return [e?.code, e?.status, e?.refusal?.reason, ...(e?.refusal?.candidates ?? []).map((c: any) => c.packageId ?? c.kind).sort()];
    }
  };
  const REFUSED = ['RESOURCE_CONFLICT', 409, 'ambiguous-in-environment', ALPHA, BETA];
  const stamps = async (m: MetadataManager, type: string) =>
    ((await m.loadMany(type)) as Array<Record<string, unknown>>).map((item) => [item._packageId ?? null, item.label]);
  const keyedPackages = async (m: MetadataManager, type: string) =>
    (await m.loadManyKeyed(type)).map((entry) => [entry.name, entry.packageId ?? null, (entry.data as { label?: string }).label]);
  const registryKeys = (m: MetadataManager, type: string) => [...(((m as any).registry.get(type) as Map<string, unknown> | undefined)?.keys() ?? [])];

  beforeEach(() => {
    driver = createMockDriver();
  });

  for (const type of BOOT_PASS_READS) {
    for (const strayFirst of [false, true]) {
      it(`${type}, F2 shape (another row's body says the name, ${strayFirst ? 'stored first' : 'stored last'}): both holders are handed on stamped, and after the pass a bare read is refused 409 naming both, as without it`, async () => {
        await seedF2(type, strayFirst);
        expect(await answer(cold(), type, 'helper')).toEqual(REFUSED);
        expect((await stamps(cold(), type)).filter(([packageId]) => packageId !== null)).toEqual([[ALPHA, ALPHA], [BETA, BETA]]);
        const m = await bootPass();
        // The other row's body is filed in the name's bare slot, as the pass files any
        // package-less body beside two holders (by its body's name, as before).
        expect(registryKeys(m, type)).toEqual([`${ALPHA}\u0000helper`, `${BETA}\u0000helper`, 'helper']);
        // An action name's package-less registry slot no loader stores under the name is
        // counted as the platform's (#32560), so its refusal names it too.
        expect(await answer(m, type, 'helper')).toEqual(type === 'action' ? [...REFUSED, 'platform'] : REFUSED);
        for (const packageId of [ALPHA, BETA, GAMMA]) {
          expect([packageId, await answer(m, type, 'helper', packageId)]).toEqual([packageId, await answer(cold(), type, 'helper', packageId)]);
        }
        expect(driver.update).not.toHaveBeenCalled();
      });
    }
  }

  it('agent, F3: a loader whose two reads serialise a body differently still hands both holders on stamped', async () => {
    await seed('agent', ALPHA, 1);
    await seed('agent', BETA, 2);
    class ReorderingLoader extends DatabaseLoader {
      override async loadMany<T = any>(type: string, options?: any): Promise<T[]> {
        // The same bodies, keys in another order: their serialisations no longer agree.
        return (await super.loadMany<Record<string, unknown>>(type, options))
          .map((body) => Object.fromEntries(Object.entries(body).reverse())) as T[];
      }
    }
    expect(await stamps(cold(new ReorderingLoader({ driver })), 'agent')).toEqual([[ALPHA, ALPHA], [BETA, BETA]]);
    const m = await bootPass(new ReorderingLoader({ driver }));
    expect(await answer(m, 'agent', 'helper')).toEqual(REFUSED);
    // A row the keyed read cannot name (its `name` column empty) is still handed on, once, unstamped.
    await driver.create('sys_metadata', {
      id: 'agent_unnamed', type: 'agent', name: null, state: 'active', version: 3, checksum: 'agent_unnamed',
      source: 'database', package_id: null, metadata: JSON.stringify({ label: 'empty name column' }),
    });
    expect(await stamps(cold(new ReorderingLoader({ driver })), 'agent')).toEqual([[ALPHA, ALPHA], [BETA, BETA], [null, 'empty name column']]);
  });

  for (const type of UNBUNDLED) {
    it(`${type}, F4: MetadataManager.loadManyKeyed carries each entry's package`, async () => {
      await seed(type, ALPHA, 1);
      await seed(type, BETA, 2);
      await seed(type, null, 3, 'solo', { name: 'solo' });
      expect(await keyedPackages(cold(), type)).toEqual([['helper', ALPHA, ALPHA], ['helper', BETA, BETA], ['solo', null, 'env']]);
    });
  }

  it('email_template, F4: MetadataManager.loadManyKeyed carries each entry\'s package', async () => {
    for (const [packageId, version] of [[ALPHA, 1], [BETA, 2]] as const) {
      await driver.create('sys_metadata', {
        id: `et_${packageId}`, type: 'email_template', name: 'welcome', state: 'active', version, checksum: `et_${packageId}`,
        source: 'database', package_id: packageId, metadata: JSON.stringify({ name: 'welcome', locale: 'en-US', subject: packageId, bodyHtml: '<p/>', label: packageId }),
      });
    }
    expect(await keyedPackages(cold(), 'email_template')).toEqual([['welcome', ALPHA, ALPHA], ['welcome', BETA, BETA]]);
  });

  for (const type of BOOT_PASS_READS) {
    it(`${type}, one holder beside another row's body that says its name: handed on stamped, and after the pass every read answers as without it`, async () => {
      await seed(type, ALPHA, 1);
      await seed(type, null, 2, 'stray', { label: 'stray' });
      expect(await stamps(cold(), type)).toEqual([[ALPHA, ALPHA]]);
      const m = await bootPass();
      expect(registryKeys(m, type)).toEqual([`${ALPHA}\u0000helper`]);
      for (const packageId of [undefined, ALPHA, GAMMA]) {
        expect([packageId ?? null, await answer(m, type, 'helper', packageId)]).toEqual([packageId ?? null, await answer(cold(), type, 'helper', packageId)]);
      }
    });

    it(`CONTROL ${type}, one holder: handed on stamped with its row's package, and after the pass a bare read answers it, as before`, async () => {
      await seed(type, ALPHA, 1);
      expect(await stamps(cold(), type)).toEqual([[ALPHA, ALPHA]]);
      const m = await bootPass();
      expect(registryKeys(m, type)).toEqual([`${ALPHA}\u0000helper`]);
      expect(await answer(m, type, 'helper')).toBe(ALPHA);
      expect(await answer(m, type, 'helper', ALPHA)).toBe(ALPHA);
      expect(await answer(m, type, 'helper', GAMMA)).toBeUndefined();
    });
  }
});

/**
 * [#32681; seat ruling A on #32681, ADR-0150 D4] The unscoped plural read
 * counts an action name's holders per `(object, name)` (`pluralEntryKeys`): a
 * stored package-less row bound to an object no package binds the name to is
 * the environment's own item and keeps an entry of its own, where it was
 * folded into the name's one holder by name. So the boot priming pass
 * registers both rows, and every read after the pass answers what it answers
 * without it.
 *
 * BEFORE (measured on main `fc283d6d97`, same fixtures), with the
 * package-less row saved last: the plural read handed on that row alone, the
 * registry ended with the package-less key alone, and after the pass a read
 * naming the holder answered the package-less row (ALPHA: the `contact` row;
 * BETA: the `account` row) where the read without the pass answered the
 * holder's own one. Saved first: the plural read handed on the holder's row
 * alone, and the package-less row was in no registry slot. The CONTROLs
 * answered as here.
 */
describe('[#32681] the plural read counts an action name\'s holders per (object, name): a package-less row on an object no package binds is the environment\'s own', () => {
  const ALPHA = 'com.alpha.app';
  const BETA = 'com.beta.app';
  let driver: IDataDriver;

  /** A binding of `approve`: its package (`null`: none) and its object (`null`: object-less). */
  type Binding = readonly [packageId: string | null, objectName: string | null];
  const labelOf = ([packageId, objectName]: Binding) => `${packageId ?? 'env'}@${objectName ?? 'global'}`;
  /** A stored row of `approve`, bound by its columns, at `version`. */
  const seed = (binding: Binding, version: number) =>
    driver.create('sys_metadata', {
      id: `approve_${labelOf(binding)}`, type: 'action', name: 'approve', state: 'active', version, checksum: `approve_${version}`,
      source: 'database', package_id: binding[0], bundle_member: binding[1],
      metadata: JSON.stringify({ name: 'approve', label: labelOf(binding), ...(binding[1] ? { objectName: binding[1] } : {}) }),
    });
  const cold = () => {
    const m = new MetadataManager({ formats: ['json'], loaders: [] });
    m.registerLoader(new DatabaseLoader({ driver }));
    return m;
  };
  const bootPass = async () => {
    const plugin = new MetadataPlugin({ watch: false, filesystemLoader: true, config: { bootstrap: 'eager' } });
    const m = (plugin as any).manager as MetadataManager;
    (m as any).loaders.clear();
    m.registerLoader(new DatabaseLoader({ driver }));
    await (plugin as any)._loadFromFileSystem({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() } });
    return m;
  };
  /** What a read answers: the body's label, or the refusal's code, status, reason and holders. */
  const answer = async (m: MetadataManager, packageId?: string) => {
    try {
      return ((await m.get('action', 'approve', packageId)) as { label?: string } | undefined)?.label;
    } catch (e: any) {
      return [e?.code, e?.status, e?.refusal?.reason, ...(e?.refusal?.candidates ?? []).map((c: any) => c.packageId ?? c.kind).sort()];
    }
  };
  /** Every read: bare, naming ALPHA, naming BETA; and the listed labels. */
  const reads = async (m: MetadataManager) => [
    ...(await Promise.all([undefined, ALPHA, BETA].map((packageId) => answer(m, packageId)))),
    ((await m.list('action')) as Array<{ label?: string }>).map((item) => item.label).sort(),
  ];
  /** The registry's keys of `approve`, spelled `PACKAGE|OBJECT>name`, sorted. */
  const registryKeys = (m: MetadataManager) => [...(((m as any).registry.get('action') as Map<string, unknown> | undefined)?.keys() ?? [])]
    .map((key) => key.replace(/\u0000/g, '|').replace(/\u0001/g, '>')).sort();
  /** What the unscoped plural read hands on: `[package stamp, label]`, sorted. */
  const plural = async () => ((await cold().loadMany('action')) as Array<{ _packageId?: string; label?: string }>)
    .map((item) => [item._packageId ?? null, item.label]).sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));

  beforeEach(() => {
    driver = createMockDriver();
  });

  const MOVED: ReadonlyArray<[shape: string, holder: Binding, packageLess: Binding, readsAfter: unknown[], keys: string[]]> = [
    ['mirror shape: ALPHA on account, a package-less row on contact', [ALPHA, 'account'], [null, 'contact'],
      ['env@contact', `${ALPHA}@account`, 'env@contact', [`${ALPHA}@account`, 'env@contact']], [`${ALPHA}|account>approve`, 'contact>approve']],
    ['single holder on another object: BETA on contact, a package-less row on account', [BETA, 'contact'], [null, 'account'],
      ['env@account', 'env@account', `${BETA}@contact`, [`${BETA}@contact`, 'env@account']], [`${BETA}|contact>approve`, 'account>approve']],
    ['ALPHA on account, an object-less package-less row', [ALPHA, 'account'], [null, null],
      ['env@global', `${ALPHA}@account`, 'env@global', [`${ALPHA}@account`, 'env@global']], [`${ALPHA}|account>approve`, 'approve']],
    ['ALPHA object-less, a package-less row on account', [ALPHA, null], [null, 'account'],
      ['env@account', `${ALPHA}@global`, 'env@account', [`${ALPHA}@global`, 'env@account']], [`${ALPHA}|approve`, 'account>approve']],
  ];
  for (const [shape, holder, packageLess, readsAfter, keys] of MOVED) {
    for (const [order, versions] of [['the package-less row saved last', [1, 2]], ['the package-less row saved first', [2, 1]]] as const) {
      it(`${shape} (${order}): the plural read hands on both, the pass registers both, and every read after it answers what it answers without it`, async () => {
        await seed(holder, versions[0]);
        await seed(packageLess, versions[1]);
        expect(await plural()).toEqual([[holder[0], labelOf(holder)], [null, labelOf(packageLess)]]);
        const without = await reads(cold());
        expect(without).toEqual(readsAfter);
        const m = await bootPass();
        expect(registryKeys(m)).toEqual([...keys].sort());
        expect(await reads(m)).toEqual(without);
        expect(driver.update).not.toHaveBeenCalled();
      });
    }
  }

  for (const [order, versions] of [['the package-less row saved last', [1, 2]], ['the package-less row saved first', [2, 1]]] as const) {
    it(`CONTROL a name one package holds on one object: ALPHA on account and a package-less row on account (${order}) are one entry of the plural read, the one saved last, as before`, async () => {
      await seed([ALPHA, 'account'], versions[0]);
      await seed([null, 'account'], versions[1]);
      const last = versions[1] > versions[0] ? [null, 'env@account'] : [ALPHA, `${ALPHA}@account`];
      expect(await plural()).toEqual([last]);
      const m = await bootPass();
      expect(registryKeys(m)).toEqual([last[0] === null ? 'account>approve' : `${ALPHA}|account>approve`]);
    });
  }

  it('CONTROL two packages on one object: ALPHA and BETA on account and a package-less row on account are three entries, a bare read is refused naming both and the environment, before and after the pass', async () => {
    await seed([ALPHA, 'account'], 1);
    await seed([BETA, 'account'], 2);
    await seed([null, 'account'], 3);
    expect(await plural()).toEqual([[ALPHA, `${ALPHA}@account`], [BETA, `${BETA}@account`], [null, 'env@account']]);
    const without = await reads(cold());
    expect(without).toEqual([
      ['RESOURCE_CONFLICT', 409, 'ambiguous-in-environment', ALPHA, BETA, 'environment'], `${ALPHA}@account`, `${BETA}@account`,
      [`${ALPHA}@account`, `${BETA}@account`, 'env@account'],
    ]);
    const m = await bootPass();
    expect(registryKeys(m)).toEqual(['account>approve', `${ALPHA}|account>approve`, `${BETA}|account>approve`]);
    expect(await reads(m)).toEqual(without);
  });
});

// ---------- [#37013] the platform's record beside a package's same-named item ----------

describe('[#37013] a platform-registered skill and a package\'s same-named skill keep a slot each, in memory and in sys_metadata', () => {
  const NAME = 'data_explorer';
  const PKG = 'com.acme.crm';
  const platformSkill = (instructions: string) => ({ name: NAME, label: 'Data explorer', instructions });
  const packageSkill = (instructions: string) => ({ name: NAME, label: 'CRM explorer', instructions, _packageId: PKG, _provenance: 'package' });

  let driver: IDataDriver;
  const managerOver = () => new MetadataManager({ formats: ['json'], loaders: [new DatabaseLoader({ driver })] });
  /** A process that starts over the same rows, primed as the boot pass primes it (`MetadataPlugin`). */
  async function booted(): Promise<MetadataManager> {
    const manager = managerOver();
    for (const item of await manager.loadMany<Record<string, unknown>>('skill')) {
      await manager.register('skill', item.name as string, item, { notify: false, skipSourceLoader: true });
    }
    return manager;
  }
  const rows = async () => ((await driver.find('sys_metadata', { where: { type: 'skill', name: NAME } })) as Array<Record<string, unknown>>)
    .map((row) => ({ package_id: row.package_id ?? null, body: typeof row.metadata === 'string' ? JSON.parse(row.metadata) : row.metadata }));
  const rowOf = async (packageId: string | null) => (await rows()).find((row) => row.package_id === packageId)?.body;

  beforeEach(() => {
    driver = createMockDriver();
  });

  /** The platform registers at boot, then a package installs a skill of the same name. */
  async function platformThenPackage(): Promise<MetadataManager> {
    const manager = managerOver();
    await manager.register('skill', NAME, platformSkill('platform v1'), { notify: false, origin: 'platform' });
    await manager.register('skill', NAME, packageSkill('package rules'), { notify: false });
    return manager;
  }

  it('platform register, then a package write of the same name: both readable, each from its own slot (BASE: the package took over the platform\'s slot and row)', async () => {
    const manager = await platformThenPackage();
    expect(((await manager.getPlatformItem('skill', NAME)) as any)?.instructions).toBe('platform v1');
    expect(((await manager.getPlatformItem('skill', NAME)) as any)?._provenance).toBe('platform');
    expect(((await manager.get('skill', NAME, PKG)) as any)?.instructions).toBe('package rules');
    expect(((await manager.list('skill')) as any[]).map((item) => item.instructions).sort()).toEqual(['package rules', 'platform v1']);
    expect((await rows()).map((row) => [row.package_id, row.body.instructions]).sort()).toEqual([[null, 'platform v1'], [PKG, 'package rules']]);
    // …and a process that starts over the rows reads both, the stored platform stamp kept as it was read.
    const cold = managerOver();
    expect(((await cold.getPlatformItem('skill', NAME)) as any)?.instructions).toBe('platform v1');
    const primed = await booted();
    expect(((await primed.getPlatformItem('skill', NAME)) as any)?.instructions).toBe('platform v1');
    expect(((await primed.get('skill', NAME, PKG)) as any)?.instructions).toBe('package rules');
    expect((await rows()).map((row) => [row.package_id, row.body.instructions]).sort()).toEqual([[null, 'platform v1'], [PKG, 'package rules']]);
  });

  it('the platform re-registering on the next boot leaves the package\'s slot byte-identical (BASE: folded into the package\'s row as its customization)', async () => {
    await platformThenPackage();
    const before = JSON.stringify(await rowOf(PKG));
    const next = await booted();
    await next.register('skill', NAME, platformSkill('platform v2'), { notify: false, origin: 'platform' });
    expect(JSON.stringify(await rowOf(PKG))).toBe(before);
    expect(((await next.get('skill', NAME, PKG)) as any)?.instructions).toBe('package rules');
    expect((await rowOf(null))?.instructions).toBe('platform v2');
    expect(((await next.getPlatformItem('skill', NAME)) as any)?.instructions).toBe('platform v2');
  });

  it('the platform withdrawing its record leaves the package\'s slot (BASE: a removal naming no package took every slot of a one-holder name)', async () => {
    const manager = await platformThenPackage();
    const before = JSON.stringify(await rowOf(PKG));
    await manager.unregister('skill', NAME, { notify: false, origin: 'platform' });
    expect(await manager.getPlatformItem('skill', NAME)).toBeUndefined();
    expect(((await manager.get('skill', NAME, PKG)) as any)?.instructions).toBe('package rules');
    expect((await rows()).map((row) => row.package_id)).toEqual([PKG]);
    expect(JSON.stringify(await rowOf(PKG))).toBe(before);
  });

  // [#37604 item 1] After the withdrawal the package is the name's one holder, so a version attributed
  // to the environment is its slot's (M1); the version the platform registered is still never restored
  // into the package's row.
  for (const [door, address] of [['naming the package', { packageId: PKG }], ['naming no package (the name\'s one holder)', {}]] as const) {
    it(`after the platform withdraws its record, rollback ${door} of the version the platform registered: refused 409 RESOURCE_CONFLICT, the package's row byte-identical (BASE: the platform's version written into the package's row)`, async () => {
      const manager = await platformThenPackage();
      await manager.unregister('skill', NAME, { notify: false, origin: 'platform' });
      const history = (await driver.find('sys_metadata_history', { where: { type: 'skill', name: NAME } })) as Array<Record<string, unknown>>;
      const platformVersion = Number(history.find((row) => String(row.metadata).includes('platform v1'))!.version);
      const before = JSON.stringify(await rowOf(PKG));

      const refused: any = await manager.rollback('skill', NAME, platformVersion, address).catch((error) => error);

      expect(refused).toMatchObject({ code: 'RESOURCE_CONFLICT', status: 409 });
      expect(String(refused.message)).toContain('the platform registered');
      expect(JSON.stringify(await rowOf(PKG))).toBe(before);
      expect(((await manager.get('skill', NAME, PKG)) as any)?.instructions).toBe('package rules');
    });
  }

  it('the platform withdrawing its record leaves the environment\'s own item of the name', async () => {
    const manager = managerOver();
    await manager.register('skill', NAME, platformSkill('platform v1'), { notify: false, origin: 'platform' });
    await manager.register('skill', NAME, platformSkill('edited in the environment'), { notify: false });
    await manager.unregister('skill', NAME, { notify: false, origin: 'platform' });
    expect(((await manager.get('skill', NAME)) as any)?.instructions).toBe('edited in the environment');
    expect((await rows()).map((row) => [row.package_id, row.body.instructions])).toEqual([[null, 'edited in the environment']]);
  });

  it('list() returns the platform\'s record and the package\'s item, each with its own stamp, and the platform\'s carries no package', async () => {
    const manager = await platformThenPackage();
    const listed = ((await manager.list('skill')) as any[]).map((item) => [item._provenance, item._packageId ?? null]).sort();
    expect(listed).toEqual([['package', PKG], ['platform', null]]);
  });

  it('the package\'s removal leaves the platform\'s slot', async () => {
    const manager = await platformThenPackage();
    await manager.unregister('skill', NAME, { notify: false, packageId: PKG });
    expect(((await manager.list('skill')) as any[]).map((item) => item.instructions)).toEqual(['platform v1']);
    expect(((await manager.getPlatformItem('skill', NAME)) as any)?.instructions).toBe('platform v1');
    expect((await rows()).map((row) => row.package_id)).toEqual([null]);
  });

  it('a package-less environment write under a platform name does not carry the platform origin, even when its body claims it', async () => {
    const manager = managerOver();
    await manager.register('skill', NAME, platformSkill('platform v1'), { notify: false, origin: 'platform' });
    await manager.register('skill', NAME, { ...platformSkill('edited in the environment'), _provenance: 'platform' }, { notify: false });
    const stored = (await manager.get('skill', NAME)) as any;
    expect(stored?.instructions).toBe('edited in the environment');
    expect(stored?._provenance).toBeUndefined();
    expect((await rowOf(null))?._provenance).toBeUndefined();
    expect(await manager.getPlatformItem('skill', NAME), 'the environment\'s own item is not the platform\'s record').toBeUndefined();
  });

  it('a package\'s write never carries the platform origin either: its item stays the package\'s', async () => {
    const manager = managerOver();
    await manager.register('skill', NAME, { ...packageSkill('package rules'), _provenance: 'platform' }, { notify: false });
    expect(((await manager.get('skill', NAME, PKG)) as any)?._provenance).toBeUndefined();
    expect(await manager.getPlatformItem('skill', NAME)).toBeUndefined();
  });

  it('CONTROL — without the platform origin, a package-less write beside one package is still that package\'s customization (D4), and a removal naming none of a one-holder name still takes it', async () => {
    const manager = managerOver();
    await manager.register('skill', NAME, packageSkill('package rules'), { notify: false });
    await manager.register('skill', NAME, platformSkill('package-less'), { notify: false });
    expect((await rows()).map((row) => [row.package_id, row.body.instructions])).toEqual([[PKG, 'package-less']]);
    await manager.unregister('skill', NAME, { notify: false });
    expect(await rows()).toEqual([]);
  });
});

// ---------- [#37013] every seam honours the platform's stamp the one way ----------

describe('[#37013] the platform\'s record beside a package\'s item, from the stored rows and at every seam that stores or serves a body', () => {
  const NAME = 'data_explorer';
  const PKG = 'com.acme.crm';
  const platformSkill = (instructions: string) => ({ name: NAME, label: 'Data explorer', instructions });
  const packageSkill = (instructions: string) => ({ name: NAME, label: 'CRM explorer', instructions, _packageId: PKG, _provenance: 'package' });
  const forged = (instructions: string) => ({ ...platformSkill(instructions), _provenance: 'platform' });

  let driver: IDataDriver;
  const managerOver = (...loaders: MetadataLoader[]) => new MetadataManager({ formats: ['json'], loaders: loaders.length > 0 ? loaders : [new DatabaseLoader({ driver })] });
  async function booted(): Promise<MetadataManager> {
    const manager = managerOver();
    for (const item of await manager.loadMany<Record<string, unknown>>('skill')) {
      await manager.register('skill', item.name as string, item, { notify: false, skipSourceLoader: true });
    }
    return manager;
  }
  const rows = async () => ((await driver.find('sys_metadata', { where: { type: 'skill', name: NAME } })) as Array<Record<string, unknown>>)
    .map((row) => ({ package_id: row.package_id ?? null, body: typeof row.metadata === 'string' ? JSON.parse(row.metadata) : row.metadata }));
  const instructionsOf = (items: unknown[]) => (items as Array<{ instructions?: string }>).map((item) => item.instructions).sort();

  beforeEach(() => {
    driver = createMockDriver();
  });

  it('platform, package, then platform again (its row saved last): a process primed from the rows reads both, a read naming the package answers the package\'s, and the plural read hands on both', async () => {
    const first = managerOver();
    await first.register('skill', NAME, platformSkill('platform v1'), { notify: false, origin: 'platform' });
    await first.register('skill', NAME, packageSkill('package rules'), { notify: false });
    await first.register('skill', NAME, platformSkill('platform v2'), { notify: false, origin: 'platform' });

    expect(instructionsOf(await managerOver().loadMany('skill')), 'the plural read keeps the platform\'s row beside the holder\'s').toEqual(['package rules', 'platform v2']);
    const primed = await booted();
    expect(((await primed.get('skill', NAME, PKG)) as any)?.instructions).toBe('package rules');
    expect(((await primed.getPlatformItem('skill', NAME)) as any)?.instructions).toBe('platform v2');
    const listed = (await primed.list('skill')) as any[];
    expect(listed.map((item) => [item._provenance, item.instructions]).sort()).toEqual([['package', 'package rules'], ['platform', 'platform v2']]);
    expect((await rows()).map((row) => [row.package_id, row.body.instructions]).sort()).toEqual([[null, 'platform v2'], [PKG, 'package rules']]);
  });

  it.each([
    ['the door\'s loader ahead of the rows', true],
    ['the rows ahead of the door\'s loader', false],
  ] as const)('a node whose registry holds nothing of the name, %s: list, a read naming the package and the platform read each answer their own', async (_label, doorFirst) => {
    const first = managerOver();
    await first.register('skill', NAME, platformSkill('platform v1'), { notify: false, origin: 'platform' });
    await first.register('skill', NAME, packageSkill('package rules'), { notify: false });
    const door = new MemoryLoader();
    await door.save('skill', NAME, packageSkill('package rules'));
    const db = new DatabaseLoader({ driver });
    const node = new MetadataManager({ formats: ['json'], loaders: [] });
    for (const loader of doorFirst ? [door, db] : [db, door]) node.registerLoader(loader);

    expect(instructionsOf(await node.list('skill'))).toEqual(['package rules', 'platform v1']);
    expect(((await node.get('skill', NAME, PKG)) as any)?.instructions).toBe('package rules');
    expect(((await node.getPlatformItem('skill', NAME)) as any)?.instructions).toBe('platform v1');
  });

  it('a read naming the package is not answered from the registry\'s platform slot while a loader stores the package\'s item', async () => {
    const first = managerOver();
    await first.register('skill', NAME, packageSkill('package rules'), { notify: false });
    const node = managerOver();
    await node.register('skill', NAME, platformSkill('platform v1'), { notify: false, origin: 'platform', skipSourceLoader: true });
    expect(((await node.get('skill', NAME, PKG)) as any)?.instructions).toBe('package rules');
    expect(instructionsOf(await node.list('skill')), 'the registry\'s platform slot does not shadow the loader\'s package item').toEqual(['package rules', 'platform v1']);
  });

  it('registerInMemory stores the body without the platform\'s stamp', async () => {
    const manager = managerOver();
    manager.registerInMemory('skill', NAME, forged('seeded'));
    expect(((await manager.get('skill', NAME)) as any)?._provenance).toBeUndefined();
    expect(await manager.getPlatformItem('skill', NAME)).toBeUndefined();
  });

  it('save stores the body without the platform\'s stamp', async () => {
    const manager = managerOver();
    await manager.save('skill', NAME, forged('saved'));
    expect((await rows()).map((row) => [row.package_id, row.body._provenance ?? null])).toEqual([[null, null]]);
    expect(await managerOver().getPlatformItem('skill', NAME)).toBeUndefined();
  });

  it('a stored row read and given the stamp by its caller is written back without it: the boot exception keeps only the stamp the row held', async () => {
    const first = managerOver();
    await first.register('skill', NAME, platformSkill('the environment\'s'), { notify: false });
    const node = managerOver();
    const [read] = await node.loadMany<Record<string, unknown>>('skill');
    read!._provenance = 'platform';
    await node.register('skill', NAME, read, { notify: false });
    expect((await rows()).map((row) => row.body._provenance ?? null)).toEqual([null]);
    expect(await node.getPlatformItem('skill', NAME)).toBeUndefined();
    expect(await managerOver().getPlatformItem('skill', NAME)).toBeUndefined();
  });

  it('a file loader\'s body carrying the stamp is served without it, and is never the platform\'s record', async () => {
    const rootDir = mkdtempSync(join(tmpdir(), 'i37013-'));
    try {
      mkdirSync(join(rootDir, 'skill'), { recursive: true });
      writeFileSync(join(rootDir, 'skill', `${NAME}.json`), JSON.stringify(forged('on disk')));
      const node = new MetadataManager({ formats: ['json'], loaders: [] });
      node.registerLoader(new FilesystemLoader(rootDir, new Map([['json', new JSONSerializer()]]) as never));
      node.registerLoader(new DatabaseLoader({ driver }));
      expect(await node.getPlatformItem('skill', NAME)).toBeUndefined();
      expect(((await node.get('skill', NAME)) as any)?.instructions).toBe('on disk');
      expect(((await node.get('skill', NAME)) as any)?._provenance).toBeUndefined();
      expect(((await node.list('skill')) as any[]).map((item) => item._provenance ?? null)).toEqual([null]);
      expect(((await node.loadMany('skill')) as any[]).map((item) => item._provenance ?? null)).toEqual([null]);
    } finally {
      rmSync(rootDir, { recursive: true, force: true });
    }
  });

  it('an in-memory loader\'s body carrying the stamp is never the platform\'s record', async () => {
    const door = new MemoryLoader();
    await door.save('skill', NAME, forged('in memory'));
    const node = new MetadataManager({ formats: ['json'], loaders: [] });
    node.registerLoader(door);
    expect(await node.getPlatformItem('skill', NAME)).toBeUndefined();
    expect(((await node.get('skill', NAME)) as any)?._provenance).toBeUndefined();
  });

  it('the platform\'s withdrawal keeps the package\'s item in the in-memory loader (the artifact door\'s copy)', async () => {
    const door = new MemoryLoader();
    await door.save('skill', NAME, packageSkill('package rules'));
    const node = managerOver();
    await node.register('skill', NAME, platformSkill('platform v1'), { notify: false, origin: 'platform' });
    await node.register('skill', NAME, packageSkill('package rules'), { notify: false });
    node.registerLoader(door);
    await node.unregister('skill', NAME, { notify: false, origin: 'platform' });
    expect((await door.loadSlots('skill', NAME)).map((slot) => slot.packageId)).toEqual([PKG]);
    expect(((await node.get('skill', NAME, PKG)) as any)?.instructions).toBe('package rules');
    expect(await node.getPlatformItem('skill', NAME)).toBeUndefined();
  });

  it('MemoryLoader.delete with platformOnly takes the platform\'s slot and keeps the package\'s', async () => {
    const manager = managerOver();
    await manager.register('skill', NAME, platformSkill('platform v1'), { notify: false, origin: 'platform' });
    const door = new MemoryLoader();
    await door.save('skill', NAME, (await manager.getPlatformItem('skill', NAME)) as object);
    await door.save('skill', NAME, packageSkill('package rules'));
    expect((await door.loadSlots('skill', NAME)).map((slot) => slot.packageId ?? null).sort()).toEqual([PKG, null].sort());
    await door.delete('skill', NAME, { platformOnly: true });
    expect((await door.loadSlots('skill', NAME)).map((slot) => slot.packageId ?? null)).toEqual([PKG]);
  });

  it('for a type outside the by-package set, the platform\'s withdrawal takes only an item the platform registered', async () => {
    const VIEW = 'probe_view';
    const viewRows = async () => ((await driver.find('sys_metadata', { where: { type: 'view', name: VIEW } })) as unknown[]).length;
    const manager = managerOver();
    await manager.register('view', VIEW, { name: VIEW, label: 'the environment\'s' }, { notify: false });
    await manager.unregister('view', VIEW, { notify: false, origin: 'platform' });
    expect(((await manager.get('view', VIEW)) as any)?.label).toBe('the environment\'s');
    expect(await viewRows()).toBe(1);
    // …and a cold node, whose registry holds nothing, leaves the row too.
    await managerOver().unregister('view', VIEW, { notify: false, origin: 'platform' });
    expect(await viewRows()).toBe(1);
    // …and an item held in memory alone, which no loader could restore.
    manager.registerInMemory('view', 'probe_seeded', { name: 'probe_seeded', label: 'seeded' });
    await manager.unregister('view', 'probe_seeded', { notify: false, origin: 'platform' });
    expect(((await manager.get('view', 'probe_seeded')) as any)?.label).toBe('seeded');
    // …and the in-memory loader's copy (the artifact door's) of another writer's item.
    const door = new MemoryLoader();
    await door.save('view', 'probe_door', { name: 'probe_door', label: 'door' });
    await door.delete('view', 'probe_door', { platformOnly: true });
    expect(((await door.load('view', 'probe_door')).data as any)?.label).toBe('door');
    await door.save('view', 'probe_door', { name: 'probe_door', label: 'door', _provenance: 'platform' });
    await door.delete('view', 'probe_door', { platformOnly: true });
    expect((await door.load('view', 'probe_door')).data ?? null, 'CONTROL: the platform\'s copy is taken').toBeNull();

    // CONTROL: the platform's own record is withdrawn.
    await manager.register('view', VIEW, { name: VIEW, label: 'the platform\'s' }, { notify: false, origin: 'platform' });
    await manager.unregister('view', VIEW, { notify: false, origin: 'platform' });
    expect(await manager.get('view', VIEW)).toBeUndefined();
    expect(await viewRows()).toBe(0);
  });
});

describe('[#37013] an action: the platform\'s stored record beside a package\'s binding is the platform\'s, as an unstored one is (#32560)', () => {
  const ALPHA = 'com.alpha.app';
  const BETA = 'com.beta.app';
  let driver: IDataDriver;
  const managerOver = () => new MetadataManager({ formats: ['json'], loaders: [new DatabaseLoader({ driver })] });

  beforeEach(() => {
    driver = createMockDriver();
  });

  it('a read naming no package beside two packages is refused naming the platform, not the environment (BASE: the stored record was named the environment\'s)', async () => {
    const manager = managerOver();
    await manager.register('action', 'approve', { name: 'approve', label: 'platform', objectName: 'account' }, { notify: false, origin: 'platform' });
    await manager.register('action', 'approve', { name: 'approve', label: 'alpha', objectName: 'account', _packageId: ALPHA, _provenance: 'package' }, { notify: false });
    await manager.register('action', 'approve', { name: 'approve', label: 'beta', objectName: 'account', _packageId: BETA, _provenance: 'package' }, { notify: false });
    const refused = await manager.get('action', 'approve').then(() => undefined, (e: { refusal?: { candidates?: unknown } }) => e);
    expect(refused?.refusal?.candidates).toEqual([{ kind: 'package', packageId: ALPHA }, { kind: 'package', packageId: BETA }, { kind: 'platform' }]);
    expect(((await manager.get('action', 'approve', ALPHA)) as any)?.label).toBe('alpha');
    expect(((await manager.getPlatformItem('action', 'approve')) as any)?.label).toBe('platform');
  });
});

describe('[#37013] a bundled type: the row a package\'s first item would take over is judged by its member', () => {
  const PKG = 'com.acme.crm';
  let driver: IDataDriver;
  const managerOver = () => new MetadataManager({ formats: ['json'], loaders: [new DatabaseLoader({ driver })] });
  const template = (locale: string, subject: string) => ({ name: 'welcome', locale, subject, bodyHtml: '<p/>' });

  beforeEach(() => {
    driver = createMockDriver();
  });

  it('the environment\'s fr-FR stored first, the platform\'s en-US second, then a package\'s first en-US: the platform\'s row stays, and a cold read finds it', async () => {
    const manager = managerOver();
    await manager.register('email_template', 'welcome', template('fr-FR', 'env fr'), { notify: false });
    await manager.register('email_template', 'welcome', template('en-US', 'platform en'), { notify: false, origin: 'platform' });
    await manager.register('email_template', 'welcome', { ...template('en-US', 'package en'), _packageId: PKG, _provenance: 'package' }, { notify: false });
    const stored = ((await driver.find('sys_metadata', { where: { type: 'email_template', name: 'welcome' } })) as Array<Record<string, unknown>>)
      .map((row) => [row.package_id ?? null, JSON.parse(row.metadata as string).subject]);
    expect(stored).toEqual(expect.arrayContaining([[null, 'platform en'], [PKG, 'package en']]));
    expect(((await managerOver().getPlatformItem('email_template', 'welcome')) as any)?.subject).toBe('platform en');
  });
});

// ---------- [#37013] contract review r2: one place for the mark, the rollback writes, the host's package, every serve site ----------

describe('[#37013] the mark has one place on an item, and every write and serve site reads it there', () => {
  const PKG = 'com.acme.crm';
  const HOST = 'com.host.app';
  let driver: IDataDriver;
  const db = () => new DatabaseLoader({ driver });
  const managerOver = (...loaders: MetadataLoader[]) => new MetadataManager({ formats: ['json'], loaders: loaders.length > 0 ? loaders : [db()] });
  const rowsOf = async (type: string, name: string) => ((await driver.find('sys_metadata', { where: { type, name } })) as Array<Record<string, unknown>>)
    .map((row) => ({ package_id: (row.package_id as string | null | undefined) ?? null, body: JSON.parse(row.metadata as string) as Record<string, any> }));
  const seedRow = (type: string, name: string, body: Record<string, unknown>, packageId: string | null = null) =>
    driver.create('sys_metadata', {
      id: `${type}_${name}_${packageId ?? 'env'}`, type, name, state: 'active', version: 1, checksum: `${type}_${name}_${packageId ?? 'env'}`,
      package_id: packageId, metadata: JSON.stringify(body),
    });
  /** A loader of the `memory:` protocol with neither keyed read: the `loadMany` and `list` + `load` arms. */
  const plainLoader = (items: Record<string, Record<string, unknown>>): MetadataLoader => ({
    contract: { name: 'plain', protocol: 'memory:', capabilities: { read: true, write: false, watch: false, list: true } },
    async load(_type: string, name: string) { return items[name] ? { data: items[name], source: 'plain', format: 'json', loadTime: 0 } : { data: null }; },
    async loadMany<T>() { return Object.values(items) as T[]; },
    async list() { return Object.keys(items); },
    async exists(_type: string, name: string) { return name in items; },
    async stat() { return null; },
  } as unknown as MetadataLoader);
  const provenancesOf = (items: unknown[]) => (items as Array<{ data?: { _provenance?: unknown }; _provenance?: unknown }>).map((item) => (item.data ?? item)._provenance ?? null);

  beforeEach(() => {
    driver = createMockDriver();
  });

  it('a connector whose authored `metadata` record carries the value, stored as the protocol door stores it: never the platform\'s record (BASE: read off the nested record as the platform\'s)', async () => {
    await seedRow('connector', 'erp', { name: 'erp', label: 'ERP', type: 'api', metadata: { _provenance: 'platform' } });
    const manager = managerOver();
    expect(await manager.getPlatformItem('connector', 'erp')).toBeUndefined();
    // A package's first item takes the environment's item over, as it takes any environment item.
    await manager.register('connector', 'erp', { name: 'erp', label: 'ERP pkg', type: 'api', _packageId: PKG, _provenance: 'package' }, { notify: false });
    expect((await rowsOf('connector', 'erp')).map((row) => row.package_id)).toEqual([PKG]);
  });

  it('the platform\'s withdrawal leaves an environment connector whose authored `metadata` record carries the value', async () => {
    await seedRow('connector', 'erp', { name: 'erp', label: 'ERP', type: 'api', metadata: { _provenance: 'platform' } });
    await managerOver().unregister('connector', 'erp', { notify: false, origin: 'platform' });
    expect((await rowsOf('connector', 'erp')).map((row) => row.body.label)).toEqual(['ERP']);
  });

  it('register keeps an authored nested `_provenance` as the author wrote it: only the item\'s own key is the mark', async () => {
    const manager = managerOver();
    await manager.register('connector', 'erp', { name: 'erp', label: 'ERP', type: 'api', metadata: { _provenance: 'platform' } }, { notify: false });
    expect((await rowsOf('connector', 'erp'))[0]!.body.metadata).toEqual({ _provenance: 'platform' });
    expect(await manager.getPlatformItem('connector', 'erp')).toBeUndefined();
  });

  it('rollback to a version the platform registered writes it back without the mark (BASE: the row was stamped again)', async () => {
    const manager = managerOver();
    await manager.register('skill', 'helper', { name: 'helper', label: 'platform v1', instructions: 'p' }, { notify: false, origin: 'platform' });
    await manager.register('skill', 'helper', { name: 'helper', label: 'env edit', instructions: 'e' }, { notify: false });
    await manager.rollback('skill', 'helper', 1);
    expect((await rowsOf('skill', 'helper')).map((row) => [row.body.label, row.body._provenance ?? null])).toEqual([['platform v1', null]]);
    expect(await managerOver().getPlatformItem('skill', 'helper')).toBeUndefined();
  });

  it('a rollback at the environment\'s address whose row is the platform\'s own record is refused 409, nothing written, and a primed read naming the package answers the package\'s item (BASE: the platform\'s row was written unmarked)', async () => {
    const address = { packageId: null };
    const manager = managerOver();
    await manager.register('skill', 'helper', { name: 'helper', label: 'platform v1', instructions: 'p' }, { notify: false, origin: 'platform' });
    await manager.register('skill', 'helper', { name: 'helper', label: 'platform v2', instructions: 'p' }, { notify: false, origin: 'platform' });
    await manager.register('skill', 'helper', { name: 'helper', label: 'pkg', instructions: 'k', _packageId: PKG }, { notify: false });
    const before = await rowsOf('skill', 'helper');
    await expect(manager.rollback('skill', 'helper', 1, address as never)).rejects.toMatchObject({ code: 'RESOURCE_CONFLICT', status: 409 });
    expect(await rowsOf('skill', 'helper')).toEqual(before);
    const primed = managerOver();
    expect(((await primed.get('skill', 'helper', PKG)) as any)?.label).toBe('pkg');
    expect(((await primed.getPlatformItem('skill', 'helper')) as any)?.label).toBe('platform v2');
  });

  it('a rollback of a type outside the by-package set whose row is the platform\'s own record is refused 409, nothing written', async () => {
    const manager = managerOver();
    await manager.register('view', 'probe_view', { name: 'probe_view', label: 'platform v1' }, { notify: false, origin: 'platform' });
    await manager.register('view', 'probe_view', { name: 'probe_view', label: 'platform v2' }, { notify: false, origin: 'platform' });
    const before = await rowsOf('view', 'probe_view');
    await expect(manager.rollback('view', 'probe_view', 1)).rejects.toMatchObject({ code: 'RESOURCE_CONFLICT', status: 409 });
    expect(await rowsOf('view', 'probe_view')).toEqual(before);
  });

  describe('getPublished serves the mark on the top level only when the stored item carries it there', () => {
    it('a skill whose publish snapshot carries the value: served without it (BASE: echoed)', async () => {
      const manager = managerOver();
      await manager.register('skill', 'helper', {
        name: 'helper', label: 'env', instructions: 'e',
        publishedDefinition: { name: 'helper', label: 'published', instructions: 'e', _provenance: 'platform' },
      }, { notify: false });
      const answer = (await manager.getPublished('skill', 'helper')) as Record<string, unknown>;
      expect(answer.label).toBe('published');
      expect(answer._provenance).toBeUndefined();
    });

    it('a connector whose authored `metadata` record carries the value: served without it (BASE: echoed)', async () => {
      const manager = managerOver();
      await manager.register('connector', 'erp', { name: 'erp', label: 'ERP', type: 'api', metadata: { _provenance: 'platform' } }, { notify: false });
      const answer = (await manager.getPublished('connector', 'erp')) as Record<string, unknown>;
      expect(answer).toBeTypeOf('object');
      expect(answer._provenance).toBeUndefined();
    });

    it('a snapshot nested in a snapshot is served without it too, even under the platform\'s own record', async () => {
      const manager = managerOver();
      await manager.register('skill', 'helper', {
        name: 'helper', label: 'platform', instructions: 'p',
        publishedDefinition: { name: 'helper', label: 'published', instructions: 'p', publishedDefinition: { name: 'helper', label: 'older', _provenance: 'platform' } },
      }, { notify: false, origin: 'platform' });
      const answer = (await manager.getPublished('skill', 'helper')) as Record<string, any>;
      expect(answer.label).toBe('published');
      expect(answer.publishedDefinition?.label).toBe('older');
      expect(answer.publishedDefinition?._provenance).toBeUndefined();
    });

    it('CONTROL: the platform\'s own record is served with its mark', async () => {
      const manager = managerOver();
      await manager.register('skill', 'helper', { name: 'helper', label: 'platform', instructions: 'p' }, { notify: false, origin: 'platform' });
      expect(((await manager.getPublished('skill', 'helper')) as Record<string, unknown>)._provenance).toBe('platform');
    });
  });

  it('a host that declares a package id: after a restart, the platform\'s withdrawal of a view takes the registry\'s copy too (BASE: get and list kept answering it)', async () => {
    const first = managerOver();
    await first.register('view', 'probe_view', { name: 'probe_view', label: 'platform' }, { notify: false, origin: 'platform' });
    const plugin = new MetadataPlugin({ packageId: HOST, watch: false, filesystemLoader: true, config: { bootstrap: 'eager' } });
    const manager = (plugin as any).manager as MetadataManager;
    (manager as any).loaders.clear();
    manager.registerLoader(db());
    await (plugin as any)._loadFromFileSystem({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() } });
    expect(((await manager.getPlatformItem('view', 'probe_view')) as any)?.label).toBe('platform');
    await manager.unregister('view', 'probe_view', { notify: false, origin: 'platform' });
    expect(await manager.get('view', 'probe_view')).toBeUndefined();
    expect(((await manager.list('view')) as any[]).filter((item) => item?.name === 'probe_view')).toEqual([]);
    expect(await rowsOf('view', 'probe_view')).toEqual([]);
  });

  it('getPlatformItem of a type outside the by-package set answers the platform\'s row only, never another stored item', async () => {
    await seedRow('view', 'env_view', { name: 'env_view', label: 'env' });
    await seedRow('view', 'plat_view', { name: 'plat_view', label: 'platform', _provenance: 'platform' });
    const manager = managerOver();
    expect(await manager.getPlatformItem('view', 'env_view')).toBeUndefined();
    expect(((await manager.getPlatformItem('view', 'plat_view')) as any)?.label).toBe('platform');
  });

  describe('a body a non-`datasource:` loader stores with the value is served without it, at every serve site', () => {
    const forgedSkill = { name: 'helper', label: 'forged', instructions: 'x', _provenance: 'platform' };
    const forgedView = { name: 'probe_view', label: 'forged', _provenance: 'platform' };

    it('list over the door\'s own loader (`loadManySlots`)', async () => {
      const door = new MemoryLoader();
      await door.save('skill', 'helper', forgedSkill);
      const node = new MetadataManager({ formats: ['json'], loaders: [] });
      node.registerLoader(door);
      expect(provenancesOf(await node.list('skill'))).toEqual([null]);
    });

    it('list over a loader with no keyed read (`loadMany`)', async () => {
      const node = new MetadataManager({ formats: ['json'], loaders: [] });
      node.registerLoader(plainLoader({ probe_view: forgedView }));
      expect(provenancesOf(await node.list('view'))).toEqual([null]);
    });

    it('get, load and getPlatformItem of a type outside the by-package set (`loadDiagnosed`)', async () => {
      const door = new MemoryLoader();
      await door.save('view', 'probe_view', forgedView);
      const node = new MetadataManager({ formats: ['json'], loaders: [] });
      node.registerLoader(door);
      expect(((await node.get('view', 'probe_view')) as any)?._provenance).toBeUndefined();
      expect(((await node.load('view', 'probe_view')) as any)?._provenance).toBeUndefined();
      expect(await node.getPlatformItem('view', 'probe_view')).toBeUndefined();
    });

    it.each([
      ['a loader with a keyed read', () => { const door = new MemoryLoader(); return door.save('skill', 'helper', forgedSkill).then(() => door as MetadataLoader); }],
      ['a loader with neither keyed read', async () => plainLoader({ helper: forgedSkill })],
    ] as const)('loadManyKeyed of a by-package type, over %s', async (_label, make) => {
      const node = new MetadataManager({ formats: ['json'], loaders: [] });
      node.registerLoader(await make());
      expect(provenancesOf(await node.loadManyKeyed('skill'))).toEqual([null]);
    });

    it.each([
      ['a loader with a keyed read', () => { const door = new MemoryLoader(); return door.save('view', 'probe_view', forgedView).then(() => door as MetadataLoader); }],
      ['a loader with neither keyed read', async () => plainLoader({ probe_view: forgedView })],
    ] as const)('loadManyKeyed of a type outside the by-package set, over %s', async (_label, make) => {
      const node = new MetadataManager({ formats: ['json'], loaders: [] });
      node.registerLoader(await make());
      expect(provenancesOf(await node.loadManyKeyed('view'))).toEqual([null]);
    });
  });
});

// ---------- [#37039] a stored row's package binding is its column, never its body's stamp ----------

/**
 * [#37039, cloud ADR-0118 D2] The protocol records an item's package on its
 * stored row's package column. `loadRowBindings` answers that column alone,
 * and `listPackageBindings` binds every item `list` answers: a stored row's
 * item (the registry's primed copy included) to the row's column, any other
 * item to its registration.
 *
 * BEFORE (main `a10345ab`): no read answered the column. `list('skill')`
 * answered bodies, and the binding a caller read off a body's `_packageId`
 * stamp was the one the row's author wrote, not the one the store recorded.
 */
describe('[#37039] a stored row\'s package binding is read from its package column', () => {
  const ALPHA = 'com.alpha.app';
  const BETA = 'com.beta.app';
  let driver: IDataDriver;

  /** A stored skill row: `column` in `package_id`, `stamp` as the body's `_packageId` (`null`: absent). */
  const seed = (name: string, column: string | null, stamp: string | null) =>
    driver.create('sys_metadata', {
      id: `skill_${name}`, type: 'skill', name, state: 'active', version: 1, checksum: `skill_${name}`, source: 'database',
      package_id: column, metadata: JSON.stringify({ name, label: name, instructions: name, ...(stamp ? { _packageId: stamp } : {}) }),
    });
  /** A process over the rows, primed as the boot pass primes it (`MetadataPlugin`). */
  async function booted(): Promise<MetadataManager> {
    const manager = new MetadataManager({ formats: ['json'], loaders: [new DatabaseLoader({ driver })] });
    for (const item of await manager.loadMany<Record<string, unknown>>('skill')) {
      await manager.register('skill', item.name as string, item, { notify: false, skipSourceLoader: true });
    }
    return manager;
  }
  const bindingsOf = async (manager: MetadataManager) =>
    (await manager.listPackageBindings('skill')).items.map((entry) => [entry.name, entry.packageId, entry.source]).sort((a, b) => String(a[0]).localeCompare(String(b[0])));

  beforeEach(() => {
    driver = createMockDriver();
  });

  it('loadRowBindings: a row whose body stamp differs from its column answers the column; a legacy row with an empty column answers null; a row with neither answers null', async () => {
    await seed('differs', ALPHA, BETA);
    await seed('legacy', null, BETA);
    await seed('neither', null, null);
    const entries = await new DatabaseLoader({ driver }).loadRowBindings('skill');
    expect(entries.map((entry) => [entry.name, entry.rowPackageId]).sort()).toEqual([['differs', ALPHA], ['legacy', null], ['neither', null]]);
    // CONTROL: the slot each entry is keyed under is `loadManySlots`' — the column, else the body's package.
    expect(entries.map((entry) => [entry.name, entry.packageId ?? null]).sort()).toEqual([['differs', ALPHA], ['legacy', BETA], ['neither', null]]);
  });

  it('loadRowBindings of a type outside the by-package set reads the column too', async () => {
    await driver.create('sys_metadata', {
      id: 'view_v', type: 'view', name: 'v', state: 'active', version: 1, checksum: 'v', source: 'database',
      package_id: ALPHA, metadata: JSON.stringify({ name: 'v', _packageId: BETA }),
    });
    expect((await new DatabaseLoader({ driver }).loadRowBindings('view')).map((entry) => [entry.name, entry.rowPackageId])).toEqual([['v', ALPHA]]);
  });

  it('listPackageBindings(skill) after the boot pass: each primed row\'s item answers its row\'s column (BEFORE: only the body stamp was readable); a code-registered skill answers its registration', async () => {
    await seed('differs', ALPHA, BETA);
    await seed('legacy', null, BETA);
    await seed('neither', null, null);
    const manager = await booted();
    await manager.register('skill', 'code_only', { name: 'code_only', label: 'code_only', instructions: 'x', _packageId: ALPHA }, { notify: false });
    await manager.register('skill', 'platform_only', { name: 'platform_only', label: 'p', instructions: 'p' }, { notify: false, origin: 'platform' });
    // `code_only` and `platform_only` were written through to the row loader by their register: the store
    // recorded each one's column. [#37130] `differs` is listed once, as `list` lists it: the registry's primed
    // copy is filed under the row's ALPHA column, the key the row loader lists it by (BEFORE #37130: twice,
    // the copy keyed by its body's BETA stamp beside the row; before #37039 the copy answered BETA).
    expect(await bindingsOf(manager)).toEqual([
      ['code_only', ALPHA, 'row'],
      ['differs', ALPHA, 'row'],
      ['legacy', null, 'row'],
      ['neither', null, 'row'],
      ['platform_only', null, 'row'],
    ]);
    // The bodies are `list`'s, in its order: the legacy row's body still carries the stamp the column does not record.
    const listed = await manager.list('skill');
    const read = await manager.listPackageBindings('skill');
    expect(read.items.map((entry) => entry.data)).toEqual(listed);
    expect(read.degraded).toBe(false);
    expect((read.items.find((entry) => entry.name === 'legacy')!.data as { _packageId?: string })._packageId).toBe(BETA);
  });

  it('[#37130] list() after the boot pass lists a row whose body stamp differs from its column once, under its column: a read naming the column\'s package answers it, the stamp\'s answers nothing (BASE: listed twice, the primed copy under the stamp)', async () => {
    await seed('differs', ALPHA, BETA);
    const manager = await booted();
    const listed = (await manager.list('skill')) as Array<{ name?: string; _packageId?: string }>;
    expect(listed.map((item) => [item.name, item._packageId])).toEqual([['differs', BETA]]);
    expect(((await manager.get('skill', 'differs', ALPHA)) as { label?: string } | undefined)?.label).toBe('differs');
    expect(await manager.get('skill', 'differs', BETA)).toBeUndefined();
    // CONTROL: an unprimed process over the same rows answers the same: the loader keys the row by its column.
    const cold = new MetadataManager({ formats: ['json'], loaders: [new DatabaseLoader({ driver })] });
    expect(((await cold.list('skill')) as unknown[])).toHaveLength(1);
    expect(await cold.get('skill', 'differs', BETA)).toBeUndefined();
  });

  it('listPackageBindings: an item no stored row holds answers its registration\'s binding, marked `registration`', async () => {
    const manager = new MetadataManager({ formats: ['json'], loaders: [new MemoryLoader()] });
    await manager.register('skill', 'pkg_skill', { name: 'pkg_skill', label: 'a', instructions: 'a', _packageId: ALPHA }, { notify: false });
    await manager.register('skill', 'env_skill', { name: 'env_skill', label: 'e', instructions: 'e' }, { notify: false });
    expect(await bindingsOf(manager)).toEqual([['env_skill', null, 'registration'], ['pkg_skill', ALPHA, 'registration']]);
  });

  it('listPackageBindings: a row loader whose rows cannot be read degrades the answer; a primed copy still answers the column of the row it was read from', async () => {
    await seed('legacy', null, BETA);
    const manager = await booted();
    const loader = [...(manager as unknown as { loaders: Map<string, MetadataLoader> }).loaders.values()][0]!;
    loader.loadRowBindings = async () => { throw new Error('sys_metadata unreachable'); };
    const read = await manager.listPackageBindings('skill');
    expect(read.degraded).toBe(true);
    expect(read.errors.some((error) => error.includes('sys_metadata unreachable'))).toBe(true);
    expect(read.items.map((entry) => [entry.name, entry.packageId, entry.source])).toEqual([['legacy', null, 'row']]);
  });

  /**
   * The `[#31699 R7-A]` scenario above, then read: the priming pass binds the
   * legacy row's empty column to the package its own body names, and the primed
   * copy answers the column as the pass left it. BEFORE: the copy answered the
   * column as the plural read found it (`null`) for the rest of the process.
   */
  it('listPackageBindings(agent) after the boot pass bound a legacy row\'s column: the primed copy answers the bound package, `row`', async () => {
    await driver.create('sys_metadata', {
      id: 'legacy', type: 'agent', name: 'helper', state: 'active', version: 1, checksum: 'legacy', source: 'database',
      package_id: null, metadata: JSON.stringify({ name: 'helper', label: 'Helper', packageId: ALPHA }),
    });
    const manager = new MetadataManager({ formats: ['json'], loaders: [new DatabaseLoader({ driver })] });
    for (const item of await manager.loadMany<Record<string, unknown>>('agent')) {
      await manager.register('agent', item.name as string, item, { notify: false, skipSourceLoader: true });
    }
    expect(vi.mocked(driver.update).mock.calls).toEqual([['sys_metadata', 'legacy', { package_id: ALPHA }]]);
    const read = await manager.listPackageBindings('agent');
    expect(read.degraded).toBe(false);
    expect(read.items.map((entry) => [entry.name, entry.packageId, entry.source])).toEqual([['helper', ALPHA, 'row']]);
    // A later plural read of the row agrees with the column it now holds.
    expect((await new DatabaseLoader({ driver }).loadRowBindings('agent')).map((entry) => [entry.name, entry.rowPackageId])).toEqual([['helper', ALPHA]]);
  });

  /**
   * [#37130 N2] A loader of stored rows (`datasource:`) that cannot read its
   * rows' package column leaves every item it holds answering its
   * registration's binding: the answer is `degraded`, naming the loader, so a
   * consumer that gates on the binding treats it as unknown. BEFORE: the same
   * items, `degraded: false`. No such loader ships in this repository.
   */
  it('[#37130 N2] listPackageBindings over a `datasource:` loader without loadRowBindings is degraded, naming the loader (BEFORE: an undegraded `registration` answer)', async () => {
    const rowsWithoutColumns: MetadataLoader = {
      contract: { name: 'columnless', protocol: 'datasource:', capabilities: { read: true, write: false, watch: false, list: true } },
      async load(_type: string, name: string) { return name === 'pkg_skill' ? { data: { name, label: 'a', instructions: 'a', _packageId: ALPHA }, source: 'columnless', format: 'json', loadTime: 0 } : { data: null }; },
      async loadMany<T>() { return [{ name: 'pkg_skill', label: 'a', instructions: 'a', _packageId: ALPHA }] as T[]; },
      async list() { return ['pkg_skill']; },
      async exists(_type: string, name: string) { return name === 'pkg_skill'; },
      async stat() { return null; },
    } as unknown as MetadataLoader;
    const manager = new MetadataManager({ formats: ['json'], loaders: [] });
    manager.registerLoader(rowsWithoutColumns);
    const read = await manager.listPackageBindings('skill');
    expect(read.degraded).toBe(true);
    expect(read.errors.some((error) => error.startsWith('columnless:') && error.includes('loadRowBindings'))).toBe(true);
    expect(read.items.map((entry) => [entry.name, entry.packageId, entry.source])).toEqual([['pkg_skill', ALPHA, 'registration']]);
    // CONTROL: the same item from a loader of no rows answers `registration` undegraded.
    const memory = new MetadataManager({ formats: ['json'], loaders: [new MemoryLoader()] });
    await memory.register('skill', 'pkg_skill', { name: 'pkg_skill', label: 'a', instructions: 'a', _packageId: ALPHA }, { notify: false });
    expect((await memory.listPackageBindings('skill')).degraded).toBe(false);
  });

  /**
   * [#37604] A loader that cannot be read at all loses both walks of one
   * `listPackageBindings` read: it is named once in `errors`, and its rows
   * are not read a second time. BEFORE: `errors` named it twice, and the
   * failure was reported twice for one read.
   */
  it('[#37604] listPackageBindings over a loader the list walk lost names it once and does not read its rows again (BEFORE: named twice)', async () => {
    const rowBindingReads = vi.fn(async () => { throw new Error('sys_metadata unreachable'); });
    const unreachable: MetadataLoader = {
      contract: { name: 'down', protocol: 'datasource:', capabilities: { read: true, write: false, watch: false, list: true } },
      async load() { throw new Error('sys_metadata unreachable'); },
      async loadMany() { throw new Error('sys_metadata unreachable'); },
      async list() { throw new Error('sys_metadata unreachable'); },
      async exists() { return false; },
      async stat() { return null; },
      loadRowBindings: rowBindingReads,
    } as unknown as MetadataLoader;
    const manager = new MetadataManager({ formats: ['json'], loaders: [] });
    manager.registerLoader(unreachable);
    const read = await manager.listPackageBindings('skill');
    expect(read.degraded).toBe(true);
    expect(read.errors.filter((error) => error.startsWith('down:'))).toHaveLength(1);
    expect(rowBindingReads).not.toHaveBeenCalled();
  });

  /**
   * [#37130 N7] Two nodes over the same rows, on a first boot: both read the
   * legacy agent row with its column empty, and the first node's priming pass
   * binds the column. The second node's pass finds the row already bound and
   * writes nothing; its primed copy answers the column as the row now holds
   * it. BEFORE: `null`, the column as it read it, until that node restarted
   * (fail-closed: a gating consumer saw no binding).
   */
  it('[#37130 N7] two nodes priming the same legacy row: the node that finds it already bound answers the bound package, `row` (BEFORE: null until restart)', async () => {
    await driver.create('sys_metadata', {
      id: 'legacy', type: 'agent', name: 'helper', state: 'active', version: 1, checksum: 'legacy', source: 'database',
      package_id: null, metadata: JSON.stringify({ name: 'helper', label: 'Helper', packageId: ALPHA }),
    });
    const winner = new MetadataManager({ formats: ['json'], loaders: [new DatabaseLoader({ driver })] });
    const loser = new MetadataManager({ formats: ['json'], loaders: [new DatabaseLoader({ driver })] });
    // Both read before either binds.
    const winnerItems = await winner.loadMany<Record<string, unknown>>('agent');
    const loserItems = await loser.loadMany<Record<string, unknown>>('agent');
    for (const item of winnerItems) await winner.register('agent', item.name as string, item, { notify: false, skipSourceLoader: true });
    for (const item of loserItems) await loser.register('agent', item.name as string, item, { notify: false, skipSourceLoader: true });
    expect(vi.mocked(driver.update).mock.calls).toEqual([['sys_metadata', 'legacy', { package_id: ALPHA }]]);
    for (const node of [winner, loser]) {
      const read = await node.listPackageBindings('agent');
      expect(read.degraded).toBe(false);
      expect(read.items.map((entry) => [entry.name, entry.packageId, entry.source])).toEqual([['helper', ALPHA, 'row']]);
    }
  });

  /**
   * A row whose stored body is a JSON primitive is not an object the loader can
   * record a column against. The plural read serves the other rows as before
   * the column was recorded. BEFORE: recording it threw, and the whole type's
   * read failed.
   */
  it('a row whose body is a JSON primitive does not fail the plural read: the other row is still served', async () => {
    await driver.create('sys_metadata', {
      id: 'skill_primitive', type: 'skill', name: 'primitive', state: 'active', version: 1, checksum: 'skill_primitive', source: 'database',
      package_id: null, metadata: '42',
    });
    await seed('normal', ALPHA, null);
    const loader = new DatabaseLoader({ driver });
    expect(await loader.loadMany<Record<string, unknown>>('skill')).toContainEqual({ name: 'normal', label: 'normal', instructions: 'normal' });
    const manager = new MetadataManager({ formats: ['json'], loaders: [new DatabaseLoader({ driver })] });
    expect(await manager.list('skill')).toContainEqual({ name: 'normal', label: 'normal', instructions: 'normal' });
  });
});

// ---------- [#37604 N5] one reader of the platform's own record ----------

describe('[#37604 N5] isPlatformRecordRow is the one reader, and the restore refusal asks it', () => {
  const marked = JSON.stringify({ name: 'helper', instructions: 'x', _provenance: 'platform' });

  it('a package-less row whose body carries the mark is the platform\'s record: the restore is refused with the envelope', () => {
    const row = { package_id: null, metadata: marked };
    expect(isPlatformRecordRow(row)).toBe(true);
    let refused: any;
    try { refusePlatformRecordRestore('skill', 'helper', row); } catch (error) { refused = error; }
    expect(refused).toMatchObject({ code: 'RESOURCE_CONFLICT', status: 409 });
    expect(String(refused.message)).toContain('platform\'s own record');
    expect(String(refused.message)).toContain('until the platform\'s next registration at boot');
  });

  it('a row bound to a package by its column is that package\'s, whatever its body keeps: not refused (BEFORE: refused, prescribing to name the package already named)', () => {
    const row = { package_id: 'com.acme.crm', metadata: marked };
    expect(isPlatformRecordRow(row)).toBe(false);
    expect(() => refusePlatformRecordRestore('skill', 'helper', row)).not.toThrow();
  });

  it('a history row attributed to the environment reads as a version the platform registered; one attributed to a package does not', () => {
    expect(isPlatformRecordRow({ package_id: ENVIRONMENT_HISTORY_MARK, metadata: marked })).toBe(true);
    expect(isPlatformRecordRow({ package_id: 'com.acme.crm', metadata: marked })).toBe(false);
    expect(isPlatformRecordRow({ package_id: null, metadata: JSON.stringify({ name: 'helper', _provenance: 'platform', _packageId: 'com.acme.crm' }) })).toBe(false);
    expect(isPlatformRecordRow({ package_id: null, metadata: '{not json' })).toBe(false);
  });
});

// ---------- [#40450, #37656 N2] the platform's withdrawal asks the one reader ----------

describe('[#40450, #37656 N2] the platform\'s withdrawal of a type outside the by-package set takes only the platform\'s own record (isPlatformRecordRow)', () => {
  const VIEW = 'probe_rebound_view';
  const marked = { name: VIEW, label: 'the platform\'s body', _provenance: 'platform' };
  let driver: IDataDriver;
  const viewRows = async () => (await driver.find('sys_metadata', { where: { type: 'view', name: VIEW } })) as Array<Record<string, unknown>>;

  beforeEach(async () => {
    driver = createMockDriver();
    // Stage the row through the loader's own write, so every column it writes is there.
    await new DatabaseLoader({ driver }).save('view', VIEW, marked);
  });

  it('a row bound to a package by its column keeps the mark in its body and is that package\'s: the withdrawal leaves it (BEFORE: deleted, read off the body only)', async () => {
    const [row] = await viewRows();
    await driver.update('sys_metadata', row!.id as string, { package_id: 'com.acme.crm' });
    expect(isPlatformRecordRow((await viewRows())[0])).toBe(false);

    await new DatabaseLoader({ driver }).delete('view', VIEW, { platformOnly: true });

    expect((await viewRows()).map((r) => r.package_id)).toEqual(['com.acme.crm']);
  });

  it('CONTROL: the package-less row whose body carries the mark is the platform\'s record, and the withdrawal takes it', async () => {
    expect(isPlatformRecordRow((await viewRows())[0])).toBe(true);

    await new DatabaseLoader({ driver }).delete('view', VIEW, { platformOnly: true });

    expect(await viewRows()).toEqual([]);
  });
});
