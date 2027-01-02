// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#47973 — an item renamed on its Studio page (an app, a page, a
 * dashboard, a dataset, an action) in an app installed as an editable copy,
 * which stores a translation of the name in every language it shipped with.
 * The page shows and edits the one in the session's language, and its Save
 * writes it beside the item.
 */

import '@objectstack/formula/formula-return';
import '@testing-library/jest-dom/vitest';
// Loaded by the code under test with `import()`: paid here, never inside a test's own clock.
import '@objectstack/lint';
import '@objectstack/spec/kernel';
import '@objectstack/formula/eval-permissions';
import '@objectstack/metadata-core';
import * as React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { I18nProvider, createI18n } from '@object-ui/i18n';
import { loadStudioCatalogue } from '@object-ui/i18n/namespaces/studio';

type Body = Record<string, any>;
const COPY = 'com.example.crm-copy';
const PAGE: Body = { name: 'home', label: 'Home', type: 'home', template: 'default', regions: [] };
const itemOf = (locale: 'en' | 'zh-CN'): Body => ({
  name: locale === 'en' ? 'crm_en' : 'crm_zh_cn',
  locale,
  pages: { home: { label: locale === 'en' ? 'Home' : '首页' }, other: { label: 'X' } },
  messages: { hi: 'Hi' },
});

const srv = vi.hoisted(() => ({
  page: {} as Record<string, any>,
  /** The published version of whatever is read. */
  version: 'v1',
  translations: [] as Array<Record<string, any>>,
  refuse: null as string | null,
  /** What the read of the translations waits for. */
  reading: null as (() => Promise<void>) | null,
  saves: [] as Array<{ type: string; name: string; body: any }>,
}));
const mockClient = vi.hoisted(() => {
  const copy = <T,>(doc: T): T => JSON.parse(JSON.stringify(doc)) as T;
  const held = (type: string, name: string) => (type === 'translation' ? srv.translations.find((item) => item.name === name) : srv.page);
  return {
    list: vi.fn(async (type: string) => {
      if (type !== 'translation') return [];
      await srv.reading?.();
      return copy(srv.translations);
    }),
    listDrafts: vi.fn(async () => []),
    layered: vi.fn(async (type: string, name: string) => {
      const doc = held(type, name);
      return doc ? { code: null, overlay: copy(doc), effective: copy(doc), overlayVersion: srv.version, editable: true } : { code: null, overlay: null, effective: null };
    }),
    getDraft: vi.fn(async () => null),
    get: vi.fn(async () => null),
    save: vi.fn(async (type: string, name: string, body: unknown) => {
      if (srv.refuse === type) throw Object.assign(new Error(`the ${type} was refused`), { status: 422 });
      srv.saves.push({ type, name, body: copy(body) });
      return { type, name, version: 'd1', state: 'draft' };
    }),
    publish: vi.fn(async (type: string, name: string) => {
      const body = srv.saves.filter((s) => s.type === type && s.name === name).at(-1)!.body;
      if (type === 'translation') srv.translations = [...srv.translations.filter((item) => item.name !== name), body];
      else srv.page = body;
      return { success: true, version: 4 };
    }),
    reset: vi.fn(async () => ({})),
    references: vi.fn(async () => []),
  };
});
vi.mock('./useMetadata', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./useMetadata')>()),
  useMetadataClient: () => mockClient,
  useMetadataTypes: () => ({ entries: [{ type: 'page', name: 'page', label: 'Page', allowEnvironmentOverlay: true }, { type: 'action', name: 'action', label: 'Action', allowEnvironmentOverlay: true }] }),
}));
vi.mock('../../layout/designModeMenuSave', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  fetchDeploymentLocales: async () => ({ codes: ['en', 'zh-CN'], defaultLocale: 'en', sourceLocale: 'en' }),
}));

import { MetadataResourceEditPage } from './ResourceEditPage';
import { getMetadataPreview, registerMetadataPreview } from './preview-registry';

await loadStudioCatalogue('zh');

