// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#43590 — a customized page of a read-only package is edited on
 * the page designer's canvas, through the mounted editor and its real autosave
 * over a server double. The canvas, the block inspector and the settings form
 * are probes of the props the three registries' components are handed.
 *
 * objectstack#44476 — and so is a part selected in the settings: a view's
 * column over the real view inspectors, the rest over the probes.
 */

import '@testing-library/jest-dom/vitest';
// The source under test reaches dynamic imports of these modules: their first load is paid here, at collection (`check:test-source-alias`).
import '@objectstack/lint';
import '@objectstack/metadata-core';
import '@objectstack/formula/eval-permissions';
import '@objectstack/formula/formula-return';
import * as React from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const BASE = 'com.example.hotcrm';
const PAIR = 'com.example.hotcrm.custom';

type Doc = Record<string, unknown>;
const srv = vi.hoisted(() => ({
  base: null as Record<string, unknown> | null,
  draft: null as Record<string, unknown> | null,
  saves: [] as Array<{ body: Record<string, unknown>; opts: Record<string, unknown> }>,
  resets: [] as Array<Record<string, unknown>>,
}));
const mockClient = vi.hoisted(() => ({
  withPreviewDrafts: (): unknown => mockClient,
  list: vi.fn(async () => []),
  listDrafts: vi.fn(async () => []),
  getDraft: vi.fn(async (type: string, name: string) =>
    srv.draft ? { type, name, item: structuredClone(srv.draft), version: 'v1' } : null,
  ),
  get: vi.fn(async () => structuredClone(srv.base)),
  layered: vi.fn(async (_type: string, _name: string, opts: { packageId?: string } = {}) => ({
    code: opts.packageId === 'com.example.hotcrm' ? structuredClone(srv.base) : null,
    overlay: null,
    overlayScope: null,
    effective: structuredClone(srv.base),
    draft: opts.packageId === 'com.example.hotcrm' ? null : structuredClone(srv.draft),
  })),
  save: vi.fn(async (_type: string, _name: string, body: Record<string, unknown>, opts: Record<string, unknown>) => {
    srv.saves.push({ body: structuredClone(body), opts: { ...opts } });
    srv.draft = structuredClone(body);
    return { success: true, version: `v${srv.saves.length + 1}`, state: 'draft' };
  }),
  references: vi.fn(async () => []),
  history: vi.fn(async () => ({ events: [] })),
  reset: vi.fn(async (_type: string, _name: string, opts: Record<string, unknown>) => {
    srv.resets.push({ ...opts });
    srv.draft = null;
    return { success: true };
  }),
}));

vi.mock('../metadata-admin/useMetadata', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../metadata-admin/useMetadata')>()),
  useMetadataClient: () => mockClient,
  useMetadataTypes: () => ({ loading: false, error: null, entries: [] }),
}));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() } }));

import { StudioBundleItemEditor } from './StudioBundleItemEditor';
import type { StudioBaseCustomization } from './StudioDesignSurface';
import { registerMetadataPreview, type MetadataPreviewProps } from '../metadata-admin/preview-registry';
import { registerMetadataInspector, type MetadataInspectorProps } from '../metadata-admin/inspector-registry';
import { registerMetadataDefaultInspector, type MetadataDefaultInspectorProps } from '../metadata-admin/default-inspector-registry';
import { ViewDefaultInspector, ViewInspector } from '../metadata-admin/inspectors/ViewInspector';

const FIRST = 'regions[0].components[0]';
const SECOND = 'regions[0].components[1]';

type Block = { type: string; text?: string };
type Regions = Array<{ name: string; components: Block[] }>;
const blocksOf = (draft: Doc): Block[] => (draft.regions as Regions | undefined)?.[0]?.components ?? [];
const withBlocks = (components: Block[]): Doc => ({ regions: [{ name: 'main', components }] });

/** The canvas slot: what it was handed, a pick of each block, an add and a swap of the first two. */
function CanvasProbe({ draft, editing, selection, onSelectionChange, onPatch }: MetadataPreviewProps) {
  const blocks = blocksOf(draft);
  return (
    <div
      data-testid="canvas"
      data-editing={String(!!editing)}
      data-can-patch={String(!!onPatch)}
      data-wired={String(!!onSelectionChange)}
      data-selected={selection?.id ?? ''}
    >
      {blocks.map((b, i) => (
        <button key={i} onClick={() => onSelectionChange?.({ kind: 'block', id: `regions[0].components[${i}]`, label: b.text })}>
          pick {b.text}
        </button>
      ))}
      <button onClick={() => onPatch?.(withBlocks([...blocks, { type: 'element:text', text: 'Added' }]))}>add</button>
      <button
        onClick={() => {
          onPatch?.(withBlocks([blocks[1], blocks[0]]));
          onSelectionChange?.({ kind: 'block', id: SECOND, label: blocks[0].text });
        }}
      >
        move first down
      </button>
      <button onClick={() => onSelectionChange?.(null)}>pick nothing</button>
    </div>
  );
}

