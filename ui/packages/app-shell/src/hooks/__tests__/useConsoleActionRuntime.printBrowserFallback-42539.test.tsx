/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#42539 — a print button on a deployment that cannot print to a
 * file opens the record's print page for the browser's own print, and says
 * so in the user's language (utils/printBrowserFallback).
 *
 * The print button is hotcrm's Print Quote as it declares itself: a
 * `type: 'api'` action on the print door, the record's id under
 * `recordIdParam` and `app` / `object` / `page` in `bodyExtra`. The door is
 * the mocked authenticated fetch, answering as each deployment answers:
 * `404 ENDPOINT_NOT_FOUND` (no service, single kernel), `501 NOT_IMPLEMENTED`
 * (no service, hosted bridge), `503 SERVICE_UNAVAILABLE` (service, no
 * engine). Every other refusal is shown as before.
 */

import { describe, it, expect, beforeEach, vi } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { builtInLocales, registerBuiltInLocales } from '@object-ui/i18n/locales';
// Paid during collection, not inside a clocked test: the runtime reaches it
// through `ExpressionProvider` (check:test-source-alias).
import '@objectstack/formula/eval-permissions';

const { navigateSpy, toastSpy, lang } = vi.hoisted(() => ({
  navigateSpy: vi.fn(),
  toastSpy: { info: vi.fn(), error: vi.fn(), success: vi.fn() },
  lang: { current: 'en' as 'en' | 'zh-Hans' },
}));
vi.mock('react-router-dom', () => ({ useNavigate: () => navigateSpy }));

const authFetchSpy = vi.fn();
vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAuth: () => ({ user: { id: 'u1', name: 'User', email: 'user@example.test', image: null }, activeOrganization: null }),
  createAuthenticatedFetch: () => authFetchSpy,
}));

/** The real packs: a key no pack defines would read as the key itself. */
function packLookup(key: string): string {
  const value = key.split('.').reduce<any>((node, part) => node?.[part], builtInLocales[lang.current]);
  return typeof value === 'string' ? value : key;
}

vi.mock('@object-ui/i18n', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useObjectLabel: () => ({
    fieldLabel: (_o: any, _n: any, l: any) => l,
    fieldOptionLabel: (_o: any, _f: any, _v: any, l: any) => l,
    actionParamText: (_o: any, _a: any, _p: any, _attr: any, fallback: any) => fallback,
    actionParamOptionLabel: (_o: any, _a: any, _p: any, _v: any, fallback: any) => fallback,
    actionDescription: (_o: any, _a: any, fallback: any) => fallback,
  }),
  useObjectTranslation: () => ({ t: (key: string) => packLookup(key), language: lang.current, i18n: undefined }),
}));

vi.mock('../useActionModal', () => ({
  useActionModal: () => ({
    modalHandler: vi.fn(async () => ({ success: true })),
    modalElement: null,
    closeModal: () => {},
    resolveModalTarget: vi.fn(async () => null),
  }),
}));
vi.mock('../../views/ActionConfirmDialog', () => ({ ActionConfirmDialog: () => null }));
vi.mock('../../views/ActionParamDialog', () => ({ ActionParamDialog: () => null }));
vi.mock('../../views/ActionResultDialog', () => ({ ActionResultDialog: () => null }));
vi.mock('../../views/FlowRunner', () => ({ FlowRunner: () => null }));
vi.mock('sonner', () => {
  const fn: any = vi.fn();
  Object.assign(fn, toastSpy);
  return { toast: fn };
});

import { useConsoleActionRuntime } from '../useConsoleActionRuntime';

registerBuiltInLocales();

const PRINT_QUOTE = {
  name: 'print_quote',
  label: 'Print Quote',
  objectName: 'crm_quote',
  type: 'api',
  target: '/api/v1/print/records',
  method: 'POST',
  execution: 'perRecord',
  recordIdParam: 'recordId',
  bodyExtra: { app: 'app.objectstack.hotcrm', object: 'crm_quote', page: 'quote_print_page' },
};
/** Same door answers on another target: never the print fallback. */
const NOTE = { name: 'post_note', label: 'Post note', objectName: 'crm_quote', type: 'api', target: '/api/v1/notes' };
const OBJECTS = [{ name: 'crm_quote', actions: [PRINT_QUOTE, NOTE] }];
const ROW = { id: 'q_1', name: 'Q-0001' };
const PRINT_PAGE = '/apps/app.objectstack.hotcrm/crm_quote/record/q_1/page/quote_print_page';

