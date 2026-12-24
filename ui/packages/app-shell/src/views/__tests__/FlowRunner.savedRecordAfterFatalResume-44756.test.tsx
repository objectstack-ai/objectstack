// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#44756 — an `object-form` step whose resume fails for good says
 * its record was saved.
 *
 * The form writes its record before the run is resumed. A resume that cannot
 * be retried (`404` for a run that is gone, `400 FLOW_FAILED`, a node failing
 * after the resume consumed the suspension) used to show only the failure, so a
 * person started the flow again and saved the same record twice. The dialog now
 * names the saved record beside the failure, in the words a retryable failure
 * already uses (`recordSaveMessage`), as a link to the record's page when the
 * console can route there.
 *
 * Kept as they were, and pinned here beside the new leg: a retryable failure's
 * notice and Retry (objectstack#44576), a `RECORD_NOT_FOUND` refusal's own
 * saved-record sentence with no second one (objectstack#43185), and a flat
 * screen's terminal failure, which saved nothing and says nothing of a record.
 *
 * The object form is a stub that answers its save with a record: the second
 * write is not what this pins, the dialog's words after the first one are.
 */
// The screen's expression scope loads this on first use: paid here, not inside a clocked case.
import '@objectstack/formula/eval-permissions';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { I18nProvider } from '@object-ui/i18n';

vi.mock('sonner', () => ({
  toast: Object.assign(vi.fn(), { error: vi.fn(), success: vi.fn(), info: vi.fn(), dismiss: vi.fn() }),
}));

vi.mock('../ScreenView.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../ScreenView.js')>();
  type Props = Parameters<typeof actual.ScreenView>[0];
  return {
    ...actual,
    ScreenView: (props: Props) =>
      actual.isObjectFormScreen(props.screen) ? (
        props.objectForm?.showSubmit !== false ? (
          <button type="button" onClick={() => props.objectForm?.onSuccess?.({ id: 'acc_1', name: 'Acme' })}>
            Stub save
          </button>
        ) : <p>Saved form</p>
      ) : (
        <actual.ScreenView {...props} />
      ),
  };
});

const { FlowRunner } = await import('../FlowRunner');
type ScreenSpec = import('../FlowRunner').ScreenFlowState['screen'];

const ACCOUNT = { name: 'crm_account', label: 'Account', fields: { name: { type: 'text', label: 'Name' } } };
const FORM_SCREEN: ScreenSpec = {
  nodeId: 'customer',
  title: 'Customer',
  kind: 'object-form',
  objectName: 'crm_account',
  mode: 'create',
  idVariable: 'account_id',
};
const FLAT_SCREEN: ScreenSpec = {
  nodeId: 'notes', title: 'Notes', fields: [{ name: 'notes', label: 'Notes', type: 'text' }],
};
const SAVED = 'Account "Acme" created';
const HIDDEN = "Your record was saved, but you don't have access to it, so this flow can't continue. Contact your administrator.";

type Answer = () => Promise<Response>;
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const runGone: Answer = async () =>
  json({ success: false, error: { code: 'RUN_NOT_FOUND', message: 'Run is gone' } }, 404);
const flowFailed: Answer = async () =>
  json({ success: false, error: { code: 'FLOW_FAILED', message: 'Run failed at create_quote' } }, 400);
const nodeFailed: Answer = async () =>
  json({ success: true, data: { success: false, status: 'failed', error: 'Run failed at create_quote' } });
const unavailable: Answer = async () =>
  json({ success: false, error: { code: 'STORE_UNAVAILABLE', message: 'Store unavailable' } }, 503);
const recordHidden: Answer = async () =>
  json({ success: false, error: { code: 'RECORD_NOT_FOUND', message: 'Record x not found', userMessage: 'This record does not exist, or you do not have access to it.', httpStatus: 404 } }, 404);

