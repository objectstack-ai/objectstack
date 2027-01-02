// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#45242 — what the Access pages' read says beside the body, and
 * the one write that does not wait for a publish. The client is a stub at its
 * method boundary.
 */

import '@objectstack/metadata-core';
import '@objectstack/spec/security';
import { describe, expect, it, vi } from 'vitest';
import '@object-ui/i18n/namespaces/studio';
import type { MetadataClient } from '@object-ui/data-objectstack';
import { draftPublishDoor } from '../../__tests__/draftPublishDoor-37440.js';
import type { AskClash } from '../../metadata-admin/liveMerge.js';
import { deleteAccessItem, readSetForDraft, saveSetDraft } from './studioAccessWrites.js';

const PKG = 'com.acme.crm';
const LEAD = { name: 'crm_lead', label: '销售主管', permissionSets: ['crm_rep'] };
const CHANGES = [{ path: ['label'], at: '2026-12-01T00:00:00Z', by: 'copilot' }];

const reader = (layers: Record<string, unknown>, draft: unknown) =>
  ({ layered: vi.fn(async () => layers), getDraft: vi.fn(async () => draft) }) as unknown as MetadataClient;

describe('readSetForDraft', () => {
  it('names who left the pending draft, and the published item it is compared with', async () => {
    const drafted = { ...LEAD, label: '主管' };
    const client = reader(
      { code: null, overlay: LEAD, effective: LEAD, draft: drafted, deletable: true },
      { type: 'position', name: 'crm_lead', item: drafted, draftChanges: CHANGES },
    );
    expect(await readSetForDraft(client, 'crm_lead', PKG, 'position')).toMatchObject({
      kind: 'read',
      fromDraft: true,
      body: { label: '主管' },
      changes: CHANGES,
      published: LEAD,
      removable: true,
    });
  });

  it.each([
    ['a row the server lets go', { overlay: LEAD, deletable: true }, true],
    ['a row it does not', { overlay: LEAD, deletable: false }, false],
    ['no row of its own', { overlay: null, deletable: true }, false],
  ])('says whether it can be deleted: %s', async (_name, layers, removable) => {
    const client = reader({ code: layers.overlay ? null : LEAD, effective: LEAD, draft: null, ...layers }, null);
    expect(await readSetForDraft(client, 'crm_lead', PKG, 'position')).toMatchObject({ fromDraft: false, changes: null, removable });
  });
});

describe('saveSetDraft, the first draft of a published set (ADR-0171 D5)', () => {
  const REP = { name: 'crm_rep', label: '销售代表', objects: { crm_account: { allowRead: true } } };
  const AT = ['permission', 'crm_rep'] as const;
  const PUSHED = { ...REP, objects: { ...REP.objects, crm_lead: { allowRead: true } } };
  const EDIT = { ...REP, label: '销售' };

  /** A page that has read the set, or its pending draft, and the `pushed` that went live since. */
  async function opened({ pushed, draft }: { pushed?: Record<string, unknown>; draft?: Record<string, unknown> } = {}) {
    const door = draftPublishDoor();
    const client = door.client as unknown as MetadataClient;
    door.seedLive(...AT, PKG, REP);
    if (draft) await door.client.save(...AT, draft, { mode: 'draft', packageId: PKG });
    const read = await readSetForDraft(client, 'crm_rep', PKG);
    if (read.kind !== 'read') throw new Error(read.kind);
    if (pushed) door.seedLive(...AT, PKG, pushed);
    door.calls.length = 0;
    const askClash = vi.fn<AskClash>(async () => 'cancel');
    return {
      door,
      askClash,
      save: (body: Record<string, unknown>) => saveSetDraft(client, { name: 'crm_rep', packageId: PKG, body, pin: read.pin, live: read.live, askClash }),
      draft: () => door.draftOf(...AT, PKG),
    };
  }

  it('holds what went live since the page read the set', async () => {
    const page = await opened({ pushed: PUSHED });
    const both = { ...PUSHED, label: '销售' };
    expect(await page.save(EDIT)).toMatchObject({ kind: 'saved', body: both });
    expect(page.draft()).toEqual(both);
    expect(page.askClash).not.toHaveBeenCalled();
  });

  it('is the edit as it is when nothing went live, and when a draft was pending: that one is pinned', async () => {
    const page = await opened();
    await page.save(EDIT);
    expect(page.draft()).toBe(EDIT);

    const onDraft = await opened({ pushed: PUSHED, draft: { ...REP, description: '草稿' } });
    await onDraft.save(EDIT);
    expect(onDraft.draft()).toBe(EDIT);
    expect(onDraft.door.calls.map(([call, , , options]) => [call, options.ifMatch])).toEqual([['save', 'draft-2']]);
  });

  it('asks about what both changed before anything is written, and takes the answer', async () => {
    const page = await opened({ pushed: { ...PUSHED, label: '业务员' } });
    expect(await page.save(EDIT)).toEqual({ kind: 'undecided' });
    expect(page.askClash).toHaveBeenCalledExactlyOnceWith({
      type: 'permission',
      name: 'crm_rep',
      ours: { ...PUSHED, label: '销售' },
      theirs: { ...PUSHED, label: '业务员' },
    });
    expect(page.draft()).toBeUndefined();

    page.askClash.mockResolvedValue('theirs');
    await page.save(EDIT);
    expect(page.draft()).toEqual({ ...PUSHED, label: '业务员' });
  });

  it('is refused when it cannot see what is live: the publish of a draft would not notice', async () => {
    const page = await opened({ pushed: PUSHED });
    const error = new Error('offline');
    page.door.client.layered = () => Promise.reject(error);
    expect(await page.save(EDIT)).toEqual({ kind: 'refused', error });
    expect(page.draft()).toBeUndefined();
  });
});

describe('deleteAccessItem', () => {
  const deleter = (reset: () => Promise<unknown>) => ({ reset: vi.fn(reset) }) as unknown as MetadataClient;

  it('deletes the published item at its package', async () => {
    const client = deleter(async () => ({ reset: true }));
    expect(await deleteAccessItem(client, 'crm_lead', PKG, 'position')).toEqual({ kind: 'saved', pin: null });
    expect(client.reset).toHaveBeenCalledWith('position', 'crm_lead', { packageId: PKG });
  });

  it('is a refusal, with the sentence the server gave, when nothing was removed', async () => {
    const outcome = await deleteAccessItem(deleter(async () => ({ reset: false, message: '没有可删除的内容' })), 'crm_lead', PKG, 'position');
    expect(outcome).toMatchObject({ kind: 'refused', error: { message: '没有可删除的内容' } });
  });

  it('carries the server’s error', async () => {
    const error = new Error('refused');
    const outcome = await deleteAccessItem(deleter(async () => Promise.reject(error)), 'crm_lead', PKG, 'position');
    expect(outcome).toEqual({ kind: 'refused', error });
  });
});
