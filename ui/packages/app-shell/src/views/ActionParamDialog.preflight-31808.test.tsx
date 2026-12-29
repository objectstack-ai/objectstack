/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * An action's declared `preflight` read in its param dialog (objectstack#31808).
 *
 * The flow under test is the cloud consumer's: an install action whose dialog
 * reads an upgrade plan for the environment and version the user picks, shows
 * its findings, and carries the plan's confirmation token into the submit.
 * The pieces are the real ones: the runner's `interpolateRead` (a real
 * `ActionRunner`), the real companion resolver with the spec's `ActionSchema`
 * judging the block, and the real dialog. Only the network (`apiFetch`) and
 * the lazy field widgets are doubles. `t()` answers its key, followed by its
 * options as JSON, so no language's wording is pinned.
 */
import * as React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within, act } from '@testing-library/react';
import { ActionRunner, type ActionParamDef, type ActionResult, type PreflightReadFiller } from '@object-ui/core';

vi.mock('@object-ui/i18n', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@object-ui/i18n')>()),
  useObjectTranslation: () => ({
    t: (key: string, options?: Record<string, unknown>) => (options ? `${key} ${JSON.stringify(options)}` : key),
    language: 'en',
  }),
}));

vi.mock('@object-ui/fields', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@object-ui/fields')>()),
  getLazyFieldWidget: () => ({ id, value, onChange }: any) => (
    <input id={id} data-testid={`widget-${id}`} value={value ?? ''} onChange={(e) => onChange(e.target.value)} />
  ),
}));

import { MemoryRouter } from 'react-router-dom';
import { MetadataCtx, SchemaRendererContext } from '@object-ui/react';
import { ActionParamDialog, type ParamDialogState } from './ActionParamDialog';
import { resolveParamDialogCompanion } from './actionDialogCompanion';

const PARAMS: ActionParamDef[] = [
  { name: 'environment_id', label: 'Environment', type: 'text', required: true },
  { name: 'version', label: 'Version', type: 'text', required: true },
  { name: 'confirm_schema_upgrade', label: 'Schema change confirmation', type: 'text', required: true },
];

const PLAN_URL =
  '/api/v1/cloud/packages/${ctx.recordId}/upgrade-plan?environment_id=${param.environment_id}&version=${param.version}';

/** The cloud consumer's action, as its author writes it. */
function installAction(preflight: Record<string, unknown> = {}) {
  return {
    name: 'install_package',
    label: 'Install',
    type: 'api',
    target: '/api/v1/cloud/packages/${ctx.recordId}/install',
    params: PARAMS,
    preflight: {
      read: { url: PLAN_URL },
      path: 'data',
      fields: [{ path: 'findings', label: 'Schema findings', format: 'json' }],
      seed: [{ param: 'confirm_schema_upgrade', path: 'verdict.findingSet' }],
      ...preflight,
    },
  };
}

/** The upgrade plan's answer, in the `{ success, data }` envelope. */
function plan(findingSet: string, findings: unknown[] = [{ table: 'crm_account', change: 'add column' }]) {
  return { success: true, data: { findings, verdict: { findingSet } } };
}

function answer(body: unknown, status = 200) {
  return { ok: status >= 200 && status < 300, status, json: async () => body } as unknown as Response;
}

/** A deferred the test settles by hand, to hold a read in flight. */
function deferred<T>() {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => { resolve = r; });
  return { promise, resolve };
}

let apiFetch: ReturnType<typeof vi.fn>;

/**
 * Run `action` on a real runner whose context names the record page's record,
 * and mount the dialog the param-collection handler opens, the way the
 * console's handlers compose it. Resolves once the dialog is up, with the
 * runner's `api` handler double and the run's outcome.
 */
