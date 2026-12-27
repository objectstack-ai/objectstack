// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The page designer's Design canvas draws an authored `record:details` body's
 * values the way the record page does.
 *
 * A `full` record page names its detail fields (the full-create seed writes
 * `sections[].fields` as bare names). The canvas mounts the runtime
 * `record:details` renderer under a record context that holds the bound
 * object's schema but no dataSource, as every Studio preview does. The field
 * types come from that schema: without it a `select` drew its stored code and a
 * `location` drew `[Object]`.
 *
 * Everything here is real: the canvas, the record context, `record:details`,
 * `DetailView` and the `@object-ui/fields` cell renderers. Only the two
 * endpoints `PagePreview` reads (the object schema and the sample records) are
 * answered by a double.
 */

import * as React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, waitFor, within, cleanup } from '@testing-library/react';
// Loaded here, not in the first case that reaches them: the source imports them lazily.
import '@objectstack/formula/eval-permissions';
import '@objectstack/formula/formula-return';
import '@objectstack/metadata-core';
// Registers `record:details`, which the canvas resolves through the registry.
import { buildDefaultPageSchema } from '@object-ui/plugin-detail';

/** Stable stub identity: `PagePreview` carries `perms` in an effect dep list. */
const { permsStub } = vi.hoisted(() => ({
  permsStub: {
    isLoaded: true,
    checkField: () => true,
    check: () => ({ allowed: true }),
    getFieldPermissions: () => [],
    getRowFilter: () => undefined,
    getObjectApiOperations: () => undefined,
    roles: [],
    userId: null,
    systemPermissions: undefined,
    hasCapabilities: () => true,
    can: () => true,
    cannot: () => false,
  },
}));

vi.mock('@object-ui/permissions', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@object-ui/permissions')>();
  return { ...actual, usePermissions: () => permsStub as any };
});

// The source loads these lazily; pay that load at collection, not inside a
// case's clocked window.
import '@objectstack/lint';
import { PagePreview } from './PagePreview';
import {
  deriveStudioDetailSections,
  toAuthoredDetailSections,
  MORE_DETAILS_DEFAULT_LABEL,
  UNGROUPED_SECTION_DEFAULT_LABEL,
} from '../../recordDetailSections';

const OBJECT = 'showcase_account';
const OBJECT_DEF = {
  name: OBJECT,
  label: 'Account',
  // The highlights strip takes this field, so the three below stay in the
  // details body: the strip reads the same record context and draws its own.
  highlightFields: ['website'],
  fields: {
    name: { type: 'text', label: 'Account Name' },
    website: { type: 'text', label: 'Website' },
    account_code: { type: 'text', label: 'Account Code' },
    sales_region: {
      type: 'select',
      label: 'Sales Region',
      options: [
        { value: 'amer', label: 'Americas' },
        { value: 'emea', label: 'Europe' },
      ],
    },
    headquarters: { type: 'location', label: 'Headquarters' },
  },
};
const RECORD = {
  id: 'acc_1',
  name: 'Northwind',
  website: 'northwind.example',
  account_code: 'NW-001',
  sales_region: 'amer',
  headquarters: { latitude: 37.7749, longitude: -122.4194 },
};

/** The page the full-create seed writes for this object: authored, named fields. */
function fullCreateSeed(): Record<string, unknown> {
  const sections = toAuthoredDetailSections(
    deriveStudioDetailSections(OBJECT_DEF as any, {
      moreDetails: MORE_DETAILS_DEFAULT_LABEL,
      ungrouped: UNGROUPED_SECTION_DEFAULT_LABEL,
    }),
  );
  const synth = buildDefaultPageSchema(OBJECT_DEF as any, sections ? { sections: sections as any } : undefined) as {
    regions: unknown[];
    template?: unknown;
  };
  return {
    name: 'account_page',
    label: 'Account page',
    type: 'record',
    object: OBJECT,
    kind: 'full',
    regions: synth.regions,
    ...(synth.template !== undefined ? { template: synth.template } : {}),
  };
}

