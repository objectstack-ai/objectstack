/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

// View create-body conformance (objectui#2323).
//
// A view item is a list: `@objectstack/spec` 19 retired the form family
// (ADR-0159 D7), so `ViewItemSchema` has the one `list` member and a form is a
// `form` item with its own create door. The create form builds a list, and
// each build output must validate against the REAL spec `ViewItemSchema` (not
// the lenient aggregated container the client validator strips through).
//
// History: until spec 19 `ViewItemSchema` was a discriminated union with a
// `form` variant too, and this file pinned that the create form could build
// both families. The pins below are the same cases at the 19 answer: a draft
// that still names the retired family builds a list, and the spec refuses a
// `viewKind: 'form'` item.

import { describe, it, expect } from 'vitest';
// The anchors reach a dynamic `@object-ui/plugin-detail` import; its first
// load is paid here, at collection, never inside a case's clock
// (`check:test-source-alias`).
import '@object-ui/plugin-detail';
import { ViewItemSchema } from '@objectstack/spec/ui';
import { registerBuiltinAnchors } from './anchors';
import { getMetadataResource } from './registry';

registerBuiltinAnchors();

function viewConfig() {
  const cfg = getMetadataResource('view');
  if (!cfg?.createBuildBody) {
    throw new Error('view resource must define createBuildBody');
  }
  return cfg;
}

function build(draft: Record<string, unknown>): Record<string, unknown> {
  return viewConfig().createBuildBody!(draft) as Record<string, unknown>;
}

function expectSpecValid(body: unknown) {
  const res = ViewItemSchema.safeParse(body);
  expect(
    res.success,
    `ViewItem rejected by spec: ${JSON.stringify(res.error?.issues)}\nbody=${JSON.stringify(body)}`,
  ).toBe(true);
}

describe('view createBuildBody — a view item is a list (objectui#2323, ADR-0159 D7)', () => {
  it('defaults to a spec-valid list ViewItem when the layout is unset', () => {
    const body = build({ label: 'All Leads', name: 'all_leads', object: 'crm_lead' });
    expect(body.viewKind).toBe('list');
    expect((body.config as Record<string, unknown>).type).toBe('grid');
    expect((body.config as Record<string, unknown>).columns).toEqual([]);
    expect(body.config).not.toHaveProperty('sections');
    expectSpecValid(body);
  });

  it('carries the chosen list layout at config.type for a list view', () => {
    const body = build({
      label: 'Board',
      name: 'board',
      object: 'crm_lead',
      viewKind: 'list',
      kind: 'kanban',
    });
    expect(body.viewKind).toBe('list');
    expect((body.config as Record<string, unknown>).type).toBe('kanban');
    expect(body.config).toHaveProperty('columns');
    expectSpecValid(body);
  });

  it('a draft that still names the retired form family builds a spec-valid list, not a form', () => {
    const body = build({
      label: 'Intake',
      name: 'intake',
      object: 'crm_lead',
      viewKind: 'form',
      formType: 'tabbed',
    });
    expect(body.viewKind).toBe('list');
    const config = body.config as Record<string, unknown>;
    // The draft's `formType` is not read: the list layout is `kind`, unset here.
    expect(config.type).toBe('grid');
    // A list body: a `columns` array, never a form's `sections`.
    expect(config).toHaveProperty('columns');
    expect(config).not.toHaveProperty('sections');
    expect(config.data).toEqual({ provider: 'object', object: 'crm_lead' });
    expectSpecValid(body);
  });

  it('no form layout reaches the body, whichever the draft names', () => {
    for (const formType of ['simple', 'tabbed', 'wizard', 'split', 'drawer', 'modal']) {
      const body = build({ label: 'F', name: `f_${formType}`, object: 'crm_lead', viewKind: 'form', formType });
      expect(body.viewKind, formType).toBe('list');
      expect((body.config as Record<string, unknown>).type, formType).toBe('grid');
      expect(body.config, formType).not.toHaveProperty('sections');
      expectSpecValid(body);
    }
  });

  it('the spec refuses a `viewKind: \'form\'` item at `viewKind` — why the create form no longer builds one', () => {
    // The body this builder produced for a form draft until spec 19.
    const formItem = {
      name: 'crm_lead.intake',
      object: 'crm_lead',
      viewKind: 'form',
      label: 'Intake',
      config: { type: 'simple', sections: [], data: { provider: 'object', object: 'crm_lead' } },
    };
    const res = ViewItemSchema.safeParse(formItem);
    expect(res.success).toBe(false);
    expect(res.error?.issues.map((i) => i.path.join('.'))).toContain('viewKind');
    // The same item as a list is accepted: the family is what is refused.
    expectSpecValid({ ...formItem, viewKind: 'list', config: { type: 'grid', columns: [], data: formItem.config.data } });
  });

  it('seeds no form structure for any draft: a wizard draft builds an empty list (objectui#6985)', () => {
    // Until spec 19 a `formType: 'wizard'` create seeded one starter step,
    // because the spec refuses a wizard with no steps (objectstack#13622 D7).
    // A view create builds no form now, so there is nothing to seed.
    const wizard = build({ label: 'W', name: 'w', object: 'crm_lead', viewKind: 'form', formType: 'wizard' });
    expect(wizard.config).not.toHaveProperty('sections');
    expect((wizard.config as Record<string, unknown>).columns).toEqual([]);
    expectSpecValid(wizard);
  });

  it('qualifies the view name to <object>.<key>', () => {
    expect(build({ label: 'All', name: 'all', object: 'crm_lead' }).name).toBe('crm_lead.all');
    expect(
      build({ label: 'Board', name: 'board', object: 'crm_lead', kind: 'kanban' }).name,
    ).toBe('crm_lead.board');
    // An already-qualified key is left untouched.
    expect(build({ label: 'X', name: 'crm_lead.x', object: 'crm_lead' }).name).toBe('crm_lead.x');
  });
});

describe('view create form contract offers the list family only (objectui#2323, ADR-0159 D7)', () => {
  it('lists neither viewKind nor formType among the create fields', () => {
    const cfg = viewConfig();
    expect(cfg.createFields).toEqual(['label', 'name', 'object', 'kind']);
    expect(cfg.createFields).not.toContain('viewKind');
    expect(cfg.createFields).not.toContain('formType');
  });

  it('offers the list layouts, and no family or form-layout picker, in the create schema', () => {
    const props = (viewConfig().createSchema as Record<string, any>)?.properties ?? {};
    expect(props).not.toHaveProperty('viewKind');
    expect(props).not.toHaveProperty('formType');
    expect(props.kind?.enum).toEqual(['grid', 'kanban', 'gallery', 'calendar', 'timeline', 'gantt', 'chart']);
    // With one family there is nothing to gate the list layout picker on.
    // `view-create-body.visibility.test.tsx` renders the form.
    expect(props.kind).not.toHaveProperty('visibleWhen');
    expect(props.kind).not.toHaveProperty('visibleOn');
  });
});
