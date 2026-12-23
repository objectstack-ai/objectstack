// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#43566 — a create of a bundle member (`email_template`, `(name,
 * locale)`) publishes, takes back, re-reads and opens the member its own body
 * names. A create's address carries no `?member=`, and each by-name door
 * answers for the CANONICAL member when it is named none, so the publish was
 * refused and the draft stayed behind with nothing able to remove it.
 *
 * The REAL page over a REAL `MetadataClient`, whose transport is an in-memory
 * server keyed by `(name, member)` as the framework's doors were measured to
 * answer: a publish of a member with no draft `409`, a discard of one `200`
 * with `reset: false`, a create over a held pair `409`.
 */

import '@testing-library/jest-dom/vitest';
// The source under test reaches dynamic imports of these modules: their first load is paid here, at collection, never inside a case's clock (`check:test-source-alias`).
import '@objectstack/lint';
import '@objectstack/metadata-core';
import '@objectstack/formula/formula-return';
import '@objectstack/formula/eval-permissions';
import * as React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { MetadataClient } from '@object-ui/data-objectstack';

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() } }));

const CANONICAL = 'en-US';
const NAME = 'orders.shipped';
type Body = Record<string, unknown>;

const server = {
  live: new Map<string, Body>(),
  drafts: new Map<string, { body: Body; version: string }>(),
  writes: [] as string[],
  /** Refuse the next publish with this status and body. */
  refusePublish: null as null | { status: number; body: Body },
  seq: 0,
};

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const conflict = () => json(409, { error: 'wire text', code: 'METADATA_CONFLICT', currentVersion: null });
const memberOf = (body: Body) => (typeof body.locale === 'string' && body.locale.trim()) || CANONICAL;

async function serve(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const method = (init?.method ?? 'GET').toUpperCase();
  const url = new URL(String(input), 'http://console.test');
  const q = url.searchParams;
  const meta = url.pathname.match(/^\/api\/v1\/meta\/(.+)$/);
  if (!meta) return json(200, []);
  const seg = meta[1].split('/').map(decodeURIComponent);
  const rowsOf = (keys: Iterable<string>) => [...keys].map((k) => k.split('|') as [string, string]);
  if (seg[0] === '_drafts') {
    return json(200, {
      drafts: rowsOf(server.drafts.keys()).map(([name, member]) => ({ type: 'email_template', name, member, packageId: 'app.test' })),
    });
  }
  if (seg.length === 1) return json(200, { items: [...server.live.values()] });
  const named = q.get('member');
  const key = `${seg[1]}|${named ?? CANONICAL}`;
  if (method !== 'GET') server.writes.push(`${method}${seg[2] ? ` ${seg[2]}` : ''} ${named ?? '-'}`);
  if (method === 'PUT') {
    const body = JSON.parse(String(init?.body)) as Body;
    const at = `${seg[1]}|${memberOf(body)}`;
    if (server.live.has(at) || server.drafts.has(at)) return conflict();
    const version = `v${++server.seq}`;
    server.drafts.set(at, { body, version });
    return json(200, { success: true, version, seq: server.seq, state: 'draft' });
  }
  const draft = server.drafts.get(key);
  if (seg[2] === 'publish') {
    if (server.refusePublish) return json(server.refusePublish.status, server.refusePublish.body);
    const pin = (JSON.parse(String(init?.body ?? '{}')) as { draftVersion?: string }).draftVersion;
    if (draft?.version !== pin || !draft) return conflict();
    server.live.set(key, draft.body);
    server.drafts.delete(key);
    return json(200, { success: true, version: pin });
  }
  if (method === 'DELETE') return json(200, { success: true, reset: server.drafts.delete(key) });
  if (seg.length === 3) return json(404, { error: { code: 'NOT_FOUND', message: 'absent' } });
  return draft && q.get('state') === 'draft'
    ? json(200, { type: seg[0], name: seg[1], item: { ...draft.body, _draft: true }, version: draft.version })
    : json(404, { error: { code: 'NO_DRAFT', message: 'absent' } });
}

const client = vi.hoisted(() => ({ current: null as unknown }));

vi.mock('./useMetadata', async (importOriginal) => {
  const mod = await importOriginal<typeof import('./useMetadata')>();
  return {
    ...mod,
    useMetadataClient: () => client.current,
    useMetadataTypes: () => ({
      loading: false,
      entries: [
        {
          type: 'email_template', label: 'Email Template', domain: 'system', allowEnvironmentOverlay: true, allowRuntimeCreate: true,
          schema: {
            type: 'object',
            required: ['name', 'label', 'locale', 'subject'],
            properties: { name: { type: 'string' }, label: { type: 'string' }, locale: { type: 'string', default: 'en-US' }, subject: { type: 'string' } },
          },
          form: { type: 'simple', sections: [{ label: 'Basics', fields: ['name', 'label', 'locale', 'subject'].map((field) => ({ field })) }] },
          createSeed: { name: 'new_email_template', label: 'New', subject: 'Subject line', bodyHtml: '<p>Email body</p>' },
        },
      ],
    }),
  };
});

import { MetadataResourceEditPage } from './ResourceEditPage';
import { registerDefaultMetadataSchemas } from './default-schemas';

client.current = new MetadataClient({ baseUrl: '', fetch: vi.fn(serve) as unknown as typeof fetch });
registerDefaultMetadataSchemas();

beforeEach(() => {
  window.history.replaceState(null, '', '/?package=app.test');
  server.live.clear();
  server.drafts.clear();
  server.writes = [];
  server.refusePublish = null;
  server.seq = 0;
});
afterEach(() => {
  cleanup();
  window.history.replaceState(null, '', '/');
});

function Where() {
  const { pathname, search } = useLocation();
  return <div data-testid="where">{pathname + search}</div>;
}

const input = async (id: string) =>
  waitFor(() => {
    const el = document.getElementById(id) as HTMLInputElement | null;
    expect(el).not.toBeNull();
    return el!;
  }, { timeout: 8000 });

async function create(locale: string | undefined, subject: string) {
  cleanup();
  server.writes = [];
  render(
    <MemoryRouter initialEntries={['/metadata/email_template/new?package=app.test']}>
      <Routes>
        <Route path="/metadata/email_template/new" element={<><MetadataResourceEditPage type="email_template" name="" createMode /><Where /></>} />
        <Route path="/metadata/email_template/:name" element={<Where />} />
      </Routes>
    </MemoryRouter>,
  );
  fireEvent.change(await input('mdf-name'), { target: { value: NAME } });
  fireEvent.change(await input('mdf-label'), { target: { value: `Shipped ${locale ?? ''}` } });
  if (locale) fireEvent.change(await input('mdf-locale'), { target: { value: locale } });
  fireEvent.change(await input('mdf-subject'), { target: { value: subject } });
  fireEvent.click(screen.getByTestId('resource-save'));
}

const landed = (search: string) =>
  waitFor(() => expect(screen.getByTestId('where')).toHaveTextContent(`/metadata/email_template/${NAME}${search}`), { timeout: 8000 });

describe('MetadataResourceEditPage — a create addresses the bundle member its body names (objectstack#43566)', () => {
  it('a template with a locale goes live at that locale, leaves no draft, and opens at it', async () => {
    await create('zh-CN', '已发货');
    await landed('?package=app.test&member=zh-CN');
    expect(server.writes).toEqual(['PUT -', 'POST publish zh-CN']);
    expect([...server.live]).toEqual([[`${NAME}|zh-CN`, expect.objectContaining({ locale: 'zh-CN', subject: '已发货' })]]);
    expect(server.drafts.size).toBe(0);
  });

  it('the same name in a second language is a second template; in the same language it is refused with no draft left', async () => {
    await create('zh-CN', '已发货');
    await landed('?package=app.test&member=zh-CN');
    await create('en-US', 'Shipped');
    await landed('?package=app.test&member=en-US');
    expect(server.live.get(`${NAME}|zh-CN`)).toMatchObject({ subject: '已发货' });
    expect(server.live.get(`${NAME}|en-US`)).toMatchObject({ subject: 'Shipped' });

    await create('zh-CN', '另一份');
    await waitFor(() => expect(screen.getByTestId('resource-edit-error')).toHaveTextContent(NAME), { timeout: 8000 });
    expect(server.writes).toEqual([]);
    expect(server.live.get(`${NAME}|zh-CN`)).toMatchObject({ subject: '已发货' });
    expect(server.drafts.size).toBe(0);
  });

  it('a refused publish takes back the draft at that locale', async () => {
    server.refusePublish = { status: 422, body: { error: 'refused', code: 'INVALID_METADATA' } };
    await create('zh-CN', '已发货');
    await waitFor(() => expect(server.writes).toEqual(['PUT -', 'POST publish zh-CN', 'DELETE zh-CN']), { timeout: 8000 });
    expect(server.drafts.size).toBe(0);
    expect(server.live.size).toBe(0);
    expect(screen.getByTestId('where')).toHaveTextContent('/metadata/email_template/new');
  });

  it('a template with no locale names no member, and the server refuses its canonical pair a second time', async () => {
    await create(undefined, 'Shipped');
    await landed('?package=app.test');
    expect(screen.getByTestId('where')).not.toHaveTextContent('member=');
    expect(server.writes).toEqual(['PUT -', 'POST publish -']);

    await create(CANONICAL, 'Again');
    await waitFor(() => expect(screen.getByTestId('resource-edit-error')).toHaveTextContent(NAME), { timeout: 8000 });
    expect(server.writes).toEqual(['PUT -']);
    expect(server.live.get(`${NAME}|${CANONICAL}`)).toMatchObject({ subject: 'Shipped' });
    expect(server.drafts.size).toBe(0);
  });
});
