/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#43601 — two installed packages may each ship a page of one name.
 * A `type: 'modal'` action opens its own package's page of that name.
 *
 * The stand-in for the metadata store answers as the console's own does: the
 * bare read gives the one page it holds under the name, whichever package's
 * that is, or `null` where the server refuses the shared name; the read with a
 * package is exact, so a package that ships no such page answers `null`.
 */

import { describe, it, expect, vi } from 'vitest';
import { renderHook } from '@testing-library/react';
import React from 'react';
import { MetadataCtx } from '@object-ui/react';
// The first load of this module is paid here, during collection, and not inside a case's clock.
import '@objectstack/formula/eval-permissions';
import { useActionModal } from './useActionModal';
import { modalActionPackageId, type ModalActionScope } from '../utils/modalActionPackage';
import { modalTargetRefusalMessage } from '../utils/modalTargetDiagnostics';

const SALES = 'com.acme.sales';
const STORE = 'com.acme.store';
const BASE = 'com.acme.base';
const DESK = 'com.acme.desk';

const page = (name: string, packageId: string) => ({ name, type: 'record', label: `${packageId} ${name}`, _packageId: packageId });
const PAGES = [page('document', SALES), page('document', STORE), page('guide', BASE)];

/** `held` is the page the console holds under a shared name; without it the bare read is refused. */
function mount(held?: string) {
  const getItem = vi.fn(async (_type: string, name: string, options?: { packageId?: string }) => {
    const named = PAGES.filter((p) => p.name === name);
    if (options?.packageId) return named.find((p) => p._packageId === options.packageId) ?? null;
    return (named.length === 1 ? named[0] : named.find((p) => p._packageId === held)) ?? null;
  });
  const value = {
    apps: [], objects: [], dashboards: [], reports: [], pages: [],
    loading: false, error: null,
    refresh: async () => {}, invalidate: () => {}, ensureType: async () => [],
    getItem, getItemsByType: () => [],
  } as unknown as React.ComponentProps<typeof MetadataCtx.Provider>['value'];
  const { result } = renderHook(() => useActionModal(), {
    wrapper: ({ children }) => <MetadataCtx.Provider value={value}>{children}</MetadataCtx.Provider>,
  });
  const opens = async (target: string, packageId?: string) =>
    (await result.current.resolveModalTarget(target, packageId))?.content?._packageId ?? null;
  return { result, getItem, opens };
}

describe('useActionModal — the page of the action\'s own package (objectstack#43601)', () => {
  it.each([
    ['the shared name is refused', undefined],
    ['the console holds the page of the first package', SALES],
    ['the console holds the page of the second package', STORE],
  ])('each package\'s action opens its own page: %s', async (_case, held) => {
    const { opens } = mount(held);
    expect(await opens('document', SALES)).toBe(SALES);
    expect(await opens('document', STORE)).toBe(STORE);
  });

  it('asks nothing more where the name is the action\'s package\'s alone', async () => {
    const { opens, getItem } = mount();
    expect(await opens('guide', BASE)).toBe(BASE);
    expect(getItem.mock.calls).toEqual([['page', 'guide']]);
  });

  it('opens the page of a package the action\'s own depends on', async () => {
    const { opens, getItem } = mount();
    expect(await opens('guide', DESK)).toBe(BASE);
    expect(getItem.mock.calls).toEqual([['page', 'guide'], ['page', 'guide', { packageId: DESK }]]);
  });

  it('reads by the bare name alone when no package is known', async () => {
    const { opens, getItem } = mount(STORE);
    expect(await opens('document')).toBe(STORE);
    expect(getItem.mock.calls).toEqual([['page', 'document']]);
  });

  it('refuses a target that is no page, with a package or without', async () => {
    const { result, opens } = mount();
    expect(await opens('nowhere', SALES)).toBeNull();
    expect(await opens('nowhere')).toBeNull();
    // The words are the ones a bare target has always been refused with.
    expect(await result.current.modalHandler('nowhere')).toEqual({
      success: false,
      error: modalTargetRefusalMessage({ target: 'nowhere' }),
    });
  });
});

describe('modalActionPackageId — which package a modal action belongs to (objectstack#43601)', () => {
  const TASK = {
    name: 'base_task',
    _packageId: BASE,
    actions: [
      { name: 'print_task', target: 'document' },
      { name: 'store_print', target: 'document', objectName: 'base_task', _packageId: STORE },
    ],
  };
  const LEAD = { name: 'sales_lead', _packageId: SALES, actions: [{ name: 'print_lead', target: 'document' }] };
  const objects = [TASK, LEAD];
  const cases: Array<[string, Record<string, unknown>, ModalActionScope, string | undefined]> = [
    ['the action names its own package', { name: 'x', target: 'document', _packageId: STORE }, { objects, objectName: 'base_task' }, STORE],
    ['an action bound to another package\'s object, its own id dropped on the way', { name: 'store_print', target: 'document' }, { objects, objectName: 'base_task' }, STORE],
    ['an action written inside the object', { name: 'print_task', target: 'document' }, { objects, objectName: 'base_task' }, BASE],
    ['an action of a child object, pressed on its parent\'s page', { name: 'print_lead', target: 'document', objectName: 'sales_lead' }, { objects, objectName: 'base_task' }, SALES],
    ['a row action on a page, which names no object', { name: 'print_lead', target: 'document' }, { objects, hostPackageId: DESK }, SALES],
    ['a button written on the page', { target: 'document' }, { objects, hostPackageId: STORE }, STORE],
    ['a button of the object\'s action name with another target', { name: 'print_lead', target: 'guide' }, { objects, hostPackageId: STORE }, STORE],
    ['the environment\'s own object, which has no package', { name: 'a', target: 'document' }, { objects: [{ name: 'o', _packageId: 'sys_metadata', actions: [{ name: 'a', target: 'document' }] }], objectName: 'o' }, undefined],
    ['nothing says', { name: 'x', target: 'document' }, { objects, objectName: 'base_task' }, undefined],
  ];
  it.each(cases)('%s', (_case, action, scope, expected) => {
    expect(modalActionPackageId(action, scope)).toBe(expected);
  });

  it('answers nothing when two held objects of two packages declare the same action and none is named', () => {
    const twin = { ...LEAD, name: 'store_lead', _packageId: STORE };
    expect(modalActionPackageId({ name: 'print_lead', target: 'document' }, { objects: [LEAD, twin], hostPackageId: DESK })).toBeUndefined();
  });

  it('answers the page\'s package when it is one of the two (objectstack#43695)', () => {
    const twin = { ...LEAD, name: 'store_lead', _packageId: STORE };
    for (const objects of [[LEAD, twin], [twin, LEAD]]) {
      for (const hostPackageId of [SALES, STORE]) {
        expect(modalActionPackageId({ name: 'print_lead', target: 'document' }, { objects, hostPackageId })).toBe(hostPackageId);
      }
      expect(modalActionPackageId({ name: 'print_lead', target: 'document' }, { objects })).toBeUndefined();
    }
  });
});
