// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#38302 — the AI-draft line's discard (「放弃 AI 的改动」) drops the
 * item's draft. For an item with a published version that goes back to the
 * live version; for an item that was never published there is none, and the
 * discard deletes it. The button's title and the confirm asked over an unsaved
 * edit say which, from the host's own reading of "has a published version".
 *
 * Pinned on the line itself, and on one host per distinct reader:
 *
 *  - the published-list reader (the open item's name in the type's published
 *    `list()`): the object designer's Hooks tab, whose buffer keeps those
 *    names. The Access, Automations, pair-actions and sharing-overview hosts
 *    read the same list membership, each through its own load;
 *  - the layers reader (an item whose `/layers` read holds no layer at all):
 *    the generic item page.
 *
 * And the sharing overview's own confirm: its discard keeps every other row's
 * unsaved edit, so a never-published object is asked about with the OWD
 * wording (only this row's change goes), never the page-wide one.
 *
 * Copy is never pinned: each assertion names the key the text must come from.
 */

import '@testing-library/jest-dom/vitest';
import * as React from 'react';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
// The first load is paid at collection, not inside a case's timeout.
import '@objectstack/formula/eval-permissions';
import '@objectstack/metadata-core';
import '@objectstack/formula/formula-return';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { z } from 'zod';
import { ComponentRegistry } from '@object-ui/core';
import { DocSchema } from '@objectstack/spec/system';
import { MetadataClient } from '@object-ui/data-objectstack';

const toasts = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() }));
vi.mock('sonner', () => ({ toast: toasts }));

vi.mock('../metadata-admin/i18n', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useMetadataLocale: () => 'en-US',
}));

/** Which client the mocked `useMetadataClient` answers with, set per suite. */
const client = vi.hoisted(() => ({ current: null as unknown, docTypes: false }));

vi.mock('../metadata-admin/useMetadata', async (importOriginal) => {
  const mod = await importOriginal<typeof import('../metadata-admin/useMetadata')>();
  return {
    ...mod,
    useMetadataClient: () => client.current,
    useMetadataTypes: (...args: Parameters<typeof mod.useMetadataTypes>) =>
      client.docTypes
        ? {
            loading: false,
            entries: [
              {
                type: 'doc',
                label: 'Documentation',
                domain: 'system',
                allowEnvironmentOverlay: false,
                allowRuntimeCreate: true,
                schema: DOC_JSON_SCHEMA,
              },
            ],
          }
        : mod.useMetadataTypes(...args),
  };
});

import { StudioAiDraftNotice, aiDraftDiscardConfirmUnsaved } from './StudioAiDraftNotice';
import { PackageOwdOverviewPanel } from './PackageOwdOverviewPanel';
import { StudioSaveHarness } from './__tests__/studioSaveHarness';
import { HooksPanelHost } from './__tests__/hooksPanelHost';
import { MetadataResourceEditPage } from '../metadata-admin/ResourceEditPage';
import { registerBuiltinInspectors } from '../metadata-admin/inspectors';
import { registerDefaultMetadataSchemas } from '../metadata-admin/default-schemas';
import { registerBuiltinPreviews } from '../metadata-admin/previews';
import { t } from '../metadata-admin/i18n';
// The source reaches a dynamic `import('@objectstack/lint')`: its first load is paid at collection (`check:test-source-alias`).
import '@objectstack/lint';
import { __setCelFormulaLoader } from '../metadata-admin/celAuthoring';

const DOC_JSON_SCHEMA = z.toJSONSchema(DocSchema as unknown as z.ZodType) as Record<string, unknown>;

registerBuiltinInspectors();
registerDefaultMetadataSchemas();
registerBuiltinPreviews();

const LIVE_TITLE = 'engine.studio.aiDraft.discardTitle';
const DELETE_TITLE = 'engine.studio.aiDraft.discardTitleUnpublished';
const LIVE_CONFIRM = 'engine.studio.aiDraft.discardConfirmUnsaved';
const DELETE_CONFIRM = 'engine.studio.aiDraft.discardConfirmUnsavedUnpublished';
const en = (key: string) => t(key, 'en-US');

const confirmSpy = vi.fn((_message?: string) => false);

beforeEach(() => {
  for (const fn of Object.values(toasts)) fn.mockClear();
  confirmSpy.mockReset();
  confirmSpy.mockReturnValue(false);
  Object.defineProperty(window, 'confirm', { configurable: true, writable: true, value: confirmSpy });
});
afterEach(() => {
  cleanup();
});

async function settle() {
  await act(async () => {
    for (let i = 0; i < 20; i++) await new Promise((r) => setTimeout(r, 0));
  });
}

