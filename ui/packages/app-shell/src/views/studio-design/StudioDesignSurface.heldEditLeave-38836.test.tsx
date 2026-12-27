// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#38836 — a held edit whose Save was refused is unsaved work on
 * every Studio menu entry: 概览 Overview and a type's entry (Dataset) ask
 * before they drop it, and staying keeps the field.
 *
 * `StudioDesignSurface.heldDataLeave-26705.test.tsx` pins a type entry (Flows)
 * over an autosave hold. This file adds the two links the card named, after the
 * Save the toast answered: the Overview row is a link of its own
 * (`renderOverview` in `StudioMenu.tsx`) to a page outside the metadata area,
 * and Dataset is a type entry the hold is refused on. The guard is the shell's
 * document link guard (`chrome/unsavedEdits.ts`), fed by the surface's
 * `useRegisterUnsavedEdits`: with that registration off, both cases go red.
 */

import '@testing-library/jest-dom/vitest';
import * as React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
// First loads of the source's dynamic imports, paid here at collection (`check:test-source-alias`).
import '@objectstack/formula/formula-return';
import '@objectstack/metadata-core';
import '@objectstack/formula/eval-permissions';

const PKG = 'com.acme.app';

const OBJECTS: Record<string, Record<string, unknown>> = {
  acme_task: { name: 'acme_task', label: 'Task', fields: [{ name: 'title', label: 'Title', type: 'text' }] },
  acme_note: { name: 'acme_note', label: 'Note', fields: [{ name: 'body', label: 'Body', type: 'text' }] },
};

const mockClient = vi.hoisted(() => ({
  list: vi.fn(async (_type: string) => [] as unknown[]),
  listDrafts: vi.fn(async () => []),
  listTypes: vi.fn(async () => ({ entries: [] })),
  get: vi.fn(async () => null),
  references: vi.fn(async () => []),
  layered: vi.fn(async (_type: string, _name: string) => ({ code: null, overlay: null, overlayScope: null, effective: null as unknown })),
  getDraft: vi.fn(async () => null),
  save: vi.fn(async () => ({ success: true })),
  publishDraft: vi.fn(async () => ({ success: true })),
  publishPackageDrafts: vi.fn(async () => ({ success: true, failed: [] })),
  publish: vi.fn(async () => ({ success: true })),
  reset: vi.fn(async () => ({})),
}));

vi.mock('../metadata-admin/useMetadata', async (importOriginal) => {
  const mod = await importOriginal<typeof import('../metadata-admin/useMetadata')>();
  return { ...mod, useMetadataClient: () => mockClient, // objectstack#36899 — the registry serves the designer types the left menu lists.
    useMetadataTypes: () => ({
      entries: [
        { type: 'object', domain: 'data' },
        { type: 'flow', domain: 'automation' },
        { type: 'dataset', domain: 'data' },
      ],
    }), };
});

vi.mock('./packageSummaryRead', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  fetchPackageSummaries: vi.fn(async () => [{ id: 'com.acme.app', name: 'Acme', writable: true, namespace: 'acme' }]),
}));

vi.mock('@object-ui/react', async (importOriginal) => {
  const mod = await importOriginal<typeof import('@object-ui/react')>();
  return { ...mod, useAdapter: () => dataSource };
});

vi.mock('../../preview/DraftChangesPanel', () => ({ DraftChangesPanel: () => null }));

// The source under test reaches a dynamic import of `@objectstack/lint`: its first
// load is paid here, at collection, never inside a case's clock (`check:test-source-alias`).
import '@objectstack/lint';
import '@object-ui/plugin-detail';
import { StudioDesignSurface } from './StudioDesignSurface';
import { addFieldFromFormToolbar } from './__tests__/dataPillarAddField';
import { pressStudioSave } from './__tests__/studioSaveHarness';
import { createEmptyDataSource } from './__tests__/emptyDataSource';
import { registerBuiltinInspectors } from '../metadata-admin/inspectors';
import { t } from '../metadata-admin/i18n';

const dataSource = createEmptyDataSource();
registerBuiltinInspectors();

vi.stubGlobal(
  'fetch',
  vi.fn(async () => new Response('null', { status: 404, headers: { 'content-type': 'application/json' } })),
);

