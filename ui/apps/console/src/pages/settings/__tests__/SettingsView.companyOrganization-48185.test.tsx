// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#48185 — Company Information opens with the organization: its
 * name, identifier and logo, renamed there by its owners and admins.
 *
 * Driven through the real page, the real bar for declared actions, its real
 * dialog and the real predicate evaluator. The action is the declaration of
 * `sys_organization` in the shape the server serves it: parsed by the spec,
 * so its gate is the one the platform lowers. Only the network, the session
 * and the metadata store are stood in for.
 */

import '@testing-library/jest-dom/vitest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { ActionSchema } from '@objectstack/spec/ui';
import { I18nProvider } from '@object-ui/i18n';
import { builtInLocales } from '@object-ui/i18n/locales';
// Loaded before any case's clock: the dialog's widgets and the evaluator sit behind lazy boundaries.
import '@object-ui/fields';
import '../../../../../../packages/app-shell/src/views/ActionParamDialog';

const held = vi.hoisted(() => ({
  fetch: vi.fn(),
  organization: null as Record<string, unknown> | null,
  definition: null as Record<string, unknown> | null,
}));

vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), { error: vi.fn(), success: vi.fn() }) }));
vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAuth: () => ({ user: { id: 'u1' }, activeOrganization: held.organization }),
  createAuthenticatedFetch: () => held.fetch,
}));
vi.mock('@object-ui/react', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useMetadataItem: () => ({ item: held.definition }),
  useMetadata: () => ({ objects: [held.definition], ensureType: async () => [held.definition] }),
}));
vi.mock('../../../../../../packages/app-shell/src/providers/AdapterProvider', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAdapter: () => ({}),
}));

import { ExpressionProvider } from '@object-ui/app-shell';
import { SettingsView } from '../SettingsView';

/** `rename_organization` as `sys-organization.object.ts` declares it, and a neighbour the page must not offer. */
const DEFINITION = {
  name: 'sys_organization',
  fields: {
    name: { name: 'name', type: 'text', label: 'Name' },
    slug: { name: 'slug', type: 'text', label: 'Slug' },
    logo: { name: 'logo', type: 'url', label: 'Logo' },
  },
  actions: [
    { name: 'invite_user', label: 'Invite User', type: 'api', target: '/api/v1/auth/organization/invite-member', locations: ['record_page'] },
    {
      name: 'rename_organization', label: 'Rename Organization', variant: 'secondary', mode: 'edit', locations: ['record'],
      type: 'api', target: '/api/v1/auth/organization/update', recordIdParam: 'organizationId', bodyShape: { wrap: 'data' },
      requiresFeature: 'organization', requiresMembershipReach: 'update_organization', successMessage: 'Organization renamed', refreshAfter: true,
      params: [{ field: 'name', required: true, defaultFromRow: true }, { field: 'logo', defaultFromRow: true }],
    },
  ].map((action) => ActionSchema.parse(action)),
};

/** The console runs a declared action by its name; the server forwards it to the target. */
const DOOR = '/actions/sys_organization/rename_organization';
const sent = (match: string, method: string) =>
  held.fetch.mock.calls.filter(([url, init]) => String(url).includes(match) && (init?.method ?? 'GET') === method);
const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });

