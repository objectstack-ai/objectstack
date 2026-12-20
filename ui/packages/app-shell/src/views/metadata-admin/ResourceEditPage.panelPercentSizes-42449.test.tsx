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
 *    still read back as a PERCENT: the panel's imperative `resize` receives
 *    `'45%'`, never `45`;
 *  - CONTROL: an out-of-range stored value is ignored and the 38 % default
 *    stands.
 */

import '@testing-library/jest-dom/vitest';
// The source under test reaches a dynamic import of this module: its first load is paid here, at collection, never inside a case's clock (`check:test-source-alias`).
import '@objectstack/lint';
import '@objectstack/metadata-core';
import '@objectstack/formula/formula-return';
import '@objectstack/formula/eval-permissions';
import * as React from 'react';
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';

const PKG = 'com.example.showcase';

const ITEM = { name: 'industry', label: 'Industry', options: [{ label: 'Robotics', value: 'robotics' }] };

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
      { type: 'picklist', label: 'Picklist', domain: 'data', allowEnvironmentOverlay: false, allowRuntimeCreate: true },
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

const SIZE_PROPS = ['defaultSize', 'minSize', 'maxSize', 'collapsedSize'] as const;

function openItem() {
  render(
    <MemoryRouter initialEntries={[`/metadata/picklist/industry?package=${PKG}`]}>
      <Routes>
        <Route path="/metadata/:type/:name" element={<MetadataResourceEditPage type="picklist" name="industry" />} />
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
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  window.localStorage.clear();
});

describe('the item editor sizes its canvas / inspector split in percent (objectstack#42449)', () => {
  it('every size prop on both panels is a `%` string, never a number (v4 reads a number as pixels)', async () => {
    openItem();
    await screen.findAllByTestId('resizable-panel');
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
    await screen.findAllByTestId('resizable-panel');
    expect(resizeCalls).toContain('45%');
    expect(resizeCalls.every((size) => typeof size === 'string')).toBe(true);
    expect(latestPanels().inspector.defaultSize).toBe('45%');
  });

  it('CONTROL: an out-of-range stored size is ignored and the 38 % default stands', async () => {
    window.localStorage.setItem('metadata-edit:inspector-size', '5');
    openItem();
    await screen.findAllByTestId('resizable-panel');
    expect(resizeCalls).not.toContain('5%');
    expect(resizeCalls).toContain('38%');
    expect(latestPanels().inspector.defaultSize).toBe('38%');
  });
});
