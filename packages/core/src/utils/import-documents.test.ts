// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/** [#44963] `runDocumentImport` against a store held in memory; a real stack is in `packages/qa/dogfood/test/import-documents-44963.dogfood.test.ts`. */

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { IMPORT_DOCUMENT_MAX_LINES, runDocumentImport, type RunDocumentImportOptions } from './import-documents.js';
import type { ExportFieldMeta } from './import-field-meta.js';

type Row = Record<string, any>;

const fields = (...of: ExportFieldMeta[]) => new Map(of.map((f) => [f.name, f]));
const ORDER = fields(
  { name: 'no', type: 'text', label: 'Order No.' },
  { name: 'kind', type: 'select', label: 'Kind', options: [{ label: 'Sale', value: 'sale' }, { label: 'Return', value: 'return' }] },
  { name: 'note', type: 'text', label: 'Note' }, { name: 'status', type: 'text', label: 'Status' },
);
const LINE = fields({ name: 'product', type: 'text', label: 'Product' }, { name: 'qty', type: 'number', label: 'Quantity' });

/** Orders and lines, with transactions that put everything back when their callback throws. */
class Store {
  orders: Row[] = [];
  lines: Row[] = [];
  calls: string[] = [];
  opened = 0;
  /** What the write of a line answers with, by product; thrown, or returned as the row's own outcome. */
  refuse: (line: Row, together: boolean) => unknown = () => undefined;
  together = true;

  private of = (object: string) => (object === 'order' ? this.orders : this.lines);
  private add(object: string, data: Row): Row {
    const record = { ...data, id: data.id ?? `${object}-${this.of(object).length + 1}` };
    this.of(object).push(record);
    return record;
  }

  get protocol(): any {
    const p: any = {
      findData: async ({ object, query }: Row) => ({
        records: this.of(object).filter((r) => Object.entries(query.where ?? {}).every(([f, v]) => r[f] === v))
          .slice(query.offset ?? 0, (query.offset ?? 0) + (query.limit ?? 1000)),
      }),
      createData: async ({ object, data }: Row) => {
        this.calls.push(`create ${object}`);
        const refused = object === 'line' ? this.refuse(data, false) : undefined;
        if (refused) throw refused;
        const record = this.add(object, data);
        return { id: record.id, record };
      },
      updateData: async ({ object, id, data }: Row) => {
        this.calls.push(`update ${object}`);
        return { id, record: Object.assign(this.of(object).find((r) => r.id === id)!, data) };
      },
      deleteData: async ({ object, id }: Row) => {
        this.calls.push(`delete ${object}`);
        this.lines = this.lines.filter((l) => l.id !== id);
      },
      insertManyData: async ({ object, records }: Row) => {
        this.calls.push(`create ${records.length} ${object}`);
        return {
          outcomes: records.map((r: Row) => {
            const error = this.refuse(r, true);
            return error ? { ok: false, error } : { ok: true, record: this.add(object, r) };
          }),
        };
      },
    };
    if (!this.together) delete p.insertManyData;
    return p;
  }

  unit = async <T>(context: any, write: (ctx: any) => Promise<T>): Promise<T> => {
    this.opened++;
    const kept = [structuredClone(this.orders), structuredClone(this.lines)];
    try {
      return await write(context);
    } catch (error) {
      [this.orders, this.lines] = kept as [Row[], Row[]];
      throw error;
    }
  };
}

let store: Store;
beforeEach(() => { store = new Store(); });

/** Import rows of `[no, kind, note, product, qty]`; a blank cell is `''`. */
const load = (cells: Array<[no: string, kind: string, note: string, product: string, qty: string | number]>, more: Partial<RunDocumentImportOptions> = {}) =>
  runDocumentImport({
    p: store.protocol, unit: store.unit, objectName: 'order', documentLabel: 'Order', metaMap: ORDER, writeMode: 'upsert', matchFields: ['no'],
    rows: cells.map(([no, kind, note]) => ({ no, kind, note })), filled: cells.map((c) => c.slice(0, 3).some((v) => v !== '')),
    lines: {
      objectName: 'line', relationshipField: 'order', metaMap: LINE, requiredFields: new Set(['product']),
      rows: cells.map(([, , , product, qty]) => ({ product, qty })), filled: cells.map((c) => c.slice(3).some((v) => v !== '')),
    },
    dryRun: false, runAutomations: true, trimWhitespace: true, createMissingOptions: false, ...more,
  } as RunDocumentImportOptions);

