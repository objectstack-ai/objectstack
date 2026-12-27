// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#45242 — what the Access pages' read says beside the body, and
 * the one write that does not wait for a publish. The client is a stub at its
 * method boundary.
 */

import '@objectstack/spec/security';
import { describe, expect, it, vi } from 'vitest';
import type { MetadataClient } from '@object-ui/data-objectstack';
import { deleteAccessItem, readSetForDraft } from './studioAccessWrites.js';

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
