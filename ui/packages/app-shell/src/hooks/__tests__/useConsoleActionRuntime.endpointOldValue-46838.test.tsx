/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#46838, ruling 8296524382 — an action that calls an endpoint of its
 * own sends every param its dialog holds. One the dialog filled from the list's
 * row and nobody touched is sent as the record holds it when the person
 * confirms, so a colleague's newer value stays; what was entered is sent as
 * entered, and no key is added or left out.
 *
 * The real runner, the real dialog and the hook's own `api` handler.
 */

import { describe, it, expect, afterEach, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';

const { request } = vi.hoisted(() => ({
  request: vi.fn(async (_url: string, _init?: { body?: string }) =>
    new Response(JSON.stringify({ success: true, data: {} }), { status: 200, headers: { 'content-type': 'application/json' } })),
}));
vi.mock('react-router-dom', () => ({ useNavigate: () => vi.fn() }));
vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAuth: () => ({ user: { id: 'u1', name: 'User', image: null }, activeOrganization: null }),
  createAuthenticatedFetch: () => request,
}));
vi.mock('../useActionModal', () => ({
  useActionModal: () => ({
    modalHandler: vi.fn(),
    modalElement: null,
    closeModal: () => {},
    resolveModalTarget: vi.fn(async () => null),
  }),
}));
vi.mock('../../views/FlowRunner', () => ({ FlowRunner: () => null }));
vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), { error: vi.fn(), success: vi.fn(), dismiss: vi.fn() }) }));

import { ActionRunner, type ActionDef, type ActionResult } from '@object-ui/core';
import { I18nProvider } from '@object-ui/i18n';
import { useConsoleActionRuntime, type ConsoleActionRuntime } from '../useConsoleActionRuntime';
// The source's `import()` targets, paid at collection (check:test-source-alias).
import '@objectstack/formula/eval-permissions';

const EDIT = {
  name: 'update_org', label: 'Edit organization', type: 'api', target: '/api/v1/auth/organization/update', bodyShape: { wrap: 'data' },
};
const PARAMS = [{ field: 'name', defaultFromRow: true }, { field: 'logo', defaultFromRow: true }];
const objects = (declared: boolean) => [{
  name: 'org',
  label: 'Organization',
  fields: {
    name: { type: 'text', label: 'Name' },
    logo: { type: 'url', label: 'Logo' },
    allow_jit: { type: 'boolean', label: 'Allow sign-up' },
    owner: { type: 'lookup', label: 'Owner', reference: 'sys_user' },
  },
  ...(declared ? { actions: [{ ...EDIT, params: PARAMS }] } : {}),
}];

interface Launch {
  row: Record<string, unknown>;
  params?: unknown[];
  action?: Partial<ActionDef>;
  findOne: (object: string, id: string) => Promise<unknown>;
  declared?: boolean;
}

function launch({ row, params = PARAMS, action, findOne, declared = false }: Launch) {
  let runtime: ConsoleActionRuntime | undefined;
  const known = objects(declared);
  const Host = () => {
    runtime = useConsoleActionRuntime({ dataSource: { findOne }, objects: known, objectName: 'org', onRefresh: () => {} });
    return <>{runtime.dialogs}</>;
  };
  render(<I18nProvider config={{ defaultLanguage: 'en', detectBrowserLanguage: false }} persistLanguage={false}><Host /></I18nProvider>);
  const runner = new ActionRunner({});
  runner.registerHandler('api', (a, c) => runtime!.apiHandler(a, c));
  runner.setParamCollectionHandler((...args) => runtime!.paramCollectionHandler(...args));
  let result!: Promise<ActionResult>;
  act(() => {
    result = runner.execute({ ...EDIT, actionParams: params, ...action, params: { _rowRecord: row } } as unknown as ActionDef);
  });
  return () => result;
}

const sent = () => JSON.parse(request.mock.calls[0][1]!.body!);
const type = async (label: string, value: string) =>
  fireEvent.change(await screen.findByLabelText(new RegExp(`^${label}`)), { target: { value } });