describe('the line: its discard title follows "has a published version"', () => {
  it('the two keys exist in both locales the namespace carries, and differ from the live-version ones', () => {
    for (const locale of ['en-US', 'zh-CN']) {
      for (const key of [DELETE_TITLE, DELETE_CONFIRM]) expect(t(key, locale)).not.toBe(key);
      expect(t(DELETE_TITLE, locale)).not.toBe(t(LIVE_TITLE, locale));
      expect(t(DELETE_CONFIRM, locale)).not.toBe(t(LIVE_CONFIRM, locale));
    }
  });

  it.each([
    [false, DELETE_TITLE],
    [true, LIVE_TITLE],
    [undefined, LIVE_TITLE],
  ] as const)('published=%s titles the discard with %s', (published, key) => {
    render(<StudioAiDraftNotice locale="en-US" published={published} onDiscard={() => {}} />);
    expect(screen.getByTestId('studio-ai-draft-discard')).toHaveAttribute('title', en(key));
  });

  it.each([
    [false, DELETE_CONFIRM],
    [true, LIVE_CONFIRM],
    [undefined, LIVE_CONFIRM],
  ] as const)('published=%s confirms an unsaved edit with %s', (published, key) => {
    expect(aiDraftDiscardConfirmUnsaved('en-US', published)).toBe(en(key));
  });
});

// ---------------------------------------------------------------------------
// The published-list reader: the object designer's Hooks tab.
// ---------------------------------------------------------------------------

const PKG = 'com.example.showcase';
const GUARD = { name: 'guard_hook', label: 'Guard', object: 'invoice', events: ['beforeInsert'], handler: 'guard_fn' };
const AI_GUARD = { ...GUARD, label: 'Guard (AI)', condition: "record.status == 'held'" };

const hookDoor = { published: [] as Array<Record<string, unknown>>, aiDraft: false };
const hookClient = {
  list: vi.fn(async () => hookDoor.published),
  listDrafts: vi.fn(async () => (hookDoor.aiDraft ? [{ type: 'hook', name: 'guard_hook' }] : [])),
  getDraft: vi.fn(async (_type: string, name: string) =>
    hookDoor.aiDraft && name === 'guard_hook'
      ? {
          type: 'hook',
          name,
          item: { ...AI_GUARD },
          version: 'hmac-sha256:ai',
          draftChanges: [{ path: ['condition'], by: 'copilot', actor: 'u1', at: '2026-11-27T10:00:00.000Z' }],
        }
      : null,
  ),
  get: vi.fn(async () => null),
  withPreviewDrafts() {
    return this;
  },
  save: vi.fn(async () => ({ success: true, version: 'hmac-sha256:receipt', state: 'draft' })),
  publish: vi.fn(async () => ({ success: true })),
  reset: vi.fn(async () => ({ success: true })),
};

