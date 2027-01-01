// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#47568] A package's `defaultDatasource` that serves nothing keeps the objects
 * in the default database, and an operator reads that once, at `warn`.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ObjectQL } from './engine.js';
import { UnservedPackageDefaults, type PackageDefaultEngine } from './package-default-datasource.js';

const driver = (name: string) => ({
  name, version: '0.0.0', supports: {}, connect: async () => {}, disconnect: async () => {},
  find: async () => [], create: async (_o: string, row: unknown) => row,
}) as never;

describe('[#47568] a package default datasource that nothing serves', () => {
  let engine: ObjectQL;
  let notice: UnservedPackageDefaults;
  const warn = vi.fn<(message: string) => void>();
  const say = (existing: string[] = []) =>
    notice.announce(engine as unknown as PackageDefaultEngine, async (name) => existing.includes(name), warn);
  const app = (manifest: Record<string, unknown> = {}) => engine.registerApp({
    id: 'com.example.led', name: 'led', defaultDatasource: 'ledgr', objects: [{ name: 'led_note', fields: {} }], ...manifest,
  });

  beforeEach(() => {
    engine = new ObjectQL();
    engine.registerDriver(driver('main'), true);
    notice = new UnservedPackageDefaults();
    warn.mockReset();
  });

  it('no datasource has the name: the default database serves the object, and one line names package, name and object', async () => {
    app();
    await expect(engine.insert('led_note', { id: '1' }, { context: { isSystem: true } } as never)).resolves.toMatchObject({ id: '1' });
    await say();
    await say();
    expect(warn).toHaveBeenCalledTimes(1);
    for (const named of ['com.example.led', 'ledgr', 'led_note']) expect(warn.mock.calls[0][0]).toContain(named);
  });

  it('a datasource has the name and nothing connects it: said too, with the switch that connects it', async () => {
    app();
    await say(['ledgr']);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0][0]).toContain('autoConnect');
  });

  it.each<[string, Record<string, unknown>, () => void]>([
    ['the platform\'s own package', { scope: 'system', defaultDatasource: 'cloud' }, () => {}],
    ['the main database', { defaultDatasource: 'default' }, () => {}],
    ['a datasource that serves', {}, () => engine.registerDriver(driver('ledgr'))],
    ['a datasource whose connect failed, which refuses instead', {}, () => engine.markDatasourceUnavailable({ name: 'ledgr', kind: 'failed' })],
    ['a package whose objects a mapping rule places', {}, () => engine.setDatasourceMapping([{ objectPattern: 'led_*', datasource: 'main' }] as never)],
  ])('says nothing for %s', async (_label, manifest, setup) => {
    app(manifest);
    setup();
    await say();
    expect(warn).not.toHaveBeenCalled();
  });
});
