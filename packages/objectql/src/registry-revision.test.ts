// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#34206, ADR-0156 D2] `SchemaRegistry#revision`: every public write moves it,
 * a read does not. The classification itself is exhaustive by type (a public
 * method without a row in `SCHEMA_REGISTRY_METHOD_KINDS` fails the type check);
 * these pins hold the runtime half: every row names a real method, the writes
 * are wrapped, and the reads a cached answer is built from leave it alone.
 */

// Pays the lint root's first load at collection, never inside a clocked case.
import './__fixtures__/lint-root-preload.testkit.js';
import { describe, it, expect } from 'vitest';
import { ObjectStackProtocolImplementation } from '@objectstack/metadata-protocol';
import { SchemaRegistry } from './registry.js';
import { assertEngineFindOnePredicate } from './engine-findone-predicate.js';
import {
  SCHEMA_REGISTRY_METHOD_KINDS, installSchemaRegistryRevision, markWriteUnchanged, sameRegisteredBody, schemaRegistryRevisionOf,
} from './registry-revision.js';

function makeRegistry(): SchemaRegistry {
  const registry = new SchemaRegistry({ multiTenant: false });
  (registry as any).logLevel = 'silent';
  return registry;
}

const OBJECT = { name: 'rv_account', label: 'Account', fields: { name: { name: 'name', type: 'text' } } } as any;
const PKG = { id: 'com.rv.app', name: 'com.rv.app', version: '1.0.0', type: 'app', namespace: 'rv' } as any;

describe('[#34206] SchemaRegistry#revision', () => {
  it('every classified name is a method of the class, and every write is wrapped', () => {
    const proto = SchemaRegistry.prototype as unknown as Record<PropertyKey, unknown>;
    const keys = Reflect.ownKeys(SCHEMA_REGISTRY_METHOD_KINDS);
    expect(keys.length).toBeGreaterThan(50);
    for (const key of keys) {
      expect(typeof proto[key], String(key)).toBe('function');
      const kind = (SCHEMA_REGISTRY_METHOD_KINDS as Record<PropertyKey, string>)[key];
      expect(['read', 'write']).toContain(kind);
      expect((proto[key] as Function).name === 'countedWrite', String(key)).toBe(kind === 'write');
    }
  });

  it('starts at 0, and each write moves it', () => {
    const registry = makeRegistry();
    expect(registry.revision).toBe(0);
    const steps: Array<[string, () => unknown]> = [
      ['installPackage', () => registry.installPackage(PKG, 'code')],
      ['registerObject', () => registry.registerObject(OBJECT, PKG.id, 'rv', 'own')],
      ['registerItem', () => registry.registerItem('view', { name: 'rv_all', object: 'rv_account', type: 'grid' } as any, 'name', PKG.id)],
      ['registerApp', () => registry.registerApp({ name: 'rv_app', label: 'App' } as any, PKG.id)],
      ['disablePackage', () => registry.disablePackage(PKG.id)],
      ['enablePackage', () => registry.enablePackage(PKG.id)],
      ['unregisterItem', () => registry.unregisterItem('view', 'rv_all')],
      ['invalidateAll', () => registry.invalidateAll()],
      ['unregisterObject', () => registry.unregisterObject('rv_account', { force: true })],
    ];
    for (const [label, step] of steps) {
      const before = registry.revision;
      step();
      expect(registry.revision, label).toBeGreaterThan(before);
    }
  });

  it('a write that does not register an object still moves it, where `objectRevision` stays', () => {
    const registry = makeRegistry();
    registry.registerObject(OBJECT, '__test__');
    const objectRevision = registry.objectRevision;
    const before = registry.revision;
    registry.registerItem('view', { name: 'rv_all', object: 'rv_account', type: 'grid' } as any, 'name', '__test__');
    expect(registry.getItem('view', 'rv_all')).toBeDefined();
    expect(registry.objectRevision).toBe(objectRevision);
    expect(registry.revision).toBeGreaterThan(before);
  });

  it('a write that throws still moves it', () => {
    const registry = makeRegistry();
    const before = registry.revision;
    expect(() => registry.restoringOnRefusal(() => { throw new Error('refused for the test'); })).toThrow('refused for the test');
    expect(registry.revision).toBeGreaterThan(before);
  });

  it('control: the reads a served answer is built from leave it alone', () => {
    const registry = makeRegistry();
    registry.installPackage(PKG, 'code');
    registry.registerObject(OBJECT, PKG.id, 'rv', 'own');
    registry.registerItem('view', { name: 'rv_all', object: 'rv_account', type: 'grid' } as any, 'name', PKG.id);
    registry.registerApp({ name: 'rv_app', label: 'App' } as any, PKG.id);
    const before = registry.revision;
    // Non-vacuity: each read finds what it reads.
    expect(registry.getObject('rv_account')).toBeDefined();
    expect(registry.getAllObjects().some((o) => o.name === 'rv_account')).toBe(true);
    expect(registry.getItem('view', 'rv_all')).toBeDefined();
    expect(registry.listItems('view').length).toBe(1);
    expect(registry.getApp('rv_app')).toBeDefined();
    expect(registry.getAllApps().length).toBe(1);
    expect(registry.getPackage(PKG.id)).toBeDefined();
    expect(registry.isPackageDisabled(PKG.id)).toBe(false);
    registry.resolveItem('view', 'rv_all');
    registry.getObjectOwner('rv_account');
    expect(registry.revision).toBe(before);
  });

  it('each registry counts its own writes', () => {
    const a = makeRegistry();
    const b = makeRegistry();
    a.registerObject(OBJECT, '__test__');
    expect(a.revision).toBeGreaterThan(0);
    expect(b.revision).toBe(0);
    expect(schemaRegistryRevisionOf(a)).toBe(a.revision);
  });

  it('installing twice does not wrap twice', () => {
    const first = makeRegistry();
    const r0 = first.revision;
    first.invalidateAll();
    const perCall = first.revision - r0;
    installSchemaRegistryRevision(SchemaRegistry);
    const second = makeRegistry();
    second.invalidateAll();
    expect(second.revision).toBe(perCall);
  });
});

