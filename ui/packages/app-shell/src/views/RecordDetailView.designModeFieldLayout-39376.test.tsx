// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#39376 — a record page's field groups join the design mode, and
 * one object's header buttons, tabs and field groups are written as one
 * change. On the desktop full page of a default (synthesized) record page,
 * the tab row's editor ends with 「Field layout」, which opens the object's
 * field groups and highlight fields beside the record; what is changed there
 * is staged with the header buttons and the tabs, the record previews it, and
 * the bar's 「Save」 publishes the object once. A fully authored
 * (`kind: 'full'`) record page offers none of it (the epic's ruling,
 * 「记录页 ，不考虑 ① 自定义的 full 记录页」).
 *
 * Read through the real `RecordDetailView` under the real
 * `useDesignModeController` and `DesignModeBar`. Fakes: Studio's design gate
 * (it opens the object's package), the metadata client (it records what is
 * written) and the package list.
 */

import * as React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { MockInstance } from 'vitest';
import { render, screen, waitFor, fireEvent, cleanup, within, act } from '@testing-library/react';
import '@testing-library/jest-dom';
import { MemoryRouter } from 'react-router-dom';
// First loads of the source's dynamic imports, paid here at collection (`check:test-source-alias`).
import '@objectstack/formula/eval-permissions';

vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAuth: () => ({ user: null, activeOrganization: null }),
  createAuthenticatedFetch: () => vi.fn(),
}));
vi.mock('@object-ui/collaboration', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useRecordPresence: () => [],
  PresenceAvatars: () => null,
}));
vi.mock('sonner', () => ({
  toast: Object.assign(vi.fn(), {
    success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn(), loading: vi.fn(), dismiss: vi.fn(),
  }),
}));
vi.mock('./ActionParamDialog', () => ({ ActionParamDialog: () => null }));
vi.mock('./ActionResultDialog', () => ({ ActionResultDialog: () => null }));
vi.mock('./FlowRunner', () => ({ FlowRunner: () => null }));
vi.mock('./MetadataInspector', () => ({
  MetadataPanel: () => null,
  useMetadataInspector: () => ({ showDebug: false, toggle: () => {} }),
}));
// Studio's design gate opens the object's package: a workspace administrator
// on a self-built app.
vi.mock('../hooks/useStudioDesignGate', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useStudioDesignGate: (path: string | null) => path,
}));

/** The object as its author wrote it (the layered read's `code`). */
const AUTHORED = {
  name: 'crm_account',
  label: 'Account',
  fields: {
    name: { type: 'text', label: 'Name', group: 'main' },
    phone: { type: 'text', label: 'Phone', group: 'main' },
    site: { type: 'text', label: 'Site' },
  },
  fieldGroups: [{ key: 'main', label: 'Main' }],
};
const written = vi.hoisted(() => [] as Array<[string, ...unknown[]]>);
const client = vi.hoisted(() => ({
  layered: async (): Promise<unknown> => ({ code: null }),
  get: async () => null,
  save: async (...args: unknown[]) => {
    written.push(['save', ...args]);
    return {};
  },
  publish: async (...args: unknown[]) => {
    written.push(['publish', ...args]);
    return {};
  },
  reset: async () => ({}),
}));
vi.mock('./metadata-admin/useMetadata', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useMetadataClient: () => client,
}));
vi.mock('./studio-design/packageSummaryRead', () => ({
  fetchListedPackageSummaries: async () => new Map([['app.crm', { id: 'app.crm', name: 'CRM', writable: true, manifest: {} }]]),
}));

import { I18nProvider } from '@object-ui/i18n';
import { MetadataCtx } from '@object-ui/react';
import { RecordDetailView } from './RecordDetailView';
import { FavoritesProvider } from '../context/FavoritesProvider';
import { DesignModeProvider, useDesignModeController } from '../layout/designMode';
import { DesignModeBar } from '../layout/DesignModeBar';

const RECORD_ID = 'rec-1';
const SHARE = { name: 'share', label: 'Share', type: 'url', target: 'https://example.com/s', locations: ['record_page'], order: 3 };

