// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A value of an action's answer opens its record, and the answer stays with
 * the reader (objectstack#46181, `recordLink`).
 *
 * The REAL shell, router, action runtime, runner, dialog and panel; only the
 * session, the network, the metadata and the permission answer are stood in.
 */
import '@testing-library/jest-dom/vitest';
import type { ReactElement } from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useNavigate, useParams } from 'react-router-dom';
import { toast } from 'sonner';
import { I18nProvider } from '@object-ui/i18n';
import { MetadataCtx, useAction } from '@object-ui/react';
import { useAuth } from '@object-ui/auth';
import { usePermissions } from '@object-ui/permissions';
// Reached through dynamic imports: loaded here, their first load is paid at
// collection and never inside a case's own time limit.
import '@objectstack/formula/eval-permissions';
import '@objectstack/formula/formula-return';
import '@objectstack/lint';
import '@objectstack/metadata-core';

const { authFetch } = vi.hoisted(() => ({ authFetch: vi.fn() }));
vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAuth: vi.fn(),
  useWorkspaceAdminStatus: () => ({ isAdmin: false, isResolved: true }),
  createAuthenticatedFetch: () => authFetch,
}));
vi.mock('@object-ui/permissions', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@object-ui/permissions')>();
  return { ...actual, usePermissions: vi.fn(actual.usePermissions) };
});
vi.mock('../console/RemediationOverlay', () => ({ RemediationOverlay: () => null }));
const { panelFault } = vi.hoisted(() => ({ panelFault: { on: false } }));
vi.mock('./ActionResultPanel.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./ActionResultPanel.js')>();
  const ActionResultPanel: typeof actual.ActionResultPanel = (props) => {
    if (panelFault.on) throw new Error('no panel');
    return <actual.ActionResultPanel {...props} />;
  };
  return { ...actual, ActionResultPanel };
});

import { ConsoleShell } from '../console/ConsoleShell';
import { ConsoleActionRuntimeProvider } from '../hooks/useConsoleActionRuntime';

/** The objects the server serves this reader. */
const SERVED = new Set(['bill']);
const METADATA = {
  apps: [], objects: [], dashboards: [], reports: [], pages: [],
  loading: false, error: null,
  refresh: async () => {}, invalidate: () => {}, ensureType: async () => [],
  getItem: async (_type: string, name: string) => (SERVED.has(name) ? { name } : null),
  getItemsByType: () => [],
} as never;

const BILL_LINK = { object: 'bill', recordId: 'id' };
const TABLE = {
  path: 'bills', label: 'Bills', format: 'table',
  columns: [{ path: 'supplier', label: 'Supplier' }, { path: 'number', label: 'Bill', recordLink: BILL_LINK }],
};
const FIVE = [1, 2, 3, 4, 5].map((n) => ({ id: `b${n}`, number: `BILL-${n}`, supplier: `Supplier ${n}` }));

function answers(...payloads: Array<Record<string, unknown>>) {
  authFetch.mockReset();
  for (const data of payloads) {
    authFetch.mockResolvedValueOnce({ ok: true, status: 200, json: async () => ({ success: true, data }) });
  }
}

function signIn(id: string, organization = 'o1') {
  vi.mocked(useAuth).mockReturnValue({
    isAuthenticated: true,
    isLoading: false,
    user: { id },
    session: null,
    activeOrganization: { id: organization },
  } as unknown as ReturnType<typeof useAuth>);
}

const settled = vi.fn();

function Run({ name, resultDialog, onSuccess }: {
  name: string;
  resultDialog: Record<string, unknown>;
  onSuccess?: { navigate: string };
}) {
  const { execute } = useAction();
  const action = { type: 'script', name: 'make_bills', target: 'make_bills', resultDialog, onSuccess };
  return <button onClick={() => void execute(action as never).then(settled)}>{name}</button>;
}

function BillPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  return (
    <ConsoleActionRuntimeProvider dataSource={{}} objects={[]}>
      <h1>{`Bill ${id}`}</h1>
      <button onClick={() => void navigate(-1)}>Back</button>
      <Run
        name="Split"
        resultDialog={{ title: 'Bills made', acknowledge: 'Done', fields: [TABLE] }}
        onSuccess={{ navigate: '/apps/buying/receipt' }}
      />
      <Run name="Approve" resultDialog={{ title: 'Approved', acknowledge: 'Done', fields: [{ path: 'note', format: 'text' }] }} />
    </ConsoleActionRuntimeProvider>
  );
}