const codes = (summary: { results: Row[] }) => summary.results.map((r) => r.code ?? r.action);
const linesOf = (no: string) => store.lines.filter((l) => l.order === store.orders.find((o) => o.no === no)?.id).map((l) => l.product);

describe('which rows are one document', () => {
  it('two spellings of one value agree, and a blank after the first row says nothing', async () => {
    const done = await load([['A', 'Sale', 'x', 'p1', 1], [' A ', 'sale', '', 'p2', 1], ['A', '', 'x', 'p3', 1]]);
    expect(codes(done)).toEqual(['created', 'created', 'created']);
    expect(linesOf('A')).toEqual(['p1', 'p2', 'p3']);
    expect(store.orders).toEqual([expect.objectContaining({ no: 'A', kind: 'sale', note: 'x' })]);
  });

  it('without a key, a row that repeats the cells above goes on, and any other starts a document', async () => {
    const done = await load(
      [['', 'Sale', 'x', 'p1', 1], ['', 'Sale', 'x', 'p2', 1], ['', 'Sale', 'y', 'p3', 1], ['', '', '', 'p4', 1]],
      { writeMode: 'insert', matchFields: [] },
    );
    expect(done.documents).toMatchObject({ total: 2, created: 2 });
    expect(store.lines.map((l) => [l.product, l.order])).toEqual([
      ['p1', store.orders[0]!.id], ['p2', store.orders[0]!.id], ['p3', store.orders[1]!.id], ['p4', store.orders[1]!.id],
    ]);
  });

  it('a document with more lines than one import writes is refused before anything is read or written', async () => {
    const many = Array.from({ length: IMPORT_DOCUMENT_MAX_LINES + 1 }, (_, i): [string, string, string, string, number] => [i ? '' : 'A', '', '', `p${i}`, 1]);
    const done = await load([...many, ['B', '', '', 'p', 1]]);
    expect(done.documents).toMatchObject({ created: 1, failed: 1 });
    expect(done.results[0]).toMatchObject({ code: 'DOCUMENT_ROWS_INVALID', error: expect.stringContaining(String(IMPORT_DOCUMENT_MAX_LINES)) });
    expect(done.results[1]).toMatchObject({ code: 'DOCUMENT_REFUSED' });
    expect(store.orders.map((o) => o.no)).toEqual(['B']);
  });
});

