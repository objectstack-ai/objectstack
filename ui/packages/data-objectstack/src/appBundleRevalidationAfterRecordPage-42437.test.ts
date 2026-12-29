/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#42437 — opening a record after a pause sends the record's page
 * read ahead of the app bundle's revalidation past its lifetime.
 *
 * Measured through the REAL adapter and the REAL client over a transport that
 * holds every request open until the test answers it.
 *
 * Pinned:
 *  - past its lifetime, a bundled read answers from what is held at once, and
 *    the revalidation (`If-None-Match`) leaves only once the record page read
 *    on the wire has answered; with none on the wire it leaves at once;
 *  - its answer replaces what is held for the next read;
 *  - a metadata write while it waits makes the next bundled read ask and wait,
 *    as a write always has, and the background answer that write overtook is
 *    dropped;
 *  - `recordPagesAnswered` settles once every record page read on the wire,
 *    asked or prefetched, has answered, failures included.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { ObjectStackAdapter } from './index';

const BASE = 'http://test.local';
const APP = 'b42437_app';
const BUNDLE_PATH = `/api/v1/meta/app/${APP}/bundle`;

interface HeldRequest {
  method: string;
  path: string;
  headers: Record<string, string>;
  respond: (status: number, body?: unknown, headers?: Record<string, string>) => void;
}

function respondWith(status: number, body: unknown, headers: Record<string, string> = {}): Response {
  if (status === 304) return new Response(null, { status, headers });
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...headers },
  });
}

async function heldAdapter() {
  const held: HeldRequest[] = [];
  const fetch = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const method = (init?.method ?? 'GET').toUpperCase();
    if (url.endsWith('/api/v1/discovery')) {
      return Promise.resolve(respondWith(200, { success: true, data: { capabilities: {}, routes: {} } }));
    }
    const headers: Record<string, string> = {};
    new Headers(init?.headers ?? {}).forEach((v, k) => { headers[k] = v; });
    return new Promise<Response>((resolve) => {
      held.push({
        method,
        path: decodeURIComponent(url.replace(BASE, '')),
        headers,
        respond: (status, body, h) => resolve(respondWith(status, body, h)),
      });
    });
  });
  const ds = new ObjectStackAdapter({ baseUrl: BASE, fetch, autoReconnect: false });
  await ds.connect();
  return { ds, held };
}

async function drain() {
  for (let i = 0; i < 6; i++) await new Promise((r) => setTimeout(r, 0));
}

const contact = { name: 'b42437_contact', label: 'Contact', fields: { name: { type: 'text', label: 'Name' } } };
const task = { name: 'b42437_task', label: 'Task', fields: { contact: { type: 'lookup', reference: 'b42437_contact' } } };

/** The bundle's answer: bare, every member the envelope its by-name read answers. */
function bundle(label = 'Contact') {
  const env = (type: string, item: { name: string; [key: string]: unknown }, extra: Record<string, unknown> = {}) => ({ type, name: item.name, item, ...extra });
  return {
    app: env('app', { name: APP, label: 'App' }),
    objects: [
      env('object', { ...contact, label }, { sortability: { fields: { name: { sortable: true } } } }),
      env('object', task),
    ],
    views: [env('view', { name: 'b42437_contact.all', object: 'b42437_contact', label: 'All' })],
    pages: [env('page', { name: 'b42437_contact_page', label: 'Contact page' })],
    dashboards: [env('dashboard', { name: 'b42437_home', label: 'Home' })],
  };
}



const PAGE_PATH = '/api/v1/data/b42437_contact/c1/page';
const isBundle = (h: HeldRequest) => h.path.startsWith(BUNDLE_PATH);
const isPage = (h: HeldRequest) => h.path.startsWith(PAGE_PATH);

async function enteredPastLifetime() {
  const { ds, held } = await heldAdapter();
  const entered = ds.loadAppBundle(APP);
  await drain();
  held[0].respond(200, bundle(), { ETag: 'W/"b1"' });
  await entered;
  vi.setSystemTime(Date.now() + 24 * 60 * 60 * 1000);
  return { ds, held };
}

