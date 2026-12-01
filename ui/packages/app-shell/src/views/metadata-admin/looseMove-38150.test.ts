// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#38150 PR-A2 — the "Loose" source value in the list's address
 * state, and the console's call to the move door (`looseMove.ts`). Pinned,
 * each with its control:
 *
 *  - `source=loose` round-trips through the codec; an unknown value reads as
 *    every source;
 *  - under `loose` the list keeps the rows the reader's `loose` member keeps;
 *    with no such member the filter is not offered and keeps every row;
 *  - the move door's 422 refusal resolves as the door's own answer; any other
 *    failure throws with the server's sentence;
 *  - the references a refusal names are added once, the selection's own items
 *    never twice.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
// The source reaches `celAuthoring`'s dynamic `@objectstack/lint` import; its
// first load is paid here, at collection (`check:test-source-alias`).
import '@objectstack/lint';
import {
  applyListState,
  decodeListState,
  DEFAULT_LIST_STATE,
  writeListState,
  type ListRowReader,
} from './metadataListState';
import { isLooseRow, moveLooseItems, referencesLeftBehind, withLooseItems } from './looseMove';

afterEach(() => vi.unstubAllGlobals());

interface Row {
  item: Record<string, unknown>;
}
const ROWS: Row[] = [
  { item: { name: 'a' } },
  { item: { name: 'b', _packageId: 'sys_metadata' } },
  { item: { name: 'c', _packageId: 'app.alpha' } },
  { item: { name: 'd', _packageId: 'app.alpha.custom' } },
];
const base: ListRowReader<Row> = {
  name: (r) => String(r.item.name),
  label: () => undefined,
  matches: () => true,
  source: (r) => (r.item._packageId === 'app.alpha' ? 'artifact' : 'runtime'),
};

describe('the list state: "loose" (objectstack#38150)', () => {
  it('round-trips source=loose', () => {
    const state = decodeListState(new URLSearchParams('source=loose'));
    expect(state.source).toBe('loose');
    expect(writeListState(new URLSearchParams(), state).toString()).toBe('source=loose');
  });

  it('control: an unknown source reads as every source', () => {
    expect(decodeListState(new URLSearchParams('source=org')).source).toBe('all');
  });

  it('keeps the rows the reader reads as loose, never a .custom pair row the runtime source would keep', () => {
    const state = { ...DEFAULT_LIST_STATE, source: 'loose' as const };
    const kept = applyListState(ROWS, state, { ...base, loose: (r) => isLooseRow(r.item) }, 'en-US');
    expect(kept.map((r) => r.item.name)).toEqual(['a', 'b']);
    const runtime = applyListState(ROWS, { ...DEFAULT_LIST_STATE, source: 'runtime' }, base, 'en-US');
    expect(runtime.map((r) => r.item.name)).toEqual(['a', 'b', 'd']);
  });

  it('control: with no loose member the filter is not offered and keeps every row', () => {
    const kept = applyListState(ROWS, { ...DEFAULT_LIST_STATE, source: 'loose' }, base, 'en-US');
    expect(kept).toHaveLength(ROWS.length);
  });
});

function answer(status: number, payload: unknown) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response(JSON.stringify(payload), { status, headers: { 'Content-Type': 'application/json' } })),
  );
}

describe('the move door call (objectstack#38150)', () => {
  const ITEMS = [{ type: 'flow', name: 'f1' }];

  it('a 422 refusal resolves as the door answer, every item with its own code', async () => {
    const refused = {
      outcome: 'refused',
      targetPackageId: 'com.probe.ghost',
      moved: [],
      refused: [{ type: 'flow', name: 'f1', code: 'WRITABLE_PACKAGE_REQUIRED', error: 'Not installed.' }],
    };
    answer(422, { success: false, error: { code: 'WRITABLE_PACKAGE_REQUIRED', message: 'Not installed.', details: refused } });
    await expect(moveLooseItems('com.probe.ghost', ITEMS, true)).resolves.toEqual(refused);
  });

  it('control: a failure that is not an answer throws with the server sentence', async () => {
    answer(403, { success: false, error: { code: 'FORBIDDEN', message: 'Moving loose metadata is refused here.' } });
    await expect(moveLooseItems('app.alpha', ITEMS, true)).rejects.toThrow('Moving loose metadata is refused here.');
  });

  it('sends the selection, with dryRun only on a dry run', async () => {
    const fetchMock = vi.fn(
      async (_input: RequestInfo | URL, _init?: RequestInit) =>
        new Response(JSON.stringify({ success: true, data: { outcome: 'moved', targetPackageId: 'app.alpha', moved: [], refused: [] } }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
    );
    vi.stubGlobal('fetch', fetchMock);
    await moveLooseItems('app.alpha', ITEMS, true);
    await moveLooseItems('app.alpha', ITEMS, false);
    const bodies = fetchMock.mock.calls.map((c) => JSON.parse(String(c[1]?.body)));
    expect(String(fetchMock.mock.calls[0][0])).toContain('/api/v1/packages/app.alpha/move-in');
    expect(bodies).toEqual([{ items: ITEMS, dryRun: true }, { items: ITEMS }]);
  });
});

describe('the selection (objectstack#38150)', () => {
  it('adds what a refusal names as left behind once, never an item the selection holds', () => {
    const items = [{ type: 'flow', name: 'f1' }, { type: 'dataset', name: 'ds1' }];
    const more = referencesLeftBehind(items, [
      { type: 'flow', name: 'f1', code: 'REFERENCE_LEFT_BEHIND', error: 'x', references: [{ type: 'dataset', name: 'ds1' }, { type: 'dataset', name: 'ds2' }] },
      { type: 'flow', name: 'f2', code: 'REFERENCE_LEFT_BEHIND', error: 'y', references: [{ type: 'dataset', name: 'ds2' }] },
    ]);
    expect(more).toEqual([{ type: 'dataset', name: 'ds2' }]);
    expect(withLooseItems(items, more)).toEqual([...items, { type: 'dataset', name: 'ds2' }]);
    expect(withLooseItems(items, items)).toEqual(items);
  });
});

/**
 * objectstack#38776 — the list's "Loose" reading and the banner's count are
 * one predicate (`isLooseRow`), and it reads loose as the move door does
 * (`protocol-package-move-in.ts`: package-less and not `isPlatformRecordRow`):
 * a record the platform registered is not loose, so the list offers no move
 * the door would refuse as `NOT_LOOSE`.
 */
describe('a record the platform registered is not loose (objectstack#38776)', () => {
  it('reads a package-less platform record as not loose', () => {
    expect(isLooseRow({ _provenance: 'platform' })).toBe(false);
  });

  it('control: a package-less row with no platform mark is loose; a packaged one is not', () => {
    expect(isLooseRow({})).toBe(true);
    expect(isLooseRow({ _provenance: 'org' })).toBe(true);
    expect(isLooseRow({ _packageId: 'app.alpha', _provenance: 'package' })).toBe(false);
  });

  it('the Loose list keeps no platform record', () => {
    const rows: Row[] = [...ROWS, { item: { name: 'p', _provenance: 'platform' } }];
    const kept = applyListState(rows, { ...DEFAULT_LIST_STATE, source: 'loose' }, { ...base, loose: (r) => isLooseRow(r.item) }, 'en-US');
    expect(kept.map((r) => r.item.name)).toEqual(['a', 'b']);
  });
});