const confirm = async () => fireEvent.click(await screen.findByRole('button', { name: 'Confirm' }));

afterEach(() => { cleanup(); vi.clearAllMocks(); });

const ROW = { id: 'o1', name: 'Old', logo: 'https://old.example/logo.png' };

describe('console `api` handler — an endpoint gets the current value of what nobody entered (objectstack#46838)', () => {
  it('sends the colleague\'s newer value of a param left as it was filled, and the person\'s own as entered', async () => {
    const findOne = vi.fn(async () => ({ ...ROW, name: 'Theirs', logo: 'https://new.example/logo.png' }));
    const result = launch({ row: ROW, findOne });
    await type('Name', 'Mine');
    expect(findOne).not.toHaveBeenCalled();
    await confirm();
    expect((await result()).success).toBe(true);
    expect(sent()).toEqual({ data: { name: 'Mine', logo: 'https://new.example/logo.png' } });
    expect(findOne.mock.calls).toEqual([['org', 'o1']]);
  });

  it('does so for a declared action, which goes through the action door', async () => {
    const findOne = vi.fn(async () => ({ ...ROW, logo: 'https://new.example/logo.png' }));
    const result = launch({ row: ROW, findOne, declared: true });
    await type('Name', 'Mine');
    await confirm();
    expect((await result()).success).toBe(true);
    expect(request.mock.calls[0][0]).toMatch(/\/api\/v1\/actions\/org\/update_org$/);
    expect(sent()).toMatchObject({ recordId: 'o1', params: { name: 'Mine', logo: 'https://new.example/logo.png' } });
  });

  it('follows a param to the field it was filled from when it has another name', async () => {
    const params = [{ name: 'orgName', field: 'name', defaultFromRow: true }, { name: 'allowJit', field: 'allow_jit', defaultFromRow: true }];
    const findOne = vi.fn(async () => ({ ...ROW, allow_jit: false }));
    const result = launch({ row: { ...ROW, allow_jit: true }, params, findOne });
    await type('Name', 'Mine');
    await confirm();
    await result();
    expect(sent()).toEqual({ data: { orgName: 'Mine', allowJit: false } });
  });

  it('compares and sends the forms the dialog hands over: a relation as its id, a url with its scheme', async () => {
    const params = [{ field: 'logo', defaultFromRow: true }, { field: 'owner', defaultFromRow: true }];
    const findOne = vi.fn(async () => ({ id: 'o1', logo: 'new.example', owner: 'u2' }));
    const result = launch({ row: { id: 'o1', logo: 'old.example', owner: { id: 'u1', name: 'Ada' } }, params, findOne });
    await confirm();
    await result();
    expect(sent()).toEqual({ data: { logo: 'https://new.example', owner: 'u2' } });
  });

  it.each([
    ['the read fails', async () => { throw new Error('offline'); }],
    ['the record is not there', async () => null],
    ['the record comes without the field', async () => ({ id: 'o1', name: 'Theirs' })],
  ])('sends what it sent before when %s', async (_case, findOne) => {
    const result = launch({ row: ROW, findOne });
    await type('Name', 'Mine');
    await confirm();
    expect((await result()).success).toBe(true);
    expect(sent()).toEqual({ data: { name: 'Mine', logo: ROW.logo } });
  });

  it('reads nothing where no param is filled from the row, or all it fills were entered or are shown only', async () => {
    const findOne = vi.fn(async () => ({ ...ROW, name: 'Theirs' }));
    const blank = launch({ row: ROW, params: [{ name: 'note', type: 'text', label: 'Note' }], findOne });
    await type('Note', 'Hi');
    await confirm();
    await blank();
    cleanup();

    const params = [{ field: 'name', defaultFromRow: true, carryOver: true }, { field: 'logo', defaultFromRow: true }];
    request.mockClear();
    const shown = launch({ row: ROW, params, findOne });
    await type('Logo', 'https://mine.example/logo.png');
    await confirm();
    await shown();
    expect(sent()).toEqual({ data: { name: 'Old', logo: 'https://mine.example/logo.png' } });
    expect(findOne).not.toHaveBeenCalled();
  });
});
