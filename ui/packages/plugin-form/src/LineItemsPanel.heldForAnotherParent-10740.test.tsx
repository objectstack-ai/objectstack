/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectui#10740 — the `record:line_items` panel (`LineItemsPanel`) never draws,
 * and never saves, lines it holds for ANOTHER parent.
 *
 * The panel holds one set of `rows` / `original`, replaced when a load commits.
 * Its load committed them only on success, and its `catch` left them as they
 * were. So when the host moved the panel to another parent record (a new
 * `parentId` without a remount) and that parent's load failed, the PREVIOUS
 * parent's lines stayed on screen, edits included, drawn editable with Save
 * enabled — and `save` built its batch from those rows under the CURRENT
 * `parentId`. An edit batch's child rows carry the parent id directly, so the
 * batch was `update l1 { …, po: 'p2' }`: it moved `p1`'s line to `p2`.
 *
 * Now the panel records which parent the held rows belong to, in the same
 * commit as the rows. While that parent is not the current one, no held line is
 * drawn (a placeholder stands where the grid would be), the Save button is off,
 * and `save` itself returns before it builds a batch. The rule is on the ROWS,
 * not on the load's failure, so a load that DECLINES for the new parent (a
 * refused filter) is refused the same way — that path never reaches the
 * load's `catch`, which is why clearing the rows there would not have closed
 * it.
 *
 * Two things the rule must leave alone, pinned as controls:
 *   - a load for the new parent that SUCCEEDS replaces the rows as before, and
 *     saves that parent's lines only;
 *   - a RE-load of the SAME parent that fails (a transient failure on a refresh)
 *     keeps the author's unsaved edits drawn, editable and saveable — under
 *     that parent — exactly as it did before this card. Since objectui#10712
 *     the same-parent re-read that can run while edits are held is the
 *     post-save reload (a sort, limit or filter change is held while the
 *     panel has unsaved edits, pinned in `LineItemsPanel.dirtyReloadHold-10712`),
 *     so that row's trigger is a save whose reload fails.
 *
 * The owner is written with a load's commit alone. Until one has landed for the
 * parent on screen the panel takes no line at all (objectstack#45161), so no
 * line exists that a later parent could adopt (the first-failure and the
 * adapter-less rows below).
 *
 * Rendered through the real `SchemaRenderer` and this package's own
 * registration of `record:line_items`. Every `find` and every `batchTransaction`
 * returns a promise the test settles by hand, so each assertion is made in the
 * state it names. A failure is read through the message the server answered; what
 * stands in the grid's place through its test id, never its wording.
 *
 * The panel's `save` carries the same refusal as the Save button, on the
 * function itself. No row here reaches it: the button and the function read the
 * same render's predicate, so a click through the rendered UI cannot reach
 * `save` while the button is off. It is the write contract's own guard, as the
 * `childObject` guard on `save` is, and is not pinned by this file.
 */
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, act, cleanup, waitFor, fireEvent } from '@testing-library/react';
import { SchemaRenderer, SchemaRendererProvider } from '@object-ui/react';
// Registers `record:line_items` through this package's own entry.
import './index';

interface Deferred<T> {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (reason: unknown) => void;
}

function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

type LinesRead = Deferred<any> & { parentId: unknown };
type Save = Deferred<any> & { ops: any[] };

/**
 * Every row load (`find`) and every save (`batchTransaction`) returns a promise
 * the test settles by hand. The child schema read is answered at once with no
 * schema, so child payloads are persisted as the grid holds them.
 */
function makeLinesDataSource() {
  const lineReads: LinesRead[] = [];
  const saves: Save[] = [];
  const dataSource = {
    getObjectSchema: vi.fn(async () => null),
    find: vi.fn((_objectName: string, query: any) => {
      const d = deferred<any>();
      lineReads.push({ ...d, parentId: query?.$filter?.po });
      return d.promise;
    }),
    batchTransaction: vi.fn((ops: any[]) => {
      const d = deferred<any>();
      saves.push({ ...d, ops });
      return d.promise;
    }),
  };
  return { dataSource, lineReads, saves };
}

/** A panel on an existing parent record, over one text column. */
const linesBlock = (over: Record<string, unknown> = {}) => ({
  type: 'record:line_items',
  childObject: 'po_line',
  relationshipField: 'po',
  parentObject: 'po',
  parentId: 'p1',
  columns: [{ name: 'label', label: 'Line', type: 'text' }],
  ...over,
});

