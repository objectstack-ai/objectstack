/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#43131 — a `record:details` section `{ group: '*' }` draws the
 * rest: the fields no other section of the page's details blocks draws (the
 * other blocks: objectstack#45872), each declared group
 * under its own heading, then the ungrouped fields.
 *
 * The object below is an owner's object as an extension leaves it once merged:
 * `badge` placed into the owner's `identity` group, `cost_center` in a group
 * the extension brings (`finance`), `nickname` placed nowhere. The same object
 * without those three is what the page sees with no extension installed.
 *
 * What is pinned, each beside its control: where each kind of field lands and
 * in what order; that nothing is drawn twice; that `hideFields`, a denied
 * field and a hidden group are neither drawn nor hinted at; that a block with
 * nothing left leaves no element; that an approval band the reader would see
 * keeps the block; that a page without `'*'` is drawn as before.
 */

import * as React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import { PermissionProvider } from '@object-ui/permissions';
import { InlineEditProvider, PrintPageProvider, RecordContextProvider, SchemaRenderer } from '@object-ui/react';
import { RecordPageColumns, buildDefaultPageColumns, buildDefaultPageSchema } from '../../index';
import { resetUnresolvedSectionGroupReports } from '../record-details';

/** `useRecordEditable`'s explain probe, answered with its fail-open 501 (the binding suites do the same). */
vi.stubGlobal('fetch', (async () => new Response(null, { status: 501 })) as unknown as typeof globalThis.fetch);

const OBJECT = 'person_43131';
const text = (label: string, extra: Record<string, unknown> = {}) => ({ type: 'text', label, ...extra });

/** The owner's object. `title` is declared and unset, so the H1 dedupe hides no row. */
const OWNER = {
  name: OBJECT,
  fields: {
    title: text('Title', { hidden: true }),
    email: text('Email', { group: 'identity' }),
    phone: text('Phone', { group: 'identity' }),
    source: text('Source'),
    secret: text('Secret', { hidden: true }),
    created_at: { type: 'datetime', label: 'Created At' },
  } as Record<string, any>,
  fieldGroups: [{ key: 'identity', label: 'Identity' }] as Array<Record<string, any>>,
};
/** The same object with an extension merged. */
const EXTENDED = {
  ...OWNER,
  fields: {
    ...OWNER.fields,
    badge: text('Badge', { group: 'identity' }),
    cost_center: text('Cost Center', { group: 'finance' }),
    nickname: text('Nickname'),
  },
  fieldGroups: [...OWNER.fieldGroups, { key: 'finance', label: 'Finance' }],
};
const ROW = {
  id: 'P1',
  email: 'v-email',
  phone: 'v-phone',
  source: 'v-source',
  secret: 'v-secret',
  badge: 'v-badge',
  cost_center: 'v-cost',
  nickname: 'v-nick',
};
/** The owner's page: its own sections, then the rest. */
const OWN = { label: 'Basics', fields: ['email', 'phone', 'source'] };
const REST = { group: '*' };

interface Options {
  object?: Record<string, any>;
  row?: Record<string, any>;
  dataSource?: Record<string, any>;
  wrap?: (node: React.ReactElement) => React.ReactElement;
}

/** The block as a page draws it: through `SchemaRenderer`, in a cell of its own. */
function draw(properties: Record<string, unknown>, { object = EXTENDED, row = ROW, dataSource, wrap = (n) => n }: Options = {}) {
  const { container } = render(
    wrap(
      <RecordContextProvider objectName={OBJECT} recordId="P1" data={row} objectSchema={object} dataSource={dataSource as any}>
        <div data-cell>
          <SchemaRenderer schema={{ type: 'record:details', properties } as any} />
        </div>
      </RecordContextProvider>,
    ),
  );
  return container.querySelector('[data-cell]') as HTMLElement;
}

