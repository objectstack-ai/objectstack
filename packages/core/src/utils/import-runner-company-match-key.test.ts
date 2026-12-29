// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44091] An update or upsert import whose match key is `unique: 'company'`
 * reads the key within the company of the row, against a store held in memory.
 * The protocol answers the company here; that the platform's answer is the
 * insert's own is `packages/objectql/src/owning-company-of-new-rows.test.ts`, and
 * a real stack is `packages/qa/dogfood/test/import-match-in-company-44091.dogfood.test.ts`.
 */

import { describe, expect, it, vi } from 'vitest';
import { runImport, type ImportProtocolLike, type RunImportOptions } from './import-runner.js';
import type { ExportFieldMeta } from './import-field-meta.js';

type Row = Record<string, any>;
const CO = 'owning_company_id';

const metaMap = new Map<string, ExportFieldMeta>([
  ['no', { name: 'no', type: 'text' }],
  ['year', { name: 'year', type: 'text' }],
  ['ref', { name: 'ref', type: 'text' }],
  ['title', { name: 'title', type: 'text' }],
  [CO, { name: CO, type: 'text' }],
  ['parent', { name: 'parent', type: 'lookup', reference: 'invoice' }],
]);

/** A row's company as this store has it: named, else the parent's, else East. */
const own = (stored: Row[]) => (row: Row): string | null =>
  row[CO] === '-' ? null : row[CO] ?? stored.find((r) => r.id === row.parent)?.[CO] ?? 'east';

function store(records: Row[], declaration: Row = { fields: { no: { unique: 'company' } } }, over: Partial<ImportProtocolLike> = {}) {
  const stored = records.map((r) => ({ ...r }));
  const holds = (r: Row, where: Row) => Object.entries(where).every(([f, v]) => {
    if (f.startsWith('$')) throw new Error(`store double: ${f} is not implemented`);
    return v && typeof v === 'object' && '$empty' in v ? r[f] === undefined || r[f] === null || r[f] === '' : r[f] === v;
  });
  const p: ImportProtocolLike = {
    findData: vi.fn(async ({ query }) => stored.filter((r) => holds(r, (query?.where ?? {}) as Row))),
    getMetaItem: vi.fn(async ({ name }) => ({ type: 'object', name, item: { name, ...declaration } })),
    owningCompaniesOf: vi.fn(async ({ records: of }) => of.map(own(stored))),
    createData: vi.fn(async ({ data }) => {
      const record = { ...data, id: `new${stored.length}`, [CO]: own(stored)(data) };
      stored.push(record);
      return { id: record.id, record };
    }),
    updateData: vi.fn(async ({ id, data }) => ({ id, record: Object.assign(stored.find((r) => r.id === id)!, data) })),
    validateData: vi.fn(async ({ data, object, mode }) => ({
      object, mode: mode ?? 'insert', valid: true, results: [data].flat().map(() => ({ valid: true, errors: [], warnings: [] })),
      posture: { valueShapeStrict: false, mediaValueShapeStrict: false },
    })) as never,
    ...over,
  };
  return { p, stored, titles: () => Object.fromEntries(stored.map((r) => [r.id, r.title])) };
}

const run = (p: ImportProtocolLike, rows: Row[], over: Partial<RunImportOptions> = {}) => runImport({
  p, objectName: 'invoice', context: { userId: 'u1' }, rows, metaMap, writeMode: 'upsert', matchFields: ['no'], dryRun: false,
  runAutomations: false, trimWhitespace: true, createMissingOptions: false, skipBlankMatchKey: false, ...over,
} as RunImportOptions);
const said = (s: { results: Row[] }) => s.results.map((r) => r.code ?? r.action);

const BOTH = [{ id: 'e1', [CO]: 'east', no: '1', title: 'old' }, { id: 's1', [CO]: 'south', no: '1', title: 'old' }, { id: 'n1', no: '1', title: 'old' }];

