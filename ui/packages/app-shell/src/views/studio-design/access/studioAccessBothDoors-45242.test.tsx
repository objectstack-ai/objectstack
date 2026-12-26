// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#45242 — a permission set and a position save as a DRAFT from both
 * doors: the Access menu's page, and "All types"' address of the same item
 * (`/studio/<package>/metadata/<type>/<name>`), which opens that page.
 *
 * The REAL "All types" area and the REAL Access sections, over a stateful
 * double of the `/meta` doors that keeps the draft row and the live row apart.
 * What a member may do is read off the LIVE row, so the pins read that row: it
 * is the same after Save, and changes with the publish.
 */

import '@testing-library/jest-dom/vitest';
import * as React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation, useParams } from 'react-router-dom';
import { draftPublishDoor, type DraftPublishDoor } from '../../__tests__/draftPublishDoor-37440';
import { SlowDraw, clickWhenUsable } from '../__tests__/clickWhenUsable-45925';

const PKG = 'com.acme.crm';
const SET = { name: 'crm_rep', label: 'Sales rep', objects: { crm_account: { allowRead: true } } };
const POSITION = { name: 'crm_lead', label: 'Sales lead', permissionSets: ['crm_rep'] };

const held = vi.hoisted(() => ({ client: null as unknown, canAuthor: true }));
vi.mock('../../metadata-admin/useMetadata', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useMetadataClient: () => held.client,
  useMetadataTypes: () => ({
    loading: false,
    error: null,
    entries: [
      { type: 'permission', label: 'Permission', allowEnvironmentOverlay: true, allowRuntimeCreate: true },
      { type: 'position', label: 'Position', allowEnvironmentOverlay: true, allowRuntimeCreate: true },
    ],
  }),
}));
vi.mock('../../../hooks/useCanAuthorMetadata', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useCanAuthorMetadata: () => held.canAuthor,
  useCanReadAuthoringTrail: () => true,
}));
vi.mock('../../metadata-admin/catalog-scope', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useWalledCatalogReadOnly: () => false,
}));
// The switch's own reads and door are pinned beside it; here, that the page offers it.
vi.mock('../../metadata-admin/CatalogActiveSwitch', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  CatalogItemActiveSwitch: ({ type, name }: { type: string; name: string }) => <div data-testid="active-switch">{`${type}/${name}`}</div>,
}));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), message: vi.fn() } }));
vi.stubGlobal(
  'fetch',
  vi.fn(async () => new Response(JSON.stringify({ success: true, data: [] }), { status: 200, headers: { 'content-type': 'application/json' } })),
);

import { StudioMetadataArea } from '../StudioMetadataArea';
import { StudioAccessPositionsSection } from './StudioAccessPositionsSection';
import { StudioAccessSetsSection } from './StudioAccessSetsSection';
// Dynamic imports the source under test reaches: their first load is paid here, at
// collection, never inside a case's clock (`check:test-source-alias`).
import '@objectstack/formula/eval-permissions';
import '@objectstack/formula/formula-return';
import '@objectstack/lint';
import '@objectstack/metadata-core';

type ItemType = 'permission' | 'position';
let door: DraftPublishDoor;
/** Overrides one call of the client for a case. */
let refuseDraftRead: number | null = null;

