// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#47973 — a list view renamed where readers open it (Manage views,
 * View settings), in an app installed as an editable copy, which stores a
 * translation of the view's name in every language it shipped with.
 */

import '@objectstack/spec/kernel';
import '@objectstack/formula/eval-permissions';
import '@objectstack/formula/formula-return';
import '@objectstack/lint';
import '@objectstack/metadata-core';
import * as React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, renderHook } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { I18nProvider, createI18n } from '@object-ui/i18n';
// Loaded by the rename with `import()`: paid here.
import './ownItemTexts.js';

type Body = Record<string, any>;
const COPY = 'com.example.crm-copy';
const VIEW = 'crm_lead.all_leads';
const itemOf = (locale: 'en' | 'zh-CN'): Body => ({
  name: locale === 'en' ? 'crm_en' : 'crm_zh_cn',
  locale,
  objects: { crm_lead: { label: 'L', _views: { all_leads: { label: locale === 'en' ? 'All leads' : '全部线索' }, mine: { label: 'M' } } } },
});
const srv = vi.hoisted(() => ({ items: [] as Body[], writable: true, pendingDraft: false, viewDraft: false, log: [] as string[] }));

vi.mock('./studio-design/packageSummaryRead.js', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  fetchListedPackageSummaries: async () => new Map([[COPY, { id: COPY, writable: srv.writable }]]),
}));
vi.mock('../layout/designModeMenuSave.js', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  fetchDeploymentLocales: async () => ({ codes: ['en', 'zh-CN'], defaultLocale: 'en', sourceLocale: 'en' }),
}));
const toasts = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), message: vi.fn() }));
vi.mock('sonner', () => ({ toast: toasts }));

import { useObjectViewViewCrud } from './objectViewViewCrud.js';

let draft: Body | undefined;
const metadataClient = {
  list: async () => structuredClone(srv.items),
  layered: async (_type: string, name: string) => {
    const held = structuredClone(srv.items.find((item) => item.name === name) ?? null);
    return { code: null, overlay: held, effective: held };
  },
  getDraft: async (type: string) => (type === 'view' && srv.viewDraft ? { item: {} } : null),
  save: async (_type: string, name: string, body: Body) => {
    if (srv.pendingDraft) throw Object.assign(new Error('moved'), { status: 409, code: 'METADATA_CONFLICT' });
    srv.log.push(name);
    draft = structuredClone(body);
    return { version: 'd1' };
  },
  publish: async (_type: string, name: string) => {
    srv.items = srv.items.map((item) => (item.name === name ? draft! : item));
    return {};
  },
  reset: async () => ({}),
};
const dataSource = {
  updateView: vi.fn(async (_object: string, name: string) => {
    srv.log.push(name);
  }),
  invalidateViewKeys: vi.fn(),
};

beforeEach(() => {
  Object.assign(srv, { items: [itemOf('en'), itemOf('zh-CN')], writable: true, pendingDraft: false, viewDraft: false });
  srv.log.length = 0;
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

async function rename(language: string, label: string, times = 1) {
  const instance = createI18n({ defaultLanguage: language, detectBrowserLanguage: false, resources: { [language]: {} } });
  const wrapper = ({ children }: { children: React.ReactNode }) => (
    <I18nProvider instance={instance}>
      <MemoryRouter>{children}</MemoryRouter>
    </I18nProvider>
  );
  const { result } = renderHook(
    () =>
      useObjectViewViewCrud({
        dataSource,
        metadataClient,
        objectName: 'crm_lead',
        objects: [],
        savedViews: [{ id: VIEW, name: VIEW, label: 'All leads', _packageId: COPY }],
        views: [],
        listLayout: {},
        t: (key: string) => key,
        setRefreshKey: vi.fn(),
      } as never),
    { wrapper },
  );
  await Promise.all(Array.from({ length: times }, () => result.current.handleRenameView(VIEW, label)));
}
const nameIn = (item: 'crm_en' | 'crm_zh_cn') => srv.items.find(({ name }) => name === item)!.objects.crm_lead._views;

describe('a list view renamed in an app installed as a copy (objectstack#47973)', () => {
  it('in the source language: the view and its stored translation change together', async () => {
    await rename('en', 'Every lead');
    expect(srv.log).toEqual(['crm_en', VIEW]);
    expect(dataSource.updateView).toHaveBeenCalledWith('crm_lead', VIEW, { label: 'Every lead' });
    expect(nameIn('crm_en')).toEqual({ all_leads: { label: 'Every lead' }, mine: { label: 'M' } });
    expect(srv.items[1]).toStrictEqual(itemOf('zh-CN'));
  });

  it('in another language: its translation alone changes, and the views are read again', async () => {
    await rename('zh-CN', '所有线索');
    expect(srv.log).toEqual(['crm_zh_cn']);
    expect(nameIn('crm_zh_cn')).toEqual({ all_leads: { label: '所有线索' }, mine: { label: 'M' } });
    expect(srv.items[0]).toStrictEqual(itemOf('en'));
    expect(dataSource.invalidateViewKeys).toHaveBeenCalledWith('crm_lead', VIEW);
  });

  it('a name committed twice at once, on Enter and on leaving the box, is written once', async () => {
    await rename('en', 'Every lead', 2);
    expect(srv.log).toEqual(['crm_en', VIEW]);
    expect(toasts.error).not.toHaveBeenCalled();
  });

  it.each(['en', 'zh-CN'])('refused for a pending draft of the translation, it changes neither, and says so (%s)', async (language) => {
    srv.pendingDraft = true;
    await rename(language, 'New');
    expect(srv.log).toEqual([]);
    expect(srv.items).toStrictEqual([itemOf('en'), itemOf('zh-CN')]);
    expect(toasts.error).toHaveBeenCalledWith('objectViewActions.renameFailed', expect.objectContaining({ description: expect.stringContaining('designMode.menu.translationPendingDraft') }));
  });

  it('refused for a pending draft of the view itself, it changes neither, and says it is the view’s', async () => {
    srv.viewDraft = true;
    await rename('en', 'New');
    expect(srv.log).toEqual([]);
    expect(srv.items).toStrictEqual([itemOf('en'), itemOf('zh-CN')]);
    expect(toasts.error).toHaveBeenCalledWith('objectViewActions.renameFailed', expect.objectContaining({ description: expect.stringContaining('objectView.designMode.viewPendingDraft') }));
    // Its name in another language is a translation alone, which that draft does not hold.
    await rename('zh-CN', '新名');
    expect(srv.log).toEqual(['crm_zh_cn']);
  });

  it.each([
    ['an app with no stored translation', 'en', { items: [] }],
    ['an app with no stored translation', 'zh-CN', { items: [] }],
    ['an installed app that is not a copy', 'en', { writable: false }],
    ['an installed app that is not a copy', 'zh-CN', { writable: false }],
  ])('CONTROL: %s is renamed as before (%s)', async (_of, language, over) => {
    Object.assign(srv, over);
    await rename(language, 'New');
    expect(srv.log).toEqual([VIEW]);
    expect(dataSource.updateView).toHaveBeenCalledWith('crm_lead', VIEW, { label: 'New' });
  });
});
