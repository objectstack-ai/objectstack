// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#43587 — seed data can be created in Studio.
 *
 *  1. The create form offers the name its save asks for, and a list of records
 *     is written as JSON, never answered with a developer's sentence.
 *  2. The name travels as the item's address: `SeedSchema` refuses it in the
 *     body, and what is sent passes that schema.
 *  3. An empty name is refused at the Name field; text that is not a list of
 *     objects at the Records field, on create and on edit. Neither sends a `PUT`.
 *  4. objectstack#39767 — a name the server's save door refuses is refused at the
 *     Name field in the reader's language, by that door's own rule, on every
 *     type no client validator judges. An edit is never judged by its name.
 *
 * The REAL page over a REAL `MetadataClient` whose transport is an in-memory
 * server recording every `PUT`.
 */

import '@testing-library/jest-dom/vitest';
import * as React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
// First loads of the page's dynamic imports, paid at collection
// (`check:test-source-alias`).
import '@objectstack/lint';
import '@objectstack/formula';
import '@objectstack/formula/eval-permissions';
import '@objectstack/formula/formula-return';
import '@objectstack/metadata-core';
import '@object-ui/plugin-detail';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { z } from 'zod';
import { SeedSchema } from '@objectstack/spec/data';
import { getMetadataTypeSchema } from '@objectstack/spec/kernel';
import { MetadataItemNameSchema } from '@objectstack/spec/shared';
import { loadStudioCatalogue } from '@object-ui/i18n/namespaces/studio';
import { MetadataClient } from '@object-ui/data-objectstack';
import { t, tOptional } from './i18n';
import { OPEN_ROW_LIST_REASON } from './OpenRowListEditor';

type Body = Record<string, unknown>;
const server = { puts: [] as Array<{ name: string; body: Body }>, stored: undefined as Body | undefined };

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

async function serve(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const method = (init?.method ?? 'GET').toUpperCase();
  const url = new URL(String(input), 'http://console.test');
  const meta = url.pathname.match(/^\/api\/v1\/meta\/(.+)$/);
  if (!meta) return json(200, []);
  const seg = meta[1]!.split('/').map(decodeURIComponent);
  if (seg[0] === '_drafts') return json(200, { drafts: [] });
  if (seg.length === 1) return json(200, { items: [] });
  if (method === 'POST' && seg[2] === 'publish') {
    return json(200, { success: true, version: 'hmac-sha256:v1', seq: 2, state: 'active', message: 'Published' });
  }
  if (method === 'PUT') {
    server.puts.push({ name: seg[1]!, body: JSON.parse(String(init?.body ?? '{}')) as Body });
    return json(200, { success: true, version: 'hmac-sha256:v1', seq: 1, state: 'draft', message: 'Saved' });
  }
  if (server.stored && seg[0] === 'seed' && seg[1] === 'demo' && url.searchParams.get('state') !== 'draft') {
    if (url.searchParams.has('layers') || seg[2] === 'layers') {
      return json(200, { type: 'seed', name: 'demo', code: null, overlay: server.stored, effective: server.stored, editable: true });
    }
    return json(200, { type: 'seed', name: 'demo', item: server.stored, editable: true });
  }
  return json(404, { error: { code: 'NO_DRAFT', message: 'absent' } });
}

await loadStudioCatalogue('zh');
const locale = vi.hoisted(() => ({ current: 'en-US' }));
vi.mock('./i18n', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useMetadataLocale: () => locale.current,
}));

const client = vi.hoisted(() => ({ current: null as unknown }));
const entry = vi.hoisted(() => ({ current: null as unknown }));

vi.mock('./useMetadata', async (importOriginal) => {
  const mod = await importOriginal<typeof import('./useMetadata')>();
  return {
    ...mod,
    useMetadataClient: () => client.current,
    useMetadataTypes: () => ({ loading: false, entries: [entry.current] }),
  };
});

import { MetadataResourceEditPage } from './ResourceEditPage';
import { registerDefaultMetadataSchemas } from './default-schemas';
import { registerBuiltinAnchors } from './anchors';
import { resolveResourceConfig } from './registry';

