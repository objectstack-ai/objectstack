// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#41397 — the account app's Linked Accounts page (ADR-0166 D5):
 * the password row is drawn and never unlinkable, a linked identity unlinks
 * after a confirmation, the last way in is not offered, a stale session is
 * asked to sign in again, a link starts only on the person's own press
 * (D6 T2) and returns here done or refused, and `?link=` arrivals.
 *
 * `t` echoes the KEY, so the assertions read which string the page asked for;
 * a string asked with parameters echoes their values after it, in order.
 */

import '@testing-library/jest-dom/vitest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';

vi.mock('@object-ui/i18n', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useObjectTranslation: () => ({
    t: (key: string, params?: Record<string, unknown>) => {
      const shown = params ? Object.entries(params).filter(([k]) => k !== 'defaultValue').map(([, v]) => v) : [];
      return shown.length ? `«${key}»(${shown.join('|')})` : `«${key}»`;
    },
    language: 'en',
  }),
}));

const auth = {
  user: { id: 'u1', name: 'Zhang Wei', email: 'zhang.wei@acme.cn' },
  getAuthConfig: vi.fn(),
  listLinkedAccounts: vi.fn(),
  unlinkAccount: vi.fn(),
  linkSocialAccount: vi.fn(),
  signOut: vi.fn(),
};

vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAuth: () => auth,
}));

import { LocalizationProvider } from '@object-ui/i18n';
import { LinkedAccountsPage } from './LinkedAccountsPage';
import { getAppComponent } from '../../services/componentRegistry';
// The registry check loads every built-in page, which reaches the metadata
// admin's dynamic `@objectstack/*` imports: pay those loads at collection,
// never inside a test's clocked window.
import '@objectstack/formula/eval-permissions';
import '@objectstack/formula/formula-return';
import '@objectstack/lint';
import '@objectstack/metadata-core';
import '../../services/builtinComponents';

const PAGE = '/apps/account/component/account/linked_accounts';
const PASSWORD = { id: 'a1', providerId: 'credential', accountId: 'u1', createdAt: '2026-11-01T00:00:00.000Z' };
const GITHUB = { id: 'a2', providerId: 'github', accountId: 'gh-9', createdAt: '2026-11-03T00:00:00.000Z' };
const CONFIG = {
  emailPassword: { enabled: true },
  socialProviders: [
    { id: 'github', name: 'GitHub', enabled: true, type: 'social' },
    { id: 'wecom', name: 'WeCom', enabled: true, type: 'oidc' },
  ],
};

function Where() {
  const location = useLocation();
  return <p data-testid="where">{`${location.pathname}${location.search}`}</p>;
}

function renderAt(entry: string, Page = LinkedAccountsPage) {
  return render(
    <MemoryRouter initialEntries={[entry]}>
      <Routes>
        <Route path={PAGE} element={<><Page /><Where /></>} />
        <Route path="/login" element={<Where />} />
      </Routes>
    </MemoryRouter>,
  );
}

function serve(accounts: unknown[]) {
  auth.listLinkedAccounts.mockResolvedValue(accounts);
  auth.getAuthConfig.mockResolvedValue(CONFIG);
}

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('the list', () => {
  it('draws the password row with no unlink, each linked identity with one, and each served method to link', async () => {
    serve([PASSWORD, GITHUB]);
    renderAt(PAGE);

    const password = await screen.findByTestId('linked-accounts-password');
    expect(password).toHaveTextContent('«linkedAccounts.password»');
    expect(password).toHaveTextContent('«linkedAccounts.passwordNotUnlinkable»');
    expect(password.querySelector('button')).toBeNull();

    expect(screen.getByTestId('linked-accounts-linked-github')).toHaveTextContent('GitHub');
    expect(screen.getByTestId('linked-accounts-unlink-github')).toBeEnabled();
    expect(screen.queryByTestId('linked-accounts-unlink-credential')).toBeNull();
    expect(screen.getByTestId('linked-accounts-offered-wecom')).toHaveTextContent('WeCom');
    expect(screen.queryByTestId('linked-accounts-offered-github')).toBeNull();
  });

  it('says nothing is linked yet, and that nothing else is offered', async () => {
    auth.listLinkedAccounts.mockResolvedValue([PASSWORD]);
    auth.getAuthConfig.mockResolvedValue({ emailPassword: { enabled: true }, socialProviders: [] });
    renderAt(PAGE);
    expect(await screen.findByTestId('linked-accounts-none-linked')).toBeInTheDocument();
    expect(screen.getByTestId('linked-accounts-none-offered')).toBeInTheDocument();
  });

  it('says so when the rows cannot be read', async () => {
    auth.listLinkedAccounts.mockRejectedValue(new Error('down'));
    auth.getAuthConfig.mockResolvedValue(CONFIG);
    renderAt(PAGE);
    expect(await screen.findByTestId('linked-accounts-load-failed')).toBeInTheDocument();
  });
});

