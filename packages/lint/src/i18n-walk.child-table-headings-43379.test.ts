// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// [#43379] Two texts a page translates that the walk behind `os i18n extract`
// and `os i18n check` never asked for:
//  1. the label of a field group that places a child table
//     (`fieldGroups[].relatedList`): the parent's form heads the child's grid
//     with it, from `objects.<parent>._sections.<group>.label`;
//  2. the tab title a `.custom` arrangement writes for a related list of an
//     object the stack does not define.
// Each is asked for only where a page draws it.

import { describe, it, expect } from 'vitest';
import { collectExpectedEntries } from './i18n-walk.js';
import { validateTranslationReferences } from './validate-translation-references.js';

const entries = (config: any) => collectExpectedEntries(config, { warnedGroups: new Set() });

/** `[group, source text, text a reader sees]` of each `_sections` heading of `object`. */
const headings = (config: any, object = 'order') =>
  entries(config)
    .filter((e) => e.source === 'section' && e.path[1] === object && e.path.length === 5)
    .map((e) => [e.path[3], e.sourceValue, e.inline]);

const LINE = {
  name: 'order_line',
  label: 'Order Line',
  fields: { order: { type: 'master_detail', reference: 'order' }, qty: { type: 'number', label: 'Qty' } },
};
const LINES_GROUP = { key: 'lines', label: 'Order Lines', relatedList: 'order_line' };
const LINES = ['lines', 'Order Lines', 'Order Lines'];

const ORDER = {
  name: 'order',
  label: 'Order',
  fields: { name: { type: 'text', label: 'Name', group: 'main' } },
  fieldGroups: [{ key: 'main', label: 'Main' }, LINES_GROUP],
};
const MAIN = ['main', 'Main', 'Main'];

/** The child, with other keys on its relationship to the order. */
const lineWith = (order: Record<string, unknown>) => ({
  ...LINE,
  fields: { ...LINE.fields, order: { ...LINE.fields.order, ...order } },
});

