// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#28575 (ADR-0146 D10, D3) — Studio adds a field to a read-only
 * base's object as the customer's extension of it, in the base's paired
 * `<base>.custom` package: the field is `__c`, the extension is the pair's
 * `object_extension` item filed under the object's name, the base object's
 * body is never sent, and a base field takes only the spec's display-property
 * whitelist, written as the extension's `fieldPatches`.
 *
 * The REAL `DataPillar` and the REAL field inspector, over a metadata client
 * double; the records grid is stubbed to its "+" column (drawn from the
 * grid's authoring context, as the real grid draws it). The customization the
 * surface hands the pillar is built here: its `ensure` is the ensure door.
 *
 * Pinned:
 *  - Add field "Region" asks the ensure door once, writes `region__c` into an
 *    extension at the pair, and sends no body of the base object; the field
 *    shows in the Form at once and its inspector edits the extension;
 *  - a second add does not ask the door again;
 *  - a published `region__c` (served on the object AND declared by the pair's
 *    published extension) shows once, a second add keeps it in the draft, and
 *    the popover refuses `region__c` as taken;
 *  - a label edit on a base field writes only `label`, into `fieldPatches`;
 *  - `required` on a base field is not editable, under the whitelist sentence;
 *  - a refusal (the ensure door's, the save door's) is shown as sent;
 *  - walled: Add field draws disabled in the console's sentence, and nothing
 *    is asked or written;
 *  - CONTROL: a writable package's add-field and inspector are unchanged;
 *  - objectstack#29691: once the base object carries the pair's extension
 *    (published, or the first add), the object header says where it is saved
 *    ("Saved to HotCRM’s customizations"); before that, and on a writable
 *    package, it says nothing of the kind;
 *  - objectstack#32610: an extension draft the in-tab copilot writes is
 *    re-read on the assistant bus's pulse, and its field shows in the Form;
 *  - objectstack#39470: in a zh-CN console a base field's label is staged as
 *    the pair's zh-CN translation, written by the page's Save and dropped by
 *    its Cancel, and the extension's patch is left alone;
 *  - objectstack#44452: a platform object opened from the organization
 *    customization package takes the extension alone: the header names no
 *    base and the layout is read-only; a shipped label renamed in a translated
 *    console is a translation there too (objectstack#46672);
 *  - objectstack#47151: an added Lookup with no target, or Picklist with no
 *    option, is held as on a writable package's object: named, kept, unsent,
 *    until it is given; only the extension's own fields are judged.
 */

import '@testing-library/jest-dom/vitest';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
// Module scope as well as in the `vi.mock` factory below: the cold transform is paid
// during collection, which no test or hook timeout clocks (AGENTS.md, flaky-test discipline).
import '@object-ui/components';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';

const BASE = 'com.example.hotcrm';
const PAIR = 'com.example.hotcrm.custom';
const OBJECT = 'crm_account';

const srv = vi.hoisted(() => ({
  /** The object as the base serves it (the pair's PUBLISHED extension already merged in). */
  served: {} as Record<string, unknown>,
  /** The pair's published extension row of the object, `null` when it has none. */
  publishedExt: null as Record<string, unknown> | null,
  /** The pair's pending extension draft, `null` when it has none. */
  draftExt: null as Record<string, unknown> | null,
  /** The save door's refusal for an extension write, when set. */
  refuse: null as Error | null,
  /** The deployment's languages (`GET /i18n/locales`); `null`, as when the read fails. */
  locales: null as { codes: string[]; defaultLocale: string | null; sourceLocale: string | null } | null,
}));

const baseServed = () => ({
  name: OBJECT,
  label: 'Account',
  fields: {
    name: { type: 'text', label: 'Account Name', required: true },
    industry: { type: 'select', label: 'Industry', options: [{ value: 'technology', label: 'Technology' }] },
  },
});

type Row = Record<string, unknown>;
/** The base as served with a published extension merged in: its fields added, its patches applied. */
function mergedServed(ext: Row): Row {
  const fields: Record<string, Row> = { ...(baseServed().fields as Record<string, Row>), ...(ext.fields as Record<string, Row>) };
  for (const [name, patch] of Object.entries((ext.fieldPatches ?? {}) as Record<string, Row>)) {
    const { options, ...rest } = patch as { options?: Record<string, Row> };
    const opts = (fields[name].options as Row[] | undefined)?.map((o) => ({ ...o, ...(options?.[String(o.value)] ?? {}) }));
    fields[name] = { ...fields[name], ...rest, ...(opts ? { options: opts } : {}) };
  }
  return { ...baseServed(), fields };
}

const mockClient = {
  list: vi.fn(async (_type: string, opts?: { packageId?: string }) =>
    opts?.packageId === PAIR ? [] : [{ name: OBJECT, label: 'Account' }],
  ),
  listDrafts: vi.fn(async () => []),
  layered: vi.fn(async (type?: string) =>
    type === 'translation' ? { effective: null, code: null, overlay: null } : { effective: srv.served, code: srv.served },
  ),
  getDraft: vi.fn(async (type: string, name: string, opts?: { packageId?: string }) =>
    type === 'object_extension' && name === OBJECT && opts?.packageId === PAIR && srv.draftExt
      ? { type, name, item: srv.draftExt }
      : null,
  ),
  get: vi.fn(async (type: string, name: string, opts?: { packageId?: string }) =>
    type === 'object_extension' && name === OBJECT && opts?.packageId === PAIR
      ? srv.publishedExt
      : type === 'object' && name === OBJECT
        ? srv.served
        : null,
  ),
  // objectstack#36511 — the Save's own publish: the pair's extension draft
  // goes live, and the base serves it merged.
  publish: vi.fn(async (type: string) => {
    if (type === 'object_extension' && srv.draftExt) {
      srv.publishedExt = { ...srv.draftExt, _packageId: PAIR };
      srv.served = mergedServed(srv.draftExt);
      srv.draftExt = null;
    }
    return {};
  }),
  reset: vi.fn(async () => ({})),
  save: vi.fn(async (type: string, _name: string, body: unknown, _opts?: { packageId?: string }) => {
    if (type === 'object_extension' && srv.refuse) throw srv.refuse;
    if (type === 'object_extension') srv.draftExt = JSON.parse(JSON.stringify(body)) as Record<string, unknown>;
    return { ok: true, version: 'v2', state: 'draft' };
  }),
};

vi.mock('../metadata-admin/useMetadata', async (importOriginal) => {
  const mod = await importOriginal<typeof import('../metadata-admin/useMetadata')>();
  return { ...mod, useMetadataClient: () => mockClient, useMetadataTypes: () => ({ entries: [] }) };
});

vi.mock('../../layout/designModeMenuSave', async (importOriginal) => {
  const mod = await importOriginal<typeof import('../../layout/designModeMenuSave')>();
  return { ...mod, fetchDeploymentLocales: vi.fn(async () => srv.locales) };
});

vi.mock('./packages-io', async (importOriginal) => {
  const mod = await importOriginal<typeof import('./packages-io')>();
  return { ...mod, fetchPackages: vi.fn(async () => []) };
});

/** The console's adapter: the object read its labels come from. */
const adapter = { getObjectSchema: vi.fn(async (_name: string) => null) };
vi.mock('@object-ui/react', async (importOriginal) => {
  const mod = await importOriginal<typeof import('@object-ui/react')>();
  return { ...mod, useAdapter: () => adapter };
});

vi.mock('@object-ui/plugin-view', async (importOriginal) => {
  const mod = await importOriginal<Record<string, unknown>>();
  const { useGridFieldAuthoring } = await import('@object-ui/components');
  function GridDouble() {
    const authoring = useGridFieldAuthoring();
    return (
      <div data-testid="records-panel">
        {authoring?.onAddColumn && (
          <button type="button" data-testid="grid-add-column" onClick={authoring.onAddColumn}>
            Add column
          </button>
        )}
      </div>
    );
  }
  return { ...mod, ObjectView: GridDouble };
});

// The console's preview and authoring code loads `@objectstack/lint` lazily;
// warmed here so its first load is paid at import, not inside a test's clock.
import '@objectstack/formula/eval-permissions';
import '@objectstack/formula/formula-return';
import '@objectstack/lint';
import '@objectstack/metadata-core';
import '@object-ui/plugin-detail';
import { DataPillar, type StudioBaseCustomization } from './StudioDesignSurface';
import { ObjectExtensionSchema } from '@objectstack/spec/data';
import { confirmFieldRemoval } from './__tests__/confirmFieldRemoval';
import { StudioSaveHarness, pressStudioCancel, pressStudioSave } from './__tests__/studioSaveHarness';
import { I18nProvider, createI18n } from '@object-ui/i18n';
import { loadStudioCatalogue } from '@object-ui/i18n/namespaces/studio';
await loadStudioCatalogue('zh');
import { t, tFormat } from '../metadata-admin/i18n';
import { fieldTypeName } from '../metadata-admin/previews/fieldTypeName';
import { emitMetadataRefresh } from '../../assistant/assistantBus';
import { registerMetadataInspector } from '../metadata-admin/inspector-registry';
import { ObjectFieldInspector } from '../metadata-admin/inspectors/ObjectFieldInspector';
// The pinyin dictionary a Chinese label derives through, resident before any
// case, as it is once a Console door has fetched it (objectstack#29690).
import { loadHanRomanizer } from '../metadata-admin/romanizeHan';
await loadHanRomanizer();

registerMetadataInspector('object', ObjectFieldInspector);

const FORM = t('engine.studio.data.tab.form', 'en');
const ADD_FIELD = t('engine.studio.data.addField', 'en');
const WALLED = t('engine.studio.customize.walled', 'en');

const ensure = vi.fn(async (): Promise<string> => PAIR);

function customizationOf(over: Partial<StudioBaseCustomization> = {}): StudioBaseCustomization {
  return {
    base: BASE,
    baseLabel: 'HotCRM',
    basedOn: '4.0.0',
    walled: false,
    pairId: PAIR,
    ensure,
    ensurePackage: vi.fn(async () => ({
      basePackageId: BASE,
      packageId: PAIR,
      namespace: 'hotcrm_custom',
      dependencyRange: '^4',
      created: false,
      writable: true,
    })) as unknown as StudioBaseCustomization['ensurePackage'],
    marks: { status: 'off' },
    ...over,
  };
}

beforeEach(() => {
  for (const m of ['hasPointerCapture', 'setPointerCapture', 'releasePointerCapture'] as const) {
    if (!(m in Element.prototype)) {
      (Element.prototype as unknown as Record<string, unknown>)[m] = m === 'hasPointerCapture' ? () => false : () => {};
    }
  }
  if (!('scrollIntoView' in Element.prototype)) {
    (Element.prototype as unknown as Record<string, unknown>).scrollIntoView = () => {};
  }
  srv.served = baseServed();
  srv.publishedExt = null;
  srv.draftExt = null;
  srv.refuse = null;
  srv.locales = null;
  ensure.mockImplementation(async () => PAIR);
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

async function renderBase(over: Partial<StudioBaseCustomization> = {}) {
  render(
    <StudioSaveHarness><MemoryRouter initialEntries={[`/studio/${BASE}/data`]}>
      <DataPillar objectName={OBJECT} packageId={BASE} readOnly customization={customizationOf(over)} />
    </MemoryRouter></StudioSaveHarness>,
  );
  await waitFor(() => expect(screen.getByTestId('records-panel')).toBeInTheDocument(), { timeout: 8000 });
}

async function openForm() {
  await userEvent.click(screen.getAllByRole('button', { name: FORM })[0]);
  await screen.findByRole('button', { name: 'Layout', pressed: true });
}

type SaveCall = [string, string, Record<string, unknown>, { packageId?: string; mode?: string }];
const saves = () => mockClient.save.mock.calls as unknown as SaveCall[];
const extensionSaves = () => saves().filter(([type]) => type === 'object_extension');

/** Open the Form toolbar's Add field, fill it and press Create. */
async function addFromFormToolbar(label: string, type?: RegExp): Promise<void> {
  await userEvent.click(await screen.findByTestId('data-form-add-extension-field'));
  const popover = await screen.findByTestId('add-field-popover');
  await userEvent.type(within(popover).getByTestId('add-field-label-input'), label);
  if (type) {
    await userEvent.click(within(popover).getByRole('combobox', { name: t('designer.field.type', 'en') }));
    await userEvent.click(await screen.findByRole('option', { name: type }));
  }
  await userEvent.click(within(popover).getByTestId('add-field-create'));
}

/**
 * A field card of the Field layout, by its label: arranged in the pair's
 * extension where it is writable (objectstack#36505), read-only where walled.
 */
const cardOf = (label: string) => [
  ...screen.queryAllByLabelText(tFormat('engine.studio.designer.fieldAria', 'en', { label })),
  ...screen.queryAllByLabelText(tFormat('engine.studio.designer.fieldAriaReadOnly', 'en', { label })),
];

describe('Studio adds a field to a read-only base object as an extension in its pair (objectstack#28575)', () => {
  it('Add field "Region" asks the ensure door once, writes region__c into an extension at the pair, and sends no body of the base object', async () => {
    await renderBase();
    await openForm();
    await userEvent.click(await screen.findByTestId('data-form-add-extension-field'));
    const popover = await screen.findByTestId('add-field-popover');
    await userEvent.type(within(popover).getByTestId('add-field-label-input'), 'Region');
    // The api name carries the suffix before Create.
    expect(within(popover).getByTestId('add-field-api-name-preview')).toHaveTextContent('region__c');
    await userEvent.click(within(popover).getByTestId('add-field-create'));

    await pressStudioSave();

    await waitFor(() => expect(extensionSaves()).toHaveLength(1), { timeout: 8000 });
    expect(ensure).toHaveBeenCalledTimes(1);
    const [[type, name, body, opts]] = extensionSaves();
    expect([type, name]).toEqual(['object_extension', OBJECT]);
    expect(opts).toMatchObject({ mode: 'draft', packageId: PAIR });
    expect(body).toStrictEqual({ extend: OBJECT, fields: { region__c: { type: 'text', label: 'Region' } } });
    // The base object's body is never sent.
    expect(saves().filter(([t]) => t === 'object')).toEqual([]);

    // Wanted 3 — it shows in the Form at once, and its inspector edits the extension.
    expect(cardOf('Region')).toHaveLength(1);
    const inspector = await screen.findByTestId('data-field-inspector');
    // objectstack#35018 — the header names the field by its label; its machine name is under 开发者信息.
    expect(within(inspector.querySelector('header') as HTMLElement).getByText('Region')).toBeInTheDocument();
    expect(within(within(inspector).getByTestId('field-developer-section')).getByDisplayValue('region__c')).toBeInTheDocument();
    const label = within(inspector).getByTestId('field-label-input');
    expect(label).toBeEnabled();
    expect(within(inspector).queryByTestId('field-base-patch-only')).toBeNull();
    await userEvent.type(label, ' code');
    await pressStudioSave();
    await waitFor(
      () =>
        expect(extensionSaves().at(-1)?.[2]).toStrictEqual({
          extend: OBJECT,
          fields: { region__c: { type: 'text', label: 'Region code' } },
        }),
      { timeout: 8000 },
    );
    expect(saves().filter(([t]) => t === 'object')).toEqual([]);
  });

  it('a second add does not ask the ensure door again', async () => {
    await renderBase();
    await openForm();
    await addFromFormToolbar('Region');
    await pressStudioSave();
    await waitFor(() => expect(extensionSaves()).toHaveLength(1), { timeout: 8000 });
    await addFromFormToolbar('Tier');
    await pressStudioSave();
    await waitFor(
      () => expect(Object.keys((extensionSaves().at(-1)?.[2].fields ?? {}) as object)).toEqual(['region__c', 'tier__c']),
      { timeout: 8000 },
    );
    expect(ensure).toHaveBeenCalledTimes(1);
  });

  it('the Records grid "+" offers it too, suffixed the same way', async () => {
    await renderBase();
    await userEvent.click(screen.getByTestId('grid-add-column'));
    const popover = await screen.findByTestId('add-field-popover');
    await userEvent.type(within(popover).getByTestId('add-field-label-input'), 'Region');
    expect(within(popover).getByTestId('add-field-api-name-preview')).toHaveTextContent('region__c');
    await userEvent.click(within(popover).getByTestId('add-field-create'));
    await pressStudioSave();
    await waitFor(() => expect(extensionSaves()).toHaveLength(1), { timeout: 8000 });
    expect(Object.keys(extensionSaves()[0]![2].fields as object)).toEqual(['region__c']);
  });

  it('a published region__c shows once, a second add keeps it, and the popover refuses region__c as taken', async () => {
    // Published: the base serves the merged field, and the pair's row declares it.
    const region = { type: 'text', label: 'Region' };
    srv.served = { ...baseServed(), fields: { ...baseServed().fields, region__c: region } };
    srv.publishedExt = { extend: OBJECT, fields: { region__c: region }, _packageId: PAIR };
    await renderBase();
    await openForm();
    await waitFor(() => expect(cardOf('Region')).toHaveLength(1), { timeout: 8000 });

    await userEvent.click(await screen.findByTestId('data-form-add-extension-field'));
    const popover = await screen.findByTestId('add-field-popover');
    await userEvent.type(within(popover).getByTestId('add-field-label-input'), 'Region');
    // `region__c` is taken: the popover asks for another name, and says why.
    expect(within(popover).getByTestId('add-field-api-name-hint')).toHaveTextContent(
      tFormat('engine.studio.data.addFieldApiNameTaken', 'en', { name: 'region__c' }),
    );
    expect(within(popover).getByTestId('add-field-create')).toHaveAttribute('aria-disabled', 'true');
    await userEvent.clear(within(popover).getByTestId('add-field-label-input'));
    await userEvent.type(within(popover).getByTestId('add-field-label-input'), 'Tier');
    await userEvent.click(within(popover).getByTestId('add-field-create'));

    await pressStudioSave();

    await waitFor(() => expect(extensionSaves()).toHaveLength(1), { timeout: 8000 });
    // The draft starts from the published body: publishing it keeps region__c.
    expect(extensionSaves()[0]![2]).toStrictEqual({
      extend: OBJECT,
      fields: { region__c: region, tier__c: { type: 'text', label: 'Tier' } },
    });
    expect(cardOf('Region')).toHaveLength(1);
    expect(cardOf('Tier')).toHaveLength(1);
  });

  it('a label edit on a base field writes only `label`, into the extension’s fieldPatches', async () => {
    await renderBase();
    await openForm();
    await userEvent.click(cardOf('Account Name')[0]!);
    const inspector = await screen.findByTestId('data-field-inspector');
    const label = within(inspector).getByTestId('field-label-input');
    expect(label).toBeEnabled();
    await userEvent.clear(label);
    await userEvent.type(label, 'Company');
    await pressStudioSave();
    await waitFor(
      () => expect(extensionSaves().at(-1)?.[2]).toStrictEqual({ extend: OBJECT, fieldPatches: { name: { label: 'Company' } } }),
      { timeout: 8000 },
    );
    expect(saves().filter(([t]) => t === 'object')).toEqual([]);
    // Once it is live, the console reads the object again: its labels come from that read (objectstack#46634).
    await waitFor(() => expect(adapter.getObjectSchema).toHaveBeenCalledWith(OBJECT), { timeout: 8000 });
    expect(adapter.getObjectSchema.mock.invocationCallOrder.at(-1)!).toBeGreaterThan(mockClient.publish.mock.invocationCallOrder.at(-1)!);
    // Shown with the patch applied, and still the base's field (its api name stays).
    expect(cardOf('Company')).toHaveLength(1);
  });

  it('an option label of a base field is patched by its stored value', async () => {
    await renderBase();
    await openForm();
    await userEvent.click(cardOf('Industry')[0]!);
    const inspector = await screen.findByTestId('data-field-inspector');
    const optionLabel = within(inspector).getByTestId('option-label');
    expect(optionLabel).toBeEnabled();
    expect(within(inspector).getByTestId('option-value')).toBeDisabled();
    await userEvent.clear(optionLabel);
    await userEvent.type(optionLabel, 'Tech');
    await pressStudioSave();
    await waitFor(
      () =>
        expect(extensionSaves().at(-1)?.[2]).toStrictEqual({
          extend: OBJECT,
          fieldPatches: { industry: { options: { technology: { label: 'Tech' } } } },
        }),
      { timeout: 8000 },
    );
  });

  it('`required` on a base field is not editable, and one sentence names the whitelist', async () => {
    await renderBase();
    await openForm();
    await userEvent.click(cardOf('Account Name')[0]!);
    const inspector = await screen.findByTestId('data-field-inspector');
    expect(within(inspector).getByRole('checkbox', { name: t('designer.field.required', 'en') })).toBeDisabled();
    expect(within(inspector).getByRole('checkbox', { name: t('designer.field.unique', 'en') })).toBeDisabled();
    for (const key of ['designer.field.description', 'designer.field.helpText', 'designer.field.placeholder']) {
      expect(within(inspector).getByLabelText(t(key, 'en'))).toBeEnabled();
    }
    const sentence = within(inspector).getByTestId('field-base-patch-only');
    for (const name of ['designer.field.label', 'designer.field.helpText', 'designer.field.placeholder']) {
      expect(sentence).toHaveTextContent(t(name, 'en'));
    }
    expect(sentence).toHaveTextContent(t('designer.field.basePatchOnly.optionLabels', 'en'));
    // objectstack#28986 — the locked box explains itself: a focusable wrapper
    // described by that sentence; an editable input carries no reason.
    const lock = within(inspector).getByRole('checkbox', { name: t('designer.field.required', 'en') }).closest('[data-disabled-reason]');
    expect(lock).toHaveAttribute('tabindex', '0');
    expect(lock).toHaveAttribute('aria-describedby', sentence.id);
    expect(within(inspector).getByTestId('field-label-input').closest('[data-disabled-reason]')).toBeNull();
  });

  it('a refusal is shown as the server sent it: the ensure door’s, and the save door’s', async () => {
    const walled = 'Only the platform operator may customize an installed package on this deployment.';
    ensure.mockImplementation(async () => {
      throw new Error(walled);
    });
    await renderBase();
    await openForm();
    await addFromFormToolbar('Region');
    await pressStudioSave();
    await waitFor(() => expect(screen.getByText(walled, { exact: false })).toBeInTheDocument(), { timeout: 8000 });

    cleanup();
    vi.clearAllMocks();
    ensure.mockImplementation(async () => PAIR);
    const suffix = 'Field `region__c` is refused: an extension field must end in __c.';
    srv.refuse = Object.assign(new Error(suffix), { status: 400, code: 'VALIDATION_ERROR' });
    await renderBase();
    await openForm();
    await addFromFormToolbar('Region');
    await pressStudioSave();
    await waitFor(() => expect(screen.getByText(suffix, { exact: false })).toBeInTheDocument(), { timeout: 8000 });
  });

  it('walled: Add field draws disabled in the console’s own sentence, and nothing is asked or written', async () => {
    await renderBase({ walled: true });
    expect(screen.queryByTestId('grid-add-column')).toBeNull();
    const blocked = screen.getByTestId('data-add-field-walled');
    expect(blocked).toHaveAttribute('title', WALLED);
    expect(within(blocked).getByRole('button', { name: new RegExp(ADD_FIELD) })).toBeDisabled();
    expect(blocked).toHaveTextContent(WALLED);
    await openForm();
    expect(screen.queryByTestId('data-form-add-extension-field')).toBeNull();
    expect(screen.getByTestId('data-add-field-walled')).toBeInTheDocument();
    // A base field opens read-only, as on any read-only package.
    await userEvent.click(cardOf('Account Name')[0]!);
    const inspector = await screen.findByTestId('data-field-inspector');
    expect(within(inspector).getByTestId('field-label-input')).toBeDisabled();
    await new Promise((r) => setTimeout(r, 300));
    expect(ensure).not.toHaveBeenCalled();
    expect(mockClient.save).not.toHaveBeenCalled();
  });
});

describe('CONTROL: a writable package’s add-field is unchanged (objectstack#28575)', () => {
  it('a plain name into the object’s own body, and a fully editable inspector', async () => {
    render(
      <StudioSaveHarness><MemoryRouter initialEntries={['/studio/com.example.showcase/data']}>
        <DataPillar objectName={OBJECT} packageId="com.example.showcase" />
      </MemoryRouter></StudioSaveHarness>,
    );
    await waitFor(() => expect(screen.getByTestId('records-panel')).toBeInTheDocument(), { timeout: 8000 });
    await openForm();
    expect(screen.queryByTestId('data-form-add-extension-field')).toBeNull();
    await userEvent.click(within(screen.getByTestId('form-toolbar')).getByRole('button', { name: ADD_FIELD }));
    const popover = await screen.findByTestId('add-field-popover');
    await userEvent.type(within(popover).getByTestId('add-field-label-input'), 'Region');
    expect(within(popover).getByTestId('add-field-api-name-preview')).toHaveTextContent(/^.*region$/);
    await userEvent.click(within(popover).getByTestId('add-field-create'));
    const inspector = await screen.findByTestId('data-field-inspector');
    expect(within(inspector).queryByTestId('field-base-patch-only')).toBeNull();
    expect(within(inspector).getByRole('checkbox', { name: t('designer.field.required', 'en') })).toBeEnabled();
    await pressStudioSave();
    await waitFor(() => expect(saves().some(([type]) => type === 'object')).toBe(true), { timeout: 8000 });
    const [, , body] = saves().filter(([type]) => type === 'object').at(-1)!;
    expect(Object.keys(body.fields as object)).toEqual(['name', 'industry', 'region']);
    expect(extensionSaves()).toEqual([]);
    expect(ensure).not.toHaveBeenCalled();
  });
});

describe('A Chinese label names a base object\'s extension field by pinyin, suffixed (objectstack#29690)', () => {
  it('previews kehu_dengji__c and writes the field under exactly that name into the pair', async () => {
    await renderBase();
    await openForm();
    await userEvent.click(await screen.findByTestId('data-form-add-extension-field'));
    const popover = await screen.findByTestId('add-field-popover');
    await userEvent.type(within(popover).getByTestId('add-field-label-input'), '客户等级');
    expect(within(popover).getByTestId('add-field-api-name-preview')).toHaveTextContent('kehu_dengji__c');
    await userEvent.click(within(popover).getByTestId('add-field-create'));
    await pressStudioSave();
    await waitFor(() => expect(extensionSaves()).toHaveLength(1), { timeout: 8000 });
    expect(extensionSaves()[0][2]).toStrictEqual({
      extend: OBJECT,
      fields: { kehu_dengji__c: { type: 'text', label: '客户等级' } },
    });
  });
});

describe('the object header says where a base object’s extension is saved (objectstack#29691)', () => {
  const SAVED_TO = 'Saved to HotCRM’s customizations';
  const savedTo = () => within(screen.getByTestId('data-object-header')).queryByTestId('data-object-saved-to');
  // objectstack#30436 — and the sheet's second sentence, naming the real pair.
  const ENVIRONMENT =
    'These changes are kept in this environment’s database as items of com.example.hotcrm.custom, not in your project’s source. They reach another environment only through os package export.';
  const environment = () =>
    within(screen.getByTestId('data-object-header')).queryByTestId('data-object-saved-to-environment');

  it('the first add makes the extension, and the header says it is saved to the base’s customizations', async () => {
    await renderBase();
    await openForm();
    expect(savedTo()).toBeNull();
    await addFromFormToolbar('Region');
    await pressStudioSave();
    await waitFor(() => expect(extensionSaves()).toHaveLength(1), { timeout: 8000 });
    await waitFor(() => expect(savedTo()).toHaveTextContent(SAVED_TO), { timeout: 8000 });
    expect(environment()).toHaveTextContent(ENVIRONMENT);
    expect(savedTo()!.closest('[data-slot="item-note"]')).not.toBeNull();
  });

  it('a base object the pair’s published extension already extends says it on open', async () => {
    const region = { type: 'text', label: 'Region' };
    srv.served = { ...baseServed(), fields: { ...baseServed().fields, region__c: region } };
    srv.publishedExt = { extend: OBJECT, fields: { region__c: region }, _packageId: PAIR };
    await renderBase();
    await waitFor(() => expect(savedTo()).toHaveTextContent(SAVED_TO), { timeout: 8000 });
    expect(environment()).toHaveTextContent(ENVIRONMENT);
  });

  it('CONTROL: a base object with no extension says nothing of the kind', async () => {
    await renderBase();
    await openForm();
    // The extension has been read: its Add field is offered.
    await screen.findByTestId('data-form-add-extension-field', undefined, { timeout: 8000 });
    expect(savedTo()).toBeNull();
    expect(screen.getByTestId('data-object-header').querySelector('[data-slot="item-note"]')).toBeNull();
  });

  it('CONTROL: an object of a writable package says nothing of the kind', async () => {
    render(
      <StudioSaveHarness><MemoryRouter initialEntries={['/studio/com.example.showcase/data']}>
        <DataPillar objectName={OBJECT} packageId="com.example.showcase" />
      </MemoryRouter></StudioSaveHarness>,
    );
    await waitFor(() => expect(screen.getByTestId('records-panel')).toBeInTheDocument(), { timeout: 8000 });
    expect(savedTo()).toBeNull();
  });
});

describe('a platform object extended in the organization customization package (objectstack#44452)', () => {
  const organization = { organization: true } as const;

  it('Add field saves the extension, and the header says which package holds it, not a base’s customizations', async () => {
    await renderBase(organization);
    await openForm();
    await addFromFormToolbar('Region');
    await pressStudioSave();
    await waitFor(() => expect(extensionSaves()).toHaveLength(1), { timeout: 8000 });
    expect(extensionSaves()[0][2]).toStrictEqual({ extend: OBJECT, fields: { region__c: { type: 'text', label: 'Region' } } });
    expect(extensionSaves()[0][3]).toMatchObject({ mode: 'draft', packageId: PAIR });
    await waitFor(() => expect(screen.getByTestId('data-object-saved-to-environment')).toHaveTextContent(PAIR));
    expect(screen.queryByTestId('data-object-saved-to')).toBeNull();
  });

  it('the layout is read-only: a shipped field is a read-only card, and nothing asks for a layout', async () => {
    await renderBase(organization);
    await openForm();
    expect(screen.queryAllByLabelText(tFormat('engine.studio.designer.fieldAriaReadOnly', 'en', { label: 'Industry' }))).toHaveLength(1);
    expect(screen.queryAllByLabelText(tFormat('engine.studio.designer.fieldAria', 'en', { label: 'Industry' }))).toEqual([]);
  });
});

describe('an unfinished field added to a read-only base object is held, not sent (objectstack#47151)', () => {
  const heldLine = (key: 'engine.studio.held.needsTarget' | 'engine.studio.held.needsOptions', field: string) =>
    tFormat('engine.studio.held.lineExplicit', 'en', { clause: tFormat(key, 'en', { field }) });
  // The related-object picker reads the package list and, once picked, the target's fields; the fetch
  // double is torn down only after the last case's own cleanup.
  beforeAll(() => {
    Object.assign(mockClient, { withPreviewDrafts: () => mockClient });
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{"success":true,"data":{"packages":[]}}', { status: 200 })));
  });
  afterAll(() => {
    vi.unstubAllGlobals();
  });

  it('a Lookup with no target: the line names it, Save sends nothing, and a target lets the Save go', async () => {
    await renderBase();
    await openForm();
    await addFromFormToolbar('Probe link', /^Lookup$/);
    await pressStudioSave();

    await waitFor(() =>
      expect(screen.getByTestId('studio-held-message')).toHaveTextContent(
        heldLine('engine.studio.held.needsTarget', 'Probe link'),
      ),
    );
    expect(saves(), 'a Lookup with no target is not sent').toEqual([]);
    expect(screen.queryByTestId('studio-refusal')).toBeNull();
    expect(cardOf('Probe link'), 'the edit stays').toHaveLength(1);

    const target = screen.getByText(t('designer.field.relatedObject', 'en'), { selector: 'label' }).parentElement!
      .querySelector('input') as HTMLInputElement;
    await userEvent.click(target);
    await userEvent.type(target, OBJECT);
    await userEvent.keyboard('{Enter}');
    await waitFor(() => expect(screen.queryByTestId('studio-held')).toBeNull());
    await pressStudioSave();
    await waitFor(() => expect(extensionSaves()).toHaveLength(1), { timeout: 8000 });
    expect(extensionSaves()[0][2].fields).toMatchObject({ probe_link__c: { type: 'lookup', reference: OBJECT } });
  });

  it('a Picklist with no option, in the organization customization package: held until it has one', async () => {
    await renderBase({ organization: true });
    await openForm();
    await addFromFormToolbar('Probe pick', /^Picklist$/);
    await pressStudioSave();

    await waitFor(() =>
      expect(screen.getByTestId('studio-held-message')).toHaveTextContent(
        heldLine('engine.studio.held.needsOptions', 'Probe pick'),
      ),
    );
    expect(saves()).toEqual([]);

    fireEvent.change(screen.getByPlaceholderText(t('designer.field.optValue', 'en')), { target: { value: 'open' } });
    await waitFor(() => expect(screen.queryByTestId('studio-held')).toBeNull());
    await pressStudioSave();
    await waitFor(() => expect(extensionSaves()).toHaveLength(1), { timeout: 8000 });
    expect(extensionSaves()[0][2].fields).toMatchObject({
      probe_pick__c: { type: 'select', options: [expect.objectContaining({ value: 'open' })] },
    });
  });

  it('CONTROL: a field the app ships without its target does not hold the customer\'s finished field', async () => {
    srv.served = { ...baseServed(), fields: { ...baseServed().fields, parent: { type: 'lookup', label: 'Parent' } } };
    await renderBase();
    await openForm();
    await addFromFormToolbar('Region');
    await pressStudioSave();
    await waitFor(() => expect(extensionSaves()).toHaveLength(1), { timeout: 8000 });
    expect(screen.queryByTestId('studio-held')).toBeNull();
  });

  it('CONTROL: what the save door takes unfinished, a formula with no formula yet, is still sent', async () => {
    await renderBase();
    await openForm();
    await addFromFormToolbar('Probe formula', /^Formula$/);
    await pressStudioSave();
    await waitFor(() => expect(extensionSaves()).toHaveLength(1), { timeout: 8000 });
    expect(screen.queryByTestId('studio-held')).toBeNull();
  });
});

describe('a base object follows an extension draft the copilot writes (objectstack#32610)', () => {
  it('the pair\'s extension is re-read on the pulse, and its field shows in the Form', async () => {
    await renderBase();
    await openForm();
    expect(cardOf('Region')).toHaveLength(0);
    const extensionDraftReads = () =>
      (mockClient.getDraft.mock.calls as unknown as Array<[string, string]>).filter(([type]) => type === 'object_extension').length;
    const before = extensionDraftReads();

    // The copilot's tool stored an extension draft at the pair.
    srv.draftExt = { extend: OBJECT, fields: { region__c: { type: 'text', label: 'Region' } } };
    await act(async () => {
      emitMetadataRefresh();
    });

    await waitFor(() => expect(cardOf('Region')).toHaveLength(1), { timeout: 8000 });
    expect(extensionDraftReads()).toBe(before + 1);
  });

  it('a second pulse before the first re-read has landed keeps the extension\'s open field (objectstack#48074)', async () => {
    srv.draftExt = { extend: OBJECT, fields: { region__c: { type: 'text', label: 'Region' } } };
    await renderBase();
    await openForm();
    await waitFor(() => expect(cardOf('Region')).toHaveLength(1), { timeout: 8000 });
    await userEvent.click(cardOf('Region')[0]!);
    const open = () => within(screen.getByTestId('data-field-inspector')).getByTestId('field-label-input');
    await waitFor(() => expect(open()).toHaveValue('Region'), { timeout: 8000 });

    const read = mockClient.getDraft.getMockImplementation()!;
    onTestFinished(() => void mockClient.getDraft.mockImplementation(read));
    const held: Array<() => void> = [];
    mockClient.getDraft.mockImplementation(async (type, name, opts) => {
      if (type === 'object_extension') await new Promise<void>((resolve) => held.push(resolve));
      return read(type, name, opts);
    });
    srv.draftExt = { extend: OBJECT, fields: { region__c: { type: 'text', label: 'Sales region' } } };
    for (const pulses of [1, 2]) {
      await act(async () => {
        emitMetadataRefresh();
      });
      await waitFor(() => expect(held).toHaveLength(pulses));
    }
    expect(open()).toHaveValue('Region');
    await act(async () => held.forEach((land) => land()));
    await waitFor(() => expect(open()).toHaveValue('Sales region'));
  });
});

/**
 * objectstack#36505 (ADR-0146 D10) — the 「字段布局」 tab of an installed
 * object: no longer walled read-only, its edits go into the pair's extension
 * as the WHOLE arrangement (`fieldGroups`, every group listing its members),
 * saved and published by the extension's Save with the rest of the buffer;
 * the base object is never written, and the canvas marks each field's source.
 */
describe('the Field layout tab arranges an installed object into its pair (objectstack#36505)', () => {
  const groupedServed = () => ({
    ...baseServed(),
    fieldGroups: [{ key: 'basic', label: 'Basic' }, { key: 'more', label: 'More' }],
    fields: {
      name: { type: 'text', label: 'Account Name', required: true, group: 'basic' },
      industry: { type: 'select', label: 'Industry', options: [{ value: 'technology', label: 'Technology' }], group: 'more' },
      // Served in `more`, where the pair's published placement put it.
      region__c: { type: 'text', label: 'Region', group: 'more' },
    },
  });
  const DELETE_GROUP = t('engine.studio.designer.groupDelete', 'en');
  const sourceOf = (label: string) => within(cardOf(label)[0]!).queryByTestId('field-source-mark')?.getAttribute('data-source');

  beforeEach(() => {
    srv.served = groupedServed();
    srv.publishedExt = {
      extend: OBJECT,
      fields: { region__c: { type: 'text', label: 'Region' } },
      fieldPatches: { name: { label: 'Account Name' } },
      place: [{ field: 'region__c', group: 'more' }, { list: 'crm_contact', after: 'sys_activity' }],
      _packageId: PAIR,
    };
  });

  it('the tab reads Field layout and says where its groups are used; the canvas is editable and marks each source', async () => {
    await renderBase();
    expect(FORM).toBe('Field layout');
    await openForm();
    expect(screen.getByTestId('form-layout-used-on')).toHaveTextContent(t('engine.studio.data.form.usedOn', 'en'));
    expect(await screen.findByTestId('form-designer-add-section-footer')).toBeInTheDocument();
    await waitFor(() => expect(sourceOf('Region')).toBe('environment'), { timeout: 8000 });
    expect(sourceOf('Account Name')).toBe('base');
    expect(sourceOf('Industry')).toBe('base');
  });

  it('deleting a group writes the whole arrangement into the pair, keeps every other key, and never writes the base', async () => {
    await renderBase();
    await openForm();
    await screen.findByDisplayValue('Basic', undefined, { timeout: 8000 });
    const basic = screen.getByDisplayValue('Basic').closest('.\\@container') as HTMLElement;
    await userEvent.click(within(basic).getByRole('button', { name: DELETE_GROUP }));
    await pressStudioSave();
    await waitFor(() => expect(extensionSaves()).toHaveLength(1), { timeout: 8000 });

    const [, name, body, opts] = extensionSaves()[0];
    expect([name, opts.packageId]).toEqual([OBJECT, PAIR]);
    // The whole arrangement, every group listing its members: `name` left
    // `basic` with it, so it is listed nowhere and shows after the last group.
    expect(body.fieldGroups).toEqual([{ key: 'more', label: 'More', fields: ['industry', 'region__c'] }]);
    // Every other key of the stored extension is kept; the field placement
    // the arrangement replaces is taken off, the tab placement stays.
    expect(body.fields).toEqual({ region__c: { type: 'text', label: 'Region' } });
    expect(body.fieldPatches).toEqual({ name: { label: 'Account Name' } });
    expect(body.place).toEqual([{ list: 'crm_contact', after: 'sys_activity' }]);
    const parsed = ObjectExtensionSchema.safeParse(body);
    expect(parsed.success, JSON.stringify(parsed.error?.issues)).toBe(true);
    expect(saves().some(([type]) => type === 'object')).toBe(false);
    expect(mockClient.publish).toHaveBeenCalledWith('object_extension', OBJECT, expect.objectContaining({ packageId: PAIR }));
  });

  it('CONTROL: walled, the layout stays read-only and nothing is written', async () => {
    await renderBase({ walled: true });
    await openForm();
    await screen.findByText('Basic', undefined, { timeout: 8000 });
    expect(screen.queryByTestId('form-designer-add-section-footer')).toBeNull();
    expect(screen.queryByRole('button', { name: DELETE_GROUP })).toBeNull();
    await new Promise((r) => setTimeout(r, 300));
    expect(mockClient.save).not.toHaveBeenCalled();
  });
});

/**
 * A Save that removes or retypes a live field of the extension asks first, in
 * the object's Save's words, and declined sends nothing; a Save that loses
 * nothing asks nothing.
 */
describe('the extension\'s Save asks before a live field goes (objectstack#45312)', () => {
  const region = { type: 'text', label: 'Region' };
  beforeEach(() => {
    srv.publishedExt = { extend: OBJECT, fields: { region__c: region }, _packageId: PAIR };
    srv.served = mergedServed(srv.publishedExt);
  });

  const removes = (field: string) => tFormat('engine.studio.save.loses.removed', 'en', { field });

  /** Press Save, answer its question, and return the changes it named. */
  async function saveAnswering(go: boolean): Promise<string[]> {
    await pressStudioSave({ settle: false });
    const dialog = await screen.findByTestId('object-irreversible-confirm');
    const asked = within(dialog).getAllByRole('listitem').map((li) => li.textContent ?? '');
    await userEvent.click(within(dialog).getByTestId(go ? 'object-irreversible-go' : 'object-irreversible-cancel'));
    await waitFor(() => expect(screen.queryByTestId('object-irreversible-confirm')).toBeNull());
    return asked;
  }
  const asksNothing = () => expect(screen.queryByTestId('object-irreversible-confirm')).toBeNull();

  async function openField(label: string): Promise<HTMLElement> {
    await waitFor(() => expect(cardOf(label)).toHaveLength(1), { timeout: 8000 });
    await userEvent.click(cardOf(label)[0]!);
    return screen.findByTestId('data-field-inspector');
  }

  async function removeField(label: string): Promise<void> {
    await openField(label);
    await userEvent.click(screen.getByTestId('field-more-menu'));
    await userEvent.click(await screen.findByTestId('field-remove'));
    await confirmFieldRemoval();
    await waitFor(() => expect(cardOf(label)).toHaveLength(0), { timeout: 8000 });
  }

  it('a removed live field is asked about once, in the delete dialog, with its values; Save publishes it, forced', async () => {
    await renderBase();
    await openForm();
    await openField('Region');
    await userEvent.click(screen.getByTestId('field-more-menu'));
    await userEvent.click(await screen.findByTestId('field-remove'));
    await waitFor(() => expect(screen.getByTestId('field-remove-confirm')).toHaveTextContent(t('designer.field.remove.losesData', 'en')));
    await userEvent.click(screen.getByTestId('field-remove-confirm-cancel'));
    expect(cardOf('Region')).toHaveLength(1);

    await removeField('Region');
    await pressStudioSave();
    asksNothing();
    await waitFor(() => expect(mockClient.publish).toHaveBeenCalledTimes(1), { timeout: 8000 });
    expect(extensionSaves().map(([, , body]) => body.fields ?? {})).toEqual([{}]);
    // objectstack#45355 — the door asks too: agreed to here, the save says so.
    expect(extensionSaves()[0]![3]).toMatchObject({ packageId: PAIR, force: true });
  });

  it('a live field given another type is asked about by its old and new type', async () => {
    await renderBase();
    await openForm();
    const inspector = await openField('Region');
    await userEvent.click(within(inspector).getByRole('combobox', { name: t('designer.field.type', 'en') }));
    await userEvent.click(document.querySelector('[role="option"][data-field-type="number"]') as HTMLElement);
    expect(await saveAnswering(false)).toEqual([
      tFormat('engine.studio.save.loses.retyped', 'en', {
        field: 'Region',
        from: fieldTypeName('text', 'en'),
        to: fieldTypeName('number', 'en'),
      }),
    ]);
    expect(mockClient.save).not.toHaveBeenCalled();

    await saveAnswering(true);
    await waitFor(() => expect(mockClient.publish).toHaveBeenCalledTimes(1), { timeout: 8000 });
    expect(extensionSaves().map(([, , , opts]) => opts)).toEqual([expect.objectContaining({ force: true })]);
  });

  it('an added field, a label edit and a base field\'s patch ask nothing', async () => {
    await renderBase();
    await openForm();
    await addFromFormToolbar('Tier');
    await userEvent.type(within(await openField('Region')).getByTestId('field-label-input'), ' code');
    await userEvent.type(within(await openField('Account Name')).getByTestId('field-label-input'), ' (legal)');
    await pressStudioSave();
    await waitFor(() => expect(extensionSaves()).toHaveLength(1), { timeout: 8000 });
    expect(extensionSaves()[0]![2]).toMatchObject({
      fields: { region__c: { label: 'Region code' }, tier__c: { label: 'Tier' } },
      fieldPatches: { name: { label: 'Account Name (legal)' } },
    });
    asksNothing();
    // objectstack#45355 — nothing was asked, so nothing is forced past the door.
    expect(extensionSaves()[0]![3]).not.toHaveProperty('force');
  });

  it('a field added on this page and removed before any Save asks nothing; once saved, its delete dialog names its values', async () => {
    await renderBase();
    await openForm();
    await addFromFormToolbar('Tier');
    await removeField('Tier');
    await userEvent.type(within(await openField('Region')).getByTestId('field-label-input'), ' code');
    await pressStudioSave();
    await waitFor(() => expect(mockClient.publish).toHaveBeenCalledTimes(1), { timeout: 8000 });
    asksNothing();

    await addFromFormToolbar('Score');
    await pressStudioSave();
    await waitFor(() => expect(mockClient.publish).toHaveBeenCalledTimes(2), { timeout: 8000 });
    await openField('Score');
    await userEvent.click(screen.getByTestId('field-more-menu'));
    await userEvent.click(await screen.findByTestId('field-remove'));
    await waitFor(() => expect(screen.getByTestId('field-remove-confirm')).toHaveTextContent(t('designer.field.remove.losesData', 'en')));
  });

  it('a pending draft that already dropped the live field is asked about when a Save makes it live', async () => {
    srv.draftExt = { extend: OBJECT, fields: {} };
    await renderBase();
    await openForm();
    await addFromFormToolbar('Tier');
    expect(await saveAnswering(false)).toEqual([removes('Region')]);
    expect(mockClient.save).not.toHaveBeenCalled();
  });
});

describe('the Validations tab of an installed object writes the customer’s rules into its pair (objectstack#39471)', () => {
  const VALIDATIONS = t('engine.studio.data.tab.rules', 'en');
  const units = { type: 'number', label: 'Units' };
  const PACKAGE_RULE = { name: 'name_present', type: 'script', condition: "record.name == ''", message: 'Name is required' };
  const CUSTOMER_RULE = { name: 'tier_set', type: 'script', condition: 'record.units__c == 0', message: 'Units must be set' };

  beforeEach(() => {
    // The pair's published extension adds `units__c`; the base serves it merged, beside its own rule.
    srv.publishedExt = { extend: OBJECT, fields: { units__c: units }, _packageId: PAIR };
    srv.served = { ...baseServed(), fields: { ...baseServed().fields, units__c: units }, validations: [PACKAGE_RULE] };
  });

  async function openValidations() {
    await userEvent.click(screen.getByTestId('data-tabs-advanced'));
    await userEvent.click(await screen.findByRole('menuitemradio', { name: VALIDATIONS }));
    await screen.findByText('name_present', undefined, { timeout: 8000 });
  }

  it('lists the package’s rule read-only, and a new rule over the customer’s field is saved into the pair’s extension, never the base', async () => {
    await renderBase();
    await openValidations();
    expect(screen.getByTestId('rule-from-package').closest('button')).toHaveTextContent('name_present');
    expect(screen.getByDisplayValue('Name is required')).toBeDisabled();

    await userEvent.click(screen.getByRole('button', { name: /New/ }));
    await userEvent.click(await screen.findByTestId('rule-preset-not_negative'));
    await pressStudioSave();

    await waitFor(() => expect(extensionSaves()).toHaveLength(1), { timeout: 8000 });
    const [, name, body, opts] = extensionSaves()[0];
    expect([name, opts.packageId, opts.mode]).toEqual([OBJECT, PAIR, 'draft']);
    // The extension keeps its field and gains the rule; the package's rule is not sent.
    expect(body.fields).toEqual({ units__c: units });
    const rules = body.validations as Array<Record<string, unknown>>;
    expect(rules).toHaveLength(1);
    expect(rules[0]).toMatchObject({ type: 'script', condition: 'record.units__c != null && record.units__c < 0' });
    expect(rules[0].name).not.toBe('name_present');
    const parsed = ObjectExtensionSchema.safeParse(body);
    expect(parsed.success, JSON.stringify(parsed.error?.issues)).toBe(true);
    expect(saves().some(([type]) => type === 'object')).toBe(false);
    expect(mockClient.publish).toHaveBeenCalledWith('object_extension', OBJECT, expect.objectContaining({ packageId: PAIR }));
  });

  it('a published customer rule shows once, as the customer’s, and its edit replaces it in the extension', async () => {
    srv.publishedExt = { extend: OBJECT, fields: { units__c: units }, validations: [CUSTOMER_RULE], _packageId: PAIR };
    // objectstack#39738 — the served read names each rule's package.
    srv.served = {
      ...(srv.served as Record<string, unknown>),
      validations: [PACKAGE_RULE, CUSTOMER_RULE],
      _validationRuleProvenance: [
        { name: 'name_present', packageId: BASE, state: 'active' },
        { name: 'tier_set', packageId: PAIR, state: 'active' },
      ],
    };
    await renderBase();
    await openValidations();
    expect(screen.getAllByText('tier_set')).toHaveLength(1);
    expect(screen.getAllByTestId('rule-from-package')).toHaveLength(1);

    await userEvent.click(screen.getByText('tier_set'));
    const message = screen.getByDisplayValue('Units must be set');
    expect(message).toBeEnabled();
    await userEvent.type(message, '!');
    await pressStudioSave();
    await waitFor(() => expect(extensionSaves()).toHaveLength(1), { timeout: 8000 });
    expect(extensionSaves()[0][2].validations).toEqual([{ ...CUSTOMER_RULE, message: 'Units must be set!' }]);
  });

  it('objectstack#39738 — ownership is the served read’s word: a pair copy identical to the package’s rule is held, says it does not run, and the package’s rule stays the package’s', async () => {
    // The pair's published extension carries a copy of the package rule, byte for byte (a row from
    // before the suffix rule). A body comparison read it as the customer's rule and hid the package's.
    srv.publishedExt = { extend: OBJECT, fields: { units__c: units }, validations: [{ ...PACKAGE_RULE }], _packageId: PAIR };
    srv.served = {
      ...(srv.served as Record<string, unknown>),
      validations: [PACKAGE_RULE],
      _validationRuleProvenance: [
        { name: 'name_present', packageId: BASE, state: 'active' },
        { name: 'name_present', packageId: PAIR, state: 'held', heldBy: BASE },
      ],
    };
    await renderBase();
    await userEvent.click(screen.getByTestId('data-tabs-advanced'));
    await userEvent.click(await screen.findByRole('menuitemradio', { name: VALIDATIONS }));
    const held = await screen.findAllByTestId('rule-held-by-package', undefined, { timeout: 8000 });
    expect(screen.getAllByTestId('rule-from-package')).toHaveLength(1);
    expect(held).toHaveLength(1);
    expect(held[0]).toHaveTextContent(tFormat('engine.studio.rules.heldDoesNotRun', 'en', { name: 'name_present', package: BASE }));
    expect(mockClient.get).toHaveBeenCalledWith('object', OBJECT, { packageId: BASE });
  });

  /** objectstack#42818 — the refused half of the same Save. */
  describe('a Save the server refuses over a customer rule (objectstack#42818)', () => {
    const EDITED = "record.name == 'Acme Inc'";
    const REASON = 'compares a field with an option label';
    const guardRaw = () => screen.getAllByRole('combobox').find((el) => el.tagName === 'TEXTAREA') as HTMLTextAreaElement;

    /** Types the guard in raw CEL, leaving the builder first when that is what shows. */
    async function typeGuard(text: string) {
      if (!guardRaw()) await userEvent.click(screen.getByText('Expression'));
      fireEvent.change(guardRaw(), { target: { value: text } });
    }

    async function refuseOnce() {
      srv.publishedExt = { extend: OBJECT, fields: { units__c: units }, validations: [CUSTOMER_RULE], _packageId: PAIR };
      srv.served = {
        ...(srv.served as Record<string, unknown>),
        validations: [PACKAGE_RULE, CUSTOMER_RULE],
        _validationRuleProvenance: [
          { name: 'name_present', packageId: BASE, state: 'active' },
          { name: 'tier_set', packageId: PAIR, state: 'active' },
        ],
      };
      mockClient.reset.mockImplementationOnce(async () => {
        srv.draftExt = null;
        return {};
      });
      mockClient.publish.mockImplementationOnce(async () => {
        throw Object.assign(new Error('refused'), {
          status: 422, code: 'INVALID_METADATA',
          issues: [{ rule: 'any', path: 'objectExtensions[0].validations.tier_set.condition', message: REASON }],
        });
      });
      await renderBase();
      await openValidations();
      await userEvent.click(screen.getByText('tier_set'));
      await typeGuard(EDITED);
      await pressStudioSave();
      expect(extensionSaves()).toHaveLength(1);
      expect(await screen.findByTestId('cel-server-error', undefined, { timeout: 8000 })).toHaveTextContent(REASON);
    }

    it('shows the reason at the rule, in one strip, and holds the next Save until the text changes', async () => {
      await refuseOnce();
      expect(guardRaw().value).toBe(EDITED);
      expect(screen.queryByText('Valid CEL')).toBeNull();
      expect(screen.getAllByTestId('studio-refusal')).toHaveLength(1);
      expect(screen.getByTestId('studio-refusal-message')).toHaveTextContent('tier_set');
      expect(screen.queryByTestId('studio-held')).toBeNull();
      await pressStudioSave();
      expect(extensionSaves()).toHaveLength(1);

      fireEvent.change(guardRaw(), { target: { value: 'record.units__c == 1' } });
      await pressStudioSave();
      await waitFor(() => expect(extensionSaves()).toHaveLength(2), { timeout: 8000 });
      expect(extensionSaves()[1][2].validations).toEqual([{ ...CUSTOMER_RULE, condition: 'record.units__c == 1' }]);
    });

    it('Cancel drops the refusal with the edit', async () => {
      await refuseOnce();
      await pressStudioCancel();
      await waitFor(() => expect(screen.queryByTestId('cel-server-error')).toBeNull(), { timeout: 8000 });
      await userEvent.click(await screen.findByText('tier_set'));
      await typeGuard(EDITED);
      await pressStudioSave();
      await waitFor(() => expect(extensionSaves()).toHaveLength(2), { timeout: 8000 });
    });
  });

  it('CONTROL: walled, every rule is read-only, no New is offered, and nothing is written', async () => {
    await renderBase({ walled: true });
    await openValidations();
    expect(screen.queryByRole('button', { name: /New/ })).toBeNull();
    expect(screen.getByDisplayValue('Name is required')).toBeDisabled();
    await new Promise((r) => setTimeout(r, 300));
    expect(mockClient.save).not.toHaveBeenCalled();
  });
});

describe('a base field renamed in a translated console is the pair translation, saved by the page Save (objectstack#39470)', () => {
  /** The base ships a zh-CN translation of `name`; the console reads zh-CN; the deployment authors in en. */
  const renderZh = (over: Partial<StudioBaseCustomization> = {}, shown = '客户名称') => renderIn('zh-CN', '客户名称', over, shown);

  /** The Label input of `name` in a console that reads `language`, where the base's translation of it is `translated`. */
  async function renderIn(language: 'en' | 'zh-CN', translated: string, over: Partial<StudioBaseCustomization> = {}, shown = translated) {
    srv.locales = { codes: ['en', 'zh-CN'], defaultLocale: 'en', sourceLocale: 'en' };
    const instance = createI18n({
      defaultLanguage: language,
      detectBrowserLanguage: false,
      resources: { [language]: { hotcrm: { fields: { [OBJECT]: { name: translated } } } } },
    });
    render(
      <I18nProvider instance={instance}>
        <StudioSaveHarness><MemoryRouter initialEntries={[`/studio/${BASE}/data`]}>
          <DataPillar objectName={OBJECT} packageId={BASE} readOnly customization={customizationOf(over)} />
        </MemoryRouter></StudioSaveHarness>
      </I18nProvider>,
    );
    await waitFor(() => expect(screen.getByTestId('records-panel')).toBeInTheDocument(), { timeout: 8000 });
    // A zh-CN console draws the designer in its zh table.
    await userEvent.click(screen.getAllByRole('button', { name: t('engine.studio.data.tab.form', language) })[0]);
    await screen.findByRole('button', { name: t('engine.studio.data.form.layout', language), pressed: true });
    const cards = [...new Set([translated, 'Account Name'])].flatMap((label) => [
      ...screen.queryAllByLabelText(tFormat('engine.studio.designer.fieldAria', language, { label })),
      ...screen.queryAllByLabelText(tFormat('engine.studio.designer.fieldAriaReadOnly', language, { label })),
    ]);
    await userEvent.click(cards[0]!);
    const inspector = await screen.findByTestId('data-field-inspector');
    const label = within(inspector).getByTestId('field-label-input');
    await waitFor(() => expect(label).toHaveValue(shown), { timeout: 8000 });
    return label;
  }

  const translationSaves = () => saves().filter(([type]) => type === 'translation');

  it('Save writes the rename as the zh-CN translation in the pair, and publishes it there', async () => {
    const label = await renderZh();
    await userEvent.clear(label);
    await userEvent.type(label, '公司名称');
    expect(screen.getByTestId('field-label-translated-in')).toBeInTheDocument();
    await pressStudioSave();
    await waitFor(() => expect(translationSaves()).toHaveLength(1), { timeout: 8000 });
    const [, name, body, opts] = translationSaves()[0]!;
    expect(name).toBe(`${OBJECT}_fields_zh_cn`);
    expect(body).toStrictEqual({
      name: `${OBJECT}_fields_zh_cn`,
      locale: 'zh-CN',
      objects: { [OBJECT]: { fields: { name: { label: '公司名称' } } } },
    });
    expect(opts).toMatchObject({ mode: 'draft', packageId: PAIR, ifNoneMatch: '*' });
    await waitFor(
      () => expect(mockClient.publish).toHaveBeenCalledWith('translation', `${OBJECT}_fields_zh_cn`, expect.objectContaining({ packageId: PAIR })),
      { timeout: 8000 },
    );
    // The field's own label, which every other language reads, is not patched, and the base is never written.
    expect(extensionSaves()).toEqual([]);
    expect(saves().filter(([t]) => t === 'object')).toEqual([]);
  });

  it('objectstack#46634 — in the source language a label typed letter by letter stays the label itself', async () => {
    // The package's own English translation repeats its label, as a generated bundle does.
    const label = await renderIn('en', 'Account Name');
    await userEvent.type(label, ' 2nd');
    expect(label).toHaveValue('Account Name 2nd');
    expect(screen.queryByTestId('field-label-translated-in')).toBeNull();
    await pressStudioSave();
    await waitFor(() => expect(extensionSaves()).toHaveLength(1), { timeout: 8000 });
    expect(extensionSaves()[0]![2]).toStrictEqual({ extend: OBJECT, fieldPatches: { name: { label: 'Account Name 2nd' } } });
    expect(translationSaves()).toEqual([]);
  });

  it('Cancel drops the staged rename: nothing is written', async () => {
    const label = await renderZh();
    await userEvent.clear(label);
    await userEvent.type(label, '公司名称');
    await pressStudioCancel();
    await waitFor(() => expect(screen.queryByTestId('studio-save')).toBeNull(), { timeout: 8000 });
    expect(translationSaves()).toEqual([]);
    expect(extensionSaves()).toEqual([]);
  });

  it('objectstack#46672 — the organization customization package takes it too: the rename is its zh-CN translation, and the label itself is not patched', async () => {
    const label = await renderZh({ organization: true });
    await userEvent.type(label, ' 2');
    await pressStudioSave();
    await waitFor(() => expect(translationSaves()).toHaveLength(1), { timeout: 8000 });
    expect(translationSaves()[0]![2]).toMatchObject({ locale: 'zh-CN', objects: { [OBJECT]: { fields: { name: { label: '客户名称 2' } } } } });
    expect(translationSaves()[0]![3]).toMatchObject({ packageId: PAIR });
    expect(extensionSaves()).toEqual([]);
  });
});