async function openDialog(
  action: Record<string, unknown>,
  { record = { id: 'pkg_1', name: 'crm' }, fill, wrapper }: {
    /** `null`: a runner whose context names no record. */
    record?: Record<string, unknown> | null;
    fill?: PreflightReadFiller;
    /** What stands around the dialog, for a case that needs a router or metadata. */
    wrapper?: React.ComponentType<{ children: React.ReactNode }>;
  } = {},
) {
  const runner = new ActionRunner(record ? { record } : {});
  const api = vi.fn(async (): Promise<ActionResult> => ({ success: true }));
  runner.registerHandler('api', api);
  let setState!: (s: ParamDialogState) => void;
  function Host() {
    const [state, set] = React.useState<ParamDialogState>({ open: false, params: [] });
    setState = set;
    return (
      <SchemaRendererContext.Provider value={{ apiFetch } as never}>
        <ActionParamDialog state={state} onOpenChange={(open) => { if (!open) set((s) => ({ ...s, open: false })); }} />
      </SchemaRendererContext.Provider>
    );
  }
  render(<Host />, { wrapper });
  runner.setParamCollectionHandler((params, dispatched, _interpolate, _run, interpolateRead) =>
    new Promise((resolve) => {
      void resolveParamDialogCompanion(undefined, dispatched?.name, undefined, {
        preflight: dispatched?.preflight,
        params,
        interpolateRead: fill ?? interpolateRead,
      }).then((companion) => {
        act(() => {
          setState({
            open: true,
            params,
            title: 'Install',
            resolve,
            companion,
          });
        });
      });
    }));
  const outcome = runner.execute(action as never);
  await screen.findByTestId('action-preflight-panel');
  return { api, outcome };
}

const panel = () => screen.getByTestId('action-preflight-panel');
const confirm = () => screen.getByRole('button', { name: 'actionDialog.confirm' });
const type = (name: string, value: string) =>
  fireEvent.change(screen.getByTestId(`widget-${name}`), { target: { value } });

// Each test reads its own URLs: the shared reader joins a read of the same URL
// that is still in flight, and a test may leave one pending on purpose.
let envSeq = 0;
let env = 'env_0';

beforeEach(() => {
  apiFetch = vi.fn(async () => answer(plan('fs_abc')));
  envSeq += 1;
  env = `env_${envSeq}`;
});

describe('the cloud-shaped flow: read, show, seed, submit (objectstack#31808)', () => {
  it('waits for the params its URL reads, then reads once, shows the findings and submits the token verbatim', async () => {
    const { api, outcome } = await openDialog(installAction());

    // Nothing to read yet: the URL reads two params the user has not given.
    expect(panel().getAttribute('data-status')).toBe('waiting');
    expect(within(panel()).getByText(/actionDialog\.preflight\.waiting/).textContent)
      .toContain('Environment, Version');
    expect(apiFetch).not.toHaveBeenCalled();

    type('environment_id', env);
    expect(apiFetch).not.toHaveBeenCalled();
    type('version', '2.0.0');

    await waitFor(() => expect(panel().getAttribute('data-status')).toBe('ready'));
    expect(apiFetch).toHaveBeenCalledTimes(1);
    expect(apiFetch.mock.calls[0][0])
      .toBe(`/api/v1/cloud/packages/pkg_1/upgrade-plan?environment_id=${env}&version=2.0.0`);
    expect(apiFetch.mock.calls[0][1]).toMatchObject({ method: 'GET' });
    // The declared field, through the result dialog's renderer.
    expect(within(panel()).getByText('Schema findings')).toBeTruthy();
    expect(panel().textContent).toContain('crm_account');

    // The seeded param is drawn read-only: no widget is built for it.
    expect(screen.getByTestId('param-carry-over-confirm_schema_upgrade')).toBeTruthy();
    expect(screen.queryByTestId('widget-confirm_schema_upgrade')).toBeNull();
    expect(screen.getByText('actionDialog.preflight.seededHint')).toBeTruthy();

    fireEvent.click(confirm());
    await outcome;
    expect(api).toHaveBeenCalledTimes(1);
    const [dispatched] = api.mock.calls[0] as unknown as [{ params: Record<string, unknown> }];
    expect(dispatched.params).toMatchObject({
      environment_id: env,
      version: '2.0.0',
      confirm_schema_upgrade: 'fs_abc',
    });
  });

  it('reads again when a param the URL reads changes, and seeds from the new answer', async () => {
    apiFetch = vi.fn(async (url: string) => answer(plan(url.endsWith('3.0.0') ? 'fs_three' : 'fs_two')));
    const { api, outcome } = await openDialog(installAction());
    type('environment_id', env);
    type('version', '2.0.0');
    await waitFor(() => expect(panel().getAttribute('data-status')).toBe('ready'));
    type('version', '3.0.0');
    await waitFor(() => expect(apiFetch).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(panel().getAttribute('data-status')).toBe('ready'));
    fireEvent.click(confirm());
    await outcome;
    const [dispatched] = api.mock.calls[0] as unknown as [{ params: Record<string, unknown> }];
    expect(dispatched.params.confirm_schema_upgrade).toBe('fs_three');
  });
});

