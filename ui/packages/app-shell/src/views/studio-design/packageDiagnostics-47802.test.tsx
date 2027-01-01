// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#47802 — a package's numbers on the Studio menu, the All types
 * tiles and the Issues page are one reading: its own items plus the items its
 * `.custom` pair adds.
 *
 *  1. the menu's hook, a tile and the Issues header say the same number;
 *  2. a package with no pair, and the pair that adds nothing, count their own;
 *  3. a package that only extends counts nothing and lists no object type;
 *  4. the pair's findings are on the base's Issues page, an override's once;
 *     Each opens in the package that holds it, as its row in the list does;
 *  5. the Issues page says nothing of the package before the pair is read, and
 *     never "all clear" when it could not be;
 *  6. All types draws no number before both sweeps have answered;
 *  7. CONTROL: with no package every number is the server's, unchanged.
 */

import '@testing-library/jest-dom/vitest';
// Reached on demand by the source under test; the first load is paid here (`pnpm check:test-source-alias`).
import '@objectstack/spec/kernel';
import type * as React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const PKG = 'com.acme.crm';
const PAIR = `${PKG}.custom`;
const EXTENDER = 'com.acme.extender';

const doubles = vi.hoisted(() => {
  const finding = (name: string) => ({ type: 'object', name, diagnostics: { valid: false, errors: [{ path: 'name', message: `bad ${name}` }] } });
  /** As the server answers: `count` is the package's own items, `scannedItems` also the ones it extends or overrides. */
  const sweeps: Record<string, { scannedItems: number; stats: Record<string, unknown>; entries: unknown[] }> = {
    'com.acme.crm': {
      scannedItems: 29,
      stats: {
        object: { count: 24, locked: 24, packages: ['com.acme.crm', 'com.objectstack.plugin-auth'] },
        dashboard: { count: 3, locked: 3, packages: ['com.acme.crm'] },
      },
      entries: [finding('crm_account')],
    },
    'com.acme.crm.custom': {
      scannedItems: 3,
      stats: {
        object: { count: 1, locked: 0, packages: ['com.acme.crm', 'com.acme.crm.custom'] },
        dashboard: { count: 1, locked: 0, packages: ['com.acme.crm.custom'] },
      },
      entries: [finding('crm_account'), finding('crm_visit')],
    },
    'com.acme.extender': {
      scannedItems: 2,
      stats: { object: { count: 0, locked: 0, packages: ['com.objectstack.plugin-auth'] } },
      entries: [],
    },
    '*': { scannedItems: 700, stats: { object: { count: 120, locked: 0, packages: ['com.acme.crm'] } }, entries: [] },
  };
  const server = { pairs: [] as string[], pairGate: null as Promise<void> | null, pairFails: false, pairAsked: 0 };
  const client = {
    diagnostics: async ({ packageId }: { packageId?: string }) => {
      if (packageId?.endsWith('.custom')) {
        server.pairAsked += 1;
        if (server.pairGate) await server.pairGate;
        if (server.pairFails) throw new Error('store down');
      }
      const s = sweeps[packageId ?? '*'];
      return { ...s, total: s.entries.length, scannedTypes: 2 };
    },
  };
  return { client, server };
});

vi.mock('../metadata-admin/useMetadata', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useMetadataClient: () => doubles.client,
  useMetadataTypes: () => ({
    loading: false,
    error: null,
    entries: [
      { type: 'object', label: 'Object', domain: 'data' },
      { type: 'dashboard', label: 'Dashboard', domain: 'ui' },
    ],
  }),
}));

import { useGlobalDiagnostics } from '../metadata-admin/useMetadata';
import { MetadataDiagnosticsPage } from '../metadata-admin/DiagnosticsPage';
import { MetadataDirectoryPage } from '../metadata-admin/DirectoryPage';
import { MetadataAreaHostContext, type MetadataAreaHost } from '../metadata-admin/metadataAreaHost';
import type { MetadataClient } from '@object-ui/data-objectstack';
import { usePackageDiagnostics } from './packageDiagnostics';
import { useStudioMenuTypes } from './studioMenuData';

