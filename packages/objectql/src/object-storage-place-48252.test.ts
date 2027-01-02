// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

// [#48252] Where an object's table is, and the drops that refuse instead of
// guessing. The drops that go through are driven over sqlite files in
// `packages/runtime/src/package-uninstall-storage-48252.test.ts`.

import { describe, expect, it, vi } from 'vitest';
import { ObjectQL } from './engine.js';

function setUp() {
  const ql = new ObjectQL();
  const driver = (name: string) => ({ name, connect: async () => undefined, disconnect: async () => undefined, dropTable: vi.fn(async () => undefined) });
  const [main, own] = [driver('main'), driver('own_db')];
  ql.registerDriver(main as never, true);
  ql.registerDriver(own as never);
  return { ql, main, own };
}

describe('[#48252] objectStorageOf and dropObjectSchema', () => {
  it('an object the registry does not hold is routed by its stored definition', async () => {
    const { ql, main, own } = setUp();
    const at = ql.objectStorageOf('own_note', { name: 'own_note', datasource: 'own_db' });
    expect(at).toMatchObject({ table: 'own_note', datasource: 'own_db' });
    await ql.dropObjectSchema('own_note', at);
    expect(own.dropTable).toHaveBeenCalledWith('own_note');
    expect(main.dropTable).not.toHaveBeenCalled();
  });

  it('a datasource without a connection: the drop refuses and no other database is asked', async () => {
    const { ql, main, own } = setUp();
    const at = ql.objectStorageOf('own_note', { name: 'own_note', datasource: 'gone_db' });
    await expect(ql.dropObjectSchema('own_note', at)).rejects.toThrow("datasource 'gone_db' is not connected");
    expect([main, own].flatMap((d) => d.dropTable.mock.calls)).toEqual([]);
  });

  it('which of two databases holds the records is not known: neither is touched', async () => {
    const { ql, main, own } = setUp();
    vi.spyOn(ql as unknown as { resolveDatasourceBinding(name: string): unknown }, 'resolveDatasourceBinding').mockReturnValue({ datasource: 'own_db', via: 'package', refusal: new Error('not read') });
    const at = ql.objectStorageOf('own_note');
    expect(at).toMatchObject({ datasource: 'own_db', placeUnknown: true });
    await expect(ql.dropObjectSchema('own_note', at)).rejects.toThrow('could not be read');
    expect([main, own].flatMap((d) => d.dropTable.mock.calls)).toEqual([]);
  });
});