/** As in the console, the metadata and what reads it stand inside the shell, under the dialog's host. */
function console_(fields: unknown, ...from: string[]): ReactElement {
  return (
    <I18nProvider config={{ defaultLanguage: 'en', detectBrowserLanguage: false }}>
      <MemoryRouter initialEntries={from.length > 0 ? from : ['/apps/buying/receipt']}>
        <ConsoleShell>
          <MetadataCtx.Provider value={METADATA}>
            <Routes>
              <Route
                path="/apps/buying/receipt"
                element={(
                  <ConsoleActionRuntimeProvider dataSource={{}} objects={[]}>
                    <h1>Receipts</h1>
                    <Run
                      name="Make bills"
                      resultDialog={{ title: 'Bills made', acknowledge: 'Done', fields }}
                      onSuccess={{ navigate: '/apps/buying/bill/record/next' }}
                    />
                  </ConsoleActionRuntimeProvider>
                )}
              />
              <Route path="/apps/buying/bill/record/:id" element={<BillPage />} />
            </Routes>
          </MetadataCtx.Provider>
        </ConsoleShell>
      </MemoryRouter>
    </I18nProvider>
  );
}

const heading = (name: string) => screen.findByRole('heading', { name, hidden: true });
const panel = () => screen.findByRole('region', { name: 'Bills made' });

/** Runs the action and answers its open dialog. */
async function run(fields: unknown) {
  const view = render(console_(fields));
  fireEvent.click(await screen.findByRole('button', { name: 'Make bills' }));
  return { ...view, dialog: await screen.findByRole('dialog', { name: 'Bills made' }) };
}

beforeEach(() => {
  settled.mockReset();
  panelFault.on = false;
  signIn('u1');
});
afterEach(() => {
  vi.restoreAllMocks();
});

