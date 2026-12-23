// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack-ai/objectstack#41230 — the Studio list's New for a Studio
 * reader: a principal Studio's entry gate let in holding `studio.access`
 * without `manage_metadata`. On a WRITABLE package the metadata door refuses
 * that reader's create, so the list offers no New, in its header or in its
 * empty state; the holder is the control.
 *
 * The REAL `useCanAuthorMetadata` answers here, from the set the entry gate
 * loaded (`StudioEntryPermissionsProvider`), with no session permission
 * provider around it, as the console draws `/studio/*`.
 *
 * objectstack#43141 — the same New where the plan has no customer agents: the
 * agent list draws the upgrade entry in its place.
 */

// Paid at collection, not inside a case's clock (check:test-source-alias).
import '@objectstack/formula';
import '@objectstack/formula/eval-permissions';
import '@objectstack/formula/formula-return';
import '@objectstack/lint';
// The reach also holds a lazy `@objectstack/metadata-core` load (a tool binding's
// fields); it is paid at collection as well (`check:test-source-alias`).
import '@objectstack/metadata-core';
import '@testing-library/jest-dom/vitest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import '@objectstack/spec/identity';
import { MetadataAreaHostContext, type MetadataAreaHost } from './metadataAreaHost';
import { StudioEntryPermissionsProvider } from '../studio-design/studioEntryPermissions';

const PKG = 'com.acme.fieldservice';
/** Types whose list is empty, for the empty state's New. */
const EMPTY_TYPES = new Set<string>();
const CLIENT = {
  list: async (type: string) => {
    if (type === 'package') return [{ manifest: { id: PKG, name: 'Field Service', scope: 'installed' } }];
    if (EMPTY_TYPES.has(type)) return [];
    return [{ name: `fs_${type}_one`, label: `One ${type}`, _packageId: PKG }];
  },
};
const entry = (type: string, domain: string) => ({ type, label: type, domain, allowEnvironmentOverlay: false, allowRuntimeCreate: true });
const ENTRIES = [entry('flow', 'automation'), entry('object', 'data'), entry('agent', 'ai')];
const localeFixture = vi.hoisted(() => ({ current: 'en-US' }));

vi.mock('./useMetadata', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useMetadataClient: () => CLIENT,
  useMetadataTypes: () => ({ loading: false, error: null, entries: ENTRIES }),
}));
vi.mock('./i18n', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useMetadataLocale: () => localeFixture.current,
}));

import { MetadataResourceListPage } from './ResourceListPage';
import { registerDefaultMetadataSchemas } from './default-schemas';
import { t, tFormat, translateMetadataType } from './i18n';
import { initRuntimeConfig, resetRuntimeConfigForTesting } from '../../runtime-config';
import { loadStudioCatalogue } from '@object-ui/i18n/namespaces/studio';

await loadStudioCatalogue('zh');

registerDefaultMetadataSchemas();

const fetchMock = vi.fn(async (url: string) => {
  const json = (status: number, body: unknown) =>
    new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
  const u = String(url);
  if (u === '/api/v1/packages/summary') {
    return json(200, { success: true, data: { packages: [{ manifest: { id: PKG, name: 'Field Service', scope: 'installed' }, writable: true }] } });
  }
  if (u.startsWith('/api/v1/data/sys_metadata_activation')) {
    return json(200, { object: 'sys_metadata_activation', records: [], hasMore: false });
  }
  return json(404, { success: false });
});

beforeEach(() => {
  fetchMock.mockClear();
  vi.stubGlobal('fetch', fetchMock);
  EMPTY_TYPES.clear();
  localeFixture.current = 'en-US';
});
afterEach(() => {
  cleanup();
  resetRuntimeConfigForTesting();
  vi.unstubAllGlobals();
});

const WRITABLE: MetadataAreaHost = { packageId: PKG, readOnly: false, basePath: `/studio/${PKG}/metadata` };
const READER = ['studio.access'] as const;
const HOLDER = ['studio.access', 'manage_metadata'] as const;

function mount(type: string, entrySet: readonly string[]) {
  const base = WRITABLE.basePath;
  return render(
    <StudioEntryPermissionsProvider value={entrySet}>
      <MetadataAreaHostContext.Provider value={WRITABLE}>
        <MemoryRouter initialEntries={[`${base}/${type}?package=${PKG}`]}>
          <Routes>
            <Route path={`${base}/${type}`} element={<MetadataResourceListPage type={type} />} />
            <Route path="*" element={null} />
          </Routes>
        </MemoryRouter>
      </MetadataAreaHostContext.Provider>
    </StudioEntryPermissionsProvider>,
  );
}

const createButtons = () => screen.queryAllByTestId('metadata-list-create');
/** Every New the list draws, the header's and the empty state's, by its name. */
const newControls = (type: string) =>
  screen.queryAllByRole('button', {
    name: tFormat('engine.list.createNamed', 'en-US', { type: translateMetadataType(type, 'en-US', type) }),
  });
