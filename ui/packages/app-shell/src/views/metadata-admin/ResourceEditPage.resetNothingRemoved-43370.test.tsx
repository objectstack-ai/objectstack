// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#43370 — the item page reads the answer to a reset or a delete.
 *
 * The delete door answers `200` with `reset: false` and a `message` when it
 * removed nothing. Two such answers are reachable from this page, both measured
 * against a running server and quoted below: the customization of a shipped item
 * is an old row stored under no package while the page names one, and somebody
 * else removed the item after the page was opened. The page took either for a
 * reset that worked: it reloaded, or went back to the list, and said nothing.
 *
 * Both answers are pinned for an item with a shipped version (`resettable`) and
 * for one without.
 */

import '@testing-library/jest-dom/vitest';
import * as React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';

const NAME = 'team_home';
const PKG = 'com.acme.crm.custom';
const SHIPPED = { name: NAME, label: 'Team home', type: 'app', regions: [] };
const CUSTOMIZED = { ...SHIPPED, label: 'Team home, customized' };

const ROW_REMAINS =
  `No row of page/${NAME} is bound to package '${PKG}', so nothing was deleted: its package-less row remains.`;
/** objectstack#44202: the customization in use went, and an older one stored under no package shows again. */
const OLDER = { ...SHIPPED, label: 'Team home, older' };
const OLDER_SHOWS =
  `Customization overlay deleted (package=${PKG}) — page/${NAME} still carries another overlay: its package-less row remains. `
  + 'That row is an older customization, and it is in effect again. To remove it too: send this delete once more, naming no package. [seq=7]';
const ALREADY_GONE = `No page '${NAME}' found — nothing to delete.`;

/** The published row's version at load: what a Save of the loaded body is pinned to. */
const LOADED_VERSION = 'hmac-sha256:loaded';

type Answer = { success: true; reset: boolean; message: string };

/** The item's stored layers, and what the delete door answers. */
const server: { code: unknown; overlay: unknown; beneath: unknown; answer: Answer } = {
  code: null,
  overlay: null,
  /** The older customization a delete of `overlay` leaves stored. */
  beneath: null,
  answer: { success: true, reset: true, message: 'removed' },
};

const mockClient = {
  list: vi.fn(async () => []),
  listDrafts: vi.fn(async () => []),
  layered: vi.fn(async () => ({
    code: server.code,
    overlay: server.overlay,
    overlayScope: server.overlay ? 'env' : null,
    overlayVersion: server.overlay ? LOADED_VERSION : null,
    effective: server.overlay ?? server.code,
    editable: true,
    deletable: true,
    resettable: server.code != null,
  })),
  getDraft: vi.fn(async () => null),
  get: vi.fn(async () => null),
  save: vi.fn(async (..._args: unknown[]) => ({})),
  publish: vi.fn(async (..._args: unknown[]) => ({})),
  reset: vi.fn(async () => {
    if (server.answer.reset) server.overlay = server.beneath;
    return server.answer;
  }),
  references: vi.fn(async () => []),
};

vi.mock('./useMetadata', async (importOriginal) => {
  const mod = await importOriginal<typeof import('./useMetadata')>();
  return {
    ...mod,
    useMetadataClient: () => mockClient,
    useMetadataTypes: () => ({
      entries: [{ type: 'page', name: 'page', label: 'Page', allowEnvironmentOverlay: true, allowRuntimeCreate: true }],
    }),
  };
});

// The source under test reaches these by dynamic `import()`: pay their load at
// collection, never inside a case's clocked window (`check:test-source-alias`).
import '@objectstack/formula/eval-permissions';
import '@objectstack/formula/formula-return';
import '@objectstack/lint';
import '@objectstack/metadata-core';
import { MetadataResourceEditPage } from './ResourceEditPage';
import { getMetadataPreview, registerMetadataPreview, type MetadataPreviewProps } from './preview-registry';

/** Canvas stand-in that says which body the page holds, and edits it: this suite is about the delete door. */
function StubPageCanvas({ draft, onPatch }: MetadataPreviewProps) {
  return (
    <>
      <div data-testid="page-canvas">{String(draft.label)}</div>
      <button type="button" data-testid="page-canvas-edit" onClick={() => onPatch?.({ label: 'Edited' })} />
    </>
  );
}
const realPagePreview = getMetadataPreview('page');

beforeEach(() => {
  for (const fn of Object.values(mockClient)) (fn as unknown as { mockClear: () => void }).mockClear();
  window.localStorage.setItem('metadata-admin:autosave', '0');
  registerMetadataPreview('page', StubPageCanvas as never);
});

afterEach(() => {
  cleanup();
  window.localStorage.removeItem('metadata-admin:autosave');
  if (realPagePreview) registerMetadataPreview('page', realPagePreview);
  window.history.replaceState(null, '', '/');
});