// The browser is in UTC, the zone the suite runs in; the workspace is in Shanghai.
describe('the day a method was linked (objectstack#43356)', () => {
  const page = (locale: string, timezone?: string) => (
    <LocalizationProvider value={{ locale, timezone }}>
      <MemoryRouter initialEntries={[PAGE]}>
        <LinkedAccountsPage />
      </MemoryRouter>
    </LocalizationProvider>
  );

  it('is in the workspace’s zone and drawn again when the zone arrives', async () => {
    serve([PASSWORD, { ...GITHUB, createdAt: '2026-12-31T21:04:05.000Z' }]);
    const view = render(page('en-US'));
    expect(await screen.findByTestId('linked-accounts-linked-github')).toHaveTextContent('Dec 31, 2026');
    view.rerender(page('en-US', 'Asia/Shanghai'));
    expect(screen.getByTestId('linked-accounts-linked-github')).toHaveTextContent('Jan 1, 2027');
  });

  it('is written in the display locale, not the UI language', async () => {
    serve([PASSWORD, GITHUB]);
    render(page('de-DE'));
    expect(await screen.findByTestId('linked-accounts-linked-github')).toHaveTextContent('3. Nov. 2026');
  });

  it('is left out when the stored value is not a time', async () => {
    serve([PASSWORD, { ...GITHUB, createdAt: 'soon' }]);
    render(page('en-US'));
    expect(await screen.findByTestId('linked-accounts-linked-github')).toHaveTextContent('«linkedAccounts.linked»');
  });
});

describe('unlink', () => {
  it('asks first, naming the method and the account, then unlinks the row id and reads again', async () => {
    serve([PASSWORD, GITHUB]);
    auth.unlinkAccount.mockResolvedValue(undefined);
    renderAt(PAGE);

    fireEvent.click(await screen.findByTestId('linked-accounts-unlink-github'));
    const dialog = await screen.findByTestId('linked-accounts-dialog-confirm');
    expect(dialog).toHaveTextContent('«linkedAccounts.unlinkBody»(GitHub|Zhang Wei|zhang.wei@acme.cn)');
    expect(auth.unlinkAccount).not.toHaveBeenCalled();

    auth.listLinkedAccounts.mockResolvedValue([PASSWORD]);
    fireEvent.click(screen.getByTestId('linked-accounts-unlink-confirm'));
    await waitFor(() => expect(auth.unlinkAccount).toHaveBeenCalledWith('a2'));
    expect(await screen.findByTestId('linked-accounts-none-linked')).toBeInTheDocument();
    expect(auth.listLinkedAccounts).toHaveBeenCalledTimes(2);
  });

  it('does not offer the last way in, and says why and what to do', async () => {
    serve([GITHUB]);
    renderAt(PAGE);
    expect(await screen.findByTestId('linked-accounts-unlink-github')).toBeDisabled();
    expect(screen.getByTestId('linked-accounts-last-way-in')).toHaveTextContent('«linkedAccounts.lastWayIn»');
  });

  it('asks a stale session to sign in again, says nothing changed, and comes back here', async () => {
    serve([PASSWORD, GITHUB]);
    auth.unlinkAccount.mockRejectedValue(Object.assign(new Error('Session is not fresh'), { code: 'SESSION_NOT_FRESH', status: 403 }));
    // Held here, so the case, not the machine, decides when the sign-out lands.
    let signedOut!: () => void;
    auth.signOut.mockReturnValue(new Promise<void>((done) => { signedOut = done; }));
    renderAt(PAGE);

    fireEvent.click(await screen.findByTestId('linked-accounts-unlink-github'));
    fireEvent.click(await screen.findByTestId('linked-accounts-unlink-confirm'));
    const again = await screen.findByTestId('linked-accounts-dialog-signInAgain');
    expect(again).toHaveTextContent('«linkedAccounts.signInAgainNothingChanged»(GitHub)');

    fireEvent.click(screen.getByTestId('linked-accounts-sign-in-again'));
    await waitFor(() => expect(auth.signOut).toHaveBeenCalledTimes(1));
    // Still here while the sign-out runs: the sign-in page must not open on a live session.
    expect(screen.getByTestId('where')).toHaveTextContent(new RegExp(`^${PAGE}$`));
    await act(async () => signedOut());
    // `where` is on the page before and after the move, so wait for the address, not the element.
    await waitFor(() =>
      expect(screen.getByTestId('where')).toHaveTextContent(`/login?redirect=${encodeURIComponent(PAGE)}`),
    );
  });

  it('says a refused unlink failed, naming the method', async () => {
    serve([PASSWORD, GITHUB]);
    auth.unlinkAccount.mockRejectedValue(Object.assign(new Error('nope'), { code: 'ACCOUNT_NOT_FOUND', status: 400 }));
    renderAt(PAGE);
    fireEvent.click(await screen.findByTestId('linked-accounts-unlink-github'));
    fireEvent.click(await screen.findByTestId('linked-accounts-unlink-confirm'));
    expect(await screen.findByTestId('linked-accounts-action-failed')).toHaveTextContent('«linkedAccounts.unlinkFailed»(GitHub)');
  });
});

