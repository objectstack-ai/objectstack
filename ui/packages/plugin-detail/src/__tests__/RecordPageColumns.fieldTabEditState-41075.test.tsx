/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#41075 (contract review 7732083285, M1) — a child table a field
 * tab draws keeps its edited lines across a tab change while the record's edit
 * state is open.
 *
 * In the edit state each body table is the host's editor
 * (`RecordBodyTableEditorSlotContext`), which holds the edited lines in its own
 * state and leaves the save when it unmounts. A field tab is now the path
 * between the record's fields and its lines, so the page keeps a field tab
 * whose table is being edited mounted, hidden while another tab is open.
 *
 * The page is the real synthesized one; blocks are stubbed, and the stub draws
 * the slot's editor in a body table's place as the real renderer does. The
 * editor is a stand-in with local state that registers itself while mounted,
 * as the real one registers with the edit session. Beside its control: with
 * no edit state open, only the open tab is drawn, as before.
 *
 * Two more paths to the same loss (the contract review's re-read of the fix):
 * a table's ⤢ opened while editing must not draw a second editor on the same
 * handle, and crossing the pin width while editing must not move the editors
 * under another parent (the layout holds the shape editing began with). And
 * the mirror: unpinned, the details are one tab among the others, so a table
 * edited among them must survive opening a field tab.
 */

import * as React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, cleanup, fireEvent, act } from '@testing-library/react';
import { RelatedCountStore } from '@object-ui/components';
import { RecordContextProvider } from '@object-ui/react';
import { RecordBodyTableEditorSlotContext, type RecordBodyTableEditorSlot } from '../relatedListCompact';

vi.mock('@object-ui/react', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  SchemaRenderer: ({ schema }: { schema: any }) => <StubNode schema={schema} />,
}));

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

/** A stand-in body-table editor: its lines are its own state, registered while it is mounted. */
function StubEditor({ id }: { id: string }) {
  const [line, setLine] = React.useState('');
  const latest = React.useRef(line);
  latest.current = line;
  React.useEffect(() => {
    registered.set(id, () => latest.current);
    return () => {
      registered.delete(id);
    };
  }, [id]);
  return <input data-editor={id} value={line} onChange={(event) => setLine(event.target.value)} />;
}

import { RecordPageColumns } from '../RecordPageColumns';
import { buildDefaultPageColumns } from '../synth/recordPageColumns';
import { buildDefaultPageSchema, type ObjectDefLike } from '../synth/buildDefaultPageSchema';

