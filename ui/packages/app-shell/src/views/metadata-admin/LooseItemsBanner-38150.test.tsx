// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#38150 PR-A2 — the Packages page's "N loose items" banner. Pinned,
 * each with its control:
 *
 *  - it draws the package-less rows of each type that takes a runtime write,
 *    and links each count to that type's "Loose" list on Studio's
 *    cross-package leg (`?source=loose`), so the list is reached with no typed
 *    address;
 *  - a type that takes no runtime write is not drawn;
 *  - a type that could not be counted is named as not counted, never folded
 *    into a smaller total;
 *  - nothing is drawn, and nothing read, for a reader who may not author; and
 *    nothing is drawn while no item is loose.
 *
 * objectstack#42690: the numbers are the server's, one read
 * (`GET /meta/_loose-counts`) in place of one whole list per type. The read is
 * stood in for by {@link serverAnswer}, which counts these same `rows` as the
 * server does (its own tests hold it to the lists), so every number pinned
 * above that read is pinned below it too.
 */
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, cleanup, screen, waitFor, within } from '@testing-library/react';
import '@testing-library/jest-dom';
import * as React from 'react';
import { MemoryRouter } from 'react-router-dom';
// The source reaches these through dynamic imports; their first load is paid
// here, at collection (`check:test-source-alias`).
import '@objectstack/lint';
import '@objectstack/formula/eval-permissions';
import '@objectstack/formula/formula-return';
import '@objectstack/metadata-core';
import { isLooseMetadataItem } from '@objectstack/spec/browser-safe';
// Registers the types' own list configs, `view`'s hide rule among them.
import '../../services/builtinComponents';

let canAuthor = true;
let rows: Record<string, unknown[] | Error> = {};
const listCalls: string[] = [];
const countReads: string[] = [];
let countsFailure: Error | null = null;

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
  { type: 'view', allowRuntimeCreate: true },
  { type: 'agent', allowRuntimeCreate: false, allowEnvironmentOverlay: false },
  { type: 'package', allowRuntimeCreate: true },
  // The registry's own declaration (`DEFAULT_METADATA_TYPE_REGISTRY`): it takes
  // a runtime create, and its Studio address opens Setup's Datasources page.
  { type: 'datasource', allowRuntimeCreate: true },
];

/** What `GET /meta/_loose-counts` answers over `rows`: every writable type, counted or named. */
function serverAnswer() {
  const counts: Array<{ type: string; count: number }> = [];
  const uncounted: string[] = [];
  for (const e of ENTRIES) {
    if (!e.allowRuntimeCreate && !e.allowEnvironmentOverlay) continue;
    const r = rows[e.type] ?? [];
    if (r instanceof Error) uncounted.push(e.type);
    else counts.push({ type: e.type, count: r.filter((row: any) => isLooseMetadataItem(row)).length });
  }
  return { counts, uncounted };
}

vi.mock('./useMetadata', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useMetadataClient: () => CLIENT,
}));
vi.mock('./packageActions', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  packagesApiJson: async (path: string) => {
    countReads.push(path);
    if (countsFailure) throw countsFailure;
    return serverAnswer();
  },
}));
vi.mock('../../hooks/useCanAuthorMetadata', () => ({ useCanAuthorMetadata: () => canAuthor }));

import { LOOSE_COUNTS_API, LooseItemsBanner } from './LooseItemsBanner';

beforeEach(() => {
  canAuthor = true;
  listCalls.length = 0;
  countReads.length = 0;
  countsFailure = null;
  rows = {
    flow: [{ name: 'f1' }, { name: 'f2', _packageId: 'sys_metadata' }, { name: 'f3', _packageId: 'app.alpha' }],
    dataset: [{ name: 'ds1', _packageId: '' }, { name: 'ds2', _packageId: 'app.alpha.custom' }],
    report: new Error('read failed'),
    agent: [{ name: 'a1' }],
    package: [{ name: 'p1' }],
    // What `GET /meta/datasource` serves for the platform's `default`
    // datasource (`DefaultDatasourcePlugin.registerVisibility`): no package.
    datasource: [{ name: 'default', label: 'Default', driver: 'sqlite', config: {}, origin: 'code' }],
  };
});
afterEach(cleanup);

const page = (ready: boolean) => (
  <MemoryRouter>
    <LooseItemsBanner locale="en-US" ready={ready} />
  </MemoryRouter>
);
const mount = (ready = true) => render(page(ready));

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

  it('control: a type that takes no runtime write, and the package type, are not drawn', async () => {
    mount();
    await screen.findByTestId('loose-items-banner');
    expect(screen.queryByTestId('loose-items-banner-agent')).toBeNull();
    expect(screen.queryByTestId('loose-items-banner-package')).toBeNull();
  });

  it('names a type that could not be counted, so the total is not read as complete', async () => {
    mount();
    expect(await screen.findByTestId('loose-items-banner-unread')).toHaveTextContent('report');
  });

  it('control: with every drawn type counted, nothing is named as not counted', async () => {
    rows.report = [];
    mount();
    expect(await screen.findByTestId('loose-items-banner')).toHaveTextContent('3 items belong to no package');
    expect(screen.queryByTestId('loose-items-banner-unread')).toBeNull();
  });

  it('control: draws nothing and reads nothing for a reader who may not author', async () => {
    canAuthor = false;
    mount();
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.queryByTestId('loose-items-banner')).toBeNull();
    expect([...countReads, ...listCalls]).toEqual([]);
  });

  it('control: draws nothing while no item is loose', async () => {
    rows = { flow: [{ name: 'f3', _packageId: 'app.alpha' }], dataset: [], report: [] };
    mount();
    await waitFor(() => expect(countReads.length).toBe(1));
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.queryByTestId('loose-items-banner')).toBeNull();
  });
});

