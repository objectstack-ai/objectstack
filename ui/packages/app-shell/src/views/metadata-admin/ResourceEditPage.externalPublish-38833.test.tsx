// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#38833 — the generic item page's draft state follows a change
 * made outside the tab, on the pending-drafts check of objectstack#32592
 * phase 1 (the window's focus refetch and the `PENDING_DRAFTS_POLL_MS` poll):
 *
 *  1. A publish of the open item made elsewhere (REST, MCP, another tab)
 *     clears the header's "Unpublished draft" chip and the
 *     unpublished-changes strip, with no browser reload: on refocus, and on
 *     the next poll tick of a tab left visible.
 *  2. A draft of the item staged elsewhere shows the same way.
 *  3. ⛔ An unsaved local edit is never discarded or hidden: the page's buffer
 *     is not replaced while it is dirty. A draft that went away still takes
 *     its marks with it; the item is re-read once the edit is saved or
 *     dropped.
 *  4. A pulse that finds nothing moved for this item re-reads nothing.
 *  5. An item published past any draft (`os push`, objectstack#48074) is read
 *     again the same way, but never under a pending draft: the draft's publish
 *     has to meet that change as a conflict.
 *
 * The REAL page over a REAL `MetadataClient` (an in-memory server answering
 * as the framework's `/meta` doors do), beside a REAL `usePendingDrafts`
 * reader — the Studio Overview pill's hook — whose check sends the pulse.
 * Only `sonner`, `window.confirm` and the editor's locale hook are replaced.
 */

import '@testing-library/jest-dom/vitest';
// The source under test reaches a dynamic import of these modules: their first load is paid here, at collection, never inside a case's clock (`check:test-source-alias`).
import '@objectstack/lint';
import '@objectstack/metadata-core';
import '@objectstack/formula/formula-return';
import '@objectstack/formula/eval-permissions';
import * as React from 'react';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { z } from 'zod';
import { ComponentRegistry } from '@object-ui/core';
import { DocSchema } from '@objectstack/spec/system';
import { MetadataClient } from '@object-ui/data-objectstack';

const toasts = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() }));
vi.mock('sonner', () => ({ toast: toasts }));

vi.mock('./i18n', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useMetadataLocale: () => 'en-US',
}));

interface Row {
  body: Record<string, unknown>;
  version: string;
  /** From the package's files, with no stored row: `/layers` names no version of it. */
  shipped?: boolean;
}

/** What the server holds, and the `/layers` reads it answered (each one is a load of the page). */
const server = {
  active: new Map<string, Row>(),
  drafts: new Map<string, Row>(),
  layerReads: 0,
  /** The item's `?state=draft` reads. */
  draftReads: 0,
  /** While set, `/layers` answers 503: the server is down for loads. */
  failLayers: false,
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
  if (seg[0] === '_drafts') {
    return json(200, { drafts: [...server.drafts.keys()].map((k) => ({ type: k.split('/')[0], name: k.split('/')[1] })) });
  }
  if (seg.length === 1) return json(200, { items: [{ name: 'guide' }] });
  const key = `${seg[0]}/${seg[1]}`;
  if (seg.length === 3 && seg[2] === 'layers') {
    server.layerReads += 1;
    if (server.failLayers) {
      // Answered after a beat, as a network does: the page renders its loading
      // state before the refusal lands.
      await new Promise((r) => setTimeout(r, 20));
      return json(503, { error: { code: 'UNAVAILABLE', message: 'down' } });
    }
    const row = server.active.get(key);
    return row
      ? json(200, {
          code: row.shipped ? row.body : null,
          overlay: row.shipped ? null : row.body,
          overlayScope: row.shipped ? null : 'env',
          effective: row.body,
          draft: server.drafts.get(key)?.body ?? null,
          overlayVersion: row.shipped ? null : row.version,
          editable: true,
          deletable: true,
          resettable: false,
          lock: 'none',
        })
      : json(404, { error: { code: 'NOT_FOUND', message: 'absent' } });
  }
  if (seg.length === 3 && seg[2] === 'references') return json(200, []);
  if (method !== 'GET') return json(405, { error: { code: 'NOT_EXPECTED', message: `${method} ${key}` } });
  if (url.searchParams.get('state') === 'draft') {
    server.draftReads += 1;
    const row = server.drafts.get(key);
    if (!row) return json(404, { error: { code: 'NO_DRAFT', message: 'absent' } });
    return json(200, { type: seg[0], name: seg[1], item: row.body, version: row.version });
  }
  const row = server.active.get(key);
  return row ? json(200, { type: seg[0], name: seg[1], item: row.body }) : json(404, { error: { code: 'NOT_FOUND', message: 'absent' } });
}