describe('writing one document', () => {
  it.each([[true, 'order-1'], [false, expect.stringMatching(/^[0-9a-f]{8}-/)]])('[#46593] an external object, its `id` required: %s. A document that owes its key gets none made up', async (required, id) => {
    const declared = { name: 'order', external: { remoteName: 'orders' }, fields: { id: { type: 'text', required } } };
    const done = await load([['A', '', '', 'p1', 1]], { p: { ...store.protocol, getMetaItem: async () => ({ item: declared }) } });
    expect(codes(done)).toEqual(['created']);
    // The store numbers a document that comes without an id.
    expect(store.orders.map((o) => o.id)).toEqual([id]);
  });

  it('[#45679] a stored document is not written its own key, and the dry run judges the same row', async () => {
    store.orders = [{ id: 'o1', no: 'A', note: 'old' }];
    const p = store.protocol;
    p.updateData = vi.fn(p.updateData);
    p.validateData = vi.fn(async ({ data }: Row) => ({ results: data.map(() => ({ valid: true, errors: [], warnings: [] })) }));
    for (const dryRun of [true, false]) expect(codes(await load([['A', '', 'new', 'p1', 1]], { p, dryRun }))).toEqual(['updated']);
    expect(p.validateData.mock.calls[0][0]).toMatchObject({ object: 'order', mode: 'update' });
    expect(p.validateData.mock.calls[0][0].data).toEqual([{ id: 'o1', note: 'new' }]);
    expect(p.updateData.mock.calls.map(([args]: [Row]) => args.data)).toEqual([{ note: 'new' }]);
    expect(store.orders).toEqual([{ id: 'o1', no: 'A', note: 'new' }]);
  });

  it('an insert whose mapping has a key refuses a document that leaves it blank, on a dry run too', async () => {
    for (const dryRun of [true, false]) {
      const done = await load([['', 'Sale', '', 'p1', 1], ['B', 'Sale', '', 'p1', 1]], { writeMode: 'insert', dryRun });
      expect(codes(done)).toEqual(['BLANK_MATCH_KEY', 'created']);
    }
    expect(store.orders.map((o) => o.no)).toEqual(['B']);
  });

  it('deletes the stored lines, then writes the document, then its lines; the values that close it go last', async () => {
    await load([['A', '', '', 'old', 1]]);
    store.calls = [];
    await load([['A', '', 'open', 'p1', 1], ['', '', '', 'p2', 1]], { closedStates: { note: ['done'] } });
    expect(store.calls).toEqual(['delete line', 'update order', 'create 2 line']);
    store.calls = [];
    await load([['A', '', 'done', 'p3', 1]], { closedStates: { note: ['done'] } });
    expect(store.calls).toEqual(['delete line', 'delete line', 'update order', 'create 1 line', 'update order']);
    // A new one that is closed from the start is made open; a historical import writes it once, as its dates were given.
    for (const [no, treatAsHistorical, calls] of [['B', false, ['create order', 'create 1 line', 'update order']], ['C', true, ['create order', 'create 1 line']]] as const) {
      store.calls = [];
      await load([[no, '', 'done', 'p3', 1]], { closedStates: { note: ['done'] }, treatAsHistorical });
      expect(store.calls).toEqual(calls);
      expect(store.orders.at(-1)).toMatchObject({ no, note: 'done' });
    }
  });

  it('deletes the stored lines with one write, and by id those it passed over, so that one refuses for itself', async () => {
    await load([['A', '', '', 'p1', 1], ['', '', '', 'p2', 1]]);
    const protocol = { ...store.protocol, deleteData: async ({ id }: Row) => { throw Object.assign(new Error(`${id} stays`), { code: 'PERMISSION_DENIED' }); } };
    const deleteLines = (go: number) => async (ids: string[]) => { store.lines = store.lines.filter((l) => !ids.slice(0, go).includes(l.id)); return go; };
    const refused = await load([['A', '', '', 'p3', 1]], { p: protocol, deleteLines: deleteLines(1) });
    expect(refused.results[0]).toMatchObject({ code: 'PERMISSION_DENIED', error: expect.stringContaining('line-2 stays') });
    expect(store.lines.map((l) => l.product)).toEqual(['p1', 'p2']);
    expect((await load([['A', '', '', 'p3', 1]], { p: protocol, deleteLines: deleteLines(2) })).lines).toEqual({ created: 1, deleted: 2 });
  });

  it('names every bad line of one call, and undoes the whole document', async () => {
    store.refuse = (line) => (line.qty > 5 ? Object.assign(new Error('too many'), { code: 'VALIDATION_FAILED' }) : undefined);
    const done = await load([['A', '', '', 'p1', 9], ['', '', '', 'p2', 1], ['', '', '', 'p3', 9]]);
    expect(codes(done)).toEqual(['VALIDATION_FAILED', 'DOCUMENT_REFUSED', 'VALIDATION_FAILED']);
    expect(done.results[1]!.error).toContain('row 1, 3');
    expect([store.orders, store.lines]).toEqual([[], []]);
  });

  it('writes line by line when the lines are refused together and nothing says which one', async () => {
    const aborted = Object.assign(new Error('current transaction is aborted, commands ignored until end of transaction block'), { code: '25P02' });
    const taken = Object.assign(new Error('duplicate serial'), { code: 'UNIQUE_VIOLATION' });
    let failed = false;
    store.refuse = (line, together) => {
      if (together) return aborted;
      if (failed) return aborted;
      if (line.product !== 'p2') return undefined;
      failed = true;
      return taken;
    };
    const done = await load([['A', '', '', 'p1', 1], ['', '', '', 'p2', 1], ['', '', '', 'p3', 1]]);
    expect(done.results.map((r) => r.code)).toEqual(['DOCUMENT_REFUSED', expect.not.stringContaining('25P02'), 'DOCUMENT_REFUSED']);
    expect(done.results[0]!.error).toContain('row 2');
    expect(store.opened).toBe(2);
    expect(store.orders).toEqual([]);
  });

  it('writes line by line through a protocol that takes one record at a time', async () => {
    store.together = false;
    await load([['A', '', '', 'p1', 1], ['', '', '', 'p2', 1]]);
    expect(store.calls).toEqual(['create order', 'create line', 'create line']);
  });
});