describe('[ADR-0156 D2] a registration that changes nothing leaves SchemaRegistry#revision alone', () => {
  const view = () => ({ name: 'rv_all', label: 'All', object: 'rv_account', type: 'grid', columns: [{ field: 'name' }] }) as any;

  it('registering an equal body again, as a fresh object, leaves it; a changed body moves it', () => {
    const registry = makeRegistry();
    registry.registerItem('view', view(), 'name');
    const before = registry.revision;
    registry.registerItem('view', view(), 'name');
    expect(registry.revision).toBe(before);
    expect((registry.getItem('view', 'rv_all') as any)?.label).toBe('All');
    registry.registerItem('view', { ...view(), label: 'Edited' }, 'name');
    expect(registry.revision).toBeGreaterThan(before);
    expect((registry.getItem('view', 'rv_all') as any)?.label).toBe('Edited');
  });

  it('the same holds for a package slot, and a body registered into another slot still moves it', () => {
    const registry = makeRegistry();
    registry.registerItem('view', view(), 'name', '__test__');
    const before = registry.revision;
    registry.registerItem('view', view(), 'name', '__test__');
    expect(registry.revision).toBe(before);
    // The bare slot is a different slot: a first registration there is a change.
    registry.registerItem('view', view(), 'name');
    expect(registry.revision).toBeGreaterThan(before);
  });

  it('the declaration is honoured only for a call with no nested move', () => {
    const registry = makeRegistry();
    // A nested write that moves the counter keeps the outer call counted.
    const before = registry.revision;
    registry.restoringOnRefusal(() => {
      registry.registerObject(OBJECT, '__test__');
      markWriteUnchanged(registry);
    });
    expect(registry.revision).toBeGreaterThan(before);
    // A declared call that throws still moves it.
    const mid = registry.revision;
    expect(() => registry.restoringOnRefusal(() => { markWriteUnchanged(registry); throw new Error('refused for the test'); }))
      .toThrow('refused for the test');
    expect(registry.revision).toBeGreaterThan(mid);
    // Control: a declared call with nothing nested is spared.
    const last = registry.revision;
    registry.restoringOnRefusal(() => { markWriteUnchanged(registry); });
    expect(registry.revision).toBe(last);
  });

  it('sameRegisteredBody is conservative toward "different"', () => {
    const fn = () => 1;
    expect(sameRegisteredBody({ a: [1, { b: fn }] }, { a: [1, { b: fn }] })).toBe(true);
    expect(sameRegisteredBody({ a: [1] }, { a: [1, 2] })).toBe(false);
    expect(sameRegisteredBody({ a: 1 }, { a: 1, b: undefined })).toBe(false);
    expect(sameRegisteredBody({ f: () => 1 }, { f: () => 1 })).toBe(false);
    expect(sameRegisteredBody({ d: new Date(0) }, { d: new Date(0) })).toBe(false);
    const sym = Symbol('stamp');
    expect(sameRegisteredBody({ [sym]: 1 }, { [sym]: 2 })).toBe(false);
    const hidden = Object.defineProperty({}, 'h', { value: 1, enumerable: false });
    expect(sameRegisteredBody(hidden, { h: 1 })).toBe(false);
  });
});

