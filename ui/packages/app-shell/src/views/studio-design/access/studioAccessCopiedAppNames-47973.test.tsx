// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#47973 — a permission set or a position renamed in App Studio, in
 * an app installed as an editable copy, which stores a translation of the name
 * in every language it shipped with. The page shows and edits the one in the
 * session's language; its save is a draft, and so is the translation's:
 * published with the package, and given up with the set's own draft.
 */

import '@testing-library/jest-dom/vitest';
import '@objectstack/spec/security';
// Loaded by the code under test with `import()`: paid here, never inside a test's own clock.
import '@object-ui/plugin-editor';
import '@objectstack/formula';
import '@objectstack/formula/eval-permissions';
import '@objectstack/formula/formula-return';
import '@objectstack/lint';
import '@objectstack/spec/kernel';
import '@objectstack/metadata-core';
import * as React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { I18nProvider, createI18n } from '@object-ui/i18n';
import { loadStudioCatalogue } from '@object-ui/i18n/namespaces/studio';

type Body = Record<string, any>;
const COPY = 'com.example.crm-copy';
const ITEMS: Record<string, Body> = {
  'permission/crm_rep': { name: 'crm_rep', label: 'Sales rep', description: 'Edits accounts', objects: {} },
  'position/crm_lead': { name: 'crm_lead', label: 'Sales lead', permissionSets: ['crm_rep'] },
};
const itemOf = (locale: 'en' | 'zh-CN'): Body => ({
  name: locale === 'en' ? 'crm_en' : 'crm_zh_cn',
  locale,
  permissions: {
    crm_rep: locale === 'en' ? { label: 'Sales rep', description: 'Edits accounts' } : { label: '销售代表', description: '编辑客户' },
    crm_boss: { label: 'X' },
  },
  positions: { crm_lead: { label: locale === 'en' ? 'Sales lead' : '销售主管' } },
});

/** The package's rows as the server holds them, published and drafted, each with a version. */
const srv = vi.hoisted(() => ({
  published: {} as Record<string, any>,
  drafts: {} as Record<string, { body: any; version: string }>,
  versions: 0,
  /** The version of every published row. */
  live: 'p1',
  refuse: null as string | null,
  /** What the read of the translations waits for. */
  reading: null as (() => Promise<void>) | null,
  saves: [] as string[],
}));
const client = vi.hoisted(() => {
  const copy = <T,>(doc: T): T => JSON.parse(JSON.stringify(doc)) as T;
  const rows = (of: Record<string, unknown>, type: string) => Object.keys(of).filter((key) => key.startsWith(`${type}/`));
  const conflict = () => Object.assign(new Error('moved'), { status: 409, code: 'METADATA_CONFLICT' });
  const pinned = (key: string, { ifMatch, ifNoneMatch }: { ifMatch?: string; ifNoneMatch?: string }) => {
    const version = srv.drafts[key]?.version;
    if ((ifMatch && ifMatch !== version) || (ifNoneMatch && version)) throw conflict();
  };
  return {
    list: vi.fn(async (type: string) => {
      if (type === 'translation') await srv.reading?.();
      return rows(srv.published, type).map((key) => copy(srv.published[key]));
    }),
    listDrafts: vi.fn(async ({ type }: { type?: string } = {}) => rows(srv.drafts, type ?? '').map((key) => ({ type, name: key.split('/')[1] }))),
    layered: vi.fn(async (type: string, name: string) => {
      const doc = srv.published[`${type}/${name}`] ?? null;
      return { code: null, overlay: copy(doc), effective: copy(doc), draft: copy(srv.drafts[`${type}/${name}`]?.body ?? null), deletable: true, overlayVersion: doc ? srv.live : null };
    }),
    getDraft: vi.fn(async (type: string, name: string) => {
      const draft = srv.drafts[`${type}/${name}`];
      return draft ? { type, name, item: copy(draft.body), version: draft.version } : null;
    }),
    save: vi.fn(async (type: string, name: string, body: unknown, options: Body) => {
      const key = `${type}/${name}`;
      if (srv.refuse === type) throw Object.assign(new Error(`the ${type} was refused`), { status: 422 });
      if (options.mode !== 'draft') throw new Error('not a draft');
      pinned(key, options);
      srv.drafts[key] = { body: copy(body), version: `v${++srv.versions}` };
      srv.saves.push(key);
      return { type, name, version: srv.drafts[key]!.version, state: 'draft' };
    }),
    publish: vi.fn(),
    reset: vi.fn(async (type: string, name: string, options: Body) => {
      const key = `${type}/${name}`;
      if (options.state !== 'draft') throw new Error('not a draft');
      pinned(key, options);
      delete srv.drafts[key];
      return { reset: true };
    }),
    references: vi.fn(async () => []),
  };
});
vi.mock('../../metadata-admin/useMetadata.js', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useMetadataClient: () => client,
}));
vi.mock('../../../layout/designModeMenuSave.js', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  fetchDeploymentLocales: async () => ({ codes: ['en', 'zh-CN'], defaultLocale: 'en', sourceLocale: 'en' }),
}));
vi.mock('../../../providers/MetadataProvider.js', () => {
  const none = { items: [], loading: false, error: null };
  return { useMetadataType: () => none };
});
vi.mock('../../metadata-admin/inspectors/objectPickerClosure.js', () => ({ usePackageObjectClosure: () => null }));
vi.mock('../../../services/suggestedBindingsApi.js', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  listSuggestedBindings: async () => [],
}));
vi.mock('@object-ui/react', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAdapter: () => null,
}));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), message: vi.fn(), error: vi.fn(), info: vi.fn() } }));