describe('a linked value of a result opens its record (objectstack#46181)', () => {
  it('goes to the record and keeps the answer in one panel, five records long', async () => {
    answers({ bills: FIVE });
    const { dialog } = await run([TABLE]);
    const link = await within(dialog).findByRole('link', { name: 'BILL-1' });
    expect(link).toHaveAttribute('href', '/apps/buying/bill/record/b1');
    fireEvent.click(link);
    await heading('Bill b1');
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(await panel()).toHaveFocus();

    for (const n of [2, 3, 4, 5]) {
      fireEvent.click(await within(await panel()).findByRole('link', { name: `BILL-${n}` }));
      await heading(`Bill b${n}`);
    }
    expect(screen.getAllByTestId('action-result-panel')).toHaveLength(1);
    expect(within(await panel()).getByRole('link', { name: 'BILL-5' })).toHaveAttribute('aria-current', 'page');
    expect(within(await panel()).getAllByRole('link')).toHaveLength(5);

    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    await heading('Bill b4');
    expect(await panel()).toBeInTheDocument();
    expect(settled).not.toHaveBeenCalled();
  });

  it('opens again in full from the panel, and closing it leaves the reader at the record', async () => {
    answers({ bills: FIVE });
    const { dialog } = await run([TABLE]);
    fireEvent.click(await within(dialog).findByRole('link', { name: 'BILL-1' }));
    fireEvent.click(within(await panel()).getByRole('button', { name: 'Expand' }));
    const again = await screen.findByRole('dialog', { name: 'Bills made' });
    expect(within(again).getByText('Supplier 3')).toBeInTheDocument();
    expect(screen.queryByTestId('action-result-panel')).not.toBeInTheDocument();

    fireEvent.click(await within(again).findByRole('link', { name: 'BILL-2' }));
    await heading('Bill b2');
    fireEvent.click(within(await panel()).getByRole('button', { name: 'Dismiss Bills made' }));
    await waitFor(() => expect(screen.queryByTestId('action-result-panel')).not.toBeInTheDocument());
    // eslint-disable-next-line object-ui/no-fixed-sleep-in-test -- proves that the action goes no further
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(settled).not.toHaveBeenCalled();
    expect(screen.getByRole('heading', { name: 'Bill b2' })).toBeInTheDocument();
  });

  it('finishes the action of a page that still stands, but does not take the reader off the record', async () => {
    answers({ bills: FIVE });
    render(console_([TABLE], '/apps/buying/bill/record/b9'));
    const ran = await screen.findByRole('button', { name: 'Split' });
    ran.focus();
    fireEvent.click(ran);
    const dialog = await screen.findByRole('dialog', { name: 'Bills made' });
    fireEvent.click(await within(dialog).findByRole('link', { name: 'BILL-1' }));
    await heading('Bill b1');
    // The button that ran the action still stands, and focus does not go back to it.
    // eslint-disable-next-line object-ui/no-fixed-sleep-in-test -- proves that nothing takes the focus after the dialog has gone
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(ran).toBeInTheDocument();
    expect(await panel()).toHaveFocus();

    fireEvent.click(within(await panel()).getByRole('button', { name: 'Dismiss Bills made' }));
    await waitFor(() => expect(settled).toHaveBeenCalledWith(expect.objectContaining({ success: true })));
    expect(screen.getByRole('heading', { name: 'Bill b1' })).toBeInTheDocument();
  });

  it.each([['before', true], ['after', false]])(
    'leaves the reader where they are when they went Back %s they opened the record',
    async (_when, backFirst) => {
      answers({ bills: FIVE });
      render(console_([TABLE], '/apps/buying/bill/record/b8', '/apps/buying/bill/record/b9'));
      await heading('Bill b9');
      fireEvent.click(await screen.findByRole('button', { name: 'Split' }));
      const dialog = await screen.findByRole('dialog', { name: 'Bills made' });
      const back = screen.getByText('Back');
      if (backFirst) {
        fireEvent.click(back);
        await heading('Bill b8');
      }
      fireEvent.click(await within(dialog).findByRole('link', { name: 'BILL-1' }));
      await heading('Bill b1');
      if (!backFirst) {
        fireEvent.click(back);
        await heading('Bill b9');
      }
      fireEvent.click(within(await panel()).getByRole('button', { name: 'Dismiss Bills made' }));
      await waitFor(() => expect(settled).toHaveBeenCalledTimes(1));
      expect(screen.getByRole('heading', { name: backFirst ? 'Bill b1' : 'Bill b9' })).toBeInTheDocument();
    },
  );

  it.each([
    ['fields that are no list', { path: 'note' }, /All good/],
    ['columns that are no list, beside a line of text', [{ path: 'note', format: 'text', columns: 'number' }], 'All good'],
    ['a link with no path to the id', [{ path: 'note', format: 'text', recordLink: { object: 'bill' } }], 'All good'],
  ])('still draws a stored result with %s', async (_what, fields, text) => {
    answers({ note: 'All good' });
    const { dialog } = await run(fields);
    expect(within(dialog).getByText(text)).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Done' }));
    await waitFor(() => expect(settled).toHaveBeenCalledTimes(1));
  });

  it.each([
    ['fields that are a text', 'n'],
    ['an empty field', [null]],
    ['an empty column', [{ path: 'bills', format: 'table', columns: [null] }]],
  ])('closes a stored result with %s, and says so', async (_what, fields) => {
    const error = vi.spyOn(toast, 'error').mockReturnValue(1);
    vi.spyOn(console, 'error').mockImplementation(() => {});
    answers({ bills: FIVE });
    render(console_(fields));
    fireEvent.click(await screen.findByRole('button', { name: 'Make bills' }));
    await waitFor(() => expect(settled).toHaveBeenCalledTimes(1));
    expect(error).toHaveBeenCalledWith('Something went wrong', { description: expect.any(String) });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('keeps the links of a stored result in the panel when another field is malformed', async () => {
    answers({ bills: FIVE, note: 'All good' });
    const { dialog } = await run([TABLE, { path: 'note', format: 'text', columns: 'number' }]);
    fireEvent.click(await within(dialog).findByRole('link', { name: 'BILL-1' }));
    expect(within(await panel()).getAllByRole('link')).toHaveLength(5);
  });

  it('closes a result whose panel cannot be drawn, and leaves the record standing', async () => {
    const error = vi.spyOn(toast, 'error').mockReturnValue(1);
    vi.spyOn(console, 'error').mockImplementation(() => {});
    answers({ bills: FIVE });
    const { dialog } = await run([TABLE]);
    panelFault.on = true;
    fireEvent.click(await within(dialog).findByRole('link', { name: 'BILL-1' }));
    await heading('Bill b1');
    await waitFor(() => expect(error).toHaveBeenCalledWith('Something went wrong', { description: 'no panel' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Bill b1' })).toBeInTheDocument();
  });

  it('links a field outside a table by an id in the answer', async () => {
    answers({ bill: { id: 7, number: 'BILL-7' } });
    const { dialog } = await run([
      { path: 'bill.number', format: 'text', recordLink: { object: 'bill', recordId: 'bill.id' } },
    ]);
    fireEvent.click(await within(dialog).findByRole('link', { name: 'BILL-7' }));
    await heading('Bill 7');
    expect(await panel()).toBeInTheDocument();
  });

  it.each([['Ctrl', { ctrlKey: true }], ['Cmd', { metaKey: true }], ['the middle button', { button: 1 }]])(
    'leaves the dialog as it is for a press with %s',
    async (_with, press) => {
      answers({ bills: FIVE });
      const { dialog } = await run([TABLE]);
      const link = await within(dialog).findByRole('link', { name: 'BILL-1' });
      // The new tab is the browser's to open; the test page only sees the press.
      window.addEventListener('click', (event) => event.preventDefault(), { once: true });
      fireEvent.click(link, press);
      expect(screen.getByRole('dialog', { name: 'Bills made' })).toBeInTheDocument();
      expect(screen.queryByTestId('action-result-panel')).not.toBeInTheDocument();
      expect(screen.getByText('Receipts')).toBeInTheDocument();
    },
  );

  it.each([
    ['a secret field', { path: 'token', format: 'secret' }],
    ['a code list', { path: 'codes', format: 'code-list' }],
    ['a secret column', { path: 'bills', format: 'table', columns: [{ path: 'pin', format: 'secret' }] }],
  ])('keeps %s in front: the record opens in a new tab', async (_what, once) => {
    answers({ bills: FIVE, token: 'tok', codes: ['a'] });
    const { dialog } = await run([TABLE, once]);
    const link = await within(dialog).findByRole('link', { name: 'BILL-1' });
    expect(link).toHaveAttribute('target', '_blank');
    window.addEventListener('click', (event) => event.preventDefault(), { once: true });
    fireEvent.click(link);
    expect(screen.getByRole('dialog', { name: 'Bills made' })).toBeInTheDocument();
    expect(screen.queryByTestId('action-result-panel')).not.toBeInTheDocument();
  });

  it('draws plain text for a row with no id, an empty id or an object this reader is not served', async () => {
    answers({ bills: [FIVE[0], { number: 'NO-ID' }, { number: 'EMPTY', id: '' }], other: 'HIDDEN-1', id: 'x' });
    const { dialog } = await run([
      TABLE,
      { path: 'other', format: 'text', recordLink: { object: 'salary', recordId: 'id' } },
    ]);
    await within(dialog).findByRole('link', { name: 'BILL-1' });
    expect(within(dialog).getAllByRole('link')).toHaveLength(1);
    for (const text of ['NO-ID', 'EMPTY', 'HIDDEN-1']) expect(within(dialog).getByText(text)).toBeInTheDocument();
  });

  it('draws plain text for an object whose records this reader may not read', async () => {
    const actual = vi.mocked(usePermissions).getMockImplementation()!;
    const asked = vi.fn((object: string) => object !== 'bill');
    vi.mocked(usePermissions).mockImplementation(() => ({ ...actual(), isLoaded: true, can: asked }));
    try {
      answers({ bills: FIVE });
      const { dialog } = await run([TABLE]);
      await waitFor(() => expect(asked).toHaveBeenCalledWith('bill', 'read'));
      expect(within(dialog).getByText('BILL-1')).toBeInTheDocument();
      expect(within(dialog).queryByRole('link')).not.toBeInTheDocument();
    } finally {
      vi.mocked(usePermissions).mockImplementation(actual);
    }
  });

  it('shows the next result in front and leaves the panel where it is', async () => {
    answers({ bills: FIVE }, { note: 'All good' });
    const { dialog } = await run([TABLE]);
    fireEvent.click(await within(dialog).findByRole('link', { name: 'BILL-1' }));
    await heading('Bill b1');
    fireEvent.click(screen.getByRole('button', { name: 'Approve' }));
    const next = await screen.findByRole('dialog', { name: 'Approved' });
    fireEvent.click(within(next).getByRole('button', { name: 'Done' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(await panel()).toBeInTheDocument();
  });

  it.each([['person', 'u2', 'o1'], ['organization', 'u1', 'o2']])(
    'takes the panel away with the %s',
    async (_what, person, organization) => {
      answers({ bills: FIVE });
      const { dialog, rerender } = await run([TABLE]);
      fireEvent.click(await within(dialog).findByRole('link', { name: 'BILL-1' }));
      await panel();
      signIn(person, organization);
      rerender(console_([TABLE]));
      await waitFor(() => expect(screen.queryByTestId('action-result-panel')).not.toBeInTheDocument());
      expect(settled).not.toHaveBeenCalled();
    },
  );
});
