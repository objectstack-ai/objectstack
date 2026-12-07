// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#39929 — a package scope answers a name the entered app's bundle
 * holds as that package's object while the package list is still on the wire,
 * so an object's list route need not wait for the whole list to draw its
 * object, and its first data page leaves one read sooner.
 *
 * Measured on a production console (showcase, 300 ms / 4 Mbps) before this
 * card: the first data page left 68 ms after `GET /meta/object?package=…`
 * answered, holding that one answer back moved the data read with it, and the
 * bundle, answered long before, already held the route's object.
 *
 * What these pins hold:
 *
 *   - a bundled name of this package is answered from the bundle before the
 *     list, with the views it carries, and nothing is asked by name;
 *   - a name the bundle lacks waits for the list and is not asked by name
 *     before it (CONTROL), and neither is another package's bundled object;
 *   - when the list lands, the object answered from the bundle keeps its
 *     identity, served and composed, so a drawn route's readers are handed no
 *     new definition;
 *   - a whole-type `object` invalidation leaves the bundle in hand stale: it
 *     answers no scope until a bundle answers again.
 */

import { describe, it, expect, afterEach } from 'vitest';
import { act, cleanup, render, waitFor } from '@testing-library/react';
import { useEffect } from 'react';
import { MetadataProvider, useMetadata } from '../MetadataProvider';

type Ctx = ReturnType<typeof useMetadata>;
type Doc = { name: string; [key: string]: unknown };
type Scope = ReturnType<NonNullable<Ctx['readObjectScope']>> & { answeredBeforeList?: boolean };

const PKG = 'app.b39929';
const OTHER = 'app.other39929';
const OBJECTS: Doc[] = [
  { name: 'b39929_project', _packageId: PKG, fields: { name: { type: 'text' }, account: { type: 'lookup', reference: 'b39929_account' } } },
  { name: 'b39929_account', _packageId: PKG, fields: { name: { type: 'text' } } },
  { name: 'b39929_unbundled', _packageId: PKG, fields: { name: { type: 'text' } } },
];
const FOREIGN: Doc = { name: 'b39929_foreign', _packageId: OTHER, fields: { name: { type: 'text' } } };
const VIEWS: Doc[] = [
  { name: 'b39929_project.all', object: 'b39929_project', viewKind: 'list', label: 'All projects', isDefault: true, config: { type: 'grid', columns: ['name'] } },
];

function bundleItems() {
  const items = new Map<string, Map<string, { item: unknown; envelope: Record<string, unknown> }>>();
  const put = (type: string, docs: Doc[]) => {
    const byName = new Map();
    for (const doc of docs) byName.set(doc.name, { item: structuredClone(doc), envelope: { type, name: doc.name, item: doc } });
    items.set(type, byName);
  };
  put('object', [OBJECTS[0]!, OBJECTS[1]!, FOREIGN]);
  put('view', VIEWS);
  put('page', []);
  put('dashboard', []);
  return items;
}

type BundleState =
  | { status: 'none' }
  | { status: 'pending'; settled: Promise<unknown> }
  | { status: 'ready'; items: ReturnType<typeof bundleItems> };

function makeHarness() {
  const calls: string[] = [];
  let bundleState: BundleState = { status: 'none' };
  let releaseList: () => void = () => {};
  let listHeld = new Promise<void>((r) => (releaseList = r));
  const adapter = {
    clearCache: () => {},
    invalidateCache: () => {},
    peekAppBundle: () => bundleState,
    getObjectSchema: (name: string) => {
      calls.push(`object/${name}`);
      return Promise.reject(Object.assign(new Error('nf'), { httpStatus: 404 }));
    },
    getClient: () => ({
      meta: {
        getItems: (type: string, options?: { packageId?: string; names?: readonly string[] }) => {
          if (options?.names) {
            calls.push(`${type}?names=${options.names.join(',')}`);
            return Promise.resolve({ type, items: [] });
          }
          calls.push(options?.packageId ? `${type}?package=${options.packageId}` : type);
          if (type === 'object' && options?.packageId) {
            const answer = { type, items: structuredClone(OBJECTS.filter((o) => o._packageId === options.packageId)) };
            return listHeld.then(() => answer);
          }
          return Promise.resolve({ type, items: type === 'view' ? structuredClone(VIEWS) : [] });
        },
        getItem: (type: string, name: string) => {
          calls.push(`${type}/${name}`);
          const item = OBJECTS.find((o) => o.name === name);
          return item ? Promise.resolve({ type, name, item: structuredClone(item) }) : Promise.reject(Object.assign(new Error('nf'), { httpStatus: 404 }));
        },
      },
    }),
  } as unknown as Parameters<typeof MetadataProvider>[0]['adapter'];

  let ctx: Ctx | null = null;
  function Probe() {
    ctx = useMetadata();
    return null;
  }
  function Enter() {
    useEffect(() => {
      bundleState = { status: 'ready', items: bundleItems() };
    }, []);
    return null;
  }
  render(
    <MetadataProvider adapter={adapter}>
      <Probe />
      <Enter />
    </MetadataProvider>,
  );
  return {
    calls,
    ctx: () => ctx as unknown as Ctx,
    read: (names: string[]): Scope => (ctx as unknown as Ctx).readObjectScope!({ packageId: PKG, names }) as Scope,
    landList: async () => {
      releaseList();
      await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
    },
    holdNextList: () => {
      listHeld = new Promise<void>((r) => (releaseList = r));
    },
    newBundle: () => {
      bundleState = { status: 'ready', items: bundleItems() };
    },
  };
}

