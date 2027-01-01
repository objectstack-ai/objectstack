// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#47388 — a flow that is switched off and saved on the generic
 * item page (a flow opened outside its package's designer) is said to be
 * saved and off, never "live now".
 *
 *  - edit: `obsolete` and `invalid`, the two statuses a flow is off by, and the
 *    saved body's own status, not the one the page loaded;
 *  - create: this page's New flow starts switched off;
 *  - a flow that is on, a draft included, and an item of another type keep
 *    today's sentence;
 *  - a save that lands with findings says them in their own toast, and a
 *    switched-off flow's sentence stands beside it, on edit and on create;
 *  - a flow a package ships is switched in the activation ledger, which this
 *    page does not read: it offers no Save for one.
 *
 * The REAL page and flow registration over a REAL `MetadataClient`, whose
 * transport is an in-memory server. Only `sonner` and the editor's locale hook
 * are replaced.
 */

import '@testing-library/jest-dom/vitest';
// First loads of the source's dynamic imports, paid here at collection (`check:test-source-alias`).
import '@objectstack/metadata-core';
import '@objectstack/formula/formula-return';
import '@objectstack/formula/eval-permissions';
import '@objectstack/lint';
import '@object-ui/plugin-detail';
import '../studio-design/skeletons';
import * as React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { MetadataClient } from '@object-ui/data-objectstack';

const toasts = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() }));
vi.mock('sonner', () => ({ toast: toasts }));

vi.mock('./i18n', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useMetadataLocale: () => 'en-US',
}));

type Body = Record<string, unknown>;
const server = {
  active: new Map<string, { body: Body; shipped?: boolean }>(),
  drafts: new Map<string, Body>(),
  /** The authoring check's findings, on the publish door's 200. */
  advisories: [] as unknown[],
  seq: 0,
};

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const absent = () => json(404, { error: { code: 'NOT_FOUND', message: 'absent' } });

async function serve(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const method = (init?.method ?? 'GET').toUpperCase();
  const url = new URL(String(input), 'http://console.test');
  const seg = url.pathname.replace(/^\/api\/v1\/meta\//, '').split('/');
  if (seg[0] === '_drafts') return json(200, { drafts: [] });
  if (seg.length === 1) return json(200, { items: [] });
  const key = `${seg[0]}/${seg[1]}`;
  const row = server.active.get(key);
  if (seg[2] === 'references') return json(200, []);
  if (seg[2] === 'layers') {
    if (!row) return absent();
    return json(200, {
      code: row.shipped ? row.body : null,
      overlay: row.shipped ? null : row.body,
      effective: row.body,
      draft: null,
      overlayVersion: row.shipped ? null : 'pub:v0',
      ...(row.shipped ? { packageId: 'com.acme.base' } : {}),
      // As the server answers each: the shipped one is sealed.
      editable: !row.shipped,
      deletable: !row.shipped,
      resettable: !!row.shipped,
      lock: row.shipped ? 'full' : 'none',
    });
  }
  server.seq += 1;
  if (seg[2] === 'publish') {
    server.active.set(key, { body: server.drafts.get(key)! });
    server.drafts.delete(key);
    return json(200, {
      success: true,
      version: `pub:v${server.seq}`,
      seq: server.seq,
      message: `Published ${key}`,
      ...(server.advisories.length > 0 ? { advisories: server.advisories } : {}),
    });
  }
  if (method === 'PUT') {
    server.drafts.set(key, JSON.parse(String(init?.body)) as Body);
    return json(200, { success: true, version: `draft:v${server.seq}`, state: 'draft' });
  }
  if (url.searchParams.get('state') === 'draft' || !row) return absent();
  return json(200, { type: seg[0], name: seg[1], item: row.body });
}

const client = vi.hoisted(() => ({ current: null as unknown }));
vi.mock('./useMetadata', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./useMetadata')>()),
  useMetadataClient: () => client.current,
  useMetadataTypes: () => ({
    loading: false,
    error: null,
    entries: ['flow', 'doc'].map((type) => ({
      type,
      label: type,
      domain: 'system',
      allowEnvironmentOverlay: false,
      allowRuntimeCreate: true,
      schema: {
        type: 'object',
        properties: { name: { type: 'string' }, label: { type: 'string' }, description: { type: 'string' }, status: { type: 'string' } },
        required: ['name', 'label'],
      },
    })),
  }),
}));