/** The block inspector slot: a text named `broken` is what it reports as blocking. */
function BlockProbe({ draft, selection, onPatch, onClearSelection, onBlockingIssuesChange }: MetadataInspectorProps) {
  const at = selection.id === FIRST ? 0 : 1;
  const blocks = blocksOf(draft);
  const text = blocks[at]?.text ?? '';
  React.useEffect(() => {
    onBlockingIssuesChange?.(text === 'broken' ? 1 : 0);
  }, [text, onBlockingIssuesChange]);
  return (
    <div data-testid="block-inspector" data-selected={selection.id}>
      <input
        aria-label="Text"
        value={text}
        onChange={(e) => onPatch(withBlocks(blocks.map((b, i) => (i === at ? { ...b, text: e.target.value } : b))))}
      />
      <button onClick={onClearSelection}>close</button>
    </div>
  );
}

/** The settings slot: a picked part, and a setting of their own; `broken` is what they report as blocking. */
function SettingsProbe({ draft, onPatch, onSelectionChange, onBlockingIssuesChange }: MetadataDefaultInspectorProps) {
  const theme = String(draft.theme ?? '');
  React.useEffect(() => {
    onBlockingIssuesChange?.(theme === 'broken' ? 1 : 0);
  }, [theme, onBlockingIssuesChange]);
  return (
    <div data-testid="settings">
      <input aria-label="Theme" value={theme} onChange={(e) => onPatch({ theme: e.target.value })} />
      <button onClick={() => onSelectionChange?.({ kind: 'widget', id: FIRST })}>open part</button>
      <button onClick={() => onSelectionChange?.({ kind: 'column', id: 'config.columns[9]' })}>open a column that is gone</button>
    </div>
  );
}

const PAGE: Doc = {
  name: 'home',
  label: 'Home',
  type: 'home',
  ...withBlocks([
    { type: 'element:text', text: 'Hello' },
    { type: 'element:text', text: 'World' },
  ]),
};

beforeAll(() => {
  for (const type of ['page', 'dashboard']) {
    registerMetadataPreview(type, CanvasProbe);
    registerMetadataInspector(type, BlockProbe);
    registerMetadataDefaultInspector(type, SettingsProbe);
  }
  registerMetadataPreview('view', CanvasProbe);
  registerMetadataInspector('view', ViewInspector);
  registerMetadataDefaultInspector('view', ViewDefaultInspector);
});
beforeEach(() => {
  srv.base = structuredClone(PAGE);
  srv.draft = null;
  srv.saves.length = 0;
  srv.resets.length = 0;
  vi.stubGlobal('fetch', vi.fn(async () => new Response('[]', { headers: { 'content-type': 'application/json' } })));
});
afterEach(() => {
  vi.useRealTimers();
  cleanup();
  vi.unstubAllGlobals();
});

function Host({ type, listedPair = null }: { type: string; listedPair?: string | null }) {
  const [pairId, setPairId] = React.useState<string | null>(listedPair);
  const [customization] = React.useState(() => ({
    base: BASE,
    baseLabel: 'HotCRM',
    basedOn: '4.0.0',
    walled: false,
    ensure: async () => {
      setPairId(PAIR);
      return PAIR;
    },
    marks: { status: 'off' },
  }));
  return (
    <StudioBundleItemEditor
      packageId={BASE}
      type={type}
      name="home"
      readOnly
      customization={{ ...customization, pairId } as unknown as StudioBaseCustomization}
      basePath={`/studio/${BASE}/metadata`}
    />
  );
}
async function open(type = 'page') {
  render(
    <MemoryRouter initialEntries={[`/studio/${BASE}/metadata/${type}/home`]}>
      <Host type={type} />
    </MemoryRouter>,
  );
  return screen.findByTestId('studio-customize', undefined, { timeout: 8000 });
}
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
const edit = (value: string) => fireEvent.change(screen.getByLabelText('Text'), { target: { value } });
const saved = (n: number) => waitFor(() => expect(srv.saves).toHaveLength(n), { timeout: 5000 });
const restore = async () => {
  // The mark reads the declaration the server serves for the pair's draft.
  fireEvent.click(await screen.findByTestId('studio-override-chip', undefined, { timeout: 8000 }));
  const popover = await screen.findByTestId('studio-override-popover');
  await waitFor(() => expect(within(popover).getByTestId('studio-override-restore')).toBeEnabled());
  fireEvent.click(within(popover).getByTestId('studio-override-restore'));
  fireEvent.click(await screen.findByTestId('studio-restore-original-confirm'));
};
/** Longer than the autosave's debounce. */
const pastAutosave = () => new Promise((r) => setTimeout(r, 1900));

