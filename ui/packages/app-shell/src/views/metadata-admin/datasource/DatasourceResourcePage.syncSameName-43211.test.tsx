// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#43211 — Sync tells two remote tables of one name apart by schema.
 *
 * The dialog drew `Sales.Customers` and ticked and imported `Customers`: with
 * `dbo.Customers` listed too, ticking either row ticked both, and one request
 * that named no schema went out, which the server refuses as ambiguous.
 *
 * What is pinned:
 *  - (a) ticking one of the two ticks that row only, and the import states its
 *    schema;
 *  - (b) ticking both counts two, sends one import per schema, and a refusal is
 *    reported under the row's own name, schema included;
 *  - (c) a table listed without a schema is imported with none stated.
 */

import * as React from 'react';
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, cleanup, fireEvent, within, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { I18nProvider } from '@object-ui/i18n';
import { toast } from 'sonner';
import { twoLanguageSay, type SetupAccessKey, type WordValues } from '../../setup/positions/setupAccessWords.js';

const state = vi.hoisted(() => ({
  fetch: (async () => undefined) as unknown as (url: string, init?: RequestInit) => Promise<unknown>,
  imports: [] as Array<{ table: string; body: unknown }>,
  // STABLE identity, like the real memoized client.
  metadataClient: {},
}));

vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  createAuthenticatedFetch: () => (url: string, init?: RequestInit) => state.fetch(url, init),
}));
vi.mock('../useMetadata.js', () => ({
  useMetadataClient: () => state.metadataClient,
}));
vi.mock('sonner', () => ({
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn(), message: vi.fn() },
}));

import { DatasourceResourcePage } from './DatasourceResourcePage';
// The page's reach loads these on demand: pay the load at collection, not inside a clocked case.
import '@objectstack/formula/formula-return';
import '@objectstack/lint';
import '@objectstack/metadata-core';

/** The page's own word, read from the catalogue the page draws (objectstack#44832). */
const word = (key: SetupAccessKey<'datasources'>, locale: string, values?: WordValues) =>
  twoLanguageSay('datasources', locale)(key, values);

const EN = 'en-US';
/** What the server answers for a table whose object name another table's object holds (objectstack#44000). */
const TAKEN = "Object 'customers' already exists and reads remote table 'dbo.Customers' on datasource 'erp'.";

const reply = (status: number, payload: unknown) => ({
  ok: status < 400,
  status,
  text: async () => JSON.stringify(payload),
});

beforeEach(() => {
  state.imports = [];
  vi.mocked(toast.error).mockClear();
  const held = new Set<string>();
  state.fetch = async (url, init) => {
    if (url === '/api/v1/datasources') {
      return reply(200, {
        success: true,
        data: { datasources: [{ name: 'erp', driver: 'mssql', origin: 'runtime', active: true, status: 'ok', schemaMode: 'external' }] },
      });
    }
    if (url === '/api/v1/datasources/erp/remote-tables') {
      return reply(200, {
        success: true,
        data: {
          tables: [
            { schema: 'dbo', name: 'Customers', columnCount: 3 },
            { schema: 'Sales', name: 'Customers', columnCount: 4 },
            { name: 'orders', columnCount: 2 },
          ],
        },
      });
    }
    const imported = url.match(/^\/api\/v1\/datasources\/erp\/external\/tables\/([^/]+)\/import$/);
    if (imported && init?.method === 'POST') {
      const table = decodeURIComponent(imported[1]!);
      state.imports.push({ table, body: JSON.parse(String(init.body)) });
      const name = table.toLowerCase();
      if (held.has(name)) return reply(400, { success: false, error: { code: 'EXTERNAL_IMPORT_ERROR', message: TAKEN } });
      held.add(name);
      return reply(201, { success: true, data: { object: { name, definition: { name, label: table, fields: {} }, review: [] } } });
    }
    return reply(404, { success: false, error: { code: 'NOT_FOUND', message: `unexpected ${url}` } });
  };
});
afterEach(() => cleanup());

/** Opens the Sync dialog of `erp` and waits for its table list. */
async function openSync(): Promise<HTMLElement> {
  render(
    <I18nProvider config={{ defaultLanguage: 'en', detectBrowserLanguage: false }}>
      <MemoryRouter initialEntries={['/apps/setup/metadata/datasource']}>
        <DatasourceResourcePage />
      </MemoryRouter>
    </I18nProvider>,
  );
  const row = (await screen.findByText('erp', { selector: 'code' })).closest('div.flex.items-center.gap-3');
  const syncButton = within(row as HTMLElement).getAllByRole('button').find((b) => b.querySelector('svg.lucide-boxes'));
  fireEvent.click(syncButton!);
  const dialog = await screen.findByRole('dialog');
  await within(dialog).findByText('dbo.Customers');
  return dialog;
}

const box = (dialog: HTMLElement, label: string) =>
  within(within(dialog).getByText(label).closest('label')!).getByRole<HTMLInputElement>('checkbox');

describe('DatasourceResourcePage — Sync picks a remote table by its schema and name (objectstack#43211)', () => {
  it('(a) ticks one of two same-named tables, and imports the one ticked', async () => {
    const dialog = await openSync();
    fireEvent.click(box(dialog, 'Sales.Customers'));
    expect(box(dialog, 'Sales.Customers').checked).toBe(true);
    expect(box(dialog, 'dbo.Customers').checked).toBe(false);

    fireEvent.click(within(dialog).getByRole('button', { name: word('createObjects', EN, { count: 1 }) }));
    await waitFor(() => expect(state.imports).toEqual([{ table: 'Customers', body: { remoteSchema: 'Sales' } }]));
  });

  it('(b) imports each of the two when both are ticked, and names the refused one with its schema', async () => {
    const dialog = await openSync();
    fireEvent.click(box(dialog, 'dbo.Customers'));
    fireEvent.click(box(dialog, 'Sales.Customers'));

    fireEvent.click(within(dialog).getByRole('button', { name: word('createObjects', EN, { count: 2 }) }));
    await waitFor(() => expect(toast.error).toHaveBeenCalled());
    expect(state.imports).toEqual([
      { table: 'Customers', body: { remoteSchema: 'dbo' } },
      { table: 'Customers', body: { remoteSchema: 'Sales' } },
    ]);
    expect(vi.mocked(toast.error).mock.calls[0]![0]).toBe(
      word('syncFailed', EN, { failures: `Sales.Customers: ${TAKEN}` }),
    );
  });

  it('(c) states no schema for a table listed without one', async () => {
    const dialog = await openSync();
    fireEvent.click(box(dialog, 'orders'));
    fireEvent.click(within(dialog).getByRole('button', { name: word('createObjects', EN, { count: 1 }) }));
    await waitFor(() => expect(state.imports).toEqual([{ table: 'orders', body: {} }]));
  });
});