describe('a stale answer is never shown or seeded (objectstack#31808)', () => {
  it('an answer to a URL the dialog moved on from is dropped, even when it arrives last', async () => {
    const first = deferred<Response>();
    const second = deferred<Response>();
    apiFetch = vi.fn((url: string) => (url.endsWith('version=1.0.0') ? first.promise : second.promise));
    const { api, outcome } = await openDialog(installAction());
    type('environment_id', env);
    type('version', '1.0.0');
    await waitFor(() => expect(apiFetch).toHaveBeenCalledTimes(1));
    type('version', '2.0.0');
    await waitFor(() => expect(apiFetch).toHaveBeenCalledTimes(2));
    expect(panel().getAttribute('data-status')).toBe('loading');

    // The current URL's answer first, then the old one.
    await act(async () => { second.resolve(answer(plan('fs_current'))); });
    await waitFor(() => expect(panel().getAttribute('data-status')).toBe('ready'));
    await act(async () => { first.resolve(answer(plan('fs_stale', [{ table: 'stale_table' }]))); });

    expect(panel().getAttribute('data-status')).toBe('ready');
    expect(panel().textContent).not.toContain('stale_table');
    fireEvent.click(confirm());
    await outcome;
    expect(api).toHaveBeenCalledTimes(1);
    const [dispatched] = api.mock.calls[0] as unknown as [{ params: Record<string, unknown> }];
    expect(dispatched.params.confirm_schema_upgrade).toBe('fs_current');
  });

  it('a change of URL clears the seed until the new URL answers', async () => {
    const second = deferred<Response>();
    apiFetch = vi.fn((url: string) => (url.endsWith('version=1.0.0')
      ? Promise.resolve(answer(plan('fs_one')))
      : second.promise));
    const { api } = await openDialog(installAction());
    type('environment_id', env);
    type('version', '1.0.0');
    await waitFor(() => expect(panel().getAttribute('data-status')).toBe('ready'));
    type('version', '2.0.0');
    expect(panel().getAttribute('data-status')).toBe('loading');
    // Confirm now would submit the old plan's token for the new version: it
    // is held by the seeded param's `required` mark instead.
    fireEvent.click(confirm());
    await waitFor(() => expect(screen.getByText(/actionDialog\.requiredError/)).toBeTruthy());
    expect(api).not.toHaveBeenCalled();
  });
});

describe('a read that does not answer holds Confirm (objectstack#31808)', () => {
  it('a failed read draws the error panel, leaves the seed empty, and Confirm does not run', async () => {
    apiFetch = vi.fn(async () => answer({ error: 'boom' }, 500));
    const { api } = await openDialog(installAction());
    type('environment_id', env);
    type('version', '2.0.0');
    await waitFor(() => expect(panel().getAttribute('data-status')).toBe('failed'));
    expect(within(panel()).getByRole('alert').textContent).toContain('actionDialog.preflight.failed');
    expect(within(panel()).getByRole('alert').textContent).toContain('answered 500');
    fireEvent.click(confirm());
    await waitFor(() => expect(screen.getByText(/actionDialog\.requiredError/)).toBeTruthy());
    expect(api).not.toHaveBeenCalled();
  });

  it('an answer without the seed path is a failed read, and seeds nothing', async () => {
    apiFetch = vi.fn(async () => answer({ success: true, data: { findings: [] } }));
    const { api } = await openDialog(installAction());
    type('environment_id', env);
    type('version', '2.0.0');
    await waitFor(() => expect(panel().getAttribute('data-status')).toBe('failed'));
    expect(panel().textContent).toContain('verdict.findingSet');
    fireEvent.click(confirm());
    await waitFor(() => expect(screen.getByText(/actionDialog\.requiredError/)).toBeTruthy());
    expect(api).not.toHaveBeenCalled();
  });
});

