/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#27524, Targets 8 and 9 — the record page's tab row, through
 * `RecordPageColumns`: 「概览」, then EVERY related list in the reader's
 * arrangement with its count (objectstack#35595: an empty one keeps its place,
 * muted), then 动态 last (objectstack#34590), the hidden lists' tabs at the end
 * of the dropdown; and the enlarged state as the active tab — the header and
 * the row stay as they are, the full face is drawn below the row, 「概览」
 * returns. The block renderer is stubbed, so what is measured is the page's
 * own composition; the row's width rule is pinned in `RecordTabRow-27524`.
 */

import * as React from 'react';
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { act, render, cleanup, fireEvent, waitFor } from '@testing-library/react';
import { RelatedCountStore } from '@object-ui/components';
import { createRelatedReaders, DiscussionContextProvider, RecordContextProvider, RelatedReadersContext } from '@object-ui/react';
import { RecordTimelineCountContext, RecordTimelinePanelContext } from '../recordTimelineStream';

vi.mock('@object-ui/react', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  SchemaRenderer: ({ schema }: { schema: any }) => <StubNode schema={schema} />,
}));

/** A block that draws its type and, for the 动态 stream, reports a size the way the stream does. */
function StubNode({ schema }: { schema: any }) {
  const panel = React.useContext(RecordTimelinePanelContext);
  const reporter = React.useContext(RecordTimelineCountContext);
  const isStream = schema?.type === 'record:activity';
  React.useEffect(() => {
    if (!isStream) return;
    if (panel) panel.onCount(7);
    else reporter?.(7);
  }, [isStream, panel, reporter]);
  const p = schema?.properties ?? {};
  return <section data-node={schema?.type} data-object={p.objectName} data-limit={p.limit} />;
}

import { RecordPageColumns } from '../RecordPageColumns';
import { RECORD_PAGE_TIMELINE_PANEL, buildDefaultPageColumns } from '../synth/recordPageColumns';
import { buildDefaultPageSchema } from '../synth/buildDefaultPageSchema';
import { editRelatedArrangement } from '../synth/relatedArrangement';

const RELATED = [
  { objectName: 'task', relationshipField: 'lead_id', title: 'Tasks' },
  { objectName: 'note', relationshipField: 'parent_id', title: 'Notes' },
  { objectName: 'call', relationshipField: 'lead_id', title: 'Calls' },
];
const DEFAULT = ['task.lead_id', 'note.parent_id', 'call.lead_id'];
const columnsOf = (options: { hideDiscussion?: boolean } = {}) =>
  buildDefaultPageColumns(
    buildDefaultPageSchema({ name: 'lead', fields: {} }, { related: RELATED, hideDiscussion: options.hideDiscussion ?? false }),
  )!;

const tabIds = () => Array.from(document.querySelectorAll('[role="tab"]')).map((el) => el.getAttribute('data-record-tab'));
const tabCount = (id: string) =>
  document.querySelector(`[role="tab"][data-record-tab="${id}"] [data-record-tab-count]`)?.textContent ?? null;
const activeTab = () => document.querySelector('[role="tab"][aria-selected="true"]')?.getAttribute('data-record-tab');

beforeEach(() => RelatedCountStore._reset());
afterEach(() => cleanup());

