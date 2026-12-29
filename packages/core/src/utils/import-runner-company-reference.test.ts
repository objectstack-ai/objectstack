// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#47053] A reference cell that names a record by a number that is unique
 * inside a company (`company-reference.ts` holds the rule).
 *
 * The fake answers reads like the engine, equality over the stored rows the
 * caller may read, and says a new row's company as the insert does: the one it
 * names, else its source document's, else the person's. The rule against a real
 * engine, and against what a create gives, is
 * `packages/qa/dogfood/test/import-reference-in-company-47053.dogfood.test.ts`.
 */

import { describe, it, expect, vi } from 'vitest';
import { runImport, type ImportProtocolLike, type RunImportOptions } from './import-runner';
import { runDocumentImport } from './import-documents';
import type { ExportFieldMeta } from './import-field-meta.js';

type Row = Record<string, any>;
const TEXT = { type: 'text' };
const CO = 'owning_company_id';

const DECLARATIONS: Record<string, Row> = {
  cr_order: { nameField: 'title', fields: { title: TEXT, ref: { type: 'text', unique: 'company' }, code: { type: 'text', unique: 'company' }, sum: { type: 'formula', unique: 'company' }, account: TEXT, [CO]: TEXT } },
  cr_account: { nameField: 'name', fields: { name: { type: 'text', unique: 'company' }, [CO]: TEXT } },
  cr_doc: { nameField: 'title', fields: { title: TEXT, [CO]: TEXT } },
  cr_payment: { nameField: 'no', fields: { no: { type: 'text', unique: 'organization' }, ref: { type: 'text', unique: 'company' }, order: TEXT, [CO]: TEXT } },
  sys_business_unit: { nameField: 'name', fields: { name: TEXT } },
};

const metaMap = new Map<string, ExportFieldMeta>([
  ['no', { name: 'no', type: 'text' }],
  ['ref', { name: 'ref', type: 'text' }],
  ['order', { name: 'order', type: 'lookup', label: 'Order', reference: 'cr_order' }],
  ['second', { name: 'second', type: 'lookup', label: 'Second', reference: 'cr_order' }],
  ['orders', { name: 'orders', type: 'lookup', label: 'Orders', reference: 'cr_order', multiple: true }],
  // A number looked for within the account the row names.
  ['of', { name: 'of', type: 'lookup', label: 'Of', reference: 'cr_order', dependsOn: [{ field: 'account', param: 'account' }] }],
  // And one whose scope is the number itself.
  ['by', { name: 'by', type: 'lookup', label: 'By', reference: 'cr_order', dependsOn: [{ field: 'no', param: 'ref' }] }],
  ['account', { name: 'account', type: 'lookup', label: 'Account', reference: 'cr_account' }],
  ['doc', { name: 'doc', type: 'lookup', label: 'Document', reference: 'cr_doc' }],
  ['before', { name: 'before', type: 'lookup', label: 'Before', reference: 'cr_payment' }],
  [CO, { name: CO, type: 'lookup', label: 'Company', reference: 'sys_business_unit' }],
]);

const order = (id: string, company: string | null | undefined, ref: string, more: Row = {}): Row =>
  ({ id, title: `title ${id}`, ref, ...(company === undefined ? {} : { [CO]: company }), organization_id: 'org', ...more });
const unit = (id: string, more: Row = {}): Row => ({ id, name: `Unit ${id}`, kind: 'company', active: true, organization_id: 'org', ...more });

interface World {
  rows?: Record<string, Row[]>;
  /** The company of a row that says none. */
  person?: string | null;
  /** The lookups a new row takes its company from, in order, and the object of each. */
  sources?: Array<[string, string]>;
  /** What the derivation throws for a row. */
  refuses?: (record: Row) => boolean;
  /** Ids the caller does not read. */
  hidden?: string[];
  more?: Partial<ImportProtocolLike>;
}

