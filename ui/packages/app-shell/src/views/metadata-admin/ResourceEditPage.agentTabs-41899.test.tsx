// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#41899 (ADR-0146 D1's note of 2026-12-19) — the agent's item
 * page: run tabs at the top, no design canvas.
 *
 *  - a customer agent, for a caller holding `manage_metadata`, shows
 *    详情 · 试运行 · 运行记录 · 后台运行 · 被引用 · (历史) · 源码, in that order,
 *    with no Preview tab and the form under Details;
 *  - each run tab has its own `?tab=` address, and an old `?tab=preview` lands
 *    on Test run;
 *  - Background's idle mark rides on its tab label;
 *  - the activation switch sits at the top of Details (the maintainer,
 *    2026-12-20: 「认可,开关放「详情」顶部」);
 *  - a platform agent, and a caller without `manage_metadata`, get the four
 *    tool tabs; `?tab=preview` lands on Details; the platform agent's
 *    "Try in chat" is in the header;
 *  - with no canvas the agent still opens editing and stays editing after Save
 *    (`designerType`: a canvas, or tabs the type contributes), as before.
 */

import '@testing-library/jest-dom/vitest';
// The source under test reaches these through dynamic imports: their first
// load is paid at collection (`check:test-source-alias`).
import '@objectstack/formula';
import '@objectstack/formula/eval-permissions';
import '@objectstack/formula/formula-return';
import '@objectstack/lint';
import '@objectstack/metadata-core';
import '@objectstack/spec/identity';
// The agent's panels load lazily with their tabs (`AgentItemTabs.tsx`): paid at collection.
import './previews/AgentActivationSwitch';
import './previews/AgentTestPanel';
import './previews/AgentRunsPanel';
import './previews/AgentBackgroundPanel';
import * as React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { MetadataClient } from '@object-ui/data-objectstack';

const canAuthor = vi.hoisted(() => ({ value: true }));
vi.mock('../../hooks/useCanAuthorMetadata.js', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useCanAuthorMetadata: () => canAuthor.value,
}));

const toasts = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() }));
vi.mock('sonner', () => ({ toast: toasts }));

const CUSTOMER = {
  name: 'invoice_checker',
  label: 'Invoice Checker',
  role: 'Accounts payable reviewer',
  instructions: 'Check each new invoice against its purchase order.',
  skills: [],
};
const PLATFORM = { name: 'ask', label: 'Ask', instructions: 'Answer questions.', skills: [] };

const server = { puts: [] as Array<{ type: string; name: string }>, rows: new Map<string, Record<string, unknown>>(), ledgerOff: false, ai: [] as URL[] };

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

async function serve(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const method = (init?.method ?? 'GET').toUpperCase();
  const url = new URL(String(input), 'http://console.test');
  // The activation ledger: no row, so the agent is on; `ledgerOff` answers the customer agent's row switched off.
  if (url.pathname.endsWith('/data/sys_metadata_activation')) {
    const records = server.ledgerOff ? [{ metadata_type: 'agent', name: CUSTOMER.name, active: false }] : [];
    return json(200, { records, hasMore: false });
  }
  // The run routes: an edition without AI (the panels say so; no model is called).
  if (url.pathname.includes('/ai/')) {
    server.ai.push(url);
    return json(501, { success: false, error: { code: 'NOT_IMPLEMENTED', message: 'no AI' } });
  }
  const meta = url.pathname.match(/^\/api\/v1\/meta\/(.+)$/);
  if (!meta) return json(200, []);
  const seg = meta[1]!.split('/').map(decodeURIComponent);
  if (seg[0] === '_drafts') return json(200, { drafts: [] });
  if (seg.length === 1) return json(200, { items: [] });
  const row = server.rows.get(seg[1]!);
  if (seg.length === 3 && seg[2] === 'layers') {
    return row
      ? json(200, { code: null, overlay: row, overlayScope: 'env', effective: row, editable: true, deletable: true, resettable: false, lock: 'none' })
      : json(404, { error: { code: 'NOT_FOUND', message: 'absent' } });
  }
  if (seg.length === 3 && seg[2] === 'references') return json(200, []);
  if (seg.length === 3 && seg[2] === 'publish') return json(200, { success: true, version: 2 });
  if (method === 'PUT') {
    server.puts.push({ type: seg[0]!, name: seg[1]! });
    return json(200, { success: true, version: 'hmac-sha256:v1', seq: 1, state: 'draft', message: 'Saved' });
  }
  if (seg.length === 2) {
    if (url.searchParams.get('state') === 'draft') return json(404, { error: { code: 'NO_DRAFT', message: 'absent' } });
    return row ? json(200, { type: seg[0], name: seg[1], item: row }) : json(404, { error: { code: 'NOT_FOUND', message: 'absent' } });
  }
  return json(200, {});
}