describe('a key that is unique inside a company is read within the company of the row', () => {
  it('one number in one file, once per company and once without one: three records, each its own', async () => {
    const { p, titles } = store(BOTH);
    const done = await run(p, [{ [CO]: 'south', no: '1', title: 'S' }, { no: '1', title: 'E' }, { [CO]: '-', no: '1', title: 'N' }]);
    expect(said(done)).toEqual(['updated', 'updated', 'updated']);
    expect(titles()).toEqual({ s1: 'S', e1: 'E', n1: 'N' });
    // Found in its row's company, a record is not written one.
    for (const [{ data }] of vi.mocked(p.updateData).mock.calls) expect(data).not.toHaveProperty(CO);
  });

  it('a number another company holds is new here, and the company of all rows is asked once', async () => {
    const { p, stored } = store(BOTH.slice(1));
    const done = await run(p, [{ no: '1', title: 'E' }, { [CO]: 'south', no: '2', title: 'S' }]);
    expect(said(done)).toEqual(['created', 'created']);
    expect(stored.slice(2).map((r) => [r[CO], r.no])).toEqual([['east', '1'], ['south', '2']]);
    expect(p.owningCompaniesOf).toHaveBeenCalledTimes(1);
  });

  it('the same number twice in one company refuses both rows and names the key as the author wrote it', async () => {
    const { p, titles } = store(BOTH);
    const done = await run(p, [{ no: '1', title: 'a' }, { [CO]: 'south', no: '1', title: 'b' }, { [CO]: 'east', no: '1', title: 'c' }]);
    expect(said(done)).toEqual(['DUPLICATE_MATCH_KEY', 'updated', 'DUPLICATE_MATCH_KEY']);
    expect(done.results[0]!.error).toContain('1, 3');
    expect(done.results[0]!.error).not.toContain(CO);
    expect(titles()).toEqual({ e1: 'old', s1: 'b', n1: 'old' });
  });

  it('an index over exactly the key counts too, in any order; a wider unique, a key with the company, or with more in it matches as before', async () => {
    const byIndex = { fields: {}, indexes: [{ fields: ['year', 'no'], unique: 'company' }] };
    const at = (id: string, company: string) => ({ id, [CO]: company, no: '1', year: 'y', title: 'old' });
    const { p, titles } = store([at('e1', 'east'), at('s1', 'south')], byIndex);
    expect(said(await run(p, [{ [CO]: 'south', no: '1', year: 'y', title: 'S' }], { matchFields: ['no', 'year'] }))).toEqual(['updated']);
    expect(titles()).toEqual({ e1: 'old', s1: 'S' });

    for (const [declaration, matchFields] of [
      [{ fields: { no: { unique: 'company' } }, indexes: [{ fields: ['no'], unique: 'organization' }] }, ['no']],
      [{ fields: { no: { unique: 'company' } } }, ['no', CO]],
      [{ fields: { no: { unique: 'company' } } }, ['no', 'year']],
    ] as const) {
      const other = store([at('s1', 'south')], declaration);
      await run(other.p, [{ [CO]: 'south', no: '1', year: 'y', title: 'S' }], { matchFields: [...matchFields] });
      expect(other.titles()).toEqual({ s1: 'S' });
      expect(other.p.owningCompaniesOf).not.toHaveBeenCalled();
    }
  });

  it('ordered key sets: a set that is unique in the organization matches across companies, the number within the row\'s own', async () => {
    const { p, titles } = store([
      { id: 'e1', [CO]: 'east', no: '1', title: 'old' }, { id: 's1', [CO]: 'south', no: '1', title: 'old' }, { id: 's2', [CO]: 'south', no: '2', ref: 'R2', title: 'old' },
    ], { fields: { no: { unique: 'company' }, ref: { unique: true } } });
    const done = await run(p, [{ ref: 'R2', title: 'by ref' }, { no: '1', title: 'by number' }], { matchFields: [['ref'], ['no']] });
    expect(said(done)).toEqual(['updated', 'updated']);
    expect(titles()).toEqual({ e1: 'by number', s1: 'old', s2: 'by ref' });
  });

  it('a dry run answers what the import answers', async () => {
    const rows = [{ [CO]: 'south', no: '1' }, { no: '1' }, { no: '1', parent: 'e1' }, { [CO]: 'south', no: '9' }];
    const [dry, wet] = [store(BOTH), store(BOTH)];
    const preview = said(await run(dry.p, rows, { dryRun: true }));
    expect(preview).toEqual(['updated', 'DUPLICATE_MATCH_KEY', 'DUPLICATE_MATCH_KEY', 'created']);
    expect(said(await run(wet.p, rows))).toEqual(preview);
    expect(dry.stored).toEqual(BOTH);
  });

  it('a row whose company cannot be read fails, and only that row', async () => {
    const { p, titles } = store(BOTH);
    p.owningCompaniesOf = vi.fn(async ({ records }) => records.map((r: Row) => {
      if (r.title === 'bad') throw new Error('no such unit');
      return own(BOTH)(r);
    }));
    const done = await run(p, [{ no: '1', title: 'bad' }, { [CO]: 'south', no: '1', title: 'S' }]);
    expect(done.results.map((r) => r.ok)).toEqual([false, true]);
    expect(titles()).toEqual({ e1: 'old', s1: 'S', n1: 'old' });
  });

  it('a protocol that cannot tell the company fails such rows, and no others', async () => {
    const without = store(BOTH, undefined, { owningCompaniesOf: undefined });
    const done = await run(without.p, [{ no: '1', title: 'x' }]);
    expect(done).toMatchObject({ ok: 0, errors: 1 });
    expect(without.stored).toEqual(BOTH);
    const wide = store([BOTH[0]!], { fields: { no: { unique: true } } }, { owningCompaniesOf: undefined });
    expect(said(await run(wide.p, [{ no: '1', title: 'x' }]))).toEqual(['updated']);
  });

  it('ordered key sets, one of which names the company: the rows of a file are compared by the set each is matched by', async () => {
    const [e1, e2] = ['1', '2'].map((no) => ({ id: `e${no}`, [CO]: 'east', no, title: 'old' }));
    for (const [rows, answers, after] of [
      [[{ no: '1', ref: 'A', title: 'a' }, { no: '1', ref: 'B', title: 'b' }], ['DUPLICATE_MATCH_KEY', 'DUPLICATE_MATCH_KEY'], { e1: 'old', e2: 'old' }],
      [[{ no: '1', ref: 'A', title: 'a' }, { no: '2', ref: 'A', title: 'b' }], ['updated', 'updated'], { e1: 'a', e2: 'b' }],
    ] as Array<[Row[], string[], Row]>) for (const dryRun of [true, false]) {
      const { p, titles } = store([e1!, e2!]);
      expect(said(await run(p, rows, { matchFields: [[CO, 'ref'], ['no']], dryRun }))).toEqual(answers);
      expect(titles()).toEqual(dryRun ? { e1: 'old', e2: 'old' } : after);
    }
  });

  it('a record reached by the number and by another key set is written once', async () => {
    const records = [{ id: 'e1', [CO]: 'east', no: '1', ref: 'R1', title: 'old' }];
    for (const rows of [[{ ref: 'R1', title: 'a' }, { no: '1', title: 'b' }], [{ no: '1', title: 'a' }, { ref: 'R1', title: 'b' }]]) for (const dryRun of [true, false]) {
      const { p, titles } = store(records, { fields: { no: { unique: 'company' }, ref: { unique: true } } });
      expect(said(await run(p, rows, { matchFields: [['ref'], ['no']], dryRun }))).toEqual(['updated', 'DUPLICATE_MATCH_KEY']);
      expect(titles()).toEqual({ e1: dryRun ? 'old' : 'a' });
    }
  });

  it('rows that are refused together are asked alone, and only the one at fault has no company', async () => {
    const { p } = store(BOTH);
    p.owningCompaniesOf = vi.fn(async ({ records }) => records.map((r: Row) => {
      if (r.title === 'bad') throw new Error('no such unit');
      return own(BOTH)(r);
    }));
    const done = await run(p, [{ no: '7', title: 'bad' }, { no: '1', title: 'a' }, { [CO]: 'east', no: '1', title: 'b' }]);
    expect(said(done).slice(1)).toEqual(['DUPLICATE_MATCH_KEY', 'DUPLICATE_MATCH_KEY']);
  });

  it('a cell that cannot be read takes the row out of the comparison where it is the key or a lookup, not elsewhere', async () => {
    const meta = new Map(metaMap).set('due', { name: 'due', type: 'date' });
    const answers = async (cell: Row) => said(await run(store(BOTH).p, [{ no: '1', ...cell }, { no: '1', title: 'b' }], { metaMap: meta }));
    expect(await answers({ due: 'never' })).toEqual(['invalid_date', 'DUPLICATE_MATCH_KEY']);
    expect(await answers({ parent: 'nobody' })).toEqual(['reference_not_found', 'updated']);
  });

  it('a declaration that cannot be read: the one the caller read says so, and another key matches by itself as before', async () => {
    const company = { fields: { no: { unique: 'company' } } };
    const unread = { getMetaItem: vi.fn(async () => { throw new Error('busy'); }) };
    for (const [declaration, answer, title] of [[company, 'created', 'old'], [{ fields: { no: { unique: true } } }, 'updated', 'E'], [undefined, 'updated', 'E']] as const) {
      const { p, titles } = store([BOTH[1]!], undefined, unread);
      expect(said(await run(p, [{ no: '1', title: 'E' }], { declaration }))).toEqual([answer]);
      expect(titles().s1).toBe(title);
    }
  });
});