function world({ rows = {}, person = 'c1', sources = [], refuses, hidden = [], more = {} }: World = {}) {
  const stored: Record<string, Row[]> = {
    cr_order: [order('o1', 'c1', 'X-1'), order('o2', 'c2', 'X-1')],
    sys_business_unit: [unit('c1'), unit('c2')], cr_payment: [], ...rows,
  };
  let made = 0;
  const findData = vi.fn(async ({ object, query, context }: any) => (stored[object] ?? [])
    .filter((r) => (context?.isSystem || !hidden.includes(r.id))
      && Object.entries(query?.where ?? {}).every(([f, v]: [string, any]) => (v !== null && typeof v === 'object'
        ? ('$in' in v ? v.$in.includes(r[f]) : '$ne' in v ? r[f] !== v.$ne : true) : (r[f] ?? null) === v)))
    .slice(0, query?.limit ?? Infinity));
  const owningCompaniesOf = vi.fn(async ({ records }: { records: Row[] }) => records.map((record) => {
    if (refuses?.(record)) throw new Error('not told');
    if (record[CO]) return record[CO];
    for (const [field, object] of sources) {
      const at = record[field] && stored[object]?.find((r) => r.id === record[field]);
      if (at) return at[CO] ?? null;
    }
    return person;
  }));
  const createData = vi.fn(async ({ object, data }: any) => {
    const record = { id: `new${++made}`, ...data, [CO]: (await owningCompaniesOf({ records: [data] }))[0] };
    (stored[object] ??= []).push(record);
    return record;
  });
  const updateData = vi.fn(async ({ id, data }: any) => ({ id, ...data }));
  const p = {
    findData, createData, updateData, owningCompaniesOf,
    getMetaItem: vi.fn(async ({ name }: any) => (DECLARATIONS[name] ? { type: 'object', name, item: { name, ...DECLARATIONS[name] } } : undefined)),
    ...more,
  } as unknown as ImportProtocolLike;
  return { p, stored, findData, owningCompaniesOf, createData, updateData };
}

const run = ({ p }: { p: ImportProtocolLike }, rows: Row[], more: Partial<RunImportOptions> = {}) => runImport({
  p, context: { tenantId: 'org' }, objectName: 'cr_payment', metaMap, writeMode: 'insert', matchFields: [], dryRun: false,
  runAutomations: false, trimWhitespace: true, createMissingOptions: false, skipBlankMatchKey: false, rows, ...more,
});
const upsert = (matchFields: string[]): Partial<RunImportOptions> => ({ writeMode: 'upsert', matchFields });
const PER_COMPANY = (value: string, label = 'Order') => `${label}: each company can have its own "${value}", and the company of this row does not settle which one is meant. `
  + 'Name the right company in the row, or use the record id';
const PLAIN = (value: string, label = 'Order') => `${label}: no record matches "${value}"`;
const refused = (error: string) => [expect.objectContaining({ ok: false, code: 'reference_not_found', error })]; // adr0112-ok: D6 field-level code, not the error catalog
const linked = ({ createData }: ReturnType<typeof world>) => createData.mock.calls.map(([a]) => a.data.order);

