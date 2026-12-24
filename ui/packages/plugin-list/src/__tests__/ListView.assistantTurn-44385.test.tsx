// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#44385 — a list on screen reads its rows again when the assistant's
 * turn beside it is over, and draws only what differs.
 *
 * Every read is answered by hand, so what is on screen while it is out is
 * asserted, not raced.
 */
import { describe, it, expect, vi, beforeAll, afterAll, beforeEach, afterEach } from 'vitest';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import React from 'react';
import { ComponentRegistry, announceActionWrite } from '@object-ui/core';
import { OpenRowEditsContext, SchemaRendererProvider, subscribeDataChanges } from '@object-ui/react';
import { ListView } from '../ListView';

const OBJECT = 'crm_lead';
type Row = { id: string; company: string };
const LEADS: Row[] = [{ id: 'l1', company: 'Radium Labs' }, { id: 'l2', company: 'Bletchley' }];
const RENAMED: Row[] = [{ id: 'l1', company: 'Radium Institute' }, { id: 'l2', company: 'Bletchley' }];
const again = (rows: Row[]) => rows.map((row) => ({ ...row }));

let grid: any = null;
let setEdited: (id: string | null) => void;
/** Stands in for the grid: hands out its props, and holds a cell editor open on one row. */
function GridStub(props: any) {
  const [edited, set] = React.useState<string | null>(null);
  React.useLayoutEffect(() => {
    setEdited = set;
    grid = props;
  });
  const rowEdits = React.useContext(OpenRowEditsContext);
  React.useEffect(() => (edited ? rowEdits?.open(edited) : undefined), [edited, rowEdits]);
  return <div data-testid="object-grid-stub" />;
}
let previous: unknown;
beforeAll(() => {
  previous = ComponentRegistry.get('object-grid');
  ComponentRegistry.register('object-grid', GridStub);
});
afterAll(() => {
  if (previous) ComponentRegistry.register('object-grid', previous as any);
  else ComponentRegistry.unregister('object-grid');
});

let visibility: DocumentVisibilityState = 'visible';
const said: unknown[] = [];
let stopHearing: () => void;
beforeEach(() => {
  grid = null;
  visibility = 'visible';
  said.length = 0;
  stopHearing = subscribeDataChanges((change) => said.push(change));
  window.sessionStorage.clear();
  vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => visibility);
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => { cleanup(); stopHearing(); vi.restoreAllMocks(); });

function source() {
  const reads: { params: any; answer: (rows: Row[], total?: number) => Promise<void>; fail: (err: unknown) => Promise<void> }[] = [];
  const ds = {
    find: vi.fn((_object: string, params: any) => new Promise((resolve, reject) => {
      reads.push({
        params,
        answer: async (rows, total = rows.length) => { await act(async () => resolve({ data: rows, total })); },
        fail: async (err) => { await act(async () => reject(err)); },
      });
    })),
    findOne: vi.fn(), create: vi.fn(), update: vi.fn(), delete: vi.fn(),
    getObjectSchema: async (name: string) => ({ name, fields: { id: { type: 'text' }, company: { type: 'text' } } }),
  } as any;
  return { ds, reads };
}

const shown = () => (grid.data ?? grid.schema.data.items) as Row[];
const companies = () => shown().map((row) => row.company);
const turnOver = () => act(async () => announceActionWrite({ reread: true }));
const asked = (s: ReturnType<typeof source>, count: number) => waitFor(() => expect(s.reads).toHaveLength(count));

/** A list whose first read is answered. */
async function open(rows = LEADS, over: Record<string, unknown> = {}, total = rows.length) {
  const s = source();
  const view = render(
    <SchemaRendererProvider dataSource={s.ds}>
      <ListView
        schema={{ type: 'list-view', objectName: OBJECT, viewType: 'grid', columns: ['company'], ...over } as any}
        dataSource={s.ds}
      />
    </SchemaRendererProvider>,
  );
  await asked(s, 1);
  await s.reads[0].answer(again(rows), total);
  expect(companies()).toEqual(rows.map((row) => row.company));
  return { ...s, view };
}

