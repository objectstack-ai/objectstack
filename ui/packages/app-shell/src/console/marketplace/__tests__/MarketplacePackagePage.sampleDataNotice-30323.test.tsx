// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * After an install into this runtime, the package page says how many sample
 * records the install loaded and offers the clear right there; the clear is
 * confirmed in the console's own dialog, with that count; and a banner
 * follows the installer to the app once they leave the page (objectstack#30323).
 * After a reload, the runtime's own count of the sample rows a purge would
 * delete (`GET …/sample-data`) fills the same count and banner on any visit
 * (objectstack#30616).
 *
 * Sample data stays ON by default (the maintainer's ruling on the card): every
 * case installs WITH it, and what is pinned is how it is announced and cleared.
 *
 * `marketplaceApi` is NOT mocked: one stubbed `fetch` answers by path and
 * records every call, so the count the note draws is the one the install
 * answer's `seeded` carried, and "cleared" means a purge POST left. `t` echoes
 * the KEY and the facts it was given. `window.confirm` throws: the page must
 * not reach for the browser's dialog.
 */

import '@testing-library/jest-dom/vitest';
// The page's source loads this module on demand; loading it here keeps the load out of a case's own time limit.
import '@objectstack/formula/eval-permissions';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NotificationProvider } from '@object-ui/react';
import { NotificationBanners } from '@object-ui/components';

const navigate = vi.fn();
vi.mock('react-router-dom', () => ({
  useNavigate: () => navigate,
  useParams: () => ({ packageId: 'pkg_crm', appName: 'setup' }),
}));

vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useWorkspaceAdminStatus: () => ({ isAdmin: true, isResolved: true }),
}));

