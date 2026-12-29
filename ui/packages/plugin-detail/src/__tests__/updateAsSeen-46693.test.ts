/**
 * A gesture's write is refused only where somebody else changed the same field
 * (objectstack#46693).
 */
import { describe, it, expect, vi } from 'vitest';
import { currentValuesOf, updateAsSeen } from '../updateAsSeen';

const stale = (currentRecord: unknown, currentVersion: unknown = 'v2') =>
  Object.assign(new Error('Record was modified by another user'), {
    name: 'ConcurrentUpdateError', code: 'CONCURRENT_UPDATE', currentVersion, currentRecord,
  });

/** Refuses the first `refusals.length` writes with them, in turn. */
function source(...refusals: unknown[]) {
  const update = vi.fn(async (..._args: unknown[]) => {
    const refusal = refusals.shift();
    if (refusal) throw refusal;
    return {};
  });
  return { update, dataSource: { update } as never };
}

const base = { objectName: 'task', recordId: 't1' };

describe('updateAsSeen', () => {
  it('sends the version that was seen, and none for a record without one', async () => {
    const a = source();
    await updateAsSeen({ ...base, dataSource: a.dataSource, patch: { s: 'b' }, seen: { s: 'a', updated_at: 'v1' } });
    expect(a.update.mock.calls).toEqual([['task', 't1', { s: 'b' }, { ifMatch: 'v1' }]]);
    const b = source();
    await updateAsSeen({ ...base, dataSource: b.dataSource, patch: { s: 'b' }, seen: { s: 'a' } });
    expect(b.update.mock.calls).toEqual([['task', 't1', { s: 'b' }]]);
  });

  it('writes once more on the current version when only other fields changed', async () => {
    const { update, dataSource } = source(stale({ s: 'a', other: 'theirs' }));
    await expect(updateAsSeen({ ...base, dataSource, patch: { s: 'b' }, seen: { s: 'a', updated_at: 'v1' } })).resolves.toBe('written');
    expect(update.mock.calls[1]).toEqual(['task', 't1', { s: 'b' }, { ifMatch: 'v2' }]);
  });

  it('throws the refusal and writes nothing when the field itself changed', async () => {
    const refusal = stale({ s: 'c', updated_at: 'v2' });
    const { update, dataSource } = source(refusal);
    await expect(updateAsSeen({ ...base, dataSource, patch: { s: 'b' }, seen: { s: 'a', updated_at: 'v1' } })).rejects.toBe(refusal);
    expect(update).toHaveBeenCalledTimes(1);
    expect(currentValuesOf(refusal, { s: 'b' })).toEqual({ s: 'c', updated_at: 'v2' });
  });

  it('has nothing left to write when they made the same change', async () => {
    const { update, dataSource } = source(stale({ s: 'b' }));
    await expect(updateAsSeen({ ...base, dataSource, patch: { s: 'b' }, seen: { s: 'a', updated_at: 'v1' } })).resolves.toBe('written');
    expect(update).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['no current record', stale(null)],
    ['no current version', stale({ s: 'a' }, null)],
    ['a record without the written field', stale({ other: 1 })],
    ['another refusal', Object.assign(new Error('no'), { code: 'FORBIDDEN' })],
  ])('throws on %s', async (_name, refusal) => {
    const { update, dataSource } = source(refusal);
    await expect(updateAsSeen({ ...base, dataSource, patch: { s: 'b' }, seen: { s: 'a', updated_at: 'v1' } })).rejects.toBe(refusal);
    expect(update).toHaveBeenCalledTimes(1);
  });

  it('gives up when the second write is stale too', async () => {
    const second = stale({ s: 'c' }, 'v3');
    const { update, dataSource } = source(stale({ s: 'a' }), second);
    await expect(updateAsSeen({ ...base, dataSource, patch: { s: 'b' }, seen: { s: 'a', updated_at: 'v1' } })).rejects.toBe(second);
    expect(update).toHaveBeenCalledTimes(2);
  });

  it('does not write over a lock the current record closes', async () => {
    const { update, dataSource } = source(stale({ s: 'a', closed: true }));
    const outcome = await updateAsSeen({
      ...base, dataSource, patch: { s: 'b' }, seen: { s: 'a', updated_at: 'v1' }, lockedOver: (now) => now.closed === true,
    });
    expect(outcome).toBe('locked');
    expect(update).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['an expanded reference and its key', { id: 'u1', name: 'Ann' }, 'u1'],
    ['a missing value and null', undefined, null],
    ['a number and its text', 40, '40'],
    ['two spellings of one moment', '2026-12-01T09:00:00.000Z', '2026-12-01T09:00:00Z'],
    ['a day and that day at midnight', '2026-12-01', '2026-12-01T00:00:00.000Z'],
    ['two equal lists', ['a', 'b'], ['a', 'b']],
  ])('reads %s as unchanged', async (_name, seen, now) => {
    const { update, dataSource } = source(stale({ s: now }));
    await updateAsSeen({ ...base, dataSource, patch: { s: 'b' }, seen: { s: seen, updated_at: 'v1' } });
    expect(update).toHaveBeenCalledTimes(2);
  });

  it.each([
    ['another moment', '2026-12-01T09:00:00.000Z', '2026-12-01T10:00:00.000Z'],
    ['another day', '2026-12-01', '2026-12-02'],
    ['a longer list', ['a'], ['a', 'c']],
    ['a value where there was none', null, 'c'],
  ])('reads %s as changed', async (_name, seen, now) => {
    const { update, dataSource } = source(stale({ s: now }));
    await expect(updateAsSeen({ ...base, dataSource, patch: { s: 'b' }, seen: { s: seen, updated_at: 'v1' } })).rejects.toThrow();
    expect(update).toHaveBeenCalledTimes(1);
  });
});