/** The given texts in the order the cell shows them; one absent is left out, one drawn twice is listed twice. */
function shown(cell: HTMLElement, ...texts: string[]): string[] {
  const walker = document.createTreeWalker(cell, NodeFilter.SHOW_TEXT);
  const found: string[] = [];
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const value = node.textContent?.trim() ?? '';
    if (texts.includes(value)) found.push(value);
  }
  return found;
}
const HEADINGS = ['Basics', 'Identity', 'Finance', 'Other'];
const VALUES = Object.values(ROW).slice(1);

const denying = (...fields: string[]) => (node: React.ReactElement) => (
  <PermissionProvider
    roles={[]}
    userRoles={['viewer']}
    permissions={[
      {
        object: OBJECT,
        roles: { viewer: { actions: ['read', 'update'], fieldPermissions: fields.map((field) => ({ field, read: false })) } },
      },
    ] as never}
  >
    {node}
  </PermissionProvider>
);

let consoleError: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  resetUnresolvedSectionGroupReports();
  consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  cleanup();
  consoleError.mockRestore();
});

describe("what { group: '*' } draws", () => {
  it('a placed field under its group, the extension\'s own group under its heading, an unplaced field last', () => {
    const cell = draw({ sections: [OWN, REST] });
    expect(shown(cell, ...HEADINGS, ...VALUES)).toEqual([
      'Basics', 'v-email', 'v-phone', 'v-source',
      'Identity', 'v-badge',
      'Finance', 'v-cost',
      'Other', 'v-nick',
    ]);
    // `'*'` is no unknown group.
    expect(consoleError.mock.calls.filter((call: unknown[]) => String(call[0]).includes('section group'))).toEqual([]);
  });

  it('CONTROL: the same page without it draws the authored section alone', () => {
    const cell = draw({ sections: [OWN] });
    expect(shown(cell, ...HEADINGS, ...VALUES)).toEqual(['Basics', 'v-email', 'v-phone', 'v-source']);
  });

  it('stands where it is written: a section after it is drawn after it', () => {
    const cell = draw({ sections: [REST, OWN] });
    expect(shown(cell, 'v-badge', 'v-cost', 'v-nick', 'v-email')).toEqual(['v-badge', 'v-cost', 'v-nick', 'v-email']);
  });

  it('draws no group another section names', () => {
    const cell = draw({ sections: [{ group: 'identity' }, REST] });
    expect(shown(cell, ...HEADINGS, ...VALUES)).toEqual([
      'Identity', 'v-email', 'v-phone', 'v-badge',
      'Finance', 'v-cost',
      'Other', 'v-source', 'v-nick',
    ]);
  });

  it('a group whose every field another section lists draws no heading', () => {
    const cell = draw({ sections: [{ label: 'Basics', fields: ['email', 'phone', 'badge'] }, REST] });
    expect(shown(cell, ...HEADINGS)).toEqual(['Basics', 'Finance', 'Other']);
  });

  it('alone on an object with no field groups: every visible field, with no heading', () => {
    const { fieldGroups: _groups, ...flat } = EXTENDED;
    const cell = draw({ sections: [REST] }, { object: flat });
    expect(shown(cell, ...HEADINGS, ...VALUES)).toEqual(['v-email', 'v-phone', 'v-source', 'v-badge', 'v-cost', 'v-nick']);
  });

  it('leaves out a field the object hides, and the audit fields', () => {
    const cell = draw({ sections: [REST] }, { row: { ...ROW, created_at: '2026-01-01T00:00:00Z' } });
    expect(shown(cell, 'v-secret', 'Created At')).toEqual([]);
    expect(shown(cell, 'v-email')).toEqual(['v-email']);
  });

  it('a stored second one draws nothing twice', () => {
    const cell = draw({ sections: [REST, REST] });
    expect(shown(cell, 'v-badge', 'v-nick')).toEqual(['v-badge', 'v-nick']);
  });

  it('an added field nobody has filled is named in the closing empty-sections line, not lost', () => {
    const { nickname: _nickname, ...row } = ROW;
    const cell = draw({ sections: [{ label: 'Basics', fields: ['email', 'phone', 'source', 'badge', 'cost_center'] }, REST] }, { row });
    expect(cell.textContent).toContain('Other·1 empty sections');
  });
});

