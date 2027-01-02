// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#44285 — Studio's two Access pages under an edit, when the list
 * beside them is read again. The list and the page each hold a metadata
 * client. A list the starting system never answered is read again on the
 * metadata-refresh pulse (the connection notice's Retry sends it), and its
 * answer changes what it says of the open item: the page's own read must wait
 * for the edit to be saved or dropped, never replace it.
 *
 * objectstack#48074 — so it does for an item published past the tab (`os
 * push`): the list says its new text, and the open page follows.
 *
 * The REAL sections, `useStudioAccessSets`, `useMetadataClient` and
 * `MetadataClient` over a fake `fetch`.
 */

import '@testing-library/jest-dom/vitest';
import '@objectstack/spec/security';
// The source loads these lazily; pay that load during collection (`check:test-source-alias`).
import '@objectstack/lint';
import '@objectstack/metadata-core';
import '@objectstack/spec/kernel';
import '@objectstack/formula';
import '@object-ui/plugin-editor';
import '@objectstack/formula/formula-return';
import '@objectstack/formula/eval-permissions';
import '../../../specApiSchemas';
import * as React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { emitMetadataRefresh } from '../../../assistant/assistantBus';
import { SlowDraw, clickWhenUsable } from '../__tests__/clickWhenUsable-45925';

const none = vi.hoisted(() => ({ items: [] as unknown[], loading: false, error: null }));
vi.mock('../../../providers/MetadataProvider.js', () => ({ useMetadataType: () => none }));
vi.mock('../../metadata-admin/inspectors/objectPickerClosure.js', () => ({ usePackageObjectClosure: () => null }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), message: vi.fn(), error: vi.fn() } }));

import { StudioAccessPositionsSection } from './StudioAccessPositionsSection';
import { StudioAccessSetsSection } from './StudioAccessSetsSection';

const PKG = 'com.acme.crm';
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const starting = () =>
  json({ error: 'The environment is starting', code: 'SERVICE_UNAVAILABLE', retryable: true, retryAfterSeconds: 60 }, 503);

const PAGES = [
  {
    page: 'the permission set page',
    type: 'permission',
    body: { name: 'crm_rep', label: 'Sales rep', objects: { crm_account: { allowRead: true } } },
    at: `/studio/${PKG}/access-sets?set=crm_rep`,
    section: <StudioAccessSetsSection packageId={PKG} packageName="CRM" namespace="crm" readOnly={false} />,
    edited: 'studio-access-suggest-switch',
    dirty: 'studio-access-set-save',
    drop: 'studio-access-set-discard',
  },
  {
    page: 'the position page',
    type: 'position',
    body: { name: 'crm_lead', label: 'Sales lead', permissionSets: [] },
    at: `/studio/${PKG}/access-positions?position=crm_lead`,
    section: <StudioAccessPositionsSection packageId={PKG} packageName="CRM" namespace="crm" readOnly={false} />,
    edited: 'studio-access-position-delegatable-switch',
    dirty: 'studio-access-position-save',
    drop: 'studio-access-position-discard',
  },
];

/** Whether the lists answer, and the reads of the open item so far. */
const server = { listsUp: false, itemReads: 0 };
/** The open item's label in the list, when a case gives it its own. */
let listedLabel: string | null = null;
/** What was published of the open item since the page was opened. */
let published: Record<string, unknown> = {};

describe.each(PAGES)('$page keeps an edit when its list is read again (objectstack#44285)', ({ type, body, at, section, edited, dirty, drop }) => {
  beforeEach(() => {
    server.listsUp = false;
    server.itemReads = 0;
    listedLabel = null;
    published = {};
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const path = new URL(String(input), 'http://console.test').pathname;
        if (path === `/api/v1/meta/${type}/${body.name}/layers`) {
          server.itemReads += 1;
          const now = { ...body, ...published };
          return json({ type, name: body.name, code: now, effective: now, draft: null, overlayVersion: null });
        }
        if (path === `/api/v1/meta/${type}/${body.name}`) return json({ error: { code: 'NO_DRAFT', message: 'absent' } }, 404);
        if (!server.listsUp) return starting();
        return json(path === `/api/v1/meta/${type}` ? { items: [{ ...body, label: listedLabel ?? body.label, ...published, _packageId: PKG }] } : { items: [] });
      }),
    );
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('the edit stays until it is dropped, and only then is the item read again', async () => {
    render(<MemoryRouter initialEntries={[at]}>{section}</MemoryRouter>);
    const control = await screen.findByTestId(edited);
    const before = control.getAttribute('aria-checked');
    fireEvent.click(control);
    expect(await screen.findByTestId(dirty)).toBeInTheDocument();
    const reads = server.itemReads;

    server.listsUp = true;
    await act(async () => emitMetadataRefresh());
    const listed = () => vi.mocked(fetch).mock.calls.filter(([input]) => String(input).startsWith(`/api/v1/meta/${type}?`)).length;
    await waitFor(() => expect(listed()).toBeGreaterThanOrEqual(2));
    // eslint-disable-next-line object-ui/no-fixed-sleep-in-test -- proves that no late answer replaces the edit
    await act(async () => { await new Promise((r) => setTimeout(r, 50)); });
    expect(server.itemReads).toBe(reads);
    expect(screen.getByTestId(dirty)).toBeInTheDocument();
    expect(screen.getByTestId(edited).getAttribute('aria-checked')).not.toBe(before);

    fireEvent.click(screen.getByTestId(drop));
    await waitFor(() => expect(server.itemReads).toBe(reads + 1));
    await waitFor(() => expect(screen.getByTestId(edited).getAttribute('aria-checked')).toBe(before));
    expect(screen.queryByTestId(dirty)).toBeNull();
  });

  it('an edit made as soon as the page can be used after the list answered is kept (objectstack#45925)', async () => {
    render(<SlowDraw><MemoryRouter initialEntries={[at]}>{section}</MemoryRouter></SlowDraw>);
    const before = (await screen.findByTestId(edited)).getAttribute('aria-checked');
    const reads = server.itemReads;
    // The list's answer draws its own label in the title, and has the item read again.
    const label = `${body.label} (listed)`;
    listedLabel = label;
    server.listsUp = true;
    const clicked = clickWhenUsable(edited, () => screen.queryByText(label) !== null);
    emitMetadataRefresh();
    await clicked;
    await waitFor(() => expect(server.itemReads).toBe(reads + 1));
    // eslint-disable-next-line object-ui/no-fixed-sleep-in-test -- proves that no late answer replaces the edit
    await act(async () => { await new Promise((r) => setTimeout(r, 50)); });
    expect(screen.getByTestId(dirty)).toBeInTheDocument();
    expect(screen.getByTestId(edited).getAttribute('aria-checked')).not.toBe(before);
  });

  it('shows what is published past the tab, and under an edit once that is dropped (objectstack#48074)', async () => {
    server.listsUp = true;
    render(<MemoryRouter initialEntries={[at]}>{section}</MemoryRouter>);
    await screen.findByTestId(edited);
    await screen.findAllByText(body.label);
    published = { label: 'Pushed once' };
    await act(async () => emitMetadataRefresh());
    expect((await screen.findAllByText('Pushed once')).length).toBeGreaterThan(0);

    const control = await screen.findByTestId(edited);
    await waitFor(() => expect(control).toBeEnabled());
    const reads = server.itemReads;
    fireEvent.click(control);
    expect(await screen.findByTestId(dirty)).toBeInTheDocument();
    published = { label: 'Pushed twice' };
    await act(async () => emitMetadataRefresh());
    // The list beside it has the new text; the page's own read waits.
    await screen.findAllByText('Pushed twice');
    expect(server.itemReads).toBe(reads);
    expect(screen.getByTestId(dirty)).toBeInTheDocument();
    fireEvent.click(screen.getByTestId(drop));
    await waitFor(() => expect(server.itemReads).toBe(reads + 1));
  });
});
