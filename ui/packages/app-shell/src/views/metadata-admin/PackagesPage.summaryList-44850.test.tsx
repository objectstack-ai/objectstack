// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#44850 — what Setup → Installed Apps downloads.
 *
 *  - Opening the page draws the list from `GET /api/v1/packages/summary` and
 *    sends no `GET /api/v1/packages`, whose answer carries every manifest whole.
 *  - The rows, badges and module grouping are drawn from the summary's members:
 *    each fixture row below holds those and no other.
 *  - The detail sheet reads its one package's manifest whole as it opens:
 *    Description and the View info form are drawn from it.
 *  - objectstack#46686 — a package the server stores and has not loaded is a
 *    row of that list too: its status says that it waits for a restart, or
 *    was refused, in the list and on its sheet.
 */

import * as React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { MemoryRouter } from 'react-router-dom';
import { I18nProvider, transformSpecTranslations, useObjectTranslation } from '@object-ui/i18n';
import { ListPackageSummariesResponseSchema, type PackageSummary } from '@objectstack/spec/api';

vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useWorkspaceAdminStatus: () => ({ isAdmin: true, isResolved: true }),
}));

import { PackageDetailSheet, PackagesPage, type InstalledPackageRow } from './PackagesPage';
import { t } from './i18n';
import { initRuntimeConfig, resetRuntimeConfigForTesting } from '../../runtime-config';
// Pay the source's dynamic loads during collection, never inside a clocked case (check:test-source-alias).
import '@objectstack/formula/formula-return';
import '@objectstack/lint';
import '@objectstack/metadata-core';

const label = (key: string) => t(`engine.packages.${key}`, 'en');

const APP: PackageSummary = {
  manifest: { id: 'com.acme.crm', name: 'Acme CRM', version: '2.1.0', type: 'app', scope: 'project', namespace: 'crm' },
  source: 'code',
  status: 'installed',
  enabled: true,
  writable: false,
  disableable: false,
  uninstallable: false,
};
const MODULE: PackageSummary = {
  manifest: {
    id: 'com.acme.crm.orders',
    name: 'Acme CRM Orders',
    version: '2.1.0',
    type: 'module',
    dependencies: { 'com.acme.crm': '^2.0.0' },
  },
  source: 'code',
  status: 'disabled',
  enabled: false,
  writable: false,
  disableable: true,
  uninstallable: false,
};
const OTHER: PackageSummary = {
  manifest: { id: 'com.acme.desk', name: 'Acme Desk', version: '1.0.0', type: 'app' },
  source: 'authored',
  status: 'installed',
  enabled: true,
  writable: true,
  disableable: true,
  uninstallable: true,
};
/** As `POST /packages/publish` leaves a package until the next start: the three verdicts are the server's for one it has not loaded. */
const WAITING: PackageSummary = {
  manifest: { id: 'com.acme.leave', name: 'Acme Leave', version: '1.0.0', type: 'app' },
  source: 'authored',
  status: 'installing',
  enabled: true,
  writable: false,
  disableable: false,
  uninstallable: true,
};
const REFUSED: PackageSummary = {
  ...WAITING,
  manifest: { id: 'com.acme.travel', name: 'Acme Travel', version: '1.0.0', type: 'app' },
  status: 'error',
};
const REFUSAL = 'Package com.acme.travel needs engine 99 or later.';
const ROWS = [APP, MODULE, OTHER, WAITING, REFUSED];
const describeOf = (id: string) => `The whole manifest of ${id}.`;

const reply = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

type Sent = { path: string; method: string; cache: RequestCache | undefined };
let sent: Sent[] = [];