function clientOver(d: DraftPublishDoor) {
  const names: Record<string, string[]> = { permission: [], position: [] };
  const note = (type: string, name: string) => {
    if (names[type] && !names[type].includes(name)) names[type].push(name);
  };
  note('permission', SET.name);
  note('position', POSITION.name);
  return {
    ...d.client,
    withPreviewDrafts() {
      return this;
    },
    save: (type: string, name: string, body: unknown, options?: Record<string, unknown>) => {
      note(type, name);
      return d.client.save(type, name, body, options);
    },
    getDraft: async (type: string, name: string, options?: Record<string, unknown>) => {
      if (refuseDraftRead !== null) throw Object.assign(new Error('refused'), { status: refuseDraftRead });
      return d.client.getDraft(type, name, options);
    },
    list: async (type: string) =>
      type === 'object'
        ? [{ name: 'crm_account', label: 'Account', _packageId: PKG }]
        : (names[type] ?? [])
            .map((name) => d.liveOf(type, name, PKG))
            .filter(Boolean)
            .map((body) => ({ ...(body as object), _packageId: PKG })),
    listDrafts: async (filter: { type?: string } = {}) =>
      Object.entries(names).flatMap(([type, all]) =>
        filter.type && filter.type !== type
          ? []
          : all.filter((name) => d.draftOf(type, name, PKG)).map((name) => ({ type, name, packageId: PKG })),
      ),
  };
}

function Section({ readOnly }: { readOnly: boolean }) {
  const { packageId = '', tab } = useParams<{ packageId: string; tab: string }>();
  const shared = { packageId, packageName: packageId, namespace: 'crm', readOnly };
  return tab === 'access-positions' ? <StudioAccessPositionsSection {...shared} /> : <StudioAccessSetsSection {...shared} />;
}
function Area() {
  const { packageId = '' } = useParams<{ packageId: string }>();
  return <StudioMetadataArea packageId={packageId === '~all' ? null : packageId} />;
}
function Where() {
  const { pathname, search } = useLocation();
  return <output data-testid="where">{pathname + search}</output>;
}
const where = () => screen.getByTestId('where').textContent;
function mount(at: string, readOnly = false) {
  render(
    <MemoryRouter initialEntries={[at]}>
      <Where />
      <Routes>
        <Route path="/studio/:packageId/metadata/*" element={<Area />} />
        <Route path="/studio/:packageId/:tab" element={<Section readOnly={readOnly} />} />
      </Routes>
    </MemoryRouter>,
  );
}

const CASES = [
  {
    type: 'permission' as ItemType,
    kind: 'set',
    item: SET as Record<string, unknown> & { name: string },
    list: `/studio/${PKG}/access-sets`,
    page: `/studio/${PKG}/access-sets?set=${SET.name}`,
    editTestId: 'permission-set-flag-allowEdit',
    nextEditTestId: 'permission-set-flag-allowCreate',
    /** Lets the set's holders edit accounts. */
    edit: () => fireEvent.click(screen.getByTestId('permission-set-flag-allowEdit')),
    /** What a member may do, off the item's body: whether accounts can be edited. */
    access: (body: unknown) => (body as { objects: Record<string, { allowEdit?: boolean }> }).objects.crm_account?.allowEdit === true,
    before: false,
    after: true,
  },
  {
    type: 'position' as ItemType,
    kind: 'position',
    item: POSITION as Record<string, unknown> & { name: string },
    list: `/studio/${PKG}/access-positions`,
    page: `/studio/${PKG}/access-positions?position=${POSITION.name}`,
    editTestId: 'studio-access-position-remove-set',
    nextEditTestId: 'studio-access-position-delegatable-switch',
    /** Takes the set off the position. */
    edit: () => fireEvent.click(screen.getByTestId('studio-access-position-remove-set')),
    /** What a member may do, off the item's body: whether the position still gives the set. */
    access: (body: unknown) => ((body as { permissionSets?: string[] }).permissionSets ?? []).includes(SET.name),
    before: true,
    after: false,
  },
];

const FIRST = { timeout: 8000 };
/** The item's page is up and its reads have settled. */
async function pageSettled(kind: string, name: string) {
  await waitFor(() => expect(screen.getByTestId(`studio-access-${kind}-page`)).toHaveAttribute(`data-${kind}`, name), FIRST);
  await waitFor(() => expect(document.querySelector('[aria-busy="true"]')).toBeNull());
}
const writes = () => door.calls.filter(([call]) => ['save', 'publish', 'reset'].includes(call));