/** Another client publishes the item's draft: `POST /meta/doc/guide/publish`, not from this tab. */
function publishElsewhere() {
  const draft = server.drafts.get('doc/guide');
  if (!draft) throw new Error('no draft to publish');
  server.seq += 1;
  server.active.set('doc/guide', { body: draft.body, version: `pub:elsewhere${server.seq}` });
  server.drafts.delete('doc/guide');
}

/** Another client stages a draft of the item: `PUT /meta/doc/guide?mode=draft`, not from this tab. */
function stageElsewhere(content: string) {
  server.seq += 1;
  server.drafts.set('doc/guide', {
    body: { name: 'guide', label: 'Guide', content, group: 'reference' },
    version: `draft:elsewhere${server.seq}`,
  });
}

/** Another client publishes the item with no draft of it: `PUT /meta/doc/guide`, as `os push` does. */
function pushElsewhere(content: string) {
  server.seq += 1;
  server.active.set('doc/guide', {
    body: { name: 'guide', label: 'Guide', content, group: 'reference' },
    version: `pub:pushed${server.seq}`,
  });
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
import { PENDING_DRAFTS_POLL_MS, usePendingDrafts } from '../../preview/usePendingDrafts';
import { emitMetadataRefresh } from '../../assistant/assistantBus';
import { __resetHiddenTabClock } from '../../hooks/hiddenTabPollStop';

const DOC_JSON_SCHEMA = z.toJSONSchema(DocSchema as unknown as z.ZodType) as Record<string, unknown>;
client.current = new MetadataClient({ baseUrl: '', fetch: vi.fn(serve) as unknown as typeof fetch });

registerDefaultMetadataSchemas();
registerBuiltinPreviews();

const STUB_NS = 'external-publish-38833';
function StubMarkdown({ schema }: { schema: { content?: string } }) {
  return <div data-testid="markdown-render">{schema.content}</div>;
}
beforeAll(() => {
  ComponentRegistry.register('markdown', StubMarkdown as never, { namespace: STUB_NS });
});
afterAll(() => {
  ComponentRegistry.unregister('markdown', STUB_NS);
});

function setHidden(hidden: boolean): void {
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden });
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (hidden ? 'hidden' : 'visible') });
}
function switchTab(hidden: boolean): void {
  setHidden(hidden);
  document.dispatchEvent(new Event('visibilitychange'));
}

beforeEach(() => {
  server.active.clear();
  server.drafts.clear();
  server.layerReads = 0;
  server.draftReads = 0;
  server.failLayers = false;
  server.seq = 0;
  for (const fn of Object.values(toasts)) fn.mockClear();
  Object.defineProperty(window, 'confirm', { configurable: true, writable: true, value: vi.fn(() => false) });
  // The pending-drafts reader goes through the console's authenticated fetch,
  // which is the global one: the same in-memory server answers it.
  vi.stubGlobal('fetch', vi.fn(serve));
  setHidden(false);
  __resetHiddenTabClock();
  window.history.replaceState(null, '', '/metadata/doc/guide');
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  setHidden(false);
  window.history.replaceState(null, '', '/');
});

async function settle() {
  await act(async () => {
    for (let i = 0; i < 20; i++) await new Promise((r) => setTimeout(r, 0));
  });
}

