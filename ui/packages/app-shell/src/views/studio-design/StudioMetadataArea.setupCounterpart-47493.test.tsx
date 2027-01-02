// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#47493 — above Studio's list of public forms, flows and
 * assignment rules, one line says what Setup's page holds and links there; a
 * public form's row links to its switch. Each link carries this list's address
 * to come back to. Through the area's real routes and the real list page.
 */

import '@testing-library/jest-dom/vitest';
// The source under test reaches a dynamic `@objectstack/lint` import; its first
// load is paid here, at collection (`check:test-source-alias`).
import '@objectstack/lint';
import '@objectstack/metadata-core';
import '@objectstack/formula/formula-return';
import '@objectstack/formula/eval-permissions';
import * as React from 'react';
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, cleanup, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';

const PKG = 'com.example.crm';
const ADMIN = ['setup.access', 'manage_platform_settings', 'studio.access'];

const form = (name: string, sharing?: Record<string, unknown>) => ({ name, label: name, object: 'lead', _packageId: PKG, ...(sharing ? { sharing } : {}) });
const ROWS: Record<string, Array<Record<string, unknown>>> = {
  form: [
    form('contact_us', { enabled: true, allowAnonymous: true, publicLink: '/forms/contact-us' }),
    form('event_rsvp', { enabled: false, allowAnonymous: true, publicLink: '/forms/event-rsvp' }),
    form('quick_add'),
  ],
  flow: [{ name: 'discount_approval', label: 'Discount approval', _packageId: PKG }],
  assignment_rule: [{ name: 'route_leads', label: 'Route leads', _packageId: PKG }],
  object: [{ name: 'note', label: 'Note', _packageId: PKG }],
};
/** The objects the deployment serves the reader. */
const served = vi.hoisted(() => ({ objects: [] as Array<{ name: string }> }));

const CLIENT = {
  list: async (type: string) =>
    type === 'package' ? [{ manifest: { id: PKG, scope: 'project', name: 'CRM' } }] : (ROWS[type] ?? []),
  withPreviewDrafts: () => CLIENT,
};

const entry = (type: string, domain: string) => ({
  type,
  label: type,
  domain,
  allowEnvironmentOverlay: false,
  allowRuntimeCreate: true,
});

vi.mock('../metadata-admin/useMetadata', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useMetadataClient: () => CLIENT,
  useMetadataTypes: () => ({
    loading: false,
    error: null,
    entries: [
      entry('object', 'data'),
      entry('form', 'ui'),
      entry('flow', 'automation'),
      entry('assignment_rule', 'automation'),
    ],
  }),
}));
vi.mock('@object-ui/react', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useMetadata: () => ({ objects: served.objects, apps: [] }),
}));
vi.mock('../metadata-admin/i18n', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useMetadataLocale: () => 'en-US',
}));
vi.mock('../../hooks/useCanAuthorMetadata', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useCanAuthorMetadata: () => true,
}));
vi.mock('./packageSummaryRead.js', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  fetchListedPackageSummaries: vi.fn(
    async () => new Map([[PKG, { id: PKG, name: 'CRM', writable: true, manifest: {} }]]),
  ),
  fetchPackageSummaries: async () => [{ id: PKG, name: 'CRM', writable: true, namespace: 'crm' }],
}));

import { StudioMetadataArea } from './StudioMetadataArea';
import { FORM_LIST_COLUMNS } from './publicForm/formListColumns';
import { registerMetadataResource } from '../metadata-admin/registry';
import { StudioEntryPermissionsProvider } from './studioEntryPermissions';
import { setupArrival, setupCounterpartPath } from './setupCounterpart';
import { t } from '../metadata-admin/i18n';
import { registerDefaultMetadataSchemas } from '../metadata-admin/default-schemas';

registerDefaultMetadataSchemas();
// As `builtinComponents.tsx` registers it.
registerMetadataResource({ type: 'form', domain: 'ui', listColumns: FORM_LIST_COLUMNS });

beforeEach(() => {
  served.objects = [{ name: 'sys_approval_request' }, { name: 'sys_assignment_rule' }];
});
afterEach(cleanup);

vi.stubGlobal(
  'fetch',
  vi.fn(async () => new Response(JSON.stringify({ success: false }), { status: 404, headers: { 'Content-Type': 'application/json' } })),
);

function mount(url: string, permissions: readonly string[] | undefined = ADMIN, state?: unknown) {
  const [pathname, search] = url.split('?');
  return render(
    <StudioEntryPermissionsProvider value={permissions}>
      <MemoryRouter initialEntries={[{ pathname, search: `?${search}`, state }]}>
        <Routes>
          <Route path="/studio/:packageId/metadata/*" element={<StudioMetadataArea packageId={PKG} />} />
        </Routes>
      </MemoryRouter>
    </StudioEntryPermissionsProvider>,
  );
}

