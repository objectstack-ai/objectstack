// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#43260 — Studio's menu reads a base's `.custom` pair only when the
 * package list names it.
 *
 * Measured before the fix: opening Studio for a base nobody had customized sent
 * `GET /meta/diagnostics?severity=error&package=BASE.custom`, a sweep of a
 * package that is not installed, which the server answered `400` after walking
 * every metadata type. The browser logged the failed request on every open.
 *
 * Pinned here, over the real hook, the real package-list reader and the real
 * sweep reader (only the client, the type entries and `fetch` are doubled):
 *  1. no listed pair ⇒ the pair is never asked about, and the base's counts stand;
 *  2. a listed pair ⇒ it is swept and its additions are counted (CONTROL);
 *  3. while the list is loading ⇒ nothing is asked on a guess, and the menu's
 *     own data is not held back; a list that cannot be read asks nothing either;
 *  4. a pair made after the menu mounted is read on the pulse that announces it:
 *     `objectui:packages-changed`, and the metadata refresh;
 *  5. on the pair's own menu the overrides its sweep counts, which its lists do
 *     not show, are taken off its counts (objectstack#42846); where they cannot
 *     be read the sweep's counts stand.
 */

import '@testing-library/jest-dom/vitest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';

const PKG = 'com.acme.crm';
const PAIR = 'com.acme.crm.custom';

const doubles = vi.hoisted(() => {
  const stats: Record<string, Record<string, { count: number; locked: number; packages: string[] }>> = {
    'com.acme.crm': { object: { count: 3, locked: 0, packages: ['com.acme.crm'] } },
    'com.acme.crm.custom': { object: { count: 2, locked: 0, packages: ['com.acme.crm.custom'] } },
  };
  const swept: string[] = [];
  /** Whether the pair is installed: the sweep refuses it while it is not, as the server does. */
  const server = { pair: false };
  const client = {
    diagnostics: async ({ packageId }: { packageId: string }) => {
      swept.push(packageId);
      if (packageId === 'com.acme.crm.custom' && !server.pair) {
        throw Object.assign(new Error(`'${packageId}' is not an installed package`), { status: 400, code: 'INVALID_REQUEST' });
      }
      return { entries: [], total: 0, scannedTypes: 1, scannedItems: 1, stats: stats[packageId] };
    },
  };
  return { client, swept, server };
});

vi.mock('../metadata-admin/useMetadata', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useMetadataClient: () => doubles.client,
  useMetadataTypes: () => ({ loading: false, error: null, entries: [{ type: 'object', domain: 'data' }] }),
}));

import { emitMetadataRefresh } from '../../assistant/assistantBus';
import { useStudioMenuTypes } from './studioMenuData';

/** Whether the package list can be read. */
let listReadable: boolean;
/** Holds the package list's answer back until it resolves. */
let listGate: Promise<void> | null;
let requests: string[];
/** What the base's customizations hold as overrides, and whether they can be read. */
let overrides: Array<{ type: string; name: string }>;
let customizationsReadable: boolean;

const answer = (status: number, body: unknown) => ({
  ok: status < 400,
  status,
  headers: new Headers(),
  json: async () => body,
});

beforeEach(() => {
  doubles.swept.length = 0;
  requests = [];
  listReadable = true;
  overrides = [];
  customizationsReadable = true;
  doubles.server.pair = false;
  listGate = null;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string) => {
      const url = String(input);
      requests.push(url);
      if (url.endsWith('/api/v1/packages/summary')) {
        if (listGate) await listGate;
        const ids = doubles.server.pair ? [PKG, PAIR] : [PKG];
        return listReadable
          ? answer(200, { data: ids.map((id) => ({ manifest: { id, name: id }, writable: id === PAIR })) })
          : answer(503, { error: { code: 'SERVICE_UNAVAILABLE', message: 'down' } });
      }
      if (url.endsWith(`/api/v1/packages/${PKG}/customizations`)) {
        if (!customizationsReadable) return answer(503, { error: { code: 'SERVICE_UNAVAILABLE', message: 'down' } });
        return answer(200, {
          success: true,
          data: {
            packageId: PKG,
            overrides,
            extensions: [],
            arrangements: [],
            switchedOff: [],
            contributions: [],
            counts: { overrides: overrides.length, extensions: 0, arrangements: 0, switchedOff: 0, contributions: 0 },
          },
        });
      }
      throw new Error(`unexpected request: ${url}`);
    }),
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function Probe({ packageId = PKG }: { packageId?: string }) {
  const { counts, settled } = useStudioMenuTypes(packageId);
  return <output data-testid="menu">{`${settled ? 'settled' : 'reading'}:${counts.object ?? '-'}`}</output>;
}

