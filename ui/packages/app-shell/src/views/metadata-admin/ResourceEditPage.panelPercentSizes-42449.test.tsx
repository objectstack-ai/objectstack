// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#42449 — the item editor's canvas / inspector split is sized in
 * PERCENT. react-resizable-panels v4 reads a bare number as pixels and a
 * unitless string as a percentage, so `defaultSize={62}` drew a 62 px canvas
 * floor and `minSize={22}` a 22 px inspector floor: at a 390 px window the
 * inspector was squeezed to ~127 px and its field labels overprinted.
 *
 * Pinned:
 *  - every size prop the page hands the two panels is a `%` string, never a
 *    number (`defaultSize`, `minSize`, `collapsedSize`) — 62 / 30 for the
 *    canvas, 38 / 22 / 0 for the inspector;
 *  - a size an author dragged earlier is stored as a bare number ("45") and is
 *    still read back as a PERCENT: the inspector opens at `'45%'` beside a
 *    `'55%'` canvas (a fixed 62 would be scaled against it to 58 / 42), and any
 *    imperative `resize` the page makes is handed a `%` string, never a number;
 *  - hiding then showing the inspector resizes it to `'0%'` and back to the
 *    stored `'45%'`;
 *  - CONTROL: an out-of-range stored value is ignored and the 38 % default
 *    stands.
 *
 * objectstack#43171 — below the phone breakpoint the split stacks, and crossing
 * the breakpoint moves nothing but the orientation: see the second `describe`.
 */

import '@testing-library/jest-dom/vitest';
// The source under test reaches a dynamic import of this module: its first load is paid here, at collection, never inside a case's clock (`check:test-source-alias`).
import '@objectstack/lint';
import '@objectstack/metadata-core';
import '@objectstack/formula/formula-return';
import '@objectstack/formula/eval-permissions';
import * as React from 'react';
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { act, render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';

const PKG = 'com.example.showcase';

/** A page: a type with a canvas, so the item opens on the canvas / inspector split. */
const ITEM = {
  name: 'home',
  label: 'Home',
  type: 'home',
  template: 'default',
  regions: [{ name: 'main', components: [{ type: 'text', id: 'b1' }] }],
};

const client = {
  list: vi.fn(async () => []),
  listDrafts: vi.fn(async () => []),
  get: vi.fn(async () => null),
  getDraft: vi.fn(async () => null),
  references: vi.fn(async () => []),
  history: vi.fn(async () => ({ events: [] })),
  layered: vi.fn(async () => ({
    code: { ...ITEM, _packageId: PKG, _provenance: 'package' },
    overlay: null,
    overlayScope: null,
    effective: ITEM,
    provenance: 'package',
    packageId: PKG,
    editable: true,
    deletable: true,
  })),
  save: vi.fn(async () => ({})),
};

vi.mock('./useMetadata', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useMetadataClient: () => client,
  useMetadataTypes: () => ({
    loading: false,
    error: null,
    entries: [
      { type: 'page', name: 'page', label: 'Page', domain: 'ui', allowEnvironmentOverlay: false, allowRuntimeCreate: true },
    ],
  }),
}));
vi.mock('./i18n', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useMetadataLocale: () => 'en-US',
}));
vi.mock('../../hooks/useCanAuthorMetadata', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useCanAuthorMetadata: () => true,
  useCanReadAuthoringTrail: () => true,
}));
vi.mock('../studio-design/CustomizationMark', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  usePackageCustomizations: () => ({ status: 'off' }),
}));

const realInnerWidth = window.innerWidth;
const realMatchMedia = window.matchMedia;
const mediaListeners = new Set<() => void>();

/** Sets the window's width and tells every `matchMedia` listener, as a resize does. */
function setWidth(px: number) {
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: px });
  act(() => mediaListeners.forEach((notify) => notify()));
}

/** Every props object the page handed a `ResizablePanel`, in render order. */
const panelProps: Array<Record<string, unknown>> = [];
/** Every argument the page passed the inspector's imperative `resize`. */
const resizeCalls: unknown[] = [];

vi.mock('@object-ui/components', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  // jsdom lays nothing out, so the real panel cannot be read for its size: a
  // stand-in records the props it is given and hands back a panel handle whose
  // `resize` records its argument.
  const ResizablePanel = (props: Record<string, unknown> & { children?: React.ReactNode }) => {
    panelProps.push(props);
    const panelRef = props.panelRef as React.MutableRefObject<unknown> | undefined;
    if (panelRef) {
      panelRef.current = { resize: (size: unknown) => resizeCalls.push(size) };
    }
    return <div data-testid="resizable-panel">{props.children}</div>;
  };
  return { ...actual, ResizablePanel };
});

import { MetadataResourceEditPage } from './ResourceEditPage';
import { registerMetadataPreview, getMetadataPreview } from './preview-registry';
import { t } from './i18n';

/** Canvas stand-in: the split is what is under test, not the page canvas. */
const StubPageCanvas = () => <div data-testid="stub-canvas" />;
const realPagePreview = getMetadataPreview('page');

const SIZE_PROPS = ['defaultSize', 'minSize', 'maxSize', 'collapsedSize'] as const;

function openItem() {
  render(
    <MemoryRouter initialEntries={[`/metadata/page/home?package=${PKG}`]}>
      <Routes>
        <Route path="/metadata/:type/:name" element={<MetadataResourceEditPage type="page" name="home" />} />
      </Routes>
    </MemoryRouter>,
  );
}

