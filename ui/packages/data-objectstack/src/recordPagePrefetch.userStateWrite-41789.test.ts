/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#41789 — a write to the per-user UI state store
 * (`sys_user_preference`: the recent-items entry a record open writes) keeps
 * the record page payloads the adapter holds, prefetched or on the wire,
 * unless the payload's request names that store. Every other write still
 * drops them (`./recordPageStaleness`).
 *
 * Through the REAL adapter and client, over a transport that holds every data
 * request until the test answers it, so "on the wire" is genuinely pending.
 */
import { describe, it, expect, vi } from 'vitest';
import { ObjectStackAdapter } from './index';
import { RECORD_PAGE_INDEPENDENT_RESOURCES, recordPageNamedObjects, writeStalesRecordPage } from './recordPageStaleness';

const BASE = 'http://test.local';

interface HeldRequest {
  method: string;
  path: string;
  respond: (status: number, body: unknown) => void;
}

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

async function heldAdapter() {
  const held: HeldRequest[] = [];
  const fetch = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const method = (init?.method ?? 'GET').toUpperCase();
    if (url.endsWith('/api/v1/discovery')) {
      return Promise.resolve(json(200, { success: true, data: { capabilities: {}, routes: {} } }));
    }
    return new Promise<Response>((resolve) => {
      held.push({ method, path: url.replace(BASE, ''), respond: (status, body) => resolve(json(status, body)) });
    });
  });
  const ds = new ObjectStackAdapter({ baseUrl: BASE, fetch, autoReconnect: false });
  await ds.connect();
  return { ds, held };
}

async function drain() {
  for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0));
}

const PREFS = 'sys_user_preference';
const REQUEST = { expand: ['owner_id'], related: [{ object: 'os_41789_task', field: 'lead', top: 3 }] };
const pageReads = (held: HeldRequest[], id: string) =>
  held.filter((r) => r.method === 'POST' && r.path.endsWith(`/${id}/page`));
const payload = (id: string) => ({ success: true, data: { record: { id, name: id } } });

/** Write `resource` through the adapter and answer the write. */
async function write(ds: ObjectStackAdapter, held: HeldRequest[], resource: string) {
  const done = ds.update(resource, 'w1', { value: [] });
  await drain();
  const sent = held.filter((r) => r.method === 'PATCH' && r.path.includes(`/${resource}/`));
  sent[sent.length - 1].respond(200, { success: true, data: { id: 'w1', value: [] } });
  await done;
}

describe('[#41789] a user-state write keeps the record pages it cannot stale', () => {
  it('a prefetched neighbour survives the recent-items write: the step opens from it and asks nothing', async () => {
    const { ds, held } = await heldAdapter();
    ds.prefetchRecordPage('os_41789_lead', 'L2', REQUEST);
    await drain();
    expect(pageReads(held, 'L2')).toHaveLength(1);
    pageReads(held, 'L2')[0].respond(200, payload('L2'));

    await write(ds, held, PREFS);

    const page = ds.getRecordPage('os_41789_lead', 'L2', REQUEST);
    await drain();
    expect(pageReads(held, 'L2')).toHaveLength(1);
    expect((await page)?.record).toMatchObject({ id: 'L2' });
  });

  it('a page still on the wire is joined after the write, not asked again', async () => {
    const { ds, held } = await heldAdapter();
    const first = ds.getRecordPage('os_41789_lead', 'L1', REQUEST);
    await drain();
    await write(ds, held, PREFS);
    const second = ds.getRecordPage('os_41789_lead', 'L1', REQUEST);
    await drain();
    expect(pageReads(held, 'L1')).toHaveLength(1);
    pageReads(held, 'L1')[0].respond(200, payload('L1'));
    await expect(second).resolves.toEqual(await first);
  });

  it('CONTROL: a write to a related object still drops the prefetched page, and the step reads it again', async () => {
    const { ds, held } = await heldAdapter();
    ds.prefetchRecordPage('os_41789_lead', 'L2', REQUEST);
    await drain();
    pageReads(held, 'L2')[0].respond(200, payload('L2'));

    await write(ds, held, 'os_41789_task');

    void ds.getRecordPage('os_41789_lead', 'L2', REQUEST);
    await drain();
    expect(pageReads(held, 'L2')).toHaveLength(2);
  });

  it('CONTROL: a write to an object the request does not name still drops it (a lookup or a stream may read it)', async () => {
    const { ds, held } = await heldAdapter();
    ds.prefetchRecordPage('os_41789_lead', 'L2', REQUEST);
    await drain();
    pageReads(held, 'L2')[0].respond(200, payload('L2'));

    await write(ds, held, 'os_41789_account');

    void ds.getRecordPage('os_41789_lead', 'L2', REQUEST);
    await drain();
    expect(pageReads(held, 'L2')).toHaveLength(2);
  });

  it('a page whose request names the store — its related list — is dropped by the write', async () => {
    const { ds, held } = await heldAdapter();
    const userPage = { related: [{ object: PREFS, field: 'user_id', top: 3 }] };
    ds.prefetchRecordPage('sys_user', 'U1', userPage);
    await drain();
    pageReads(held, 'U1')[0].respond(200, payload('U1'));

    await write(ds, held, PREFS);

    void ds.getRecordPage('sys_user', 'U1', userPage);
    await drain();
    expect(pageReads(held, 'U1')).toHaveLength(2);
  });
});

describe('[#41789] recordPageStaleness', () => {
  it('names the page object and each related list object, once', () => {
    expect(
      recordPageNamedObjects('lead', {
        related: [
          { object: 'task', field: 'lead' },
          { object: 'task', field: 'other_lead' },
          { object: 'note', field: 'lead' },
        ],
      } as never),
    ).toEqual(['lead', 'task', 'note']);
    expect(recordPageNamedObjects('lead', {} as never)).toEqual(['lead']);
  });

  it('only the user-state store is exempt, and only from pages that do not name it', () => {
    expect([...RECORD_PAGE_INDEPENDENT_RESOURCES]).toEqual([PREFS]);
    expect(writeStalesRecordPage(PREFS, ['lead', 'task'])).toBe(false);
    expect(writeStalesRecordPage(PREFS, [PREFS])).toBe(true);
    expect(writeStalesRecordPage(PREFS, undefined)).toBe(true);
    expect(writeStalesRecordPage('account', ['lead'])).toBe(true);
  });
});
