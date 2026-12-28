// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#44714 — the strip of a refusal about another package's object
 * says whose the object is and opens the package's dependencies with that
 * package filled in. Through the mounted strip and the real Edit package
 * dialog; only the object list and the package doors are doubled.
 */

// The dialog's editors load these inside their handlers: paid here, not inside a case's timeout.
import '@objectstack/formula/formula-return';
import '@objectstack/lint';
import '@objectstack/metadata-core';
import '@testing-library/jest-dom/vitest';
import * as React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { I18nProvider } from '@object-ui/i18n';
import { t, tFormat } from '../metadata-admin/i18n';
import { StudioRefusalStrip } from './StudioRefusalStrip';

const OWN = 'com.acme.repairs';
const CRM = 'com.acme.crm';
const HR = 'com.acme.hr';

const h = vi.hoisted(() => ({
  canAuthor: true,
  publishedFails: false,
  objects: [
    { name: 'rep_ticket', label: 'Ticket', _packageId: 'com.acme.repairs' },
    { name: 'crm_customer', label: 'Customer', _packageId: 'com.acme.crm' },
    { name: 'crm_deal', label: 'Deal', _packageId: 'com.acme.crm' },
    { name: 'hr_leave', _packageId: 'com.acme.hr' },
    { name: 'rep_part', label: 'Part', _packageId: 'com.acme.repairs', _draft: true },
    { name: 'crm_lead', label: 'Lead', _packageId: 'com.acme.crm', _draft: true },
    { name: 'crm_offer', label: 'Offer', _packageId: 'com.acme.crm', _draft: true },
  ] as Array<Record<string, unknown>>,
  // `crm_offer` is published and has a pending edit; the other two drafts were never published.
  published: ['rep_ticket', 'crm_customer', 'crm_deal', 'hr_leave', 'crm_offer'],
}));
vi.mock('../metadata-admin/useMetadata', () => {
  const client = {
    withPreviewDrafts: (drafts: boolean) => ({
      list: async () => {
        if (drafts) return h.objects;
        if (h.publishedFails) throw new Error('unreachable');
        return h.published.map((name) => ({ name }));
      },
    }),
  };
  return { useMetadataClient: () => client };
});
vi.mock('../../hooks/useCanAuthorMetadata', () => ({ useCanAuthorMetadata: () => h.canAuthor }));

let own: { dependencies: Record<string, string>; writable: boolean; disableable: boolean; uninstallable: boolean };
const patched: Array<Record<string, unknown>> = [];
const json = (data: unknown) =>
  new Response(JSON.stringify({ success: true, data }), { status: 200, headers: { 'Content-Type': 'application/json' } });
const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = String(input);
  const { dependencies, ...verdicts } = own;
  const row = { manifest: { id: OWN, name: 'Repairs', version: '0.1.0', dependencies }, ...verdicts };
  if (init?.method === 'PATCH') {
    const body = JSON.parse(String(init.body)) as { dependencies?: Record<string, string> };
    patched.push(body);
    if (body.dependencies) own.dependencies = body.dependencies;
    return json({ manifest: { id: OWN } });
  }
  if (url.endsWith(`/packages/${OWN}`)) return json(row);
  if (!url.includes('/api/v1/packages')) throw new Error(`unexpected fetch ${url}`);
  return json([
    row,
    { manifest: { id: CRM, name: 'Customers', version: '7.1.0' }, writable: false },
    { manifest: { id: HR, name: 'People', version: '0.4.2' }, writable: false },
  ]);
});

