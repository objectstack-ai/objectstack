// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A refused install in the reader's words (objectstack#47392).
 *
 * - `installRefusalOf` picks the sentence from the refusal's code and facts;
 *   the server's text is only ever in `detail`.
 * - Every pack holds every sentence it can pick, with each fact filled in.
 * - The package page asks the install door once, before anyone presses Install,
 *   whether this system can run the version, and marks one it cannot.
 * - No English server text is on the page before the disclosure is opened.
 *
 * `marketplaceApi` is NOT mocked: one stubbed `fetch` answers by path. `t`
 * reads the marketplace catalogue of `lang`, so the page's words are the
 * shipped ones; a key outside it echoes.
 */

import '@testing-library/jest-dom/vitest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
// The page reaches `import('@objectstack/formula/eval-permissions')` (ExpressionProvider's loader); its first
// load is paid here, at module top, never inside a clocked `it`.
import '@objectstack/formula/eval-permissions';

const i18n = vi.hoisted(() => {
  type T = (key: string, options?: Record<string, unknown>) => string;
  return { language: 'zh-Hans', t: ((key) => key) as T };
});

vi.mock('react-router-dom', () => ({
  useNavigate: () => vi.fn(),
  useParams: () => ({ packageId: 'pkg_psa' }),
}));

vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useWorkspaceAdminStatus: () => ({ isAdmin: true, isResolved: true }),
  useAuth: () => ({ activeOrganization: { id: 'org_1' } }),
}));

vi.mock('@object-ui/i18n', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useObjectTranslation: () => i18n,
}));

vi.mock('../../../assistant/assistantBus', () => ({ emitMetadataRefresh: () => {} }));
vi.mock('../../../providers/MetadataProvider', () => ({ useMetadata: () => ({ refresh: async () => {} }) }));
vi.mock('../../../components/SuggestedBindingsPanel', () => ({ SuggestedBindingsPanel: () => null }));

import ar from '../../../../../i18n/src/namespaces/marketplace/ar';
import de from '../../../../../i18n/src/namespaces/marketplace/de';
import en from '../../../../../i18n/src/namespaces/marketplace/en';
import es from '../../../../../i18n/src/namespaces/marketplace/es';
import fr from '../../../../../i18n/src/namespaces/marketplace/fr';
import ja from '../../../../../i18n/src/namespaces/marketplace/ja';
import ko from '../../../../../i18n/src/namespaces/marketplace/ko';
import ptBR from '../../../../../i18n/src/namespaces/marketplace/pt-BR';
import ru from '../../../../../i18n/src/namespaces/marketplace/ru';
import zhHans from '../../../../../i18n/src/namespaces/marketplace/zh-Hans';
import zhHant from '../../../../../i18n/src/namespaces/marketplace/zh-Hant';
import { ActiveOrganizationStorage } from '@object-ui/auth';
import { initRuntimeConfig, resetRuntimeConfigForTesting } from '../../../runtime-config';
import { installRefusalOf } from '../installRefusal';
import { platformUnmetText } from '../platformRelease';
import { MarketplacePackagePage } from '../MarketplacePackagePage';
import { MarketplacePage } from '../MarketplacePage';

const PACKS: Record<string, unknown> = {
  ar, de, en, es, fr, ja, ko, 'pt-BR': ptBR, ru, 'zh-Hans': zhHans, 'zh-Hant': zhHant,
};

/** `t` over one catalogue; a key it does not hold echoes as `«key»`. */
function translatorOf(pack: unknown) {
  return (key: string, options: Record<string, unknown> = {}): string => {
    const text = key.split('.').reduce<unknown>((at, k) => (at as Record<string, unknown> | undefined)?.[k], pack);
    if (typeof text !== 'string') return `«${key}»`;
    return text.replace(/\{\{(\w+)\}\}/g, (slot, name: string) => (options[name] === undefined ? slot : String(options[name])));
  };
}
const setLanguage = (language: string) => {
  i18n.language = language;
  i18n.t = translatorOf(PACKS[language]);
};
const R = zhHans.marketplace.install.refused;

