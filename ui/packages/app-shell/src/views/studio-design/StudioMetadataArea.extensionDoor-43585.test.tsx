// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#43585 — an object extension and a picklist extension are made on
 * the page of the item they extend, so Studio offers them no New.
 *
 * The create form never asked which item is extended (`extend`), the one key
 * the save needs, so every New of these types ended in a refusal. Through the
 * area's real routes, the real list page and the real create dispatch, on a
 * read-only base and on its writable `.custom` pair:
 *
 *  - the list, empty and with rows, offers no New and says where one is made,
 *    with a link that opens the base's objects or picklists;
 *  - the create address (`…/new`) opens that list, asks no pair for the
 *    create, and draws no form;
 *  - behind the customization wall the sentence says who can instead;
 *  - CONTROL: another type keeps its New, and its create address its form.
 */

import '@testing-library/jest-dom/vitest';
// The source under test reaches these dynamic imports; their first load is
// paid here, at collection (`check:test-source-alias`).
import '@objectstack/lint';
import '@objectstack/metadata-core';
import '@objectstack/formula/formula-return';
import '@objectstack/formula/eval-permissions';
import * as React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation, useParams } from 'react-router-dom';

const BASE = 'com.example.showcase';
const PAIR = `${BASE}.custom`;
const OWN = 'com.example.own';

const ROWS: Record<string, Array<Record<string, unknown>>> = {
  object: [{ name: 'showcase_task', label: 'Task', _packageId: BASE }],
  picklist: [{ name: 'showcase_lead_source', label: 'Lead source', _packageId: BASE }],
  mapping: [{ name: 'showcase_feed', label: 'Feed', _packageId: PAIR }],
  object_extension: [{ extend: 'showcase_task', _packageId: PAIR }],
  picklist_extension: [{ extend: 'showcase_lead_source', _packageId: PAIR }],
};
/** The types whose list answers no row. */
const EMPTY = new Set<string>();

const CLIENT = {
  list: async (type: string) => (EMPTY.has(type) ? [] : (ROWS[type] ?? [])),
  listDrafts: async () => [],
  getDraft: async () => null,
  get: async () => null,
};

const entry = (type: string, allowRuntimeCreate = true) => ({
  type,
  label: type,
  domain: 'data',
  allowEnvironmentOverlay: false,
  allowRuntimeCreate,
  schema: { type: 'object', properties: { name: { type: 'string' }, label: { type: 'string' } } },
});
const ENTRIES = [
  entry('object'),
  entry('picklist', false),
  entry('mapping'),
  entry('object_extension'),
  entry('picklist_extension'),
];

const wall = vi.hoisted(() => ({ up: false }));

vi.mock('../metadata-admin/useMetadata', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useMetadataClient: () => CLIENT,
  useMetadataTypes: () => ({ loading: false, error: null, entries: ENTRIES }),
}));
vi.mock('../metadata-admin/i18n', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useMetadataLocale: () => 'en-US',
}));
vi.mock('../../hooks/useCanAuthorMetadata', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useCanAuthorMetadata: () => true,
}));
vi.mock('./customizeOverride.js', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useCustomizeDoorWalled: () => wall.up,
}));
vi.mock('./packageSummaryRead.js', async (importOriginal) => {
  const summary = (id: string, writable: boolean) => ({ id, name: id, writable, namespace: null, manifest: { id, scope: 'project' } });
  // Read when asked: the constants above are not initialised when this factory runs.
  const all = () => [summary(BASE, false), summary(PAIR, true), summary(OWN, true)];
  return {
    ...(await importOriginal<Record<string, unknown>>()),
    fetchListedPackageSummaries: async () => new Map(all().map((p) => [p.id, p])),
    fetchPackageSummaries: async () => all(),
  };
});

import { StudioMetadataArea } from './StudioMetadataArea';
import type { StudioBaseCustomization } from './StudioPillarKit';
import { StudioEntryPermissionsProvider } from './studioEntryPermissions';
import { extensionTargetListPath } from '../metadata-admin/extensionDoor';
import { t, tFormat } from '../metadata-admin/i18n';
import { registerDefaultMetadataSchemas } from '../metadata-admin/default-schemas';

// The app registers these at boot.
registerDefaultMetadataSchemas();

const ensurePackage = vi.fn(async () => ({ packageId: PAIR, namespace: null }));
const CUSTOMIZATION = {
  base: BASE,
  baseLabel: 'Showcase',
  basedOn: '1.0.0',
  walled: false,
  pairId: PAIR,
  ensure: async () => PAIR,
  ensurePackage,
  marks: { status: 'off' },
} as unknown as StudioBaseCustomization;

