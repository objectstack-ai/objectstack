/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#43804: the console half of Duplicate. What a record page hands
 * the host opens the object's ordinary create form with the copy's values and
 * the line that says where they came from; nothing is stored until Create, and
 * Create opens the new record.
 *
 * Harness: `AppContent.createSeed-12291`'s, with the record view standing in
 * for the page (`RecordDetailView.duplicate-43804` pins what it hands over).
 */

import '@testing-library/jest-dom/vitest';
import { describe, it, expect, vi, beforeEach, afterEach, afterAll } from 'vitest';
import React from 'react';
import { render, cleanup, waitFor, screen, fireEvent, within } from '@testing-library/react';
import { BrowserRouter, Routes, Route } from 'react-router-dom';
import { I18nProvider } from '@object-ui/i18n';
import { registerAllFields } from '@object-ui/fields';
import { RecordDuplicateContext } from '../../views/recordDuplicateHost';
// The source's own dynamic imports, paid at collection (check:test-source-alias).
import '@objectstack/formula/eval-permissions';
import '@objectstack/formula/formula-return';
import '@objectstack/lint';
import '@objectstack/metadata-core';

registerAllFields();

const probe = vi.hoisted(() => ({
  /** What the stand-in record view hands the host. */
  hand: null as null | [string, Record<string, unknown>, any],
  /** The form's code, held until released: the console shows that it is coming. */
  formCode: null as null | { held: Promise<void>; released: boolean },
}));

/** Suspends the record form, children included, while its code is held. */
function FormCodeHeld() {
  const code = probe.formCode;
  if (code && !code.released) throw code.held;
  return null;
}
vi.mock('../../views/lazyFormSurfaces', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../views/lazyFormSurfaces')>();
  return {
    ...actual,
    LazyModalForm: (props: React.ComponentProps<typeof actual.LazyModalForm>) => (
      <React.Suspense fallback={null}>
        <FormCodeHeld />
        <actual.LazyModalForm {...props} />
      </React.Suspense>
    ),
  };
});

vi.mock('@object-ui/plugin-designer', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@object-ui/plugin-designer')>()),
  CreateAppPage: () => <div data-testid="create-app-page" />,
  EditAppPage: () => <div data-testid="edit-app-page" />,
  DashboardDesignPage: () => <div data-testid="dashboard-design-page" />,
}));

vi.mock('../../layout/ConsoleLayout', () => ({
  ConsoleLayout: ({ children }: { children?: React.ReactNode }) => (
    <div data-testid="console-layout">{children}</div>
  ),
}));
vi.mock('../../chrome/CommandPalette', () => ({ CommandPalette: () => null }));
vi.mock('../../chrome/KeyboardShortcutsDialog', () => ({ KeyboardShortcutsDialog: () => null }));
vi.mock('../../chrome/OnboardingWalkthrough', () => ({ OnboardingWalkthrough: () => null }));

function StandInRecord() {
  const openDuplicate = React.useContext(RecordDuplicateContext);
  return (
    <button type="button" data-testid="duplicate" onClick={() => openDuplicate?.(...probe.hand!)}>
      duplicate
    </button>
  );
}
vi.mock('../../views/RecordDetailView', () => ({ RecordDetailView: () => <StandInRecord /> }));
vi.mock('../../views/ObjectView', () => ({ ObjectView: () => <StandInRecord /> }));
vi.mock('../../views/RecordFormPage', () => ({
  RecordFormPage: () => <div data-testid="record-form-page" />,
}));

vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAuth: () => ({
    user: { id: 'u1', name: 'Ada', email: 'ada@example.com', role: 'user' },
    getAuthConfig: async () => ({ features: {} }),
    activeOrganization: null,
  }),
  useWorkspaceAdminStatus: () => ({ isAdmin: true, isResolved: true }),
}));

const FIELDS = {
  name: { type: 'text', label: 'Subject', required: true },
  status: {
    type: 'select',
    label: 'Status',
    options: [{ value: 'pending', label: 'Pending', default: true }, { value: 'done', label: 'Done' }],
  },
};
const OBJECTS = [
  { name: 'repair_order', label: 'Repair order', pluralLabel: 'Repair orders', fields: FIELDS },
  { name: 'customer', label: 'Customer', pluralLabel: 'Customers', fields: FIELDS },
  { name: 'page_order', label: 'Page order', editMode: 'page', fields: FIELDS },
];