describe('collectExpectedEntries: the heading of a child table a field group places (#43379)', () => {
  it('asks for it on an own object, for a bare child and for `child.field`, a lookup or a master-detail', () => {
    expect(headings({ objects: [ORDER, LINE] })).toEqual([MAIN, LINES]);
    const byField = { ...ORDER, fieldGroups: [ORDER.fieldGroups[0], { ...LINES_GROUP, relatedList: 'order_line.order' }] };
    expect(headings({ objects: [byField, lineWith({ type: 'lookup' })] })).toEqual([MAIN, LINES]);
  });

  it('asks for it where no other group of the object draws anything', () => {
    expect(headings({ objects: [{ ...ORDER, fields: {}, fieldGroups: [LINES_GROUP] }, LINE] })).toEqual([LINES]);
  });

  it('asks for a key `os validate` accepts', () => {
    const translations = [{ 'zh-CN': { objects: { order: { _sections: { lines: { label: '订单明细' } } } } } }];
    expect(validateTranslationReferences({ objects: [ORDER, LINE], translations })).toEqual([]);
  });

  describe('where the stack cannot tell, the heading counts as drawn', () => {
    it('the child is another package\'s object', () => {
      expect(headings({ objects: [ORDER] })).toEqual([MAIN, LINES]);
    });

    it('the relationship is a field an extension adds to the child', () => {
      const bare = { ...LINE, fields: { qty: LINE.fields.qty } };
      const adds = { extend: 'order_line', fields: { order: { type: 'lookup', reference: 'order' } } };
      expect(headings({ objects: [ORDER, bare] })).toEqual([MAIN]);
      expect(headings({ objects: [ORDER, bare], objectExtensions: [adds] })).toEqual([MAIN, LINES]);
    });
  });

  describe('a heading the page does not draw is not asked for', () => {
    it('the group has no label: the form heads the grid with the child\'s plural label', () => {
      for (const label of [undefined, '', '  ']) {
        const order = { ...ORDER, fieldGroups: [ORDER.fieldGroups[0], { ...LINES_GROUP, label }] };
        expect(headings({ objects: [order, LINE] }), String(label)).toEqual([MAIN]);
      }
    });

    it('the related list is missing: the child holds no relationship to the object, or hides its list', () => {
      expect(headings({ objects: [ORDER, lineWith({ reference: 'quote' })] })).toEqual([MAIN]);
      expect(headings({ objects: [ORDER, lineWith({ type: 'text' })] })).toEqual([MAIN]);
      expect(headings({ objects: [ORDER, lineWith({ relatedList: false })] })).toEqual([MAIN]);
    });

    it('an earlier group places the same table; a second group with a table left keeps its own', () => {
      const order = {
        ...ORDER,
        fieldGroups: [
          ...ORDER.fieldGroups,
          { key: 'again', label: 'Again', relatedList: 'order_line.order' },
        ],
      };
      expect(headings({ objects: [order, LINE] })).toEqual([MAIN, LINES]);
      const twoFks = { ...LINE, fields: { ...LINE.fields, returned_order: { type: 'lookup', reference: 'order' } } };
      const split = {
        ...ORDER,
        fieldGroups: [
          { key: 'returns', label: 'Returns', relatedList: 'order_line.returned_order' },
          LINES_GROUP,
        ],
      };
      expect(headings({ objects: [split, twoFks] })).toEqual([['returns', 'Returns', 'Returns'], LINES]);
    });

    it('the object offers no create or edit form: the record page heads the table with the list\'s title', () => {
      const readOnly = [
        { managedBy: 'append-only' },
        { userActions: { create: false, edit: false } },
        { enable: { apiMethods: ['get', 'list'] } },
      ];
      for (const keys of readOnly) {
        expect(headings({ objects: [{ ...ORDER, ...keys }, LINE] }), JSON.stringify(keys)).toEqual([MAIN]);
      }
      expect(headings({ objects: [{ ...ORDER, userActions: { create: false } }, LINE] })).toEqual([MAIN, LINES]);
    });
  });

  it('asks for it on an object with no form where it titles a field tab, and where a flow screen opens the form', () => {
    const readOnly = { ...ORDER, managedBy: 'append-only' };
    expect(headings({ objects: [{ ...readOnly, fieldTabs: [{ key: 'items', groups: ['lines'] }] }, LINE] })).toEqual([MAIN, LINES]);
    // A tab a field section leads takes that section's label.
    expect(headings({ objects: [{ ...readOnly, fieldTabs: [{ key: 'items', groups: ['main', 'lines'] }] }, LINE] })).toEqual([MAIN]);
    const flows = [{ name: 'new_order', type: 'screen', nodes: [{ id: 's', type: 'screen', config: { objectName: 'order', mode: 'create' } }] }];
    expect(headings({ objects: [readOnly, LINE], flows })).toEqual([MAIN, LINES]);
  });

  describe('an object whose API is closed (`enable.apiEnabled: false`)', () => {
    const CLOSED = { enable: { apiEnabled: false } };
    const ITEMS_TAB = [{ key: 'items', groups: ['lines'] }];
    const readOnly = { ...ORDER, managedBy: 'append-only', fieldTabs: ITEMS_TAB };

    it('a closed parent offers no form and no record page; a flow screen still draws its form', () => {
      for (const enable of [CLOSED.enable, { apiEnabled: false, apiMethods: ['create', 'update'] }]) {
        expect(headings({ objects: [{ ...ORDER, enable }, LINE] }), JSON.stringify(enable)).toEqual([MAIN]);
      }
      expect(headings({ objects: [{ ...ORDER, ...CLOSED, fieldTabs: ITEMS_TAB }, LINE] })).toEqual([MAIN]);
      const flows = [{ name: 'new_order', type: 'screen', nodes: [{ id: 's', type: 'screen', config: { objectName: 'order', mode: 'create' } }] }];
      expect(headings({ objects: [{ ...ORDER, ...CLOSED }, LINE], flows })).toEqual([MAIN, LINES]);
    });

    it('a closed child titles no field tab: the record page derives no list of it, and the next group that draws leads', () => {
      expect(headings({ objects: [readOnly, { ...LINE, ...CLOSED }] })).toEqual([MAIN]);
      const FEE = { name: 'fee', label: 'Fee', fields: { order: { type: 'lookup', reference: 'order' } } };
      const both = {
        ...readOnly,
        fieldGroups: [...ORDER.fieldGroups, { key: 'fees', label: 'Fees', relatedList: 'fee' }],
        fieldTabs: [{ key: 'items', groups: ['lines', 'fees'] }],
      };
      expect(headings({ objects: [both, { ...LINE, ...CLOSED }, FEE] })).toEqual([MAIN, ['fees', 'Fees', 'Fees']]);
      expect(headings({ objects: [both, LINE, FEE] })).toEqual([MAIN, LINES]);
    });

    it('a closed child is still headed on the parent\'s form, which takes every child a group places', () => {
      expect(headings({ objects: [ORDER, { ...LINE, ...CLOSED }] })).toEqual([MAIN, LINES]);
    });

    it('control: with the API open, and with a child that only leaves `list` out, the heading is asked for', () => {
      const open = { enable: { apiEnabled: true } };
      expect(headings({ objects: [{ ...ORDER, ...open }, LINE] })).toEqual([MAIN, LINES]);
      expect(headings({ objects: [readOnly, { ...LINE, ...open }] })).toEqual([MAIN, LINES]);
      expect(headings({ objects: [readOnly, { ...LINE, enable: { apiMethods: ['get', 'create'] } }] })).toEqual([MAIN, LINES]);
    });
  });

  describe('a group an extension places', () => {
    /** A module bringing a child of its own, and a group that places its table. */
    const FEE = { name: 'fee', label: 'Fee', fields: { order: { type: 'lookup', reference: 'order' } } };
    const FEES_GROUP = { key: 'fees', label: 'Fees', relatedList: 'fee' };
    const FEES = ['fees', 'Fees', 'Fees'];
    const PLACES = { extend: 'order', place: [{ group: FEES_GROUP }] };
    const custom = (fieldGroups: any[]) => ({ extend: 'order', priority: 300, fieldGroups });
    /** `packages[]`, each carrying the objects and extensions given, repeated at the top level as an artifact does. */
    const artifact = (...bodies: Array<{ objects?: any[]; objectExtensions?: any[] }>) => ({
      objects: bodies.flatMap((b) => b.objects ?? []),
      packages: bodies.map((b, i) => ({ manifest: { id: `com.acme.m${i}`, ...b } })),
    });

    it('is asked for on an object of the stack', () => {
      expect(headings({ objects: [ORDER, LINE, FEE], objectExtensions: [PLACES] })).toEqual([MAIN, LINES, FEES]);
      expect(headings(artifact({ objects: [ORDER, LINE] }, { objects: [FEE], objectExtensions: [PLACES] }))).toEqual([MAIN, LINES, FEES]);
    });

    it('is asked for on an object outside it, with a key `os validate` accepts', () => {
      expect(headings({ objects: [FEE], objectExtensions: [PLACES] })).toEqual([FEES]);
      expect(headings(artifact({ objects: [FEE], objectExtensions: [PLACES] }))).toEqual([FEES]);
      const translations = [{ 'zh-CN': { objects: { order: { _sections: { fees: { label: '费用' } } } } } }];
      expect(validateTranslationReferences({ objects: [FEE], objectExtensions: [PLACES], translations })).toEqual([]);
    });

    it('is not asked for where the registry does not add it, or its table does not exist', () => {
      // An object of the stack that declares no groups.
      expect(headings({ objects: [{ ...ORDER, fieldGroups: undefined }, FEE], objectExtensions: [PLACES] })).toEqual([]);
      // A child another package of the stack declares, on either kind of object.
      expect(headings(artifact({ objects: [ORDER, LINE] }, { objects: [FEE] }, { objectExtensions: [PLACES] }))).toEqual([MAIN, LINES]);
      expect(headings(artifact({ objects: [FEE] }, { objectExtensions: [PLACES] }))).toEqual([]);
      // A child of the stack that hides its list.
      const hidden = { ...FEE, fields: { order: { ...FEE.fields.order, relatedList: false } } };
      expect(headings({ objects: [hidden], objectExtensions: [PLACES] })).toEqual([]);
    });

    it('follows a `.custom` arrangement: dropped, not asked for; kept, asked for with the arrangement\'s label', () => {
      const own = { objects: [ORDER, LINE] };
      const module = { objects: [FEE], objectExtensions: [PLACES] };
      const drops = { objectExtensions: [custom([{ key: 'main', label: 'Main' }])] };
      const keeps = { objectExtensions: [custom([{ key: 'main', label: 'Main' }, { ...FEES_GROUP, label: 'All Fees' }])] };
      const renamed = ['fees', 'All Fees', 'All Fees'];
      expect(headings(artifact(own, module, drops))).toEqual([MAIN]);
      expect(headings(artifact(own, module, keeps))).toEqual([MAIN, renamed]);
      expect(headings(artifact(module, drops))).toEqual([]);
      expect(headings(artifact(module, keeps))).toEqual([renamed]);
    });

    // The known limit: an arrangement states every group whole and the target
    // is not in the stack, so a group it introduces reads as one it restates.
    it('asks for no group only the arrangement writes on an object outside the stack', () => {
      expect(headings({ objects: [FEE], objectExtensions: [custom([FEES_GROUP])] })).toEqual([]);
      expect(headings({ objects: [ORDER, LINE, FEE], objectExtensions: [custom([FEES_GROUP])] })).toEqual([FEES]);
    });
  });
});

