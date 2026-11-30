// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#38302 — the Data pillar's own AI line over the object canvas.
 * Its 「放弃 AI 的改动」 drops the object's draft: for an object with a
 * published or code version that goes back to it; for an object the AI
 * created and nobody published there is none, and the discard deletes it.
 * The button's title and the confirm asked over an unsaved edit say which,
 * from the pillar's own reading of the object's layers (`hasBaseline`: an
 * effective or code version). Keys are named, never copy.
 *
 * The harness is the one of `DataPillar.aiDraftDiscard-36511.test.tsx`, with
 * the layers read able to serve an object that holds no layer.
 */

import '@testing-library/jest-dom/vitest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const PACKAGE = 'com.example.showcase';
const live = {
  name: 'showcase_task',
  label: 'Task',
  fields: {
    priority: { name: 'priority', label: 'Priority', type: 'text' },
  },
};
/** The AI's version: one field added. */
const aiVersion = {
  ...live,
  fields: { ...live.fields, renewal_count: { name: 'renewal_count', label: 'Renewals', type: 'number' } },
};

const minutesAgo = (n: number) => new Date(Date.now() - n * 60_000 - 5_000).toISOString();

/** What the next draft read serves: `null` for no draft. */
let draftEnvelope: Record<string, unknown> | null = null;
/** Whether the object has a version beyond its draft. */
let published = true;

const mockClient = {
  save: vi.fn(async () => ({})),
  publish: vi.fn(async () => ({})),
  reset: vi.fn(async () => {
    draftEnvelope = null;
    return {};
  }),
  list: vi.fn(async (type: string) => (type === 'object' ? [{ name: 'showcase_task', label: 'Task' }] : [])),
  listDrafts: vi.fn(async () => []),
  // objectstack#38302 — `published` false serves an object with no layer
  // beyond its draft: no published row and no code baseline.
  layered: vi.fn(async () =>
    published
      ? { effective: live, code: live, draft: draftEnvelope?.item ?? null }
      : { effective: null, code: null, overlay: null, draft: draftEnvelope?.item ?? null },
  ),
  getDraft: vi.fn(async () => draftEnvelope),
  get: vi.fn(async () => null),
  withPreviewDrafts() {
    return this;
  },
};

vi.mock('../metadata-admin/useMetadata', async (importOriginal) => {
  const mod = await importOriginal<typeof import('../metadata-admin/useMetadata')>();
  return { ...mod, useMetadataClient: () => mockClient, useMetadataTypes: () => ({ entries: [] }) };
});

vi.mock('./packages-io', async (importOriginal) => {
  const mod = await importOriginal<typeof import('./packages-io')>();
  return { ...mod, fetchPackages: vi.fn(async () => []) };
});

vi.mock('@object-ui/react', async (importOriginal) => {
  const mod = await importOriginal<typeof import('@object-ui/react')>();
  return { ...mod, useAdapter: () => dataSource };
});

import '@objectstack/lint';
import '@object-ui/plugin-detail';
import { DataPillar } from './StudioDesignSurface';
import { createEmptyDataSource, failOnAbsorbedFetchError } from './__tests__/emptyDataSource';
import { addFieldFromFormToolbar } from './__tests__/dataPillarAddField';
import { StudioSaveHarness } from './__tests__/studioSaveHarness';
import { t } from '../metadata-admin/i18n';

const discardDrafts = vi.fn(async () => ({ success: true, failedCount: 0, failed: [], discarded: [] }));
const dataSource = Object.assign(createEmptyDataSource(), {
  getClient: () => ({ packages: { discardDrafts } }),
});
failOnAbsorbedFetchError();

const L = (key: string) => t(key, 'en-US');

const confirmSpy = vi.fn((_message?: string) => true);
beforeEach(() => {
  draftEnvelope = null;
  published = true;
  confirmSpy.mockReset();
  confirmSpy.mockReturnValue(true);
  window.confirm = confirmSpy as unknown as typeof window.confirm;
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

function serveDraft(by: string) {
  draftEnvelope = {
    type: 'object',
    name: 'showcase_task',
    item: { ...aiVersion, _draft: true },
    version: 'v1',
    draftChanges: [{ path: ['fields', 'renewal_count'], by, actor: 'usr_1', at: minutesAgo(2) }],
  };
}

function renderPillar(onDraftSaved = vi.fn()): { onDraftSaved: ReturnType<typeof vi.fn> } {
  render(
    <MemoryRouter initialEntries={[`/studio/${PACKAGE}/data`]}>
      <StudioSaveHarness locale="en-US">
        <DataPillar objectName="showcase_task" packageId={PACKAGE} onDraftSaved={onDraftSaved} />
      </StudioSaveHarness>
    </MemoryRouter>,
  );
  return { onDraftSaved };
}

async function openForm(): Promise<void> {
  fireEvent.click(await screen.findByRole('button', { name: L('engine.studio.data.tab.form') }));
  await screen.findByTestId('form-toolbar');
}

const LIVE_TITLE = 'engine.studio.aiDraft.discardTitle';
const DELETE_TITLE = 'engine.studio.aiDraft.discardTitleUnpublished';
const LIVE_CONFIRM = 'engine.studio.aiDraft.discardConfirmUnsaved';
const DELETE_CONFIRM = 'engine.studio.aiDraft.discardConfirmUnsavedUnpublished';

describe('the Data pillar AI line on an object never published (objectstack#38302)', () => {
  it('an object the AI created and nobody published: the discard title says it deletes it', async () => {
    published = false;
    serveDraft('copilot');
    renderPillar();
    const line = await screen.findByTestId('studio-copilot-changes');
    await waitFor(() => expect(within(line).getByTestId('studio-ai-draft-discard')).toHaveAttribute('title', L(DELETE_TITLE)));
  });

  it('…and over an unsaved edit the confirm says so too; declined, nothing is sent', async () => {
    published = false;
    serveDraft('copilot');
    renderPillar();
    await openForm();
    await addFieldFromFormToolbar(undefined, { label: 'Due' });
    await screen.findByTestId('studio-save');
    confirmSpy.mockReturnValueOnce(false);
    fireEvent.click(screen.getByTestId('studio-ai-draft-discard'));
    expect(confirmSpy).toHaveBeenCalledWith(L(DELETE_CONFIRM));
    expect(mockClient.reset).not.toHaveBeenCalled();
  });

  it('CONTROL: an object with a published version keeps the live-version wording on the title and the confirm', async () => {
    serveDraft('copilot');
    renderPillar();
    const line = await screen.findByTestId('studio-copilot-changes');
    await waitFor(() => expect(within(line).getByTestId('studio-ai-draft-discard')).toHaveAttribute('title', L(LIVE_TITLE)));
    await openForm();
    await addFieldFromFormToolbar(undefined, { label: 'Due' });
    await screen.findByTestId('studio-save');
    confirmSpy.mockReturnValueOnce(false);
    fireEvent.click(screen.getByTestId('studio-ai-draft-discard'));
    expect(confirmSpy).toHaveBeenCalledWith(L(LIVE_CONFIRM));
  });
});