/** The empty state, once the list has answered with no item. */
const emptyState = (type: string) =>
  screen.findByText(tFormat('engine.list.emptyType', 'en-US', { type: translateMetadataType(type, 'en-US', type) }), undefined, {
    timeout: 8000,
  });

describe("the Studio list's New for a Studio reader who may not author (objectstack#41230)", () => {
  it.each(['flow', 'object'])('a writable package\'s %s list: the reader is offered no New', async (type) => {
    mount(type, READER);
    await screen.findByTestId(`metadata-row-fs_${type}_one`, undefined, { timeout: 8000 });
    expect(createButtons()).toHaveLength(0);
    expect(newControls(type)).toHaveLength(0);
  });

  it('an empty flow list: the reader is offered no New in the empty state either', async () => {
    EMPTY_TYPES.add('flow');
    mount('flow', READER);
    await emptyState('flow');
    expect(newControls('flow')).toHaveLength(0);
  });

  it('CONTROL — the holder: New is offered and opens the flow starting points', async () => {
    mount('flow', HOLDER);
    await screen.findByTestId('metadata-row-fs_flow_one', undefined, { timeout: 8000 });
    const [button] = createButtons();
    expect(button).toBeDefined();
    fireEvent.click(button!);
    expect(await screen.findByTestId('create-flow-preset-manual')).toBeInTheDocument();
  });

  it('CONTROL — the holder\'s empty flow list offers New', async () => {
    EMPTY_TYPES.add('flow');
    mount('flow', HOLDER);
    await emptyState('flow');
    // The header's New and the empty state's.
    expect(newControls('flow')).toHaveLength(2);
  });
});

describe('the agent list where the plan has no customer agents (objectstack#43141)', () => {
  const UPGRADE = 'https://cloud.example.com/apps/cloud/page/plans';
  /** The runtime config this host serves. */
  async function serve(config: Record<string, unknown>) {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(config), { status: 200, headers: { 'Content-Type': 'application/json' } })));
    await initRuntimeConfig();
    vi.stubGlobal('fetch', fetchMock);
  }
  const row = () => screen.findByTestId('metadata-row-fs_agent_one', undefined, { timeout: 8000 });
  const upgrades = () => screen.queryAllByTestId('agent-plan-upgrade');

  it('zh-CN, one agent: the chip and the upgrade entry stand where New was; the agent still opens', async () => {
    localeFixture.current = 'zh-CN';
    await serve({ features: { customerAgents: false }, upgradeUrl: UPGRADE });
    mount('agent', HOLDER);
    const link = await screen.findByRole('link', { name: 'One agent' }, { timeout: 8000 });
    expect(link).toHaveAttribute('href', expect.stringContaining('fs_agent_one'));
    expect(screen.getByTestId('paid-feature-chip')).toHaveTextContent('付费功能');
    expect(createButtons()).toHaveLength(0);
    expect(upgrades()).toHaveLength(1);
    expect(upgrades()[0]).toHaveTextContent('升级套餐');
    expect(upgrades()[0]).toHaveAttribute('href', UPGRADE);
    expect(upgrades()[0]).toHaveAttribute('target', '_blank');
  });

  it('an empty list: the plan is the hint, not the read-only line, and no New is left', async () => {
    EMPTY_TYPES.add('agent');
    await serve({ features: { customerAgents: false }, upgradeUrl: UPGRADE });
    mount('agent', HOLDER);
    await emptyState('agent');
    expect(screen.getByTestId('metadata-list-empty-hint')).toHaveTextContent(t('engine.agentPlan.listHint', 'en-US'));
    expect(newControls('agent')).toHaveLength(0);
    // One entry, the empty state's.
    expect(upgrades()).toHaveLength(1);
    expect(screen.getByTestId('studio-list-header')).not.toContainElement(upgrades()[0]!);
  });

  it('a host that serves no upgrade address: the chip, and no button', async () => {
    await serve({ features: { customerAgents: false } });
    mount('agent', HOLDER);
    await row();
    expect(screen.getByTestId('paid-feature-chip')).toBeInTheDocument();
    expect(upgrades()).toHaveLength(0);
    expect(createButtons()).toHaveLength(0);
  });

  it('a reader who was offered no New is offered no upgrade either', async () => {
    await serve({ features: { customerAgents: false }, upgradeUrl: UPGRADE });
    mount('agent', READER);
    await row();
    expect(upgrades()).toHaveLength(0);
  });

  it.each([
    ['the plan has them', 'agent', { customerAgents: true }],
    ['no key is served', 'agent', {}],
    ['another type', 'flow', { customerAgents: false }],
  ])('CONTROL — %s: New, no chip, no upgrade entry', async (_case, type, features) => {
    await serve({ features, upgradeUrl: UPGRADE });
    mount(type, HOLDER);
    await screen.findByTestId(`metadata-row-fs_${type}_one`, undefined, { timeout: 8000 });
    expect(createButtons()).toHaveLength(1);
    expect(screen.queryByTestId('paid-feature-chip')).toBeNull();
    expect(upgrades()).toHaveLength(0);
  });
});
