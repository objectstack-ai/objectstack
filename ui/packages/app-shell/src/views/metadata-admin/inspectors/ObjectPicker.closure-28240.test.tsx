// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#28240 — the picker offers only what the edited package's
 * closure admits: its own objects, its declared dependencies' and the
 * platform's. The card's repro is the pin: a new writable package with no
 * dependencies, a record trigger's object picker, and a showcase object the
 * publish gate would refuse after the save.
 *
 * The closure is computed by the real `@objectstack/lint` functions the gate
 * runs (`resolvePackageClosure`, `narrowObjectsToPackageClosure`); only the
 * two reads are doubled — the object list and `GET /api/v1/packages`.
 */

import * as React from 'react';
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, cleanup, waitFor, act, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { I18nProvider } from '@object-ui/i18n';
import { MemoryRouter, Route, Routes } from 'react-router-dom';

const OWN = 'com.default.acme-custom';
const SHOWCASE = 'com.example.showcase';
const CRM = 'com.example.crm';

const h = vi.hoisted(() => {
  const CATALOG: Array<Record<string, unknown>> = [
    { name: 'acme_invoice', label: 'Invoice', _packageId: 'com.default.acme-custom' },
    { name: 'showcase_task', label: 'Task', isSystem: false, _packageId: 'com.example.showcase' },
    { name: 'showcase_expense_report', label: 'Expense Report', isSystem: false, _packageId: 'com.example.showcase' },
    { name: 'crm_customer', label: 'Customer', isSystem: false, _packageId: 'com.example.crm' },
    { name: 'sys_user', label: 'User', isSystem: true, _packageId: 'com.objectstack.plugin-auth' },
    // A tenant overlay row names no package: nothing bounds it, the gate keeps it.
    { name: 'overlay_note', label: 'Note' },
  ];
  const previewList = vi.fn(async (_type: string) => CATALOG);
  const client = { withPreviewDrafts: vi.fn((_on: boolean) => ({ list: previewList })) };
  return { CATALOG, previewList, client };
});

vi.mock('../useMetadata', () => ({ useMetadataClient: () => h.client }));

import { ObjectPicker, type ObjectPickerProps } from './ObjectPicker';
import { FieldTargetPackageContext } from './objectPickerClosure';
import { loadPackageObjectClosure } from './objectPickerClosure';
import { t, tFormat } from '../i18n';
// The picker imports the lint module lazily; warmed here so its first load is
// paid at import, not inside a test's bounded wait.
import '@objectstack/lint';
import '@objectstack/formula/formula-return';
import '@objectstack/metadata-core';

/** What `GET /api/v1/packages` answers: the acme package's manifest declares `deps`. */
let deps: Record<string, string> = {};
let packagesOk = true;
let ownWritable = true;
/** The other verdicts the acme package's row serves beside `writable`. */
let ownVerdicts: Record<string, unknown> = {};
/** The bodies the package edit door was sent. */
const patched: Array<Record<string, unknown>> = [];
const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = String(input);
  if (!url.includes('/api/v1/packages')) throw new Error(`unexpected fetch ${url}`);
  if (init?.method === 'PATCH') {
    const body = JSON.parse(String(init.body)) as { dependencies?: Record<string, string> };
    patched.push(body);
    if (body.dependencies) deps = body.dependencies;
    return new Response(JSON.stringify({ success: true, data: { manifest: { id: OWN } } }), { status: 200 });
  }
  if (!packagesOk) return new Response(JSON.stringify({ success: false, error: { code: 'X', message: 'down' } }), { status: 503 });
  const body = {
    success: true,
    data: [
      { manifest: { id: OWN, name: 'Acme Custom', version: '0.1.0', dependencies: deps }, writable: ownWritable, ...ownVerdicts },
      { manifest: { id: SHOWCASE, name: 'Showcase', version: '1.0.0' }, writable: false },
      { manifest: { id: CRM, name: 'Acme CRM', version: '7.1.0' }, writable: false },
    ],
  };
  return new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
});