/** Open the item in the package, press the button and accept the confirm. */
async function openAndConfirm(icon: 'reset-icon' | 'delete-icon') {
  const path = `/metadata/page/${NAME}?package=${PKG}`;
  window.history.replaceState(null, '', path);
  render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/metadata/page/:name" element={<MetadataResourceEditPage type="page" name={NAME} />} />
        <Route path="/metadata/page" element={<span data-testid="list-view">list</span>} />
      </Routes>
    </MemoryRouter>,
  );
  const button = await screen.findByTestId('reset-or-delete-button', {}, { timeout: 8000 });
  expect(within(button).getByTestId(icon)).toBeInTheDocument();
  await waitFor(() => expect(screen.getByTestId('page-canvas')).toHaveTextContent(CUSTOMIZED.label), { timeout: 8000 });
  fireEvent.click(button);
  fireEvent.click(within(await screen.findByRole('alertdialog')).getByTestId('resource-edit-confirm-action'));
  await waitFor(() => expect(mockClient.reset).toHaveBeenCalledTimes(1), { timeout: 8000 });
}

/**
 * Wait for the message, the last thing the page does with the answer, and read
 * it whole: a longer one leads with its first part, the rest behind "More"
 * (objectui#13332).
 */
async function expectSaid(message: string) {
  const line = await screen.findByTestId('resource-edit-error', {}, { timeout: 8000 });
  const more = within(line).queryByTestId('refusal-more');
  if (more) fireEvent.click(more);
  expect(more ? within(line).getByTestId('refusal-detail') : line).toHaveTextContent(message);
}

describe('ResourceEditPage — a reset of an item with a shipped version (objectstack#43370)', () => {
  beforeEach(() => {
    server.code = SHIPPED;
    server.overlay = CUSTOMIZED;
    server.beneath = null;
  });

  it('row removed and an older customization shows again: the page shows it, and says so with the way to remove it (objectstack#44202)', async () => {
    server.beneath = OLDER;
    server.answer = { success: true, reset: true, message: OLDER_SHOWS };
    await openAndConfirm('reset-icon');

    await expectSaid(OLDER_SHOWS);
    expect(screen.queryByTestId('list-view')).toBeNull();
    expect(screen.getByTestId('page-canvas')).toHaveTextContent(OLDER.label);
  });

  it('nothing removed: the page says what the server said, and the customization is still shown', async () => {
    server.answer = { success: true, reset: false, message: ROW_REMAINS };
    await openAndConfirm('reset-icon');

    await expectSaid(ROW_REMAINS);
    expect(screen.queryByTestId('list-view')).toBeNull();
    expect(screen.getByTestId('page-canvas')).toHaveTextContent(CUSTOMIZED.label);
  });

  it('row removed: the page shows the shipped version and no message', async () => {
    server.answer = { success: true, reset: true, message: `Reset page '${NAME}' to artifact default.` };
    await openAndConfirm('reset-icon');

    await waitFor(() => expect(screen.getByTestId('page-canvas').textContent).toBe(SHIPPED.label), { timeout: 8000 });
    expect(screen.queryByTestId('resource-edit-error')).toBeNull();
    expect(screen.queryByTestId('list-view')).toBeNull();
  });
});

describe('ResourceEditPage — a delete of an item with no shipped version (objectstack#43370)', () => {
  beforeEach(() => {
    server.code = null;
    server.overlay = CUSTOMIZED;
    server.beneath = null;
  });

  it('nothing removed: the page says what the server said and does not leave for the list', async () => {
    server.answer = { success: true, reset: false, message: ALREADY_GONE };
    await openAndConfirm('delete-icon');

    await expectSaid(ALREADY_GONE);
    expect(screen.queryByTestId('list-view')).toBeNull();
  });

  it('nothing removed: a Save after it is still pinned to what the page loaded', async () => {
    server.answer = { success: true, reset: false, message: ALREADY_GONE };
    await openAndConfirm('delete-icon');
    await expectSaid(ALREADY_GONE);

    fireEvent.click(screen.getByTestId('page-canvas-edit'));
    const save = screen.getByRole('button', { name: /^Save/ });
    await waitFor(() => expect(save).toBeEnabled());
    fireEvent.click(save);
    await waitFor(() => expect(mockClient.publish).toHaveBeenCalledTimes(1), { timeout: 8000 });

    // No draft was pending at load, and the published row was at this version.
    expect(mockClient.save.mock.calls[0]?.[3]).toMatchObject({ ifNoneMatch: '*' });
    expect(mockClient.publish.mock.calls[0]?.[2]).toMatchObject({ ifMatch: LOADED_VERSION });
  });

  it('row removed: the page goes back to the list', async () => {
    server.answer = { success: true, reset: true, message: `Deleted page '${NAME}' — it no longer exists.` };
    await openAndConfirm('delete-icon');

    expect(await screen.findByTestId('list-view', {}, { timeout: 8000 })).toBeInTheDocument();
  });
});
