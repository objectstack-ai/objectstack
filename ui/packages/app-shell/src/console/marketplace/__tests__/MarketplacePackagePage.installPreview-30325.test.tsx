// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The package page's local Install opens a confirm that says what the install
 * adds before anything is installed (objectstack#30325): how many objects,
 * permission sets and sample records, and which permission sets it will
 * suggest granting to Everyone. Its Install is the one click that installs.
 *
 * The counts come from the manifest answer the page already reads for the
 * install modes (`GET /api/v1/marketplace/packages/:id/versions/latest/manifest`,
 * the body install-local installs): one read serves both.
 *
 * `marketplaceApi` is NOT mocked: one stubbed `fetch` answers by path, so the
 * requests counted are the ones the page puts on the wire. `t` echoes the KEY
 * and the interpolated name, count and set.
 */

import '@testing-library/jest-dom/vitest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
// The page reaches `import('@objectstack/formula/eval-permissions')` (ExpressionProvider's loader); its first
// load is paid here, at module top, never inside a clocked `it`.
import '@objectstack/formula/eval-permissions';

vi.mock('react-router-dom', () => ({
  useNavigate: () => vi.fn(),
  useParams: () => ({ packageId: 'pkg_crm' }),
}));

vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useWorkspaceAdminStatus: () => ({ isAdmin: true, isResolved: true }),
}));

vi.mock('@object-ui/i18n', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useObjectTranslation: () => ({
    t: (key: string, o?: Record<string, unknown>) => {
      const facts = ['name', 'count', 'set', 'version', 'from', 'total', 'objects'].filter((k) => o?.[k] !== undefined).map((k) => `${k}=${String(o?.[k])}`);
      return facts.length > 0 ? `«${key}|${facts.join('|')}»` : `«${key}»`;
    },
    language: 'en',
  }),
}));

vi.mock('../../../assistant/assistantBus', () => ({ emitMetadataRefresh: () => {} }));
vi.mock('../../../providers/MetadataProvider', () => ({ useMetadata: () => ({ refresh: async () => {} }) }));
vi.mock('../../../components/SuggestedBindingsPanel', () => ({
  SuggestedBindingsPanel: () => <div data-testid="suggested-bindings" />,
}));
vi.mock('../ConnectorCredentialsStep', () => ({
  ConnectorCredentialsStep: () => <div data-testid="credential-step" />,
}));

import { initRuntimeConfig, resetRuntimeConfigForTesting } from '../../../runtime-config';
import { MarketplacePackagePage } from '../MarketplacePackagePage';

const PKG = 'app.acme.crm';
const INSTALL_PATH = '/api/v1/marketplace/install-local';
const MANIFEST_PATH = '/api/v1/marketplace/packages/pkg_crm/versions/latest/manifest';
const CATALOG_PACKAGE = {
  package: { id: 'pkg_crm', manifest_id: PKG, display_name: 'Acme CRM', latest_version: { id: 'ver_6', version: '6.0.0' } },
  versions: [{ id: 'ver_6', version: '6.0.0' }],
};
const records = (n: number) => Array.from({ length: n }, (_, i) => ({ name: `r${i}` }));

/** A flattened marketplace bundle, the shape a published app's version serves. */
const BUNDLE = {
  manifest: { id: PKG, version: '6.0.0', type: 'app', name: 'Acme CRM' },
  objects: [{ name: 'crm_account' }, { name: 'crm_contact' }, { name: 'crm_lead' }],
  permissions: [{ name: 'crm_user', isDefault: true }, { name: 'crm_admin' }],
  data: [
    { object: 'crm_account', externalId: 'name', records: records(5) },
    { object: 'crm_contact', externalId: 'email', records: records(4) },
  ],
};

const MANAGED = { manifestId: PKG, version: '6.0.0', versionId: 'ver_6', installedAt: '2026-11-05T00:00:00Z', upgradedFrom: null, hotLoaded: true };