/** What a caught install error carries (`postInstallLocal`). */
const SERVER = "SERVER-ENGLISH package 'com.acme.psa' ADR-0087";
const thrown = (code: string, status: number, details?: unknown) =>
  Object.assign(new Error(SERVER), { code, status, ...(details === undefined ? {} : { details }) });

const PROTOCOL_DETAILS = { requiredRange: '^18', rangeSource: 'engines', protocolVersion: '19.1.0', targetMajor: 18 };
/** An app of two packages whose `engines.platform` this release does not meet (objectstack#47767). */
const PLATFORM_UNMET = {
  platformVersion: '19.1.0', minimumVersion: '19.2.0',
  unmet: [{ packageId: 'com.acme.psa', requiredRange: '>=19.2.0' }, { packageId: 'com.acme.billing', requiredRange: '^19.2' }],
};
/** The same where no newer release would do. */
const PLATFORM_TOO_NEW = { platformVersion: '19.1.0', unmet: [{ packageId: 'com.acme.psa', requiredRange: '<19' }] };
const holder = (install: string, extra: object = {}) => ({ package: 'com.acme.helper', kind: 'install', install, heldBy: 'x', ...extra });

/** Every sentence the page can pick, by the refusal that picks it: [case, error, key, unfit, options]. */
const CASES: Array<[string, Error, string, 'version' | 'version-or-installed' | null, { installedHere?: boolean }?]> = [
  ['OS_PROTOCOL_INCOMPATIBLE', thrown('OS_PROTOCOL_INCOMPATIBLE', 422, PROTOCOL_DETAILS), 'refused.platformVersion', 'version'],
  ['OS_PROTOCOL_INCOMPATIBLE without its facts', thrown('OS_PROTOCOL_INCOMPATIBLE', 422), 'refused.unfit', 'version'],
  ['OS_PLATFORM_INCOMPATIBLE without its facts', thrown('OS_PLATFORM_INCOMPATIBLE', 422), 'refused.unfit', 'version'],
  ...['INVALID_ARTIFACT_PACKAGE_ENTRY', 'INVALID_ARTIFACT_PACKAGES', 'DUPLICATE_ARTIFACT_PACKAGE', 'CYCLIC_ARTIFACT_PACKAGES', 'PLUGIN_MANIFEST_INVALID', 'VALIDATION_ERROR', 'INVALID_METADATA']
    .map((code): (typeof CASES)[number] => [code, thrown(code, 422), 'refused.unfit', 'version']),
  ['a content refusal over an installed copy', thrown('INVALID_ARTIFACT_PACKAGE_ENTRY', 422), 'refused.unfitOrInstalled', 'version-or-installed', { installedHere: true }],
  ['the version alone, over an installed copy', thrown('INVALID_METADATA', 422), 'refused.unfit', 'version', { installedHere: true }],
  ['PLUGIN_REGISTER_FAILED', thrown('PLUGIN_REGISTER_FAILED', 500), 'refused.registerFailed', null],
  ['DEPENDENCY_MISSING without its facts', thrown('DEPENDENCY_MISSING', 422), 'refused.dependency', null],
  ['MANIFEST_CONFLICT with this system\'s own code', thrown('MANIFEST_CONFLICT', 409), 'localManifestConflict', null],
  ['MANIFEST_CONFLICT with another install', thrown('MANIFEST_CONFLICT', 409, { heldElsewhere: [holder('com.acme.one')] }), 'refused.heldByApp', null],
  ['MANIFEST_CONFLICT with several holders', thrown('MANIFEST_CONFLICT', 409, { heldElsewhere: [holder('com.acme.one', { alsoHeldBy: ['com.acme.two'] })] }), 'refused.held', null],
  ['RESOURCE_CONFLICT with a copy', thrown('RESOURCE_CONFLICT', 409, { namespace: 'psa', base: 'com.acme.psa-copy' }), 'refused.copyHeld', null],
  ['RESOURCE_CONFLICT with a name', thrown('RESOURCE_CONFLICT', 409, { datasource: 'main' }), 'refused.nameTaken', null],
  ['PACKAGE_HAS_NO_RELEASE', thrown('PACKAGE_HAS_NO_RELEASE', 409), 'refused.noRelease', null],
  ['INSTALL_MODE_NOT_PERMITTED', thrown('INSTALL_MODE_NOT_PERMITTED', 422), 'refused.mode', null],
  ['UNMANAGED_INSTALL_WALLED_POSTURE', thrown('UNMANAGED_INSTALL_WALLED_POSTURE', 409), 'refused.copyShared', null],
  ['FORBIDDEN', thrown('FORBIDDEN', 403), 'refused.forbidden', null],
  ['PERMISSION_DENIED', thrown('PERMISSION_DENIED', 403), 'refused.forbidden', null],
  ['MULTI_REPLICA_PACKAGE_CHANGE_REFUSED', thrown('MULTI_REPLICA_PACKAGE_CHANGE_REFUSED', 409), 'refused.severalServers', null],
  ['CLOUD_FETCH_FAILED', thrown('CLOUD_FETCH_FAILED', 502), 'refused.download', null],
  ['SERVICE_UNAVAILABLE', thrown('SERVICE_UNAVAILABLE', 503), 'refused.notNow', null],
  ['MARKETPLACE_STORAGE_FAILED', thrown('MARKETPLACE_STORAGE_FAILED', 500), 'refused.storage', null],
  ['a code with no sentence', thrown('SOMETHING_NEW', 418), 'refused.other', null],
  ['a status alone', Object.assign(new Error(SERVER), { status: 500 }), 'refused.other', null],
  ['no answer', new TypeError(SERVER), 'refused.noAnswer', null],
];

