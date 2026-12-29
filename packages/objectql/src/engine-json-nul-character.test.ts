// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#46607] A U+0000 inside a JSON-stored value is refused at the engine's write
 * doors, for every driver alike: PostgreSQL stores the escape, and then each
 * `jsonb` read of the table fails on that row.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ObjectQL } from './engine';
import { SchemaRegistry } from './registry';

vi.mock('./registry', async () => {
  const { createRegistryModuleMock } = await import('./registry-module-mock.js');
  return createRegistryModuleMock();
});

const SCHEMA = {
  name: 'note',
  fields: {
    title: { type: 'text' },
    tags: { type: 'tags', label: 'Tags' },
    extra: { type: 'json', label: 'Extra' },
    place: { type: 'address', label: 'Place' },
    engine_notes: { type: 'json', readonly: true },
  },
};
const NUL = '\u0000';

let driver: any;
let ql: ObjectQL;

beforeEach(async () => {
  vi.clearAllMocks();
  driver = {
    name: 'memory',
    supports: {},
    connect: vi.fn().mockResolvedValue(undefined),
    disconnect: vi.fn().mockResolvedValue(undefined),
    find: vi.fn().mockResolvedValue([{ id: 'r1' }, { id: 'r2' }]),
    findOne: vi.fn().mockResolvedValue({ id: 'r1', tags: [`a${NUL}`] }),
    create: vi.fn(async (_o: string, row: any) => ({ id: 'r1', ...row })),
    update: vi.fn(async (_o: string, id: string, row: any) => ({ id, ...row })),
    updateMany: vi.fn(async () => 2),
    delete: vi.fn(),
  };
  vi.mocked((SchemaRegistry as any).getObject).mockImplementation((name: string) => (name === 'note' ? SCHEMA : undefined));
  ql = new ObjectQL();
  ql.registerDriver(driver, true);
  await ql.init();
});

const refusalOf = async (run: () => Promise<unknown>): Promise<any> => {
  try {
    await run();
  } catch (error) {
    return error;
  }
  throw new Error('expected the write to be refused');
};

describe('a NUL character inside a JSON-stored value (#46607)', () => {
  it.each([
    ['an item of a list', 'tags', ['fine', `a${NUL}b`]],
    ['a text of an object', 'extra', { deep: [{ text: `secret${NUL}` }] }],
    ['a key of an object', 'extra', { [`secret${NUL}`]: 1 }],
    ['a bare text', 'extra', `secret${NUL}`],
    ['a part of an address', 'place', { city: `secret${NUL}` }],
  ])('refuses %s, naming the field and not the value', async (_label, field, value) => {
    const error = await refusalOf(() => ql.insert('note', { title: 'x', [field]: value }));
    expect(error.code).toBe('VALIDATION_FAILED');
    expect(error.fields.map((f: any) => [f.field, f.code])).toEqual([[field, 'invalid_format']]);
    expect(error.message).toContain('NUL character (U+0000)');
    expect(error.message).not.toContain('secret');
    expect(driver.create).not.toHaveBeenCalled();
  });

  it('refuses it on every write shape', async () => {
    const bad = { tags: [NUL] };
    for (const run of [
      () => ql.insert('note', [{ title: 'ok' }, bad]),
      () => ql.update('note', { id: 'r1', ...bad }),
      () => ql.update('note', bad, { where: { title: 'x' }, multi: true } as any),
    ]) {
      expect((await refusalOf(run)).fields).toMatchObject([{ field: 'tags', code: 'invalid_format' }]);
    }
    expect(driver.create).not.toHaveBeenCalled();
    expect(driver.update).not.toHaveBeenCalled();
    expect(driver.updateMany).not.toHaveBeenCalled();
  });

  it('answers in the language of the caller', async () => {
    const error = await refusalOf(() => ql.insert('note', { tags: [NUL] }, { context: { locale: 'zh-CN' } as any }));
    expect(error.message).toContain('Tags包含 NUL 字符');
  });

  it('stores the six characters backslash u 0 0 0 0, which are not a NUL', async () => {
    await ql.insert('note', { tags: ['\\u0000'], extra: { '\\u0000': 1 } });
    expect(driver.create).toHaveBeenCalledTimes(1);
  });

  it('lets an update of the row that holds one repair it, and change another field', async () => {
    await ql.update('note', { id: 'r1', title: 'renamed' });
    await ql.update('note', { id: 'r1', tags: ['a'] });
    expect(driver.update).toHaveBeenCalledTimes(2);
  });
});
