// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#47973 — an object renamed on its Settings tab, in an app
 * installed as an editable copy: the copy stores a translation of the name in
 * every language it shipped with, and a stored translation is what readers see.
 */

// Loaded by the code under test with `import()`: paid here, never inside a test's own clock.
import '@objectstack/formula/formula-return';
import '@objectstack/formula/eval-permissions';
import '@testing-library/jest-dom/vitest';
import * as React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '@object-ui/components';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { toast } from 'sonner';
import { I18nProvider, createI18n } from '@object-ui/i18n';
import { loadStudioCatalogue } from '@object-ui/i18n/namespaces/studio';

const COPY = 'com.example.tiny-copy';
const OBJECT = 'tiny_ticket';

const AUTHORED = {
  name: OBJECT,
  label: 'Ticket',
  pluralLabel: 'Tickets',
  sharingModel: 'private',
  fields: {
    code: { type: 'text', label: 'Code' },
    stage: { type: 'select', label: 'Stage', options: [{ value: 'new', label: 'New' }, { value: 'done', label: 'Done' }] },
  },
};
const NAMES = { en: 'Ticket', 'zh-CN': '工单' };
type Language = keyof typeof NAMES;

/** The copy's item of one language: the object's name and a sentence of its own. */
const itemOf = (language: Language) => ({
  name: `tiny_${language === 'en' ? 'en' : 'zh_cn'}`,
  locale: language,
  objects: { [OBJECT]: { label: NAMES[language], fields: { code: { label: 'C' } } } },
  messages: { 'tiny.hello': 'Hello' },
});

const srv = vi.hoisted(() => ({
  object: {} as Record<string, unknown>,
  /** The published version of whatever is read. */
  version: 'v1',
  translations: [] as Array<Record<string, unknown>>,
  refuseObject: false,
  refuseTranslation: false,
  saves: [] as Array<{ type: string; name: string; body: any; opts: Record<string, unknown> | undefined }>,
}));

const mockClient = vi.hoisted(() => {
  const copy = <T,>(doc: T): T => JSON.parse(JSON.stringify(doc)) as T;
  return {
    list: vi.fn(async (type: string) =>
      type === 'object' ? [{ name: 'tiny_ticket', label: 'Ticket' }] : type === 'translation' ? copy(srv.translations) : []),
    listDrafts: vi.fn(async () => []),
    listTypes: vi.fn(async () => ({ entries: [] })),
    get: vi.fn(async () => null),
    references: vi.fn(async () => []),
    getDraft: vi.fn(async () => null),
    layered: vi.fn(async (type: string, name: string) => {
      const doc = type === 'object' ? srv.object : type === 'translation' ? srv.translations.find((item) => item.name === name) : undefined;
      return doc ? { code: null, overlay: copy(doc), effective: copy(doc), overlayVersion: srv.version, editable: true } : { code: null, overlay: null, effective: null };
    }),
    save: vi.fn(async (type: string, name: string, item: unknown, opts?: Record<string, unknown>) => {
      if (type === 'object' && srv.refuseObject) throw Object.assign(new Error('the object was refused'), { status: 422 });
      if (type === 'translation' && srv.refuseTranslation) throw Object.assign(new Error('the translation was refused'), { status: 422 });
      srv.saves.push({ type, name, body: copy(item), opts });
      return { type, name, version: 'd1', state: 'draft' };
    }),
    publish: vi.fn(async (type: string, name: string) => {
      const body = srv.saves.filter((s) => s.type === type && s.name === name).at(-1)!.body;
      if (type === 'object') srv.object = body;
      if (type === 'translation') srv.translations = [...srv.translations.filter((item) => item.name !== name), body];
      return { success: true };
    }),
    reset: vi.fn(async () => ({})),
  };
});

