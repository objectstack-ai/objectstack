// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * *Purge sample data* on the page of an app in a hosted environment, through
 * the environment's own door (objectstack#48217), and the rows a purge could
 * not delete, on a server of one's own too.
 *
 * `marketplaceApi` is NOT mocked: one stubbed `fetch` answers by path, so each
 * case runs from the environment's answer to the sentence on the page. `t`
 * echoes the KEY and its count.
 */

import '@testing-library/jest-dom/vitest';
// The page's source loads this module on demand; loading it here keeps the load out of a case's own time limit.
import '@objectstack/formula/eval-permissions';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

vi.mock('react-router-dom', () => ({
  useNavigate: () => vi.fn(),
  useParams: () => ({ packageId: 'pkg_crm' }),
}));

vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useWorkspaceAdminStatus: () => ({ isAdmin: true, isResolved: true }),
}));

const t = (key: string, o?: Record<string, unknown>) => (o?.count !== undefined ? `«${key}|count=${String(o.count)}»` : `«${key}»`);
vi.mock('@object-ui/i18n', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useObjectTranslation: () => ({ t, language: 'en' }),
}));

vi.mock('../../../assistant/assistantBus', () => ({ emitMetadataRefresh: () => {} }));
vi.mock('../../../providers/MetadataProvider', () => ({ useMetadata: () => ({ refresh: async () => {} }) }));
vi.mock('../../../components/SuggestedBindingsPanel', () => ({ SuggestedBindingsPanel: () => null }));

import { initRuntimeConfig, resetRuntimeConfigForTesting } from '../../../runtime-config';
import { MarketplacePackagePage } from '../MarketplacePackagePage';

const D = 'marketplace.detail';
const HOSTED = '/api/v1/cloud-connection/installed';
const LOCAL = '/api/v1/marketplace/install-local';

const answer = (status: number, body: unknown) => ({
  ok: status >= 200 && status < 300,
  status,
  statusText: '',
  headers: new Headers({ 'content-type': 'application/json' }),
  json: async () => { if (typeof body === 'string') throw new SyntaxError('not JSON'); return body; },
  text: async () => (typeof body === 'string' ? body : JSON.stringify(body)),
});
const ok = (data: unknown) => answer(200, { success: true, data });
const refused = (status: number, code: string) => answer(status, { success: false, error: { code, message: `SERVER ${code}` } });

type Answer = ReturnType<typeof answer>;
let calls: string[] = [];
const sampleCalls = () => calls.filter((call) => /sample-data/.test(call));

/** `count` and `purge` are answered in order; the last one repeats. */
async function boot(opts: {
  hosted?: boolean;
  installation?: Record<string, unknown>;
  count: (Answer | Error)[];
  purge?: (Answer | Error)[];
}) {
  const hosted = opts.hosted !== false;
  resetRuntimeConfigForTesting();
  calls = [];
  const next = (queue: (Answer | Error)[]) => {
    const one = queue.length > 1 ? queue.shift()! : queue[0];
    if (one instanceof Error) throw one;
    return one;
  };
  vi.stubGlobal('fetch', vi.fn(async (input: unknown, init?: RequestInit) => {
    const path = new URL(String(input), 'http://console.test').pathname;
    calls.push(`${init?.method ?? 'GET'} ${path}`);
    if (path === '/api/v1/runtime/config') {
      return answer(200, {
        cloudUrl: 'http://cloud.test', singleEnvironment: !hosted, defaultEnvironmentId: 'env_1',
        features: { installLocal: !hosted, marketplace: true, aiStudio: true, autoPublishAiBuilds: true },
        branding: { productName: 'ObjectOS', productShortName: 'ObjectOS' },
      });
    }
    if (path === '/api/v1/cloud-connection/installation') {
      return ok(hosted ? opts.installation ?? { installed: true, installationId: 'inst_1', version: '1.0.0', withSampleData: false } : { installed: false });
    }
    if (path === LOCAL) {
      return ok({ items: hosted ? [] : [{ packageId: 'pkg_crm', manifestId: 'com.acme.crm', version: '1.0.0', withSampleData: true }], total: 1 });
    }
    if (path === '/api/v1/marketplace/packages/pkg_crm') {
      return ok({ package: { id: 'pkg_crm', manifest_id: 'com.acme.crm', display_name: 'Acme CRM', latest_version: null }, versions: [] });
    }
    if (path.endsWith('/purge-sample-data')) return next(opts.purge ?? [refused(500, 'INTERNAL_ERROR')]);
    if (path.endsWith('/sample-data')) return next(opts.count);
    return answer(404, { success: false, error: { code: 'NOT_FOUND', message: `no route ${path}` } });
  }));
  await initRuntimeConfig();
  render(<MarketplacePackagePage />);
}

