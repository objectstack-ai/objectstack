// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#37903 — metadata readers subscribe by selector.
 *
 * ## What was measured
 *
 * `MetadataProvider` held one store-wide `version` counter and rebuilt its
 * context value on every bump, so every `useMetadata()` reader re-rendered on
 * every store change, whatever it read. Measured on main 7605e0c9: loading the
 * `object` list re-rendered four memoised readers once each, though one read
 * `apps`, one `dashboards`, one `pages` and one only held `getItem`. On a
 * console list page the store bumps six times before the first paint
 * (PR #37883's profile).
 *
 * ## What these pins hold, in both directions
 *
 * The provider publishes a store (`MetadataStoreCtx`) that records which
 * types each bump changed and wakes selector readers after the commit:
 *
 *   - A per-type reader (`useMetadataTypeItems`, `useMetadataTypeStatus`) does
 *     not re-render when another type lands, and does when its own type's list
 *     changes.
 *   - A `useMetadataSelector` reader re-renders when its selection changes and
 *     not when the store changes around it; a reader of a function re-renders
 *     on nothing.
 *   - `useMetadataType`, `useMetadataItem` and `useBundledItem` read through
 *     the store: an unrelated type landing does not re-render them; their own
 *     answer landing does.
 *   - LIVE CONTROL: a `useMetadata()` reader still re-renders on every store
 *     change. `useMetadata()` is unchanged by this card's first PR; a reader
 *     leaves that behaviour by moving to a selector.
 */

import { describe, it, expect, afterEach } from 'vitest';
import { cleanup } from '@testing-library/react';
import { useContext } from 'react';
import {
  MetadataStoreCtx,
  useMetadata,
  useMetadataItem,
  useMetadataSelector,
  useMetadataTypeItems,
  useMetadataTypeStatus,
  type MetadataStore,
} from '@object-ui/react';
import { useMetadataType } from '../MetadataProvider';
import { useBundledItem } from '../bundledReads';
import { counted, drain, fakeBundle, mountReaders, renderCounts, servedLists } from './metadataRenderCount.harness';

const LISTS = {
  app: [{ name: 's37903_app', label: 'App' }],
  object: [{ name: 's37903_task', label: 'Task', fields: { title: { type: 'text' } } }],
  view: [],
  dashboard: [{ name: 's37903_home', label: 'Home' }],
  page: [{ name: 's37903_page', type: 'record', object: 's37903_task' }],
};

afterEach(cleanup);

describe('MetadataProvider store: per-type readers (objectstack#37903)', () => {
  it('a reader of one type does not re-render when another type lands, and does when its own list changes', async () => {
    const served = servedLists(LISTS);
    const counts = renderCounts();
    const Dashboards = counted(counts, 'dashboards', () => useMetadataTypeItems('dashboard').length);
    const m = mountReaders(served, <Dashboards />);
    await m.settled();
    const settled = counts.of('dashboards');

    await m.land('object');
    await m.land('page');
    expect(counts.of('dashboards')).toBe(settled);

    served.dashboard = [...served.dashboard, { name: 's37903_second', label: 'Second' }];
    await m.refetch('dashboard');
    expect(counts.of('dashboards')).toBe(settled + 1);
    expect(m.ctx().dashboards).toHaveLength(2);
  });

  it('a status reader re-renders when its type settles, not when another type does', async () => {
    const counts = renderCounts();
    const PageStatus = counted(counts, 'pageStatus', () => useMetadataTypeStatus('page'));
    const m = mountReaders(servedLists(LISTS), <PageStatus />);
    await m.settled();
    const settled = counts.of('pageStatus');
    expect(m.ctx().getTypeStatus!('page')).toBe('idle');

    await m.land('dashboard');
    expect(counts.of('pageStatus')).toBe(settled);

    await m.land('page');
    expect(m.ctx().getTypeStatus!('page')).toBe('ready');
    expect(counts.of('pageStatus')).toBe(settled + 1);
  });
});

describe('MetadataProvider store: useMetadataSelector (objectstack#37903)', () => {
  it('re-renders when its selection changes, not when the store changes around it', async () => {
    const served = servedLists(LISTS);
    const counts = renderCounts();
    const DashboardCount = counted(counts, 'dashboardCount', () => useMetadataSelector((metadata) => metadata.dashboards.length));
    const m = mountReaders(served, <DashboardCount />);
    await m.settled();
    const settled = counts.of('dashboardCount');

    await m.land('object');
    await m.land('page');
    expect(counts.of('dashboardCount')).toBe(settled);

    served.dashboard = [];
    await m.refetch('dashboard');
    expect(counts.of('dashboardCount')).toBe(settled + 1);
  });

  it('a reader of a function renders once and is woken by no store change', async () => {
    const counts = renderCounts();
    const GetItem = counted(counts, 'getItem', () => {
      void useMetadataSelector((metadata) => metadata.getItem);
      return 'getItem';
    });
    const m = mountReaders(servedLists(LISTS), <GetItem />);
    await m.settled();
    await m.land('object');
    await m.land('dashboard');
    await m.land('page');
    expect(counts.of('getItem')).toBe(1);
  });

  it('an isEqual keeps a selection that builds a new array each read from re-rendering', async () => {
    const counts = renderCounts();
    const sameNames = (a: string[], b: string[]) => a.length === b.length && a.every((n, i) => n === b[i]);
    const Names = counted(counts, 'names', () =>
      useMetadataSelector((metadata) => metadata.apps.map((app: { name: string }) => app.name), sameNames).join(','),
    );
    const m = mountReaders(servedLists(LISTS), <Names />);
    await m.settled();
    const settled = counts.of('names');
    await m.land('object');
    await m.land('dashboard');
    expect(counts.of('names')).toBe(settled);
  });
});

describe('MetadataProvider store: the hooks that read through it (objectstack#37903)', () => {
  it('useMetadataType re-renders with its own type, not with another', async () => {
    const served = servedLists(LISTS);
    const counts = renderCounts();
    const Dashboards = counted(counts, 'type', () => useMetadataType('dashboard').items.length);
    const m = mountReaders(served, <Dashboards />);
    await m.settled();
    const settled = counts.of('type');
    await m.land('object');
    expect(counts.of('type')).toBe(settled);
    served.dashboard = [];
    await m.refetch('dashboard');
    expect(counts.of('type')).toBe(settled + 1);
  });

  it('useMetadataItem renders for its own read, not for the store changing around it', async () => {
    const counts = renderCounts();
    const Item = counted(counts, 'item', () => useMetadataItem('object', 's37903_task').item?.name ?? 'none');
    const m = mountReaders(servedLists(LISTS), <Item />);
    await m.settled();
    const settled = counts.of('item');
    await m.land('dashboard');
    await m.land('page');
    expect(counts.of('item')).toBe(settled);
  });

  it('useBundledItem re-renders when the bundle lands, not when a type does', async () => {
    const bundle = fakeBundle();
    const counts = renderCounts();
    const Bundled = counted(counts, 'bundled', () => useBundledItem('page', 's37903_page').state);
    bundle.enter();
    const m = mountReaders(servedLists(LISTS), <Bundled />, bundle);
    await m.settled();
    const pending = counts.of('bundled');
    expect(m.ctx()).toBeTruthy();

    await m.land('dashboard');
    await m.land('object');
    expect(counts.of('bundled')).toBe(pending);

    await bundle.land({ page: LISTS.page });
    await drain();
    expect(counts.of('bundled')).toBe(pending + 1);
  });
});

describe('MetadataProvider store: revisions and the unchanged useMetadata() (objectstack#37903)', () => {
  it('counts a revision per change of a type, and none for another type', async () => {
    let store: MetadataStore | null = null;
    function StoreProbe() {
      store = useContext(MetadataStoreCtx);
      return null;
    }
    const served = servedLists(LISTS);
    const m = mountReaders(served, <StoreProbe />);
    await m.settled();
    expect(store).not.toBeNull();
    const objects = store!.getRevision('object');
    const dashboards = store!.getRevision('dashboard');

    await m.land('dashboard');
    expect(store!.getRevision('dashboard')).toBe(dashboards + 1);
    expect(store!.getRevision('object')).toBe(objects);
  });

  it('LIVE CONTROL: a useMetadata() reader still re-renders on every store change', async () => {
    const counts = renderCounts();
    const Legacy = counted(counts, 'legacy', () => useMetadata().dashboards.length);
    const m = mountReaders(servedLists(LISTS), <Legacy />);
    await m.settled();
    const settled = counts.of('legacy');
    await m.land('object');
    await m.land('page');
    expect(counts.of('legacy')).toBeGreaterThanOrEqual(settled + 2);
  });
});