describe('quick moves of one record', () => {
  /** One stored record; each write is answered only after a turn, as over a network. */
  function stored(field: string) {
    let row: Record<string, unknown> = { s: field, updated_at: 'v1' };
    let version = 1;
    const save = (patch: Record<string, unknown>) => {
      version += 1;
      row = { ...row, ...patch, updated_at: `v${version}` };
    };
    const update = vi.fn(async (_o: string, _id: string, patch: Record<string, unknown>, opts?: { ifMatch?: string }) => {
      await new Promise((resolve) => setTimeout(resolve, 5));
      if (opts?.ifMatch && opts.ifMatch !== row.updated_at) throw stale({ ...row }, row.updated_at);
      save(patch);
      return {};
    });
    return { update, theirs: save, now: () => row, dataSource: { update } as never };
  }

  it('stores the last one after somebody changed another field', async () => {
    const s = stored('a');
    s.theirs({ other: 'theirs' });
    const wrong = updateAsSeen({ ...base, dataSource: s.dataSource, patch: { s: 'b' }, seen: { s: 'a', updated_at: 'v1' } });
    const back = updateAsSeen({ ...base, dataSource: s.dataSource, patch: { s: 'a' }, seen: { s: 'b', updated_at: 'v1' } });
    await Promise.all([wrong, back]);
    expect(s.now()).toMatchObject({ s: 'a', other: 'theirs' });
  });

  it('stores the last one when the moves before it were not read back', async () => {
    const s = stored('a');
    const move = (from: string, to: string) =>
      updateAsSeen({ ...base, dataSource: s.dataSource, patch: { s: to }, seen: { s: from, updated_at: 'v1' } });
    await move('a', 'b');
    await Promise.all([move('b', 'a'), move('a', 'b')]);
    expect(s.now().s).toBe('b');
  });

  it('goes on after a refused one, and does not hold up another record', async () => {
    const s = stored('a');
    s.theirs({ s: 'c' });
    const refused = updateAsSeen({ ...base, dataSource: s.dataSource, patch: { s: 'b' }, seen: { s: 'a', updated_at: 'v1' } });
    const next = updateAsSeen({ ...base, dataSource: s.dataSource, patch: { t: 1 }, seen: { t: null, updated_at: 'v1' } });
    void updateAsSeen({ ...base, recordId: 't2', dataSource: s.dataSource, patch: { u: 1 }, seen: {} });
    expect(s.update.mock.calls.map((c) => c[1])).toEqual(['t1', 't2']);
    await expect(refused).rejects.toThrow();
    // The refused record has no `t` to compare, so this one is refused too, after its turn.
    await expect(next).rejects.toThrow();
    expect(s.now().s).toBe('c');
  });
});
