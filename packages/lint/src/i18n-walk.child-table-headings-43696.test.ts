// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// [#43696] An `object-master-detail-form` block on a page heads each child
// collection it lists with the label of the parent's field group that places
// the child, from `objects.<parent>._sections.<group>.label`, also where the
// parent offers no create and no edit form. The walk behind `os i18n extract`
// and `os i18n check` asked for that heading only where the object offers a
// form, a flow screen opens one, or the group titles a field tab (#43379).
// What each block draws was read off the rendered block.

import { describe, it, expect } from 'vitest';
import { collectExpectedEntries } from './i18n-walk.js';
import { validateTranslationReferences } from './validate-translation-references.js';

/** `[group, source text]` of each `_sections` heading of the order, in the order asked for. */
const headings = (config: any) =>
  collectExpectedEntries(config, { warnedGroups: new Set() })
    .filter((e) => e.source === 'section' && e.path[1] === 'order' && e.path.length === 5)
    .map((e) => [e.path[3], e.sourceValue]);

const LINE = {
  name: 'order_line',
  label: 'Order Line',
  fields: { order: { type: 'master_detail', reference: 'order' }, qty: { type: 'number', label: 'Qty' } },
};
const LINES_GROUP = { key: 'lines', label: 'Order Lines', relatedList: 'order_line' };
const LINES = ['lines', 'Order Lines'];
const MAIN = ['main', 'Main'];

const OPEN = {
  name: 'order',
  label: 'Order',
  fields: { name: { type: 'text', label: 'Name', group: 'main' }, note: { type: 'text', label: 'Note' } },
  fieldGroups: [{ key: 'main', label: 'Main' }, LINES_GROUP],
};
/** The same object, whose create and edit are closed. */
const CLOSED = { ...OPEN, userActions: { create: false, edit: false } };

const block = (properties: Record<string, unknown> = {}, more: Record<string, unknown> = {}) => ({
  type: 'object-master-detail-form',
  properties: { objectName: 'order', details: [{ childObject: 'order_line' }], ...properties },
  ...more,
});
const page = (...components: any[]) => ({ name: 'entry', label: 'Entry', regions: [{ name: 'main', components }] });
/** One entry of `details`, on the order. */
const entry = (keys: Record<string, unknown> = {}) => ({ details: [{ childObject: 'order_line', ...keys }] });
const closedWith = (node: any, more: Record<string, unknown> = {}) => ({ objects: [CLOSED, LINE], pages: [page(node)], ...more });

