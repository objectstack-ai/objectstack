// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#42846 — a New page nobody typed on holds nothing to lose.
 *
 * Its draft starts with the type's create defaults, and the spec's create seed
 * is folded in when the type registry answers. The page read that draft as an
 * edit, so leaving, or reloading, an untouched New page asked "You have unsaved
 * changes".
 *
 * Pinned over the REAL page, the real type configs, forms and designers, and
 * the seed and JSON schema the spec serves, for every type the report named:
 *  - untouched, with the registry served at mount and with it arriving later:
 *    a link leaves at once and a reload is not held;
 *  - one letter typed: both ask; typed away again: neither does.
 */

// First loads of the source's dynamic imports, paid here at collection (`check:test-source-alias`).
import '@objectstack/metadata-core';
import '@objectstack/formula/formula-return';
import '@objectstack/formula/eval-permissions';
import '@objectstack/lint';
import '@testing-library/jest-dom/vitest';
import * as React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { Link, MemoryRouter, Route, Routes } from 'react-router-dom';
import { z } from 'zod';
import { getMetadataCreateSeed, getMetadataTypeSchema } from '@objectstack/spec/kernel';
import { MetadataClient } from '@object-ui/data-objectstack';

vi.mock('./i18n', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useMetadataLocale: () => 'en-US',
}));

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

async function serve(input: RequestInfo | URL): Promise<Response> {
  const seg = new URL(String(input), 'http://console.test').pathname.replace(/^\/api\/v1\/meta\//, '').split('/');
  if (seg[0] === '_drafts') return json(200, { drafts: [] });
  if (seg.length === 1) return json(200, { items: [] });
  return json(404, { error: { code: 'NOT_FOUND', message: 'absent' } });
}

const doubles = vi.hoisted(() => ({
  client: null as unknown,
  type: 'page',
  /** Whether the type registry has answered; `release()` answers it later. */
  servedAtMount: true,
  release: () => {},
}));

vi.mock('./useMetadata', async (importOriginal) => {
  const mod = await importOriginal<typeof import('./useMetadata')>();
  const { useState } = await import('react');
  return {
    ...mod,
    useMetadataClient: () => doubles.client,
    useMetadataTypes: () => {
      const [served, setServed] = useState(doubles.servedAtMount);
      doubles.release = () => setServed(true);
      return { loading: !served, error: null, entries: served ? [entryOf(doubles.type)] : [] };
    },
  };
});

import { registerBuiltinAnchors } from './anchors';
import { MetadataResourceEditPage } from './ResourceEditPage';
import { registerDefaultMetadataSchemas } from './default-schemas';
import { registerBuiltinPreviews } from './previews';
import { registerBuiltinInspectors } from './inspectors';
import { t } from './i18n';

const TYPES = ['permission', 'object', 'dataset', 'app', 'page', 'dashboard', 'report', 'flow', 'position'] as const;

const entries = new Map<string, Record<string, unknown>>();
function entryOf(type: string): Record<string, unknown> {
  let entry = entries.get(type);
  if (!entry) {
    entry = {
      type,
      label: type,
      domain: 'system',
      allowEnvironmentOverlay: true,
      allowRuntimeCreate: true,
      schema: z.toJSONSchema(getMetadataTypeSchema(type as 'page') as z.ZodType, { io: 'input', unrepresentable: 'any' }),
      createSeed: getMetadataCreateSeed(type as 'page'),
    };
    entries.set(type, entry);
  }
  return entry;
}

doubles.client = new MetadataClient({ baseUrl: '', fetch: vi.fn(serve) as unknown as typeof fetch });

registerDefaultMetadataSchemas();
registerBuiltinAnchors();
registerBuiltinPreviews();
registerBuiltinInspectors();

const confirmSpy = vi.fn((_message?: string) => false);
beforeEach(() => {
  doubles.servedAtMount = true;
  confirmSpy.mockClear();
  Object.defineProperty(window, 'confirm', { configurable: true, writable: true, value: confirmSpy });
  vi.stubGlobal('fetch', vi.fn(async () => json(200, { data: [] })));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.history.replaceState(null, '', '/');
});

/** Lets every answer already on its way land. */
const settle = () =>
  act(async () => {
    for (let i = 0; i < 20; i++) await new Promise((r) => setTimeout(r, 0));
  });

async function openNew(type: string) {
  doubles.type = type;
  // A create whose address names no package asks for one first (objectstack#38149).
  window.history.replaceState(null, '', `/metadata/${type}/new?package=app.test`);
  render(
    <MemoryRouter initialEntries={[`/metadata/${type}/new`]}>
      <Link to="/elsewhere">Elsewhere</Link>
      <Routes>
        <Route path={`/metadata/${type}/new`} element={<MetadataResourceEditPage type={type} name="" createMode />} />
        <Route path="/elsewhere" element={<div>Arrived elsewhere</div>} />
      </Routes>
    </MemoryRouter>,
  );
  await settle();
}

/** The first text box the New page offers its author. */
const firstTextBox = () => waitFor(() => screen.getAllByRole('textbox')[0]!, { timeout: 8000 });

async function type(value: string) {
  fireEvent.change(await firstTextBox(), { target: { value } });
  await settle();
}

/** Whether a reload or close of the tab is held. */
function reloadHeld(): boolean {
  const unload = new Event('beforeunload', { cancelable: true });
  window.dispatchEvent(unload);
  return unload.defaultPrevented;
}

const leave = () => fireEvent.click(screen.getByRole('link', { name: 'Elsewhere' }));

async function expectLeavesUnasked() {
  expect(reloadHeld()).toBe(false);
  leave();
  expect(await screen.findByText('Arrived elsewhere')).toBeInTheDocument();
  expect(confirmSpy).not.toHaveBeenCalled();
}

describe.each(TYPES)('New %s: only what its author entered is an unsaved change (objectstack#42846)', (typeName) => {
  it('untouched, it is left and reloaded without a question', async () => {
    await openNew(typeName);
    await firstTextBox();
    await expectLeavesUnasked();
  });

  it('untouched, with the create seed arriving after the first render, too', async () => {
    doubles.servedAtMount = false;
    await openNew(typeName);
    await act(async () => doubles.release());
    await settle();
    await firstTextBox();
    await expectLeavesUnasked();
  });

  it('one letter asks; typed away again, nothing does', async () => {
    await openNew(typeName);
    await type('a');
    expect(reloadHeld()).toBe(true);
    leave();
    expect(confirmSpy).toHaveBeenCalledTimes(1);
    expect(confirmSpy).toHaveBeenCalledWith(t('engine.edit.unsavedLeaveConfirm', 'en-US'));
    expect(screen.queryByText('Arrived elsewhere')).toBeNull();
    confirmSpy.mockClear();

    await type('');
    await expectLeavesUnasked();
  });
});