/** Every resume answers `resume`; the run's position read fails, as a store outage would. */
function mount(resume: Answer, { spec = FORM_SCREEN, routed = true }: { spec?: ScreenSpec; routed?: boolean } = {}) {
  const resumes = vi.fn();
  const authFetch = vi.fn(async (_url: string, init?: RequestInit) => {
    if (init?.method !== 'POST') return unavailable();
    resumes(JSON.parse(String(init.body)).inputs);
    return resume();
  });
  const onClose = vi.fn();
  const runner = (
    <I18nProvider config={{ defaultLanguage: 'en', detectBrowserLanguage: false }}>
      <FlowRunner
        state={{ flowName: 'new_customer', runId: 'run_1', screen: spec }}
        authFetch={authFetch}
        baseUrl=""
        objects={[ACCOUNT]}
        onClose={onClose}
        onComplete={vi.fn()}
      />
    </I18nProvider>
  );
  render(
    routed ? (
      <MemoryRouter initialEntries={['/apps/crm/crm_lead/record/lead_9']}>
        <Routes>
          <Route path="/apps/:appName/*" element={runner} />
        </Routes>
      </MemoryRouter>
    ) : runner,
  );
  return { resumes, onClose };
}

const button = (name: string) => screen.queryByRole('button', { name });
const notice = () => screen.queryByTestId('flow-saved-record-notice');
/** The footer's Close and the dialog's own close control share the name; each must be live. */
const closeEnabled = () => {
  const closes = screen.getAllByRole('button', { name: 'Close' });
  expect(closes.length).toBeGreaterThan(0);
  for (const close of closes) expect(close).toBeEnabled();
};

async function save() {
  const user = userEvent.setup();
  await user.click(await screen.findByRole('button', { name: 'Stub save' }));
  return user;
}

beforeEach(() => vi.clearAllMocks());

describe('objectstack#44756 — a resume that fails for good after the form saved names the saved record', () => {
  it.each([
    ['a 404 for a run that is gone', runGone, 'Run is gone'],
    ['a 400 FLOW_FAILED', flowFailed, 'Run failed at create_quote'],
    ['a node failing after the resume', nodeFailed, 'Run failed at create_quote'],
  ])('%s: the failure, the saved record as a link to its page, and Close alone', async (_case, answer, failure) => {
    const { resumes, onClose } = mount(answer);
    const user = await save();

    await waitFor(() => expect(screen.getByText(failure)).toBeInTheDocument());
    await waitFor(() => expect(notice()).toHaveTextContent(SAVED));
    const link = within(notice()!).getByRole('link', { name: SAVED });
    expect(link.getAttribute('href')).toBe('/apps/crm/crm_account/record/acc_1');
    expect(button('Retry')).toBeNull();
    expect(button('Stub save')).toBeNull();
    closeEnabled();
    expect(resumes).toHaveBeenCalledExactlyOnceWith({ account_id: 'acc_1' });

    // Following it in this window leaves the dialog, which has nothing left to do.
    await user.click(link);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('with no router to address the record page, the sentence stands unlinked', async () => {
    mount(runGone, { routed: false });
    await save();

    await waitFor(() => expect(notice()).toHaveTextContent(SAVED));
    expect(within(notice()!).queryByRole('link')).toBeNull();
    expect(screen.getByText('Run is gone')).toBeInTheDocument();
  });
});

describe('objectstack#44756 — the states the dialog already showed are kept', () => {
  it('a retryable failure still names the record beside Retry, unlinked: the run can still go on (objectstack#44576)', async () => {
    mount(unavailable);
    await save();

    await waitFor(() => expect(button('Retry')).toBeEnabled());
    expect(notice()).toHaveTextContent(SAVED);
    expect(within(notice()!).queryByRole('link')).toBeNull();
  });

  it('a record the person cannot read says so once, with no second saved-record sentence (objectstack#43185)', async () => {
    mount(recordHidden);
    await save();

    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent(HIDDEN));
    expect(notice()).toBeNull();
    expect(screen.queryByText(SAVED)).toBeNull();
  });

  it('a flat screen saved nothing, so its terminal failure names no record', async () => {
    mount(runGone, { spec: FLAT_SCREEN });
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Submit' }));

    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('Run is gone'));
    expect(notice()).toBeNull();
    closeEnabled();
  });
});
