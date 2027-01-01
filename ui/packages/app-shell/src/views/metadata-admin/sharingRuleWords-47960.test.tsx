// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#47960: an application's own sharing rules were listed as they are
 * stored (`field: seller_company`, `edit`), and their Clone dialog said the same
 * beside the raw condition. Both speak the words of the rule form, and a rule for
 * the business unit on the record no longer reads like one for a user.
 */

import '@testing-library/jest-dom/vitest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { MetadataCtx, SchemaRendererProvider, type MetadataContextValue } from '@object-ui/react';
import { registerBuiltinAnchors } from './anchors';
import { resolveResourceConfig } from './registry';
import { SharingRuleCloneDialog } from './SharingRuleCloneDialog';
// What the cells load lazily, paid at collection (check:test-source-alias).
import './sharedWithCell';
import './objectNameCell';
import '../widget-ref-cells/WidgetRefCellFaces';
import '@object-ui/fields/widgets/FilterConditionField';
import '@object-ui/plugin-detail';
import '@objectstack/spec/identity';

vi.mock('./useMetadata', async (importOriginal) => {
  const client: Record<string, unknown> = { list: async () => [{ name: 'invoice', label: 'Invoice' }], withPreviewDrafts: () => client };
  return { ...(await importOriginal<Record<string, unknown>>()), useMetadataClient: () => client };
});

const KINDS = [
  ['user', 'User'], ['team', 'Team'], ['business_unit', 'Business unit'], ['position', 'Position'],
  ['unit_and_subordinates', 'Business unit and subordinates'], ['queue', 'Queue'], ['field', 'User on the record'],
].map(([value, label]) => ({ value, label }));
const SCHEMAS: Record<string, unknown> = {
  sys_sharing_rule: {
    name: 'sys_sharing_rule',
    fields: {
      recipient_type: { type: 'select', options: KINDS },
      access_level: { type: 'select', options: [{ value: 'read', label: 'Read' }, { value: 'edit', label: 'Read and edit' }] },
    },
  },
  invoice: {
    name: 'invoice',
    fields: {
      status: { type: 'select', label: 'Status', options: [{ value: 'paid', label: 'Paid up' }] },
      seller_company: { type: 'lookup', reference: 'sys_business_unit', label: 'Seller company' },
      approver: { type: 'user', label: 'Approver' },
    },
  },
};
const UNITS = [{ id: 'bu_ops', name: 'Field Operations' }];
const SOURCE = {
  getObjectSchema: async (object: string) => SCHEMAS[object] ?? null,
  find: async (object: string) => ({ data: object === 'sys_business_unit' ? UNITS : [] }),
};
const STORE = {
  apps: [], objects: [], dashboards: [], reports: [], pages: [], loading: false, error: null,
  refresh: async () => {}, invalidate: () => {}, getItem: async () => null, getItemsByType: () => [],
  ensureType: async (type: string) => (type === 'position' ? [{ name: 'manager', label: 'Sales manager' }] : []),
} as unknown as MetadataContextValue;

const draw = (node: React.ReactNode) =>
  render(
    <MemoryRouter>
      <MetadataCtx.Provider value={STORE}>
        <SchemaRendererProvider dataSource={SOURCE as never}>{node}</SchemaRendererProvider>
      </MetadataCtx.Provider>
    </MemoryRouter>,
  );

registerBuiltinAnchors();
const cells = resolveResourceConfig('sharing_rule').listCells;

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('the list of the rules an application declares (objectstack#47960)', () => {
  it.each([
    [{ type: 'position', value: 'manager' }, 'PositionSales manager'],
    [{ type: 'unit_and_subordinates', value: 'bu_ops' }, 'Business unit and subordinatesField Operations and the units below it'],
    [{ type: 'field', value: 'approver' }, 'User on the recordApprover'],
    [{ type: 'field', value: 'seller_company', expandAs: 'business_unit' }, 'Business unit on the recordSeller company'],
    [{ type: 'field', value: 'seller_company', expandAs: 'unit_and_subordinates' }, 'Business unit on the record and subordinatesSeller company'],
  ])('%j reads as "%s"', async (sharedWith, words) => {
    draw(<p data-testid="cell">{cells?.sharedWith?.render?.(sharedWith, { name: 'r', object: 'invoice', sharedWith })}</p>);
    await waitFor(() => expect(screen.getByTestId('cell').textContent?.replace(/[\u2066-\u2069]/g, '')).toBe(words));
  });

  it('names the access level by its option', async () => {
    draw(<p data-testid="cell">{cells?.accessLevel?.render?.('edit', {})}</p>);
    await waitFor(() => expect(screen.getByTestId('cell')).toHaveTextContent(/^Read and edit$/));
  });
});

describe('the Clone dialog of such a rule (objectstack#47960)', () => {
  it('names the rule by its label, and the object, recipient, access and condition in words', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({
      name: 'paid_invoices', object_name: 'invoice', criteria: { status: 'paid' },
      recipient_type: 'field', recipient_id: 'seller_company', recipient_expand_as: 'unit_and_subordinates', access_level: 'edit',
    }), { status: 200, headers: { 'Content-Type': 'application/json' } })));
    draw(
      <SharingRuleCloneDialog
        declaration={{
          name: 'paid_invoices', label: 'Paid invoices', object: 'invoice', accessLevel: 'edit',
          sharedWith: { type: 'field', value: 'seller_company', expandAs: 'unit_and_subordinates' },
        }}
        declaredNames={['paid_invoices']}
        sourceActive
        locale="en-US"
        onClose={() => {}}
        onSourceSwitched={() => {}}
      />,
    );
    const dialog = screen.getByTestId('sharing-rule-clone-dialog');
    await waitFor(() => expect(screen.getByTestId('sharing-rule-clone-criteria')).toHaveTextContent(/Status.*Paid up/));
    for (const words of ['the declared rule "Paid invoices"', 'Business unit on the record and subordinates', 'Seller company', 'Read and edit', 'ObjectInvoice']) {
      await waitFor(() => expect(dialog).toHaveTextContent(words));
    }
    expect(dialog).not.toHaveTextContent(/paid_invoices|seller_company|"status"/);
  });
});
