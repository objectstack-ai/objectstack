// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#38983 — the chat draft review card's Publish
 * (`publishReviewedDraft`) makes one listed draft live through the item
 * publish, pinned to the version the turn saved. A draft changed since the
 * turn is refused as a conflict and published by nobody; a member who may not
 * publish gets the platform's refusal, code and sentence; a refusal never
 * takes the assistant's draft back; a row with no version is never sent.
 */

import { describe, expect, it, vi } from 'vitest';
import type { DraftReviewItemParsed } from '@objectstack/spec/ai';
import { publishReviewedDraft } from './draftReviewPublish';
import { draftReceiptVersion } from '../../views/metadata-admin/draftVersionGuard';
import { draftPublishDoor } from '../../views/__tests__/draftPublishDoor-37440';

const PKG = 'com.acme.crm';

const row = (version?: string): DraftReviewItemParsed => ({
  type: 'flow',
  name: 'acme_flow',
  package: PKG,
  verdict: { publishable: true, refusals: [], advisories: [] },
  verdictRead: 'turn-end',
  review: { changes: '/studio/com.acme.crm/data?changes=review', item: '/studio/com.acme.crm/metadata/flow/acme_flow?review=1' },
  ...(version ? { version } : {}),
});

/** The turn's save of the draft, as the assistant made it; answers its receipt version. */
async function turnSaved(door: ReturnType<typeof draftPublishDoor>): Promise<string> {
  const version = draftReceiptVersion(await door.client.save('flow', 'acme_flow', { label: 'assistant' }, { mode: 'draft', packageId: PKG }));
  expect(version).toBeTruthy();
  return version!;
}

describe('the chat review card publishes the draft it lists, pinned to its saved version (objectstack#38983)', () => {
  it('publishes the draft the turn saved, naming its package and pin', async () => {
    const door = draftPublishDoor();
    const version = await turnSaved(door);
    await expect(publishReviewedDraft(door.metadataClient, row(version))).resolves.toEqual({ kind: 'published' });
    expect(door.liveOf('flow', 'acme_flow', PKG)).toEqual({ label: 'assistant' });
    expect(door.calls.find(([c]) => c === 'publish')?.[3]).toEqual({ packageId: PKG, draftVersion: version });
  });

  it('PIN: a draft another writer changed after the turn is a conflict, published by nobody and kept', async () => {
    const door = draftPublishDoor();
    const version = await turnSaved(door);
    door.interleave('flow', 'acme_flow', PKG, { label: 'theirs' });
    await expect(publishReviewedDraft(door.metadataClient, row(version))).resolves.toEqual({ kind: 'conflict' });
    expect(door.liveOf('flow', 'acme_flow', PKG)).toBeUndefined();
    expect(door.draftOf('flow', 'acme_flow', PKG)).toEqual({ label: 'theirs' });
    expect(door.calls.some(([c]) => c === 'reset')).toBe(false);
  });

  it("carries the platform's refusal (a member who may not publish) and never takes the draft back", async () => {
    const refusal = Object.assign(new Error('You may not publish flow metadata.'), { status: 403, code: 'PERMISSION_DENIED' });
    const client = { publish: vi.fn(async () => { throw refusal; }), reset: vi.fn(), getDraft: vi.fn() };
    await expect(publishReviewedDraft(client as never, row('v-1'))).resolves.toEqual({
      kind: 'refused',
      code: 'PERMISSION_DENIED',
      message: 'You may not publish flow metadata.',
    });
    expect(client.reset).not.toHaveBeenCalled();
  });

  it('never sends a row with no version: an unpinned publish would promote whatever draft is pending', async () => {
    const client = { publish: vi.fn(), reset: vi.fn(), getDraft: vi.fn() };
    await expect(publishReviewedDraft(client as never, row())).resolves.toEqual({ kind: 'refused' });
    expect(client.publish).not.toHaveBeenCalled();
  });
});