beforeEach(() => {
  held.definition = DEFINITION;
  held.organization = { id: 'org_1', name: 'Acme', slug: 'acme', logo: null };
  held.fetch.mockReset().mockImplementation(async (url: string, init?: RequestInit) => {
    if (String(url).includes(DOOR)) {
      const { name, logo } = JSON.parse(String(init!.body)).params;
      held.organization = { ...held.organization, name, logo };
      return json({ success: true, data: held.organization });
    }
    if (init?.method === 'PUT') return json({ success: true, data: { values: {} } });
    return json({
      success: true,
      data: {
        manifest: {
          namespace: 'company', version: 1, label: 'Company Information',
          specifiers: [
            { type: 'group', id: 'identity', label: 'Identity' },
            { type: 'text', key: 'legal_name', label: 'Legal name' },
            { type: 'text', key: 'tax_id', label: 'Tax ID' },
          ],
        },
        values: {
          legal_name: { value: held.organization?.name, source: 'default', locked: false },
          tax_id: { value: null, source: 'default', locked: false },
        },
      },
    });
  });
  vi.stubGlobal('fetch', held.fetch);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function open({ positions = ['org_owner'], features = { organization: true } as Record<string, unknown>, language = 'en', namespace = 'company' } = {}) {
  return render(
    <I18nProvider config={{ defaultLanguage: language, detectBrowserLanguage: false }}>
      <ExpressionProvider user={{ id: 'u1', positions } as never} app={null as never} data={{}} features={features}>
        <MemoryRouter initialEntries={[`/system/settings/${namespace}`]}>
          <Routes><Route path="/system/settings/:namespace" element={<SettingsView />} /></Routes>
        </MemoryRouter>
      </ExpressionProvider>
    </I18nProvider>,
  );
}
const section = () => screen.findByTestId('company-organization');
const rename = () => screen.queryByRole('button', { name: 'Rename Organization' });

describe('the Organization section of Company Information', () => {
  it('⭐ shows the name, the identifier and the logo, first on the page, with nothing to type in', async () => {
    held.organization = { ...held.organization, logo: 'https://example.com/logo.png' };
    open();
    const drawn = await section();
    expect(within(drawn).getByTestId('company-organization-name')).toHaveTextContent('Acme');
    expect(within(drawn).getByTestId('company-organization-slug')).toHaveTextContent('acme');
    expect(within(drawn).queryByRole('textbox')).toBeNull();
    expect(drawn.compareDocumentPosition(screen.getByText('Identity')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    const logo = within(drawn).getByRole('img', { name: 'Acme' });
    expect(logo).toHaveAttribute('src', 'https://example.com/logo.png');
    // An address with no image behind it is said, for the administrator to correct.
    fireEvent.error(logo);
    expect(within(drawn).getByTestId('company-organization-logo')).toHaveTextContent('https://example.com/logo.png');
  });

  it('⭐ a rename goes through the declared action and leaves what was typed and not saved', async () => {
    open();
    await section();
    fireEvent.change(screen.getByLabelText('Tax ID'), { target: { value: 'DE 123' } });
    expect(screen.getByLabelText('Legal name')).toHaveValue('Acme');
    fireEvent.click(rename()!);
    const dialog = await screen.findByRole('dialog');
    const name = await within(dialog).findByLabelText(/^Name/);
    expect(name).toHaveValue('Acme');
    fireEvent.change(name, { target: { value: 'Acme Holdings' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Confirm' }));

    await waitFor(() => expect(screen.getByTestId('company-organization-name')).toHaveTextContent('Acme Holdings'));
    const [[, init]] = sent(DOOR, 'POST');
    const body = JSON.parse(String(init.body));
    expect(body).toMatchObject({ recordId: 'org_1', params: { name: 'Acme Holdings' } });
    expect(body.params).not.toHaveProperty('slug');
    // The unsaved legal name follows the name; the edit stays and is still unsaved.
    await waitFor(() => expect(screen.getByLabelText('Legal name')).toHaveValue('Acme Holdings'));
    expect(screen.getByLabelText('Tax ID')).toHaveValue('DE 123');
    expect(screen.getByTestId('settings-unsaved-count')).toBeInTheDocument();
    expect(sent('/settings/', 'PUT')).toHaveLength(0);
  });

  // objectstack#48186 — what a package adds to the object is on its record.
  it('⭐ leads to the organization\'s record, to everyone who sees the section', async () => {
    for (const positions of [['org_owner'], ['org_member']]) {
      open({ positions });
      const link = within(await section()).getByRole('link', { name: 'Open organization record' });
      expect(link).toHaveAttribute('href', '/apps/setup/sys_organization/record/org_1');
      cleanup();
    }
  });

  it('a save of the page writes its settings alone', async () => {
    open();
    await section();
    fireEvent.change(screen.getByLabelText('Tax ID'), { target: { value: 'DE 123' } });
    fireEvent.click(screen.getByRole('button', { name: /Save/ }));
    await waitFor(() => expect(sent('/settings/', 'PUT')).toHaveLength(1));
    expect(JSON.parse(String(sent('/settings/', 'PUT')[0][1].body))).toEqual({ tax_id: 'DE 123' });
    expect(sent(DOOR, 'POST')).toHaveLength(0);
  });

  it('⭐ Rename is for owners and admins, whatever the settings allow; no other action stands there', async () => {
    for (const [positions, offered] of [[['org_owner'], true], [['org_admin'], true], [['org_member'], false], [['delegated_admin'], false]] as const) {
      open({ positions: [...positions] });
      const drawn = await section();
      expect(!!rename(), positions[0]).toBe(offered);
      expect(within(drawn).queryByRole('button', { name: 'Invite User' })).toBeNull();
      cleanup();
    }
  });

  it('⭐ a hosted environment and one with several organizations show the same section and the same Rename', async () => {
    for (const features of [{ organization: true, cloudManaged: true }, { organization: true, multiOrgEnabled: true }]) {
      open({ features });
      await section();
      expect(rename()).toBeInTheDocument();
      cleanup();
    }
  });

  it('is not drawn without an organization, nor on another settings page', async () => {
    held.organization = null;
    open();
    await screen.findByLabelText('Legal name');
    expect(screen.queryByTestId('company-organization')).toBeNull();
    cleanup();
    held.organization = { id: 'org_1', name: 'Acme', slug: 'acme' };
    open({ namespace: 'localization' });
    await screen.findByLabelText('Legal name');
    expect(screen.queryByTestId('company-organization')).toBeNull();
  });

  it('every console language has its own words for the section', async () => {
    const languages = Object.keys(builtInLocales) as Array<keyof typeof builtInLocales>;
    const english = (builtInLocales.en as unknown as { companyOrganization: Record<string, string> }).companyOrganization;
    expect(languages.length).toBeGreaterThan(10);
    for (const language of languages) {
      const words = (builtInLocales[language] as unknown as { companyOrganization: Record<string, string> }).companyOrganization;
      expect(Object.keys(words), language).toEqual(['title', 'nameHelp', 'logoHelp', 'noLogo', 'openRecord']);
      if (language !== 'en') for (const key of Object.keys(words)) expect(words[key], `${language}.${key}`).not.toBe(english[key]);
    }
    open({ language: 'zh' });
    const drawn = await section();
    expect(drawn).toHaveTextContent('邀请邮件和邀请页上显示这个名称');
    expect(drawn).toHaveTextContent('没有徽标');
  });
});
