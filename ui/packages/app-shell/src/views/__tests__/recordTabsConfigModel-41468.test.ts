// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#41468 — 「Configure tabs」 reads the parent's `fieldTabs`. Since
 * objectstack#41075 a field tab that names a field group placing a child
 * (`fieldGroups[].relatedList`) draws that child's table, and the record page
 * draws no related-list tab of the child's own. The editor offered one anyway:
 * a tab the page never draws, which the editor could show, move or hide to no
 * effect.
 */

import { describe, expect, it } from 'vitest';
import { buildDefaultTabs } from '@object-ui/plugin-detail';
import { initialRecordTabsDraft, recordTabsCatalog } from '../recordTabsConfigModel';

const PKG = 'app.crm';

/** An opportunity whose `lines` group places its line items; `fieldTabs` optional. */
const opportunity = (extra: Record<string, unknown> = {}): Record<string, unknown> & { name: string } => ({
  name: 'opportunity',
  _packageId: PKG,
  fields: { name: { type: 'text' }, amount: { type: 'currency' } },
  fieldGroups: [
    { key: 'basics', label: 'Basics', fields: ['name', 'amount'] },
    { key: 'lines', label: 'Products', relatedList: 'opportunity_line' },
  ],
  ...extra,
});

const world = (parent: Record<string, unknown>) => [
  parent,
  // A plain master_detail FK a group names: a body table that keeps its tab (objectstack#35889).
  { name: 'opportunity_line', _packageId: PKG, fields: { opportunity: { type: 'master_detail', reference: 'opportunity' } } },
  { name: 'contact_role', _packageId: PKG, fields: { opportunity: { type: 'lookup', reference: 'opportunity' } } },
];

const FIELD_TABS = { fieldTabs: [{ key: 'products', groups: ['lines'] }] };

describe('the editor offers no tab for a child a field tab draws (objectstack#41468)', () => {
  it('a parent whose fieldTabs names the placing group: no separate entry for that child', () => {
    const parent = opportunity(FIELD_TABS);
    const objects = world(parent);
    const catalog = recordTabsCatalog(parent, objects);
    expect(catalog.candidates.map((c) => c.id)).toEqual(['contact_role.opportunity']);
    // Still a relationship, for an entry's spelling.
    expect(catalog.relationships.map((l) => `${l.childObject}.${l.referenceField}`)).toContain('opportunity_line.opportunity');
    const draft = initialRecordTabsDraft(parent, objects, catalog);
    expect(draft.order).toEqual(['contact_role.opportunity', 'sys_approval_request', 'sys_activity']);
    expect(draft.hidden).toEqual([]);
  });

  it('agrees with the page: the synthesized strip draws the child inside fields:products and no related tab of its own', () => {
    const parent = opportunity(FIELD_TABS);
    const tabs = buildDefaultTabs(parent as never, {
      related: [
        { objectName: 'opportunity_line', relationshipField: 'opportunity', isPrimary: true, isBody: true, keepsTab: true },
        { objectName: 'contact_role', relationshipField: 'opportunity' },
      ] as never,
      hideDiscussion: true,
    });
    const values = (tabs.properties.items as Array<{ value: string }>).map((item) => item.value);
    expect(values).toContain('fields:products');
    expect(values).not.toContain('related:opportunity_line.opportunity');
    expect(values).toContain('related:contact_role.opportunity');
  });

  it('a declared entry naming the child adds no tab back (it supplies title and columns only)', () => {
    const parent = opportunity({ ...FIELD_TABS, relatedLists: ['opportunity_line', 'contact_role'] });
    const objects = world(parent);
    const catalog = recordTabsCatalog(parent, objects);
    expect(catalog.candidates.map((c) => c.id)).toEqual(['contact_role.opportunity']);
    expect(initialRecordTabsDraft(parent, objects, catalog).order).toEqual([
      'contact_role.opportunity',
      'sys_approval_request',
      'sys_activity',
    ]);
  });

  it('control: the same parent without fieldTabs is unchanged, the placed child keeps its tab', () => {
    const parent = opportunity();
    const objects = world(parent);
    const catalog = recordTabsCatalog(parent, objects);
    expect(catalog.candidates.map((c) => c.id)).toEqual(['opportunity_line.opportunity', 'contact_role.opportunity']);
    expect(initialRecordTabsDraft(parent, objects, catalog).order).toEqual([
      'opportunity_line.opportunity',
      'contact_role.opportunity',
      'sys_approval_request',
      'sys_activity',
    ]);
  });

  it('control: a fieldTabs entry naming only a group of fields leaves the placed child its tab', () => {
    const parent = opportunity({ fieldTabs: [{ key: 'money', groups: ['basics'] }] });
    const catalog = recordTabsCatalog(parent, world(parent));
    expect(catalog.candidates.map((c) => c.id)).toEqual(['opportunity_line.opportunity', 'contact_role.opportunity']);
  });
});