beforeEach(() => {
  doubles.server.pairs = [PAIR];
  doubles.server.pairGate = null;
  doubles.server.pairFails = false;
  doubles.server.pairAsked = 0;
  vi.stubGlobal(
    'fetch',
    vi.fn(async () =>
      new Response(
        JSON.stringify({ data: [PKG, EXTENDER, ...doubles.server.pairs].map((id) => ({ manifest: { id, name: id }, writable: id.endsWith('.custom') })) }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    ),
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const client = doubles.client as unknown as MetadataClient;
const show = (v: unknown) => JSON.stringify(v);

function Menu({ packageId }: { packageId: string }) {
  const { counts, types, settled } = useStudioMenuTypes(packageId);
  return <output data-testid="menu">{settled ? show({ ...counts, types: types.map((t) => t.type) }) : 'reading'}</output>;
}
function Tiles({ packageId }: { packageId: string | null }) {
  const d = usePackageDiagnostics(client, 'warning', packageId);
  return <output data-testid="tiles">{d.loading || d.pairLoading ? 'reading' : show({ counts: d.countsByType, locked: d.lockedByType })}</output>;
}
const inArea = (packageId: string | null, page: React.ReactNode) => (
  <MemoryRouter>
    <MetadataAreaHostContext.Provider value={{ packageId, readOnly: true, basePath: `/studio/${packageId ?? '~all'}/metadata` } satisfies MetadataAreaHost}>
      {page}
    </MetadataAreaHostContext.Provider>
  </MemoryRouter>
);
const issues = (packageId: string | null) => inArea(packageId, <MetadataDiagnosticsPage />);
const read = (id: string) => screen.getByTestId(id).textContent ?? '';
const badge = () => screen.queryByTestId('diagnostics-summary-badge')?.textContent ?? '';

describe('one number for a package (objectstack#47802)', () => {
  it('the menu, the tiles and the Issues header count the base\'s own items and the pair\'s', async () => {
    render(<><Menu packageId={PKG} /><Tiles packageId={PKG} />{issues(PKG)}</>);
    await waitFor(() => expect(read('menu')).toContain('"object":25'));
    expect(JSON.parse(read('menu'))).toMatchObject({ object: 25, dashboard: 4 });
    await waitFor(() => expect(read('tiles')).toBe(show({ counts: { object: 25, dashboard: 4 }, locked: { object: 24, dashboard: 3 } })));
    await waitFor(() => expect(badge()).toContain('29'));
  });

  it('a package with no pair counts its own items', async () => {
    doubles.server.pairs = [];
    render(<><Menu packageId={PKG} /><Tiles packageId={PKG} />{issues(PKG)}</>);
    await waitFor(() => expect(read('tiles')).toContain('"object":24'));
    expect(JSON.parse(read('menu'))).toMatchObject({ object: 24, dashboard: 3 });
    await waitFor(() => expect(badge()).toContain('27'));
    expect(badge()).not.toContain('29');
  });

  it('a package that only extends counts nothing', async () => {
    render(<><Menu packageId={EXTENDER} /><Tiles packageId={EXTENDER} />{issues(EXTENDER)}</>);
    await waitFor(() => expect(read('tiles')).toBe(show({ counts: { object: 0 }, locked: {} })));
    expect(JSON.parse(read('menu')).object).toBe(0);
    await waitFor(() => expect(badge()).toMatch(/\b0\b.*\b0\b/));
  });
});

describe('the Issues page of a base with a pair', () => {
  it("names the pair's findings, and an override's once", async () => {
    render(issues(PKG));
    await waitFor(() => expect(screen.getByText('crm_visit')).toBeInTheDocument());
    expect(screen.getAllByText('crm_account')).toHaveLength(1);
  });

  it("opens the pair's item in the pair, and the base's in the base's area, an override included", async () => {
    render(issues(PKG));
    const added = await screen.findByRole('link', { name: 'crm_visit' });
    expect(added.getAttribute('href')).toMatch(new RegExp(`/object/crm_visit\\?package=${PAIR.replaceAll('.', '\\.')}$`));
    expect(screen.getByRole('link', { name: 'crm_account' }).getAttribute('href')).toMatch(/\/object\/crm_account$/);
  });

  it('says nothing of the package before the pair is read', async () => {
    let open = () => {};
    doubles.server.pairGate = new Promise<void>((resolve) => { open = resolve; });
    render(issues(PKG));
    await waitFor(() => expect(doubles.server.pairAsked).toBe(1));
    expect(badge()).toBe('');
    await act(async () => open());
    await waitFor(() => expect(badge()).not.toBe(''));
  });

  it('a pair that cannot be read is a load failure, never a verdict', async () => {
    doubles.server.pairFails = true;
    render(issues(PKG));
    await waitFor(() => expect(screen.getByText(/store down/)).toBeInTheDocument());
    expect(badge()).toBe('');
  });
});

describe('All types of a base with a pair', () => {
  it('draws no tile before both sweeps have answered, then the whole number', async () => {
    let open = () => {};
    doubles.server.pairGate = new Promise<void>((resolve) => { open = resolve; });
    render(inArea(PKG, <MetadataDirectoryPage />));
    await waitFor(() => expect(doubles.server.pairAsked).toBe(1));
    // The base's own answer has landed: the page waits for the pair's alone.
    await act(async () => {});
    expect(screen.queryByTestId('directory-tile-object')).toBeNull();
    await act(async () => open());
    await waitFor(() => expect(screen.getByTestId('directory-tile-object')).toHaveTextContent('25'));
  });
});

describe('CONTROL: no package', () => {
  it("every number is the server's whole sweep", async () => {
    function Whole() {
      const a = usePackageDiagnostics(client, 'warning', null);
      const b = useGlobalDiagnostics(client, 'warning');
      return <output data-testid="whole">{a.loading || b.loading ? 'reading' : show([a.countsByType, b.countsByType, a.pairLoading])}</output>;
    }
    render(<><Whole />{issues(null)}</>);
    await waitFor(() => expect(read('whole')).toBe(show([{ object: 120 }, { object: 120 }, false])));
    await waitFor(() => expect(badge()).toContain('700'));
  });
});