function mount(dataSource: unknown, block: Record<string, unknown>) {
  const tree = (b: Record<string, unknown>) => (
    <SchemaRendererProvider dataSource={dataSource as any}>
      <SchemaRenderer schema={b as any} />
    </SchemaRendererProvider>
  );
  const view = render(tree(block));
  return { rerender: (next: Record<string, unknown>) => view.rerender(tree(next)) };
}

/** The `n`-th read or save (1-based) once it has been issued. */
async function nth<T>(items: T[], n: number): Promise<T> {
  await waitFor(() => {
    if (items.length < n) throw new Error(`item ${n} not issued yet (${items.length} so far)`);
  });
  return items[n - 1];
}

async function settle(fn: () => void) {
  await act(async () => {
    fn();
    await Promise.resolve();
  });
}

const answerLines = (read: LinesRead, ...lines: Array<{ id: string; label: string }>) =>
  settle(() => read.resolve({ data: lines }));
/** The server answered: its words are shown (a request without an answer has none to show). */
const fail = (read: Deferred<any>, message: string) =>
  settle(() => read.reject(Object.assign(new Error(message), { httpStatus: 503 })));

/** The grid's line inputs (it draws no trailing entry row, objectstack#35507). */
const lineInputs = () =>
  Array.from(document.body.querySelectorAll('input[aria-label="Line"]')) as HTMLInputElement[];
/** The lines the grid draws (a blank one is not counted). */
const shownLines = () => lineInputs().map((input) => input.value).filter((value) => value !== '');
/** The grid's Add, or null when it offers none. */
const addButton = () => document.body.querySelector('[data-testid="line-items-add"]');
const saveButton = () =>
  Array.from(document.body.querySelectorAll('button')).find((b) => /^(Save|Saving…)$/.test(b.textContent ?? '')) as
    | HTMLButtonElement
    | undefined;
/** Whether the panel's banner reports `message` (the text the adapter threw). */
const bannerShows = (message: string) =>
  Array.from(document.body.querySelectorAll('p, [data-testid="md-lines-load-failed"] span')).some((el) => el.textContent === message);
/** What stands in the grid's place: the failed read's notice, or the placeholder when no read was sent. */
const placeholder = () =>
  document.body.querySelector('[data-testid="md-lines-load-failed"], [data-testid="line-items-held-for-another-parent"]');

async function editFirstLine(to: string) {
  await act(async () => {
    fireEvent.change(lineInputs()[0], { target: { value: to } });
  });
}

async function clickSave() {
  const button = saveButton();
  expect(button, 'no Save button').toBeTruthy();
  await act(async () => {
    fireEvent.click(button!);
  });
}

/** Mounts a panel on `p1`, lands `l1`, and edits it; Save is then enabled. */
async function mountP1Edited() {
  const ds = makeLinesDataSource();
  const view = mount(ds.dataSource, linesBlock());
  const first = await nth(ds.lineReads, 1);
  expect(first.parentId).toBe('p1');
  await answerLines(first, { id: 'l1', label: 'p1 line' });
  await waitFor(() => expect(shownLines()).toEqual(['p1 line']));
  await editFirstLine('p1 line edited');
  await waitFor(() => expect(saveButton()?.disabled).toBe(false));
  return { ...ds, view };
}

/** `mountP1Edited`, then the swap to `p2` whose load fails. */
async function mountP1EditedThenP2Failed() {
  const held = await mountP1Edited();
  held.view.rerender(linesBlock({ parentId: 'p2' }));
  const second = await nth(held.lineReads, 2);
  expect(second.parentId).toBe('p2');
  await fail(second, 'p2 load failed');
  await waitFor(() => expect(bannerShows('p2 load failed')).toBe(true));
  return held;
}

beforeEach(() => {
  // Each failure below is logged by the panel; keep the run readable.
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
  cleanup();
});

