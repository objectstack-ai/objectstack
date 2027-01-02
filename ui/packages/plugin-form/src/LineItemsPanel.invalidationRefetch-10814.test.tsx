/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectui#10814 — a `record:line_items` panel (`LineItemsPanel`) with an
 * authored parent re-reads its lines when the data-invalidation bus
 * (`notifyDataChanged` from `@object-ui/react`) reports a write to its child
 * object, in place.
 *
 * The panel resolves `parentId = schema.parentId || schema.recordId ||
 * record?.recordId` and takes its adapter from the `SchemaRenderer` context, so
 * a stored page node with an authored parent reads `find(childObject)` on
 * mount with no record context at all. Before this card nothing re-ran that
 * read after a write declared on the bus (a page action over raw HTTP, a flow,
 * a server action), so the panel kept the pre-action lines until its host
 * remounted it, and `PageView`'s remount is what objectui#10519 removes. The
 * fetch effect now names the `useDataInvalidation` nonce for the child object.
 *
 * The re-read rides the panel's own `load('inputs')`, so the rule that already
 * governs its re-reads governs this one too: unsaved edits for the current
 * parent HOLD it, and the save's reload carries it (objectui#10712 R3).
 *
 * Rendered through the real `SchemaRenderer` and this package's own
 * registration of `record:line_items`, with NO record context. Every `find`
 * returns a promise the test settles by hand, so a case can look at the panel
 * while a re-read is in flight. The bare `useDataInvalidation` reader beside the
 * panel is the positive control: it proves the event reached subscribers.
 */
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, act, cleanup, waitFor, fireEvent } from '@testing-library/react';
import { RecordContextProvider, SchemaRenderer, SchemaRendererProvider, notifyDataChanged, useDataInvalidation } from '@object-ui/react';
// Registers `record:line_items` through this package's own entry.
import './index';

interface LinesRead {
  objectName: string;
  query: any;
  resolve: (value: unknown) => void;
}

function makeLinesDataSource() {
  const reads: LinesRead[] = [];
  const saves: Array<{ ops: any[]; resolve: (value: unknown) => void }> = [];
  const dataSource = {
    getObjectSchema: vi.fn(async () => null),
    find: vi.fn(
      (objectName: string, query: any) =>
        new Promise((resolve) => {
          reads.push({ objectName, query, resolve });
        }),
    ),
    batchTransaction: vi.fn(
      (ops: any[]) =>
        new Promise((resolve) => {
          saves.push({ ops, resolve });
        }),
    ),
  };
  return { dataSource, reads, saves };
}

/** A panel a stored page holds: the parent is authored, no record context. */
const LINES = {
  type: 'record:line_items',
  childObject: 'po_line',
  relationshipField: 'po',
  parentId: 'p1',
  columns: [{ name: 'label', label: 'Line', type: 'text' }],
};

/** The positive control: a bare reader of the child object, beside the panel. */
function BusControl() {
  const nonce = useDataInvalidation('po_line');
  return <span data-testid="bus-control">{nonce}</span>;
}

const renderPanel = (schema: Record<string, unknown>, ds: unknown) =>
  render(
    <SchemaRendererProvider dataSource={ds as any}>
      <BusControl />
      <SchemaRenderer schema={schema as any} />
    </SchemaRendererProvider>,
  );

async function settle(fn: () => void = () => {}) {
  await act(async () => {
    fn();
    await Promise.resolve();
  });
}

const answerLines = (read: LinesRead, ...labels: string[]) =>
  settle(() => read.resolve({ data: labels.map((label, i) => ({ id: `l${i + 1}`, label })) }));

const emit = (change: { objectName: string; recordId?: string }) => settle(() => notifyDataChanged(change));

/** The grid's line inputs; the grid always trails one blank entry row. */
const lineInputs = () =>
  Array.from(document.body.querySelectorAll('input[aria-label="Line"]')) as HTMLInputElement[];
const shownLines = () => lineInputs().map((input) => input.value).filter((value) => value !== '');
const loadingShown = () => Array.from(document.body.querySelectorAll('p')).some((p) => p.textContent === 'Loading…');
const saveButton = () =>
  Array.from(document.body.querySelectorAll('button')).find((b) => /^(Save|Saving…)$/.test(b.textContent ?? '')) as
    | HTMLButtonElement
    | undefined;