describe('link', () => {
  it('starts on a press, returning here done or refused (the refusal naming the method)', async () => {
    serve([PASSWORD, GITHUB]);
    auth.linkSocialAccount.mockReturnValue(new Promise(() => {}));
    renderAt(PAGE);

    fireEvent.click(await screen.findByTestId('linked-accounts-link-wecom'));
    await waitFor(() => expect(auth.linkSocialAccount).toHaveBeenCalledTimes(1));
    const [provider, options] = auth.linkSocialAccount.mock.calls[0];
    expect(provider).toBe('wecom');
    const back = `${window.location.origin}${window.location.pathname}`;
    expect(options.callbackURL).toBe(back);
    const refused = new URL(options.errorCallbackURL);
    expect(`${refused.origin}${refused.pathname}`).toBe(back);
    expect(refused.searchParams.get('link')).toBe('wecom');
  });

  it('?link= asks to link that method and starts nothing until the person presses it (D6 T2)', async () => {
    serve([PASSWORD, GITHUB]);
    auth.linkSocialAccount.mockReturnValue(new Promise(() => {}));
    renderAt(`${PAGE}?link=wecom`);

    const confirm = await screen.findByTestId('linked-accounts-link-confirm');
    expect(confirm).toHaveTextContent('«linkedAccounts.confirmBody»(WeCom|Zhang Wei|zhang.wei@acme.cn)');
    expect(auth.linkSocialAccount).not.toHaveBeenCalled();

    fireEvent.click(screen.getByTestId('linked-accounts-link-confirm-start'));
    await waitFor(() => expect(auth.linkSocialAccount).toHaveBeenCalledWith('wecom', expect.anything()));
  });

  it('"Not now" only takes ?link= off the address', async () => {
    serve([PASSWORD, GITHUB]);
    renderAt(`${PAGE}?link=wecom`);
    fireEvent.click(await screen.findByTestId('linked-accounts-link-confirm-dismiss'));
    await waitFor(() => expect(screen.queryByTestId('linked-accounts-link-confirm')).toBeNull());
    expect(screen.getByTestId('where')).toHaveTextContent(new RegExp(`^${PAGE}$`));
    expect(auth.linkSocialAccount).not.toHaveBeenCalled();
  });

  it('an empty ?link= points at the list; an unserved one says no link started and never shows the value', async () => {
    serve([PASSWORD, GITHUB]);
    renderAt(`${PAGE}?link=`);
    expect(await screen.findByTestId('linked-accounts-link-choose')).toBeInTheDocument();
    cleanup();

    serve([PASSWORD, GITHUB]);
    const { container } = renderAt(`${PAGE}?link=${encodeURIComponent('<b>bogus</b>')}`);
    expect(await screen.findByTestId('linked-accounts-link-unknown')).toBeInTheDocument();
    expect(container.querySelector('[data-testid="linked-accounts-page"]')!.textContent).not.toContain('bogus');
  });

  it('a refused link says so with the sign-in page sentence, and does not ask again', async () => {
    serve([PASSWORD, GITHUB]);
    renderAt(`${PAGE}?error=account_already_linked_to_different_user&link=wecom`);
    const refused = await screen.findByTestId('linked-accounts-link-refused');
    expect(refused).toHaveTextContent('«linkedAccounts.refusedTitle»(WeCom)');
    expect(refused).toHaveTextContent('«auth.login.errors.linkAlreadyLinkedToOtherUser»');
    expect(screen.queryByTestId('linked-accounts-link-confirm')).toBeNull();
  });
});

describe('the account app names the page', () => {
  it('account:linked_accounts resolves to this page', async () => {
    const entry = getAppComponent('account:linked_accounts');
    expect(entry).toMatchObject({ ref: 'account:linked_accounts', source: '@object-ui/app-shell' });
    serve([PASSWORD, GITHUB]);
    renderAt(PAGE, entry!.component as typeof LinkedAccountsPage);
    expect(await screen.findByTestId('linked-accounts-password')).toBeInTheDocument();
  });
});
