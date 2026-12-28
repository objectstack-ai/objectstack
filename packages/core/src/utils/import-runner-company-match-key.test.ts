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

  it('a row that names an earlier row of the file: its company is read in its own turn, and it does not write that row\'s record again', async () => {
    const { p, stored } = store([]);
    const metaWithName = new Map(metaMap).set('parent', { name: 'parent', type: 'lookup', reference: 'invoice', displayField: 'title' });
    const done = await run(p, [
      { [CO]: 'south', no: '1', title: 'first' },
      { no: '2', title: 'second', parent: 'first' },
      { no: '1', title: 'third', parent: 'first' },
    ], { metaMap: metaWithName });
    expect(said(done)).toEqual(['created', 'created', 'DUPLICATE_MATCH_KEY']);
    expect(done.results[2]!.error).toContain('1, 3');
    expect(stored.map((r) => [r[CO], r.no, r.title])).toEqual([['south', '1', 'first'], ['south', '2', 'second']]);
  });
});
