/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The detail drawer of a record-write row about an object the console is not
 * served, whose before and after values the ledger did not serve either, says
 * that the values are not shown and why, in place of the Change payload.
 *
 * The ledger's field redaction deletes both value columns of a row about an
 * object the security service has no field answer for, and keeps both columns,
 * emptied, for a reader narrowed to no field of a live object. The drawer used
 * to draw nothing for the first, the same as for a row that recorded nothing.
 *
 * The transport is stubbed at the seams the page reads through:
 *  - the console's metadata cache (`useMetadata()`) serves `crm_account` and
 *    the ledger itself, with a status per test;
 *  - `fetch` answers `/data/sys_audit_log` with the ledger below, the value
 *    columns present or absent exactly as each row lists them.
 *
 * Pinned:
 *  - the notice, naming the stored object, for a create / update / delete row
 *    with neither value column about an unserved object, and no Before/After;
 *  - CONTROL: a row with values renders them as before, with no notice;
 *  - a row whose columns are present but emptied draws no notice;
 *  - no notice for a served object, an action that is not a record write, or
 *    while the served objects are still being read;
 *  - the key is a non-blank string in every built-in pack.
 */

import '@testing-library/jest-dom/vitest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { builtInLocales } from '@object-ui/i18n/locales';

const { ADAPTER, METADATA, SERVED_OBJECTS } = vi.hoisted(() => {
  const SERVED_OBJECTS = Object.freeze([
    { name: 'crm_account', label: 'Account' },
    { name: 'sys_audit_log', label: 'Audit Log' },
  ]) as readonly unknown[];
  return {
    ADAPTER: {
      find: async () => ({ data: [], total: 0 }),
      findOne: async () => null,
      getObjectSchema: async () => undefined,
    },
    SERVED_OBJECTS,
    // Mutable per test: the served objects and their read status.
    METADATA: { objects: SERVED_OBJECTS, status: 'ready' as string },
  };
});

vi.mock('@object-ui/app-shell', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAdapter: () => ADAPTER,
  useMetadata: () => ({ objects: METADATA.objects, getTypeStatus: () => METADATA.status }),
}));

// Imported after the mocks so the page picks them up.
import { AuditLogPage } from './AuditLogPage';

const KEY = 'console.system.auditLog.valuesNotShown';
const packValue = (language: string): unknown =>
  KEY.split('.').reduce<unknown>(
    (node, part) => (node && typeof node === 'object' ? (node as Record<string, unknown>)[part] : undefined),
    (builtInLocales as Record<string, unknown>)[language],
  );
const noticeFor = (object: string): string => String(packValue('en')).replace('{{object}}', object);

const at = (minute: number) => `2026-12-14T10:${String(minute).padStart(2, '0')}:00.000Z`;

/** The ledger as the REST door serves it, newest first; a value column is listed only where it was served. */
const LEDGER = [
  // Withheld: neither value column, an object the metadata does not serve.
  { id: 'log_upd', created_at: at(9), action: 'update', object_name: 'retired_widget', record_id: 'w1', user_id: null },
  { id: 'log_crt', created_at: at(8), action: 'create', object_name: 'retired_widget', record_id: 'w2', user_id: null },
  { id: 'log_del', created_at: at(7), action: 'delete', object_name: 'retired_widget', record_id: 'w3', user_id: null },
  // CONTROL: the values were served.
  {
    id: 'log_vals', created_at: at(6), action: 'update', object_name: 'crm_account', record_id: 'a1', user_id: null,
    old_value: '{"name":"Northwind"}', new_value: '{"name":"Northwind Holdings"}',
  },
  // Narrowed to no field: both columns present, emptied.
  {
    id: 'log_narrow', created_at: at(5), action: 'update', object_name: 'retired_widget', record_id: 'w4', user_id: null,
    old_value: '{}', new_value: '{}',
  },
  // A served object, neither column.
  { id: 'log_served', created_at: at(4), action: 'update', object_name: 'crm_account', record_id: 'a2', user_id: null },
  // Not a record write.
  { id: 'log_login', created_at: at(3), action: 'login', object_name: 'retired_widget', record_id: 'w5', user_id: null },
];

const indexOf = (id: string): number => LEDGER.findIndex((row) => row.id === id);

beforeEach(() => {
  METADATA.objects = SERVED_OBJECTS;
  METADATA.status = 'ready';
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response(JSON.stringify({ object: 'sys_audit_log', records: LEDGER }), { status: 200 })),
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function bodyRows(): HTMLElement[] {
  return screen.getAllByRole('row').slice(1);
}

async function openDrawer(id: string): Promise<HTMLElement> {
  render(<MemoryRouter><AuditLogPage /></MemoryRouter>);
  await waitFor(() => expect(bodyRows()).toHaveLength(LEDGER.length));
  await act(async () => {
    fireEvent.click(bodyRows()[indexOf(id)]!);
  });
  return screen.findByRole('dialog');
}

describe('AuditLogPage — a row about an unavailable object says its values are not shown (objectstack#41284)', () => {
  it.each(['log_upd', 'log_crt', 'log_del'])('%s: the notice names the object in place of the values', async (id) => {
    const dialog = await openDrawer(id);
    const notice = within(dialog).getByTestId('audit-values-not-shown');
    expect(notice.textContent).toBe(noticeFor('retired_widget'));
    expect(within(dialog).getByText('Change payload')).toBeInTheDocument();
    expect(within(dialog).queryByText('Before')).toBeNull();
    expect(within(dialog).queryByText('After')).toBeNull();
  });

  it('CONTROL: a row whose values were served renders them as before, with no notice', async () => {
    const dialog = await openDrawer('log_vals');
    expect(within(dialog).getByText('Before')).toBeInTheDocument();
    expect(within(dialog).getByText('After')).toBeInTheDocument();
    expect(dialog.textContent).toContain('Northwind Holdings');
    expect(within(dialog).queryByTestId('audit-values-not-shown')).toBeNull();
  });

  it('a row narrowed to no field (both columns present) draws no notice and renders as before', async () => {
    const dialog = await openDrawer('log_narrow');
    expect(within(dialog).queryByTestId('audit-values-not-shown')).toBeNull();
    expect(within(dialog).getByText('Before')).toBeInTheDocument();
    expect(within(dialog).getByText('After')).toBeInTheDocument();
  });

  it('no notice for a row about a served object, nor for an action that is not a record write', async () => {
    let dialog = await openDrawer('log_served');
    expect(within(dialog).queryByTestId('audit-values-not-shown')).toBeNull();
    expect(within(dialog).queryByText('Change payload')).toBeNull();
    cleanup();
    dialog = await openDrawer('log_login');
    expect(within(dialog).queryByTestId('audit-values-not-shown')).toBeNull();
    expect(within(dialog).queryByText('Change payload')).toBeNull();
  });

  it('no notice while the served objects are still being read', async () => {
    METADATA.objects = [];
    METADATA.status = 'loading';
    const dialog = await openDrawer('log_upd');
    expect(within(dialog).queryByTestId('audit-values-not-shown')).toBeNull();
  });

  it('the notice text is a key in every built-in language pack, naming the object', () => {
    for (const language of Object.keys(builtInLocales)) {
      const value = packValue(language);
      expect(typeof value, `${language} defines ${KEY}`).toBe('string');
      expect(value as string, `${language} names the object`).toContain('{{object}}');
    }
    expect(packValue('zh-Hans')).not.toBe(packValue('en'));
  });
});
