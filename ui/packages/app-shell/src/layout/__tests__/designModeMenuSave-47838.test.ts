// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A menu entry with no other name to show (a link, a group, the AI inquiry
 * page) keeps the name it was given in another language than the app's own for
 * everyone, until the app's own language names it (objectstack#47838). What is
 * stored is read back as the server serves it (`translateApp`) and the sidebar
 * draws it (`resolveNavItemLabel`).
 */

import { describe, expect, it } from 'vitest';
// Loaded by the code under test with `import()`: paid here, never inside a test's own clock.
import '@objectstack/spec/kernel';
import '@objectstack/formula/eval-permissions';
import { translateApp } from '@objectstack/spec/system';
import { resolveNavItemLabel } from '@object-ui/layout';
import { insertEntry, patchEntry, type Menu, type MenuEntry } from '../designModeMenuModel';
import { saveAppMenu, type AppMenuSaveDoors } from '../designModeMenuSave';

const TEXTS = { notListed: 'not listed', pendingDraft: 'pending draft', noVersion: 'no version', notWritable: 'not writable' };
const PKG = 'com.acme.crm';
type Labels = Record<string, { label?: string }>;

/** An English app's server: what a save publishes is what the next read serves, with the entries another package adds (`contributed`). */
function server(navigation: Menu, zh: Labels = {}, contributed: Menu = []) {
  const live: Record<string, any> = {
    app: { name: 'crm', label: 'CRM', navigation },
    translation: { name: 'crm_menu_zh_cn', locale: 'zh-CN', apps: { crm: { navigation: zh } } },
  };
  const drafts: Record<string, unknown> = {};
  const written: string[] = [];
  const doors: AppMenuSaveDoors = {
    listPackages: async () => new Map([[PKG, { id: PKG, name: 'CRM', writable: true, manifest: { version: '1.0.0' } }]]),
    ensureCustomization: async () => {
      throw new Error('not asked for');
    },
    readLocales: async () => ({ codes: ['en', 'zh-CN'], defaultLocale: 'en', sourceLocale: 'en' }),
    client: {
      list: async () => [live.translation],
      layered: async (type) => ({ code: live[type], effective: live[type] }),
      save: async (type, _name, body) => {
        drafts[type] = body;
        return {};
      },
      publish: async (type) => {
        live[type] = drafts[type];
        written.push(type);
        return {};
      },
      reset: async () => ({}),
    },
  };
  const served = (locale: string): Menu =>
    (translateApp({ ...live.app, navigation: [...live.app.navigation, ...contributed] }, { 'zh-CN': { apps: live.translation.apps } } as never, { locale, defaultLocale: 'en' }) as { navigation: Menu }).navigation;
  return {
    written,
    stored: () => live.app.navigation as Menu,
    served,
    /** The text `locale`'s sidebar draws for the entry `id`. */
    reads: (locale: string, id: string) => resolveNavItemLabel(served(locale).find((e) => e.id === id) as never, undefined, undefined, locale),
    edit: (language: string, change: (menu: Menu) => Menu) =>
      saveAppMenu({ appName: 'crm', packageId: PKG, served: served(language), navigation: change(served(language)), labels: { language } }, TEXTS, doors),
  };
}

const LEADS: MenuEntry = { id: 'leads', type: 'object', objectName: 'crm_lead', label: 'Leads' };
const KINDS: Array<[string, Record<string, unknown>]> = [
  ['a link', { type: 'url', url: 'https://help.example.com' }],
  ['a group', { type: 'group', children: [] }],
  ['the AI inquiry page', { type: 'component', componentRef: 'ai:chat', icon: 'sparkles' }],
];

describe('a menu entry with no other name, named outside the source language (objectstack#47838)', () => {
  it.each(KINDS)('%s added there shows that name to everyone; the source language then names it, and keeps its name', async (_kind, body) => {
    const s = server([LEADS]);
    await s.edit('zh-CN', (menu) => insertEntry(menu, null, 1, { id: 'new', label: '帮助中心', ...body }));
    expect(s.reads('zh-CN', 'new')).toBe('帮助中心');
    expect(s.reads('en', 'new')).toBe('帮助中心');

    await s.edit('en', (menu) => patchEntry(menu, 'new', { label: 'Help' }));
    expect(s.reads('en', 'new')).toBe('Help');
    expect(s.reads('zh-CN', 'new')).toBe('帮助中心');

    s.written.length = 0;
    await s.edit('zh-CN', (menu) => patchEntry(menu, 'new', { label: '帮助' }));
    expect(s.written).toEqual(['translation']);
    expect(s.reads('en', 'new')).toBe('Help');
    expect(s.reads('zh-CN', 'new')).toBe('帮助');
  });

  it.each(KINDS)('%s stored without a name gets one from a rename there', async (_kind, body) => {
    const s = server([LEADS, { id: 'old', ...body }], { old: { label: '旧名' } });
    await s.edit('zh-CN', (menu) => patchEntry(menu, 'old', { label: '帮助中心' }));
    expect(s.stored()[1]).toEqual({ id: 'old', ...body, label: '帮助中心' });
    expect(s.reads('zh-CN', 'old')).toBe('帮助中心');
  });

  it('a name cleared there is not stored', async () => {
    const s = server([LEADS, { id: 'old', type: 'url', url: 'https://h' }], { old: { label: '旧名' } });
    await s.edit('zh-CN', (menu) => patchEntry(menu, 'old', { label: undefined }));
    expect(s.written).toEqual(['translation']);
    expect(s.stored()[1]).not.toHaveProperty('label');
  });

  it("another package's nameless link is not written into the stored menu", async () => {
    const s = server([LEADS], {}, [{ id: 'theirs', type: 'url', url: 'https://t' }]);
    await s.edit('zh-CN', (menu) => patchEntry(menu, 'theirs', { label: '他们的' }));
    expect(s.written).toEqual(['translation']);
    expect(s.stored()).toEqual([LEADS]);
  });

  it.each([
    ['an object', { type: 'object', objectName: 'crm_case' }],
    ['a view', { type: 'object', objectName: 'crm_case', viewName: 'crm_case.mine' }],
    ['a page', { type: 'page', pageName: 'help' }],
    ['a dashboard', { type: 'dashboard', dashboardName: 'sales' }],
    ['a report', { type: 'report', reportName: 'won' }],
  ])('CONTROL: %s, which shows the name of what it opens, is still stored without one', async (_kind, body) => {
    const s = server([LEADS]);
    await s.edit('zh-CN', (menu) => insertEntry(menu, null, 1, { id: 'new', label: '名字', ...body }));
    expect(s.stored()[1]).toEqual({ id: 'new', ...body });
    expect(s.reads('zh-CN', 'new')).toBe('名字');
  });
});
