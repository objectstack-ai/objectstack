/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * `row-table` row actions (objectstack#40180) through the console's real
 * action runtime, the one a page mounts: `ConsoleActionRuntimeProvider` (the
 * real `ActionProvider`, `ActionRunner` and `api` handler) with its refresh
 * wired to the page's re-read signal, as `PageView` wires it. Only the
 * network (`authFetch` for the action, `apiFetch` for the table's binding) and
 * the toast library are stubbed.
 *
 * - success: the request carries the row's values, the runtime refreshes, and
 *   the table's binding reads again and draws the new row;
 * - refusal: the server's sentence is toasted, and nothing is re-read.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import React from 'react';

vi.mock('react-router-dom', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useNavigate: () => vi.fn(),
}));

const authFetchSpy = vi.fn();
vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAuth: () => ({ user: { id: 'u1', name: 'User', image: null }, activeOrganization: null }),
  createAuthenticatedFetch: () => authFetchSpy,
}));

vi.mock('sonner', () => {
  const fn: any = vi.fn();
  fn.error = vi.fn();
  fn.success = vi.fn();
  fn.info = vi.fn();
  fn.warning = vi.fn();
  return { toast: fn };
});

import { MemoryRouter } from 'react-router-dom';
import { toast } from 'sonner';
import { I18nProvider } from '@object-ui/i18n';
import {
  ElementApiRereadScope,
  SchemaRenderer,
  SchemaRendererContext,
  createElementApiReread,
} from '@object-ui/react';
import type { DeclaredNode } from '@object-ui/types';
import { ConsoleActionRuntimeProvider } from '../../../hooks/useConsoleActionRuntime';
import '../productBlocks';

const SENTENCE = 'Company Name is required';

const COPY = {
  name: 'copy_company',
  label: 'Copy company',
  visible: "record.type == 'customer'",
  type: 'api',
  target: '/api/v1/data/biz_company',
  values: { name: 'name', type: 'type' },
};

const FIRST = [
  { id: 'c1', name: 'Acme', type: 'customer' },
  { id: 'c2', name: 'Globex', type: 'prospect' },
];

function renderPage(answer: { ok: boolean; status: number; body: unknown }) {
  // The table's binding: the first read answers two rows, every later one three.
  let reads = 0;
  const apiFetch = vi.fn(async () => {
    reads += 1;
    const records = reads === 1 ? FIRST : [...FIRST, { id: 'c3', name: 'Acme', type: 'customer' }];
    return new Response(JSON.stringify({ records }), { status: 200 });
  });
  authFetchSpy.mockResolvedValue({
    ok: answer.ok,
    status: answer.status,
    headers: new Headers({ 'content-type': 'application/json' }),
    json: async () => answer.body,
  });
  const reread = createElementApiReread();
  const onRefresh = vi.fn(() => reread.reread());
  const schema = {
    type: 'row-table',
    dataSource: { provider: 'api', read: { url: '/api/v1/data/biz_company' } },
    properties: { rows: '${data.records}', columns: [{ path: 'name', label: 'Company' }], rowActions: [COPY] },
  } as unknown as DeclaredNode;
  render(
    <I18nProvider config={{ defaultLanguage: 'en', detectBrowserLanguage: false }}>
      <MemoryRouter>
        <ConsoleActionRuntimeProvider dataSource={{}} objects={[]} onRefresh={onRefresh}>
          <ElementApiRereadScope reread={reread}>
            <SchemaRendererContext.Provider value={{ dataSource: null, apiFetch }}>
              <SchemaRenderer schema={schema} />
            </SchemaRendererContext.Provider>
          </ElementApiRereadScope>
        </ConsoleActionRuntimeProvider>
      </MemoryRouter>
    </I18nProvider>,
  );
  return { apiFetch, onRefresh };
}

async function runCopyOnFirstRow() {
  const trigger = await screen.findByTestId('row-table-actions-trigger-0');
  trigger.focus();
  fireEvent.keyDown(trigger, { key: 'Enter' });
  const menu = await screen.findByRole('menu');
  fireEvent.click(within(menu).getByRole('menuitem', { name: 'Copy company' }));
  await waitFor(() => expect(authFetchSpy).toHaveBeenCalledTimes(1));
}

beforeEach(() => {
  authFetchSpy.mockReset();
  (toast as any).mockClear();
  (toast as any).error.mockClear();
  (toast as any).success.mockClear();
});

describe('row-table row actions through the console runtime (objectstack#40180)', () => {
  it('sends the row\'s values, refreshes, and the table reads again and draws the new row', async () => {
    const { apiFetch, onRefresh } = renderPage({ ok: true, status: 201, body: { success: true, data: { id: 'c3' } } });
    await runCopyOnFirstRow();
    const [url, init] = authFetchSpy.mock.calls[0];
    expect(String(url)).toContain('/api/v1/data/biz_company');
    expect(init.method).toBe('POST');
    expect(JSON.parse(init.body)).toEqual({ name: 'Acme', type: 'customer' });
    await waitFor(() => expect(onRefresh).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.getByTestId('row-table-row-2')).toBeInTheDocument());
    expect(apiFetch).toHaveBeenCalledTimes(2);
    expect((toast as any).error).not.toHaveBeenCalled();
  });

  it('toasts the server\'s refusal sentence and reads nothing again', async () => {
    const { apiFetch, onRefresh } = renderPage({
      ok: false,
      status: 400,
      body: { success: false, error: { code: 'VALIDATION_FAILED', message: SENTENCE } },
    });
    await runCopyOnFirstRow();
    await waitFor(() => expect((toast as any).error).toHaveBeenCalled());
    expect(String((toast as any).error.mock.calls[0][0])).toContain(SENTENCE);
    expect(onRefresh).not.toHaveBeenCalled();
    expect(apiFetch).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('row-table-row-2')).toBeNull();
  });
});
