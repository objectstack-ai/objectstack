// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#47113] The dry run reports a row whose unique key is taken, by a record the
 * caller can read or by an earlier row of the file, against a store held in
 * memory. That the answer is the commit's over a real database is
 * `packages/rest/src/import-dryrun-unique-47113.test.ts`.
 */

import { describe, expect, it, vi } from 'vitest';
import { importUniqueKeysOf } from './import-duplicates.js';
import { runImport, type ImportProtocolLike, type RunImportOptions } from './import-runner.js';
import type { ExportFieldMeta } from './import-field-meta.js';

type Row = Record<string, any>;
const CO = 'owning_company_id';
const ORG = 'organization_id';

const metaMap = new Map<string, ExportFieldMeta>(['no', 'year', 'title', CO, ORG].map((name) => [
  name, { name, type: 'text', label: ({ no: 'Number', year: 'Year' } as Row)[name] },
]));

/** `hidden` records are stored, and the caller's read leaves them out. */
function store(records: Row[], declaration: Row, over: Partial<ImportProtocolLike> = {}) {
  const holds = (r: Row, where: Row) => Object.entries(where).every(([f, v]) => {
    if (f.startsWith('$')) throw new Error(`store double: ${f} is not implemented`);
    if (v && typeof v === 'object') {
      if (!Array.isArray(v.$in)) throw new Error(`store double: ${JSON.stringify(v)} is not implemented`);
      return v.$in.some((one: unknown) => one !== null && one === r[f]);
    }
    return (r[f] ?? null) === v;
  });
  const findData = vi.fn(async ({ query }: Row) => records
    .filter((r) => !r.hidden && holds(r, (query?.where ?? {}) as Row)).slice(0, query.limit));
  const p: ImportProtocolLike = {
    findData: findData as never,
    getMetaItem: vi.fn(async ({ name }) => ({ type: 'object', name, item: { name, ...declaration } })),
    createData: vi.fn(), updateData: vi.fn(),
    validateData: vi.fn(async ({ data, object, mode }: Row) => ({
      object, mode: mode ?? 'insert', valid: true,
      results: [data].flat().map((r: Row) => (r.title === 'bad'
        ? { valid: false, errors: [{ field: 'title', code: 'rule_violation', message: 'refused' }], warnings: [] }
        : { valid: true, errors: [], warnings: [], ...(r.drops ? { droppedFields: [{ object, fields: r.drops, reason: 'readonly' }] } : {}) })),
      posture: { valueShapeStrict: false, mediaValueShapeStrict: false },
    })) as never,
    ...over,
  };
  return { p, findData };
}

const run = (p: ImportProtocolLike, rows: Row[], over: Partial<RunImportOptions> = {}) => runImport({
  p, objectName: 'invoice', context: { userId: 'u1' }, rows, metaMap, writeMode: 'insert', matchFields: [], dryRun: true,
  runAutomations: false, trimWhitespace: true, createMissingOptions: false, skipBlankMatchKey: false, ...over,
} as RunImportOptions);
const said = (s: { results: Row[] }) => s.results.map((r) => r.code ?? r.action);
const notes = (s: { results: Row[] }) => s.results.map((r) => (r.warnings ?? []).map((w: Row) => w.message));

const NO_GLOBAL = { fields: { no: { type: 'text', unique: 'global' }, title: {} } };
const VISIBLE = 'Number: duplicates were looked for among the records you can see. The import also checks the others';
const NOT_CHECKED = 'Number: duplicates could not be checked here. The import checks them when it runs';

describe('[#47113] the unique keys an object declares', () => {
  it('scopes a field and an index as the drivers do, and lists a key once', () => {
    const fields = { [ORG]: {}, [CO]: {} };
    const columns = (d: Row) => importUniqueKeysOf(d).map((k) => k.columns);
    expect(columns({ fields: { ...fields, a: { unique: true }, b: { unique: 'global' }, c: { unique: 'company' }, d: { unique: false } } }))
      .toEqual([[ORG, 'a'], ['b'], [ORG, CO, 'c']]);
    expect(columns({
      fields: { ...fields, a: { unique: 'organization' } },
      indexes: [
        { fields: ['a'], unique: 'organization' }, { fields: ['a', 'b'], unique: 'global' }, { fields: ['a', 'c'], unique: true },
        { fields: ['b'] }, { fields: ['c', ORG], unique: 'organization' }, { fields: ['b'], unique: 'company' },
      ],
    })).toEqual([[ORG, 'a'], ['a', 'b'], ['a', 'c'], [ORG, 'c'], [ORG, CO, 'b']]);
    expect(columns({ fields: { a: { unique: true }, n: { type: 'autonumber' }, m: { type: 'autonumber', unique: false } } })).toEqual([['a'], ['n']]);
    expect(columns({ fields: { a: {} } })).toEqual([]);
  });
});

