/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#41498 — the record page's Edit state with field tabs that keep
 * their body tables mounted (objectstack#41075):
 *
 *  - a refused Save opens the first tab holding an error the reader cannot
 *    see (a line reason shown by a hidden kept editor, or a field reason on a
 *    field of a tab not on screen), and stays when the screen already shows one;
 *  - the tab row marks the tab whose face is on screen while a table's ⤢ is
 *    open during Edit (its kept field tab, or the details);
 *  - Cancel unmounts the hidden kept editors, and a ⤢ opened before Edit shows
 *    the table's one editor in its field tab once Edit is pressed.
 *
 * The page is the real synthesized one; blocks are stubbed, and the stub draws
 * the slot's editor in a body table's place as the real renderer does. The
 * editor is a stand-in with local state that registers itself while mounted and
 * lists a line reason with the mark the real editor uses. The record's edit
 * session is a stand-in value whose `saving` / `error` / `fieldErrors` each case
 * sets, as the host's Save does on a refusal.
 */

import * as React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, cleanup, fireEvent, act } from '@testing-library/react';
import { RelatedCountStore } from '@object-ui/components';
import { RecordContextProvider } from '@object-ui/react';
import { RecordBodyTableEditorSlotContext, type RecordBodyTableEditorSlot } from '../relatedListCompact';

/** The record's edit session as the page reads it; each case sets it before a render. */
let session: { saving: boolean; error: string | null; fieldErrors: Record<string, string> | null } | null = null;

vi.mock('@object-ui/react', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  SchemaRenderer: ({ schema }: { schema: any }) => <StubNode schema={schema} />,
  useInlineEdit: () => session,
}));

/** The body tables a refused save placed a line reason on. */
const LineErrorsContext = React.createContext<ReadonlySet<string>>(new Set());

/** A block drawn as its type; a body table the edit state edits is the slot's editor, as in the real renderer. */
function StubNode({ schema }: { schema: any }) {
  const slot = React.useContext(RecordBodyTableEditorSlotContext);
  const p = schema?.properties ?? {};
  if (schema?.type === 'record:related_list' && slot && slot.ids.has(`${p.objectName}.${p.relationshipField}`)) {
    return <>{slot.render({ objectName: p.objectName, relationshipField: p.relationshipField })}</>;
  }
  return <section data-node={schema?.type} data-object={p.objectName} />;
}

/** The editors mounted now, each read by what it holds (the edit session's view of them). */
const registered = new Map<string, () => string>();

/** A stand-in body-table editor: its lines are its own state, registered while mounted; a line reason lists under it. */
function StubEditor({ id }: { id: string }) {
  const [line, setLine] = React.useState('');
  const latest = React.useRef(line);
  latest.current = line;
  const errors = React.useContext(LineErrorsContext);
  React.useEffect(() => {
    registered.set(id, () => latest.current);
    return () => {
      registered.delete(id);
    };
  }, [id]);
  return (
    <section data-editor-of={id}>
      <input data-editor={id} value={line} onChange={(event) => setLine(event.target.value)} />
      {errors.has(id) && (
        <ul role="alert">
          <li data-body-table-row-error="0">Row 1: Quantity is required</li>
        </ul>
      )}
    </section>
  );
}

import { RecordPageColumns } from '../RecordPageColumns';
import { buildDefaultPageColumns } from '../synth/recordPageColumns';
import { buildDefaultPageSchema, type ObjectDefLike } from '../synth/buildDefaultPageSchema';

