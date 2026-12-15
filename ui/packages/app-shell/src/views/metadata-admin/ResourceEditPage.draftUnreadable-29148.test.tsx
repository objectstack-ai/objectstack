// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#29148 — the metadata designer takes a pending draft the server
 * refuses to read (`403 PERMISSION_DENIED`: a page carries the same audience
 * gate, `requiredPermissions`, as a dashboard) for what it is, never for "no
 * draft". Both reads that install the editor's buffer:
 *
 *  - the LOAD: no buffer is installed over the refused draft, so the published
 *    body is not offered to edit; the strip says why with the server's sentence
 *    behind Details, and no save door sends anything;
 *  - the re-read after a PUBLISH: a draft that remains and whose read is
 *    refused is not taken for "the draft is gone"; the editor closes onto the
 *    same strip instead of reopening on the published body.
 *
 * The client double refuses the draft read as the metadata client throws a
 * refused read (an `Error` carrying `status` and `code`), and resolves `null`
 * for no draft (the client's reading of a 404). Only the page canvas is
 * stubbed, to hand the test a way to dirty the buffer; the autosave and the
 * save door are shipping code.
 */

import '@testing-library/jest-dom/vitest';
// The source under test reaches a dynamic import of this module: its first load is paid here, at collection, never inside a case's clock (`check:test-source-alias`).
import '@objectstack/lint';
import '@objectstack/metadata-core';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, render, screen, fireEvent, cleanup, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { t } from './i18n';

const PAGE = {
  name: 'home',
  label: 'Home',
  type: 'home',
  template: 'default',
  regions: [{ name: 'main', components: [{ type: 'text', id: 'b1' }] }],
};
/** The pending draft: the published page plus an audience gate the author does not hold. */
const GATED_DRAFT = { ...PAGE, label: 'Home (draft)', requiredPermissions: ['crm.export_data'] };
const GATE_REFUSAL = "You do not have permission to read the pending draft of 'home'.";

type SaveOpts = { mode?: string; packageId?: string; ifMatch?: string; ifNoneMatch?: string };

const door = {
  draft: null as null | Record<string, unknown>,
  /** The draft read is refused as the read gate refuses it. */
  gated: false,
  /** A publish leaves the draft row behind, and its read is then refused. */
  gateAfterPublish: false,
  /** objectstack#41277 — the draft read fails (a 5xx), and the layers may serve no `draft` key. */
  readFails: false,
  layersOmitDraft: false,
  /** objectstack#41348 — a publish lands while another writer saves a draft, and draft reads fail from then on. */
  failAfterPublish: null as null | Record<string, unknown>,
  saves: [] as SaveOpts[],
};
const UPSTREAM = 'The metadata service is unavailable.';

const mockClient = {
  list: vi.fn(async () => []),
  listDrafts: vi.fn(async () => []),
  // The `draft` layer is served beside a readable draft (objectstack#29814),
  // and withheld with it when its read is refused.
  layered: vi.fn(async () => ({
    effective: PAGE,
    code: PAGE,
    editable: true,
    ...(door.gated || door.layersOmitDraft ? {} : { draft: door.draft }),
  })),
  getDraft: vi.fn(async (_type: string, _name: string, _opts?: { packageId?: string }) => {
    if (door.readFails) throw Object.assign(new Error(UPSTREAM), { status: 502 });
    if (door.gated) {
      throw Object.assign(new Error(GATE_REFUSAL), {
        status: 403,
        code: 'PERMISSION_DENIED',
        body: { success: false, error: { code: 'PERMISSION_DENIED', message: GATE_REFUSAL } },
      });
    }
    return door.draft ? { type: 'page', name: 'home', item: JSON.parse(JSON.stringify(door.draft)), version: 'hmac-sha256:pending' } : null;
  }),
  get: vi.fn(async () => null),
  references: vi.fn(async () => []),
  publish: vi.fn(async () => {
    if (door.failAfterPublish) {
      door.draft = door.failAfterPublish;
      door.readFails = true;
    } else if (door.gateAfterPublish) {
      door.draft = GATED_DRAFT;
      door.gated = true;
    } else {
      door.draft = null;
    }
    return { success: true };
  }),
  reset: vi.fn(async () => ({})),
  save: vi.fn(async (_type: string, _name: string, item: unknown, opts?: SaveOpts) => {
    door.saves.push({ ...(opts ?? {}) });
    door.draft = JSON.parse(JSON.stringify(item)) as Record<string, unknown>;
    return { success: true, version: 'hmac-sha256:receipt', state: 'draft' };
  }),
};

vi.mock('./useMetadata', async (importOriginal) => {
  const mod = await importOriginal<typeof import('./useMetadata')>();
  return {
    ...mod,
    useMetadataClient: () => mockClient,
    useMetadataTypes: () => ({
      entries: [{ type: 'page', name: 'page', label: 'Page', allowEnvironmentOverlay: true, schema: { required: [] } }],
    }),
  };
});

import { MetadataResourceEditPage } from './ResourceEditPage';
import { registerMetadataPreview, getMetadataPreview } from './preview-registry';

/** Canvas stand-in: its only job is to dirty the buffer, which arms the real Save. */
function StubPageCanvas({ onPatch }: { onPatch?: (patch: Record<string, unknown>) => void }) {
  return (
    <button type="button" onClick={() => onPatch?.({ label: 'Edited in the designer' })}>
      patch the draft
    </button>
  );
}

const realPagePreview = getMetadataPreview('page');

beforeEach(() => {
  door.draft = null;
  door.gated = false;
  door.gateAfterPublish = false;
  door.readFails = false;
  door.layersOmitDraft = false;
  door.failAfterPublish = null;
  door.saves.length = 0;
  for (const fn of Object.values(mockClient)) (fn as unknown as { mockClear: () => void }).mockClear();
  registerMetadataPreview('page', StubPageCanvas as never);
  window.history.replaceState(null, '', '/metadata/page/home?package=com.acme.app');
});

afterEach(() => {
  cleanup();
  if (realPagePreview) registerMetadataPreview('page', realPagePreview);
  window.history.replaceState(null, '', '/');
});

function renderEditor(search = '?package=com.acme.app') {
  window.history.replaceState(null, '', `/metadata/page/home${search}`);
  render(
    <MemoryRouter initialEntries={[`/metadata/page/home${search}`]}>
      <MetadataResourceEditPage type="page" name="home" />
    </MemoryRouter>,
  );
}

/** Long enough that a save that was going to leave has left (Save is explicit since objectstack#36902). */
async function pastAnySave() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 500));
  });
}