const counted = (count: number, kept?: Record<string, number>) => ok({ manifestId: 'com.acme.crm', count, ...(kept ? { kept } : {}) });
const purged = (data: Record<string, unknown>) => ok({ manifestId: 'com.acme.crm', deleted: 0, errors: 0, withSampleData: false, ...data });

const menuButton = () => screen.findByRole('button', { name: `«${D}.moreOptions»` });
async function openDialog() {
  fireEvent.keyDown(await menuButton(), { key: 'Enter' });
  const items = await screen.findAllByRole('menuitem');
  fireEvent.click(items.find((item) => item.textContent?.includes('purgeSampleData'))!);
  return { dialog: await screen.findByTestId('purge-sample-data-dialog'), items: items.map((item) => item.textContent) };
}
const confirm = async () => { await openDialog(); fireEvent.click(screen.getByTestId('purge-sample-data-confirm')); };

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  resetRuntimeConfigForTesting();
});

describe('the menu on a hosted environment', () => {
  it('one entry; the dialog says how many go and why the rest stays; the result says it again, and the menu goes with the last row', async () => {
    await boot({
      count: [counted(26, { count: 5, holdingRecords: 1, needed: 1, edited: 3 }), ok({ manifestId: 'com.acme.crm', count: 0 })],
      purge: [purged({ deleted: 26, kept: { count: 5, holdingRecords: 1, needed: 1, edited: 3 } })],
    });
    const { dialog, items } = await openDialog();
    expect(items).toEqual([`«${D}.purgeSampleData»`]);
    for (const line of ['purgeConfirmAtMost|count=26', 'purgeKept|count=2', 'purgeEdited|count=3', 'purgeConfirmHosted']) {
      expect(dialog).toHaveTextContent(`«${D}.${line}»`);
    }
    expect(dialog).not.toHaveTextContent(`«${D}.purgeConfirm»`);
    fireEvent.click(screen.getByTestId('purge-sample-data-confirm'));

    expect(await screen.findByText(`«${D}.purgeSuccess|count=26» «${D}.purgeKept|count=2» «${D}.purgeEdited|count=3»`)).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole('button', { name: `«${D}.moreOptions»` })).not.toBeInTheDocument());
    const own = `${HOSTED}/com.acme.crm`;
    expect(sampleCalls()).toEqual([`GET ${own}/sample-data`, `POST ${own}/purge-sample-data`, `GET ${own}/sample-data`]);
  });

  it('an unmanaged copy is asked for under its own id', async () => {
    await boot({
      installation: { installed: true, installMode: 'unmanaged', copy: { packageId: 'com.acme.crm-copy', version: '1.0.0' } },
      count: [counted(4)],
    });
    expect(await menuButton()).toBeInTheDocument();
    expect(sampleCalls()).toEqual([`GET ${HOSTED}/com.acme.crm-copy/sample-data`]);
  });

  it('nothing can go and some stays: the dialog says why, and its button is off', async () => {
    await boot({ count: [counted(0, { count: 3, holdingRecords: 0, needed: 0, edited: 3 })] });
    const { dialog } = await openDialog();
    expect(dialog).toHaveTextContent(`«${D}.purgeConfirmNone»`);
    expect(dialog).toHaveTextContent(`«${D}.purgeEdited|count=3»`);
    expect(dialog).not.toHaveTextContent('purgeConfirmHosted');
    expect(screen.getByTestId('purge-sample-data-confirm')).toBeDisabled();
  });

  it.each([
    ['an older environment: 404', refused(404, 'RESOURCE_NOT_FOUND')],
    ['an older environment: a page of HTML', answer(200, '<!doctype html>')],
    ['a person who may not purge', refused(403, 'PERMISSION_DENIED')],
    ['no number in the answer', ok({ manifestId: 'com.acme.crm' })],
    ['a request that failed', new TypeError('Failed to fetch')],
    ['nothing left', counted(0)],
  ])('%s: no menu, and no error', async (_case, count) => {
    await boot({ count: [count] });
    expect(await screen.findByText(`«${D}.installedV»`)).toBeInTheDocument();
    await waitFor(() => expect(sampleCalls()).toHaveLength(1));
    // eslint-disable-next-line object-ui/no-fixed-sleep-in-test -- proves that the answer, once read, draws nothing
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(screen.queryByRole('button', { name: `«${D}.moreOptions»` })).not.toBeInTheDocument();
    expect(screen.queryByText(/SERVER|Failed to fetch/)).not.toBeInTheDocument();
  });
});

