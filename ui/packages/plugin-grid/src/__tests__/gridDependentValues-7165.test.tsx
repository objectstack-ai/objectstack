/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectui#7165 — the grid's inline editor SUPPLIES the dependent record, so a
 * `dependsOn` lookup column is editable instead of gated forever.
 *
 * ## The defect this closes
 *
 * `LookupField` resolves `dependentValues ?? {}` and `ObjectGrid`'s
 * `renderCellEditor` did not supply that prop: it rendered `FieldEditWidget`
 * with `field` / `value` / `onChange` only. The resolution then also spelled a
 * `?? ctx.formValues ?? ctx.data` tail, but `SchemaRendererContext` has neither
 * member and the grid set no `ctx.data` for a row — that tail could not be
 * supplied by any host and objectui#7206 has since retired it. The resolved
 * record was therefore `{}` for EVERY row, `dependenciesMissing` was permanently
 * `true`, and a column declaring `dependsOn` rendered a disabled trigger reading
 * "Select region first" — even when the row carried the parent value. The field
 * could never be filled and nothing said why.
 *
 * PR objectui#2216 closed objectui#2215 in two halves: the FORM renderer injects
 * its live watched record as `dependentValues`, and every picker surface takes
 * the `dependsOn` chain as a hard `baseFilter`. Half 2 is host-independent and
 * was ALREADY live here — which is why the gate fired at all. Half 1 is
 * per-host and the grid never got it. This card supplies that missing input; it
 * re-implements no cascade, and `test 2` below is what proves that distinction
 * rather than asserting it.
 *
 * ## objectui#7188 — the STAGED record crosses the seam too (option B)
 *
 * objectui#7165 shipped option A as a labelled interim: `dependentValues={ctx.row}`,
 * the SAVED record, so a parent edited but not yet saved in the same row did
 * not re-scope the child — strictly better than never fillable, strictly not
 * the form's answer to objectui#2215 (the LIVE record). objectui#7188 finished
 * it: `renderCellEditor`'s context (declared by objectui#6882, pinned by exact
 * type equality in `@object-ui/types`) gained a seventh member, `pendingRow` —
 * the persisted row shallow-merged with the row's `pendingChanges` entry — and
 * the grid scopes by `ctx.pendingRow ?? ctx.row`.
 *
 * ⭐ `test 4` is the assertion only B can pass and tests 1–3 cannot see: their
 * rows carry no staged edits, so `pendingRow` and `row` coincide there. It
 * carries its own proof that the staging happened AND that nothing was saved
 * (otherwise "scoped by south" could be true because the parent was persisted),
 * and it is the test that goes RED if anyone later "simplifies" B back to A.
 *
 * ## Why every test carries a live control
 *
 * An enabled-side green is worthless if the control column is also broken. Each
 * test renders the `dependsOn` column and a control column with the SAME
 * reference and the SAME records in ONE render, differing only in the declared
 * key — the shape objectui#6875 established and objectui#7154 reused.
 */
import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor, fireEvent, within, cleanup, act } from '@testing-library/react';
import '@testing-library/jest-dom';
import React from 'react';

import { ObjectGrid } from '../ObjectGrid';
import { registerAllFields } from '@object-ui/fields';
import { ActionProvider, SchemaRendererProvider } from '@object-ui/react';
import { __clearRecordCrudVerdictCache } from '../hooks/useRecordCrudVerdicts';
import { installExplainDouble } from './explainDouble';

