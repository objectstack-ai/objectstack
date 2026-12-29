/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#46318: a `download` row says which file, in the table and in the
 * drawer, beside the record that holds it. A row about no file draws neither.
 */

import '@testing-library/jest-dom/vitest';
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const { ADAPTER, METADATA } = vi.hoisted(() => ({
  ADAPTER: { find: async () => ({ data: [], total: 0 }), findOne: async () => null, getObjectSchema: async () => undefined },
  METADATA: {
    objects: [
      { name: 'crm_account', label: 'Account' },
      { name: 'sys_audit_log', label: 'Audit Log', fields: { file_name: { label: 'Datei' } } },
    ],
    getTypeStatus: () => 'ready',
  },
}));

vi.mock('@object-ui/app-shell', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAdapter: () => ADAPTER,
  useMetadata: () => METADATA,
}));

import { AuditLogPage } from './AuditLogPage';

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

it('names the file of a download in the row and in the drawer', async () => {
  const row = (over: object) => ({ object_name: 'crm_account', record_id: 'r1', user_id: 'u_1', created_at: '2026-12-24T10:00:00Z', ...over });
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({
    records: [row({ id: 'a1', action: 'download', file_name: 'contract.pdf' }), row({ id: 'a2', action: 'update' })],
  }), { status: 200, headers: { 'content-type': 'application/json' } })));
  render(<MemoryRouter><AuditLogPage /></MemoryRouter>);

  fireEvent.click(await screen.findByText('contract.pdf'));
  const drawer = await screen.findByRole('dialog');
  // Under the served label of the field, in the viewer's language.
  expect(within(drawer).getByText('Datei').nextElementSibling).toHaveTextContent('contract.pdf');
  cleanup();

  render(<MemoryRouter><AuditLogPage /></MemoryRouter>);
  const cells = await screen.findAllByRole('cell', { name: /^Account/ });
  fireEvent.click(cells[1]!);
  expect(within(await screen.findByRole('dialog')).queryByText('Datei')).toBeNull();
});