import { registerBuiltinAnchors } from './anchors';
import { MetadataResourceEditPage } from './ResourceEditPage';
import { registerDefaultMetadataSchemas } from './default-schemas';
import { tFormat } from './i18n';
import { STUDIO_SAVE_TOAST_ID } from '../studio-design/studioSaveBar';
import { emitSaveAdvisories, type TranslateFn } from '../../providers/saveAdvisoryToast';

/** i18next's `t` over the English defaults. */
const tDefault = ((key: string, options?: Record<string, unknown>) =>
  String(options?.defaultValue ?? key).replace('{{count}}', String(options?.count))) as TranslateFn;
client.current = new MetadataClient({
  baseUrl: '',
  fetch: vi.fn(serve) as unknown as typeof fetch,
  // The console's own wiring (`useMetadataClient`).
  onSaveAdvisory: (ev) => emitSaveAdvisories(ev, tDefault, toasts),
});

registerDefaultMetadataSchemas();
registerBuiltinAnchors();

beforeEach(() => {
  server.active.clear();
  server.drafts.clear();
  server.advisories = [];
  for (const fn of Object.values(toasts)) fn.mockClear();
  vi.stubGlobal('fetch', vi.fn(async () => json(200, { data: [] })));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.history.replaceState(null, '', '/');
});

const savedOff = (items: string) => tFormat('engine.studio.save.savedOff', 'en-US', { items });
const liveNow = (items: string) => tFormat('engine.studio.save.done', 'en-US', { items });
const successes = () => toasts.success.mock.calls.map(([text]) => text);

function Where() {
  return <div data-testid="where">{useLocation().pathname}</div>;
}

/** Opens `<type>/deposit`, published with `status`. */
async function openItem(type: string, status: string | undefined, shipped = false) {
  const body = { name: 'deposit', label: 'Deposit approval', description: 'Before', ...(type === 'flow' ? { type: 'autolaunched', nodes: [], edges: [] } : {}), ...(status ? { status } : {}) };
  server.active.set(`${type}/deposit`, { body, shipped });
  render(
    <MemoryRouter initialEntries={[`/metadata/${type}/deposit`]}>
      <Routes>
        <Route path="/metadata/:type/:name" element={<MetadataResourceEditPage type={type} name="deposit" />} />
      </Routes>
    </MemoryRouter>,
  );
  await screen.findByDisplayValue('Deposit approval', {}, { timeout: 8000 });
}

/** Edits `from` to `to` and saves. */
async function editAndSave(from: string, to: string) {
  fireEvent.click(screen.getAllByRole('button', { name: 'Edit' })[0]!);
  fireEvent.change(await screen.findByDisplayValue(from), { target: { value: to } });
  const save = await screen.findByTestId('resource-save');
  await waitFor(() => expect(save).toBeEnabled());
  fireEvent.click(save);
  await waitFor(() => expect([...toasts.success.mock.calls, ...toasts.warning.mock.calls]).not.toEqual([]), { timeout: 8000 });
}

/** Makes the flow "Visitor pass" on the page's New, and lands on it. */
async function createFlow() {
  window.history.replaceState(null, '', '/metadata/flow/new?package=app.test');
  render(
    <MemoryRouter initialEntries={['/metadata/flow/new?package=app.test']}>
      <Routes>
        <Route path="/metadata/flow/new" element={<MetadataResourceEditPage type="flow" name="" createMode />} />
        <Route path="/metadata/flow/:name" element={<Where />} />
      </Routes>
    </MemoryRouter>,
  );
  fireEvent.change(await screen.findByRole('textbox', { name: /label/i }, { timeout: 8000 }), { target: { value: 'Visitor pass' } });
  fireEvent.click(screen.getByTestId('resource-save'));
  await waitFor(() => expect(screen.getByTestId('where')).toHaveTextContent('/metadata/flow/visitor_pass'), { timeout: 8000 });
}

