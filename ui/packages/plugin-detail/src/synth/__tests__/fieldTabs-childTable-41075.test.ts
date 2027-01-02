/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#41075 (ruling 7725445217, ask 1 = A) — a field tab
 * (`ObjectSchema.fieldTabs`) may name a field group that places a child
 * (`fieldGroups[].relatedList`). The parent's forms still inline the child at
 * the group; the record page draws the child's table in that field tab
 * instead of the overview, the child's own related-list tab merges into it
 * (one tab per child), and the details | tabs pin is judged on the overview
 * after the move.
 *
 * Pure and read off `buildDefaultPageSchema`'s real output. Each fact sits
 * beside its control: the same object whose `fieldTabs` does not name the
 * placing group (today's page: the table among the fields, no pin).
 */

import { describe, it, expect } from 'vitest';
import { buildDefaultPageSchema, fieldTabPlacement, type ObjectDefLike } from '../buildDefaultPageSchema';
import {
  bodyTableIdsOf,
  buildDefaultPageColumns,
  fieldTabTitleGroup,
  recordPagePinsDetails,
} from '../recordPageColumns';

/** A CRM customer whose sheet places two child tables (the card's case). */
const account = {
  name: 'account',
  label: 'Customer',
  fieldGroups: [
    { key: 'basic', label: 'Basic' },
    { key: 'demand', label: 'Product demand', relatedList: 'account_demand' },
    { key: 'rivals', label: 'Competitors', relatedList: 'account_competitor.account' },
    { key: 'notes', label: 'Notes' },
  ],
  fields: {
    name: { name: 'name', label: 'Name', type: 'text', group: 'basic' },
    owner: { name: 'owner', label: 'Owner', type: 'text', group: 'basic' },
    remark: { name: 'remark', label: 'Remark', type: 'text', group: 'notes' },
  },
} as unknown as ObjectDefLike;

// What the host passes: a plain master_detail child a group places is a body
// table that keeps its tab (`keepsTab`); a `relatedList: 'primary'` one is body only.
const DEMAND = { objectName: 'account_demand', relationshipField: 'account', title: 'Demands', isBody: true, keepsTab: true, columns: ['product', 'quantity'] };
const RIVALS = { objectName: 'account_competitor', relationshipField: 'account', title: 'Competitor rows', isBody: true };
const CONTACTS = { objectName: 'contact', relationshipField: 'account', title: 'Contacts' };
const related = [DEMAND, RIVALS, CONTACTS];

const itemsOf = (page: any): any[] => page.regions[0].components.find((n: any) => n.type === 'page:tabs').properties.items;
const values = (page: any): string[] => itemsOf(page).map((item: any) => item.value);
const item = (page: any, value: string) => itemsOf(page).find((i: any) => i.value === value);
const shape = (nodes: any[]): string[] =>
  nodes.map((n: any) =>
    n.type === 'record:related_list'
      ? `table:${n.properties.objectName}`
      : `details:${(n.properties.sections ?? []).map((s: any) => s.group ?? s.name).join(',')}`,
  );
const draw = (def: ObjectDefLike) => buildDefaultPageSchema(def, { related, hideDiscussion: true });

describe('fieldTabs naming a child-placing group (objectstack#41075)', () => {
  it('CONTROL: a tab naming only field groups leaves the tables in the overview, and the page does not pin', () => {
    const def = { ...account, fieldTabs: [{ key: 'notes', groups: ['notes'] }] } as ObjectDefLike;
    const page = draw(def);
    expect(values(page)).toEqual(['details', 'fields:notes', 'related:account_demand.account', 'related:contact.account']);
    expect(shape(item(page, 'details').children)).toEqual([
      'details:basic',
      'table:account_demand',
      'table:account_competitor',
    ]);
    expect(recordPagePinsDetails(1600, buildDefaultPageColumns(page), true)).toBe(false);
  });

  it('a tab naming the placing group draws the table there, not in the overview; the child keeps one tab', () => {
    const def = { ...account, fieldTabs: [{ key: 'demand', groups: ['demand'] }] } as ObjectDefLike;
    const page = draw(def);
    // The child's own related tab (`keepsTab`) merged into the field tab.
    expect(values(page)).toEqual(['details', 'fields:demand', 'related:contact.account']);
    const tab = item(page, 'fields:demand');
    expect(shape(tab.children)).toEqual(['table:account_demand']);
    // Titled by the placing group's label; the list keeps its columns.
    expect(tab.label).toBe('Product demand');
    expect(tab.children[0].properties).toMatchObject({ title: 'Demands', columns: ['product', 'quantity'] });
    // The overview keeps its fields and the table no tab takes.
    expect(shape(item(page, 'details').children)).toEqual(['details:basic', 'table:account_competitor', 'details:notes']);
  });

  it('moving every table out lets the wide full page pin the details beside the tabs', () => {
    const def = {
      ...account,
      fieldTabs: [
        { key: 'demand', groups: ['demand'] },
        { key: 'rivals', groups: ['rivals'] },
      ],
    } as ObjectDefLike;
    const page = draw(def);
    expect(values(page)).toEqual(['details', 'fields:demand', 'fields:rivals', 'related:contact.account']);
    // A `relatedList: 'primary'` style body table (no tab of its own) moves too.
    expect(shape(item(page, 'fields:rivals').children)).toEqual(['table:account_competitor']);
    const columns = buildDefaultPageColumns(page)!;
    expect(shape(columns.details)).toEqual(['details:basic,notes']);
    expect(recordPagePinsDetails(1600, columns, true)).toBe(true);
    // The pin's other conditions still hold: never on a drawer, never narrow.
    expect(recordPagePinsDetails(1600, columns, false)).toBe(false);
    expect(recordPagePinsDetails(600, columns, true)).toBe(false);
    // The partition names each field tab's tables.
    expect(columns.fieldTabs!.map((t) => [t.id, t.groups, t.tables])).toEqual([
      ['fields:demand', [], ['account_demand.account']],
      ['fields:rivals', [], ['account_competitor.account']],
    ]);
  });

  it('a tab mixing field groups and a placing group draws them in its groups order', () => {
    const fieldsFirst = draw({ ...account, fieldTabs: [{ key: 'sheet', groups: ['notes', 'demand'] }] } as ObjectDefLike);
    expect(shape(item(fieldsFirst, 'fields:sheet').children)).toEqual(['details:notes', 'table:account_demand']);
    expect(item(fieldsFirst, 'fields:sheet').label).toBe('Notes');
    const tableFirst = draw({ ...account, fieldTabs: [{ key: 'sheet', groups: ['demand', 'notes', 'rivals'] }] } as ObjectDefLike);
    expect(shape(item(tableFirst, 'fields:sheet').children)).toEqual([
      'table:account_demand',
      'details:notes',
      'table:account_competitor',
    ]);
    expect(item(tableFirst, 'fields:sheet').label).toBe('Product demand');
    expect(shape(item(tableFirst, 'details').children)).toEqual(['details:basic']);
  });

  it('the tab title group is the group that leads it: a placing group for a table-led tab', () => {
    const def = { ...account, fieldTabs: [{ key: 'sheet', groups: ['demand', 'notes'] }, { key: 'more', groups: ['notes', 'rivals'] }] } as ObjectDefLike;
    const columns = buildDefaultPageColumns(draw(def))!;
    const [sheet, more] = columns.fieldTabs!;
    expect(fieldTabTitleGroup(sheet, def)).toBe('demand');
    // `notes` went to the first tab, so `more` holds only the competitors' table.
    expect(more.groups).toEqual([]);
    expect(fieldTabTitleGroup(more, def)).toBe('rivals');
    // Without the object the placing group is unknown; the tab's own label stands.
    expect(fieldTabTitleGroup(sheet, undefined)).toBeUndefined();
  });

  it('a placing group without a label titles its tab with the table it leads with', () => {
    const def = {
      ...account,
      fieldGroups: account.fieldGroups!.map((g: any) => (g.key === 'demand' ? { key: 'demand', relatedList: 'account_demand' } : g)),
      fieldTabs: [{ key: 'demand', groups: ['demand'] }],
    } as ObjectDefLike;
    expect(item(draw(def), 'fields:demand').label).toBe('Demands');
  });

  it('a placing group whose list the host does not pass is skipped; a tab left with nothing is not drawn', () => {
    const def = { ...account, fieldTabs: [{ key: 'demand', groups: ['demand'] }] } as ObjectDefLike;
    const page = buildDefaultPageSchema(def, { related: [RIVALS, CONTACTS], hideDiscussion: true });
    expect(values(page)).toEqual(['details', 'related:contact.account']);
    expect(shape(item(page, 'details').children)).toEqual(['details:basic', 'table:account_competitor', 'details:notes']);
  });

  it('a declared relatedLists entry naming the child adds no second tab, and moves no field tab', () => {
    const def = {
      ...account,
      relatedLists: [{ list: 'contact' }, { list: 'account_demand', label: 'Demand lines' }],
      fieldTabs: [{ key: 'demand', groups: ['demand'] }],
    } as unknown as ObjectDefLike;
    expect(values(draw(def))).toEqual(['details', 'fields:demand', 'related:contact.account']);
  });

  it('the host reads a table a field tab draws as one of the record\'s body tables', () => {
    const control = bodyTableIdsOf(draw(account));
    expect([...control].sort()).toEqual(['account_competitor.account', 'account_demand.account']);
    const def = { ...account, fieldTabs: [{ key: 'demand', groups: ['demand'] }] } as ObjectDefLike;
    expect([...bodyTableIdsOf(draw(def))].sort()).toEqual(['account_competitor.account', 'account_demand.account']);
  });

  it("a placed table names the group whose `visibleWhen` gates it, in the overview and in a field tab; its own tab does not (objectstack#48062)", () => {
    const visibleWhen = { dialect: 'cel', source: "record.stage == 'won'" };
    const gated = {
      ...account,
      fieldGroups: account.fieldGroups!.map((g) => (g.key === 'demand' ? { ...g, visibleWhen } : g)),
    } as ObjectDefLike;
    const rules = (page: any, tab: string) =>
      Object.fromEntries(
        item(page, tab).children
          .filter((n: any) => n.type === 'record:related_list')
          .map((n: any) => [n.properties.objectName, n.placingGroup]),
      );
    const overview = draw(gated);
    expect(rules(overview, 'details')).toEqual({ account_demand: 'demand', account_competitor: undefined });
    expect(rules(overview, 'related:account_demand.account')).toEqual({ account_demand: undefined });
    const tabbed = draw({ ...gated, fieldTabs: [{ key: 'sheet', groups: ['demand', 'rivals'] }] } as ObjectDefLike);
    expect(rules(tabbed, 'fields:sheet')).toEqual({ account_demand: 'demand', account_competitor: undefined });
  });

  it('fieldTabPlacement without a table reader skips a placing group, as before', () => {
    const def = { ...account, fieldTabs: [{ key: 'sheet', groups: ['demand', 'notes'] }] } as ObjectDefLike;
    const sections = [{ group: 'basic' }, { group: 'notes' }];
    expect(fieldTabPlacement(def, sections)!.tabs.map((t) => t.slots)).toEqual([[{ section: { group: 'notes' } }]]);
    expect(fieldTabPlacement(def, sections, () => true)!.tabs.map((t) => t.slots)).toEqual([
      [{ group: 'demand', entry: 'account_demand' }, { section: { group: 'notes' } }],
    ]);
  });
});