describe('the sentence comes from the code and its facts', () => {
  const echo = (key: string) => `«${key}»`;

  it.each(CASES)('%s', (_name, error, key, unfit, options) => {
    const refusal = installRefusalOf(error, echo, options);
    expect(refusal.text).toBe(`«marketplace.install.${key}»`);
    expect(refusal.unfit).toBe(unfit);
    expect(refusal.detail).toContain(SERVER);
  });

  it.each([
    ['names the release to upgrade to', PLATFORM_UNMET, 'platformMinimum'],
    ['names the range when no newer release would do', PLATFORM_TOO_NEW, 'platformRange'],
  ])('OS_PLATFORM_INCOMPATIBLE %s, then every package that asks', (_name, details, key) => {
    const { text, unfit } = installRefusalOf(thrown('OS_PLATFORM_INCOMPATIBLE', 422, details), echo);
    expect(text).toBe(`«marketplace.install.refused.${key}»\n«marketplace.install.refused.platformAskedBy»`);
    expect(unfit).toBe('version');
  });

  it('the detail opens with the code and the status, for support', () => {
    expect(installRefusalOf(thrown('FORBIDDEN', 403), echo).detail).toBe(`FORBIDDEN · HTTP 403\n${SERVER}`);
  });
});

describe.each(Object.keys(PACKS))('the %s pack', (language) => {
  it('says every refusal, each fact filled in, with no server text and no internal term', () => {
    const t = translatorOf(PACKS[language]);
    for (const [name, error, , , options] of CASES) {
      const { title, text } = installRefusalOf(error, t, options);
      for (const said of [title, text]) {
        expect(said, name).not.toMatch(/«|\{\{|SERVER-ENGLISH|ADR|manifest|objectstack\.config/);
      }
    }
  });

  it('says which ObjectStack release an app needs, which one runs, and every package that asks', () => {
    const t = translatorOf(PACKS[language]);
    for (const running of [false, true]) {
      for (const facts of [PLATFORM_UNMET, PLATFORM_TOO_NEW]) {
        const text = platformUnmetText(t, facts, { running });
        expect(text).not.toMatch(/«|\{\{/);
        for (const said of ['19.1.0', ...(facts === PLATFORM_UNMET ? ['19.2.0'] : ['<19']), ...facts.unmet.map((u) => u.packageId)]) {
          expect(text).toContain(said);
        }
      }
    }
  });

  it('is translated: no sentence is the English one', () => {
    if (language === 'en') return;
    const own = (PACKS[language] as typeof en).marketplace.install.refused as Record<string, string>;
    expect(Object.keys(own).sort()).toEqual(Object.keys(en.marketplace.install.refused).sort());
    for (const [key, value] of Object.entries(en.marketplace.install.refused)) expect(own[key], key).not.toBe(value);
  });
});

/* ── The pages ─────────────────────────────────────────────────────────── */

const INSTALL_PATH = '/api/v1/marketplace/install-local';
const CATALOG_PACKAGE = {
  package: { id: 'pkg_psa', manifest_id: 'com.acme.psa', display_name: 'PSA', latest_version: { id: 'ver_2', version: '2.0.0' } },
  versions: [{ id: 'ver_2', version: '2.0.0' }],
};
const ORG_ROW = {
  id: 'pkg_psa', manifest_id: 'com.acme.psa', display_name: 'PSA', description: 'A PSA.', category: null, icon_url: null, visibility: 'org', latest_version: '2.0.0',
};
const installedAt = (version: string) => ({
  packageId: 'pkg_psa', versionId: 'ver_x', manifestId: 'com.acme.psa', version, installedAt: '2026-10-05T09:00:00.000Z', withSampleData: false, installedBy: null,
});

interface Answer { status: number; body: unknown }
const refusalAnswer = (code: string, status: number, details?: unknown): Answer => ({
  status, body: { success: false, error: { code, httpStatus: status, message: SERVER, details } },
});
const OK: Answer = { status: 200, body: { success: true, data: {} } };

const response = ({ status, body }: Answer) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

let dryRuns: unknown[] = [];
let installs: unknown[] = [];

async function boot({ dryRun = OK, install = OK, installed = [], installLocal = true }: {
  dryRun?: Answer | Promise<Answer>; install?: Answer; installed?: unknown[]; installLocal?: boolean;
} = {}) {
  resetRuntimeConfigForTesting();
  ActiveOrganizationStorage.set('org_1');
  vi.stubGlobal('fetch', vi.fn(async (input: unknown, init?: { method?: string; body?: string }) => {
    const path = new URL(String(input), 'http://console.test').pathname;
    const method = (init?.method ?? 'GET').toUpperCase();
    if (path === '/api/v1/runtime/config') {
      return response({ status: 200, body: {
        cloudUrl: installLocal ? '' : 'https://cloud.example.test', singleEnvironment: true, defaultEnvironmentId: 'env_1',
        features: { installLocal, marketplace: true, aiStudio: true, autoPublishAiBuilds: true },
        branding: { productName: 'ObjectOS', productShortName: 'ObjectOS' },
      } });
    }
    if (path === INSTALL_PATH && method === 'GET') return response({ status: 200, body: { success: true, data: { items: installed, total: installed.length } } });
    if (path === INSTALL_PATH && method === 'POST') {
      const { progressId: _progressId, ...sent } = JSON.parse(init?.body ?? '{}');
      (sent.dryRun ? dryRuns : installs).push(sent);
      return response(sent.dryRun ? await dryRun : install);
    }
    if (path === '/api/v1/cloud-connection/install' && method === 'POST') {
      installs.push(JSON.parse(init?.body ?? '{}'));
      return response(install);
    }
    if (path === '/api/v1/cloud-connection/installation') return response({ status: 200, body: { success: true, data: { installed: false } } });
    if (path === '/api/v1/cloud-connection/org-packages') return response({ status: 200, body: { success: true, data: { connected: true, items: [ORG_ROW] } } });
    if (path === '/api/v1/marketplace/packages') return response({ status: 200, body: { success: true, data: { items: [], total: 0, limit: 100, offset: 0 } } });
    if (path === '/api/v1/marketplace/packages/pkg_psa') return response({ status: 200, body: { success: true, data: CATALOG_PACKAGE } });
    if (path === '/api/v1/marketplace/packages/pkg_psa/versions/latest/manifest') {
      return response({ status: 200, body: { success: true, data: { manifest: { id: 'com.acme.psa', version: '2.0.0', type: 'app', installModes: ['managed', 'unmanaged'] }, version: '2.0.0', version_id: 'ver_2' } } });
    }
    return response({ status: 404, body: { success: false, error: { code: 'NOT_FOUND', message: `no route ${method} ${path}` } } });
  }));
  await initRuntimeConfig();
}

const words = zhHans.marketplace;
const pageText = () => document.body.textContent ?? '';
const installButton = () => screen.findByRole('button', { name: words.action.install });

/** Presses Install and its confirm, the package that permits two modes as managed. */
async function pressInstall() {
  await waitFor(() => expect(dryRuns).toHaveLength(1));
  await act(async () => {});
  const managed = screen.queryAllByRole('radio').find((r) => r.getAttribute('value') === 'managed');
  if (managed) fireEvent.click(managed);
  await waitFor(async () => expect(await installButton()).toBeEnabled());
  fireEvent.click(await installButton());
  fireEvent.click(await screen.findByTestId('install-preview-confirm'));
}

beforeEach(() => { dryRuns = []; installs = []; setLanguage('zh-Hans'); });
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  resetRuntimeConfigForTesting();
});

describe('a version this system cannot run is marked on its page before anyone presses Install', () => {
  it.each([
    ['its platform version', refusalAnswer('OS_PROTOCOL_INCOMPATIBLE', 422, PROTOCOL_DETAILS), '^18'],
    ['the release it asks for', refusalAnswer('OS_PLATFORM_INCOMPATIBLE', 422, PLATFORM_UNMET), 'com.acme.billing (^19.2)'],
    ['its content', refusalAnswer('INVALID_ARTIFACT_PACKAGE_ENTRY', 422), R.unfit],
  ])('refused for %s: badge, note, and Install disabled with its reason', async (_name, dryRun, said) => {
    await boot({ dryRun });
    render(<MarketplacePackagePage />);

    const note = await screen.findByTestId('version-unfit');
    expect(note).toHaveAttribute('role', 'status');
    expect(note).toHaveTextContent(R.unfitTitle);
    expect(note).toHaveTextContent(said);
    expect(screen.getByTestId('version-unfit-badge')).toHaveTextContent(R.unfitBadge);
    expect(pageText()).not.toContain('SERVER-ENGLISH');

    const button = await installButton();
    expect(button).toBeDisabled();
    expect(button).toHaveAccessibleDescription(R.unfitTitle);
    // The disabled button's wrapper is the Tab stop, and reads the same reason.
    expect(button.parentElement).toHaveAttribute('tabindex', '0');
    expect(button.parentElement).toHaveAccessibleDescription(R.unfitTitle);
    // No mode installs it, so none is offered.
    expect(screen.queryByTestId('install-mode-choice')).not.toBeInTheDocument();
    expect(dryRuns).toEqual([{ packageId: 'pkg_psa', dryRun: true }]);
    expect(installs).toEqual([]);
  });

  it('CONTROL: a version the door accepts is not marked, and is asked about once', async () => {
    await boot();
    render(<MarketplacePackagePage />);
    await pressInstall();
    await waitFor(() => expect(installs).toHaveLength(1));

    expect(screen.queryByTestId('version-unfit')).not.toBeInTheDocument();
    expect(dryRuns).toHaveLength(1);
  });

  it.each([
    ['a missing dependency', refusalAnswer('DEPENDENCY_MISSING', 422)],
    ['a name held here', refusalAnswer('RESOURCE_CONFLICT', 409, { datasource: 'main' })],
    ['a door that could not decide', refusalAnswer('SERVICE_UNAVAILABLE', 503)],
    ['a code this page has no words for', refusalAnswer('SOMETHING_NEW', 418)],
  ])('%s says nothing of the version: no mark, and Install is offered', async (_name, dryRun) => {
    await boot({ dryRun });
    render(<MarketplacePackagePage />);
    await pressInstall();

    await waitFor(() => expect(installs).toHaveLength(1));
    expect(screen.queryByTestId('version-unfit-badge')).not.toBeInTheDocument();
  });

  it('over an installed copy, a content refusal can be about either: the note says so, with no badge on the version', async () => {
    await boot({ dryRun: refusalAnswer('INVALID_ARTIFACT_PACKAGE_ENTRY', 422), installed: [installedAt('1.0.0')] });
    render(<MarketplacePackagePage />);

    await waitFor(() => expect(screen.getByTestId('version-unfit')).toHaveTextContent(R.unfitOrInstalled));
    expect(screen.queryByTestId('version-unfit-badge')).not.toBeInTheDocument();
  });

  it('a version already running here is not asked about', async () => {
    await boot({ dryRun: refusalAnswer('OS_PROTOCOL_INCOMPATIBLE', 422, PROTOCOL_DETAILS), installed: [installedAt('2.0.0')] });
    render(<MarketplacePackagePage />);
    await screen.findByRole('button', { name: words.detail.moreOptions });
    await act(async () => {});

    expect(dryRuns).toEqual([]);
    expect(screen.queryByTestId('version-unfit')).not.toBeInTheDocument();
  });

  it.each([
    ['this release does not meet', { ...installedAt('2.0.0'), platformUnmet: PLATFORM_UNMET }, true],
    ['it meets', installedAt('2.0.0'), false],
  ])('an installed app whose asked release %s: its page says so in a sentence, or nothing', async (_name, entry, said) => {
    await boot({ installed: [entry] });
    render(<MarketplacePackagePage />);
    await screen.findByRole('button', { name: words.detail.moreOptions });
    await act(async () => {});

    expect(screen.queryAllByTestId('platform-unmet')).toHaveLength(said ? 1 : 0);
    if (said) {
      const note = screen.getByTestId('platform-unmet');
      for (const fact of ['19.2.0', '19.1.0', 'com.acme.psa', 'com.acme.billing']) expect(note).toHaveTextContent(fact);
    }
    expect(dryRuns).toEqual([]);
  });

  it('an answer that comes while the confirm is open holds its Install', async () => {
    let answer!: (a: Answer) => void;
    await boot({ dryRun: new Promise<Answer>((resolve) => { answer = resolve; }) });
    render(<MarketplacePackagePage />);
    await waitFor(() => expect(dryRuns).toHaveLength(1));
    await waitFor(() => expect(screen.queryAllByRole('radio').length).toBeGreaterThan(0));
    fireEvent.click(screen.getAllByRole('radio').find((r) => r.getAttribute('value') === 'managed')!);
    await waitFor(async () => expect(await installButton()).toBeEnabled());
    fireEvent.click(await installButton());
    const confirm = await screen.findByTestId('install-preview-confirm');

    await act(async () => { answer(refusalAnswer('OS_PROTOCOL_INCOMPATIBLE', 422, PROTOCOL_DETAILS)); });
    await waitFor(() => expect(confirm).toBeDisabled());
    expect(within(screen.getByRole('alertdialog')).getByTestId('version-unfit')).toBeInTheDocument();
  });
});

describe('a refused install: the page\'s words first, the server\'s behind the disclosure', () => {
  it('opens, copies and closes by keyboard; no server text before it is opened', async () => {
    const writeText = vi.fn(async () => {});
    vi.stubGlobal('navigator', Object.create(navigator, { clipboard: { value: { writeText } } }));
    await boot({ install: refusalAnswer('PLUGIN_REGISTER_FAILED', 500) });
    render(<MarketplacePackagePage />);
    await pressInstall();

    const refusal = await screen.findByTestId('install-refusal');
    expect(refusal).toHaveTextContent(R.title);
    expect(refusal).toHaveTextContent(R.registerFailed);
    expect(pageText()).not.toContain('SERVER-ENGLISH');
    expect(pageText()).not.toContain('PLUGIN_REGISTER_FAILED');

    const trigger = within(refusal).getByRole('button', { name: R.details });
    expect(trigger).toHaveAttribute('aria-expanded', 'false');
    trigger.focus();
    expect(trigger).toHaveFocus();
    fireEvent.click(trigger); // what a button does on Enter and Space
    expect(trigger).toHaveAttribute('aria-expanded', 'true');
    const cause = screen.getByTestId('install-refusal-cause');
    expect(cause.textContent).toBe(`PLUGIN_REGISTER_FAILED · HTTP 500\n${SERVER}`);
    expect(cause).toHaveAttribute('dir', 'auto');
    // Opened inside a status region: the long text is not announced.
    expect(cause.closest('[aria-live]')).toHaveAttribute('aria-live', 'off');

    await act(async () => { fireEvent.click(screen.getByTestId('install-refusal-copy')); });
    expect(writeText).toHaveBeenCalledWith(`PLUGIN_REGISTER_FAILED · HTTP 500\n${SERVER}`);

    fireEvent.click(trigger);
    expect(pageText()).not.toContain('SERVER-ENGLISH');
  });

  it('a refusal this page has no words for says so in one general sentence', async () => {
    await boot({ install: refusalAnswer('SOMETHING_NEW', 418) });
    render(<MarketplacePackagePage />);
    await pressInstall();

    await waitFor(() => expect(screen.getByTestId('install-refusal')).toHaveTextContent(R.other));
    expect(pageText()).not.toContain('SERVER-ENGLISH');
  });

  it('the refusal of an install just tried replaces the note, not both', async () => {
    let answer!: (a: Answer) => void;
    await boot({
      dryRun: new Promise<Answer>((resolve) => { answer = resolve; }),
      install: refusalAnswer('OS_PROTOCOL_INCOMPATIBLE', 422, PROTOCOL_DETAILS),
    });
    render(<MarketplacePackagePage />);
    await pressInstall();
    await screen.findByTestId('install-refusal');
    await act(async () => { answer(refusalAnswer('OS_PROTOCOL_INCOMPATIBLE', 422, PROTOCOL_DETAILS)); });

    expect(await screen.findByTestId('version-unfit-badge')).toBeInTheDocument();
    expect(screen.getAllByTestId('install-refusal')).toHaveLength(1);
    expect(screen.queryByTestId('version-unfit')).not.toBeInTheDocument();
  });

  it('an organization card on the list page', async () => {
    await boot({ install: refusalAnswer('INVALID_ARTIFACT_PACKAGE_ENTRY', 422) });
    render(<MarketplacePage />);
    fireEvent.click(await screen.findByRole('button', { name: words.org.install }));

    const refusal = await screen.findByTestId('install-refusal');
    expect(refusal).toHaveTextContent(R.unfit);
    expect(refusal.closest('[role="status"]')).not.toBeNull();
    expect(pageText()).not.toContain('SERVER-ENGLISH');
    // The list sends no dry run for its cards.
    expect(dryRuns).toEqual([]);
  });

  it('the hosted dialog, whose door has no dry run', async () => {
    await boot({ installLocal: false, install: refusalAnswer('CODE_PLUGIN_UNSUPPORTED', 422) });
    render(<MarketplacePackagePage />);
    await waitFor(() => expect(screen.queryAllByRole('radio').length).toBeGreaterThan(0));
    fireEvent.click(screen.getAllByRole('radio').find((r) => r.getAttribute('value') === 'managed')!);
    const open = screen.getByRole('button', { name: words.action.installToCloud });
    await waitFor(() => expect(open).toBeEnabled());
    fireEvent.click(open);
    const dialog = await screen.findByRole('dialog');
    const send = within(dialog).getByRole('button', { name: words.action.install });
    await waitFor(() => expect(send).toBeEnabled());
    fireEvent.click(send);

    await waitFor(() => expect(within(dialog).getByTestId('install-refusal')).toHaveTextContent(words.detail.notInstallableHostedReason));
    expect(pageText()).not.toContain('SERVER-ENGLISH');
    expect(dryRuns).toEqual([]);
  });
});