describe('what it never draws', () => {
  it('a field in hideFields', () => {
    const cell = draw({ sections: [OWN, REST], hideFields: ['badge', 'nickname'] });
    expect(shown(cell, ...HEADINGS, ...VALUES)).toEqual(['Basics', 'v-email', 'v-phone', 'v-source', 'Finance', 'v-cost']);
  });

  it('a field the reader may not read, nor its heading, nor in the empty-sections line', () => {
    const { nickname: _nickname, cost_center: _cost, ...row } = ROW;
    const cell = draw({ sections: [OWN, REST] }, { row, wrap: denying('cost_center', 'nickname') });
    expect(shown(cell, ...HEADINGS, 'Cost Center', 'Nickname')).toEqual(['Basics', 'Identity']);
    expect(cell.textContent).not.toContain('empty sections');
    cleanup();
    // CONTROL: the same row for a reader who may read them.
    expect(draw({ sections: [OWN, REST] }, { row, wrap: denying() }).textContent).toContain('Finance · Other·2 empty sections');
  });

  it('a group whose own visibleWhen hides it, named by another section or not', () => {
    const object = { ...EXTENDED, fieldGroups: [OWNER.fieldGroups[0], { key: 'finance', label: 'Finance', visibleWhen: "record.email == 'x'" }] };
    expect(shown(draw({ sections: [OWN, REST] }, { object }), 'Finance', 'v-cost')).toEqual([]);
    cleanup();
    expect(shown(draw({ sections: [{ group: 'finance' }, REST] }, { object }), 'Finance', 'v-cost', 'v-nick')).toEqual(['v-nick']);
  });
});

describe('a block with nothing left to draw', () => {
  const HIDDEN = ['email', 'phone', 'source'];

  it('leaves no element when no extension adds a field', () => {
    expect(draw({ sections: [REST], hideFields: HIDDEN }, { object: OWNER }).matches(':empty')).toBe(true);
    cleanup();
    // CONTROL: the extension's fields bring it back.
    const cell = draw({ sections: [REST], hideFields: HIDDEN });
    expect(shown(cell, ...VALUES)).toEqual(['v-badge', 'v-cost', 'v-nick']);
  });

  it('leaves no element for a reader who may read none of the fields', () => {
    const wrap = denying('badge', 'cost_center', 'nickname');
    expect(draw({ sections: [REST], hideFields: HIDDEN }, { wrap }).matches(':empty')).toBe(true);
    cleanup();
    expect(draw({ sections: [REST], hideFields: HIDDEN }, { wrap: denying('badge') }).matches(':empty')).toBe(false);
  });

  it("CONTROL: a block without '*' keeps its element, as before", () => {
    expect(draw({ sections: [OWN], hideFields: HIDDEN }, { object: OWNER }).matches(':empty')).toBe(false);
  });

  it('keeps its own header when the page asks for one', () => {
    expect(draw({ sections: [REST], hideFields: HIDDEN, showHeader: true }, { object: OWNER }).matches(':empty')).toBe(false);
  });
});

/**
 * The approval band is drawn inside the block, so a block that would show it
 * is not empty. Each row states what the record page hands the band; `band` is
 * whether the band has a part left to draw, measured on the SAME state in a
 * block that has a field (where the band's own code decides).
 */