const answer = (status: number, body: unknown) => ({
  ok: status >= 200 && status < 300,
  status,
  statusText: '',
  headers: new Headers({ 'content-type': 'application/json' }),
  json: async () => body,
  text: async () => JSON.stringify(body),
});

let calls: string[] = [];

async function boot(manifest: { status: number; body?: unknown }, catalog: unknown = CATALOG_PACKAGE, installed: unknown[] = []) {
  calls = [];
  resetRuntimeConfigForTesting();
  vi.stubGlobal('fetch', vi.fn(async (input: unknown, init?: { method?: string; body?: string }) => {
    const path = new URL(String(input), 'http://console.test').pathname;
    const method = (init?.method ?? 'GET').toUpperCase();
    // objectstack#47392 — the page's own dry run (pinned in installRefusal-47392) installs nothing.
    if (init?.body && JSON.parse(init.body).dryRun) return answer(200, { success: true, data: {} });
    calls.push(`${method} ${path}`);
    if (path === '/api/v1/runtime/config') {
      return answer(200, {
        cloudUrl: '', singleEnvironment: true,
        features: { installLocal: true, marketplace: true, aiStudio: true, autoPublishAiBuilds: true },
        branding: { productName: 'ObjectOS', productShortName: 'ObjectOS' },
      });
    }
    if (path === INSTALL_PATH && method === 'GET') return answer(200, { success: true, data: { items: installed, total: installed.length } });
    if (path === INSTALL_PATH && method === 'POST') return answer(200, { success: true, data: MANAGED });
    if (path === MANIFEST_PATH) {
      // `status: 0`: the manifest read never answers, so the page stays "reading".
      if (manifest.status === 0) return new Promise<never>(() => {});
      return manifest.status === 200
        ? answer(200, { success: true, data: { manifest: manifest.body, version: '6.0.0', version_id: 'ver_6' } })
        : answer(manifest.status, { success: false, error: { code: 'NOT_FOUND', message: 'no manifest' } });
    }
    if (path === '/api/v1/marketplace/packages/pkg_crm') return answer(200, { success: true, data: catalog });
    return answer(404, { success: false, error: { code: 'NOT_FOUND', message: `no route ${method} ${path}` } });
  }));
  await initRuntimeConfig();
}

const posts = () => calls.filter((c) => c === `POST ${INSTALL_PATH}`);

/** Render, settle the manifest read, and click the page's Install. */
async function openConfirm() {
  render(<MarketplacePackagePage />);
  const button = await screen.findByRole('button', { name: '«marketplace.action.install»' });
  await waitFor(() => expect(calls).toContain(`GET ${MANIFEST_PATH}`));
  await act(async () => {});
  fireEvent.click(button);
  return screen.findByTestId('install-preview-dialog');
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  resetRuntimeConfigForTesting();
});

