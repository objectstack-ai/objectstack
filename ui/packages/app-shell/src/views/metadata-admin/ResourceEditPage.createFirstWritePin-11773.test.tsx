// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectui#11773 — the metadata editor's CREATE is the first-write pin.
 *
 * A create has read nothing, so it has no version to send. The `/meta` door
 * of `@objectstack/*` 18 takes `If-None-Match: *` for that case — "save only
 * where no draft row of this name is" — and refuses it `409 METADATA_CONFLICT`
 * where one is, instead of writing the new skeleton over it. It also reads the
 * pin as a create, which picks the create remedy on a sealed name
 * (objectstack-ai/objectstack#22591). Before this, `doSave` sent a create with
 * no precondition at all, which the door reads as an edit.
 *
 * The REAL page over a REAL `MetadataClient`, whose transport is an in-memory
 * server answering as the published 18.0.0-next.0 door was measured to: the
 * request headers it saw are recorded. The `doc` type's editor stands in for
 * every type (the create flow is the page's own), as in
 * `ResourceEditPage.layersUnsaved-11799.test.tsx`.
 */

import '@testing-library/jest-dom/vitest';
// The source under test reaches a dynamic import of this module: its first load is paid here, at collection, never inside a case's clock (`check:test-source-alias`).
import '@objectstack/lint';
// The source under test reaches a dynamic import of this module too (`ToolBindingFields`): its first load is paid here, at collection, never inside a case's clock.
import '@objectstack/metadata-core';
import * as React from 'react';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { z } from 'zod';
import { ComponentRegistry } from '@object-ui/core';
import { DocSchema } from '@objectstack/spec/system';
import { MetadataClient } from '@object-ui/data-objectstack';

const server = {
  drafts: new Map<string, { body: Record<string, unknown>; version: string }>(),
  /** What a publish made live (objectstack#36902: a create's Save publishes it). */
  active: new Map<string, Record<string, unknown>>(),
  /** The package each draft or live row is bound to (`?package=` on its write). */
  packages: new Map<string, string>(),
  /** Rows the list reads do not serve yet: a draft another writer saves between the create's check and its write. */
  unlisted: new Set<string>(),
  puts: [] as Array<{ name: string; ifMatch: string | null; ifNoneMatch: string | null; status: number }>,
  /** objectstack#39998 — each PUT's `?createOnly=` values, in order. */
  createOnly: [] as string[][],
  /** objectstack#36963 — the package each row a publish made live is bound to; the publish's `If-None-Match: *` reads it. */
  livePackages: new Map<string, string>(),
  /** objectstack#36963 — each publish: its preconditions, the draft it named, and the answer. */
  publishes: [] as Array<{ name: string; ifMatch: string | null; ifNoneMatch: string | null; draftVersion: string | null; status: number }>,
  /** objectstack#36963 — each draft discard (`DELETE ?state=draft`) and the `If-Match` it carried. */
  resets: [] as Array<{ name: string; ifMatch: string | null; status: number }>,
  /** objectstack#36963 — runs after a draft write lands: another writer acting in the window before the publish. */
  afterDraftWrite: null as ((key: string) => void) | null,
  seq: 0,
};

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

async function serve(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const method = (init?.method ?? 'GET').toUpperCase();
  const url = new URL(String(input), 'http://console.test');
  const meta = url.pathname.match(/^\/api\/v1\/meta\/(.+)$/);
  if (!meta) return json(200, []);
  const seg = meta[1].split('/').map(decodeURIComponent);
  const key = `${seg[0]}/${seg[1]}`;
  const pkg = url.searchParams.get('package');
  const inScope = (k: string) => !server.unlisted.has(k) && (pkg === null || server.packages.get(k) === pkg);
  if (seg[0] === '_drafts') {
    const type = url.searchParams.get('type');
    return json(200, {
      drafts: [...server.drafts.keys()]
        .filter((k) => inScope(k) && (type === null || k.split('/')[0] === type))
        .map((k) => ({ type: k.split('/')[0], name: k.split('/')[1], packageId: server.packages.get(k) })),
    });
  }
  if (seg.length === 1) {
    return json(200, {
      items: [...server.active.entries()]
        .filter(([k]) => k.split('/')[0] === seg[0] && inScope(k))
        .map(([k, body]) => ({ ...body, _packageId: server.packages.get(k) })),
    });
  }
  if (seg.length === 3 && seg[2] === 'publish' && method === 'POST') {
    const headers = new Headers(init?.headers);
    const ifMatch = headers.get('If-Match');
    const ifNoneMatch = headers.get('If-None-Match');
    const draftVersion = (JSON.parse(String(init?.body ?? '{}')) as { draftVersion?: string }).draftVersion ?? null;
    const row = server.drafts.get(key);
    // `If-None-Match: *` — no live row at this address (the publish's package); the draft pin — the draft it names.
    const liveHere = server.active.has(key) && server.livePackages.get(key) === (pkg ?? undefined);
    const refused = (ifNoneMatch === '*' && liveHere) || (draftVersion !== null && row?.version !== draftVersion);
    const status = !row ? 404 : refused ? 409 : 200;
    server.publishes.push({ name: seg[1]!, ifMatch, ifNoneMatch, draftVersion, status });
    if (!row) return json(404, { error: { code: 'NO_DRAFT', message: 'absent' } });
    if (refused) {
      return json(409, { error: `${key} was published by another writer.`, code: 'METADATA_CONFLICT', currentVersion: `sha256:${key}` });
    }
    server.active.set(key, row.body);
    if (pkg !== null) server.livePackages.set(key, pkg);
    server.drafts.delete(key);
    return json(200, { success: true, version: `sha256:${key}`, message: 'published' });
  }
  if (seg.length === 3) return json(404, { error: { code: 'NOT_FOUND', message: 'absent' } });
  if (method === 'PUT') {
    const headers = new Headers(init?.headers);
    const ifMatch = headers.get('If-Match');
    const ifNoneMatch = headers.get('If-None-Match');
    const head = server.drafts.get(key)?.version ?? null;
    const refused =
      (ifMatch !== null && ifMatch !== head) || (ifNoneMatch !== null && head !== null);
    const status = ifMatch !== null && ifNoneMatch !== null ? 400 : refused ? 409 : 200;
    server.puts.push({ name: seg[1]!, ifMatch, ifNoneMatch, status });
    server.createOnly.push(url.searchParams.getAll('createOnly'));
    if (status === 400) return json(400, { error: { code: 'VALIDATION_ERROR', message: 'Send If-Match or If-None-Match, not both.' } });
    if (status === 409) {
      return json(409, {
        error: `${key} has been modified since you loaded it. Expected parent null but current is ${head}.`,
        code: 'METADATA_CONFLICT',
        currentVersion: head,
      });
    }
    server.seq += 1;
    const version = `hmac-sha256:v${server.seq}`;
    server.drafts.set(key, { body: JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>, version });
    if (pkg !== null) server.packages.set(key, pkg);
    server.afterDraftWrite?.(key);
    return json(200, { success: true, version, seq: server.seq, state: 'draft', message: `Saved ${key}` });
  }
  if (method === 'DELETE' && url.searchParams.get('state') === 'draft') {
    const ifMatch = new Headers(init?.headers).get('If-Match');
    const head = server.drafts.get(key)?.version ?? null;
    const status = head === null ? 404 : ifMatch !== null && ifMatch !== head ? 409 : 200;
    server.resets.push({ name: seg[1]!, ifMatch, status });
    if (status === 404) return json(404, { error: { code: 'NO_DRAFT', message: 'absent' } });
    if (status === 409) return json(409, { error: `${key} draft moved.`, code: 'METADATA_CONFLICT', currentVersion: head });
    server.drafts.delete(key);
    return json(200, { success: true });
  }
  const row = url.searchParams.get('state') === 'draft' ? server.drafts.get(key) : undefined;
  if (!row) return json(404, { error: { code: 'NO_DRAFT', message: 'absent' } });
  return json(200, { type: seg[0], name: seg[1], item: { ...row.body, _draft: true }, version: row.version });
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
        { type: 'doc', label: 'Documentation', domain: 'system', allowEnvironmentOverlay: false, allowRuntimeCreate: true, schema: DOC_JSON_SCHEMA },
      ],
    }),
  };
});