describe('a refused read shows the answer\'s own sentence (objectstack#44049)', () => {
  const SENTENCE = 'Install "Starter" first.';
  const refused = (error: Record<string, unknown>) =>
    new Response(JSON.stringify({ success: false, error }), {
      status: 422,
      headers: { 'Content-Type': 'application/json; charset=utf-8' },
    });

  it('draws `error.userMessage` alone, and Confirm stays held by the required seed', async () => {
    apiFetch = vi.fn(async () => refused({ code: 'MISSING_DEPENDENCY', message: 'dep app.starter absent', userMessage: SENTENCE }));
    const { api } = await openDialog(installAction());
    type('environment_id', env);
    type('version', '2.0.0');
    await waitFor(() => expect(panel().getAttribute('data-status')).toBe('failed'));
    expect(within(panel()).getByRole('alert').textContent).toBe(SENTENCE);
    fireEvent.click(confirm());
    await waitFor(() => expect(screen.getByText(/actionDialog\.requiredError/)).toBeTruthy());
    expect(api).not.toHaveBeenCalled();
  });

  it('CONTROL: an answer without one keeps the panel\'s sentence and the technical reason', async () => {
    apiFetch = vi.fn(async () => refused({ code: 'MISSING_DEPENDENCY', message: 'dep app.starter absent' }));
    await openDialog(installAction());
    type('environment_id', env);
    type('version', '2.0.0');
    await waitFor(() => expect(panel().getAttribute('data-status')).toBe('failed'));
    const alert = within(panel()).getByRole('alert');
    expect(alert.textContent).toContain('actionDialog.preflight.failed');
    expect(alert.textContent).toContain('answered 422');
    expect(alert.textContent).not.toContain('dep app.starter absent');
  });
});

describe('an optional seeded param is drawn only while it has a value (objectstack#44049)', () => {
  const optionalAction = () => ({
    ...installAction(),
    params: PARAMS.map((p) => (p.name === 'confirm_schema_upgrade' ? { ...p, required: false } : p)),
  });
  const seededRow = () => screen.queryByTestId('param-carry-over-confirm_schema_upgrade');

  it.each([['null', null], ['an empty string', '']])('an answer that seeds %s draws no row, and Confirm runs', async (_what, seed) => {
    apiFetch = vi.fn(async () => answer(plan(seed as string)));
    const { api, outcome } = await openDialog(optionalAction());
    // Nothing is seeded before the read either.
    expect(seededRow()).toBeNull();
    type('environment_id', env);
    type('version', '2.0.0');
    await waitFor(() => expect(panel().getAttribute('data-status')).toBe('ready'));
    expect(seededRow()).toBeNull();
    expect(screen.queryByText('Schema change confirmation')).toBeNull();
    fireEvent.click(confirm());
    await outcome;
    const [dispatched] = api.mock.calls[0] as unknown as [{ params: Record<string, unknown> }];
    expect(dispatched.params.confirm_schema_upgrade).toBe(seed);
  });

  it('CONTROL: an answer that seeds a value draws the row', async () => {
    await openDialog(optionalAction());
    type('environment_id', env);
    type('version', '2.0.0');
    await waitFor(() => expect(seededRow()).toBeTruthy());
  });

  it('CONTROL: a required seeded param is drawn while empty, since it holds Confirm', async () => {
    await openDialog(installAction());
    expect(seededRow()).toBeTruthy();
  });
});