describe('objectstack#42437 — a bundle past its lifetime revalidates after the record page read', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('answers from what it holds at once, and asks again only once the record page read has answered', async () => {
    const { ds, held } = await enteredPastLifetime();
    const open = ds.getRecordPage('b42437_contact', 'c1', {} as never);
    await drain();
    expect(held.filter(isPage)).toHaveLength(1);

    // The record route's bundled read: answered now, from what is held.
    const schema = await ds.getClient().meta.getItem('object', 'b42437_contact');
    expect((schema as any).item.label).toBe('Contact');
    await drain();
    expect(held.filter(isBundle)).toHaveLength(1);

    held.find(isPage)!.respond(200, { success: true, data: { record: { id: 'c1' } } });
    await open;
    await drain();
    const asked = held.filter(isBundle);
    expect(asked).toHaveLength(2);
    expect(asked[1].headers['if-none-match']).toBe('W/"b1"');
    asked[1].respond(200, bundle('Person'), { ETag: 'W/"b2"' });
    await drain();
    expect(((await ds.getClient().meta.getItem('object', 'b42437_contact')) as any).item.label).toBe('Person');
    expect(held.filter(isBundle)).toHaveLength(2);
  });

  it('with no record page read on the wire, it asks again at once, in the background', async () => {
    const { ds, held } = await enteredPastLifetime();
    const schema = await ds.getClient().meta.getItem('object', 'b42437_contact');
    expect((schema as any).item.label).toBe('Contact');
    await drain();
    expect(held.filter(isBundle)).toHaveLength(2);
    held.filter(isBundle)[1].respond(304);
    await drain();
    expect(ds.peekAppBundle().status).toBe('ready');
  });

  it('peek answers ready with what it holds, its revalidation riding along as settled, after the page read', async () => {
    const { ds, held } = await enteredPastLifetime();
    const open = ds.getRecordPage('b42437_contact', 'c1', {} as never);
    await drain();
    const peek = ds.peekAppBundle();
    expect(peek.status).toBe('ready');
    expect(peek.status === 'ready' && peek.settled).toBeInstanceOf(Promise);
    await drain();
    expect(held.filter(isBundle)).toHaveLength(1);
    held.find(isPage)!.respond(404, { success: false, error: { code: 'NOT_FOUND', message: 'gone' } });
    expect(await open).toBeNull();
    await drain();
    expect(held.filter(isBundle)).toHaveLength(2);
    held.filter(isBundle)[1].respond(304);
    if (peek.status === 'ready') await peek.settled;
  });

  it('a write while it waits makes the next read ask and wait, and the overtaken background answer is dropped', async () => {
    const { ds, held } = await enteredPastLifetime();
    const open = ds.getRecordPage('b42437_contact', 'c1', {} as never);
    await drain();
    await ds.getClient().meta.getItem('object', 'b42437_contact');
    ds.invalidateCache('b42437_contact');
    const reread = ds.getClient().meta.getItem('object', 'b42437_contact');
    await drain();
    // The write's re-read asks now, page read or not, and waits for it.
    expect(held.filter(isBundle)).toHaveLength(2);
    held.filter(isBundle)[1].respond(200, bundle('Renamed'), { ETag: 'W/"b2"' });
    expect(((await reread) as any).item.label).toBe('Renamed');
    held.find(isPage)!.respond(200, { success: true, data: { record: { id: 'c1' } } });
    await open;
    await drain();
    // The background revalidation found a load had taken its place: nothing more is asked.
    expect(held.filter(isBundle)).toHaveLength(2);
    expect(((await ds.getClient().meta.getItem('object', 'b42437_contact')) as any).item.label).toBe('Renamed');
  });

  it('recordPagesAnswered settles once every record page read on the wire has answered, a failed one included', async () => {
    const { ds, held } = await heldAdapter();
    await expect(ds.recordPagesAnswered()).resolves.toBeUndefined();
    const open = ds.getRecordPage('b42437_contact', 'c1', {} as never).catch(() => 'failed');
    void ds.prefetchRecordPage('b42437_contact', 'c2', {} as never);
    await drain();
    let answered = false;
    void ds.recordPagesAnswered().then(() => { answered = true; });
    const pages = held.filter((h) => h.path.includes('/page'));
    expect(pages).toHaveLength(2);
    pages[0].respond(500, { success: false, error: { code: 'INTERNAL', message: 'boom' } });
    await drain();
    expect(answered).toBe(false);
    pages[1].respond(200, { success: true, data: { record: { id: 'c2' } } });
    await drain();
    expect(answered).toBe(true);
    expect(await open).toBe('failed');
  });
});