/** Canvas stand-in: the name as the page hands it over, edited through the page's own channel. */
function StubCanvas({ draft, onPatch }: { draft: Body; onPatch?: (patch: Body) => void }) {
  return (
    <>
      <input aria-label="canvas name" value={draft.label ?? ''} onChange={(e) => onPatch?.({ label: e.target.value })} />
      <button type="button" onClick={() => onPatch?.({ template: 'wide' })}>widen</button>
      <button type="button" onClick={() => onPatch?.({ objectName: 'crm_deal' })}>move</button>
    </>
  );
}
const realPreview = getMetadataPreview('page');
const realActionPreview = getMetadataPreview('action');

beforeEach(() => {
  srv.page = { ...PAGE };
  srv.version = 'v1';
  srv.translations = [itemOf('en'), itemOf('zh-CN')];
  srv.refuse = null;
  srv.reading = null;
  srv.saves.length = 0;
  registerMetadataPreview('page', StubCanvas as never);
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  if (realPreview) registerMetadataPreview('page', realPreview);
  if (realActionPreview) registerMetadataPreview('action', realActionPreview);
  window.history.replaceState(null, '', '/');
});

function mount(language: string, type = 'page', name = 'home') {
  const at = `/metadata/${type}/${name}?package=${COPY}`;
  window.history.replaceState(null, '', at);
  const instance = createI18n({ defaultLanguage: language, detectBrowserLanguage: false, resources: { [language]: {} } });
  render(
    <I18nProvider instance={instance}>
      <MemoryRouter initialEntries={[at]}>
        <MetadataResourceEditPage type={type} name={name} />
      </MemoryRouter>
    </I18nProvider>,
  );
}
async function open(language: string) {
  mount(language);
  const input = await screen.findByLabelText('canvas name', undefined, { timeout: 8000 });
  await waitFor(() => expect(mockClient.list).toHaveBeenCalledWith('translation', { packageId: COPY }), { timeout: 8000 });
  return input;
}
const rename = (input: HTMLElement, text: string) => fireEvent.change(input, { target: { value: text } });
async function save() {
  await waitFor(() => expect(screen.getByTestId('resource-save')).toBeEnabled(), { timeout: 8000 });
  fireEvent.click(screen.getByTestId('resource-save'));
}
const items = () => srv.saves.map(({ type, name }) => `${type}/${name}`);