describe("a list beside the assistant, when the assistant's turn is over", () => {
  it('shows the new value after one read, with its rows on screen meanwhile', async () => {
    const s = await open();
    await turnOver();
    await asked(s, 2);
    expect(companies()).toEqual(['Radium Labs', 'Bletchley']);
    expect(screen.queryByRole('progressbar')).not.toBeInTheDocument();
    const untouched = shown()[1];
    await s.reads[1].answer(again(RENAMED));
    expect(companies()).toEqual(['Radium Institute', 'Bletchley']);
    expect(shown()[1]).toBe(untouched);
    expect(s.reads).toHaveLength(2);
  });

  it('keeps the very same rows, and tells nobody, when the turn changed nothing', async () => {
    const s = await open();
    const rows = shown();
    await turnOver();
    await asked(s, 2);
    await s.reads[1].answer(again(LEADS));
    expect(shown()).toBe(rows);
    expect(said).toEqual([]);
    expect(screen.queryByTestId('list-refresh-failed')).not.toBeInTheDocument();
  });

  it('sends one read for each of three turns in a row', async () => {
    const s = await open();
    for (const turn of [2, 3, 4]) {
      await turnOver();
      await asked(s, turn);
      await s.reads[turn - 1].answer(again(LEADS));
    }
    expect(s.reads).toHaveLength(4);
  });

  it('draws the last answer when a turn ends while the read of the one before is out', async () => {
    const s = await open();
    await turnOver();
    await asked(s, 2);
    await turnOver();
    await asked(s, 3);
    await s.reads[2].answer(again(RENAMED));
    await s.reads[1].answer(again(LEADS));
    expect(companies()).toEqual(['Radium Institute', 'Bletchley']);
  });

  it('tells the rest of the page which records changed, and does not read again for it', async () => {
    const s = await open();
    await turnOver();
    await asked(s, 2);
    await s.reads[1].answer([again(RENAMED)[0], { id: 'l3', company: 'Newcomer' }]);
    expect(said).toEqual(['l1', 'l3', 'l2'].map((recordId) => expect.objectContaining({ objectName: OBJECT, recordId })));
    expect(s.reads).toHaveLength(2);
  });

  it('leaves a row whose cell is being edited as it was, and reads again when the editor closes', async () => {
    const s = await open();
    const edited = shown()[0];
    await act(async () => setEdited('l1'));
    await turnOver();
    await asked(s, 2);
    await s.reads[1].answer(again(RENAMED));
    expect(shown()[0]).toBe(edited);
    await act(async () => setEdited(null));
    await asked(s, 3);
    await s.reads[2].answer(again(RENAMED));
    expect(companies()).toEqual(['Radium Institute', 'Bletchley']);
  });

  it('keeps such a row at its place while the answer no longer has it', async () => {
    const s = await open([...LEADS, { id: 'l3', company: 'Menlo' }]);
    const edited = shown()[1];
    await act(async () => setEdited('l2'));
    await turnOver();
    await asked(s, 2);
    await s.reads[1].answer([{ ...LEADS[0] }, { id: 'l3', company: 'Menlo' }]);
    expect(companies()).toEqual(['Radium Labs', 'Bletchley', 'Menlo']);
    expect(shown()[1]).toBe(edited);
    await act(async () => setEdited(null));
    await asked(s, 3);
    await s.reads[2].answer([{ ...LEADS[0] }, { id: 'l3', company: 'Menlo' }]);
    expect(companies()).toEqual(['Radium Labs', 'Menlo']);
  });

  it('keeps the rows and says so when no answer comes', async () => {
    const s = await open();
    await turnOver();
    await asked(s, 2);
    await s.reads[1].fail(new TypeError('Failed to fetch'));
    expect(companies()).toEqual(['Radium Labs', 'Bletchley']);
    expect(screen.getByTestId('list-refresh-failed')).toBeInTheDocument();
  });

  it('reads the rows on screen with the next window when more is asked for meanwhile', async () => {
    const many = Array.from({ length: 50 }, (_, i) => ({ id: `m${i}`, company: `Company ${i}` }));
    const s = await open(many, {}, 60);
    await turnOver();
    await asked(s, 2);
    await act(async () => setEdited('m0'));
    const edited = shown()[0];
    await act(async () => { grid.onLoadMore(); });
    await asked(s, 4);
    expect(s.reads.slice(2).map((read) => read.params.$skip ?? 0)).toEqual([0, 50]);
    await s.reads[2].answer([{ id: 'm0', company: 'Changed' }, ...again(many.slice(1))], 60);
    await s.reads[3].answer(Array.from({ length: 10 }, (_, i) => ({ id: `n${i}`, company: `Next ${i}` })), 60);
    expect(shown()).toHaveLength(60);
    // The row being edited is still the one the edit began on.
    expect(shown()[0]).toBe(edited);
  });

  it('in a tab nobody looks at, reads once when the reader is back', async () => {
    const s = await open();
    visibility = 'hidden';
    await turnOver();
    await turnOver();
    expect(s.reads).toHaveLength(1);
    visibility = 'visible';
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
    await asked(s, 2);
    await s.reads[1].answer(again(RENAMED));
    expect(companies()).toEqual(['Radium Institute', 'Bletchley']);
    expect(s.reads).toHaveLength(2);
  });

  it("CONTROL: an action's own write, which has its own refresh, is not read for here", async () => {
    const s = await open();
    await act(async () => announceActionWrite());
    expect(s.reads).toHaveLength(1);
  });

  it('CONTROL: a list that is gone sends nothing', async () => {
    const s = await open();
    s.view.unmount();
    await turnOver();
    expect(s.reads).toHaveLength(1);
  });
});