describe('[#47053] the company a number is looked up in', () => {
  it('that of the person, of the document another cell names, or of the company column, which is resolved first', async () => {
    const w = world({ sources: [['doc', 'cr_doc']], rows: { cr_doc: [{ id: 'd2', title: 'Two', [CO]: 'c2' }] } });
    const done = await run(w, [{ order: 'X-1' }, { order: 'X-1', doc: 'Two' }, { order: 'X-1', [CO]: 'Unit c2' }, { order: 'X-1', doc: 'Two', [CO]: 'Unit c1' }]);
    expect(done.results.map((r) => r.error)).toEqual([undefined, undefined, undefined, undefined]);
    expect(linked(w)).toEqual(['o1', 'o2', 'o2', 'o1']);
  });

  it('is asked for without any such cell, so two of them are looked up in one company', async () => {
    const w = world({ sources: [['order', 'cr_order']], person: 'c2', rows: { cr_order: [order('o1', 'c1', 'X-1'), order('p1', 'c1', 'Y-1'), order('p2', 'c2', 'Y-1')] } });
    const done = await run(w, [{ order: 'X-1', second: 'Y-1' }]);
    expect(done.results).toEqual(refused(PER_COMPANY('X-1')));
    expect(w.createData).not.toHaveBeenCalled();
    expect(w.owningCompaniesOf.mock.calls[0]![0].records).toEqual([{}]);
  });

  it('a cell that is itself the source is refused where another record of that number would choose another company', async () => {
    const two = world({ sources: [['order', 'cr_order']] });
    expect((await run(two, [{ order: 'X-1' }])).results).toEqual(refused(PER_COMPANY('X-1')));
    const one = world({ sources: [['order', 'cr_order']], hidden: ['o2'] });
    expect((await run(one, [{ order: 'X-1' }])).ok).toBe(1);
    const named = world({ sources: [['order', 'cr_order']] });
    expect((await run(named, [{ order: 'X-1', [CO]: 'Unit c2' }])).ok).toBe(1);
    expect([linked(one), linked(named)]).toEqual([['o1'], ['o2']]);
  });

  it('⛔ and so it is where the first of the others is of a unit that is no company any more', async () => {
    const w = world({ sources: [['order', 'cr_order']], rows: { cr_order: [order('o0', 'gone', 'X-1'), order('o1', 'c1', 'X-1'), order('o2', 'c2', 'X-1')] } });
    const ask = w.owningCompaniesOf.getMockImplementation()!;
    w.owningCompaniesOf.mockImplementation(async (a) => (await ask(a)).map((c) => (c === 'gone' ? 'c1' : c)));
    expect((await run(w, [{ order: 'X-1' }])).results).toEqual(refused(PER_COMPANY('X-1')));
  });

  it('⛔ and so it is where the two records hold the number in two different fields', async () => {
    const inTwo = (ref: string, code: string) => [order('r', ref, 'X-1'), order('k', code, 'other', { code: 'X-1' })];
    for (const held of [inTwo('c1', 'c2'), inTwo('c2', 'c1')]) for (const cr_order of [held, [...held].reverse()]) for (const dryRun of [true, false]) {
      const w = world({ sources: [['order', 'cr_order']], rows: { cr_order } });
      expect((await run(w, [{ order: 'X-1' }], { dryRun })).results, JSON.stringify([cr_order, dryRun])).toEqual(refused(PER_COMPANY('X-1')));
      expect(w.createData).not.toHaveBeenCalled();
    }
    // The company the row names settles it, and a cell that gives no company raises no doubt.
    const named = world({ sources: [['order', 'cr_order']], rows: { cr_order: inTwo('c1', 'c2') } });
    expect((await run(named, [{ order: 'X-1', [CO]: 'Unit c2' }])).ok).toBe(1);
    const plain = world({ rows: { cr_order: inTwo('c2', 'c1') } });
    expect((await run(plain, [{ order: 'X-1' }])).ok).toBe(1);
    expect([linked(named), linked(plain)]).toEqual([['k'], ['k']]);
  });

  it('one record that holds the number in both fields is one record', async () => {
    const w = world({ sources: [['order', 'cr_order']], rows: { cr_order: [order('o1', 'c1', 'X-1', { code: 'X-1' })] } });
    expect((await run(w, [{ order: 'X-1' }], { dryRun: true })).ok).toBe(1);
    expect((await run(w, [{ order: 'X-1' }])).ok).toBe(1);
    expect(linked(w)).toEqual(['o1']);
  });

  it('a cell of several numbers takes each from the row\'s company, and refuses one it does not hold', async () => {
    const w = world({ rows: { cr_order: [order('o1', 'c1', 'X-1'), order('o2', 'c2', 'X-1'), order('p1', 'c1', 'X-2'), order('p2', 'c2', 'X-3')] } });
    const done = await run(w, [{ orders: 'X-1;X-2' }, { orders: 'X-1;X-3' }]);
    expect(w.createData.mock.calls.map(([a]) => a.data.orders)).toEqual([['o1', 'p1']]);
    expect(done.results[1]).toMatchObject({ ok: false, code: 'reference_not_found', error: PER_COMPANY('X-3', 'Orders') }); // adr0112-ok: D6 field-level code, not the error catalog
    // No record takes its company from such a cell, so nothing is asked with one.
    const asked = w.owningCompaniesOf.mock.calls.flatMap(([a]) => a.records);
    expect(asked.filter((r) => r.orders !== undefined && !Array.isArray(r.orders))).toEqual([]);
    expect(w.findData.mock.calls.some(([a]) => 'sum' in a.query.where)).toBe(false);
  });

  it('a row that updates a record: the one the record is in, also where the row names another', async () => {
    const rows = { cr_payment: [{ id: 'p2', no: 'N-1', [CO]: 'c2' }] };
    const w = world({ rows });
    const done = await run(w, [{ no: 'N-1', order: 'X-1' }, { no: 'N-2', order: 'X-1' }], upsert(['no']));
    expect(done.results.map((r) => r.action)).toEqual(['updated', 'created']);
    expect(w.updateData.mock.calls[0]![0].data.order).toBe('o2');
    expect(linked(w)).toEqual(['o1']);
    expect(w.findData.mock.calls.filter(([a]) => a.object === 'cr_payment' && a.query.where.no === 'N-1')).toHaveLength(1);
    const named = world({ rows });
    await run(named, [{ no: 'N-1', order: 'X-1', [CO]: 'Unit c1' }], upsert(['no']));
    expect(named.updateData.mock.calls[0]![0].data.order).toBe('o2');
  });

  it('a stored record whose company the read does not say is refused', async () => {
    const w = world({ rows: { cr_payment: [{ id: 'p2', no: 'N-1' }] } });
    expect((await run(w, [{ no: 'N-1', order: 'X-1' }], upsert(['no']))).results).toEqual(refused(PER_COMPANY('X-1')));
    expect(w.updateData).not.toHaveBeenCalled();
  });

  it('a key that holds the number, and one that is unique inside a company too, take the company of a new record', async () => {
    const rows = { cr_payment: [{ id: 'p1', no: 'N-1', ref: 'R-1', order: 'o1', [CO]: 'c1' }, { id: 'p2', no: 'N-2', ref: 'R-1', order: 'o2', [CO]: 'c2' }] };
    for (const key of [['order'], ['ref']]) {
      const w = world({ rows, person: 'c2' });
      const done = await run(w, [{ no: 'N-9', ref: 'R-1', order: 'X-1' }], upsert(key));
      expect(done.results, key[0]).toEqual([expect.objectContaining({ ok: true, action: 'updated', id: 'p2' })]);
    }
  });

  it('⛔ a key that is unique inside a company does not make a doubtful number certain', async () => {
    const w = world({ sources: [['order', 'cr_order']], rows: { cr_payment: [{ id: 'p1', ref: 'R-1', [CO]: 'c1' }] } });
    expect((await run(w, [{ ref: 'R-1', order: 'X-1' }], upsert(['ref']))).results).toEqual(refused(PER_COMPANY('X-1')));
    expect(w.updateData).not.toHaveBeenCalled();
  });

  it('two rows of one file with the same number as their key write nothing', async () => {
    const w = world();
    const done = await run(w, [{ no: 'N-1', order: 'X-1' }, { no: 'N-2', order: 'X-1' }, { no: 'N-3', order: 'X-1', [CO]: 'Unit c2' }], upsert(['order']));
    expect(done.results.map((r) => r.code)).toEqual(['DUPLICATE_MATCH_KEY', 'DUPLICATE_MATCH_KEY', undefined]);
  });

  it('a number of an earlier row of the file, whose company that row gives', async () => {
    const w = world({ sources: [['doc', 'cr_doc']], rows: { cr_doc: [{ id: 'd2', title: 'Two', [CO]: 'c2' }] } });
    const done = await run(w, [
      { ref: 'S-1', doc: 'Two' }, { ref: 'S-1' }, { ref: 'S-2', before: 'S-1' }, { ref: 'S-3', before: 'S-1', doc: 'Two' }, { ref: 'S-4', before: 'S-9' },
    ]);
    expect(done.results.map((r) => r.code)).toEqual([undefined, undefined, undefined, undefined, 'reference_not_found']);
    expect(w.createData.mock.calls.map(([a]) => a.data.before)).toEqual([undefined, undefined, 'new2', 'new1']);
  });

  it('a row whose other reference is an earlier row of the file has its company only then', async () => {
    const w = world({ sources: [['before', 'cr_payment']] });
    const done = await run(w, [{ no: 'N-1', [CO]: 'Unit c2' }, { no: 'N-2', before: 'N-1', order: 'X-1' }]);
    expect(done.results.map((r) => r.error)).toEqual([undefined, undefined]);
    expect(linked(w)).toEqual([undefined, 'o2']);
  });

  it('a number that an earlier row of the file gave a stored record, or a new one that was written in a batch', async () => {
    const w = world({ rows: { cr_payment: [{ id: 'p1', no: 'N-1', [CO]: 'c1' }] } });
    w.updateData.mockImplementation(async ({ id, data }: any) => Object.assign(w.stored.cr_payment!.find((r) => r.id === id)!, data));
    expect((await run(w, [{ no: 'N-1', ref: 'S-1' }, { no: 'N-2', before: 'S-1' }], upsert(['no']))).ok).toBe(2);
    expect(w.createData.mock.calls.map(([a]) => a.data.before)).toEqual(['p1']);

    const batched = world();
    batched.p.createManyData = async ({ object, records }) => ({ records: await Promise.all(records.map((data) => batched.createData({ object, data }))) });
    const rows = Array.from({ length: 200 }, (_, i): Row => ({ ref: `S-${i}` }));
    expect((await run(batched, [...rows, { no: 'last', before: 'S-1' }])).ok).toBe(201);
    expect(batched.createData.mock.calls.at(-1)![0].data.before).toBe(batched.stored.cr_payment![1]!.id);
  });
});