vi.mock('@object-ui/i18n', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useObjectTranslation: () => ({
    t: (key: string, o?: Record<string, unknown>) => {
      const facts = ['count', 'name'].filter((k) => o?.[k] !== undefined).map((k) => `${k}=${String(o?.[k])}`);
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
import {
  noteServedSampleCount,
  rememberSampleData,
  resetSampleDataSessionForTesting,
  sampleDataGeneration,
  sampleDataNotice,
} from '../sampleDataNotice';

const LEDGER = '/api/v1/marketplace/install-local';
const PURGE = `${LEDGER}/com.acme.crm/purge-sample-data`;
const COUNT = `${LEDGER}/com.acme.crm/sample-data`;
const RESEED = `${LEDGER}/com.acme.crm/reseed-sample-data`;
const CATALOG_PACKAGE = {
  package: { id: 'pkg_crm', manifest_id: 'com.acme.crm', display_name: 'Acme CRM', latest_version: { id: 'ver_1', version: '6.0.0' } },
  versions: [{ id: 'ver_1', version: '6.0.0' }],
};
const ENTRY = { packageId: 'pkg_crm', versionId: 'ver_1', manifestId: 'com.acme.crm', version: '6.0.0', installedAt: '2026-11-05T00:00:00Z' };
const MANAGED = { manifestId: 'com.acme.crm', version: '6.0.0', versionId: 'ver_1', installedAt: '2026-11-05T00:00:00Z', upgradedFrom: null, hotLoaded: true };
const SEEDED_369 = { mode: 'inline', inserted: 369, updated: 0, skipped: 0, errors: 0 };

const answer = (status: number, body: unknown) => ({
  ok: status >= 200 && status < 300,
  status,
  statusText: '',
  headers: new Headers({ 'content-type': 'application/json' }),
  json: async () => body,
  text: async () => JSON.stringify(body),
});

let calls: Array<{ method: string; path: string; body?: any }> = [];

/**
 * `installed`: the ledger before the install; the install puts the entry (with sample data) in it.
 * `served`: what `GET …/sample-data` answers, per call (the n-th read gets the n-th entry, the last
 * repeats); a function is awaited, so a read can be held. Absent: the route answers 404.
 * `purged`: what the purge answers in place of its 369 rows.
 */
type Kept = { count: number; holdingRecords: number; needed: number; unclear?: number; auditLogUnread?: true };
type Served = { count: number; unidentified?: number; kept?: Kept } | number | (() => Promise<{ count: number }>);
async function boot(installData: Record<string, unknown>, opts: { installed?: Record<string, unknown>; served?: Served[]; purged?: { deleted: number; kept?: Kept } } = {}) {
  resetRuntimeConfigForTesting();
  calls = [];
  let ledger: Array<Record<string, unknown>> = opts.installed ? [opts.installed] : [];
  vi.stubGlobal('fetch', vi.fn(async (input: unknown, init?: { method?: string; body?: unknown }) => {
    const path = new URL(String(input), 'http://console.test').pathname;
    const method = (init?.method ?? 'GET').toUpperCase();
    // objectstack#47392 — the page's own dry run (pinned in installRefusal-47392) installs nothing.
    if (typeof init?.body === 'string' && JSON.parse(init.body).dryRun) return answer(200, { success: true, data: {} });
    calls.push({ method, path, ...(typeof init?.body === 'string' ? { body: JSON.parse(init.body) } : {}) });
    if (path === '/api/v1/runtime/config') {
      return answer(200, {
        cloudUrl: '', singleEnvironment: true,
        features: { installLocal: true, marketplace: true, aiStudio: true, autoPublishAiBuilds: true },
        branding: { productName: 'ObjectOS', productShortName: 'ObjectOS' },
      });
    }
    if (path === LEDGER && method === 'GET') return answer(200, { success: true, data: { items: ledger, total: ledger.length } });
    if (path === LEDGER && method === 'POST') {
      ledger = [{ ...ENTRY, withSampleData: true }];
      return answer(200, { success: true, data: installData });
    }
    if (path === COUNT && method === 'GET' && opts.served) {
      const reads = calls.filter((c) => c.path === COUNT).length;
      const next = opts.served[Math.min(reads, opts.served.length) - 1];
      const body = typeof next === 'function' ? await next() : next;
      return typeof body === 'number'
        ? answer(body, { success: false, error: { code: 'FORBIDDEN', message: 'refused' } })
        : answer(200, { success: true, data: { manifestId: 'com.acme.crm', unidentified: 0, ...body } });
    }
    if (path === RESEED && method === 'POST') {
      ledger = ledger.map(({ sampleDataNotLoaded: _held, ...e }) => ({ ...e, withSampleData: true }));
      return answer(200, { success: true, data: { manifestId: 'com.acme.crm', inserted: 482, updated: 0, skipped: 0, errors: 0, withSampleData: true } });
    }
    if (path === PURGE && method === 'POST') {
      const purged = opts.purged ?? { deleted: 369 };
      const withSampleData = purged.kept !== undefined;
      ledger = ledger.map((e) => ({ ...e, withSampleData }));
      return answer(200, { success: true, data: { manifestId: 'com.acme.crm', skipped: 0, errors: 0, ...purged, withSampleData } });
    }
    if (path === '/api/v1/marketplace/packages/pkg_crm/versions/latest/manifest') {
      return answer(200, { success: true, data: { manifest: { id: 'com.acme.crm', version: '6.0.0', type: 'app' }, version: '6.0.0', version_id: 'ver_1' } });
    }
    if (path === '/api/v1/marketplace/packages/pkg_crm') return answer(200, { success: true, data: CATALOG_PACKAGE });
    return answer(404, { success: false, error: { code: 'NOT_FOUND', message: `no route ${method} ${path}` } });
  }));
  await initRuntimeConfig();
}

/** The page, and optionally the console's banner surface beside it, as `ConsoleLayout` draws it. */
function Shell({ page }: { page: boolean }) {
  return (
    <NotificationProvider>
      <NotificationBanners />
      {page ? <MarketplacePackagePage /> : <div data-testid="app-page" />}
    </NotificationProvider>
  );
}

async function install(withProvider = false) {
  const view = render(withProvider ? <Shell page /> : <MarketplacePackagePage />);
  const control = await screen.findByText(/«marketplace\.(action\.install|detail\.upToDate)»/);
  await act(async () => {});
  if (control.closest('[data-testid="marketplace-up-to-date"]')) {
    // objectstack#39472 — an install at the latest version offers Reinstall from the local menu.
    fireEvent.keyDown(screen.getByRole('button', { name: '«marketplace.detail.moreOptions»' }), { key: 'Enter' });
    fireEvent.click(await screen.findByRole('menuitem', { name: '«marketplace.action.reinstall»' }));
  } else {
    fireEvent.click(screen.getByRole('button', { name: '«marketplace.action.install»' }));
  }
  // objectstack#30325 — Install opens the confirm; its Install installs.
  fireEvent.click(await screen.findByTestId('install-preview-confirm'));
  return view;
}

const purgeCalls = () => calls.filter((c) => c.path === PURGE);

beforeEach(() => {
  navigate.mockReset();
  resetSampleDataSessionForTesting();
  vi.stubGlobal('confirm', () => { throw new Error('the browser confirm was used'); });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  resetRuntimeConfigForTesting();
});

describe('the install note says how many sample records the install loaded (objectstack#30323)', () => {
  it('a managed install that seeded 369 records: the definite success sentence, the count and the clear', async () => {
    await boot({ ...MANAGED, seeded: SEEDED_369 });
    await install();

    expect(await screen.findByText('«marketplace.install.localSuccess|name=Acme CRM»')).toBeInTheDocument();
    const note = await screen.findByTestId('install-sample-data');
    expect(note).toHaveTextContent('«marketplace.detail.sampleDataLoaded|count=369»');
    expect(note).not.toHaveTextContent('marketplace.detail.sampleDataReinstall');
    expect(note).not.toHaveTextContent('marketplace.detail.sampleDataKept');
    expect(screen.queryByTestId('install-sample-data-problems')).not.toBeInTheDocument();
    expect(await within(note).findByTestId('install-sample-data-clear')).toHaveTextContent('«marketplace.detail.purgeSampleData»');
  });

  it('the count is what the run wrote; records it did not write are said apart, and the clear counts them all', async () => {
    await boot({ ...MANAGED, seeded: { mode: 'inline', inserted: 2, updated: 3, skipped: 364, errors: 0 } }, { installed: { ...ENTRY, withSampleData: true } });
    await install();

    const note = await screen.findByTestId('install-sample-data');
    expect(note).toHaveTextContent('«marketplace.detail.sampleDataLoaded|count=5»');
    expect(note).toHaveTextContent('«marketplace.detail.sampleDataKept|count=364»');
    // An install over an existing one says what a reinstall does not bring back.
    expect(note).toHaveTextContent('«marketplace.detail.sampleDataReinstall»');
    fireEvent.click(await within(note).findByTestId('install-sample-data-clear'));
    expect(await screen.findByTestId('purge-sample-data-dialog')).toHaveTextContent('«marketplace.detail.purgeConfirmAtMost|count=369»');
  });

  it('a reinstall that writes nothing never says it loaded anything', async () => {
    await boot({ ...MANAGED, seeded: { mode: 'inline', inserted: 0, updated: 0, skipped: 482, errors: 0 } }, { installed: { ...ENTRY, withSampleData: true } });
    await install();

    const note = await screen.findByTestId('install-sample-data');
    expect(note).not.toHaveTextContent('marketplace.detail.sampleDataLoaded');
    expect(note).toHaveTextContent('«marketplace.detail.sampleDataKept|count=482»');
    expect(note).toHaveTextContent('«marketplace.detail.sampleDataReinstall»');
  });

  it('an upgrade after the sample data was removed never says that records were deleted (objectstack#48121)', async () => {
    const objects = [{ object: 'crm_account', inPackage: true, inserted: 0, updated: 0, existing: 0, withdrawn: 0, heldBack: 5, noRowToUpdate: 0, errors: 0 }];
    await boot({ ...MANAGED, seeded: { mode: 'inline', inserted: 0, updated: 0, skipped: 5, errors: 0, objects } }, { installed: { ...ENTRY, withSampleData: false } });
    await install();

    const note = await screen.findByTestId('install-sample-data');
    expect(note).toHaveTextContent('«marketplace.detail.sampleDataHeldBack|count=5»');
    expect(note).not.toHaveTextContent('marketplace.detail.sampleDataKept');
    expect(note).not.toHaveTextContent('marketplace.detail.sampleDataReinstall');
    expect(within(note).queryByTestId('install-sample-data-clear')).not.toBeInTheDocument();
  });

  it('records and links that did not load are counted, and each is named under the details disclosure', async () => {
    const errorList = [
      { sourceObject: 'crm_contract', field: 'signed_copy', recordIndex: 0, message: "crm_contract.signed_copy names seedFile('assets/c.pdf'), and this load has no file service to store it with" },
      { sourceObject: 'crm_sales_order', field: 'crm_contract', recordIndex: 2, message: "Deferred reference unresolved after pass 2: crm_sales_order.crm_contract = 'C-1' → crm_contract.name not found" },
    ];
    await boot({ ...MANAGED, seeded: { mode: 'inline', inserted: 480, updated: 0, skipped: 0, errors: 2, errorList, errorSample: errorList[0].message } });
    await install();

    const note = await screen.findByTestId('install-sample-data');
    expect(note).toHaveTextContent('«marketplace.detail.sampleDataLoaded|count=480»');
    const problems = within(note).getByTestId('install-sample-data-problems');
    expect(problems).toHaveTextContent('«marketplace.detail.sampleDataProblems|count=2»');
    const details = within(problems).getByTestId('install-sample-data-problem-details');
    expect(details.tagName).toBe('DETAILS');
    expect(within(details).getAllByRole('listitem').map((li) => li.textContent)).toEqual(errorList.map((e) => e.message));
  });

  it('a run that wrote nothing and failed: the failures are drawn, and there is nothing to clear', async () => {
    await boot({ ...MANAGED, seeded: { mode: 'inline', inserted: 0, updated: 0, skipped: 0, errors: 4, errorSample: 'SQLITE_BUSY: database is locked' } });
    await install();

    const note = await screen.findByTestId('install-sample-data');
    expect(note).not.toHaveTextContent('marketplace.detail.sampleDataLoaded');
    expect(within(note).getByTestId('install-sample-data-problems')).toHaveTextContent('«marketplace.detail.sampleDataProblems|count=4»');
    // The answer named only the first problem: that one is listed, the count stays the answer's.
    expect(within(note).getAllByRole('listitem').map((li) => li.textContent)).toEqual(['SQLITE_BUSY: database is locked']);
    expect(within(note).queryByTestId('install-sample-data-clear')).not.toBeInTheDocument();
  });

  it.each([
    ['a package that bundles no seed datasets', { mode: 'skipped', reason: 'no-datasets' }],
    ['a walled session with no active organization', { mode: 'refused', reason: 'no active organization' }],
    ['a seed run that processed no record and reported no problem', { mode: 'inline', inserted: 0, updated: 0, skipped: 0, errors: 0 }],
  ])('CONTROL: %s draws no sample-data line', async (_label, seeded) => {
    await boot({ ...MANAGED, seeded });
    await install();

    expect(await screen.findByText('«marketplace.install.localSuccess|name=Acme CRM»')).toBeInTheDocument();
    expect(screen.queryByTestId('install-sample-data')).not.toBeInTheDocument();
  });

  it('CONTROL: an answer with no `seeded` report draws no sample-data line', async () => {
    await boot({ ...MANAGED });
    await install();

    expect(await screen.findByText('«marketplace.install.localSuccess|name=Acme CRM»')).toBeInTheDocument();
    expect(screen.queryByTestId('install-sample-data')).not.toBeInTheDocument();
  });
});

describe('the clear is confirmed in the console\'s own dialog (objectstack#30323)', () => {
  it('the note\'s clear opens the dialog with the count, and its confirm purges and drops the clear', async () => {
    await boot({ ...MANAGED, seeded: SEEDED_369 });
    await install();
    fireEvent.click(await screen.findByTestId('install-sample-data-clear'));

    const dialog = await screen.findByTestId('purge-sample-data-dialog');
    expect(dialog).toHaveTextContent('«marketplace.detail.purgeConfirmAtMost|count=369»');
    expect(dialog).toHaveTextContent('«marketplace.detail.purgeConfirm»');
    expect(purgeCalls()).toEqual([]);

    fireEvent.click(within(dialog).getByTestId('purge-sample-data-confirm'));

    expect(await screen.findByText('«marketplace.detail.purgeSuccess|count=369»')).toBeInTheDocument();
    expect(purgeCalls()).toEqual([{ method: 'POST', path: PURGE }]);
    await waitFor(() => expect(screen.queryByTestId('install-sample-data')).not.toBeInTheDocument());
  });

  it('Cancel purges nothing', async () => {
    await boot({ ...MANAGED, seeded: SEEDED_369 });
    await install();
    fireEvent.click(await screen.findByTestId('install-sample-data-clear'));

    const dialog = await screen.findByTestId('purge-sample-data-dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: '«common.cancel»' }));

    await waitFor(() => expect(screen.queryByTestId('purge-sample-data-dialog')).not.toBeInTheDocument());
    expect(purgeCalls()).toEqual([]);
    expect(screen.getByTestId('install-sample-data')).toBeInTheDocument();
  });

  it('the ⋯ menu\'s purge on a visit with no install this session: the dialog without a count', async () => {
    await boot({ ...MANAGED }, { installed: { ...ENTRY, withSampleData: true } });
    render(<MarketplacePackagePage />);

    fireEvent.pointerDown(await screen.findByRole('button', { name: '«marketplace.detail.moreOptions»' }), { button: 0, ctrlKey: false });
    fireEvent.click(await screen.findByRole('menuitem', { name: '«marketplace.detail.purgeSampleData»' }));

    const dialog = await screen.findByTestId('purge-sample-data-dialog');
    expect(dialog).toHaveTextContent('«marketplace.detail.purgeConfirm»');
    expect(dialog).not.toHaveTextContent('purgeConfirmAtMost');
    fireEvent.click(within(dialog).getByTestId('purge-sample-data-confirm'));
    await waitFor(() => expect(purgeCalls()).toEqual([{ method: 'POST', path: PURGE }]));
  });
});

describe('a banner follows the installer to the app\'s pages (objectstack#30323)', () => {
  it('no banner on the package page; leaving it raises one whose action brings the installer back to clear', async () => {
    await boot({ ...MANAGED, seeded: SEEDED_369 });
    const view = await install(true);
    await screen.findByTestId('install-sample-data');
    expect(document.querySelector('[data-notification-surface="banner"]')).toBeNull();

    // To the app: the page unmounts, the banner surface stays.
    view.rerender(<Shell page={false} />);
    const banner = await screen.findByText('«marketplace.detail.sampleDataBannerTitle|name=Acme CRM»');
    expect(banner.closest('[role="status"]')).toHaveTextContent('«marketplace.detail.sampleDataBannerMessage»');

    fireEvent.click(screen.getByRole('button', { name: '«marketplace.detail.purgeSampleData»' }));
    expect(navigate).toHaveBeenCalledWith('/apps/setup/system/marketplace/pkg_crm');

    // Back on the package page: the banner goes, and the confirm is open with the count.
    view.rerender(<Shell page />);
    const dialog = await screen.findByTestId('purge-sample-data-dialog');
    expect(dialog).toHaveTextContent('«marketplace.detail.purgeConfirmAtMost|count=369»');
    expect(screen.queryByText('«marketplace.detail.sampleDataBannerTitle|name=Acme CRM»')).not.toBeInTheDocument();

    fireEvent.click(within(dialog).getByTestId('purge-sample-data-confirm'));
    await waitFor(() => expect(purgeCalls()).toEqual([{ method: 'POST', path: PURGE }]));

    // Cleared: leaving again raises no banner.
    view.rerender(<Shell page={false} />);
    await act(async () => {});
    expect(screen.queryByText('«marketplace.detail.sampleDataBannerTitle|name=Acme CRM»')).not.toBeInTheDocument();
  });

  it('CONTROL: an install that loaded no sample data raises no banner on leaving', async () => {
    await boot({ ...MANAGED, seeded: { mode: 'skipped', reason: 'no-datasets' } });
    const view = await install(true);
    await screen.findByText('«marketplace.install.localSuccess|name=Acme CRM»');

    view.rerender(<Shell page={false} />);
    await act(async () => {});
    expect(document.querySelector('[data-notification-surface="banner"]')).toBeNull();
  });
});

describe('after a reload, the runtime\'s count fills the confirm and the banner (objectstack#30616)', () => {
  const countReads = () => calls.filter((c) => c.path === COUNT);

  async function openMenuPurge() {
    fireEvent.pointerDown(await screen.findByRole('button', { name: '«marketplace.detail.moreOptions»' }), { button: 0, ctrlKey: false });
    fireEvent.click(await screen.findByRole('menuitem', { name: '«marketplace.detail.purgeSampleData»' }));
    return screen.findByTestId('purge-sample-data-dialog');
  }

  it('a visit with no install this session reads the count, and the confirm says it', async () => {
    await boot({ ...MANAGED }, { installed: { ...ENTRY, withSampleData: true }, served: [{ count: 42 }] });
    render(<MarketplacePackagePage />);

    await waitFor(() => expect(countReads()).toEqual([{ method: 'GET', path: COUNT }]));
    const dialog = await openMenuPurge();
    await waitFor(() => expect(dialog).toHaveTextContent('«marketplace.detail.purgeConfirmAtMost|count=42»'));
    expect(dialog).toHaveTextContent('«marketplace.detail.purgeConfirm»');
  });

  it('the count raises the banner on leaving, as an install of this session does', async () => {
    await boot({ ...MANAGED }, { installed: { ...ENTRY, withSampleData: true }, served: [{ count: 42 }] });
    const view = render(<Shell page />);
    await waitFor(() => expect(sampleDataNotice('com.acme.crm')?.count).toBe(42));

    view.rerender(<Shell page={false} />);
    expect(await screen.findByText('«marketplace.detail.sampleDataBannerTitle|name=Acme CRM»')).toBeInTheDocument();
  });

  it('`count: 0` drops the record this session held: no banner on leaving, no count in the confirm', async () => {
    rememberSampleData({ manifestId: 'com.acme.crm', name: 'Acme CRM', count: 369, path: '/apps/setup/system/marketplace/pkg_crm' });
    await boot({ ...MANAGED }, { installed: { ...ENTRY, withSampleData: true }, served: [{ count: 0 }] });
    const view = render(<Shell page />);
    await waitFor(() => expect(countReads()).toHaveLength(1));
    await waitFor(() => expect(sampleDataNotice('com.acme.crm')).toBeUndefined());

    const dialog = await openMenuPurge();
    expect(dialog).toHaveTextContent('«marketplace.detail.purgeConfirm»');
    expect(dialog).not.toHaveTextContent('purgeConfirmAtMost');
    fireEvent.click(within(dialog).getByRole('button', { name: '«common.cancel»' }));

    view.rerender(<Shell page={false} />);
    await act(async () => {});
    expect(screen.queryByText('«marketplace.detail.sampleDataBannerTitle|name=Acme CRM»')).not.toBeInTheDocument();
  });

  it('an install is read again: the runtime\'s count, read after the install answered, is the one drawn', async () => {
    await boot({ ...MANAGED, seeded: SEEDED_369 }, { served: [{ count: 360 }] });
    await install();
    await screen.findByTestId('install-sample-data');
    await waitFor(() => expect(countReads()).toHaveLength(1));

    fireEvent.click(await screen.findByTestId('install-sample-data-clear'));
    const dialog = await screen.findByTestId('purge-sample-data-dialog');
    await waitFor(() => expect(dialog).toHaveTextContent('«marketplace.detail.purgeConfirmAtMost|count=360»'));
    // The install note keeps what the install answered.
    expect(screen.getByTestId('install-sample-data')).toHaveTextContent('«marketplace.detail.sampleDataLoaded|count=369»');
  });

  it('CONTROL: a refused or failed read keeps the count this session\'s install answered', async () => {
    await boot({ ...MANAGED, seeded: SEEDED_369 }, { served: [403] });
    await install();
    await screen.findByTestId('install-sample-data');
    await waitFor(() => expect(countReads()).toHaveLength(1));

    fireEvent.click(await screen.findByTestId('install-sample-data-clear'));
    const dialog = await screen.findByTestId('purge-sample-data-dialog');
    expect(dialog).toHaveTextContent('«marketplace.detail.purgeConfirmAtMost|count=369»');
  });

  it('CONTROL: a package this runtime did not load is not counted', async () => {
    await boot({ ...MANAGED }, {
      installed: { ...ENTRY, notLoaded: { code: 'OS_PROTOCOL_INCOMPATIBLE', requiredRange: '^99.0.0' } },
      served: [{ count: 42 }],
    });
    render(<MarketplacePackagePage />);
    await screen.findByRole('button', { name: '«marketplace.detail.moreOptions»' });
    await act(async () => {});
    expect(countReads()).toEqual([]);
  });
});

describe('sample rows that records people added depend on stay, and the page says how many (objectstack#43160)', () => {
  const KEPT = { count: 2, holdingRecords: 1, needed: 1 };

  async function openMenu() {
    fireEvent.pointerDown(await screen.findByRole('button', { name: '«marketplace.detail.moreOptions»' }), { button: 0, ctrlKey: false });
    return screen.findByRole('menuitem', { name: '«marketplace.detail.purgeSampleData»' });
  }

  it('the confirm says how many go and how many stay; the result says both, and the purge stays on offer', async () => {
    await boot({ ...MANAGED }, {
      installed: { ...ENTRY, withSampleData: true },
      served: [{ count: 26, kept: KEPT }, { count: 0, kept: KEPT }],
      purged: { deleted: 26, kept: KEPT },
    });
    render(<MarketplacePackagePage />);

    fireEvent.click(await openMenu());
    const dialog = await screen.findByTestId('purge-sample-data-dialog');
    await waitFor(() => expect(dialog).toHaveTextContent('«marketplace.detail.purgeKept|count=2»'));
    expect(dialog).toHaveTextContent('«marketplace.detail.purgeConfirmAtMost|count=26»');
    expect(dialog).toHaveTextContent('«marketplace.detail.purgeConfirm»');

    fireEvent.click(within(dialog).getByTestId('purge-sample-data-confirm'));
    expect(await screen.findByText('«marketplace.detail.purgeSuccess|count=26» «marketplace.detail.purgeKept|count=2»')).toBeInTheDocument();

    // Rows stayed, so the purge is still there, and its confirm no longer promises one.
    await waitFor(() => expect(calls.filter((c) => c.path === COUNT)).toHaveLength(2));
    const again = await openMenu();
    expect(again).not.toHaveAttribute('aria-disabled', 'true');
    fireEvent.click(again);
    const second = await screen.findByTestId('purge-sample-data-dialog');
    expect(second).toHaveTextContent('«marketplace.detail.purgeConfirmNone»');
    expect(second).toHaveTextContent('«marketplace.detail.purgeKept|count=2»');
    expect(second).not.toHaveTextContent('purgeConfirmAtMost');
  });

  it('a purge that could delete nothing says what stayed, never that no sample data was found', async () => {
    await boot({ ...MANAGED }, {
      installed: { ...ENTRY, withSampleData: true }, served: [{ count: 0, kept: KEPT }], purged: { deleted: 0, kept: KEPT },
    });
    render(<MarketplacePackagePage />);
    fireEvent.click(await openMenu());
    fireEvent.click(within(await screen.findByTestId('purge-sample-data-dialog')).getByTestId('purge-sample-data-confirm'));

    expect(await screen.findByText('«marketplace.detail.purgeKept|count=2»')).toBeInTheDocument();
    expect(screen.queryByText('«marketplace.detail.purgeNoData»')).not.toBeInTheDocument();
  });

  it('records nobody can tell from sample data stay under their own reason (objectstack#47862)', async () => {
    const both = { count: 5, holdingRecords: 1, needed: 1, unclear: 3 };
    const unclear = { count: 3, holdingRecords: 0, needed: 0, unclear: 3 };
    await boot({ ...MANAGED }, {
      installed: { ...ENTRY, withSampleData: true }, served: [{ count: 20, kept: both }], purged: { deleted: 20, kept: unclear },
    });
    render(<MarketplacePackagePage />);
    fireEvent.click(await openMenu());
    const dialog = await screen.findByTestId('purge-sample-data-dialog');
    await waitFor(() => expect(dialog).toHaveTextContent('«marketplace.detail.purgeUnclear|count=3»'));
    expect(dialog).toHaveTextContent('«marketplace.detail.purgeKept|count=2»');

    fireEvent.click(within(dialog).getByTestId('purge-sample-data-confirm'));
    expect(await screen.findByText('«marketplace.detail.purgeSuccess|count=20» «marketplace.detail.purgeUnclear|count=3»')).toBeInTheDocument();
  });

  it('says that the audit log could not be read, where records are unclear (objectstack#48121)', async () => {
    const unread = { count: 3, holdingRecords: 0, needed: 0, unclear: 3, auditLogUnread: true as const };
    await boot({ ...MANAGED }, {
      installed: { ...ENTRY, withSampleData: true }, served: [{ count: 20, kept: unread }], purged: { deleted: 20, kept: unread },
    });
    render(<MarketplacePackagePage />);
    fireEvent.click(await openMenu());
    const dialog = await screen.findByTestId('purge-sample-data-dialog');
    await waitFor(() => expect(dialog).toHaveTextContent('«marketplace.detail.purgeAuditLogUnread|count=3»'));

    fireEvent.click(within(dialog).getByTestId('purge-sample-data-confirm'));
    expect(await screen.findByText(/purgeSuccess\|count=20.*purgeUnclear\|count=3.*purgeAuditLogUnread/)).toBeInTheDocument();
  });

  it('CONTROL: a count that keeps nothing draws no such line', async () => {
    await boot({ ...MANAGED }, { installed: { ...ENTRY, withSampleData: true }, served: [{ count: 28 }], purged: { deleted: 28 } });
    render(<MarketplacePackagePage />);
    fireEvent.click(await openMenu());
    const dialog = await screen.findByTestId('purge-sample-data-dialog');
    await waitFor(() => expect(dialog).toHaveTextContent('«marketplace.detail.purgeConfirmAtMost|count=28»'));
    expect(dialog).not.toHaveTextContent('purgeKept');
    expect(dialog).not.toHaveTextContent('purgeConfirmNone');

    fireEvent.click(within(dialog).getByTestId('purge-sample-data-confirm'));
    expect(await screen.findByText('«marketplace.detail.purgeSuccess|count=28»')).toBeInTheDocument();
  });
});

describe('a count read before an answer of this session is older than it (objectstack#30616)', () => {
  const notice = { manifestId: 'com.acme.crm', name: 'Acme CRM', path: '/p' };

  it('a read that began before an install answered does not replace that install\'s count', () => {
    const generation = sampleDataGeneration('com.acme.crm');
    rememberSampleData({ ...notice, count: 369 });
    noteServedSampleCount({ ...notice, count: 0 }, generation);
    expect(sampleDataNotice('com.acme.crm')?.count).toBe(369);
  });

  it('a read that began after it does', () => {
    rememberSampleData({ ...notice, count: 369 });
    noteServedSampleCount({ ...notice, count: 12 }, sampleDataGeneration('com.acme.crm'));
    expect(sampleDataNotice('com.acme.crm')?.count).toBe(12);
    noteServedSampleCount({ ...notice, count: 0 }, sampleDataGeneration('com.acme.crm'));
    expect(sampleDataNotice('com.acme.crm')).toBeUndefined();
  });
});

describe('an earlier install\'s sample rows: the install asks, and a restored app offers the load (objectstack#39798)', () => {
  const EARLIER = { mode: 'skipped', reason: 'earlier-sample-data', earlierSampleData: { count: 239, locales: ['en'] } };
  const posts = (path: string) => calls.filter((c) => c.method === 'POST' && c.path === path);

  it('a first install asks the runtime first; a reinstall does not', async () => {
    await boot({ ...MANAGED, seeded: SEEDED_369 });
    await install();
    await screen.findByText('«marketplace.install.localSuccess|name=Acme CRM»');
    expect(posts(LEDGER)[0].body).toMatchObject({ earlierSampleData: 'ask' });
    cleanup();

    await boot({ ...MANAGED, seeded: SEEDED_369 }, { installed: { ...ENTRY, withSampleData: true } });
    await install();
    await screen.findByText('«marketplace.install.localSuccess|name=Acme CRM»');
    expect(posts(LEDGER)[0].body).not.toHaveProperty('earlierSampleData');
  });

  it('rows found: the dialog names the count; nothing is loaded or deleted until a button is pressed', async () => {
    await boot({ ...MANAGED, seeded: EARLIER });
    await install();

    const dialog = await screen.findByTestId('earlier-sample-data-dialog');
    expect(within(dialog).getByTestId('earlier-sample-data-count')).toHaveTextContent('count=239');
    expect(within(dialog).getByTestId('earlier-sample-data-clear')).toHaveTextContent('«marketplace.earlierSampleData.clear|count=239»');
    expect(dialog).not.toHaveTextContent('purgeKept');
    expect(posts(RESEED)).toHaveLength(0);
    expect(posts(PURGE)).toHaveLength(0);
  });

  it('rows that stay (objectstack#43160): the text counts all that are here, the delete only what goes', async () => {
    const kept = { count: 2, holdingRecords: 1, needed: 1 };
    await boot({ ...MANAGED, seeded: { ...EARLIER, earlierSampleData: { count: 237, locales: ['en'], kept } } });
    await install();

    const dialog = await screen.findByTestId('earlier-sample-data-dialog');
    const text = within(dialog).getByTestId('earlier-sample-data-count');
    expect(text).toHaveTextContent('count=239');
    expect(text).toHaveTextContent('«marketplace.detail.purgeKept|count=2»');
    expect(within(dialog).getByTestId('earlier-sample-data-clear')).toHaveTextContent('«marketplace.earlierSampleData.clear|count=237»');
  });

  it('every row stays: it still asks, and offers no delete of 0 records', async () => {
    const kept = { count: 2, holdingRecords: 1, needed: 1 };
    await boot({ ...MANAGED, seeded: { ...EARLIER, earlierSampleData: { count: 0, locales: ['en'], kept } } });
    await install();

    const dialog = await screen.findByTestId('earlier-sample-data-dialog');
    expect(within(dialog).getByTestId('earlier-sample-data-count')).toHaveTextContent('«marketplace.detail.purgeKept|count=2»');
    expect(within(dialog).queryByTestId('earlier-sample-data-clear')).not.toBeInTheDocument();
    expect(within(dialog).getByTestId('earlier-sample-data-none')).toBeInTheDocument();
    fireEvent.click(within(dialog).getByTestId('earlier-sample-data-keep'));

    await waitFor(() => expect(posts(RESEED)).toHaveLength(1));
    expect(posts(PURGE)).toHaveLength(0);
  });

  it('keep: loads the new sample data beside them, deleting nothing', async () => {
    await boot({ ...MANAGED, seeded: EARLIER });
    await install();
    fireEvent.click(await screen.findByTestId('earlier-sample-data-keep'));

    await waitFor(() => expect(screen.queryByTestId('earlier-sample-data-dialog')).not.toBeInTheDocument());
    expect(posts(RESEED)).toHaveLength(1);
    expect(posts(PURGE)).toHaveLength(0);
  });

  it('clear: deletes them first, then loads', async () => {
    await boot({ ...MANAGED, seeded: EARLIER });
    await install();
    fireEvent.click(await screen.findByTestId('earlier-sample-data-clear'));

    await waitFor(() => expect(posts(RESEED)).toHaveLength(1));
    const order = calls.filter((c) => c.method === 'POST' && (c.path === PURGE || c.path === RESEED)).map((c) => c.path);
    expect(order).toEqual([PURGE, RESEED]);
  });

  it('no sample data: nothing is called', async () => {
    await boot({ ...MANAGED, seeded: EARLIER });
    await install();
    fireEvent.click(await screen.findByTestId('earlier-sample-data-none'));

    await waitFor(() => expect(screen.queryByTestId('earlier-sample-data-dialog')).not.toBeInTheDocument());
    expect(posts(RESEED)).toHaveLength(0);
    expect(posts(PURGE)).toHaveLength(0);
  });

  it('an app restored without its sample data says so, and its one click loads it', async () => {
    await boot({ ...MANAGED }, { installed: { ...ENTRY, withSampleData: false, sampleDataNotLoaded: { reason: 'restored' } } });
    render(<MarketplacePackagePage />);

    const notice = await screen.findByTestId('sample-data-not-loaded');
    expect(notice).toHaveTextContent('«marketplace.earlierSampleData.notLoadedRestored»');
    fireEvent.click(within(notice).getByTestId('sample-data-not-loaded-load'));

    await waitFor(() => expect(posts(RESEED)).toHaveLength(1));
    await waitFor(() => expect(screen.queryByTestId('sample-data-not-loaded')).not.toBeInTheDocument());
  });
});
