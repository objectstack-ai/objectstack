// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#45055] An import stores the digits its columns declare, and a repeated
 * import names the fields that take fewer digits than before. The writes these
 * fields then refuse are the dogfood pin's
 * (`external-import-digits-45055.dogfood.test.ts`).
 */

// Their first load is paid here, not inside a clocked case.
import '@objectstack/driver-sql';
import '@objectstack/driver-sqlite-wasm';
import { describe, expect, it } from 'vitest';
import type { ImportObjectOpts, IntrospectedColumn, IntrospectedSchema } from '@objectstack/spec/contracts';
import { ObjectSchema } from '@objectstack/spec/data';
import { ExternalDatasourceService } from '../external-datasource-service.js';

const column = (name: string, type: string, precision?: number, scale?: number): IntrospectedColumn =>
  ({ name, type, nullable: true, primaryKey: false, ...(precision === undefined ? {} : { numericPrecision: precision, numericScale: scale }) });

type Stored = { fields: Record<string, Record<string, unknown>> } & Record<string, unknown>;

/** One remote table `orders` and the metadata store its imports are saved in. */
function shop(dialect = 'postgres') {
  const store = new Map<string, Stored>();
  let columns: IntrospectedColumn[] = [];
  const service = new ExternalDatasourceService({
    introspect: async () => ({ dialect, tables: { orders: { name: 'orders', indexes: [], columns } } }) as unknown as IntrospectedSchema,
    getDatasource: async (name: string) => ({ name, schemaMode: 'external' }) as never,
    getObject: async (name: string) => store.get(name) as never,
    listObjects: async () => [...store.values()] as never,
    persistObject: async (name: string, definition: Record<string, unknown>) => { store.set(name, structuredClone(definition) as Stored); },
  } as never);
  return {
    store,
    import: async (next: IntrospectedColumn[], opts: ImportObjectOpts = {}) => {
      columns = next;
      const result = await service.importObject('shop', 'orders', opts);
      // These tables declare no key, and the review says so of each (#46593); what is asked here is their digits.
      return { ...result, review: result.review.filter((r) => r.remoteType !== 'table') };
    },
  };
}

const digitsOf = (object: Stored | undefined) =>
  Object.fromEntries(Object.entries(object?.fields ?? {}).map(([name, { precision, scale }]) => [name, [precision, scale]]));

describe('[#45055] an import stores the digits of its columns', () => {
  it.each([true, false])('on every number field whose column declares them (writable: %s)', async (writable) => {
    const { store, import: run } = shop();
    const { definition, review } = await run([
      column('amount', 'numeric', 12, 2), column('whole', 'numeric', 10, 0), column('qty', 'integer'), column('inside', 'decimal(10,4)'),
      column('free', 'numeric'), column('ratio', 'double precision'), column('title', 'varchar(40)'),
    ], { writable });
    expect(digitsOf(store.get('orders'))).toEqual({
      amount: [12, 2], whole: [10, 0], qty: [undefined, 0], inside: [10, 4],
      free: [undefined, undefined], ratio: [undefined, undefined], title: [undefined, undefined],
    });
    expect(store.get('orders')).toEqual(definition);
    expect(ObjectSchema.safeParse(definition).success).toBe(true);
    expect(review).toEqual([]);
  });

  it('leaves out digits a field cannot declare, with a note, so the object still saves', async () => {
    const { store, import: run } = shop('sqlite');
    const { definition, review } = await run([
      column('tens', 'numeric', 5, -1), column('spelled', 'numeric(8,-2)'), column('fine', 'numeric', 200, 100),
      column('finer', 'numeric', 200, 101), column('small', 'numeric', 2, 4), column('none', 'decimal(0,0)'), column('free', 'numeric'),
    ]);
    const unset = [undefined, undefined];
    expect(digitsOf(store.get('orders'))).toEqual({
      tens: unset, spelled: unset, fine: [200, 100], finer: unset, small: [2, 4], none: unset, free: unset,
    });
    expect(ObjectSchema.safeParse(definition).success).toBe(true);
    expect(review.map((r) => r.column)).toEqual(['tens', 'spelled', 'finer', 'none']);
    expect(new Set(review.map((r) => r.note)).size).toBe(1);
    expect(review[0]!.note).toContain('sets no limit');
  });

  it("the decimal places alone of Oracle's NUMBER(*,s), which limits no other digit", async () => {
    const { store, import: run } = shop('oracle');
    const { definition, review } = await run([
      column('price', 'NUMBER(*,2)'), column('whole', 'NUMBER(*,0)'), column('capped', 'NUMBER(10,2)'), column('free', 'NUMBER'),
    ]);
    expect(digitsOf(store.get('orders'))).toEqual({
      price: [undefined, 2], whole: [undefined, 0], capped: [10, 2], free: [undefined, undefined],
    });
    expect(ObjectSchema.safeParse(definition).success).toBe(true);
    expect(review).toEqual([]);
  });

  it('under the field name, where the column is renamed', async () => {
    const { store, import: run } = shop();
    await run([column('NetAmount', 'numeric', 12, 2), column('Tax', 'numeric', 8, 3)], { rename: { Tax: 'vat' } });
    expect(digitsOf(store.get('orders'))).toEqual({ net_amount: [12, 2], vat: [8, 3] });
  });
});

