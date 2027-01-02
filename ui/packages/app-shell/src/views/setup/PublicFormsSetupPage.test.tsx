// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Setup → Public forms, rendered (objectstack#36444): the page's gates and what
 * a row says. Which forms are listed and where a switch is saved are
 * `publicForms.test.ts`'s; here the list read, the metadata client and the
 * package list are faked, and `t` echoes the KEY and its values.
 */

import '@testing-library/jest-dom/vitest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { MemoryRouter, useLocation } from 'react-router-dom';
// First loads of the source's dynamic imports, paid here at collection (`check:test-source-alias`).
import '@objectstack/spec/kernel';

const fake = vi.hoisted(() => ({
  items: [] as unknown[],
  listed: [] as string[],
  layeredTypes: [] as string[],
  listFails: null as string | null,
  layered: (_name: string, _packageId?: string): { code?: unknown; effective?: unknown; draft?: unknown } => ({}),
  packages: new Map<string, { writable: boolean; manifest: { id: string; version?: string } }>(),
  save: undefined as unknown as (...args: unknown[]) => Promise<unknown>,
  toast: { success: (..._args: unknown[]) => undefined, error: (..._args: unknown[]) => undefined },
  /** What `readAfterSubmitSources` answers (objectstack#40327), and the failure it throws instead when set. */
  routing: {} as Record<string, unknown>,
  routingFails: null as string | null,
}));

vi.mock('@object-ui/i18n', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useObjectTranslation: () => ({
    t: (key: string, values?: Record<string, unknown>) => (values ? `«${key}» ${JSON.stringify(values)}` : `«${key}»`),
    language: 'en',
  }),
}));
vi.mock('sonner', () => ({ toast: fake.toast }));
vi.mock('../../providers/AdapterProvider.js', () => {
  // One adapter for the whole run, as the provider holds one: the page re-reads when it changes.
  const adapter = {
    getClient: () => ({
      meta: {
        getItems: async (type: string) => {
          fake.listed.push(type);
          if (fake.listFails) throw new Error(fake.listFails);
          return { items: fake.items };
        },
      },
    }),
  };
  return { useAdapter: () => adapter };
});
vi.mock('@object-ui/react', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useMetadata: () => ({ objects: [{ name: 'crm_lead', label: 'Lead' }] }),
}));
vi.mock('../metadata-admin/useMetadata.js', async (importOriginal) => {
  const client = {
    layered: async (type: string, name: string, options?: { packageId?: string }) => {
      fake.layeredTypes.push(type);
      return fake.layered(name, options?.packageId);
    },
    save: (...args: unknown[]) => fake.save(...args),
    publish: async () => ({}),
    reset: async () => ({}),
  };
  return { ...(await importOriginal<Record<string, unknown>>()), useMetadataClient: () => client };
});
// [#40327] Where a submission goes is read through the data door and the
// engine's status; faked here at the one reader, so no test reaches a socket.
vi.mock('./publicForms.js', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  readAfterSubmitSources: async () => {
    if (fake.routingFails) throw new Error(fake.routingFails);
    return fake.routing;
  },
}));
vi.mock('../studio-design/packageSummaryRead.js', () => ({
  fetchListedPackageSummaries: async () => fake.packages,
}));

import { MePermissionsProvider, type MePermissionsAuthenticatedResponse } from '@object-ui/permissions';
import { readSetupArrival } from '../studio-design/setupCounterpart';
import { AFTER_SUBMIT_RECIPE_URL, PublicFormsSetupPage } from './PublicFormsSetupPage';

const sharing = (enabled?: boolean) => ({
  ...(enabled === undefined ? {} : { enabled }),
  allowAnonymous: true,
  publicLink: 'contact-us',
});
/** A `form` item (ADR-0159): its body at the top level. */
const form = (enabled: boolean | undefined, extra: Record<string, unknown> = {}) => ({
  name: 'web_to_lead',
  object: 'crm_lead',
  label: 'Contact us',
  _packageId: 'crm',
  title: 'Contact us',
  sharing: sharing(enabled),
  ...extra,
});