describe('[#47053] what is not certain is refused, and nothing is written', () => {
  const nothing = async (w: ReturnType<typeof world>, row: Row, error: string, more: Partial<RunImportOptions> = {}) => {
    for (const dryRun of [true, false]) expect((await run(w, [row], { ...more, dryRun })).results).toEqual(refused(error));
    expect(w.createData).not.toHaveBeenCalled();
  };

  it('a company that cannot be told: a host that does not say, a derivation that refuses, no company', async () => {
    await nothing(world({ more: { owningCompaniesOf: undefined } }), { order: 'X-1' }, PER_COMPANY('X-1'));
    await nothing(world({ refuses: () => true }), { order: 'X-1' }, PER_COMPANY('X-1'));
    await nothing(world({ person: null }), { order: 'X-1' }, PER_COMPANY('X-1'));
  });

  it('a company that does not hold the number, though the caller reads another that does', async () => {
    await nothing(world({ person: 'c3' }), { order: 'X-1' }, PER_COMPANY('X-1'));
  });

  it('⛔ holders the caller does not read: the words of a number that nobody has', async () => {
    await nothing(world({ hidden: ['o1', 'o2'] }), { order: 'X-1' }, PLAIN('X-1'));
    await nothing(world(), { order: 'X-9' }, PLAIN('X-9'));
    // One of them is not read: the sentence speaks of the one that is, and is the same whether the other exists or not.
    await nothing(world({ hidden: ['o1'] }), { order: 'X-1' }, PER_COMPANY('X-1'));
    await nothing(world({ rows: { cr_order: [order('o2', 'c2', 'X-1')] } }), { order: 'X-1' }, PER_COMPANY('X-1'));
  });

  it('another reference of the row that failed may be the one that says the company', async () => {
    const w = world({ sources: [['doc', 'cr_doc']] });
    const done = await run(w, [{ order: 'X-1', doc: 'Nowhere' }]);
    expect(done.results[0]).toMatchObject({ ok: false, code: 'reference_not_found' });
    expect(w.owningCompaniesOf).not.toHaveBeenCalled();
    expect(w.createData).not.toHaveBeenCalled();
  });

  it('each cell of a row says its own: a number that nobody has is not one of each company\'s', async () => {
    const w = world({ person: 'c3' });
    expect((await run(w, [{ order: 'X-9', second: 'X-1' }])).results).toEqual(refused(PLAIN('X-9')));
    expect((await run(w, [{ order: 'X-1', second: 'X-9' }])).results).toEqual(refused(PER_COMPANY('X-1')));
  });

  it('a holder outside the scope of the cell', async () => {
    const w = world({ rows: {
      cr_account: [{ id: 'a1', name: 'Acme', [CO]: 'c1' }, { id: 'a2', name: 'Globex', [CO]: 'c1' }],
      cr_order: [order('o1', 'c1', 'X-1', { account: 'a1' })],
    } });
    const done = await run(w, [{ account: 'Acme', of: 'X-1' }, { account: 'Globex', of: 'X-1' }, { no: 'X-1', by: 'X-2' }]);
    expect(done.results.map((r) => r.ok)).toEqual([true, false, false]);
    expect(done.results[1]!.code).toMatch(/^reference_/);
  });

  it('a holder whose company the caller is not told', async () => {
    await nothing(world({ rows: { cr_order: [order('o1', undefined, 'X-1')] } }), { order: 'X-1' }, PER_COMPANY('X-1'));
  });

  it('more holders than one read answers', async () => {
    const many = Array.from({ length: 500 }, (_, i) => order(`m${i}`, `c${i}`, 'X-1'));
    await nothing(world({ rows: { cr_order: many } }), { order: 'X-1' }, PER_COMPANY('X-1'));
    expect((await run(world({ rows: { cr_order: many.slice(0, 499) } }), [{ order: 'X-1' }])).ok).toBe(1);
    // Nor does the one holder of a second field say which record the full read left out.
    await nothing(world({ rows: { cr_order: [...many, order('k', 'c1', 'other', { code: 'X-1' })] } }), { order: 'X-1' }, PER_COMPANY('X-1'));
  });

  it('two holders in the one company are ambiguous, as for any name', async () => {
    const w = world({ rows: { cr_order: [order('o1', 'c1', 'X-1'), order('o3', 'c1', 'X-1')] } });
    expect((await run(w, [{ order: 'X-1' }])).results[0]).toMatchObject({ ok: false, code: 'reference_ambiguous' });
  });

  it('a wider name still wins, and one that finds two records is told apart by company only where it is such a number', async () => {
    const w = world({ rows: {
      cr_order: [order('o1', 'c1', 'X-1'), order('t', 'c2', 'other', { title: 'X-1' }), order('u1', 'c1', 'a', { title: 'Twice' }), order('u2', 'c2', 'b', { title: 'Twice' })],
      cr_account: [{ id: 'a1', name: 'Acme', [CO]: 'c1' }, { id: 'a2', name: 'Acme', [CO]: 'c2' }],
    } });
    const done = await run(w, [{ order: 'X-1' }, { order: 'Twice' }, { account: 'Acme' }, { account: 'Acme', [CO]: 'Unit c2' }]);
    expect(done.results.map((r) => r.code)).toEqual([undefined, 'reference_ambiguous', undefined, undefined]);
    expect(w.createData.mock.calls.map(([a]) => a.data.order ?? a.data.account)).toEqual(['t', 'a1', 'a2']);
  });
});