beforeEach(() => {
  EMPTY.clear();
  wall.up = false;
  ensurePackage.mockClear();
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response(JSON.stringify({ success: false }), { status: 404, headers: { 'Content-Type': 'application/json' } })),
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function Where() {
  const { pathname, search } = useLocation();
  return <div data-testid="where">{`${pathname}${search}`}</div>;
}

function Area() {
  const { packageId = '' } = useParams<{ packageId: string }>();
  return (
    <StudioMetadataArea
      packageId={packageId === '~all' ? null : packageId}
      customization={packageId === BASE ? CUSTOMIZATION : null}
    />
  );
}

function mount(segment: string, rest: string) {
  return render(
    <StudioEntryPermissionsProvider value={['studio.access']}>
      <MemoryRouter initialEntries={[`/studio/${segment}/metadata/${rest}${segment === '~all' ? '' : `?package=${segment}`}`]}>
        <Where />
        <Routes>
          <Route path="/studio/:packageId/metadata/*" element={<Area />} />
        </Routes>
      </MemoryRouter>
    </StudioEntryPermissionsProvider>,
  );
}

const where = () => screen.getByTestId('where').textContent ?? '';
const WAIT = { timeout: 10_000 };
const newButtons = () => screen.queryAllByRole('button', { name: /^New\b/ });

const TYPES = [
  {
    type: 'object_extension',
    row: 'showcase_task',
    target: 'object',
    sentence: tFormat('engine.list.extensionDoor.object', 'en-US', { action: t('engine.studio.data.addField', 'en-US') }),
  },
  {
    type: 'picklist_extension',
    row: 'showcase_lead_source',
    target: 'picklist',
    sentence: tFormat('engine.list.extensionDoor.picklist', 'en-US', { action: t('engine.picklistPreview.addOption', 'en-US') }),
  },
] as const;

describe.each(TYPES)('$type: made on the extended item, never by New (objectstack#43585)', ({ type, row, target, sentence }) => {
  it.each([BASE, PAIR])('with rows, on %s: no New, the sentence, and a link that opens the items of the base', async (segment) => {
    mount(segment, type);
    await waitFor(() => expect(screen.queryByTestId(`metadata-row-${row}`)).not.toBeNull(), WAIT);
    const hint = screen.getByTestId('metadata-list-extension-hint');
    expect(hint).toHaveTextContent(sentence);
    expect(newButtons()).toEqual([]);
    fireEvent.click(within(hint).getByTestId('metadata-list-extension-door'));
    await waitFor(() => expect(where()).toBe(`/studio/${BASE}/metadata/${target}?package=${BASE}`), WAIT);
    await waitFor(() => expect(screen.queryByTestId(`metadata-row-${row}`)).not.toBeNull(), WAIT);
  });

  it('empty: no New in the header or the empty state, whose hint is the sentence with the link', async () => {
    EMPTY.add(type);
    mount(BASE, type);
    await waitFor(() => expect(screen.queryByTestId('metadata-list-empty-hint')).not.toBeNull(), WAIT);
    const hint = screen.getByTestId('metadata-list-empty-hint');
    expect(hint).toHaveTextContent(sentence);
    expect(within(hint).getByTestId('metadata-list-extension-door')).toHaveAttribute('href', `/studio/${BASE}/metadata/${target}`);
    expect(screen.queryByTestId('metadata-list-extension-hint')).toBeNull();
    expect(newButtons()).toEqual([]);
  });

  it.each([BASE, PAIR, '~all'])('the create address on %s opens the list, asks for no pair and draws no form', async (segment) => {
    mount(segment, `${type}/new`);
    await waitFor(() => expect(screen.queryByTestId('metadata-list-extension-door')).not.toBeNull(), WAIT);
    expect(where()).toBe(`/studio/${segment}/metadata/${type}${segment === '~all' ? '' : `?package=${segment}`}`);
    expect(screen.queryByTestId('resource-detail')).toBeNull();
    expect(ensurePackage).not.toHaveBeenCalled();
  });

  it('behind the customization wall it says who can, with no link', async () => {
    wall.up = true;
    mount(PAIR, type);
    await waitFor(() => expect(screen.queryByTestId('metadata-list-extension-hint')).not.toBeNull(), WAIT);
    expect(screen.getByTestId('metadata-list-extension-hint')).toHaveTextContent(t('engine.studio.customize.walled', 'en-US'));
    expect(screen.queryByTestId('metadata-list-extension-door')).toBeNull();
  });

  it('a package with nothing to extend, and no package, point to the list across every package', () => {
    expect(extensionTargetListPath(type, { packageId: OWN, readOnly: false })).toBe(`/studio/~all/metadata/${target}`);
    expect(extensionTargetListPath(type, { packageId: null, readOnly: false })).toBe(`/studio/~all/metadata/${target}`);
    expect(extensionTargetListPath(type, null)).toBe(`/studio/~all/metadata/${target}`);
  });
});

describe('CONTROL: another type keeps its New (objectstack#43585)', () => {
  it('mapping: the list offers New and no sentence, and its create address opens the form', async () => {
    mount(PAIR, 'mapping');
    await waitFor(() => expect(newButtons()).toHaveLength(1), WAIT);
    expect(screen.queryByTestId('metadata-list-extension-hint')).toBeNull();
    expect(extensionTargetListPath('mapping', { packageId: PAIR, readOnly: false })).toBeNull();
    cleanup();
    mount(PAIR, 'mapping/new');
    await waitFor(() => expect(screen.queryByTestId('resource-detail')).not.toBeNull(), WAIT);
    expect(where()).toBe(`/studio/${PAIR}/metadata/mapping/new?package=${PAIR}`);
  });
});