describe('a read that may not be sent is not sent (objectstack#31808)', () => {
  it('a block the spec refuses (another origin) is drawn as refused and never read', async () => {
    const { api } = await openDialog(installAction({ read: { url: 'https://evil.example/plan?v=${param.version}' } }));
    expect(panel().getAttribute('data-status')).toBe('refused');
    expect(within(panel()).getByRole('alert').textContent).toContain('actionDialog.preflight.refused');
    expect(within(panel()).getByRole('alert').textContent).toContain('preflight.read.url');
    type('environment_id', env);
    type('version', '2.0.0');
    expect(apiFetch).not.toHaveBeenCalled();
    fireEvent.click(confirm());
    await waitFor(() => expect(screen.getByText(/actionDialog\.requiredError/)).toBeTruthy());
    expect(api).not.toHaveBeenCalled();
  });

  it('a filled URL that is not a path on this origin is refused before any request', async () => {
    const fill: PreflightReadFiller = () => '//evil.example/plan';
    await openDialog(installAction(), { fill });
    type('environment_id', env);
    type('version', '2.0.0');
    await waitFor(() => expect(panel().getAttribute('data-status')).toBe('refused'));
    expect(panel().textContent).toContain('//evil.example/plan');
    expect(apiFetch).not.toHaveBeenCalled();
  });

  it('a `${ctx.record.FIELD}` hole the dispatch cannot bind sends nothing and says so', async () => {
    const { api } = await openDialog(
      installAction({ read: { url: '/api/v1/cloud/packages/plan?name=${ctx.record.name}&version=${param.version}' } }),
      { record: null },
    );
    type('version', '2.0.0');
    await waitFor(() => expect(panel().getAttribute('data-status')).toBe('unbound'));
    expect(within(panel()).getByRole('alert').textContent).toContain('actionDialog.preflight.unbound');
    expect(apiFetch).not.toHaveBeenCalled();
    fireEvent.click(confirm());
    await waitFor(() => expect(screen.getAllByText(/actionDialog\.requiredError/).length).toBeGreaterThan(0));
    expect(api).not.toHaveBeenCalled();
  });

  it('CONTROL: the same hole on a record page header dispatch is bound to the page record and read', async () => {
    await openDialog(
      installAction({ read: { url: '/api/v1/cloud/packages/plan?name=${ctx.record.name}&version=${param.version}' } }),
      { record: { id: 'pkg_1', name: 'crm' } },
    );
    type('version', '2.0.0');
    await waitFor(() => expect(apiFetch).toHaveBeenCalledTimes(1));
    expect(apiFetch.mock.calls[0][0]).toBe('/api/v1/cloud/packages/plan?name=crm&version=2.0.0');
  });
});

describe('a param\'s `visible` reads the preflight answer (objectstack#44049)', () => {
  const cel = (source: string) => ({ dialect: 'cel', source });
  const NEW_PERMISSIONS = cel('has(preflight.newPermissions) && size(preflight.newPermissions) > 0');

  /** The install action with a checkbox-like param the answer decides on. */
  function gatedAction(params: Partial<Record<string, Record<string, unknown>>> = {}) {
    return {
      ...installAction(),
      params: [
        ...PARAMS.map((p) => ({ ...p, ...params[p.name] })),
        { name: 'accept_permissions', label: 'Accept new permissions', type: 'text', defaultValue: 'no', visible: NEW_PERMISSIONS },
      ],
    };
  }
  const withPermissions = (newPermissions: string[], findingSet = 'fs_abc') => {
    const body = plan(findingSet);
    return { ...body, data: { ...body.data, newPermissions } };
  };
  const pick = (version: string) => {
    type('environment_id', env);
    type('version', version);
  };
  const ready = () => waitFor(() => expect(panel().getAttribute('data-status')).toBe('ready'));
  const accept = () => screen.queryByTestId('widget-accept_permissions') as HTMLInputElement | null;
  const submitted = (api: ReturnType<typeof vi.fn>) =>
    (api.mock.calls[0] as unknown as [{ params: Record<string, unknown> }])[0].params;

  it('is hidden until the answer arrives, then shown with its default, and submitted', async () => {
    const read = deferred<Response>();
    apiFetch = vi.fn(() => read.promise);
    const { api, outcome } = await openDialog(gatedAction());
    pick('2.0.0');
    await waitFor(() => expect(apiFetch).toHaveBeenCalledTimes(1));
    expect(accept()).toBeNull();
    await act(async () => { read.resolve(answer(withPermissions(['crm.delete']))); });
    await waitFor(() => expect(accept()?.value).toBe('no'));
    type('accept_permissions', 'yes');
    fireEvent.click(confirm());
    await outcome;
    expect(submitted(api)).toMatchObject({ accept_permissions: 'yes', confirm_schema_upgrade: 'fs_abc' });
    expect(apiFetch).toHaveBeenCalledTimes(1);
  });

  it('stays hidden when the answer gives no reason to ask, and is not submitted', async () => {
    apiFetch = vi.fn(async () => answer(withPermissions([])));
    const { api, outcome } = await openDialog(gatedAction());
    pick('2.0.0');
    await ready();
    expect(accept()).toBeNull();
    fireEvent.click(confirm());
    await outcome;
    expect(submitted(api)).not.toHaveProperty('accept_permissions');
  });

  it('a refused read leaves `preflight` null: the param stays hidden', async () => {
    apiFetch = vi.fn(async () => answer({ error: 'boom' }, 500));
    await openDialog(gatedAction());
    pick('2.0.0');
    await waitFor(() => expect(panel().getAttribute('data-status')).toBe('failed'));
    expect(accept()).toBeNull();
  });

  it('what was accepted for one answer is not carried to the next one', async () => {
    apiFetch = vi.fn(async (url: string) => answer(withPermissions([url.endsWith('3.0.0') ? 'crm.export' : 'crm.delete'])));
    await openDialog(gatedAction());
    pick('2.0.0');
    await waitFor(() => expect(accept()).toBeTruthy());
    type('accept_permissions', 'yes');
    type('version', '3.0.0');
    await waitFor(() => expect(apiFetch).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(accept()?.value).toBe('no'));
  });

  it('a seeded param the answer hides is not submitted', async () => {
    const { api, outcome } = await openDialog(gatedAction({
      confirm_schema_upgrade: { visible: cel('has(preflight.findings) && size(preflight.findings) > 1') },
    }));
    pick('2.0.0');
    await ready();
    expect(screen.queryByTestId('param-carry-over-confirm_schema_upgrade')).toBeNull();
    fireEvent.click(confirm());
    await outcome;
    expect(submitted(api)).not.toHaveProperty('confirm_schema_upgrade');
  });

  it('a param the read URL uses is not hidden by the answer: it stays, is reported, and one read is sent', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      await openDialog(gatedAction({ version: { visible: cel('preflight == null'), defaultValue: '2.0.0' } }));
      type('environment_id', env);
      await ready();
      expect(screen.getByTestId('widget-version')).toBeTruthy();
      expect(apiFetch).toHaveBeenCalledTimes(1);
      expect(warn.mock.calls.some(([line]) => /param "version"/.test(String(line)) && /preflight == null/.test(String(line)))).toBe(true);
    } finally {
      warn.mockRestore();
    }
  });
});