const OBJECTS = [
  { ...AUTHORED, _packageId: 'app.crm', actions: [SHARE] },
  {
    name: 'crm_contact',
    label: 'Contact',
    _packageId: 'app.crm',
    fields: { name: { type: 'text', label: 'Name' }, account: { type: 'lookup', label: 'Account', reference: 'crm_account' } },
  },
];

/** A fully authored record page of the account: its own header and regions. */
const FULL_PAGE = {
  name: 'crm_account_detail',
  label: 'Detail',
  type: 'record',
  object: 'crm_account',
  kind: 'full',
  isDefault: true,
  regions: [{ name: 'main', width: 'full', components: [{ type: 'page:header', properties: { actions: [] } }, { type: 'record:details', properties: {} }] }],
};

function Shell({ children }: { children: React.ReactNode }) {
  const mode = useDesignModeController({ appName: 'crm', appBasePath: '/apps/crm', enabled: true });
  return (
    <DesignModeProvider value={mode}>
      {mode.active ? <DesignModeBar mode={mode} /> : <button type="button" onClick={mode.enter}>design</button>}
      {children}
    </DesignModeProvider>
  );
}

function mount(pages: unknown[] = []) {
  const objects = OBJECTS as any[];
  const metadata = {
    objects,
    pages,
    apps: [],
    loading: false,
    error: null,
    refresh: async () => {},
    invalidate: () => {},
    ensureType: async () => [],
    getItem: async (type: string, name: string) =>
      type === 'object' ? objects.find((o) => o.name === name) ?? null : type === 'page' ? (pages as any[]).find((p) => p.name === name) ?? null : null,
    getItemsByType: (type: string) => (type === 'page' ? pages : []),
  } as any;
  const dataSource = {
    find: vi.fn(async () => ({ data: [] })),
    findOne: vi.fn(async () => ({ id: RECORD_ID, name: 'Acme', phone: '555' })),
    getObjectSchema: vi.fn(async (o: string) => objects.find((d) => d.name === o) ?? null),
    create: vi.fn(async () => ({})),
    update: vi.fn(async () => ({})),
    delete: vi.fn(async () => ({})),
  } as any;
  render(
    <I18nProvider config={{ defaultLanguage: 'en', detectBrowserLanguage: false }} persistLanguage={false}>
      <MetadataCtx.Provider value={metadata}>
        <FavoritesProvider>
          <MemoryRouter initialEntries={[`/apps/crm/crm_account/record/${RECORD_ID}`]}>
            <Shell>
              <RecordDetailView
                dataSource={dataSource}
                objects={objects}
                onEdit={vi.fn()}
                objectNameOverride="crm_account"
                recordIdOverride={RECORD_ID}
              />
            </Shell>
          </MemoryRouter>
        </FavoritesProvider>
      </MetadataCtx.Provider>
    </I18nProvider>,
  );
}

/** The record page's text, the field layout panel left out. */
const pageText = () => {
  const root = document.querySelector('[data-record-page-root]') ?? document.body;
  const clone = root.cloneNode(true) as HTMLElement;
  clone.querySelectorAll('[data-testid="record-field-layout-panel"]').forEach((n) => n.remove());
  return clone.textContent ?? '';
};

const flush = () => act(async () => {
  await new Promise((r) => setTimeout(r, 0));
});

let consoleError: MockInstance<typeof console.error>;

beforeEach(() => {
  cleanup();
  localStorage.clear();
  written.length = 0;
  client.layered = async () => ({ code: structuredClone(AUTHORED) });
  consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response(JSON.stringify({ data: [] }), { status: 200, headers: { 'content-type': 'application/json' } })),
  );
});

