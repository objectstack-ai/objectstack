// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#44576 — an `object-form` step saves its record once.
 *
 * The form writes its record before the run is resumed. A resume that then
 * failed in a retryable way used to leave the form's Save live, and a form with
 * line items kept it live while the first resume was unanswered; each press
 * stored another record. These pins hold what a person can still do after the
 * record is written:
 *
 * 1. **A retryable failure** (a `503`, a dropped connection) offers Retry, which
 *    resumes with the id already saved and writes nothing.
 * 2. **An unanswered resume** leaves nothing to press.
 * 3. **The form takes no input either way**: it is gone, or `inert`. A form with
 *    one input submits on Enter with no button drawn, so a withdrawn Save alone
 *    is not enough. (jsdom does not act on `inert`, so its presence is the pin.)
 *
 * The real `ScreenView` and `ObjectForm` run here, for a plain form and for one
 * with line items, because the second write is theirs: a stub would count
 * presses, not records.
 */
// The form's expression scope loads this on first use: paid here, not inside a clocked case.
import '@objectstack/formula/eval-permissions';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { registerAllFields } from '@object-ui/fields';
import { I18nProvider } from '@object-ui/i18n';

vi.mock('sonner', () => ({
  toast: Object.assign(vi.fn(), { error: vi.fn(), success: vi.fn(), info: vi.fn(), dismiss: vi.fn() }),
}));

// `ScreenView` loads the form package through `lazy()`; its cold load is not
// what this pins and it outlasts `waitFor`'s budget.
await import('@object-ui/plugin-form');
const { FlowRunner } = await import('../FlowRunner');
type ScreenSpec = import('../FlowRunner').ScreenFlowState['screen'];

registerAllFields();

const ACCOUNT = { name: 'crm_account', label: 'Account', fields: { name: { type: 'text', label: 'Name' } } };
const LINE = {
  name: 'crm_line',
  fields: {
    qty: { type: 'number', label: 'Qty' },
    account: { type: 'master_detail', label: 'Account', reference: 'crm_account' },
  },
};
const LINES = [{
  childObject: 'crm_line',
  relationshipField: 'account',
  columns: [{ name: 'qty', label: 'Qty', type: 'number' }],
}];
const FORM_SCREEN: ScreenSpec = {
  nodeId: 'customer',
  title: 'Customer',
  kind: 'object-form',
  objectName: 'crm_account',
  mode: 'create',
  idVariable: 'account_id',
  defaults: { name: 'Acme' },
};
const NEXT_SCREEN: ScreenSpec = {
  nodeId: 'notes', title: 'Notes', fields: [{ name: 'notes', label: 'Notes', type: 'text' }],
};

type Answer = () => Promise<Response>;
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const unavailable: Answer = async () =>
  json({ success: false, error: { code: 'STORE_UNAVAILABLE', message: 'Store unavailable' } }, 503);
const dropped: Answer = async () => { throw new Error('Failed to fetch'); };
const gone: Answer = async () => json({ success: false, error: { code: 'RUN_NOT_FOUND', message: 'Run is gone' } }, 404);
const stillHere: Answer = async () => json({ success: true, data: { runId: 'run_1', screen: FORM_SCREEN } });
const paused = (next: ScreenSpec): Answer => async () =>
  json({ success: true, data: { success: true, status: 'paused', runId: 'run_1', screen: next } });

/** `resumes` are answered in turn; `position` answers the run's screen read. */
function mount(resumes: Answer[], opts: { position?: Answer; lines?: boolean } = {}) {
  let minted = 0;
  const written: unknown[] = [];
  const write = (data: Record<string, unknown>) => {
    written.push(data);
    return { id: `acc_${++minted}`, ...data };
  };
  const dataSource = {
    getObjectSchema: async (name: string) => (name === 'crm_line' ? LINE : ACCOUNT),
    find: async () => ({ data: [] }),
    findOne: async () => null,
    create: async (_object: string, data: Record<string, unknown>) => write(data),
    batchTransaction: async (ops: Array<{ data: Record<string, unknown> }>) => ({ results: ops.map((op) => write(op.data)) }),
  };
  const sent: unknown[] = [];
  const authFetch = vi.fn(async (_url: string, init?: RequestInit) => {
    if (init?.method !== 'POST') return (opts.position ?? unavailable)();
    sent.push(JSON.parse(String(init.body)).inputs);
    return resumes[sent.length - 1]();
  });
  render(
    <I18nProvider config={{ defaultLanguage: 'en', detectBrowserLanguage: false }}>
      <FlowRunner
        state={{ flowName: 'new_customer', runId: 'run_1', screen: FORM_SCREEN }}
        authFetch={authFetch}
        baseUrl=""
        dataSource={dataSource}
        objects={[opts.lines ? { ...ACCOUNT, groupSubforms: LINES } : ACCOUNT]}
        onClose={vi.fn()}
        onComplete={vi.fn()}
      />
    </I18nProvider>,
  );
  return { written, sent };
}

