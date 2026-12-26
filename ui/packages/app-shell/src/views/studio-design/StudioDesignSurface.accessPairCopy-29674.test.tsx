// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#29674 (ADR-0146 D3, D4) — a "New similar" copy of a read-only
 * base's permission set lands in the base's pair `<base>.custom`, holding the
 * base set's grants on the BASE's objects, which the pair never declares. The
 * copy's page lists every grant the server holds all the same.
 *
 * Each set opens in the Access group of the package that holds it, the copy at
 * its pair's; its metadata address (objectstack#45242) and the retired
 * pillar's address of it on the BASE,
 * `/studio/<base>/access?surface=permission:<copy>`, redirect there, and the
 * base's own set stays on the base (CONTROL). The address's other parameters
 * ride along through the real surface.
 *
 * The REAL `StudioDesignSurface` over the REAL metadata client and a fetch
 * stub serving the package list (the base read-only, its pair writable), the
 * base's customization read, the base's objects and sets, and the copy,
 * published in the pair.
 *
 * Pinned:
 *  - the copy lists the base's objects with their grants;
 *  - an edit to a base object's grant saves the copy's draft at the pair,
 *    keeping every grant it holds; no write names the base, and none publishes;
 *  - CONTROL: the base's own (read-only) set lists the same objects and takes
 *    no edit.
 */

import '@testing-library/jest-dom/vitest';
// The source under test reaches these through dynamic imports: their first load is paid at collection.
import '@objectstack/lint';
// objectstack#36900 — the surface mounts the command palette, which reaches the
// record preview's `lazy()` detail entry: its first load is paid at collection too.
import '@object-ui/plugin-detail';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
// First loads of the source's dynamic imports, paid here at collection (`check:test-source-alias`).
import '@objectstack/formula/formula-return';
import '@objectstack/metadata-core';
import '@objectstack/formula/eval-permissions';

const BASE = 'com.example.showcase';
const PAIR = 'com.example.showcase.custom';
const COPY = 'my_contributor';

/** The base's eight objects. The pair declares none of them. */
const BASE_OBJECTS = [
  'sc_account',
  'sc_contact',
  'sc_deal',
  'sc_invoice',
  'sc_note',
  'sc_project',
  'sc_task',
  'sc_ticket',
].map((name) => ({ name, label: name.replace('sc_', 'Showcase '), _packageId: BASE }));

const GRANTS = Object.fromEntries(BASE_OBJECTS.map((o) => [o.name, { allowRead: true, allowCreate: true }]));
const FIELDS = {
  'sc_account.name': { readable: true, editable: true },
  'sc_deal.amount': { readable: true, editable: false },
  'sc_ticket.subject': { readable: true, editable: true },
};

/** The base set the copy was made from, and the copy the clone door saved in the pair. */
const BASE_SET = { name: 'showcase_contributor', label: 'Contributor', objects: GRANTS, fields: FIELDS };
const COPY_SET = { name: COPY, label: 'My contributor', objects: GRANTS, fields: FIELDS };

const srv = vi.hoisted(() => ({
  saves: [] as Array<{ path: string; search: string; body: Record<string, unknown> }>,
  publishes: [] as string[],
  pairDrafts: new Map<string, Record<string, unknown>>(),
}));

vi.mock('@object-ui/auth', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@object-ui/auth')>();
  return { ...actual, useAuth: () => ({ ...actual.useAuth(), user: null, getAuthConfig: async () => ({ features: {} }) }) };
});
vi.mock('@object-ui/react', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return { ...actual, useAdapter: () => ({}) };
});
vi.mock('sonner', () => ({
  toast: { warning: vi.fn(), error: vi.fn(), success: vi.fn(), info: vi.fn(), message: vi.fn(), dismiss: vi.fn() },
  Toaster: () => null,
}));
vi.mock('../../components/SuggestedBindingsPanel', () => ({ SuggestedBindingsPanel: () => null }));
vi.mock('../metadata-admin/AccessExplainPanel', () => ({ AccessExplainPanel: () => null }));
vi.mock('../../preview/DraftChangesPanel', () => ({ DraftChangesPanel: () => null }));

