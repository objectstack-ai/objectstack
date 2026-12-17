/**
 * objectstack#39868 — the verify-email prompt takes the 6-digit code the mail
 * carries beside the link.
 *
 * A stub server answers `GET /api/v1/auth/verify-email?email=&code=` the way
 * plugin-auth's request seam does: the link's own receipt for the right code,
 * the platform envelope `{ success: false, error: { code } }` for a wrong,
 * expired or exhausted one. The page sends the code on its sixth digit, typed
 * or pasted; a correct one lands where the link would; a refusal is said in
 * the UI language and the field clears; the resend button waits out its
 * cooldown after every send.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, waitFor, act } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { AuthProvider } from '@object-ui/auth';
import type { AuthClient } from '@object-ui/auth';
import { I18nProvider } from '@object-ui/i18n';
import { builtInLocales } from '@object-ui/i18n/locales';
import { serveDeploymentWithOwner } from '../../../__tests__/helpers/ownerProbeDouble';

serveDeploymentWithOwner();

vi.mock('sonner', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return { ...actual, toast: { success: vi.fn(), error: vi.fn() } };
});

const { VerifyEmailPromptPage, RESEND_COOLDOWN_SECONDS } = await import('../VerifyEmailPromptPage');

const EMAIL = 'ada@example.com';
const RIGHT = '305417';
const EXPIRED = '111111';
const EXHAUSTED = '222222';
const INVITE = '/accept-invitation/inv_1';

let baseEl: HTMLBaseElement | null = null;
let codeCalls: URL[] = [];

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

function codeServer() {
  codeCalls = [];
  const original = globalThis.fetch;
  vi.stubGlobal('fetch', vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const raw = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const url = new URL(raw, 'http://localhost');
    if (url.pathname !== '/api/v1/auth/verify-email') return original(input as never, init);
    codeCalls.push(url);
    const code = url.searchParams.get('code');
    if (code === RIGHT) return json(200, { status: true, user: null });
    const refusal = (status: number, errorCode: string) => json(status, { success: false, error: { code: errorCode, message: 'x' } });
    if (code === EXPIRED) return refusal(400, 'VERIFICATION_CODE_EXPIRED');
    if (code === EXHAUSTED) return refusal(429, 'VERIFICATION_CODE_ATTEMPTS_EXHAUSTED');
    return refusal(400, 'VERIFICATION_CODE_INVALID');
  }));
}

function createMockClient() {
  const client = {
    getSession: vi.fn().mockResolvedValue(null),
    getConfig: vi.fn().mockResolvedValue({}),
    sendVerificationEmail: vi.fn().mockResolvedValue(undefined),
  };
  return client as typeof client & AuthClient;
}

function renderPrompt(client: AuthClient, search: string) {
  window.history.replaceState({}, '', `/_console/verify-email-prompt${search}`);
  return render(
    <AuthProvider authUrl="/api/v1/auth" client={client}>
      <MemoryRouter initialEntries={[`/verify-email-prompt${search}`]}>
        <VerifyEmailPromptPage />
      </MemoryRouter>
    </AuthProvider>,
  );
}

const sentArrival = (redirect?: string) =>
  `?email=${encodeURIComponent(EMAIL)}${redirect ? `&redirect=${encodeURIComponent(redirect)}` : ''}&sent=1`;

beforeEach(() => {
  window.localStorage.clear();
  baseEl = document.createElement('base');
  baseEl.setAttribute('href', '/_console/');
  document.head.appendChild(baseEl);
  vi.stubEnv('BASE_URL', './');
  vi.spyOn(window.location, 'assign').mockImplementation(() => undefined);
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  codeServer();
});

afterEach(() => {
  cleanup();
  baseEl?.remove();
  baseEl = null;
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const codeField = () => screen.findByLabelText('Or enter the 6-digit code from the email');

describe('the code from the mail', () => {
  it('is sent on its sixth digit, and a correct one lands where the link would', async () => {
    renderPrompt(createMockClient(), sentArrival(INVITE));
    const field = await codeField();
    await userEvent.type(field, RIGHT.slice(0, 5));
    expect(codeCalls).toHaveLength(0);
    await userEvent.type(field, RIGHT.slice(5));
    await waitFor(() => expect(window.location.assign).toHaveBeenCalledWith('/_console/accept-invitation/inv_1'));
    expect(codeCalls).toHaveLength(1);
    expect(codeCalls[0].searchParams.get('email')).toBe(EMAIL);
    expect(codeCalls[0].searchParams.get('code')).toBe(RIGHT);
    expect(codeCalls[0].searchParams.has('token')).toBe(false);
  });

  it('pasted with spaces or dashes, it is read as its digits', async () => {
    renderPrompt(createMockClient(), sentArrival());
    const field = await codeField();
    field.focus();
    await userEvent.paste('305-417 ');
    await waitFor(() => expect(codeCalls).toHaveLength(1));
    expect(codeCalls[0].searchParams.get('code')).toBe(RIGHT);
    await waitFor(() => expect(window.location.assign).toHaveBeenCalledWith('/_console/'));
  });

  it.each([
    ['999999', 'That code is not correct. Check the email and try again.'],
    [EXPIRED, 'That code has expired. Send a new email to get a new code.'],
    [EXHAUSTED, 'Too many wrong codes. Use the link in the email, or send a new email later.'],
  ])('a refused code (%s) is said in the UI language and the field clears', async (code, message) => {
    renderPrompt(createMockClient(), sentArrival());
    const field = await codeField();
    await userEvent.type(field, code);
    expect(await screen.findByRole('alert')).toHaveTextContent(message);
    expect(field).toHaveValue('');
    expect(field).toHaveAttribute('aria-invalid', 'true');
    expect(window.location.assign).not.toHaveBeenCalled();
  });

  it('is offered whenever the address is known, so a code from an earlier mail can be entered', async () => {
    renderPrompt(createMockClient(), `?email=${encodeURIComponent(EMAIL)}`);
    expect(await screen.findByRole('button', { name: /^Send verification email$/ })).toBeTruthy();
    expect(screen.getByLabelText('Or enter the 6-digit code from the email')).toBeTruthy();
  });

  it('is not offered without an address to check the code against', async () => {
    renderPrompt(createMockClient(), '');
    expect(await screen.findByText('Email address is missing')).toBeTruthy();
    expect(screen.queryByLabelText('Or enter the 6-digit code from the email')).toBeNull();
  });
});

describe('the resend button waits out its cooldown after every send', () => {
  it('counts down from the sign-up\'s own send, then sends, then counts down again', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const client = createMockClient();
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    renderPrompt(client, sentArrival());

    const waiting = await screen.findByRole('button', { name: `Resend in ${RESEND_COOLDOWN_SECONDS}s` });
    expect(waiting).toBeDisabled();
    act(() => {
      vi.advanceTimersByTime(10_000);
    });
    expect(screen.getByRole('button', { name: `Resend in ${RESEND_COOLDOWN_SECONDS - 10}s` })).toBeDisabled();

    act(() => {
      vi.advanceTimersByTime((RESEND_COOLDOWN_SECONDS - 10) * 1000);
    });
    const ready = screen.getByRole('button', { name: 'Resend verification email' });
    expect(ready).toBeEnabled();
    await user.click(ready);
    await waitFor(() => expect(client.sendVerificationEmail).toHaveBeenCalledTimes(1));
    expect(await screen.findByRole('button', { name: `Resend in ${RESEND_COOLDOWN_SECONDS}s` })).toBeDisabled();
  });

  it('an arrival that sent nothing may send at once', async () => {
    const client = createMockClient();
    renderPrompt(client, `?email=${encodeURIComponent(EMAIL)}`);
    await userEvent.click(await screen.findByRole('button', { name: /^Send verification email$/ }));
    await waitFor(() => expect(client.sendVerificationEmail).toHaveBeenCalledTimes(1));
    expect(await screen.findByRole('button', { name: `Resend in ${RESEND_COOLDOWN_SECONDS}s` })).toBeDisabled();
    expect(await codeField()).toBeTruthy();
  });
});

/**
 * objectstack#40324 — on a deployment that sends no mail
 * (`features.emailDelivery: false` on `/auth/config`) no link and no code can
 * arrive: the prompt says so, offers no send and no code field, and names the
 * way in. Only an explicit `false` swaps the page.
 */
