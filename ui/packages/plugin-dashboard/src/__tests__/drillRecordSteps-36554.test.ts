/**
 * objectstack-ai/objectstack#36554 — the step set a drilled record's page is
 * handed (`drillRecordOrigin`): the drill's whole result, read by the drill
 * list's own query for ids alone, bounded; the rows drawn when nothing more
 * is owed or the read cannot be trusted.
 */
import { describe, it, expect, vi } from 'vitest';
import { DRILL_RECORD_STEP_CAP, drillRecordOrigin } from '../drillRecordSteps';

/** A data source over `count` rows d1…dN that honours `$top` / `$skip` and answers the match count. */
function source(count: number) {
  const ids = Array.from({ length: count }, (_, i) => `d${i + 1}`);
  return {
    find: vi.fn(async (_object: string, params: { $top?: number; $skip?: number } = {}) => {
      const skip = params.$skip ?? 0;
      const top = params.$top ?? count;
      return { data: ids.slice(skip, skip + top).map((id) => ({ id })), total: count };
    }),
  };
}

const QUERY = {
  $filter: ['stage', '=', 'negotiation'],
  $orderby: [{ field: 'amount', order: 'desc' }],
  $search: 'acme',
  $searchFields: ['name'],
  $select: ['name', 'stage', 'amount'],
  $expand: ['account'],
  $expandFields: { account: { object: 'account', fields: ['id', 'name'] } },
  $top: 2,
  $skip: 0,
};