describe('[#47053] an organization with fewer than two companies', () => {
  const link = async (w: ReturnType<typeof world>, more: Partial<RunImportOptions> = {}) => {
    const done = await run(w, [{ order: 'X-1' }], more);
    return done.ok === 1 ? linked(w)[0] : done.results[0]!.error;
  };
  const rows = (units: Row[], orders: Row[]) => ({ rows: { sys_business_unit: units, cr_order: orders } });

  it('links the one record that holds the number, whatever its mark and whatever the row\'s company', async () => {
    expect(await link(world({ ...rows([], [order('o1', null, 'X-1')]), person: null }))).toBe('o1');
    expect(await link(world({ ...rows([unit('c1')], [order('o1', null, 'X-1')]) }))).toBe('o1');
    expect(await link(world({ ...rows([unit('c1')], [order('o1', 'c1', 'X-1')]), person: null }))).toBe('o1');
    expect(await link(world({ ...rows([unit('c1')], [order('o1', 'c1', 'X-1', { code: 'X-1' })]), person: null }))).toBe('o1');
  });

  it('two records, two companies, another organization, or a list of units that cannot be read: refused', async () => {
    expect(await link(world({ ...rows([unit('c1')], [order('o1', 'c1', 'X-1'), order('o2', 'gone', 'X-1')]), person: null }))).toBe(PER_COMPANY('X-1'));
    expect(await link(world({ ...rows([unit('c1')], [order('o1', 'c1', 'X-1'), order('k', 'gone', 'other', { code: 'X-1' })]), person: null }))).toBe(PER_COMPANY('X-1'));
    expect(await link(world({ ...rows([unit('c1'), unit('c2')], [order('o1', 'c1', 'X-1')]), person: null }))).toBe(PER_COMPANY('X-1'));
    expect(await link(world({ ...rows([], [order('o1', null, 'X-1', { organization_id: 'elsewhere' })]), person: 'c1' }))).toBe(PER_COMPANY('X-1'));
    const w = world({ ...rows([], [order('o1', null, 'X-1')]), person: 'c1' });
    const read = w.findData.getMockImplementation()!;
    w.findData.mockImplementation(async (a: any) => { if (a.object === 'sys_business_unit') throw new Error('gone'); return read(a); });
    expect(await link(w)).toBe(PER_COMPANY('X-1'));
  });

  it('where nothing says the organization: refused', async () => {
    const bare = world({ ...rows([], [{ id: 'o1', title: 't', ref: 'X-1', [CO]: null }]), person: 'c1' });
    expect(await link(bare, { context: {} })).toBe(PER_COMPANY('X-1'));
  });
});