describe('the Hooks tab (published-list reader)', () => {
  beforeEach(() => {
    client.current = hookClient;
    client.docTypes = false;
    hookDoor.published = [];
    hookDoor.aiDraft = true;
    for (const fn of [hookClient.list, hookClient.listDrafts, hookClient.getDraft, hookClient.reset]) fn.mockClear();
    __setCelFormulaLoader(() =>
      Promise.resolve({
        validateExpression: () => ({ ok: true, errors: [], warnings: [] }),
        introspectScope: () => ({ fields: ['status'], roots: ['record'], functions: ['has'] }),
        inferExpressionType: () => 'boolean' as const,
      }),
    );
  });
  afterEach(() => {
    __setCelFormulaLoader(undefined);
  });

  async function openGuard() {
    render(<HooksPanelHost objectName="invoice" packageId={PKG} />);
    fireEvent.click(await screen.findByText('Guard (AI)', undefined, { timeout: 8000 }));
  }

  async function editCondition(value: string) {
    fireEvent.click(await screen.findByText('Expression'));
    const box = screen.getAllByRole('combobox').find((el) => el.tagName === 'TEXTAREA') as HTMLTextAreaElement;
    fireEvent.change(box, { target: { value } });
  }

  it('a hook the AI created and nobody published: the discard says it deletes it, and so does the unsaved-edit confirm', async () => {
    await openGuard();
    expect(await screen.findByTestId('studio-ai-draft-discard')).toHaveAttribute('title', en(DELETE_TITLE));
    await editCondition("record.status == 'unsaved'");
    fireEvent.click(screen.getByTestId('studio-ai-draft-discard'));
    expect(confirmSpy).toHaveBeenCalledWith(en(DELETE_CONFIRM));
    // Declined: nothing is dropped.
    expect(hookClient.reset).not.toHaveBeenCalled();
  });

  it('a published hook with the AI\'s draft: the live-version wording, on the title and the confirm', async () => {
    hookDoor.published = [GUARD];
    await openGuard();
    expect(await screen.findByTestId('studio-ai-draft-discard')).toHaveAttribute('title', en(LIVE_TITLE));
    await editCondition("record.status == 'unsaved'");
    fireEvent.click(screen.getByTestId('studio-ai-draft-discard'));
    expect(confirmSpy).toHaveBeenCalledWith(en(LIVE_CONFIRM));
    expect(hookClient.reset).not.toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------------------
// The layers reader: the generic item page, over a real MetadataClient whose
// transport answers as the framework's `/meta` doors do.
// ---------------------------------------------------------------------------

interface Row {
  body: Record<string, unknown>;
  version: string;
  draftChanges?: Array<{ path: string[]; by: string; actor: string; at: string }>;
}

const server = { active: new Map<string, Row>(), drafts: new Map<string, Row>(), deletes: 0 };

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
    const row = server.active.get(key);
    return row
      ? json(200, {
          code: null,
          overlay: row.body,
          overlayScope: 'env',
          effective: row.body,
          draft: server.drafts.get(key)?.body ?? null,
          overlayVersion: row.version,
          editable: true,
          deletable: true,
          resettable: false,
          lock: 'none',
        })
      : json(404, { error: { code: 'NOT_FOUND', message: 'absent' } });
  }
  if (seg.length === 3 && seg[2] === 'references') return json(200, []);
  if (method === 'DELETE') {
    server.deletes += 1;
    return json(200, { success: true });
  }
  if (url.searchParams.get('state') === 'draft') {
    const row = server.drafts.get(key);
    if (!row) return json(404, { error: { code: 'NO_DRAFT', message: 'absent' } });
    return json(200, {
      type: seg[0],
      name: seg[1],
      item: row.body,
      version: row.version,
      ...(row.draftChanges ? { draftChanges: row.draftChanges } : {}),
    });
  }
  const row = server.active.get(key);
  return row
    ? json(200, { type: seg[0], name: seg[1], item: row.body })
    : json(404, { error: { code: 'NOT_FOUND', message: 'absent' } });
}

const metadataClient = new MetadataClient({ baseUrl: '', fetch: vi.fn(serve) as unknown as typeof fetch });

const STUB_NS = 'ai-draft-never-published-38302';
function StubMarkdown({ schema }: { schema: { content?: string } }) {
  return <div data-testid="markdown-render">{schema.content}</div>;
}

describe('the generic item page (layers reader)', () => {
  beforeAll(() => {
    ComponentRegistry.register('markdown', StubMarkdown as never, { namespace: STUB_NS });
  });
  afterAll(() => {
    ComponentRegistry.unregister('markdown', STUB_NS);
  });
  beforeEach(() => {
    client.current = metadataClient;
    client.docTypes = true;
    server.active.clear();
    server.drafts.clear();
    server.deletes = 0;
    server.drafts.set('doc/guide', {
      body: { name: 'guide', label: 'Guide', content: '# From the AI', group: 'reference' },
      version: 'draft:ai',
      draftChanges: [{ path: ['content'], by: 'copilot', actor: 'u1', at: '2026-11-24T10:00:00.000Z' }],
    });
    window.history.replaceState(null, '', '/metadata/doc/guide');
  });
  afterEach(() => {
    window.history.replaceState(null, '', '/');
  });

  const source = () => screen.findByRole('textbox', { name: /Markdown source|Markdown/ }, { timeout: 8000 });

  async function openGuide() {
    render(
      <MemoryRouter initialEntries={['/metadata/doc/guide']}>
        <Routes>
          <Route path="/metadata/doc/guide" element={<MetadataResourceEditPage type="doc" name="guide" />} />
          <Route path="*" element={<div />} />
        </Routes>
      </MemoryRouter>,
    );
    await source();
    await settle();
  }

  async function discardOverAnEdit() {
    fireEvent.change(await source(), { target: { value: '# unsaved' } });
    await settle();
    fireEvent.click(screen.getByTestId('studio-ai-draft-discard'));
  }

  it('an item the AI created and nobody published: the title and the in-app confirm say the discard deletes it', async () => {
    await openGuide();
    expect(screen.getByTestId('studio-ai-draft-discard')).toHaveAttribute('title', en(DELETE_TITLE));
    await discardOverAnEdit();
    expect(await screen.findByTestId('resource-edit-confirm-body')).toHaveTextContent(en(DELETE_CONFIRM));
    fireEvent.click(screen.getByTestId('resource-edit-confirm-cancel'));
    await settle();
    expect(server.deletes).toBe(0);
  });

  it('a published item with the AI\'s draft: the live-version wording, on the title and the confirm', async () => {
    server.active.set('doc/guide', {
      body: { name: 'guide', label: 'Guide', content: '# Live', group: 'reference' },
      version: 'pub:v0',
    });
    await openGuide();
    await waitFor(() =>
      expect(screen.getByTestId('studio-ai-draft-discard')).toHaveAttribute('title', en(LIVE_TITLE)),
    );
    await discardOverAnEdit();
    expect(await screen.findByTestId('resource-edit-confirm-body')).toHaveTextContent(en(LIVE_CONFIRM));
    expect(confirmSpy).not.toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------------------
// The sharing overview (OWD): a never-published object's row, over its own
// unsaved edit. The client is the panel's prop, not the mocked hook.
// ---------------------------------------------------------------------------

describe('the sharing overview: a never-published object with a dirty row', () => {
  type Body = Record<string, unknown>;
  const account = { name: 'crm_account', label: 'Account', sharingModel: 'private', fields: { name: { type: 'text' } } };
  const contact = { name: 'crm_contact', label: 'Contact', sharingModel: 'private' };
  const owd = { published: new Map<string, Body>(), drafts: new Map<string, Body>(), resets: [] as string[] };
  const owdClient = {
    list: vi.fn(async (type: string) =>
      type === 'object' ? [...owd.published.values()].map((b) => ({ name: b.name, label: b.label })) : [],
    ),
    listDrafts: vi.fn(async () => [...owd.drafts.keys()].map((name) => ({ type: 'object', name }))),
    layered: vi.fn(async (_type: string, name: string) => {
      const pub = owd.published.get(name) ?? null;
      return { effective: pub, code: null, overlay: pub };
    }),
    getDraft: vi.fn(async (_type: string, name: string) => {
      const body = owd.drafts.get(name);
      return body
        ? {
            type: 'object',
            name,
            item: structuredClone(body),
            version: `draft:${name}`,
            draftChanges: [{ path: ['fields', 'notes'], by: 'copilot', actor: 'u1', at: '2026-11-27T10:00:00.000Z' }],
          }
        : null;
    }),
    save: vi.fn(async () => ({ success: true, version: 'draft:2', state: 'draft' })),
    publish: vi.fn(async () => ({ success: true })),
    reset: vi.fn(async (_type: string, name: string) => {
      owd.resets.push(name);
      owd.drafts.delete(name);
      return { success: true };
    }),
  };

  beforeEach(() => {
    Element.prototype.scrollIntoView = vi.fn();
    owd.published = new Map<string, Body>([['crm_contact', contact]]);
    // The AI created Account; nobody published it.
    owd.drafts = new Map<string, Body>([['crm_account', { ...account, fields: { ...account.fields, notes: { type: 'textarea' } } }]]);
    owd.resets = [];
    owdClient.reset.mockClear();
  });

  async function pickOwd(testId: string, label: string): Promise<void> {
    fireEvent.keyDown(screen.getByTestId(testId), { key: 'ArrowDown' });
    const listbox = await screen.findByRole('listbox');
    fireEvent.click(within(listbox).getByRole('option', { name: label }));
  }

  it('the title says the discard deletes it, and the confirm names only this row\'s unsaved change', async () => {
    render(
      <StudioSaveHarness>
        <PackageOwdOverviewPanel client={owdClient as never} packageId={PKG} locale="en-US" />
      </StudioSaveHarness>,
    );
    const row = await screen.findByTestId('owd-row-crm_account', undefined, { timeout: 8000 });
    expect(within(row).getByTestId('studio-ai-draft-discard')).toHaveAttribute('title', en(DELETE_TITLE));
    await pickOwd('owd-internal-crm_account', en('engine.studio.settings.whoEveryone'));
    fireEvent.click(within(screen.getByTestId('owd-row-crm_account')).getByTestId('studio-ai-draft-discard'));
    expect(confirmSpy).toHaveBeenCalledWith(en('engine.studio.owd.aiDraftDiscardConfirmUnsavedUnpublished'));
    expect(confirmSpy).not.toHaveBeenCalledWith(en(DELETE_CONFIRM));
    // Declined: nothing is dropped, and the row keeps its edit.
    expect(owdClient.reset).not.toHaveBeenCalled();
    expect(screen.getByTestId('owd-dirty-crm_account')).toBeInTheDocument();
  });
});
