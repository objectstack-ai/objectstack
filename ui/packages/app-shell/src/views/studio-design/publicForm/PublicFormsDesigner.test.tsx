// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#36444, objectstack#37087 — Studio's `form` editor, over a
 * metadata client double: the HotCRM acceptance walk on the CRM example's lead
 * form, read and written as a `form` item (ADR-0159).
 *
 *  - editing an installed app's form (make Phone required, remove Title, change
 *    the title) saves a draft in its customization package, declaring the
 *    override, then publishes it there; the app's own package is never written;
 *  - an old-shape form (served through the projection, with `data`) is saved
 *    as a `form` item without it;
 *  - removing a field the object requires is refused, with the reason;
 *  - a new form (four fields) is drafted where the editor is open;
 *  - an address another form uses is refused, and nothing can be saved;
 *  - the preview renders the form being edited;
 *  - a form the app ships cannot be deleted; a form of a writable package can;
 *  - a new form's name may be no other form's;
 *  - the editor has no switch: a save and a publish carry the form's sharing as
 *    stored at that time (a form Setup switched off stays off), and write
 *    nothing when it cannot be read;
 *  - the server's address refusal its own check missed (`409
 *    FORM_ADDRESS_TAKEN`) is shown as the address clash, and any other `409`
 *    as a pending draft;
 *  - (objectstack#39422) a field the public address never serves (a user
 *    lookup) is not offered, is flagged when on the form and is left out of
 *    the preview; the preview draws the live page's buttons (Submit, no
 *    Cancel); a blank after-submit message shows what a visitor sees.
 *  - (objectstack#43645) Discard asks first and says what goes, the saved draft
 *    included; keep editing keeps it all; with nothing to lose it is off.
 *
 *  - (objectstack#47493) beside the title it says whether the published form
 *    takes submissions, whatever the draft says, with the link to its switch in
 *    Setup for a reader who may open it; the link asks before it drops an edit.
 *
 * The runtime form renderer is stubbed: it renders the sections it is given.
 */

import '@testing-library/jest-dom/vitest';
import { afterEach, describe, expect, it, vi } from 'vitest';
// The source under test loads this on first use; loaded here, no case's time limit pays for it.
import '@objectstack/spec/kernel';
import '@objectstack/metadata-core';
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import React from 'react';
import { MemoryRouter, useLocation } from 'react-router-dom';
// First loads of the source's dynamic imports, paid here at collection (`check:test-source-alias`).
import '@objectstack/spec/kernel';

vi.mock('@object-ui/plugin-form', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  ObjectForm: ({
    schema,
  }: {
    schema: { sections: Array<{ label?: string; fields: Array<{ field: string; required?: boolean }> }>; showCancel?: boolean; showSubmit?: boolean; submitText?: string };
  }) => (
    <div data-testid="preview-form">
      <span data-testid="preview-buttons" data-cancel={schema.showCancel === false ? 'no' : 'yes'} data-submit={schema.showSubmit === false ? 'no' : 'yes'}>
        {schema.submitText}
      </span>
      {schema.sections.map((s, i) => (
        <section key={i} data-testid="preview-section">
          {s.label && <h4>{s.label}</h4>}
          {s.fields.map((f) => (
            <span key={f.field} data-testid={`preview-field-${f.field}`} data-required={f.required ? 'true' : 'false'}>
              {f.field}
            </span>
          ))}
        </section>
      ))}
    </div>
  ),
}));
/** The live-metadata pulse, sent by a test (objectstack#48074). */
const pulse = vi.hoisted(() => new Set<() => void>());
vi.mock('../../../assistant/assistantBus.js', () => ({
  emitMetadataRefresh: vi.fn(),
  subscribeMetadataRefresh: (listener: () => void) => {
    pulse.add(listener);
    return () => pulse.delete(listener);
  },
}));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }));
/** The package list the editor reads (id → entry); empty unless a test serves one. */
const servedPackages = vi.hoisted(() => ({ list: new Map<string, unknown>() }));
vi.mock('../packageSummaryRead.js', () => ({
  fetchListedPackageSummaries: async () => servedPackages.list,
}));

import { toast } from 'sonner';
import { FormSchema } from '@objectstack/spec/ui';
import { I18nProvider } from '@object-ui/i18n';
import { FormItemEditor } from './PublicFormsDesigner';
import { StudioEntryPermissionsProvider } from '../studioEntryPermissions';
import { setupCounterpartPath } from '../setupCounterpart';
import { t } from '../../metadata-admin/i18n';

afterEach(() => {
  cleanup();
  servedPackages.list = new Map();
});

const BASE = 'com.example.crm';
const PAIR = 'com.example.crm.custom';

const lead = {
  name: 'crm_lead',
  fields: {
    name: { type: 'text', label: 'Lead Name', required: true },
    company: { type: 'text', label: 'Company' },
    email: { type: 'email', label: 'Email', required: true },
    phone: { type: 'phone', label: 'Phone' },
    title: { type: 'text', label: 'Title' },
    score: { type: 'formula', label: 'Score' },
    handler: { type: 'user', label: 'Handler' },
  },
};

/** The CRM's contact-us form, as its `form` item. */
const contactUs = (): Record<string, any> => ({
  name: 'crm_lead.web_to_lead',
  object: 'crm_lead',
  type: 'simple',
  sections: [
    {
      name: 'contact_us',
      label: 'Contact us',
      columns: 1,
      fields: [{ field: 'name', required: true }, { field: 'company' }, { field: 'email', required: true }, { field: 'phone' }, { field: 'title' }],
    },
  ],
  sharing: { enabled: true, publicLink: '/forms/contact-us', allowAnonymous: true },
});

const drafted = {
  name: 'crm_lead.event_rsvp',
  object: 'crm_lead',
  label: 'Event RSVP',
  sections: [{ name: 'main', fields: [{ field: 'name', required: true }, { field: 'email', required: true }] }],
  sharing: { enabled: true, publicLink: '/forms/event-rsvp', allowAnonymous: true },
};

function clientDouble(opts: { owner?: string; appDoc?: Record<string, unknown> } = {}) {
  const owner = opts.owner ?? BASE;
  const appDoc = opts.appDoc ?? contactUs();
  // What is stored now: the served contact-us form (Setup may switch it meanwhile), and the drafts saved.
  // The served form is read at the package that ships it (a read at a customization package finds no served item there).
  const stored = {
    served: { ...appDoc, _packageId: owner } as Record<string, any>,
    drafts: new Map<string, Record<string, any>>([['crm_lead.event_rsvp', drafted]]),
    /** A layered read fails (the server is unreachable). */
    readsFail: false,
  };
  const client = {
    stored,
    list: vi.fn(async () => [
      stored.served,
      { name: 'crm_lead.quick_add', object: 'crm_lead', sections: [], _packageId: owner },
      { ...contactUs(), name: 'crm_account.signup', object: 'crm_account', sharing: { enabled: false, allowAnonymous: true, publicLink: '/forms/signup' }, _packageId: owner },
    ]),
    listDrafts: vi.fn(async () => [{ type: 'form', name: 'crm_lead.event_rsvp', packageId: owner }]),
    getDraft: vi.fn(async (_t: string, name: string) => stored.drafts.get(name) ?? null),
    get: vi.fn(async (type: string, name: string) => (type === 'object' && name === 'crm_lead' ? lead : null)),
    layered: vi.fn(async (_t: string, name: string, options?: { packageId?: string }) => {
      if (stored.readsFail) throw new Error('503 Service Unavailable');
      const draft = stored.drafts.get(name) ?? null;
      if (name !== 'crm_lead.web_to_lead') return { code: null, effective: null, draft };
      const atOwner = options?.packageId === undefined || options.packageId === owner;
      return { code: atOwner ? appDoc : null, effective: atOwner ? stored.served : null, draft };
    }),
    save: vi.fn(async (_t: string, name: string, body: Record<string, any>) => {
      stored.drafts.set(name, body);
      return {};
    }),
    publish: vi.fn(async () => ({})),
    reset: vi.fn(async () => ({})),
  };
  return client;
}

/** Setup switches the served contact-us form on or off. */
function switchServed(client: ReturnType<typeof clientDouble>, enabled: boolean) {
  const served = client.stored.served;
  client.stored.served = { ...served, sharing: { ...served.sharing, enabled } };
}

const customization = () => ({
  base: BASE,
  baseLabel: 'CRM',
  basedOn: '4.0.0',
  walled: false,
  pairId: null,
  ensure: vi.fn(async () => PAIR),
  ensurePackage: vi.fn(),
  marks: { state: 'loaded' } as never,
});

/** Where the editor is open, and where the page is now. */
const AT = '/studio/com.example.crm/metadata/form/crm_lead.web_to_lead';
function Where() {
  const { pathname, search } = useLocation();
  return <span data-testid="where">{`${pathname}${search}`}</span>;
}

function renderEditor(client: ReturnType<typeof clientDouble>, extra: Partial<React.ComponentProps<typeof FormItemEditor>> = {}, permissions?: readonly string[]) {
  const onDraftSaved = vi.fn();
  const onCreated = vi.fn();
  const onDeleted = vi.fn();
  // The router: the publish question reads the public form route from it.
  // The console's provider is the editor's host: the preview's button and the
  // after-submit hint read the live page's own texts from it.
  render(
    <I18nProvider config={{ defaultLanguage: 'en', detectBrowserLanguage: false }} persistLanguage={false}>
      <StudioEntryPermissionsProvider value={permissions}>
      <MemoryRouter initialEntries={[AT]}>
      <Where />
      <FormItemEditor
      name="crm_lead.web_to_lead"
      client={client as never}
      packageId={BASE}
      readOnly
      customization={customization() as never}
      publishNonce={0}
      onDraftSaved={onDraftSaved}
      onCreated={onCreated}
      onDeleted={onDeleted}
      locale="en"
      previewDataSource={null}
      objects={[{ name: 'crm_lead', label: 'Lead' }, { name: 'crm_account', label: 'Account' }]}
      formRoute="/f"
      {...extra}
    />
      </MemoryRouter>
      </StudioEntryPermissionsProvider>
    </I18nProvider>,
  );
  return { onDraftSaved, onCreated, onDeleted };
}

const OWN = { readOnly: false, customization: null, packageId: 'com.acme.sales' } as const;

/** A new form of the lead object, its title typed (the address follows it). */
async function startNew(user: ReturnType<typeof userEvent.setup>, title: string) {
  await user.selectOptions(await screen.findByTestId('public-form-create-object'), 'crm_lead');
  await user.type(screen.getByTestId('public-form-create-title'), title);
}

/** Press Discard and answer its question; answers what the question said is lost. */
async function discard(user: ReturnType<typeof userEvent.setup>, answer: 'keep' | 'discard'): Promise<string | null> {
  await user.click(screen.getByTestId('public-form-discard'));
  const lost = (await screen.findByTestId('discard-question-lost')).textContent;
  await user.click(screen.getByTestId(`discard-question-${answer}`));
  await waitFor(() => expect(screen.queryByTestId('discard-question')).toBeNull());
  return lost;
}

describe('Studio form editor (objectstack#36444, objectstack#37087)', () => {
  it('edits an installed app\'s form as a customization: Phone required, Title removed, a new title; then publishes it there', async () => {
    const user = userEvent.setup();
    const client = clientDouble();
    const custom = customization();
    const { onDraftSaved } = renderEditor(client, { customization: custom as never });
    await screen.findByTestId('public-form-title');
    await screen.findByTestId('public-form-required-phone');

    await user.click(screen.getByTestId('public-form-required-phone'));
    await user.click(screen.getByTestId('public-form-remove-title'));
    const title = screen.getByTestId('public-form-title');
    await user.clear(title);
    await user.type(title, 'Talk to sales');

    // The live preview follows the edit.
    expect(screen.getByTestId('public-form-preview-title')).toHaveTextContent('Talk to sales');
    expect(screen.getByTestId('preview-field-phone')).toHaveAttribute('data-required', 'true');
    expect(screen.queryByTestId('preview-field-title')).toBeNull();

    await user.click(screen.getByTestId('public-form-save'));
    await waitFor(() => expect(client.save).toHaveBeenCalledTimes(1));
    expect(custom.ensure).toHaveBeenCalled();
    const [type, name, body, options] = client.save.mock.calls[0] as unknown as [string, string, any, any];
    expect([type, name]).toEqual(['form', 'crm_lead.web_to_lead']);
    expect(options).toMatchObject({ mode: 'draft', packageId: PAIR, surface: 'studio', ifNoneMatch: '*' });
    expect(body.overrides).toEqual({ package: BASE, basedOn: '4.0.0' });
    expect(body._packageId).toBeUndefined();
    expect(body.label).toBe('Talk to sales');
    expect(body.title).toBe('Talk to sales');
    expect(body.config).toBeUndefined();
    expect(body.sections[0].fields).toEqual([
      { field: 'name', required: true },
      { field: 'company' },
      { field: 'email', required: true },
      { field: 'phone', required: true },
    ]);
    expect(body.sharing).toEqual({ enabled: true, publicLink: '/forms/contact-us', allowAnonymous: true });
    expect(FormSchema.safeParse(body).success).toBe(true);
    expect(onDraftSaved).toHaveBeenCalledWith({ type: 'form', name: 'crm_lead.web_to_lead' });

    await user.click(await screen.findByTestId('public-form-publish'));
    await waitFor(() => expect(client.publish).toHaveBeenCalledWith('form', 'crm_lead.web_to_lead', { packageId: PAIR }));
    // Nothing is ever written to the app's own package.
    for (const call of [...client.save.mock.calls, ...client.publish.mock.calls] as unknown as unknown[][]) {
      expect(JSON.stringify(call)).not.toContain(`"packageId":"${BASE}"`);
    }
  });

  it('saves an old-shape form (served through the projection) as a `form` item, without its `data`', async () => {
    const user = userEvent.setup();
    const projected = { ...contactUs(), data: { provider: 'object', object: 'crm_lead' }, _formDefinedIn: 'view' };
    const client = clientDouble({ appDoc: projected });
    renderEditor(client);
    await user.type(await screen.findByTestId('public-form-title'), 'Contact us');
    await user.click(screen.getByTestId('public-form-save'));
    await waitFor(() => expect(client.save).toHaveBeenCalledTimes(1));
    const [type, , body] = client.save.mock.calls[0] as unknown as [string, string, any];
    expect(type).toBe('form');
    expect(body.data).toBeUndefined();
    expect(body._formDefinedIn).toBeUndefined();
    expect(FormSchema.safeParse(body).success).toBe(true);
  });

  it('refuses to remove a field the object requires, and says why', async () => {
    const user = userEvent.setup();
    renderEditor(clientDouble());
    await user.click(await screen.findByTestId('public-form-remove-email'));
    expect(screen.getByTestId('public-form-notice')).toHaveTextContent('“Email” cannot be removed: the object requires it');
    expect(screen.getByTestId('public-form-field-email')).toBeInTheDocument();
    // And it stays required: its box is checked and cannot be cleared.
    expect(screen.getByTestId('public-form-required-email')).toBeChecked();
    expect(screen.getByTestId('public-form-required-email')).toBeDisabled();
  });

  it('creates a new form with four fields, drafted where the editor is open, then opens it at its own address', async () => {
    const user = userEvent.setup();
    const client = clientDouble({ owner: 'com.acme.sales' });
    const { onCreated } = renderEditor(client, { ...OWN, name: null });
    await startNew(user, 'Demo signup');
    expect(screen.getByTestId('public-form-create-address')).toHaveValue('demo-signup');
    await waitFor(() => expect(screen.getByTestId('public-form-create-confirm')).toBeEnabled());
    await user.click(screen.getByTestId('public-form-create-confirm'));

    // Starts with the fields the object requires; two more are added.
    expect(await screen.findByTestId('public-form-field-name')).toBeInTheDocument();
    expect(screen.getByTestId('public-form-field-email')).toBeInTheDocument();
    await user.selectOptions(screen.getByTestId('public-form-add-field-main'), 'company');
    await user.selectOptions(screen.getByTestId('public-form-add-field-main'), 'phone');
    // A formula is never offered.
    expect(within(screen.getByTestId('public-form-add-field-main')).queryByText('Score')).toBeNull();

    await user.click(screen.getByTestId('public-form-save'));
    await waitFor(() => expect(client.save).toHaveBeenCalledTimes(1));
    const [type, name, body, options] = client.save.mock.calls[0] as unknown as [string, string, any, any];
    expect([type, name]).toEqual(['form', 'crm_lead.demo_signup']);
    expect(options).toMatchObject({ mode: 'draft', packageId: 'com.acme.sales', ifNoneMatch: '*' });
    expect(body).toMatchObject({ name: 'crm_lead.demo_signup', object: 'crm_lead', label: 'Demo signup' });
    expect(body.sections[0].fields.map((f: { field: string }) => f.field)).toEqual(['name', 'email', 'company', 'phone']);
    expect(body.sharing).toEqual({ enabled: true, allowAnonymous: true, publicLink: '/forms/demo-signup' });
    expect(body.overrides).toBeUndefined();
    expect(FormSchema.safeParse(body).success).toBe(true);
    expect(onCreated).toHaveBeenCalledWith('crm_lead.demo_signup', 'com.acme.sales');
  });

  it('refuses an address another form uses, switched off or not, and saves nothing', async () => {
    const user = userEvent.setup();
    const client = clientDouble();
    renderEditor(client, { name: null });
    await startNew(user, 'Contact us');
    await waitFor(() =>
      expect(screen.getByTestId('public-form-create-address-problem')).toHaveTextContent('Another form already uses this address'),
    );
    expect(screen.getByTestId('public-form-create-confirm')).toBeDisabled();
    // The address of a switched-off form of another object is taken too.
    await user.clear(screen.getByTestId('public-form-create-address'));
    await user.type(screen.getByTestId('public-form-create-address'), 'signup');
    expect(screen.getByTestId('public-form-create-confirm')).toBeDisabled();
    cleanup();

    // An existing form moved onto another's address cannot be saved.
    renderEditor(client);
    const address = await screen.findByTestId('public-form-address');
    await waitFor(() => expect(client.getDraft).toHaveBeenCalled());
    await user.clear(address);
    await user.type(address, 'event-rsvp');
    // The holder is named by its title, never its item name.
    const problem = await screen.findByTestId('public-form-address-problem');
    expect(problem).toHaveTextContent('The form “Event RSVP” already uses this address.');
    expect(problem).not.toHaveTextContent('crm_lead.event_rsvp');
    expect(screen.getByTestId('public-form-save')).toBeDisabled();
    expect(client.save).not.toHaveBeenCalled();
  });

  it('names a holder that shares the open form\'s title by its package\'s name, never an item name or package id', async () => {
    const user = userEvent.setup();
    const client = clientDouble();
    servedPackages.list = new Map([['com.example.support', { id: 'com.example.support', name: 'Support desk', writable: true, manifest: {} }]]);
    const listed = await client.list();
    client.list.mockResolvedValue([
      ...listed,
      // objectstack#40303 — the open form has no label or title, and its object
      // (this double's `crm_lead`) none either, so it is shown by its name.
      { name: 'crm_case.web_to_lead', object: 'crm_case', label: 'web_to_lead', sharing: { publicLink: '/forms/help' }, _packageId: 'com.example.support' },
    ]);
    renderEditor(client);
    const address = await screen.findByTestId('public-form-address');
    await waitFor(() => expect(client.getDraft).toHaveBeenCalled());
    await user.clear(address);
    await user.type(address, 'help');
    const problem = await screen.findByTestId('public-form-address-problem');
    expect(problem).toHaveTextContent('The form “web_to_lead (Support desk)” already uses this address.');
    expect(problem).not.toHaveTextContent('crm_case.web_to_lead');
    expect(problem).not.toHaveTextContent('com.example.support');
  });

  it('groups fields into a named section', async () => {
    const user = userEvent.setup();
    renderEditor(clientDouble());
    await user.click(await screen.findByTestId('public-form-add-section'));
    const sections = within(screen.getByTestId('public-form-sections')).getAllByTestId(/^public-form-section-label-/);
    expect(sections).toHaveLength(2);
    await user.clear(sections[1]);
    await user.type(sections[1], 'About you');
    expect(screen.getAllByTestId('preview-section')).toHaveLength(2);
    expect(screen.getByText('About you', { selector: 'h4' })).toBeInTheDocument();
  });

  it('does not delete a form the app ships; deletes one of a writable package', async () => {
    const user = userEvent.setup();
    renderEditor(clientDouble());
    expect(await screen.findByTestId('public-form-delete-shipped')).toHaveTextContent('switch it off in Setup');
    cleanup();

    const own = clientDouble({ owner: 'com.acme.sales' });
    const { onDeleted } = renderEditor(own, OWN);
    await user.click(await screen.findByTestId('public-form-delete'));
    await user.click(screen.getByTestId('public-form-delete-yes'));
    await waitFor(() => expect(own.reset).toHaveBeenCalledWith('form', 'crm_lead.web_to_lead', { packageId: 'com.acme.sales' }));
    expect(onDeleted).toHaveBeenCalled();
  });

  it('refuses a new form whose name another form of the object already has', async () => {
    const user = userEvent.setup();
    const client = clientDouble();
    renderEditor(client, { name: null });
    // `quick add` names the new form `crm_lead.quick_add`: the object's internal form.
    await startNew(user, 'Quick add');
    expect(screen.getByTestId('public-form-create-address')).toHaveValue('quick-add');
    await waitFor(() =>
      expect(screen.getByTestId('public-form-create-address-problem')).toHaveTextContent('Another form already uses this address'),
    );
    expect(screen.getByTestId('public-form-create-confirm')).toBeDisabled();
    // A form only drafted too.
    await user.clear(screen.getByTestId('public-form-create-address'));
    await user.type(screen.getByTestId('public-form-create-address'), 'event-rsvp');
    expect(screen.getByTestId('public-form-create-confirm')).toBeDisabled();
    // A free one is accepted.
    await user.clear(screen.getByTestId('public-form-create-address'));
    await user.type(screen.getByTestId('public-form-create-address'), 'all-leads');
    expect(screen.getByTestId('public-form-create-confirm')).toBeEnabled();
    expect(client.save).not.toHaveBeenCalled();
  });

  it('has no switch: saves and publishes the form\'s sharing as it is stored at that time, not as it was when the form was opened', async () => {
    const user = userEvent.setup();
    const client = clientDouble({ owner: 'com.acme.sales' });
    renderEditor(client, OWN);
    const title = await screen.findByTestId('public-form-title');
    expect(screen.queryByRole('switch')).toBeNull();
    expect(screen.getByTestId('public-form-switch-in-setup')).toHaveTextContent('Setup');
    // Switched off in Setup after the form was opened here.
    switchServed(client, false);
    await user.type(title, '!');
    await user.click(screen.getByTestId('public-form-save'));
    await waitFor(() => expect(client.save).toHaveBeenCalledTimes(1));
    const [, , body] = client.save.mock.calls[0] as unknown as [string, string, any];
    expect(body.sharing.enabled).toBe(false);
    expect(body.title).toBe('!');

    // Switched back on before the draft is published: the draft is brought in line first.
    switchServed(client, true);
    await user.click(screen.getByTestId('public-form-publish'));
    await waitFor(() => expect(client.publish).toHaveBeenCalledTimes(1));
    expect(client.save).toHaveBeenCalledTimes(2);
    const [, , again, options] = client.save.mock.calls[1] as unknown as [string, string, any, any];
    expect(again.sharing.enabled).toBe(true);
    expect(again.title).toBe('!');
    expect(options).toMatchObject({ mode: 'draft', packageId: 'com.acme.sales' });
    expect(client.save.mock.invocationCallOrder[1]).toBeLessThan(client.publish.mock.invocationCallOrder[0]);
  });

  it('publishes a draft whose sharing is the stored one without saving it again', async () => {
    const user = userEvent.setup();
    const client = clientDouble({ owner: 'com.acme.sales' });
    renderEditor(client, OWN);
    await user.type(await screen.findByTestId('public-form-title'), '!');
    await user.click(screen.getByTestId('public-form-save'));
    await waitFor(() => expect(client.save).toHaveBeenCalledTimes(1));
    await user.click(screen.getByTestId('public-form-publish'));
    await waitFor(() => expect(client.publish).toHaveBeenCalledTimes(1));
    expect(client.save).toHaveBeenCalledTimes(1);
  });

  it('publishes an installed app\'s form with the switch as stored at the app, after it was switched off', async () => {
    const user = userEvent.setup();
    const client = clientDouble();
    const custom = customization();
    renderEditor(client, { customization: custom as never });
    await user.type(await screen.findByTestId('public-form-title'), '!');
    await user.click(screen.getByTestId('public-form-save'));
    await waitFor(() => expect(client.save).toHaveBeenCalledTimes(1));
    expect((client.save.mock.calls[0] as unknown as [string, string, any])[2].sharing.enabled).toBe(true);

    // Switched off in Setup while the draft waits: the draft (on) is saved again, off, before it goes live.
    switchServed(client, false);
    // The draft read for display comes back translated; the one written back is the stored draft, never that.
    client.getDraft.mockImplementation(async (_t: string, name: string) => {
      const d = client.stored.drafts.get(name);
      return d ? { ...d, title: '¡Gracias!' } : null;
    });
    client.layered.mockClear();
    await user.click(screen.getByTestId('public-form-publish'));
    await waitFor(() => expect(client.publish).toHaveBeenCalledWith('form', 'crm_lead.web_to_lead', { packageId: PAIR }));
    // The customization package serves nothing yet, so the switch is read where the app ships the form.
    expect(client.layered.mock.calls.slice(0, 2).map((c) => (c as unknown[])[2])).toEqual([{ packageId: PAIR }, { packageId: BASE }]);
    expect(client.save).toHaveBeenCalledTimes(2);
    const [, , again, options] = client.save.mock.calls[1] as unknown as [string, string, any, any];
    expect(again.sharing.enabled).toBe(false);
    expect(again.title).toBe('!');
    expect(again.overrides).toEqual({ package: BASE, basedOn: '4.0.0' });
    expect(options).toMatchObject({ mode: 'draft', packageId: PAIR });
    expect(client.save.mock.invocationCallOrder[1]).toBeLessThan(client.publish.mock.invocationCallOrder[0]);
  });

  it('saves nothing when the form\'s switch cannot be read', async () => {
    const user = userEvent.setup();
    const client = clientDouble({ owner: 'com.acme.sales' });
    renderEditor(client, OWN);
    await user.type(await screen.findByTestId('public-form-title'), '!');
    client.stored.readsFail = true;
    await user.click(screen.getByTestId('public-form-save'));
    expect(await screen.findByTestId('public-form-notice')).toBeInTheDocument();
    expect(client.save).not.toHaveBeenCalled();
  });

  it('asks before a publish that opens the form to anyone, on the switches it writes (objectstack#47493)', async () => {
    const user = userEvent.setup();
    const client = clientDouble({ owner: 'com.acme.sales' });
    renderEditor(client, OWN);
    // A new address on a form already live: the old one was open, this one was not.
    const address = await screen.findByTestId('public-form-address');
    await user.clear(address);
    await user.type(address, 'talk-to-us');
    await user.click(screen.getByTestId('public-form-save'));
    await waitFor(() => expect(client.save).toHaveBeenCalledTimes(1));
    await user.click(screen.getByTestId('public-form-publish'));
    await waitFor(() => expect(screen.getByTestId('public-form-live-question-address')).toHaveTextContent('/f/talk-to-us'));
    await user.click(screen.getByTestId('public-form-live-question-cancel'));
    await waitFor(() => expect(screen.getByTestId('public-form-publish')).toBeEnabled());
    expect(client.publish).not.toHaveBeenCalled();
    await user.click(screen.getByTestId('public-form-publish'));
    await user.click(await screen.findByTestId('public-form-live-question-publish'));
    await waitFor(() => expect(client.publish).toHaveBeenCalledTimes(1));

    // Switched off in Setup: this publish keeps it off, so it opens nothing and asks nothing.
    switchServed(client, false);
    await user.type(await screen.findByTestId('public-form-title'), '!');
    await user.click(screen.getByTestId('public-form-save'));
    await waitFor(() => expect(client.save).toHaveBeenCalledTimes(2));
    await user.click(screen.getByTestId('public-form-publish'));
    await waitFor(() => expect(client.publish).toHaveBeenCalledTimes(2));
    expect(screen.queryByTestId('public-form-live-question')).toBeNull();
  });

  it('keeps a form off that Setup switched off while the question was open (objectstack#47493)', async () => {
    const user = userEvent.setup();
    const client = clientDouble({ owner: 'com.acme.sales' });
    renderEditor(client, OWN);
    const address = await screen.findByTestId('public-form-address');
    await user.clear(address);
    await user.type(address, 'talk-to-us');
    await user.click(screen.getByTestId('public-form-save'));
    await waitFor(() => expect(client.save).toHaveBeenCalledTimes(1));
    await user.click(screen.getByTestId('public-form-publish'));
    const agree = await screen.findByTestId('public-form-live-question-publish');
    switchServed(client, false);
    await user.click(agree);
    await waitFor(() => expect(client.publish).toHaveBeenCalledTimes(1));
    // The draft that went live is the one saved last: off, as Setup left it.
    expect(client.stored.drafts.get('crm_lead.web_to_lead')?.sharing).toMatchObject({ enabled: false, allowAnonymous: true });
    expect(client.save.mock.invocationCallOrder[1]).toBeLessThan(client.publish.mock.invocationCallOrder[0]);
  });

  it('publishes nothing when the draft cannot be read', async () => {
    const user = userEvent.setup();
    const client = clientDouble({ owner: 'com.acme.sales' });
    renderEditor(client, OWN);
    await user.type(await screen.findByTestId('public-form-title'), '!');
    await user.click(screen.getByTestId('public-form-save'));
    await waitFor(() => expect(client.save).toHaveBeenCalledTimes(1));

    // The read fails outright.
    client.stored.readsFail = true;
    await user.click(screen.getByTestId('public-form-publish'));
    expect(await screen.findByTestId('public-form-notice')).toBeInTheDocument();
    // The read answers, but with no draft in it.
    await user.click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(screen.queryByTestId('public-form-notice')).toBeNull();
    client.stored.readsFail = false;
    client.stored.drafts.delete('crm_lead.web_to_lead');
    await user.click(screen.getByTestId('public-form-publish'));
    expect(await screen.findByTestId('public-form-notice')).toBeInTheDocument();
    expect(client.publish).not.toHaveBeenCalled();
    expect(client.save).toHaveBeenCalledTimes(1);
  });

  it('edits a form with no public address (one an action opens) without asking for one', async () => {
    const user = userEvent.setup();
    const client = clientDouble({ owner: 'com.acme.sales' });
    const internal = { name: 'crm_lead.quick_add', object: 'crm_lead', sections: [{ name: 'main', fields: [{ field: 'name', required: true }, { field: 'email', required: true }] }], _packageId: 'com.acme.sales' };
    client.layered.mockImplementation(async (_t: string, name: string) => ({
      code: null,
      effective: name === 'crm_lead.quick_add' ? internal : null,
      draft: client.stored.drafts.get(name) ?? null,
    }));
    renderEditor(client, { ...OWN, name: 'crm_lead.quick_add' });
    await user.type(await screen.findByTestId('public-form-title'), 'Quick add');
    expect(screen.queryByTestId('public-form-address')).toBeNull();
    await user.click(screen.getByTestId('public-form-save'));
    await waitFor(() => expect(client.save).toHaveBeenCalledTimes(1));
    const [, , body] = client.save.mock.calls[0] as unknown as [string, string, any];
    expect(body.sharing).toBeUndefined();
    expect(body.title).toBe('Quick add');
  });

  /** A refusal as the metadata client throws it: the envelope's status and code on the error. */
  const refusal = (status: number, code: string, message: string) => Object.assign(new Error(message), { status, code });

  it('offers the copy of a public form an address it may go without, and gives it the one the author types (objectstack#43598)', async () => {
    const user = userEvent.setup();
    const client = clientDouble({ owner: 'com.acme.sales' });
    const copied = {
      name: 'crm_lead.contact_copy',
      object: 'crm_lead',
      title: 'Contact us',
      sections: [{ name: 'main', fields: [{ field: 'name', required: true }, { field: 'email', required: true }] }],
      sharing: { enabled: true, allowAnonymous: true },
      _packageId: 'com.acme.sales',
    };
    client.layered.mockImplementation(async (_t: string, name: string) => ({
      code: null,
      effective: name === copied.name ? copied : null,
      draft: client.stored.drafts.get(name) ?? null,
    }));
    renderEditor(client, { ...OWN, name: copied.name });
    const address = await screen.findByTestId('public-form-address');
    expect(address).toHaveValue('');
    expect(screen.getByTestId('public-form-address-optional')).toBeInTheDocument();
    expect(screen.queryByTestId('public-form-address-problem')).toBeNull();

    // Another change saves without an address.
    await user.type(screen.getByTestId('public-form-title'), ' again');
    await user.click(screen.getByTestId('public-form-save'));
    await waitFor(() => expect(client.save).toHaveBeenCalledTimes(1));
    expect(client.save.mock.calls[0][2]).toMatchObject({ sharing: { enabled: true, allowAnonymous: true } });
    expect(client.save.mock.calls[0][2].sharing).not.toHaveProperty('publicLink');

    // One the form cannot have is refused; one it can is saved, and then the form keeps having one.
    await user.type(address, 'x');
    expect(screen.getByTestId('public-form-address-problem')).toBeInTheDocument();
    expect(screen.queryByTestId('public-form-address-optional')).toBeNull();
    await user.type(address, '-team');
    await user.click(screen.getByTestId('public-form-save'));
    await waitFor(() => expect(client.save).toHaveBeenCalledTimes(2));
    expect(client.save.mock.calls[1][2].sharing).toEqual({ enabled: true, allowAnonymous: true, publicLink: '/forms/x-team' });
    await user.clear(address);
    expect(screen.getByTestId('public-form-address-problem')).toBeInTheDocument();
    expect(screen.getByTestId('public-form-save')).toBeDisabled();
  });

  it('shows the server\'s address refusal its own check missed (409 FORM_ADDRESS_TAKEN) as the address clash, at save and at publish', async () => {
    const user = userEvent.setup();
    const client = clientDouble({ owner: 'com.acme.sales' });
    renderEditor(client, OWN);
    await user.type(await screen.findByTestId('public-form-title'), '!');
    // Another form took the address after this one was read: the editor's own check saw it free.
    client.save.mockRejectedValueOnce(
      refusal(409, 'FORM_ADDRESS_TAKEN', "The form 'crm_lead.web_to_lead' cannot open the public address '/forms/contact-us': the form 'crm_lead.other' holds it."),
    );
    await user.click(screen.getByTestId('public-form-save'));
    const notice = await screen.findByTestId('public-form-notice');
    expect(notice).toHaveTextContent('Another form already uses this address. Choose a different one.');
    expect(notice).not.toHaveTextContent('draft of this form pending');

    // The same refusal at publish (a draft whose address another form took after it was saved).
    await user.click(screen.getByRole('button', { name: 'Dismiss' }));
    await user.click(screen.getByTestId('public-form-save'));
    await waitFor(() => expect(client.save).toHaveBeenCalledTimes(2));
    client.publish.mockRejectedValueOnce(refusal(409, 'FORM_ADDRESS_TAKEN', 'taken'));
    await user.click(await screen.findByTestId('public-form-publish'));
    expect(await screen.findByTestId('public-form-notice')).toHaveTextContent('Another form already uses this address. Choose a different one.');
  });

  it('CONTROL: shows any other 409 as a pending draft', async () => {
    const user = userEvent.setup();
    const client = clientDouble({ owner: 'com.acme.sales' });
    renderEditor(client, OWN);
    await user.type(await screen.findByTestId('public-form-title'), '!');
    client.save.mockRejectedValueOnce(refusal(409, 'METADATA_CONFLICT', 'A draft exists.'));
    await user.click(screen.getByTestId('public-form-save'));
    const notice = await screen.findByTestId('public-form-notice');
    expect(notice).toHaveTextContent('Someone else has a draft of this form pending. Reopen the form to see it.');
    expect(notice).not.toHaveTextContent('already uses this address');
  });

  it('tells the author what a visitor gets: a user field is not offered, flagged when placed, and not previewed; the preview has the live buttons (objectstack#39422)', async () => {
    const withHandler = contactUs();
    withHandler.sections[0].fields.push({ field: 'handler' });
    const client = clientDouble({ appDoc: withHandler });
    renderEditor(client, OWN);
    // Flagged in the list (once the object is read), left out of the preview.
    expect(await screen.findByTestId('public-form-not-served-handler')).toHaveTextContent('Not on the public form');
    expect(screen.queryByTestId('public-form-not-served-name')).toBeNull();
    expect(screen.getByTestId('preview-field-name')).toBeInTheDocument();
    expect(screen.queryByTestId('preview-field-handler')).toBeNull();
    // The live page's buttons: Submit, and no Cancel.
    expect(screen.getByTestId('preview-buttons')).toHaveAttribute('data-cancel', 'no');
    expect(screen.getByTestId('preview-buttons')).toHaveAttribute('data-submit', 'yes');
    expect(screen.getByTestId('preview-buttons')).toHaveTextContent('Submit');
    // A blank after-submit message: the editor says what the visitor sees.
    expect(screen.getByTestId('public-form-thank-you-default')).toHaveTextContent('Thank you!');
    expect(screen.getByTestId('public-form-thank-you-title')).toHaveAttribute('placeholder', 'Thank you!');
  });

  it('does not offer a user field in Add field on a public form (objectstack#39422)', async () => {
    const user = userEvent.setup();
    const client = clientDouble();
    renderEditor(client, OWN);
    await screen.findByTestId('public-form-field-name');
    await user.click(screen.getByTestId('public-form-remove-title'));
    const add = screen.getByTestId('public-form-add-field-contact_us');
    const offered = within(add).getAllByRole('option').map((o) => (o as HTMLOptionElement).value).filter(Boolean);
    expect(offered).toEqual(['title']);
  });

  it('derives a Chinese title\'s address through pinyin (objectstack#39422)', async () => {
    const user = userEvent.setup();
    renderEditor(clientDouble(), { ...OWN, name: null });
    await startNew(user, '维修中心');
    await waitFor(() => expect(screen.getByTestId('public-form-create-address')).toHaveValue('weixiu-zhongxin'));
  });

  it('previews a form with no public address with the in-app buttons, Cancel included (objectstack#39422)', async () => {
    const inApp = contactUs();
    delete inApp.sharing;
    renderEditor(clientDouble({ appDoc: inApp }), OWN);
    await screen.findByTestId('public-form-field-name');
    expect(screen.getByTestId('preview-buttons')).toHaveAttribute('data-cancel', 'yes');
    // No after-submit hint: such a form lands on the record it made, not a thank-you panel.
    expect(screen.queryByTestId('public-form-thank-you-default')).toBeNull();
  });

  it('opens a public form that lacks a required user field as savable, and says how that field is filled (objectstack#39422)', async () => {
    const user = userEvent.setup();
    const client = clientDouble();
    const required = { ...lead, fields: { ...lead.fields, handler: { type: 'user', label: 'Handler', required: true } } };
    client.get.mockImplementation(async (type: string, name: string) => (type === 'object' && name === 'crm_lead' ? required : null));
    renderEditor(client, OWN);
    expect(await screen.findByTestId('public-form-required-not-served')).toHaveTextContent('Handler');
    expect(screen.queryByTestId('public-form-missing-required')).toBeNull();
    await user.type(screen.getByTestId('public-form-title'), 'Contact us');
    expect(screen.getByTestId('public-form-save')).toBeEnabled();
  });

  const UNSAVED = t('engine.studio.save.cancelLoses', 'en');
  const DRAFT = t('engine.studio.publicForms.discardDraft', 'en');
  const DRAFT_ONLY = t('engine.studio.publicForms.discardDraftUnpublished', 'en');

  it('Discard asks before it drops an unsaved edit, and keep editing keeps it (objectstack#43645)', async () => {
    const user = userEvent.setup();
    const client = clientDouble({ owner: 'com.acme.sales' });
    renderEditor(client, OWN);
    const title = await screen.findByTestId('public-form-title');
    // Nothing to lose: nothing to press.
    expect(screen.getByTestId('public-form-discard')).toBeDisabled();
    await user.type(title, 'Edited');
    expect(await discard(user, 'keep')).toBe(UNSAVED);
    expect(title).toHaveValue('Edited');
    await discard(user, 'discard');
    expect(title).toHaveValue('');
    expect(client.reset).not.toHaveBeenCalled();
  });

  it('Discard says a saved draft goes too, with the edits after it or alone (objectstack#43645)', async () => {
    const user = userEvent.setup();
    const client = clientDouble({ owner: 'com.acme.sales' });
    renderEditor(client, OWN);
    await user.type(await screen.findByTestId('public-form-title'), 'Saved');
    await user.click(screen.getByTestId('public-form-save'));
    await screen.findByTestId('public-form-draft-chip');
    expect(await discard(user, 'keep')).toBe(DRAFT);
    await user.type(screen.getByTestId('public-form-title'), ', edited');
    expect(await discard(user, 'keep')).toBe(UNSAVED + DRAFT);
    expect(client.reset).not.toHaveBeenCalled();
    expect(screen.getByTestId('public-form-title')).toHaveValue('Saved, edited');
    await discard(user, 'discard');
    await waitFor(() =>
      expect(client.reset).toHaveBeenCalledWith('form', 'crm_lead.web_to_lead', { state: 'draft', packageId: 'com.acme.sales' }),
    );
  });

  it('Discard of a form never published says it is deleted; of a new form not saved, goes back to the list (objectstack#43645)', async () => {
    const user = userEvent.setup();
    const client = clientDouble({ owner: 'com.acme.sales' });
    const draftOnly = renderEditor(client, { ...OWN, name: 'crm_lead.event_rsvp' });
    await screen.findByTestId('public-form-draft-chip');
    expect(await discard(user, 'discard')).toBe(DRAFT_ONLY);
    await waitFor(() => expect(draftOnly.onDeleted).toHaveBeenCalledTimes(1));
    cleanup();

    client.reset.mockClear();
    const fresh = renderEditor(client, { ...OWN, name: null });
    await startNew(user, 'Event');
    await waitFor(() => expect(screen.getByTestId('public-form-create-confirm')).toBeEnabled());
    await user.click(screen.getByTestId('public-form-create-confirm'));
    await screen.findByTestId('public-form-title');
    expect(await discard(user, 'keep')).toBe(UNSAVED);
    expect(fresh.onDeleted).not.toHaveBeenCalled();
    await discard(user, 'discard');
    expect(fresh.onDeleted).toHaveBeenCalledTimes(1);
    expect(client.reset).not.toHaveBeenCalled();
  });

  /** Whether a reload, and with it every leave the shell guards, is held. */
  const leaveHeld = () => {
    const unload = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(unload);
    return unload.defaultPrevented;
  };

  it('a new form asks before it is left once something is entered, and not before, nor after Save (objectstack#44713)', async () => {
    const user = userEvent.setup();
    const { onDeleted } = renderEditor(clientDouble(), { ...OWN, name: null });
    const title = await screen.findByTestId('public-form-create-title');
    await waitFor(() => expect(screen.getByTestId('public-form-create-object')).toBeEnabled());
    expect(leaveHeld()).toBe(false);
    await user.type(title, 'E');
    expect(leaveHeld()).toBe(true);
    // Its own Cancel asks too, and keep editing keeps what was typed.
    await user.click(screen.getByTestId('public-form-create-cancel'));
    await waitFor(() => expect(screen.getByTestId('discard-question-lost')).toHaveTextContent(UNSAVED));
    await user.click(screen.getByTestId('discard-question-keep'));
    expect(title).toHaveValue('E');
    expect(onDeleted).not.toHaveBeenCalled();
    // Typed away again: nothing to lose, and Cancel goes at once.
    await user.clear(title);
    expect(leaveHeld()).toBe(false);
    await user.click(screen.getByTestId('public-form-create-cancel'));
    expect(onDeleted).toHaveBeenCalledTimes(1);

    await startNew(user, 'Event');
    await waitFor(() => expect(screen.getByTestId('public-form-create-confirm')).toBeEnabled());
    await user.click(screen.getByTestId('public-form-create-confirm'));
    await screen.findByTestId('public-form-title');
    expect(leaveHeld()).toBe(true);
    await waitFor(() => expect(screen.getByTestId('public-form-save')).toBeEnabled());
    await user.click(screen.getByTestId('public-form-save'));
    await screen.findByTestId('public-form-draft-chip');
    expect(leaveHeld()).toBe(false);
  });

  it('an existing form asks once it is edited, and not after Discard (objectstack#44713)', async () => {
    const user = userEvent.setup();
    renderEditor(clientDouble({ owner: 'com.acme.sales' }), OWN);
    const title = await screen.findByTestId('public-form-title');
    expect(leaveHeld()).toBe(false);
    await user.type(title, 'Edited');
    expect(leaveHeld()).toBe(true);
    await discard(user, 'discard');
    expect(leaveHeld()).toBe(false);
  });
});

describe('the published form\'s state and the link to its switch (objectstack#47493)', () => {
  const ADMIN = ['setup.access', 'manage_platform_settings', 'studio.access'];
  const where = () => screen.getByTestId('where').textContent;
  const TO_SETUP = setupCounterpartPath('form', ADMIN, AT);

  it('says a live form is live, and leads to the page that switches it off', async () => {
    const user = userEvent.setup();
    renderEditor(clientDouble(), {}, ADMIN);
    await waitFor(() => expect(screen.getByTestId('public-form-live-state')).toHaveTextContent('Live: anyone can submit'));
    expect(screen.queryByTestId('public-form-switch-in-setup')).toBeNull();
    const link = screen.getByTestId('public-form-to-setup');
    expect(link).toHaveTextContent('Switch off in Setup');
    await user.click(link);
    expect(where()).toBe(TO_SETUP);
  });

  it('says a form Setup switched off is off, and leads to the page that switches it on', async () => {
    const client = clientDouble();
    switchServed(client, false);
    renderEditor(client, {}, ADMIN);
    await waitFor(() => expect(screen.getByTestId('public-form-live-state')).toHaveTextContent('Switched off'));
    expect(screen.getByTestId('public-form-to-setup')).toHaveTextContent('Switch on in Setup');
  });

  it('a form only drafted has no state and no link: it is not live, whatever its draft says', async () => {
    renderEditor(clientDouble(), { name: 'crm_lead.event_rsvp', ...OWN }, ADMIN);
    expect(await screen.findByTestId('public-form-switch-in-setup')).toBeInTheDocument();
    expect(screen.queryByTestId('public-form-live-state')).toBeNull();
    expect(screen.queryByTestId('public-form-to-setup')).toBeNull();
  });

  it('a reader who may not open Setup\'s page reads the state and the sentence, with no link', async () => {
    renderEditor(clientDouble(), {}, ['studio.access']);
    expect(await screen.findByTestId('public-form-live-state')).toBeInTheDocument();
    expect(screen.getByTestId('public-form-switch-in-setup')).toBeInTheDocument();
    expect(screen.queryByTestId('public-form-to-setup')).toBeNull();
  });

  it('asks before the link drops an unsaved edit', async () => {
    const user = userEvent.setup();
    const ask = vi.fn(() => false);
    vi.stubGlobal('confirm', ask);
    renderEditor(clientDouble(), {}, ADMIN);
    await user.type(await screen.findByTestId('public-form-title'), '!');
    await user.click(await screen.findByTestId('public-form-to-setup'));
    expect(ask).toHaveBeenCalledTimes(1);
    expect(where()).toBe(AT);
    ask.mockReturnValue(true);
    await user.click(screen.getByTestId('public-form-to-setup'));
    expect(where()).toBe(TO_SETUP);
    vi.unstubAllGlobals();
  });
});

/**
 * objectstack#48074 — `os push` publishes a form past the open editor, and
 * leaves no draft: the editor reads it in on the live-metadata pulse.
 */
describe('what is published past the editor shows on the pulse (objectstack#48074)', () => {
  const sendPulse = () => act(async () => { for (const listener of [...pulse]) listener(); });
  const title = () => screen.findByTestId('public-form-title');
  const push = (client: ReturnType<typeof clientDouble>, label: string) => {
    client.stored.served = { ...client.stored.served, label, title: label };
  };

  it('the open form, and the fields its object has now', async () => {
    const client = clientDouble();
    renderEditor(client);
    await title();
    push(client, 'Talk to sales');
    client.get.mockImplementation(async () => ({ ...lead, fields: { ...lead.fields, budget: { type: 'number', label: 'Budget' } } }));
    await sendPulse();
    await waitFor(async () => expect(await title()).toHaveValue('Talk to sales'));
    await waitFor(() => expect(document.body).toHaveTextContent('Budget'));
  });

  it('whether the form is live: Setup, or a push, switched it off', async () => {
    const client = clientDouble();
    renderEditor(client);
    await waitFor(() => expect(screen.getByTestId('public-form-live-state')).toHaveTextContent('Live: anyone can submit'));
    switchServed(client, false);
    await sendPulse();
    await waitFor(() => expect(screen.getByTestId('public-form-live-state')).toHaveTextContent('Switched off'));
  });

  it('⛔ an edit made while the published form is being read is not replaced', async () => {
    const user = userEvent.setup();
    const client = clientDouble();
    renderEditor(client);
    await title();
    push(client, 'Talk to sales');
    const read = client.layered.getMockImplementation()!;
    let answer!: () => void;
    client.layered.mockImplementationOnce(async (...args) => {
      await new Promise<void>((ok) => { answer = ok; });
      return read(...args);
    });
    await sendPulse();
    await user.type(await title(), 'Mine');
    await act(async () => answer());
    expect(await title()).toHaveValue('Mine');
  });

  it('⛔ an unsaved edit stays, and the published form comes once it is discarded', async () => {
    const user = userEvent.setup();
    const client = clientDouble();
    renderEditor(client);
    await user.type(await title(), 'Mine');
    push(client, 'Talk to sales');
    await sendPulse();
    expect(await title()).toHaveValue('Mine');

    await discard(user, 'discard');
    await waitFor(async () => expect(await title()).toHaveValue('Talk to sales'));
  });

  it('⛔ a saved draft stays: it is published over what was read before it, or asked about', async () => {
    const client = clientDouble();
    client.stored.drafts.set('crm_lead.web_to_lead', { ...contactUs(), label: 'Drafted', title: 'Drafted' });
    renderEditor(client);
    expect(await title()).toHaveValue('Drafted');
    const reads = client.layered.mock.calls.length;
    push(client, 'Talk to sales');
    await sendPulse();
    expect(await title()).toHaveValue('Drafted');
    expect(client.layered).toHaveBeenCalledTimes(reads);
  });

  it('a read that fails, and one that says the same, leave the form as it is', async () => {
    const client = clientDouble();
    renderEditor(client);
    const input = await title();
    await waitFor(() => expect(document.body).toHaveTextContent('Lead Name'));
    client.stored.readsFail = true;
    client.get.mockRejectedValueOnce(new Error('503 Service Unavailable'));
    await sendPulse();
    expect(document.body).toHaveTextContent('Lead Name');
    client.stored.readsFail = false;
    await sendPulse();
    expect(await title()).toBe(input);
    expect(screen.queryByTestId('public-form-notice')).toBeNull();
  });
});

/**
 * ADR-0171 D5 — a form of the workspace's own package: what went live since the
 * editor read it is put into the draft at 「Save」, and into what goes live at
 * 「Publish」. Only what both changed is asked about, before anything is written.
 */
describe('a form holds what went live since it was opened (ADR-0171 D5)', () => {
  const PKG = OWN.packageId;
  const NAME = 'crm_lead.web_to_lead';

  /** The form's own package, as the server keeps it: one published row with its version, and one draft. */
  function ownClient() {
    const client = clientDouble({ owner: PKG, appDoc: { ...contactUs(), title: 'Contact us' } });
    let version = 'v1';
    const read = client.layered.getMockImplementation()!;
    client.layered.mockImplementation(async (...args) => ({ ...(await read(...args)), overlayVersion: version }));
    client.publish.mockImplementation((async (_t: string, _n: string, options: { ifMatch?: string }) => {
      if (options.ifMatch !== undefined && options.ifMatch !== version) {
        throw Object.assign(new Error('moved'), { status: 409, code: 'METADATA_CONFLICT', body: { code: 'METADATA_CONFLICT', currentVersion: version } });
      }
      client.stored.served = { ...client.stored.drafts.get(NAME)!, _packageId: PKG };
      client.stored.drafts.delete(NAME);
      version = `${version}+`;
      return { version };
    }) as never);
    const push = (change: Record<string, unknown>) => {
      client.stored.served = { ...client.stored.served, ...change };
      version = `${version}'`;
      return version;
    };
    return { client, push, version: () => version, live: () => client.stored.served, draft: () => client.stored.drafts.get(NAME) };
  }

  const typeTitle = async (user: ReturnType<typeof userEvent.setup>, title: string) => {
    const input = await screen.findByTestId('public-form-title');
    await user.clear(input);
    await user.type(input, title);
  };
  const saveDraft = async (user: ReturnType<typeof userEvent.setup>) => user.click(screen.getByTestId('public-form-save'));
  const publish = async (user: ReturnType<typeof userEvent.setup>) => user.click(await screen.findByTestId('public-form-publish'));
  const AFTER = { submitBehavior: { kind: 'thank-you', title: 'Thanks', message: 'We call you back' } };

  afterEach(() => void vi.mocked(toast.info).mockClear());

  it('another place changed before 「Save」: the draft holds both, and so does what goes live', async () => {
    const user = userEvent.setup();
    const { client, push, live, draft } = ownClient();
    renderEditor(client, OWN);
    await typeTitle(user, 'Talk to us');
    const pushed = push(AFTER);
    await saveDraft(user);
    await waitFor(() => expect(draft()).toMatchObject({ title: 'Talk to us', ...AFTER }));
    expect(toast.info).toHaveBeenCalledTimes(1);
    // The editor shows what came in, and its publish is pinned to the version it holds.
    expect(await screen.findByDisplayValue('We call you back')).toBeInTheDocument();
    await publish(user);
    await waitFor(() => expect(live()).toMatchObject({ title: 'Talk to us', ...AFTER }));
    expect(client.publish.mock.calls.map((call) => (call as unknown[])[2])).toEqual([{ packageId: PKG, ifMatch: pushed }]);
    expect(toast.info).toHaveBeenCalledTimes(1);
  });

  it('what came in at 「Save」 and is changed in the editor next is no clash', async () => {
    const user = userEvent.setup();
    const { client, push, live } = ownClient();
    renderEditor(client, OWN);
    await typeTitle(user, 'Talk to us');
    push(AFTER);
    await saveDraft(user);
    const message = await screen.findByDisplayValue('We call you back');
    await user.clear(message);
    await user.type(message, 'We write back');
    await saveDraft(user);
    await publish(user);
    await waitFor(() => expect(live()).toMatchObject({ title: 'Talk to us', submitBehavior: { message: 'We write back' } }));
    expect(screen.queryByTestId('live-clash-dialog')).toBeNull();
  });

  it('another place changed between 「Save」 and 「Publish」: both are live', async () => {
    const user = userEvent.setup();
    const { client, push, live } = ownClient();
    renderEditor(client, OWN);
    await typeTitle(user, 'Talk to us');
    await saveDraft(user);
    await screen.findByTestId('public-form-publish');
    const pushed = push(AFTER);
    await publish(user);
    await waitFor(() => expect(live()).toMatchObject({ title: 'Talk to us', ...AFTER }));
    expect(client.publish.mock.calls.map((call) => (call as unknown[])[2])).toEqual([{ packageId: PKG, ifMatch: pushed }]);
    expect(toast.info).toHaveBeenCalledTimes(1);
  });

  it('the server refuses the two together: a line says what came in, at 「Save」 and at 「Publish」', async () => {
    const user = userEvent.setup();
    const { client, push } = ownClient();
    const rule = Object.assign(new Error('sections[0]: no such field'), { status: 422 });
    const said = () => vi.mocked(toast.info).mock.calls.map(([line]) => line);
    renderEditor(client, OWN);
    await typeTitle(user, 'Talk to us');
    push(AFTER);
    client.save.mockRejectedValueOnce(rule);
    await saveDraft(user);
    await waitFor(() => expect(screen.getByTestId('public-form-notice')).toHaveTextContent('sections[0]: no such field'));
    expect(said()).toEqual(['What was refused also held changes made elsewhere']);

    await saveDraft(user);
    await waitFor(() => expect(said()).toEqual([expect.any(String), 'Saved together with changes made elsewhere']));
    push({ description: 'For the web site' });
    client.publish.mockRejectedValueOnce(rule);
    await publish(user);
    await waitFor(() => expect(screen.getByTestId('public-form-notice')).toHaveTextContent('sections[0]: no such field'));
    expect(said().slice(2)).toEqual(['What was refused also held changes made elsewhere']);
  });

  it('both changed the title: asked before anything is written, and going on editing leaves nothing behind', async () => {
    const user = userEvent.setup();
    const { client, push, draft } = ownClient();
    renderEditor(client, OWN);
    await typeTitle(user, 'Talk to us');
    push({ title: 'Ask the AI', label: 'Ask the AI' });
    await saveDraft(user);
    const places = within(await screen.findByTestId('live-clash-dialog')).getByTestId('live-clash-places');
    expect(places).toHaveTextContent('Yours: Talk to us');
    expect(places).toHaveTextContent('Theirs: Ask the AI');
    await user.click(screen.getByTestId('live-clash-cancel'));
    await waitFor(() => expect(screen.queryByTestId('live-clash-dialog')).toBeNull());
    expect(client.save).not.toHaveBeenCalled();
    expect(screen.getByTestId('public-form-title')).toHaveValue('Talk to us');

    await saveDraft(user);
    await user.click(await screen.findByTestId('live-clash-theirs'));
    await waitFor(() => expect(draft()).toMatchObject({ title: 'Ask the AI' }));
    expect(screen.getByTestId('public-form-title')).toHaveValue('Ask the AI');
  });

  it('something goes live while 「Publish」 runs: nothing of it is overwritten, and the next 「Publish」 holds it', async () => {
    const user = userEvent.setup();
    const { client, push, live } = ownClient();
    renderEditor(client, OWN);
    await typeTitle(user, 'Talk to us');
    await saveDraft(user);
    const door = client.publish.getMockImplementation()!;
    client.publish.mockImplementationOnce((async (...args: Parameters<typeof door>) => {
      push(AFTER);
      return door(...args);
    }) as never);
    await publish(user);
    await waitFor(() => expect(screen.getByTestId('public-form-notice')).toHaveTextContent(/^Not saved:/));
    expect(live()).toMatchObject({ title: 'Contact us', ...AFTER });
    await publish(user);
    await waitFor(() => expect(live()).toMatchObject({ title: 'Talk to us', ...AFTER }));
  });

  it('after its own publish the editor goes on from what is live: the next change is no clash', async () => {
    const user = userEvent.setup();
    const { client, push, live } = ownClient();
    renderEditor(client, OWN);
    await typeTitle(user, 'Talk to us');
    await saveDraft(user);
    await publish(user);
    await waitFor(() => expect(live()).toMatchObject({ title: 'Talk to us' }));
    push(AFTER);
    await typeTitle(user, 'Talk to sales');
    await saveDraft(user);
    await publish(user);
    await waitFor(() => expect(live()).toMatchObject({ title: 'Talk to sales', ...AFTER }));
    expect(screen.queryByTestId('live-clash-dialog')).toBeNull();
  });
});