describe('[#47053] how often an import asks', () => {
  const N = 1000;
  it('the companies of 1,000 rows, 200 at a time, and each number once, however many companies hold it', async () => {
    const units = Array.from({ length: 100 }, (_, i) => unit(`c${i}`));
    const w = world({ rows: { sys_business_unit: units, cr_order: units.map(({ id }) => order(`o-${id}`, id, 'X-1')) } });
    const done = await run(w, Array.from({ length: N }, () => ({ order: 'X-1' })), { dryRun: true });
    expect(done.ok).toBe(N);
    // And once more whether another company can come through the cell at all.
    expect(w.owningCompaniesOf).toHaveBeenCalledTimes(N / 200 + 1);
    expect(w.findData.mock.calls.filter(([a]) => a.query.where.ref === 'X-1')).toHaveLength(1);
  });

  it('nothing for a file with no such cell filled, nor for a number that nobody holds', async () => {
    const w = world();
    await run(w, Array.from({ length: N }, (_, i) => ({ no: `N-${i}`, order: '' })), { dryRun: true });
    await run(w, Array.from({ length: N }, () => ({ order: 'X-9' })), { dryRun: true });
    expect(w.owningCompaniesOf).not.toHaveBeenCalled();
    expect(w.findData.mock.calls.filter(([a]) => a.query.where.ref !== undefined)).toHaveLength(1);
  });
});