describe('collectExpectedEntries: the child-table heading a master-detail block on a page draws (#43696)', () => {
  it('asks for it on an object whose create and edit are closed, with a key `os validate` accepts', () => {
    expect(headings({ objects: [CLOSED, LINE] })).toEqual([MAIN]);
    expect(headings(closedWith(block()))).toEqual([MAIN, LINES]);
    expect(headings({ objects: [{ ...OPEN, enable: { apiEnabled: false } }, LINE], pages: [page(block())] })).toEqual([MAIN, LINES]);
    const translations = [{ 'zh-CN': { objects: { order: { _sections: { lines: { label: '订单明细' } } } } } }];
    expect(validateTranslationReferences(closedWith(block(), { translations }) as any)).toEqual([]);
  });

  it('asks once for an object that offers a form anyway, and once for two blocks', () => {
    expect(headings({ objects: [OPEN, LINE], pages: [page(block())] })).toEqual([MAIN, LINES]);
    expect(headings(closedWith(block(), { pages: [page(block(), block()), page(block())] }))).toEqual([MAIN, LINES]);
  });

  it('finds the block inside a container and in a page slot, and by its `dataSource` binding', () => {
    const inCard = { type: 'page:card', properties: { children: [block()] } };
    expect(headings(closedWith(inCard))).toEqual([MAIN, LINES]);
    expect(headings(closedWith(undefined, { pages: [{ name: 'entry', slots: { details: block() } }] }))).toEqual([MAIN, LINES]);
    // The binding outranks `objectName`.
    const bound = { dataSource: { object: 'order' } };
    expect(headings(closedWith(block({ objectName: undefined }, bound)))).toEqual([MAIN, LINES]);
    expect(headings(closedWith(block({ objectName: 'quote' }, bound)))).toEqual([MAIN, LINES]);
    expect(headings(closedWith(block({}, { dataSource: { object: 'quote' } })))).toEqual([MAIN]);
  });

  it('asks for the group that places the relationship the entry names, or the one the form derives', () => {
    const twoFks = {
      ...LINE,
      fields: { returned: { type: 'lookup', reference: 'order' }, ...LINE.fields },
    };
    const order = {
      ...CLOSED,
      fieldGroups: [
        CLOSED.fieldGroups[0],
        { key: 'returns', label: 'Returns', relatedList: 'order_line.returned' },
        { ...LINES_GROUP, relatedList: 'order_line.order' },
      ],
    };
    const of = (keys: Record<string, unknown>) => headings({ objects: [order, twoFks], pages: [page(block(entry(keys)))] });
    expect(of({ relationshipField: 'returned' })).toEqual([MAIN, ['returns', 'Returns']]);
    // Derived: the `master_detail` before a `lookup` declared earlier.
    expect(of({})).toEqual([MAIN, LINES]);
  });

  it('asks where the stack cannot tell the relationship: the child is another package\'s object', () => {
    const order = { ...CLOSED, fieldGroups: [CLOSED.fieldGroups[0], { ...LINES_GROUP, relatedList: 'order_line.order' }] };
    expect(headings({ objects: [order], pages: [page(block())] })).toEqual([MAIN, LINES]);
  });

  it('asks for a child whose list is hidden: the entry brings the table, not the group', () => {
    const hidden = { ...LINE, fields: { ...LINE.fields, order: { ...LINE.fields.order, relatedList: false } } };
    expect(headings({ objects: [OPEN, hidden] })).toEqual([MAIN]);
    expect(headings({ objects: [OPEN, hidden], pages: [page(block())] })).toEqual([MAIN, LINES]);
  });

  describe('an entry with a `title` of its own', () => {
    const titled = entry({ title: 'Items' });

    it('still names its tab or its stop with the group\'s label, where the form draws a declared group', () => {
      expect(headings(closedWith(block(titled)))).toEqual([MAIN, LINES]);
      const tabbed = { ...titled, formType: 'tabbed', sections: [{ name: 'main', label: 'Main', fields: ['name'] }] };
      expect(headings(closedWith(block(tabbed)))).toEqual([MAIN, LINES]);
    });

    it('is not asked for where the form draws none: the collection stays below the form, under its title', () => {
      const ownSections = { ...titled, sections: [{ name: 'other', label: 'Other', fields: ['name'] }] };
      expect(headings(closedWith(block(ownSections)))).toEqual([MAIN]);
      expect(headings(closedWith(block({ ...titled, fields: ['note'] })))).toEqual([MAIN]);
    });

    it('is not asked for where the `formType` lays out no sections: `tabbed` with none, or a word this block refuses', () => {
      const main = [{ name: 'main', label: 'Main', fields: ['name'] }];
      for (const layout of [{ formType: 'tabbed' }, { formType: 'tabbed', sections: [] },
        ...['wizard', 'drawer', 'modal'].flatMap((formType) => [{ formType }, { formType, sections: main }])]) {
        expect(headings(closedWith(block({ ...titled, ...layout }))), JSON.stringify(layout)).toEqual([MAIN]);
        // Without a `title`, the label heads the grid below the form.
        expect(headings(closedWith(block(layout))), JSON.stringify(layout)).toEqual([MAIN, LINES]);
      }
      expect(headings(closedWith(block({ ...titled, formType: 'simple' })))).toEqual([MAIN, LINES]);
    });

    it('is asked for where a section written `{ group }` names a group that holds a field', () => {
      const secret = {
        ...CLOSED,
        fields: { ...CLOSED.fields, code: { type: 'text', label: 'Code', hidden: true, group: 'secret' } },
        fieldGroups: [...CLOSED.fieldGroups, { key: 'secret', label: 'Secret' }],
      };
      const of = (section: Record<string, unknown>, formType?: string) =>
        headings({ objects: [secret, LINE], pages: [page(block({ ...titled, formType, sections: [section] }))] });
      expect(of({ group: 'main' })).toEqual([MAIN, LINES]);
      expect(of({ group: 'main', columns: 1 }, 'tabbed')).toEqual([MAIN, LINES]);
      expect(of({ group: 'secret' })).toEqual([MAIN, LINES]);
      // It draws nothing for a group with no field or no declaration, whatever `name` it carries too.
      for (const section of [{ group: 'lines' }, { group: 'nope' }, { group: 'nope', name: 'main' }]) {
        expect(of(section), JSON.stringify(section)).toEqual([MAIN]);
      }
    });
  });

  describe('two field groups place one child table: the walk asks for the group the page places FIRST (#43696 shape 2)', () => {
    // An extension of the owner places a group of its own over the SAME child
    // table as the owner's `lines`. The page heads the table with whichever of
    // the two it places first; `servedFieldGroupsByObject` lists the owner's
    // group first and the placed one after, so before this fix the walk asked
    // for the owner's key whatever the anchor said.
    const EARLY = { key: 'early', label: 'Early Lines', relatedList: 'order_line' };
    const EARLY_HEADING = ['early', 'Early Lines'];
    const placing = (anchor: Record<string, unknown>) => ({
      objects: [OPEN, LINE],
      objectExtensions: [{ extend: 'order', place: [{ group: EARLY, ...anchor }] }],
    });

    it('the extension anchors its group before the owner group: its heading is the one asked for', () => {
      expect(headings(placing({ before: 'lines' }))).toEqual([MAIN, EARLY_HEADING]);
    });

    it('anchored after the owner group, the owner group stays first and keeps the heading', () => {
      expect(headings(placing({ after: 'lines' }))).toEqual([MAIN, LINES]);
    });

    it('with no anchor the placed group falls after the owner group, which keeps the heading', () => {
      expect(headings(placing({}))).toEqual([MAIN, LINES]);
    });

    const EXTRA = { key: 'extra', label: 'Extra Lines', relatedList: 'order_line' };
    const EXTRA_HEADING = ['extra', 'Extra Lines'];
    // Two SEPARATE carriers each extend the owner: one top-level
    // `objectExtensions` is a single carrier, so two of its entries to one
    // target collapse to the last — `packages[]` gives each its own carrier.
    const twoCarriers = (early: Record<string, unknown>, extra: Record<string, unknown>) => ({
      objects: [OPEN, LINE],
      packages: [
        { manifest: { objectExtensions: [{ extend: 'order', place: [{ group: EARLY, ...early }] }] } },
        { manifest: { objectExtensions: [{ extend: 'order', place: [{ group: EXTRA, ...extra }] }] } },
      ],
    });

    it('two extensions place over the one child: the group placed FIRST heads it', () => {
      // `extra` anchors before the owner group, `early` after it: the page order
      // is extra, lines, early — so `extra` is the first to place order_line.
      expect(headings(twoCarriers({ after: 'lines' }, { before: 'lines' }))).toEqual([MAIN, EXTRA_HEADING]);
    });

    it('an extension anchors on ANOTHER extension\'s placed group, not the owner\'s', () => {
      // `early` anchors before the owner's `lines`; `extra` anchors before the
      // placed `early`. The rounds splice resolves the chain: the page order is
      // extra, early, lines — `extra` first.
      expect(headings(twoCarriers({ before: 'lines' }, { before: 'early' }))).toEqual([MAIN, EXTRA_HEADING]);
    });

    // On the RECORD PAGE the group's label is drawn only inside a field tab,
    // and the tab is titled by the group its OWN `groups` list leads with — NOT
    // by the form's first-placed collision (#43696 M1). So the two can disagree:
    // the tab reads whichever of the two groups it lists, even where the form
    // heads the same table with the other.
    const closedTab = (tabGroups: string[]) => ({
      objects: [{ ...OPEN, userActions: { create: false, edit: false }, fieldTabs: [{ key: 'items', groups: tabGroups }] }, LINE],
      objectExtensions: [{ extend: 'order', place: [{ group: EARLY, before: 'lines' }] }],
    });

    it('a field tab led by the first-placed group reads that group, on a record page (parent offers no form)', () => {
      expect(headings(closedTab(['early']))).toEqual([MAIN, EARLY_HEADING]);
    });

    it('a field tab led by the OTHER group reads that one, though the form would head the table with the first-placed (M1)', () => {
      expect(headings(closedTab(['lines']))).toEqual([MAIN, LINES]);
    });

    it('an OPEN object draws BOTH: the form heads the table with the first-placed group, its field tab with the one the tab leads', () => {
      const open = {
        objects: [{ ...OPEN, fieldTabs: [{ key: 'items', groups: ['lines'] }] }, LINE],
        objectExtensions: [{ extend: 'order', place: [{ group: EARLY, before: 'lines' }] }],
      };
      expect(headings(open)).toEqual([MAIN, EARLY_HEADING, LINES]);
    });

    it('asks for a key os validate accepts', () => {
      const translations = [{ 'zh-CN': { objects: { order: { _sections: { early: { label: '明细' } } } } } }];
      expect(validateTranslationReferences({ ...placing({ before: 'lines' }), translations } as any)).toEqual([]);
    });
  });

  describe('an object the stack only EXTENDS: no owner baseline, so the served order stands (#43696 S2)', () => {
    // `order` is never declared in `objects`; two extensions place groups over
    // its child table. With no owner groups to seed the splice, lint cannot
    // re-derive the page order, so it keeps the groups as served
    // (`sectionSourceAsServed`) — the honest answer — rather than ranking an
    // anchored group ahead of the served ones, which was worse than served order.
    const A = { key: 'a', label: 'Group A', relatedList: 'order_line' };
    const B = { key: 'b', label: 'Group B', relatedList: 'order_line' };
    // `order` is absent from `objects`; two packages each place a group over it.
    const extendOnly = {
      objects: [LINE],
      packages: [
        { manifest: { objectExtensions: [{ extend: 'order', place: [{ group: A }] }] } },
        { manifest: { objectExtensions: [{ extend: 'order', place: [{ group: B, before: 'a' }] }] } },
      ],
    };

    it('keeps the served order when two placed groups name the one child: the first SERVED heads it', () => {
      // `b` anchors before `a`, but with no owner slots the anchor has nothing
      // to splice against, so served order (a, then b) stands and `a` heads it —
      // ranking the anchored `b` first would be worse than the served order.
      expect(headings(extendOnly)).toEqual([['a', 'Group A']]);
    });

    it('asks for a key os validate accepts', () => {
      const translations = [{ 'zh-CN': { objects: { order: { _sections: { a: { label: '甲' } } } } } }];
      expect(validateTranslationReferences({ ...extendOnly, translations } as any)).toEqual([]);
    });
  });

  it('asks for no heading the block does not draw', () => {
    const FEE = { name: 'fee', label: 'Fee', fields: { order: { type: 'lookup', reference: 'order' } } };
    // It lists another child, no child at all, or an entry that names none.
    for (const details of [[{ childObject: 'fee' }], [], undefined, [{}, null]]) {
      expect(headings({ objects: [CLOSED, LINE, FEE], pages: [page(block({ details }))] }), JSON.stringify(details)).toEqual([MAIN]);
    }
    // No group places the child, or the group has no label: the child's plural label heads it.
    const ungrouped = { ...CLOSED, fieldGroups: [CLOSED.fieldGroups[0]] };
    const unlabelled = { ...CLOSED, fieldGroups: [CLOSED.fieldGroups[0], { ...LINES_GROUP, label: ' ' }] };
    for (const order of [ungrouped, unlabelled]) {
      expect(headings({ objects: [order, LINE], pages: [page(block())] })).toEqual([MAIN]);
    }
    // Another block on the same object, and a block opening another object.
    expect(headings(closedWith({ type: 'object-form', properties: { objectName: 'order' } }))).toEqual([MAIN]);
    expect(headings(closedWith(block({ objectName: 'quote' })))).toEqual([MAIN]);
  });
});
