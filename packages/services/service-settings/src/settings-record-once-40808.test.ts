// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#40808] `SettingsService.recordOnce`: a deployment-wide value the platform
 * records once (the API-key policy start date), kept as an internal row of
 * `sys_platform_setting` that no manifest can register, so Setup can neither
 * list nor write it.
 *
 * The engine below is a small in-memory store that holds the one property the
 * method leans on: `sys_platform_setting`'s UNIQUE (`namespace`, `key`) index
 * (`sys-platform-setting.object.ts`). Every call awaits, so two replicas'
 * reads and inserts interleave the way two processes' do.
 */

import { describe, expect, it, vi } from 'vitest';
import { assertEngineUpdateDispatch } from '@objectstack/objectql';
import { SettingsService } from './settings-service.js';
import { UnknownNamespaceError } from './settings-service.types.js';
import type { SettingsEngine } from './settings-service.types.js';

type Row = Record<string, unknown>;

function sharedStore() {
  const tables = new Map<string, Row[]>();
  const table = (name: string) => {
    let rows = tables.get(name);
    if (!rows) tables.set(name, (rows = []));
    return rows;
  };
  // Plain field equality only: a combinator (`$or`, `$and`, …) is refused, never read as a field.
  const matches = (row: Row, where: Record<string, unknown> = {}) =>
    Object.entries(where).every(([k, v]) => {
      if (k.startsWith('$')) throw new Error(`test store: where combinator '${k}' is not implemented`);
      return (row[k] ?? null) === (v ?? null);
    });
  let seq = 0;
  const engine: SettingsEngine = {
    async find(object, opts) {
      await Promise.resolve();
      const rows = table(object).filter((r) => matches(r, opts.where));
      const page = typeof opts?.limit === 'number' ? rows.slice(0, opts.limit) : rows;
      return page.map((r) => ({ ...r }));
    },
    async insert(object, data) {
      await Promise.resolve();
      if (object === 'sys_platform_setting'
        && table(object).some((r) => r.namespace === data.namespace && r.key === data.key)) {
        throw new Error('UNIQUE constraint failed: sys_platform_setting.namespace, sys_platform_setting.key');
      }
      const row = { id: `row_${++seq}`, ...data };
      table(object).push(row);
      return { ...row };
    },
    async update(object, opts) {
      // The settings adapter's contract: a `where`-scoped update (`multi: true`),
      // judged by the same predicate the real engine applies.
      assertEngineUpdateDispatch(opts.data, { where: opts.where, multi: true });
      await Promise.resolve();
      for (const r of table(object)) if (matches(r, opts.where)) Object.assign(r, opts.data);
      return {};
    },
  };
  return { engine, table };
}

const NS = 'internal:auth';
const KEY = 'api_key_policy_started_at';

describe('#40808 SettingsService.recordOnce', () => {
  it('records the first value and answers it ever after, never overwriting', async () => {
    const { engine, table } = sharedStore();
    const svc = new SettingsService({ engine, env: {} });
    expect(await svc.recordOnce(NS, KEY, '2026-12-01T00:00:00.000Z')).toBe('2026-12-01T00:00:00.000Z');
    expect(await svc.recordOnce(NS, KEY, '2027-01-01T00:00:00.000Z')).toBe('2026-12-01T00:00:00.000Z');
    const rows = table('sys_platform_setting').filter((r) => r.namespace === NS);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ key: KEY, value: '2026-12-01T00:00:00.000Z', updated_by: null, encrypted: false });
  });

  it('a restart (a new service on the same store) answers the recorded value', async () => {
    const { engine } = sharedStore();
    await new SettingsService({ engine, env: {} }).recordOnce(NS, KEY, '2026-12-01T00:00:00.000Z');
    expect(await new SettingsService({ engine, env: {} }).recordOnce(NS, KEY, '2026-12-11T00:00:00.000Z'))
      .toBe('2026-12-01T00:00:00.000Z');
  });

  it('two replicas racing record ONE value, and both answer it', async () => {
    const { engine, table } = sharedStore();
    const a = new SettingsService({ engine, env: {} });
    const b = new SettingsService({ engine, env: {} });
    const [fromA, fromB] = await Promise.all([
      a.recordOnce(NS, KEY, '2026-12-01T00:00:00.000Z'),
      b.recordOnce(NS, KEY, '2026-12-01T00:00:00.500Z'),
    ]);
    expect(fromA).toBe(fromB);
    expect(table('sys_platform_setting').filter((r) => r.namespace === NS)).toHaveLength(1);
    expect(table('sys_platform_setting')[0]!.value).toBe(fromA);
  });

  it('an insert that fails for another reason is not swallowed', async () => {
    const { engine } = sharedStore();
    engine.insert = vi.fn(async () => { throw new Error('disk full'); });
    const svc = new SettingsService({ engine, env: {} });
    await expect(svc.recordOnce(NS, KEY, '2026-12-01T00:00:00.000Z')).rejects.toThrow('disk full');
  });

  it('refuses a namespace a manifest could register, and an empty key or value', async () => {
    const svc = new SettingsService({ env: {} });
    await expect(svc.recordOnce('auth', KEY, 'x')).rejects.toThrow(/internal record namespace/);
    await expect(svc.recordOnce('internal:', KEY, 'x')).rejects.toThrow(/internal record namespace/);
    await expect(svc.recordOnce(NS, ' ', 'x')).rejects.toThrow(/non-empty key/);
    await expect(svc.recordOnce(NS, KEY, null)).rejects.toThrow(/needs a value/);
  });

  it('is not a setting: the settings door refuses the namespace, and no change event fires', async () => {
    const { engine } = sharedStore();
    const svc = new SettingsService({ engine, env: {} });
    const changed = vi.fn();
    svc.subscribe(undefined, changed);
    await svc.recordOnce(NS, KEY, '2026-12-01T00:00:00.000Z');
    await expect(svc.getNamespace(NS, {})).rejects.toBeInstanceOf(UnknownNamespaceError);
    await expect(svc.set(NS, KEY, '2027-01-01T00:00:00.000Z', {})).rejects.toBeInstanceOf(UnknownNamespaceError);
    expect(changed).not.toHaveBeenCalled();
  });

  it('with no engine, the in-memory store records once too', async () => {
    const svc = new SettingsService({ env: {} });
    expect(await svc.recordOnce(NS, KEY, 'first')).toBe('first');
    expect(await svc.recordOnce(NS, KEY, 'second')).toBe('first');
  });
  it('registerManifest refuses a namespace under the reserved prefix', async () => {
    const svc = new SettingsService({ env: {} });
    expect(() => svc.registerManifest({ namespace: 'internal:auth', label: 'x', specifiers: [] } as never))
      .toThrow(/reserved 'internal:' prefix/);
    await expect(svc.getNamespace('internal:auth', {})).rejects.toBeInstanceOf(UnknownNamespaceError);
  });
});
