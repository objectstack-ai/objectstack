// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#43802 — Studio's Customize editor saves a name typed in another
 * language than the source language as a draft of that language's translation,
 * beside the item's own draft, and never as the text every language reads. The
 * rules themselves are `itemTextBuffer-43802`'s.
 */

import * as React from 'react';
import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { I18nProvider } from '@object-ui/i18n';
import '@objectstack/lint';
import '@objectstack/formula';
import '@objectstack/formula/eval-permissions';
import '@objectstack/formula/formula-return';
import '@objectstack/metadata-core';

const BASE = 'com.example.hotcrm';
const PAIR = 'com.example.hotcrm.custom';
const TRANSLATION = 'metrics_dataset_zh_cn';

type Doc = Record<string, unknown>;
const srv = vi.hoisted(() => ({
  /** Drafts by `type/name`, all in the pair. */
  drafts: new Map<string, Record<string, unknown>>(),
  saves: [] as Array<{ item: string; body: Record<string, unknown>; opts: Record<string, unknown> }>,
  /** The pair's published items. */
  live: new Map<string, Record<string, unknown>>(),
  /** Drafts published and discarded, in order. */
  went: [] as string[],
  refuse: '' as string,
  /** Holds the call it names (`publish translation`, `save dataset`) open until released. */
  gate: null as { readonly call: string; readonly open: Promise<void> } | null,
}));
const passGate = vi.hoisted(() => async (call: string) => {
  if (srv.gate?.call === call) await srv.gate.open;
});
const METRICS = { name: 'metrics', label: 'Metrics', object: 'task', measures: [{ name: 'count', label: 'Tasks', aggregate: 'count' }] };
const METRICS_ZH = { ...METRICS, label: '指标', measures: [{ ...METRICS.measures[0], label: '任务数' }] };

const mockClient = vi.hoisted(() => ({
  // Published rows only, as the door serves them.
  list: vi.fn(async (type: string) => [...srv.live].filter(([key]) => key.startsWith(`${type}/`)).map(([, body]) => body)),
  listDrafts: vi.fn(async (opts: { type?: string } = {}) =>
    [...srv.drafts.keys()].map((key) => key.split('/')).filter(([type]) => !opts.type || type === opts.type).map(([type, name]) => ({ type, name })),
  ),
  get: vi.fn(async (): Promise<unknown> => null),
  getDraft: vi.fn(async (type: string, name: string) => {
    const item = srv.drafts.get(`${type}/${name}`);
    return item ? { type, name, item: structuredClone(item), version: 'v1' } : null;
  }),
  layered: vi.fn(async (_type: string, _name: string, _opts?: unknown): Promise<unknown> => null),
  save: vi.fn(async (type: string, name: string, body: Record<string, unknown>, opts: Record<string, unknown>) => {
    if (srv.refuse === type) throw new Error('refused');
    await passGate(`save ${type}`);
    srv.saves.push({ item: `${type}/${name}`, body: structuredClone(body), opts: { ...opts } });
    srv.drafts.set(`${type}/${name}`, structuredClone(body));
    return { success: true, version: `v${srv.saves.length + 1}`, state: 'draft' };
  }),
  references: vi.fn(async (): Promise<unknown[]> => []),
  history: vi.fn(async () => ({ events: [] })),
  publish: vi.fn(async (type: string, name: string, _opts?: Record<string, unknown>) => {
    if (srv.refuse === `publish ${type}`) throw new Error('refused');
    await passGate(`publish ${type}`);
    srv.live.set(`${type}/${name}`, srv.drafts.get(`${type}/${name}`)!);
    srv.drafts.delete(`${type}/${name}`);
    srv.went.push(`publish ${type}/${name}`);
    return { success: true, version: 'live' };
  }),
  reset: vi.fn(async (type: string, name: string, opts?: Record<string, unknown>) => {
    if (opts?.state === 'draft') srv.drafts.delete(`${type}/${name}`);
    else srv.live.delete(`${type}/${name}`);
    srv.went.push(`${opts?.state === 'draft' ? 'discard' : 'remove'} ${type}/${name}`);
    return { success: true };
  }),
}));
vi.mock('../../layout/designModeMenuSave', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  fetchDeploymentLocales: async () => ({ codes: ['en', 'zh-CN'], defaultLocale: 'en', sourceLocale: 'en' }),
}));
vi.mock('../metadata-admin/useMetadata', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../metadata-admin/useMetadata')>()),
  useMetadataClient: () => mockClient,
  useMetadataTypes: () => ({ loading: false, error: null, entries: [] }),
}));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() } }));