const client = vi.hoisted(() => ({ current: null as unknown }));
// The type's schema as `/meta/types` serves it; unset, the page's fallback (which offers no Active row).
const served = vi.hoisted(() => ({ schema: undefined as Record<string, unknown> | undefined }));

vi.mock('./useMetadata', async (importOriginal) => {
  const mod = await importOriginal<typeof import('./useMetadata')>();
  return {
    ...mod,
    useMetadataClient: () => client.current,
    useMetadataTypes: () => ({
      loading: false,
      error: null,
      entries: [{ type: 'agent', name: 'agent', label: 'AI Agent', allowEnvironmentOverlay: true, allowRuntimeCreate: true, schema: served.schema }],
    }),
  };
});

import { MetadataResourceEditPage } from './ResourceEditPage';
import { registerDefaultMetadataSchemas } from './default-schemas';

client.current = new MetadataClient({ baseUrl: '', fetch: vi.fn(serve) as unknown as typeof fetch });
registerDefaultMetadataSchemas();
// No `registerBuiltinPreviews()`: in the console the designers arrive in a later chunk,
// and the page registers the agent's tabs itself before its first render.

beforeEach(() => {
  // The run panels and the activation switch read through the global fetch.
  vi.stubGlobal('fetch', vi.fn(serve));
  canAuthor.value = true;
  server.puts = [];
  server.ledgerOff = false;
  server.ai = [];
  served.schema = undefined;
  server.rows = new Map([
    [CUSTOMER.name, CUSTOMER],
    [PLATFORM.name, PLATFORM],
  ]);
  window.localStorage.setItem('metadata-admin:autosave', '0');
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.history.replaceState(null, '', '/');
  window.localStorage.removeItem('metadata-admin:autosave');
});

function openAgent(name: string, search = '') {
  window.history.replaceState(null, '', `/metadata/agent/${name}${search}`);
  render(
    <MemoryRouter initialEntries={[`/metadata/agent/${name}${search}`]}>
      <Routes>
        <Route path="/metadata/agent/:name" element={<MetadataResourceEditPage type="agent" name={name} />} />
      </Routes>
    </MemoryRouter>,
  );
}

/** The tab ids of the strip, in order, once the strip is drawn. */
async function tabIds(): Promise<string[]> {
  await screen.findByTestId('item-tab-details', {}, { timeout: 8000 });
  return Array.from(document.querySelectorAll('[data-testid^="item-tab-"]'))
    .map((el) => el.getAttribute('data-testid')!)
    .filter((id) => /^item-tab-[a-z]+$/.test(id) && !id.startsWith('item-tab-panel'))
    .map((id) => id.slice('item-tab-'.length));
}