// objectstack#27365 — an editable grid asks the record-grained `update`
// verdict for the rows on screen even with no kebab Edit wired. Answer it from
// the double (every row permitted), never the network.
beforeEach(() => {
  __clearRecordCrudVerdictCache();
  installExplainDouble();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

registerAllFields();

const OBJECT = 'os_7165_task';
const REF = 'os_7165_person';

/** Six north, six south — so "scoped" and "unscoped" are different lists. */
const PEOPLE = Array.from({ length: 12 }, (_, i) => ({
  id: `p${i + 1}`,
  name: `Person ${String(i + 1).padStart(2, '0')}`,
  region: i < 6 ? 'north' : 'south',
}));

beforeAll(() => {
  if (!Element.prototype.scrollIntoView) Element.prototype.scrollIntoView = vi.fn() as any;
  if (!(Element.prototype as any).hasPointerCapture) (Element.prototype as any).hasPointerCapture = () => false;
  if (!(Element.prototype as any).setPointerCapture) (Element.prototype as any).setPointerCapture = () => {};
  if (!(Element.prototype as any).releasePointerCapture) (Element.prototype as any).releasePointerCapture = () => {};
});

/**
 * The referenced-object query honours the `$filter` record, so the dependent
 * cascade is observable as RENDERED ROWS and not only as call arguments.
 */
function makeDataSource(rows: any[]) {
  const refQueries: any[] = [];
  return {
    refQueries,
    find: vi.fn(async (objectName: string, params: any) => {
      if (objectName === REF) {
        refQueries.push(params);
        let recs = PEOPLE;
        const filter = params?.$filter;
        if (filter && typeof filter === 'object' && filter.region) {
          recs = recs.filter((p) => p.region === filter.region);
        }
        const top = params?.$top ?? 50;
        const skip = params?.$skip ?? 0;
        return { data: recs.slice(skip, skip + top), total: recs.length, hasMore: false, pageSize: top };
      }
      return { data: rows, total: rows.length, hasMore: false, pageSize: 50 };
    }),
    findOne: vi.fn(async (objectName: string, id: string) =>
      objectName === REF ? (PEOPLE.find((p) => p.id === id) ?? null) : null,
    ),
    update: vi.fn(async (_o: string, _id: string, changes: any) => changes),
    getObjectSchema: async (name: string) => {
      if (name === REF) {
        return { name, fields: { id: { type: 'text' }, name: { type: 'text' }, region: { type: 'text' } } };
      }
      return {
        name,
        fields: {
          id: { type: 'text' },
          title: { type: 'text', label: 'Title' },
          region: { type: 'text', label: 'Region' },
          owner: { type: 'lookup', label: 'Owner', reference: REF },
          regional_owner: { type: 'lookup', label: 'Regional owner', reference: REF, dependsOn: ['region'] },
        },
      };
    },
  } as any;
}

/** `region` is EDITABLE here — test 4 stages into it. */
const COLUMNS = [
  { field: 'title', label: 'Title', editable: false },
  { field: 'region', label: 'Region' },
  { field: 'owner', label: 'Owner', type: 'lookup' },
  { field: 'regional_owner', label: 'Regional owner', type: 'lookup' },
];

function renderGrid(ds: any, rows: any[]) {
  const schema: any = {
    type: 'object-grid',
    objectName: OBJECT,
    editable: true,
    data: rows,
    pagination: { pageSize: 50 },
    columns: COLUMNS,
  };
  return render(
    <ActionProvider>
      <SchemaRendererProvider dataSource={ds}>
        <ObjectGrid schema={schema} dataSource={ds} />
      </SchemaRendererProvider>
    </ActionProvider>,
  );
}

/** The n-th DATA cell of a row (no row-number column, objectstack#35663). */
function cellAt(container: HTMLElement, rowIndex: number, index: number): HTMLElement {
  const rowEl = container.querySelectorAll('tbody tr')[rowIndex] as HTMLElement;
  const tds = Array.from(rowEl.querySelectorAll('td')) as HTMLElement[];
  return tds[index];
}

/**
 * Single-click into a cell and hand back the lookup's in-cell face. Since
 * objectstack#35688 S3 the cell's editor IS the candidate list (no trigger
 * button to press first): the list is open, the gate shows as a hint in its
 * place, and "Browse all" sits under it.
 */
async function openEditor(cell: HTMLElement): Promise<HTMLElement> {
  fireEvent.click(cell);
  fireEvent.doubleClick(cell); // select-first: a click selects, a double-click edits (objectstack#35827)
  return await waitFor(() => {
    const panel = cell.querySelector('[data-testid="lookup-in-cell"]');
    expect(panel).toBeTruthy();
    return panel as HTMLElement;
  });
}

/**
 * Esc where the user presses it: on whatever holds focus inside the cell's
 * editor (the list's search box), so it reaches the grid's own key handling.
 */
function pressEscape(): void {
  fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
}

/** The in-cell face's gate hint, or null when the list is usable. */
function gateOf(panel: HTMLElement): HTMLElement | null {
  return panel.querySelector('[data-testid="lookup-in-cell-gated"]');
}

const ROW_NORTH = { id: 't1', title: 'Task one', region: 'north', owner: null, regional_owner: null };
const ROW_NO_REGION = { id: 't2', title: 'Task two', region: '', owner: null, regional_owner: null };

describe('objectui#7165 — the grid feeds the inline editor its row as dependent values', () => {
  it('1 — the `dependsOn` column opens (it used to gate forever); the control opens too', async () => {
    const rows = [ROW_NORTH];
    const ds = makeDataSource(rows);
    const { container } = renderGrid(ds, rows);
    await waitFor(() => expect(screen.getByText('Task one')).toBeInTheDocument());

    // CONTROL — same reference, same records, no `dependsOn`. Load-bearing in
    // BOTH directions: if this column were broken the test below would be
    // measuring a dead picker path rather than the declared key.
    const controlPanel = await openEditor(cellAt(container, 0, 2));
    expect(gateOf(controlPanel)).toBeNull();
    await waitFor(() => expect(within(controlPanel).getByText('Person 01')).toBeInTheDocument());
    pressEscape();

    // ⭐ THE CARD'S MEASUREMENT, INVERTED. On `51449a043` and on `899730e0a`
    // before this change, this trigger was `lookup-trigger-gated`, `disabled`,
    // reading "Select region first" — with the row already carrying
    // `region: 'north'`. It is now an ordinary usable list (since
    // objectstack#35688 S3 the in-cell face is the list itself).
    const dependentPanel = await openEditor(cellAt(container, 0, 3));
    expect(gateOf(dependentPanel)).toBeNull();
    expect(dependentPanel.textContent).not.toMatch(/select region first/i);
    // The browse-all button shared the gate (PR objectui#2216) and is live too.
    expect(within(cellAt(container, 0, 3)).getByTestId('browse-all-records')).not.toBeDisabled();
  });

  it('2 — the picker is SCOPED by the row: north only, while the control offers south', async () => {
    const rows = [ROW_NORTH];
    const ds = makeDataSource(rows);
    const { container } = renderGrid(ds, rows);
    await waitFor(() => expect(screen.getByText('Task one')).toBeInTheDocument());

    // The declared column: `region: 'north'` reaches the query as a hard
    // `$filter`, so only the six north people are candidates. This is what
    // proves the fix supplied a CORRECT record and not merely a non-empty one
    // — an unscoped picker would list Person 07.
    await openEditor(cellAt(container, 0, 3));
    await waitFor(() => expect(screen.getByText('Person 01')).toBeInTheDocument());
    expect(screen.queryByText('Person 07')).not.toBeInTheDocument();
    expect(ds.refQueries.some((q: any) => q?.$filter?.region === 'north')).toBe(true);
    pressEscape();
    await waitFor(() => expect(screen.queryByText('Person 01')).not.toBeInTheDocument());

    // CONTROL — the sibling column declares no `dependsOn`, so the SAME
    // reference over the SAME records is unfiltered and a south person is
    // offered. Without this, "Person 07 is absent" could just mean the picker
    // never loaded.
    await openEditor(cellAt(container, 0, 2));
    await waitFor(() => expect(screen.getByText('Person 07')).toBeInTheDocument());
  });

  it('3 — NEGATIVE CONTROL: an empty saved parent still gates, so the gate was not disabled', async () => {
    // The fix supplies a record; it does not remove `dependenciesMissing`. A row
    // whose parent is genuinely empty must still gate — otherwise the picker
    // would issue an unfiltered query that ignores the cascade, which is the
    // defect objectui#2215 filed in the first place.
    const rows = [ROW_NORTH, ROW_NO_REGION];
    const ds = makeDataSource(rows);
    const { container } = renderGrid(ds, rows);
    await waitFor(() => expect(screen.getByText('Task two')).toBeInTheDocument());

    const gatedPanel = await openEditor(cellAt(container, 1, 3));
    expect(gateOf(gatedPanel)?.textContent).toMatch(/region/i);
    expect(within(gatedPanel).getByTestId('browse-all-records')).toBeDisabled();
    expect(within(gatedPanel).queryAllByRole('option')).toHaveLength(0);
    pressEscape();

    // CONTROL — the row above, same render, same column: filled parent, open.
    const openPanel = await openEditor(cellAt(container, 0, 3));
    expect(gateOf(openPanel)).toBeNull();
    expect(within(openPanel).getByTestId('browse-all-records')).not.toBeDisabled();
  });

  it('4 — ⭐ objectui#7188: a committed parent whose save is still on the wire re-scopes the child', async () => {
    // `dependentValues={ctx.row}` would be the SAVED record, so a new
    // `region: 'south'` in this same row would leave the child scoped by the
    // persisted 'north'. objectui#7188 carries the edited record across the
    // seam — `data-table` passes `pendingRow` (the row merged with its
    // `pendingChanges` entry) and the grid scopes by `ctx.pendingRow ??
    // ctx.row` — so this is the assertion that goes RED if anyone
    // "simplifies" B back to A. Since the staged model is retired
    // (objectstack#35827) the parent's commit saves at once, so the save is
    // held open here: while it is on the wire the row still reads 'north'
    // and only the pending entry says 'south'.
    const rows = [ROW_NORTH];
    const ds = makeDataSource(rows);
    let landSave!: () => void;
    ds.update.mockImplementation((_o: string, _id: string, changes: any) =>
      new Promise((resolve) => { landSave = () => resolve(changes); }));
    const { container } = renderGrid(ds, rows);
    await waitFor(() => expect(screen.getByText('Task one')).toBeInTheDocument());

    // A new parent, committed with Enter.
    const regionCell = cellAt(container, 0, 1);
    fireEvent.click(regionCell);
    fireEvent.doubleClick(regionCell);
    // The editor sits on the cell's overlay layer (objectstack#35688), which
    // mounts after the double-click: read the input off that layer.
    const editorInput = () => container.querySelector<HTMLInputElement>('[data-slot="cell-editor-overlay"] input');
    await waitFor(() => expect(editorInput()).toBeTruthy());
    await act(async () => {});
    fireEvent.change(editorInput()!, { target: { value: 'south' } });
    fireEvent.keyDown(editorInput()!, { key: 'Enter' });
    await waitFor(() => expect(ds.update).toHaveBeenCalledTimes(1));

    await openEditor(cellAt(container, 0, 3));
    await waitFor(() => expect(screen.getByText('Person 07')).toBeInTheDocument());

    // ⭐ PROOF THE SAVE IS STILL OUT. The region cell draws 'south' while the
    // record the grid read still says 'north' and its write has not landed;
    // a landed save would make the two coincide and the test could not tell
    // A from B.
    await waitFor(() => {
      expect(cellAt(container, 0, 1).textContent).toMatch(/south/);
    });
    expect(rows[0].region).toBe('north');
    expect(ds.update).toHaveBeenCalledTimes(1);
    expect(ds.update.mock.calls[0][2]).toEqual({ region: 'south' });

    // Scoped by the STAGED 'south', not the saved 'north': Person 07 is south
    // (offered); Person 01 is north (not offered). The query carried the staged
    // value as its hard `$filter`, and the persisted value never reached it.
    expect(screen.queryByText('Person 01')).not.toBeInTheDocument();
    expect(ds.refQueries.some((q: any) => q?.$filter?.region === 'south')).toBe(true);
    expect(ds.refQueries.some((q: any) => q?.$filter?.region === 'north')).toBe(false);
    await act(async () => { landSave(); });
  });
});