import { toast } from 'sonner';
import { StudioAccessSetPage } from './StudioAccessSetPage.js';
import { StudioAccessPositionPage } from './StudioAccessPositionPage.js';
import { accessLabelOf } from './studioAccessModel.js';
import { useStudioAccessSets } from './useStudioAccessSets.js';

await loadStudioCatalogue('zh');

/** The page over the section's own list read, whose names are drawn beside it. */
function Section({ type }: { type: 'permission' | 'position' }) {
  const data = useStudioAccessSets(COPY);
  const own = { packageId: COPY, data, readOnlyReason: null, customized: false } as const;
  return (
    <>
      <div data-testid="listed">{[...data.sets, ...data.positions].map(accessLabelOf).join(' | ')}</div>
      {type === 'permission' ? <StudioAccessSetPage {...own} name="crm_rep" /> : <StudioAccessPositionPage {...own} name="crm_lead" />}
    </>
  );
}

const KINDS = [
  { type: 'permission', key: 'permission/crm_rep', group: 'permissions', name: 'crm_rep', slug: 'set', query: 'access-sets?set=crm_rep' },
  { type: 'position', key: 'position/crm_lead', group: 'positions', name: 'crm_lead', slug: 'position', query: 'access-positions?position=crm_lead&tab=definition' },
] as const;
type Kind = (typeof KINDS)[number];
const LANGUAGES = [
  { language: 'en', item: 'translation/crm_en', other: 'translation/crm_zh_cn' },
  { language: 'zh-CN', item: 'translation/crm_zh_cn', other: 'translation/crm_en' },
] as const;
const CASES = KINDS.flatMap((kind) => LANGUAGES.map((of) => ({ ...kind, ...of })));
const WAIT = { timeout: 8000 };