describe('when the database answers badly', () => {
  const lost = () => Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' });

  it('a connection lost before the commit: the whole document again, once written', async () => {
    let first = true;
    store.refuse = () => { if (!first) return undefined; first = false; throw lost(); };
    const done = await load([['A', '', '', 'p1', 1], ['', '', '', 'p2', 1]]);
    expect(done.documents).toMatchObject({ created: 1, failed: 0 });
    expect(store.opened).toBe(2);
    expect([store.orders.length, linesOf('A')]).toEqual([1, ['p1', 'p2']]);
  });

  it('a commit that is never confirmed is not sent again, and the rows say so', async () => {
    let opened = 0;
    const unit = async (ctx: any, write: any) => { opened++; await write(ctx); throw Object.assign(new Error('socket hang up'), { code: 'ECONNRESET' }); };
    const done = await load([['A', '', '', 'p1', 1], ['B', '', '', 'p1', 1]], { unit });
    expect(codes(done)).toEqual(['IMPORT_ROW_OUTCOME_UNKNOWN', 'IMPORT_ROW_OUTCOME_UNKNOWN']);
    expect(opened).toBe(2);
  });
});

describe('undo, progress and cancel', () => {
  it('a new document is announced before it is written, and an undo names documents only', async () => {
    const announced: string[][] = [];
    const undoLog = { created: [] as string[], updated: [] };
    const done = await load([['A', '', '', 'p1', 1], ['', '', '', 'p2', 1], ['B', '', '', 'p1', 1]], {
      captureUndo: true, undoLog, onBeforeCreate: async (ids) => { announced.push([...ids]); },
    });
    expect(announced).toEqual([store.orders.map((o) => o.id)]);
    expect(done.undoLog).toEqual({ created: store.orders.map((o) => o.id), updated: [] });
  });

  it('[#47314] a new document gets the id the driver makes, asked for once', async () => {
    const asked: unknown[] = [];
    const makeKeys = async ({ object, count }: Row) => { asked.push([object, count]); return Array.from({ length: count }, (_, i) => `key-${i}`); };
    const done = await load([['A', '', '', 'p1', 1], ['B', '', '', 'p1', 1]], { p: { ...store.protocol, makeKeys } });
    expect(asked).toEqual([['order', 2]]);
    expect(store.orders.map((o) => o.id)).toEqual(['key-0', 'key-1']);
    expect(done.documents).toMatchObject({ created: 2, failed: 0 });
  });

  it('the log is emptied, and stored so, before the first stored document changes; it returns when that document is refused', async () => {
    await load([['A', '', '', 'p1', 1]]);
    const undoLog = { created: [] as string[], updated: [] };
    const seen: string[] = [];
    const onBeforeCreate = async (ids: readonly string[]) => { seen.push(`${ids.length} announced, ${undoLog.created.length} kept`); };
    store.refuse = (line) => (line.product === 'bad' ? new Error('no') : undefined);
    const refused = await load([['B', '', '', 'p1', 1], ['A', '', '', 'bad', 1]], { captureUndo: true, undoLog, onBeforeCreate });
    expect(refused.undoLog?.created).toEqual([store.orders.find((o) => o.no === 'B')!.id]);
    expect(seen.at(-1)).toBe('0 announced, 0 kept');

    undoLog.created.length = 0;
    const changed = await load([['C', '', '', 'p1', 1], ['A', '', '', 'p2', 1], ['D', '', '', 'p1', 1]], { captureUndo: true, undoLog, onBeforeCreate });
    expect(changed.undoLog).toBeUndefined();
    expect(undoLog.created).toEqual([]);
  });

  it('stops between two documents, never inside one', async () => {
    const onProgress = vi.fn();
    const done = await load(
      [['A', '', '', 'p1', 1], ['', '', '', 'p2', 1], ['', '', '', 'p3', 1], ['B', '', '', 'p1', 1]],
      { progressEvery: 2, onProgress, shouldCancel: async () => true },
    );
    expect(done).toMatchObject({ cancelled: true, processed: 3, created: 3, total: 4 });
    expect(onProgress).toHaveBeenCalledWith(expect.objectContaining({ processed: 3, total: 4 }));
    expect(linesOf('A')).toHaveLength(3);
    expect(store.orders).toHaveLength(1);
  });
});