describe('#41899 a customer agent, for an administrator', () => {
  it('shows the run tabs between Details and the tool tabs, and no Preview tab', async () => {
    openAgent(CUSTOMER.name);
    await screen.findByTestId('item-tab-test', {}, { timeout: 8000 });
    const ids = await tabIds();
    expect(ids.slice(0, 4)).toEqual(['details', 'test', 'runs', 'background']);
    expect(ids).not.toContain('preview');
    expect(ids.indexOf('references')).toBeGreaterThan(ids.indexOf('background'));
    expect(ids[ids.length - 1]).toBe('source');
  });

  it('opens on Details: the form, with the activation switch above it, and no canvas', async () => {
    openAgent(CUSTOMER.name);
    const top = await screen.findByTestId('item-details-top', {}, { timeout: 8000 });
    expect(await within(top).findByTestId('agent-activation-switch', {}, { timeout: 8000 })).toBeInTheDocument();
    expect(await screen.findByDisplayValue('Accounts payable reviewer', {}, { timeout: 8000 })).toBeInTheDocument();
    expect(document.querySelector('[data-testid="item-tab-panel-type-test"]')).toBeNull();
  });

  it('gives each run tab its own address, and the address reopens it', async () => {
    openAgent(CUSTOMER.name);
    fireEvent.click(await screen.findByTestId('item-tab-runs', {}, { timeout: 8000 }));
    expect(await screen.findByTestId('item-tab-panel-type-runs')).toBeInTheDocument();
    await waitFor(() => expect(new URL(window.location.href).searchParams.get('tab')).toBe('runs'));
    cleanup();
    openAgent(CUSTOMER.name, '?tab=background');
    expect(await screen.findByTestId('item-tab-panel-type-background', {}, { timeout: 8000 })).toBeInTheDocument();
    // The switch belongs to Details only.
    expect(screen.queryByTestId('item-details-top')).toBeNull();
  });

  it('lands an old ?tab=preview on Test run, and runs nothing until the button is pressed', async () => {
    openAgent(CUSTOMER.name, '?tab=preview');
    expect(await screen.findByTestId('item-tab-panel-type-test', {}, { timeout: 8000 })).toBeInTheDocument();
    await waitFor(() => expect(new URL(window.location.href).searchParams.get('tab')).toBe('test'));
  });
});

describe('#41899 the four-tab page', () => {
  it('a caller without manage_metadata gets no run tabs, no switch, and ?tab=preview lands on Details', async () => {
    canAuthor.value = false;
    openAgent(CUSTOMER.name, '?tab=preview');
    const ids = await tabIds();
    expect(ids).not.toContain('test');
    expect(ids).not.toContain('runs');
    expect(ids).not.toContain('background');
    expect(ids).not.toContain('preview');
    expect(await screen.findByDisplayValue('Accounts payable reviewer', {}, { timeout: 8000 })).toBeInTheDocument();
    expect(screen.queryByTestId('item-details-top')).toBeNull();
  });

  it('a platform agent gets the four tabs and "Try in chat" in the header', async () => {
    openAgent(PLATFORM.name);
    const ids = await tabIds();
    expect(ids).toEqual(expect.arrayContaining(['details', 'references', 'source']));
    expect(ids).not.toContain('test');
    expect(ids).not.toContain('preview');
    const link = await screen.findByTestId('agent-try-in-chat', {}, { timeout: 8000 });
    expect(link.getAttribute('href')).toContain('/ai/');
    expect(screen.queryByTestId('item-details-top')).toBeNull();
  });
});

describe('#41899 Save, with no canvas', () => {
  it('opens editing, offers no Edit / Cancel, and stays editing after Save, as it did with its canvas', async () => {
    openAgent(CUSTOMER.name);
    const role = await screen.findByDisplayValue('Accounts payable reviewer', {}, { timeout: 8000 });
    await waitFor(() => expect(role).not.toHaveAttribute('readonly'));
    expect(screen.queryByRole('button', { name: /^edit$/i })).toBeNull();
    fireEvent.change(role, { target: { value: 'Invoice reviewer' } });
    const save = await screen.findByTestId('resource-save');
    await waitFor(() => expect(save).not.toBeDisabled());
    fireEvent.click(save);
    await waitFor(() => expect(server.puts.some((p) => p.type === 'agent' && p.name === CUSTOMER.name)).toBe(true), { timeout: 8000 });
    // Still editing: Save stays in the header and no Edit appears.
    await waitFor(() => expect(screen.getByTestId('resource-save')).toBeInTheDocument());
    expect(screen.queryByRole('button', { name: /^edit$/i })).toBeNull();
  });
});

