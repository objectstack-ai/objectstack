// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#42831 (ADR-0146 D11, objectstack#28576) — the item page over a
 * PACKAGED item with no package bound offers no write that names no package.
 *
 * The server refuses a package-less save or reset of an item a code package
 * ships (`403 NOT_OVERRIDABLE`), while its layered read keeps saying
 * `editable`: that flag is about the item, which a write into the
 * customization package still changes. The page opened such an item (from
 * `/studio/~all/metadata/...`) as "Writable", with an enabled Save and a
 * "Reset overlay" that always came back 403.
 *
 * Pinned over the REAL page and a REAL `MetadataClient`, whose transport is an
 * in-memory server answering the `/meta` and `/packages` doors as the
 * framework does after the close:
 *
 *  - no Save, no Reset overlay, no editable input; the notice names the
 *    package and links to the item in it, at the same bundle member;
 *  - the notice sends nobody to customize a kernel package's item, and names
 *    the migration command where the change is a row stored under no package;
 *  - a customized item carries the mark, and its Restore deletes the draft and
 *    then the row, both naming the customization package; one refused part
 *    way reports the door's refusal and keeps the mark;
 *  - the page keeps its verdict where the server takes the package-less save
 *    (a view container, a package with no customization package);
 *  - CONTROL: bound to the customization package, the same item is editable.
 */

import '@testing-library/jest-dom/vitest';
import * as React from 'react';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
// Paid at collection, never inside a case's clocked window (check:test-source-alias).
import '@objectstack/formula/eval-permissions';
import '@objectstack/formula/formula-return';
import '@objectstack/lint';
import '@objectstack/metadata-core';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { z } from 'zod';
import { ComponentRegistry } from '@object-ui/core';
import { DocSchema } from '@objectstack/spec/system';
import { MetadataClient } from '@object-ui/data-objectstack';
// Paid at collection: the ensure door's answer is parsed by a schema this loads on demand.
import '../../specApiSchemas';

const toasts = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() }));
vi.mock('sonner', () => ({ toast: toasts }));

const NAME = 'shipped_guide';
const BASE = 'com.acme.handbook';
const PAIR = `${BASE}.custom`;
const BASE_NAME = 'Acme Handbook';
const CUSTOMIZE_SENTENCE = 'Open it in its package to customize it for this deployment.';

const doc = (content: string) => ({ name: NAME, label: NAME, content, group: 'reference' });

/** The shipped item, and this deployment's customization of it as the reads serve one. */
const SHIPPED = { ...doc('# Shipped'), _packageId: BASE, _provenance: 'package' };
const CUSTOMIZED = { ...doc('# Customized'), overrides: { package: BASE, basedOn: '1.2.0' } };

const server = {
  /** The customization package's row, `null` when the item is not customized. */
  overlay: null as Record<string, unknown> | null,
  /** The base's manifest scope as the package list serves it. */
  scope: 'project',
  /** The customization's pending draft, `null` for none. */
  draft: null as Record<string, unknown> | null,
  /** Refuse the delete of the customization's row; its draft's delete is taken. */
  refuseRowDelete: false,
  writes: [] as Array<{ method: string; query: string }>,
};

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

async function serve(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const method = (init?.method ?? 'GET').toUpperCase();
  const url = new URL(String(input), 'http://console.test');
  const q = url.searchParams;
  const packages = [
    { manifest: { id: BASE, name: BASE_NAME, version: '1.2.0', scope: server.scope }, writable: false },
    { manifest: { id: PAIR, name: `${BASE_NAME} (custom)`, version: '0.1.0' }, writable: true },
  ];
  if (url.pathname === '/api/v1/packages/summary') return json(200, { success: true, data: { packages } });
  if (url.pathname === `/api/v1/packages/${BASE}/ensure-customization`) {
    return json(200, { success: true, data: { basePackageId: BASE, packageId: PAIR, namespace: 'handbook_custom', dependencyRange: '^1', created: false, writable: true } });
  }
  const meta = url.pathname.match(/^\/api\/v1\/meta\/(.+)$/);
  if (!meta) return json(200, []);
  const seg = meta[1].split('/').map(decodeURIComponent);
  if (seg[0] === '_drafts') return json(200, { drafts: server.draft ? [{ type: 'doc', name: NAME, packageId: PAIR }] : [] });
  if (seg.length === 1) return json(200, { items: [] });
  if (seg.length === 3 && seg[2] === 'layers') {
    return json(200, {
      code: SHIPPED, overlay: server.overlay, overlayScope: server.overlay ? 'env' : null, effective: server.overlay ?? SHIPPED,
      provenance: 'package', packageId: BASE, editable: true, deletable: true, resettable: true, lock: 'none',
    });
  }
  if (seg.length === 3 && seg[2] === 'references') return json(200, []);
  if (seg.length === 2 && (method === 'PUT' || method === 'DELETE')) {
    server.writes.push({ method, query: q.toString() });
    // After the close: a write naming no package onto this packaged item is refused.
    if (!q.get('package')) return json(403, { error: { code: 'NOT_OVERRIDABLE', message: 'names no package' } });
    if (method === 'DELETE' && q.get('state') !== 'draft') {
      if (server.refuseRowDelete) return json(403, { error: { code: 'ITEM_LOCKED', message: 'the row is locked' } });
      server.overlay = null;
    }
    return json(200, { success: true });
  }
  if (seg.length === 2) {
    if (q.get('state') === 'draft' && server.draft) return json(200, { type: seg[0], name: seg[1], item: server.draft });
    if (q.get('state') === 'draft') return json(404, { error: { code: 'NO_DRAFT', message: 'absent' } });
    return json(200, { type: seg[0], name: seg[1], item: server.overlay ?? SHIPPED });
  }
  return json(200, {});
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
        // An overlay-able type as the registry serves the five: the page opens
        // the packaged item for editing on this flag (objectui#12141).
        { type: 'doc', label: 'Documentation', domain: 'system', allowEnvironmentOverlay: true, allowRuntimeCreate: true, schema: DOC_JSON_SCHEMA },
      ],
    }),
  };
});