describe('the local Install confirms what it adds first (objectstack#30325)', () => {
  it('Install opens the confirm with the counts and the suggested grant, and installs nothing yet', async () => {
    await boot({ status: 200, body: BUNDLE });
    const dialog = await openConfirm();

    expect(within(dialog).queryByTestId('install-needed-records')).not.toBeInTheDocument();
    expect(within(dialog).getByText('«marketplace.install.preview.title|name=Acme CRM»')).toBeInTheDocument();
    expect(within(dialog).getByText('«marketplace.install.preview.intro»')).toBeInTheDocument();
    expect(within(dialog).getByTestId('install-preview-objects')).toHaveTextContent('3');
    expect(within(dialog).getByTestId('install-preview-permission-sets')).toHaveTextContent('2');
    expect(within(dialog).getByTestId('install-preview-sample-records')).toHaveTextContent('9');
    expect(within(dialog).getByText('«marketplace.install.preview.sampleNote»')).toBeInTheDocument();
    expect(within(dialog).getByTestId('install-preview-suggestions')).toHaveTextContent(
      '«marketplace.install.preview.suggestsEveryone|set=crm_user»',
    );
    expect(posts()).toHaveLength(0);
    // One manifest read served the modes and the counts.
    expect(calls.filter((c) => c === `GET ${MANIFEST_PATH}`)).toHaveLength(1);
  });

  it('its Install installs once, as the button did, and the result is drawn', async () => {
    await boot({ status: 200, body: BUNDLE });
    await openConfirm();
    fireEvent.click(screen.getByTestId('install-preview-confirm'));

    expect(await screen.findByText('«marketplace.install.localSuccess|name=Acme CRM|version=6.0.0»')).toBeInTheDocument();
    expect(posts()).toHaveLength(1);
    expect(screen.queryByTestId('install-preview-dialog')).not.toBeInTheDocument();
  });

  it('names the records the app needs, beside the sample count (objectstack#48059)', async () => {
    await boot({ status: 200, body: { ...BUNDLE, data: [...BUNDLE.data, { object: 'crm_lead', sample: false, records: records(2) }] } });
    const dialog = await openConfirm();
    expect(within(dialog).getByTestId('install-preview-sample-records')).toHaveTextContent('9');
    expect(within(dialog).getByTestId('install-needed-records')).toHaveTextContent('«marketplace.install.preview.neededRecords|total=2|objects=crm_lead (2)»');
  });

  it('Cancel installs nothing', async () => {
    await boot({ status: 200, body: BUNDLE });
    const dialog = await openConfirm();
    fireEvent.click(within(dialog).getByRole('button', { name: '«common.cancel»' }));

    await waitFor(() => expect(screen.queryByTestId('install-preview-dialog')).not.toBeInTheDocument());
    await act(async () => {});
    expect(posts()).toHaveLength(0);
  });

  it('a sample dataset scoped by environment reads as an upper bound', async () => {
    await boot({ status: 200, body: { ...BUNDLE, data: [{ object: 'crm_account', env: ['dev'], records: records(6) }] } });
    const dialog = await openConfirm();

    expect(within(dialog).getByTestId('install-preview-sample-records')).toHaveTextContent('«marketplace.install.preview.atMost|count=6»');
  });

  it('sample datasets scoped by locale: the count depends on the language, and no number is drawn', async () => {
    await boot({ status: 200, body: { ...BUNDLE, data: [
      { object: 'crm_account', locale: ['en'], records: records(6) },
      { object: 'crm_account', locale: ['zh-CN'], records: records(6) },
    ] } });
    const dialog = await openConfirm();

    expect(within(dialog).getByTestId('install-preview-sample-records')).toHaveTextContent('«marketplace.install.preview.byLanguage»');
    expect(within(dialog).getByText('«marketplace.install.preview.sampleNote»')).toBeInTheDocument();
  });

  it('a multi-package artifact: the datasets in its package bodies are counted', async () => {
    await boot({ status: 200, body: {
      manifest: BUNDLE.manifest,
      packages: [
        { manifest: { id: PKG, type: 'app', objects: BUNDLE.objects, data: [{ object: 'crm_account', records: records(4) }] } },
        { manifest: { id: `${PKG}.extra`, type: 'module', data: [{ object: 'crm_contact', records: records(3) }] } },
      ],
    } });
    const dialog = await openConfirm();

    expect(within(dialog).getByTestId('install-preview-sample-records')).toHaveTextContent('7');
  });

  it('no sample records and no default set: no sample note and no suggestion line', async () => {
    await boot({ status: 200, body: { manifest: BUNDLE.manifest, objects: BUNDLE.objects, permissions: [{ name: 'crm_admin' }] } });
    const dialog = await openConfirm();

    expect(within(dialog).getByTestId('install-preview-sample-records')).toHaveTextContent('0');
    expect(within(dialog).queryByText('«marketplace.install.preview.sampleNote»')).not.toBeInTheDocument();
    expect(within(dialog).queryByTestId('install-preview-suggestions')).not.toBeInTheDocument();
  });

  it('a manifest that cannot be read: the confirm says so, and its Install still installs', async () => {
    await boot({ status: 404 });
    const dialog = await openConfirm();

    expect(within(dialog).getByText('«marketplace.install.preview.unreadable»')).toBeInTheDocument();
    expect(within(dialog).queryByTestId('install-preview')).not.toBeInTheDocument();
    fireEvent.click(within(dialog).getByTestId('install-preview-confirm'));
    await waitFor(() => expect(posts()).toHaveLength(1));
  });
});

