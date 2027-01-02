// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * #48013: a write that puts a `countryCode` outside ISO 3166-1 alpha-2 into an
 * address is refused on the address, at every door of the engine. Before, it
 * was stored, and the refusal came later and on another field: a read-only copy
 * of the code that declares `valueDomain: 'iso_3166_alpha2'`.
 *
 * Here and not in `@objectstack/objectql`, which has no SQL driver to store with.
 * The import door is in `import-integration.test.ts`.
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SqlDriver } from '@objectstack/driver-sql';
import { ObjectQL, validateRecord } from '@objectstack/objectql';

const FR = { street: '1 Rue', country: 'France', countryCode: 'FR' };
const WRONG = ['fr', 'UK', 'ZZ', ' FR', 'FRA', ' ', 33];
const OBJECT = 'site';
const SITE = {
  name: OBJECT, label: 'Site', systemFields: false,
  fields: {
    id: { name: 'id', type: 'text', primaryKey: true },
    name: { name: 'name', type: 'text', label: 'Name' },
    addr: { name: 'addr', type: 'address', label: 'Billing Address' },
    locked: { name: 'locked', type: 'address', label: 'Locked', readonly: true },
  },
};
const COPY = { name: 'country', type: 'text', label: 'Country', valueDomain: 'iso_3166_alpha2', expression: { dialect: 'cel', source: 'record.addr.?countryCode.orValue(null)' } };

type Entry = { field: string; code: string; message: string; constraint?: unknown; value?: unknown };
type Refused = { code?: string; fields?: Entry[] };
const SYSTEM = { context: { isSystem: true } } as never;

async function refusal(write: () => unknown): Promise<Refused | undefined> {
  try { await write(); return undefined; } catch (error) { return error as Refused; }
}
const onAddress = (value: string) => expect.objectContaining({
  code: 'VALIDATION_FAILED',
  fields: [expect.objectContaining({
    field: 'addr', code: 'value_domain', value, constraint: { valueDomain: 'iso_3166_alpha2', part: 'countryCode' },
  })],
});

let ql: ObjectQL;
let driver: SqlDriver;
async function declare(object: unknown) {
  ql.registry.registerObject(object as never);
  await ql.syncSchemas();
}
beforeEach(async () => {
  driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true });
  await driver.connect();
  ql = new ObjectQL();
  ql.registerDriver(driver as never, true);
  await ql.init();
  await declare(SITE);
});
afterEach(async () => { await ql.destroy(); });

const stored = async (id: string) => (await ql.findOne(OBJECT, { where: { id } } as never)) as Record<string, unknown> | null;
/** A row as an earlier release stored it: past the engine. */
const rest = (id: string, addr: unknown) => driver.create(OBJECT, { id, name: id, addr } as never);