describe('[#47113] the dry run and taken unique keys', () => {
  it('refuses the rows a record already holds, in the write\'s own words, and counts them', async () => {
    const { p } = store([{ id: 'r1', no: 'A' }, { id: 'r2', no: 'C' }], NO_GLOBAL);
    const s = await run(p, [{ no: 'A' }, { no: 'B' }, { no: 'C' }]);
    expect(s.results[0]).toEqual({
      row: 1, ok: false, action: 'failed', code: 'UNIQUE_VIOLATION', field: 'no', error: 'A record with this Number already exists',
    });
    expect(said(s)).toEqual(['UNIQUE_VIOLATION', 'created', 'UNIQUE_VIOLATION']);
    expect(s).toMatchObject({ ok: 1, errors: 2, created: 1 });
  });

  it('refuses the later of two rows with one key; a row that is refused itself takes none', async () => {
    const { p } = store([], NO_GLOBAL);
    const s = await run(p, [{ no: 'A', title: 'bad' }, { no: 'A' }, { no: 'A' }, { no: 'B' }], { progressEvery: 3 });
    expect(said(s)).toEqual(['rule_violation', 'created', 'UNIQUE_VIOLATION', 'created']);
    expect(s.results[2]).toMatchObject({ field: 'no', error: 'An earlier row of this import already has the same Number' });
    // …and across the runs of a long file.
    expect(said(await run(store([], NO_GLOBAL).p, [{ no: 'A' }, { no: 'B' }, { no: 'A' }], { progressEvery: 1 })))
      .toEqual(['created', 'created', 'UNIQUE_VIOLATION']);
  });

  it('reads as the caller: a hidden record is not told, and the answer is the same with and without it', async () => {
    const { p, findData } = store([{ id: 'r1', no: 'A', hidden: true }], NO_GLOBAL);
    const context = { userId: 'u1' };
    const s = await run(p, [{ no: 'A' }, { no: 'B' }], { context });
    expect(findData.mock.calls.length).toBeGreaterThan(0);
    for (const [args] of findData.mock.calls) expect(args.context).toBe(context);
    expect(notes(s)).toEqual([[VISIBLE], []]);
    expect(s).toEqual(await run(store([], NO_GLOBAL).p, [{ no: 'A' }, { no: 'B' }], { context }));
  });

  it('says that nothing was checked when the caller may not read the key', async () => {
    const { p, findData } = store([{ id: 'r1', no: 'A' }], NO_GLOBAL);
    findData.mockRejectedValue(Object.assign(new Error('no'), { code: 'PERMISSION_DENIED', status: 403 }));
    const s = await run(p, [{ no: 'A' }, { no: 'B' }, { no: 'B' }], { progressEvery: 1 });
    expect(notes(s)).toEqual([[NOT_CHECKED], [], []]);
    expect(findData).toHaveBeenCalledTimes(1);
    // The file itself can still be compared.
    expect(said(s)).toEqual(['created', 'created', 'UNIQUE_VIOLATION']);
  });

  it('finds few taken keys among many rows in few reads', async () => {
    const { p, findData } = store([{ id: 'r1', no: 'n77' }], NO_GLOBAL);
    const s = await run(p, Array.from({ length: 400 }, (_, i) => ({ no: `n${i}` })));
    expect(s.results.filter((r) => !r.ok).map((r) => r.row)).toEqual([78]);
    expect(findData.mock.calls.length).toBeLessThan(25);
  });

  it('compares every field of a composite key, and no row that leaves one blank', async () => {
    const declaration = { fields: { no: {}, year: {} }, indexes: [{ fields: ['no', 'year'], unique: 'global' }] };
    const { p } = store([{ id: 'r1', no: 'A', year: '1' }, { id: 'r2', no: 'B', year: '2' }], declaration);
    const s = await run(p, [{ no: 'A', year: '2' }, { no: 'A', year: '1' }, { no: 'A' }, { no: 'A' }]);
    expect(said(s)).toEqual(['created', 'UNIQUE_VIOLATION', 'created', 'created']);
    expect(s.results[1]!.field).toBeUndefined();
    expect(s.results[1]!.error).toMatch(/^A record with the same .*Number.*Year.* already exists$/);
  });

  it('looks inside the organization of the caller', async () => {
    const declaration = { fields: { no: { unique: true }, [ORG]: { system: true } } };
    const records = [{ id: 'r1', no: 'A', [ORG]: 'o1' }, { id: 'r2', no: 'B', [ORG]: 'o2' }];
    const s = await run(store(records, declaration).p, [{ no: 'A' }, { no: 'B' }], { context: { userId: 'u1', tenantId: 'o1' } });
    expect(said(s)).toEqual(['UNIQUE_VIOLATION', 'created']);
    // With no organization the scope is not known, so nothing is claimed.
    expect(notes(await run(store(records, declaration).p, [{ no: 'A' }]))).toEqual([[NOT_CHECKED]]);
  });

  it('looks inside the company of the row, where no company is one group', async () => {
    const declaration = { fields: { no: { unique: 'company' }, [CO]: {} } };
    const records = [{ id: 'r1', no: 'A', [CO]: 'east' }, { id: 'r2', no: 'B' }];
    const rows = [{ no: 'A', [CO]: 'west' }, { no: 'A', [CO]: 'east' }, { no: 'B' }, { no: 'C' }, { no: 'C' }];
    const owningCompaniesOf = vi.fn(async ({ records: of }: Row) => of.map((r: Row) => r[CO] ?? null));
    const s = await run(store(records, declaration, { owningCompaniesOf: owningCompaniesOf as never }).p, rows);
    expect(said(s)).toEqual(['created', 'UNIQUE_VIOLATION', 'UNIQUE_VIOLATION', 'created', 'UNIQUE_VIOLATION']);
    // A host that cannot tell the company.
    expect(notes(await run(store(records, declaration).p, [{ no: 'A' }]))).toEqual([[NOT_CHECKED]]);
  });

  it('reads a blank as the create does: a plain default is compared, a computed one is not', async () => {
    const records = [{ id: 'r1', no: 'A' }];
    const no = (extra: Row) => store(records, { fields: { no: { unique: 'global', ...extra } } }).p;
    expect(said(await run(no({ defaultValue: 'A' }), [{ title: 'x' }]))).toEqual(['UNIQUE_VIOLATION']);
    for (const extra of [{ defaultValue: { dialect: 'cel', source: 'x()' } }, { type: 'formula' }, { expression: 'x' }, { options: [{ value: 'A', default: true }] }]) {
      expect(notes(await run(no(extra), [{ title: 'x' }]))).toEqual([[NOT_CHECKED]]);
    }
    for (const extra of [{}, { type: 'autonumber' }]) expect(await run(no(extra), [{ title: 'x' }])).toMatchObject({ results: [{ row: 1, ok: true, action: 'created' }] });
    // A value the write drops is not the value it stores.
    expect(said(await run(no({}), [{ no: 'A', drops: ['no'] }]))).toEqual(['created']);
  });

  it('an update keeps its own key, may take a free one, and gives up the one it leaves', async () => {
    const declaration = { fields: { no: { unique: 'global' }, year: {}, title: {} } };
    const records = [{ id: 'r1', year: '1', no: 'A' }, { id: 'r2', year: '2', no: 'B' }];
    const upsert = (rows: Row[]) => run(store(records, declaration).p, rows, { writeMode: 'upsert', matchFields: ['year'] });
    expect(said(await upsert([{ year: '1', no: 'A' }, { year: '2', no: 'A' }]))).toEqual(['updated', 'UNIQUE_VIOLATION']);
    expect(said(await upsert([{ year: '1', no: 'C' }, { year: '3', no: 'A' }, { year: '4', no: 'C' }]))).toEqual(['updated', 'created', 'UNIQUE_VIOLATION']);
  });

  it('asks nothing for an object without a unique key, or a write that is not the engine\'s', async () => {
    const plain = store([], { fields: { no: {} } });
    expect((await run(plain.p, [{ no: 'A' }])).results).toEqual([{ row: 1, ok: true, action: 'created' }]);
    const foreign = store([{ id: 'r1', no: 'A' }], NO_GLOBAL, { validateData: undefined });
    expect((await run(foreign.p, [{ no: 'A' }])).results).toEqual([{ row: 1, ok: true, action: 'created' }]);
    expect(plain.findData).not.toHaveBeenCalled();
    expect(foreign.findData).not.toHaveBeenCalled();
  });

  it('[#47218] judges the creates it holds back where the import writes them: when a name finds nothing', async () => {
    const declaration = { fields: { no: { unique: 'global' }, year: {}, title: {} } };
    const meta = new Map(metaMap).set('after', { name: 'after', type: 'lookup', reference: 'invoice', label: 'After' });
    const file = (after: string) => [{ year: '2', no: 'Z' }, { year: '3', no: 'Y', after }, { year: '1', no: 'Z' }];
    const upsert = (after: string) => run(store([{ id: 'r1', year: '1', no: 'A' }], declaration).p, file(after), { writeMode: 'upsert', matchFields: ['year'], metaMap: meta });
    const waited = await upsert('nobody');
    expect(said(waited)).toEqual(['created', 'reference_not_found', 'UNIQUE_VIOLATION']);
    expect(waited).toMatchObject({ ok: 1, errors: 2, created: 1, updated: 0 });
    // A name that finds its record holds nothing up: the update is judged first, as it is written first.
    expect(said(await upsert('r1'))).toEqual(['UNIQUE_VIOLATION', 'created', 'updated']);
  });
});