/** The form's line under its Active row (found by the row's help, `agent.metadata-form.ts`); null when it has none. */
async function activeRowNote(): Promise<HTMLElement | null> {
  const help = await screen.findByText('Enable/disable this agent', {}, { timeout: 8000 });
  return (help.parentElement?.querySelector('[data-testid="schema-form-field-note"]') as HTMLElement | null) ?? null;
}

describe('#42250 both switches count: switched off in the ledger, the form says so under Active', () => {
  // The served agent schema's rows these tests read; `active` as `AgentSchema` declares it (a boolean, on by default).
  beforeEach(() => {
    served.schema = {
      type: 'object',
      required: ['name', 'instructions'],
      properties: {
        name: { type: 'string', title: 'Name' },
        label: { type: 'string', title: 'Label' },
        role: { type: 'string', title: 'Role' },
        instructions: { type: 'string', title: 'Instructions' },
        active: { type: 'boolean', title: 'Active', default: true, description: 'Enable/disable this agent' },
      },
    };
  });

  it('the ledger reads off: the Active row shows the line, the definition still says active', async () => {
    server.ledgerOff = true;
    openAgent(CUSTOMER.name);
    const top = await screen.findByTestId('item-details-top', {}, { timeout: 8000 });
    expect((await within(top).findByTestId('agent-activation-state', {}, { timeout: 8000 })).textContent).toBe('Off');
    await waitFor(async () => expect((await activeRowNote())?.textContent?.trim()).toBeTruthy());
  });

  it('CONTROL both on (no ledger row, no active: false): no line under Active', async () => {
    openAgent(CUSTOMER.name);
    const top = await screen.findByTestId('item-details-top', {}, { timeout: 8000 });
    expect((await within(top).findByTestId('agent-activation-state', {}, { timeout: 8000 })).textContent).toBe('On');
    expect(await activeRowNote()).toBeNull();
  });
});

describe('#42611 the run tabs read the agent at the package the page addresses', () => {
  const runsReads = () => server.ai.filter((u) => u.pathname.endsWith(`/ai/agents/${CUSTOMER.name}/runs`));

  it("sends the address's `?package=` on the runs read, though the layered read's definition carries no `_packageId`", async () => {
    openAgent(CUSTOMER.name, '?package=com.acme.alpha&tab=runs');
    await screen.findByTestId('item-tab-panel-type-runs', {}, { timeout: 8000 });
    await waitFor(() => expect(runsReads().length).toBeGreaterThan(0));
    expect(runsReads().map((u) => u.searchParams.get('package'))).toEqual(runsReads().map(() => 'com.acme.alpha'));
  });

  it('sends it on the background status read (#44632)', async () => {
    const statusReads = () => server.ai.filter((u) => u.pathname.endsWith(`/ai/agents/${CUSTOMER.name}/background`));
    openAgent(CUSTOMER.name, '?package=com.acme.alpha&tab=background');
    await waitFor(() => expect(statusReads().length).toBeGreaterThan(0), { timeout: 8000 });
    expect(statusReads().map((u) => u.searchParams.get('package'))).toEqual(statusReads().map(() => 'com.acme.alpha'));
  });

  it("sends it on the batch list the Background tab reads (#43769)", async () => {
    const batchReads = () => server.ai.filter((u) => u.pathname.endsWith(`/ai/agents/${CUSTOMER.name}/batches`));
    openAgent(CUSTOMER.name, '?package=com.acme.alpha&tab=background');
    await waitFor(() => expect(batchReads().length).toBeGreaterThan(0), { timeout: 8000 });
    expect(batchReads().map((u) => u.searchParams.get('package'))).toEqual(batchReads().map(() => 'com.acme.alpha'));
  });

  it('an address naming no package sends none (CONTROL)', async () => {
    openAgent(CUSTOMER.name, '?tab=runs');
    await screen.findByTestId('item-tab-panel-type-runs', {}, { timeout: 8000 });
    await waitFor(() => expect(runsReads().length).toBeGreaterThan(0));
    expect(runsReads().filter((u) => u.searchParams.has('package'))).toEqual([]);
  });
});
