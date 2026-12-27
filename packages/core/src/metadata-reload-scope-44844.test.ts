// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

// Which `metadata:reloaded` consumers a reload concerns: the rule itself, and the
// authored-translation sync that asks it. The flow and connector consumers are in
// service-automation's `metadata-reload-scope-44844.test.ts`.

import { DEFAULT_METADATA_TYPE_REGISTRY } from '@objectstack/spec/kernel';
import { describe, expect, it, vi } from 'vitest';

import { wireAuthoredTranslationSync } from './fallbacks/authored-translation-sync.js';
import { DISPLAY_METADATA_TYPES, reloadChangesOnlyDisplayMetadata } from './metadata-reload-scope.js';

/** Every payload a consumer must run for, by what makes it one. */
const RUNS: ReadonlyArray<readonly [string, unknown]> = [
  ['a translation', { changed: ['translation/zh-CN'] }],
  ['an object', { changed: ['object/crm_account'] }],
  ['an object extension', { changed: ['object_extension/crm_account'] }],
  ['a flow', { changed: ['flow/notify_owner'] }],
  ['a connector', { changed: ['connector/billing'] }],
  ['a permission set', { changed: ['permission/sales'] }],
  ['an app or a package entry', { changed: ['app/com.example.crm'] }],
  ['a type nobody listed', { changed: ['some_new_type/x'] }],
  ['a plural spelling', { changed: ['dashboards/x'] }],
  ['a display type beside another', { changed: ['dashboard/x', 'translation/zh-CN'] }],
  ['a display type beside a non-string', { changed: ['dashboard/x', 7] }],
  ['an entry with no name', { changed: ['dashboard/'] }],
  ['an entry with no type', { changed: ['/dashboard'] }],
  ['collection names, as an artifact reload spells them', { changed: ['views', 'dashboards'] }],
  ['a bare display type', { changed: ['dashboard'] }],
  ['a display type beside an artifact', { changed: ['dashboard/x'], metadata: { translations: [] } }],
  ['an empty list', { changed: [] }],
  ['no list', {}],
  ['a list that is not one', { changed: 'dashboard/x' }],
  ['no payload', undefined],
  ['a null payload', null],
];

describe('reloadChangesOnlyDisplayMetadata', () => {
  it.each([...DISPLAY_METADATA_TYPES])('is true for a reload of %s alone', (type) => {
    expect(reloadChangesOnlyDisplayMetadata({ changed: [`${type}/x`] })).toBe(true);
  });

  it('is true for several display items, whatever their names hold', () => {
    expect(reloadChangesOnlyDisplayMetadata({ changed: ['page/home', 'view/crm_account.all', 'report/a/b'] })).toBe(true);
  });

  it.each(RUNS)('is false for %s', (_what, payload) => {
    expect(reloadChangesOnlyDisplayMetadata(payload)).toBe(false);
  });

  it('lists only types the platform registers, in their canonical spelling', () => {
    const registered = new Set<string>(DEFAULT_METADATA_TYPE_REGISTRY.map((entry) => entry.type));
    expect([...DISPLAY_METADATA_TYPES].filter((type) => !registered.has(type))).toEqual([]);
  });
});

describe('the authored-translation sync', () => {
  /** The sync wired over one stored row, with its reads and its applied layers. */
  async function wired() {
    const hooks = new Map<string, Array<(payload?: unknown) => Promise<void> | void>>();
    const find = vi.fn(async (_object: string, q: Record<string, any>) => (q.where.type === 'translation'
      ? [{ name: 'fr', state: 'active', metadata: JSON.stringify({ locale: 'fr', apps: { crm: { label: 'Ventes' } } }) }]
      : []));
    const replaceAuthoredTranslations = vi.fn();
    const services: Record<string, unknown> = { objectql: { find }, i18n: { replaceAuthoredTranslations } };
    wireAuthoredTranslationSync({
      logger: {},
      getService: (name: string) => services[name],
      hook: (name, fn) => hooks.set(name, [...(hooks.get(name) ?? []), fn]),
    });
    for (const fn of hooks.get('kernel:ready') ?? []) await fn();
    expect(find).toHaveBeenCalledTimes(1);
    find.mockClear();
    replaceAuthoredTranslations.mockClear();
    return {
      find,
      replaceAuthoredTranslations,
      reload: async (payload?: unknown) => { for (const fn of hooks.get('metadata:reloaded') ?? []) await fn(payload); },
    };
  }

  it.each(RUNS)('reads and applies the authored layer again for %s', async (_what, payload) => {
    const { reload, find, replaceAuthoredTranslations } = await wired();
    await reload(payload);
    expect(find).toHaveBeenCalledTimes(1);
    expect(replaceAuthoredTranslations).toHaveBeenCalledWith({ fr: { apps: { crm: { label: 'Ventes' } } } });
  });

  it.each([...DISPLAY_METADATA_TYPES])('reads nothing for a publish of a %s', async (type) => {
    const { reload, find, replaceAuthoredTranslations } = await wired();
    await reload({ changed: [`${type}/x`] });
    expect(find).not.toHaveBeenCalled();
    expect(replaceAuthoredTranslations).not.toHaveBeenCalled();
  });
});