const menu = () => screen.getByTestId('menu').textContent;
const listReads = () => requests.filter((url) => url.endsWith('/api/v1/packages/summary')).length;
/** Lets every answer already on its way land. */
const settle = () => act(async () => void (await new Promise((resolve) => setTimeout(resolve, 20))));

describe('the Studio menu and the `.custom` pair (objectstack#43260)', () => {
  it('a base with no listed pair: the pair is never asked about, and the base counts stand', async () => {
    render(<Probe />);
    await waitFor(() => expect(menu()).toBe('settled:3'));
    await settle();
    expect(listReads()).toBe(1);
    expect(doubles.swept).toEqual([PKG]);
    expect(requests.filter((url) => url.includes('/customizations'))).toEqual([]);
    expect(menu()).toBe('settled:3');
  });

  it('CONTROL: a listed pair is swept, and what it adds is counted', async () => {
    doubles.server.pair = true;
    render(<Probe />);
    await waitFor(() => expect(menu()).toBe('settled:5'));
    expect(doubles.swept).toEqual([PKG, PAIR]);
  });

  it('while the list is loading nothing is asked on a guess, and the menu is not held back', async () => {
    doubles.server.pair = true;
    let open = () => {};
    listGate = new Promise<void>((resolve) => {
      open = resolve;
    });
    render(<Probe />);
    await waitFor(() => expect(menu()).toBe('settled:3'));
    await settle();
    expect(doubles.swept).toEqual([PKG]);
    await act(async () => open());
    await waitFor(() => expect(menu()).toBe('settled:5'));
  });

  it('a list that cannot be read asks nothing of the pair: the base counts stand', async () => {
    doubles.server.pair = true;
    listReadable = false;
    render(<Probe />);
    await waitFor(() => expect(menu()).toBe('settled:3'));
    await settle();
    expect(listReads()).toBe(1);
    expect(doubles.swept).toEqual([PKG]);
  });

  it.each([
    ['objectui:packages-changed', () => window.dispatchEvent(new CustomEvent('objectui:packages-changed'))],
    ['the metadata refresh', () => emitMetadataRefresh()],
  ])('a pair made after the menu mounted is read on %s', async (_pulse, announce) => {
    render(<Probe />);
    await waitFor(() => expect(menu()).toBe('settled:3'));
    await settle();
    expect(doubles.swept).not.toContain(PAIR);
    doubles.server.pair = true;
    await act(async () => {
      announce();
    });
    await waitFor(() => expect(menu()).toBe('settled:5'));
    expect(doubles.swept).toContain(PAIR);
  });

  it("on the pair's own menu an override, on none of its lists, is not counted (objectstack#42846)", async () => {
    doubles.server.pair = true;
    overrides = [{ type: 'object', name: 'account' }];
    render(<Probe packageId={PAIR} />);
    await waitFor(() => expect(menu()).toBe('settled:1'));
    expect(doubles.swept).toEqual([PAIR]);
  });

  it("CONTROL: the pair's own menu keeps its sweep's count where nothing is overridden, and where the overrides cannot be read", async () => {
    doubles.server.pair = true;
    render(<Probe packageId={PAIR} />);
    await waitFor(() => expect(menu()).toBe('settled:2'));
    await settle();
    expect(menu()).toBe('settled:2');
    cleanup();

    overrides = [{ type: 'object', name: 'account' }];
    customizationsReadable = false;
    render(<Probe packageId={PAIR} />);
    await waitFor(() => expect(menu()).toBe('settled:2'));
    await settle();
    expect(menu()).toBe('settled:2');
  });
});
