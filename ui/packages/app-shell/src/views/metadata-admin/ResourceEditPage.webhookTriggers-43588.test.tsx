// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#43588 — a webhook made in Studio can fire, and one that cannot is
 * not saved without a word.
 *
 *  1. The create form offers the object, the trigger events, the signing
 *     secret and the headers, and its bounds agree with `WebhookSchema`.
 *  2. A create with no trigger event sends no `PUT` and says why on that
 *     field; choosing one saves a body that carries it.
 *  3. The same hold on the edit page of a stored webhook with no trigger event,
 *     unless it is switched off.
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
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { z } from 'zod';
import { checkWebhookCompleteness, getMetadataTypeSchema } from '@objectstack/spec/kernel';
import { MetadataClient } from '@object-ui/data-objectstack';
import { t } from './i18n';

const NEVER_FIRES = t('engine.validation.webhookWithoutTriggers', 'en-US');

type Body = Record<string, unknown>;
const server = { puts: [] as Array<{ name: string; body: Body }>, stored: undefined as Body | undefined, draft: undefined as Body | undefined, finding: undefined as Body | undefined };

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

async function serve(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const method = (init?.method ?? 'GET').toUpperCase();
  const url = new URL(String(input), 'http://console.test');
  const meta = url.pathname.match(/^\/api\/v1\/meta\/(.+)$/);
  if (!meta) return json(200, []);
  const seg = meta[1]!.split('/').map(decodeURIComponent);
  if (seg[0] === '_drafts') return json(200, { drafts: server.draft ? [{ type: 'webhook', name: server.draft.name, packageId: 'app.test' }] : [] });
  if (seg.length === 1) return json(200, { items: [] });
  if (method === 'POST' && seg[2] === 'publish') {
    return json(200, { success: true, version: 'hmac-sha256:v1', seq: 2, state: 'active', message: 'Published' });
  }
  if (method === 'PUT') {
    server.puts.push({ name: seg[1]!, body: JSON.parse(String(init?.body ?? '{}')) as Body });
    return json(200, { success: true, version: 'hmac-sha256:v1', seq: 1, state: 'draft', message: 'Saved' });
  }
  if (server.draft && seg[0] === 'webhook' && seg[1] === server.draft.name && url.searchParams.get('state') === 'draft') {
    return json(200, { type: 'webhook', name: seg[1], version: 'hmac-sha256:d1',
      item: { ...server.draft, _diagnostics: { valid: true, warnings: [server.finding] } } });
  }
  if (server.stored && seg[0] === 'webhook' && seg[1] === server.stored.name && url.searchParams.get('state') !== 'draft') {
    if (url.searchParams.has('layers') || seg[2] === 'layers') {
      return json(200, { type: 'webhook', name: seg[1], code: null, overlay: server.stored, effective: server.stored,
        ...(server.finding ? { _diagnostics: { valid: false, errors: [server.finding] } } : {}) });
    }
    return json(200, { type: 'webhook', name: seg[1], item: server.stored });
  }
  return json(404, { error: { code: 'NO_DRAFT', message: 'absent' } });
}

const WEBHOOK_JSON_SCHEMA = z.toJSONSchema(getMetadataTypeSchema('webhook') as z.ZodType, {
  io: 'input',
  unrepresentable: 'any',
}) as { properties: Record<string, Body>; required?: string[] };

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
entry.current = {
  type: 'webhook',
  label: 'Webhook',
  domain: 'automation',
  allowEnvironmentOverlay: true,
  allowRuntimeCreate: true,
  schema: WEBHOOK_JSON_SCHEMA,
};
registerDefaultMetadataSchemas();
registerBuiltinAnchors();

beforeEach(() => {
  window.history.replaceState(null, '', '/?package=app.test');
  server.puts = [];
  server.stored = undefined;
  server.draft = undefined;
  server.finding = undefined;
});
afterEach(() => {
  cleanup();
  window.history.replaceState(null, '', '/');
});

function openPage(name: string) {
  const path = `/metadata/webhook/${name || 'new'}`;
  render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path={path} element={<MetadataResourceEditPage type="webhook" name={name} createMode={!name} />} />
        <Route path="/metadata/webhook/:name" element={<div data-testid="landed" />} />
      </Routes>
    </MemoryRouter>,
  );
}

const rowOf = (control: HTMLElement) => control.closest('[role="group"]')!.parentElement as HTMLElement;
const save = () => fireEvent.click(screen.getByTestId('resource-save'));