let width = 0;
/** Every ResizeObserver the page holds, fired by hand (jsdom has none). */
let resizeCallbacks: Array<() => void> = [];
beforeEach(() => {
  width = 0;
  resizeCallbacks = [];
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(callback: () => void) {
        resizeCallbacks.push(() => callback());
      }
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

/** The page's content narrows (or widens) to `next`, as a resize or an opening side panel does. */
function resizeTo(next: number) {
  width = next;
  act(() => {
    for (const fire of resizeCallbacks) fire();
  });
}

/** The card's customer sheet: two child tables, each in a field tab of its own. */
const account = {
  name: 'account',
  label: 'Customer',
  fieldGroups: [
    { key: 'basic', label: 'Basic' },
    { key: 'demand', label: 'Product demand', relatedList: 'account_demand' },
    { key: 'rivals', label: 'Competitors', relatedList: 'account_competitor' },
  ],
  fieldTabs: [
    { key: 'demand', groups: ['demand'] },
    { key: 'rivals', groups: ['rivals'] },
  ],
  fields: {
    name: { name: 'name', label: 'Name', type: 'text', group: 'basic' },
  },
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

/** The same customer with its competitors table left in the details, beside the demand tab. */
const mixed = { ...account, fieldTabs: [{ key: 'demand', groups: ['demand'] }] } as unknown as ObjectDefLike;

function page(open: string | undefined, slot: RecordBodyTableEditorSlot | null, def: ObjectDefLike = account) {
  const columns = buildDefaultPageColumns(buildDefaultPageSchema(def, { related, hideDiscussion: true }))!;
  const find = vi.fn(async () => ({ data: [{ id: 'x' }], total: 2 }));
  const dataSource = { find, getObjectSchema: vi.fn(async () => ({ fields: {} })) };
  return (
    <RecordContextProvider objectName="account" recordId="a1" data={{ id: 'a1', name: 'Acme' }} objectSchema={def} dataSource={dataSource as any}>
      <RecordBodyTableEditorSlotContext.Provider value={slot}>
        <RecordPageColumns
          tier="wide"
          columns={columns}
          fullPage
          enlargedRelated={open}
          onEnlargeRelated={vi.fn()}
          onCloseEnlargedRelated={vi.fn()}
          relatedFieldsOf={() => ({})}
        />
      </RecordBodyTableEditorSlotContext.Provider>
    </RecordContextProvider>
  );
}

const editor = (id: string) => document.querySelector<HTMLInputElement>(`[data-editor="${id}"]`);
const keptHidden = (id: string) => document.querySelector(`[data-record-field-tab-kept="${id}"]`)?.hasAttribute('hidden');

describe('RecordPageColumns — a field tab keeps its edited table across a tab change (objectstack#41075)', () => {
  it('CONTROL: with no edit state open, only the open tab is drawn', () => {
    width = 600;
    const { container, rerender } = render(page('fields:demand', null));
    expect(container.querySelector('[data-record-field-tab="fields:demand"] [data-node="record:related_list"]')).not.toBeNull();
    rerender(page(undefined, null));
    expect(container.querySelector('[data-record-field-tab="fields:demand"]')).toBeNull();
    expect(container.querySelector('[data-record-field-tab-kept]')).toBeNull();
    expect(container.querySelector('[data-record-column="details"]')).not.toBeNull();
  });

  it('narrow: a line edited in a field tab survives opening the details, and the save still sees it', () => {
    width = 600;
    const { container, rerender } = render(page('fields:demand', editSlot));
    fireEvent.change(editor(DEMAND)!, { target: { value: 'edited line' } });

    // The reader opens 「详情」 to change a field.
    rerender(page(undefined, editSlot));
    expect(container.querySelector('[data-record-column="details"]')).not.toBeNull();
    expect(keptHidden('fields:demand')).toBe(true);
    expect(registered.get(DEMAND)?.()).toBe('edited line');

    // And back: the same editor, with the line.
    rerender(page('fields:demand', editSlot));
    expect(keptHidden('fields:demand')).toBe(false);
    expect(container.querySelector('[data-record-column="details"]')).toBeNull();
    expect(editor(DEMAND)?.value).toBe('edited line');
  });

  it('pinned: two tables in two field tabs are edited in one Edit', () => {
    width = 1600;
    const { container, rerender } = render(page('fields:demand', editSlot));
    expect(container.querySelector('[data-record-page-pinned]')).not.toBeNull();
    fireEvent.change(editor(DEMAND)!, { target: { value: 'demand line' } });

    rerender(page('fields:rivals', editSlot));
    fireEvent.change(editor(RIVALS)!, { target: { value: 'rival line' } });

    expect(keptHidden('fields:demand')).toBe(true);
    expect(keptHidden('fields:rivals')).toBe(false);
    expect(registered.get(DEMAND)?.()).toBe('demand line');
    expect(registered.get(RIVALS)?.()).toBe('rival line');
    // One editor per table: the kept tab is not drawn a second time as the open face.
    expect(document.querySelectorAll(`[data-editor="${RIVALS}"]`)).toHaveLength(1);
  });

  it('a table\'s ⤢ opened while editing shows its one editor, in its field tab', () => {
    width = 1600;
    const { rerender } = render(page('fields:demand', editSlot));
    fireEvent.change(editor(DEMAND)!, { target: { value: 'demand line' } });

    rerender(page(DEMAND, editSlot));
    expect(document.querySelectorAll(`[data-editor="${DEMAND}"]`)).toHaveLength(1);
    expect(keptHidden('fields:demand')).toBe(false);
    expect(registered.get(DEMAND)?.()).toBe('demand line');
  });

  it('CONTROL: outside the edit state, the page unpins when it narrows', () => {
    width = 1600;
    const { container } = render(page('fields:demand', null));
    expect(container.querySelector('[data-record-page-pinned]')).not.toBeNull();
    resizeTo(600);
    expect(container.querySelector('[data-record-page-pinned]')).toBeNull();
  });

  it('while editing, the page keeps the layout editing began with, so no editor is moved and its lines stay', () => {
    width = 1600;
    const { container } = render(page('fields:demand', editSlot));
    fireEvent.change(editor(DEMAND)!, { target: { value: 'demand line' } });
    const before = editor(DEMAND);

    resizeTo(600);
    expect(container.querySelector('[data-record-page-pinned]')).not.toBeNull();
    expect(editor(DEMAND)).toBe(before);
    expect(registered.get(DEMAND)?.()).toBe('demand line');
  });

  it('narrow: a line edited in a table among the details survives opening a field tab, and the save still sees it', () => {
    width = 600;
    const { container, rerender } = render(page(undefined, editSlot, mixed));
    expect(container.querySelector('[data-record-page-pinned]')).toBeNull();
    fireEvent.change(editor(RIVALS)!, { target: { value: 'rival line' } });
    const before = editor(RIVALS);

    // The reader opens the demand tab to edit the other table.
    rerender(page('fields:demand', editSlot, mixed));
    expect(container.querySelector('[data-record-details-kept]')?.hasAttribute('hidden')).toBe(true);
    fireEvent.change(editor(DEMAND)!, { target: { value: 'demand line' } });
    expect(registered.get(RIVALS)?.()).toBe('rival line');
    expect(registered.get(DEMAND)?.()).toBe('demand line');

    // And back to the details: the same editor, with its line.
    rerender(page(undefined, editSlot, mixed));
    expect(container.querySelector('[data-record-details-kept]')?.hasAttribute('hidden')).toBe(false);
    expect(editor(RIVALS)).toBe(before);
  });
});
