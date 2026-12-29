/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#45076 — at 390 px the audit log's five columns squeezed the
 * Object column until its words broke after every character. Below `md` a row
 * stacks: a grid of its own in place of the table's columns, under no column
 * header. jsdom lays nothing out, so this pins the phone classes and that every
 * class added is a phone one; the pull request carries the pictures.
 */

import '@testing-library/jest-dom/vitest';
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const { ADAPTER, METADATA } = vi.hoisted(() => ({
  ADAPTER: { find: async () => ({ data: [], total: 0 }), findOne: async () => null, getObjectSchema: async () => undefined },
  METADATA: { objects: [{ name: 'crm_account', label: 'Account' }], getTypeStatus: () => 'ready' },
}));

vi.mock('@object-ui/app-shell', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAdapter: () => ADAPTER,
  useMetadata: () => METADATA,
}));

import { AuditLogPage } from './AuditLogPage';

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

it('a row stacks on a phone, with every column still drawn', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({
    records: [{ id: 'a1', action: 'login', object_name: 'crm_account', record_id: null, user_id: 'u_1', created_at: '2026-12-24T10:00:00Z' }],
  }), { status: 200, headers: { 'content-type': 'application/json' } })));
  render(<MemoryRouter><AuditLogPage /></MemoryRouter>);

  const row = (await screen.findByRole('cell', { name: 'Account' })).closest('tr')!;
  expect(row).toHaveClass('max-md:grid');
  expect(row.closest('table')).toHaveClass('max-md:block');
  expect(row.closest('tbody')).toHaveClass('max-md:block');
  expect(row.closest('table')!.querySelector('thead')).toHaveClass('max-md:hidden');
  expect(row.cells).toHaveLength(5);
  for (const cell of row.cells) expect(cell).toHaveClass('max-md:p-0');
});