beforeEach(() => {
  held.canAuthor = true;
  refuseDraftRead = null;
  door = draftPublishDoor();
  door.seedLive('permission', SET.name, PKG, SET);
  door.seedLive('position', POSITION.name, PKG, POSITION);
  held.client = clientOver(door);
});
afterEach(cleanup);

describe.each(CASES)('[objectstack#45242] a $kind saves as a draft from both doors', (c) => {
  const { type, kind, item } = c;
  const name = item.name;
  const allTypes = `/studio/${PKG}/metadata/${type}`;
  const doors: Array<[string, string]> = [
    ['the Access menu', c.page],
    ['All types', `${allTypes}/${name}?package=${PKG}`],
  ];

  it.each(doors)('%s: Save leaves one pending draft and changes nobody’s access; the publish does', async (_door, at) => {
    mount(at);
    await pageSettled(kind, name);
    expect(where()).toBe(c.page);
    c.edit();
    fireEvent.click(await screen.findByTestId(`studio-access-${kind}-save`));
    await waitFor(() => expect(door.draftOf(type, name, PKG)).toBeDefined());
    await screen.findByTestId(`studio-access-${kind}-draft-line`);
    // One write, a draft at the package; the live row, and so a member's access, is what it was.
    expect(writes()).toHaveLength(1);
    expect(writes()[0]).toEqual(['save', type, name, expect.objectContaining({ mode: 'draft', packageId: PKG })]);
    expect(door.liveOf(type, name, PKG)).toBe(item);
    expect(c.access(door.liveOf(type, name, PKG))).toBe(c.before);

    await door.client.publish(type, name, { packageId: PKG });
    expect(c.access(door.liveOf(type, name, PKG))).toBe(c.after);
  });

  it('an edit made as soon as the page can be used is kept, and saves (objectstack#45925)', async () => {
    const clicked = clickWhenUsable(c.editTestId);
    render(
      <SlowDraw>
        <MemoryRouter initialEntries={[c.page]}>
          <Routes>
            <Route path="/studio/:packageId/:tab" element={<Section readOnly={false} />} />
          </Routes>
        </MemoryRouter>
      </SlowDraw>,
    );
    await clicked;
    fireEvent.click(await screen.findByTestId(`studio-access-${kind}-save`));
    await waitFor(() => expect(door.draftOf(type, name, PKG)).toBeDefined());
    expect(c.access(door.draftOf(type, name, PKG))).toBe(c.after);
  });

  it('the next edit after a save, made as soon as the page can be used, is kept while the list is still out (objectstack#45925)', async () => {
    const client = held.client as ReturnType<typeof clientOver>;
    let answerLists: (() => void) | null = null;
    let listsOut = Promise.resolve();
    held.client = { ...client, list: async (asked: string) => { await listsOut; return client.list(asked); } };
    mount(c.page);
    await pageSettled(kind, name);
    c.edit();
    const save = await screen.findByTestId(`studio-access-${kind}-save`);
    listsOut = new Promise<void>((resolve) => { answerLists = resolve; });
    fireEvent.click(save);
    await waitFor(() => expect(door.draftOf(type, name, PKG)).toBeDefined());
    const clicked = clickWhenUsable(c.nextEditTestId);
    // The person had a moment to click while the list was out.
    await act(async () => { await door.client.getDraft(type, name, { packageId: PKG }); });
    answerLists!();
    await clicked;
    await screen.findByTestId(`studio-access-${kind}-draft-line`);
    await pageSettled(kind, name);
    expect(screen.getByTestId(`studio-access-${kind}-save-bar`)).toBeInTheDocument();
    expect(writes()).toHaveLength(1);
  });

  it.each([
    ['the Access list’s New', c.list],
    ['All types’ `/new`', `${allTypes}/new?package=${PKG}`],
  ])('%s leaves a draft and no live row', async (_door, at) => {
    mount(at);
    if (at === c.list) {
      const create = await screen.findByTestId(`studio-access-${kind}-new`, undefined, FIRST);
      fireEvent.click(create);
    }
    fireEvent.change(await screen.findByTestId('studio-access-new-label', undefined, FIRST), { target: { value: 'Night shift' } });
    fireEvent.click(screen.getByTestId('studio-access-new-system-name'));
    fireEvent.change(await screen.findByTestId('studio-access-new-key'), { target: { value: 'crm_night' } });
    fireEvent.click(screen.getByTestId('studio-access-new-create'));
    await pageSettled(kind, 'crm_night');
    expect(writes()).toEqual([['save', type, 'crm_night', expect.objectContaining({ mode: 'draft', packageId: PKG })]]);
    expect(door.draftOf(type, 'crm_night', PKG)).toMatchObject({ label: 'Night shift' });
    expect(door.liveOf(type, 'crm_night', PKG)).toBeUndefined();
    // Never published, so its discard says so and goes back to the list.
    fireEvent.click(await screen.findByTestId(`studio-access-${kind}-discard-draft`));
    const question = await screen.findByTestId(/^studio-access-.*discard-confirm$/);
    expect(question).toHaveTextContent(/never published/);
    fireEvent.click(screen.getByRole('button', { name: 'Discard draft' }));
    await waitFor(() => expect(where()).toBe(c.list));
    expect(door.draftOf(type, 'crm_night', PKG)).toBeUndefined();
  });

  it.each(doors)('%s: a person who may not write sees the item and no Save', async (_door, at) => {
    held.canAuthor = false;
    mount(at);
    await pageSettled(kind, name);
    expect(screen.getByTestId('studio-access-read-only')).toHaveAttribute('data-reason', 'viewer');
    const control = screen.queryByTestId(c.editTestId);
    if (control) {
      expect(control).toBeDisabled();
      fireEvent.click(control);
    }
    for (const id of ['save', 'save-bar', 'edit', 'discard-draft', 'delete']) {
      expect(screen.queryByTestId(`studio-access-${kind}-${id}`)).toBeNull();
    }
    expect(writes()).toEqual([]);
  });

  it('a cross-package address in the environment scope keeps the active switch and the way to Setup’s holders', async () => {
    mount(`/studio/~all/metadata/${type}/${name}?scope=environment`);
    await pageSettled(kind, name);
    expect(await screen.findByTestId('active-switch')).toBeInTheDocument();
    expect(screen.getByTestId('active-switch')).toHaveTextContent(`${type}/${name}`);
    expect(screen.getByTestId(`setup-assignments-link-${type}`)).toBeInTheDocument();
    // Its tabs stay in the scope: back on the first one the switch is still there.
    const tabs = within(screen.getByTestId(`studio-access-${kind}-tabs`)).getAllByRole('link');
    fireEvent.click(tabs[1]);
    expect(where()).toMatch(/[?&]scope=environment(?:&|$)/);
    fireEvent.click(within(screen.getByTestId(`studio-access-${kind}-tabs`)).getAllByRole('link')[0]);
    expect(await screen.findByTestId('active-switch')).toBeInTheDocument();
  });

  it('CONTROL: outside the environment scope the page draws neither', async () => {
    mount(c.page);
    await pageSettled(kind, name);
    expect(screen.queryByTestId('studio-access-environment-tools')).toBeNull();
  });

  it.each([403, 502])('a draft that could not be read (%s) offers no edit over it', async (status) => {
    refuseDraftRead = status;
    // The layered read cannot stand in for it either.
    held.client = { ...(held.client as object), layered: async () => ({ code: null, overlay: null, overlayScope: null, effective: item }) };
    mount(c.page);
    await waitFor(() => expect(screen.getByTestId(`studio-access-${kind}-not-found`)).toHaveTextContent(/could not be read/), FIRST);
    expect(screen.queryByTestId(c.editTestId)).toBeNull();
    expect(screen.queryByTestId(`studio-access-${kind}-edit`)).toBeNull();
  });
});