describe('a customized page is edited on the page canvas (objectstack#43590)', () => {
  it('is read-only until Customize, then selects, changes, adds and moves blocks into the pair’s draft', async () => {
    const customize = await open();
    const canvas = await screen.findByTestId('canvas');
    expect(canvas).toHaveAttribute('data-editing', 'false');
    expect(canvas).toHaveAttribute('data-can-patch', 'false');
    press('pick Hello');
    expect(screen.queryByTestId('block-inspector')).toBeNull();

    fireEvent.click(customize);
    await waitFor(() => expect(screen.getByTestId('canvas')).toHaveAttribute('data-editing', 'true'));
    press('pick World');
    expect(screen.getByTestId('canvas')).toHaveAttribute('data-selected', SECOND);
    expect(screen.queryByTestId('settings')).toBeNull();
    edit('Everyone');
    press('add');
    press('move first down');
    expect(screen.getByTestId('block-inspector')).toHaveAttribute('data-selected', SECOND);
    await saved(1);
    expect(srv.saves[0].opts).toMatchObject({ mode: 'draft', packageId: PAIR });
    expect(srv.saves[0].body.overrides).toEqual({ package: BASE, basedOn: '4.0.0' });
    expect(blocksOf(srv.saves[0].body).map((b) => b.text)).toEqual(['Everyone', 'Hello']);

    press('close');
    expect(screen.getByTestId('settings')).toBeInTheDocument();
  });

  it('Preview shows the page as it renders, and Design comes back to the selected block', async () => {
    fireEvent.click(await open());
    press('pick Hello');
    const modes = within(screen.getByTestId('studio-bundle-editor-canvas-mode'));
    fireEvent.click(modes.getByRole('tab', { name: 'Preview' }));
    expect(screen.getByTestId('canvas')).toHaveAttribute('data-editing', 'false');
    expect(screen.getByTestId('canvas')).toHaveAttribute('data-selected', '');
    fireEvent.click(modes.getByRole('tab', { name: 'Design' }));
    expect(screen.getByTestId('canvas')).toHaveAttribute('data-selected', FIRST);
  });

  it('a block left broken is not saved, moved or not, and the line opens it again', async () => {
    fireEvent.click(await open());
    press('pick Hello');
    edit('broken');
    press('pick World');
    edit('Everyone');
    await pastAutosave();
    expect(srv.saves).toEqual([]);
    const line = screen.getByTestId('studio-bundle-editor-held');
    expect(line).toHaveTextContent('Hello');
    fireEvent.click(within(line).getByRole('button'));
    expect(screen.getByLabelText('Text')).toHaveValue('broken');
    press('move first down');
    press('pick nothing');
    await pastAutosave();
    expect(srv.saves).toEqual([]);

    press('pick broken');
    edit('Fixed');
    await saved(1);
    expect(screen.queryByTestId('studio-bundle-editor-held')).toBeNull();
  });

  it('Restore brings the original back and lets go of the block', async () => {
    fireEvent.click(await open());
    press('pick Hello');
    edit('Changed');
    await saved(1);
    await restore();
    await screen.findByRole('button', { name: 'pick Hello' });
    expect(srv.resets.map((r) => r.packageId)).toEqual([PAIR, PAIR]);
    expect(screen.queryByTestId('block-inspector')).toBeNull();
    expect(await screen.findByTestId('studio-customize')).toBeInTheDocument();
  });

  it('a page made from source shows its result alone beside the settings that hold the source', async () => {
    srv.base = { name: 'home', label: 'Home', type: 'home', kind: 'html', source: '<p>Hi</p>' };
    fireEvent.click(await open());
    const pane = await screen.findByTestId('studio-bundle-editor-preview');
    expect(within(pane).queryByTestId('canvas')).toBeNull();
    expect(pane.querySelector('textarea, .monaco-editor')).toBeNull();
    expect(screen.queryByTestId('studio-bundle-editor-canvas-mode')).toBeNull();
    expect(screen.getByTestId('settings')).toBeInTheDocument();
  });

  it('Restore of a dashboard removes the names typed for it in other languages too (objectstack#43802)', async () => {
    // Customized already: the editor opens on the pair's draft, with its mark.
    srv.draft = { ...PAGE, overrides: { package: BASE, basedOn: '4.0.0' } };
    mockClient.list.mockImplementation((async (type: string) =>
      type === 'translation' ? [{ name: 'home_dashboard_zh_cn', locale: 'zh-CN' }, { name: 'home_page_zh_cn', locale: 'zh-CN' }] : []) as never);
    try {
      render(
        <MemoryRouter initialEntries={[`/studio/${BASE}/metadata/dashboard/home`]}>
          <Host type="dashboard" listedPair={PAIR} />
        </MemoryRouter>,
      );
      await restore();
      await waitFor(() => expect(srv.resets).toHaveLength(4));
      expect(mockClient.reset.mock.calls.slice(-4).map(([type, name]) => `${type}/${name}`)).toEqual([
        'translation/home_dashboard_zh_cn',
        'translation/home_dashboard_zh_cn',
        'dashboard/home',
        'dashboard/home',
      ]);
    } finally {
      mockClient.list.mockImplementation(async () => []);
    }
  });

  it('another type keeps its still preview after the form', async () => {
    fireEvent.click(await open('dashboard'));
    const canvas = await screen.findByTestId('canvas');
    await waitFor(() => expect(canvas).toHaveAttribute('data-editing', 'true'));
    expect(canvas).toHaveAttribute('data-wired', 'false');
    expect(canvas).toHaveAttribute('data-can-patch', 'false');
    expect(screen.queryByTestId('studio-bundle-editor-canvas-mode')).toBeNull();
    expect(screen.getByTestId('studio-bundle-editor-form')).not.toHaveClass('order-last');
  });
});