describe('a country code outside the standard is refused on the address', () => {
  it.each(WRONG)('%j: create, batch, update by id, update by condition, seed', async (countryCode) => {
    const addr = { ...FR, countryCode };
    const text = typeof countryCode === 'string' ? countryCode : String(countryCode);
    await ql.insert(OBJECT, { id: 'ok', name: 'ok', addr: FR });
    const writes = [
      () => ql.insert(OBJECT, { id: 'a', addr }),
      () => ql.insert(OBJECT, { id: 'a', addr }, SYSTEM),
      () => ql.insert(OBJECT, [{ id: 'a', addr: FR }, { id: 'b', addr }] as never),
      () => ql.update(OBJECT, { id: 'ok', addr }),
      () => ql.update(OBJECT, { addr }, { where: { name: 'ok' }, multi: true } as never),
    ];
    for (const [i, write] of writes.entries()) expect(await refusal(write), `write ${i}`).toEqual(onAddress(text));
    expect(await ql.find(OBJECT, {} as never)).toHaveLength(1);
    expect((await stored('ok'))?.addr).toEqual(FR);
  });

  it('takes a code of the standard, and an address without one', async () => {
    const rows = [FR, { country: 'France' }, { country: 'France', countryCode: '' }, { city: 'Oslo', countryCode: null }, {}, null];
    for (const [i, addr] of rows.entries()) expect(await refusal(() => ql.insert(OBJECT, { id: `r${i}`, addr })), JSON.stringify(addr)).toBeUndefined();
  });

  it('the preview answers as the write', async () => {
    await rest('old', { ...FR, countryCode: 'fr' });
    const judge = async (data: Record<string, unknown>, mode: 'insert' | 'update') =>
      (await ql.validate(OBJECT, data, { mode } as never)).results[0] as { valid: boolean; errors: Entry[] };
    const wrong = { ...FR, countryCode: 'UK' };
    for (const [data, mode] of [[{ id: 'n', addr: wrong }, 'insert'], [{ id: 'old', addr: wrong }, 'update']] as const) {
      const verdict = await judge(data, mode);
      expect(verdict.valid).toBe(false);
      expect(verdict.errors).toEqual([expect.objectContaining({ field: 'addr', code: 'value_domain' })]);
    }
    expect((await judge({ id: 'old', addr: { ...FR, street: '2 Rue', countryCode: 'fr' } }, 'update')).valid).toBe(true);
  });
});

describe('a wrong code that is stored already', () => {
  beforeEach(() => rest('old', { ...FR, countryCode: 'fr' }));

  it('holds up no edit that does not change it', async () => {
    await ql.update(OBJECT, { id: 'old', name: 'renamed' });
    await ql.update(OBJECT, { id: 'old', addr: { ...FR, street: '2 Rue', countryCode: 'fr' } });
    expect(await stored('old')).toMatchObject({ name: 'renamed', addr: { street: '2 Rue', countryCode: 'fr' } });
  });

  it('is corrected by a right one, and not replaced by another wrong one', async () => {
    expect(await refusal(() => ql.update(OBJECT, { id: 'old', addr: { ...FR, countryCode: 'UK' } }))).toEqual(onAddress('UK'));
    await ql.update(OBJECT, { id: 'old', addr: FR });
    expect((await stored('old'))?.addr).toEqual(FR);
    // Once corrected it is not taken again.
    expect(await refusal(() => ql.update(OBJECT, { id: 'old', addr: { ...FR, countryCode: 'fr' } }))).toEqual(onAddress('fr'));
  });
});

it('with a field that copies the code, the address is named', async () => {
  await declare({ ...SITE, name: OBJECT, fields: { ...SITE.fields, country: COPY } });
  const wrong = { ...FR, countryCode: 'fr' };
  expect((await refusal(() => ql.insert(OBJECT, { id: 'a', addr: wrong })))?.fields?.[0]).toMatchObject({ field: 'addr', code: 'value_domain' });
  await ql.insert(OBJECT, { id: 'ok', addr: FR });
  expect(await refusal(() => ql.update(OBJECT, { id: 'ok', addr: wrong }))).toEqual(onAddress('fr'));
});

it('a readonly address keeps its rule: its shape is judged, its constraints are not', async () => {
  await ql.insert(OBJECT, { id: 'a', locked: { ...FR, countryCode: 'fr' } }, SYSTEM);
  expect((await stored('a'))?.locked).toMatchObject({ countryCode: 'fr' });
});

describe('the message', () => {
  const say = (locale?: string): string | undefined => {
    try {
      validateRecord(SITE as never, { addr: { ...FR, countryCode: 'UK' } }, 'insert', locale ? { messages: { locale } } : undefined);
    } catch (error) { return (error as Refused).fields?.[0]?.message; }
    return undefined;
  };
  it('names the field, the part and the value, in the language of the caller', () => {
    for (const locale of [undefined, 'zh-CN', 'ar']) {
      for (const word of ['Billing Address', 'countryCode', 'UK', 'CH']) expect(say(locale)).toContain(word);
    }
    expect(say('zh-CN')).toContain('国家代码');
  });
});
