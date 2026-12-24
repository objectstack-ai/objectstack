// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#44285 — Studio says that the system is still starting. It mounts
 * outside `ConsoleLayout`, so its frame draws the console's `ConnectionBanner`
 * itself, at the top of the content column.
 *
 * The REAL surface, the REAL console metadata client and a REAL
 * `ObjectStackAdapter`: the reads that wait here are Studio's own. The network
 * is a fake `fetch`; the panels the surface does not need are stubbed as in the
 * sibling surface pins.
 */

import '@testing-library/jest-dom/vitest';
// The surface's reach loads these lazily; pay that load during collection (`check:test-source-alias`).
import '@objectstack/lint';
import '../../specApiSchemas';
import '../metadata-admin/index';
import '@object-ui/plugin-detail';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import '@objectstack/formula/formula-return';
import '@objectstack/metadata-core';
import '@objectstack/formula/eval-permissions';
import { toast } from 'sonner';
import { ObjectStackAdapter } from '@object-ui/data-objectstack';

const PACKAGE_ID = 'app.wake';

vi.mock('sonner', () => ({
  toast: { error: vi.fn(), success: vi.fn(), info: vi.fn(), warning: vi.fn(), dismiss: vi.fn() },
  Toaster: () => null,
}));

const current = vi.hoisted(() => ({ adapter: null as unknown }));
vi.mock('@object-ui/react', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAdapter: () => current.adapter,
}));
vi.mock('../../components/SuggestedBindingsPanel', () => ({ SuggestedBindingsPanel: () => null }));
vi.mock('../metadata-admin/AccessExplainPanel', () => ({ AccessExplainPanel: () => null }));
vi.mock('../../preview/DraftChangesPanel', () => ({ DraftChangesPanel: () => null }));

import { sendMetadataThrough } from '../metadata-admin/metadataClientFactory';
import { ROUTE_SLOW_LOAD_MS } from '../../skeletons/RouteSlowLoadLine';
import { StudioDesignSurface } from './StudioDesignSurface';

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

const NO_CUSTOMIZATIONS = {
  packageId: PACKAGE_ID, overrides: [], extensions: [], arrangements: [], switchedOff: [], contributions: [],
  counts: { overrides: 0, extensions: 0, arrangements: 0, switchedOff: 0, contributions: 0 },
};

let systemUp = true;
/** objectstack#44401: the package list, its summary and the customizations sleep too. */
let packagesSleep = false;
let metaReads = 0;
let undo = () => {};
let seq = 0;

const realInnerWidth = window.innerWidth;
function setViewportWidth(px: number) {
  Object.defineProperty(window, 'innerWidth', { value: px, configurable: true, writable: true });
}

beforeEach(async () => {
  systemUp = true;
  packagesSleep = false;
  metaReads = 0;
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: false, media: query, onchange: null, addEventListener: () => {}, removeEventListener: () => {},
    addListener: () => {}, removeListener: () => {}, dispatchEvent: () => false,
  }));
  // The one server: everything sleeps with the system, the package reads only where a case says so.
  const serve = async (input: RequestInfo | URL) => {
    const path = new URL(String(input), 'http://console.test').pathname;
    if (path.startsWith('/api/v1/packages') && (systemUp || !packagesSleep)) {
      if (path.endsWith('/customizations')) return json({ success: true, data: NO_CUSTOMIZATIONS });
      return json({ success: true, data: { packages: [{ manifest: { id: PACKAGE_ID, name: 'Wake' }, writable: true }] } });
    }
    if (path.startsWith('/api/v1/meta')) metaReads += 1;
    if (!systemUp) {
      return json({ error: 'starting', code: 'SERVICE_UNAVAILABLE', retryable: true, retryAfterSeconds: 5 }, 503);
    }
    return path === '/api/v1/meta' ? json({ types: [], entries: [] }) : json({ items: [], drafts: [] });
  };
  vi.stubGlobal('fetch', vi.fn(serve));
  seq += 1;
  const adapter = new ObjectStackAdapter({ baseUrl: `http://studio-44285-${seq}.test`, fetch: serve });
  await adapter.connect();
  current.adapter = adapter;
  undo = sendMetadataThrough(adapter);
  vi.useFakeTimers();
});