describe('a deployment that sends no mail', () => {
  function clientWithDelivery(emailDelivery: boolean | undefined) {
    const client = createMockClient();
    client.getConfig.mockResolvedValue(emailDelivery === undefined ? { features: {} } : { features: { emailDelivery } });
    return client;
  }

  function renderPromptIn(language: 'zh' | 'en', client: AuthClient, search: string) {
    window.history.replaceState({}, '', `/_console/verify-email-prompt${search}`);
    return render(
      <I18nProvider config={{ defaultLanguage: language, detectBrowserLanguage: false }} persistLanguage={false}>
        <AuthProvider authUrl="/api/v1/auth" client={client}>
          <MemoryRouter initialEntries={[`/verify-email-prompt${search}`]}>
            <VerifyEmailPromptPage />
          </MemoryRouter>
        </AuthProvider>
      </I18nProvider>,
    );
  }

  const en = builtInLocales.en.auth.verifyEmail;

  it.each([
    ['an arrival that sent nothing', `?email=${encodeURIComponent(EMAIL)}`],
    ['the sign-up arrival', sentArrival()],
  ])('on %s, says no mail can reach the person, claims no send and offers none', async (_label, search) => {
    const client = clientWithDelivery(false);
    renderPromptIn('en', client, search);

    expect(await screen.findByText(en.noDeliveryTitle)).toBeTruthy();
    expect(screen.getByText(en.noDeliveryDescription)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /verification email|Resend in/ })).toBeNull();
    expect(screen.queryByLabelText(en.codeLabel)).toBeNull();
    expect(screen.queryByText(en.description)).toBeNull();
    expect(screen.queryByText(en.sentTo)).toBeNull();
    expect(screen.queryByText(en.checkSpam)).toBeNull();
    expect(screen.getByRole('button', { name: en.backToLogin })).toBeTruthy();
    expect(client.sendVerificationEmail).not.toHaveBeenCalled();
  });

  it('draws the zh bundle value, not the English default', async () => {
    const zh = builtInLocales['zh-Hans'].auth.verifyEmail;
    for (const key of ['noDeliveryTitle', 'noDeliveryDescription'] as const) {
      expect(typeof zh[key], `zh auth.verifyEmail.${key}`).toBe('string');
      expect(zh[key], `zh auth.verifyEmail.${key}`).not.toBe(en[key]);
    }
    renderPromptIn('zh', clientWithDelivery(false), `?email=${encodeURIComponent(EMAIL)}`);
    expect(await screen.findByText(zh.noDeliveryTitle)).toBeTruthy();
    expect(screen.getByText(zh.noDeliveryDescription)).toBeTruthy();
    expect(screen.queryByText(en.noDeliveryTitle)).toBeNull();
  });

  /**
   * objectstack#41698 — an arrival through an invitation link (`redirect`
   * names `/accept-invitation/<id>`) has an account already; the one step
   * left is an administrator's Add to Organization Directly, so the page names
   * it instead of the generic "create or admit" line.
   */
  it.each([
    ['the sign-up arrival', sentArrival('/accept-invitation/inv_41698')],
    ['an arrival from the invitation page', `?email=${encodeURIComponent(EMAIL)}&redirect=${encodeURIComponent('/accept-invitation/inv_41698')}`],
  ])('on %s through an invitation link, names the administrator\'s Add to Organization Directly step', async (_label, search) => {
    const client = clientWithDelivery(false);
    renderPromptIn('en', client, search);

    expect(await screen.findByText(en.noDeliveryInvitationTitle)).toBeTruthy();
    const description = screen.getByText(en.noDeliveryInvitationDescription);
    expect(description.textContent).toContain('Add to Organization Directly');
    expect(screen.queryByText(en.noDeliveryTitle)).toBeNull();
    expect(screen.queryByText(en.noDeliveryDescription)).toBeNull();
    expect(screen.queryByLabelText(en.codeLabel)).toBeNull();
    expect(screen.getByRole('button', { name: en.backToLogin })).toBeTruthy();
    expect(client.sendVerificationEmail).not.toHaveBeenCalled();
  });

  it('keeps the ordinary page, without the invitation copy, on an invitation arrival where mail is delivered', async () => {
    const client = clientWithDelivery(true);
    renderPromptIn('en', client, `?email=${encodeURIComponent(EMAIL)}&redirect=${encodeURIComponent('/accept-invitation/inv_41698')}`);
    await waitFor(() => expect(client.getConfig).toHaveBeenCalled());
    expect(await screen.findByRole('button', { name: /^Send verification email$/ })).toBeTruthy();
    expect(screen.queryByText(en.noDeliveryInvitationTitle)).toBeNull();
    expect(screen.queryByText(en.noDeliveryTitle)).toBeNull();
  });

  it('keeps the generic no-mail line when the redirect names no invitation', async () => {
    renderPromptIn('en', clientWithDelivery(false), sentArrival('/apps/crm'));
    expect(await screen.findByText(en.noDeliveryTitle)).toBeTruthy();
    expect(screen.queryByText(en.noDeliveryInvitationTitle)).toBeNull();
  });

  it('draws the zh invitation copy, naming the zh action label', async () => {
    const zh = builtInLocales['zh-Hans'].auth.verifyEmail;
    renderPromptIn('zh', clientWithDelivery(false), sentArrival('/accept-invitation/inv_41698'));
    expect(await screen.findByText(zh.noDeliveryInvitationTitle)).toBeTruthy();
    expect(screen.getByText(zh.noDeliveryInvitationDescription).textContent).toContain('直接加入组织');
  });

  it.each([
    ['emailDelivery is true', true],
    ['the server sends no emailDelivery key', undefined],
  ])('keeps the send button and its success when %s', async (_label, emailDelivery) => {
    const client = clientWithDelivery(emailDelivery);
    renderPromptIn('en', client, `?email=${encodeURIComponent(EMAIL)}`);
    await waitFor(() => expect(client.getConfig).toHaveBeenCalled());
    await userEvent.click(await screen.findByRole('button', { name: /^Send verification email$/ }));
    await waitFor(() => expect(client.sendVerificationEmail).toHaveBeenCalledTimes(1));
    expect(await screen.findByText(en.sentTo)).toBeTruthy();
    expect(screen.queryByText(en.noDeliveryTitle)).toBeNull();
  });

  it('claims no send and offers none on the sign-up arrival while the config read is pending', async () => {
    const client = createMockClient();
    let settle: (config: unknown) => void = () => {};
    client.getConfig.mockReturnValue(new Promise((resolve) => { settle = resolve; }));
    renderPromptIn('en', client, sentArrival());
    await waitFor(() => expect(client.getConfig).toHaveBeenCalled());

    expect(await screen.findByText(en.title)).toBeTruthy();
    expect(screen.queryByText(en.description)).toBeNull();
    expect(screen.queryByText(en.sentTo)).toBeNull();
    expect(screen.queryByText(en.checkSpam)).toBeNull();
    expect(screen.getByRole('button', { name: /verification email|Resend in/ })).toBeDisabled();

    await act(async () => {
      settle({ features: { emailDelivery: false } });
    });
    expect(await screen.findByText(en.noDeliveryTitle)).toBeTruthy();
    expect(client.sendVerificationEmail).not.toHaveBeenCalled();
  });
});
