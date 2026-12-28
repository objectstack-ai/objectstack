/**
 * objectstack#46431 — what a list asks for its cells: one request per object
 * for the cells drawn together, and one more, with the new ids alone, for the
 * rows drawn later, as when a long list is scrolled.
 */
import { describe, expect, it, vi } from 'vitest';
import { batchReferenceReads } from '../widgets/referenceBatches';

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
});