window.matchMedia = ((query: string) => ({
  matches: false,
  media: query,
  onchange: null,
  addEventListener: () => {},
  removeEventListener: () => {},
  addListener: () => {},
  removeListener: () => {},
  dispatchEvent: () => false,
})) as unknown as typeof window.matchMedia;
(globalThis as { ResizeObserver?: unknown }).ResizeObserver =
  (globalThis as { ResizeObserver?: unknown }).ResizeObserver ??
  class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };

// This jsdom environment ships no window.confirm — install a mock outright.
let confirmSpy: ReturnType<typeof vi.fn>;
const LEAVE_QUESTION = t('engine.edit.unsavedLeaveConfirm', 'en');

beforeEach(() => {
  for (const fn of Object.values(mockClient)) (fn as unknown as { mockClear: () => void }).mockClear();
  mockClient.list.mockImplementation(async (type: string) =>
    type === 'object' ? Object.values(OBJECTS).map((o) => ({ name: o.name, label: o.label, _packageId: PKG })) : [],
  );
  mockClient.layered.mockImplementation(async (type: string, name: string) => ({
    code: null,
    overlay: null,
    overlayScope: null,
    effective: type === 'object' && OBJECTS[name] ? JSON.parse(JSON.stringify(OBJECTS[name])) : null,
  }));
  mockClient.save.mockImplementation(async () => ({ success: true }));
  confirmSpy = vi.fn();
  window.confirm = confirmSpy as unknown as typeof window.confirm;
});

afterEach(() => {
  cleanup();
  localStorage.clear();
  window.history.replaceState(null, '', '/');
});

/** The object the header names: its machine name beside the label (objectstack#36904). */
async function openObjectIs(name: string): Promise<void> {
  await waitFor(
    () => expect(within(screen.getByTestId('data-object-header')).getAllByTestId('studio-item-api-name')[0]).toHaveTextContent(name),
    { timeout: 8000 },
  );
}

async function openTask(): Promise<void> {
  const at = `/studio/${PKG}/metadata/object/acme_task?package=${PKG}`;
  window.history.replaceState(null, '', at);
  render(
    <MemoryRouter initialEntries={[at]}>
      <Routes>
        <Route path="/studio/:packageId/metadata/dataset" element={<output data-testid="dataset-landed" />} />
        <Route path="/studio/:packageId/overview" element={<output data-testid="overview-landed" />} />
        <Route path="/studio/:packageId/metadata/*" element={<StudioDesignSurface area="metadata" />} />
      </Routes>
    </MemoryRouter>,
  );
  await openObjectIs('acme_task');
}

/** The card's repro: a Picklist "Priority" with no option, then Save, refused on the page. */
async function holdAndRefuseSave(): Promise<void> {
  fireEvent.click(await screen.findByRole('button', { name: 'Field layout' }));
  await addFieldFromFormToolbar(undefined, { label: 'Priority', type: /^Picklist$/ });
  await screen.findByTestId('studio-held', undefined, { timeout: 8000 });
  await pressStudioSave();
  expect(mockClient.save).not.toHaveBeenCalled();
}

function reloadAsks(): boolean {
  const e = new Event('beforeunload', { cancelable: true });
  window.dispatchEvent(e);
  return e.defaultPrevented;
}

const menu = () => within(screen.getByTestId('studio-menu'));

describe('a refused Save\'s held edit asks on every Studio menu entry (objectstack#38836)', () => {
  it.each([
    ['Overview', () => menu().getByTestId('studio-menu-entry-overview'), 'overview-landed'],
    ['Dataset', () => menu().getByTestId('studio-menu-entry-type:dataset'), 'dataset-landed'],
  ])('%s asks; staying keeps the field, leaving lands', async (_name, entry, landed) => {
    await openTask();
    await holdAndRefuseSave();
    expect(reloadAsks()).toBe(true);

    confirmSpy.mockReturnValueOnce(false);
    fireEvent.click(entry());
    expect(confirmSpy).toHaveBeenCalledTimes(1);
    expect(confirmSpy).toHaveBeenCalledWith(LEAVE_QUESTION);
    expect(screen.getByTestId('studio-held')).toBeInTheDocument();
    expect(screen.getByTestId('data-object-header')).toBeInTheDocument();

    confirmSpy.mockReturnValueOnce(true);
    fireEvent.click(entry());
    expect(confirmSpy).toHaveBeenCalledTimes(2);
    await screen.findByTestId(landed);
  });
});
