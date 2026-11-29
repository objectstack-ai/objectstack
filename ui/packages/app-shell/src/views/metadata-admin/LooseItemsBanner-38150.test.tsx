// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#38150 PR-A2 — the Packages page's "N loose items" banner. Pinned,
 * each with its control:
 *
 *  - it counts the package-less rows of each type that takes a runtime write,
 *    one list read per such type, and links each count to that type's "Loose"
 *    list on Studio's cross-package leg (`?source=loose`), so the list is
 *    reached with no typed address;
 *  - a type that takes no runtime write is not read;
 *  - a type whose read fails is named as not counted, never folded into a
 *    smaller total;
 *  - nothing is drawn, and nothing read, for a reader who may not author; and
 *    nothing is drawn while no item is loose.
 */
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, cleanup, screen, waitFor, within } from '@testing-library/react';
import '@testing-library/jest-dom';
import * as React from 'react';
import { MemoryRouter } from 'react-router-dom';
// The source reaches `celAuthoring`'s dynamic `@objectstack/lint` import; its
// first load is paid here, at collection (`check:test-source-alias`).
import '@objectstack/lint';

let canAuthor = true;
let rows: Record<string, unknown[] | Error> = {};
const listCalls: string[] = [];

const CLIENT = {
  list: async (type: string) => {
    listCalls.push(type);
    const r = rows[type];
    if (r instanceof Error) throw r;
    return r ?? [];
  },
};
const ENTRIES = [
  { type: 'flow', allowRuntimeCreate: true },
  { type: 'dataset', allowEnvironmentOverlay: true },
  { type: 'report', allowRuntimeCreate: true },
  { type: 'agent', allowRuntimeCreate: false, allowEnvironmentOverlay: false },
  { type: 'package', allowRuntimeCreate: true },
];

vi.mock('./useMetadata', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useMetadataClient: () => CLIENT,
  useMetadataTypes: () => ({ loading: false, error: null, entries: ENTRIES }),
}));
vi.mock('../../hooks/useCanAuthorMetadata', () => ({ useCanAuthorMetadata: () => canAuthor }));

import { LooseItemsBanner } from './LooseItemsBanner';

beforeEach(() => {
  canAuthor = true;
  listCalls.length = 0;
  rows = {
    flow: [{ name: 'f1' }, { name: 'f2', _packageId: 'sys_metadata' }, { name: 'f3', _packageId: 'app.alpha' }],
    dataset: [{ item: { name: 'ds1', _packageId: '' } }, { name: 'ds2', _packageId: 'app.alpha.custom' }],
    report: new Error('read failed'),
    agent: [{ name: 'a1' }],
    package: [{ name: 'p1' }],
  };
});
afterEach(cleanup);

const mount = () =>
  render(
    <MemoryRouter>
      <LooseItemsBanner locale="en-US" />
    </MemoryRouter>,
  );

describe('the Packages page banner (objectstack#38150)', () => {
  it('counts the loose rows per writable type and links each to its Loose list', async () => {
    mount();
    const banner = await screen.findByTestId('loose-items-banner');
    expect(banner).toHaveTextContent('3 items belong to no package');
    const flow = within(banner).getByTestId('loose-items-banner-flow');
    expect(flow).toHaveTextContent('(2)');
    expect(flow).toHaveAttribute('href', '/studio/~all/metadata/flow?source=loose');
    expect(within(banner).getByTestId('loose-items-banner-dataset')).toHaveTextContent('(1)');
  });

  it('control: a type that takes no runtime write, and the package type, are not read', async () => {
    mount();
    await screen.findByTestId('loose-items-banner');
    expect([...listCalls].sort()).toEqual(['dataset', 'flow', 'report']);
    expect(screen.queryByTestId('loose-items-banner-agent')).toBeNull();
  });

  it('names a type whose read failed as not counted', async () => {
    mount();
    expect(await screen.findByTestId('loose-items-banner-unread')).toHaveTextContent('report');
  });

  it('control: draws nothing and reads nothing for a reader who may not author', async () => {
    canAuthor = false;
    mount();
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.queryByTestId('loose-items-banner')).toBeNull();
    expect(listCalls).toEqual([]);
  });

  it('control: draws nothing while no item is loose', async () => {
    rows = { flow: [{ name: 'f3', _packageId: 'app.alpha' }], dataset: [], report: [] };
    mount();
    await waitFor(() => expect(listCalls.length).toBe(3));
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.queryByTestId('loose-items-banner')).toBeNull();
  });
});