function served(systemPermissions: string[]): MePermissionsAuthenticatedResponse {
  return {
    authenticated: true,
    userId: 'admin',
    tenantId: 'org1',
    positions: [],
    hasAnyQueue: false,
    objectsUsingQueues: [],
    permissionSets: [],
    objects: {},
    fields: {},
    systemPermissions,
  } as MePermissionsAuthenticatedResponse;
}

/** Where the page is now, and the navigation's state. */
function Where() {
  const { pathname, state } = useLocation();
  return <span data-testid="where">{JSON.stringify({ pathname, state })}</span>;
}

function host(systemPermissions: string[], address = '/') {
  return ({ children }: { children: ReactNode }) => (
    <MemoryRouter initialEntries={[address]}>
      <Where />
      <MePermissionsProvider initialPermissions={served(systemPermissions)}>{children}</MePermissionsProvider>
    </MemoryRouter>
  );
}

const ADMIN = ['manage_platform_settings', 'manage_metadata'];

beforeEach(() => {
  fake.items = [];
  fake.listed = [];
  fake.layeredTypes = [];
  fake.listFails = null;
  fake.layered = () => ({});
  fake.packages = new Map();
  fake.save = async () => ({});
  fake.toast.success = vi.fn();
  fake.toast.error = vi.fn();
  fake.routing = { declaredRules: [], ruleActivation: new Map(), organizationRules: [], flows: [], flowStates: [] };
  fake.routingFails = null;
});
afterEach(cleanup);