beforeEach(() => {
  srv.published = { ...ITEMS, 'translation/crm_en': itemOf('en'), 'translation/crm_zh_cn': itemOf('zh-CN') };
  srv.drafts = {};
  srv.live = 'p1';
  srv.refuse = null;
  srv.reading = null;
  srv.saves.length = 0;
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

function mount({ type, query }: Kind, language: string) {
  const instance = createI18n({ defaultLanguage: language, detectBrowserLanguage: false, resources: { [language]: {} } });
  render(
    <I18nProvider instance={instance}>
      <MemoryRouter initialEntries={[`/studio/${COPY}/${query}`]}>
        <Routes>
          <Route path="/studio/:packageId/*" element={<Section type={type} />} />
        </Routes>
      </MemoryRouter>
    </I18nProvider>,
  );
}
async function open(kind: Kind, language: string, shown: string) {
  mount(kind, language);
  await waitFor(() => expect(screen.getByTestId(`studio-access-${kind.slug}-title`)).toHaveTextContent(shown), WAIT);
}

/** Type a new name where the page edits it; answers the line said over the box. */
async function rename({ type }: Kind, from: string, to: string): Promise<string | null> {
  if (type === 'permission') {
    await waitFor(() => expect(screen.getByTestId('studio-access-set-edit')).toBeEnabled(), WAIT);
    fireEvent.click(screen.getByTestId('studio-access-set-edit'));
    const dialog = await screen.findByTestId('studio-access-set-edit-dialog');
    const input = within(dialog).getByDisplayValue(from);
    const note = screen.queryByTestId('studio-access-text-language-note')?.textContent ?? null;
    fireEvent.change(input, { target: { value: to } });
    fireEvent.click(screen.getByTestId('studio-access-set-edit-done'));
    return note;
  }
  const input = await screen.findByTestId('studio-access-position-label', undefined, WAIT);
  expect(input).toHaveValue(from);
  const note = screen.queryByTestId('studio-access-text-language-note')?.textContent ?? null;
  fireEvent.change(input, { target: { value: to } });
  return note;
}
/** Every title the page draws from now on, each once in a row. */
function titlesOf({ slug }: Kind): string[] {
  const seen: string[] = [];
  const note = () => {
    const title = screen.queryByTestId(`studio-access-${slug}-title`)?.textContent;
    if (title && seen.at(-1) !== title) seen.push(title);
  };
  note();
  new MutationObserver(note).observe(document.body, { subtree: true, childList: true, characterData: true });
  return seen;
}
async function save({ slug }: Kind) {
  await waitFor(() => expect(screen.getByTestId(`studio-access-${slug}-save`)).toBeEnabled(), WAIT);
  fireEvent.click(screen.getByTestId(`studio-access-${slug}-save`));
}
async function discard({ slug }: Kind) {
  fireEvent.click(await screen.findByTestId(`studio-access-${slug}-discard-draft`, undefined, WAIT));
  const dialog = await screen.findByTestId(slug === 'set' ? 'studio-access-discard-confirm' : 'studio-access-position-discard-confirm');
  fireEvent.click(within(dialog).getAllByRole('button').find((b) => b.className.includes('destructive')) ?? within(dialog).getAllByRole('button').at(-1)!);
}
const nameIn = (kind: Kind, language: string) => srv.published[language === 'en' ? 'translation/crm_en' : 'translation/crm_zh_cn'][kind.group][kind.name].label as string;

describe('a permission set or position renamed in an app installed as a copy (objectstack#47973)', () => {
  it.each(CASES)('$type in $language: the draft holds the name, and the one translation item that holds it has a draft too', async (kind) => {
    const before = nameIn(kind, kind.language);
    const published = JSON.stringify(srv.published);
    await open(kind, kind.language, before);
    const note = await rename(kind, before, 'New');
    if (kind.language === 'en') expect(note).toBeNull();
    else expect(note).toContain('中文');
    const titles = titlesOf(kind);
    await save(kind);
    await waitFor(() => expect(srv.saves).toEqual([kind.key, kind.item]), WAIT);
    // The name of the item itself is the source language's.
    expect(srv.drafts[kind.key]!.body).toEqual({ ...ITEMS[kind.key], ...(kind.language === 'en' ? { label: 'New' } : {}) });
    const expected = JSON.parse(JSON.stringify(srv.published[kind.item]));
    expected[kind.group][kind.name].label = 'New';
    expect(srv.drafts[kind.item]!.body).toStrictEqual(expected);
    // Nothing is live before the package is published.
    expect(client.publish).not.toHaveBeenCalled();
    expect(JSON.stringify(srv.published)).toBe(published);
    // The page and its list show the draft's name in that language.
    await waitFor(() => expect(screen.getByTestId(`studio-access-${kind.slug}-title`)).toHaveTextContent('New'), WAIT);
    await waitFor(() => expect(screen.getByTestId('listed')).toHaveTextContent('New'), WAIT);
    // The old name does not come back while the page reads again.
    expect(titles).toEqual(['New']);
  });

  it.each(CASES)('$type in $language: giving the draft up gives its translation up, and keeps another set’s', async (kind) => {
    const before = nameIn(kind, kind.language);
    await open(kind, kind.language, before);
    await rename(kind, before, 'New');
    await save(kind);
    await waitFor(() => expect(srv.saves).toEqual([kind.key, kind.item]), WAIT);
    // Another set's name is drafted in the same item meanwhile.
    srv.drafts[kind.item]!.body.permissions.crm_boss.label = 'Boss';
    srv.drafts[kind.item]!.version = 'other';
    await discard(kind);
    await waitFor(() => expect(srv.drafts[kind.key]).toBeUndefined(), WAIT);
    const expected = JSON.parse(JSON.stringify(srv.published[kind.item]));
    expected.permissions.crm_boss.label = 'Boss';
    expect(srv.drafts[kind.item]!.body).toStrictEqual(expected);
  });

  it.each(KINDS)('$type: a name drafted in two languages is given up in both, and no empty draft is left', async (kind) => {
    srv.drafts = Object.fromEntries(
      [kind.key, 'translation/crm_en', 'translation/crm_zh_cn'].map((key) => {
        const body = JSON.parse(JSON.stringify(srv.published[key]));
        if (body[kind.group]) body[kind.group][kind.name].label = 'New';
        return [key, { body, version: `of ${key}` }];
      }),
    );
    await open(kind, 'en', 'New');
    await discard(kind);
    await waitFor(() => expect(srv.drafts).toEqual({}), WAIT);
    await waitFor(() => expect(screen.getByTestId(`studio-access-${kind.slug}-title`)).toHaveTextContent(nameIn(kind, 'en')), WAIT);
  });

  it('a second name goes onto the draft that is pending, and what somebody saved there meanwhile stays', async () => {
    const [kind] = KINDS;
    await open(kind, 'zh-CN', '销售代表');
    await rename(kind, '销售代表', '代表');
    const body = itemOf('zh-CN');
    body.positions.crm_lead.label = '主管';
    srv.drafts['translation/crm_zh_cn'] = { body, version: 'theirs' };
    await save(kind);
    await waitFor(() => expect(srv.saves).toContain('translation/crm_zh_cn'), WAIT);
    const drafted = srv.drafts['translation/crm_zh_cn']!.body;
    expect(drafted.positions.crm_lead.label).toBe('主管');
    expect(drafted.permissions.crm_rep).toEqual({ label: '代表', description: '编辑客户' });
  });

  it.each(KINDS)('$type: no name can be typed before the translations are read, and a read that failed is said', async (kind) => {
    const own = nameIn(kind, 'en');
    const box = async () => {
      if (kind.type === 'position') return screen.findByTestId('studio-access-position-label', undefined, WAIT);
      await waitFor(() => expect(screen.getByTestId('studio-access-set-edit')).toBeEnabled(), WAIT);
      fireEvent.click(screen.getByTestId('studio-access-set-edit'));
      return screen.findByLabelText('名称', undefined, WAIT);
    };
    const now = () => (kind.type === 'position' ? screen.getByTestId('studio-access-position-label') : screen.getByLabelText('名称'));
    let answer!: () => void;
    const slow = new Promise<void>((resolve) => {
      answer = resolve;
    });
    srv.reading = () => slow;
    await open(kind, 'zh-CN', own);
    expect(await box()).toBeDisabled();
    answer();
    await waitFor(() => expect(now()).toBeEnabled(), WAIT);
    expect(now()).toHaveValue(nameIn(kind, 'zh-CN'));
    cleanup();
    srv.reading = () => Promise.reject(new Error('the list was refused'));
    await open(kind, 'zh-CN', own);
    expect(await box()).toBeDisabled();
    await waitFor(() => expect(screen.getByTestId('studio-refusal-message')).toHaveTextContent('the list was refused'), WAIT);
    expect(now()).toBeDisabled();
    srv.reading = null;
    fireEvent.click(screen.getByTestId('own-texts-retry'));
    await waitFor(() => expect(now()).toBeEnabled(), WAIT);
    expect(now()).toHaveValue(nameIn(kind, 'zh-CN'));
  });

  it.each(KINDS)('$type: a refused translation is said, and the name typed stays to be saved again', async (kind) => {
    srv.refuse = 'translation';
    const before = nameIn(kind, 'zh-CN');
    await open(kind, 'zh-CN', before);
    await rename(kind, before, '新名');
    await save(kind);
    await waitFor(() => expect(screen.getByTestId(`studio-access-${kind.slug}-save-error`)).toHaveTextContent('the translation was refused'), WAIT);
    expect(screen.getByTestId(`studio-access-${kind.slug}-title`)).toHaveTextContent('新名');
    srv.refuse = null;
    await save(kind);
    await waitFor(() => expect(srv.drafts['translation/crm_zh_cn']?.body[kind.group][kind.name].label).toBe('新名'), WAIT);
  });

  /** Somebody else publishes `change` of the item, and a name of another set in both languages. */
  const publishedElsewhere = (kind: Kind, change: Body) => {
    srv.published[kind.key] = { ...srv.published[kind.key], ...change };
    for (const key of ['translation/crm_en', 'translation/crm_zh_cn']) {
      srv.published[key] = JSON.parse(JSON.stringify(srv.published[key]));
      srv.published[key].permissions.crm_boss.label = 'Boss';
    }
    srv.live = 'p2';
  };

  it.each(CASES)('$type in $language: what somebody else published while the name was edited stays, and so does the translation (ADR-0171 D5)', async (kind) => {
    const before = nameIn(kind, kind.language);
    await open(kind, kind.language, before);
    await rename(kind, before, 'New');
    const theirs: Body = kind.type === 'permission' ? { objects: { crm_lead: { allowRead: true } } } : { permissionSets: ['crm_rep', 'crm_boss'] };
    publishedElsewhere(kind, theirs);
    await save(kind);
    await waitFor(() => expect(srv.saves).toEqual([kind.key, kind.item]), WAIT);
    expect(srv.drafts[kind.key]!.body).toEqual({ ...ITEMS[kind.key], ...theirs, ...(kind.language === 'en' ? { label: 'New' } : {}) });
    const drafted = srv.drafts[kind.item]!.body;
    expect(drafted[kind.group][kind.name].label).toBe('New');
    expect(drafted.permissions.crm_boss.label).toBe('Boss');
    await waitFor(() => expect(toast.info).toHaveBeenCalledTimes(1), WAIT);
  });

  it.each(
    KINDS.flatMap((kind) =>
      ([['ours', 'New'], ['theirs', 'Theirs']] as const).flatMap(([answer, label]) => [false, true].map((refused) => ({ ...kind, answer, label, refused }))),
    ),
  )('$type: renamed by somebody else too, and the author takes $answer: the name and its translation are $label, the translation refused first: $refused', async (kind) => {
    await open(kind, 'en', nameIn(kind, 'en'));
    await rename(kind, nameIn(kind, 'en'), 'New');
    publishedElsewhere(kind, { label: 'Theirs' });
    await save(kind);
    fireEvent.click(await screen.findByTestId('live-clash-cancel', undefined, WAIT));
    await waitFor(() => expect(screen.queryByTestId('live-clash-dialog')).toBeNull());
    expect(srv.drafts).toEqual({});
    expect(screen.getByTestId(`studio-access-${kind.slug}-title`)).toHaveTextContent('New');
    if (kind.refused) srv.refuse = 'translation';
    await save(kind);
    fireEvent.click(await screen.findByTestId(`live-clash-${kind.answer}`, undefined, WAIT));
    if (kind.refused) {
      await waitFor(() => expect(screen.getByTestId(`studio-access-${kind.slug}-save-error`)).toHaveTextContent('the translation was refused'), WAIT);
      // The item's draft is in: the page says so, and offers to give it up.
      await screen.findByTestId(`studio-access-${kind.slug}-discard-draft`, undefined, WAIT);
      expect(srv.drafts['translation/crm_en']).toBeUndefined();
      srv.refuse = null;
      // Answered once: the next save asks nothing.
      await save(kind);
    }
    await waitFor(() => expect(srv.drafts['translation/crm_en']?.body[kind.group][kind.name].label).toBe(kind.label), WAIT);
    expect(srv.drafts[kind.key]!.body).toEqual({ ...ITEMS[kind.key], label: kind.label });
    expect(screen.queryByTestId('live-clash-dialog')).toBeNull();
    await waitFor(() => expect(screen.getByTestId(`studio-access-${kind.slug}-title`)).toHaveTextContent(kind.label), WAIT);
  });

  it.each(KINDS.flatMap((kind) => ['en', 'zh-CN'].map((language) => ({ ...kind, language }))))(
    'CONTROL: $type in $language, in an app with no stored translation, is saved as before',
    async (kind) => {
      delete srv.published['translation/crm_en'];
      delete srv.published['translation/crm_zh_cn'];
      await open(kind, kind.language, ITEMS[kind.key]!.label);
      expect(await rename(kind, ITEMS[kind.key]!.label, 'New')).toBeNull();
      await save(kind);
      await waitFor(() => expect(srv.saves).toEqual([kind.key]), WAIT);
      expect(srv.drafts[kind.key]!.body).toEqual({ ...ITEMS[kind.key], label: 'New' });
    },
  );
});
