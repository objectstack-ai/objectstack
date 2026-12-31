// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#26845 — the two departures objectstack#26705 left open in the
 * Data pillar: creating an object, and opening another object from the
 * Pending changes sheet. Both load another object into the one buffer a held
 * edit lives in, so both ask the shared departure question first.
 *
 * New object asks before its dialog opens, so Cancel costs nothing and the
 * create itself asks nothing. A Pending changes request for another object
 * asks before the pillar applies it; one for the open object drops nothing
 * and asks nothing.
 *
 * Rendered through the REAL `StudioDesignSurface` on the real route shape, as
 * in `StudioDesignSurface.heldDataLeave-26705.test.tsx`; the sheet is a stand-in
 * that asks the host for an object exactly as its security block does
 * (`useSurfaceNavigator`).
 *
 * objectstack#36909 — the sheet can name a permission set too; the host opens
 * its matrix's own address in the package that holds the draft (last describe).
 */

import '@testing-library/jest-dom/vitest';
import * as React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor, within, act } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useSearchParams } from 'react-router-dom';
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
  return { ...mod, useMetadataClient: () => mockClient, useMetadataTypes: () => ({ entries: [] }) };
});

const PAIR = `${PKG}.custom`;
/** objectstack#36904 — while set, the package is a read-only base whose `.custom` pair is listed. */
const pkgs = vi.hoisted(() => ({ readOnlyBase: false }));

vi.mock('./packageSummaryRead', () => ({
  fetchUnloadedPackageSummaries: vi.fn(async () => new Map()),
  fetchListedPackageSummaries: vi.fn(
    async () =>
      new Map(
        pkgs.readOnlyBase
          ? [
              ['com.acme.app', { name: 'Acme', writable: false, manifest: { version: '1.0.0' } }],
              ['com.acme.app.custom', { name: 'Acme (custom)', writable: true, manifest: {} }],
            ]
          : [],
      ),
  ),
  fetchPackageSummaries: vi.fn(async () => [{ id: 'com.acme.app', name: 'Acme', writable: !pkgs.readOnlyBase, namespace: 'acme' }]),
}));

vi.mock('@object-ui/react', async (importOriginal) => {
  const mod = await importOriginal<typeof import('@object-ui/react')>();
  return { ...mod, useAdapter: () => dataSource };
});

// Stands in for the Pending changes sheet: its security block asks the host to
// open the object (or permission set) a draft names, through the surface channel.
vi.mock('../../preview/DraftChangesPanel', async () => {
  const { createElement } = await import('react');
  const { useSurfaceNavigator } = await import('./surfaceDeepLinkChannel');
  return {
    DraftChangesPanel: () => {
      const openSurface = useSurfaceNavigator();
      const requests: Array<{ type: string; name: string }> = [
        { type: 'object', name: 'acme_task' },
        { type: 'object', name: 'acme_note' },
        { type: 'permission', name: 'acme_sales_rep' },
      ];
      return createElement(
        'div',
        null,
        requests.map((target) =>
          createElement(
            'button',
            { key: `${target.type}/${target.name}`, type: 'button', onClick: () => openSurface?.(target) },
            `Pending ${target.type}/${target.name}`,
          ),
        ),
      );
    },
  };
});

// The source under test reaches a dynamic import of `@objectstack/lint`: its first
// load is paid here, at collection, never inside a case's clock (`check:test-source-alias`).
import '@objectstack/lint';
import '@object-ui/plugin-detail';
import { StudioDesignSurface } from './StudioDesignSurface';
import { StudioPillarRedirect } from './StudioPillarRedirect';
import { fetchListedPackageSummaries } from './packageSummaryRead';
import { addFieldFromFormToolbar } from './__tests__/dataPillarAddField';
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
  pkgs.readOnlyBase = false;
  confirmSpy = vi.fn();
  window.confirm = confirmSpy as unknown as typeof window.confirm;
});

afterEach(() => {
  cleanup();
  localStorage.clear();
  window.history.replaceState(null, '', '/');
});

/** A landing marker that names the item it landed on. */
function Landed({ testId }: { testId: string }) {
  const [query] = useSearchParams();
  return <output data-testid={testId}>{query.get('set')}</output>;
}

/** The object the header names: its machine name beside the label (objectstack#36904). */
async function openObjectIs(name: string): Promise<void> {
  await waitFor(
    () => expect(within(screen.getByTestId('data-object-header')).getAllByTestId('studio-item-api-name')[0]).toHaveTextContent(name),
    { timeout: 8000 },
  );
}

async function openTask(): Promise<void> {
  // The shell's link guard reads the window's URL to skip a link to the page
  // already shown; `BrowserRouter` keeps the two equal, so this does too.
  // objectstack#36904 — the object designer is the object's address.
  const at = `/studio/${PKG}/metadata/object/acme_task?package=${PKG}`;
  window.history.replaceState(null, '', at);
  render(
    <MemoryRouter initialEntries={[at]}>
      <Routes>
        {/* objectstack#36904 — the pair's own object address (the request's landing on a read-only base). */}
        <Route path={`/studio/${PAIR}/metadata/object/:name`} element={<output data-testid="pair-landed" />} />
        {/* objectstack#36909 — a permission set's Access page, on the base and on its pair. */}
        <Route path={`/studio/${PKG}/access-sets`} element={<Landed testId="base-permission-landed" />} />
        <Route path={`/studio/${PAIR}/access-sets`} element={<Landed testId="pair-permission-landed" />} />
        <Route path="/studio/:packageId/metadata/*" element={<StudioDesignSurface area="metadata" />} />
        <Route path="/studio/:packageId/:tab" element={<StudioPillarRedirect><StudioDesignSurface /></StudioPillarRedirect>} />
      </Routes>
    </MemoryRouter>,
  );
  await openObjectIs('acme_task');
}