/** The Studio Overview pill's reader: the env-wide pending-drafts count. */
function PendingPill() {
  const { count } = usePendingDrafts();
  return <div data-testid="pending-pill">{count ?? '-'}</div>;
}

const source = () => screen.findByRole('textbox', { name: /Markdown source|Markdown/ }, { timeout: 8000 });
const strip = () => screen.queryByTestId('resource-unpublished-changes');
const chip = () => screen.queryByTestId('resource-review-trigger');

const pendingDraft = (): Row => ({
  body: { name: 'guide', label: 'Guide', content: '# Draft', group: 'reference' },
  version: 'draft:v0',
});

/** Opens `doc/guide`, published at `pub:v0`, with the pill mounted beside it. */
async function openGuide(opts: { draft?: Row; shipped?: boolean } = {}) {
  server.active.set('doc/guide', {
    body: { name: 'guide', label: 'Guide', content: '# Live', group: 'reference' },
    version: 'pub:v0',
    shipped: opts.shipped,
  });
  if (opts.draft) server.drafts.set('doc/guide', opts.draft);
  render(
    <MemoryRouter initialEntries={['/metadata/doc/guide']}>
      <PendingPill />
      <Routes>
        <Route path="/metadata/doc/guide" element={<MetadataResourceEditPage type="doc" name="guide" />} />
      </Routes>
    </MemoryRouter>,
  );
  // A packaged item is read-only here: its page holds no editor.
  if (!opts.shipped) await source();
  await settle();
  await waitFor(() => expect(screen.getByTestId('pending-pill')).toHaveTextContent(opts.draft ? '1' : '0'));
}

async function refocus() {
  await act(async () => {
    window.dispatchEvent(new Event('focus'));
  });
  await settle();
}

describe('a publish of the open item made elsewhere clears its draft marks with no reload (objectstack#38833)', () => {
  it('on refocus: the chip and the unpublished-changes strip go, and the page shows the published item', async () => {
    await openGuide({ draft: pendingDraft() });
    expect(strip()).toBeInTheDocument();
    expect(chip()).toBeInTheDocument();
    expect(await source()).toHaveValue('# Draft');

    publishElsewhere();
    await refocus();

    await waitFor(() => expect(screen.getByTestId('pending-pill')).toHaveTextContent('0'), { timeout: 8000 });
    await waitFor(() => expect(strip()).toBeNull(), { timeout: 8000 });
    expect(chip()).toBeNull();
    expect(await source()).toHaveValue('# Draft');
    expect(screen.queryByTestId('save-status')?.getAttribute('data-state')).not.toBe('unsaved');
  });

  it('on the next poll tick of a tab left visible, with no gesture at all', async () => {
    await openGuide({ draft: pendingDraft() });
    expect(strip()).toBeInTheDocument();
    // Re-arm the poll on a fake clock: hide (the armed real timer is dropped),
    // then come back, which reads once (nothing moved yet) and arms the tick.
    switchTab(true);
    vi.useFakeTimers({ shouldAdvanceTime: true });
    switchTab(false);
    await settle();
    expect(strip()).toBeInTheDocument();

    publishElsewhere();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(PENDING_DRAFTS_POLL_MS);
    });
    vi.useRealTimers();
    await settle();

    await waitFor(() => expect(strip()).toBeNull(), { timeout: 8000 });
    expect(chip()).toBeNull();
    expect(screen.getByTestId('pending-pill')).toHaveTextContent('0');
  });

  it('a draft of the item staged elsewhere shows the same way', async () => {
    await openGuide();
    expect(strip()).toBeNull();
    expect(await source()).toHaveValue('# Live');

    stageElsewhere('# Theirs, staged');
    await refocus();

    await waitFor(() => expect(strip()).toBeInTheDocument(), { timeout: 8000 });
    expect(chip()).toBeInTheDocument();
    expect(await source()).toHaveValue('# Theirs, staged');
  });
});

