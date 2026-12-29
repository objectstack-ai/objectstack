/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#36951 — a screen flow dialog over a record page never falls back
 * to an earlier screen of a run that has moved past it when the route changes
 * under it (the browser's Back or Forward, or any navigation the dialog did not
 * make).
 *
 * The record page redraws its loading skeleton on every object or record
 * change, through an early return. The dialog used to be drawn only inside the
 * page body, so that skeleton unmounted it, and it came back from the run's
 * LAUNCH state: step one, its inputs and a live Next, over a run already on
 * step two. The page now draws the dialog beside whatever it draws, so the
 * dialog keeps the step it is on, and the values typed into it, across the
 * page's own redraws.
 *
 * Harness, as in `RecordDetailView.flowActionSuccessMessage-12234.test.tsx`:
 * the real `RecordDetailView` (as a full page, not embedded, so the loading
 * reset runs) renders against a stub data source under a real route; the
 * `ActionProvider` it mounts is captured on the way through (and still
 * rendered), and its context and handler set are wired into a real
 * `ActionRunner`. The flow handler, the launch module and the mounted
 * `FlowRunner` are real, under the real en pack. The route change is the
 * router's own history pop, `navigate(-1)`, which is what the browser's Back
 * does. The engine is a two-step stub that refuses a resume naming fields of a
 * screen the run is not on, as the real one does.
 *
 * Not in the shared `RecordDetailView.harness.test.tsx`: that file mocks
 * `./FlowRunner` to draw nothing, and this pin is about the real dialog.
 */

import * as React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor, act, cleanup, within, fireEvent } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useNavigate, type NavigateFunction } from 'react-router-dom';

const authFetchSpy = vi.fn();
vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAuth: () => ({ user: { id: 'u1', name: 'Ada', image: null }, activeOrganization: null }),
  createAuthenticatedFetch: () => authFetchSpy,
}));

vi.mock('@object-ui/collaboration', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useRecordPresence: () => [],
  PresenceAvatars: () => null,
}));

vi.mock('sonner', () => ({
  toast: Object.assign(vi.fn(), {
    success: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
    warning: vi.fn(),
    loading: vi.fn(),
    dismiss: vi.fn(),
  }),
}));

vi.mock('./MetadataInspector', () => ({
  MetadataPanel: () => null,
  useMetadataInspector: () => ({ showDebug: false, toggle: () => {} }),
}));

// Capture every <ActionProvider>'s props while KEEPING the real provider, so
// the record page's own runtime (the one whose context carries this record)
// can be driven directly.
const captured: any[] = [];
vi.mock('@object-ui/react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@object-ui/react')>();
  return {
    ...actual,
    ActionProvider: (props: any) => {
      captured.push(props);
      return React.createElement(actual.ActionProvider as any, props);
    },
    SchemaRenderer: () => null,
  };
});

import { toast } from 'sonner';
import { I18nProvider, MetadataCtx } from '@object-ui/react';
import { ActionRunner } from '@object-ui/core';
import { RecordDetailView } from './RecordDetailView';

const OBJECT_NAME = 'crm_opportunity';
/** The record the wizard is launched from. */
const RECORD_ID = 'opp-7';
/** The record the history entry below it shows: where Back lands. */
const PREVIOUS_ID = 'opp-3';
const FLOW = 'generate_quote';
const RUN_ID = 'run-36951';
const DECLARED = { name: 'generate_quote', label: 'Generate quote', type: 'flow', target: FLOW };
const ROUTE = `/app/demo/${OBJECT_NAME}/record`;

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

/** Step one takes the quote's name; another screen follows it. */
const STEP_ONE = {
  nodeId: 'quote_details',
  title: 'Quote details',
  fields: [{ name: 'quoteName', label: 'Quote name', type: 'text' }],
  progress: { nextScreen: 'certain', step: 1, stepCount: 2 },
};
/** Step two takes the discount; it is the last. */
const STEP_TWO = {
  nodeId: 'quote_terms',
  title: 'Quote terms',
  fields: [{ name: 'discount', label: 'Discount', type: 'text' }],
  progress: { nextScreen: 'none', step: 2, stepCount: 2 },
};