describe('collectExpectedEntries: a tab title an arrangement writes on an object outside the stack (#43379)', () => {
  const tabs = (objectExtensions: any[], more: Record<string, unknown> = {}) =>
    entries({ objects: [], objectExtensions, ...more })
      .filter((e) => e.path[2] === '_relatedLists')
      .map((e) => [e.path.join('.'), e.sourceValue, e.inline]);
  const PEOPLE = ['objects.account._relatedLists.contact.label', 'People', 'People'];

  it('asks for each title the arrangement writes, under a key `os validate` accepts', () => {
    const arrangement = { extend: 'account', relatedLists: [{ list: 'contact', label: 'People' }, { list: 'event.related_to', label: 'Meetings' }] };
    expect(tabs([arrangement])).toEqual([
      PEOPLE,
      ['objects.account._relatedLists.event.related_to.label', 'Meetings', 'Meetings'],
    ]);
    const translations = [{ 'zh-CN': { objects: { account: { _relatedLists: { contact: { label: '联系人' } } } } } }];
    expect(validateTranslationReferences({ objects: [], objectExtensions: [arrangement], translations })).toEqual([]);
  });

  it('asks for it when a packages[] entry carries the arrangement', () => {
    const packages = [{ manifest: { id: 'com.acme.crm.custom', objectExtensions: [{ extend: 'account', relatedLists: [{ list: 'contact', label: 'People' }] }] } }];
    expect(tabs([], { packages })).toEqual([PEOPLE]);
  });

  it('asks for nothing without an arrangement, a `place` entry\'s label included: the registry may not apply it', () => {
    expect(tabs([{ extend: 'account', fields: { note: { type: 'text', label: 'Note' } } }])).toEqual([]);
    expect(tabs([{ extend: 'account', place: [{ list: 'contact', label: 'People' }] }])).toEqual([]);
  });

  it('asks for nothing where the arrangement writes no title: the owner\'s stays, and its package translates it', () => {
    expect(tabs([{ extend: 'account', relatedLists: ['contact', { list: 'case' }, { list: 'quote', columns: ['name'] }] }])).toEqual([]);
    expect(tabs([{ extend: 'account', relatedLists: [{ list: 'contact', hidden: true }] }])).toEqual([]);
  });
});
