/**
 * objectstack#46431 — what a list asks for its cells: one request per object
 * for the cells drawn together, and one more, with the new ids alone, for the
 * rows drawn later, as when a long list is scrolled. And what it keeps for them:
 * the record, once for each display field a cell asked with, and the
 * definition that names it as soon as there is one.
 */
import { describe, expect, it, vi } from 'vitest';
import { batchReferenceReads } from '../widgets/referenceBatches';
import { referenceRecordCache, referenceRecordKey } from '../widgets/referenceRecordCache';

describe('[#46431] batchReferenceReads', () => {
  it('asks once per object for one pass, and for the new ids alone in the next', async () => {
    const find = vi.fn(async (_object: string, _params: any) => ({ data: [], total: 0, hasMore: false }));
    const batches = batchReferenceReads({ find } as any, async () => undefined);
    const drawn = (object: string, ids: string[]) => ids.forEach((id) => batches.current()!.ask!(object, id));
    const askedFor = () => find.mock.calls.map(([object, params]) => [object, params.$filter.id.$in, params.$top]);

    drawn('bill', ['b1', 'b2', 'b1']);
    drawn('order', ['o1']);
    expect(batches.current()!('bill', 'b1')).toBe('pending');
    await vi.waitFor(() => expect(batches.current()!('bill', 'b1')).toBeUndefined());
    expect(askedFor()).toEqual([['bill', ['b1', 'b2'], 2], ['order', ['o1'], 1]]);

    drawn('bill', ['b2', 'b3']);
    await vi.waitFor(() => expect(batches.current()!('bill', 'b3')).toBeUndefined());
    expect(askedFor().slice(2)).toEqual([['bill', ['b3'], 1]]);
  });

  const one = { data: [{ id: 'r1', number: 'PB-1' }], total: 1, hasMore: false };
  const kept = (object: string, displayField?: string) => referenceRecordCache.get(referenceRecordKey(object, 'r1', displayField));

  it('keeps a record for each display field its cells asked with', async () => {
    const batches = batchReferenceReads({ find: async () => one } as any, async () => undefined);
    batches.current()!.ask!('fielded', 'r1', 'number');
    batches.current()!.ask!('fielded', 'r1', 'code');
    await vi.waitFor(() => expect(batches.current()!('fielded', 'r1')).toBeUndefined());
    expect(kept('fielded', 'number')).toMatchObject({ state: 'ok', record: { number: 'PB-1' } });
    expect(kept('fielded', 'code')).toMatchObject({ state: 'ok', record: { number: 'PB-1' } });
  });

  it('gives a kept record its definition when that comes after it', async () => {
    let come = (_schema: unknown) => {};
    const batches = batchReferenceReads({ find: async () => one } as any, () => new Promise((resolve) => { come = resolve; }));
    batches.current()!.ask!('late', 'r1');
    await vi.waitFor(() => expect(kept('late')).toMatchObject({ state: 'ok', schema: undefined }));
    const before = batches.current();
    come({ nameField: 'number' });
    await vi.waitFor(() => expect(kept('late')).toMatchObject({ state: 'ok', schema: { nameField: 'number' } }));
    expect(batches.current()).not.toBe(before);
  });

  it('keeps the definition the page held when reading it again fails', async () => {
    const heard = vi.fn();
    const batches = batchReferenceReads({ find: async () => one, peekObjectSchema: () => ({ nameField: 'number' }) } as any, async () => undefined);
    batches.subscribe(heard);
    batches.current()!.ask!('held', 'r1');
    await vi.waitFor(() => expect(heard).toHaveBeenCalledTimes(2));
    expect(kept('held')).toMatchObject({ state: 'ok', schema: { nameField: 'number' } });
  });
});