function answer(status: number, code: string, message = `refused ${code}`) {
  authFetchSpy.mockResolvedValue({
    ok: false,
    status,
    headers: new Headers({ 'content-type': 'application/json' }),
    json: async () => ({ success: false, error: { code, message } }),
  });
}

async function click(action: any, objects: unknown[] = OBJECTS, context?: any) {
  const { result } = renderHook(() => useConsoleActionRuntime({ dataSource: {}, objects: objects as any[], objectName: 'crm_quote', onRefresh: vi.fn() }));
  let out: any;
  await act(async () => {
    out = await result.current.apiHandler({ ...action, params: { _rowRecord: ROW } }, context);
  });
  return out;
}

beforeEach(() => {
  authFetchSpy.mockReset();
  navigateSpy.mockReset();
  toastSpy.info.mockReset();
  lang.current = 'en';
});

describe('objectstack#42539 — no print engine here: the print page opens for the browser', () => {
  const EN = builtInLocales.en.actions.printInBrowser;

  it.each([
    ['no print service on a single kernel', 404, 'ENDPOINT_NOT_FOUND'],
    ['no print service on a hosted kernel', 501, 'NOT_IMPLEMENTED'],
    ['the service composed with no engine', 503, 'SERVICE_UNAVAILABLE'],
  ])('%s (%i %s): opens the record\'s print page and says why, with no error', async (_label, status, code) => {
    answer(status, code);

    const out = await click(PRINT_QUOTE);

    expect(String(authFetchSpy.mock.calls[0][0])).toContain('/api/v1/actions/crm_quote/print_quote');
    expect(navigateSpy).toHaveBeenCalledTimes(1);
    expect(navigateSpy).toHaveBeenCalledWith(PRINT_PAGE);
    expect(toastSpy.info).toHaveBeenCalledWith(EN, expect.anything());
    expect(EN).not.toBe('actions.printInBrowser');
    // No error toast (no `error`), and no success toast claiming a download.
    expect(out).toEqual({ success: false });
  });

  it('says it in the user\'s language', async () => {
    lang.current = 'zh-Hans';
    answer(404, 'ENDPOINT_NOT_FOUND', 'Not found');

    await click(PRINT_QUOTE);

    const zh = builtInLocales['zh-Hans'].actions.printInBrowser;
    expect(zh).not.toBe(EN);
    expect(toastSpy.info).toHaveBeenCalledWith(zh, expect.anything());
  });

  it('an undeclared click on the print door (direct fetch) falls back the same way', async () => {
    answer(404, 'ENDPOINT_NOT_FOUND', 'Not found');

    const out = await click(PRINT_QUOTE, []);

    expect(String(authFetchSpy.mock.calls[0][0])).toMatch(/\/api\/v1\/print\/records$/);
    expect(navigateSpy).toHaveBeenCalledWith(PRINT_PAGE);
    expect(out).toEqual({ success: false });
  });

  it('over several rows (the bulk fan-out) opens nothing and refuses each row with the sentence', async () => {
    answer(503, 'SERVICE_UNAVAILABLE');

    const out = await click(PRINT_QUOTE, OBJECTS, { reportsRefusal: true });

    expect(navigateSpy).not.toHaveBeenCalled();
    expect(toastSpy.info).not.toHaveBeenCalled();
    expect(out).toEqual({ success: false, error: EN });
  });
});

describe('objectstack#42539 — every other refusal is shown as before', () => {
  it.each([
    ['an impersonation session', 403, 'PERMISSION_DENIED'],
    ['a record the caller cannot read', 404, 'RECORD_NOT_FOUND'],
    ['a page that is not a print page', 400, 'VALIDATION_ERROR'],
    ['a render timeout', 504, 'TIMEOUT'],
  ])('%s (%i %s): the door\'s own refusal, no page opened', async (_label, status, code) => {
    answer(status, code, `The door refused: ${code}`);

    const out = await click(PRINT_QUOTE);

    expect(navigateSpy).not.toHaveBeenCalled();
    expect(toastSpy.info).not.toHaveBeenCalled();
    expect(out.success).toBe(false);
    expect(out.error).toBe(`The door refused: ${code}`);
  });

  it('the same 404 ENDPOINT_NOT_FOUND on another target is not a print', async () => {
    answer(404, 'ENDPOINT_NOT_FOUND', 'Not found');

    const out = await click(NOTE);

    expect(navigateSpy).not.toHaveBeenCalled();
    expect(out).toEqual({ success: false, error: 'Not found' });
  });
});
