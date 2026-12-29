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
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { I18nProvider, LocalizationProvider } from '@object-ui/i18n';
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

function RunButton({ action }: { action: Record<string, unknown> }) {
  const { execute } = useAction();
  return <button onClick={() => void execute(action as never).then(settled)}>Make bill</button>;
}

/** A page that owns its action runtime and reads the served locale, as a list page does. */
function ListPage({ action, locale }: { action: Record<string, unknown>; locale: string | undefined }) {
  return (
    <LocalizationProvider value={{ locale, timezone: 'UTC' }}>
      <ConsoleActionRuntimeProvider dataSource={{}} objects={[]}>
        <h1>Receipts</h1>
        <RunButton action={action} />
      </ConsoleActionRuntimeProvider>
    </LocalizationProvider>
  );
}

/** Leaves the page: to another app, and the way the browser's Back does. */
function Leave() {
  const navigate = useNavigate();
  return (
    <>
      <button onClick={() => void navigate('/apps/finance')}>Leave</button>
      <button onClick={() => void navigate(-1)}>Back</button>
    </>
  );
}

function console_(
  action: Record<string, unknown> = ACTION,
  { locale = 'en-GB', from = ['/apps/buying', '/apps/buying/receipt'] }: { locale?: string | null; from?: string[] } = {},
): ReactElement {
  const list = <ListPage action={action} locale={locale ?? undefined} />;
  return (
    <I18nProvider config={{ defaultLanguage: 'en', detectBrowserLanguage: false }}>
      <MetadataCtx.Provider value={METADATA}>
        <MemoryRouter initialEntries={from} initialIndex={from.length - 1}>
          <ConsoleShell>
            <Leave />
            <Routes>
              <Route path="/apps/buying" element={<h1>Buying home</h1>} />
              <Route path="/apps/buying/receipt" element={list} />
              <Route path="/apps/buying/receipt/record/:id" element={list} />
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
afterEach(() => {
  vi.restoreAllMocks();
});

describe('a result dialog beside a same-tab redirect (objectstack#46181)', () => {
  it('opens the document and still shows the result over it', async () => {
    answers({ ...TO_BILL, code: 'one' });
    render(console_());
    fireEvent.click(await screen.findByRole('button', { name: 'Make bill' }));

    await screen.findByRole('dialog', { name: 'Bills made' });
    await heading('Bill page');
    expect(screen.queryByText('Receipts')).not.toBeInTheDocument();
    const dialog = screen.getByRole('dialog', { name: 'Bills made' });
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

  it('closes a result that cannot be drawn, and leaves the page standing', async () => {
    const error = vi.spyOn(toast, 'error').mockReturnValue(1);
    vi.spyOn(console, 'error').mockImplementation(() => {});
    answers({ bills: [{ number: 'B-1' }] }, { code: 'two' });
    // A stored row is not parsed again, so it can hold what the contract refuses.
    const broken = { title: 'Bills made', fields: [{ path: 'bills', format: 'table', columns: 'number' }] };
    const { rerender } = render(console_({ ...ACTION, resultDialog: broken }));
    fireEvent.click(await screen.findByRole('button', { name: 'Make bill' }));

    await waitFor(() => expect(settled).toHaveBeenCalledTimes(1));
    expect(error).toHaveBeenCalledWith('Something went wrong', { description: expect.any(String) });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Receipts' })).toBeInTheDocument();

    rerender(console_());
    fireEvent.click(screen.getByRole('button', { name: 'Make bill' }));
    expect(await screen.findByRole('dialog', { name: 'Bills made' })).toBeInTheDocument();
  });

  it.each([['served late', null], ['changed since', 'zh-CN']])(
    'draws a date in the locale of the page that ran the action, also one %s',
    async (_when, first) => {
      answers({ ...TO_BILL, due: '2026-07-04T10:00:00Z' });
      const action = {
        ...ACTION,
        resultDialog: { title: 'Bills made', fields: [{ path: 'due', label: 'Due', format: 'datetime' }] },
      };
      const { rerender } = render(console_(action, { locale: first }));
      await screen.findByRole('button', { name: 'Make bill' });
      rerender(console_(action, { locale: 'en-GB' }));
      fireEvent.click(screen.getByRole('button', { name: 'Make bill' }));
      await heading('Bill page');
      expect(within(screen.getByRole('dialog', { name: 'Bills made' })).getByText(/^4 Jul 2026/)).toBeInTheDocument();
    },
  );

  it('keeps the result after Back, and then the action goes no further', async () => {
    answers({ code: 'one' });
    render(console_({ ...ACTION, onSuccess: { navigate: '/apps/finance' } }));
    fireEvent.click(await screen.findByRole('button', { name: 'Make bill' }));
    await screen.findByRole('dialog', { name: 'Bills made' });

    fireEvent.click(screen.getByText('Back'));
    await heading('Buying home');
    fireEvent.click(within(screen.getByRole('dialog', { name: 'Bills made' })).getByRole('button', { name: 'Done' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    // eslint-disable-next-line object-ui/no-fixed-sleep-in-test -- proves that nothing happens after the close
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(settled).not.toHaveBeenCalled();
    expect(screen.getByRole('heading', { name: 'Buying home' })).toBeInTheDocument();
  });

  it('goes on after Back when the page that ran the action still stands', async () => {
    answers({ code: 'one' });
    // One record to the next keeps the page mounted, and so does Back.
    const from = ['/apps/buying/receipt/record/r1', '/apps/buying/receipt/record/r2'];
    render(console_({ ...ACTION, onSuccess: { navigate: '/apps/finance' } }, { from }));
    fireEvent.click(await screen.findByRole('button', { name: 'Make bill' }));
    await screen.findByRole('dialog', { name: 'Bills made' });
    fireEvent.click(screen.getByText('Back'));
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    expect(await heading('Finance app')).toBeInTheDocument();
  });

  it('fades out the dialog it showed instead of replacing it', async () => {
    const read = window.getComputedStyle.bind(window);
    vi.spyOn(window, 'getComputedStyle').mockImplementation((element, pseudo) => {
      const style = read(element, pseudo);
      if (!element.hasAttribute('data-state')) return style;
      // Read live, as the browser's own style is.
      return new Proxy(style, {
        get: (target, key) => {
          if (key === 'animationName') return element.getAttribute('data-state') === 'open' ? 'enter' : 'exit';
          const value = Reflect.get(target, key, target) as unknown;
          return typeof value === 'function' ? value.bind(target) : value;
        },
      });
    });
    answers({ code: 'one' });
    render(console_());
    fireEvent.click(await screen.findByRole('button', { name: 'Make bill' }));
    const dialog = await screen.findByRole('dialog', { name: 'Bills made' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Done' }));
    await waitFor(() => expect(dialog).toHaveAttribute('data-state', 'closed'));
    expect(dialog).toBeInTheDocument();
    // The fading dialog keeps its words (objectstack#39768).
    expect(dialog).toHaveAccessibleName('Bills made');
    expect(dialog).toHaveTextContent('one');
  });
});
