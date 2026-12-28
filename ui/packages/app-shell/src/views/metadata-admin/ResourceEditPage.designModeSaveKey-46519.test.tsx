// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#46519 — ⌘S saves nothing from a metadata page the app's Design
 * mode holds. The hold (`RouteFader`'s `inert`) stops every press, but the
 * page hears this key on the window. Outside the mode it saves as before.
 *
 * The real page over a real `MetadataClient`, whose transport is a double. The
 * page draws a `doc`, the lightest editor; the address is the datasource's,
 * the one metadata page an app draws itself.
 */

// First loads of the source's dynamic imports, paid here at collection (`check:test-source-alias`).
import '@objectstack/metadata-core';
import '@objectstack/formula/formula-return';
import '@objectstack/formula/eval-permissions';
import '@objectstack/lint';
import '@testing-library/jest-dom/vitest';
import * as React from 'react';
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { z } from 'zod';
import { ComponentRegistry } from '@object-ui/core';
import { DocSchema } from '@objectstack/spec/system';
import { MetadataClient } from '@object-ui/data-objectstack';

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() } }));
vi.mock('./i18n', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useMetadataLocale: () => 'en-US',
}));

const GUIDE = { name: 'guide', label: 'Guide', content: '# Live', group: 'reference' };
const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const saves: string[] = [];

async function serve(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const method = (init?.method ?? 'GET').toUpperCase();
  const url = new URL(String(input), 'http://console.test');
  const seg = url.pathname.replace(/^\/api\/v1\/meta\//, '').split('/');
  if (seg[0] === 'doc' && seg[1] === 'guide' && seg.length === 2) {
    if (method === 'PUT') saves.push(url.pathname);
    if (url.searchParams.get('state') === 'draft') return json(404, { error: { code: 'NO_DRAFT', message: 'absent' } });
    return json(200, { type: 'doc', name: 'guide', item: GUIDE });
  }
  if (seg[2] === 'layers') {
    return json(200, { code: null, overlay: GUIDE, overlayScope: 'env', effective: GUIDE, editable: true, deletable: true, resettable: false, lock: 'none' });
  }
  if (seg[0] === '_drafts') return json(200, { drafts: [] });
  return json(200, seg.length === 1 ? { items: [] } : []);
}

const client = vi.hoisted(() => ({ current: null as unknown }));
vi.mock('./useMetadata', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useMetadataClient: () => client.current,
  useMetadataTypes: () => ({
    loading: false,
    entries: [{ type: 'doc', label: 'Documentation', domain: 'system', allowEnvironmentOverlay: false, allowRuntimeCreate: true, schema: DOC_JSON_SCHEMA }],
  }),
}));

import { DesignModeProvider, useDesignModeController } from '../../layout/designMode';
import { MetadataResourceEditPage } from './ResourceEditPage';
import { registerDefaultMetadataSchemas } from './default-schemas';
import { registerBuiltinPreviews } from './previews';

const DOC_JSON_SCHEMA = z.toJSONSchema(DocSchema as unknown as z.ZodType) as Record<string, unknown>;
client.current = new MetadataClient({ baseUrl: '', fetch: vi.fn(serve) as unknown as typeof fetch });
registerDefaultMetadataSchemas();
registerBuiltinPreviews();

const STUB_NS = 'design-mode-save-key-46519';
beforeAll(() => {
  ComponentRegistry.register('markdown', (() => null) as never, { namespace: STUB_NS });
});
afterAll(() => {
  ComponentRegistry.unregister('markdown', STUB_NS);
});
beforeEach(() => {
  saves.length = 0;
  window.localStorage.setItem('metadata-admin:autosave', '0');
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1280 });
});
afterEach(() => {
  cleanup();
  window.localStorage.removeItem('metadata-admin:autosave');
});

function Shell({ children }: { children: React.ReactNode }) {
  const mode = useDesignModeController({ appName: 'crm', appBasePath: '/apps/crm', enabled: true });
  return (
    <DesignModeProvider value={mode}>
      <button type="button" onClick={() => { mode.enter(); }}>enter</button>
      <button type="button" onClick={mode.cancel}>leave</button>
      {mode.active ? <p>mode on</p> : null}
      {children}
    </DesignModeProvider>
  );
}

const saveKey = () => act(async () => { fireEvent.keyDown(window, { key: 's', ctrlKey: true }); });

it('⌘S sends nothing in Design mode, and saves the same edit once the mode is left', async () => {
  render(
    <MemoryRouter initialEntries={['/apps/crm/metadata/datasource/guide']}>
      <Shell><MetadataResourceEditPage type="doc" name="guide" /></Shell>
    </MemoryRouter>,
  );
  const source = await screen.findByRole('textbox', { name: /Markdown/ }, { timeout: 8000 });
  await waitFor(() => expect(source).toHaveValue('# Live'));
  fireEvent.change(source, { target: { value: '# Live, edited' } });
  await waitFor(() => expect(source).toHaveValue('# Live, edited'));

  fireEvent.click(screen.getByText('enter'));
  expect(await screen.findByText('mode on')).toBeInTheDocument();
  await saveKey();
  expect(saves).toEqual([]);

  fireEvent.click(screen.getByText('leave'));
  await waitFor(() => expect(screen.queryByText('mode on')).not.toBeInTheDocument());
  await saveKey();
  await waitFor(() => expect(saves).toEqual(['/api/v1/meta/doc/guide']));
});
