// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#44285 — the console's own metadata clients go through the data
 * adapter, so a read met by a system that is still starting waits as every
 * other read does, and a page whose first load ran out of that wait loads
 * again after a successful Retry.
 *
 * Real subjects: `MetadataProvider`, `useMetadataClient`, the factory with its
 * authenticated fetch, `MetadataClient` and `ObjectStackAdapter`. The network
 * is a fake `fetch`; time is fake where a wait is measured.
 */

import '@testing-library/jest-dom/vitest';
// The source loads these lazily; pay that load during collection (`check:test-source-alias`).
import '@objectstack/metadata-core';
import '@objectstack/formula/formula-return';
import '@objectstack/formula/eval-permissions';
import '@objectstack/lint';
import * as React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useNavigate } from 'react-router-dom';
import { ObjectStackAdapter, type MetadataClient } from '@object-ui/data-objectstack';
import { ActiveOrganizationStorage, TokenStorage } from '@object-ui/auth';
import { emitMetadataRefresh } from '../../assistant/assistantBus';
import { MetadataProvider } from '../../providers/MetadataProvider';
import { usePackageCustomizations } from '../studio-design/CustomizationMark';
import { MetadataAreaHostContext, type MetadataAreaHost } from './metadataAreaHost';
import { createConsoleMetadataClient, sendMetadataThrough } from './metadataClientFactory';
import { MetadataResourceEditPage } from './ResourceEditPage';
import { MetadataResourceListPage } from './ResourceListPage';
import { useMetadataClient } from './useMetadata';
import { useMetadataRefreshNonce } from '../studio-design/useMetadataRefreshNonce';

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const starting = (seconds = 5) =>
  json({ error: 'The environment is starting', code: 'SERVICE_UNAVAILABLE', retryable: true, retryAfterSeconds: seconds }, 503);
const NAMED_SCHEMA = {
  type: 'object',
  required: ['name'],
  properties: { name: { type: 'string' }, label: { type: 'string' } },
};
const TYPES = {
  types: ['dashboard'],
  entries: [{ type: 'dashboard', label: 'Dashboard', domain: 'ui', allowEnvironmentOverlay: true, allowRuntimeCreate: true, schema: NAMED_SCHEMA }],
};

const PKG = 'com.acme.crm';
const AREA: MetadataAreaHost = { packageId: PKG, readOnly: false, basePath: `/studio/${PKG}/metadata` };

interface Sent {
  url: string;
  init: RequestInit;
}
/** What the server saw, and how it answers now. */
const server = { sent: [] as Sent[], answer: (_path: string): Response => json({ items: [] }) };
/** A system that is up: the type registry, one dashboard, nothing else. */
const up = (path: string) => {
  if (path === '/api/v1/meta') return json(TYPES);
  if (path === '/api/v1/meta/dashboard') return json({ items: [{ name: 'pipeline', label: 'Pipeline board', _packageId: PKG }] });
  const layers = /^\/api\/v1\/meta\/dashboard\/([^/]+)\/layers$/.exec(path);
  if (layers) {
    const item = { name: layers[1], label: `${layers[1][0].toUpperCase()}${layers[1].slice(1)} board` };
    return json({ type: 'dashboard', name: item.name, code: item, effective: item, draft: null });
  }
  if (path === `/api/v1/packages/${PKG}/customizations`) {
    const counts = { overrides: 0, extensions: 0, arrangements: 0, switchedOff: 0, contributions: 0 };
    return json({ success: true, data: { packageId: PKG, overrides: [], extensions: [], arrangements: [], switchedOff: [], contributions: [], counts } });
  }
  return /^\/api\/v1\/meta\/[^/]+\/[^/]+/.test(path) ? json({ error: { code: 'NOT_FOUND', message: 'absent' } }, 404) : json({ items: [] });
};
const pathsSent = () => server.sent.map((s) => new URL(s.url, 'http://console.test').pathname);

let seq = 0;
async function connectedAdapter(options: { autoReconnect?: boolean } = {}): Promise<ObjectStackAdapter> {
  const adapter = new ObjectStackAdapter({
    baseUrl: `http://starting-44285-${(seq += 1)}.test`,
    fetch: async () => json({ success: true, data: {} }),
    ...options,
  });
  await adapter.connect();
  return adapter;
}