describe('PublicFormsSetupPage', () => {
  it('without the Setup capability: says so and lists nothing', async () => {
    fake.items = [form(true)];
    render(<PublicFormsSetupPage />, { wrapper: host(['manage_metadata']) });
    expect(await screen.findByTestId('public-forms-not-allowed')).toHaveTextContent('«publicFormsSetup.notAllowed»');
    expect(screen.queryByTestId('public-forms-table')).toBeNull();
  });

  it('without the metadata capability the server asks for every switch: lists the forms, says why the switches are off-limits', async () => {
    fake.items = [form(true)];
    fake.packages.set('crm', { writable: true, manifest: { id: 'crm' } });
    render(<PublicFormsSetupPage />, { wrapper: host(['manage_platform_settings']) });
    expect(await screen.findByTestId('public-form-row-web_to_lead')).toHaveAttribute('data-on', 'true');
    // [#37087] The list is the effective `form` read.
    expect(fake.listed).toEqual(['form']);
    expect(screen.getByTestId('public-forms-no-switch')).toHaveTextContent('«publicFormsSetup.noSwitchPermission»');
    expect(screen.getByTestId('public-form-switch-web_to_lead')).toBeDisabled();
  });

  // objectstack#47393 — an empty list leads on: to Studio's forms for whoever may open Studio.
  it('with no form: links to the forms in Studio for a reader who may open Studio', async () => {
    render(<PublicFormsSetupPage />, { wrapper: host([...ADMIN, 'studio.access']) });
    const empty = await screen.findByTestId('public-forms-empty');
    expect(empty).toHaveTextContent('«publicFormsSetup.emptyBody»');
    expect(within(empty).getByRole('link', { name: '«publicFormsSetup.emptyAction»' })).toHaveAttribute('href', '/studio/~all/metadata/form');
  });

  it('with no form: a reader who may not open Studio is told whom to ask, and gets no link', async () => {
    render(<PublicFormsSetupPage />, { wrapper: host(ADMIN) });
    const empty = await screen.findByTestId('public-forms-empty');
    expect(empty).toHaveTextContent('«publicFormsSetup.emptyBodyNoStudio»');
    expect(within(empty).queryByRole('link')).toBeNull();
  });

  // objectstack#40303 — a form with no label or title is listed by its object's
  // label, never by its first section's heading.
  it('links to Studio in the header and on each row for a reader who may open it (objectstack#47493)', async () => {
    fake.items = [form(true), form(true, { name: 'loose', _packageId: undefined, sharing: { ...sharing(true), publicLink: 'loose' } })];
    render(<PublicFormsSetupPage />, { wrapper: host([...ADMIN, 'studio.access']) });
    await waitFor(() => expect(screen.getByTestId('public-form-design-web_to_lead')).toHaveAttribute('href', '/studio/crm/metadata/form/web_to_lead'));
    expect(screen.getByTestId('public-forms-new-in-studio')).toHaveAttribute('href', '/studio/~all/metadata/form');
    // A form that names no package has nowhere in Studio to open.
    expect(screen.getByTestId('public-form-row-loose')).toBeInTheDocument();
    expect(screen.queryByTestId('public-form-design-loose')).toBeNull();
    expect(screen.queryByTestId('studio-return')).toBeNull();
  });

  it.each(['public-form-design-web_to_lead', 'public-forms-new-in-studio'])('%s tells Studio which page to come back to', async (link) => {
    fake.items = [form(true)];
    const page = '/apps/setup/component/forms/public-forms';
    render(<PublicFormsSetupPage />, { wrapper: host([...ADMIN, 'studio.access'], page) });
    fireEvent.click(await screen.findByTestId(link));
    const now = JSON.parse(screen.getByTestId('where').textContent!);
    expect(now.pathname).toMatch(/^\/studio\//);
    expect(readSetupArrival(now.state)).toBe(page);
  });

  it('has no link to Studio for a reader who may not open it', async () => {
    fake.items = [form(true)];
    render(<PublicFormsSetupPage />, { wrapper: host(ADMIN, '/?studio=%2Fstudio%2Fcrm%2Fmetadata%2Fform') });
    await screen.findByTestId('public-form-row-web_to_lead');
    for (const id of ['public-form-design-web_to_lead', 'public-forms-new-in-studio', 'studio-return']) expect(screen.queryByTestId(id)).toBeNull();
  });

  it('goes back to the Studio page that opened it (objectstack#47493)', async () => {
    fake.items = [form(true)];
    const from = '/studio/crm/metadata/form/web_to_lead';
    render(<PublicFormsSetupPage />, { wrapper: host([...ADMIN, 'studio.access'], `/?studio=${encodeURIComponent(from)}`) });
    await waitFor(() => expect(screen.getByTestId('studio-return')).toHaveAttribute('data-target', from));
    // The way back stands in place of the way in, as an arrow (objectstack#47693).
    expect(screen.getByTestId('studio-return').querySelector('.lucide-arrow-left')).not.toBeNull();
    expect(screen.queryByTestId('public-forms-new-in-studio')).toBeNull();
    // A row's own link opens that form's editor, which is another place.
    expect(screen.getByTestId('public-form-design-web_to_lead')).toBeInTheDocument();
  });

  it('an empty page Studio opened has the way back alone', async () => {
    fake.items = [];
    render(<PublicFormsSetupPage />, { wrapper: host([...ADMIN, 'studio.access'], '/?studio=%2Fstudio%2F~all%2Fmetadata%2Fform') });
    await waitFor(() => expect(screen.getByTestId('studio-return')).toBeInTheDocument());
    expect(screen.getByTestId('public-forms-empty')).toBeInTheDocument();
    expect(screen.queryByTestId('public-forms-empty-studio')).toBeNull();
  });

  it('names a form with no label or title by its object, not its first section', async () => {
    fake.items = [form(true, { label: undefined, title: undefined, sections: [{ name: 'about', label: 'About you', fields: [] }] })];
    fake.packages.set('crm', { writable: true, manifest: { id: 'crm' } });
    render(<PublicFormsSetupPage />, { wrapper: host(ADMIN) });
    const row = await screen.findByTestId('public-form-row-web_to_lead');
    expect(within(row).getAllByRole('cell')[0]).toHaveTextContent('Lead');
    expect(row).not.toHaveTextContent('About you');
  });

  for (const [how, enabled] of [['enabled: false', false], ['no enabled', undefined]] as const) {
    it(`(${how}) shows a form its installed app ships switched off as off, even when an override switches it on`, async () => {
      const base = form(enabled);
      const override = { ...form(true), _packageId: undefined, overrides: { package: 'crm', basedOn: '3.0.0' } };
      fake.items = [{ ...override, _packageId: 'crm' }];
      fake.layered = () => ({ code: base, effective: override });
      fake.packages.set('crm', { writable: false, manifest: { id: 'crm', version: '3.0.0' } });
      render(<PublicFormsSetupPage />, { wrapper: host(ADMIN) });
      const row = await screen.findByTestId('public-form-row-web_to_lead');
      await waitFor(() => expect(row).toHaveAttribute('data-on', 'false'));
      expect(row).toHaveAttribute('data-shipped-off', 'true');
      expect(screen.getByTestId('public-form-shipped-off-web_to_lead')).toHaveTextContent('«publicFormsSetup.shippedOff»');
      expect(screen.getByTestId('public-form-switch-web_to_lead')).toBeDisabled();
      // [#37087] The app's own document is the `form` layered read's.
      expect(fake.layeredTypes.every((type) => type === 'form')).toBe(true);
    });
  }

  it('a list read that fails says so in business words, never the server\'s own message', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    fake.listFails = 'GET /api/v1/meta/form failed: ECONNRESET upstream';
    render(<PublicFormsSetupPage />, { wrapper: host(ADMIN) });
    const alert = await screen.findByTestId('public-forms-load-failed');
    expect(alert).toHaveTextContent('«publicFormsSetup.loadFailed»');
    expect(alert).not.toHaveTextContent('ECONNRESET');
    warn.mockRestore();
  });

  it('a form whose app\'s document cannot be read is not shown as on', async () => {
    fake.items = [form(true)];
    fake.layered = () => {
      throw new Error('503');
    };
    fake.packages.set('crm', { writable: false, manifest: { id: 'crm', version: '3.0.0' } });
    render(<PublicFormsSetupPage />, { wrapper: host(ADMIN) });
    const row = await screen.findByTestId('public-form-row-web_to_lead');
    await waitFor(() => expect(row).toHaveAttribute('data-unknown', 'true'));
    expect(row).toHaveAttribute('data-on', 'false');
    expect(screen.getByTestId('public-form-unknown-web_to_lead')).toHaveTextContent('«publicFormsSetup.statusUnknown»');
    // Not knowing whether it is live, the page offers no switch: Refresh reads it again.
    expect(screen.getByTestId('public-form-switch-web_to_lead')).toBeDisabled();
  });

  it('a switch over a pending draft says so and does not read as done', async () => {
    fake.items = [form(true)];
    fake.layered = () => ({ code: form(true), effective: form(true) });
    fake.packages.set('crm', { writable: true, manifest: { id: 'crm' } });
    fake.save = async () => {
      throw Object.assign(new Error('conflict'), { status: 409, code: 'METADATA_CONFLICT' });
    };
    render(<PublicFormsSetupPage />, { wrapper: host(ADMIN) });
    fireEvent.click(await screen.findByTestId('public-form-switch-web_to_lead'));
    await waitFor(() => expect(fake.toast.error).toHaveBeenCalledWith(expect.stringContaining('«publicFormsSetup.pendingDraft»')));
    expect(fake.toast.success).not.toHaveBeenCalled();
    expect(screen.getByTestId('public-form-row-web_to_lead')).toHaveAttribute('data-on', 'true');
  });

  it('a switch the server refuses is told in business words, never the server\'s own message', async () => {
    fake.items = [form(true)];
    fake.layered = () => ({ code: form(true), effective: form(true) });
    fake.packages.set('crm', { writable: true, manifest: { id: 'crm' } });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    for (const [status, sentence] of [
      [403, '«publicFormsSetup.refusalForbidden»'],
      [500, '«publicFormsSetup.refusalServer»'],
    ] as const) {
      (fake.toast.error as ReturnType<typeof vi.fn>).mockClear();
      fake.save = async () => {
        throw Object.assign(new Error('Capability manage_metadata required for PUT /meta/form/web_to_lead'), { status });
      };
      const { unmount } = render(<PublicFormsSetupPage />, { wrapper: host(ADMIN) });
      fireEvent.click(await screen.findByTestId('public-form-switch-web_to_lead'));
      await waitFor(() => expect(fake.toast.error).toHaveBeenCalledTimes(1));
      const [said] = (fake.toast.error as ReturnType<typeof vi.fn>).mock.calls[0] as [string];
      expect(said).toContain('«publicFormsSetup.switchFailed»');
      expect(said).toContain(sentence);
      expect(said).not.toContain('Capability');
      unmount();
    }
    warn.mockRestore();
  });

  describe('[#37087] a switch-on refused because another form holds the address (409 FORM_ADDRESS_TAKEN)', () => {
    /**
     * The server's refusal, as the metadata client throws it: the raw body on
     * `body`, the holder in its `details` (#38626), in RestServer's flat
     * spelling or, `nested`, the dispatcher's.
     */
    const addressTaken = (holderOf: { name: string; packageId: string | null } | null = { name: 'crm_lead.newsletter', packageId: 'crm' }, nested = false) => {
      const message = "The form 'web_to_lead' cannot open the public address '/forms/contact-us': the form 'crm_lead.newsletter' of the package 'crm' holds it.";
      const details = holderOf ? { details: { holder: holderOf } } : {};
      const body = nested
        ? { success: false, error: { code: 'FORM_ADDRESS_TAKEN', message, ...details } }
        : { error: message, code: 'FORM_ADDRESS_TAKEN', ...details };
      return Object.assign(new Error(message), { status: 409, code: 'FORM_ADDRESS_TAKEN', body });
    };
    /** The form that holds the address: on, at the same slug. */
    const holder = (extra: Record<string, unknown> = {}) =>
      form(true, { name: 'crm_lead.newsletter', label: 'Newsletter signup', title: 'Newsletter signup', ...extra });

    const said = () => ((fake.toast.error as ReturnType<typeof vi.fn>).mock.calls[0] as [string])[0];

    it('names both forms: the one being switched on and the one that holds its address', async () => {
      fake.items = [form(false), holder()];
      fake.layered = () => ({ code: form(false), effective: form(false) });
      fake.packages.set('crm', { writable: true, manifest: { id: 'crm' } });
      fake.save = async () => {
        throw addressTaken();
      };
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
      render(<PublicFormsSetupPage />, { wrapper: host(ADMIN) });
      const row = await screen.findByTestId('public-form-row-web_to_lead');
      expect(row).toHaveAttribute('data-on', 'false');
      fake.listed = [];
      fireEvent.click(screen.getByTestId('public-form-switch-web_to_lead'));
      await waitFor(() => expect(fake.toast.error).toHaveBeenCalledTimes(1));
      // One sentence, both names: the switched form in the frame, the holder in the reason.
      expect(said()).toBe(
        '«publicFormsSetup.switchFailed» ' +
          JSON.stringify({ name: 'Contact us', message: '«publicFormsSetup.refusalAddressTaken» {"holder":"Newsletter signup"}' }),
      );
      // Never the server's own message; that goes to the console log.
      expect(said()).not.toContain('cannot open the public address');
      expect(said()).not.toContain('refusalServer');
      expect(warn).toHaveBeenCalled();
      // The holder is read from the refusal: the environment's forms are not read again.
      expect(fake.listed).toEqual([]);
      // Nothing was switched: the row stays off and no success is said.
      expect(fake.toast.success).not.toHaveBeenCalled();
      expect(screen.getByTestId('public-form-row-web_to_lead')).toHaveAttribute('data-on', 'false');
      await waitFor(() => expect(screen.getByTestId('public-form-switch-web_to_lead')).not.toBeDisabled());
      warn.mockRestore();
    });

    it('two forms shown under one name are told apart by the holder\'s package name, never an item name or package id', async () => {
      fake.items = [form(false), holder({ label: 'Contact us', title: 'Contact us', _packageId: 'support' })];
      fake.packages.set('support', { id: 'support', name: 'Support desk', writable: true, manifest: { id: 'support', name: 'Support desk' } } as never);
      fake.layered = () => ({ code: form(false), effective: form(false) });
      fake.packages.set('crm', { writable: true, manifest: { id: 'crm' } });
      fake.save = async () => {
        throw addressTaken({ name: 'crm_lead.newsletter', packageId: 'support' }, true);
      };
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
      render(<PublicFormsSetupPage />, { wrapper: host(ADMIN) });
      fireEvent.click(await screen.findByTestId('public-form-switch-web_to_lead'));
      await waitFor(() => expect(fake.toast.error).toHaveBeenCalledTimes(1));
      // The dispatcher's nested envelope names the holder the same way.
      expect(said()).toContain('«publicFormsSetup.refusalAddressTaken» {\\"holder\\":\\"Contact us (Support desk)\\"}');
      expect(said()).not.toContain('crm_lead.newsletter');
      expect(said()).not.toContain('(support)');
      warn.mockRestore();
    });

    it('[#38626] a stale list: the holder is the one the refusal names, not the form the list last saw at the address', async () => {
      // The list was read while `crm_lead.newsletter` sat at `contact-us`; since then it moved to `newsletter`
      // and `crm_lead.signup` took `contact-us`. The refusal names `crm_lead.signup`.
      const moved = holder({ sharing: { enabled: true, allowAnonymous: true, publicLink: 'contact-us' } });
      const signup = form(true, { name: 'crm_lead.signup', label: 'Event signup', title: 'Event signup', sharing: { enabled: false, allowAnonymous: true, publicLink: 'events' } });
      fake.items = [form(false), moved, signup];
      fake.layered = () => ({ code: form(false), effective: form(false) });
      fake.packages.set('crm', { writable: true, manifest: { id: 'crm' } });
      fake.save = async () => {
        throw addressTaken({ name: 'crm_lead.signup', packageId: 'crm' });
      };
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
      render(<PublicFormsSetupPage />, { wrapper: host(ADMIN) });
      fireEvent.click(await screen.findByTestId('public-form-switch-web_to_lead'));
      await waitFor(() => expect(fake.toast.error).toHaveBeenCalledTimes(1));
      expect(said()).toContain('«publicFormsSetup.refusalAddressTaken» {\\"holder\\":\\"Event signup\\"}');
      expect(said()).not.toContain('Newsletter signup');
      warn.mockRestore();
    });

    it('with no holder in the refusal, says another form holds the address and names none, never the generic server sentence', async () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
      for (const how of ['the refusal carries no holder', 'the holder is not a holder'] as const) {
        (fake.toast.error as ReturnType<typeof vi.fn>).mockClear();
        fake.items = [form(false), holder()];
        fake.layered = () => ({ code: form(false), effective: form(false) });
        fake.packages.set('crm', { writable: true, manifest: { id: 'crm' } });
        fake.save = async () => {
          throw how === 'the refusal carries no holder' ? addressTaken(null) : addressTaken({ name: '', packageId: 'crm' });
        };
        const { unmount } = render(<PublicFormsSetupPage />, { wrapper: host(ADMIN) });
        fireEvent.click(await screen.findByTestId('public-form-switch-web_to_lead'));
        await waitFor(() => expect(fake.toast.error).toHaveBeenCalledTimes(1));
        expect(said(), how).toBe(
          '«publicFormsSetup.switchFailed» ' +
            JSON.stringify({ name: 'Contact us', message: '«publicFormsSetup.refusalAddressTakenUnknown»' }),
        );
        unmount();
      }
      warn.mockRestore();
    });

    it('CONTROL: another 409 is not read as an address clash', async () => {
      fake.items = [form(false), holder()];
      fake.layered = () => ({ code: form(false), effective: form(false) });
      fake.packages.set('crm', { writable: true, manifest: { id: 'crm' } });
      fake.save = async () => {
        throw Object.assign(new Error('conflict'), { status: 409, code: 'SOMETHING_ELSE' });
      };
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
      render(<PublicFormsSetupPage />, { wrapper: host(ADMIN) });
      fireEvent.click(await screen.findByTestId('public-form-switch-web_to_lead'));
      await waitFor(() => expect(fake.toast.error).toHaveBeenCalledTimes(1));
      expect(said()).toContain('«publicFormsSetup.refusalServer»');
      expect(said()).not.toContain('refusalAddressTaken');
      warn.mockRestore();
    });
  });
});