/**
 * objectstack#38776 — the banner counts only what the admin can move into a
 * package, and each of its links opens a list where that move is offered.
 * Pinned, each with its control:
 *
 *  - a datasource is never counted nor linked: its Studio address opens Setup's
 *    Datasources page (ADR-0146 D1; ADR-0084, amended 2026-11-26, decision
 *    12), which draws no Loose list and offers no move, so the platform's
 *    `default` datasource, served with no package, is not a loose item here;
 *  - a record the platform registered (`_provenance: 'platform'`, no package)
 *    is not counted: the move door refuses it as not loose (`isPlatformRecordRow`);
 *    a package-less row of the same type with no such mark still counts.
 */
describe('only movable items are counted (objectstack#38776)', () => {
  it('does not count or link the datasource type, whose list cannot move an item', async () => {
    expect(serverAnswer().counts).toContainEqual({ type: 'datasource', count: 1 });
    mount();
    const banner = await screen.findByTestId('loose-items-banner');
    expect(banner).toHaveTextContent('3 items belong to no package');
    expect(within(banner).queryByTestId('loose-items-banner-datasource')).toBeNull();
  });

  it('does not name the datasource type when the server could not count it', async () => {
    rows.datasource = new Error('the reader may not list it');
    rows.report = [];
    mount();
    await screen.findByTestId('loose-items-banner');
    expect(screen.queryByTestId('loose-items-banner-unread')).toBeNull();
  });

  it('does not count a record the platform registered', async () => {
    rows.flow = [{ name: 'f1' }, { name: 'builtin', _provenance: 'platform' }, { name: 'builtin2', _provenance: 'platform' }];
    mount();
    const banner = await screen.findByTestId('loose-items-banner');
    expect(within(banner).getByTestId('loose-items-banner-flow')).toHaveTextContent('(1)');
    expect(banner).toHaveTextContent('2 items belong to no package');
  });

  it('control: a package-less row the platform did not register is still counted', async () => {
    rows.flow = [{ name: 'f1' }, { name: 'f4', _provenance: 'org' }];
    mount();
    const banner = await screen.findByTestId('loose-items-banner');
    expect(within(banner).getByTestId('loose-items-banner-flow')).toHaveTextContent('(2)');
  });
});

/**
 * objectstack#42690 — what the page asks for. The server's numbers in one read,
 * and a list only for a type the console hides rows of (`view`), and only when
 * that type has a loose row at all.
 */
describe('one read for the numbers (objectstack#42690)', () => {
  it('reads the counts once and no list, when no loose type has a hide rule', async () => {
    mount();
    await screen.findByTestId('loose-items-banner');
    expect(countReads).toEqual([LOOSE_COUNTS_API]);
    expect(listCalls).toEqual([]);
  });

  it('asks nothing until the page\'s own list has settled, then asks once', async () => {
    const { rerender } = mount(false);
    await new Promise((r) => setTimeout(r, 20));
    expect(countReads).toEqual([]);
    rerender(page(true));
    await screen.findByTestId('loose-items-banner');
    rerender(page(true));
    await new Promise((r) => setTimeout(r, 20));
    expect(countReads).toEqual([LOOSE_COUNTS_API]);
  });

  it('counts a type with a hide rule from its own list: the hidden view container is not counted', async () => {
    rows.view = [
      { name: 'lead', object: 'lead', list: { type: 'grid', columns: ['name'] } },
      { name: 'lead.mine', object: 'lead', viewKind: 'list', config: { type: 'grid', columns: ['name'] } },
    ];
    expect(serverAnswer().counts).toContainEqual({ type: 'view', count: 2 });
    mount();
    const banner = await screen.findByTestId('loose-items-banner');
    expect(within(banner).getByTestId('loose-items-banner-view')).toHaveTextContent('(1)');
    expect(banner).toHaveTextContent('4 items belong to no package');
    expect(listCalls).toEqual(['view']);
  });

  it('draws no view count when the hidden container is the only loose row', async () => {
    rows = { view: [{ name: 'lead', object: 'lead', list: { type: 'grid', columns: ['name'] } }] };
    mount();
    await waitFor(() => expect(listCalls).toEqual(['view']));
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.queryByTestId('loose-items-banner')).toBeNull();
  });

  it('names a type whose own list then fails as not counted', async () => {
    rows.report = [];
    rows.view = [{ name: 'lead.mine', object: 'lead', viewKind: 'list', config: { type: 'grid', columns: ['name'] } }];
    const list = vi.spyOn(CLIENT, 'list').mockRejectedValue(new Error('read failed'));
    mount();
    expect(await screen.findByTestId('loose-items-banner-unread')).toHaveTextContent('view');
    expect(screen.getByTestId('loose-items-banner')).toHaveTextContent('3 items belong to no package');
    list.mockRestore();
  });

  it('draws nothing when the counts cannot be read', async () => {
    countsFailure = new Error('store down');
    mount();
    await waitFor(() => expect(countReads.length).toBe(1));
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.queryByTestId('loose-items-banner')).toBeNull();
  });
});
