/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#46634 — the adapter reports every object definition the server
 * serves through it, with the language the request asked in. The console's
 * label lookups read a changed label off these.
 *
 * Measured through the REAL adapter and the REAL client over a scripted
 * transport.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { ObjectStackAdapter, type ObjectsServedEvent } from './index';

const BASE = 'http://test.local';
const CONTACT = { name: 'contact', label: 'Contact', fields: { email: { type: 'email', label: 'Work email' } } };
const DEAL = { name: 'deal', label: 'Deal', fields: {} };

const json = (body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json', ...headers } });

async function adapterOver(answer: (path: string) => Response | Promise<Response>) {
  const asked: string[] = [];
  const fetch = vi.fn(async (input: RequestInfo | URL) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (url.endsWith('/api/v1/discovery')) return json({ success: true, data: { capabilities: {}, routes: {} } });
    const path = decodeURIComponent(url.replace(BASE, ''));
    asked.push(path);
    return answer(path);
  });
  const ds = new ObjectStackAdapter({ baseUrl: BASE, fetch, autoReconnect: false });
  await ds.connect();
  const events: ObjectsServedEvent[] = [];
  const unsubscribe = ds.onObjectsServed((event) => events.push(event));
  return { ds, asked, events, unsubscribe };
}

const names = (events: ObjectsServedEvent[]) =>
  events.map((event) => event.objects.map((object) => (object as { name: string }).name));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('ObjectStackAdapter.onObjectsServed (objectstack#46634)', () => {
  it('reports a by-name read once, not the cached reads after it', async () => {
    // The suite runs without a DOM: the page's `<html lang>` is all the adapter reads of one.
    vi.stubGlobal('document', { documentElement: { lang: 'en' } });
    const { ds, events } = await adapterOver(() => json({ type: 'object', name: 'contact', item: CONTACT }));
    await ds.getObjectSchema('contact');
    await ds.getObjectSchema('contact');
    expect(events).toHaveLength(1);
    expect(events[0].language).toBe('en');
    expect(events[0].objects[0]).toMatchObject({ name: 'contact', fields: { email: { label: 'Work email' } } });
  });

  it('reports an object list its client reads, and hands the answer on', async () => {
    const { ds, events } = await adapterOver(() => json({ success: true, data: { type: 'object', items: [CONTACT, DEAL] } }));
    const answer = (await ds.getClient().meta.getItems('object')) as { items: unknown[] };
    expect(answer.items).toHaveLength(2);
    expect(names(events)).toEqual([['contact', 'deal']]);
  });

  it('reports no list of another type', async () => {
    const { ds, events } = await adapterOver(() => json({ success: true, data: { type: 'view', items: [{ name: 'all' }] } }));
    await ds.getClient().meta.getItems('view');
    expect(events).toEqual([]);
  });

  it("reports an app bundle's objects when it lands, and not again when one is read from it", async () => {
    const { ds, asked, events } = await adapterOver(() =>
      json(
        {
          app: { type: 'app', name: 'crm', item: { name: 'crm' } },
          objects: [
            { type: 'object', name: 'contact', item: CONTACT },
            { type: 'object', name: 'deal', item: DEAL },
          ],
          views: [],
          pages: [],
          dashboards: [],
        },
        { ETag: 'W/"b1"' },
      ),
    );
    await ds.loadAppBundle('crm');
    expect(names(events)).toEqual([['contact', 'deal']]);
    await ds.getObjectSchema('contact');
    expect(asked).toHaveLength(1);
    expect(events).toHaveLength(1);
  });

  it('names the language the request asked in, not the one it lands in', async () => {
    let land: (response: Response) => void = () => {};
    const { ds, asked, events } = await adapterOver(() => new Promise<Response>((resolve) => { land = resolve; }));
    ds.getClient().setLocale('en');
    const read = ds.getObjectSchema('contact');
    await vi.waitFor(() => expect(asked).toHaveLength(1));
    ds.getClient().setLocale('zh-CN');
    land(json({ type: 'object', name: 'contact', item: CONTACT }));
    await read;
    expect(events.map((event) => event.language)).toEqual(['en']);
  });

  it('names the language of the request, not the one before a wait for an app bundle', async () => {
    let land: (response: Response) => void = () => {};
    const page = { documentElement: { lang: 'en' } };
    vi.stubGlobal('document', page);
    const { ds, asked, events } = await adapterOver((path) =>
      path.includes('/meta/object/')
        ? json({ type: 'object', name: 'contact', item: CONTACT })
        : new Promise<Response>((resolve) => { land = resolve; }));
    const bundle = ds.loadAppBundle('crm').catch(() => undefined);
    await vi.waitFor(() => expect(asked).toHaveLength(1));
    const read = ds.getObjectSchema('contact');
    // eslint-disable-next-line object-ui/no-fixed-sleep-in-test -- proves the read sends nothing while the bundle is out
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(asked).toHaveLength(1);
    page.documentElement.lang = 'zh-CN';
    land(new Response('{}', { status: 404 }));
    await read;
    await bundle;
    expect(asked).toHaveLength(2);
    expect(events.map((event) => event.language)).toEqual(['zh-CN']);
  });

  it('clearCache tells the subscribers to forget, and an answer asked for before it is not reported', async () => {
    const lands: ((response: Response) => void)[] = [];
    const { ds, asked, events } = await adapterOver(() => new Promise<Response>((resolve) => { lands.push(resolve); }));
    const cleared = vi.fn();
    ds.onObjectsServed(() => {}, cleared);
    const before = ds.getObjectSchema('contact');
    await vi.waitFor(() => expect(asked).toHaveLength(1));
    ds.clearCache();
    expect(cleared).toHaveBeenCalledTimes(1);
    const after = ds.getObjectSchema('contact');
    await vi.waitFor(() => expect(asked).toHaveLength(2));
    lands[1](json({ type: 'object', name: 'contact', item: { ...CONTACT, label: 'New' } }));
    await after;
    lands[0](json({ type: 'object', name: 'contact', item: CONTACT }));
    await before;
    expect(events.map((event) => (event.objects[0] as { label: string }).label)).toEqual(['New']);
  });

  it('a refresh that keeps the served definitions tells nobody to forget', async () => {
    const { ds } = await adapterOver(() => json({ type: 'object', name: 'contact', item: CONTACT }));
    const cleared = vi.fn();
    ds.onObjectsServed(() => {}, cleared);
    ds.clearCache({ keepServed: true });
    expect(cleared).not.toHaveBeenCalled();
  });

  it('a listener that throws harms neither the read nor the other listeners', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { ds, events } = await adapterOver(() => json({ type: 'object', name: 'contact', item: CONTACT }));
    const late: ObjectsServedEvent[] = [];
    ds.onObjectsServed(() => { throw new Error('listener'); });
    ds.onObjectsServed((event) => late.push(event));
    await expect(ds.getObjectSchema('contact')).resolves.toMatchObject({ name: 'contact' });
    expect([events.length, late.length]).toEqual([1, 1]);
    expect(warn).toHaveBeenCalled();
  });

  it('an unsubscribed listener hears nothing', async () => {
    const { ds, events, unsubscribe } = await adapterOver(() => json({ type: 'object', name: 'contact', item: CONTACT }));
    unsubscribe();
    await ds.getObjectSchema('contact');
    expect(events).toEqual([]);
  });
});