function stubFetch() {
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    if (url.startsWith('/api/v1/meta/object/')) return { headers: new Headers(), ok: true, json: async () => ({ item: OBJECT_DEF }) } as any;
    if (url.startsWith(`/api/v1/data/${OBJECT}`)) return { headers: new Headers(), ok: true, json: async () => ({ records: [RECORD] }) } as any;
    // The record-edit probe and anything else the real blocks ask for.
    return { headers: new Headers(), ok: true, json: async () => ({}) } as any;
  }));
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('PagePreview Design canvas: an authored record:details draws typed values', () => {
  it('names its detail fields as bare names (the premise this file pins)', () => {
    const seed = JSON.stringify(fullCreateSeed());
    expect(seed).toContain('"record:details"');
    expect(seed).toContain('"sales_region"');
    expect(seed).not.toContain('"type":"select"');
  });

  it('draws a select by its option label and a location as coordinates, never the raw value', async () => {
    stubFetch();
    render(
      <PagePreview
        type="page"
        name="account_page"
        draft={fullCreateSeed()}
        editing
        selection={null}
        onSelectionChange={() => {}}
        onPatch={vi.fn() as any}
        locale="en-US"
      />,
    );

    // The block draws its "bind a record" placeholder until the sample record
    // is bound, so wait for the bound body.
    const details = await waitFor(() => {
      const el = document.querySelector('[data-obj-type="record:details"]:not([data-record-details-placeholder])');
      expect(el).not.toBeNull();
      // Control: a plain text field reads as stored, before and after the fix.
      within(el as HTMLElement).getByText('NW-001');
      return el as HTMLElement;
    });
    const body = within(details);
    expect(body.getByText('Americas')).toBeTruthy();
    expect(body.getByText(/37\.7749, -122\.4194/)).toBeTruthy();
    expect(body.queryByText('amer')).toBeNull();
    expect(details.textContent).not.toContain('[Object]');
  });
});

/**
 * objectstack#45872 — a `record:details` section `{ group: '*' }` draws what no
 * details block of the page draws. The Design canvas draws the blocks one by
 * one, so it is told what the page's other blocks name; the Run view draws the
 * page itself. Both show what the record page shows.
 */
describe('PagePreview: a rest section counts the other details blocks of the page', () => {
  const GROUPED = {
    ...OBJECT_DEF,
    highlightFields: undefined,
    fieldGroups: [{ key: 'head', label: 'Head', fields: ['account_code'] }],
  };
  const HEAD = { type: 'record:details', properties: { sections: [{ group: 'head' }] } };
  const REST = { type: 'record:details', properties: { sections: [{ group: '*' }] } };
  const base = { name: 'account_page', label: 'Account page', type: 'record', object: OBJECT };
  const full = (...components: unknown[]) => ({ ...base, kind: 'full', regions: [{ name: 'main', components }] });

  it.each<[string, Record<string, unknown>]>([
    ['a full page', full(HEAD, REST)],
    ['a rest section in a card', full(HEAD, { type: 'page:card', properties: { title: 'Rest', children: [REST] } })],
    ['a slotted page that names the group in its details slot', { ...base, kind: 'slotted', regions: [], slots: { details: [HEAD, REST] } }],
    // The details body is the page's own here: only the whole page says it draws `head`.
    ['a slotted page whose details slot is inherited', { ...base, kind: 'slotted', regions: [], slots: { alerts: [REST] } }],
  ])('%s', async (_name, draft) => {
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (url.startsWith('/api/v1/meta/object/')) return { headers: new Headers(), ok: true, json: async () => ({ item: GROUPED }) } as any;
      if (url.startsWith(`/api/v1/data/${OBJECT}`)) return { headers: new Headers(), ok: true, json: async () => ({ records: [RECORD] }) } as any;
      return { headers: new Headers(), ok: true, json: async () => ({}) } as any;
    }));
    const onPatch = vi.fn();
    const inherited = (draft as any).slots?.alerts !== undefined;
    for (const editing of [true, false]) {
      const { container } = render(
        <PagePreview type="page" name="account_page" draft={draft} editing={editing} selection={null}
          onSelectionChange={() => {}} onPatch={onPatch as any} locale="en-US" />,
      );
      // What the rest is on this page: every field but the one `head` holds
      // (and, where the page's own body names every field, nothing).
      if (!inherited) await waitFor(() => expect(container.textContent).toContain('northwind.example'));
      else await waitFor(() => expect(container.querySelector('[data-obj-type="record:details"], [data-testid="page-slotted-default-note"]')).not.toBeNull());
      await waitFor(() => expect(container.querySelector('[data-record-details-placeholder]')).toBeNull());
      expect(container.textContent!.split('NW-001').length - 1).toBe(inherited && editing ? 0 : 1);
      cleanup();
    }
    // Drawing is all it changes: nothing is written to the draft.
    expect(JSON.stringify(draft)).not.toContain('restOfPage');
    expect(onPatch).not.toHaveBeenCalled();
  });
});
