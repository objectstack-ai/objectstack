// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#43261 — when Studio's Access pages ask the full package list.
 *
 * Whether a read-only package is defined in this deployment's code is the
 * row's `source`, which only `GET /api/v1/packages` serves, every manifest
 * whole beside it. A writable package's pages have no use for it, so they send
 * nothing; a read-only package's still name the reason, and until the list has
 * answered they offer no write and state no reason.
 *
 * The real reader over a stubbed `fetch`.
 */

// The source under test loads this on demand; loaded here, no test clock pays for it.
import '@objectstack/formula/eval-permissions';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, renderHook, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
// First loads of the source's dynamic imports, paid here at collection (`check:test-source-alias`).
import '@object-ui/plugin-editor';
import '@objectstack/formula';
import '@objectstack/formula/formula-return';
import '@objectstack/lint';
import '@objectstack/metadata-core';
import '@objectstack/spec/kernel';
import '@testing-library/jest-dom/vitest';

vi.mock('../../../hooks/useCanAuthorMetadata', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useCanAuthorMetadata: () => true,
}));
const tenancy = vi.hoisted(() => ({ posture: 'single' as 'single' | 'isolated' }));
vi.mock('../../../hooks/useTenancyPosture', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useTenancyPosture: () => tenancy.posture,
}));
const session = vi.hoisted(() => ({ isPlatformAdmin: false }));
vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAuth: () => ({ user: session }),
}));

const packageItems = vi.hoisted(() => ({
  loading: false,
  error: null,
  positionsError: null,
  sets: [],
  positions: [],
  capabilities: [],
  declaredCapabilities: [],
  refresh: async () => {},
}));
vi.mock('./useStudioAccessSets', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useStudioAccessSets: () => packageItems,
}));

import { StudioAccessPositionsSection } from './StudioAccessPositionsSection';
import { StudioAccessSetsSection, useStudioAccessReadOnly } from './StudioAccessSetsSection';

const CODE = 'com.example.crm';
const MARKET = 'app.acme.hr';

let requested: string[] = [];
/** Holds the full list's answer until the case releases it; an answered gate by default. */
let gate: Promise<void> = Promise.resolve();
let status = 200;

function holdTheList(): () => void {
  let release!: () => void;
  gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  return release;
}

beforeEach(() => {
  tenancy.posture = 'single';
  session.isPlatformAdmin = false;
  requested = [];
  gate = Promise.resolve();
  status = 200;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: unknown) => {
      requested.push(String(input));
      await gate;
      return new Response(
        JSON.stringify({
          success: true,
          data: {
            packages: [
              { manifest: { id: CODE, name: 'CRM' }, writable: false, source: 'code' },
              { manifest: { id: MARKET, name: 'HR' }, writable: false, source: 'marketplace' },
            ],
          },
        }),
        { status },
      );
    }),
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('useStudioAccessReadOnly — the full package list is asked on a read-only package only', () => {
  it('a writable package sends no request', async () => {
    const { result } = renderHook(() => useStudioAccessReadOnly(CODE, false));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(result.current).toBeNull();
    expect(requested).toEqual([]);
  });

  it('a read-only package is told apart by the row\'s source', async () => {
    const code = renderHook(() => useStudioAccessReadOnly(CODE, true));
    await waitFor(() => expect(code.result.current).toBe('code'));
    expect(requested).toEqual(['/api/v1/packages']);

    const market = renderHook(() => useStudioAccessReadOnly(MARKET, true));
    await waitFor(() => expect(requested).toHaveLength(2));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(market.result.current).toBe('installed');
  });

  it('turned writable, it stops reporting a reason and asks nothing more', async () => {
    const { result, rerender } = renderHook(({ readOnly }) => useStudioAccessReadOnly(CODE, readOnly), {
      initialProps: { readOnly: true },
    });
    await waitFor(() => expect(result.current).toBe('code'));
    rerender({ readOnly: false });
    expect(result.current).toBeNull();
    expect(requested).toEqual(['/api/v1/packages']);
  });
});

describe('a read-only package while the full list is still on the wire', () => {
  it('is read-only with no reason, then gets the reason the list names', async () => {
    const release = holdTheList();
    const { result } = renderHook(() => useStudioAccessReadOnly(CODE, true));
    await waitFor(() => expect(requested).toEqual(['/api/v1/packages']));
    expect(result.current).toBe('unread');
    await act(async () => release());
    await waitFor(() => expect(result.current).toBe('code'));
  });

  it('never carries one package\'s reason to the next', async () => {
    const { result, rerender } = renderHook(({ id }) => useStudioAccessReadOnly(id, true), {
      initialProps: { id: CODE },
    });
    await waitFor(() => expect(result.current).toBe('code'));
    const release = holdTheList();
    rerender({ id: MARKET });
    expect(result.current).toBe('unread');
    await act(async () => release());
    await waitFor(() => expect(result.current).toBe('installed'));
  });

  it('a list that cannot be read leaves the general read-only reason', async () => {
    status = 500;
    const { result } = renderHook(() => useStudioAccessReadOnly(CODE, true));
    await waitFor(() => expect(result.current).toBe('installed'));
  });

  it.each([
    ['permission sets', StudioAccessSetsSection, 'studio-access-sets', 'studio-access-set-new'],
    ['positions', StudioAccessPositionsSection, 'studio-access-positions', 'studio-access-position-new'],
  ])('the %s page draws no line and no New button, then the line for code', async (_page, Section, pageId, newId) => {
    const release = holdTheList();
    const page = (readOnly: boolean) => (
      <MemoryRouter>
        <Section packageId={CODE} packageName="CRM" namespace="crm" readOnly={readOnly} />
      </MemoryRouter>
    );
    const { rerender } = render(page(true));
    await waitFor(() => expect(requested).toEqual(['/api/v1/packages']));
    expect(screen.getByTestId(pageId)).toBeInTheDocument();
    expect(screen.queryByTestId('studio-access-read-only')).toBeNull();
    expect(screen.queryByTestId(newId)).toBeNull();

    await act(async () => release());
    expect(await screen.findByTestId('studio-access-read-only')).toHaveAttribute('data-reason', 'code');
    expect(screen.queryByTestId(newId)).toBeNull();

    // The control: the same button is there once the package is writable.
    rerender(page(false));
    expect(screen.getByTestId(newId)).toBeInTheDocument();
  });
});

/** objectstack#45242 — behind an organization wall the server takes these writes from the platform operator alone. */
describe('a writable package behind an organization wall', () => {
  it.each(['isolated'] as const)('is read-only under `%s`, but for the platform operator', (posture) => {
    tenancy.posture = posture;
    const { result, rerender } = renderHook(() => useStudioAccessReadOnly(CODE, false));
    expect(result.current).toBe('walled');
    session.isPlatformAdmin = true;
    rerender();
    expect(result.current).toBeNull();
  });

  it.each([
    ['permission sets', StudioAccessSetsSection, 'studio-access-set-new'],
    ['positions', StudioAccessPositionsSection, 'studio-access-position-new'],
  ])('the %s page offers no New button and says why', (_page, Section, newId) => {
    tenancy.posture = 'isolated';
    render(
      <MemoryRouter>
        <Section packageId={CODE} packageName="CRM" namespace="crm" readOnly={false} />
      </MemoryRouter>,
    );
    expect(screen.getByTestId('studio-access-read-only')).toHaveAttribute('data-reason', 'walled');
    expect(screen.getByTestId('studio-access-read-only')).toHaveTextContent(/platform operator/);
    expect(screen.queryByTestId(newId)).toBeNull();
  });
});