describe('a part selected in the settings opens its own panel (objectstack#44476)', () => {
  const VIEW: Doc = {
    name: 'home',
    label: 'Contacts',
    object: 'contact',
    viewKind: 'list',
    config: { type: 'grid', data: { provider: 'object', object: 'contact' }, columns: [{ field: 'name' }, { field: 'email' }, { field: 'company' }] },
  };
  const columnsOf = (body: Doc) => (body.config as { columns: Doc[] }).columns;
  /** The row of a column in the list both panels draw, and whether it is the selected one. */
  const row = (name: string) => screen.getByRole('button', { name: new RegExp(`^${name}`) });
  const isColumn = () => screen.queryByRole('button', { name: 'Close column' }) !== null;

  beforeEach(() => {
    srv.base = structuredClone(VIEW);
  });

  it('a view’s column: shown before Customize, edited after it, saved in the pair’s draft as a customization', async () => {
    const customize = await open('view');
    await screen.findByText('Label');
    fireEvent.click(row('company'));
    expect(isColumn()).toBe(true);
    expect(screen.getByLabelText('Header')).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Remove column' })).toBeDisabled();

    fireEvent.click(customize);
    await waitFor(() => expect(screen.getByLabelText('Header')).toBeEnabled());
    fireEvent.change(screen.getByLabelText('Header'), { target: { value: 'Employer' } });
    fireEvent.blur(screen.getByLabelText('Header'));
    await saved(1);
    expect(srv.saves[0].opts).toMatchObject({ mode: 'draft', packageId: PAIR });
    expect(srv.saves[0].body.overrides).toEqual({ package: BASE, basedOn: '4.0.0' });
    expect(columnsOf(srv.saves[0].body)).toEqual([{ field: 'name' }, { field: 'email' }, { field: 'company', label: 'Employer' }]);

    press('Close column');
    expect(isColumn()).toBe(false);
    expect(screen.getByText('Label')).toBeInTheDocument();
  });

  it('removing the open column comes back to the settings, and Restore lets go of an open one', async () => {
    fireEvent.click(await open('view'));
    fireEvent.click(row('company'));
    press('Remove column');
    expect(isColumn()).toBe(false);
    await saved(1);
    fireEvent.click(row('email'));
    expect(isColumn()).toBe(true);
    await restore();
    expect(await screen.findByTestId('studio-customize')).toBeInTheDocument();
    expect(isColumn()).toBe(false);
    expect(row('company')).toBeInTheDocument();
  });

  it('a column the document no longer has leaves the settings open', async () => {
    srv.base = structuredClone(PAGE);
    fireEvent.click(await open('dashboard'));
    press('open a column that is gone');
    expect(screen.getByTestId('settings')).toBeInTheDocument();
    expect(screen.queryByTestId('block-inspector')).toBeNull();
  });

  it('settings left broken hold the save while a part is open, and the line opens them again', async () => {
    srv.base = structuredClone(PAGE);
    fireEvent.click(await open('dashboard'));
    const setTheme = (value: string) => fireEvent.change(screen.getByLabelText('Theme'), { target: { value } });
    vi.useFakeTimers();
    setTheme('broken');
    press('open part');
    edit('Everyone');
    // Longer than the autosave's debounce.
    await vi.advanceTimersByTimeAsync(1900);
    vi.useRealTimers();
    expect(srv.saves).toEqual([]);
    fireEvent.click(within(screen.getByTestId('studio-bundle-editor-held')).getByRole('button'));
    expect(screen.queryByTestId('studio-bundle-editor-held')).toBeNull();
    setTheme('dark');
    await saved(1);
    expect(srv.saves[0].body.theme).toBe('dark');
    expect(blocksOf(srv.saves[0].body)[0].text).toBe('Everyone');
  });
});