import { loadStudioCatalogue } from '@object-ui/i18n/namespaces/studio';
import { StudioBundleItemEditor } from './StudioBundleItemEditor';
import type { StudioBaseCustomization } from './StudioDesignSurface';
import { registerMetadataDefaultInspector, type MetadataDefaultInspectorProps } from '../metadata-admin/default-inspector-registry';

await loadStudioCatalogue('zh');

/** The designer slot: the name box, and an edit that is no name. */
function Designer({ draft, onPatch, readOnly }: MetadataDefaultInspectorProps) {
  const measures = (draft.measures ?? []) as Doc[];
  return (
    <div data-testid="designer" data-readonly={String(!!readOnly)}>
      <input aria-label="name" value={String(draft.label ?? '')} onChange={(e) => onPatch({ label: e.target.value })} />
      <output data-testid="measure">{String(measures[0]?.label)}</output>
      <button onClick={() => onPatch({ measures: measures.map((m) => ({ ...m, aggregate: 'sum' })) })}>sum</button>
    </div>
  );
}

beforeAll(() => registerMetadataDefaultInspector('dataset', Designer));
beforeEach(() => {
  srv.drafts.clear();
  srv.live.clear();
  srv.saves.length = 0;
  srv.went.length = 0;
  srv.refuse = '';
  srv.gate = null;
  mockClient.get.mockImplementation(async () => structuredClone(METRICS_ZH));
  mockClient.layered.mockImplementation(async (type, name) => {
    const code = type === 'dataset' ? structuredClone(METRICS) : null;
    const overlay = structuredClone(srv.live.get(`${type}/${name}`) ?? null);
    if (!code && !overlay) throw Object.assign(new Error('Not found'), { status: 404 });
    const draft = structuredClone(srv.drafts.get(`${type}/${name}`) ?? null);
    return { code, overlay, overlayScope: overlay ? 'env' : null, effective: overlay ?? code, draft };
  });
  vi.stubGlobal('fetch', vi.fn(async () => new Response('[]', { headers: { 'content-type': 'application/json' } })));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function Host({ language, readOnly, onDraftSaved }: { language: string; readOnly: boolean; onDraftSaved: (saved?: { type: string; name: string }) => void }) {
  const [pairId, setPairId] = React.useState<string | null>(null);
  const [name, setName] = React.useState('metrics');
  const customization = {
    base: BASE,
    baseLabel: 'HotCRM',
    basedOn: '4.0.0',
    walled: false,
    pairId,
    ensure: async () => {
      setPairId(PAIR);
      return PAIR;
    },
    marks: { status: 'off' },
  } as unknown as StudioBaseCustomization;
  return (
    <I18nProvider config={{ defaultLanguage: language, detectBrowserLanguage: false }} persistLanguage={false}>
      <button onClick={() => setName('metrics_two')}>next item</button>
      <StudioBundleItemEditor
        packageId={BASE}
        type="dataset"
        name={name}
        readOnly={readOnly}
        customization={readOnly ? customization : null}
        basePath={`/studio/${BASE}/metadata`}
        onDraftSaved={onDraftSaved}
      />
    </I18nProvider>
  );
}
async function open(language = 'zh-CN', readOnly = true) {
  const onDraftSaved = vi.fn();
  render(
    <MemoryRouter initialEntries={[`/studio/${BASE}/metadata/dataset/metrics`]}>
      <Host language={language} readOnly={readOnly} onDraftSaved={onDraftSaved} />
    </MemoryRouter>,
  );
  if (readOnly) fireEvent.click(await screen.findByTestId('studio-customize', undefined, { timeout: 8000 }));
  await waitFor(() => expect(screen.getByTestId('designer')).toHaveAttribute('data-readonly', 'false'), { timeout: 8000 });
  return onDraftSaved;
}
const box = () => screen.getByLabelText<HTMLInputElement>('name');
const type = (text: string) => fireEvent.change(box(), { target: { value: text } });
const saved = (n: number) => waitFor(() => expect(srv.saves).toHaveLength(n), { timeout: 5000 });
const translation = (label: string) => ({ name: TRANSLATION, locale: 'zh-CN', datasets: { metrics: { label } } });

describe('a name typed in a Chinese console', () => {
  it('is saved as the Chinese translation, then the item is customized with its name as it was', async () => {
    const onDraftSaved = await open();
    expect(box().value).toBe('指标');
    expect(screen.getByTestId('measure')).toHaveTextContent('任务数');
    expect(screen.getByTestId('studio-bundle-editor-language-note')).toHaveTextContent('新名称只在中文');
    type('任务数据');
    expect(box().value).toBe('任务数据');
    await saved(2);
    expect(srv.saves.map(({ item, opts }) => [item, opts])).toEqual([
      [`translation/${TRANSLATION}`, { mode: 'draft', packageId: PAIR, surface: 'studio', ifNoneMatch: '*' }],
      ['dataset/metrics', { mode: 'draft', packageId: PAIR, surface: 'studio', ifNoneMatch: '*' }],
    ]);
    expect(srv.saves[0].body).toEqual(translation('任务数据'));
    expect(srv.saves[1].body).toEqual({ ...METRICS, overrides: { package: BASE, basedOn: '4.0.0' } });
    expect(onDraftSaved.mock.calls).toEqual([[{ type: 'translation', name: TRANSLATION }], [{ type: 'dataset', name: 'metrics' }]]);
    expect(box().value).toBe('任务数据');
  });

  it('typed again, writes the translation alone, on top of the draft it wrote', async () => {
    await open();
    type('任务数据');
    await saved(2);
    await waitFor(() => expect(screen.getByTestId('studio-override-chip')).toBeInTheDocument());
    type('任务指标');
    await saved(3);
    expect(srv.saves[2]).toEqual({
      item: `translation/${TRANSLATION}`,
      body: translation('任务指标'),
      opts: { mode: 'draft', packageId: PAIR, surface: 'studio', ifMatch: 'v2' },
    });
  });

  it('refused, leaves the item unwritten and keeps the edit', async () => {
    await open();
    srv.refuse = 'translation';
    type('任务数据');
    await waitFor(() => expect(screen.getByTestId('studio-bundle-editor-error')).toHaveTextContent('refused'), { timeout: 5000 });
    expect(srv.saves).toEqual([]);
    expect(box().value).toBe('任务数据');
  });

  it('CONTROL: an edit that is no name saves the item alone, with no Chinese in it', async () => {
    await open();
    fireEvent.click(screen.getByRole('button', { name: 'sum' }));
    await saved(1);
    expect(srv.saves[0].item).toBe('dataset/metrics');
    expect(srv.saves[0].body).toMatchObject({ label: 'Metrics', measures: [{ name: 'count', label: 'Tasks', aggregate: 'sum' }] });
  });
});

describe('published or discarded on the item’s own page', () => {
  const press = async (testId: string) => {
    await waitFor(() => expect(screen.getByTestId(testId)).toBeEnabled());
    fireEvent.click(screen.getByTestId(testId));
  };
  const renamed = async () => {
    await open();
    type('任务数据');
    await saved(2);
  };

  it('the Chinese name goes live with the item', async () => {
    await renamed();
    await press('studio-item-draft-publish');
    await waitFor(() => expect(srv.went).toEqual([`publish translation/${TRANSLATION}`, 'publish dataset/metrics']));
    expect(mockClient.publish.mock.calls.slice(-2).map(([, , opts]) => opts)).toMatchObject([
      { packageId: PAIR, draftVersion: 'v2' },
      { packageId: PAIR, draftVersion: 'v3' },
    ]);
    await waitFor(() => expect(screen.queryByTestId('studio-item-draft')).toBeNull());
    expect(box().value).toBe('任务数据');
  });

  it('a later edit of the name alone publishes the translation alone', async () => {
    await renamed();
    await press('studio-item-draft-publish');
    await waitFor(() => expect(srv.went).toHaveLength(2));
    await waitFor(() => expect(screen.queryByTestId('studio-item-draft')).toBeNull());
    type('任务指标');
    await saved(3);
    expect(srv.saves[2]).toMatchObject({ item: `translation/${TRANSLATION}`, opts: { ifNoneMatch: '*' } });
    await press('studio-item-draft-publish');
    await waitFor(() => expect(srv.went.slice(2)).toEqual([`publish translation/${TRANSLATION}`]));
    await waitFor(() => expect(screen.queryByTestId('studio-item-draft')).toBeNull());
  });

  it('refused for the translation, the item is not published ahead of it', async () => {
    await renamed();
    srv.refuse = 'publish translation';
    await press('studio-item-draft-publish');
    expect(await screen.findByText(/refused/)).toBeInTheDocument();
    expect(srv.went).toEqual([]);
    expect(screen.getByTestId('studio-item-draft')).toBeInTheDocument();
  });

  it('discarded, the Chinese name goes with the item', async () => {
    await renamed();
    await press('studio-item-draft-discard');
    await press('studio-item-draft-confirm-discard');
    await waitFor(() => expect(srv.went).toEqual([`discard translation/${TRANSLATION}`, 'discard dataset/metrics']));
    await waitFor(() => expect(screen.queryByTestId('studio-item-draft')).toBeNull(), { timeout: 5000 });
    await waitFor(() => expect(screen.getByTestId('measure')).toHaveTextContent('任务数'));
    await waitFor(() => expect(box().value).toBe('指标'));
  });
});

describe('moved to the next item while it runs', () => {
  const OTHER = 'metrics_two_dataset_zh_cn';
  const renamed = async () => {
    // The next item's own draft: nothing done here may touch it.
    srv.drafts.set(`translation/${OTHER}`, { name: OTHER, locale: 'zh-CN', datasets: { metrics_two: { label: '另一个' } } });
    await open();
    type('任务数据');
    await saved(2);
    await waitFor(() => expect(screen.getByTestId('studio-item-draft-publish')).toBeEnabled());
  };
  const hold = (call: string) => {
    let release!: () => void;
    srv.gate = { call, open: new Promise<void>((done) => { release = done; }) };
    return release;
  };
  const moveOn = async () => {
    fireEvent.click(screen.getByRole('button', { name: 'next item' }));
    await waitFor(() => expect(box().value).toBe('另一个'), { timeout: 5000 });
  };

  it('Publish still publishes the item after its translation', async () => {
    await renamed();
    const release = hold('publish translation');
    fireEvent.click(screen.getByTestId('studio-item-draft-publish'));
    await waitFor(() => expect(mockClient.publish).toHaveBeenLastCalledWith('translation', TRANSLATION, expect.anything()));
    await moveOn();
    release();
    await waitFor(() => expect(srv.went).toEqual([`publish translation/${TRANSLATION}`, 'publish dataset/metrics']));
    expect(mockClient.publish.mock.calls.at(-1)![2]).toMatchObject({ packageId: PAIR, draftVersion: 'v3' });
    expect([...srv.drafts.keys()]).toEqual([`translation/${OTHER}`]);
    expect(screen.getByTestId('studio-item-draft')).toBeInTheDocument();
  });

  it('Discard drops the drafts of the item it was asked for, the one a running save writes included', async () => {
    await renamed();
    const release = hold('save translation');
    mockClient.save.mockClear();
    type('任务指标');
    await waitFor(() => expect(mockClient.save).toHaveBeenCalledTimes(1), { timeout: 5000 });
    fireEvent.click(screen.getByTestId('studio-item-draft-discard'));
    fireEvent.click(await screen.findByTestId('studio-item-draft-confirm-discard'));
    await moveOn();
    expect(srv.went).toEqual([]);
    release();
    await waitFor(() => expect(srv.went).toEqual([`discard translation/${TRANSLATION}`, 'discard dataset/metrics']));
    expect([...srv.drafts.keys()]).toEqual([`translation/${OTHER}`]);
    expect(box().value).toBe('另一个');
    expect(screen.getByTestId('studio-item-draft')).toBeInTheDocument();
  });
});

describe('Restore', () => {
  const JAPANESE = 'metrics_dataset_ja';
  const restore = async () => {
    await waitFor(() => expect(screen.getByTestId('studio-override-chip')).toBeEnabled());
    fireEvent.click(screen.getByTestId('studio-override-chip'));
    await waitFor(() => expect(screen.getByTestId('studio-override-restore')).toBeEnabled());
    fireEvent.click(screen.getByTestId('studio-override-restore'));
    fireEvent.click(await screen.findByTestId('studio-restore-original-confirm'));
  };
  /** Another language's name of the item, another item's, and one somebody named themselves. */
  const others = (into: Map<string, Doc>) => {
    into.set(`translation/${JAPANESE}`, { name: JAPANESE, locale: 'ja', datasets: { metrics: { label: '指標' } } });
    into.set('translation/metrics_dataset_two_dataset_ja', { name: 'metrics_dataset_two_dataset_ja', locale: 'ja' });
    into.set('translation/crm_zh', { name: 'crm_zh', locale: 'zh-CN' });
  };
  const LEFT = ['translation/metrics_dataset_two_dataset_ja', 'translation/crm_zh'];

  it('before the first publish drops the names typed, in every language', async () => {
    await open();
    others(srv.drafts);
    type('任务数据');
    await saved(2);
    await restore();
    await waitFor(() => expect([...srv.drafts.keys()]).toEqual(LEFT));
    await waitFor(() => expect(box().value).toBe('指标'), { timeout: 5000 });
    await waitFor(() => expect(screen.queryByTestId('studio-item-draft')).toBeNull());
    // Nothing of them was live, so no published row was asked away.
    expect(srv.went.filter((call) => call.startsWith('remove translation/'))).toEqual([]);
  });

  it('after it removes the published ones, and a draft over one', async () => {
    await open();
    others(srv.live);
    type('任务数据');
    await saved(2);
    fireEvent.click(screen.getByTestId('studio-item-draft-publish'));
    await waitFor(() => expect(srv.went).toHaveLength(2));
    await waitFor(() => expect(screen.queryByTestId('studio-item-draft')).toBeNull());
    type('任务指标');
    await saved(3);
    await restore();
    await waitFor(() => expect(srv.went.at(-1)).toBe('remove dataset/metrics'));
    expect([...srv.drafts.keys()]).toEqual([]);
    expect([...srv.live.keys()]).toEqual(LEFT);
    await waitFor(() => expect(box().value).toBe('指标'), { timeout: 5000 });
  });
});

it('the translation is not listed among what is built on the dataset', async () => {
  mockClient.references.mockImplementationOnce(async () => [
    { fromType: 'report', fromName: 'hours', fromLabel: 'Hours', path: 'dataset' },
    { fromType: 'translation', fromName: TRANSLATION, path: 'datasets{key}' },
  ]);
  await open();
  await waitFor(() => expect(screen.getByTestId('studio-bundle-editor-used-by')).toHaveTextContent('Hours'));
  expect(screen.getByTestId('studio-bundle-editor-used-by')).not.toHaveTextContent(TRANSLATION);
});

describe('where a name changes the text itself', () => {
  it('typed in the source language: the item is saved with it, and nothing is said', async () => {
    mockClient.get.mockImplementation(async () => structuredClone(METRICS));
    await open('en');
    expect(screen.queryByTestId('studio-bundle-editor-language-note')).toBeNull();
    type('KPIs');
    await saved(1);
    expect(srv.saves[0]).toMatchObject({ item: 'dataset/metrics', body: { label: 'KPIs' } });
  });

  it('in a package that can be written: the name is shown and stored as it is', async () => {
    await open('zh-CN', false);
    expect(box().value).toBe('Metrics');
    expect(screen.queryByTestId('studio-bundle-editor-language-note')).toBeNull();
    type('指标');
    await saved(1);
    expect(srv.saves[0]).toMatchObject({ item: 'dataset/metrics', body: { label: '指标' }, opts: { packageId: BASE } });
  });
});
