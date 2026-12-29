/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#43257 — a metadata read the server can confirm is confirmed, not
 * downloaded again.
 *
 * The three reads served with an `ETag` that covers their whole answer (the
 * type list, a type's list, an item) ask with `cache: 'no-cache'`: the browser
 * sends the tag it holds on every use and a `304` moves no body. The draft
 * forms of the list and the item carry a tag too. Every other GET keeps
 * `no-store`.
 *
 * The table below names every GET of the client, so a new one has to be given
 * a side. What the browser does with the mode is not visible here (`fetch` is
 * a double); the pull request carries the browser's own readings, and
 * `packages/rest/src/meta-revalidated-reads-43257.test.ts` pins what the tag
 * follows.
 */
import { describe, it, expect, vi } from 'vitest';
import { MetadataClient } from './metadata-client';

function recordingTransport(body: unknown = {}) {
  const reads: Array<{ url: string; cache: RequestCache | undefined }> = [];
  const fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    reads.push({ url: String(input).replace('http://test.local/api/v1/meta', ''), cache: init?.cache });
    return new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
  }) as unknown as typeof globalThis.fetch;
  return { fetch, reads };
}

type Read = (client: MetadataClient) => Promise<unknown>;

const CONFIRMED: Array<[string, Read]> = [
  ['', (c) => c.listTypes()],
  ['/object', (c) => c.list('object')],
  ['/object?package=crm', (c) => c.listResponse('object', { packageId: 'crm' })],
  ['/flow', (c) => c.listResponse('flow')],
  ['/object/account', (c) => c.get('object', 'account')],
  ['/object/account?package=crm', (c) => c.get('object', 'account', { packageId: 'crm' })],
  ['/object/account?state=draft', (c) => c.get('object', 'account', { state: 'draft' })],
  ['/object?preview=draft', (c) => c.withPreviewDrafts(true).list('object')],
  ['/object/account?preview=draft', (c) => c.withPreviewDrafts(true).get('object', 'account')],
];

const NEVER_STORED: Array<[string, Read]> = [
  ['/flow/on_lead', (c) => c.get('flow', 'on_lead')],
  ['/_drafts', (c) => c.listDrafts()],
  ['/_drafts', (c) => c.list('_drafts')],
  ['/object/account/layers', (c) => c.layered('object', 'account')],
  ['/diagnostics', (c) => c.diagnostics()],
  ['/object/account/references', (c) => c.references('object', 'account').catch(() => undefined)],
  ['/object/account/diff?from=1&to=2', (c) => c.diff('object', 'account', 1, 2)],
  ['/object/account/history', (c) => c.history('object', 'account')],
  ['/object/account/audit', (c) => c.audit('object', 'account')],
];

describe('MetadataClient: which reads the browser may keep and confirm', () => {
  it.each(CONFIRMED)('GET /meta%s is confirmed on every use', async (url, read) => {
    const { fetch, reads } = recordingTransport();
    await read(new MetadataClient({ baseUrl: 'http://test.local', fetch }));
    expect(reads).toEqual([{ url, cache: 'no-cache' }]);
  });

  it.each(NEVER_STORED)('GET /meta%s is never stored', async (url, read) => {
    const { fetch, reads } = recordingTransport();
    await read(new MetadataClient({ baseUrl: 'http://test.local', fetch }));
    expect(reads).toEqual([{ url, cache: 'no-store' }]);
  });

  it('is no reuse window: a second read of one answer asks the server again', async () => {
    const { fetch, reads } = recordingTransport({ type: 'object', items: [] });
    const client = new MetadataClient({ baseUrl: 'http://test.local', fetch });
    await client.list('object');
    await client.list('object');
    expect(reads).toHaveLength(2);
  });
});