client.current = new MetadataClient({ baseUrl: '', fetch: vi.fn(serve) as unknown as typeof fetch });
const SEED_ENTRY = {
  type: 'seed',
  label: 'Seed Data',
  domain: 'data',
  allowEnvironmentOverlay: false,
  allowRuntimeCreate: true,
  schema: z.toJSONSchema(SeedSchema as z.ZodType, { io: 'input', unrepresentable: 'any' }),
};
// A type the console writes no create form of its own for, and judges by no
// client validator either.
const BOOK_ENTRY = {
  type: 'book',
  label: 'Documentation Book',
  domain: 'system',
  allowEnvironmentOverlay: false,
  allowRuntimeCreate: true,
  schema: z.toJSONSchema(getMetadataTypeSchema('book') as z.ZodType, { io: 'input', unrepresentable: 'any' }),
};
registerDefaultMetadataSchemas();
registerBuiltinAnchors();

const NOT_A_LIST = t(OPEN_ROW_LIST_REASON, 'en-US');
const NAME_REQUIRED = t('engine.validation.nameRequired', 'en-US');

beforeEach(() => {
  window.history.replaceState(null, '', '/?package=app.test');
  server.puts = [];
  server.stored = undefined;
  locale.current = 'en-US';
  entry.current = SEED_ENTRY;
});
afterEach(() => {
  cleanup();
  window.history.replaceState(null, '', '/');
});

function openPage(name: string, type = 'seed') {
  const path = `/metadata/${type}/${name || 'new'}`;
  render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path={path} element={<MetadataResourceEditPage type={type} name={name} createMode={!name} />} />
        <Route path={`/metadata/${type}/:name`} element={<div data-testid="landed" />} />
      </Routes>
    </MemoryRouter>,
  );
}

const field = (name: string) => document.getElementById(`mdf-${name}`) as HTMLInputElement;
const type = (name: string, value: string) => fireEvent.change(field(name), { target: { value } });
const save = () => fireEvent.click(screen.getByTestId('resource-save'));

describe('creating seed data (objectstack#43587)', () => {
  it('saves the records under the name typed, in a body the schema accepts', async () => {
    openPage('');
    await waitFor(() => expect(field('records')).toBeInstanceOf(HTMLTextAreaElement));
    expect(document.body.textContent).not.toContain('items.properties');

    type('name', 'demo');
    type('object', 'account');
    type('records', '[{"name": "Acme"}]');
    save();

    await waitFor(() => expect(server.puts).toHaveLength(1));
    expect(server.puts[0]!.name).toBe('demo');
    expect(server.puts[0]!.body).toEqual({ object: 'account', mode: 'ignore', records: [{ name: 'Acme' }] });
    expect(SeedSchema.safeParse(server.puts[0]!.body).success).toBe(true);
  });

  it('offers the choices and the default of `SeedSchema`', () => {
    const own = resolveResourceConfig('seed').createSchema!.properties as Record<string, any>;
    const served = (entry.current as { schema: { properties: Record<string, any> } }).schema.properties;
    expect([...own.mode.enum].sort()).toEqual([...served.mode.enum].sort());
    expect(resolveResourceConfig('seed').createDefaults).toEqual({ mode: served.mode.default });
    expect([...own.env.items.enum].sort()).toEqual([...served.env.items.enum].sort());
  });

  it('leaves a cleared match field and environment choice to their defaults', () => {
    const build = resolveResourceConfig('seed').createBuildBody!;
    expect(build({ name: 'demo', externalId: '', env: [] })).toEqual({ name: 'demo' });
    expect(build({ externalId: 'code', env: ['dev'] })).toEqual({ externalId: 'code', env: ['dev'] });
  });

  it('refuses an empty name at the Name field', async () => {
    openPage('');
    await waitFor(() => expect(field('name')).toBeInTheDocument());
    type('records', '[{"name": "Acme"}]');
    save();

    const said = await screen.findAllByText(NAME_REQUIRED);
    expect(said).toHaveLength(1);
    expect(said[0]!.parentElement!.contains(field('name'))).toBe(true);
    expect(server.puts).toEqual([]);
  });

  it.each([
    ['text that is not JSON', '[{"name": "Acme"'],
    ['one object', '{"name": "Acme"}'],
    ['a list of names', '["Acme"]'],
  ])('refuses %s at the Records field and keeps the text', async (_what, text) => {
    openPage('');
    await waitFor(() => expect(field('records')).toBeInTheDocument());
    type('name', 'demo');
    type('object', 'account');
    type('records', '[{"name": "Acme"}]');
    type('records', text);
    expect(screen.getByText(NOT_A_LIST).parentElement!.contains(field('records'))).toBe(true);

    save();
    await waitFor(() => expect(screen.getByTestId('resource-save')).toBeEnabled());
    expect(server.puts).toEqual([]);
    expect(field('records').value).toBe(text);
    expect(screen.getAllByText(NOT_A_LIST)).toHaveLength(1);
  });
});