describe('an unsaved local edit is never discarded or hidden (objectstack#38833)', () => {
  it('a draft published elsewhere takes its marks with it, and the edit stays on the page, unsaved; the item is not re-read under it', async () => {
    await openGuide({ draft: pendingDraft() });
    fireEvent.change(await source(), { target: { value: '# Draft, my unsaved edit' } });
    await settle();
    expect(screen.getByTestId('save-status')).toHaveAttribute('data-state', 'unsaved');
    const loads = server.layerReads;

    publishElsewhere();
    await refocus();

    await waitFor(() => expect(strip()).toBeNull(), { timeout: 8000 });
    expect(chip()).toBeNull();
    expect(await source()).toHaveValue('# Draft, my unsaved edit');
    expect(screen.getByTestId('save-status')).toHaveAttribute('data-state', 'unsaved');
    expect(server.layerReads).toBe(loads);

    // The author drops the edit: the buffer and its pins were built on the
    // draft that is gone, so the item is read again, now that nothing unsaved is lost.
    fireEvent.change(await source(), { target: { value: '# Draft' } });
    await waitFor(() => expect(server.layerReads).toBe(loads + 1), { timeout: 8000 });
    await settle();
    expect(await source()).toHaveValue('# Draft');
    expect(strip()).toBeNull();
  });

  it('a draft staged elsewhere leaves the edit and the page as they are, and is read in once the edit is dropped', async () => {
    await openGuide();
    fireEvent.change(await source(), { target: { value: '# Live, my unsaved edit' } });
    await settle();
    const loads = server.layerReads;

    stageElsewhere('# Theirs, staged');
    await refocus();
    await settle();

    expect(await source()).toHaveValue('# Live, my unsaved edit');
    expect(screen.getByTestId('save-status')).toHaveAttribute('data-state', 'unsaved');
    expect(server.layerReads).toBe(loads);

    // The author drops the edit: nothing unsaved is left, so the item is read again.
    fireEvent.change(await source(), { target: { value: '# Live' } });
    await waitFor(() => expect(strip()).toBeInTheDocument(), { timeout: 8000 });
    expect(await source()).toHaveValue('# Theirs, staged');
    expect(server.layerReads).toBe(loads + 1);
  });
});

describe('a change seen under unsaved edits is read in once, even when that read fails (objectstack#38833)', () => {
  it('the edit dropped and the reload refused: one load, one draft read, and nothing more', async () => {
    await openGuide();
    fireEvent.change(await source(), { target: { value: '# Live, my unsaved edit' } });
    await settle();
    stageElsewhere('# Theirs, staged');
    await refocus();
    await settle();
    const loads = server.layerReads;
    const draftReads = server.draftReads;

    server.failLayers = true;
    fireEvent.change(await source(), { target: { value: '# Live' } });
    await waitFor(() => expect(server.layerReads).toBe(loads + 1), { timeout: 8000 });
    for (let i = 0; i < 5; i++) await settle();
    expect(server.layerReads).toBe(loads + 1);
    // The release's own check read, then the failed load's draft read.
    expect(server.draftReads).toBeLessThanOrEqual(draftReads + 2);
  });
});

describe('a load that got no answer runs again on the pulse, never over an unsaved edit (objectstack#44285)', () => {
  it('a re-read of the open item fails, the author edits on: the pulse waits until the edit is dropped', async () => {
    await openGuide();
    server.failLayers = true;
    stageElsewhere('# Theirs, staged');
    await refocus();
    await waitFor(() => expect(screen.getAllByText(/down/).length).toBeGreaterThan(0), { timeout: 8000 });
    expect(await source()).toHaveValue('# Live');
    fireEvent.change(await source(), { target: { value: '# Live, my unsaved edit' } });
    await waitFor(() => expect(screen.getByTestId('save-status')).toHaveAttribute('data-state', 'unsaved'));
    const loads = server.layerReads;

    server.failLayers = false;
    await act(async () => emitMetadataRefresh());
    // eslint-disable-next-line object-ui/no-fixed-sleep-in-test -- proves that no load follows the pulse
    await settle();
    expect(server.layerReads).toBe(loads);
    expect(await source()).toHaveValue('# Live, my unsaved edit');

    fireEvent.change(await source(), { target: { value: '# Live' } });
    await waitFor(() => expect(strip()).toBeInTheDocument(), { timeout: 8000 });
    expect(await source()).toHaveValue('# Theirs, staged');
    expect(server.layerReads).toBe(loads + 1);
    expect(screen.queryByText(/down/)).toBeNull();
  });
});