afterEach(() => {
  consoleError.mockRestore();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe('objectstack#39376 — the record field layout in the design mode', () => {
  it('ACCEPTANCE — pins, a tab and a field group on one object, then Save: one publish, all three in it', async () => {
    mount();
    await waitFor(() => expect(screen.getByRole('tablist')).toBeInTheDocument());
    fireEvent.click(screen.getByText('design'));
    const editor = await screen.findByTestId('record-tabs-editor');
    const hide = () => editor.querySelector('[data-record-tabs-tab="crm_contact.account"] [data-record-tabs-hide]') as HTMLButtonElement;
    await waitFor(() => expect(hide()).toBeEnabled());

    // 1. A header button: Share, drawn in the header as served, is moved to the More menu.
    fireEvent.click(await screen.findByTestId('design-header-pins', {}, { timeout: 5000 }));
    await flush();
    const pinsPanel = await screen.findByTestId('design-header-pins-panel', {}, { timeout: 5000 });
    fireEvent.click(within(within(pinsPanel).getByTestId('design-header-pin-share')).getByTestId('design-header-pin-toggle'));
    fireEvent.keyDown(pinsPanel, { key: 'Escape' });

    // 2. A tab: Contacts is hidden.
    fireEvent.click(hide());

    // CONTROL: the record draws the group as served.
    expect(pageText()).toContain('Main');

    // 3. A field group: renamed in the field layout, beside the record.
    fireEvent.click(within(editor).getByTestId('record-field-layout'));
    const panel = await screen.findByTestId('record-field-layout-panel');
    // Starts below the design-mode bar's h-12 slot: the bar's Save and Cancel stay uncovered.
    expect(panel.className).toMatch(/(^|\s)top-12(\s|$)/);
    expect(panel.className).toMatch(/(^|\s)h-auto(\s|$)/);
    const name = await within(panel).findByDisplayValue('Main', {}, { timeout: 5000 });
    await waitFor(() => expect(within(panel).queryByTestId('record-field-layout-refused')).toBeNull());
    await waitFor(() => expect(name).not.toHaveAttribute('readonly'));
    fireEvent.change(name, { target: { value: 'Essentials' } });
    fireEvent.blur(name);

    // The record previews the staged field group before anything is written.
    await flush(); await flush();
    await waitFor(() => expect(pageText()).toContain('Essentials'));
    expect(pageText()).not.toContain('Main');
    expect(written).toEqual([]);
    // One object, one staged change: the result list would name it once.
    fireEvent.click(screen.getByTestId('design-mode-save'));
    await flush();
    await flush();
    await waitFor(() => expect(written.map(([c]) => c)).toEqual(['save', 'publish']));
    const [, type, objectName, body, options] = written[0] as [string, string, string, Record<string, any>, unknown];
    expect([type, objectName]).toEqual(['object', 'crm_account']);
    expect(options).toEqual({ mode: 'draft', packageId: 'app.crm', ifNoneMatch: '*' });
    expect(body.actionLayout).toEqual({ record: { pinned: [], more: ['share'] } });
    expect(body.relatedLists).toBeDefined();
    expect(JSON.stringify(body.relatedLists)).not.toContain('crm_contact');
    expect(body.fieldGroups).toEqual([{ key: 'main', label: 'Essentials', fields: ['name', 'phone'] }]);
    expect(body.fields).toEqual({ name: { type: 'text', label: 'Name' }, phone: { type: 'text', label: 'Phone' }, site: { type: 'text', label: 'Site' } });
    await waitFor(() => expect(screen.queryByTestId('design-mode-bar')).toBeNull());
  });

  it('CONTROL — out of the mode the tab row offers no field layout', async () => {
    mount();
    await waitFor(() => expect(screen.getByRole('tablist')).toBeInTheDocument());
    expect(screen.queryByTestId('record-field-layout')).toBeNull();
  });

  it("a fully authored (`kind: 'full'`) record page shows no new affordance in the mode", async () => {
    mount([FULL_PAGE]);
    await waitFor(() => expect(document.querySelector('[data-record-page-root]') ?? document.body).toBeTruthy());
    await flush();
    fireEvent.click(screen.getByText('design'));
    await flush();
    await flush();
    expect(screen.getByTestId('design-mode-bar')).toBeInTheDocument();
    expect(screen.queryByTestId('record-field-layout')).toBeNull();
    expect(screen.queryByTestId('record-tabs-editor')).toBeNull();
    expect(screen.queryByTestId('design-header-pins')).toBeNull();
  });
});