/** Where the stub engine's run waits: a screen, or nothing once it completed. */
let runAt: typeof STEP_ONE | typeof STEP_TWO | null = STEP_ONE;
/** The `inputs` of every resume, in order. */
let resumes: Record<string, unknown>[] = [];
/**
 * The record page navigator, captured from inside the router. Handed out
 * through a holder written in an effect, never reassigned during render.
 */
const nav: { current: NavigateFunction | null } = { current: null };

function Navigator() {
  const navigate = useNavigate();
  React.useEffect(() => {
    nav.current = navigate;
  }, [navigate]);
  return null;
}

beforeEach(() => {
  cleanup();
  captured.length = 0;
  runAt = STEP_ONE;
  resumes = [];
  nav.current = null;
  authFetchSpy.mockReset();
  authFetchSpy.mockImplementation(async (url: string, init?: RequestInit) => {
    const u = String(url);
    if (u.includes(`/api/v1/actions/${OBJECT_NAME}/generate_quote`)) {
      return jsonResponse({
        success: true,
        data: { success: true, status: 'paused', runId: RUN_ID, flowLabel: 'Generate quote', screen: STEP_ONE },
      });
    }
    if (u.includes(`/api/v1/automation/${FLOW}/runs/${RUN_ID}/resume`)) {
      const inputs = (JSON.parse(String(init?.body ?? '{}')).inputs ?? {}) as Record<string, unknown>;
      resumes.push(inputs);
      // The engine checks a resume against the screen the run waits on: a
      // value under a name that screen does not declare is refused.
      const declared = new Set((runAt?.fields ?? []).map((f) => f.name));
      if (!runAt || Object.keys(inputs).some((k) => !declared.has(k))) {
        return jsonResponse(
          { success: false, error: { code: 'INVALID_SCREEN_INPUT', message: 'Invalid screen input' } },
          400,
        );
      }
      if (runAt === STEP_ONE) {
        runAt = STEP_TWO;
        return jsonResponse({
          success: true,
          data: { success: true, status: 'paused', runId: RUN_ID, flowLabel: 'Generate quote', screen: STEP_TWO },
        });
      }
      runAt = null;
      return jsonResponse({ success: true, data: { success: true, status: 'completed', flowLabel: 'Generate quote' } });
    }
    if (u.includes(`/api/v1/automation/${FLOW}/runs/${RUN_ID}/screen`)) {
      return runAt ? jsonResponse({ success: true, data: { screen: runAt } }) : jsonResponse({ success: false }, 404);
    }
    return jsonResponse({ data: [] });
  });
  (toast as any).success.mockClear();
  (toast as any).error.mockClear();
  // Unrelated chrome on this view reaches for the platform API; answer it
  // locally so the only asynchrony left is the record load.
  vi.stubGlobal('fetch', vi.fn(async () => jsonResponse({ data: [] })));
});

afterEach(() => {
  vi.unstubAllGlobals();
});

function recordPageProps() {
  return [...captured].reverse().find((c) => c.handlers && c.context?.record?.id === RECORD_ID);
}

/**
 * Open the launching record's page (the previous record's page is the history
 * entry below it), launch the wizard through a real runner, and take it to
 * step two. Answers the dialog.
 */