describe('the dry run', () => {
  it('judges a line by what it says itself: not by its document, nor by a rule that reads it', async () => {
    const p = store.protocol;
    p.validateData = vi.fn(async ({ object, data }: Row) => ({
      results: data.map((d: Row) => {
        const errors = object === 'order' ? [] : [
          { field: 'order', code: 'required', message: 'Order is required' },
          { field: 'price', code: 'required', message: 'Price is required for this kind of order' },
          { field: '_record', code: 'rule_violation', message: 'Not on a return' },
          ...(d.product == null ? [{ field: 'product', code: 'required', message: 'Product is required' }] : []),
        ];
        return { valid: errors.length === 0, errors };
      }),
    }));
    const done = await load([['A', '', '', 'p1', 1], ['B', '', '', '', 1]], { dryRun: true, p });
    expect(codes(done)).toEqual(['created', 'required']);
    expect(done.results[1]!.error).toBe('Product is required');
    // adr0112-ok: D6 — the code of a dry run's warning on a field, not the error catalog
    expect(done.results[0]!.warnings).toEqual([expect.objectContaining({ code: 'judged_on_import' })]);
    expect([store.opened, store.calls]).toEqual([0, []]);
  });
});

describe('[#44091] a key that is unique inside a company', () => {
  const CO = 'owning_company_id';
  const meta = new Map(ORDER).set(CO, { name: CO, type: 'text', label: 'Company' });
  /** Rows of `[company, no, note, product]`, matched by the number inside a company; a row without a company is East's. */
  const loadIn = (cells: Array<[company: string, no: string, note: string, product: string]>, more: Partial<RunDocumentImportOptions> = {}, over: Row = {}) => {
    const p = store.protocol;
    const { findData } = p;
    // The store reads "nothing in the field" as the platform's `$empty` asks it.
    p.findData = (args: Row) => findData({ ...args, query: { ...args.query, where: Object.fromEntries(Object.entries(args.query.where ?? {}).map(([f, v]) => [f, v && typeof v === 'object' ? null : v])) } });
    p.getMetaItem = async ({ name }: Row) => ({ type: 'object', name, item: { name, fields: { no: { unique: 'company' } } } });
    p.owningCompaniesOf = async ({ records }: Row) => records.map((r: Row) => (r[CO] === 'none' ? null : r[CO] ?? 'east'));
    return load(cells.map(([, no, note, product]) => [no, '', note, product, 1]), {
      p: { ...p, ...over }, metaMap: meta, rows: cells.map(([company, no, note]) => ({ [CO]: company, no, note })),
      filled: cells.map((c) => c.slice(0, 3).some((v) => v !== '')), ...more,
    });
  };
  const notes = () => Object.fromEntries(store.orders.map((o) => [o.id, o.note]));

  it('one number under each other in two companies is two documents, and each updates its own', async () => {
    store.orders = [{ id: 'e', no: '1', [CO]: 'east' }, { id: 's', no: '1', [CO]: 'south' }, { id: 'n', no: '1', [CO]: null }];
    for (const dryRun of [true, false]) {
      const done = await loadIn([['east', '1', 'E', 'p1'], ['south', '1', 'S', 'p2'], ['', '', '', 'p3'], ['none', '1', 'N', 'p4']], { dryRun });
      expect(codes(done)).toEqual(['updated', 'updated', 'updated', 'updated']);
      expect(done.documents).toMatchObject({ total: 3, updated: 3 });
    }
    expect(notes()).toEqual({ e: 'E', s: 'S', n: 'N' });
    expect(store.orders.map((o) => o[CO])).toEqual(['east', 'south', null]);
    expect(store.lines.map((l) => [l.order, l.product])).toEqual([['e', 'p1'], ['s', 'p2'], ['s', 'p3'], ['n', 'p4']]);
  });

  it('a row that repeats the number and leaves the company blank is of the document above', async () => {
    const done = await loadIn([['south', '1', '', 'p1'], ['', '1', '', 'p2'], ['', '2', '', 'p3']]);
    expect(done.documents).toMatchObject({ total: 2, created: 2 });
    expect(store.orders.map((o) => [o[CO], o.no])).toEqual([['south', '1'], [undefined, '2']]);
    expect(store.lines.map((l) => l.product)).toEqual(['p1', 'p2', 'p3']);
  });

  it('a document that stands twice in the file is refused inside one company, not across two', async () => {
    const done = await loadIn([['east', '1', '', 'p1'], ['south', '1', '', 'p2'], ['east', '1', '', 'p3']]);
    expect(done.documents).toMatchObject({ total: 3, created: 1, failed: 2 });
    expect(done.results[0]!.error).toContain('1, 3');
    expect(store.orders.map((o) => o[CO])).toEqual(['south']);
  });

  it('a company known only in the document\'s own turn: a record this import has written is not written again, in any order', async () => {
    const byNote = new Map(meta).set('above', { name: 'above', type: 'lookup', reference: 'order', displayField: 'note', label: 'Above' });
    const P = ['7', 'P', '', 'x'], late = ['1', 'late', 'P', 'a'], gap = ['9', 'gap', '', 'y'], plain = ['1', 'plain', '', 'b'];
    for (const [cells, note, product] of [[[P, late, gap, plain], 'late', 'a'], [[P, plain, gap, late], 'plain', 'b']] as const) {
      store = new Store();
      store.orders = [{ id: 'e', no: '1', note: 'old', [CO]: 'east' }];
      const done = await loadIn(cells.map(([no, text, , item]) => ['', no!, text!, item!]), {
        metaMap: byNote, rows: cells.map(([no, text, above]) => ({ no, note: text, above })),
      });
      expect(codes(done)).toEqual(['created', 'updated', 'created', 'DOCUMENT_ROWS_INVALID']);
      expect(done.results[3]!.error).toMatch(/^The Order is already written from row 2 of the file/);
      expect(notes().e).toBe(note);
      expect(store.lines.filter((l) => l.order === 'e').map((l) => l.product)).toEqual([product]);
    }
  });

  it('a blank cell of a row that repeats the number is read with the document\'s own', async () => {
    const asked = vi.fn(async ({ records }: Row) => records.map((r: Row) => r[CO] ?? 'east'));
    const done = await loadIn([['south', '1', 'S', 'p1'], ['', '1', ' S', 'p2'], ['', '1', 'other', 'p3']], {}, { owningCompaniesOf: asked });
    // The third row says another note, not another company: one document whose rows disagree.
    expect(done.documents).toMatchObject({ total: 1, failed: 1 });
    expect(done.results[0]!.error).toMatch(/do not agree/);
  });

  it('a declaration that cannot be read: the one the caller read says that the number is unique inside a company', async () => {
    store.orders = [{ id: 's', no: '1', note: 'old', [CO]: 'south' }];
    const done = await loadIn([['east', '1', 'E', 'p1']], { declaration: { fields: { no: { unique: 'company' } } } }, { getMetaItem: async () => { throw new Error('busy'); } });
    expect(codes(done)).toEqual(['created']);
    expect(notes().s).toBe('old');
  });

  it('a protocol that cannot tell the company imports no such document', async () => {
    store.orders = [{ id: 'e', no: '1', note: 'old', [CO]: 'east' }];
    const done = await loadIn([['east', '1', 'E', 'p1']], {}, { owningCompaniesOf: undefined });
    expect(done.documents).toMatchObject({ failed: 1 });
    expect(notes()).toEqual({ e: 'old' });
  });
});
