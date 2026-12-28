// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Setup → Integrations → Connector Connections (ADR-0143 D5, item 7 of
 * objectstack#26702) — behaviour, over stubbed connection, registry and
 * declaration doors.
 *
 *   1. **the status view** — one row per declared `oauth2`
 *      `authorization_code` instance (other auth kinds are not listed), with
 *      this organization's connection status.
 *   2. **connect** — the sign-in window opens on the click, is detached from
 *      the page, and is sent to the URL the begin leg answered; the URL is
 *      never rendered. The page re-reads the status until the connect lands,
 *      then closes the window and shows the new status. A connect the server
 *      stored and the vendor then refused ends the wait too, told from the
 *      refusal a reconnect started on by `connectedAt` (objectstack#44436).
 *      A stored connect is not called connected before the server has the
 *      vendor's answer: until then the row says it is being checked, and that
 *      ends with the answer or with a limit (objectstack#44597).
 *   3. **refusals** — a blocked window sends nothing; a refused begin closes
 *      the window and shows the server's words; a URL that is not http(s) is
 *      never navigated to.
 *   4. **disconnect** — only behind a confirmation; Cancel sends nothing.
 *   5. **an installer-supplied OAuth client** (`clientSource: 'installer'`,
 *      ADR-0143 D2.1's 2026-11-02 amendment) — Connect asks for the client
 *      id and secret before any window opens or anything is sent, and the
 *      begin carries `{ clientId, clientSecret }`; the secret input is empty on
 *      every opening and the secret never reaches the page's DOM; the form
 *      shows the redirect URI the status read answered, with a copy button,
 *      and says there is none when the read answers none (nothing guessed);
 *      a reconnect shows the stored client and keeps it by default with a
 *      begin that has no body, and replacing it sends the new client; a
 *      disconnect re-reads the status, so the next Connect still shows the
 *      URI; no other instance shows the form.
 *   6. **who connected it** (objectstack#44277) — the stored user id is shown
 *      as the user's name; while the name is being read, when it cannot be
 *      told, and when nobody is recorded, the line says only when.
 *   7. **what a reason says to a person** (objectstack#44354) — a first
 *      connection draws no reason; every other one is a sentence that says
 *      what to do, with the server's own text behind Details.
 */

import '@testing-library/jest-dom/vitest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import React from 'react';
import { MemoryRouter } from 'react-router-dom';
import { LocalizationProvider } from '@object-ui/i18n';
import { AdapterCtx } from '@object-ui/react';
import type { ConnectorConnectionState } from '@objectstack/spec/contracts';

import { ConnectorConnectionsPage } from './ConnectorConnectionsPage';

const META = '/api/v1/meta/connector';
const REGISTRY = '/api/v1/automation/connectors';
const door = (name: string) => `/api/v1/automation/connectors/${name}/connection`;
/** What a begin answers. Its `state` value must never reach the page's text. */
const AUTH_URL = 'https://vendor.example.test/authorize?client_id=c1&state=STATE-NEVER-RENDERED&code_challenge=x';
const REASON = "connector instance 'hubspot' needs to be reconnected for organization 'org_1': the refresh token was refused";

/**
 * The directory both pages name a person with: one `sys_user` read per set of
 * ids. A failure or an unanswered read is a test's own `find`.
 */
const ADA = 'usr_ada_7f3kQ9';
const GONE = 'usr_gone_2mXw8P';
const directory = (rows: unknown[] = [{ id: ADA, name: 'Ada Lovelace' }]) => vi.fn(async () => ({ data: rows }));

const declared = [
  { name: 'hubspot', label: 'HubSpot', provider: 'mcp', auth: { type: 'oauth2', grant: 'authorization_code' } },
  { name: 'notion', label: 'Notion', provider: 'mcp', auth: { type: 'oauth2', grant: 'authorization_code', clientId: 'n1' } },
  { name: 'stripe', label: 'Stripe', provider: 'openapi', auth: { type: 'bearer', credentialRef: 'STRIPE_KEY' } },
  { name: 'feishu', label: 'Feishu', provider: 'rest', auth: { type: 'oauth2', grant: 'client_credentials', clientId: 'f1' } },
];

const state = (connector: string, over: Partial<ConnectorConnectionState> = {}): ConnectorConnectionState => ({
  connector,
  organizationId: 'org_1',
  status: 'not_connected',
  ...over,
});

const envelope = (data: unknown) => ({ success: true, data });
const errorEnvelope = (code: string, message: string) => ({ success: false, error: { code, message } });

type Answer = { status: number; body: unknown };
let calls: Array<{ url: string; method: string; body?: unknown }>;
let answers: Map<string, Answer[]>;
let fakeWindow: { closed: boolean; opener: unknown; location: { href: string }; close: ReturnType<typeof vi.fn> } | null;
let openSpy: ReturnType<typeof vi.fn>;

/** Queue answers for `METHOD url`; the last one repeats. */
function answer(method: string, url: string, ...list: Answer[]) {
  answers.set(`${method} ${url}`, list);
}

/** The registry as the server answers it, with `name`'s instance in the given state. */
function registry(name: string, degradedReason?: string) {
  const connectors = [
    { name: 'hubspot', label: 'HubSpot', type: 'api', origin: 'declarative', state: 'degraded', degradedReason: `reconnect required: ${REASON}`, actions: [] },
    { name: 'notion', label: 'Notion', type: 'api', origin: 'declarative', state: 'ready', actions: [] },
  ].map((c) => (c.name === name ? { ...c, state: degradedReason ? 'degraded' : 'ready', degradedReason } : c));
  answer('GET', REGISTRY, { status: 200, body: envelope({ connectors, total: connectors.length }) });
}

beforeEach(() => {
  calls = [];
  answers = new Map();
  answer('GET', META, { status: 200, body: { type: 'connector', items: declared } });
  registry('notion');
  answer('GET', door('hubspot'), { status: 200, body: envelope(state('hubspot', { status: 'reconnect_required', statusReason: REASON, connectedAt: '2026-10-30T08:00:00.000Z', connectedBy: ADA })) });
  answer('GET', door('notion'), { status: 200, body: envelope(state('notion')) });
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = (init?.method ?? 'GET').toUpperCase();
      calls.push({ url, method, body: init?.body });
      const queue = answers.get(`${method} ${url}`);
      const next = queue ? (queue.length > 1 ? queue.shift()! : queue[0]) : { status: 500, body: errorEnvelope('X', `unexpected ${method} ${url}`) };
      return { ok: next.status >= 200 && next.status < 300, status: next.status, headers: new Headers(), json: async () => next.body } as unknown as Response;
    }),
  );
  fakeWindow = { closed: false, opener: window, location: { href: 'about:blank' }, close: vi.fn(() => { if (fakeWindow) fakeWindow.closed = true; }) };
  openSpy = vi.fn(() => fakeWindow);
  vi.stubGlobal('open', openSpy);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function renderPage(find: (...args: never[]) => Promise<unknown> = directory()) {
  return render(
    <AdapterCtx.Provider value={{ find } as never}>
      <MemoryRouter>
        <ConnectorConnectionsPage pollMs={10} />
      </MemoryRouter>
    </AdapterCtx.Provider>,
  );
}

const row = (name: string) => screen.getByTestId(`connection-row-${name}`);
const sent = (method: string, url: string) => calls.filter((c) => c.method === method && c.url === url);

describe('the status view', () => {
  it('lists only the instances an administrator connects, with this organization\'s status', async () => {
    renderPage();
    expect(await screen.findByRole('heading', { name: 'Connector connections' })).toBeInTheDocument();
    await screen.findByTestId('connection-row-hubspot');

    expect(screen.queryByTestId('connection-row-stripe')).toBeNull();
    expect(screen.queryByTestId('connection-row-feishu')).toBeNull();
    expect(within(row('notion')).getByText('Not connected')).toBeInTheDocument();
    expect(within(row('notion')).getByRole('button', { name: 'Connect' })).toBeInTheDocument();
    expect(within(row('notion')).queryByRole('button', { name: 'Disconnect' })).toBeNull();

    expect(within(row('hubspot')).getByText('Reconnect required')).toBeInTheDocument();
    expect(await within(row('hubspot')).findByText(/by Ada Lovelace$/)).toBeInTheDocument();
    expect(within(row('hubspot')).getByRole('button', { name: 'Reconnect' })).toBeInTheDocument();
  });

  it('a refused status read shows the server\'s words and offers no action', async () => {
    answer('GET', door('notion'), { status: 403, body: errorEnvelope('PERMISSION_DENIED', 'Connecting … requires the `manage_connector_connections` capability.') });
    renderPage();
    const refused = await screen.findByTestId('connection-refused-notion');
    expect(refused).toHaveTextContent('manage_connector_connections');
    expect(within(row('notion')).queryByRole('button')).toBeNull();
  });

  it('a failed declaration read is a failure with Try again; no connectable instance is the empty state', async () => {
    answer('GET', META, { status: 500, body: errorEnvelope('INTERNAL_ERROR', 'boom') }, { status: 200, body: { items: [declared[2]] } });
    renderPage();
    expect(await screen.findByText('Could not load connector connections.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByTestId('connector-connections-empty')).toBeInTheDocument();
  });
});

describe('what a reason says to a person (objectstack#44354)', () => {
  const NOT_CONNECTED = "connector instance 'notion' is not connected: an administrator connects it (POST /api/v1/automation/connectors/notion/connection), and the next dispatch uses that connection (ADR-0143 D4)";
  const MISSING = "credential 'NOTION_SECRET' is not set. Set it under Setup → Integrations & Developer → Connector Credentials (PUT /api/v1/automation/connectors/credential-refs/NOTION_SECRET) or as the environment variable 'NOTION_SECRET'";
  const OUTAGE = 'connect ECONNREFUSED 10.0.0.7:443';

  /** One Notion row: whether its declaration names a credential, its registry reason, and its connection. */
  const notion = (credentialRef: string | undefined, degradedReason: string | undefined, connection: Partial<ConnectorConnectionState> = {}) => {
    answer('GET', META, { status: 200, body: { items: [{ ...declared[1], auth: { ...declared[1].auth, ...(credentialRef ? { credentialRef } : {}) } }] } });
    answer('GET', REGISTRY, {
      status: 200,
      body: envelope({ connectors: [{ name: 'notion', state: degradedReason ? 'degraded' : 'ready', ...(degradedReason ? { degradedReason } : {}), actions: [] }] }),
    });
    answer('GET', door('notion'), { status: 200, body: envelope(state('notion', connection)) });
  };
  /** The row's text a person sees with every Details closed. */
  const visible = () => {
    const copy = row('notion').cloneNode(true) as HTMLElement;
    copy.querySelectorAll('details > :not(summary)').forEach((el) => el.remove());
    return copy.textContent ?? '';
  };
  /** The server's text is in a closed Details, and nowhere else in the row. */
  const behindDetails = (text: string) => {
    const kept = within(row('notion')).getByText(text);
    const details = kept.closest('details');
    expect(details).not.toBeNull();
    expect(details).not.toHaveAttribute('open');
    expect(details?.querySelector('summary')).toHaveTextContent('Details');
    expect(visible()).not.toContain(text);
  };

  it('a first connection says only "Not connected" and Connect: no route, no decision number, no "Degraded"', async () => {
    notion(undefined, NOT_CONNECTED);
    renderPage();
    await screen.findByTestId('connection-row-notion');
    expect(within(row('notion')).getByText('Not connected')).toBeInTheDocument();
    expect(within(row('notion')).getByRole('button', { name: 'Connect' })).toBeInTheDocument();
    expect(row('notion').textContent).not.toMatch(/\/api\/|ADR-/);
    expect(within(row('notion')).queryByText('Degraded')).toBeNull();
    expect(row('notion').querySelector('details')).toBeNull();
  });

  it('an unconnected instance that names a credential says to check it first', async () => {
    notion('NOTION_SECRET', MISSING);
    renderPage();
    await screen.findByTestId('connection-row-notion');
    expect(visible()).toContain('Before you connect, check that NOTION_SECRET is set in “Connector credentials”.');
    expect(visible()).not.toMatch(/\/api\/|ADR-|Degraded/);
    behindDetails(MISSING);
  });

  it('a connection that needs reconnecting says so once', async () => {
    notion('NOTION_SECRET', REASON, { status: 'reconnect_required', statusReason: REASON });
    renderPage();
    await screen.findByTestId('connection-row-notion');
    expect(visible()).toContain('This connection stopped working: choose “Reconnect” and sign in to the vendor again.');
    expect(visible()).not.toMatch(/Degraded|NOTION_SECRET/);
    behindDetails(REASON);
  });

  it('a reconnect whose instance is degraded for another reason also names the credential to check', async () => {
    notion('NOTION_SECRET', MISSING, { status: 'reconnect_required', statusReason: REASON });
    renderPage();
    await screen.findByTestId('connection-row-notion');
    expect(visible()).toContain('choose “Reconnect”');
    expect(visible()).toContain('Before you connect, check that NOTION_SECRET is set in “Connector credentials”.');
    behindDetails(REASON);
    behindDetails(MISSING);
  });

  it('a connected instance that is degraded says what to check, or to wait and whom to ask', async () => {
    notion('NOTION_SECRET', MISSING, { status: 'connected' });
    renderPage();
    await screen.findByTestId('connection-row-notion');
    expect(visible()).toContain('Degraded');
    expect(visible()).toContain('This connector isn\'t working right now: check NOTION_SECRET in “Connector credentials”, then refresh this page.');
    behindDetails(MISSING);
    cleanup();

    notion(undefined, OUTAGE, { status: 'connected' });
    renderPage();
    await screen.findByTestId('connection-row-notion');
    expect(visible()).toContain('Degraded');
    expect(visible()).toContain('This connector isn\'t working right now: refresh this page in a few minutes, and if nothing changes, show the details to whoever runs this server.');
    behindDetails(OUTAGE);
  });

  it('a connect that just landed is not called broken by the registry state read before it', async () => {
    notion(undefined, NOT_CONNECTED);
    answer('GET', door('notion'),
      { status: 200, body: envelope(state('notion')) },
      { status: 200, body: envelope(state('notion', { status: 'connected', connectedAt: '2026-11-01T10:00:00.000Z' })) });
    answer('POST', door('notion'), { status: 200, body: envelope({ connector: 'notion', organizationId: 'org_1', authorizationUrl: AUTH_URL, expiresAt: new Date(Date.now() + 600_000).toISOString() }) });
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: 'Connect' }));
    // The server's order: the connect is stored while the instance is still held, then the instance is live.
    await screen.findByText('Checking connection…');
    expect(visible()).not.toMatch(/Degraded|isn't working/);
    notion(undefined, undefined, { status: 'connected', connectedAt: '2026-11-01T10:00:00.000Z' });
    expect(await within(await screen.findByTestId('connection-row-notion')).findByText('Connected')).toBeInTheDocument();
    expect(visible()).not.toMatch(/Degraded|isn't working/);
  });
});

describe('who connected an instance (objectstack#44277)', () => {
  const connected = (name: string, connectedBy?: string) =>
    answer('GET', door(name), {
      status: 200,
      body: envelope(state(name, { status: 'connected', connectedAt: '2026-11-01T10:00:00.000Z', ...(connectedBy ? { connectedBy } : {}) })),
    });
  const DATE_ONLY = 'Connected 11/1/2026, 10:00:00 AM';
  const line = (name: string) => within(row(name)).getByText(/^Connected \d/).textContent;

  it('names the person, and one read asks for every person on the page', async () => {
    connected('hubspot', ADA);
    connected('notion', GONE);
    const find = directory();
    const { container } = renderPage(find);
    await waitFor(() => expect(line('hubspot')).toBe(`${DATE_ONLY} by Ada Lovelace`));
    expect(container).not.toHaveTextContent(ADA);
    expect(find).toHaveBeenCalledTimes(1);
    expect(find).toHaveBeenCalledWith('sys_user', expect.objectContaining({ $filter: { id: { $in: [ADA, GONE] } } }));
  });

  it('a person the directory answers no row for (deleted, or not this reader\'s to see) says only when', async () => {
    connected('hubspot', ADA);
    connected('notion', GONE);
    const { container } = renderPage();
    await screen.findByTestId('connection-row-notion');
    await waitFor(() => expect(line('notion')).toBe(DATE_ONLY));
    await waitFor(() => expect(container).toHaveTextContent('Ada Lovelace'));
    expect(line('notion')).toBe(DATE_ONLY);
    expect(container).not.toHaveTextContent(GONE);
  });

  it('a failed read of the names says only when', async () => {
    connected('hubspot', ADA);
    const find = vi.fn(async () => { throw new Error('403'); });
    const { container } = renderPage(find);
    await screen.findByTestId('connection-row-hubspot');
    await waitFor(() => expect(find).toHaveBeenCalledTimes(1));
    await Promise.allSettled(find.mock.results.map((r) => r.value));
    expect(line('hubspot')).toBe(DATE_ONLY);
    expect(container).not.toHaveTextContent(ADA);
  });

  it('says only when while the name is being read, then names the person', async () => {
    connected('hubspot', ADA);
    let land!: (v: unknown) => void;
    const { container } = renderPage(vi.fn(() => new Promise((resolve) => { land = resolve; })));
    await screen.findByTestId('connection-row-hubspot');
    expect(line('hubspot')).toBe(DATE_ONLY);
    expect(container).not.toHaveTextContent(ADA);
    land({ data: [{ id: ADA, name: 'Ada Lovelace' }] });
    await waitFor(() => expect(line('hubspot')).toBe(`${DATE_ONLY} by Ada Lovelace`));
  });

  it('a connection that records nobody says only when, and nothing is asked', async () => {
    connected('hubspot');
    const find = directory();
    renderPage(find);
    await screen.findByTestId('connection-row-hubspot');
    expect(line('hubspot')).toBe(DATE_ONLY);
    expect(find).not.toHaveBeenCalled();
  });
});

describe('connect', () => {
  it('opens a detached window on the click, sends it to the begun URL, and shows the connect once it lands', async () => {
    answer('POST', door('notion'), { status: 200, body: envelope({ connector: 'notion', organizationId: 'org_1', authorizationUrl: AUTH_URL, expiresAt: new Date(Date.now() + 600_000).toISOString() }) });
    renderPage();
    await screen.findByTestId('connection-row-notion');
    answer('GET', door('notion'),
      { status: 200, body: envelope(state('notion')) },
      { status: 200, body: envelope(state('notion', { status: 'connected', connectedAt: '2026-11-01T10:00:00.000Z', connectedBy: ADA, scopes: 'read write' })) });

    fireEvent.click(within(row('notion')).getByRole('button', { name: 'Connect' }));
    expect(openSpy).toHaveBeenCalledTimes(1);
    expect(openSpy.mock.calls[0][0]).toBe('about:blank');
    await waitFor(() => expect(fakeWindow!.location.href).toBe(AUTH_URL));
    expect(fakeWindow!.opener).toBeNull();
    expect(sent('POST', door('notion'))).toHaveLength(1);
    expect(sent('POST', door('notion'))[0].body).toBeUndefined();

    await waitFor(() => expect(within(row('notion')).getByText('Connected')).toBeInTheDocument());
    expect(fakeWindow!.close).toHaveBeenCalled();
    expect(within(row('notion')).getByText('Scopes: read write')).toBeInTheDocument();
    expect(screen.getByText('Connected notion.')).toBeInTheDocument();
    expect(document.body.textContent).not.toContain('STATE-NEVER-RENDERED');
  });

  it('a window closed before the connect lands stops waiting and shows the status read then', async () => {
    answer('POST', door('notion'), { status: 200, body: envelope({ connector: 'notion', organizationId: 'org_1', authorizationUrl: AUTH_URL, expiresAt: new Date(Date.now() + 600_000).toISOString() }) });
    renderPage();
    await screen.findByTestId('connection-row-notion');
    fireEvent.click(within(row('notion')).getByRole('button', { name: 'Connect' }));
    expect(await screen.findByText('Finish signing in in the window that opened.')).toBeInTheDocument();
    fakeWindow!.closed = true;
    await waitFor(() => expect(within(row('notion')).getByRole('button', { name: 'Connect' })).toBeEnabled());
    expect(within(row('notion')).getByText('Not connected')).toBeInTheDocument();
  });

  describe('a connect the vendor refuses once it is stored (objectstack#44436)', () => {
    const WAITING = 'Finish signing in in the window that opened.';
    const AGAIN = 'This connection stopped working: choose “Reconnect” and sign in to the vendor again.';
    /** What the server holds of `hubspot` before its Reconnect: the refusal the wait must not end on. */
    const OLD = state('hubspot', { status: 'reconnect_required', statusReason: REASON, connectedAt: '2026-10-30T08:00:00.000Z' });
    const NEW_AT = '2026-11-01T10:00:00.000Z';
    const read = (over: ConnectorConnectionState) => ({ status: 200, body: envelope(over) });
    const refused = (name: string) => state(name, { status: 'reconnect_required', statusReason: REASON, connectedAt: NEW_AT });

    /** Click the row's connect button and wait until its sign-in is being waited for. */
    const begin = async (name: string, button: string) => {
      answer('POST', door(name), { status: 200, body: envelope({ connector: name, organizationId: 'org_1', authorizationUrl: AUTH_URL, expiresAt: new Date(Date.now() + 600_000).toISOString() }) });
      renderPage();
      await screen.findByTestId(`connection-row-${name}`);
      fireEvent.click(within(row(name)).getByRole('button', { name: button }));
      await within(row(name)).findByText(WAITING);
    };
    /** The wait outlives several more reads of the same answer. */
    const keepsWaiting = async (name: string) => {
      const before = sent('GET', door(name)).length;
      await waitFor(() => expect(sent('GET', door(name)).length).toBeGreaterThan(before + 3));
      expect(within(row(name)).getByText(WAITING)).toBeInTheDocument();
      expect(fakeWindow!.close).not.toHaveBeenCalled();
    };
    const endedRefused = async (name: string) => {
      await waitFor(() => expect(within(row(name)).queryByText(WAITING)).toBeNull());
      expect(within(row(name)).getByText('Reconnect required')).toBeInTheDocument();
      expect(within(row(name)).getByText(AGAIN)).toBeInTheDocument();
      expect(within(row(name)).getByText(REASON).closest('details')).not.toHaveAttribute('open');
      expect(within(row(name)).getByRole('button', { name: 'Reconnect' })).toBeEnabled();
      expect(fakeWindow!.close).toHaveBeenCalled();
      expect(screen.queryByText(`Connected ${name}.`)).toBeNull();
      expect(screen.queryByRole('alert')).toBeNull();
    };

    it('a first connect: the wait ends, and the row says to reconnect', async () => {
      await begin('notion', 'Connect');
      answer('GET', door('notion'), read(refused('notion')));
      await endedRefused('notion');
    });

    it('the other rows can be connected again at once', async () => {
      await begin('notion', 'Connect');
      expect(within(row('hubspot')).getByRole('button', { name: 'Reconnect' })).toBeDisabled();
      answer('GET', door('notion'), read(refused('notion')));
      await waitFor(() => expect(within(row('hubspot')).getByRole('button', { name: 'Reconnect' })).toBeEnabled());

      answer('POST', door('hubspot'), { status: 200, body: envelope({ connector: 'hubspot', organizationId: 'org_1', authorizationUrl: AUTH_URL, expiresAt: new Date(Date.now() + 600_000).toISOString() }) });
      fireEvent.click(within(row('hubspot')).getByRole('button', { name: 'Reconnect' }));
      await waitFor(() => expect(sent('POST', door('hubspot'))).toHaveLength(1));
    });

    it('a reconnect keeps waiting on the old refusal, then lands', async () => {
      answer('GET', door('hubspot'), read(OLD));
      await begin('hubspot', 'Reconnect');
      await keepsWaiting('hubspot');
      registry('hubspot');
      answer('GET', door('hubspot'), read(state('hubspot', { status: 'connected', connectedAt: NEW_AT })));
      expect(await screen.findByText('Connected hubspot.')).toBeInTheDocument();
      expect(within(row('hubspot')).getByText('Connected')).toBeInTheDocument();
      expect(fakeWindow!.close).toHaveBeenCalled();
    });

    it('a reconnect keeps waiting on the old refusal, then is refused again', async () => {
      answer('GET', door('hubspot'), read(OLD));
      await begin('hubspot', 'Reconnect');
      await keepsWaiting('hubspot');
      answer('GET', door('hubspot'), read(refused('hubspot')));
      await endedRefused('hubspot');
    });
  });
});

describe('a stored connect whose vendor has not answered yet (objectstack#44597)', () => {
  const WAITING = 'Finish signing in in the window that opened.';
  const CHECKING = 'Checking connection…';
  const HELD = "connector instance 'notion' is not connected for any organization";
  const OUTAGE = "connector instance 'notion': its MCP server did not answer";
  const OLD_AT = '2026-10-30T08:00:00.000Z';
  const NEW_AT = '2026-11-01T10:00:00.000Z';
  const stored = (name: string, over: Partial<ConnectorConnectionState> = {}) =>
    answer('GET', door(name), { status: 200, body: envelope(state(name, { status: 'connected', connectedAt: NEW_AT, ...over })) });
  const refuse = (name: string) => stored(name, { status: 'reconnect_required', statusReason: REASON });
  const begins = (name: string) =>
    answer('POST', door(name), { status: 200, body: envelope({ connector: name, organizationId: 'org_1', authorizationUrl: AUTH_URL, expiresAt: new Date(Date.now() + 600_000).toISOString() }) });

  /** Connect the row and store it, with the server still asking the vendor. */
  const connectAndStore = async (name: string, button = 'Connect') => {
    begins(name);
    const page = renderPage();
    await screen.findByTestId(`connection-row-${name}`);
    fireEvent.click(within(row(name)).getByRole('button', { name: button }));
    await within(row(name)).findByText(WAITING);
    stored(name);
    await within(row(name)).findByText(CHECKING);
    return page;
  };
  /** The page outlives several more asks without an answer, saying only that it is checking. */
  const keepsChecking = async (name: string) => {
    const before = sent('GET', door(name)).length;
    await waitFor(() => expect(sent('GET', door(name)).length).toBeGreaterThan(before + 3));
    expect(within(row(name)).getByText(CHECKING)).toBeInTheDocument();
    expect(row(name)).not.toHaveTextContent(/Connected|Reconnect|Degraded/);
    expect(screen.queryByText(`Connected ${name}.`)).toBeNull();
  };
  const saysReconnect = async (name: string) => {
    expect(await within(row(name)).findByText('Reconnect required')).toBeInTheDocument();
    expect(within(row(name)).queryByText(CHECKING)).toBeNull();
    expect(within(row(name)).getByRole('button', { name: 'Reconnect' })).toBeEnabled();
    expect(screen.queryByText(`Connected ${name}.`)).toBeNull();
  };
  /** The page's own poll timers still running: `pollMs` is the only 10 ms interval here. */
  const pollTimers = () => {
    const set = vi.spyOn(globalThis, 'setInterval');
    const clear = vi.spyOn(globalThis, 'clearInterval');
    return () => {
      const cleared = new Set(clear.mock.calls.map(([id]) => id));
      const own = set.mock.results.filter((_, i) => set.mock.calls[i][1] === 10).map((r) => r.value);
      expect(own.length).toBeGreaterThan(0);
      return own.filter((id) => !cleared.has(id)).length;
    };
  };

  beforeEach(() => registry('notion', HELD));
  afterEach(() => vi.restoreAllMocks());

  it('says only that it is checking; the window is closed and the other rows can be connected', async () => {
    await connectAndStore('notion');
    expect(fakeWindow!.close).toHaveBeenCalled();
    expect(within(row('hubspot')).getByRole('button', { name: 'Reconnect' })).toBeEnabled();
    await keepsChecking('notion');
  });

  it('refused shortly after it was stored: the row says to reconnect, with no refresh and no success notice', async () => {
    await connectAndStore('notion');
    await keepsChecking('notion');
    refuse('notion');
    await saysReconnect('notion');
  });

  it('refused between the two reads of one ask: the registry has moved, the connection says why', async () => {
    await connectAndStore('notion');
    registry('notion', REASON);
    const [moved] = answers.get(`GET ${REGISTRY}`)!;
    // The refusal lands while the registry answers: only a connection read after it can say so.
    answer('GET', REGISTRY, { status: 200, get body() { refuse('notion'); return moved.body; } });
    await saysReconnect('notion');
  });

  it('accepted: "Connected" and the notice come with the first ask that reads the instance live', async () => {
    await connectAndStore('notion');
    registry('notion');
    expect(await screen.findByText('Connected notion.')).toBeInTheDocument();
    expect(within(row('notion')).getByText('Connected')).toBeInTheDocument();
    expect(within(row('notion')).queryByText(CHECKING)).toBeNull();
  });

  it('accepted before the first ask: no poll goes by between the stored read and "Connected"', async () => {
    begins('notion');
    renderPage();
    await screen.findByTestId('connection-row-notion');
    fireEvent.click(within(row('notion')).getByRole('button', { name: 'Connect' }));
    await within(row('notion')).findByText(WAITING);
    registry('notion');
    const reads = sent('GET', REGISTRY).length;
    stored('notion');
    expect(await screen.findByText('Connected notion.')).toBeInTheDocument();
    expect(sent('GET', REGISTRY)).toHaveLength(reads + 1);
  });

  describe('a poll between the answer that ends a wait or a check and React\'s clean-up sends no read', () => {
    /**
     * The page's own polls, run by hand: no clock drives them, so the machine's speed cannot.
     * Answers a wait for the next state's poll: the page registers it, and clears the last
     * state's, in an effect that can run after the state's text is on screen.
     */
    const manualPolls = () => {
      const polls = new Map<unknown, () => void>();
      const { setInterval: realSet, clearInterval: realClear } = globalThis;
      vi.spyOn(globalThis, 'setInterval').mockImplementation(((fn: () => void, ms?: number) => {
        if (ms !== 10) return realSet(fn, ms);
        const id = { poll: fn };
        polls.set(id, fn);
        return id;
      }) as never);
      vi.spyOn(globalThis, 'clearInterval').mockImplementation(((id: never) => {
        if (!polls.delete(id)) realClear(id);
      }) as never);
      let last: unknown;
      return async () => {
        const id = await waitFor(() => {
          const registered = [...polls.keys()];
          expect(registered).toHaveLength(1);
          expect(registered[0]).not.toBe(last);
          return registered[0];
        });
        last = id;
        return () => {
          expect([...polls.keys()]).toEqual([id]);
          polls.get(id)!();
        };
      };
    };
    /** Poll twice, the second time after the first one's answer, while `act` holds React's render and clean-up back. Answers the reads of `url` it took. */
    const readsOfTwoPolls = (poll: () => void, url: string) => act(async () => {
      const before = sent('GET', url).length;
      for (let polled = 0; polled < 2; polled += 1) {
        poll();
        // eslint-disable-next-line object-ui/no-fixed-sleep-in-test -- yields one macrotask: the stubbed doors answer in microtasks, all over by then
        await new Promise((resolve) => { setTimeout(resolve, 0); });
      }
      return sent('GET', url).length - before;
    });

    it('two polls read twice while the answer is open, and once when the first answer ends it', async () => {
      const nextPoll = manualPolls();
      begins('notion');
      renderPage();
      await screen.findByTestId('connection-row-notion');
      fireEvent.click(within(row('notion')).getByRole('button', { name: 'Connect' }));
      await within(row('notion')).findByText(WAITING);

      const wait = await nextPoll();
      expect(await readsOfTwoPolls(wait, door('notion'))).toBe(2);
      stored('notion');
      expect(await readsOfTwoPolls(wait, door('notion'))).toBe(1);

      await within(row('notion')).findByText(CHECKING);
      const check = await nextPoll();
      expect(await readsOfTwoPolls(check, REGISTRY)).toBe(2);
      registry('notion');
      expect(await readsOfTwoPolls(check, REGISTRY)).toBe(1);
      expect(await screen.findByText('Connected notion.')).toBeInTheDocument();
    });
  });

  it('a reconnect after a refusal is not judged by the old one: checking, then refused again', async () => {
    stored('hubspot', { status: 'reconnect_required', statusReason: REASON, connectedAt: OLD_AT });
    await connectAndStore('hubspot', 'Reconnect');
    await keepsChecking('hubspot');
    refuse('hubspot');
    await saysReconnect('hubspot');
  });

  it('a reconnect of a connection that works: the instance stays live, and the row says "Connected" at once', async () => {
    registry('notion');
    stored('notion', { connectedAt: OLD_AT });
    begins('notion');
    renderPage();
    await screen.findByTestId('connection-row-notion');
    fireEvent.click(within(row('notion')).getByRole('button', { name: 'Reconnect' }));
    await within(row('notion')).findByText(WAITING);
    expect(screen.queryByText('Connected notion.')).toBeNull();
    stored('notion');
    expect(await screen.findByText('Connected notion.')).toBeInTheDocument();
  });

  it('a vendor that cannot be reached ends the check: "Connected" beside why it does not work, and no success notice', async () => {
    await connectAndStore('notion');
    registry('notion', OUTAGE);
    expect(await within(row('notion')).findByText('Degraded')).toBeInTheDocument();
    expect(within(row('notion')).getByText('Connected')).toBeInTheDocument();
    expect(within(row('notion')).getByText(OUTAGE)).toBeInTheDocument();
    expect(within(row('notion')).queryByText(CHECKING)).toBeNull();
    expect(screen.queryByText('Connected notion.')).toBeNull();
  });

  it('an instance degraded for the same reason before and after does not check for ever', async () => {
    await connectAndStore('notion');
    const now = Date.now();
    const clock = vi.spyOn(Date, 'now').mockReturnValue(now + 80_000);
    await keepsChecking('notion');
    clock.mockReturnValue(now + 91_000);
    expect(await within(row('notion')).findByText('Degraded')).toBeInTheDocument();
    expect(within(row('notion')).getByText('Connected')).toBeInTheDocument();
    expect(within(row('notion')).getByText(HELD)).toBeInTheDocument();
    expect(screen.queryByText('Connected notion.')).toBeNull();
  });

  it('a second connect beside a check: each ends on its own answer, and no timer is left', async () => {
    const running = pollTimers();
    await connectAndStore('notion');
    fakeWindow!.closed = false;
    begins('hubspot');
    fireEvent.click(within(row('hubspot')).getByRole('button', { name: 'Reconnect' }));
    await within(row('hubspot')).findByText(WAITING);
    expect(within(row('notion')).getByText(CHECKING)).toBeInTheDocument();
    refuse('notion');
    expect(await within(row('notion')).findByText('Reconnect required')).toBeInTheDocument();
    expect(screen.queryByText('Connected notion.')).toBeNull();
    expect(within(row('hubspot')).getByText(WAITING)).toBeInTheDocument();
    registry('hubspot');
    stored('hubspot');
    expect(await screen.findByText('Connected hubspot.')).toBeInTheDocument();
    await waitFor(() => expect(running()).toBe(0));
  });

  it('leaving the page during the check leaves no timer', async () => {
    const running = pollTimers();
    const { unmount } = await connectAndStore('notion');
    expect(running()).toBe(1);
    unmount();
    expect(running()).toBe(0);
  });
});

describe('refusals', () => {
  it('a blocked window sends nothing', async () => {
    openSpy.mockReturnValue(null);
    renderPage();
    await screen.findByTestId('connection-row-notion');
    fireEvent.click(within(row('notion')).getByRole('button', { name: 'Connect' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('The browser blocked the sign-in window.');
    expect(sent('POST', door('notion'))).toHaveLength(0);
  });

  it('a refused begin closes the window and shows the server\'s words', async () => {
    const refusal = 'This deployment has no fixed public origin for the OAuth redirect, so a connector instance cannot be connected.';
    answer('POST', door('notion'), { status: 503, body: errorEnvelope('SERVICE_UNAVAILABLE', refusal) });
    renderPage();
    await screen.findByTestId('connection-row-notion');
    fireEvent.click(within(row('notion')).getByRole('button', { name: 'Connect' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(refusal);
    expect(fakeWindow!.close).toHaveBeenCalled();
    expect(fakeWindow!.location.href).toBe('about:blank');
  });

  it('an authorization URL that is not http(s) is never navigated to', async () => {
    answer('POST', door('notion'), { status: 200, body: envelope({ connector: 'notion', organizationId: 'org_1', authorizationUrl: 'javascript:alert(1)', expiresAt: '' }) });
    renderPage();
    await screen.findByTestId('connection-row-notion');
    fireEvent.click(within(row('notion')).getByRole('button', { name: 'Connect' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('without an authorization URL to open');
    expect(fakeWindow!.location.href).toBe('about:blank');
    expect(fakeWindow!.close).toHaveBeenCalled();
  });
});

describe('disconnect', () => {
  it('is behind a confirmation; Cancel sends nothing, confirming sends DELETE and shows the answer', async () => {
    answer('DELETE', door('hubspot'), { status: 200, body: envelope(state('hubspot')) });
    renderPage();
    await screen.findByTestId('connection-row-hubspot');
    // The status read after the disconnect answers what the server now holds.
    answer('GET', door('hubspot'), { status: 200, body: envelope(state('hubspot')) });

    fireEvent.click(within(row('hubspot')).getByRole('button', { name: 'Disconnect' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Cancel' }));
    expect(sent('DELETE', door('hubspot'))).toHaveLength(0);

    fireEvent.click(within(row('hubspot')).getByRole('button', { name: 'Disconnect' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Disconnect' }));
    await waitFor(() => expect(within(row('hubspot')).getByText('Not connected')).toBeInTheDocument());
    expect(sent('DELETE', door('hubspot'))).toHaveLength(1);
    expect(screen.getByText('Disconnected hubspot.')).toBeInTheDocument();
  });

  it('a refused disconnect keeps the dialog open with the server\'s words', async () => {
    answer('DELETE', door('hubspot'), { status: 404, body: errorEnvelope('RESOURCE_NOT_FOUND', "Connector instance 'hubspot' is not connected for organization 'org_1', so there is nothing to revoke.") });
    renderPage();
    await screen.findByTestId('connection-row-hubspot');
    fireEvent.click(within(row('hubspot')).getByRole('button', { name: 'Disconnect' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Disconnect' }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('nothing to revoke');
  });
});

describe('an installer-supplied OAuth client', () => {
  const SECRET = 'dummy-installer-secret-NEVER-RENDERED';
  const installer = { name: 'docusign', label: 'DocuSign', provider: 'openapi', auth: { type: 'oauth2', grant: 'authorization_code', clientSource: 'installer' } };
  const begun = envelope({ connector: 'docusign', organizationId: 'org_1', authorizationUrl: AUTH_URL, expiresAt: new Date(Date.now() + 600_000).toISOString() });
  /** The server's derivation, deliberately on another origin than the page: the form shows it as answered. */
  const REDIRECT = 'https://public.acme.example/api/v1/automation/connectors/oauth/callback';
  const stored = {
    status: 'reconnect_required' as const,
    statusReason: 'the refresh token was refused',
    connectedAt: '2026-10-30T08:00:00.000Z',
    client: { source: 'installer' as const, clientId: 'installer-client-1', hasSecret: true },
    redirectUri: REDIRECT,
  };

  beforeEach(() => {
    answer('GET', META, { status: 200, body: { type: 'connector', items: [...declared, installer] } });
    answer('GET', door('docusign'), { status: 200, body: envelope(state('docusign', { redirectUri: REDIRECT })) });
  });

  const form = () => screen.getByTestId('connector-client-form');
  const secretInput = () => within(form()).getByLabelText('Client secret') as HTMLInputElement;
  const idInput = () => within(form()).getByLabelText('Client ID') as HTMLInputElement;

  it('Connect asks for the client before any window opens or anything is sent, and the begin carries it', async () => {
    renderPage();
    await screen.findByTestId('connection-row-docusign');
    fireEvent.click(within(row('docusign')).getByRole('button', { name: 'Connect' }));

    expect(await screen.findByTestId('connector-client-form')).toBeInTheDocument();
    expect(openSpy).not.toHaveBeenCalled();
    expect(sent('POST', door('docusign'))).toHaveLength(0);
    expect(idInput().value).toBe('');
    expect(secretInput().value).toBe('');
    expect(secretInput()).toHaveAttribute('type', 'password');
    expect(secretInput()).toHaveAttribute('autocomplete', 'new-password');
    expect(within(form()).getByRole('button', { name: 'Continue to sign-in' })).toBeDisabled();

    answer('POST', door('docusign'), { status: 200, body: begun });
    fireEvent.change(idInput(), { target: { value: ' installer-client-1 ' } });
    fireEvent.change(secretInput(), { target: { value: SECRET } });
    fireEvent.click(within(form()).getByRole('button', { name: 'Continue to sign-in' }));

    await waitFor(() => expect(fakeWindow!.location.href).toBe(AUTH_URL));
    expect(openSpy).toHaveBeenCalledTimes(1);
    expect(fakeWindow!.opener).toBeNull();
    const posts = sent('POST', door('docusign'));
    expect(posts).toHaveLength(1);
    expect(JSON.parse(posts[0].body as string)).toEqual({ clientId: 'installer-client-1', clientSecret: SECRET });
    await waitFor(() => expect(screen.queryByTestId('connector-client-form')).toBeNull());
    expect(document.body.innerHTML).not.toContain(SECRET);
  });

  it('a public client (no secret) sends only its id', async () => {
    answer('POST', door('docusign'), { status: 200, body: begun });
    renderPage();
    await screen.findByTestId('connection-row-docusign');
    fireEvent.click(within(row('docusign')).getByRole('button', { name: 'Connect' }));
    fireEvent.change(idInput(), { target: { value: 'public-client' } });
    fireEvent.click(within(form()).getByRole('button', { name: 'Continue to sign-in' }));
    await waitFor(() => expect(sent('POST', door('docusign'))).toHaveLength(1));
    expect(JSON.parse(sent('POST', door('docusign'))[0].body as string)).toEqual({ clientId: 'public-client' });
  });

  it('a refused begin keeps the form open with the server\'s words, and the secret is gone from it', async () => {
    const refusal = "Connector instance 'docusign': `clientId` must be the client id the vendor issued, a non-empty text of at most 512 characters. Nothing was connected.";
    answer('POST', door('docusign'), { status: 400, body: errorEnvelope('VALIDATION_ERROR', refusal) });
    renderPage();
    await screen.findByTestId('connection-row-docusign');
    fireEvent.click(within(row('docusign')).getByRole('button', { name: 'Connect' }));
    fireEvent.change(idInput(), { target: { value: 'installer-client-1' } });
    fireEvent.change(secretInput(), { target: { value: SECRET } });
    fireEvent.click(within(form()).getByRole('button', { name: 'Continue to sign-in' }));

    expect(await within(form()).findByRole('alert')).toHaveTextContent('Nothing was connected.');
    expect(fakeWindow!.close).toHaveBeenCalled();
    expect(idInput().value).toBe('installer-client-1');
    expect(secretInput().value).toBe('');
    expect(document.body.innerHTML).not.toContain(SECRET);
  });

  it('a reconnect keeps the stored client by default: no client fields, and the begin sends no body', async () => {
    answer('GET', door('docusign'), { status: 200, body: envelope(state('docusign', stored)) });
    answer('POST', door('docusign'), { status: 200, body: begun });
    renderPage();
    expect(await screen.findByTestId('connection-client-docusign')).toHaveTextContent('OAuth client installer-client-1, secret stored');

    fireEvent.click(within(row('docusign')).getByRole('button', { name: 'Reconnect' }));
    const kept = await screen.findByTestId('connector-client-stored');
    expect(kept).toHaveTextContent('Stored client: installer-client-1');
    expect(kept).toHaveTextContent('A client secret is stored with it.');
    expect(within(form()).queryByLabelText('Client ID')).toBeNull();
    expect(within(form()).queryByLabelText('Client secret')).toBeNull();
    expect(screen.getByTestId('connector-client-redirect-uri')).toHaveTextContent(REDIRECT);

    fireEvent.click(within(form()).getByRole('button', { name: 'Continue to sign-in' }));
    await waitFor(() => expect(fakeWindow!.location.href).toBe(AUTH_URL));
    const posts = sent('POST', door('docusign'));
    expect(posts).toHaveLength(1);
    expect(posts[0].body).toBeUndefined();
  });

  it('replacing the stored client shows the fields (id prefilled, secret empty) and sends the new client', async () => {
    answer('GET', door('docusign'), { status: 200, body: envelope(state('docusign', stored)) });
    answer('POST', door('docusign'), { status: 200, body: begun });
    renderPage();
    await screen.findByTestId('connection-client-docusign');
    fireEvent.click(within(row('docusign')).getByRole('button', { name: 'Reconnect' }));
    fireEvent.click(await within(form()).findByRole('button', { name: 'Replace the stored client' }));

    expect(idInput().value).toBe('installer-client-1');
    expect(secretInput().value).toBe('');
    fireEvent.change(idInput(), { target: { value: 'installer-client-2' } });
    fireEvent.change(secretInput(), { target: { value: SECRET } });
    fireEvent.click(within(form()).getByRole('button', { name: 'Continue to sign-in' }));
    await waitFor(() => expect(sent('POST', door('docusign'))).toHaveLength(1));
    expect(JSON.parse(sent('POST', door('docusign'))[0].body as string)).toEqual({ clientId: 'installer-client-2', clientSecret: SECRET });
    expect(document.body.innerHTML).not.toContain(SECRET);
  });

  it('shows the redirect URI exactly as the status read answered it, and Copy copies that value', async () => {
    const writeText = vi.fn(async () => {});
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } });
    renderPage();
    await screen.findByTestId('connection-row-docusign');
    fireEvent.click(within(row('docusign')).getByRole('button', { name: 'Connect' }));
    expect(await screen.findByTestId('connector-client-redirect-uri')).toHaveTextContent(REDIRECT);
    expect(screen.queryByTestId('connector-client-redirect-missing')).toBeNull();
    fireEvent.click(within(form()).getByRole('button', { name: 'Copy' }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(REDIRECT));
    expect(await within(form()).findByRole('button', { name: 'Copied' })).toBeInTheDocument();
  });

  it('a status read with no redirect URI says the deployment has none, and nothing is guessed', async () => {
    answer('GET', door('docusign'), { status: 200, body: envelope(state('docusign')) });
    renderPage();
    await screen.findByTestId('connection-row-docusign');
    fireEvent.click(within(row('docusign')).getByRole('button', { name: 'Connect' }));
    expect(await screen.findByTestId('connector-client-redirect-missing')).toHaveTextContent('has no redirect URI');
    expect(screen.queryByTestId('connector-client-redirect-uri')).toBeNull();
    expect(within(form()).queryByRole('button', { name: 'Copy' })).toBeNull();
    expect(form().textContent).not.toContain('/oauth/callback');
    expect(form().textContent).not.toContain(window.location.origin);
  });

  it('a disconnect re-reads the status, so the next Connect still shows the redirect URI', async () => {
    answer('GET', door('docusign'), { status: 200, body: envelope(state('docusign', stored)) });
    // The revoke answer carries the status alone, never the redirect URI.
    answer('DELETE', door('docusign'), { status: 200, body: envelope(state('docusign')) });
    renderPage();
    await screen.findByTestId('connection-client-docusign');
    answer('GET', door('docusign'), { status: 200, body: envelope(state('docusign', { redirectUri: REDIRECT })) });
    const readsBefore = sent('GET', door('docusign')).length;

    fireEvent.click(within(row('docusign')).getByRole('button', { name: 'Disconnect' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Disconnect' }));
    await waitFor(() => expect(within(row('docusign')).getByText('Not connected')).toBeInTheDocument());
    expect(sent('GET', door('docusign')).length).toBe(readsBefore + 1);

    fireEvent.click(within(row('docusign')).getByRole('button', { name: 'Connect' }));
    expect(await screen.findByTestId('connector-client-redirect-uri')).toHaveTextContent(REDIRECT);
    expect(screen.queryByTestId('connector-client-stored')).toBeNull();
    expect(idInput().value).toBe('');
  });

  it('Cancel sends nothing, and the next opening starts with an empty secret', async () => {
    renderPage();
    await screen.findByTestId('connection-row-docusign');
    fireEvent.click(within(row('docusign')).getByRole('button', { name: 'Connect' }));
    fireEvent.change(secretInput(), { target: { value: SECRET } });
    fireEvent.click(within(form()).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByTestId('connector-client-form')).toBeNull());
    fireEvent.click(within(row('docusign')).getByRole('button', { name: 'Connect' }));
    expect(secretInput().value).toBe('');
    expect(sent('POST', door('docusign'))).toHaveLength(0);
    expect(openSpy).not.toHaveBeenCalled();
  });

  it('no other instance shows the form: a declared or dynamically registered client connects at once, with no body', async () => {
    answer('POST', door('notion'), { status: 200, body: envelope({ connector: 'notion', organizationId: 'org_1', authorizationUrl: AUTH_URL, expiresAt: new Date(Date.now() + 600_000).toISOString() }) });
    renderPage();
    await screen.findByTestId('connection-row-notion');
    fireEvent.click(within(row('notion')).getByRole('button', { name: 'Connect' }));
    expect(openSpy).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('connector-client-form')).toBeNull();
    await waitFor(() => expect(sent('POST', door('notion'))).toHaveLength(1));
    expect(sent('POST', door('notion'))[0].body).toBeUndefined();

    fakeWindow!.closed = true;
    await waitFor(() => expect(within(row('hubspot')).getByRole('button', { name: 'Reconnect' })).toBeEnabled());
    fireEvent.click(within(row('hubspot')).getByRole('button', { name: 'Reconnect' }));
    expect(screen.queryByTestId('connector-client-form')).toBeNull();
    expect(screen.queryByTestId('connection-client-hubspot')).toBeNull();
  });
});

// The browser is in UTC, the zone the suite runs in; the workspace is in Shanghai.
describe('times in the workspace zone (objectstack#43098)', () => {
  it('the connect and token-renewal times; one that is not a time is shown as it came', async () => {
    answer('GET', door('hubspot'), {
      status: 200,
      body: envelope(state('hubspot', { status: 'connected', connectedAt: '2026-12-21T21:04:05.000Z', expiresAt: '2026-12-31T16:30:00.000Z' })),
    });
    answer('GET', door('notion'), { status: 200, body: envelope(state('notion', { status: 'connected', connectedAt: 'some day' })) });
    const page = (timezone: string | undefined) => (
      <LocalizationProvider value={{ locale: 'en-US', timezone }}>
        <MemoryRouter>
          <ConnectorConnectionsPage pollMs={10} />
        </MemoryRouter>
      </LocalizationProvider>
    );
    const view = render(page(undefined));
    await screen.findByTestId('connection-row-hubspot');
    expect(row('hubspot')).toHaveTextContent('Connected 12/21/2026, 9:04:05 PM');
    view.rerender(page('Asia/Shanghai'));
    expect(row('hubspot')).toHaveTextContent('Connected 12/22/2026, 5:04:05 AM');
    expect(row('hubspot')).toHaveTextContent('Access token renews by 1/1/2027, 12:30:00 AM');
    expect(row('notion')).toHaveTextContent('Connected some day');
  });
});