describe('the approval band of a block with no field', () => {
  const hideAll = { sections: [REST], hideFields: ['email', 'phone', 'source'] };
  const recall = { cancelPendingApproval: async () => {} };
  const PROGRESS = { behavior: 'quorum', got: 1, need: 2 };
  const rows: Array<[string, Record<string, unknown>, Record<string, unknown> | undefined, boolean]> = [
    ['no approval', { approvalReadAnswered: true }, recall, false],
    ['locked', { locked: true }, undefined, true],
    ['pending, editable', { approvalPending: true, locked: false }, undefined, true],
    ['locked, tag drawn by the page', { locked: true, approvalTagDrawnByHost: true }, undefined, false],
    ['locked, tag drawn by the page, recall left', { locked: true, approvalTagDrawnByHost: true }, recall, true],
    ['locked, tag and recall drawn by the page', { locked: true, approvalTagDrawnByHost: true, approvalRecallDrawnByHost: true }, recall, false],
    ['locked, tag drawn by the page, not the submitter', { locked: true, approvalTagDrawnByHost: true, approvalIsSubmitter: false }, recall, false],
    ['locked, tag and recall drawn by the page, tally left', { locked: true, approvalTagDrawnByHost: true, approvalRecallDrawnByHost: true, approvalProgress: PROGRESS }, recall, true],
  ];
  const wrapIn = (state: Record<string, unknown>) => (node: React.ReactElement) => (
    <InlineEditProvider canEdit={false} {...(state as any)}>{node}</InlineEditProvider>
  );

  it.each(rows)('%s', (_name, state, dataSource, band) => {
    // The band's own code, on a block with a field: what it adds to the same block with no approval.
    const withField = { sections: [{ fields: ['email'] }] };
    const text = (s: Record<string, unknown>) => {
      const cell = draw(withField, { object: OWNER, dataSource, wrap: wrapIn(s) });
      const buttons = cell.querySelectorAll('button').length;
      const drawn = `${cell.textContent}|${buttons}`;
      cleanup();
      return drawn;
    };
    expect(text(state) !== text({ approvalReadAnswered: true })).toBe(band);
    // The block with no field agrees.
    expect(draw(hideAll, { object: OWNER, dataSource, wrap: wrapIn(state) }).matches(':empty')).toBe(!band);
  });

  it('draws the band and no field', () => {
    const cell = draw(hideAll, { object: OWNER, wrap: wrapIn({ locked: true }) });
    expect(screen.getAllByText('Locked for approval')).toHaveLength(1);
    expect(shown(cell, ...HEADINGS, ...VALUES)).toEqual([]);
  });

  it('is not drawn on a print page, so nothing keeps the block there', () => {
    const wrap = (node: React.ReactElement) => wrapIn({ locked: true })(<PrintPageProvider value={{}}>{node}</PrintPageProvider>);
    expect(draw(hideAll, { object: OWNER, wrap }).matches(':empty')).toBe(true);
  });
});

/**
 * objectstack#45872 — on a page with several details blocks `'*'` draws what
 * none of them draws. The object is the card's: `project` is a field an
 * extension placed into `head`, `remark` one it placed nowhere.
 *
 * Each page is drawn through the two doors a record page has: an authored page
 * through `SchemaRenderer`, a slotted one laid out by `RecordPageColumns`.
 */
