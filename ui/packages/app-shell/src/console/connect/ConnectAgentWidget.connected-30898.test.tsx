// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Connect an AI Assistant says how many assistants and API keys are connected:
 * the Connected rail's count, and at phone width the jump bar on top
 * (objectstack#39906; the line under the example requests it replaces came
 * from objectstack#30898). Both read the records, never a click.
 *
 *  - §1 nothing connected (no authorized assistant, and only revoked or
 *    expired keys) counts zero;
 *  - §2 an authorized assistant counts one;
 *  - §3 a revoked or expired key is not a connection;
 *  - §4 a failed read is never read as "nothing connected": with the other
 *    read empty the jump bar stays away, and with the other read holding a
 *    connection it still counts that one;
 *  - §5 the count follows the page's own writes through the real controls:
 *    Revoke on the only assistant (and confirm, in the row) and Revoke on the
 *    only key both take it back to zero;
 *  - §6 the combining rule on its own (`combineConnectedReads`);
 *  - §7 one pair of reads per page, however many readers.
 *
 * `t` echoes the key with any interpolation values appended, as the sibling
 * suites do, so assertions read which string was asked for and with what.
 */

import '@testing-library/jest-dom/vitest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';

vi.mock('@object-ui/i18n', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useObjectTranslation: () => ({
    t: (key: string, opts?: Record<string, unknown>) => {
      const vals = opts ? Object.values(opts).filter((v) => typeof v === 'string' || typeof v === 'number') : [];
      return vals.length ? `«${key}|${vals.join('|')}»` : `«${key}»`;
    },
    language: 'en',
  }),
  // The moment as recorded, so the assertions read which timestamp was shown.
  formatDateTime: (value: string) => `at:${value}`,
  formatDate: (value: string) => `on:${value}`,
}));

let adapter: unknown = null;
vi.mock('@object-ui/react', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAdapter: () => adapter,
}));

let authUser: { id: string } | null = { id: 'user_me' };
vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAuth: () => ({
    user: authUser,
    activeOrganization: { id: 'org_here', name: 'Here Inc' },
    organizations: [{ id: 'org_here', name: 'Here Inc' }],
  }),
}));

import { notifyDataChanged } from '@object-ui/react';
import { ConnectAgent } from './ConnectAgentWidget';
import { combineConnectedReads, useConnectedAccess, type ConnectedEntry } from './connectedAccess';

type Row = Record<string, unknown>;
type Client = {
  id: string;
  clientId: string;
  name: string | null;
  scopes: string[];
  organizationId: string | null;
  authorizedAt: string | null;
  lastUsedAt: string | null;
};

const FAR_FUTURE = '2999-01-01T00:00:00.000Z';
const DESKTOP: Client = {
  id: 'consent_desktop',
  clientId: 'client_desktop',
  name: 'Claude Desktop',
  scopes: ['data:read'],
  organizationId: 'org_here',
  authorizedAt: '2026-11-05T09:00:00.000Z',
  lastUsedAt: '2026-11-06T21:00:00.000Z',
};
const CURSOR: Client = {
  id: 'consent_cursor',
  clientId: 'client_cursor',
  name: 'Cursor',
  scopes: ['data:read'],
  organizationId: 'org_here',
  authorizedAt: '2026-11-06T10:00:00.000Z',
  lastUsedAt: null,
};
const DEAD_KEYS: Row[] = [
  { id: 'k_revoked', name: 'old key', prefix: 'osk_a', created_at: '2026-10-01T10:00:00.000Z', last_used_at: '2026-11-07T08:00:00.000Z', expires_at: FAR_FUTURE, revoked: true },
  { id: 'k_expired', name: 'stale key', prefix: 'osk_b', created_at: '2026-01-01T10:00:00.000Z', last_used_at: '2026-01-15T08:00:00.000Z', expires_at: '2026-02-01T00:00:00.000Z', revoked: false },
];
const LIVE_KEY: Row = {
  id: 'k_live',
  name: 'doubao key',
  prefix: 'osk_c',
  created_at: '2026-11-01T10:00:00.000Z',
  last_used_at: '2026-11-07T08:30:12.000Z',
  expires_at: null,
  revoked: false,
};