import { MetadataResourceEditPage } from './ResourceEditPage';
import { registerDefaultMetadataSchemas } from './default-schemas';
import { registerBuiltinPreviews } from './previews';
import { tFormat, translateMetadataType } from './i18n';

const DOC_JSON_SCHEMA = z.toJSONSchema(DocSchema as unknown as z.ZodType) as Record<string, unknown>;
client.current = new MetadataClient({ baseUrl: '', fetch: vi.fn(serve) as unknown as typeof fetch });

registerDefaultMetadataSchemas();
registerBuiltinPreviews();

const STUB_NS = 'create-first-write-pin-11773';
function StubMarkdown({ schema }: { schema: { content?: string } }) {
  return <div data-testid="markdown-render">{schema.content}</div>;
}
beforeAll(() => {
  ComponentRegistry.register('markdown', StubMarkdown as never, { namespace: STUB_NS });
});
afterAll(() => {
  ComponentRegistry.unregister('markdown', STUB_NS);
});

beforeEach(() => {
  // objectstack#38149 — a create whose address names no package asks for one
  // first; this create's address names its package, as Setup's list now writes.
  window.history.replaceState(null, '', '/?package=app.test');
  server.drafts.clear();
  server.active.clear();
  server.packages.clear();
  server.unlisted.clear();
  server.puts = [];
  server.createOnly = [];
  server.livePackages.clear();
  server.publishes = [];
  server.resets = [];
  server.afterDraftWrite = null;
  server.seq = 0;
});
afterEach(() => {
  cleanup();
  window.history.replaceState(null, '', '/');
});