async function expectRefusalStrip() {
  const message = await screen.findByTestId('studio-refusal-message', undefined, { timeout: 8000 });
  expect(message).toHaveTextContent(t('engine.studio.refusal.draftUnreadable', 'en-US'));
  // The server's own sentence stays reachable, behind Details.
  expect(screen.getByTestId('studio-refusal-detail')).toHaveTextContent(GATE_REFUSAL);
}

describe('MetadataResourceEditPage — a draft the server refuses to read is not "no draft" (objectstack#29148)', () => {
  it('the load opens no buffer over the refused draft: the strip says why, nothing is editable, and no save is sent', async () => {
    door.draft = GATED_DRAFT;
    door.gated = true;
    renderEditor();

    // Red on base: the refusal was read as "no draft", and the published page
    // was installed as the buffer and handed to the canvas to edit.
    await expectRefusalStrip();
    expect(mockClient.getDraft).toHaveBeenCalledWith('page', 'home', { packageId: 'com.acme.app' });
    expect(screen.queryByRole('button', { name: 'patch the draft' })).toBeNull();
    expect(screen.queryByRole('button', { name: /^Publish$/ })).toBeNull();

    await pastAnySave();
    expect(door.saves).toEqual([]);
    expect(door.draft).toStrictEqual(GATED_DRAFT);
  });

  it('the re-read after a publish: a remaining draft whose read is refused closes the editor onto the strip, and nothing is sent', async () => {
    door.draft = { ...PAGE, label: 'Home (pending)' };
    door.gateAfterPublish = true;
    renderEditor();

    await screen.findByRole('button', { name: 'patch the draft' }, { timeout: 8000 });
    const publish = screen.getByTestId('resource-draft-publish');
    await waitFor(() => expect(publish).toBeEnabled(), { timeout: 8000 });
    fireEvent.click(publish);
    await waitFor(() => expect(mockClient.publish).toHaveBeenCalled(), { timeout: 8000 });

    // Red on base: the refused re-read was taken for "the draft is gone", and
    // the published page was reinstalled as the buffer, open to edit.
    await expectRefusalStrip();
    expect(screen.queryByRole('button', { name: 'patch the draft' })).toBeNull();

    await pastAnySave();
    expect(door.saves).toEqual([]);
    expect(door.draft).toStrictEqual(GATED_DRAFT);
  });

  it('CONTROL: with no pending draft the published page opens, and an edit saves pinned to "no draft row"', async () => {
    renderEditor();

    fireEvent.click(await screen.findByRole('button', { name: 'patch the draft' }, { timeout: 8000 }));
    expect(screen.queryByTestId('studio-refusal')).toBeNull();
    await waitFor(() => expect(screen.getByTestId('resource-save')).toBeEnabled(), { timeout: 8000 });
    fireEvent.click(screen.getByTestId('resource-save'));
    await waitFor(() => expect(door.saves).toHaveLength(1), { timeout: 8000 });
    expect(door.saves[0]).toMatchObject({ mode: 'draft', packageId: 'com.acme.app', ifNoneMatch: '*' });
    expect(door.saves[0]).not.toHaveProperty('ifMatch');
  });
});