/** The overlay store's `where`, as the list read and the item read spell it. */
const rowMatches = (row: Record<string, unknown>, where: Record<string, unknown>): boolean =>
  Object.entries(where ?? {}).every(([k, v]) => {
    if (k.startsWith('$')) throw new Error(`fake driver: unsupported operator ${k}`);
    if (v === null) return row[k] === null || row[k] === undefined;
    if (v !== null && typeof v === 'object' && Array.isArray((v as { $in?: unknown[] }).$in)) return (v as { $in: unknown[] }).$in.includes(row[k]);
    return row[k] === v;
  });

describe('[ADR-0156 D2] a protocol list read over stored overlay rows leaves SchemaRegistry#revision alone', () => {
  /** A real registry and the real protocol of an unscoped kernel, the one whose list read hydrates the registry. */
  function makeSession() {
    const registry = makeRegistry();
    const rows: Record<string, unknown>[] = [];
    const engine: any = {
      registry,
      async findOne(table: string, o: { where: Record<string, unknown> }) {
        // The real engine's predicate: a `findOne` naming no record is refused.
        assertEngineFindOnePredicate(table, o);
        return table === 'sys_metadata' ? rows.find((r) => rowMatches(r, o.where)) ?? null : null;
      },
      async find(table: string, o: { where: Record<string, unknown>; limit?: number }) {
        if (table !== 'sys_metadata') return [];
        const matched = rows.filter((r) => rowMatches(r, o.where));
        // The caller's bound, applied after the filter, by presence.
        return typeof o?.limit === 'number' ? matched.slice(0, o.limit) : matched;
      },
    };
    const protocol: any = new ObjectStackProtocolImplementation(engine, undefined);
    registry.registerObject(OBJECT, '__test__');
    const row = (id: string, type: string, name: string, body: Record<string, unknown>) =>
      ({ id, type, name, package_id: null, organization_id: null, state: 'active', metadata: JSON.stringify(body) });
    rows.push(row('r_view', 'view', 'rv_account.mine', {
      name: 'rv_account.mine', label: 'Mine', type: 'grid', object: 'rv_account',
      data: { provider: 'object', object: 'rv_account' }, columns: [{ field: 'name' }],
    }));
    rows.push(row('r_page', 'page', 'rv_home', { name: 'rv_home', label: 'Home', type: 'home' }));
    return { protocol, registry, rows };
  }

  for (const [type, name] of [['view', 'rv_account.mine'], ['page', 'rv_home']] as const) {
    it(`two ${type} list reads in a row: the second leaves it`, async () => {
      const s = makeSession();
      const first = await s.protocol.getMetaItems({ type });
      // Non-vacuity: the stored row is served, and the first read hydrated it into the registry.
      expect((first.items as any[]).some((it) => it?.name === name)).toBe(true);
      expect(s.registry.getItem(type, name)).toBeDefined();
      const before = s.registry.revision;
      const second = await s.protocol.getMetaItems({ type });
      expect((second.items as any[]).some((it) => it?.name === name)).toBe(true);
      expect(s.registry.revision).toBe(before);
    });
  }

  it('control: a list read after the stored row changed moves it, and serves the change', async () => {
    const s = makeSession();
    await s.protocol.getMetaItems({ type: 'page' });
    const before = s.registry.revision;
    const stored = s.rows.find((r) => r.id === 'r_page')!;
    stored.metadata = JSON.stringify({ name: 'rv_home', label: 'Home (edited)', type: 'home' });
    const read = await s.protocol.getMetaItems({ type: 'page' });
    expect((read.items as any[]).find((it) => it?.name === 'rv_home')?.label).toBe('Home (edited)');
    expect(s.registry.revision).toBeGreaterThan(before);
  });
});
