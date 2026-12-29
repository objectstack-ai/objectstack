/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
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
import type { ActionParamDef } from '@object-ui/core';
import { getLazyFieldWidget } from '@object-ui/fields';
import { ConsoleActionRuntimeProvider } from '../../../hooks/useConsoleActionRuntime';
import { paramToField } from '../../../utils/paramToField';
import '../productBlocks';
// #40029 batch 11: the source under test reaches these through `import()`;
// loading them here pays the transform during collection, not in a clocked case.
import '@objectstack/formula/eval-permissions';

// The row action inputs below (objectstack#41731) are drawn by the param
// dialog through lazy field widgets; settle the two faces they draw (a
// textarea and a tags list) at module scope, where no test or hook timeout
// applies, asked for exactly as the dialog asks (`paramToField(param).type`).
await Promise.all(
  (['textarea', 'tags'] as const).map((type) =>
    (getLazyFieldWidget(paramToField({ name: 'x', label: 'x', type } as ActionParamDef).type) as unknown as { load(): Promise<unknown> }).load(),
  ),
);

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

function renderPage(answer: { ok: boolean; status: number; body: unknown }, rowActions: unknown[] = [COPY]) {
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
    properties: { rows: '${data.records}', columns: [{ path: 'name', label: 'Company' }], rowActions },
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

describe('row-table row action bodyExtra through the console runtime (objectstack#41479)', () => {
  it('sends the constants in the request body beside the row\'s values', async () => {
    renderPage(
      { ok: true, status: 200, body: { success: true } },
      [{ ...COPY, values: { memberId: 'id' }, bodyExtra: { role: 'admin', notify: false } }],
    );
    await runCopyOnFirstRow();
    const [url, init] = authFetchSpy.mock.calls[0];
    expect(String(url)).not.toContain('role');
    expect(JSON.parse(init.body)).toEqual({ memberId: 'c1', role: 'admin', notify: false });
  });
});

describe('row-table row action successMessage through the console runtime (objectstack#41403)', () => {
  const SENT = { ...COPY, successMessage: { en: 'Copied {{ record.name }} as {{ result.code }}', 'zh-CN': '已复制 {{ record.name }}' } };

  it('toasts the authored sentence on success, its holes filled from the row and the answer', async () => {
    renderPage({ ok: true, status: 200, body: { success: true, data: { code: 'ACME-2' } } }, [SENT]);
    await runCopyOnFirstRow();
    await waitFor(() => expect((toast as any).success).toHaveBeenCalledTimes(1));
    expect((toast as any).success.mock.calls[0][0]).toBe('Copied Acme as ACME-2');
  });

  it('keeps the line naming the label when none is authored', async () => {
    renderPage({ ok: true, status: 200, body: { success: true } });
    await runCopyOnFirstRow();
    await waitFor(() => expect((toast as any).success).toHaveBeenCalledTimes(1));
    expect(String((toast as any).success.mock.calls[0][0])).toContain('Copy company');
  });

  it('leaves the refusal toast the server\'s sentence', async () => {
    renderPage({ ok: false, status: 400, body: { success: false, error: { code: 'VALIDATION_FAILED', message: SENTENCE } } }, [SENT]);
    await runCopyOnFirstRow();
    await waitFor(() => expect((toast as any).error).toHaveBeenCalled());
    expect(String((toast as any).error.mock.calls[0][0])).toContain(SENTENCE);
    expect((toast as any).success).not.toHaveBeenCalled();
  });
});

describe('row-table row action resultMessage through the console runtime (objectstack#41478)', () => {
  const NOTE = 'They keep admin rights until another owner signs in.';
  const NOTED = { ...COPY, resultMessage: 'adminAccessNote' };

  it.each([
    ['enveloped', { success: true, data: { adminAccessNote: NOTE } }],
    ['bare', { adminAccessNote: NOTE }],
  ])('toasts the string an %s answer carries at the path, in place of the authored copy', async (_shape, body) => {
    const { onRefresh } = renderPage({ ok: true, status: 200, body }, [{ ...NOTED, successMessage: 'Copied' }]);
    await runCopyOnFirstRow();
    await waitFor(() => expect((toast as any).success).toHaveBeenCalledTimes(1));
    expect((toast as any).success.mock.calls[0][0]).toBe(NOTE);
    expect(onRefresh).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['nothing', {}],
    ['a value that is not a string', { adminAccessNote: { text: NOTE } }],
  ])('keeps today\'s toast when the answer carries %s there', async (_what, data) => {
    renderPage({ ok: true, status: 200, body: { success: true, data } }, [NOTED]);
    await runCopyOnFirstRow();
    await waitFor(() => expect((toast as any).success).toHaveBeenCalledTimes(1));
    expect(String((toast as any).success.mock.calls[0][0])).toContain('Copy company');
  });

  it('leaves the refusal toast the server\'s sentence', async () => {
    renderPage(
      { ok: false, status: 400, body: { success: false, error: { code: 'VALIDATION_FAILED', message: SENTENCE }, data: { adminAccessNote: NOTE } } },
      [NOTED],
    );
    await runCopyOnFirstRow();
    await waitFor(() => expect((toast as any).error).toHaveBeenCalled());
    expect(String((toast as any).error.mock.calls[0][0])).toContain(SENTENCE);
    expect((toast as any).success).not.toHaveBeenCalled();
  });
});

describe('row-table row action variant through the console runtime (objectstack#41480)', () => {
  const ask = (extra: Record<string, unknown>) => ({ ...COPY, label: 'Remove', confirmText: 'Remove this company?', ...extra });

  async function openConfirm() {
    const trigger = await screen.findByTestId('row-table-actions-trigger-0');
    trigger.focus();
    fireEvent.keyDown(trigger, { key: 'Enter' });
    const menu = await screen.findByRole('menu');
    fireEvent.click(within(menu).getByRole('menuitem', { name: 'Remove' }));
    return screen.findByRole('alertdialog');
  }

  it('draws a danger action\'s confirm button destructive, as the record delete does', async () => {
    renderPage({ ok: true, status: 200, body: { success: true } }, [ask({ variant: 'danger' })]);
    const dialog = await openConfirm();
    const confirm = within(dialog).getByRole('button', { name: 'Remove' });
    expect(confirm.className).toContain('bg-destructive');
    fireEvent.click(confirm);
    await waitFor(() => expect(authFetchSpy).toHaveBeenCalledTimes(1));
  });

  it('keeps a plain action\'s confirm button as it was', async () => {
    renderPage({ ok: true, status: 200, body: { success: true } }, [ask({})]);
    const dialog = await openConfirm();
    expect(within(dialog).getByRole('button', { name: 'Remove' }).className).not.toContain('bg-destructive');
  });
});

describe('row-table row action inputs through the console runtime (objectstack#41731)', () => {
  const ACTORS = [{ id: 'a1', name: 'Scout' }];
  const TURN_OFF = {
    name: 'turn_off',
    label: { en: 'Turn off', 'zh-CN': '停用' },
    type: 'api',
    target: '/api/v1/ai-governance/workforce/disable',
    values: { actorId: 'id' },
    confirmText: { en: 'Turn this AI off in this organization?', 'zh-CN': '在本组织停用这个 AI 吗?' },
    params: [{
      name: 'reason',
      label: { en: 'Reason', 'zh-CN': '原因' },
      type: 'textarea',
      required: true,
      placeholder: { en: 'Why it is turned off', 'zh-CN': '为什么停用' },
    }],
  };
  const LIMIT = {
    name: 'limit',
    label: { en: 'Limit access', 'zh-CN': '限定访问' },
    type: 'api',
    target: '/api/v1/ai-governance/workforce/scope',
    values: { actorId: 'id' },
    confirmText: { en: 'Limit this AI to these objects?', 'zh-CN': '把这个 AI 限定在这些对象上吗?' },
    params: [{ name: 'grants', label: { en: 'Objects', 'zh-CN': '对象' }, type: 'tags', required: true }],
  };

  function renderActors(language: string, opts: { rows?: unknown[]; rowActions?: unknown[] } = {}) {
    authFetchSpy.mockResolvedValue({
      ok: true,
      status: 200,
      headers: new Headers({ 'content-type': 'application/json' }),
      json: async () => ({ success: true }),
    });
    const schema = {
      type: 'row-table',
      properties: { rows: opts.rows ?? ACTORS, columns: [{ path: 'name', label: 'AI' }], rowActions: opts.rowActions ?? [TURN_OFF, LIMIT] },
    } as unknown as DeclaredNode;
    render(
      <I18nProvider config={{ defaultLanguage: language, detectBrowserLanguage: false }}>
        <MemoryRouter>
          <ConsoleActionRuntimeProvider dataSource={{}} objects={[]} onRefresh={vi.fn()}>
            <SchemaRendererContext.Provider value={{ dataSource: null }}>
              <SchemaRenderer schema={schema} />
            </SchemaRendererContext.Provider>
          </ConsoleActionRuntimeProvider>
        </MemoryRouter>
      </I18nProvider>,
    );
  }

  async function pick(label: string) {
    const trigger = await screen.findByTestId('row-table-actions-trigger-0');
    trigger.focus();
    fireEvent.keyDown(trigger, { key: 'Enter' });
    const menu = await screen.findByRole('menu');
    fireEvent.click(within(menu).getByRole('menuitem', { name: label }));
    return screen.findByRole('dialog');
  }

  it('refuses an empty required reason in the dialog, then sends the reason with the row\'s values', async () => {
    renderActors('en');
    const dialog = await pick('Turn off');
    expect(within(dialog).getByText('Turn this AI off in this organization?')).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Confirm' }));
    expect(await within(dialog).findByText('Reason is required')).toBeInTheDocument();
    expect(authFetchSpy).not.toHaveBeenCalled();
    // Still open, so the person can say why.
    const reason = await within(dialog).findByLabelText(/Reason/);
    expect(reason.tagName).toBe('TEXTAREA');
    fireEvent.change(reason, { target: { value: 'Wrong replies\nto customers' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Confirm' }));
    await waitFor(() => expect(authFetchSpy).toHaveBeenCalledTimes(1));
    const [url, init] = authFetchSpy.mock.calls[0];
    expect(String(url)).toContain('/api/v1/ai-governance/workforce/disable');
    expect(JSON.parse(init.body)).toEqual({ actorId: 'a1', reason: 'Wrong replies\nto customers' });
  });

  it('sends a list input as its items', async () => {
    renderActors('en');
    const dialog = await pick('Limit access');
    const objects = await within(dialog).findByLabelText(/Objects/);
    for (const item of ['account:read', 'opportunity:write']) {
      fireEvent.change(objects, { target: { value: item } });
      fireEvent.keyDown(objects, { key: 'Enter' });
    }
    fireEvent.click(within(dialog).getByRole('button', { name: 'Confirm' }));
    await waitFor(() => expect(authFetchSpy).toHaveBeenCalledTimes(1));
    expect(JSON.parse(authFetchSpy.mock.calls[0][1].body)).toEqual({
      actorId: 'a1',
      grants: ['account:read', 'opportunity:write'],
    });
  });

  it('opens a list input with the row\'s current items, and sends what the person leaves', async () => {
    const limited = { ...LIMIT, params: [{ ...LIMIT.params[0], defaultFrom: 'scope.grants' }] };
    renderActors('en', { rows: [{ id: 'a1', name: 'Scout', scope: { grants: ['account:read'] } }], rowActions: [limited] });
    const dialog = await pick('Limit access');
    // The current grant is already in the list: the administrator adds to it, not retypes it.
    expect(await within(dialog).findByText('account:read')).toBeInTheDocument();
    const objects = await within(dialog).findByLabelText(/Objects/);
    fireEvent.change(objects, { target: { value: 'opportunity:write' } });
    fireEvent.keyDown(objects, { key: 'Enter' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Confirm' }));
    await waitFor(() => expect(authFetchSpy).toHaveBeenCalledTimes(1));
    expect(JSON.parse(authFetchSpy.mock.calls[0][1].body)).toEqual({
      actorId: 'a1',
      grants: ['account:read', 'opportunity:write'],
    });
  });

  it('shows no English in the dialog under zh-CN, its refusal included', async () => {
    renderActors('zh');
    const dialog = await pick('停用');
    fireEvent.click(within(dialog).getByRole('button', { name: '确认' }));
    expect(await within(dialog).findByText('原因为必填项')).toBeInTheDocument();
    const text = dialog.textContent ?? '';
    expect(text).toContain('停用');
    expect(text).toContain('在本组织停用这个 AI 吗?');
    // "AI" is the product's own word in the Chinese copy; nothing else is Latin script.
    expect(text.replace(/\bAI\b/gu, '')).not.toMatch(/\p{Script=Latin}/u);
    expect((within(dialog).getByLabelText(/原因/) as HTMLTextAreaElement).placeholder).toBe('为什么停用');
    expect(authFetchSpy).not.toHaveBeenCalled();
  });
});