/** `one` answers `GET /packages/:id`; by default, the row with its manifest whole. */
async function serve(one?: (id: string) => Response | Promise<Response>) {
  resetRuntimeConfigForTesting();
  vi.stubGlobal('fetch', vi.fn(async () => reply(200, { features: { installLocal: true } })));
  await initRuntimeConfig();
  sent = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: unknown, init?: RequestInit) => {
      const path = new URL(String(input), 'http://console.test').pathname;
      const method = (init?.method ?? 'GET').toUpperCase();
      sent.push({ path, method, cache: init?.cache });
      if (path === '/api/v1/packages/summary') return reply(200, { success: true, data: { packages: ROWS } });
      if (path === '/api/v1/cloud-connection/installed') return reply(404, {});
      if (path === '/api/v1/marketplace/install-local') return reply(200, { success: true, data: { items: [] } });
      if (path === '/api/v1/meta/_drafts') return reply(200, { success: true, data: { drafts: [] } });
      const row = ROWS.find((r) => path === `/api/v1/packages/${r.manifest.id}`);
      if (row && method === 'GET') {
        const id = row.manifest.id;
        if (one) return one(id);
        const errorMessage = row.status === 'error' ? { errorMessage: REFUSAL } : {};
        return reply(200, { success: true, data: { ...row, ...errorMessage, manifest: { ...row.manifest, description: describeOf(id) } } });
      }
      return reply(404, { success: false, error: { code: 'NOT_FOUND', message: `no route ${method} ${path}` } });
    }),
  );
}

const reads = (path: string) => sent.filter((s) => s.method === 'GET' && s.path === path);
const manifestReads = (id: string) => reads(`/api/v1/packages/${id}`);

function renderPage() {
  render(
    <I18nProvider config={{ defaultLanguage: 'en', detectBrowserLanguage: false }}>
      <MemoryRouter>
        <PackagesPage />
      </MemoryRouter>
    </I18nProvider>,
  );
}

/** The sheet alone, on `row` as the list hands it. */
function sheetOf(row: PackageSummary, open = true) {
  return (
    <MemoryRouter>
      <PackageDetailSheet pkg={row as InstalledPackageRow} open={open} onOpenChange={() => {}} onChanged={() => {}} />
    </MemoryRouter>
  );
}

/** A `GET /packages/:id` answer the test lets land. */
function gate() {
  let release!: (answer: Response) => void;
  const answer = new Promise<Response>((resolve) => {
    release = resolve;
  });
  return { answer, release };
}
const whole = (row: PackageSummary) =>
  reply(200, { success: true, data: { ...row, manifest: { ...row.manifest, description: describeOf(row.manifest.id) } } });

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  resetRuntimeConfigForTesting();
});

