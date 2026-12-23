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
import { MetadataClient } from '@object-ui/data-objectstack';
import { emitSaveAdvisories, type TranslateFn } from '../../providers/saveAdvisoryToast';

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

// objectstack#42980 — this Publish writes no draft: the turn saved it. So the
// only advisory it can raise is the publish door's own, on a 200. Driven
// through the real `MetadataClient`, wired as `useMetadataClient` wires it.
describe('the review card publish never says "Saved" (objectstack#42980)', () => {
  const FINDING = { severity: 'warning', rule: 'flow-owner', path: 'flows[0]', where: 'flow "acme_flow"', message: 'no owner', hint: 'Set one.' };
  const t = ((key: string, options?: Record<string, unknown>) =>
    Object.entries(options ?? {}).reduce(
      (out, [k, v]) => out.split(`{{${k}}}`).join(String(v)),
      String(options?.defaultValue ?? key),
    )) as TranslateFn;

  async function publishAgainst(status: number, body: unknown) {
    const warning = vi.fn<(title: string, options?: { description?: string; duration?: number }) => void>();
    const requests: string[] = [];
    const client = new MetadataClient({
      baseUrl: '',
      fetch: (async (input: RequestInfo | URL, init?: RequestInit) => {
        requests.push(`${init?.method ?? 'GET'} ${new URL(String(input), 'http://console.test').pathname}`);
        return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
      }) as typeof fetch,
      onSaveAdvisory: (ev) => emitSaveAdvisories(ev, t, { warning }),
    });
    return { result: await publishReviewedDraft(client, row('v-1')), warning, requests };
  }

  it('a refused publish raises no advisory toast, and its one request is the publish', async () => {
    const { result, warning, requests } = await publishAgainst(422, { error: 'Publish refused.', code: 'INVALID_METADATA' });
    expect(result).toMatchObject({ kind: 'refused', code: 'INVALID_METADATA' });
    expect(requests).toEqual(['POST /api/v1/meta/flow/acme_flow/publish']);
    expect(warning).not.toHaveBeenCalled();
  });

  it('an accepted publish tells its finding once, as "Published"', async () => {
    const { result, warning } = await publishAgainst(200, { success: true, version: 'v-2', advisories: [FINDING] });
    expect(result).toEqual({ kind: 'published' });
    expect(warning).toHaveBeenCalledTimes(1);
    expect(warning.mock.calls[0]?.[0]).toMatch(/^Published/);
  });
});