describe('the local confirm says which existing objects the install changes (objectstack#31542)', () => {
  const EXTENSIONS = [
    { object: 'sys_user', platform: true, fields: ['name'], field_patches: [], validations: ['name_required'], indexes: 0, relabels: false },
    // Another package's object: the bundle below defines `crm_account`, never `hr_employee`.
    { object: 'hr_employee', platform: false, fields: ['ticket_count'], field_patches: ['industry'], validations: [], indexes: 2, relabels: true },
  ];
  /** The catalog answer with `object_extensions` on the latest version; `undefined` serves no key. */
  const catalogWith = (objectExtensions: unknown) => ({
    ...CATALOG_PACKAGE,
    package: {
      ...CATALOG_PACKAGE.package,
      latest_version: { ...CATALOG_PACKAGE.package.latest_version, ...(objectExtensions === undefined ? {} : { object_extensions: objectExtensions }) },
    },
  });
  const listed = (dialog: HTMLElement) =>
    within(dialog).getAllByTestId('object-extension').map((el) => `${el.getAttribute('data-object')}:${el.getAttribute('data-platform')}`);

  it('a business and a platform object: both listed, the platform one first and flagged, and Install waits for the acknowledgment', async () => {
    await boot({ status: 200, body: BUNDLE }, catalogWith(EXTENSIONS));
    const dialog = await openConfirm();

    expect(listed(dialog)).toEqual(['sys_user:true', 'hr_employee:false']);
    expect(within(dialog).getByTestId('object-extensions-platform-warning')).toBeInTheDocument();
    expect(within(dialog).getAllByText('«marketplace.objectExtensions.platformBadge»')).toHaveLength(1);
    const [platformRow, businessRow] = within(dialog).getAllByTestId('object-extension');
    expect(platformRow).toHaveTextContent('name');
    expect(platformRow).toHaveTextContent('name_required');
    expect(businessRow).toHaveTextContent('ticket_count');
    expect(businessRow).toHaveTextContent('industry');
    expect(businessRow).toHaveTextContent('«marketplace.objectExtensions.indexes|count=2»');
    expect(businessRow).toHaveTextContent('«marketplace.objectExtensions.relabels»');

    const confirm = within(dialog).getByTestId('install-preview-confirm');
    expect(confirm).toBeDisabled();
    fireEvent.click(confirm);
    await act(async () => {});
    expect(posts()).toHaveLength(0);

    fireEvent.click(within(dialog).getByRole('checkbox', { name: '«marketplace.objectExtensions.acknowledge»' }));
    expect(confirm).toBeEnabled();
    fireEvent.click(confirm);
    await waitFor(() => expect(posts()).toHaveLength(1));
  });

  it('`[]`: no extension section, and Install is not held', async () => {
    await boot({ status: 200, body: BUNDLE }, catalogWith([]));
    const dialog = await openConfirm();

    expect(within(dialog).queryByTestId('object-extensions')).not.toBeInTheDocument();
    expect(within(dialog).queryByTestId('object-extensions-unknown')).not.toBeInTheDocument();
    expect(within(dialog).getByTestId('install-preview-confirm')).toBeEnabled();
  });

  it('`null`: says what the package changes could not be read, never that it changes nothing', async () => {
    await boot({ status: 200, body: BUNDLE }, catalogWith(null));
    const dialog = await openConfirm();

    expect(within(dialog).getByTestId('object-extensions-unknown')).toHaveTextContent('«marketplace.objectExtensions.unknown»');
    expect(within(dialog).queryByTestId('object-extensions')).not.toBeInTheDocument();
    expect(within(dialog).getByTestId('install-preview-confirm')).toBeEnabled();
  });

  it('CONTROL: a catalog without the key reads the served manifest, and the same rule holds Install', async () => {
    await boot({
      status: 200,
      body: { ...BUNDLE, objectExtensions: [{ extend: 'hr_employee', fields: { ticket_count: {} } }, { extend: 'sys_session', validations: [{ name: 'deny' }] }] },
    }, catalogWith(undefined));
    const dialog = await openConfirm();

    expect(listed(dialog)).toEqual(['sys_session:true', 'hr_employee:false']);
    expect(within(dialog).getByTestId('install-preview-confirm')).toBeDisabled();
  });

  // objectstack#39437 — a target the package itself defines is not an existing object.
  it('the catalog lists only objects the package defines: no extension section, and Install is not held', async () => {
    await boot({ status: 200, body: BUNDLE }, catalogWith([
      { object: 'crm_account', platform: false, fields: ['ticket_count'], field_patches: [], validations: ['reconfirm_total'], indexes: 0, relabels: false },
      { object: 'crm_contact', platform: false, fields: ['score'], field_patches: [], validations: [], indexes: 0, relabels: false },
    ]));
    const dialog = await openConfirm();

    expect(within(dialog).queryByTestId('object-extensions')).not.toBeInTheDocument();
    expect(within(dialog).queryByTestId('object-extensions-unknown')).not.toBeInTheDocument();
    expect(within(dialog).getByTestId('install-preview-confirm')).toBeEnabled();
  });

  it('CONTROL: beside an own object, a platform and another package\'s object are still listed and the platform one holds Install', async () => {
    await boot({ status: 200, body: BUNDLE }, catalogWith([
      EXTENSIONS[0],
      { object: 'crm_account', platform: false, fields: ['ticket_count'], field_patches: [], validations: [], indexes: 0, relabels: false },
      EXTENSIONS[1],
    ]));
    const dialog = await openConfirm();

    expect(listed(dialog)).toEqual(['sys_user:true', 'hr_employee:false']);
    expect(within(dialog).getByTestId('install-preview-confirm')).toBeDisabled();
  });

  it('a manifest whose only extension targets its own object: no extension section', async () => {
    await boot({ status: 200, body: { ...BUNDLE, objectExtensions: [{ extend: 'crm_contact', fields: { score: {} } }] } }, catalogWith(undefined));
    const dialog = await openConfirm();

    expect(within(dialog).queryByTestId('object-extensions')).not.toBeInTheDocument();
    expect(within(dialog).queryByTestId('object-extensions-unknown')).not.toBeInTheDocument();
    expect(within(dialog).getByTestId('install-preview-confirm')).toBeEnabled();
  });

  it('the manifest read still pending and a catalog platform target: Install is held, never sent unacknowledged', async () => {
    await boot({ status: 0 }, catalogWith(EXTENSIONS));
    const dialog = await openConfirm();

    expect(within(dialog).getByTestId('object-extensions-reading')).toBeInTheDocument();
    const confirm = within(dialog).getByTestId('install-preview-confirm');
    expect(confirm).toBeDisabled();
    fireEvent.click(confirm);
    await act(async () => {});
    expect(posts()).toHaveLength(0);
  });

  it('CONTROL: the manifest read still pending and only a business target: Install is not held', async () => {
    await boot({ status: 0 }, catalogWith([EXTENSIONS[1]]));
    const dialog = await openConfirm();

    expect(within(dialog).getByTestId('object-extensions-reading')).toBeInTheDocument();
    expect(within(dialog).getByTestId('install-preview-confirm')).toBeEnabled();
  });

  it('CONTROL: a catalog without the key and a manifest that cannot be read: "could not read"', async () => {
    await boot({ status: 404 }, catalogWith(undefined));
    const dialog = await openConfirm();

    expect(within(dialog).getByTestId('object-extensions-unknown')).toBeInTheDocument();
    expect(within(dialog).getByTestId('install-preview-confirm')).toBeEnabled();
  });
});