afterEach(() => {
  cleanup();
  undo();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  setViewportWidth(realInnerWidth);
  vi.mocked(toast.error).mockClear();
});

const notice = () => screen.queryByTestId('console-connection-banner');
const pass = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));

function renderStudio(width: number, address = `/studio/${PACKAGE_ID}/overview`) {
  setViewportWidth(width);
  return render(
    <MemoryRouter initialEntries={[address]}>
      <Routes>
        <Route path="/studio/:packageId/metadata/*" element={<StudioDesignSurface area="metadata" />} />
        <Route path="/studio/:packageId/:tab" element={<StudioDesignSurface />} />
      </Routes>
    </MemoryRouter>,
  );
}

describe.each([1440, 390])('Studio over a starting system at %i px (objectstack#44285)', (width) => {
  it('waits, says so after the threshold, then offers Retry, which reads again', async () => {
    systemUp = false;
    renderStudio(width);
    await pass(ROUTE_SLOW_LOAD_MS - 1);
    expect(notice()).toBeNull();
    await pass(1_000);
    expect(notice()).toHaveTextContent(/Waking up your system/);
    // In the content column, above the row that holds the menu and the page.
    expect(notice()!.parentElement).toBe(screen.getByTestId('studio-pillars-host').parentElement!.parentElement);
    expect(notice()!.compareDocumentPosition(screen.getByTestId('studio-pillars-host'))).toBe(Node.DOCUMENT_POSITION_FOLLOWING);

    await pass(60_000);
    expect(notice()).toHaveTextContent('The system cannot be reached right now');

    systemUp = true;
    const before = metaReads;
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    await pass(1_000);
    expect(notice()).toBeNull();
    expect(metaReads).toBeGreaterThan(before);
  });

  it('draws nothing while the system is up', async () => {
    renderStudio(width);
    await pass(ROUTE_SLOW_LOAD_MS * 2);
    expect(screen.getByTestId('studio-pillars-host')).toBeInTheDocument();
    expect(notice()).toBeNull();
  });
});

it('the "All metadata" area draws it too: every page of the builder is in this frame', async () => {
  systemUp = false;
  renderStudio(1440, `/studio/${PACKAGE_ID}/metadata/dashboard`);
  await pass(ROUTE_SLOW_LOAD_MS + 1_000);
  expect(notice()).toHaveTextContent(/Waking up your system/);
});

describe('Studio while the package reads sleep too (objectstack#44401)', () => {
  it.each([
    // The area opens its page once the package list has answered or failed, so the page's own wait follows it.
    ['a list', 'metadata/dashboard', 'metadata-customizations-failed', 75_000],
    ['the overview', 'overview', 'studio-overview-load-failed', 15_000],
  ])('%s: the waking line alone during the wait, its own line after it, and Retry clears that', async (_page, at, line, rest) => {
    systemUp = false;
    packagesSleep = true;
    renderStudio(1440, `/studio/${PACKAGE_ID}/${at}`);
    for (let waited = 0; waited < 45_000; waited += 5_000) {
      await pass(5_000);
      expect(screen.queryByTestId(line)).toBeNull();
      expect(document.body).not.toHaveTextContent(/HTTP \d|503/);
    }
    expect(notice()).toHaveTextContent(/Waking up your system/);
    expect(toast.error).not.toHaveBeenCalled();

    for (let waited = 0; waited < rest; waited += 5_000) await pass(5_000);
    expect(screen.getByTestId(line)).toBeInTheDocument();

    systemUp = true;
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    await pass(1_000);
    expect(notice()).toBeNull();
    expect(screen.queryByTestId(line)).toBeNull();
  });
});