async function openWizardOnStepTwo(): Promise<HTMLElement> {
  const objects = [
    {
      name: OBJECT_NAME,
      label: 'Opportunity',
      fields: { id: { type: 'text', label: 'Id' }, name: { type: 'text', label: 'Name' } },
      actions: [DECLARED],
    },
  ];
  const metadata = {
    objects,
    pages: [],
    loading: false,
    error: null,
    refresh: async () => {},
    invalidate: () => {},
    ensureType: async () => [],
    getItem: async () => null,
    getItemsByType: () => [],
  } as any;
  const dataSource = {
    find: vi.fn(async () => ({ data: [] })),
    findOne: vi.fn(async (_object: string, id: string) => ({ id, name: id === RECORD_ID ? 'Acme renewal' : 'Globex pilot' })),
    create: vi.fn(),
    update: vi.fn(),
    delete: vi.fn(),
  } as any;
  render(
    <I18nProvider config={{ defaultLanguage: 'en', detectBrowserLanguage: false }} persistLanguage={false}>
      <MemoryRouter initialEntries={[`${ROUTE}/${PREVIOUS_ID}`, `${ROUTE}/${RECORD_ID}`]} initialIndex={1}>
        <MetadataCtx.Provider value={metadata}>
          <Navigator />
          <Routes>
            <Route
              path="/app/:appName/:objectName/record/:recordId"
              element={<RecordDetailView dataSource={dataSource} objects={objects} onEdit={() => {}} />}
            />
          </Routes>
        </MetadataCtx.Provider>
      </MemoryRouter>
    </I18nProvider>,
  );
  await waitFor(() => expect(recordPageProps()).toBeTruthy());
  const props = recordPageProps();

  const runner = new ActionRunner(props.context);
  runner.setToastHandler(props.onToast);
  for (const [type, handler] of Object.entries(props.handlers)) runner.registerHandler(type, handler as any);
  await act(async () => {
    await runner.execute({ ...DECLARED } as any);
  });

  const first = await screen.findByRole('dialog');
  expect(within(first).getByRole('heading', { name: 'Quote details' })).toBeTruthy();
  fireEvent.change(within(first).getByLabelText('Quote name'), { target: { value: 'Q-2027 renewal' } });
  fireEvent.click(within(first).getByRole('button', { name: 'Next' }));
  const second = await screen.findByRole('heading', { name: 'Quote terms' });
  expect(resumes).toEqual([{ quoteName: 'Q-2027 renewal' }]);
  return second.closest('[role="dialog"]') as HTMLElement;
}

/** The browser's Back: the router pops to the previous record's page. */
async function goBack() {
  await act(async () => {
    nav.current!(-1);
  });
  // The previous record's page has drawn (its loading skeleton came and went).
  await waitFor(() =>
    expect(captured.some((c) => c.handlers && c.context?.record?.id === PREVIOUS_ID)).toBe(true),
  );
}

describe('objectstack#36951 — a route change under a screen flow dialog keeps the step the run is on', () => {
  it('after Back the dialog still shows step two, never step one again', async () => {
    const dialog = await openWizardOnStepTwo();
    fireEvent.change(within(dialog).getByLabelText('Discount'), { target: { value: '10' } });

    await goBack();

    const after = screen.getByRole('dialog');
    expect(within(after).getByRole('heading', { name: 'Quote terms' })).toBeTruthy();
    expect(within(after).queryByLabelText('Quote name')).toBeNull();
    // What was typed into step two survived the page's redraw.
    expect((within(after).getByLabelText('Discount') as HTMLInputElement).value).toBe('10');
    expect(within(after).getByRole('button', { name: 'Submit' })).toBeTruthy();
  });

  it("Submit after Back sends step two's values and completes the run, with no refusal", async () => {
    await openWizardOnStepTwo();
    await goBack();

    const after = screen.getByRole('dialog');
    fireEvent.change(within(after).getByLabelText('Discount'), { target: { value: '15' } });
    fireEvent.click(within(after).getByRole('button', { name: 'Submit' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

    expect(resumes).toEqual([{ quoteName: 'Q-2027 renewal' }, { discount: '15' }]);
    expect(runAt).toBeNull();
    expect((toast as any).error).not.toHaveBeenCalled();
    expect((toast as any).success.mock.calls.map((call: unknown[]) => call[0])).toEqual([
      'Flow "Generate quote" completed',
    ]);
  });

  it('control: with no route change the wizard runs through as before', async () => {
    const dialog = await openWizardOnStepTwo();
    fireEvent.change(within(dialog).getByLabelText('Discount'), { target: { value: '5' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Submit' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

    expect(resumes).toEqual([{ quoteName: 'Q-2027 renewal' }, { discount: '5' }]);
    expect((toast as any).error).not.toHaveBeenCalled();
  });
});