describe('LineItemsPanel refuses the lines it holds for another parent (objectui#10740)', () => {
  it('p1 edited, then a swap to p2 whose load FAILS: no p1 line is drawn, Save is off, and no batch is sent', async () => {
    const { dataSource } = await mountP1EditedThenP2Failed();

    expect(shownLines(), "the previous parent's edited line stayed on screen").toEqual([]);
    expect(lineInputs(), "the previous parent's lines were drawn editable").toHaveLength(0);
    expect(placeholder()).toBeTruthy();
    expect(saveButton()?.disabled, 'Save stayed enabled over another parent’s lines').toBe(true);

    // A click on the disabled control reaches nothing.
    await clickSave();
    await settle(() => {});
    expect(dataSource.batchTransaction).not.toHaveBeenCalled();
    expect(dataSource.find).toHaveBeenCalledTimes(2);
  });

  it('the same through a load that DECLINES: a swap to p2 with a refused filter leaves Save off and sends nothing', async () => {
    const { dataSource, view } = await mountP1Edited();

    // `$regex` has no lowering, so the panel's load declines before any fetch:
    // this path never reaches the load's `catch`.
    view.rerender(linesBlock({ parentId: 'p2', filter: { note: { $regex: 'a.c' } } }));
    await waitFor(() =>
      expect(document.body.querySelector('[data-testid="line-items-malformed-filter"]')).toBeTruthy(),
    );

    expect(dataSource.find).toHaveBeenCalledTimes(1);
    expect(shownLines()).toEqual([]);
    expect(saveButton()?.disabled, 'Save stayed enabled after a declined load for another parent').toBe(true);
    await clickSave();
    await settle(() => {});
    expect(dataSource.batchTransaction).not.toHaveBeenCalled();
  });

  it('a FIRST load that failed takes no line, and neither does p2 after a swap whose load fails: nothing to adopt, Save off', async () => {
    const { dataSource, lineReads } = makeLinesDataSource();
    const view = mount(dataSource, linesBlock());
    await fail(await nth(lineReads, 1), 'p1 load failed');
    await waitFor(() => expect(bannerShows('p1 load failed')).toBe(true));
    // Until objectstack#45161 an empty grid stood here, and a line added to it
    // had to be kept from p2.
    expect(addButton(), 'a line could be added over lines that were not read').toBeNull();
    expect(saveButton()?.disabled).toBe(true);

    view.rerender(linesBlock({ parentId: 'p2' }));
    await fail(await nth(lineReads, 2), 'p2 load failed');
    await waitFor(() => expect(bannerShows('p2 load failed')).toBe(true));

    expect(addButton()).toBeNull();
    expect(placeholder()).toBeTruthy();
    expect(saveButton()?.disabled).toBe(true);
    await clickSave();
    await settle(() => {});
    expect(dataSource.batchTransaction).not.toHaveBeenCalled();
  });

  it('an adapter-less mount on p1 takes no line, nor does p2; the adapter arrives and p2’s load fails: no line drawn under p2, Save off, no batch', async () => {
    const { dataSource, lineReads } = makeLinesDataSource();
    const tree = (b: Record<string, unknown>, ds: unknown) => (
      <SchemaRendererProvider dataSource={ds as any}>
        <SchemaRenderer schema={b as any} />
      </SchemaRendererProvider>
    );
    // No adapter: the load declines before any fetch and the panel draws its
    // empty grid for p1. p1's lines were not read, so it takes none.
    const view = render(tree(linesBlock(), null));
    await waitFor(() => expect(document.body.querySelector('table')).toBeTruthy());
    expect(addButton(), 'a line could be added with nothing to read p1’s lines with').toBeNull();
    expect(dataSource.find).not.toHaveBeenCalled();

    // The host moves to p2, still with no adapter.
    view.rerender(tree(linesBlock({ parentId: 'p2' }), null));
    await settle(() => {});
    expect(addButton()).toBeNull();
    expect(saveButton()?.disabled).toBe(true);

    // The adapter arrives, and p2's load fails.
    view.rerender(tree(linesBlock({ parentId: 'p2' }), dataSource));
    const first = await nth(lineReads, 1);
    expect(first.parentId).toBe('p2');
    await fail(first, 'p2 load failed');
    await waitFor(() => expect(bannerShows('p2 load failed')).toBe(true));

    expect(shownLines()).toEqual([]);
    expect(addButton()).toBeNull();
    expect(placeholder()).toBeTruthy();
    expect(saveButton()?.disabled).toBe(true);
    await clickSave();
    await settle(() => {});
    expect(dataSource.batchTransaction).not.toHaveBeenCalled();
  });
});