import { StudioDesignSurface } from './StudioDesignSurface';
import { StudioPillarRedirect } from './StudioPillarRedirect';

window.matchMedia = ((query: string) => ({
  matches: false,
  media: query,
  onchange: null,
  addEventListener: () => {},
  removeEventListener: () => {},
  addListener: () => {},
  removeListener: () => {},
  dispatchEvent: () => false,
})) as unknown as typeof window.matchMedia;
(globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver =
  (globalThis as unknown as { ResizeObserver?: unknown }).ResizeObserver ??
  class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

const PACKAGES = [
  { manifest: { id: BASE, name: 'Showcase', namespace: 'showcase', version: '1.0.0' }, writable: false },
  { manifest: { id: PAIR, name: 'Showcase customizations', namespace: 'showcase_custom', version: '0.1.0' }, writable: true },
];
const READ = {
  packageId: BASE,
  overrides: [],
  extensions: [],
  switchedOff: [],
  arrangements: [],
  contributions: [],
  counts: { overrides: 0, extensions: 0, switchedOff: 0, arrangements: 0, contributions: 0 },
};

/** Each package's list, by type: the base ships its objects and its set; the pair holds only the copy. */
const LISTS: Record<string, Record<string, Array<Record<string, unknown>>>> = {
  [BASE]: { object: BASE_OBJECTS, permission: [{ ...BASE_SET, _packageId: BASE }] },
  [PAIR]: { permission: [{ ...COPY_SET, _packageId: PAIR }] },
};

/** The published body at `pkg`, by type and name. */
function held(pkg: string | null, type: string, name: string): Record<string, unknown> | undefined {
  if (type === 'object') return BASE_OBJECTS.find((o) => o.name === name);
  if (type !== 'permission') return undefined;
  if (pkg === PAIR && name === COPY) return COPY_SET;
  if (pkg !== PAIR && name === BASE_SET.name) return BASE_SET;
  return undefined;
}

beforeEach(() => {
  srv.saves.length = 0;
  srv.publishes.length = 0;
  srv.pairDrafts.clear();
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: unknown, init?: RequestInit) => {
      const url = new URL(String(input), 'http://localhost');
      const path = url.pathname;
      const method = init?.method ?? 'GET';
      const pkg = url.searchParams.get('package') ?? url.searchParams.get('packageId');
      if (method === 'POST' && path.includes('publish')) srv.publishes.push(path);
      if (path === '/api/v1/packages/summary') return json({ success: true, data: PACKAGES });
      if (path === `/api/v1/packages/${BASE}/customizations`) return json({ success: true, data: READ });
      // The type registry: a permission set is written at runtime (the matrix's type gate).
      if (path === '/api/v1/meta') return json([{ type: 'permission', allowRuntimeCreate: true }, { type: 'object' }]);
      if (path === '/api/v1/meta/_drafts') {
        const drafts =
          pkg === PAIR
            ? [...srv.pairDrafts.keys()].map((key) => {
                const [type, name] = key.split('/') as [string, string];
                return { type, name, packageId: PAIR };
              })
            : [];
        return json({ drafts });
      }
      const list = /^\/api\/v1\/meta\/([^/]+)$/.exec(path);
      if (list && method === 'GET') {
        const type = decodeURIComponent(list[1]!);
        return json(pkg ? (LISTS[pkg]?.[type] ?? []) : [...(LISTS[BASE]![type] ?? []), ...(LISTS[PAIR]![type] ?? [])]);
      }
      const layers = /^\/api\/v1\/meta\/([^/]+)\/([^/]+)\/layers$/.exec(path);
      if (layers) {
        const doc = held(pkg, decodeURIComponent(layers[1]!), decodeURIComponent(layers[2]!)) ?? null;
        return json({ code: doc, overlay: null, overlayScope: null, effective: doc });
      }
      const one = /^\/api\/v1\/meta\/([^/]+)\/([^/]+)$/.exec(path);
      if (one) {
        const [type, name] = [decodeURIComponent(one[1]!), decodeURIComponent(one[2]!)];
        if (method === 'PUT') {
          const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
          srv.saves.push({ path, search: url.search, body });
          if (pkg !== PAIR) return json({ success: false, error: { message: 'read-only' } }, 403);
          srv.pairDrafts.set(`${type}/${name}`, body);
          return json({ success: true, version: `v${srv.saves.length}`, state: 'draft' });
        }
        const draft = pkg === PAIR ? srv.pairDrafts.get(`${type}/${name}`) : undefined;
        if (draft) return json({ type, name, item: draft, version: 'v1' });
        if (type === 'object') {
          const obj = held(pkg, type, name);
          return obj ? json({ type, name, item: obj }) : json({}, 404);
        }
        return json({}, 404);
      }
      return json([]);
    }) as unknown as typeof fetch,
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

/** Where the router stands. */
function LocationProbe() {
  const location = useLocation();
  return <output data-testid="location">{`${location.pathname}${location.search}`}</output>;
}

function renderAt(address: string) {
  return render(
    <MemoryRouter initialEntries={[address]}>
      <Routes>
        <Route path="/studio/:packageId/metadata/*" element={<StudioDesignSurface area="metadata" />} />
        <Route path="/studio/:packageId/:tab" element={<StudioPillarRedirect><StudioDesignSurface /></StudioPillarRedirect>} />
      </Routes>
      <LocationProbe />
    </MemoryRouter>,
  );
}

/** A set at its metadata address: the copy and a set created there at the pair's, the base's own at the base's. */
function renderAccess(set: string) {
  const pkg = set === BASE_SET.name ? BASE : PAIR;
  return renderAt(`/studio/${pkg}/metadata/permission/${set}?package=${pkg}`);
}

/** The retired pillar's address of `set`, on the base, with `extra` beside its `?surface=`. */
const renderPillarAddress = (set: string, extra = '') =>
  renderAt(`/studio/${BASE}/access?surface=${encodeURIComponent(`permission:${set}`)}${extra}`);

const location = () => screen.getByTestId('location').textContent;
const at = (pkg: string, set: string, extra = '') => `/studio/${pkg}/access-sets?${extra}set=${set}`;
const rows = () => screen.getAllByTestId('permission-set-object-row');
const rowOf = (object: string) => rows().find((row) => row.getAttribute('data-object') === object)!;

async function setOpen(name: string): Promise<void> {
  await waitFor(() => expect(screen.getByTestId('studio-access-set-page')).toHaveAttribute('data-set', name), { timeout: 8000 });
  await waitFor(() => expect(screen.getByTestId('studio-access-set-body')).not.toHaveAttribute('aria-busy', 'true'));
}

/** Untick 「Create」 on `sc_note`, save, and hand back the one write it made. */
async function saveAnEdit() {
  fireEvent.click(within(rowOf('sc_note')).getByTestId('permission-set-flag-allowCreate'));
  fireEvent.click(await screen.findByTestId('studio-access-set-save'));
  await waitFor(() => expect(srv.saves).toHaveLength(1), { timeout: 8000 });
  return srv.saves[0]!;
}

describe('a "New similar" copy in the pair shows the grants it holds on the base’s objects (objectstack#29674)', () => {
  it('lists each of the base’s eight objects with its grant', async () => {
    renderAccess(COPY);
    await setOpen(COPY);
    expect(rows().map((row) => row.getAttribute('data-object')).sort()).toEqual(BASE_OBJECTS.map((o) => o.name));
    for (const o of BASE_OBJECTS) {
      expect(within(rowOf(o.name)).getByTestId('permission-set-flag-allowRead')).toBeChecked();
    }
  });

  it('an edit to a base object’s grant saves the copy’s draft at the pair, keeping every grant; nothing is written to the base', async () => {
    renderAccess(COPY);
    await setOpen(COPY);
    const saved = await saveAnEdit();
    expect(saved.path).toBe(`/api/v1/meta/permission/${COPY}`);
    const query = new URLSearchParams(saved.search);
    expect(query.get('package')).toBe(PAIR);
    expect(query.get('mode')).toBe('draft');
    expect(Object.keys(saved.body.objects as object).sort()).toEqual(Object.keys(GRANTS));
    expect((saved.body.objects as typeof GRANTS).sc_task).toStrictEqual(GRANTS.sc_task);
    expect((saved.body.objects as Record<string, { allowCreate?: boolean }>).sc_note!.allowCreate).not.toBe(true);
    expect(saved.body.fields).toStrictEqual(FIELDS);
    expect(srv.saves).toHaveLength(1);
    expect(srv.publishes).toEqual([]);
  });
});

describe('the pair’s own Access lists (objectstack#45242)', () => {
  it('the copy’s page goes back to the pair’s list, which holds the copy', async () => {
    renderAccess(COPY);
    await setOpen(COPY);
    fireEvent.click(screen.getByTestId('studio-access-set-crumb'));
    await waitFor(() => expect(screen.getByTestId('studio-access-set-row')).toHaveAttribute('data-set', COPY), { timeout: 8000 });
    expect(location()).toBe(`/studio/${PAIR}/access-sets`);
  });

  it('CONTROL: any other section of the pair lands on the base', async () => {
    renderAt(`/studio/${PAIR}/owd`);
    await waitFor(() => expect(location()).toBe(`/studio/${BASE}/owd`), { timeout: 8000 });
  });
});

describe('CONTROL: the base’s own set (objectstack#29674)', () => {
  it('lists the base’s objects, and takes no edit', async () => {
    renderAccess(BASE_SET.name);
    await setOpen(BASE_SET.name);
    expect(rows()).toHaveLength(8);
    await waitFor(() => expect(screen.getByTestId('studio-access-read-only')).toBeInTheDocument());
    expect(screen.queryByTestId('studio-access-set-edit')).toBeNull();
  });
});

/**
 * objectstack#36905 — the retired pillar's address of a set. On a read-only
 * base it listed the sets the pair adds and opened them at the pair, writable,
 * while the address named the base; the redirect sends such a set to the
 * pair's address, not to the base's stack, which does not hold it.
 */
describe('the retired pillar’s address of a set the pair adds opens it at the pair (objectstack#36905)', () => {
  it('`/studio/<base>/access?surface=permission:<copy>` lands on the pair’s address, and the copy opens writable there', async () => {
    renderPillarAddress(COPY);
    await waitFor(() => expect(location()).toBe(at(PAIR, COPY)), { timeout: 8000 });
    await setOpen(COPY);
    const saved = await saveAnEdit();
    expect(new URLSearchParams(saved.search).get('package')).toBe(PAIR);
  });

  it('a set created in the pair, still a draft, lands on the pair’s address too', async () => {
    const CREATED = 'pair_auditor';
    srv.pairDrafts.set(`permission/${CREATED}`, { name: CREATED, label: 'Pair auditor', objects: {}, fields: {} });
    renderPillarAddress(CREATED);
    await waitFor(() => expect(location()).toBe(at(PAIR, CREATED)), { timeout: 8000 });
  });

  it('the address’s other parameters ride along through the surface', async () => {
    // A parameter no Studio page consumes (`?changes=review` is, by the surface: it opens the drawer).
    renderPillarAddress(COPY, '&ref=bookmark');
    await waitFor(() => expect(location()).toBe(at(PAIR, COPY, 'ref=bookmark&')), { timeout: 8000 });
    await setOpen(COPY);
  });

  it('CONTROL: the base’s own set’s old address stays on the base', async () => {
    renderPillarAddress(BASE_SET.name);
    await waitFor(() => expect(location()).toBe(at(BASE, BASE_SET.name)), { timeout: 8000 });
    await setOpen(BASE_SET.name);
  });
});