const dataSourceStub = {
  onConnectionStateChange: () => () => {},
  getConnectionState: () => 'connected',
  getObjectSchema: vi.fn(async (name: string) => OBJECTS.find((o) => o.name === name)),
  create: vi.fn(async (_object: string, data: Record<string, unknown>) => ({ id: 'new-1', ...data })),
  findOne: vi.fn(async () => null),
};
vi.mock('../../providers/AdapterProvider', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAdapter: () => dataSourceStub,
}));

const APPS = [{ name: 'ops', label: 'Ops', isDefault: true, navigation: [] }];

// One value for the whole run: effects key on these members.
const METADATA = {
  apps: APPS,
  objects: OBJECTS,
  loading: false,
  ensureType: undefined,
  error: null,
  refresh: async () => {},
};
vi.mock('../../providers/MetadataProvider', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useMetadata: () => METADATA,
}));

const ACTION_RUNNER = { execute: () => {}, runner: { registerHandler: () => {}, getContext: () => ({}) } };
vi.mock('@object-ui/react', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useActionRunner: () => ACTION_RUNNER,
  useGlobalUndo: () => {},
  useMutationInvalidationBridge: () => {},
}));

vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ data: [] }), {
  status: 200,
  headers: { 'Content-Type': 'application/json' },
})));
afterAll(() => vi.unstubAllGlobals());

import { AppContent } from '../AppContent';

const NOTICE = {
  source: 'Light is stuck',
  restarted: [{ field: 'status', value: 'pending' }],
  notCopied: ['Parts', 'Visits'],
};

/**
 * Where the console stands: the live address and its history entry, which the
 * overlay's own close reads too. The router commits a landing some time after
 * it writes both.
 */
const here = () => ({
  pathname: window.location.pathname,
  search: window.location.search,
  state: (window.history.state as { usr?: unknown } | null)?.usr,
});

async function duplicateFrom(path: string, objectName: string) {
  // The overlay's close reads the live address, so the router is the browser's.
  window.history.replaceState(null, '', path);
  probe.hand = [objectName, { name: 'Light is stuck' }, NOTICE];
  render(
    <I18nProvider config={{ defaultLanguage: 'en', detectBrowserLanguage: false }} persistLanguage={false}>
    <BrowserRouter>
      <Routes>
        <Route path="/apps/:appName/*" element={<AppContent />} />
      </Routes>
    </BrowserRouter>
    </I18nProvider>,
  );
  fireEvent.click(await screen.findByTestId('duplicate'));
}

const RECORD_PATH = '/apps/ops/repair_order/record/r22';

/**
 * The open form, once its fields are drawn. Its dialog is the one that is not
 * busy: a slow form first shows the console's loading dialog
 * (`RecordFormOpening`, `aria-busy`), and the form opens in a dialog of its own.
 */
async function openForm() {
  const dialog = await screen.findByRole('dialog', { busy: false }, { timeout: 5000 });
  const subject = await within(dialog).findByRole('textbox', { name: /^Subject/ }, { timeout: 5000 });
  return { dialog, subject: subject as HTMLInputElement };
}
const save = (dialog: HTMLElement) => fireEvent.submit(dialog.querySelector('form') as HTMLFormElement);

beforeEach(() => {
  vi.clearAllMocks();
  probe.formCode = null;
});
afterEach(cleanup);