describe('what the rule leaves alone (objectui#10740 controls)', () => {
  it('a swap to p2 whose load SUCCEEDS: p2’s lines replace p1’s, Save is off, and a save after editing p2’s line carries l2 under p2 and nothing of l1', async () => {
    const { lineReads, saves, view } = await mountP1Edited();

    view.rerender(linesBlock({ parentId: 'p2' }));
    const second = await nth(lineReads, 2);
    expect(second.parentId).toBe('p2');
    await answerLines(second, { id: 'l2', label: 'p2 line' });
    await waitFor(() => expect(shownLines()).toEqual(['p2 line']));

    expect(placeholder()).toBeNull();
    expect(saveButton()?.disabled, 'a clean panel offered Save').toBe(true);

    await editFirstLine('p2 line edited');
    await clickSave();
    const save = await nth(saves, 1);
    expect(save.ops).toEqual([
      { object: 'po_line', action: 'update', id: 'l2', data: { label: 'p2 line edited', po: 'p2' } },
    ]);
    expect(save.ops.some((op) => op.id === 'l1'), 'p1’s line rode in p2’s batch').toBe(false);
  });

  it('a RE-load of the SAME parent that fails keeps the held edits: the edited line is drawn editable, Save is on, and the save carries l1 under p1', async () => {
    const { lineReads, saves } = await mountP1Edited();

    // The same-parent re-read that can still run while p1's edit is held is
    // the post-save reload: since objectui#10712 a change to a load input other
    // than the parent (the row cap, say) is HELD while the panel has unsaved
    // edits for the current parent, so it issues no read. The property this
    // row keeps is unchanged: a same-parent re-read that fails leaves the
    // author's lines drawn, editable and saveable under that parent. So Save
    // is pressed, its batch lands, and the reload that follows fails.
    await clickSave();
    const landed = await nth(saves, 1);
    await settle(() => landed.resolve({ results: [] }));
    const reload = await nth(lineReads, 2);
    expect(reload.parentId).toBe('p1');
    await fail(reload, 'p1 reload failed');
    await waitFor(() => expect(bannerShows('p1 reload failed')).toBe(true));

    expect(shownLines(), 'a transient failure discarded the author’s unsaved edit').toEqual(['p1 line edited']);
    expect(lineInputs().every((input) => !input.disabled)).toBe(true);
    expect(placeholder()).toBeNull();
    expect(saveButton()?.disabled).toBe(false);

    await clickSave();
    const save = await nth(saves, 2);
    expect(save.ops).toEqual([
      { object: 'po_line', action: 'update', id: 'l1', data: { label: 'p1 line edited', po: 'p1' } },
    ]);
  });

  it('after a refused state, a load for the CURRENT parent that commits takes the grid back', async () => {
    const { lineReads, view } = await mountP1EditedThenP2Failed();
    expect(placeholder()).toBeTruthy();

    // A load input other than the parent moves; p2's re-read succeeds.
    view.rerender(linesBlock({ parentId: 'p2', limit: 200 }));
    const third = await nth(lineReads, 3);
    expect(third.parentId).toBe('p2');
    await answerLines(third, { id: 'l2', label: 'p2 line' });

    await waitFor(() => expect(shownLines()).toEqual(['p2 line']));
    expect(placeholder()).toBeNull();
    expect(bannerShows('p2 load failed')).toBe(false);
    expect(saveButton()?.disabled).toBe(true);
  });

  it('a swap BACK to p1 whose load fails again draws p1’s held edit again: the same-parent rule', async () => {
    const { lineReads, view } = await mountP1EditedThenP2Failed();

    view.rerender(linesBlock({ parentId: 'p1' }));
    const third = await nth(lineReads, 3);
    expect(third.parentId).toBe('p1');
    await fail(third, 'p1 load failed again');
    await waitFor(() => expect(bannerShows('p1 load failed again')).toBe(true));

    expect(shownLines()).toEqual(['p1 line edited']);
    expect(placeholder()).toBeNull();
    expect(saveButton()?.disabled).toBe(false);
  });

  it('a FIRST load that fails draws the failure in the grid’s place, and no grid (objectstack#45161)', async () => {
    const { dataSource, lineReads } = makeLinesDataSource();
    mount(dataSource, linesBlock());
    await fail(await nth(lineReads, 1), 'p1 load failed');
    await waitFor(() => expect(bannerShows('p1 load failed')).toBe(true));

    expect(placeholder()).toBeTruthy();
    expect(document.body.querySelector('table')).toBeNull();
    expect(addButton()).toBeNull();
    expect(lineInputs()).toHaveLength(0);
    expect(shownLines()).toEqual([]);
    expect(saveButton()?.disabled, 'a clean panel offered Save').toBe(true);
  });
});