const button = (name: string) => screen.queryByRole('button', { name });

async function save() {
  const user = userEvent.setup();
  await waitFor(() => expect(screen.getByDisplayValue('Acme')).toBeInTheDocument());
  await waitFor(() => expect(button('Save & Continue')).toBeEnabled());
  await user.click(button('Save & Continue')!);
  return user;
}

beforeEach(() => vi.clearAllMocks());

describe.each([['a plain form', false], ['a form with line items', true]])(
  'objectstack#44576 — %s saves its record once',
  (_name, lines) => {
    it.each([
      ['a 503 whose position read fails too', unavailable, unavailable],
      ['a 503 while the run still waits on this step', unavailable, stillHere],
      ['a dropped connection', dropped, dropped],
    ])('%s: Retry resumes with the saved id and writes nothing', async (_case, refusal, position) => {
      const { written, sent } = mount([refusal, refusal, paused(NEXT_SCREEN)], { position, lines });
      const user = await save();

      await waitFor(() => expect(button('Retry')).toBeEnabled());
      expect(screen.getByTestId('flow-saved-record-notice')).toHaveTextContent('Account "Acme" created');
      expect(button('Save & Continue')).toBeNull();
      expect(screen.queryByRole('textbox')).toBeNull();

      // A retry that is refused again keeps the same offer.
      await user.click(button('Retry')!);
      await waitFor(() => expect(sent).toHaveLength(2));
      await waitFor(() => expect(button('Retry')).toBeEnabled());

      await user.click(button('Retry')!);
      expect(await screen.findByRole('heading', { name: 'Notes' })).toBeInTheDocument();
      expect(written).toEqual([expect.objectContaining({ name: 'Acme' })]);
      expect(sent).toEqual([{ account_id: 'acc_1' }, { account_id: 'acc_1' }, { account_id: 'acc_1' }]);
      // The hold ends with the step: the next screen has its own footer.
      expect(button('Retry')).toBeNull();
      expect(button('Submit')).toBeEnabled();
    });

    it('while the resume is unanswered: nothing to press, and the form takes no input', async () => {
      const { written, sent } = mount([() => new Promise<Response>(() => {})], { lines });
      await save();

      await waitFor(() => expect(button('Submitting…')).toBeDisabled());
      expect(button('Save & Continue')).toBeNull();
      expect(button('Cancel')).toBeNull();
      expect((await screen.findAllByRole('textbox'))[0].closest('[inert]')).not.toBeNull();
      expect(written).toHaveLength(1);
      expect(sent).toHaveLength(1);
    });

    it('a terminal failure offers Close alone, and the form under it takes no input', async () => {
      const { written } = mount([gone], { lines });
      await save();

      await waitFor(() => expect(screen.getByText('Run is gone')).toBeInTheDocument());
      // Beside it, the record the form saved (objectstack#44756).
      expect(screen.getByTestId('flow-saved-record-notice')).toHaveTextContent('Account "Acme" created');
      await waitFor(() => expect(button('Submitting…')).toBeNull());
      expect(button('Retry')).toBeNull();
      expect(button('Save & Continue')).toBeNull();
      expect(screen.getAllByRole('button', { name: 'Close' })[0]).toBeEnabled();
      expect((await screen.findAllByRole('textbox'))[0].closest('[inert]')).not.toBeNull();
      expect(written).toHaveLength(1);
    });
  },
);

describe('objectstack#44576 — what a Retry can find', () => {
  it('a retry refused for good keeps the form away and leaves Close', async () => {
    const { written } = mount([unavailable, gone]);
    const user = await save();
    await waitFor(() => expect(button('Retry')).toBeEnabled());
    await user.click(button('Retry')!);

    await waitFor(() => expect(button('Retry')).toBeNull());
    await waitFor(() => expect(button('Submitting…')).toBeNull());
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(screen.getByText('Run is gone')).toBeInTheDocument();
    expect(written).toHaveLength(1);
  });

  it('a next form step is live again and saves its own record', async () => {
    const second: ScreenSpec = { ...FORM_SCREEN, nodeId: 'partner', title: 'Partner' };
    const { written, sent } = mount([unavailable, paused(second), paused(NEXT_SCREEN)]);
    const user = await save();
    await waitFor(() => expect(button('Retry')).toBeEnabled());
    await user.click(button('Retry')!);

    expect(await screen.findByRole('heading', { name: 'Partner' })).toBeInTheDocument();
    expect((await screen.findAllByRole('textbox'))[0].closest('[inert]')).toBeNull();
    await save();
    expect(await screen.findByRole('heading', { name: 'Notes' })).toBeInTheDocument();
    expect(written).toHaveLength(2);
    expect(sent).toEqual([{ account_id: 'acc_1' }, { account_id: 'acc_1' }, { account_id: 'acc_2' }]);
  });
});
