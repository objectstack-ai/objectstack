// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#43329] The relay that ends an install or uninstall (`relayStoredViews`),
 * by itself: how often it reads, what it lays when a door reports a removal or
 * a save meanwhile, and what it says. The hydrator and the registry are
 * doubles that do only what the relay asks of them; the same rules over the
 * real engine, its transactions and doors are in `@objectstack/objectql`'s
 * `package-install-view-relay-43329.test.ts`.
 */

import { describe, it, expect, vi, afterEach } from 'vitest';
import { forgetLentEnvelope, recordLentEnvelope } from './protocol-lent-envelope-heal.js';

const APP = 'com.acme.alpha';
type Row = Record<string, unknown>;
type Body = Row & { name: string };

/** One process: a registry of bare view entries, and a host whose read returns `store.rows`. */
function proc(environmentId: string | undefined, names: readonly string[]) {
  const entries = new Map<string, Row>();
  const uninstalled: Array<(id: string) => void> = [];
  const registry = {
    getItem: (_type: string, name: string) => entries.get(name),
    registerItem: (_type: string, item: Row) => { entries.set(String(item.name), item); },
    packageScopedHoldersOf: () => [APP],
    removeRuntimeShadow: () => false,
    removeOverlayEntry: (_type: string, name: string) => entries.delete(name),
    onPackageUninstalled: (listener: (id: string) => void) => { uninstalled.push(listener); return () => {}; },
  };
  const store = { rows: names.map((name): Row => ({ type: 'view', name, body: { name, label: name } })) };
  const read = vi.fn(async () => [...store.rows]);
  const laid: string[] = [];
  const host = {
    environmentId,
    engine: {},
    registryTakesStoredRows: () => true,
    anotherPackageShips: () => false,
    expandRuntimeViewContainer: () => [],
    readActiveOverlayRows: read,
    findEnvironmentRows: read,
    storedOverlayEntries: (_request: unknown, rows: Row[]) => rows.map((row) => {
      if (row.body === undefined) throw new Error('not a body');
      return { name: String(row.name), data: row.body, packageId: undefined, organizationId: null, type: 'view' };
    }),
    hydrateOverlayIntoRegistry: async (type: string, data: Body, options: Row) => {
      const registered = { ...data };
      registry.registerItem(type, registered);
      laid.push(`${data.name}=${String(data.label)}`);
      recordLentEnvelope(registry as never, type, data.name, undefined,
        { host, type, canonicalType: type, name: data.name, member: undefined, data, options, lender: undefined, registered } as never);
      return true;
    },
  };
  /** The save door: the row is written, then laid. */
  const save = async (name: string, label: string) => {
    const body = { name, label };
    store.rows = [...store.rows.filter((row) => row.name !== name), { type: 'view', name, body }];
    await host.hydrateOverlayIntoRegistry('view', body, { packageId: undefined, organizationId: null });
  };
  /** The delete door: the row is removed, then the heal is told and the entry taken out. */
  const remove = (name: string) => {
    store.rows = store.rows.filter((row) => row.name !== name);
    forgetLentEnvelope(registry, 'view', name);
    entries.delete(name);
  };
  const uninstall = () => { for (const listener of uninstalled) listener(APP); };
  const label = (name: string) => entries.get(name)?.label;
  return { registry, host, store, read, laid, save, remove, uninstall, label };
}
/** The doubles use no timer, so the relay ends within the turn drained here. */
const settle = () => new Promise((r) => setImmediate(r));

