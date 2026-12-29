// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The write of a sealed row leaves the row its amendment names, or the run
 * ends with an error (`./sealed-view.ts`). The whole path is pinned over
 * the real commands in `sealed-rewrites-computed.integration.test.ts`; here are
 * the faults no real deployment shows on demand.
 */

import { describe, it, expect } from 'vitest';
import { joinReports, SealedRows, sealedView } from './sealed-view.js';

type Row = Record<string, unknown>;
const OBJECT = 'app_ledger';

/** An engine over one stored row, whose write computes `twice`, and an amender that signs for exactly what it is told. */
function deployment(options: {
  twice?: (write: number) => number;
  stores?: (value: unknown) => unknown;
  /** What another session does to the row right after the write's statement. */
  meanwhile?: (row: Row) => Row;
  putBackFails?: boolean;
} = {}) {
  let writes = 0;
  const middlewares: Array<(context: any, next: () => Promise<void>) => Promise<void>> = [];
  let row: Row = { id: 'r1', qty: 2, twice: null, note: 'kept', updated_at: 'then' };
  const named: Row[] = [];
  const driver = {
    find: async () => [{ ...row }],
    update: async (_object: string, _id: string, data: Row) => {
      if (options.putBackFails) throw new Error('the connection is gone');
      row = { ...row, ...data };
    },
  };
  const engine = {
    getObject: () => ({ fields: { qty: { type: 'number' }, twice: { type: 'number' } } }),
    getDriverForObject: () => driver,
    insert: async () => ({}),
    updateEach: async (_object: string, entries: unknown[]) => ({ changed: entries.length, unchanged: [] }),
    registerMiddleware: (fn: (typeof middlewares)[number]) => { middlewares.push(fn); },
    async update(object: string, data: Row) {
      const context: any = { object, operation: 'update', data };
      const settle = async (): Promise<void> => {
        writes++;
        const image = { ...row, ...data, twice: options.twice?.(writes) ?? Number(data.qty ?? row.qty) * 2 };
        await context.postHookWriteImageCheck?.evaluate([image]);
        row = { ...image, twice: options.stores ? options.stores(image.twice) : image.twice };
        row = options.meanwhile?.(row) ?? row;
      };
      await middlewares.reduceRight<() => Promise<void>>((next, fn) => () => fn(context, next), settle)();
      return row;
    },
  };
  let vouched: Row = { ...row };
  const amender = {
    isSealed: (object: string) => object === OBJECT,
    decide: async (_object: string, _id: string, patch: Row, rows: { find(): Promise<Row[]> }) => {
      const [now] = await rows.find();
      if (JSON.stringify(now) !== JSON.stringify(vouched)) return { kind: 'refused', reason: 'it no longer matches' };
      const changed = Object.keys(patch).filter((name) => patch[name] !== now[name]);
      return changed.length === 0 ? { kind: 'none' } : { kind: 'amend', patch };
    },
    write: async (_object: string, decision: { kind: string; patch: Row }) => {
      if (decision.kind !== 'amend') return;
      named.push(decision.patch);
      vouched = { ...vouched, ...decision.patch };
    },
  };
  const rows = new SealedRows();
  const view = (apply: boolean) => sealedView(engine as never, amender as never, rows, apply);
  return { view, rows, named, stored: () => row };
}

describe('sealedView', () => {
  it('names the value the write computes, not only the one it was sent, and keeps updated_at', async () => {
    const d = deployment();
    await d.view(true).update(OBJECT, { id: 'r1', qty: 5 });
    expect(d.named).toEqual([{ qty: 5, twice: 10 }]);
    expect(d.stored()).toEqual({ id: 'r1', qty: 5, twice: 10, note: 'kept', updated_at: 'then' });
    expect([...d.rows.amended]).toEqual([`${OBJECT}/r1`]);
  });

  it('refuses a list of writes to a sealed object, on a rehearsal too, and lets one to another object through', async () => {
    const d = deployment();
    const entries = [{ where: { id: 'r1' }, data: { qty: 5 } }];
    for (const apply of [true, false]) {
      await expect(d.view(apply).updateEach(OBJECT, entries)).rejects.toThrow('written one by one, each after its amendment');
      expect(await d.view(apply).updateEach('app_open', entries)).toEqual({ changed: 1, unchanged: [] });
    }
    expect(d.stored()).toMatchObject({ qty: 2 });
  });

  it('decides the same on a rehearsal, and stores nothing', async () => {
    const d = deployment();
    await d.view(false).update(OBJECT, { id: 'r1', qty: 5 });
    expect(d.rows.amended.size).toBe(1);
    expect(d.named).toEqual([]);
    expect(d.stored()).toMatchObject({ qty: 2, twice: null });
  });

  it('a write that would store another value than the one named stores nothing, and the run stops there', async () => {
    const d = deployment({ twice: (write) => write });
    const view = d.view(true);
    await expect(view.update(OBJECT, { id: 'r1', qty: 5 })).rejects.toThrow('another value in twice');
    expect(d.stored()).toMatchObject({ qty: 2, twice: null });
    expect(d.rows.stopped?.message).toContain(`Stopped at sealed row ${OBJECT} r1`);
    await expect(view.update(OBJECT, { id: 'r1', qty: 6 })).rejects.toBe(d.rows.stopped);
    await expect(view.updateEach('app_open', [{ where: { id: 'o1' }, data: { qty: 6 } }])).rejects.toBe(d.rows.stopped);
  });

  it('another session wrote the row meanwhile: only what this run wrote is put back, and the run stops', async () => {
    const d = deployment({ meanwhile: (row) => ({ ...row, note: 'theirs', updated_at: 'now' }) });
    await expect(d.view(true).update(OBJECT, { id: 'r1', qty: 5 })).rejects.toThrow('What this run wrote was put back. Changed by something else, and left so: note, updated_at.');
    expect(d.stored()).toEqual({ id: 'r1', qty: 2, twice: null, note: 'theirs', updated_at: 'now' });
    expect(d.rows.stopped).toBeDefined();
  });

  it('a column this run wrote that holds another value by now is left, and named', async () => {
    const d = deployment({ stores: (value) => Number(value) + 0.5 });
    await expect(d.view(true).update(OBJECT, { id: 'r1', qty: 5 })).rejects.toThrow('Not put back, because it holds a value this run did not send: twice.');
    expect(d.stored()).toEqual({ id: 'r1', qty: 2, twice: 10.5, note: 'kept', updated_at: 'then' });
  });

  it('a put-back that fails still stops the run, and says so', async () => {
    const d = deployment({ meanwhile: (row) => ({ ...row, note: 'theirs' }), putBackFails: true });
    const view = d.view(true);
    await expect(view.update(OBJECT, { id: 'r1', qty: 5 })).rejects.toThrow('What this run wrote (qty, twice) could not be put back: the connection is gone.');
    await expect(view.update(OBJECT, { id: 'r1', qty: 6 })).rejects.toBe(d.rows.stopped);
    expect(d.stored()).toMatchObject({ qty: 5 });
  });
});

describe('joinReports', () => {
  it('adds the counts, joins the lists, and keeps a flag either half raised', () => {
    expect(joinReports(
      { scanned: 2, failures: ['a'], truncated: true, applied: true, changed: false },
      { scanned: 3, failures: ['b'], truncated: false, applied: true, changed: false },
    )).toEqual({ scanned: 5, failures: ['a', 'b'], truncated: true, applied: true, changed: false });
  });
});