beforeEach(() => {
  server.sent = [];
  server.answer = up;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
      server.sent.push({ url: String(input), init });
      return server.answer(new URL(String(input), 'http://console.test').pathname);
    }),
  );
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  TokenStorage.clear();
  ActiveOrganizationStorage.clear();
  window.history.replaceState(null, '', '/');
});

describe('a console metadata read goes through the current adapter (objectstack#44285)', () => {
  it('waits for a starting system, and each try carries the console headers once', async () => {
    TokenStorage.set('tok-1');
    ActiveOrganizationStorage.set('org-1');
    document.documentElement.lang = 'zh-CN';
    const adapter = await connectedAdapter();
    vi.useFakeTimers();
    const undo = sendMetadataThrough(adapter);
    const states: string[] = [];
    adapter.onConnectionStateChange((e) => states.push(e.state));
    let tries = 0;
    server.answer = () => ((tries += 1) < 3 ? starting(5) : json(TYPES));

    const read = createConsoleMetadataClient().listTypes();
    await vi.advanceTimersByTimeAsync(4_999);
    expect(server.sent).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(5_001);
    expect(await read).toEqual(TYPES.entries);

    expect(server.sent).toHaveLength(3);
    for (const { url, init } of server.sent) {
      expect(url).toBe('/api/v1/meta');
      expect(init.cache).toBe('no-cache');
      expect(Object.fromEntries([...new Headers(init.headers).entries()].map(([k, v]) => [k.toLowerCase(), v]))).toEqual({
        accept: 'application/json',
        authorization: 'Bearer tok-1',
        'x-tenant-id': 'org-1',
        'accept-language': 'zh-CN',
      });
    }
    expect(states).toEqual(['waking', 'connected']);
    undo();
    document.documentElement.lang = '';
  });

  it('a save met by the same answer is refused at once and sent once', async () => {
    const undo = sendMetadataThrough(await connectedAdapter());
    server.answer = () => starting(5);
    await expect(createConsoleMetadataClient().save('dashboard', 'pipeline', {})).rejects.toMatchObject({ status: 503 });
    expect(server.sent).toHaveLength(1);
    undo();
  });

  it('with no adapter, or a data source that cannot send for others, it sends plainly', async () => {
    server.answer = () => starting(5);
    await expect(createConsoleMetadataClient().listTypes()).rejects.toMatchObject({ status: 503 });
    const undo = sendMetadataThrough({ find: () => undefined });
    await expect(createConsoleMetadataClient().listTypes()).rejects.toMatchObject({ status: 503 });
    expect(server.sent).toHaveLength(2);
    undo();
  });

  it('two clients share one read across the wait, and one client follows an adapter swap', async () => {
    const [first, second] = [await connectedAdapter(), await connectedAdapter()];
    const through = { first: vi.spyOn(first, 'sendRequest'), second: vi.spyOn(second, 'sendRequest') };
    const undoFirst = sendMetadataThrough(first);
    const client = createConsoleMetadataClient();
    vi.useFakeTimers();
    let tries = 0;
    server.answer = (path) => ((tries += 1) < 2 ? starting(5) : up(path));
    const both = Promise.all([client.list('dashboard'), createConsoleMetadataClient().list('dashboard')]);
    await vi.advanceTimersByTimeAsync(4_999);
    expect(server.sent).toHaveLength(1);
    // Asked while the first two wait: the same read.
    const late = createConsoleMetadataClient().list('dashboard');
    await vi.advanceTimersByTimeAsync(1);
    expect(await both).toEqual([await late, await late]);
    expect(server.sent).toHaveLength(2);
    vi.useRealTimers();

    const undoSecond = sendMetadataThrough(second);
    undoFirst(); // the old provider's cleanup leaves the new adapter in place
    await client.list('dashboard');
    expect([through.first.mock.calls.length, through.second.mock.calls.length]).toEqual([1, 1]);
    undoSecond();
    await client.list('dashboard');
    expect([through.first.mock.calls.length, through.second.mock.calls.length]).toEqual([1, 1]);
    expect(server.sent).toHaveLength(4);
  });

  it('MetadataProvider hands over its adapter before the first read below it, and takes it back', async () => {
    const adapter = await connectedAdapter();
    const send = vi.spyOn(adapter, 'sendRequest');
    const metadataSends = () => send.mock.calls.filter(([, input]) => String(input) === '/api/v1/meta').length;
    function ReadsOnMount() {
      React.useEffect(() => {
        void createConsoleMetadataClient().listTypes();
      }, []);
      return null;
    }
    const view = render(
      <MetadataProvider adapter={adapter}>
        <ReadsOnMount />
      </MetadataProvider>,
    );
    await waitFor(() => expect(metadataSends()).toBe(1));
    view.unmount();
    await createConsoleMetadataClient().listTypes();
    expect(metadataSends()).toBe(1);
  });
});