vi.mock('../metadata-admin/useMetadata', async (importOriginal) => {
  const mod = await importOriginal<typeof import('../metadata-admin/useMetadata')>();
  return { ...mod, useMetadataClient: () => mockClient, useMetadataTypes: () => ({ entries: [] }) };
});
vi.mock('../../layout/designModeMenuSave', async (importOriginal) => {
  const mod = await importOriginal<typeof import('../../layout/designModeMenuSave')>();
  return { ...mod, fetchDeploymentLocales: vi.fn(async () => ({ codes: ['en', 'zh-CN'], defaultLocale: 'en', sourceLocale: 'en' })) };
});
vi.mock('./packages-io', async (importOriginal) => {
  const mod = await importOriginal<typeof import('./packages-io')>();
  return { ...mod, fetchPackages: vi.fn(async () => []) };
});
vi.mock('@object-ui/react', async (importOriginal) => {
  const mod = await importOriginal<typeof import('@object-ui/react')>();
  return { ...mod, useAdapter: () => ({}) };
});
vi.mock('@object-ui/plugin-view', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  ObjectView: () => null,
}));

// The source under test reaches these with a dynamic import: their first
// load is paid here, at collection, never inside a case's clock (`check:test-source-alias`).
import '@objectstack/lint';
import '@objectstack/metadata-core';
import '@object-ui/plugin-detail';
import { DataPillar } from './StudioDesignSurface';
import { StudioSaveHarness, pressStudioSave } from './__tests__/studioSaveHarness';
import { t, tFormat } from '../metadata-admin/i18n';
import { registerMetadataDefaultInspector } from '../metadata-admin/default-inspector-registry';
import { ObjectDefaultInspector } from '../metadata-admin/inspectors/ObjectDefaultInspector';

registerMetadataDefaultInspector('object', ObjectDefaultInspector);
await loadStudioCatalogue('zh');