async function mountClean() {
  const ds = makeLinesDataSource();
  const view = renderPanel(LINES, ds.dataSource);
  await waitFor(() => expect(ds.reads).toHaveLength(1));
  expect(ds.reads[0].objectName).toBe('po_line');
  expect(ds.reads[0].query.$filter).toEqual({ po: 'p1' });
  await answerLines(ds.reads[0], 'first');
  await waitFor(() => expect(shownLines()).toEqual(['first']));
  return { ...ds, view };
}

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
  cleanup();
});

describe('record:line_items with an authored parent re-reads on the data-invalidation bus (objectui#10814)', () => {
  it('an unscoped change (objectName "*") re-runs its read once, keeping the grid drawn', async () => {
    const { dataSource, reads } = await mountClean();
    const firstInput = lineInputs()[0];

    await emit({ objectName: '*' });

    expect(document.querySelector('[data-testid="bus-control"]')?.textContent, 'control: the event never reached a subscriber').toBe('1');
    await waitFor(() => expect(dataSource.find, 'the panel never re-read after the bus reported a change').toHaveBeenCalledTimes(2));
    expect(reads[1].query.$filter).toEqual({ po: 'p1' });
    // In flight: the lines on screen stay drawn (not the loading branch), and
    // take no input, since the answer replaces them.
    expect(loadingShown(), 'the re-read blanked the panel to its loading branch').toBe(false);
    expect(shownLines()).toEqual(['first']);
    expect(lineInputs()[0], 'the re-read unmounted the grid').toBe(firstInput);
    expect(lineInputs().every((input) => input.disabled), 'the grid took input over a re-read in flight').toBe(true);

    await answerLines(reads[1], 'first (renamed)', 'second');
    await waitFor(() => expect(shownLines()).toEqual(['first (renamed)', 'second']));
    expect(lineInputs()[0], 'the grid was remounted by the re-read').toBe(firstInput);
    expect(lineInputs().every((input) => !input.disabled)).toBe(true);
    expect(saveButton()?.disabled, 'a re-read left the panel dirty').toBe(true);
  });

  it('a change to its child object re-reads once; another object does not', async () => {
    const { dataSource, reads } = await mountClean();

    await emit({ objectName: 'some_other_object' });
    expect(dataSource.find, 'a change to another object re-read this panel').toHaveBeenCalledTimes(1);

    await emit({ objectName: 'po_line', recordId: 'l1' });
    await waitFor(() => expect(dataSource.find).toHaveBeenCalledTimes(2));
    await answerLines(reads[1], 'first again');
    await waitFor(() => expect(shownLines()).toEqual(['first again']));
  });

  it('while the panel holds unsaved edits the re-read is HELD, and the save’s reload carries it', async () => {
    const { dataSource, reads, saves } = await mountClean();
    await settle(() => fireEvent.change(lineInputs()[0], { target: { value: 'first edited' } }));
    await waitFor(() => expect(saveButton()?.disabled).toBe(false));

    await emit({ objectName: '*' });
    expect(dataSource.find, 'a bus re-read ran over unsaved edits').toHaveBeenCalledTimes(1);
    expect(shownLines(), 'the unsaved edit was discarded').toEqual(['first edited']);
    expect(saveButton()?.disabled).toBe(false);

    await settle(() => fireEvent.click(saveButton()!));
    await waitFor(() => expect(saves).toHaveLength(1));
    await settle(() => saves[0].resolve({ results: [] }));
    await waitFor(() => expect(dataSource.find).toHaveBeenCalledTimes(2));
    await answerLines(reads[1], 'first edited');
    await waitFor(() => expect(shownLines()).toEqual(['first edited']));
    await settle();
    expect(dataSource.find, 'the held re-read ran a second time after the save reloaded').toHaveBeenCalledTimes(2);
  });

  it('control: a panel with no parent bound reads nothing, on mount or on an invalidation', async () => {
    const { dataSource } = makeLinesDataSource();
    const { getByText } = renderPanel({ ...LINES, parentId: undefined }, dataSource);
    await waitFor(() => expect(getByText('Save the record first to add line items.')).toBeTruthy());

    await emit({ objectName: '*' });

    expect(document.querySelector('[data-testid="bus-control"]')?.textContent).toBe('1');
    expect(dataSource.find).not.toHaveBeenCalled();
  });
});

/**
 * objectstack#48468 — a save of one grid on a record page may change rows of
 * another on the server (a hook of its object). The client is told of the saved
 * object alone, so the panel asks its page to read again, as the page does
 * after an action.
 */