describe('[#47053] a document and its lines', () => {
  const lineMeta = new Map<string, ExportFieldMeta>([
    ['invoice', { name: 'invoice', type: 'master_detail', label: 'Invoice', reference: 'cr_payment' }],
    ['item', { name: 'item', type: 'lookup', label: 'Item', reference: 'cr_order' }],
    [CO, { name: CO, type: 'lookup', label: 'Company', reference: 'sys_business_unit' }],
  ]);
  const documents = (w: ReturnType<typeof world>, rows: Row[], lines: Row[], declaration: Row = {}, matchFields = ['no']) => {
    const stored = w.p.getMetaItem!;
    w.p.getMetaItem = vi.fn(async (a: any) => (a.name === 'cr_line' ? { item: { name: 'cr_line', fields: { invoice: { type: 'master_detail' } }, ...declaration } } : stored(a))) as any;
    return runDocumentImport({
      p: w.p, context: { tenantId: 'org' }, objectName: 'cr_payment', metaMap, writeMode: 'upsert', matchFields, dryRun: true,
      runAutomations: false, trimWhitespace: true, createMissingOptions: false, skipBlankMatchKey: false, rows,
      filled: rows.map(() => true), documentLabel: 'Payment', unit: async (ctx: any, write: (c: any) => Promise<unknown>) => write(ctx),
      lines: { objectName: 'cr_line', metaMap: lineMeta, relationshipField: 'invoice', rows: lines, filled: lines.map((l) => Object.keys(l).length > 0), requiredFields: new Set() },
    } as unknown as Parameters<typeof runDocumentImport>[0]);
  };
  const says = (done: Awaited<ReturnType<typeof documents>>) => done.results.map((r) => r.error);

  it('a line is of the company it names, else of its document\'s, stored or new', async () => {
    const only2 = { cr_order: [order('o2', 'c2', 'X-1'), order('o3', 'c1', 'X-3')] };
    const fresh = world({ rows: only2 });
    expect(says(await documents(fresh, [{ no: 'N-1', [CO]: 'Unit c2' }], [{ item: 'X-1' }]))).toEqual([undefined]);
    expect(says(await documents(world({ rows: only2 }), [{ no: 'N-1' }], [{ item: 'X-1' }]))).toEqual([PER_COMPANY('X-1', 'Item')]);
    expect(says(await documents(world({ rows: only2 }), [{ no: 'N-1', [CO]: 'Unit c2' }], [{ item: 'X-3', [CO]: 'Unit c1' }]))).toEqual([undefined]);
    const stored = world({ sources: [['invoice', 'cr_payment']], rows: { ...only2, cr_payment: [{ id: 'p2', no: 'N-1', [CO]: 'c2' }] } });
    expect(says(await documents(stored, [{ no: 'N-1' }], [{ item: 'X-1' }]))).toEqual([undefined]);
  });

  it('a line that declares sources of its own: only where its own answer and its document\'s are one', async () => {
    const declared = { owningCompany: { inheritFrom: ['item'] } };
    expect(says(await documents(world(), [{ no: 'N-1' }], [{ item: 'X-1' }], declared))).toEqual([undefined]);
    expect(says(await documents(world(), [{ no: 'N-1', [CO]: 'Unit c2' }], [{ item: 'X-1' }], declared))).toEqual([PER_COMPANY('X-1', 'Item')]);
  });

  it('the document\'s own number is of its company: the stored one of a document that is there', async () => {
    const stored = world({ rows: { cr_order: [order('o2', 'c2', 'X-1'), order('o1', 'c1', 'Y-1')], cr_payment: [{ id: 'p2', no: 'N-1', [CO]: 'c2' }] } });
    expect(says(await documents(stored, [{ no: 'N-1', order: 'X-1' }], [{}]))).toEqual([undefined]);
    expect(stored.findData.mock.calls.filter(([a]) => a.object === 'cr_payment')).toHaveLength(1);
    expect(says(await documents(stored, [{ no: 'N-1', order: 'Y-1' }], [{}]))).toEqual([PER_COMPANY('Y-1')]);
  });

  it('rows of one document name one record by two numbers, also where that is the key', async () => {
    const same = () => world({ rows: { cr_order: [order('o1', 'c1', 'X-1', { code: 'K-1' }), order('o2', 'c2', 'X-1', { code: 'K-1' })] } });
    for (const key of [['no'], ['order']]) {
      const done = await documents(same(), [{ no: 'N-1', order: 'X-1' }, { no: 'N-1', order: 'K-1' }], [{}, {}], {}, key);
      expect([says(done), done.documents.total], key[0]).toEqual([[undefined, undefined], 1]);
    }
  });

  it('a key that two companies have is two documents, each with the number of its own', async () => {
    const done = await documents(world(), [{ ref: 'R-1', order: 'X-1', [CO]: 'Unit c1' }, { ref: 'R-1', order: 'X-1', [CO]: 'Unit c2' }], [{}, {}], {}, ['ref']);
    expect([says(done), done.documents.total]).toEqual([[undefined, undefined], 2]);
  });

  it('a document that is refused has no company, so a number in its lines is not looked up in the person\'s', async () => {
    const w = world();
    const done = await documents(w, [{ no: 'N-1', [CO]: 'Nowhere' }, { no: 'N-1' }], [{}, { item: 'X-1' }]);
    expect(done.results.map((r) => r.ok)).toEqual([false, false]);
    expect(w.owningCompaniesOf).not.toHaveBeenCalled();
  });
});