import { restoreShippedItem } from '../PackagedItemCustomizationMark';
import { packagedItemReadOnlyOwner } from './packagedItemReadOnly';
import { MetadataResourceEditPage } from './ResourceEditPage';
import { registerDefaultMetadataSchemas } from './default-schemas';
import { registerBuiltinPreviews } from './previews';

const DOC_JSON_SCHEMA = z.toJSONSchema(DocSchema as unknown as z.ZodType) as Record<string, unknown>;
client.current = new MetadataClient({ baseUrl: '', fetch: vi.fn(serve) as unknown as typeof fetch });
// The package list and the ensure door are read outside the metadata client.
vi.stubGlobal('fetch', vi.fn(serve));

registerDefaultMetadataSchemas();
registerBuiltinPreviews();

const STUB_NS = 'packageless-write-closed-28576';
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
  server.overlay = null;
  server.scope = 'project';
  server.refuseRowDelete = false;
  server.draft = null;
  server.writes = [];
  for (const fn of Object.values(toasts)) fn.mockClear();
  window.localStorage.setItem('metadata-admin:autosave', '0');
});
afterEach(() => {
  cleanup();
  window.localStorage.removeItem('metadata-admin:autosave');
  window.history.replaceState(null, '', '/');
});

async function settle() {
  await act(async () => {
    for (let i = 0; i < 20; i++) await new Promise((r) => setTimeout(r, 0));
  });
}

async function open(search = '') {
  const path = `/metadata/doc/${NAME}${search}`;
  window.history.replaceState(null, '', path);
  render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/metadata/doc/:name" element={<MetadataResourceEditPage type="doc" name={NAME} />} />
      </Routes>
    </MemoryRouter>,
  );
  await screen.findByTestId('markdown-render', {}, { timeout: 8000 });
  await settle();
}

