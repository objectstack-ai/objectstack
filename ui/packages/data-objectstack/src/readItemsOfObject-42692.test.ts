/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#42692 — `readItemsOfObject` reads one object's published pages
 * or views by that object, over the real adapter with only `fetch` doubled.
 */

import { describe, it, expect, vi } from 'vitest';
import { ObjectStackAdapter } from './index';

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

const PAGES = [
  { name: 'request_page', type: 'record', object: 'sys_approval_request' },
  { name: 'lead_page', type: 'record', object: 'crm_lead' },
  { name: 'home', type: 'home' },
];
const VIEWS = [
  { name: 'crm_lead.zz', object: 'crm_lead', viewKind: 'list' },
  { name: 'crm_lead.all', object: 'crm_lead', viewKind: 'list' },
  { name: 'crm_account.all', object: 'crm_account', viewKind: 'list' },
];

function makeAdapter(answer: (url: URL) => Response) {
  const requests: string[] = [];
  const fetchImpl = vi.fn(async (input: RequestInfo | URL) => {
    const url = new URL(String(input));
    if (!url.pathname.startsWith('/api/v1/meta/')) return json({ success: true, data: { capabilities: {}, routes: {} } });
    requests.push(url.pathname + url.search);
    return answer(url);
  });
  const ds: any = new ObjectStackAdapter({ baseUrl: 'http://test.local', fetch: fetchImpl as never });
  ds.connected = true;
  ds.connectionState = 'connected';
  return { ds: ds as ObjectStackAdapter, requests };
}

const served = (url: URL) => {
  const type = url.pathname.split('/').pop();
  return json({ type, items: type === 'page' ? PAGES : VIEWS });
};

describe('readItemsOfObject (objectstack#42692)', () => {
  it('asks the page door by object and keeps that object\u2019s pages', async () => {
    // This server answers its whole list, as one that does not read `?object=` does.
    const { ds, requests } = makeAdapter(served);
    expect((await ds.readItemsOfObject('page', 'sys_approval_request')).map((p) => p.name)).toEqual(['request_page']);
    expect(requests).toEqual(['/api/v1/meta/page?object=sys_approval_request']);
  });

  it('answers an object\u2019s views by the rule its list tabs use', async () => {
    const { ds, requests } = makeAdapter(served);
    expect((await ds.readItemsOfObject('view', 'crm_lead')).map((v) => v.name)).toEqual(['crm_lead.all', 'crm_lead.zz']);
    expect(requests).toEqual(['/api/v1/meta/view?object=crm_lead']);
  });

  it('asks the server each time', async () => {
    const { ds, requests } = makeAdapter(served);
    await ds.readItemsOfObject('page', 'crm_lead');
    await ds.readItemsOfObject('page', 'crm_lead');
    expect(requests).toHaveLength(2);
  });

  it('rejects with the server\u2019s status and code', async () => {
    const { ds } = makeAdapter(() => json({ error: { code: 'SERVICE_UNAVAILABLE', message: 'down' } }, 503));
    await expect(ds.readItemsOfObject('page', 'crm_lead')).rejects.toMatchObject({ httpStatus: 503, code: 'SERVICE_UNAVAILABLE' });
  });
});