/** The card's repro: add a Picklist "Priority" with no option yet; the autosave holds it. */
async function holdAPicklist(): Promise<void> {
  fireEvent.click(await screen.findByRole('button', { name: 'Field layout' }));
  await addFieldFromFormToolbar(undefined, { label: 'Priority', type: /^Picklist$/ });
  await screen.findByTestId('studio-held', undefined, { timeout: 8000 });
}

const pendingRequest = (name: string) => fireEvent.click(screen.getByRole('button', { name: `Pending object/${name}` }));

// objectstack#36904 — the designer has no 「新建」 (the object list's dialog is the
// create), so what is left to guard here is the Pending changes request, which
// now opens the object's own address.
describe('a held Data field guards Pending changes (objectstack#26845)', () => {
  it('a Pending changes request for another object asks; Cancel keeps the held field, OK opens the object', async () => {
    await openTask();
    await holdAPicklist();

    confirmSpy.mockReturnValueOnce(false);
    pendingRequest('acme_note');
    await waitFor(() => expect(confirmSpy).toHaveBeenCalledTimes(1));
    expect(confirmSpy).toHaveBeenCalledWith(LEAVE_QUESTION);
    await openObjectIs('acme_task');
    expect(screen.getByTestId('studio-held')).toBeInTheDocument();

    // A request for the open object drops nothing, so it asks nothing.
    pendingRequest('acme_task');
    await openObjectIs('acme_task');
    expect(screen.getByTestId('studio-held')).toBeInTheDocument();
    expect(confirmSpy).toHaveBeenCalledTimes(1);

    confirmSpy.mockReturnValueOnce(true);
    pendingRequest('acme_note');
    await waitFor(() => expect(confirmSpy).toHaveBeenCalledTimes(2));
    await openObjectIs('acme_note');
    expect(screen.queryByTestId('studio-held')).toBeNull();
  });

  // CONTROL: nothing held, nothing asked.
  it('with no edit held, a Pending changes request never asks', async () => {
    await openTask();

    pendingRequest('acme_note');
    await openObjectIs('acme_note');
    expect(confirmSpy).not.toHaveBeenCalled();
  });
});

/*
 * objectstack#36904 — on a read-only base the Pending changes sheet reviews
 * the `.custom` pair's drafts (`draftScope`), so an object it names opens on
 * the pair's address, where an object the pair adds resolves; the base's
 * address does not name it.
 */
describe('a Pending changes request on a read-only base opens the pair\'s address (objectstack#36904)', () => {
  it('the request for another object lands on /studio/PAIR/metadata/object/NAME', async () => {
    pkgs.readOnlyBase = true;
    await openTask();
    // The pair is read off the package list after the entries read settles.
    await waitFor(() => expect(fetchListedPackageSummaries).toHaveBeenCalled());
    await act(async () => {
      await new Promise((r) => setTimeout(r, 50));
    });

    pendingRequest('acme_note');
    await screen.findByTestId('pair-landed', undefined, { timeout: 8000 });
    expect(confirmSpy).not.toHaveBeenCalled();
  });
});

/*
 * objectstack#36909, #45242 — a permission set the sheet names opens its own
 * Access page, in the package that holds the draft (`draftScope`): the package on
 * a writable base, the `.custom` pair on a read-only one. It used to go
 * through the retired Access pillar's address.
 */
describe('a Pending changes request for a permission set opens its Access page (objectstack#36909, #45242)', () => {
  it('on a writable base: /studio/PKG/access-sets?set=NAME', async () => {
    await openTask();

    fireEvent.click(screen.getByRole('button', { name: 'Pending permission/acme_sales_rep' }));
    expect(await screen.findByTestId('base-permission-landed', undefined, { timeout: 8000 })).toHaveTextContent('acme_sales_rep');
    expect(screen.queryByTestId('pair-permission-landed')).toBeNull();
    expect(confirmSpy).not.toHaveBeenCalled();
  });

  it('on a read-only base with a pair: /studio/PAIR/access-sets?set=NAME', async () => {
    pkgs.readOnlyBase = true;
    await openTask();
    await waitFor(() => expect(fetchListedPackageSummaries).toHaveBeenCalled());
    await act(async () => {
      await new Promise((r) => setTimeout(r, 50));
    });

    fireEvent.click(screen.getByRole('button', { name: 'Pending permission/acme_sales_rep' }));
    expect(await screen.findByTestId('pair-permission-landed', undefined, { timeout: 8000 })).toHaveTextContent('acme_sales_rep');
    expect(screen.queryByTestId('base-permission-landed')).toBeNull();
  });
});