describe('Installed Apps lists from the package summary (objectstack#44850)', () => {
  it('the rows these cases serve are what the summary declares', () => {
    expect(ListPackageSummariesResponseSchema.safeParse({ packages: ROWS }).success).toBe(true);
  });

  it('opening the page reads the summary, revalidated, and never the full list or a manifest', async () => {
    await serve();
    renderPage();
    await screen.findByTestId('pkg-row-com.acme.crm');

    expect(reads('/api/v1/packages/summary').length).toBeGreaterThan(0);
    for (const read of reads('/api/v1/packages/summary')) expect(read.cache).toBe('no-cache');
    expect(reads('/api/v1/packages')).toEqual([]);
    for (const row of ROWS) expect(manifestReads(row.manifest.id)).toEqual([]);
  });

  it('draws the module under its app, and its disabled status, from the summary alone', async () => {
    await serve();
    renderPage();
    const app = await screen.findByTestId('pkg-row-com.acme.crm');
    expect(screen.getByTestId('pkg-row-com.acme.desk')).toBeInTheDocument();
    // Folded under its app: a line of its own only once the app's line is unfolded.
    expect(screen.queryByTestId('pkg-row-com.acme.crm.orders')).toBeNull();
    fireEvent.click(screen.getByTestId('pkg-modules-toggle-com.acme.crm'));
    const module = await screen.findByTestId('pkg-row-com.acme.crm.orders');
    expect(module).toHaveAttribute('data-module-of', 'com.acme.crm');
    expect(within(module).getByText(label('status.disabled'))).toBeInTheDocument();
    expect(app.compareDocumentPosition(module) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(module.compareDocumentPosition(screen.getByTestId('pkg-row-com.acme.desk')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('opening a detail sheet reads that one manifest, once, and shows its description', async () => {
    await serve();
    renderPage();
    fireEvent.click(await screen.findByTestId('pkg-row-com.acme.desk'));
    const sheet = await screen.findByRole('dialog', { name: 'Acme Desk' });
    expect(await within(sheet).findByText(describeOf('com.acme.desk'))).toBeInTheDocument();
    expect(manifestReads('com.acme.desk')).toHaveLength(1);
    expect(manifestReads('com.acme.crm')).toEqual([]);
    expect(reads('/api/v1/packages')).toEqual([]);
  });
});

describe('the detail sheet reads its package\'s manifest whole (objectstack#44850)', () => {
  it('View info pressed before the manifest landed opens on it when it does', async () => {
    const wire = gate();
    await serve(() => wire.answer);
    render(sheetOf(OTHER));
    expect(await screen.findByTestId('pkg-detail-description-reading')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: label('detail.viewInfo') }));
    expect(screen.queryByDisplayValue(describeOf('com.acme.desk'))).toBeNull();

    wire.release(whole(OTHER));
    expect(await screen.findByDisplayValue(describeOf('com.acme.desk'))).toBeInTheDocument();
    expect(screen.queryByTestId('pkg-detail-description-reading')).toBeNull();
    expect(manifestReads('com.acme.desk')).toHaveLength(1);
  });

  describe('a refused read is said on the Description row in the server\'s words', () => {
    async function refusedSheet() {
      let refuse = true;
      await serve(() =>
        refuse
          ? reply(500, { success: false, error: { code: 'INTERNAL_ERROR', message: 'The registry is restarting.' } })
          : whole(OTHER),
      );
      render(sheetOf(OTHER));
      await waitFor(() => expect(screen.getByTestId('pkg-detail-manifest-unread')).toHaveTextContent('The registry is restarting.'));
      expect(screen.getByText(label('detail.description'))).toBeInTheDocument();
      expect(screen.queryByTestId('pkg-detail-description-reading')).toBeNull();
      refuse = false;
    }

    it('and its button reads the manifest again', async () => {
      await refusedSheet();
      fireEvent.click(screen.getByRole('button', { name: t('engine.studio.translationTable.retry', 'en') }));
      expect(await screen.findByText(describeOf('com.acme.desk'))).toBeInTheDocument();
      expect(screen.queryByTestId('pkg-detail-manifest-unread')).toBeNull();
      expect(manifestReads('com.acme.desk')).toHaveLength(2);
    });

    it('and View info reads it again and opens on it', async () => {
      await refusedSheet();
      fireEvent.click(screen.getByRole('button', { name: label('detail.viewInfo') }));
      expect(await screen.findByDisplayValue(describeOf('com.acme.desk'))).toBeInTheDocument();
      expect(screen.queryByTestId('pkg-detail-manifest-unread')).toBeNull();
      expect(manifestReads('com.acme.desk')).toHaveLength(2);
    });
  });

  it('a refused read is said beside a translated description too, before and after View info', async () => {
    const TRANSLATED = 'Who holds which laptop, from the bundle.';
    function Bundle({ children }: { children: React.ReactNode }) {
      const { i18n } = useObjectTranslation();
      i18n.addResourceBundle(
        'en',
        'translation',
        transformSpecTranslations({ packages: { 'com.acme.desk': { description: TRANSLATED } } }),
        true,
        true,
      );
      return <>{children}</>;
    }
    await serve(() => reply(500, { success: false, error: { code: 'INTERNAL_ERROR', message: 'The registry is restarting.' } }));
    render(
      <I18nProvider config={{ defaultLanguage: 'en', detectBrowserLanguage: false }} persistLanguage={false}>
        <Bundle>{sheetOf(OTHER)}</Bundle>
      </I18nProvider>,
    );
    await waitFor(() => expect(screen.getByTestId('pkg-detail-manifest-unread')).toHaveTextContent('The registry is restarting.'));
    expect(screen.getByText(TRANSLATED)).toBeInTheDocument();
    expect(screen.getByTestId('pkg-detail-manifest-retry')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: label('detail.viewInfo') }));
    await waitFor(() => expect(manifestReads('com.acme.desk')).toHaveLength(2));
    await waitFor(() => expect(screen.getByTestId('pkg-detail-manifest-unread')).toHaveTextContent('The registry is restarting.'));
    expect(screen.getByText(TRANSLATED)).toBeInTheDocument();
  });

  it('an answer that lands after the sheet moved to another package is dropped', async () => {
    const late = gate();
    await serve((id) => (id === 'com.acme.crm' ? late.answer : whole(OTHER)));
    const view = render(sheetOf(APP));
    await waitFor(() => expect(manifestReads('com.acme.crm')).toHaveLength(1));
    view.rerender(sheetOf(OTHER));
    expect(await screen.findByText(describeOf('com.acme.desk'))).toBeInTheDocument();

    const landed = whole(APP);
    late.release(landed);
    await waitFor(() => expect(landed.bodyUsed).toBe(true));
    // The body is in memory: what the page does with it is done when act has flushed.
    await act(async () => {});
    expect(manifestReads('com.acme.desk')).toHaveLength(1);
    expect(screen.getByText(describeOf('com.acme.desk'))).toBeInTheDocument();
    expect(screen.queryByText(describeOf('com.acme.crm'))).toBeNull();
  });

  it('a closed sheet reads nothing', async () => {
    await serve();
    render(sheetOf(OTHER, false));
    await act(async () => {});
    expect(manifestReads('com.acme.desk')).toEqual([]);
  });
});

describe('a package the server stores and has not loaded (objectstack#46686)', () => {
  const openSheet = async (row: PackageSummary) => {
    await serve();
    renderPage();
    fireEvent.click(await screen.findByTestId(`pkg-row-${row.manifest.id}`));
    const sheet = await screen.findByRole('dialog', { name: row.manifest.name });
    await within(sheet).findByText(describeOf(row.manifest.id));
    return within(sheet);
  };

  it('each row says that it waits for a restart, or was refused; a loaded one says what it did', async () => {
    await serve();
    renderPage();
    const waiting = within(await screen.findByTestId('pkg-row-com.acme.leave'));
    const refused = within(screen.getByTestId('pkg-row-com.acme.travel'));
    expect(waiting.getByTestId('pkg-status-waiting')).toHaveTextContent(label('notLoaded.waiting'));
    expect(refused.getByTestId('pkg-status-refused')).toHaveTextContent(label('notLoaded.refused'));
    for (const row of [waiting, refused]) expect(row.queryByText(label('status.enabled'))).toBeNull();
    const loaded = within(screen.getByTestId('pkg-row-com.acme.desk'));
    expect(loaded.getByText(label('status.enabled'))).toBeInTheDocument();
    expect(loaded.queryByTestId(/^pkg-status-/)).toBeNull();
  });

  it('the sheet of a waiting one says what loads it, and offers what the server accepts for it alone', async () => {
    const sheet = await openSheet(WAITING);
    expect(sheet.getByTestId('pkg-status-waiting')).toBeInTheDocument();
    expect(sheet.getByTestId('pkg-detail-not-loaded')).toHaveTextContent(label('notLoaded.waitingDetail'));
    expect(sheet.queryByTestId('pkg-detail-load-refusal')).toBeNull();
    // Nothing of it can be opened or read yet, and it is not a read-only package.
    for (const id of ['pkg-detail-open-in-studio', 'pkg-scope', 'pkg-detail-readonly-reason', 'pkg-detail-customizations']) {
      expect(sheet.queryByTestId(id)).toBeNull();
    }
    expect(sheet.queryByRole('button', { name: label('detail.disable') })).toBeNull();
    expect(sheet.getByRole('button', { name: label('detail.deletePackage') })).toBeInTheDocument();
  });

  it('the sheet of a refused one says so with the server\'s reason', async () => {
    const sheet = await openSheet(REFUSED);
    expect(sheet.getByTestId('pkg-status-refused')).toBeInTheDocument();
    expect(sheet.getByTestId('pkg-detail-not-loaded')).toHaveTextContent(label('notLoaded.refusedDetail'));
    expect(sheet.getByTestId('pkg-detail-load-refusal')).toHaveTextContent(REFUSAL);
  });

  it('CONTROL — the sheet of a loaded authored package has neither, and opens in Studio', async () => {
    const sheet = await openSheet(OTHER);
    expect(sheet.queryByTestId('pkg-detail-not-loaded')).toBeNull();
    expect(sheet.getByTestId('pkg-detail-open-in-studio')).toBeInTheDocument();
    expect(sheet.getByTestId('pkg-scope')).toBeInTheDocument();
  });
});