describe('a hosted purge that did not do it all', () => {
  it('says how many rows are left, as a failure, and stays on offer', async () => {
    await boot({ count: [counted(12), counted(3)], purge: [purged({ deleted: 9, errors: 3, withSampleData: true })] });
    await confirm();
    const note = await screen.findByText(`«${D}.purgeSuccess|count=9» «${D}.purgeErrors|count=3»`);
    expect(note.closest('[role="status"]')).toHaveClass('text-destructive');
    await waitFor(() => expect(sampleCalls()).toHaveLength(3));
    expect((await openDialog()).dialog).toHaveTextContent(`«${D}.purgeConfirmAtMost|count=3»`);
  });

  it.each([
    ['403', refused(403, 'PERMISSION_DENIED'), 'purgeDenied'],
    ['404', refused(404, 'RESOURCE_NOT_FOUND'), 'purgeNotReady'],
    ['503', refused(503, 'SERVICE_UNAVAILABLE'), 'purgeNotReady'],
    ['500', refused(500, 'INTERNAL_ERROR'), 'purgeUnfinished'],
    ['a gateway\'s 503, which says nothing about the rows', answer(503, '<html>'), 'purgeUnfinished'],
    ['a connection that broke', new TypeError('Failed to fetch'), 'purgeUnfinished'],
  ])('%s: the page\'s own sentence, sent once', async (_case, purge, key) => {
    await boot({ count: [counted(12)], purge: [purge] });
    await confirm();
    expect(await screen.findByText(`«${D}.${key}»`)).toBeInTheDocument();
    expect(screen.queryByText(/SERVER|Failed to fetch/)).not.toBeInTheDocument();
    await waitFor(() => expect(sampleCalls()).toHaveLength(3));
    expect(sampleCalls().filter((call) => call.startsWith('POST'))).toHaveLength(1);
  });
});

describe('a server of one\'s own', () => {
  it('keeps its page, its requests and its words', async () => {
    await boot({ hosted: false, count: [counted(26, { count: 2, holdingRecords: 2, needed: 0 })], purge: [purged({ deleted: 26 })] });
    await waitFor(() => expect(sampleCalls()).toHaveLength(1));
    const { dialog, items } = await openDialog();
    expect(items).toEqual([`«${D}.reseedAgain»`, `«${D}.purgeSampleData»`, `«${D}.uninstallFromRuntime»`]);
    expect(dialog).toHaveTextContent(`«${D}.purgeConfirmAtMost|count=26» «${D}.purgeKept|count=2» «${D}.purgeConfirm»`);
    fireEvent.click(screen.getByTestId('purge-sample-data-confirm'));
    expect(await screen.findByText(`«${D}.purgeSuccess|count=26»`)).toBeInTheDocument();
    expect(calls.filter((call) => call.includes(HOSTED))).toEqual([]);
    expect(sampleCalls()).toContain(`POST ${LOCAL}/com.acme.crm/purge-sample-data`);
  });

  it('says how many rows are left when some could not be deleted, and keeps the purge on offer', async () => {
    await boot({ hosted: false, count: [counted(12)], purge: [purged({ deleted: 9, errors: 3 })] });
    await confirm();
    const note = await screen.findByText(`«${D}.purgeSuccess|count=9» «${D}.purgeErrors|count=3»`);
    expect(note.closest('[role="status"]')).toHaveClass('text-destructive');
    fireEvent.keyDown(await menuButton(), { key: 'Enter' });
    await waitFor(() => expect(screen.getByRole('menuitem', { name: `«${D}.purgeSampleData»` })).not.toHaveAttribute('aria-disabled'));
  });
});