describe('the record page tab row (objectstack#27524, Target 8)', () => {
  it('sits at the bottom of the header: 详情, the panels in the reader\'s order, then 动态 (objectstack#34590)', () => {
    const stored = editRelatedArrangement(DEFAULT, undefined, { kind: 'move', id: 'call.lead_id', to: 0 }, Date.now());
    const { container } = render(
      <RecordPageColumns
        tier="wide"
        columns={columnsOf()}
        relatedArrangement={stored}
        onRelatedArrangementChange={vi.fn()}
        onEnlargeRelated={vi.fn()}
      />,
    );
    // objectstack#34590 supersedes objectstack#27524 Target 8's 动态-second: 「「动态」在最后」
    expect(tabIds()).toEqual(['overview', 'call.lead_id', 'task.lead_id', 'note.parent_id', RECORD_PAGE_TIMELINE_PANEL]);
    expect(activeTab()).toBe('overview');
    // objectstack#35890 — the first tab holds only the fields now: 「详情」.
    expect(document.querySelector('[data-record-tab="overview"]')?.textContent).toBe('Details');
    // After the header nodes, before the page's columns.
    const frame = container.querySelector('[data-page-type="record"] > div')!;
    const children = Array.from(frame.children);
    const row = container.querySelector('[data-record-tab-row]')!;
    expect(children.indexOf(row)).toBe(children.indexOf(container.querySelector('[data-record-columns]')!) - 1);
    expect(children.slice(0, children.indexOf(row)).some((el) => el.matches('[data-node="page:header"]'))).toBe(true);
  });

  it('the hidden panels\' tabs are not on the row; they wait at the end of the dropdown', () => {
    const stored = editRelatedArrangement(DEFAULT, undefined, { kind: 'hide', id: 'note.parent_id' }, Date.now());
    render(
      <RecordPageColumns
        tier="wide"
        columns={columnsOf()}
        relatedArrangement={stored}
        onRelatedArrangementChange={vi.fn()}
        onEnlargeRelated={vi.fn()}
      />,
    );
    // objectstack#34590 supersedes objectstack#27524 Target 8's 动态-second: 「「动态」在最后」
    expect(tabIds()).toEqual(['overview', 'task.lead_id', 'call.lead_id', RECORD_PAGE_TIMELINE_PANEL]);
    // objectstack#35595 — the dropdown is 「更多 N ▾」.
    expect(document.querySelector('[data-record-tab-more]')?.textContent).toBe('More 1');
  });

  it('each panel tab carries its count — the hidden ones counted too', async () => {
    const find = vi.fn(async (objectName: string, _query?: Record<string, unknown>) => ({ data: [{ id: 'x' }], total: objectName === 'task' ? 2 : objectName === 'note' ? 0 : 5 }));
    const dataSource = { find, getObjectSchema: vi.fn(async () => ({ fields: {} })) };
    const stored = editRelatedArrangement(DEFAULT, undefined, { kind: 'hide', id: 'call.lead_id' }, Date.now());
    render(
      <RecordContextProvider objectName="lead" recordId="lead-1" dataSource={dataSource as any}>
        <RecordPageColumns
          tier="wide"
          columns={columnsOf()}
          relatedArrangement={stored}
          onRelatedArrangementChange={vi.fn()}
          onEnlargeRelated={vi.fn()}
          relatedFieldsOf={() => ({})}
        />
      </RecordContextProvider>,
    );
    await waitFor(() => expect(tabCount('task.lead_id')).toBe('2'));
    // objectstack#35595 (superseding objectstack#28469) — the empty list's tab
    // keeps its place on the row, muted, with no number; only the hidden one
    // waits in the dropdown.
    expect(tabIds()).toEqual(['overview', 'task.lead_id', 'note.parent_id', RECORD_PAGE_TIMELINE_PANEL]);
    expect(tabCount('note.parent_id')).toBeNull();
    expect(document.querySelector('[data-record-tab="note.parent_id"]')?.hasAttribute('data-record-tab-empty')).toBe(true);
    expect(document.querySelector('[data-record-tab-more]')?.textContent).toBe('More 1');
    // The hidden list was counted as well: its tab sits in the dropdown with its count.
    const counted = find.mock.calls.filter((call) => call[1]?.$count === true);
    expect(counted.map((call) => call[0]).sort()).toEqual(['call', 'note', 'task']);
    // One count set feeds the tabs: no relationship is counted twice.
    expect(counted).toHaveLength(3);
  });

  it.each([
    ['the details open', undefined, ['call', 'note', 'task']],
    ['a list\'s tab open, which compares its own total', 'task.lead_id', ['call', 'note']],
  ])('after the assistant\'s turn counts again the lists the page request did not answer, once each: %s (objectstack#45464)', async (_, open, expected) => {
    let extra = 0;
    const find = vi.fn(async (_object: string, _query?: Record<string, unknown>) => ({ data: [{ id: 'x' }], total: 2 + extra }));
    const dataSource = { find, getObjectSchema: vi.fn(async () => ({ fields: {} })), getRecordPage: vi.fn() };
    const readers = createRelatedReaders();
    render(
      <RelatedReadersContext.Provider value={readers}>
        <RecordContextProvider objectName="lead" recordId="lead-1" dataSource={dataSource as any}>
          <RecordPageColumns
            tier="wide"
            columns={columnsOf()}
            enlargedRelated={open}
            onEnlargeRelated={vi.fn()}
            onCloseEnlargedRelated={vi.fn()}
            relatedFieldsOf={() => ({})}
          />
        </RecordContextProvider>
      </RelatedReadersContext.Provider>,
    );
    await waitFor(() => expect(tabCount('note.parent_id')).toBe('2'));
    find.mockClear();
    extra = 1;
    await act(async () => { await readers.readAgain(); });
    expect(find.mock.calls.map(([object]) => object).sort()).toEqual(expected);
    expect(tabCount('note.parent_id')).toBe('3');
  });

  it('a tab opens its panel\'s face; 概览 closes it', () => {
    const onEnlarge = vi.fn();
    const onClose = vi.fn();
    const { rerender } = render(
      <RecordPageColumns tier="wide" columns={columnsOf()} onEnlargeRelated={onEnlarge} onCloseEnlargedRelated={onClose} />,
    );
    fireEvent.click(document.querySelector('[data-record-tab="task.lead_id"]')!);
    expect(onEnlarge).toHaveBeenCalledWith('task.lead_id');
    rerender(
      <RecordPageColumns
        tier="wide"
        columns={columnsOf()}
        enlargedRelated="task.lead_id"
        onEnlargeRelated={onEnlarge}
        onCloseEnlargedRelated={onClose}
      />,
    );
    fireEvent.click(document.querySelector('[data-record-tab="overview"]')!);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('draws no row without a way to open a face, and none for a page with no panel', () => {
    render(<RecordPageColumns tier="wide" columns={columnsOf()} />);
    expect(document.querySelector('[data-record-tab-row]')).toBeNull();
    cleanup();
    const bare = buildDefaultPageColumns(buildDefaultPageSchema({ name: 'lead', fields: {} }, { hideDiscussion: true, hideAttachments: true }))!;
    render(<RecordPageColumns tier="wide" columns={bare} onEnlargeRelated={vi.fn()} />);
    expect(document.querySelector('[data-record-tab-row]')).toBeNull();
  });

  it('is drawn in the stack too: the narrow face keeps the row, not a tab tier', () => {
    render(<RecordPageColumns tier="stack" columns={columnsOf()} onEnlargeRelated={vi.fn()} />);
    // objectstack#34590 supersedes objectstack#27524 Target 8's 动态-second: 「「动态」在最后」
    expect(tabIds()).toEqual(['overview', ...DEFAULT, RECORD_PAGE_TIMELINE_PANEL]);
    expect(document.querySelector('[data-record-columns-shown="details"]')).not.toBeNull();
  });
});

describe('the enlarged state is the active tab (objectstack#27524, Target 9)', () => {
  it('the header and the row stay; the full table is drawn below the row, with no back line or title of its own', () => {
    const { container } = render(
      <RecordPageColumns
        tier="wide"
        columns={columnsOf()}
        enlargedRelated="note.parent_id"
        onEnlargeRelated={vi.fn()}
        onCloseEnlargedRelated={vi.fn()}
      />,
    );
    expect(activeTab()).toBe('note.parent_id');
    expect(container.querySelector('[data-node="page:header"]')).not.toBeNull();
    const face = container.querySelector('[data-related-enlarged="note.parent_id"]')!;
    expect(face.getAttribute('role')).toBe('tabpanel');
    expect(face.previousElementSibling).toBe(container.querySelector('[data-record-tab-row]'));
    expect(face.querySelector('[data-node="record:related_list"]')?.getAttribute('data-limit')).toBe('25');
    expect(face.querySelector('button, h2')).toBeNull();
    expect(container.querySelector('[data-record-columns]')).toBeNull();
  });

  it('the 动态 tab is the stream in full, and its tab carries the stream\'s size', async () => {
    const { container } = render(
      <RecordPageColumns
        tier="two-column"
        columns={columnsOf()}
        enlargedRelated={RECORD_PAGE_TIMELINE_PANEL}
        onEnlargeRelated={vi.fn()}
        onCloseEnlargedRelated={vi.fn()}
      />,
    );
    expect(activeTab()).toBe(RECORD_PAGE_TIMELINE_PANEL);
    expect(container.querySelector(`[data-related-enlarged="${RECORD_PAGE_TIMELINE_PANEL}"] [data-node="record:activity"]`)).not.toBeNull();
    // Drawn in full, not as the panel's peek.
    expect(container.querySelector('[data-record-timeline-panel]')).toBeNull();
    await waitFor(() => expect(tabCount(RECORD_PAGE_TIMELINE_PANEL)).toBe('7'));
  });

  it('a body table open in place takes a tab of its own while it is open', () => {
    const columns = buildDefaultPageColumns(
      buildDefaultPageSchema(
        { name: 'quote', fields: { name: { type: 'text', label: 'Name' } } },
        {
          sections: [{ label: 'Basic', fields: ['name'] }],
          related: [{ objectName: 'quote_line_item', relationshipField: 'quote', title: 'Line items', isBody: true }, ...RELATED],
          hideDiscussion: true,
        },
      ),
    )!;
    expect(columns.details.some((n: any) => n.properties?.objectName === 'quote_line_item')).toBe(true);
    render(<RecordPageColumns tier="wide" columns={columns} onEnlargeRelated={vi.fn()} onCloseEnlargedRelated={vi.fn()} />);
    // Closed: a body table is no panel, so it has no tab.
    expect(tabIds()).not.toContain('quote_line_item.quote');
    cleanup();
    render(
      <RecordPageColumns
        tier="wide"
        columns={columns}
        enlargedRelated="quote_line_item.quote"
        onEnlargeRelated={vi.fn()}
        onCloseEnlargedRelated={vi.fn()}
      />,
    );
    expect(tabIds().at(-1)).toBe('quote_line_item.quote');
    expect(activeTab()).toBe('quote_line_item.quote');
  });

  it('a link that opens another tab still names the 动态 count, counted from the feed the host holds (objectstack#27524)', async () => {
    // ③'s preview gate: opened on 任务, neither the 动态 panel nor its tab's
    // stream is drawn, and the stubbed stream reports nothing — the count
    // comes from the feed itself.
    const items = [
      { id: 'c1', type: 'comment', actor: 'Ada', body: 'hi', createdAt: '2026-10-30T10:00:00Z' },
      { id: 'c2', type: 'comment', actor: 'Ada', body: 'again', createdAt: '2026-10-30T11:00:00Z' },
      { id: 'a1', type: 'activity', actor: 'Ada', body: 'called', createdAt: '2026-10-29T09:00:00Z' },
    ];
    const { container } = render(
      <DiscussionContextProvider items={items as never} loading={false}>
        <RecordPageColumns
          tier="wide"
          columns={columnsOf()}
          enlargedRelated="task.lead_id"
          onEnlargeRelated={vi.fn()}
          onCloseEnlargedRelated={vi.fn()}
        />
      </DiscussionContextProvider>,
    );
    expect(activeTab()).toBe('task.lead_id');
    expect(container.querySelector('[data-node="record:activity"]')).toBeNull();
    await waitFor(() => expect(tabCount(RECORD_PAGE_TIMELINE_PANEL)).toBe('3'));
  });

  it('control: a feed still loading, or no feed held, names no 动态 count on another tab', async () => {
    render(
      <DiscussionContextProvider items={[]} loading>
        <RecordPageColumns
          tier="wide"
          columns={columnsOf()}
          enlargedRelated="task.lead_id"
          onEnlargeRelated={vi.fn()}
          onCloseEnlargedRelated={vi.fn()}
        />
      </DiscussionContextProvider>,
    );
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(tabCount(RECORD_PAGE_TIMELINE_PANEL)).toBeNull();
    cleanup();
    render(
      <RecordPageColumns
        tier="wide"
        columns={columnsOf()}
        enlargedRelated="task.lead_id"
        onEnlargeRelated={vi.fn()}
        onCloseEnlargedRelated={vi.fn()}
      />,
    );
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(tabCount(RECORD_PAGE_TIMELINE_PANEL)).toBeNull();
  });

  it('with no rail at any width (objectstack#35890), the details face names the 动态 count from the feed the host holds', async () => {
    const items = [{ id: 'c1', type: 'comment', actor: 'Ada', body: 'hi', createdAt: '2026-10-30T10:00:00Z' }];
    const { container } = render(
      <DiscussionContextProvider items={items as never} loading={false}>
        <RecordPageColumns tier="wide" columns={columnsOf()} onEnlargeRelated={vi.fn()} />
      </DiscussionContextProvider>,
    );
    expect(container.querySelector('[data-record-column="right"]')).toBeNull();
    await waitFor(() => expect(tabCount(RECORD_PAGE_TIMELINE_PANEL)).toBe('1'));
  });

  it('Esc returns to 概览', () => {
    const onClose = vi.fn();
    render(
      <RecordPageColumns
        tier="wide"
        columns={columnsOf()}
        enlargedRelated="task.lead_id"
        onEnlargeRelated={vi.fn()}
        onCloseEnlargedRelated={onClose}
      />,
    );
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

describe('a built-in tab sits where the served relatedLists places it (objectstack#41320)', () => {
  const APPROVALS = { count: 1, node: { approvals: { available: true, requests: [{ id: 'r1' }] } } };
  const declaredColumns = (relatedLists?: unknown[]) =>
    buildDefaultPageColumns(
      buildDefaultPageSchema({ name: 'lead', fields: {}, enable: { files: true }, ...(relatedLists ? { relatedLists } : {}) } as any, {
        related: RELATED,
        hideDiscussion: false,
        approvals: APPROVALS,
      }),
    )!;
  const row = (columns: ReturnType<typeof declaredColumns>, arranged?: ReturnType<typeof editRelatedArrangement>) => {
    render(
      <RecordPageColumns
        tier="wide"
        columns={columns}
        relatedArrangement={arranged}
        onRelatedArrangementChange={vi.fn()}
        onEnlargeRelated={vi.fn()}
      />,
    );
    return tabIds();
  };

  it('附件 and 审批 listed among the lists are drawn there, each where the list puts it', () => {
    expect(row(declaredColumns(['sys_approval_request', 'task', 'sys_attachment', 'note', 'call']))).toEqual([
      'overview', 'approvals', 'task.lead_id', 'attachments', 'note.parent_id', 'call.lead_id', RECORD_PAGE_TIMELINE_PANEL,
    ]);
  });

  it('the row draws the strip the synthesizer wrote: same order, tab for tab', () => {
    const relatedLists = ['task', 'sys_attachment', 'call', 'sys_approval_request', 'note'];
    const strip = buildDefaultPageSchema({ name: 'lead', fields: {}, enable: { files: true }, relatedLists } as any, {
      related: RELATED,
      hideDiscussion: false,
      approvals: APPROVALS,
    });
    const tabs = (strip.regions[0].components.find((n: any) => n.type === 'page:tabs').properties.items as any[])
      .map((item) => (item.value === 'details' ? 'overview' : item.value.replace(/^related:/, '')));
    expect(row(declaredColumns(relatedLists))).toEqual(tabs);
  });

  it('CONTROL: undeclared, the row is as before — every list, then 附件, 审批 and 动态 last', () => {
    expect(row(declaredColumns())).toEqual([
      'overview', 'task.lead_id', 'note.parent_id', 'call.lead_id', 'attachments', 'approvals', RECORD_PAGE_TIMELINE_PANEL,
    ]);
  });

  it('CONTROL: declared with the built-ins unlisted or closing the list, they close the row as before', () => {
    expect(row(declaredColumns(['call', 'task', 'note', 'sys_attachment']))).toEqual([
      'overview', 'call.lead_id', 'task.lead_id', 'note.parent_id', 'attachments', 'approvals', RECORD_PAGE_TIMELINE_PANEL,
    ]);
  });

  it('动态 listed among the lists is drawn there, on the wide page and on a phone (the stack)', () => {
    const declared = declaredColumns(['task', 'sys_activity', 'note', 'call']);
    const expected = ['overview', 'task.lead_id', RECORD_PAGE_TIMELINE_PANEL, 'note.parent_id', 'call.lead_id', 'approvals'];
    expect(row(declared)).toEqual(expected);
    cleanup();
    render(<RecordPageColumns tier="stack" columns={declared} onEnlargeRelated={vi.fn()} />);
    expect(tabIds()).toEqual(expected);
  });

  it('动态 between a list and a built-in keeps its side of each: the row is the strip, tab for tab', () => {
    const relatedLists = ['task', 'sys_activity', 'sys_attachment', 'note', 'sys_approval_request', 'call'];
    expect(row(declaredColumns(relatedLists))).toEqual([
      'overview', 'task.lead_id', RECORD_PAGE_TIMELINE_PANEL, 'attachments', 'note.parent_id', 'approvals', 'call.lead_id',
    ]);
    const strip = buildDefaultPageSchema({ name: 'lead', fields: {}, enable: { files: true }, relatedLists } as any, {
      related: RELATED,
      hideDiscussion: false,
      approvals: APPROVALS,
    });
    const tabs = (strip.regions[0].components.find((n: any) => n.type === 'page:tabs').properties.items as any[])
      .map((item) => (item.value === 'details' ? 'overview' : item.value.replace(/^related:/, '')));
    expect(tabIds()).toEqual(tabs);
  });

  it("a list the reader hid ahead of 动态 no longer counts: 动态 moves up with the lists after it", () => {
    const declared = declaredColumns(['task', 'sys_activity', 'note', 'call']);
    const hidden = editRelatedArrangement(['task.lead_id', 'note.parent_id', 'call.lead_id'], undefined, { kind: 'hide', id: 'task.lead_id' }, Date.now());
    expect(row(declared, hidden)).toEqual([
      'overview', RECORD_PAGE_TIMELINE_PANEL, 'note.parent_id', 'call.lead_id', 'approvals',
    ]);
  });

  it('CONTROL: 动态 listed last, or unlisted, closes the row as before', () => {
    expect(row(declaredColumns(['task', 'note', 'call', 'sys_attachment', 'sys_approval_request', 'sys_activity']))).toEqual([
      'overview', 'task.lead_id', 'note.parent_id', 'call.lead_id', 'attachments', 'approvals', RECORD_PAGE_TIMELINE_PANEL,
    ]);
    cleanup();
    expect(row(declaredColumns(['task', 'sys_attachment', 'note', 'call']))).toEqual([
      'overview', 'task.lead_id', 'attachments', 'note.parent_id', 'call.lead_id', 'approvals', RECORD_PAGE_TIMELINE_PANEL,
    ]);
  });

  it("the reader's arrangement moves and hides the lists around a built-in that keeps its place", () => {
    const declared = declaredColumns(['task', 'sys_attachment', 'note', 'call']);
    const lists = ['task.lead_id', 'note.parent_id', 'call.lead_id'];
    const moved = editRelatedArrangement(lists, undefined, { kind: 'move', id: 'call.lead_id', to: 0 }, Date.now());
    expect(row(declared, moved)).toEqual([
      'overview', 'call.lead_id', 'attachments', 'task.lead_id', 'note.parent_id', 'approvals', RECORD_PAGE_TIMELINE_PANEL,
    ]);
    cleanup();
    // A hidden list ahead of it no longer counts: 附件 moves up with the lists after it.
    const hidden = editRelatedArrangement(lists, undefined, { kind: 'hide', id: 'task.lead_id' }, Date.now());
    expect(row(declared, hidden)).toEqual([
      'overview', 'attachments', 'note.parent_id', 'call.lead_id', 'approvals', RECORD_PAGE_TIMELINE_PANEL,
    ]);
  });
});