describe('the webhook create form (objectstack#43588)', () => {
  it('offers every key an author sets, with the bounds and defaults of `WebhookSchema`', () => {
    const config = resolveResourceConfig('webhook');
    const props = config.createSchema!.properties as Record<string, Body>;
    expect(config.createFields).toEqual(expect.arrayContaining(['object', 'triggers', 'secret', 'headers']));
    expect([...config.createFields!].sort()).toEqual(Object.keys(props).sort());

    const spec = WEBHOOK_JSON_SCHEMA.properties;
    const authored = Object.keys(spec).filter((key) => key !== 'protection' && !key.startsWith('_'));
    expect(Object.keys(props).sort()).toEqual(authored.sort());
    expect((props.triggers!.items as Body).enum).toEqual((spec.triggers!.items as Body).enum);
    expect(props.method!.enum).toEqual(spec.method!.enum);
    for (const [field, keys] of Object.entries({
      method: ['default'],
      timeoutMs: ['default', 'minimum', 'maximum'],
      isActive: ['default'],
    })) {
      for (const key of keys) expect(props[field]![key], `${field}.${key}`).toBe(spec[field]![key]);
    }
    expect(config.createDefaults).toEqual({ method: spec.method!.default });
  });

  it('a create with no trigger event is held with the reason; choosing one saves it', async () => {
    openPage('');
    const nameBox = await screen.findByRole('textbox', { name: /^Name/ }, { timeout: 8000 });
    fireEvent.change(nameBox, { target: { value: 'order_sync' } });
    fireEvent.change(screen.getByRole('textbox', { name: /^URL/ }), { target: { value: 'https://hooks.test/orders' } });
    const created = screen.getByRole('checkbox', { name: 'Record created' });
    save();
    const issue = await within(rowOf(created)).findByTestId('schema-form-issue', {}, { timeout: 8000 });
    expect(issue).toHaveTextContent(NEVER_FIRES);
    await new Promise((r) => setTimeout(r, 300));
    expect(server.puts).toEqual([]);

    fireEvent.click(created);
    await waitFor(() => expect(screen.queryByText(NEVER_FIRES)).toBeNull());
    save();
    await waitFor(() => expect(server.puts).toHaveLength(1), { timeout: 8000 });
    expect(server.puts[0]!.body).toMatchObject({
      name: 'order_sync', url: 'https://hooks.test/orders', triggers: ['create'], method: 'POST',
    });
    expect(checkWebhookCompleteness(server.puts[0]!.body)).toEqual([]);
    await screen.findByTestId('landed', {}, { timeout: 8000 });
  });

  it('a stored webhook with no trigger event says so when it is opened, and is held on save', async () => {
    server.stored = { name: 'order_sync', label: 'Order sync', url: 'https://hooks.test/orders', method: 'POST' };
    server.finding = { path: 'triggers', message: 'the served rule text', code: 'webhook/without-triggers' };
    openPage('order_sync');
    await screen.findAllByRole('button', { name: 'Edit' }, { timeout: 8000 });
    await waitFor(() => expect(screen.getAllByText(NEVER_FIRES).length).toBeGreaterThan(0));
    // Said once: the served finding on the same field is not repeated beside it.
    expect(screen.queryByText(/the served rule text/)).toBeNull();
    fireEvent.click(screen.getAllByRole('button', { name: 'Edit' })[0]!);
    fireEvent.change(await screen.findByRole('textbox', { name: /^Label/ }), { target: { value: 'Orders' } });
    save();
    await new Promise((r) => setTimeout(r, 400));
    expect(server.puts).toEqual([]);

    fireEvent.click(screen.getByRole('checkbox', { name: 'Update' }));
    await waitFor(() => expect(screen.queryByText(NEVER_FIRES)).toBeNull());
    save();
    await waitFor(() => expect(server.puts).toHaveLength(1), { timeout: 8000 });
    expect(server.puts[0]!.body.triggers).toEqual(['update']);
  });

  it('a pending draft with no trigger event gives the reason once, not again as the served warning', async () => {
    server.stored = { name: 'order_sync', label: 'Order sync', url: 'https://hooks.test/orders', method: 'POST' };
    server.draft = { ...server.stored, label: 'Drafted label' };
    server.finding = { path: 'triggers', message: 'the served rule text', code: 'webhook/without-triggers' };
    openPage('order_sync');
    await screen.findAllByText('Drafted label', {}, { timeout: 8000 });
    await waitFor(() => expect(screen.getAllByText(NEVER_FIRES).length).toBeGreaterThan(0));
    expect(screen.queryByText(/the served rule text/)).toBeNull();
  });

  it('one that is switched off is not said to never fire, and saves as it is', async () => {
    server.stored = { name: 'order_sync', label: 'Order sync', url: 'https://hooks.test/orders', method: 'POST', isActive: false };
    openPage('order_sync');
    fireEvent.click((await screen.findAllByRole('button', { name: 'Edit' }, { timeout: 8000 }))[0]!);
    fireEvent.change(await screen.findByRole('textbox', { name: /^Label/ }), { target: { value: 'Orders' } });
    save();
    await waitFor(() => expect(server.puts).toHaveLength(1), { timeout: 8000 });
    expect(server.puts[0]!.body).toMatchObject({ label: 'Orders', isActive: false });
    expect(screen.queryByText(NEVER_FIRES)).toBeNull();
  });
});