const byName = (calls: string[]) => calls.filter((c) => c.includes('/') || c.includes('?names='));
const find = (scope: Scope, name: string) => (scope.objects as Doc[]).find((o) => o?.name === name);

afterEach(() => cleanup());

describe('MetadataProvider — an object route reads its object bundle-first (objectstack#39929)', () => {
  it('answers a bundled object of this package before the package list, with its views, asking nothing by name', async () => {
    const h = makeHarness();
    await waitFor(() => expect(h.calls).toContain('app'));
    let scope = h.read(['b39929_project']);
    await waitFor(() => {
      scope = h.read(['b39929_project']);
      expect(scope.answeredBeforeList).toBe(true);
    });
    expect(h.calls).toContain(`object?package=${PKG}`);
    // The list has not answered: the scope is not settled, the object is in hand.
    expect(scope.settled).toBe(false);
    const project = find(scope, 'b39929_project') as { listViews?: Record<string, { label?: string }> };
    expect(project?.listViews?.['b39929_project.all']?.label).toBe('All projects');
    expect(byName(h.calls)).toEqual([]);
  });

  it('CONTROL: a name the bundle lacks waits for the list and is not asked by name before it', async () => {
    const h = makeHarness();
    await waitFor(() => expect(h.calls).toContain('app'));
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
    const scope = h.read(['b39929_project', 'b39929_unbundled']);
    expect(scope.answeredBeforeList).toBe(false);
    expect(scope.settled).toBe(false);
    expect(byName(h.calls)).toEqual([]);
    await h.landList();
    await waitFor(() => expect(h.read(['b39929_project', 'b39929_unbundled']).settled).toBe(true));
    expect(byName(h.calls)).toEqual([]);
  });

  it('CONTROL: another package\'s bundled object is not answered from the bundle', async () => {
    const h = makeHarness();
    await waitFor(() => expect(h.calls).toContain('app'));
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
    const scope = h.read(['b39929_foreign']);
    expect(scope.answeredBeforeList).toBe(false);
    expect(find(scope, 'b39929_foreign')).toBeUndefined();
  });

  it('keeps the bundled object\'s identity, served and composed, when the package list lands', async () => {
    const h = makeHarness();
    await waitFor(() => expect(h.calls).toContain('app'));
    let before = h.read(['b39929_project']);
    await waitFor(() => {
      before = h.read(['b39929_project']);
      expect(before.answeredBeforeList).toBe(true);
    });
    const servedBefore = (before.served as Doc[]).find((o) => o.name === 'b39929_project');
    const composedBefore = find(before, 'b39929_project');

    await h.landList();
    let after = h.read(['b39929_project']);
    await waitFor(() => {
      after = h.read(['b39929_project']);
      expect(after.settled).toBe(true);
    });
    // The list's other objects joined the scope ...
    expect((after.served as Doc[]).map((o) => o.name).sort()).toEqual(['b39929_account', 'b39929_project', 'b39929_unbundled']);
    // ... and the route's object is the one the route already drew.
    expect((after.served as Doc[]).find((o) => o.name === 'b39929_project')).toBe(servedBefore);
    expect(find(after, 'b39929_project')).toBe(composedBefore);
  });

  it('a whole-type `object` invalidation leaves the bundle in hand stale until a bundle answers again', async () => {
    const h = makeHarness();
    await waitFor(() => expect(h.calls).toContain('app'));
    await waitFor(() => expect(h.read(['b39929_project']).answeredBeforeList).toBe(true));
    await h.landList();

    h.holdNextList();
    act(() => h.ctx().invalidate('object'));
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
    let scope = h.read(['b39929_project']);
    expect(scope.answeredBeforeList).toBe(false);
    expect(find(scope, 'b39929_project')).toBeUndefined();

    // A bundle answered after the invalidation answers again.
    h.newBundle();
    await waitFor(() => {
      scope = h.read(['b39929_project']);
      expect(scope.answeredBeforeList).toBe(true);
    });
  });
});