describe('a page whose first load met a system that never started (objectstack#44285)', () => {
  // As a Studio package's area mounts them.
  const inRouter = (page: React.ReactElement) =>
    render(
      <MemoryRouter>
        <MetadataAreaHostContext.Provider value={AREA}>{page}</MetadataAreaHostContext.Provider>
      </MemoryRouter>,
    );
  const pulse = () => act(async () => emitMetadataRefresh());

  it('the item page loads its item after the pulse', async () => {
    server.answer = () => starting(60);
    inRouter(<MetadataResourceEditPage type="dashboard" name="pipeline" />);
    await waitFor(() => expect(screen.getAllByText(/The environment is starting/).length).toBeGreaterThan(0));
    server.answer = up;
    await pulse();
    await waitFor(() => expect(screen.queryByText(/The environment is starting/)).toBeNull());
    expect(pathsSent().filter((p) => p.endsWith('/pipeline/layers')).length).toBeGreaterThanOrEqual(2);
  });

  it('the list page lists its items after the pulse', async () => {
    server.answer = () => starting(60);
    inRouter(<MetadataResourceListPage type="dashboard" />);
    await waitFor(() => expect(screen.getAllByText(/The environment is starting/).length).toBeGreaterThan(0));
    expect(await screen.findByText(/read customizations/)).toBeInTheDocument();
    server.answer = up;
    await pulse();
    expect(await screen.findByText('Pipeline board')).toBeInTheDocument();
    expect(screen.queryByText(/The environment is starting/)).toBeNull();
    await waitFor(() => expect(screen.queryByText(/read customizations/)).toBeNull());
  });

  it('a failed read of the customizations is asked once per pulse, also where the caller follows the pulse itself', async () => {
    server.answer = () => starting(60);
    const failed = vi.fn();
    function Follows() {
      const read = usePackageCustomizations(PKG, useMetadataRefreshNonce());
      if (read.status === 'failed') failed();
      return null;
    }
    render(<Follows />);
    const asked = () => pathsSent().filter((p) => p.endsWith('/customizations')).length;
    await waitFor(() => expect(failed).toHaveBeenCalled());
    const before = asked();
    await pulse();
    // eslint-disable-next-line object-ui/no-fixed-sleep-in-test -- proves that no second ask follows
    await act(async () => { await new Promise((r) => setTimeout(r, 50)); });
    expect(asked()).toBe(before + 1);
  });

  it('text typed in a create form survives it', async () => {
    window.history.replaceState(null, '', `/?package=${PKG}`);
    server.answer = () => starting(60);
    inRouter(<MetadataResourceEditPage type="position" name="" createMode />);
    const box = (await screen.findAllByRole('textbox'))[0] as HTMLInputElement;
    fireEvent.change(box, { target: { value: 'Regional lead' } });
    const readsBefore = server.sent.length;
    server.answer = up;
    await pulse();
    await waitFor(() => expect(server.sent.length).toBeGreaterThan(readsBefore));
    // eslint-disable-next-line object-ui/no-fixed-sleep-in-test -- proves that no late answer replaces the text
    await act(async () => { await new Promise((r) => setTimeout(r, 50)); });
    expect((screen.getAllByRole('textbox')[0] as HTMLInputElement).value).toBe('Regional lead');
  });

  it('a client that was answered once is kept, and so is one refused for another reason', async () => {
    const seen: MetadataClient[] = [];
    function Probe() {
      seen.push(useMetadataClient());
      return null;
    }
    render(<Probe />);
    const last = () => seen[seen.length - 1];
    const original = last();
    server.answer = () => json({ error: 'x', code: 'PERMISSION_DENIED' }, 403);
    await original.listTypes().catch(() => {});
    await pulse();
    expect(last()).toBe(original);

    server.answer = up;
    await original.list('dashboard');
    server.answer = () => starting(60);
    await act(async () => void (await original.listTypes().catch(() => {})));
    await pulse();
    expect(last()).toBe(original);
  });
});