let width = 0;
beforeEach(() => {
  width = 0;
  session = { saving: false, error: null, fieldErrors: null };
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  registered.clear();
  RelatedCountStore._reset();
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(() => width);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

/** A customer with two child tables, each in a field tab of its own; the demand tab also holds a field. */
const account = {
  name: 'account',
  label: 'Customer',
  fieldGroups: [
    { key: 'basic', label: 'Basic' },
    { key: 'demand', label: 'Product demand', relatedList: 'account_demand' },
    { key: 'budget', label: 'Budget' },
    { key: 'rivals', label: 'Competitors', relatedList: 'account_competitor' },
  ],
  fieldTabs: [
    { key: 'demand', groups: ['demand', 'budget'] },
    { key: 'rivals', groups: ['rivals'] },
  ],
  fields: {
    name: { name: 'name', label: 'Name', type: 'text', group: 'basic' },
    budget: { name: 'budget', label: 'Budget', type: 'currency', group: 'budget' },
  },
} as unknown as ObjectDefLike;

/** The same customer with its competitors table left in the details, beside the demand tab. */
const mixed = {
  ...account,
  fieldTabs: [{ key: 'demand', groups: ['demand', 'budget'] }],
} as unknown as ObjectDefLike;

const related = [
  { objectName: 'account_demand', relationshipField: 'account', title: 'Demands', isBody: true, keepsTab: true },
  { objectName: 'account_competitor', relationshipField: 'account', title: 'Competitors', isBody: true },
  { objectName: 'contact', relationshipField: 'account', title: 'Contacts' },
];

const DEMAND = 'account_demand.account';
const RIVALS = 'account_competitor.account';

const editSlot: RecordBodyTableEditorSlot = {
  ids: new Set([DEMAND, RIVALS]),
  render: ({ objectName, relationshipField }) => <StubEditor id={`${objectName}.${relationshipField}`} />,
};

let onEnlarge = vi.fn();
let onClose = vi.fn();
beforeEach(() => {
  onEnlarge = vi.fn();
  onClose = vi.fn();
});

function page(
  open: string | undefined,
  slot: RecordBodyTableEditorSlot | null,
  options: { def?: ObjectDefLike; lineErrors?: ReadonlySet<string> } = {},
) {
  const def = options.def ?? account;
  const columns = buildDefaultPageColumns(buildDefaultPageSchema(def, { related, hideDiscussion: true }))!;
  const find = vi.fn(async () => ({ data: [{ id: 'x' }], total: 2 }));
  const dataSource = { find, getObjectSchema: vi.fn(async () => ({ fields: {} })) };
  return (
    <RecordContextProvider objectName="account" recordId="a1" data={{ id: 'a1', name: 'Acme' }} objectSchema={def} dataSource={dataSource as any}>
      <LineErrorsContext.Provider value={options.lineErrors ?? new Set()}>
        <RecordBodyTableEditorSlotContext.Provider value={slot}>
          <RecordPageColumns
            tier="wide"
            columns={columns}
            fullPage
            enlargedRelated={open}
            onEnlargeRelated={onEnlarge}
            onCloseEnlargedRelated={onClose}
            relatedFieldsOf={() => ({})}
          />
        </RecordBodyTableEditorSlotContext.Provider>
      </LineErrorsContext.Provider>
    </RecordContextProvider>
  );
}

const editor = (id: string) => document.querySelector<HTMLInputElement>(`[data-editor="${id}"]`);
const kept = (id: string) =>
  Array.from(document.querySelectorAll('[data-record-field-tab-kept]')).find((el) => el.getAttribute('data-record-field-tab-kept') === id);
const activeTab = () => document.querySelector('[role="tab"][aria-selected="true"]')?.getAttribute('data-record-tab');
const shownLineError = (id: string) => {
  const el = document.querySelector(`[data-editor-of="${id}"] [data-body-table-row-error]`);
  return !!el && !el.closest('[hidden]');
};

/**
 * Save is pressed, then refused: `saving` goes up, and the render that ends it
 * carries the refusal's reasons — the banner's `error`, the fields' reasons and
 * the lines' — as the host places them.
 */
function refuseSave(
  rerender: (ui: React.ReactElement) => void,
  ui: (lineErrors: ReadonlySet<string>) => React.ReactElement,
  refusal: { lineErrors?: string[]; fieldErrors?: Record<string, string> },
) {
  session = { saving: true, error: null, fieldErrors: null };
  act(() => rerender(ui(new Set())));
  session = { saving: false, error: 'The save was refused.', fieldErrors: refusal.fieldErrors ?? null };
  act(() => rerender(ui(new Set(refusal.lineErrors ?? []))));
}

describe('RecordPageColumns — a refused Save opens the tab holding its error (objectstack#41498)', () => {
  it('pinned: a line error on the hidden field tab opens that tab, and the error shows there', () => {
    width = 1600;
    const { container, rerender } = render(page('fields:demand', editSlot));
    expect(container.querySelector('[data-record-page-pinned]')).not.toBeNull();
    fireEvent.change(editor(DEMAND)!, { target: { value: 'demand line' } });

    refuseSave(rerender, (lineErrors) => page('fields:demand', editSlot, { lineErrors }), { lineErrors: [RIVALS] });
    expect(onEnlarge).toHaveBeenCalledTimes(1);
    expect(onEnlarge).toHaveBeenCalledWith('fields:rivals', { replace: true });
    expect(shownLineError(RIVALS)).toBe(false);

    // The host follows the address: the competitors tab is on screen with its reason.
    act(() => rerender(page('fields:rivals', editSlot, { lineErrors: new Set([RIVALS]) })));
    expect(kept('fields:rivals')?.hasAttribute('hidden')).toBe(false);
    expect(shownLineError(RIVALS)).toBe(true);
    expect(activeTab()).toBe('fields:rivals');
    // The other tab's edited line is still held for the next Save.
    expect(registered.get(DEMAND)?.()).toBe('demand line');
  });

  it('narrow: a line error on a field tab opens it from the details', () => {
    width = 600;
    const { container, rerender } = render(page(undefined, editSlot));
    expect(container.querySelector('[data-record-page-pinned]')).toBeNull();

    refuseSave(rerender, (lineErrors) => page(undefined, editSlot, { lineErrors }), { lineErrors: [DEMAND] });
    expect(onEnlarge).toHaveBeenCalledWith('fields:demand', { replace: true });
    expect(onClose).not.toHaveBeenCalled();
  });

  it('a field error opens the field tab whose group holds the field', () => {
    width = 1600;
    const { rerender } = render(page('fields:rivals', editSlot));

    refuseSave(rerender, () => page('fields:rivals', editSlot), { fieldErrors: { budget: 'Budget must be positive' } });
    expect(onEnlarge).toHaveBeenCalledWith('fields:demand', { replace: true });
  });

  it('narrow: a field error on a field of the details opens the details', () => {
    width = 600;
    const { rerender } = render(page('fields:rivals', editSlot));

    refuseSave(rerender, () => page('fields:rivals', editSlot), { fieldErrors: { name: 'Name is required' } });
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onEnlarge).not.toHaveBeenCalled();
  });

  it('narrow: a line error on a table among the details opens the details first', () => {
    width = 600;
    const { rerender } = render(page('fields:demand', editSlot, { def: mixed }));

    refuseSave(rerender, (lineErrors) => page('fields:demand', editSlot, { def: mixed, lineErrors }), { lineErrors: [RIVALS] });
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onEnlarge).not.toHaveBeenCalled();
  });

  it('CONTROL: stays when the tab on screen already shows one of the errors', () => {
    width = 1600;
    const { rerender } = render(page('fields:demand', editSlot));

    refuseSave(rerender, (lineErrors) => page('fields:demand', editSlot, { lineErrors }), { lineErrors: [DEMAND, RIVALS] });
    expect(onEnlarge).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
    expect(shownLineError(DEMAND)).toBe(true);
  });

  it('CONTROL: a refusal no tab holds (a record-level reason) and a save that lands move nothing', () => {
    width = 1600;
    const { rerender } = render(page('fields:demand', editSlot));

    refuseSave(rerender, () => page('fields:demand', editSlot), {});
    session = { saving: true, error: null, fieldErrors: null };
    act(() => rerender(page('fields:demand', editSlot)));
    session = { saving: false, error: null, fieldErrors: null };
    act(() => rerender(page('fields:demand', editSlot, { lineErrors: new Set([RIVALS]) })));
    expect(onEnlarge).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });
});