describe('a row whose lookup names an earlier row of the file: its company is read in its own turn', () => {
  const byTitle = new Map(metaMap).set('parent', { name: 'parent', type: 'lookup', reference: 'invoice', displayField: 'title' });
  const first = { no: '7', title: 'first' }, late = { no: '1', title: 'late', parent: 'first' }, plain = { no: '1', title: 'plain' };
  const e1 = { id: 'e1', [CO]: 'east', no: '1', title: 'old' };

  it.each([
    ['late, then plain', [first, late, plain], 'late'], ['plain, then late', [first, plain, late], 'plain'],
    ['both late', [first, late, { ...late, title: 'later' }], 'late'],
  ])('%s: the record is written once, by the first of them', async (_order, rows, winner) => {
    for (const records of [[e1], []]) {
      const { p, stored } = store(records);
      const done = await run(p, rows, { metaMap: byTitle });
      expect(said(done)).toEqual(['created', records.length > 0 ? 'updated' : 'created', 'DUPLICATE_MATCH_KEY']);
      expect(done.errors).toBe(1);
      expect(stored.filter((r) => r.no === '1').map((r) => [r[CO], r.title])).toEqual([['east', winner]]);
      // The row before it was written, and the refusal does not deny it.
      expect(done.results[2]!.error).toMatch(/^An earlier row of this import already writes/);
    }
  });

  it('a new record that waits for its batch counts, and one that was refused does not', async () => {
    const parent = { id: 'p1', [CO]: 'east', no: '7', title: 'first' };
    for (const refuses of [false, true]) {
      const { p, stored } = store([parent]);
      const { createData } = p;
      p.createManyData = vi.fn(async ({ records }) => ({ records: await Promise.all(records.map(async (data: Row) => (await p.createData({ object: 'invoice', data }) as Row).record)) }));
      p.createData = vi.fn(async (args) => {
        if (refuses && args.data.title === 'plain') throw Object.assign(new Error('refused'), { code: 'VALIDATION_FAILED' });
        return createData(args);
      });
      // The company of the second row cannot be told before the first pass is over.
      const { owningCompaniesOf } = p;
      let asked = 0;
      p.owningCompaniesOf = vi.fn(async (args) => { if (asked++ < 3 && args.records.some((r: Row) => r.title === 'late')) throw new Error('busy'); return owningCompaniesOf!(args); });
      const done = await run(p, [plain, late], { metaMap: byTitle });
      expect(said(done)).toEqual(refuses ? ['VALIDATION_FAILED', 'created'] : ['created', 'DUPLICATE_MATCH_KEY']);
      expect(stored.filter((r) => r.no === '1').map((r) => r.title)).toEqual([refuses ? 'late' : 'plain']);
    }
  });

  it('of another company, the same number is another record', async () => {
    const { p, stored } = store([e1]);
    const done = await run(p, [{ ...first, [CO]: 'south' }, late, plain], { metaMap: byTitle });
    expect(said(done)).toEqual(['created', 'created', 'updated']);
    expect(stored.map((r) => [r[CO], r.no, r.title])).toEqual([['east', '1', 'plain'], ['south', '7', 'first'], ['south', '1', 'late']]);
  });
});
