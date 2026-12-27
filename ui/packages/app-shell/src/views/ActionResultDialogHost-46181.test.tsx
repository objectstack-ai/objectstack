// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * An action's result dialog outlives the page that ran the action
 * (objectstack#46181): a handler that answers `{ redirectUrl, openIn: 'self' }`
 * beside a `resultDialog` opens the document AND shows the result, wherever
 * the action was run.
 *
 * The REAL shell, router, action runtime, runner and dialog; only the session
 * and the network are stood in.
 */
import '@testing-library/jest-dom/vitest';
import type { ReactElement } from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useNavigate } from 'react-router-dom';
import { I18nProvider } from '@object-ui/i18n';
import { MetadataCtx, useAction } from '@object-ui/react';
import { useAuth } from '@object-ui/auth';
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
vi.mock('../console/RemediationOverlay', () => ({ RemediationOverlay: () => null }));

import { ConsoleShell } from '../console/ConsoleShell';
import { ConsoleActionRuntimeProvider } from '../hooks/useConsoleActionRuntime';

const METADATA = {
  apps: [], objects: [], dashboards: [], reports: [], pages: [],
  loading: false, error: null,
  refresh: async () => {}, invalidate: () => {}, ensureType: async () => [], getItem: async () => null, getItemsByType: () => [],
} as never;

const ACTION = {
  type: 'script',
  name: 'make_bill',
  target: 'make_bill',
  resultDialog: { title: 'Bills made', acknowledge: 'Done', fields: [{ path: 'code', label: 'Code', format: 'secret' }] },
};

/** What each run's handler answers, in order. */
function answers(...payloads: Array<Record<string, unknown>>) {
  authFetch.mockReset();
  for (const data of payloads) {
    authFetch.mockResolvedValueOnce({ ok: true, status: 200, json: async () => ({ success: true, data }) });
  }
}

function signIn(id: string | null) {
  vi.mocked(useAuth).mockReturnValue({
    isAuthenticated: id !== null,
    isLoading: false,
    user: id === null ? null : { id },
    session: null,
    activeOrganization: null,
  } as unknown as ReturnType<typeof useAuth>);
}

const settled = vi.fn();

function RunButton() {
  const { execute } = useAction();
  return <button onClick={() => void execute(ACTION as never).then(settled)}>Make bill</button>;
}

/** A page that owns its action runtime, as a list page does. */
function ListPage() {
  return (
    <ConsoleActionRuntimeProvider dataSource={{}} objects={[]}>
      <h1>Receipts</h1>
      <RunButton />
    </ConsoleActionRuntimeProvider>
  );
}

/** Leaves the app, as an action or the browser's Back can while the dialog is open. */
function LeaveApp() {
  const navigate = useNavigate();
  return <button onClick={() => void navigate('/apps/finance')}>Leave</button>;
}

function console_(): ReactElement {
  return (
    <I18nProvider config={{ defaultLanguage: 'en', detectBrowserLanguage: false }}>
      <MetadataCtx.Provider value={METADATA}>
        <MemoryRouter initialEntries={['/apps/buying/receipt']}>
          <ConsoleShell>
            <LeaveApp />
            <Routes>
              <Route path="/apps/buying/receipt" element={<ListPage />} />
              <Route path="/apps/buying/bill/record/:id" element={<h1>Bill page</h1>} />
              <Route path="/apps/finance" element={<h1>Finance app</h1>} />
            </Routes>
          </ConsoleShell>
        </MemoryRouter>
      </MetadataCtx.Provider>
    </I18nProvider>
  );
}

const TO_BILL = { redirectUrl: '/apps/buying/bill/record/b1', openIn: 'self' };
const heading = (name: string) => screen.findByRole('heading', { name, hidden: true });

beforeEach(() => {
  settled.mockReset();
  signIn('u1');
});

describe('a result dialog beside a same-tab redirect (objectstack#46181)', () => {
  it('opens the document and still shows the result over it', async () => {
    answers({ ...TO_BILL, code: 'one' });
    render(console_());
    fireEvent.click(await screen.findByRole('button', { name: 'Make bill' }));

    const dialog = await screen.findByRole('dialog', { name: 'Bills made' });
    await heading('Bill page');
    expect(screen.queryByText('Receipts')).not.toBeInTheDocument();
    expect(settled).not.toHaveBeenCalled();

    fireEvent.click(within(dialog).getByRole('button', { name: 'Done' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    await waitFor(() => expect(settled).toHaveBeenCalledWith(expect.objectContaining({ success: true })));
  });

  it('keeps the result when the app changes under it', async () => {
    answers({ code: 'one' });
    render(console_());
    fireEvent.click(await screen.findByRole('button', { name: 'Make bill' }));
    await screen.findByRole('dialog', { name: 'Bills made' });

    fireEvent.click(screen.getByText('Leave'));
    await heading('Finance app');
    expect(screen.getByRole('dialog', { name: 'Bills made' })).toBeInTheDocument();
  });

  it('shows a second result after the first, and starts it masked', async () => {
    answers({ code: 'one' }, { code: 'two' });
    render(console_());
    const run = await screen.findByRole('button', { name: 'Make bill' });
    fireEvent.click(run);
    fireEvent.click(await screen.findByRole('button', { name: 'Show value' }));
    expect(screen.getByText('one')).toBeInTheDocument();

    fireEvent.click(run);
    await waitFor(() => expect(authFetch).toHaveBeenCalledTimes(2));
    expect(screen.getByText('one')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    const reveal = await screen.findByRole('button', { name: 'Show value' });
    expect(screen.queryByText('one')).not.toBeInTheDocument();
    expect(screen.queryByText('two')).not.toBeInTheDocument();
    fireEvent.click(reveal);
    expect(screen.getByText('two')).toBeInTheDocument();
  });

  it.each([['signs out', null], ['is replaced by another person', 'u2']])(
    'drops the result when the person %s, and the action goes no further',
    async (_what, next) => {
      answers({ ...TO_BILL, code: 'one' });
      const { rerender } = render(console_());
      fireEvent.click(await screen.findByRole('button', { name: 'Make bill' }));
      await screen.findByRole('dialog', { name: 'Bills made' });

      signIn(next);
      rerender(console_());
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
      expect(settled).not.toHaveBeenCalled();
    },
  );
});