beforeEach(() => {
  deps = {};
  packagesOk = true;
  ownWritable = true;
  ownVerdicts = {};
  patched.length = 0;
  fetchMock.mockClear();
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

/** The served names of packages, as the Installed apps page reads them. */
const served = (names: Record<string, string>) => ({
  en: { app: { packages: Object.fromEntries(Object.entries(names).map(([id, name]) => [id, { name }])) } },
});

function renderPicker(names: Record<string, string> = {}, props: Partial<ObjectPickerProps> = {}) {
  const onCommit = vi.fn();
  render(
    <I18nProvider config={{ defaultLanguage: 'en', detectBrowserLanguage: false, resources: served(names) }}>
      <MemoryRouter initialEntries={[`/studio/${OWN}/automations`]}>
        <Routes>
          <Route path="/studio/:packageId/:tab" element={<ObjectPicker label="Object" value="" onCommit={onCommit} {...props} />} />
        </Routes>
      </MemoryRouter>
    </I18nProvider>,
  );
  return { onCommit, input: screen.getByRole('combobox', { name: 'Object' }) };
}

function option(name: string): HTMLElement | null {
  return document.querySelector(`[data-object-name="${name}"]`);
}

/** The pickable object names: listed and not disabled. */
function pickable(): string[] {
  return screen
    .queryAllByRole('option')
    .filter((o) => o.getAttribute('aria-disabled') !== 'true')
    .map((o) => o.getAttribute('data-object-name'))
    .filter((n): n is string => !!n);
}

async function openAndSettle(input: HTMLElement) {
  await userEvent.click(input);
  await waitFor(() => expect(option('acme_invoice')).not.toBeNull());
}

describe('ObjectPicker — only the package closure is pickable (objectstack#28240)', () => {
  it('the card repro: a package with no dependencies is not offered a showcase object', async () => {
    const { input, onCommit } = renderPicker();
    await openAndSettle(input);
    await waitFor(() => expect(document.querySelector('[data-outside-toggle]')).not.toBeNull());
    expect(pickable()).toEqual(['acme_invoice', 'overlay_note']);
    expect(option('showcase_task')).toBeNull();
    expect(document.querySelector('[data-outside-toggle]')).toHaveTextContent(
      tFormat('engine.inspector.objectPicker.showOutside', 'en-US', { count: 3 }),
    );

    // Searching finds it, disabled, under the reason and the door to declare.
    await userEvent.type(input, 'task');
    const task = option('showcase_task') as HTMLElement;
    expect(task).toHaveAttribute('aria-disabled', 'true');
    // The package is its heading, and is not said again on the row.
    expect(document.querySelector(`[data-outside-declare="${SHOWCASE}"]`)).toHaveTextContent('Showcase');
    expect(task.textContent?.trim()).toBe('Task showcase_task');
    expect(document.querySelector('[data-outside-reason]')).toHaveTextContent('Acme Custom can use only its own objects');
    await userEvent.click(task);
    expect(onCommit).not.toHaveBeenCalled();
  });

  it('CONTROL: a declared dependency\'s objects are offered and commit', async () => {
    deps = { [SHOWCASE]: '^1.0.0', [CRM]: '^7.0.0' };
    const { input, onCommit } = renderPicker();
    await openAndSettle(input);
    await waitFor(() => expect(option('showcase_task')).not.toBeNull());
    expect(option('showcase_task')).not.toHaveAttribute('aria-disabled');
    expect(document.querySelector('[data-outside-toggle]')).toBeNull();
    await userEvent.click(option('showcase_task') as HTMLElement);
    expect(onCommit).toHaveBeenCalledWith('showcase_task');
  });

  it('a dependency declared after mount makes the object pickable once the package list changes', async () => {
    const { input } = renderPicker();
    await openAndSettle(input);
    await waitFor(() => expect(document.querySelector('[data-outside-toggle]')).not.toBeNull());
    deps = { [SHOWCASE]: '^1.0.0' };
    act(() => {
      window.dispatchEvent(new CustomEvent('objectui:packages-changed'));
    });
    await waitFor(() => expect(option('showcase_task')).not.toBeNull());
    expect(option('showcase_task')).not.toHaveAttribute('aria-disabled');
  });

  it('[objectstack#46731] on an installed app\'s page, a field\'s target is judged by the package the field is written into', async () => {
    const onCommit = vi.fn();
    render(
      <I18nProvider config={{ defaultLanguage: 'en', detectBrowserLanguage: false, resources: served({}) }}>
        <MemoryRouter initialEntries={[`/studio/${SHOWCASE}/data`]}>
          <FieldTargetPackageContext.Provider value={OWN}>
            <Routes>
              <Route
                path="/studio/:packageId/:tab"
                element={
                  <>
                    <ObjectPicker label="Target" value="" onCommit={onCommit} fieldTarget />
                    <ObjectPicker label="Other" value="" onCommit={onCommit} />
                  </>
                }
              />
            </Routes>
          </FieldTargetPackageContext.Provider>
        </MemoryRouter>
      </I18nProvider>,
    );
    // The page's app can declare nothing; the package the field goes into can.
    const target = screen.getByRole('combobox', { name: 'Target' });
    await openAndSettle(target);
    await userEvent.type(target, 'customer');
    await waitFor(() => expect(document.querySelector(`[data-outside-declare="${CRM}"]`)).not.toBeNull());
    expect(document.querySelector('[data-outside-reason]')).toHaveTextContent('Acme Custom can use only its own objects');
    deps = { [CRM]: '^7.0.0' };
    act(() => {
      window.dispatchEvent(new CustomEvent('objectui:packages-changed'));
    });
    await waitFor(() => expect(option('crm_customer')).not.toHaveAttribute('aria-disabled'));
    await userEvent.click(option('crm_customer') as HTMLElement);
    expect(onCommit).toHaveBeenCalledWith('crm_customer');

    // Every other reference on the page is the app's own.
    const other = screen.getByRole('combobox', { name: 'Other' });
    await userEvent.click(other);
    await userEvent.type(other, 'customer');
    await waitFor(() => expect(option('crm_customer')).toHaveAttribute('aria-disabled', 'true'));
    expect(document.querySelector('[data-outside-declare]')).toBeNull();
  });

  it('platform objects stay pickable without any declared dependency', async () => {
    const { input, onCommit } = renderPicker();
    await openAndSettle(input);
    await waitFor(() => expect(document.querySelector('[data-outside-toggle]')).not.toBeNull());
    await userEvent.type(input, 'user');
    expect(option('sys_user')).not.toHaveAttribute('aria-disabled');
    await userEvent.click(option('sys_user') as HTMLElement);
    expect(onCommit).toHaveBeenCalledWith('sys_user');
  });

  /** The one Dependencies row the dialog shows, as `[package, range]`. */
  const rowsOf = (dialog: HTMLElement) =>
    within(dialog)
      .queryAllByTestId('package-dependency-row')
      .map((row) => [
        within(row).getByLabelText('Package').textContent,
        (within(row).getByLabelText('Version range') as HTMLInputElement).value,
      ]);

  it('[objectstack#44767] each outside package has its own declare row, and it arrives filled in: Save needs nothing typed', async () => {
    const { input, onCommit } = renderPicker();
    await openAndSettle(input);
    await waitFor(() => expect(document.querySelector('[data-outside-toggle]')).not.toBeNull());
    await userEvent.click(document.querySelector('[data-outside-toggle]') as HTMLElement);
    // Under each package's own row, by name: its objects.
    const outside = [...document.querySelectorAll('[data-outside-declare],[data-object-name][aria-disabled]')].map(
      (el) => el.getAttribute('data-outside-declare') ?? el.getAttribute('data-object-name'),
    );
    expect(outside).toEqual([CRM, 'crm_customer', SHOWCASE, 'showcase_expense_report', 'showcase_task']);
    const declare = document.querySelector(`[data-outside-declare="${CRM}"]`) as HTMLElement;
    expect(declare).toHaveTextContent('Acme CRM');
    expect(declare).toHaveTextContent(t('engine.inspector.objectPicker.declareDependency', 'en-US'));

    const readsBefore = fetchMock.mock.calls.length;
    await userEvent.click(declare);
    const dialog = await screen.findByRole('dialog');
    expect(rowsOf(dialog)).toEqual([['Acme CRM', '^7.0.0']]);
    // The version came off the read the closure already made.
    expect(fetchMock.mock.calls.length).toBe(readsBefore);

    await userEvent.click(within(dialog).getByTestId('package-form-submit'));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(patched.map((b) => b.dependencies)).toEqual([{ [CRM]: '^7.0.0' }]);

    // The closure is read again: that package's object is pickable, the other package's is not.
    await waitFor(() => expect(input).toHaveFocus());
    await waitFor(() => expect(pickable()).toContain('crm_customer'));
    expect(pickable()).not.toContain('showcase_task');
    await userEvent.click(option('crm_customer') as HTMLElement);
    expect(onCommit).toHaveBeenCalledWith('crm_customer');
  });

  it('[objectstack#44767] a package reads by its served name: in the reason, its heading and the row of the dialog', async () => {
    const { input } = renderPicker({ [CRM]: 'Customers', [OWN]: 'Repairs' });
    await openAndSettle(input);
    await waitFor(() => expect(document.querySelector('[data-outside-toggle]')).not.toBeNull());
    await userEvent.click(document.querySelector('[data-outside-toggle]') as HTMLElement);
    expect(document.querySelector('[data-outside-reason]')).toHaveTextContent('Repairs can use only its own objects');
    const declare = document.querySelector(`[data-outside-declare="${CRM}"]`) as HTMLElement;
    expect(declare).toHaveTextContent('Customers');
    await userEvent.click(declare);
    expect(rowsOf(await screen.findByRole('dialog'))).toEqual([['Customers', '^7.0.0']]);
  });

  it('[objectstack#44767] a dependency declared already keeps its row; the new one joins it', async () => {
    deps = { [SHOWCASE]: '>=1.0.0' };
    const { input } = renderPicker();
    await openAndSettle(input);
    await userEvent.type(input, 'customer');
    await waitFor(() => expect(document.querySelector('[data-outside-declare]')).not.toBeNull());
    await userEvent.click(document.querySelector('[data-outside-declare]') as HTMLElement);
    expect(rowsOf(await screen.findByRole('dialog'))).toEqual([
      ['Showcase', '>=1.0.0'],
      ['Acme CRM', '^7.0.0'],
    ]);
  });

  it('[objectstack#44767] keyboard only: type, arrow to the package, Enter opens the dialog, Escape returns to the box', async () => {
    const { input } = renderPicker();
    await openAndSettle(input);
    await waitFor(() => expect(document.querySelector('[data-outside-toggle]')).not.toBeNull());
    await userEvent.keyboard('customer');
    // The reason, then the package's row.
    await userEvent.keyboard('{ArrowDown}{ArrowDown}{Enter}');
    const dialog = await screen.findByRole('dialog');
    expect(rowsOf(dialog)).toEqual([['Acme CRM', '^7.0.0']]);
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await waitFor(() => expect(input).toHaveFocus());
    expect(patched).toHaveLength(0);
  });

  it('[objectstack#44767] a package that cannot be edited offers no declare row, only the reason', async () => {
    ownWritable = false;
    const { input } = renderPicker();
    await openAndSettle(input);
    await waitFor(() => expect(document.querySelector('[data-outside-toggle]')).not.toBeNull());
    await userEvent.click(document.querySelector('[data-outside-toggle]') as HTMLElement);
    expect(document.querySelector('[data-outside-reason]')).not.toBeNull();
    expect(document.querySelector('[data-outside-declare]')).toBeNull();
    expect(option('crm_customer')?.querySelector('[data-outside-from]')).toHaveTextContent('Acme CRM');
  });

  it('an unreadable package list narrows nothing: every object is offered and the server judges', async () => {
    packagesOk = false;
    const { input } = renderPicker();
    await openAndSettle(input);
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    await waitFor(() => expect(option('showcase_task')).not.toBeNull());
    expect(option('showcase_task')).not.toHaveAttribute('aria-disabled');
    expect(document.querySelector('[data-outside-toggle]')).toBeNull();
  });
});

/**
 * objectstack#46631 — a package the platform keeps fixed (the organization
 * customization package) can declare no dependency. The rule is read off its
 * served row, so the package here has an ordinary id.
 */
describe('ObjectPicker — a package whose manifest the platform keeps fixed (objectstack#46631)', () => {
  const FIXED = { disableable: false, uninstallable: false };
  const EXTENDS = { admittedTypes: ['position', 'permission', 'view', 'object_extension'] };

  const openOutside = async () => {
    await waitFor(() => expect(document.querySelector('[data-outside-toggle]')).not.toBeNull());
    await userEvent.click(document.querySelector('[data-outside-toggle]') as HTMLElement);
  };

  it('a field may point at an installed app\'s object: offered with no dependency, and committed', async () => {
    ownVerdicts = { ...FIXED, ...EXTENDS };
    const { input, onCommit } = renderPicker({}, { fieldTarget: true, objectsOnly: true });
    await openAndSettle(input);
    // Asked after the picker asked, so the picker's own closure has answered too.
    await act(async () => void (await loadPackageObjectClosure(OWN)));
    await waitFor(() => expect(pickable()).toEqual(['acme_invoice', 'crm_customer', 'showcase_expense_report', 'overlay_note', 'showcase_task']));
    expect(document.querySelector('[data-outside-toggle]')).toBeNull();
    await userEvent.click(option('crm_customer') as HTMLElement);
    expect(onCommit).toHaveBeenCalledWith('crm_customer');
  });

  it('any other reference there stays narrowed, says why, and offers no dependency to declare', async () => {
    ownVerdicts = { ...FIXED, ...EXTENDS };
    const { input } = renderPicker();
    await openAndSettle(input);
    await openOutside();
    expect(option('crm_customer')).toHaveAttribute('aria-disabled', 'true');
    expect(option('crm_customer')?.querySelector('[data-outside-from]')).toHaveTextContent('Acme CRM');
    expect(document.querySelector('[data-outside-declare]')).toBeNull();
    expect(document.querySelector('[data-outside-reason]')?.textContent).toBe(
      tFormat('engine.inspector.objectPicker.outsideReasonFixed', 'en-US', { package: 'Acme Custom' }),
    );
  });

  it.each<[string, Record<string, unknown>]>([
    ['an ordinary package', { disableable: true, uninstallable: true }],
    ['an ordinary package that takes the same types', { disableable: true, uninstallable: true, ...EXTENDS }],
    ['a row that serves no such verdict', { ...EXTENDS }],
  ])('CONTROL: a field in %s still needs the dependency, and is offered the door', async (_name, verdicts) => {
    ownVerdicts = verdicts;
    const { input } = renderPicker({}, { fieldTarget: true, objectsOnly: true });
    await openAndSettle(input);
    await openOutside();
    expect(option('crm_customer')).toHaveAttribute('aria-disabled', 'true');
    expect(document.querySelector(`[data-outside-declare="${CRM}"]`)).not.toBeNull();
    expect(document.querySelector('[data-outside-reason]')?.textContent).toBe(
      tFormat('engine.inspector.objectPicker.outsideReason', 'en-US', { package: 'Acme Custom' }),
    );
  });

  it('the types it takes do not matter: the gate asks no field of such a package for a dependency (objectstack#46731)', async () => {
    ownVerdicts = { ...FIXED, admittedTypes: ['object', 'object_extension'] };
    const { input } = renderPicker({}, { fieldTarget: true, objectsOnly: true });
    await openAndSettle(input);
    await waitFor(() => expect(option('crm_customer')).not.toHaveAttribute('aria-disabled'));
    expect(document.querySelector('[data-outside-toggle]')).toBeNull();
  });
});

describe('loadPackageObjectClosure asks the gate\'s own rule about a field\'s target (objectstack#46731)', () => {
  const asked = [
    { name: 'crm_customer', isSystem: false, packageId: CRM },
    { name: 'sys_user', isSystem: true, packageId: 'com.objectstack.platform' },
    { name: 'overlay_note', isSystem: false },
  ];
  const targets = async (verdicts: Record<string, unknown>) => {
    ownVerdicts = verdicts;
    const lint = await import('@objectstack/lint');
    const ask = vi.fn(lint.fieldTargetsOutsideClosure);
    const closure = await loadPackageObjectClosure(OWN, { loadLint: async () => ({ ...lint, fieldTargetsOutsideClosure: ask }) });
    const names = [...(closure?.admittedNames(asked, true) ?? [])];
    expect(ask).toHaveBeenCalledTimes(1);
    return names;
  };

  it('a package that can declare a dependency: an undeclared package\'s object is left out', async () => {
    expect(await targets({ disableable: true, uninstallable: true })).toEqual(['sys_user', 'overlay_note']);
  });

  it('a package the platform keeps fixed: every object is offered', async () => {
    expect(await targets({ disableable: false, uninstallable: false })).toEqual(['crm_customer', 'sys_user', 'overlay_note']);
  });

  it('an App\'s customization package reaches the packages the App brings, as at the gate', async () => {
    const APP = 'com.acme.suite', MODULE = 'com.acme.suite.repairs', PAIR = 'com.acme.suite.custom';
    const row = (id: string, manifest: Record<string, unknown>) => ({ id, name: id, writable: id === PAIR, manifest: { id, version: '1.0.0', ...manifest } });
    const rows = [
      row(APP, { type: 'app', namespace: 'suite' }),
      row(MODULE, { type: 'module', namespace: 'suite', dependencies: { [APP]: '*' } }),
      row(PAIR, { type: 'app', dependencies: { [APP]: '*' } }),
      row(CRM, { type: 'app', namespace: 'crm' }),
    ];
    const closure = await loadPackageObjectClosure(PAIR, { fetchManifests: async () => new Map(rows.map((r) => [r.id, r])) });
    const objects = [
      { name: 'suite_repair', isSystem: false, packageId: MODULE },
      { name: 'suite_site', isSystem: false, packageId: APP },
      { name: 'crm_customer', isSystem: false, packageId: CRM },
    ];
    expect([...closure!.admittedNames(objects, true)]).toEqual(['suite_repair', 'suite_site']);
    expect([...closure!.admittedNames(objects)]).toEqual(['suite_repair', 'suite_site']);
  });
});
