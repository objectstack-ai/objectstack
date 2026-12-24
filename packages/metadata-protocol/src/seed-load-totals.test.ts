// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44314] What the seed loader remembers and asks for at the end of a load:
 * the rows it found, grouped by the organization they are written in, last
 * loaded object first. What the engine does with the question is proven on a
 * real driver in `packages/runtime`
 * (`seed-reload-repairs-totals-real-driver.integration.test.ts`).
 */

import { describe, it, expect, vi } from 'vitest';
import { SeedLoadTotals, uncheckedTotalsLine, type SeedTotalFailure } from './seed-load-totals.js';

const byKey = (...rows: Array<Record<string, unknown>>) => new Map(rows.map((r) => [String(r.name), r]));
const HOME = { context: { tenantId: 'org_a' } };
const AWAY = { context: { tenantId: 'org_b' } };
const optionsOf = (row: Record<string, unknown>) => (row.organization_id === 'org_b' ? AWAY : HOME);

function noted() {
  const totals = new SeedLoadTotals();
  totals.noteFound('ord', [byKey({ id: 'o1', name: 'O1', total: 7 }), undefined], ['o1'], [], optionsOf);
  totals.noteFound('line', [byKey(
    { id: 'l1', name: 'L1', ord: 'o1' },
    { id: 'l2', name: 'L2', ord: 'o1', organization_id: 'org_b' },
    { id: 'l3', name: 'L3', ord: 'o1' },
    { id: 'theirs', name: 'Theirs', ord: 'o9' },
  )], ['l1', 'l2', 'l3', 'l4'], ['l3', 'l4'], optionsOf);
  return totals;
}

describe('SeedLoadTotals', () => {
  it('asks per object, last loaded first, and per organization, for the rows found and no other', async () => {
    const repairStaleSummaries = vi.fn(async (_request: any) => ({ failures: [], unchecked: [] }));
    const report = vi.fn();
    await noted().repair({ repairStaleSummaries }, report);
    expect(repairStaleSummaries.mock.calls.map(([r]) => [r.childObject, r.context, r.rows.map((x: any) => x.id)])).toEqual([
      ['line', HOME.context, ['l1']],
      ['line', AWAY.context, ['l2']],
      ['ord', HOME.context, ['o1']],
    ]);
    // A parent the load found is handed over as read; any other is not.
    const { stored } = repairStaleSummaries.mock.calls[0]![0];
    expect(stored('ord', 'o1')).toMatchObject({ total: 7 });
    expect(stored('ord', 'o9')).toBeUndefined();
    expect(report).not.toHaveBeenCalled();
  });

  it('an engine without the entry, and a load that found nothing, ask nothing', async () => {
    const report = vi.fn();
    await noted().repair({}, report);
    const repairStaleSummaries = vi.fn();
    const empty = new SeedLoadTotals();
    empty.noteFound('line', [byKey({ id: 'l1', name: 'L1' })], ['l1'], ['l1'], optionsOf);
    await empty.repair({ repairStaleSummaries }, report);
    expect(repairStaleSummaries).not.toHaveBeenCalled();
    expect(report).not.toHaveBeenCalled();
  });

  it('a row the load stored without its parents\' totals is asked for beside the found ones, and is never handed over as a parent', async () => {
    const totals = noted();
    // Counted as inserted by the dataset, as `l3` is; one with an authored id, one without any.
    totals.noteStored('line', { id: 'l3', name: 'L3', ord: 'o2' }, HOME);
    totals.noteStored('line', { name: 'L5', ord: 'o3' }, AWAY);
    totals.noteStored('extra', { id: 'x1', ord: 'o4' }, HOME);
    const repairStaleSummaries = vi.fn(async (_request: any) => ({ failures: [], unchecked: [] }));
    await totals.repair({ repairStaleSummaries }, vi.fn());
    expect(repairStaleSummaries.mock.calls.map(([r]) => [r.childObject, r.context, r.rows.map((x: any) => x.name ?? x.id)])).toEqual([
      ['extra', HOME.context, ['x1']],
      ['line', HOME.context, ['L1', 'L3']],
      ['line', AWAY.context, ['L2', 'L5']],
      ['ord', HOME.context, ['O1']],
    ]);
    expect(repairStaleSummaries.mock.calls[0]![0].stored('extra', 'x1')).toBeUndefined();
  });

  it('reports wrong and unchecked totals apart, and an entry that throws as unchecked, without throwing', async () => {
    const wrong: SeedTotalFailure = { parentObject: 'ord', parentId: 'o1', field: 'total', error: new Error('no write') };
    const unread: SeedTotalFailure = { parentObject: 'ord', parentId: 'o1', field: 'count', error: new Error('no read') };
    const down = new Error('registry unreadable');
    const repairStaleSummaries = vi.fn()
      .mockResolvedValueOnce({ failures: [wrong], unchecked: [unread] })
      .mockResolvedValueOnce({ failures: [], unchecked: [] })
      .mockRejectedValueOnce(down);
    const report = vi.fn();
    await noted().repair({ repairStaleSummaries }, report);
    expect(report.mock.calls).toEqual([
      ['line', [wrong], true],
      ['line', [unread], false],
      ['ord', [{ error: down }], false],
    ]);
  });

  it('the line for unchecked totals names the columns, the object and the cause', () => {
    const line = uncheckedTotalsLine('line', [
      { parentObject: 'ord', parentId: 'o1', field: 'total', error: new Error('no read') },
      { parentObject: 'ord', parentId: 'o2', field: 'total', error: new Error('no read') },
    ]);
    expect(line).toContain('2 roll-up summary value(s) on ord.total');
    expect(line).toContain('the line rows');
    expect(line).toContain('Cause: no read');
  });
});