const row = (name: string) => screen.queryByTestId(`metadata-row-${name}`);
const WAIT = { timeout: 10_000 };
const base = `/studio/${PKG}/metadata`;

const strip = () => screen.queryByTestId('studio-area-setup-counterpart');

describe('the link to Setup above a list Setup administers', () => {
  it.each([
    ['form', 'contact_us', 'Public forms are switched on and off in Setup.'],
    ['flow', 'discount_approval', 'The approval requests and history that flows make are in Setup.'],
    ['assignment_rule', 'route_leads', 'These rules come with apps. Your organization’s own rules are in Setup.'],
  ] as const)('%s: says what Setup holds and opens it, returning to this list', async (type, name, text) => {
    const url = `${base}/${type}?package=${PKG}`;
    mount(url);
    await waitFor(() => expect(row(name)).not.toBeNull(), WAIT);
    expect(strip()).toHaveTextContent(`${text} ${t('engine.studio.setupCounterpart.open', 'en-US')}`);
    expect(screen.getByTestId('studio-area-setup-counterpart-link')).toHaveAttribute('href', setupCounterpartPath(type, ADMIN, url)!);
  });

  it('is not there for a reader who may not open the Setup page', async () => {
    mount(`${base}/form?package=${PKG}`, ['setup.access', 'studio.access']);
    await waitFor(() => expect(row('contact_us')).not.toBeNull(), WAIT);
    expect(strip()).toBeNull();
    expect(screen.queryAllByTestId('form-list-switch-in-setup')).toEqual([]);
    await waitFor(() => expect(screen.getByTestId('form-list-state-contact_us')).toHaveTextContent('On'));
  });

  it('is not there above the flows of a deployment without approvals', async () => {
    served.objects = [{ name: 'sys_assignment_rule' }];
    mount(`${base}/flow?package=${PKG}`);
    await waitFor(() => expect(row('discount_approval')).not.toBeNull(), WAIT);
    expect(strip()).toBeNull();
  });

  it('CONTROL: the object list has none', async () => {
    mount(`${base}/object?package=${PKG}`);
    await waitFor(() => expect(row('note')).not.toBeNull(), WAIT);
    expect(strip()).toBeNull();
  });
});

describe('a page that Setup opened', () => {
  const FROM = '/apps/com.objectstack.setup/component/forms/public-forms';

  it.each([
    ['a list', 'form', 'contact_us'],
    ['a list in a deployment that holds no Setup page of it', 'flow', 'discount_approval'],
  ])('%s goes back to that page, in the link’s place', async (_what, type, name) => {
    if (type === 'flow') served.objects = [];
    mount(`${base}/${type}?package=${PKG}`, ADMIN, setupArrival(FROM));
    await waitFor(() => expect(row(name)).not.toBeNull(), WAIT);
    expect(screen.getByTestId('studio-area-setup-return')).toHaveAttribute('href', FROM);
    expect(screen.queryByTestId('studio-area-setup-counterpart-link')).toBeNull();
  });

  it('an item goes back to it too, and says nothing of the list', async () => {
    mount(`${base}/form/contact_us?package=${PKG}`, ADMIN, setupArrival(FROM));
    await waitFor(() => expect(screen.getByTestId('studio-area-setup-return')).toHaveAttribute('href', FROM), WAIT);
    expect(strip()?.textContent).toBe(t('engine.studio.setupCounterpart.back', 'en-US'));
  });

  it('CONTROL: an item opened from elsewhere draws no strip', async () => {
    mount(`${base}/form/contact_us?package=${PKG}`);
    await screen.findByTestId('form-item-editor', {}, WAIT);
    expect(strip()).toBeNull();
  });
});

describe('a public form’s row', () => {
  it('links to its switch, by the state it is in; a form with no public address has no link', async () => {
    const url = `${base}/form?package=${PKG}`;
    mount(url);
    const linkIn = async (name: string) => within(await screen.findByTestId(`form-list-state-${name}`, {}, WAIT)).findByTestId('form-list-switch-in-setup');
    const on = await linkIn('contact_us');
    expect(on).toHaveAttribute('href', setupCounterpartPath('form', ADMIN, url)!);
    expect(on).toHaveAccessibleName('On: Switch off in Setup');
    expect(await linkIn('event_rsvp')).toHaveAccessibleName('Off: Switch on in Setup');
    expect(screen.getAllByTestId('form-list-switch-in-setup')).toHaveLength(2);
  });
});
