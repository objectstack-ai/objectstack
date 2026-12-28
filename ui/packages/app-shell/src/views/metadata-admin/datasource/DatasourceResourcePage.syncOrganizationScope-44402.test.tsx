// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#44402 — where organizations are kept apart, Sync asks whose rows
 * the ticked tables hold before it creates anything, and every import it sends
 * states the answer. Elsewhere it asks nothing and sends what it sent before.
 */

import * as React from 'react';
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, cleanup, fireEvent, within, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { I18nProvider } from '@object-ui/i18n';

const state = vi.hoisted(() => ({
  posture: 'isolated' as string,
  imports: [] as Array<{ table: string; body: unknown }>,
  fetch: (async () => undefined) as unknown as (url: string, init?: RequestInit) => Promise<unknown>,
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
vi.mock('../../../hooks/useTenancyPosture.js', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useTenancyPosture: () => state.posture,
}));

import { DatasourceResourcePage } from './DatasourceResourcePage';
// The page's reach loads these on demand: pay the load at collection, not inside a clocked case.
import '@objectstack/formula/formula-return';
import '@objectstack/lint';
import '@objectstack/metadata-core';

const reply = (status: number, data: unknown) => ({
  ok: status < 400,
  status,
  text: async () => JSON.stringify({ success: status < 400, data }),
});

beforeEach(() => {
  state.posture = 'isolated';
  state.imports = [];
  state.fetch = async (url, init) => {
    if (url === '/api/v1/datasources') {
      return reply(200, {
        datasources: [{ name: 'erp', driver: 'mssql', origin: 'runtime', active: true, status: 'ok', schemaMode: 'external' }],
      });
    }
    if (url === '/api/v1/datasources/erp/remote-tables') {
      return reply(200, { tables: [{ schema: 'dbo', name: 'customers', columnCount: 3, organizationColumn: 'organization_id' }, { name: 'orders', columnCount: 2 }] });
    }
    const imported = url.match(/^\/api\/v1\/datasources\/erp\/external\/tables\/([^/]+)\/import$/);
    if (imported && init?.method === 'POST') {
      const name = decodeURIComponent(imported[1]!);
      state.imports.push({ table: name, body: JSON.parse(String(init.body)) });
      return reply(201, { object: { name, definition: { name, label: name, fields: {} }, review: [] } });
    }
    return reply(404, {});
  };
});
afterEach(() => cleanup());

/** Opens the Sync dialog of `erp` and ticks both of its tables. */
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
  await within(dialog).findByText('dbo.customers');
  for (const checkbox of within(dialog).getAllByRole('checkbox')) fireEvent.click(checkbox);
  return dialog;
}

const createButton = (dialog: HTMLElement) =>
  within(dialog).getAllByRole<HTMLButtonElement>('button').find((b) => b.querySelector('svg.lucide-boxes'))!;

describe('DatasourceResourcePage — Sync states whose rows the tables hold (objectstack#44402)', () => {
  it('waits for the answer, then sends it with every table', async () => {
    const dialog = await openSync();
    expect(createButton(dialog).disabled).toBe(true);
    fireEvent.click(within(dialog).getByRole('radio', { name: /^Shared/ }));
    // Only the ticked table that keeps its organizations apart itself is named, before anything is sent.
    expect(within(dialog).getByText(/own organization column/).textContent).toContain(': dbo.customers (organization_id).');
    expect(state.imports).toEqual([]);
    fireEvent.click(createButton(dialog));
    await waitFor(() =>
      expect(state.imports).toEqual([
        { table: 'customers', body: { remoteSchema: 'dbo', organizationScope: 'shared' } },
        { table: 'orders', body: { organizationScope: 'shared' } },
      ]),
    );
  });

  it('sends the typed column for the tables whose rows belong to one organization each', async () => {
    const dialog = await openSync();
    fireEvent.click(within(dialog).getByRole('radio', { name: /^Separate/ }));
    expect(createButton(dialog).disabled).toBe(true);
    fireEvent.change(within(dialog).getByRole('textbox'), { target: { value: 'org_ref' } });
    fireEvent.click(createButton(dialog));
    await waitFor(() => expect(state.imports).toHaveLength(2));
    for (const { body } of state.imports) expect(body).toMatchObject({ organizationScope: { column: 'org_ref' } });
  });

  it('control: asks nothing where organizations are not kept apart, and states nothing', async () => {
    state.posture = 'single';
    const dialog = await openSync();
    expect(within(dialog).queryByRole('radio')).toBeNull();
    fireEvent.click(createButton(dialog));
    await waitFor(() =>
      expect(state.imports).toEqual([
        { table: 'customers', body: { remoteSchema: 'dbo' } },
        { table: 'orders', body: {} },
      ]),
    );
  });
});