/** The canvas panel's and the inspector panel's latest props (the inspector is the one with a `panelRef`). */
function latestPanels() {
  const inspector = [...panelProps].reverse().find((p) => 'panelRef' in p);
  const canvas = [...panelProps].reverse().find((p) => !('panelRef' in p));
  return { canvas: canvas!, inspector: inspector! };
}

beforeEach(() => {
  panelProps.length = 0;
  resizeCalls.length = 0;
  window.localStorage.clear();
  registerMetadataPreview('page', StubPageCanvas as never);
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  window.localStorage.clear();
  if (realPagePreview) registerMetadataPreview('page', realPagePreview);
});

describe('the item editor sizes its canvas / inspector split in percent (objectstack#42449)', () => {
  it('every size prop on both panels is a `%` string, never a number (v4 reads a number as pixels)', async () => {
    openItem();
    await screen.findByTestId('stub-canvas');
    expect(panelProps.length).toBeGreaterThan(0);
    for (const props of panelProps) {
      for (const key of SIZE_PROPS) {
        if (props[key] === undefined) continue;
        expect(typeof props[key], `${key}=${String(props[key])}`).toBe('string');
        expect(String(props[key])).toMatch(/^\d+(\.\d+)?%$/);
      }
    }
    const { canvas, inspector } = latestPanels();
    expect(canvas.defaultSize).toBe('62%');
    expect(canvas.minSize).toBe('30%');
    expect(inspector.defaultSize).toBe('38%');
    expect(inspector.minSize).toBe('22%');
    expect(inspector.collapsedSize).toBe('0%');
  });

  it('a stored inspector size (a bare number) is read back as a percent', async () => {
    window.localStorage.setItem('metadata-edit:inspector-size', '45');
    openItem();
    await screen.findByTestId('stub-canvas');
    expect(latestPanels().inspector.defaultSize).toBe('45%');
    // The canvas takes the rest, so the two add up to the whole group.
    expect(latestPanels().canvas.defaultSize).toBe('55%');
    expect(resizeCalls.every((size) => typeof size === 'string' && size.endsWith('%'))).toBe(true);
  });

  it('CONTROL: an out-of-range stored size is ignored and the 38 % default stands', async () => {
    window.localStorage.setItem('metadata-edit:inspector-size', '5');
    openItem();
    await screen.findByTestId('stub-canvas');
    expect(latestPanels().inspector.defaultSize).toBe('38%');
    expect(latestPanels().canvas.defaultSize).toBe('62%');
    expect(resizeCalls).not.toContain('5%');
  });

  it('hiding then showing the inspector resizes it to 0 % and back to the stored percent', async () => {
    window.localStorage.setItem('metadata-edit:inspector-size', '45');
    openItem();
    await screen.findByTestId('stub-canvas');
    fireEvent.click(screen.getByTitle(new RegExp(`^${t('engine.edit.hideInspector', 'en-US')}`)));
    await waitFor(() => expect(resizeCalls).toContain('0%'));
    fireEvent.click(screen.getByTitle(new RegExp(`^${t('engine.edit.showInspector', 'en-US')}`)));
    await waitFor(() => expect(resizeCalls.at(-1)).toBe('45%'));
    expect(resizeCalls.every((size) => typeof size === 'string')).toBe(true);
  });
});

describe('the item editor stacks its canvas over its inspector on a phone (objectstack#43171)', () => {
  beforeEach(() => {
    window.matchMedia = ((query: string) => ({
      matches: false,
      media: query,
      addEventListener: (_: string, fn: () => void) => mediaListeners.add(fn),
      removeEventListener: (_: string, fn: () => void) => mediaListeners.delete(fn),
      addListener: () => {},
      removeListener: () => {},
    })) as never;
  });
  afterEach(() => {
    cleanup();
    mediaListeners.clear();
    window.matchMedia = realMatchMedia;
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: realInnerWidth });
  });

  /** The split's own direction: the library writes it as an inline style off `orientation`. */
  const direction = () => document.getElementById('metadata-edit-page')!.style.flexDirection;

  it.each([
    [390, 'column'],
    [767, 'column'],
    [768, 'row'],
    [1280, 'row'],
  ])('opens at %i px as a %s', async (width, expected) => {
    setWidth(width);
    openItem();
    await screen.findByTestId('stub-canvas');
    expect(direction()).toBe(expected);
  });

  it('crossing the breakpoint keeps the unsaved edit, the focus and the selected tab', async () => {
    // An item authored in this environment, so the page may write it.
    client.layered.mockResolvedValue({
      code: null, overlay: ITEM, overlayScope: 'env', effective: ITEM, editable: true, deletable: true,
    } as never);
    setWidth(1280);
    openItem();
    const canvas = await screen.findByTestId('stub-canvas');
    const label = await screen.findByDisplayValue('Home');
    fireEvent.change(label, { target: { value: 'Home, edited' } });
    label.focus();

    for (const [width, expected] of [[390, 'column'], [1280, 'row']] as const) {
      setWidth(width);
      expect(direction()).toBe(expected);
      // The same elements, not equal ones: nothing was mounted again.
      expect(screen.getByTestId('stub-canvas')).toBe(canvas);
      expect(screen.getByDisplayValue('Home, edited')).toBe(label);
      expect(label).toHaveFocus();
    }

    const source = screen.getAllByRole('tab', { name: t('engine.edit.inspector.source', 'en-US') }).at(-1)!;
    fireEvent.click(source);
    setWidth(390);
    expect(direction()).toBe('column');
    expect(source).toBeInTheDocument();
    expect(source).toHaveAttribute('aria-selected', 'true');
  });
});