let granted: Client[];
let keyRows: Row[];
let listMock: ReturnType<typeof vi.fn>;
let findMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  window.localStorage.clear();
  authUser = { id: 'user_me' };
  granted = [];
  keyRows = DEAD_KEYS.map((r) => ({ ...r }));
  listMock = vi.fn(async () => ({ clients: [...granted], truncated: false }));
  findMock = vi.fn(async () => ({ data: keyRows.map((r) => ({ ...r })) }));
  adapter = {
    getClient: () => ({
      oauth: {
        authorizedClients: {
          list: listMock,
          withdraw: vi.fn(async (id: string) => {
            granted = granted.filter((c) => c.id !== id);
            return { id };
          }),
        },
      },
    }),
    find: findMock,
    update: vi.fn(async (resource: string, id: string, patch: Row) => {
      keyRows = keyRows.map((r) => (r.id === id ? { ...r, ...patch } : r));
      // What the console's mutation bridge does for every adapter write.
      notifyDataChanged({ objectName: resource, recordId: id });
      return keyRows.find((r) => r.id === id);
    }),
  };
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      if (String(input).includes('/api/v1/discovery')) {
        return new Response(JSON.stringify({ data: { routes: { mcp: '/api/v1/mcp' } } }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      return new Response('{}', { status: 404 });
    }),
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

/** Renders the page and waits until both reads behind the count have answered. */
async function renderPage() {
  render(<ConnectAgent />);
  await screen.findByRole('radiogroup', { name: '«connectAgent.client.title»' });
  await waitFor(() => {
    expect(listMock).toHaveBeenCalled();
    expect(findMock).toHaveBeenCalled();
  });
}

const jump = () => screen.queryByTestId('connected-jump');

describe('§1 nothing connected', () => {
  it('counts zero in the jump bar and the rail', async () => {
    await renderPage();
    await waitFor(() => expect(jump()).toHaveTextContent('«connectAgent.access.title»0·«connectAgent.jump»'));
    expect(await screen.findByTestId('connected-count')).toHaveTextContent('0');
  });

  it('reads only the signed-in person\'s keys', async () => {
    await renderPage();
    expect(findMock).toHaveBeenCalledWith(
      'sys_api_key',
      expect.objectContaining({ $filter: { user_id: 'user_me' } }),
    );
  });
});

describe('§2 an authorized assistant', () => {
  it('counts one, and the rail lists it', async () => {
    granted = [DESKTOP];
    await renderPage();
    await waitFor(() => expect(jump()).toHaveTextContent('«connectAgent.access.title»1·«connectAgent.jump»'));
    expect(await screen.findByTestId('connected-count')).toHaveTextContent('1');
    expect(screen.getAllByTestId('authorized-assistant')).toHaveLength(1);
  });
});

describe('§3 revoked and expired keys', () => {
  it('are not connections: two assistants and one live key count three', async () => {
    granted = [DESKTOP, CURSOR];
    keyRows = [...DEAD_KEYS, LIVE_KEY].map((r) => ({ ...r }));
    await renderPage();
    await waitFor(() => expect(jump()).toHaveTextContent('«connectAgent.access.title»3·«connectAgent.jump»'));
    expect(await screen.findByTestId('connected-count')).toHaveTextContent('3');
    expect(screen.queryByText('old key')).toBeNull();
  });
});

describe('§4 a failed read', () => {
  it('with nothing found elsewhere keeps the jump bar away', async () => {
    listMock.mockRejectedValue(new Error('authorization store could not be read'));
    await renderPage();
    await screen.findByText(/connectAgent\.access\.loadFailed/);
    expect(jump()).toBeNull();
  });

  it('with a connection found by the other read still counts it', async () => {
    keyRows = [{ ...LIVE_KEY }];
    findMock.mockResolvedValue({ data: keyRows });
    listMock.mockRejectedValue(new Error('authorization store could not be read'));
    await renderPage();
    await waitFor(() => expect(jump()).toHaveTextContent('«connectAgent.access.title»1·«connectAgent.jump»'));
  });
});

describe('§5 the count follows the page\'s own Revoke', () => {
  it('revoking the only assistant takes it back to zero', async () => {
    granted = [DESKTOP];
    await renderPage();
    await waitFor(() => expect(jump()).toHaveTextContent('«connectAgent.access.title»1·«connectAgent.jump»'));
    const row = (await screen.findAllByTestId('authorized-assistant'))[0];
    fireEvent.click(within(row).getByText('«connectAgent.access.revoke»'));
    const asking = screen.getAllByTestId('authorized-assistant')[0];
    fireEvent.click(within(asking).getByRole('button', { name: '«connectAgent.access.revoke»' }));
    await waitFor(() => expect(jump()).toHaveTextContent('«connectAgent.access.title»0·«connectAgent.jump»'));
    await waitFor(() => expect(screen.getByTestId('connected-count')).toHaveTextContent('0'));
  });

  it('revoking the only key takes it back to zero', async () => {
    keyRows = [{ ...LIVE_KEY }];
    await renderPage();
    await waitFor(() => expect(jump()).toHaveTextContent('«connectAgent.access.title»1·«connectAgent.jump»'));
    const row = (await screen.findAllByTestId('api-key-row'))[0];
    fireEvent.click(within(row).getByText('«connectAgent.access.revoke»'));
    const asking = screen.getAllByTestId('api-key-row')[0];
    fireEvent.click(within(asking).getByRole('button', { name: '«connectAgent.access.revoke»' }));
    await waitFor(() => expect(jump()).toHaveTextContent('«connectAgent.access.title»0·«connectAgent.jump»'));
  });
});

describe('§6 combineConnectedReads', () => {
  const entry = (over: Partial<ConnectedEntry>): ConnectedEntry => ({
    kind: 'assistant',
    id: 'e',
    name: 'E',
    lastUsedAt: null,
    lastUsedPrecision: 'hour',
    since: null,
    ...over,
  });

  it('is loading while either read is out and nothing is found', () => {
    expect(combineConnectedReads({ state: 'loading' }, { state: 'ready', value: [] })).toEqual({ state: 'loading' });
  });

  it('is unknown when a read failed and the other found nothing', () => {
    expect(combineConnectedReads({ state: 'failed' }, { state: 'ready', value: [] })).toEqual({ state: 'unknown' });
    expect(combineConnectedReads({ state: 'ready', value: [] }, { state: 'failed' })).toEqual({ state: 'unknown' });
  });

  it('is not connected only when both reads answered empty', () => {
    expect(combineConnectedReads({ state: 'ready', value: [] }, { state: 'ready', value: [] })).toEqual({
      state: 'ready',
      connected: false,
      entries: [],
    });
  });

  it('orders by last call, then by newest grant, calls before none', () => {
    const a = entry({ id: 'a', lastUsedAt: null, since: '2026-11-07T00:00:00.000Z' });
    const b = entry({ id: 'b', lastUsedAt: '2026-11-01T00:00:00.000Z' });
    const c = entry({ id: 'c', lastUsedAt: null, since: '2026-11-01T00:00:00.000Z' });
    const d = entry({ id: 'd', kind: 'apiKey', lastUsedAt: '2026-11-03T00:00:00.000Z', lastUsedPrecision: 'moment' });
    const result = combineConnectedReads({ state: 'ready', value: [a, b, c] }, { state: 'ready', value: [d] });
    expect(result.state === 'ready' && result.entries.map((e) => e.id)).toEqual(['d', 'b', 'a', 'c']);
  });
});

/**
 * objectstack#28085 — Home mounts more than one reader of this answer (the
 * Connect an AI Assistant card and the administrator's checklist), and they
 * mount at different moments of one load. Every reader mounted at the same
 * time shares one pair of reads; a page mounted after the last reader left
 * reads afresh.
 */
describe('§7 one pair of reads per page, however many readers', () => {
  function Reader({ id }: { id: string }) {
    const access = useConnectedAccess();
    return <div data-testid={id}>{access.state === 'ready' ? String(access.connected) : access.state}</div>;
  }

  it('two readers mounted together send each request once', async () => {
    granted = [DESKTOP];
    render(<><Reader id="a" /><Reader id="b" /></>);
    await waitFor(() => expect(screen.getByTestId('a')).toHaveTextContent('true'));
    expect(screen.getByTestId('b')).toHaveTextContent('true');
    expect(listMock).toHaveBeenCalledTimes(1);
    expect(findMock).toHaveBeenCalledTimes(1);
  });

  it('a reader mounting after the answer landed joins it instead of asking again', async () => {
    granted = [DESKTOP];
    const { rerender } = render(<Reader id="a" />);
    await waitFor(() => expect(screen.getByTestId('a')).toHaveTextContent('true'));
    rerender(<><Reader id="a" /><Reader id="late" /></>);
    expect(screen.getByTestId('late')).toHaveTextContent('true');
    expect(listMock).toHaveBeenCalledTimes(1);
    expect(findMock).toHaveBeenCalledTimes(1);
  });

  it('a change to either record re-reads it once for every reader', async () => {
    render(<><Reader id="a" /><Reader id="b" /></>);
    await waitFor(() => expect(screen.getByTestId('a')).toHaveTextContent('false'));
    keyRows = [{ ...LIVE_KEY }];
    act(() => notifyDataChanged({ objectName: 'sys_api_key' }));
    await waitFor(() => expect(screen.getByTestId('b')).toHaveTextContent('true'));
    expect(screen.getByTestId('a')).toHaveTextContent('true');
    expect(findMock).toHaveBeenCalledTimes(2);
    expect(listMock).toHaveBeenCalledTimes(1);
  });

  it('a page mounted after every reader left reads afresh', async () => {
    const first = render(<Reader id="a" />);
    await waitFor(() => expect(screen.getByTestId('a')).toHaveTextContent('false'));
    first.unmount();
    granted = [DESKTOP];
    render(<Reader id="again" />);
    await waitFor(() => expect(screen.getByTestId('again')).toHaveTextContent('true'));
    expect(listMock).toHaveBeenCalledTimes(2);
    expect(findMock).toHaveBeenCalledTimes(2);
  });
});
