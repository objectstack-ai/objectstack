/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * A record-write row the ledger served without its values says so: its table
 * row reads "Details not shown for now", and its drawer reads a sentence that
 * names no cause in place of the Change payload.
 *
 * The ledger's field redaction deletes both value columns of a row whose
 * object the security service has no field answer for: an object no longer
 * registered, or a field answer that failed for this reader. The row cannot
 * tell those apart, so neither the row nor the drawer says which; the drawer
 * used to say the object "is not available in this environment", which is
 * false for the second. A row whose columns are present but emptied (a reader
 * narrowed to no field) is the row as served and draws its payload.
 *
 * The transport is stubbed at the seams the page reads through:
 *  - the console's metadata cache (`useMetadata()`) serves `crm_account` and
 *    the ledger itself, with a status per test;
 *  - `fetch` answers `/data/sys_audit_log` with the ledger below, the value
 *    columns present or absent exactly as each row lists them.
 *
 * Pinned:
 *  - the row notice and the drawer sentence for a create / update / delete row
 *    with neither value column, about an unserved object AND about a served
 *    one, and no Before/After;
 *  - the drawer sentence names no object and no cause;
 *  - CONTROL: a row with values renders them as before, with no notice;
 *  - a row whose columns are present but emptied draws no notice;
 *  - no notice for an action that is not a record write;
 *  - at a phone width the row notice is still drawn, carrying no class that
 *    hides it;
 *  - both texts are non-blank strings in every built-in pack.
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
const ROW_KEY = 'common.detailsNotShown';
const packValueOf = (key: string, language: string): unknown =>
  key.split('.').reduce<unknown>(
    (node, part) => (node && typeof node === 'object' ? (node as Record<string, unknown>)[part] : undefined),
    (builtInLocales as Record<string, unknown>)[language],
  );
const packValue = (language: string): unknown => packValueOf(KEY, language);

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
  // A served object, neither column: its field answer failed for this reader.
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

const SENTENCE = 'The values recorded on this row are not shown for now. They remain stored in the audit log.';
const ROW_NOTICE = 'Details not shown for now';

async function renderPage(): Promise<void> {
  render(<MemoryRouter><AuditLogPage /></MemoryRouter>);
  await waitFor(() => expect(bodyRows()).toHaveLength(LEDGER.length));
}

const rowNoticeOf = (id: string): HTMLElement | null =>
  within(bodyRows()[indexOf(id)]!).queryByTestId('audit-row-details-not-shown');

describe('AuditLogPage — a record write served without its values says "Details not shown for now"', () => {
  it.each(['log_upd', 'log_crt', 'log_del', 'log_served'])('%s: the row reads the notice', async (id) => {
    await renderPage();
    expect(rowNoticeOf(id)?.textContent).toBe(ROW_NOTICE);
  });

  it('CONTROL: no row notice on a row with its values, an emptied row, or a row that is not a record write', async () => {
    await renderPage();
    for (const id of ['log_vals', 'log_narrow', 'log_login']) expect(rowNoticeOf(id), id).toBeNull();
  });

  it.each(['log_upd', 'log_crt', 'log_del', 'log_served'])('%s: the drawer reads the cause-neutral sentence in place of the values', async (id) => {
    const dialog = await openDrawer(id);
    const notice = within(dialog).getByTestId('audit-values-not-shown');
    expect(notice.textContent).toBe(SENTENCE);
    expect(within(dialog).getByText('Change payload')).toBeInTheDocument();
    expect(within(dialog).queryByText('Before')).toBeNull();
    expect(within(dialog).queryByText('After')).toBeNull();
  });

  it('the sentence names no object and no cause: a removed object and a failed answer read alike', async () => {
    const dialog = await openDrawer('log_upd');
    const text = within(dialog).getByTestId('audit-values-not-shown').textContent ?? '';
    expect(text).not.toContain('retired_widget');
    expect(text).not.toMatch(/environment|available/i);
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

  it('no notice for an action that is not a record write', async () => {
    const dialog = await openDrawer('log_login');
    expect(within(dialog).queryByTestId('audit-values-not-shown')).toBeNull();
    expect(within(dialog).queryByText('Change payload')).toBeNull();
  });

  it('the notice does not wait for the served objects: the row says the same while they load', async () => {
    METADATA.objects = [];
    METADATA.status = 'loading';
    const dialog = await openDrawer('log_upd');
    expect(within(dialog).getByTestId('audit-values-not-shown').textContent).toBe(SENTENCE);
  });

  describe('at a phone width', () => {
    let width: number;
    beforeEach(() => {
      width = window.innerWidth;
      Object.defineProperty(window, 'innerWidth', { configurable: true, value: 375 });
      window.dispatchEvent(new Event('resize'));
    });
    afterEach(() => {
      Object.defineProperty(window, 'innerWidth', { configurable: true, value: width });
    });

    it('the row notice is drawn, and neither it nor its cell carries a class that hides it', async () => {
      await renderPage();
      const notice = rowNoticeOf('log_upd')!;
      expect(notice.textContent).toBe(ROW_NOTICE);
      for (const el of [notice, notice.closest('td')!]) {
        expect(el.className.split(/\s+/).some((c) => /(^|:)hidden$/.test(c)), el.className).toBe(false);
      }
    });
  });

  it('both texts are keys in every built-in language pack, naming nothing of the row', () => {
    for (const language of Object.keys(builtInLocales)) {
      for (const key of [KEY, ROW_KEY]) {
        const value = packValueOf(key, language);
        expect(typeof value, `${language} defines ${key}`).toBe('string');
        expect((value as string).trim(), `${language} ${key}`).not.toBe('');
        expect(value as string, `${language} ${key}`).not.toMatch(/\{\{/);
      }
    }
    expect(packValue('en')).toBe(SENTENCE);
    expect(packValueOf(ROW_KEY, 'en')).toBe(ROW_NOTICE);
    expect(packValue('zh-Hans')).not.toBe(packValue('en'));
    expect(packValueOf(ROW_KEY, 'zh-Hans')).toBe('暂无法显示详情');
  });
});