/** The install-local listing's entry for this package, at `version`. */
const installedAt = (version: string, extra: Record<string, unknown> = {}) => ({
  packageId: PKG, versionId: `ver_${version}`, manifestId: PKG, version,
  installedAt: '2026-11-05T00:00:00Z', withSampleData: false, ...extra,
});
const NOT_LOADED = { notLoaded: { code: 'OS_PROTOCOL_INCOMPATIBLE', requiredRange: '^99' } };

/** The page's button for an install at an older version: the update to the latest. */
const UPDATE_BUTTON = '«marketplace.install.updateTo|version=6.0.0»';

/** Open the local menu and pick its Reinstall. */
async function reinstallFromMenu() {
  const trigger = await screen.findByRole('button', { name: '«marketplace.detail.moreOptions»' });
  fireEvent.keyDown(trigger, { key: 'Enter' });
  fireEvent.click(await screen.findByRole('menuitem', { name: '«marketplace.action.reinstall»' }));
  return screen.findByTestId('install-preview-dialog');
}

describe('an installed, current version reads as up to date, with Reinstall in the local menu (objectstack#39472)', () => {
  it('installed at the latest version: the status says so, no Install or Reinstall button, and the menu\'s Reinstall opens the confirm', async () => {
    await boot({ status: 200, body: BUNDLE }, CATALOG_PACKAGE, [installedAt('6.0.0')]);
    render(<MarketplacePackagePage />);

    expect(await screen.findByTestId('marketplace-up-to-date')).toHaveTextContent('«marketplace.detail.upToDate»');
    expect(screen.queryByRole('button', { name: '«marketplace.action.reinstall»' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '«marketplace.action.install»' })).not.toBeInTheDocument();

    await waitFor(() => expect(calls).toContain(`GET ${MANIFEST_PATH}`));
    await act(async () => {});
    const dialog = await reinstallFromMenu();
    expect(within(dialog).getByText('«marketplace.install.preview.reinstallTitle|name=Acme CRM»')).toBeInTheDocument();
    expect(posts()).toHaveLength(0);
    fireEvent.click(within(dialog).getByTestId('install-preview-confirm'));
    await waitFor(() => expect(posts()).toHaveLength(1));
  });

  it('installed at an older version: the page\'s button is the update to the latest, not Reinstall, and no up-to-date status is drawn', async () => {
    await boot({ status: 200, body: BUNDLE }, CATALOG_PACKAGE, [installedAt('5.0.0')]);
    render(<MarketplacePackagePage />);

    expect(await screen.findByRole('button', { name: UPDATE_BUTTON })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '«marketplace.action.reinstall»' })).not.toBeInTheDocument();
    expect(screen.queryByTestId('marketplace-up-to-date')).not.toBeInTheDocument();
  });

  it('the update\'s confirm names the update: its title, its opening line with both versions, and its action', async () => {
    await boot({ status: 200, body: BUNDLE }, CATALOG_PACKAGE, [installedAt('5.0.0')]);
    render(<MarketplacePackagePage />);
    await waitFor(() => expect(calls).toContain(`GET ${MANIFEST_PATH}`));
    await act(async () => {});
    fireEvent.click(await screen.findByRole('button', { name: UPDATE_BUTTON }));
    const dialog = await screen.findByTestId('install-preview-dialog');

    expect(within(dialog).getByText('«marketplace.update.dialogTitle|name=Acme CRM»')).toBeInTheDocument();
    expect(within(dialog).getByText('«marketplace.install.preview.updateIntro|version=6.0.0|from=5.0.0»')).toBeInTheDocument();
    expect(within(dialog).queryByText(/reinstallTitle|reinstallIntro/)).not.toBeInTheDocument();
    expect(within(dialog).getByTestId('install-preview-confirm')).toHaveTextContent('«marketplace.action.updateTo»');
    fireEvent.click(within(dialog).getByTestId('install-preview-confirm'));
    await waitFor(() => expect(posts()).toHaveLength(1));
  });

  it('CONTROL: a version that does not compare keeps Reinstall as the page\'s button and the reinstall\'s confirm', async () => {
    await boot({ status: 200, body: BUNDLE }, CATALOG_PACKAGE, [installedAt('not-a-version')]);
    render(<MarketplacePackagePage />);
    await waitFor(() => expect(calls).toContain(`GET ${MANIFEST_PATH}`));
    await act(async () => {});
    fireEvent.click(await screen.findByRole('button', { name: '«marketplace.action.reinstall»' }));
    const dialog = await screen.findByTestId('install-preview-dialog');

    expect(within(dialog).getByText('«marketplace.install.preview.reinstallTitle|name=Acme CRM»')).toBeInTheDocument();
    expect(within(dialog).getByTestId('install-preview-confirm')).toHaveTextContent('«marketplace.action.reinstall»');
  });

  it('CONTROL: an older version that is not loaded keeps Reinstall as the page\'s button (it is the repair)', async () => {
    await boot({ status: 200, body: BUNDLE }, CATALOG_PACKAGE, [installedAt('5.0.0', NOT_LOADED)]);
    render(<MarketplacePackagePage />);

    expect(await screen.findByRole('button', { name: '«marketplace.action.reinstall»' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: UPDATE_BUTTON })).not.toBeInTheDocument();
  });

  it('CONTROL: installed at the latest version but not loaded, Reinstall stays the page\'s button (it is the repair)', async () => {
    await boot({ status: 200, body: BUNDLE }, CATALOG_PACKAGE, [installedAt('6.0.0', NOT_LOADED)]);
    render(<MarketplacePackagePage />);

    expect(await screen.findByRole('button', { name: '«marketplace.action.reinstall»' })).toBeInTheDocument();
    expect(screen.queryByTestId('marketplace-up-to-date')).not.toBeInTheDocument();
  });
});