beforeEach(() => {
  srv.object = JSON.parse(JSON.stringify(AUTHORED)) as Record<string, unknown>;
  srv.version = 'v1';
  srv.translations = [itemOf('en'), itemOf('zh-CN')];
  srv.refuseObject = false;
  srv.refuseTranslation = false;
  srv.saves.length = 0;
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const told = vi.spyOn(toast, 'success');
const saved = (type: string) => srv.saves.filter((s) => s.type === type);

/** Opens the object's Settings tab, its console reading `language`, and answers its Label box. */
async function mount(language: Language) {
  const instance = createI18n({ defaultLanguage: language, detectBrowserLanguage: false, resources: { [language]: {} } });
  render(
    <I18nProvider instance={instance}>
      <StudioSaveHarness>
        <MemoryRouter initialEntries={[`/studio/${COPY}/data`]}>
          <DataPillar objectName={OBJECT} packageId={COPY} />
        </MemoryRouter>
      </StudioSaveHarness>
    </I18nProvider>,
  );
  await userEvent.click((await screen.findAllByRole('button', { name: t('engine.studio.data.tab.settings', language) }, { timeout: 8000 }))[0]!);
}
async function openSettings(language: Language) {
  await mount(language);
  const panel = within(await screen.findByTestId('object-inspector-business', undefined, { timeout: 8000 }));
  await waitFor(() => expect(mockClient.list).toHaveBeenCalledWith('translation', { packageId: COPY }));
  const label = t('designer.object.label', language);
  return panel.getByLabelText(label) as HTMLInputElement;
}
/** What the Save says is live: the name each item has after it (objectstack#48358). */
const expectLive = (items: string) =>
  waitFor(() => expect(told.mock.calls.map(([title]) => title)).toEqual([tFormat('engine.studio.save.done', 'en', { items })]), { timeout: 8000 });
const rename = (input: HTMLElement, text: string) => fireEvent.change(input, { target: { value: text } });

describe('an object renamed on an app installed as a copy (objectstack#47973)', () => {
  it('in the source language: the name and its stored translation change together, the object first', async () => {
    const input = await openSettings('en');
    expect(screen.queryByTestId('studio-text-language-note')).toBeNull();
    rename(input, 'Case');
    expect(input).toHaveValue('Case');
    await pressStudioSave();
    await waitFor(() => expect(saved('translation')).toHaveLength(1), { timeout: 8000 });
    expect(srv.saves.map(({ type }) => type)).toEqual(['object', 'translation']);
    expect(saved('object')[0]!.body).toEqual({ ...AUTHORED, label: 'Case' });
    const expected = itemOf('en');
    expected.objects[OBJECT]!.label = 'Case';
    expect(saved('translation')[0]!.body).toStrictEqual(expected);
    expect(srv.translations.find((item) => item.name === 'tiny_zh_cn')).toStrictEqual(itemOf('zh-CN'));
    // The object and its translation: one item, named once.
    await expectLive('Case');
  });

  it('in another language: the translation is shown and changed, and the object is not written', async () => {
    const input = await openSettings('zh-CN');
    await waitFor(() => expect(input).toHaveValue('工单'), { timeout: 8000 });
    expect(screen.getByTestId('studio-text-language-note')).toBeInTheDocument();
    rename(input, '服务单');
    await pressStudioSave();
    await waitFor(() => expect(saved('translation')).toHaveLength(1), { timeout: 8000 });
    expect(saved('translation')[0]).toMatchObject({ name: 'tiny_zh_cn', body: { objects: { [OBJECT]: { label: '服务单' } } } });
    expect(saved('object')).toEqual([]);
    await expectLive('服务单');
  });

  it('a refused object save holds the translation back', async () => {
    srv.refuseObject = true;
    const refusal = vi.spyOn(toast, 'error');
    rename(await openSettings('en'), 'Case');
    await pressStudioSave();
    // Not live, so the object is still named as it was.
    await waitFor(() => expect(refusal.mock.calls[0]?.[0]).toBe(tFormat('engine.studio.save.refused', 'en', { items: 'Ticket' })), { timeout: 8000 });
    refusal.mockRestore();
    await waitFor(() => expect(mockClient.save).toHaveBeenCalledWith('object', OBJECT, expect.anything(), expect.anything()), { timeout: 8000 });
    await waitFor(() => expect(screen.getByTestId('studio-save')).toBeEnabled(), { timeout: 8000 });
    expect(saved('translation')).toEqual([]);
    srv.refuseObject = false;
    await pressStudioSave();
    await waitFor(() => expect(saved('translation')).toHaveLength(1), { timeout: 8000 });
    expect(srv.saves.map(({ type }) => type)).toEqual(['object', 'translation']);
    await expectLive('Case');
  });

  it.each([
    ['en', 'Ticket'],
    ['zh-CN', '工单'],
  ] as const)('refused for a pending draft of the translation, a rename leaves the name and the translation as they were (%s)', async (language, name) => {
    // A permission set renamed in this language is not published yet: its draft holds the whole item.
    const conflict = Object.assign(new Error('moved'), { status: 409, code: 'METADATA_CONFLICT' });
    const save = mockClient.save.getMockImplementation()!;
    mockClient.getDraft.mockImplementation((async (type: string) => (type === 'translation' ? { item: {}, version: 'd0' } : null)) as never);
    mockClient.save.mockImplementation(async (type, ...rest) => {
      if (type === 'translation') throw conflict;
      return save(type, ...rest);
    });
    const said = vi.spyOn(toast, 'error');
    try {
      const input = await openSettings(language);
      await waitFor(() => expect(input).toHaveValue(name), { timeout: 8000 });
      rename(input, 'Case');
      await pressStudioSave();
      await waitFor(() => expect(JSON.stringify(said.mock.calls)).toContain(t('designer.field.translationPendingDraft', language)), { timeout: 8000 });
      expect(srv.saves).toEqual([]);
      expect(srv.object.label).toBe('Ticket');
      expect(srv.translations).toStrictEqual([itemOf('en'), itemOf('zh-CN')]);
      // What was typed stays, to be saved once the draft is published.
      expect(input).toHaveValue('Case');
    } finally {
      mockClient.getDraft.mockImplementation(async () => null);
      mockClient.save.mockImplementation(save);
      said.mockRestore();
    }
  });

  it.each([
    ['ours', 'Case', false],
    ['theirs', 'Request', false],
    ['theirs', 'Request', true],
  ])('renamed by somebody else since it was opened, and the author takes %s: the name and its translation are %s, the translation refused first: %s (ADR-0171 D5)', async (answer, label, refused) => {
    const input = await openSettings('en');
    srv.object = { ...AUTHORED, label: 'Request' };
    srv.version = 'v2';
    rename(input, 'Case');
    srv.refuseTranslation = refused;
    await pressStudioSave({ settle: false });
    await userEvent.click(await screen.findByTestId(`live-clash-${answer}`, undefined, { timeout: 8000 }));
    if (refused) {
      await waitFor(() => expect(mockClient.save).toHaveBeenCalledWith('translation', 'tiny_en', expect.anything(), expect.anything()), { timeout: 8000 });
      srv.refuseTranslation = false;
      await waitFor(() => expect(screen.getByTestId('studio-save')).toBeEnabled(), { timeout: 8000 });
      await pressStudioSave();
    }
    await waitFor(() => expect(saved('translation')).toHaveLength(1), { timeout: 8000 });
    expect(saved('object').map(({ body }) => body.label)).toEqual([label]);
    await expectLive(label);
    expect(saved('translation')[0]!.body.objects[OBJECT].label).toBe(label);
  });

  it.each(['en', 'zh-CN'] as const)('CONTROL: an app with no stored translation is saved as before (%s)', async (language) => {
    srv.translations = [];
    const input = await openSettings(language);
    expect(input).toHaveValue('Ticket');
    expect(screen.queryByTestId('studio-text-language-note')).toBeNull();
    rename(input, 'Case');
    await pressStudioSave();
    await waitFor(() => expect(saved('object')).toHaveLength(1), { timeout: 8000 });
    expect(saved('object')[0]!.body.label).toBe('Case');
    await waitFor(() => expect(screen.queryByTestId('studio-save')).toBeNull(), { timeout: 8000 });
    expect(saved('translation')).toEqual([]);
    await expectLive('Case');
  });

  it('while the translations are still read, no name can be typed: the box opens on the stored translation', async () => {
    let answer!: () => void;
    const slow = new Promise<void>((resolve) => {
      answer = resolve;
    });
    const list = mockClient.list.getMockImplementation()!;
    mockClient.list.mockImplementation(async (type: string) => {
      if (type === 'translation') await slow;
      return list(type);
    });
    try {
      await mount('zh-CN');
      await waitFor(() => expect(mockClient.list).toHaveBeenCalledWith('translation', { packageId: COPY }), { timeout: 8000 });
      expect(screen.queryByTestId('object-inspector-business')).toBeNull();
      answer();
      const panel = within(await screen.findByTestId('object-inspector-business', undefined, { timeout: 8000 }));
      expect(panel.getByLabelText(t('designer.object.label', 'zh-CN'))).toHaveValue('工单');
    } finally {
      mockClient.list.mockImplementation(list);
    }
  });

  it('translations that cannot be read are said, and no name can be typed', async () => {
    const list = mockClient.list.getMockImplementation()!;
    mockClient.list.mockImplementation(async (type: string) => {
      if (type === 'translation') throw new Error('the list was refused');
      return list(type);
    });
    try {
      await mount('zh-CN');
      await waitFor(() => expect(screen.getByTestId('studio-refusal-message')).toHaveTextContent(/^加载 .+\/tiny_ticket 失败：the list was refused$/), { timeout: 8000 });
      expect(screen.queryByTestId('object-inspector-business')).toBeNull();
    } finally {
      mockClient.list.mockImplementation(list);
    }
  });
});