beforeEach(() => {
  h.canAuthor = true;
  h.publishedFails = false;
  own = { dependencies: {}, writable: true, disableable: true, uninstallable: true };
  patched.length = 0;
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const DETAIL = 'config.data.object: binds object "crm_customer", which is outside the closure';
function renderStrip(objects: string[], locale = 'en') {
  render(
    <I18nProvider config={{ defaultLanguage: locale, detectBrowserLanguage: false }}>
      <StudioRefusalStrip
        locale={locale}
        refusal={{
          message: t('engine.studio.refusal.outsidePackage', locale),
          detail: DETAIL,
          outside: { packageId: OWN, objects },
        }}
      />
    </I18nProvider>,
  );
}
const says = (objects: string, owner: string) =>
  tFormat('engine.studio.refusal.outsidePackageUse', 'en', { objects, owner, package: 'Repairs' });
const declareButton = () =>
  screen.queryByRole('button', { name: t('engine.inspector.objectPicker.declareDependency', 'en') });

describe('a refusal about another package\'s object shows the way out (objectstack#44714)', () => {
  it('names the package, declares it filled in, and then says to save again', async () => {
    renderStrip(['crm_customer', 'crm_deal']);
    expect(await screen.findByText(says('“Customer”, “Deal”', 'Customers'))).toBeInTheDocument();
    // The server's own text is still there, unchanged.
    expect(within(screen.getByTestId('studio-refusal-detail')).getByText(DETAIL)).toBeInTheDocument();

    await userEvent.click(declareButton()!);
    const dialog = await screen.findByRole('dialog');
    const save = within(dialog).getByRole('button', { name: t('engine.packages.edit.save', 'en') });
    await waitFor(() => expect(save).toBeEnabled());
    await userEvent.click(save);

    await waitFor(() => expect(patched).toHaveLength(1));
    expect(patched[0].dependencies).toEqual({ [CRM]: '^7.0.0' });
    expect(
      await screen.findByText(
        tFormat('engine.studio.refusal.outsidePackageDeclared', 'en', { package: 'Repairs', owner: 'Customers' }),
      ),
    ).toBeInTheDocument();
    expect(declareButton()).toBeNull();
    expect(screen.getByTestId('studio-refusal-outside')).toHaveFocus();
  });

  it('one line and one button per package', async () => {
    renderStrip(['crm_customer', 'hr_leave']);
    expect(await screen.findByText(says('“Customer”', 'Customers'))).toBeInTheDocument();
    expect(screen.getByText(says('“hr_leave”', 'People'))).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: t('engine.inspector.objectPicker.declareDependency', 'en') })).toHaveLength(2);
  });

  it.each([
    ['without the permission', () => { h.canAuthor = false; }, 'engine.studio.refusal.outsidePackageWhoCan'],
    ['in the package the platform keeps', () => { own.disableable = false; own.uninstallable = false; }, 'engine.packages.platformFixedHint'],
    ['in a read-only package', () => { own.writable = false; }, 'engine.studio.pkg.readonlyHint'],
  ])('%s it says why, and draws no button', async (_case, arrange, reason) => {
    arrange();
    renderStrip(['crm_customer']);
    expect(await screen.findByText(t(reason, 'en'))).toBeInTheDocument();
    expect(screen.getByText(says('“Customer”', 'Customers'))).toBeInTheDocument();
    expect(declareButton()).toBeNull();
  });

  const unpublished = (objects: string) =>
    tFormat('engine.studio.refusal.outsidePackageUnpublished', 'en', { objects });
  const declared = tFormat('engine.studio.refusal.outsidePackageDeclared', 'en', { package: 'Repairs', owner: 'Customers' });

  it('an object that was never published is to be published, the package\'s own or a declared one\'s', async () => {
    own.dependencies = { [CRM]: '^7.0.0' };
    renderStrip(['rep_part', 'crm_lead']);
    expect(await screen.findByText(unpublished('“Part”, “Lead”'))).toBeInTheDocument();
    expect(screen.queryByText(declared)).toBeNull();
    expect(declareButton()).toBeNull();
  });

  it('a published object with a pending edit is not called unpublished', async () => {
    own.dependencies = { [CRM]: '^7.0.0' };
    renderStrip(['crm_offer']);
    expect(await screen.findByText(declared)).toBeInTheDocument();
  });

  it('says nothing about a draft it cannot tell was published', async () => {
    h.publishedFails = true;
    own.dependencies = { [CRM]: '^7.0.0' };
    renderStrip(['crm_lead', 'hr_leave']);
    expect(await screen.findByText(says('“hr_leave”', 'People'))).toBeInTheDocument();
    expect(screen.queryByText(declared)).toBeNull();
    expect(screen.queryByText(unpublished('“Lead”'))).toBeNull();
  });

  it('an unpublished object of a package not declared yet asks for the dependency first', async () => {
    renderStrip(['crm_lead']);
    expect(await screen.findByText(says('“Lead”', 'Customers'))).toBeInTheDocument();
    expect(declareButton()).toBeInTheDocument();
  });

  it('an object no installed package has draws no way out', async () => {
    renderStrip(['no_such_object', 'crm_customer']);
    await screen.findByText(says('“Customer”', 'Customers'));
    expect(screen.queryByText(/no_such_object/)).toBeNull();
  });
});