describe('drillRecordOrigin (#36554)', () => {
  it('reads the whole result by the list\'s query, ids only, when the count exceeds the rows drawn', async () => {
    const ds = source(40);
    const origin = await drillRecordOrigin({
      dataSource: ds, objectName: 'deal', recordId: 'd2', drawn: ['d1', 'd2'], total: 40, findParams: QUERY,
    });
    expect(origin).toEqual({ siblings: Array.from({ length: 40 }, (_, i) => `d${i + 1}`), total: 40 });
    expect(ds.find).toHaveBeenCalledTimes(1);
    const [object, params] = ds.find.mock.calls[0];
    expect(object).toBe('deal');
    expect(params).toEqual({
      $filter: QUERY.$filter,
      // The list's sort, with the record id as the last tiebreaker.
      $orderby: [...QUERY.$orderby, { field: 'id', order: 'asc' }],
      $search: 'acme',
      $searchFields: ['name'],
      $select: ['id'],
      $top: 100,
    });
  });

  it('reads from the start when the rows drawn are a later page, so the count says where the record sits', async () => {
    const ds = source(6);
    const origin = await drillRecordOrigin({
      dataSource: ds, objectName: 'deal', recordId: 'd5', drawn: ['d5', 'd6'], total: 6, findParams: { ...QUERY, $skip: 4 },
    });
    expect(origin.siblings).toEqual(['d1', 'd2', 'd3', 'd4', 'd5', 'd6']);
    expect(origin.siblings.indexOf('d5')).toBe(4);
  });

  it('walks a wide result window by window and stops at the cap', async () => {
    const ds = source(DRILL_RECORD_STEP_CAP + 500);
    const origin = await drillRecordOrigin({
      dataSource: ds, objectName: 'deal', recordId: 'd1', drawn: ['d1', 'd2'], total: DRILL_RECORD_STEP_CAP + 500, findParams: QUERY,
    });
    expect(origin.siblings).toHaveLength(DRILL_RECORD_STEP_CAP);
    expect(origin.total).toBe(DRILL_RECORD_STEP_CAP + 500);
    const skips = ds.find.mock.calls.map(([, params]) => (params as { $skip?: number }).$skip ?? 0);
    expect(skips).toEqual(Array.from({ length: DRILL_RECORD_STEP_CAP / 100 }, (_, w) => w * 100));
  });

  it('asks for the list\'s own window when it is wider than the floor', async () => {
    const ds = source(400);
    await drillRecordOrigin({
      dataSource: ds, objectName: 'deal', recordId: 'd1', drawn: ['d1'], total: 400, findParams: { ...QUERY, $top: 250 },
    });
    expect(ds.find.mock.calls.map(([, params]) => (params as { $top?: number }).$top)).toEqual([250, 250]);
  });

  it('reads a sort with ties in a stable order: every record once, across windows', async () => {
    // 150 deals that all tie on the list's sort, so the result spans two
    // windows. Like a database, the source answers ties in no fixed order
    // unless the sort settles them: here a later window sees the ties reversed.
    const rows = Array.from({ length: 150 }, (_, i) => ({ id: `d${String(i + 1).padStart(3, '0')}`, amount: 1 }));
    const ds = {
      find: vi.fn(async (_object: string, params: { $top: number; $skip?: number; $orderby?: Array<{ field: string }> }) => {
        const skip = params.$skip ?? 0;
        const settled = params.$orderby?.[params.$orderby.length - 1]?.field === 'id';
        const ordered = settled || skip === 0 ? rows : [...rows].reverse();
        return { data: ordered.slice(skip, skip + params.$top).map(({ id }) => ({ id })), total: rows.length };
      }),
    };
    const origin = await drillRecordOrigin({
      dataSource: ds, objectName: 'deal', recordId: 'd002', drawn: ['d001', 'd002'], total: 150, findParams: QUERY,
    });
    expect(ds.find).toHaveBeenCalledTimes(2);
    for (const [, params] of ds.find.mock.calls) {
      expect(params.$orderby).toEqual([{ field: 'amount', order: 'desc' }, { field: 'id', order: 'asc' }]);
    }
    expect(origin.siblings).toEqual(rows.map(({ id }) => id));
  });

  it('sorts by the record id alone when the list has no sort, and keeps an id sort as written', async () => {
    const ds = source(40);
    const { $orderby: _unsorted, ...noSort } = QUERY;
    await drillRecordOrigin({ dataSource: ds, objectName: 'deal', recordId: 'd1', drawn: ['d1', 'd2'], total: 40, findParams: noSort });
    expect(ds.find.mock.calls[0][1]).toMatchObject({ $orderby: [{ field: 'id', order: 'asc' }] });

    const byId = [{ field: 'id', order: 'desc' }];
    await drillRecordOrigin({
      dataSource: ds, objectName: 'deal', recordId: 'd1', drawn: ['d1', 'd2'], total: 40, findParams: { ...QUERY, $orderby: byId },
    });
    expect(ds.find.mock.calls[1][1]).toMatchObject({ $orderby: byId });
  });

  it('counts a record once when two windows both answer it', async () => {
    // A source whose second window starts one row early: the boundary row comes back twice.
    const ids = Array.from({ length: 150 }, (_, i) => `d${i + 1}`);
    const ds = {
      find: vi.fn(async (_object: string, params: { $top: number; $skip?: number }) => {
        const skip = Math.max(0, (params.$skip ?? 0) - 1);
        return { data: ids.slice(skip, skip + params.$top).map((id) => ({ id })), total: ids.length };
      }),
    };
    const origin = await drillRecordOrigin({
      dataSource: ds, objectName: 'deal', recordId: 'd1', drawn: ['d1', 'd2'], total: 150, findParams: QUERY,
    });
    expect(origin.siblings).toEqual(ids);
  });

  it('control: a result all drawn reads nothing and hands the rows drawn with the count, at once', () => {
    const ds = source(3);
    const origin = drillRecordOrigin({
      dataSource: ds, objectName: 'deal', recordId: 'd2', drawn: ['d1', 'd2', 'd3'], total: 3, findParams: QUERY,
    });
    // No read owed, so no promise: the record page opens on the click itself.
    expect(origin).not.toBeInstanceOf(Promise);
    expect(origin).toEqual({ siblings: ['d1', 'd2', 'd3'], total: 3 });
    expect(ds.find).not.toHaveBeenCalled();
  });

  it('keeps the rows drawn when there is no query, no count, or no read to make', async () => {
    const ds = source(40);
    const drawn = ['d1', 'd2'];
    expect(await drillRecordOrigin({ dataSource: ds, objectName: 'deal', recordId: 'd1', drawn, total: 40, findParams: null }))
      .toEqual({ siblings: drawn, total: 40 });
    expect(await drillRecordOrigin({ dataSource: ds, objectName: 'deal', recordId: 'd1', drawn, findParams: QUERY }))
      .toEqual({ siblings: drawn });
    expect(await drillRecordOrigin({ dataSource: {}, objectName: 'deal', recordId: 'd1', drawn, total: 40, findParams: QUERY }))
      .toEqual({ siblings: drawn, total: 40 });
    expect(ds.find).not.toHaveBeenCalled();
  });

  it('keeps the rows drawn when the read fails or no longer holds the record opened', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const failing = { find: vi.fn(async () => { throw new Error('offline'); }) };
    expect(await drillRecordOrigin({
      dataSource: failing, objectName: 'deal', recordId: 'd1', drawn: ['d1', 'd2'], total: 40, findParams: QUERY,
    })).toEqual({ siblings: ['d1', 'd2'], total: 40 });

    const moved = source(40);
    expect(await drillRecordOrigin({
      dataSource: moved, objectName: 'deal', recordId: 'gone', drawn: ['gone', 'd2'], total: 40, findParams: QUERY,
    })).toEqual({ siblings: ['gone', 'd2'], total: 40 });
    // The failure is said once, not on every click.
    await drillRecordOrigin({
      dataSource: failing, objectName: 'deal', recordId: 'd1', drawn: ['d1', 'd2'], total: 40, findParams: QUERY,
    });
    expect(warn).toHaveBeenCalledTimes(1);
    warn.mockRestore();
  });
});
