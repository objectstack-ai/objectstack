// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/** objectstack#32064 — a sync is created whole or not at all, and a refused try leaves nothing in the way of the next. */

// Paid at collection, not inside a case's clock (check:test-source-alias).
import '@objectstack/lint';
import { describe, expect, it, vi } from 'vitest';

import { createSync, type CreateSyncClient } from './createSync';

const ITEMS = [
  { type: 'object', item: { name: 'orders_source' } },
  { type: 'object', item: { name: 'orders' } },
  { type: 'mapping', item: { name: 'orders_sync' } },
  { type: 'job', item: { name: 'orders_sync_job' } },
];
const conflict = Object.assign(new Error('exists'), { status: 409, code: 'METADATA_CONFLICT' });

function rig(over: { held?: string; pending?: number; refuseSave?: [string, unknown]; publish?: () => unknown; resetFails?: boolean } = {}) {
  const drafts = new Map<string, string>();
  const client = {
    list: vi.fn(async (): Promise<unknown[]> => (over.held ? [{ name: over.held, label: 'Held' }] : [])),
    listDrafts: vi.fn(async ({ type }: { type?: string }) => (type ? [] : Array.from({ length: over.pending ?? 0 }, () => ({})))),
    save: vi.fn(async (_type: string, name: string) => {
      if (over.refuseSave?.[0] === name) throw over.refuseSave[1];
      drafts.set(name, `v-${name}`);
      return { version: `v-${name}` };
    }),
    reset: vi.fn(async (_type: string, name: string) => { if (over.resetFails) throw new Error('down'); drafts.delete(name); }),
    publishPackageDrafts: vi.fn(async () => (over.publish ? over.publish() : { failed: [] })),
  };
  return { client, drafts, create: () => createSync(client as unknown as CreateSyncClient, 'com.acme.crm', 'orders', ITEMS, 'en-US') };
}

describe('createSync', () => {
  it('writes each item as a new draft of the package, then publishes once', async () => {
    const { client, create } = rig();
    expect(await create()).toEqual({ ok: true, served: true });
    expect(client.save.mock.calls.map(([type, name]) => `${type} ${name}`)).toEqual(['object orders_source', 'object orders', 'mapping orders_sync', 'job orders_sync_job']);
    expect(client.save).toHaveBeenCalledWith('object', 'orders', ITEMS[1].item, { mode: 'draft', packageId: 'com.acme.crm', ifNoneMatch: '*', createOnly: true, surface: 'studio' });
    expect(client.publishPackageDrafts).toHaveBeenCalledTimes(1);
    expect(client.reset).not.toHaveBeenCalled();
  });

  it('writes nothing over a name that is taken', async () => {
    const { client, create } = rig({ held: 'orders' });
    expect(await create()).toEqual({ ok: false, refusal: { kind: 'taken', name: 'orders', label: 'Held' } });
    expect(client.save).not.toHaveBeenCalled();
  });

  it('writes nothing while the package holds somebody else\'s unpublished changes', async () => {
    const { client, create } = rig({ pending: 2 });
    expect(await create()).toEqual({ ok: false, refusal: { kind: 'drafts', count: 2 } });
    expect(client.save).not.toHaveBeenCalled();
    expect(client.publishPackageDrafts).not.toHaveBeenCalled();
  });

  it('takes its drafts back when a later item is refused, and names that item', async () => {
    const refusal = new Error('bad mapping');
    const { client, drafts, create } = rig({ refuseSave: ['orders_sync', refusal] });
    expect(await create()).toEqual({ ok: false, refusal: { kind: 'item', type: 'mapping', path: '', error: refusal } });
    expect(drafts.size).toBe(0);
    expect(client.publishPackageDrafts).not.toHaveBeenCalled();
    // Each pinned to the version this try wrote, so another person's newer draft is never removed.
    expect(client.reset).toHaveBeenCalledWith('object', 'orders', expect.objectContaining({ state: 'draft', packageId: 'com.acme.crm' }));
  });

  it('a name another writer took in between is said as taken', async () => {
    const { create } = rig({ refuseSave: ['orders_source', conflict] });
    expect(await create()).toMatchObject({ ok: false, refusal: { kind: 'taken', name: 'orders_source' } });
  });

  it('a conflict that is not about the name keeps the server\'s sentence', async () => {
    const disabled = Object.assign(new Error('The package is disabled.'), { status: 409, code: 'RESOURCE_CONFLICT' });
    const { create } = rig({ refuseSave: ['orders_source', disabled] });
    expect(await create()).toMatchObject({ ok: false, refusal: { kind: 'item', type: 'object', error: disabled } });
  });

  it('says that a published object is not served yet, so that no copy is started', async () => {
    const { create } = rig({ publish: () => ({ failed: [], outcome: 'published_unregistered' }) });
    expect(await create()).toEqual({ ok: true, served: false });
  });

  it.each([[true, { ok: true, served: true }], [false, { ok: false, refusal: { kind: 'item', type: 'job' } }]])(
    'a publish whose answer is lost is read back: landed %s', async (landed, answer) => {
      const { client, create } = rig({ publish: () => { throw new Error('network'); } });
      client.list.mockResolvedValueOnce([]).mockResolvedValueOnce(landed ? [{ name: 'orders' }] : []);
      expect(await create()).toMatchObject(answer);
    },
  );

  it('a draft that could not be taken back is not read as a sync that landed', async () => {
    const { client, create } = rig({ publish: () => { throw new Error('network'); }, resetFails: true });
    client.list.mockResolvedValueOnce([]).mockResolvedValueOnce([{ name: 'orders' }]);
    client.listDrafts.mockResolvedValueOnce([]).mockResolvedValueOnce([]).mockResolvedValueOnce([{ name: 'orders' }]);
    expect(await create()).toMatchObject({ ok: false, refusal: { kind: 'item', type: 'job' } });
  });

  it('after a refused publish a second try is not refused by its own first one', async () => {
    let first = true;
    const { client, drafts, create } = rig({
      publish: () => {
        if (!first) return { failed: [] };
        first = false;
        return { failed: [
          { type: 'object', name: 'orders', error: 'aborted', code: 'BATCH_ABORTED' },
          { type: 'mapping', name: 'orders_sync', error: 'refused', issues: [{ path: 'datasourceSource.watermark', message: 'not exact' }] },
        ] };
      },
    });
    const refused = await create();
    expect(refused).toMatchObject({ ok: false, refusal: { kind: 'item', type: 'mapping', path: 'datasourceSource.watermark' } });
    expect((refused as { refusal: { error: Error } }).refusal.error.message).toBe('not exact');
    expect(drafts.size).toBe(0);
    expect(await create()).toEqual({ ok: true, served: true });
    expect(client.save).toHaveBeenCalledTimes(8);
  });

  it('says whose change it is when another draft of the package stopped the publish', async () => {
    const { create, drafts } = rig({ publish: () => ({ failed: [{ type: 'view', name: 'old_list', error: 'broken' }] }) });
    expect(await create()).toMatchObject({ ok: false, refusal: { kind: 'other', type: 'view', name: 'old_list' } });
    expect(drafts.size).toBe(0);
  });

  it('answers the first refusal even when a draft cannot be taken back', async () => {
    const { create } = rig({ refuseSave: ['orders_sync', new Error('bad mapping')], resetFails: true });
    expect(await create()).toMatchObject({ ok: false, refusal: { kind: 'item', type: 'mapping' } });
  });
});
