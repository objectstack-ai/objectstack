// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#46631 — a field added to User in the organization customization
 * package may point at an installed app's object. The package's manifest is
 * the platform's, so it can declare no dependency, and the server publishes
 * the field without one. Both doors that name a field's target, a Lookup's
 * *Related object* and a roll-up's *Child object*, offer that object there and
 * write it.
 *
 * The inspector, the picker and the closure are the real ones; the metadata
 * client and `GET /api/v1/packages` are doubled.
 */

import * as React from 'react';
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, cleanup, waitFor, act } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import {
  ORGANIZATION_CUSTOMIZATION_METADATA_TYPES,
  ORGANIZATION_CUSTOMIZATION_PACKAGE_ID,
} from '@objectstack/spec/browser-safe';
// Paid at collection, not inside a clocked case: the picker's closure and the
// CEL authoring helpers load it lazily (check:test-source-alias).
import '@objectstack/lint';
import '@objectstack/formula/eval-permissions';
import '@objectstack/formula/formula-return';
import '@objectstack/metadata-core';

const CRM = 'com.example.crm';

const h = vi.hoisted(() => {
  const CATALOG = [
    { name: 'crm_account', label: 'Account', isSystem: false, _packageId: 'com.example.crm' },
    { name: 'sys_user', label: 'User', isSystem: true, _packageId: 'com.objectstack.plugin-auth' },
  ];
  const get = vi.fn(async (_type: string, name: string) => ({ name, fields: {} }));
  const list = vi.fn(async (type: string) => (type === 'object' ? CATALOG : []));
  const client = { get, list, withPreviewDrafts: vi.fn((_on: boolean) => ({ list, get })), listDrafts: vi.fn(async () => []) };
  return { client };
});

vi.mock('../useMetadata', () => ({ useMetadataClient: () => h.client }));

import { ObjectFieldInspector } from './ObjectFieldInspector';
import { loadPackageObjectClosure } from './objectPickerClosure';
import { readFields } from '../previews/object-fields-io';

const DOORS = [
  { label: 'Related object', field: { type: 'lookup', label: 'Account' }, target: (def?: Record<string, unknown>) => def?.reference },
  {
    label: 'Child object',
    field: { type: 'summary', label: 'Accounts' },
    target: (def?: Record<string, unknown>) => (def?.summaryOperations as Record<string, unknown> | undefined)?.object,
  },
];

beforeEach(() => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => {
      const data = [
        {
          manifest: { id: ORGANIZATION_CUSTOMIZATION_PACKAGE_ID, name: 'Organization customization', version: '0.1.0' },
          writable: true,
          disableable: false,
          uninstallable: false,
          admittedTypes: [...ORGANIZATION_CUSTOMIZATION_METADATA_TYPES],
        },
        { manifest: { id: CRM, name: 'CRM', version: '4.0.0' }, writable: false, disableable: false, uninstallable: false },
      ];
      return new Response(JSON.stringify({ success: true, data }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }),
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function Harness({ field, onPatch }: { field: Record<string, unknown>; onPatch: (p: Record<string, unknown>) => void }) {
  const [draft, setDraft] = React.useState<Record<string, unknown>>({ name: 'sys_user', fields: { account__c: field } });
  return (
    <ObjectFieldInspector
      type="object"
      name="sys_user"
      draft={draft}
      selection={{ kind: 'field', id: 'account__c' }}
      onPatch={(p) => {
        onPatch(p);
        setDraft((d) => ({ ...d, ...p }));
      }}
      onClearSelection={vi.fn()}
      onSelectionChange={vi.fn()}
      readOnly={false}
      locale="en-US"
    />
  );
}

describe('the target of a field in the organization customization package (objectstack#46631)', () => {
  it.each(DOORS)('$label offers an installed app\'s object and writes it', async ({ label, field, target }) => {
    const onPatch = vi.fn();
    render(
      <MemoryRouter initialEntries={[`/studio/${ORGANIZATION_CUSTOMIZATION_PACKAGE_ID}/metadata/object/sys_user`]}>
        <Routes>
          <Route path="/studio/:packageId/*" element={<Harness field={field} onPatch={onPatch} />} />
        </Routes>
      </MemoryRouter>,
    );
    const input = await screen.findByRole('combobox', { name: label });
    // Asked after the picker asked, so the picker's own closure has answered too.
    await act(async () => void (await loadPackageObjectClosure(ORGANIZATION_CUSTOMIZATION_PACKAGE_ID)));
    await userEvent.click(input);
    await userEvent.type(input, 'account');
    const account = await waitFor(() => {
      const o = document.querySelector('[data-object-name="crm_account"]');
      expect(o).not.toBeNull();
      return o as HTMLElement;
    });
    expect(account).not.toHaveAttribute('aria-disabled');
    expect(document.querySelector('[data-outside-declare]')).toBeNull();
    await userEvent.click(account);
    const written = onPatch.mock.calls.map(([p]) => target(readFields(p.fields).entries.find((e) => e.name === 'account__c')?.def));
    expect(written).toContain('crm_account');
  });
});
