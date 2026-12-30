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
  // One that shows its order by another field than the title.
  ['shown', { name: 'shown', type: 'lookup', label: 'Shown', reference: 'cr_order', displayField: 'account' }],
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
  const matches = (r: Row, where: Row): boolean => Object.entries(where).every(([f, v]: [string, any]) => (f === '$or' ? v.some((one: Row) => matches(r, one)) : v !== null && typeof v === 'object'
        ? ('$in' in v ? v.$in.includes(r[f]) : '$ne' in v ? r[f] !== v.$ne : true) : (r[f] ?? null) === v));
  const findData = vi.fn(async ({ object, query, context }: any) => (stored[object] ?? [])
    .filter((r) => (context?.isSystem || !hidden.includes(r.id)) && matches(r, query?.where ?? {}))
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
/** One refused row. Its first cell error carries `perCompany` with the sentence of a number each company can have, and with no other (#47075). */
const refused = (error: string, field = 'order') => [expect.objectContaining({
  ok: false, code: 'reference_not_found', error, // adr0112-ok: D6 field-level code, not the error catalog
  errors: expect.arrayContaining([{ field, code: 'reference_not_found', message: error, ...(error.includes('each company') ? { perCompany: true } : {}) }]), // adr0112-ok: D6 field-level code, not the error catalog
})];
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

describe('[#47053] a wider name wins in the row\'s own turn, over a number the value was before', () => {
  /** `s` holds N-1 as its number; the file brings a record whose title it is. */
  const S = { id: 's', no: 'S', ref: 'N-1', [CO]: 'c1' };
  const FILE = [{ no: 'N-0', before: 'N-1' }, { no: 'N-1' }, { no: 'N-2', before: 'N-1' }, { no: 'N-3', before: 'N-1' }];
  const before = ({ createData }: ReturnType<typeof world>) => createData.mock.calls.map(([a]) => a.data.before);
  /** Creates go in batches; `sizes` says of how many rows each. */
  const batched = (w: ReturnType<typeof world>) => {
    const sizes: number[] = [];
    w.p.createManyData = async ({ object, records }) => {
      sizes.push(records.length);
      return { records: await Promise.all(records.map((data) => w.createData({ object, data }))) };
    };
    return Object.assign(w, { sizes });
  };
  const idOf = (w: ReturnType<typeof world>, no: string) => w.stored.cr_payment!.find((r) => r.no === no)!.id;

  it('a row that names an earlier row of its file by its title, written one by one or held back for a batch', async () => {
    for (const w of [world({ rows: { cr_payment: [S] } }), batched(world({ rows: { cr_payment: [S] } }))]) {
      expect((await run(w, FILE)).ok).toBe(4);
      expect(before(w)).toEqual(['s', undefined, idOf(w, 'N-1'), idOf(w, 'N-1')]);
      if ('sizes' in w) expect(w.sizes).toEqual([2, 2]);
    }
  });

  it('a dry run writes no such row, so it finds the number', async () => {
    const asked: Row[] = [];
    const w = world({ rows: { cr_payment: [S] }, more: { validateData: async ({ data }: any) => { asked.push(...data); return { results: data.map(() => ({ valid: true, errors: [], warnings: [] })) } as any; } } });
    expect((await run(w, FILE, { dryRun: true })).ok).toBe(4);
    expect(asked.map((r) => r.before)).toEqual(['s', undefined, 's', 's']);
  });

  it('the title that an update gave a stored record, and that of a record of another object a hook wrote', async () => {
    const w = world({ rows: { cr_payment: [S, { id: 'p1', no: 'old', ref: 'R-1', [CO]: 'c1' }] } });
    w.updateData.mockImplementation(async ({ id, data }: any) => Object.assign(w.stored.cr_payment!.find((r) => r.id === id)!, data));
    expect((await run(w, [{ ref: 'R-1', no: 'N-1' }, { ref: 'R-2', before: 'N-1' }], upsert(['ref']))).ok).toBe(2);
    expect(before(w)).toEqual(['p1']);

    const hooked = world();
    const create = hooked.createData.getMockImplementation()!;
    hooked.createData.mockImplementation(async (a: any) => { if (a.data.no === 'N-1') hooked.stored.cr_order!.push(order('h', 'c2', 'other', { title: 'X-1' })); return create(a); });
    expect((await run(hooked, [{ no: 'N-1', order: 'X-1' }, { no: 'N-2', order: 'X-1' }])).ok).toBe(2);
    expect(linked(hooked)).toEqual(['o1', 'h']);
    // The one read for all names is refused: they are asked one by one.
    const read = hooked.findData.getMockImplementation()!;
    const refusing = async (a: any) => { if (a.query.where.$or) throw new Error('a field of them cannot be read'); return read(a); };
    hooked.stored.cr_order!.pop();
    hooked.findData.mockImplementation(refusing);
    hooked.createData.mockClear();
    await run(hooked, [{ no: 'N-1', order: 'X-1' }, { no: 'N-2', order: 'X-1' }]);
    expect(linked(hooked)).toEqual(['o1', 'h']);
  });

  it('a cell that shows its record by a field of its own is asked by it, also where another cell found the value as a number', async () => {
    const w = world({ rows: { cr_order: [order('o1', 'c1', 'X-1'), order('o9', 'c2', 'other', { account: 'X-1' })] } });
    expect((await run(w, [{ order: 'X-1', shown: 'X-1' }])).ok).toBe(1);
    expect(w.createData.mock.calls.map(([a]) => [a.data.order, a.data.shown])).toEqual([['o1', 'o9']]);
  });

  it('two records of that title by now are ambiguous, as for any name', async () => {
    const w = world({ rows: { cr_payment: [S] } });
    expect((await run(w, [{ no: 'N-1' }, { no: 'N-1' }, { no: 'N-2', before: 'N-1' }])).results[2]).toMatchObject({ ok: false, code: 'reference_ambiguous' });
  });

  it('that record then says the company of the row, for its other numbers and for its key', async () => {
    const sources: World['sources'] = [['before', 'cr_payment']];
    const w = batched(world({ sources, rows: { cr_payment: [S] } }));
    const done = await run(w, [{ no: 'N-1', [CO]: 'Unit c2' }, { no: 'N-2', before: 'N-1', order: 'X-1' }]);
    expect(done.results.map((r) => r.error)).toEqual([undefined, undefined]);
    expect(linked(w)).toEqual([undefined, 'o2']);

    const keyed = world({ sources, rows: { cr_payment: [S, { id: 'k1', no: 'K1', ref: 'R-1', [CO]: 'c1' }, { id: 'k2', no: 'K2', ref: 'R-1', [CO]: 'c2' }] } });
    const upserted = await run(keyed, [{ ref: 'R-0', no: 'N-1', [CO]: 'Unit c2' }, { ref: 'R-1', before: 'N-1' }], upsert(['ref']));
    expect(upserted.results.map((r) => r.id)).toEqual(['new1', 'k2']);
  });

  it('and is a part of its key: rows that shared one only while it was a number are told apart', async () => {
    const w = world({ rows: { cr_payment: [S] } });
    const done = await run(w, [{ no: 'N-1' }, { no: 'N-2', before: 'N-1' }, { no: 'N-3', before: 's' }], { ...upsert(['before']), blankKeyFields: ['before'] });
    expect(done.results.map((r) => r.code ?? r.action)).toEqual(['created', 'created', 'created']);
    expect(before(w)).toEqual([undefined, 'new1', 's']);
    const codes = async (rows: Row[], key: string) => (await run(world({ sources: [['before', 'cr_payment']], rows: { cr_payment: [S] } }), rows, upsert([key]))).results.map((r) => r.code ?? r.action);
    const TWICE = 'DUPLICATE_MATCH_KEY';
    // The others that share the key still do, and so do two rows whose key is another cell.
    expect(await codes([{ no: 'N-1' }, { before: 'N-1' }, { before: 's' }, { before: 's' }], 'before')).toEqual(['created', 'created', TWICE, TWICE]);
    expect(await codes([{ no: 'N-1' }, { no: 'N-2', before: 'N-1' }, { no: 'N-2', before: 'N-1' }], 'no')).toEqual(['created', TWICE, TWICE]);
    // A key that is unique inside a company has the company as a part of it.
    expect(await codes([{ ref: 'R-0', no: 'N-1', [CO]: 'Unit c2' }, { ref: 'R-1', before: 'N-1' }, { ref: 'R-1', [CO]: 'Unit c1' }], 'ref')).toEqual(['created', 'created', 'created']);
  });
});

describe('[#47053] what is read before a row\'s turn answers no row once the import has written', () => {
  /** The key of these files is `doc`, a lookup of its own that is no part of what is asked here. */
  const DOCS = ['1', '2', '3', '4'].map((n): Row => ({ id: `d${n}`, title: `D${n}`, [CO]: 'c1' }));
  const filled = (cr_payment: Row[], more: World = {}, batched = false) => {
    const w = world({ ...more, rows: { cr_payment: cr_payment.map((r) => ({ [CO]: 'c1', ...r })), cr_doc: DOCS.map((r) => ({ ...r })), ...more.rows } });
    w.updateData.mockImplementation(async ({ id, data }: any) => Object.assign(w.stored.cr_payment!.find((r) => r.id === id)!, data));
    if (batched) w.p.createManyData = async ({ object, records }) => ({ records: await Promise.all(records.map((data) => w.createData({ object, data }))) });
    return w;
  };
  /** A hook of the app: `does` its writes when the record with this title is created. */
  const hooked = (w: ReturnType<typeof world>, no: string, does: () => void) => {
    const create = w.createData.getMockImplementation()!;
    w.createData.mockImplementation(async (a: any) => { if (a.data.no === no) does(); return create(a); });
    return w;
  };
  /**
   * Per row its code, or what its cell `field` holds. The file is imported twice, alone and
   * below a row that names a record by its number: with that one all its rows are read ahead.
   */
  const answers = async (make: () => ReturnType<typeof world>, rows: Row[], { field = 'before', first = { doc: 'D4', no: 'first', order: 'X-1' }, ...more }: Partial<RunImportOptions> & { field?: string; first?: Row } = {}) => {
    const says = [];
    for (const file of [rows, [first, ...rows]]) {
      const w = make();
      const asked: Row[] = [];
      if (more.dryRun) w.p.validateData = async ({ data }: any) => { asked.push(...[data].flat()); return { results: [data].flat().map(() => ({ valid: true, errors: [], warnings: [] })) } as any; };
      const done = await run(w, file.map((r, n) => ({ ...r, memo: n })), { metaMap: new Map(metaMap).set('memo', { name: 'memo', type: 'number' }), ...more });
      const wrote = more.dryRun ? asked : [...w.createData.mock.calls, ...w.updateData.mock.calls].map(([a]) => a.data);
      says.push(done.results.map((r, n) => (r.ok ? String(wrote.find((d) => d.memo === n)?.[field] ?? r.action).replace(/^new\d+$/, 'one of the file') : r.code)).slice(file.length - rows.length));
    }
    expect(says[1], 'read ahead').toEqual(says[0]);
    return says[0];
  };
  const EVERY = [true, false].flatMap((batched) => [true, false].map((dryRun) => ({ batched, dryRun })));

  // Each of these files has no cell that needs a number, so this is what an import without such numbers answers.
  it('a second record of that title: ambiguous once it is written, the stored one while it waits for its batch or in a dry run', async () => {
    // A title that two records may have: were it unique, as elsewhere here, the second record could not be written, and the dry run says so.
    const { cr_payment } = DECLARATIONS;
    const items: typeof DECLARATIONS = { ...DECLARATIONS, cr_payment: { ...cr_payment, fields: { ...cr_payment!.fields, no: TEXT } } };
    const getMetaItem: ImportProtocolLike['getMetaItem'] = async ({ name }) => ({ type: 'object', name, item: { name, ...items[name] } });
    for (const { batched, dryRun } of EVERY) for (const mode of [{}, upsert(['doc'])]) {
      expect(await answers(() => filled([{ id: 's1', no: 'T' }], { more: { getMetaItem } }, batched), [{ no: 'T', doc: 'D1' }, { no: 'r2', doc: 'D2', before: 'T' }], { dryRun, ...mode }), JSON.stringify({ batched, dryRun, mode }))
        .toEqual(['created', batched || dryRun ? 's1' : 'reference_ambiguous']);
    }
  });

  it('a title that one update takes from a stored record and the next gives to another: the one that has it in the row\'s turn', async () => {
    for (const { batched, dryRun } of EVERY) {
      expect(await answers(() => filled([{ id: 's1', no: 'T', doc: 'd1' }, { id: 's2', no: 'U', doc: 'd2' }], {}, batched),
        [{ doc: 'D1', no: 'X' }, { doc: 'D2', no: 'T' }, { doc: 'D3', no: 'r3', before: 'T' }], { dryRun, ...upsert(['doc']) }), JSON.stringify({ batched, dryRun }))
        .toEqual(['updated', 'updated', dryRun ? 's1' : 's2']);
    }
  });

  it('a title that no record has any more is not found, and one of two that one has is', async () => {
    for (const { batched, dryRun } of EVERY) for (const [more, ahead, after] of [[[], 's1', 'reference_not_found'], [[{ id: 's2', no: 'T' }], 'reference_ambiguous', 's2']] as Array<[Row[], string, string]>) {
      expect(await answers(() => filled([{ id: 's1', doc: 'd1', no: 'T' }, ...more], {}, batched), [{ doc: 'D1', no: 'X' }, { doc: 'D2', no: 'r2', before: 'T' }], { dryRun, ...upsert(['doc']) }), JSON.stringify({ batched, dryRun, more }))
        .toEqual(['updated', dryRun ? ahead : after]);
    }
  });

  it('a record that is held back is not written for a title that a written one has', async () => {
    const make = () => filled([{ id: 's1', no: 'S', doc: 'd1' }], {}, true);
    expect(await answers(make, [{ doc: 'D1', no: 'T' }, { doc: 'D2', no: 'T' }, { doc: 'D3', no: 'r3', before: 'T' }], upsert(['doc']))).toEqual(['updated', 'created', 's1']);
    // Nor for one that nobody has and only a later row names: the row before that one starts the reading ahead.
    for (const early of [[], [{ before: 'nobody' }]]) {
      const w = filled([{ id: 's1', no: 'T' }], {}, true);
      const done = await run(w, [...early, { no: 'T' }, { order: 'X-1' }, { no: 'r1', before: 'T' }, { no: 'r2', before: 'nobody' }]);
      expect(done.results.slice(early.length).map((r) => r.code ?? r.action)).toEqual(['created', 'created', 'created', 'reference_not_found']);
      expect(w.createData.mock.calls.at(-1)![0].data.before).toBe('s1');
    }
  });

  it('what a name answered a row in its turn is kept for the later ones, two records too, whatever field its cell shows', async () => {
    const make = () => filled([], { rows: { cr_order: [order('o1', 'c1', 'X-1'), order('u1', 'c1', 'a', { title: 'V' }), order('u2', 'c1', 'b', { title: 'V' }), order('k', 'c1', 'c', { account: 'V' })] } }, true);
    expect(await answers(make, [{ order: 'V' }, { shown: 'V' }], { field: 'order' })).toEqual(['reference_ambiguous', 'reference_ambiguous']);
    expect(await answers(make, [{ no: 'r1', shown: 'V' }, { order: 'V' }], { field: 'order' })).toEqual(['created', 'k']);
  });

  // Here a row needs the number: without such numbers it is not found.
  it('a number that a record has no more is not found, and what another cell shows its record by is no name for this one', async () => {
    const make = () => filled([{ id: 's1', doc: 'd1', no: 'S', ref: 'T' }]);
    expect(await answers(make, [{ doc: 'D1', ref: 'X' }, { doc: 'D2', no: 'r2', before: 'T' }], upsert(['doc']))).toEqual(['updated', 'reference_not_found']);
    const two = () => filled([], { rows: { cr_order: [order('o1', 'c1', 'X-1'), order('k', 'c1', 'c', { account: 'X-1' })] } }, true);
    expect(await answers(two, [{ order: 'X-1' }, { no: 'r2', shown: 'X-1' }], { field: 'order' })).toEqual(['o1', 'created']);
  });

  it('a number that a company got by an earlier row, and one that a second company got: then it does not settle the company', async () => {
    const got = () => filled([{ id: 's2', no: 'S', ref: 'S-1', [CO]: 'c2' }]);
    expect(await answers(got, [{ no: 'r1', before: 'S-1' }, { no: 'r2', ref: 'S-1' }, { no: 'r3', before: 'S-1' }])).toEqual(['reference_not_found', 'created', 'one of the file']);
    const doubt = () => { const w = filled([], { sources: [['order', 'cr_order']], rows: { cr_order: [order('o1', 'c1', 'X-1'), order('o3', 'c1', 'X-2')] } }); return hooked(w, 'N-1', () => w.stored.cr_order!.push(order('o2', 'c2', 'X-1'))); };
    expect(await answers(doubt, [{ no: 'N-1' }, { no: 'N-2', order: 'X-1' }], { field: 'order', first: { no: 'first', order: 'X-2' } })).toEqual(['created', 'reference_not_found']);
  });

  it('a hook renames records of another object: the row links what has the name now, and is of its company', async () => {
    const rows = [{ no: 'N-0', order: 'X-1', doc: 'Deal' }, { no: 'N-1' }, { no: 'N-2', order: 'X-1', doc: 'Old' }, { no: 'N-3', order: 'X-1', doc: 'Other' }];
    const make = () => {
      const w = filled([], { sources: [['doc', 'cr_doc']], rows: { cr_doc: [...DOCS, { id: 'dx', title: 'Deal', [CO]: 'c1' }, { id: 'dy', title: 'Old', [CO]: 'c1' }, { id: 'dz', title: 'Other', [CO]: 'c1' }].map((r) => ({ ...r })) } });
      return hooked(w, 'N-1', () => { w.stored.cr_doc!.splice(-2, 2, { id: 'dz', title: 'Old', [CO]: 'c2' }, { id: 'dy', title: 'Other', [CO]: 'c1' }); });
    };
    expect(await answers(make, rows, { field: 'order' })).toEqual(['o1', 'created', 'o2', 'o1']);
    expect(await answers(make, rows, { field: 'doc' })).toEqual(['dx', 'created', 'dz', 'dy']);
  });

  it('a name that a write inside a row gave is found by the next row', async () => {
    const make = () => { const w = filled([], { person: 'c3' }, true); return hooked(w, 'N-1', () => w.stored.cr_order!.push(order('h', 'c2', 'other', { title: 'X-1' }))); };
    expect(await answers(make, [{ no: 'N-1' }, { order: 'X-1', before: 'nobody' }, { order: 'X-1' }], { field: 'order' })).toEqual(['created', 'reference_not_found', 'h']);
  });

  it('a key that names a record by its number is read before any write, the other cells of the row are not', async () => {
    const make = () => filled([{ id: 's1', no: 'T', order: 'o9' }], { rows: { cr_order: [order('o1', 'c1', 'X-1'), order('o9', 'c1', 'X-9'), order('o2', 'c1', 'X-2')] } });
    expect(await answers(make, [{ order: 'title o9', no: 'X' }, { order: 'X-1', no: 'r2', before: 'T' }], { ...upsert(['order']), first: { order: 'X-2' } })).toEqual(['updated', 'reference_not_found']);
    // The scope of a key cell is a number here, so only its row can ask within it.
    const scoped = () => {
      const w = filled([], { rows: { cr_account: [{ id: 'a1', name: 'Acme', [CO]: 'c1' }, { id: 'a2', name: 'Acme', [CO]: 'c2' }], cr_order: [order('o1', 'c1', 'X-1', { title: 'T', account: 'a1' }), order('o2', 'c1', 'X-2', { account: 'a1' }), order('o3', 'c1', 'X-3')] } });
      return hooked(w, 'N-1', () => { w.stored.cr_order![0]!.title = 'was T'; w.stored.cr_order![1]!.title = 'T'; });
    };
    expect(await answers(scoped, [{ no: 'N-1' }, { no: 'N-2', account: 'Acme', of: 'T' }], { ...upsert(['of']), blankKeyFields: ['of'], field: 'of', first: { of: 'o3' } })).toEqual(['created', 'o2']);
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

  it('a scope is why the cell missed: another company\'s record outside it does not make that a matter of companies', async () => {
    const rows = {
      cr_account: [{ id: 'a1', name: 'Acme', [CO]: 'c1' }],
      cr_order: [order('o2', 'c2', 'X-1', { account: 'a2' }), order('o3', 'c1', 'X-2', { account: 'a2' }), order('o4', 'c2', 'X-3', { account: 'a1' })],
    };
    const done = await run(world({ rows }), [{ account: 'Acme', of: 'X-1' }, { account: 'Acme', of: 'X-2' }, { account: 'Acme', of: 'X-3' }]);
    expect(done.results.map((r) => [r.code, r.error])).toEqual([
      ['reference_not_found', PLAIN('X-1', 'Of')], // adr0112-ok: D6 field-level code, not the error catalog
      ['reference_out_of_scope', 'Of: no record matches "X-2" (Account = "Acme")'],
      ['reference_not_found', PER_COMPANY('X-3', 'Of')], // adr0112-ok: D6 field-level code, not the error catalog
    ]);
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

  it('a number again after a write and not for each row; held-back rows of the target are written before', async () => {
    const batches: number[] = [];
    const world_ = () => {
      const w = world({ rows: { cr_payment: [{ id: 's', no: 'S', ref: 'S-1', [CO]: 'c1' }] } });
      w.p.createManyData = async ({ object, records }) => { batches.push(records.length); return { records: await Promise.all(records.map((data) => w.createData({ object, data }))) }; };
      return w;
    };
    const other = world_();
    await run(other, Array.from({ length: N }, () => ({ order: 'X-1' })));
    expect(batches.splice(0)).toEqual([200, 200, 200, 200, 200]);
    const asked = (w: ReturnType<typeof world>, value: string) => w.findData.mock.calls.map(([a]) => a.query.where).filter((where) => where.ref === value || where.$or);
    // The number itself once, then after each batch one read by the names the target declares.
    expect(asked(other, 'X-1')).toEqual([{ ref: 'X-1' }, ...Array.from({ length: 4 }, () => ({ $or: [{ id: 'X-1' }, { title: 'X-1' }] }))]);

    const own = world_();
    await run(own, Array.from({ length: 20 }, () => ({ before: 'S-1' })));
    expect(batches).toEqual(Array.from({ length: 20 }, () => 1));
    expect(asked(own, 'S-1')).toHaveLength(1 + 19);
  });

  it('no row is read ahead twice, also where every row is written alone', async () => {
    const reads = async (n: number) => {
      const w = world();
      expect((await run(w, Array.from({ length: n }, (_, i) => ({ no: `N-${i}`, order: 'X-1', ...(i ? { before: `N-${i - 1}` } : {}) })))).ok).toBe(n);
      return w.findData.mock.calls.length;
    };
    const [ten, twenty, thirty] = [await reads(10), await reads(20), await reads(30)];
    expect(thirty - twenty).toBe(twenty - ten);
  });

  it('a title that two companies hold does not have the held-back rows written one by one', async () => {
    const batches: number[] = [];
    const w = world({ rows: { cr_account: [{ id: 'a1', name: 'Acme', [CO]: 'c1' }, { id: 'a2', name: 'Acme', [CO]: 'c2' }] } });
    w.p.createManyData = async ({ object, records }) => { batches.push(records.length); return { records: await Promise.all(records.map((data) => w.createData({ object, data }))) }; };
    expect((await run(w, Array.from({ length: 20 }, () => ({ account: 'Acme' })), { objectName: 'cr_account' })).ok).toBe(20);
    expect(batches).toEqual([20]);
    // Nor is it asked again after each write.
    delete (w.p as any).createManyData;
    w.findData.mockClear();
    await run(w, Array.from({ length: 20 }, () => ({ account: 'Acme' })), { objectName: 'cr_account', metaMap: new Map([['account', metaMap.get('account')!]]) });
    expect(w.findData.mock.calls.filter(([a]) => a.object === 'cr_account').length).toBeLessThan(5);
  });

  it('nothing for a file with no such cell filled, nor for a number that nobody holds', async () => {
    const w = world();
    await run(w, Array.from({ length: N }, (_, i) => ({ no: `N-${i}`, order: '' })), { dryRun: true });
    await run(w, Array.from({ length: N }, () => ({ order: 'X-9' })), { dryRun: true });
    expect(w.owningCompaniesOf).not.toHaveBeenCalled();
    expect(w.findData.mock.calls.filter(([a]) => a.query.where.ref !== undefined)).toHaveLength(1);
  });
});

describe('[#47075] the report tells a number of an unsettled company apart by data', () => {
  const marks = (done: Awaited<ReturnType<typeof run>>) => done.results.map((r) => r.errors?.map((e) => [e.field, e.perCompany]));

  it('per cell, on a dry run and on the import, where one row has both kinds', async () => {
    for (const dryRun of [true, false]) {
      const done = await run(world({ person: null }), [{ order: 'X-1', second: 'X-9' }, { order: 'X-9', second: 'X-1' }], { dryRun });
      expect(marks(done), String(dryRun)).toEqual([[['order', true], ['second', undefined]], [['order', undefined], ['second', true]]]);
      expect(done.results[0].errors![1], 'the key is left out, not sent as undefined').not.toHaveProperty('perCompany');
    }
  });

  it('⛔ not where only records the caller cannot read have the number', async () => {
    expect(marks(await run(world({ hidden: ['o1', 'o2'] }), [{ order: 'X-1' }]))).toEqual([[['order', undefined]]]);
  });
});

describe('[#47053] a document and its lines', () => {
  const lineMeta = new Map<string, ExportFieldMeta>([
    ['invoice', { name: 'invoice', type: 'master_detail', label: 'Invoice', reference: 'cr_payment' }],
    ['item', { name: 'item', type: 'lookup', label: 'Item', reference: 'cr_order' }],
    [CO, { name: CO, type: 'lookup', label: 'Company', reference: 'sys_business_unit' }],
  ]);
  const documents = (w: ReturnType<typeof world>, rows: Row[], lines: Row[], declaration: Row = {}, matchFields = ['no'], dryRun = true) => {
    const stored = w.p.getMetaItem!;
    w.p.getMetaItem = vi.fn(async (a: any) => (a.name === 'cr_line' ? { item: { name: 'cr_line', fields: { invoice: { type: 'master_detail' } }, ...declaration } } : stored(a))) as any;
    return runDocumentImport({
      p: w.p, context: { tenantId: 'org' }, objectName: 'cr_payment', metaMap, writeMode: 'upsert', matchFields, dryRun,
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
    expect((await documents(world({ rows: only2 }), [{ no: 'N-1' }], [{ item: 'X-1' }])).results[0].errors).toEqual([expect.objectContaining({ field: 'item', perCompany: true })]);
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

  it('[#47083] the second row of a document alone names a record by a title that is such a number, the first by its id', async () => {
    const accounts = ['c1', 'c2'].map((company, n) => ({ id: `a${n + 1}`, name: 'Acme', [CO]: company, organization_id: 'org' }));
    const say = async (first: string, stored: Row[] = []) => (await documents(world({ rows: { cr_account: accounts, cr_payment: stored } }),
      [{ no: 'N-1', account: first }, { no: 'N-1', account: 'Acme' }], [{}, {}])).results.map((r) => r.code);
    expect(await say('a1')).toEqual([undefined, undefined]);
    expect(await say('a2')).toEqual(['DOCUMENT_ROWS_INVALID', 'DOCUMENT_ROWS_INVALID']);
    // The company is that of the stored document.
    expect(await say('a2', [{ id: 'p2', no: 'N-1', [CO]: 'c2' }])).toEqual([undefined, undefined]);
    // Where the lookup gives the document its company, the record of the first row does, not the person who imports.
    for (const [first, person] of [['a1', 'c2'], ['a2', 'c1']]) {
      const done = await documents(world({ person, sources: [['account', 'cr_account']], rows: { cr_account: accounts } }), [{ no: 'N-1', account: first }, { no: 'N-1', account: 'Acme' }], [{}, {}]);
      expect(says(done), first).toEqual([undefined, undefined]);
    }
  });

  it('a key that two companies have is two documents, each with the number of its own', async () => {
    const done = await documents(world(), [{ ref: 'R-1', order: 'X-1', [CO]: 'Unit c1' }, { ref: 'R-1', order: 'X-1', [CO]: 'Unit c2' }], [{}, {}], {}, ['ref']);
    expect([says(done), done.documents.total]).toEqual([[undefined, undefined], 2]);
  });

  it('a document and a line name an earlier document of the file by its title, not the stored one with that number', async () => {
    lineMeta.set('paid', { name: 'paid', type: 'lookup', label: 'Paid', reference: 'cr_payment' });
    const w = world({ sources: [['before', 'cr_payment']], rows: { cr_payment: [
      { id: 's', no: 'S', ref: 'N-1', [CO]: 'c1' }, { id: 'k1', no: 'K1', ref: 'R-1', [CO]: 'c1' }, { id: 'k2', no: 'K2', ref: 'R-1', [CO]: 'c2' },
    ] } });
    const done = await documents(w, [{ ref: 'R-0', no: 'N-1', [CO]: 'Unit c2' }, { ref: 'R-1', before: 'N-1', order: 'X-1' }], [{}, { paid: 'N-1' }], {}, ['ref'], false);
    expect(says(done)).toEqual([undefined, undefined]);
    const first = done.results[0]!.id;
    expect(done.results[1]!.id).toBe('k2');
    expect(w.updateData.mock.calls.map(([a]) => [a.data.before, a.data.order])).toEqual([[first, 'o2']]);
    expect(w.createData.mock.calls.filter(([a]) => a.object === 'cr_line').map(([a]) => a.data.paid)).toEqual([first]);
  });

  it('a document whose key is such a number is read before any is written, its other cells and its lines in its own turn', async () => {
    lineMeta.set('paid', { name: 'paid', type: 'lookup', label: 'Paid', reference: 'cr_payment' });
    const file = async (more: Row, line: Row) => {
      const w = world({ rows: { cr_order: [order('o1', 'c1', 'X-1'), order('o9', 'c1', 'X-9')], cr_payment: [{ id: 's1', no: 'T', order: 'o9', [CO]: 'c1' }] } });
      w.updateData.mockImplementation(async ({ id, data }: any) => Object.assign(w.stored.cr_payment!.find((r) => r.id === id)!, data));
      return (await documents(w, [{ order: 'title o9', no: 'X' }, { order: 'X-1', no: 'r2', ...more }], [{}, line], {}, ['order'], false)).results.map((r) => r.code ?? r.action);
    };
    expect(await file({ before: 'T' }, {})).toEqual(['updated', 'reference_not_found']);
    expect(await file({}, { paid: 'T' })).toEqual(['updated', 'reference_not_found']);
    expect(await file({ before: 'X' }, { paid: 'X' })).toEqual(['updated', 'created']);
    // The scope of the key is a number here: what was found within it before is not what the document is written with.
    const w = world({ rows: { cr_account: [{ id: 'a1', name: 'Acme', [CO]: 'c1' }, { id: 'a2', name: 'Acme', [CO]: 'c2' }], cr_order: [order('o1', 'c1', 'X-1', { title: 'T', account: 'a1' }), order('o2', 'c1', 'X-2', { account: 'a1' }), order('o3', 'c1', 'X-3')] } });
    const create = w.createData.getMockImplementation()!;
    w.createData.mockImplementation(async (a: any) => { if (a.data.no === 'N-1') { w.stored.cr_order![0]!.title = 'was T'; w.stored.cr_order![1]!.title = 'T'; } return create(a); });
    expect(says(await documents(w, [{ no: 'N-1', of: 'o3' }, { no: 'N-2', account: 'Acme', of: 'T' }], [{}, {}], {}, ['of'], false))).toEqual([undefined, undefined]);
    expect(w.createData.mock.calls.map(([a]) => a.data.of)).toEqual(['o3', 'o2']);
  });

  it('a document that is refused has no company, so a number in its lines is not looked up in the person\'s', async () => {
    const w = world();
    const done = await documents(w, [{ no: 'N-1', [CO]: 'Nowhere' }, { no: 'N-1' }], [{}, { item: 'X-1' }]);
    expect(done.results.map((r) => r.ok)).toEqual([false, false]);
    expect(w.owningCompaniesOf).not.toHaveBeenCalled();
  });
});

describe('[#47083] a title that is itself unique inside a company', () => {
  const acme = (id: string, company: string | null, more: Row = {}): Row => ({ id, name: 'Acme', [CO]: company, organization_id: 'org', ...more });
  const accounts = ({ createData }: ReturnType<typeof world>) => createData.mock.calls.map(([a]) => a.data.account);
  const REFUSED = refused(PER_COMPANY('Acme', 'Account'), 'account');
  /** The same in a dry run and for real. */
  const both = async (make: () => ReturnType<typeof world>, rows: Row[], more: Partial<RunImportOptions> = {}) => {
    const w = make();
    const done = await run(w, rows, more);
    const seen = ({ results }: typeof done) => results.map((r) => [r.ok, r.code, r.error]);
    expect(seen(await run(make(), rows, { ...more, dryRun: true })), 'the dry run').toEqual(seen(done));
    return { w, done };
  };
  /** `name` is the title of an account, `code` a second number of it. */
  const withCode: Partial<ImportProtocolLike> = {
    getMetaItem: (async ({ name }: any) => ({ type: 'object', name, item: name === 'cr_account'
      ? { name, nameField: 'name', fields: { ...DECLARATIONS.cr_account!.fields, code: { type: 'text', unique: 'company' }, email: TEXT } } : { name, ...DECLARATIONS[name] } })) as any,
  };

  it('⛔ one that only another company holds is refused, whether the row names its company or not', async () => {
    const make = () => world({ rows: { cr_account: [acme('a2', 'c2')] } });
    for (const row of [{ account: 'Acme' }, { account: 'Acme', [CO]: 'Unit c1' }]) {
      const { w, done } = await both(make, [row]);
      expect(done.results).toEqual(REFUSED);
      expect(w.createData).not.toHaveBeenCalled();
    }
    // The company that holds it, and the id, still name it.
    const { w } = await both(make, [{ account: 'Acme', [CO]: 'Unit c2' }, { account: 'a2' }]);
    expect(accounts(w)).toEqual(['a2', 'a2']);
  });

  it('the row\'s own company holds it too: that one, and the stored record\'s company for an update', async () => {
    const make = () => world({ rows: { cr_account: [acme('a1', 'c1'), acme('a2', 'c2')], cr_payment: [{ id: 'p2', no: 'N-1', [CO]: 'c2' }] } });
    const { w } = await both(make, [{ account: 'Acme' }, { account: 'Acme', [CO]: 'Unit c2' }]);
    expect(accounts(w)).toEqual(['a1', 'a2']);
    const { w: updated } = await both(make, [{ no: 'N-1', account: 'Acme' }], upsert(['no']));
    expect(updated.updateData.mock.calls[0]![0].data.account).toBe('a2');
  });

  it('⛔ a cell that is itself the source of the company does not choose it', async () => {
    const sources: World['sources'] = [['account', 'cr_account']];
    expect((await both(() => world({ sources, rows: { cr_account: [acme('a2', 'c2')] } }), [{ account: 'Acme' }])).done.results).toEqual(REFUSED);
    // Two by the title, one of the row's company, and a third by a second number: refused as the same three by a plain number are.
    for (const person of [null, 'c1']) {
      const three = () => world({ sources, person, more: withCode, rows: { cr_account: [acme('a0', null), acme('a1', 'c1'), acme('a2', 'c2', { name: 'other', code: 'Acme' })] } });
      expect((await both(three, [{ account: 'Acme' }])).done.results, String(person)).toEqual(REFUSED);
    }
    // Also where only the second number has the other company.
    const two = () => world({ sources, more: withCode, rows: { cr_account: [acme('a1', 'c1'), acme('a2', 'c2', { name: 'other', code: 'Acme' })] } });
    expect((await both(two, [{ account: 'Acme' }])).done.results).toEqual(REFUSED);
    expect(accounts((await both(two, [{ account: 'Acme', [CO]: 'Unit c1' }])).w)).toEqual(['a1']);
  });

  it('goes before the names that come after it, also where only another company holds it', async () => {
    const mail = acme('m', 'c1', { name: 'mail', email: 'Acme' });
    const held = await both(() => world({ more: withCode, rows: { cr_account: [mail, acme('a1', 'c1')] } }), [{ account: 'Acme' }]);
    expect(accounts(held.w)).toEqual(['a1']);
    expect((await both(() => world({ more: withCode, rows: { cr_account: [mail, acme('a2', 'c2')] } }), [{ account: 'Acme' }])).done.results).toEqual(REFUSED);
    expect(accounts((await both(() => world({ more: withCode, rows: { cr_account: [mail] } }), [{ account: 'Acme' }])).w)).toEqual(['m']);
  });

  it('⛔ nothing is said of one the caller cannot read, and two in the one company are ambiguous', async () => {
    const hidden = await both(() => world({ hidden: ['a2'], rows: { cr_account: [acme('a2', 'c2')] } }), [{ account: 'Acme' }]);
    expect(hidden.done.results).toEqual(refused(PLAIN('Acme', 'Account'), 'account'));
    const twice = await both(() => world({ rows: { cr_account: [acme('a1', 'c1'), acme('a3', 'c1')] } }), [{ account: 'Acme' }]);
    expect(twice.done.results[0]).toMatchObject({ ok: false, code: 'reference_ambiguous' }); // adr0112-ok: D6 field-level code, not the error catalog
  });

  it('a display field that is such a number is read the same way', async () => {
    const byRef = new Map(metaMap).set('order', { ...metaMap.get('order')!, displayField: 'ref' });
    const make = () => world({ rows: { cr_order: [order('o2', 'c2', 'X-1')] } });
    expect((await both(make, [{ order: 'X-1' }], { metaMap: byRef })).done.results).toEqual(refused(PER_COMPANY('X-1')));
    expect(linked((await both(make, [{ order: 'X-1', [CO]: 'Unit c2' }], { metaMap: byRef })).w)).toEqual(['o2']);
  });

  it('any other identifying field that is such a number is read the same way: an email beside the title', async () => {
    const byMail: Partial<ImportProtocolLike> = {
      getMetaItem: (async ({ name }: any) => ({ type: 'object', name, item: name === 'cr_account'
        ? { name, nameField: 'name', fields: { name: TEXT, email: { type: 'text', unique: 'company' }, [CO]: TEXT } } : { name, ...DECLARATIONS[name] } })) as any,
    };
    const make = () => world({ more: byMail, rows: { cr_account: [acme('a2', 'c2', { email: 'a@acme.test' })] } });
    expect((await both(make, [{ account: 'a@acme.test' }])).done.results).toEqual(refused(PER_COMPANY('a@acme.test', 'Account'), 'account'));
    expect(accounts((await both(make, [{ account: 'a@acme.test', [CO]: 'Unit c2' }, { account: 'Acme' }])).w)).toEqual(['a2', 'a2']);
  });

  it('a title that is not one answers as before: the one record of another company, and two are ambiguous', async () => {
    const make = () => world({ rows: { cr_doc: [{ id: 'd2', title: 'Two', [CO]: 'c2' }, { id: 'd3', title: 'Both', [CO]: 'c1' }, { id: 'd4', title: 'Both', [CO]: 'c2' }] } });
    const { w, done } = await both(make, [{ doc: 'Two', [CO]: 'Unit c1' }, { doc: 'Both' }]);
    expect(w.createData.mock.calls.map(([a]) => a.data.doc)).toEqual(['d2']);
    expect(done.results[1]).toMatchObject({ ok: false, code: 'reference_ambiguous' });
  });

  it('in an organization with fewer than two companies it finds its record, whatever its mark', async () => {
    for (const units of [[], [unit('c1')]]) for (const company of [null, 'c1']) for (const person of [null, 'c1']) {
      const { w } = await both(() => world({ person, rows: { sys_business_unit: units, cr_account: [acme('a', company)] } }), [{ account: 'Acme' }]);
      expect(accounts(w), JSON.stringify([units.length, company, person])).toEqual(['a']);
    }
  });

  describe('of an earlier row of the file, held back for a batch or written alone', () => {
    const SELF = new Map([...metaMap, ['name', { name: 'name', type: 'text' }]]);
    const file = async (stored: Row[], rows: Row[], sources: World['sources'] = []) => {
      const answers = await Promise.all([true, false].map(async (batch) => {
        const w = world({ sources, rows: { cr_account: stored.map((r) => ({ ...r })) } });
        if (batch) w.p.createManyData = async ({ object, records }) => ({ records: await Promise.all(records.map((data) => w.createData({ object, data }))) });
        const done = await run(w, rows, { objectName: 'cr_account', metaMap: SELF });
        const nameOf = (id: string) => w.stored.cr_account!.find((r) => r.id === id);
        return done.results.map((r) => (r.ok ? `${nameOf(r.id!)!.account === undefined ? '' : `${nameOf(nameOf(r.id!)!.account)?.[CO]}`}` : r.code));
      }));
      expect(answers[0], 'batched and alone').toEqual(answers[1]);
      return answers[0];
    };

    it('the row\'s own company gets it by that row, where another company\'s is stored', async () => {
      expect(await file([acme('a2', 'c2')], [{ name: 'Acme' }, { name: 'Child', account: 'Acme' }])).toEqual(['', 'c1']);
      expect(await file([acme('a2', 'c2')], [{ name: 'First', account: 'Acme' }, { name: 'Acme' }, { name: 'Child', account: 'Acme' }])).toEqual(['reference_not_found', '', 'c1']);
    });

    it('⛔ and where the cell is the source of the company, the two of them leave it open', async () => {
      const sources: World['sources'] = [['account', 'cr_account']];
      expect(await file([acme('a2', 'c2')], [{ name: 'Acme' }, { name: 'Child', account: 'Acme' }], sources)).toEqual(['', 'reference_not_found']);
      expect(await file([acme('a2', 'c2')], [{ name: 'First', account: 'Acme' }, { name: 'Acme' }, { name: 'Child', account: 'Acme' }], sources)).toEqual(['reference_not_found', '', 'reference_not_found']);
    });

    it('⛔ also where a row was answered with it before: by the other company\'s record, or by the one of the row\'s own', async () => {
      const sources: World['sources'] = [['account', 'cr_account']];
      for (const between of [[], [{ name: 'Else', account: 'Else' }]]) {
        // The rows between have the batch written before the last one is read.
        const none = between.map(() => 'reference_not_found');
        expect(await file([acme('a2', 'c2')], [{ name: 'First', account: 'Acme', [CO]: 'Unit c2' }, { name: 'Acme' }, ...between, { name: 'Child', account: 'Acme' }], sources))
          .toEqual(['c2', '', ...none, 'reference_not_found']);
        expect(await file([acme('a1', 'c1')], [{ name: 'First', account: 'Acme' }, { name: 'Acme', [CO]: 'Unit c2' }, ...between, { name: 'Child', account: 'Acme' }], sources))
          .toEqual(['c1', '', ...none, 'reference_not_found']);
        // A cell that gives no company raises no doubt.
        expect(await file([acme('a2', 'c2')], [{ name: 'First', account: 'Acme', [CO]: 'Unit c2' }, { name: 'Acme' }, ...between, { name: 'Child', account: 'Acme' }]))
          .toEqual(['c2', '', ...none, 'c1']);
      }
    });
  });
});