describe('[#45055] a repeated import names the fields that take fewer digits than before', () => {
  /** The columns a repeated import has a note for, over an object whose fields hold `held`. */
  const notesOver = async (held: Record<string, unknown>, columns: IntrospectedColumn[]) => {
    const { store, import: run } = shop();
    await run(columns);
    const stored = store.get('orders')!;
    for (const [name, digits] of Object.entries(held)) stored.fields[name] = { type: 'number', label: name, ...(digits as object) };
    return (await run(columns)).review;
  };

  it('each one of an object imported before the digits were stored, by its remote column', async () => {
    const columns = [column('NetAmount', 'numeric', 12, 2), column('qty', 'integer'), column('free', 'numeric')];
    const review = await notesOver({ net_amount: {}, qty: {}, free: {} }, columns);
    expect(review.map((r) => [r.column, r.remoteType])).toEqual([['NetAmount', 'numeric'], ['qty', 'integer']]);
    expect(review[0]!.note).toMatch(/'net_amount'.*2 decimal places.*12 digits/);
  });

  it.each([
    ['the same digits', { precision: 12, scale: 2 }, false],
    ['more decimal places before', { precision: 13, scale: 3 }, true],
    ['more digits before', { precision: 14, scale: 2 }, true],
    ['the same digits, more of them before the point', { precision: 12, scale: 0 }, true],
    ['fewer digits before', { precision: 8, scale: 2 }, false],
    ['a total and no decimal places before', { precision: 12 }, true],
  ])('%s: %o', async (_, held, named) => {
    const review = await notesOver({ amount: held }, [column('amount', 'numeric', 12, 2)]);
    expect(review.map((r) => r.column)).toEqual(named ? ['amount'] : []);
  });

  it('says nothing the second time, nor of a column the object did not have', async () => {
    const { import: run } = shop();
    const amount = column('amount', 'numeric', 12, 2);
    expect((await run([amount])).review).toEqual([]);
    expect((await run([amount])).review).toEqual([]);
    expect((await run([amount, column('tax', 'numeric', 12, 2)])).review).toEqual([]);
  });

  it('beside the notes the draft makes', async () => {
    const { store, import: run } = shop();
    const columns = [column('area', 'polygon'), column('amount', 'numeric', 12, 2)];
    const first = await run(columns);
    expect(first.review.map((r) => r.column)).toEqual(['area']);
    store.get('orders')!.fields.amount = { type: 'number', label: 'Amount' };
    expect((await run(columns)).review.map((r) => r.column)).toEqual(['area', 'amount']);
  });
});