describe('RecordPageColumns — the kept-tab layout\'s Cancel and ⤢ (objectstack#41498)', () => {
  it('Cancel unmounts every kept editor, hidden ones included, and only the open tab is drawn again', () => {
    width = 1600;
    const { container, rerender } = render(page('fields:demand', editSlot));
    fireEvent.change(editor(DEMAND)!, { target: { value: 'demand line' } });
    act(() => rerender(page('fields:rivals', editSlot)));
    expect(kept('fields:demand')?.hasAttribute('hidden')).toBe(true);
    expect(registered.has(DEMAND)).toBe(true);

    // Cancel: the host's slot goes away with the edit state.
    act(() => rerender(page('fields:rivals', null)));
    expect(container.querySelector('[data-record-field-tab-kept]')).toBeNull();
    expect(registered.size).toBe(0);
    expect(container.querySelector('[data-record-field-tab="fields:demand"]')).toBeNull();
    expect(container.querySelector('[data-record-field-tab="fields:rivals"] [data-node="record:related_list"]')).not.toBeNull();

    // A second Edit starts on fresh editors: the cancelled line is gone.
    act(() => rerender(page('fields:demand', editSlot)));
    expect(editor(DEMAND)?.value).toBe('');
  });

  it('⤢ opened before Edit: Edit shows the table\'s one editor in its field tab, and the row marks that tab', () => {
    width = 1600;
    const { container, rerender } = render(page(DEMAND, null));
    expect(container.querySelector(`[data-related-enlarged="${DEMAND}"]`)).not.toBeNull();
    expect(activeTab()).toBe(DEMAND);

    act(() => rerender(page(DEMAND, editSlot)));
    expect(document.querySelectorAll(`[data-editor="${DEMAND}"]`)).toHaveLength(1);
    expect(kept('fields:demand')?.hasAttribute('hidden')).toBe(false);
    expect(container.querySelector(`[data-related-enlarged="${DEMAND}"]`)).toBeNull();
    expect(activeTab()).toBe('fields:demand');
  });

  it('⤢ opened during Edit: the row marks the field tab on screen, not the ⤢ tab', () => {
    width = 1600;
    const { rerender } = render(page('fields:rivals', editSlot));
    act(() => rerender(page(DEMAND, editSlot)));
    expect(kept('fields:demand')?.hasAttribute('hidden')).toBe(false);
    expect(activeTab()).toBe('fields:demand');
  });

  it('narrow: ⤢ of a table among the details during Edit shows the details, its one editor, and marks 「详情」', () => {
    width = 600;
    const { container, rerender } = render(page(undefined, editSlot, { def: mixed }));
    fireEvent.change(editor(RIVALS)!, { target: { value: 'rival line' } });
    const before = editor(RIVALS);

    act(() => rerender(page(RIVALS, editSlot, { def: mixed })));
    expect(document.querySelectorAll(`[data-editor="${RIVALS}"]`)).toHaveLength(1);
    expect(editor(RIVALS)).toBe(before);
    expect(container.querySelector('[data-record-columns-shown="details"]')).not.toBeNull();
    expect(activeTab()).toBe('overview');
  });

  it('CONTROL: outside Edit, a ⤢ tab is the active one', () => {
    width = 600;
    render(page(RIVALS, null, { def: mixed }));
    expect(activeTab()).toBe(RIVALS);
  });
});