describe('a pulse that finds nothing moved for this item re-reads nothing (objectstack#38833)', () => {
  it('the page asks the draft once and keeps what it shows', async () => {
    await openGuide({ draft: pendingDraft() });
    const loads = server.layerReads;
    await act(async () => {
      emitMetadataRefresh();
    });
    await settle();
    expect(server.layerReads).toBe(loads);
    expect(strip()).toBeInTheDocument();
    expect(await source()).toHaveValue('# Draft');
  });
});

describe('an item published elsewhere with no draft is read in on the pulse (objectstack#48074)', () => {
  const pulse = () => act(async () => emitMetadataRefresh());

  it('the page shows the published change with no browser reload', async () => {
    await openGuide();
    pushElsewhere('# Pushed');
    await pulse();
    await waitFor(async () => expect(await source()).toHaveValue('# Pushed'), { timeout: 8000 });
    expect(strip()).toBeNull();
  });

  it('so does an item from the package’s files, which a development server read again: it has no version', async () => {
    await openGuide({ shipped: true });
    await waitFor(() => expect(screen.getByTestId('markdown-render')).toHaveTextContent('# Live'));
    const row = server.active.get('doc/guide')!;
    server.active.set('doc/guide', { ...row, body: { ...row.body, content: '# Edited in its source file' } });
    await pulse();
    await waitFor(() => expect(screen.getByTestId('markdown-render')).toHaveTextContent('# Edited in its source file'), { timeout: 8000 });
  });

  it('a read of it that fails leaves the page as it is, and the next pulse asks again', async () => {
    await openGuide();
    const loads = server.layerReads;
    pushElsewhere('# Pushed');
    server.failLayers = true;
    await pulse();
    await waitFor(() => expect(server.layerReads).toBe(loads + 1));
    // eslint-disable-next-line object-ui/no-fixed-sleep-in-test -- proves that the failure changes nothing
    await settle();
    expect(await source()).toHaveValue('# Live');
    expect(screen.queryByText(/down/)).toBeNull();

    server.failLayers = false;
    await pulse();
    await waitFor(async () => expect(await source()).toHaveValue('# Pushed'), { timeout: 8000 });
  });

  it('a pulse for another item leaves the editor as it is', async () => {
    await openGuide();
    const editor = await source();
    await pulse();
    // eslint-disable-next-line object-ui/no-fixed-sleep-in-test -- proves that the pulse changes nothing here
    await settle();
    expect(await source()).toBe(editor);
  });

  it('⛔ an unsaved edit stays, and the change is read in once the edit is dropped', async () => {
    await openGuide();
    fireEvent.change(await source(), { target: { value: '# Live, my unsaved edit' } });
    pushElsewhere('# Pushed');
    await pulse();
    // eslint-disable-next-line object-ui/no-fixed-sleep-in-test -- proves that the edit is not replaced
    await settle();
    expect(await source()).toHaveValue('# Live, my unsaved edit');
    expect(screen.getByTestId('save-status')).toHaveAttribute('data-state', 'unsaved');

    fireEvent.change(await source(), { target: { value: '# Live' } });
    await waitFor(async () => expect(await source()).toHaveValue('# Pushed'), { timeout: 8000 });
  });

  it('⛔ under a pending draft the page is not read again: its publish would be pinned to the change it never showed', async () => {
    await openGuide({ draft: pendingDraft() });
    const loads = server.layerReads;
    pushElsewhere('# Pushed');
    await pulse();
    // eslint-disable-next-line object-ui/no-fixed-sleep-in-test -- proves that nothing is read under the draft
    await settle();
    expect(server.layerReads).toBe(loads);
    expect(await source()).toHaveValue('# Draft');
    expect(strip()).toBeInTheDocument();
  });
});