describe('MetadataResourceEditPage — a draft read that fails is not "no draft" where the layers cannot say (objectstack#41277)', () => {
  it('the load opens no buffer: the page says the load failed with the server\'s sentence, and no save is sent over the pending draft', async () => {
    door.draft = { ...PAGE, label: 'Home (pending elsewhere)' };
    door.readFails = true;
    door.layersOmitDraft = true;
    renderEditor();

    const message = await screen.findByTestId('studio-refusal-message', undefined, { timeout: 8000 });
    expect(message).toHaveTextContent(UPSTREAM);
    expect(screen.queryByRole('button', { name: 'patch the draft' })).toBeNull();
    expect(screen.queryByTestId('resource-save')).toBeNull();

    await pastAnySave();
    expect(door.saves).toEqual([]);
    expect(door.draft).toStrictEqual({ ...PAGE, label: 'Home (pending elsewhere)' });
  });

  it('CONTROL: the same failed read beside layers that serve `draft: null` opens the published page', async () => {
    door.readFails = true;
    renderEditor();

    expect(await screen.findByRole('button', { name: 'patch the draft' }, { timeout: 8000 })).toBeInTheDocument();
    expect(screen.queryByTestId('studio-refusal')).toBeNull();
  });
});

describe('MetadataResourceEditPage — a failed draft read pins a save only where the layers say no draft is pending (objectstack#41348)', () => {
  /** Another writer's draft, pending where this page saves. */
  const ELSEWHERE = { ...PAGE, label: 'Home (pending elsewhere)' };

  async function expectLoadFailureStrip() {
    const message = await screen.findByTestId('studio-refusal-message', undefined, { timeout: 8000 });
    expect(message).toHaveTextContent(UPSTREAM);
    expect(screen.queryByRole('button', { name: 'patch the draft' })).toBeNull();
    expect(screen.queryByTestId('resource-save')).toBeNull();
  }

  async function patchAndSave() {
    fireEvent.click(await screen.findByRole('button', { name: 'patch the draft' }, { timeout: 8000 }));
    await waitFor(() => expect(screen.getByTestId('resource-save')).toBeEnabled(), { timeout: 8000 });
    fireEvent.click(screen.getByTestId('resource-save'));
  }

  it('the load: layers that serve a pending draft beside a failed read open no buffer, and no save is sent over that draft', async () => {
    door.draft = ELSEWHERE;
    door.readFails = true;
    renderEditor();

    // Red on base: the layers' `draft` made the failure read as resolved, the
    // buffer opened with no pin, and its save went out unpinned over the draft.
    await expectLoadFailureStrip();
    await pastAnySave();
    expect(door.saves).toEqual([]);
    expect(door.draft).toStrictEqual(ELSEWHERE);
  });

  it('the load: layers that serve `draft: null` at the draft read\'s package stand in, and the save is pinned to "no draft row"', async () => {
    door.readFails = true;
    renderEditor();

    await patchAndSave();
    await waitFor(() => expect(door.saves).toHaveLength(1), { timeout: 8000 });
    // Red on base: the failed read pinned nothing, and the save went out unpinned.
    expect(door.saves[0]).toMatchObject({ mode: 'draft', packageId: 'com.acme.app', ifNoneMatch: '*' });
    expect(door.saves[0]).not.toHaveProperty('ifMatch');
  });

  it('the load: layers read at another package than the draft say nothing about its row, so a failed read opens no buffer', async () => {
    // `?package=all` reads the layers at `all` and the draft at no package.
    door.readFails = true;
    renderEditor('?package=all');

    // Red on base: the layers' `draft: null` was taken for this row's.
    await expectLoadFailureStrip();
    await pastAnySave();
    expect(door.saves).toEqual([]);
  });

  it('the re-read after a save: a failed re-read beside a pending draft closes the editor, and the next save is never sent unpinned', async () => {
    renderEditor();
    door.failAfterPublish = ELSEWHERE;

    await patchAndSave();
    await waitFor(() => expect(mockClient.publish).toHaveBeenCalled(), { timeout: 8000 });
    // Red on base: the failed re-read recorded no pin and left the editor open,
    // so the next save went out unpinned over the other writer's draft.
    await expectLoadFailureStrip();
    await pastAnySave();
    expect(door.saves).toHaveLength(1);
    expect(door.draft).toStrictEqual(ELSEWHERE);
  });

  it('the re-read after a publish: a failed re-read beside a pending draft closes the editor onto the load\'s failure', async () => {
    door.draft = { ...PAGE, label: 'Home (pending)' };
    renderEditor();

    await screen.findByRole('button', { name: 'patch the draft' }, { timeout: 8000 });
    door.failAfterPublish = ELSEWHERE;
    const publish = screen.getByTestId('resource-draft-publish');
    await waitFor(() => expect(publish).toBeEnabled(), { timeout: 8000 });
    fireEvent.click(publish);
    await waitFor(() => expect(mockClient.publish).toHaveBeenCalled(), { timeout: 8000 });

    // Red on base: the failed re-read was taken for "the draft is gone", and
    // the published page was reinstalled as the buffer, open to edit, unpinned.
    await expectLoadFailureStrip();
    await pastAnySave();
    expect(door.saves).toEqual([]);
    expect(door.draft).toStrictEqual(ELSEWHERE);
  });

  it('CONTROL: a draft read that succeeds still pins the save to the version it served', async () => {
    door.draft = { ...PAGE, label: 'Home (pending)' };
    renderEditor();

    await patchAndSave();
    await waitFor(() => expect(door.saves).toHaveLength(1), { timeout: 8000 });
    expect(door.saves[0]).toMatchObject({ mode: 'draft', packageId: 'com.acme.app', ifMatch: 'hmac-sha256:pending' });
    expect(screen.queryByTestId('studio-refusal')).toBeNull();
  });
});