describe('the reinstall confirm says this environment\'s customizations are kept (objectstack#39472)', () => {
  const KEPT = '«marketplace.install.preview.keepsCustomizations|name=Acme CRM»';

  it('a reinstall of the current version says the customizations are kept', async () => {
    await boot({ status: 200, body: BUNDLE }, CATALOG_PACKAGE, [installedAt('6.0.0')]);
    render(<MarketplacePackagePage />);
    await waitFor(() => expect(calls).toContain(`GET ${MANIFEST_PATH}`));
    await act(async () => {});
    const dialog = await reinstallFromMenu();

    expect(within(dialog).getByTestId('install-preview-keeps-customizations')).toHaveTextContent(KEPT);
  });

  it('an install over an older version says it too', async () => {
    await boot({ status: 200, body: BUNDLE }, CATALOG_PACKAGE, [installedAt('5.0.0')]);
    render(<MarketplacePackagePage />);
    await waitFor(() => expect(calls).toContain(`GET ${MANIFEST_PATH}`));
    await act(async () => {});
    fireEvent.click(await screen.findByRole('button', { name: UPDATE_BUTTON }));
    const dialog = await screen.findByTestId('install-preview-dialog');

    expect(within(dialog).getByTestId('install-preview-keeps-customizations')).toHaveTextContent(KEPT);
  });

  it('CONTROL: a first install has no customizations to keep, and says nothing about them', async () => {
    await boot({ status: 200, body: BUNDLE });
    const dialog = await openConfirm();

    expect(within(dialog).queryByTestId('install-preview-keeps-customizations')).not.toBeInTheDocument();
  });

  it('CONTROL: an unmanaged copy over an install is not the reinstall that was measured, and says nothing about them', async () => {
    await boot({ status: 200, body: { ...BUNDLE, manifest: { ...BUNDLE.manifest, installModes: ['unmanaged'] } } }, CATALOG_PACKAGE, [installedAt('5.0.0')]);
    render(<MarketplacePackagePage />);
    await waitFor(() => expect(calls).toContain(`GET ${MANIFEST_PATH}`));
    await act(async () => {});
    fireEvent.click(await screen.findByRole('button', { name: UPDATE_BUTTON }));
    const dialog = await screen.findByTestId('install-preview-dialog');

    expect(within(dialog).queryByTestId('install-preview-keeps-customizations')).not.toBeInTheDocument();
  });
});