function Where() {
  return <div data-testid="where">{useLocation().pathname}</div>;
}

const source = () => screen.findByRole('textbox', { name: 'Markdown source' }, { timeout: 8000 });
const saveButton = () => screen.getByRole('button', { name: /Save \(⌘S\)/ });

/** Open the create form, name the doc "New Guide", give it a body, and press Save. */
async function createNewGuide() {
  render(
    <MemoryRouter initialEntries={['/metadata/doc/new']}>
      <Routes>
        <Route
          path="/metadata/doc/new"
          element={
            <>
              <MetadataResourceEditPage type="doc" name="" createMode />
              <Where />
            </>
          }
        />
        <Route path="/metadata/doc/:name" element={<Where />} />
      </Routes>
    </MemoryRouter>,
  );
  const label = await waitFor(() => {
    const el = document.getElementById('mdf-label') as HTMLInputElement | null;
    expect(el).not.toBeNull();
    return el!;
  }, { timeout: 8000 });
  fireEvent.change(label, { target: { value: 'New Guide' } });
  await waitFor(() => expect((document.getElementById('mdf-name') as HTMLInputElement).value).toBe('new_guide'));
  fireEvent.change(await source(), { target: { value: '# New' } });
  fireEvent.click(saveButton());
}

describe('MetadataResourceEditPage — a create sends If-None-Match: * (objectui#11773)', () => {
  it('the create is sent with the first-write pin and no If-Match, and lands live', async () => {
    await createNewGuide();
    await waitFor(() => expect(screen.getByTestId('where')).toHaveTextContent('/metadata/doc/new_guide'), { timeout: 8000 });
    expect(server.puts).toEqual([{ name: 'new_guide', ifMatch: null, ifNoneMatch: '*', status: 200 }]);
    expect(server.active.get('doc/new_guide')).toMatchObject({ name: 'new_guide', content: '# New' });
    expect(server.drafts.has('doc/new_guide')).toBe(false);
  });

  it('a create over a name that already holds a draft in its package is refused before any write, and that draft is not written over', async () => {
    server.drafts.set('doc/new_guide', { body: { name: 'new_guide', content: '# Someone else\'s' }, version: 'hmac-sha256:theirs' });
    server.packages.set('doc/new_guide', 'app.test');
    await createNewGuide();
    expect(await screen.findByTestId('resource-edit-error', {}, { timeout: 8000 })).toHaveTextContent(takenSentence());
    expect(screen.getByTestId('resource-edit-error')).not.toHaveTextContent('”: new_guide');
    expect(server.puts).toEqual([]);
    expect(server.drafts.get('doc/new_guide')?.body).toEqual({ name: 'new_guide', content: '# Someone else\'s' });
    // The page stays on the create form: nothing was created.
    expect(screen.getByTestId('where')).toHaveTextContent('/metadata/doc/new');
  });
});

/**
 * The page's refusal of a taken identifier, in the translated catalog's words:
 * its lead sentence, which the error box shows unfolded (`RefusalMessage`).
 * A holder with no label of its own (objectstack#40125) is named once, by its
 * identifier: the sentence with no label slot.
 */
function takenSentence(label?: string): string {
  const vars = { type: translateMetadataType('doc', 'en', 'Documentation'), name: 'new_guide' };
  if (label === undefined) {
    const bare = tFormat('engine.studio.create.takenNoLabel', 'en', vars);
    return bare.slice(0, bare.indexOf('”') + 1);
  }
  const sentence = tFormat('engine.studio.create.taken', 'en', { ...vars, label });
  return sentence.slice(0, sentence.indexOf(label) + label.length);
}

