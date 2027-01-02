// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#47973 — a field renamed in Studio on an app installed as an
 * editable copy. The copy stores every language it shipped with, its source
 * language included, and a stored translation is read over the field's own
 * label, so the new name was saved and shown in no language.
 *
 * In the source language Save now changes the label and its stored translation;
 * in another language that language's stored translation alone. CONTROL: an
 * app made here, with no translation of the field, is saved as before.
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
import { I18nProvider, createI18n } from '@object-ui/i18n';
import { loadStudioCatalogue } from '@object-ui/i18n/namespaces/studio';

const COPY = 'com.example.tiny-copy';
const OBJECT = 'tiny_ticket';

const AUTHORED = {
  name: OBJECT,
  label: 'Ticket',
  sharingModel: 'private',
  fields: {
    code: { type: 'text', label: 'Code' },
    stage: { type: 'select', label: 'Stage', options: [{ value: 'new', label: 'New' }, { value: 'done', label: 'Done' }] },
  },
};
const NAMES = {
  en: { code: 'Code', stage: 'Stage', options: { new: 'New', done: 'Done' } },
  'zh-CN': { code: '编号', stage: '阶段', options: { new: '新建', done: '完成' } },
};
type Language = keyof typeof NAMES;

/** The copy's item of one language: the fields' names and a sentence of its own. */
const itemOf = (language: Language) => ({
  name: `tiny_${language === 'en' ? 'en' : 'zh_cn'}`,
  locale: language,
  objects: {
    [OBJECT]: {
      label: 'T',
      fields: { code: { label: NAMES[language].code }, stage: { label: NAMES[language].stage, options: NAMES[language].options } },
    },
  },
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
import { registerMetadataInspector } from '../metadata-admin/inspector-registry';
import { ObjectFieldInspector } from '../metadata-admin/inspectors/ObjectFieldInspector';

registerMetadataInspector('object', ObjectFieldInspector);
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

const saved = (type: string) => srv.saves.filter((s) => s.type === type);

/** Opens the field `field` in the designer's form layout, its console reading `language`. */
async function openField(field: 'code' | 'stage', language: Language, translated = true) {
  const { options, ...names } = NAMES[language];
  const instance = createI18n({
    defaultLanguage: language,
    detectBrowserLanguage: false,
    resources: { [language]: translated ? { tiny: { fields: { [OBJECT]: names }, fieldOptions: { [OBJECT]: { stage: options } } } } : {} },
  });
  render(
    <I18nProvider instance={instance}>
      <StudioSaveHarness>
        <MemoryRouter initialEntries={[`/studio/${COPY}/data`]}>
          <DataPillar objectName={OBJECT} packageId={COPY} />
        </MemoryRouter>
      </StudioSaveHarness>
    </I18nProvider>,
  );
  await userEvent.click((await screen.findAllByRole('button', { name: t('engine.studio.data.tab.form', language) }, { timeout: 8000 }))[0]!);
  const labels = [AUTHORED.fields[field].label, NAMES[language][field]];
  const card = await waitFor(
    () => {
      const found = labels.flatMap((label) => screen.queryAllByLabelText(tFormat('engine.studio.designer.fieldAria', language, { label })));
      expect(found.length).toBeGreaterThan(0);
      return found[0]!;
    },
    { timeout: 8000 },
  );
  await userEvent.click(card);
  return within(await screen.findByTestId('data-field-inspector', undefined, { timeout: 8000 }));
}

describe('a field renamed on an app installed as a copy (objectstack#47973)', () => {
  it('in the source language: the label and its stored translation change together, and nothing else does', async () => {
    const panel = await openField('code', 'en');
    const input = panel.getByTestId('field-label-input');
    expect(input).toHaveValue('Code');
    await waitFor(() => expect(mockClient.list).toHaveBeenCalledWith('translation', { packageId: COPY }));
    await userEvent.clear(input);
    await userEvent.type(input, 'Number');
    expect(input).toHaveValue('Number');
    // The sentence that the translation hides the new name is no longer true.
    expect(panel.queryByTestId('field-label-translation-hint')).toBeNull();
    await pressStudioSave();
    await waitFor(() => expect(saved('translation')).toHaveLength(1), { timeout: 8000 });
    expect(saved('object').at(-1)!.body.fields.code.label).toBe('Number');
    const expected = itemOf('en');
    expected.objects[OBJECT]!.fields.code.label = 'Number';
    expect(saved('translation')[0]).toMatchObject({ name: 'tiny_en', opts: { mode: 'draft', packageId: COPY } });
    expect(saved('translation')[0]!.body).toStrictEqual(expected);
    await waitFor(() => expect(srv.translations.find((item) => item.name === 'tiny_en')).toStrictEqual(expected));
    expect(srv.translations.find((item) => item.name === 'tiny_zh_cn')).toStrictEqual(itemOf('zh-CN'));
  });

  it('a label renamed before its translation was written with it: the panel says what readers see, until it is renamed', async () => {
    (srv.object.fields as typeof AUTHORED.fields).code.label = 'Number';
    const panel = await openField('code', 'en');
    await waitFor(() => expect(mockClient.list).toHaveBeenCalledWith('translation', { packageId: COPY }));
    expect(panel.getByTestId('field-label-input')).toHaveValue('Number');
    expect(panel.getByTestId('field-label-translation-hint')).toHaveTextContent('Code');
    await userEvent.type(panel.getByTestId('field-label-input'), ' 2');
    expect(panel.queryByTestId('field-label-translation-hint')).toBeNull();
  });

  it('in another language: its stored translation changes, and the label itself does not', async () => {
    const panel = await openField('code', 'zh-CN');
    const input = panel.getByTestId('field-label-input');
    await waitFor(() => expect(input).toHaveValue('编号'), { timeout: 8000 });
    // The panel is headed by the name its box shows.
    expect(panel.getByText('编号')).toBeInTheDocument();
    await userEvent.clear(input);
    await userEvent.type(input, '工单号');
    expect(panel.getByTestId('field-label-translated-in')).toBeInTheDocument();
    await pressStudioSave();
    await waitFor(() => expect(saved('translation')).toHaveLength(1), { timeout: 8000 });
    expect(saved('translation')[0]!.name).toBe('tiny_zh_cn');
    expect(saved('translation')[0]!.body.objects[OBJECT].fields.code).toEqual({ label: '工单号' });
    expect(saved('object')).toEqual([]);
  });

  it('an option renamed and recoloured in another language: the name is the translation, the colour the field’s', async () => {
    const panel = await openField('stage', 'zh-CN');
    await waitFor(() => expect(panel.getAllByTestId('option-label')[0]).toHaveValue('新建'), { timeout: 8000 });
    fireEvent.change(panel.getAllByTestId('option-label')[0]!, { target: { value: '待办' } });
    fireEvent.change(panel.getAllByTitle(t('designer.field.optColor', 'zh-CN'))[1]!, { target: { value: '#112233' } });
    await pressStudioSave();
    await waitFor(() => expect(saved('translation')).toHaveLength(1), { timeout: 8000 });
    expect(saved('translation')[0]!.body.objects[OBJECT].fields.stage).toEqual({ label: '阶段', options: { new: '待办', done: '完成' } });
    expect(saved('object').at(-1)!.body.fields.stage.options).toEqual([
      { value: 'new', label: 'New' },
      { value: 'done', label: 'Done', color: '#112233' },
    ]);
  });

  it('an option renamed in the source language changes in both', async () => {
    const panel = await openField('stage', 'en');
    await waitFor(() => expect(mockClient.list).toHaveBeenCalledWith('translation', { packageId: COPY }));
    await userEvent.type(panel.getAllByTestId('option-label')[0]!, 'er');
    await pressStudioSave();
    await waitFor(() => expect(saved('translation')).toHaveLength(1), { timeout: 8000 });
    expect(saved('translation')[0]!.body.objects[OBJECT].fields.stage.options).toEqual({ new: 'Newer', done: 'Done' });
    expect(saved('object').at(-1)!.body.fields.stage.options[0]).toEqual({ value: 'new', label: 'Newer' });
  });

  it('a refused object save holds the translation back: both are saved by the next Save, the object first', async () => {
    srv.refuseObject = true;
    const panel = await openField('code', 'en');
    await waitFor(() => expect(mockClient.list).toHaveBeenCalledWith('translation', { packageId: COPY }));
    await userEvent.type(panel.getByTestId('field-label-input'), ' 2');
    await pressStudioSave();
    await waitFor(() => expect(mockClient.save).toHaveBeenCalledWith('object', OBJECT, expect.anything(), expect.anything()), { timeout: 8000 });
    srv.refuseObject = false;
    await waitFor(() => expect(screen.getByTestId('studio-save')).toBeEnabled(), { timeout: 8000 });
    await pressStudioSave();
    await waitFor(() => expect(saved('translation')).toHaveLength(1), { timeout: 8000 });
    expect(srv.saves.map(({ type }) => type)).toEqual(['object', 'translation']);
  });

  it.each([
    ['ours', 'Newer', 'Status 2', false],
    ['theirs', 'Fresh', 'State', false],
    ['theirs', 'Fresh', 'State', true],
  ])('renamed by somebody else since it was opened, and the author takes %s: each name and its translation are %s and %s, the translation refused first: %s (ADR-0171 D5)', async (answer, option, label, refused) => {
    const panel = await openField('stage', 'en');
    await waitFor(() => expect(mockClient.list).toHaveBeenCalledWith('translation', { packageId: COPY }));
    const live = JSON.parse(JSON.stringify(AUTHORED)) as typeof AUTHORED;
    live.fields.stage.label = 'State';
    live.fields.stage.options[0]!.label = 'Fresh';
    srv.object = live;
    srv.version = 'v2';
    fireEvent.change(panel.getByTestId('field-label-input'), { target: { value: 'Status 2' } });
    await userEvent.type(panel.getAllByTestId('option-label')[0]!, 'er');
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
    expect(saved('object').at(-1)!.body.fields.stage).toMatchObject({ label, options: [{ value: 'new', label: option }, { value: 'done', label: 'Done' }] });
    expect(saved('translation')[0]!.body.objects[OBJECT].fields.stage).toEqual({ label, options: { new: option, done: 'Done' } });
  });

  it.each(['en', 'zh-CN'] as const)('CONTROL: an app with no stored translation is saved as before (%s)', async (language) => {
    srv.translations = [];
    const panel = await openField('code', language, false);
    // Settle on the read of the stored translations where there is one; a control holds without it too.
    await waitFor(() => expect(mockClient.list).toHaveBeenCalledWith('translation', { packageId: COPY })).catch(() => undefined);
    const input = panel.getByTestId('field-label-input');
    expect(input).toHaveValue('Code');
    await userEvent.type(input, ' 2');
    expect(panel.queryByTestId('field-label-translated-in')).toBeNull();
    await pressStudioSave();
    await waitFor(() => expect(saved('object')).toHaveLength(1), { timeout: 8000 });
    expect(saved('object')[0]!.body.fields.code.label).toBe('Code 2');
    // Every dirty buffer of the page has been sent.
    await waitFor(() => expect(screen.queryByTestId('studio-save')).toBeNull(), { timeout: 8000 });
    expect(saved('translation')).toEqual([]);
  });
});