describe('a packaged item with no package bound (objectstack#42831)', () => {
  it('offers no Save, no Reset overlay and no input to edit, names the package, and links to the item in it', async () => {
    await open();

    expect(screen.queryByTestId('resource-save')).toBeNull();
    expect(screen.queryByTestId('reset-or-delete-button')).toBeNull();
    for (const box of screen.queryAllByRole('textbox')) expect(isReadOnlyBox(box)).toBe(true);
    expect(screen.queryByText('Writable', { exact: true })).toBeNull();

    expect(screen.getByTestId('packaged-item-readonly-banner')).toHaveTextContent(BASE_NAME);
    expect(screen.getByTestId('packaged-item-readonly-banner')).toHaveTextContent(CUSTOMIZE_SENTENCE);
    expect(screen.getByTestId('packaged-item-open-package')).toHaveAttribute('href', `/studio/${BASE}/metadata/doc/${NAME}`);
    // The type-level notice would name the wrong reason.
    expect(screen.queryByTestId('readonly-banner')).toBeNull();
    expect(screen.queryByTestId('studio-override-chip')).toBeNull();
    expect(server.writes).toEqual([]);
  });

  it('links to the bundle member on screen', async () => {
    await open('?member=zh-CN');
    expect(screen.getByTestId('packaged-item-open-package')).toHaveAttribute('href', `/studio/${BASE}/metadata/doc/${NAME}?member=zh-CN`);
  });

  it('a kernel package\u2019s item is only said to be read-only: nothing customizes it', async () => {
    server.scope = 'system';
    server.overlay = doc('# Stored under no package');
    await open();
    const notice = screen.getByTestId('packaged-item-readonly-banner');
    expect(notice).toHaveTextContent(BASE_NAME);
    expect(notice).not.toHaveTextContent(CUSTOMIZE_SENTENCE);
    expect(notice).not.toHaveTextContent('os migrate');
  });

  it('a change stored under no package names the command that moves it', async () => {
    server.overlay = doc('# Stored under no package');
    await open();
    const notice = screen.getByTestId('packaged-item-readonly-banner');
    expect(notice).toHaveTextContent('os migrate packageless-overlays --apply');
    expect(notice).not.toHaveTextContent(CUSTOMIZE_SENTENCE);
    expect(screen.queryByTestId('studio-override-chip')).toBeNull();
  });

  it('a customized one carries the mark, and Restore names the customization package: its draft, then its row', async () => {
    server.overlay = { ...CUSTOMIZED };
    await open();
    expect(screen.queryByTestId('resource-save')).toBeNull();
    expect(screen.queryByTestId('reset-or-delete-button')).toBeNull();
    await waitFor(() => expect(screen.getByTestId('studio-override-chip')).toHaveTextContent(BASE_NAME));

    fireEvent.click(screen.getByTestId('studio-override-chip'));
    fireEvent.click(await screen.findByTestId('studio-override-restore'));
    fireEvent.click(await screen.findByTestId('studio-restore-original-confirm'));

    await waitFor(() =>
      expect(server.writes).toEqual([
        { method: 'DELETE', query: `state=draft&package=${PAIR}` },
        { method: 'DELETE', query: `package=${PAIR}` },
      ]),
    );
    // Read again: the shipped item, no longer marked.
    await waitFor(() => expect(screen.queryByTestId('studio-override-chip')).toBeNull());
    expect(screen.getByTestId('markdown-render')).toHaveTextContent('# Shipped');
    expect(toasts.success).toHaveBeenCalledTimes(1);
    expect(toasts.error).not.toHaveBeenCalled();
  });

  it('a pending draft is told, with no promise of a Publish or Discard the page does not offer', async () => {
    server.overlay = { ...CUSTOMIZED };
    server.draft = { ...CUSTOMIZED, content: '# Drafted' };
    await open();
    expect(await screen.findByTestId('resource-unpublished-changes')).toHaveTextContent(/^This item has unpublished changes\.$/);
    expect(screen.queryByTestId('resource-draft-publish')).toBeNull();
    expect(screen.queryByTestId('resource-draft-discard')).toBeNull();
  });

  it('a Restore refused at its second delete reports the refusal and keeps the mark', async () => {
    server.overlay = { ...CUSTOMIZED };
    server.refuseRowDelete = true;
    await open();
    fireEvent.click(screen.getByTestId('studio-override-chip'));
    fireEvent.click(await screen.findByTestId('studio-override-restore'));
    fireEvent.click(await screen.findByTestId('studio-restore-original-confirm'));

    await waitFor(() => expect(toasts.error).toHaveBeenCalledTimes(1));
    expect(server.writes).toHaveLength(2);
    expect(toasts.success).not.toHaveBeenCalled();
    expect(screen.getByTestId('studio-override-chip')).toBeInTheDocument();
    expect(screen.getByTestId('markdown-render')).toHaveTextContent('# Customized');

    // The refusal is the door's own: its status and its code reach the caller.
    await expect(
      restoreShippedItem(client.current as MetadataClient, { type: 'doc', name: NAME }, BASE),
    ).rejects.toMatchObject({ status: 403, code: 'ITEM_LOCKED' });
  });

  it('CONTROL: bound to the customization package, the same item is editable', async () => {
    await open(`?package=${PAIR}`);
    expect(screen.getByTestId('resource-save')).toBeInTheDocument();
    expect(screen.queryByTestId('packaged-item-readonly-banner')).toBeNull();
    const source = screen.getByRole('textbox', { name: 'Markdown source' });
    expect(isReadOnlyBox(source)).toBe(false);
  });
});

describe('packagedItemReadOnlyOwner: the package-less saves the server takes keep the page\u2019s verdict', () => {
  const owner = (code: Record<string, unknown>, packageId = BASE) =>
    packagedItemReadOnlyOwner({ packaged: true, binding: undefined, layered: { packageId, code, overlay: null } });

  it('closes a single view and any other item, and leaves a view container and a package with no pair open', () => {
    expect(owner({ name: 'task.open', viewKind: 'list', config: {} })).toBe(BASE);
    expect(owner(SHIPPED)).toBe(BASE);
    // A container cannot declare an override, so the package-less save is its only door (200, measured).
    expect(owner({ list: { type: 'grid' } })).toBeNull();
    expect(owner({ formViews: { edit: {} } })).toBeNull();
    expect(owner(SHIPPED, PAIR)).toBeNull();
  });
});

/** A box nothing can be typed into: disabled, or read-only. */
function isReadOnlyBox(box: HTMLElement): boolean {
  return (box as HTMLInputElement).disabled || (box as HTMLInputElement).readOnly || box.getAttribute('contenteditable') === 'false';
}