describe('the save message of a switched-off flow on the generic item page (objectstack#47388)', () => {
  it.each(['obsolete', 'invalid'])('a flow whose status is %s is saved and off', async (status) => {
    await openItem('flow', status);
    await editAndSave('Before', 'After');
    expect(server.active.get('flow/deposit')?.body).toMatchObject({ description: 'After', status });
    expect(successes()).toEqual([savedOff('Deposit approval')]);
  });

  it.each(['active', 'draft', undefined])('a flow whose status is %s is saved and live', async (status) => {
    await openItem('flow', status);
    await editAndSave('Before', 'After');
    expect(successes()).toEqual([liveNow('Deposit approval')]);
  });

  it.each([
    ['active', 'obsolete', savedOff],
    ['obsolete', 'active', liveNow],
  ] as const)('reads the status that was saved: %s edited to %s', async (from, to, says) => {
    await openItem('flow', from);
    await editAndSave(from, to);
    expect(successes()).toEqual([says('Deposit approval')]);
  });

  it('a new flow starts switched off, and its create says so', async () => {
    await createFlow();
    expect(server.active.get('flow/visitor_pass')?.body).toMatchObject({ status: 'obsolete' });
    expect(successes()).toEqual([savedOff('Visitor pass')]);
  });

  it('an item of another type keeps today\'s sentence, whatever its status', async () => {
    await openItem('doc', 'obsolete');
    await editAndSave('Before', 'After');
    expect(successes()).toEqual([liveNow('Deposit approval')]);
  });

  it('a flow a package ships is not saved here: no Edit and no Save', async () => {
    await openItem('flow', 'active', true);
    expect(screen.queryByRole('button', { name: 'Edit' })).toBeNull();
    expect(screen.queryByTestId('resource-save')).toBeNull();
  });

  describe('with findings', () => {
    const FINDING = { severity: 'warning', rule: 'flow-x', path: 'nodes', where: 'flow "deposit"', message: 'a node has no retry', hint: 'Add one.' };
    beforeEach(() => {
      server.advisories = [FINDING];
    });
    /** One toast tells the findings, and it gives no id another toast could replace it by. */
    function expectFindingsToldOnce() {
      expect(toasts.warning).toHaveBeenCalledTimes(1);
      const [title, options] = toasts.warning.mock.calls[0]!;
      expect(title).toMatch(/^Published/);
      expect(options).not.toHaveProperty('id');
    }

    it('edit: a switched-off flow is said to be off beside them', async () => {
      await openItem('flow', 'obsolete');
      await editAndSave('Before', 'After');
      await waitFor(() => expect(toasts.success).toHaveBeenCalled());
      expect(toasts.success.mock.calls).toEqual([[savedOff('Deposit approval'), { id: STUDIO_SAVE_TOAST_ID }]]);
      expectFindingsToldOnce();
    });

    it('create: a new flow, born switched off, is said to be off beside them', async () => {
      await createFlow();
      expect(toasts.success.mock.calls).toEqual([[savedOff('Visitor pass'), { id: STUDIO_SAVE_TOAST_ID }]]);
      expectFindingsToldOnce();
    });

    it.each([['flow', 'active'], ['doc', 'obsolete']])('a %s whose status is %s has the findings alone', async (type, status) => {
      await openItem(type, status);
      await editAndSave('Before', 'After');
      await waitFor(() => expect(screen.queryByTestId('resource-save')).toBeNull());
      expectFindingsToldOnce();
      expect(toasts.success).not.toHaveBeenCalled();
    });
  });
});