describe('[#43329] the relay of the stored views after an install or uninstall', () => {
  afterEach(() => vi.restoreAllMocks());
  const errors = () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    return (what: string) => error.mock.calls.filter((call) => String(call[0]).includes(what)).length;
  };
  const booted = async (environmentId: string | undefined, names: readonly string[]) => {
    const p = proc(environmentId, names);
    for (const row of p.store.rows) await p.host.hydrateOverlayIntoRegistry('view', row.body as Body, { packageId: undefined, organizationId: null });
    p.laid.length = 0;
    return p;
  };

  for (const [kernel, environmentId] of [['a kernel whose list read hydrates', undefined], ['a kernel with an environment', 'env_1']] as const) {
    it(`${kernel}: with no write meanwhile, one read, whose own registrations are no news`, async () => {
      const p = await booted(environmentId, ['a', 'b', 'c']);
      const said = errors();
      p.uninstall();
      await settle();
      expect(p.read).toHaveBeenCalledTimes(1);
      expect(said('')).toBe(0);
    });

    it(`${kernel}: a removal reported once the last row is laid makes it read again`, async () => {
      const p = await booted(environmentId, ['a', 'b']);
      const lay = p.host.hydrateOverlayIntoRegistry;
      let relaying = false;
      p.host.hydrateOverlayIntoRegistry = async (type, data, options) => {
        const done = await lay(type, data, options);
        // The row the relay lays last removes the one before it.
        if (relaying && data.name === 'b' && p.store.rows.length === 2) p.remove('a');
        return done;
      };
      p.read.mockImplementationOnce(async () => { relaying = true; return [...p.store.rows]; });
      p.uninstall();
      await settle();
      expect(p.read).toHaveBeenCalledTimes(2);
      expect(p.label('a')).toBeUndefined();
      expect(p.label('b')).toBe('b');
    });

    it(`${kernel}: a write during every read: five reads, the last lays what the doors reported, and it is said once until a relay settles sooner`, async () => {
      const p = await booted(environmentId, ['a', 'b', 'c', 'd', 'e', 'f', 'g']);
      const said = errors();
      const capped = () => said('the stored views were read 5 times');
      const during = [
        () => p.remove('a'), () => p.remove('b'), () => p.save('c', 'c2'), () => p.save('d', 'd2'),
        async () => { p.remove('e'); await p.save('f', 'f2'); await p.save('new', 'new'); },
      ];
      const busy = () => {
        let reads = 0;
        p.read.mockImplementation(async () => {
          const rows = [...p.store.rows];
          await during[reads++]?.();
          return rows;
        });
      };
      busy();
      p.uninstall();
      await settle();
      expect(p.read).toHaveBeenCalledTimes(5);
      expect(['a', 'b', 'c', 'd', 'e', 'f', 'g', 'new'].map(p.label)).toEqual([undefined, undefined, 'c2', 'd2', undefined, 'f2', 'g', 'new']);
      expect(capped()).toBe(1);

      for (const [i, name] of ['g', 'f', 'new', 'd', 'c'].entries()) during[i] = () => p.save(name, `${name} ${i}`);
      busy();
      p.uninstall();
      await settle();
      expect(p.read).toHaveBeenCalledTimes(10);
      expect(capped(), 'reached again, not said again').toBe(1);

      p.read.mockImplementation(async () => [...p.store.rows]);
      p.uninstall();
      await settle();
      expect(p.read).toHaveBeenCalledTimes(11);
      for (const [i, name] of ['g', 'f', 'new', 'd', 'c'].entries()) during[i] = () => p.save(name, `${name} again ${i}`);
      busy();
      p.uninstall();
      await settle();
      expect(capped(), 'said again after a relay that settled').toBe(2);
    });

    it(`${kernel}: failures that alternate are said once each until a relay succeeds`, async () => {
      const p = await booted(environmentId, ['a', 'b']);
      const said = errors();
      const well = p.store.rows;
      const lines: number[] = [];
      for (const state of ['down', 'broken', 'down', 'broken', 'down', 'well', 'broken', 'down', 'broken'] as const) {
        p.store.rows = state === 'broken' ? [{ type: 'view', name: 'broken' }, ...well] : well;
        p.read.mockImplementationOnce(async () => {
          if (state === 'down') throw new Error('store down');
          return [...p.store.rows];
        });
        p.uninstall();
        await settle();
        lines.push(said('[Metadata] after a package was installed'));
      }
      expect(lines).toEqual([1, 2, 2, 2, 2, 2, 3, 4, 4]);
    });
  }
});