describe('several details blocks on one page', () => {
  const ORDER = {
    name: OBJECT,
    highlightFields: ['customer'],
    fields: {
      title: text('Title', { hidden: true }),
      customer: text('Customer'),
      note: text('Note'),
      project: text('Project', { group: 'head' }),
      remark: text('Remark'),
    } as Record<string, any>,
    fieldGroups: [
      { key: 'head', label: 'Head', fields: ['customer'] },
      { key: 'more', label: 'More', fields: ['note'] },
    ] as Array<Record<string, any>>,
  };
  const ORDER_ROW = { id: 'P1', customer: 'v-customer', note: 'v-note', project: 'v-project', remark: 'v-remark' };
  const TEXTS = ['Head', 'More', 'Other', 'v-customer', 'v-note', 'v-project', 'v-remark'];
  const EACH_ONCE = ['Head', 'v-customer', 'v-project', 'More', 'v-note', 'Other', 'v-remark'];
  const details = (sections: unknown[], node: Record<string, unknown> = {}, properties: Record<string, unknown> = {}) => ({
    type: 'record:details', ...node, properties: { sections, ...properties },
  });
  const HEAD = details([{ group: 'head' }]);
  const LINES = { type: 'element:text', properties: { content: 'the lines' } };
  const REMAINDER = details([{ group: 'more' }, REST]);

  type Wrap = (node: React.ReactElement) => React.ReactElement;
  interface On { object?: Record<string, any>; row?: Record<string, any>; wrap?: Wrap; dataSource?: any }
  const provide = (node: React.ReactElement, { object = ORDER, row = ORDER_ROW, wrap = (n) => n, dataSource }: On) =>
    render(wrap(
      <RecordContextProvider objectName={OBJECT} recordId="P1" data={row} objectSchema={object} dataSource={dataSource}>{node}</RecordContextProvider>,
    )).container as HTMLElement;
  const authored = (blocks: unknown[], on: On = {}) =>
    provide(<SchemaRenderer schema={{ type: 'record', pageType: 'record', object: OBJECT, regions: [{ name: 'main', components: blocks }] } as any} />, on);
  const slotted = (blocks: unknown[], on: On = {}) => {
    const page = buildDefaultPageSchema((on.object ?? ORDER) as any, { slots: { details: blocks }, hideDiscussion: true } as any);
    return provide(<RecordPageColumns tier="stack" columns={buildDefaultPageColumns(page)!} />, on);
  };
  const drawnBy = (container: HTMLElement) => shown(container, ...TEXTS);

  it.each([['an authored page', authored], ['a slotted page', slotted]] as const)('%s: a field placed into a group another block names shows once, under it', (_kind, page) => {
    expect(drawnBy(page([HEAD, LINES, REMAINDER]))).toEqual(EACH_ONCE);
    cleanup();
    // The order of the blocks changes where they stand, not what each draws.
    expect(drawnBy(page([REMAINDER, LINES, HEAD]))).toEqual(['More', 'v-note', 'Other', 'v-remark', 'Head', 'v-customer', 'v-project']);
  });

  it('CONTROL: a page with one block draws every group in it', () => {
    expect(drawnBy(authored([REMAINDER, LINES]))).toEqual(['More', 'v-note', 'Head', 'v-customer', 'v-project', 'Other', 'v-remark']);
  });

  it('a block in a tab nobody opened counts', () => {
    const tabs = { type: 'page:tabs', properties: { items: [
      { value: 'a', label: 'A', children: [LINES] },
      { value: 'b', label: 'B', children: [HEAD] },
    ] } };
    expect(drawnBy(authored([tabs, REMAINDER]))).toEqual(['More', 'v-note', 'Other', 'v-remark']);
  });

  it('a block in a closed tab of `tabs` counts', () => {
    const tabs = { type: 'tabs', defaultValue: 'a', items: [
      { value: 'a', label: 'A', content: [LINES] },
      { value: 'b', label: 'B', content: [HEAD] },
    ] };
    expect(drawnBy(authored([tabs, REMAINDER]))).toEqual(['More', 'v-note', 'Other', 'v-remark']);
  });

  it('a page of kind html is read whole too', () => {
    const html = (source: string) => provide(<SchemaRenderer schema={{ type: 'home', kind: 'html', object: OBJECT, source } as any} />, {});
    const remainder = `<record:details sections={[{ "group": "more" }, { "group": "*" }]} />`;
    const head = `<record:details sections={[{ "group": "head" }]} />`;
    expect(drawnBy(html(`<flex>${head}${remainder}</flex>`))).toEqual(EACH_ONCE);
    cleanup();
    const closed = `<tabs defaultValue="a" items={[{ "value": "a", "label": "A", "content": [] }, { "value": "b", "label": "B", "content": [${JSON.stringify({ type: 'record:details', sections: [{ group: 'head' }] })}] }]} />`;
    expect(drawnBy(html(`<flex>${closed}${remainder}</flex>`))).toEqual(['More', 'v-note', 'Other', 'v-remark']);
  });

  it('a field another block lists by name counts, and so do the highlight fields of a block that names nothing', () => {
    expect(drawnBy(authored([details([{ fields: ['project'] }]), details([REST])]))).toEqual(
      ['v-project', 'Head', 'v-customer', 'More', 'v-note', 'Other', 'v-remark']);
    cleanup();
    expect(drawnBy(authored([{ type: 'record:details', properties: {} }, details([REST])]))).toEqual(
      ['v-customer', 'Head', 'v-project', 'More', 'v-note', 'Other', 'v-remark']);
  });

  it('leaves what another block hides to that block, and does not name it', () => {
    const hiddenGroup = { ...ORDER, fieldGroups: [{ ...ORDER.fieldGroups[0], visibleWhen: "record.note == 'x'" }, ORDER.fieldGroups[1]] };
    const rest = ['More', 'v-note', 'Other', 'v-remark'];
    expect(drawnBy(authored([HEAD, REMAINDER], { object: hiddenGroup }))).toEqual(rest);
    cleanup();
    // A field the reader may not read, listed by the other block.
    const denied = authored([details([{ label: 'Named', fields: ['remark'] }]), REMAINDER, HEAD], { wrap: denying('remark') });
    expect(drawnBy(denied)).toEqual(['More', 'v-note', 'Head', 'v-customer', 'v-project']);
    expect(denied.textContent).not.toMatch(/Remark|empty sections/);
    cleanup();
    // A block its own condition hides still owns the group it names.
    expect(drawnBy(authored([details([{ group: 'head' }], { visibleWhen: "record.note == 'x'" }), REMAINDER]))).toEqual(rest);
  });

  it('a block bound to another record claims nothing here', () => {
    const dataSource = { find: vi.fn(async () => ({ data: [], total: 0 })), getObjectSchema: vi.fn(async () => ORDER) };
    const bound = details([{ group: 'head' }], { dataSource: { object: OBJECT, filter: { id: 'P2' }, limit: 1 } });
    expect(drawnBy(authored([bound, REMAINDER], { dataSource }))).toEqual(
      expect.arrayContaining(['Head', 'v-customer', 'v-project', 'Other', 'v-remark']));
  });

  it("a field a block's own `hideFields` drops stays that block's, whether it names it or draws the rest", () => {
    // `customer` is of the group the head names; `remark` is of the rest the first '*' draws.
    expect(drawnBy(authored([details([{ group: 'head' }], {}, { hideFields: ['customer'] }), REMAINDER]))).toEqual(
      ['Head', 'v-project', 'More', 'v-note', 'Other', 'v-remark']);
    cleanup();
    expect(drawnBy(authored([details([{ group: 'head' }, REST], {}, { hideFields: ['remark'] }), REMAINDER]))).toEqual(
      ['Head', 'v-customer', 'v-project', 'More', 'v-note']);
  });

  it("two '*' blocks: the first in page order draws the rest, also in a tab nobody opened", () => {
    const tabs = { type: 'page:tabs', properties: { items: [
      { value: 'a', label: 'A', children: [LINES] },
      { value: 'b', label: 'B', children: [details([REST])] },
    ] } };
    expect(drawnBy(authored([tabs, REMAINDER]))).toEqual(['More', 'v-note']);
  });

  it("two blocks that hold '*' draw the rest once: the first one not hidden", () => {
    const [one, two] = [details([{ group: 'head' }, REST]), details([{ group: 'more' }, REST])];
    const first = ['Head', 'v-customer', 'v-project', 'Other', 'v-remark', 'More', 'v-note'];
    const second = ['More', 'v-note', 'Other', 'v-remark'];
    expect(drawnBy(authored([one, two]))).toEqual(first);
    cleanup();
    // The first is hidden by its condition, or by its container's: the second draws the rest.
    const hidden = { visibleWhen: "record.note == 'x'" };
    expect(drawnBy(authored([{ ...one, ...hidden }, two]))).toEqual(second);
    cleanup();
    expect(drawnBy(authored([{ type: 'page:section', ...hidden, properties: { children: [one] } }, two]))).toEqual(second);
    cleanup();
    expect(drawnBy(authored([{ ...one, visibleWhen: "record.note == 'v-note'" }, two]))).toEqual(first);
  });

  it('a second block left with nothing to draw takes no room', () => {
    const cell = (block: Record<string, unknown>) => authored([HEAD, block]).querySelectorAll('[data-obj-type="record:details"]').length;
    const emptyRest = details([REST], {}, { hideFields: ['note', 'remark'] });
    const full = cell(details([REST]));
    cleanup();
    expect(cell(emptyRest)).toBe(full - 1);
  });
});