describe('a linked value of the answer (objectstack#46181)', () => {
  const metadata = { apps: [], getItem: async (_type: string, name: string) => ({ name }) } as never;
  const inApp = ({ children }: { children: React.ReactNode }) => (
    <MetadataCtx.Provider value={metadata}>
      <MemoryRouter initialEntries={['/apps/cloud/package/record/pkg_1']}>{children}</MemoryRouter>
    </MetadataCtx.Provider>
  );
  const fields = [
    { path: 'verdict.findingSet', format: 'text', recordLink: { object: 'finding_set', recordId: 'verdict.id' } },
    { path: 'findings', format: 'table', columns: [{ path: 'table', recordLink: { object: 'finding', recordId: 'id' } }] },
  ];
  const fill = () => {
    fireEvent.change(screen.getByTestId('widget-environment_id'), { target: { value: 'env_1' } });
    fireEvent.change(screen.getByTestId('widget-version'), { target: { value: '2.0.0' } });
  };

  it('opens its record in a new tab, so what the user typed stays', async () => {
    apiFetch.mockResolvedValue(answer({
      success: true,
      data: { findings: [{ id: 'f1', table: 'crm_account' }], verdict: { id: 'v1', findingSet: 'set-1' } },
    }));
    await openDialog(installAction({ fields }), { wrapper: inApp });
    fill();
    const field = await screen.findByRole('link', { name: 'set-1' });
    expect(field.getAttribute('href')).toBe('/apps/cloud/finding_set/record/v1');
    expect(field.getAttribute('target')).toBe('_blank');
    const cell = screen.getByRole('link', { name: 'crm_account' });
    expect(cell.getAttribute('href')).toBe('/apps/cloud/finding/record/f1');
    expect(cell.getAttribute('target')).toBe('_blank');
  });

  it('draws plain text where no router stands above', async () => {
    apiFetch.mockResolvedValue(answer({ success: true, data: { findings: [], verdict: { id: 'v1', findingSet: 'set-1' } } }));
    await openDialog(installAction({ fields }));
    fill();
    expect((await screen.findAllByText('set-1')).length).toBeGreaterThan(0);
    expect(screen.queryByRole('link')).toBeNull();
  });
});
