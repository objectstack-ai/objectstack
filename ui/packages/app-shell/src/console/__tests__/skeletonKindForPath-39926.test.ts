// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#39926 — the route slot's skeleton kind comes from the URL alone.
 *
 * Every site that draws the slot's skeleton asks `skeletonKindForPath`, so
 * the shape cannot change while the route's reads land. Pinned here: each
 * route shape's kind, the record-form query, the target spelling the landing
 * redirect uses, and that the kind table names exactly the routes the reads
 * table does (which is itself held equal to `AppContent`'s route table), so a
 * new route cannot be left to the catch-all by being forgotten.
 */

import { describe, it, expect } from 'vitest';
import { APP_ROUTE_METADATA_READS } from '../appRouteMetadataReads';
import { ROUTE_SKELETON_KINDS, skeletonKindForPath, skeletonKindForTarget } from '../skeletonKindForPath';

describe('skeletonKindForPath (objectstack#39926)', () => {
  it.each([
    // The card's route shapes.
    ['page/welcome', 'page'],
    ['dashboard/pipeline', 'dashboard'],
    ['account/record/acc_1', 'detail'],
    ['account/record/acc_1/page/account_page', 'detail'],
    ['account/record/acc_1/edit', 'detail'],
    ['account/new', 'detail'],
    ['account/acc_1', 'detail'],
    ['account', 'grid'],
    ['account/view/all_accounts', 'grid'],
    ['account/data', 'grid'],
    // The app root.
    ['', 'home'],
    ['/', 'home'],
    // Static routes outrank the `:objectName` rows.
    ['metadata', 'grid'],
    ['metadata/object', 'grid'],
    ['metadata/object/account', 'detail'],
    ['metadata/object/new', 'detail'],
    ['inbox', 'detail'],
    ['inbox/assigned', 'detail'],
    ['search', 'grid'],
    ['reports', 'grid'],
    ['report/pipeline', 'grid'],
    ['component/ai/chat', 'page'],
    ['system/marketplace', 'page'],
    ['docs/manual/intro', 'page'],
    ['docs/manual', 'page'],
    // A path no route declares.
    ['account/record/acc_1/unknown/deeper', 'grid'],
  ])('%s -> %s', (subPath, kind) => {
    expect(skeletonKindForPath(subPath)).toBe(kind);
  });

  it('a leading slash does not change the answer', () => {
    expect(skeletonKindForPath('/page/welcome')).toBe('page');
    expect(skeletonKindForPath('/account')).toBe('grid');
  });

  it('a record-form query draws the detail skeleton, except over a page or a dashboard', () => {
    expect(skeletonKindForPath('account', '?form=new')).toBe('detail');
    expect(skeletonKindForPath('account', '?formObject=task&form=new')).toBe('detail');
    expect(skeletonKindForPath('', '?form=new')).toBe('detail');
    expect(skeletonKindForPath('page/welcome', '?form=new')).toBe('page');
    expect(skeletonKindForPath('dashboard/pipeline', '?form=new')).toBe('dashboard');
  });

  it('a record drawer or any other query keeps the route\'s own kind', () => {
    expect(skeletonKindForPath('account', '?recordId=acc_1')).toBe('grid');
    expect(skeletonKindForPath('account', '?palette=1')).toBe('grid');
    expect(skeletonKindForPath('page/welcome', '?recordId=acc_1')).toBe('page');
  });

  it('every route the reads table declares has a kind row, and every row but the extras names one', () => {
    const kindPaths = new Set(ROUTE_SKELETON_KINDS.map((r) => r.path));
    const readPaths = new Set(APP_ROUTE_METADATA_READS.map((r) => r.path));
    expect([...readPaths].filter((p) => !kindPaths.has(p))).toEqual([]);
    // The workbench home (served by `component/:ns/:name/*`) and the host's
    // docs portal are the rows the reads table does not hold.
    expect([...kindPaths].filter((p) => !readPaths.has(p))).toEqual(['component/workbench/home', 'docs/*']);
  });
});

describe('skeletonKindForTarget (objectstack#39926)', () => {
  it('reads an app-relative landing target, its query and hash included', () => {
    expect(skeletonKindForTarget('page/welcome')).toBe('page');
    expect(skeletonKindForTarget('dashboard/pipeline?range=week#top')).toBe('dashboard');
    expect(skeletonKindForTarget('account?filter=open')).toBe('grid');
    expect(skeletonKindForTarget('account?form=new')).toBe('detail');
    expect(skeletonKindForTarget('account#form=new')).toBe('grid');
    expect(skeletonKindForTarget('docs/manual/intro')).toBe('page');
    expect(skeletonKindForTarget('')).toBe('home');
  });

  it('reads an absolute app path the same way', () => {
    expect(skeletonKindForTarget('/apps/crm/page/welcome')).toBe('page');
    expect(skeletonKindForTarget('/apps/crm/account/record/acc_1?tab=details')).toBe('detail');
    expect(skeletonKindForTarget('/apps/crm')).toBe('home');
  });
});

describe('the workbench home row (objectstack#39927)', () => {
  it('the workbench home draws its own kind; any other component page keeps the page kind', () => {
    expect(skeletonKindForPath('component/workbench/home')).toBe('workbench-home');
    expect(skeletonKindForPath('/component/workbench/home')).toBe('workbench-home');
    expect(skeletonKindForPath('component/workbench/home/deeper')).toBe('page');
    expect(skeletonKindForPath('component/workbench/other')).toBe('page');
    expect(skeletonKindForPath('component/ai/chat')).toBe('page');
  });

  it('a record-form query keeps it, as it keeps a page', () => {
    expect(skeletonKindForPath('component/workbench/home', '?form=new')).toBe('workbench-home');
  });

  it('the landing redirect into the workbench reads it from the target', () => {
    expect(skeletonKindForTarget('component/workbench/home')).toBe('workbench-home');
    expect(skeletonKindForTarget('/apps/workbench/component/workbench/home')).toBe('workbench-home');
  });
});