describe('MetadataResourceEditPage — a create never saves over a same-package item (objectstack#39998)', () => {
  it('a name a PUBLISHED item holds in the same package is refused before any write, and the live item is untouched', async () => {
    server.active.set('doc/new_guide', { name: 'new_guide', label: 'Live Guide', content: '# Live' });
    server.packages.set('doc/new_guide', 'app.test');
    await createNewGuide();
    // Settled either way: the page wrote, or it said why it did not.
    await waitFor(() => expect(server.puts.length > 0 || screen.queryByTestId('resource-edit-error') !== null).toBe(true), { timeout: 8000 });
    expect(server.puts).toEqual([]);
    expect(server.active.get('doc/new_guide')).toEqual({ name: 'new_guide', label: 'Live Guide', content: '# Live' });
    expect(screen.getByTestId('resource-edit-error')).toHaveTextContent(takenSentence('Live Guide'));
    expect(server.drafts.has('doc/new_guide')).toBe(false);
    expect(screen.getByTestId('where')).toHaveTextContent('/metadata/doc/new');
  });

  it('the same name held in ANOTHER package does not refuse the create (ADR-0150 D2/D9)', async () => {
    server.active.set('doc/new_guide', { name: 'new_guide', label: 'Their Guide', content: '# Theirs' });
    server.packages.set('doc/new_guide', 'other.pkg');
    await createNewGuide();
    await waitFor(() => expect(screen.getByTestId('where')).toHaveTextContent('/metadata/doc/new_guide'), { timeout: 8000 });
    expect(server.puts).toEqual([{ name: 'new_guide', ifMatch: null, ifNoneMatch: '*', status: 200 }]);
  });

  it('a create the door refuses 409 METADATA_CONFLICT says the translated sentence, never the wire text', async () => {
    // A draft saved after the check read the lists: only the first-write pin can refuse it.
    server.drafts.set('doc/new_guide', { body: { name: 'new_guide', content: '# Raced' }, version: 'hmac-sha256:raced' });
    server.packages.set('doc/new_guide', 'app.test');
    server.unlisted.add('doc/new_guide');
    await createNewGuide();
    expect(await screen.findByTestId('resource-edit-error', {}, { timeout: 8000 })).toHaveTextContent(takenSentence());
    expect(screen.getByTestId('resource-edit-error')).not.toHaveTextContent('”: new_guide');
    expect(server.puts).toEqual([{ name: 'new_guide', ifMatch: null, ifNoneMatch: '*', status: 409 }]);
    expect(screen.queryByText(/has been modified since you loaded it/)).toBeNull();
    expect(server.drafts.get('doc/new_guide')?.body).toEqual({ name: 'new_guide', content: '# Raced' });
  });
});

describe('MetadataResourceEditPage — a create states it is one: ?createOnly=true (objectstack#39998)', () => {
  it('the create\'s PUT carries createOnly=true, once, beside the first-write pin', async () => {
    await createNewGuide();
    await waitFor(() => expect(server.puts).toHaveLength(1), { timeout: 8000 });
    expect(server.puts[0]).toMatchObject({ name: 'new_guide', ifNoneMatch: '*' });
    expect(server.createOnly).toEqual([['true']]);
  });
});

describe('MetadataResourceEditPage — a create\'s publish sends If-None-Match: * (objectstack#36963)', () => {
  it('an item another writer publishes under the name in the window is refused, not replaced, and the create\'s draft is taken back', async () => {
    // Another writer publishes `new_guide` in this package after the create's check and draft write, before its publish.
    server.afterDraftWrite = (key) => {
      server.afterDraftWrite = null;
      server.active.set(key, { name: 'new_guide', label: 'Their Guide', content: '# Theirs' });
      server.livePackages.set(key, 'app.test');
    };
    await createNewGuide();
    expect(await screen.findByTestId('resource-edit-error', {}, { timeout: 8000 })).toHaveTextContent(takenSentence('Their Guide'));
    expect(screen.queryByText(/published by another writer/)).toBeNull();
    // Their item stays live, and the create's own draft (the receipt `v1`) was taken back, pinned to that receipt.
    expect(server.active.get('doc/new_guide')).toEqual({ name: 'new_guide', label: 'Their Guide', content: '# Theirs' });
    expect(server.publishes).toEqual([{ name: 'new_guide', ifMatch: null, ifNoneMatch: '*', draftVersion: 'hmac-sha256:v1', status: 409 }]);
    expect(server.resets).toEqual([{ name: 'new_guide', ifMatch: 'hmac-sha256:v1', status: 200 }]);
    expect(server.drafts.has('doc/new_guide')).toBe(false);
    expect(screen.getByTestId('where')).toHaveTextContent('/metadata/doc/new');
  });

  it('with no write in the window the create\'s publish carries both pins and lands live', async () => {
    await createNewGuide();
    await waitFor(() => expect(screen.getByTestId('where')).toHaveTextContent('/metadata/doc/new_guide'), { timeout: 8000 });
    expect(server.publishes).toEqual([{ name: 'new_guide', ifMatch: null, ifNoneMatch: '*', draftVersion: 'hmac-sha256:v1', status: 200 }]);
    expect(server.active.get('doc/new_guide')).toMatchObject({ name: 'new_guide', content: '# New' });
    expect(server.resets).toEqual([]);
  });
});