describe('an item renamed on its page in an app installed as a copy (objectstack#47973)', () => {
  it('in the source language: the name and its stored translation change together', async () => {
    const input = await open('en');
    expect(screen.queryByTestId('resource-text-language-note')).toBeNull();
    rename(input, 'Start');
    await save();
    await waitFor(() => expect(items()).toEqual(['page/home', 'translation/crm_en']), { timeout: 8000 });
    expect(srv.saves[0]!.body.label).toBe('Start');
    const expected = itemOf('en');
    expected.pages.home.label = 'Start';
    expect(srv.saves[1]!.body).toStrictEqual(expected);
    await waitFor(() => expect(screen.getByLabelText('canvas name')).toHaveValue('Start'));
  });

  it('in another language: the translation is shown and changed, and the item is not written', async () => {
    const input = await open('zh-CN');
    await waitFor(() => expect(input).toHaveValue('首页'), { timeout: 8000 });
    expect(screen.getByTestId('resource-text-language-note')).toBeInTheDocument();
    // The page is headed by the name its box shows.
    expect(screen.getByRole('heading', { name: '首页' })).toBeInTheDocument();
    rename(input, '主页');
    await save();
    await waitFor(() => expect(items()).toEqual(['translation/crm_zh_cn']), { timeout: 8000 });
    expect(srv.saves[0]!.body.pages).toEqual({ home: { label: '主页' }, other: { label: 'X' } });
    await waitFor(() => expect(screen.queryByTestId('resource-save')).toBeDisabled(), { timeout: 8000 });
    expect(screen.getByLabelText('canvas name')).toHaveValue('主页');
  });

  it('another edit of the item in that language keeps the name it stores', async () => {
    const input = await open('zh-CN');
    await waitFor(() => expect(input).toHaveValue('首页'), { timeout: 8000 });
    fireEvent.click(screen.getByText('widen'));
    await save();
    await waitFor(() => expect(items()).toEqual(['page/home']), { timeout: 8000 });
    expect(srv.saves[0]!.body).toEqual({ ...PAGE, template: 'wide' });
  });

  it('a refused translation is said, and the name typed stays on the page to be saved again', async () => {
    srv.refuse = 'translation';
    const input = await open('zh-CN');
    await waitFor(() => expect(input).toHaveValue('首页'), { timeout: 8000 });
    fireEvent.click(screen.getByText('widen'));
    rename(input, '主页');
    await save();
    expect(await screen.findByText(/the translation was refused/, undefined, { timeout: 8000 })).toBeInTheDocument();
    expect(items()).toEqual(['page/home']);
    expect(screen.getByLabelText('canvas name')).toHaveValue('主页');
    srv.refuse = null;
    await save();
    await waitFor(() => expect(items()).toEqual(['page/home', 'translation/crm_zh_cn']), { timeout: 8000 });
  });

  it('refused for a pending draft of the translation, a rename in the source language writes nothing', async () => {
    mockClient.getDraft.mockImplementation((async (type: string) => (type === 'translation' ? { item: {}, version: 'd0' } : null)) as never);
    try {
      const input = await open('en');
      rename(input, 'Start');
      await save();
      expect(await screen.findByText(/names in this language have unpublished changes/, undefined, { timeout: 8000 })).toBeInTheDocument();
      expect(srv.saves).toEqual([]);
      expect(screen.getByLabelText('canvas name')).toHaveValue('Start');
    } finally {
      mockClient.getDraft.mockImplementation(async () => null);
    }
  });

  it.each([
    ['ours', 'Start', false],
    ['theirs', 'Welcome', false],
    ['theirs', 'Welcome', true],
  ])('renamed by somebody else since it was opened, and the author takes %s: the name and its translation are %s, the translation refused first: %s (ADR-0171 D5)', async (answer, label, refused) => {
    const input = await open('en');
    srv.page = { ...PAGE, label: 'Welcome', template: 'wide' };
    srv.version = 'v2';
    rename(input, 'Start');
    await save();
    fireEvent.click(await screen.findByTestId('live-clash-cancel', undefined, { timeout: 8000 }));
    await waitFor(() => expect(screen.queryByTestId('live-clash-dialog')).toBeNull());
    expect(items()).toEqual([]);
    if (refused) srv.refuse = 'translation';
    await save();
    fireEvent.click(await screen.findByTestId(`live-clash-${answer}`, undefined, { timeout: 8000 }));
    if (refused) {
      await screen.findByText(/the translation was refused/, undefined, { timeout: 8000 });
      srv.refuse = null;
      await save();
    }
    await waitFor(() => expect(items()).toEqual(['page/home', 'translation/crm_en']), { timeout: 8000 });
    expect(srv.saves[0]!.body).toEqual({ ...PAGE, label, template: 'wide' });
    expect(srv.saves[1]!.body.pages.home.label).toBe(label);
  });

  it.each(['en', 'zh-CN'])('CONTROL: an app with no stored translation is saved as before (%s)', async (language) => {
    srv.translations = [];
    const input = await open(language);
    expect(input).toHaveValue('Home');
    rename(input, 'Start');
    expect(screen.queryByTestId('resource-text-language-note')).toBeNull();
    await save();
    await waitFor(() => expect(items()).toEqual(['page/home']), { timeout: 8000 });
    expect(srv.saves[0]!.body).toEqual({ ...PAGE, label: 'Start' });
  });

  it('while the translations are still read, no name can be typed: the box opens on the stored translation', async () => {
    let answer!: () => void;
    const slow = new Promise<void>((resolve) => {
      answer = resolve;
    });
    srv.reading = () => slow;
    mount('zh-CN');
    await waitFor(() => expect(mockClient.list).toHaveBeenCalledWith('translation', { packageId: COPY }), { timeout: 8000 });
    expect(screen.queryByLabelText('canvas name')).toBeNull();
    expect(screen.getByText('正在加载 page/home…')).toBeInTheDocument();
    answer();
    const input = await screen.findByLabelText('canvas name', undefined, { timeout: 8000 });
    expect(input).toHaveValue('首页');
    rename(input, '主页');
    await save();
    await waitFor(() => expect(items()).toEqual(['translation/crm_zh_cn']), { timeout: 8000 });
    expect(srv.page).toStrictEqual(PAGE);
  });

  it('an action moved to another object keeps its page open, and the name typed on it', async () => {
    registerMetadataPreview('action', StubCanvas as never);
    srv.page = { name: 'convert', label: 'Convert', type: 'script', target: 'convert', objectName: 'crm_lead' };
    srv.translations = [{ ...itemOf('zh-CN'), objects: { crm_lead: { _actions: { convert: { label: '转换' } } }, crm_deal: { _actions: { convert: { label: '转成商机' } } } } }];
    mount('zh-CN', 'action', 'convert');
    const input = await screen.findByLabelText('canvas name', undefined, { timeout: 8000 });
    expect(input).toHaveValue('转换');
    const reads = () => mockClient.list.mock.calls.filter(([type]) => type === 'translation').length;
    const before = reads();
    // A second read would find the server gone.
    srv.reading = () => Promise.reject(new Error('the list was refused'));
    fireEvent.click(screen.getByText('move'));
    // Looked up where the action stands now, in what was read.
    expect(screen.getByLabelText('canvas name')).toBe(input);
    expect(input).toHaveValue('转成商机');
    rename(input, '成交');
    fireEvent.click(screen.getByText('widen'));
    expect(screen.getByLabelText('canvas name')).toBe(input);
    expect(input).toHaveValue('成交');
    expect(reads()).toBe(before);
  });

  it('an action with a name typed and not saved keeps both when its object changes', async () => {
    registerMetadataPreview('action', StubCanvas as never);
    srv.page = { name: 'convert', label: 'Convert', type: 'script', target: 'convert', objectName: 'crm_lead' };
    srv.translations = [{ ...itemOf('zh-CN'), objects: { crm_lead: { _actions: { convert: { label: '转换' } } } } }];
    mount('zh-CN', 'action', 'convert');
    const input = await screen.findByLabelText('canvas name', undefined, { timeout: 8000 });
    rename(input, '转为商机');
    fireEvent.click(screen.getByText('move'));
    expect(screen.getByLabelText('canvas name')).toBe(input);
    expect(input).toHaveValue('转为商机');
    expect(screen.queryByText('正在加载 action/convert…')).toBeNull();
  });

  it('a saved name stays when the read after the save fails, and the old name typed again is a change', async () => {
    const input = await open('zh-CN');
    await waitFor(() => expect(input).toHaveValue('首页'), { timeout: 8000 });
    const reads = () => mockClient.list.mock.calls.filter(([type]) => type === 'translation').length;
    const wrote = () => mockClient.publish.mock.calls.filter(([type]) => type === 'translation').length;
    let refused = 0;
    srv.reading = async () => {
      if (wrote() === 0) return;
      refused += 1;
      throw new Error('the list was refused');
    };
    rename(input, '主页');
    await save();
    await waitFor(() => expect(wrote()).toBe(1), { timeout: 8000 });
    await waitFor(() => expect(refused).toBeGreaterThan(0), { timeout: 8000 });
    expect(reads()).toBeGreaterThan(1);
    await waitFor(() => expect(screen.getByTestId('resource-save')).toBeDisabled(), { timeout: 8000 });
    expect(screen.getByLabelText('canvas name')).toHaveValue('主页');
    srv.reading = null;
    rename(screen.getByLabelText('canvas name'), '首页');
    await save();
    await waitFor(() => expect(wrote()).toBe(2), { timeout: 8000 });
    expect(srv.saves.at(-1)!.body.pages.home.label).toBe('首页');
  });

  it('translations that cannot be read are said, and no name can be typed', async () => {
    srv.reading = () => Promise.reject(new Error('the list was refused'));
    mount('zh-CN');
    const said = await screen.findByTestId('studio-refusal-message', undefined, { timeout: 8000 });
    expect(said.textContent).toMatch(/^加载 .+\/home 失败：the list was refused$/);
    expect(screen.queryByLabelText('canvas name')).toBeNull();
    srv.reading = null;
    fireEvent.click(screen.getByTestId('own-texts-retry'));
    await waitFor(() => expect(screen.getByLabelText('canvas name')).toHaveValue('首页'), { timeout: 8000 });
  });
});