/**
 * The tab was open before the pause: the client was answered once and is kept,
 * and the page stays mounted from one address to the next, so it reads again
 * by itself once its current load has failed.
 */
describe('a page that was open before the system went to sleep (objectstack#44285)', () => {
  let go: (to: string) => void = () => undefined;
  function Address() {
    go = useNavigate();
    return null;
  }
  const open = (at: string) =>
    render(
      <MemoryRouter initialEntries={[at]}>
        <Address />
        <MetadataAreaHostContext.Provider value={AREA}>
          <Routes>
            <Route path="/:type" element={<MetadataResourceListPage />} />
            <Route path="/:type/:name" element={<MetadataResourceEditPage />} />
          </Routes>
        </MetadataAreaHostContext.Provider>
      </MemoryRouter>,
    );
  const layersOf = (name: string) => pathsSent().filter((p) => p.endsWith(`/${name}/layers`)).length;
  const failed = () => waitFor(() => expect(screen.getAllByText(/The environment is starting/).length).toBeGreaterThan(0));
  const pulse = () => act(async () => emitMetadataRefresh());

  it('one type to the next: the next list is read after the pulse, once per pulse', async () => {
    open('/dashboard');
    expect(await screen.findByText('Pipeline board')).toBeInTheDocument();
    server.answer = () => starting(60);
    await act(async () => go('/report'));
    await failed();

    server.answer = (path) =>
      path === '/api/v1/meta/report' ? json({ items: [{ name: 'sales', label: 'Sales report', _packageId: PKG }] }) : up(path);
    const lists = () => pathsSent().filter((p) => p === '/api/v1/meta/report').length;
    const reads = lists();
    await pulse();
    expect(await screen.findByText('Sales report')).toBeInTheDocument();
    expect(screen.queryByText(/The environment is starting/)).toBeNull();
    const after = lists();
    expect(after).toBeGreaterThan(reads);

    // The next pulse reads the answered list again, once (objectstack#45027).
    await pulse();
    // eslint-disable-next-line object-ui/no-fixed-sleep-in-test -- proves that no second read follows
    await act(async () => { await new Promise((r) => setTimeout(r, 50)); });
    expect(lists()).toBe(after + 1);
    expect(screen.getByText('Sales report')).toBeInTheDocument();
  });

  it('one item to the next: the next one is read after the pulse, once, and the first never stands in for it', async () => {
    open('/dashboard/pipeline');
    expect((await screen.findAllByText('Pipeline board')).length).toBeGreaterThan(0);
    server.answer = () => starting(60);
    await act(async () => go('/dashboard/forecast'));
    await failed();
    expect(screen.queryByText('Pipeline board')).toBeNull();
    expect(screen.queryByDisplayValue('Pipeline board')).toBeNull();

    server.answer = up;
    const reads = layersOf('forecast');
    await pulse();
    expect((await screen.findAllByText('Forecast board')).length).toBeGreaterThan(0);
    expect(screen.queryByText(/The environment is starting/)).toBeNull();
    expect(layersOf('forecast')).toBe(reads + 1);

    // A page whose load was answered does not load again on the next pulse: it
    // asks once whether the published item moved (objectstack#48074).
    await pulse();
    // eslint-disable-next-line object-ui/no-fixed-sleep-in-test -- proves that no late read follows
    await act(async () => { await new Promise((r) => setTimeout(r, 50)); });
    expect(layersOf('forecast')).toBe(reads + 2);
  });
});