describe('a name the server refuses (objectstack#39767)', () => {
  const NAME_RULE = {
    'en-US': MetadataItemNameSchema.safeParse('Demo Accounts').error!.issues[0]!.message,
    'zh-CN': tOptional('engine.validation.spec.systemIdentifier', 'zh-CN')!,
  };

  it.each([
    ['seed', 'zh-CN'],
    ['seed', 'en-US'],
    ['book', 'zh-CN'],
  ] as const)('is refused at the Name field of a new %s, in %s', async (kind, reader) => {
    locale.current = reader;
    entry.current = kind === 'seed' ? SEED_ENTRY : BOOK_ENTRY;
    openPage('', kind);
    await waitFor(() => expect(field('name')).toBeInTheDocument());
    type('name', 'Demo Accounts');
    if (kind === 'seed') {
      type('object', 'account');
      type('records', '[{"name": "Acme"}]');
    }

    // Said as it is typed, and once: the save adds no second sentence.
    const drawnAtName = () =>
      screen.getAllByText(NAME_RULE[reader]).filter((said) => said.parentElement!.contains(field('name')));
    expect(drawnAtName()).toHaveLength(1);
    save();
    await waitFor(() => expect(screen.getByTestId('resource-save')).toBeEnabled());
    expect(drawnAtName()).toHaveLength(1);
    expect(server.puts).toEqual([]);

    // A dotted name is one the server takes, so it goes.
    type('name', 'demo.accounts');
    expect(screen.queryByText(NAME_RULE[reader])).toBeNull();
    save();
    await waitFor(() => expect(server.puts).toHaveLength(1));
    expect(server.puts[0]!.name).toBe('demo.accounts');
  });
});

describe('a saved seed (objectstack#43587)', () => {
  it('is edited under the name it was stored with, whatever the rule says now (objectstack#39767)', async () => {
    server.stored = { name: 'Demo Accounts', object: 'account', records: [{ name: 'Acme' }] };
    openPage('demo');
    fireEvent.click((await screen.findAllByRole('button', { name: t('engine.edit.edit', 'en-US') }))[0]!);
    await waitFor(() => expect(JSON.parse(field('records').value)).toEqual([{ name: 'Acme' }]));
    type('records', '[{"name": "Beta"}]');
    save();
    await waitFor(() => expect(server.puts).toHaveLength(1));
  });

  it('opens with its records, and an edit that breaks them is not sent', async () => {
    server.stored = { object: 'account', records: [{ name: 'Acme' }] };
    openPage('demo');
    fireEvent.click((await screen.findAllByRole('button', { name: t('engine.edit.edit', 'en-US') }))[0]!);
    await waitFor(() => expect(JSON.parse(field('records').value)).toEqual([{ name: 'Acme' }]));

    type('records', '[{]');
    save();
    await waitFor(() => expect(screen.getByTestId('resource-save')).toBeEnabled());
    expect(server.puts).toEqual([]);

    type('records', '[{"name": "Beta"}]');
    save();
    await waitFor(() => expect(server.puts).toHaveLength(1));
    expect(server.puts[0]!.body.records).toEqual([{ name: 'Beta' }]);
  });
});