describe('objectstack#43804: Duplicate opens the ordinary create form, filled', () => {
  it('names itself, its source, the restarted state and what stays behind, and stores nothing', async () => {
    await duplicateFrom(RECORD_PATH, 'repair_order');
    const { dialog, subject } = await openForm();
    expect(within(dialog).getByRole('heading', { name: 'Duplicate Repair order' })).toBeInTheDocument();
    expect(within(dialog).getByTestId('modal-form-notice')).toHaveTextContent(
      'Copied from “Light is stuck”. Nothing is saved until you press “Create”. Status is back to “Pending”. Not copied: Parts, Visits.',
    );
    expect(subject.value).toBe('Light is stuck');
    // One copy: the form offers no next record.
    expect(within(dialog).queryByText('Create more')).toBeNull();
    // The values are not in the address.
    expect(here().search).toBe('?form=new');
    expect(dataSourceStub.create).not.toHaveBeenCalled();
  });

  it('Create makes one record and opens its page, linked back to the list', async () => {
    await duplicateFrom(RECORD_PATH, 'repair_order');
    const { dialog } = await openForm();
    save(dialog);
    await waitFor(() => expect(here().pathname).toBe('/apps/ops/repair_order/record/new-1'));
    expect(dataSourceStub.create).toHaveBeenCalledTimes(1);
    expect(dataSourceStub.create.mock.calls[0]).toMatchObject(['repair_order', { name: 'Light is stuck', status: 'pending' }]);
    expect(here().search).toBe('');
    expect(here().state).toEqual({ from: { pathname: '/apps/ops/repair_order', label: 'Repair orders' } });
  });

  it('Cancel closes the form on the source, with nothing stored', async () => {
    await duplicateFrom(RECORD_PATH, 'repair_order');
    const { dialog } = await openForm();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(here().search).toBe(''));
    expect(here().pathname).toBe(RECORD_PATH);
    expect(dataSourceStub.create).not.toHaveBeenCalled();
  });

  it("another object's record in a drawer opens that object's form, and its copy opens as a page", async () => {
    await duplicateFrom(RECORD_PATH, 'customer');
    const { dialog } = await openForm();
    expect(within(dialog).getByRole('heading', { name: 'Duplicate Customer' })).toBeInTheDocument();
    save(dialog);
    await waitFor(() => expect(here().pathname).toBe('/apps/ops/customer/record/new-1'));
    expect(dataSourceStub.create.mock.calls[0][0]).toBe('customer');
  });

  it('a copy made over the list opens over that list, as any create from it', async () => {
    await duplicateFrom('/apps/ops/repair_order/view/all?recordId=r22', 'repair_order');
    const { dialog } = await openForm();
    save(dialog);
    await waitFor(() => expect(new URLSearchParams(here().search).get('recordId')).toBe('new-1'));
    expect(here().pathname).toBe('/apps/ops/repair_order/view/all');
  });

  it('a page-mode object opens its create page with the copy in history state, never in the address', async () => {
    await duplicateFrom('/apps/ops/page_order/record/r22', 'page_order');
    await waitFor(() => expect(here().pathname).toBe('/apps/ops/page_order/new'));
    expect(here().search).toBe('');
    expect(here().state).toEqual({
      recordFormCreateValues: { name: 'Light is stuck' },
      recordFormDuplicate: NOTICE,
    });
  });
});

/**
 * objectstack#44789 — a slow form first shows the console's loading dialog
 * (`RecordFormOpening`: busy, named for the wait), and the form then opens in
 * a dialog of its own. The copy is read from the form's dialog, never from the
 * one that said it was coming.
 */
describe('objectstack#44789: a Duplicate whose form is slow opens the form after the sign that it is coming', () => {
  it('the busy loading dialog shows first, then the form holds the copy', async () => {
    let release!: () => void;
    const held = new Promise<void>((resolve) => { release = resolve; });
    probe.formCode = { held, released: false };
    await duplicateFrom(RECORD_PATH, 'repair_order');
    const opening = await screen.findByTestId('record-form-opening', {}, { timeout: 5000 });
    expect(opening).toHaveAttribute('aria-busy', 'true');
    expect(within(opening).queryByRole('textbox')).toBeNull();
    probe.formCode.released = true;
    release();
    const { dialog, subject } = await openForm();
    expect(dialog).not.toBe(opening);
    expect(within(dialog).getByRole('heading', { name: 'Duplicate Repair order' })).toBeInTheDocument();
    expect(subject.value).toBe('Light is stuck');
    await waitFor(() => expect(screen.queryByTestId('record-form-opening')).toBeNull());
    expect(dataSourceStub.create).not.toHaveBeenCalled();
  });
});