describe('after a save of one record:line_items the other grids on its record page read again (objectstack#48468)', () => {
  const grid = (childObject: string, label: string) => ({
    type: 'record:line_items',
    childObject,
    relationshipField: 'po',
    columns: [{ name: 'label', label, type: 'text' }],
  });
  const inputsOf = (label: string) =>
    Array.from(document.body.querySelectorAll(`input[aria-label="${label}"]`)) as HTMLInputElement[];
  const valuesOf = (label: string) => inputsOf(label).map((input) => input.value).filter((value) => value !== '');
  const type = (label: string, value: string) =>
    settle(() => fireEvent.change(inputsOf(label)[0], { target: { value } }));
  const saveButtons = () =>
    Array.from(document.body.querySelectorAll('button')).filter((b) => b.textContent === 'Save') as HTMLButtonElement[];

  /** Two grids of one record, over a server whose hook on `po_line` rewrites the rows of `po_charge`. */
  async function mountPage(save: (stored: Record<string, any[]>, ops: any[]) => unknown) {
    const stored: Record<string, any[]> = {
      po_line: [{ id: 'l1', label: 'line' }],
      po_charge: [{ id: 'c1', label: 'charge' }, { id: 'c2', label: 'dropped by the hook' }],
    };
    const dataSource = {
      getObjectSchema: vi.fn(async () => null),
      find: vi.fn(async (objectName: string) => ({ data: stored[objectName].map((row) => ({ ...row })) })),
      batchTransaction: vi.fn(async (ops: any[]) => {
        const answer = save(stored, ops);
        notifyDataChanged({ objectName: ops[0].object, recordId: ops[0].id });
        return answer;
      }),
    };
    // What the record page hands its blocks (`RecordDetailView`).
    const reread = vi.fn(() => notifyDataChanged({ objectName: '*' }));
    render(
      <SchemaRendererProvider dataSource={dataSource as any}>
        <RecordContextProvider objectName="po" recordId="p1" data={{ id: 'p1' }} reread={reread}>
          <SchemaRenderer schema={grid('po_line', 'Line') as any} />
          <SchemaRenderer schema={grid('po_charge', 'Charge') as any} />
        </RecordContextProvider>
      </SchemaRendererProvider>,
    );
    await waitFor(() => expect([valuesOf('Line'), valuesOf('Charge')]).toEqual([['line'], ['charge', 'dropped by the hook']]));
    const readsOf = (objectName: string) => dataSource.find.mock.calls.filter(([name]) => name === objectName).length;
    return { dataSource, reread, readsOf };
  }
  const hookRuns = (stored: Record<string, any[]>) => {
    stored.po_line = [{ id: 'l1', label: 'line edited' }];
    stored.po_charge = [{ id: 'c1', label: 'charge changed by the hook' }, { id: 'c3', label: 'made by the hook' }];
    return { results: [] };
  };

  it('shows the rows the save made, changed and deleted, each grid read once', async () => {
    const { readsOf } = await mountPage(hookRuns);
    await type('Line', 'line edited');
    await settle(() => fireEvent.click(saveButtons()[0]));

    await waitFor(() => expect(valuesOf('Charge')).toEqual(['charge changed by the hook', 'made by the hook']));
    await waitFor(() => expect(valuesOf('Line')).toEqual(['line edited']));
    await settle();
    expect([readsOf('po_line'), readsOf('po_charge')]).toEqual([2, 2]);
  });

  it('keeps lines typed and not saved in the other grid', async () => {
    const { readsOf } = await mountPage(hookRuns);
    await type('Charge', 'typed, not saved');
    await type('Line', 'line edited');
    await settle(() => fireEvent.click(saveButtons()[0]));

    await waitFor(() => expect(readsOf('po_line')).toBe(2));
    await settle();
    expect(valuesOf('Charge')).toEqual(['typed, not saved', 'dropped by the hook']);
    expect(readsOf('po_charge')).toBe(1);
    expect(saveButtons()[1].disabled).toBe(false);
  });

  it('asks nothing of the page for a save the server refused', async () => {
    const { reread, readsOf } = await mountPage(() => { throw new Error('refused'); });
    await type('Line', 'line edited');
    await settle(() => fireEvent.click(saveButtons()[0]));

    await waitFor(() => expect(document.body.textContent).toContain('refused'));
    expect(reread).not.toHaveBeenCalled();
    expect(readsOf('po_charge')).toBe(1);
  });
});