describe('[#40327] each row says where a submission goes', () => {
  const tellOwner = (name: string, label: string) => ({
    name,
    label,
    nodes: [
      { id: 'start', type: 'start', config: { objectName: 'crm_lead', triggerType: 'record-after-create' } },
      { id: 'tell', type: 'notify', config: {} },
    ],
  });
  const line = async () => {
    render(<PublicFormsSetupPage />, { wrapper: host(ADMIN) });
    return screen.findByTestId('public-form-after-submit-web_to_lead');
  };
  const howTo = () => screen.queryByTestId('public-form-after-submit-howto-web_to_lead');

  beforeEach(() => {
    fake.items = [form(true)];
    fake.packages.set('crm', { writable: true, manifest: { id: 'crm' } });
  });

  it('nothing routes the object: no assignment rule, no notification flow, and the recipe\'s link', async () => {
    const el = await line();
    expect(el).toHaveTextContent(
      '«publicFormsSetup.afterSubmit» ' +
        JSON.stringify({ owner: '«publicFormsSetup.afterSubmitNoRule»', notify: '«publicFormsSetup.afterSubmitNoFlow»' }),
    );
    expect(howTo()).toHaveAttribute('href', AFTER_SUBMIT_RECIPE_URL);
    expect(howTo()).toHaveAttribute('target', '_blank');
    expect(howTo()).toHaveTextContent('«publicFormsSetup.afterSubmitHowTo»');
  });

  it('a rule only: names the rules, says no flow tells anyone, keeps the link', async () => {
    fake.routing = {
      ...fake.routing,
      organizationRules: [
        { name: 'web_leads', label: 'Web leads', object_name: 'crm_lead', active: true },
        { name: 'events', label: 'Event leads', object_name: 'crm_lead', active: true },
      ],
    };
    const el = await line();
    expect(el).toHaveTextContent(
      JSON.stringify({
        owner: '«publicFormsSetup.afterSubmitRules» {"names":"Event leads and Web leads"}',
        notify: '«publicFormsSetup.afterSubmitNoFlow»',
      }),
    );
    expect(howTo()).toBeInTheDocument();
  });

  it('a flow only: says no rule assigns an owner, names the flow, keeps the link', async () => {
    fake.routing = { ...fake.routing, flows: [tellOwner('tell', 'Tell sales')], flowStates: [{ name: 'tell', enabled: true }] };
    const el = await line();
    expect(el).toHaveTextContent(
      JSON.stringify({
        owner: '«publicFormsSetup.afterSubmitNoRule»',
        notify: '«publicFormsSetup.afterSubmitFlows» {"names":"Tell sales"}',
      }),
    );
    expect(howTo()).toBeInTheDocument();
  });

  it('both: names the rule and the flow, and offers no link', async () => {
    fake.routing = {
      ...fake.routing,
      declaredRules: [{ name: 'lead_rr', label: 'Leads to sales', object: 'crm_lead' }],
      flows: [tellOwner('tell', 'Tell sales')],
      flowStates: [{ name: 'tell', enabled: true }],
    };
    const el = await line();
    expect(el).toHaveTextContent(
      JSON.stringify({
        owner: '«publicFormsSetup.afterSubmitRules» {"names":"Leads to sales"}',
        notify: '«publicFormsSetup.afterSubmitFlows» {"names":"Tell sales"}',
      }),
    );
    expect(howTo()).not.toBeInTheDocument();
  });

  it('a read that fails says the line cannot be read, never "nothing", and the page still works', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    fake.routingFails = 'GET /data/sys_assignment_rule: HTTP 503';
    const el = await line();
    expect(el).toHaveAttribute('data-unreadable', 'true');
    expect(el).toHaveTextContent('«publicFormsSetup.afterSubmitUnreadable»');
    expect(el).not.toHaveTextContent('afterSubmitNoRule');
    expect(el).not.toHaveTextContent('503');
    expect(howTo()).toBeInTheDocument();
    expect(screen.getByTestId('public-form-row-web_to_lead')).toHaveAttribute('data-on', 'true');
    expect(screen.getByTestId('public-form-switch-web_to_lead')).not.toBeDisabled();
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });
});
